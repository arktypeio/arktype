import { throwError } from "arktype/util"
import { isAbsolute, relative, resolve } from "node:path"
import type * as ts from "typescript"
import {
	emittedFilesOf,
	formatDiagnostics,
	loadTypeScript,
	parseConfig,
	type TypeScript
} from "./declare.ts"
import type { PrecompilePluginOptions, TransformedModule } from "./driver.ts"
import type { ReadProgram } from "./precompile.ts"
import {
	appendSourceMap,
	mapToSource,
	realPathOf,
	resolvedVariantOf,
	resolvesToRuntime,
	runtimeSpecifiers,
	type RuntimeVariant
} from "./host.ts"
import { writeVariantOption } from "./messages.ts"
import { withEnvironment } from "./presets.ts"
import {
	refusePrune,
	resolvePrecompileOptions,
	withSettingsFile
} from "./settings.ts"
import { createSyncPrecompiler } from "./worker.ts"

export interface EmittedModules {
	files: Record<string, string>
	errors: string[]
	warnings: string[]
}

export const emitPrecompiled = (
	opts?: PrecompilePluginOptions
): EmittedModules => {
	const cwd = resolve(opts?.cwd ?? ".")
	const set = emittedSettingsOf(withSettingsFile({ ...opts, cwd }))
	refusePrune(set, "ark emit")
	const resolved = resolvePrecompileOptions(set)
	const variant = resolvedVariantOf(resolved)
	if (variant) throwError(writeEmittedVariantMessage(variant))
	const ts = loadTypeScript(cwd)
	const diagnostics: ts.Diagnostic[] = []
	const result: EmittedModules = { files: {}, errors: [], warnings: [] }
	// arktype takes the program's configuration in a worker, as a build's does
	const request = createSyncPrecompiler({
		precompilerOptions: {
			...withEnvironment(set, {
				production: (process.env.NODE_ENV ?? "production") === "production",
				testing: false
			}),
			// no host serves the modules a precompiled module would import
			inline: true
		},
		leavesDependencies: true
	})
	const rewrites = (specifier: string) =>
		runtimeSpecifiers.includes(specifier) &&
		resolvesToRuntime(specifier, resolved)
	try {
		const projects = [parseConfig(ts, cwd, set.tsconfig, diagnostics)]
		const visited = new Set(projects.map(configPathOf))
		for (const project of projects) {
			for (const reference of project.projectReferences ?? []) {
				const path = ts.resolveProjectReferencePath(reference)
				if (visited.has(path)) continue
				visited.add(path)
				projects.push(parseConfig(ts, cwd, path, diagnostics))
			}
			emitProject(ts, project, result, request, rewrites)
		}
	} finally {
		request("close")
	}
	const errors = diagnostics.filter(
		d => d.category === ts.DiagnosticCategory.Error
	)
	if (errors.length) result.errors.push(formatDiagnostics(ts, errors, cwd))
	return result
}

const isInside = (dir: string, file: string) => {
	const path = relative(dir, file)
	return !path.startsWith("..") && !isAbsolute(path)
}

const configPathOf = (config: ts.ParsedCommandLine) =>
	config.options.configFilePath as string

const emitProject = (
	ts: TypeScript,
	config: ts.ParsedCommandLine,
	result: EmittedModules,
	request: ReturnType<typeof createSyncPrecompiler>,
	rewrites: (specifier: string) => boolean
) => {
	if (!config.fileNames.length) return
	const { options } = config
	if (options.noEmit || options.emitDeclarationOnly)
		throwError(writeUnemittedMessage(resolve(configPathOf(config))))
	const emitOptions = emitOptionsOf(options)
	const host = ts.createCompilerHost(emitOptions)
	const { getSourceFile } = host
	const precompiled: Record<string, TransformedModule> = {}
	// the program precompiled modules are emitted from reuses the others
	const sourceFiles: Record<string, ts.SourceFile | undefined> = {}
	host.getSourceFile = (fileName, languageVersion, ...rest) =>
		fileName in precompiled ?
			ts.createSourceFile(
				fileName,
				precompiled[fileName].code!,
				languageVersion,
				true
			)
		:	(sourceFiles[fileName] ??= getSourceFile(
				fileName,
				languageVersion,
				...rest
			))
	const programOptions: ts.CreateProgramOptions = {
		rootNames: config.fileNames,
		options: emitOptions,
		host,
		...(config.projectReferences && {
			projectReferences: config.projectReferences
		})
	}
	const program = ts.createProgram(programOptions)
	const emitted: ts.SourceFile[] = []
	const { rootDir } = options
	// tsc fails on a module outside rootDir, as one resolved to its source
	const files = emittedFilesOf(program).filter(
		file => !rootDir || isInside(rootDir, file.fileName)
	)
	// the project is the whole program, so a site another module may write a
	// value of is refused
	request("program", {
		modules: Object.fromEntries(
			files.map(file => [realPathOf(file.fileName), { source: file.text }])
		)
	} satisfies ReadProgram)
	for (const file of files) {
		const transformed = request(
			"transform",
			file.text,
			realPathOf(file.fileName)
		) as TransformedModule | undefined
		if (transformed) {
			result.errors.push(...transformed.errors)
			result.warnings.push(...transformed.warnings)
		}
		if (transformed?.code) precompiled[file.fileName] = transformed
		// only a module naming arktype imports what resolves to its runtime
		if (transformed?.code || file.text.includes("arktype")) emitted.push(file)
	}
	if (!emitted.length) return
	const precompiledProgram = ts.createProgram({
		...programOptions,
		oldProgram: program
	})
	for (const file of emitted) {
		let changed = file.fileName in precompiled
		const outputs: Record<string, string> = {}
		precompiledProgram.emit(
			precompiledProgram.getSourceFile(file.fileName),
			(fileName, text) => {
				outputs[fileName] = text
			},
			undefined,
			false,
			{
				before: changed ? [hoistImportsOf(ts)] : [],
				after: [
					rewriterOf(ts, rewrites, () => {
						changed = true
					})
				]
			}
		)
		if (!changed) continue
		writeOutputs(
			result.files,
			outputs,
			file,
			precompiled[file.fileName],
			options
		)
	}
}

const emitOptionsOf = (options: ts.CompilerOptions): ts.CompilerOptions => ({
	...options,
	// tsc checks the program and emits its declarations
	noCheck: true,
	noEmitOnError: false,
	declaration: false,
	declarationMap: false,
	composite: false,
	incremental: false,
	// each map is written once it maps to the module's source
	sourceMap: !!(options.sourceMap || options.inlineSourceMap),
	inlineSourceMap: false
})

// each map tsc emits for a module is mapped through the precompiled one's to its source
const writeOutputs = (
	files: Record<string, string>,
	outputs: Record<string, string>,
	file: ts.SourceFile,
	precompiled: TransformedModule | undefined,
	options: ts.CompilerOptions
) => {
	for (const fileName in outputs) {
		if (fileName.endsWith(".map")) continue
		const code = outputs[fileName]
		const tscMap = outputs[`${fileName}.map`]
		const map =
			tscMap && mapToSource(JSON.parse(tscMap), precompiled?.map, file.text)
		if (map && options.inlineSourceMap) {
			files[fileName] = appendSourceMap(
				code.replace(/\n\/\/# sourceMappingURL=.*$/, ""),
				map
			)
		} else {
			files[fileName] = code
			if (map) files[`${fileName}.map`] = JSON.stringify(map)
		}
	}
}

// tsc's CommonJS requires where the import was, but a precompiled module reads its imports first
const hoistImportsOf =
	(ts: TypeScript): ts.TransformerFactory<ts.SourceFile> =>
	context =>
	file => {
		// after its directives, like "use strict"
		const start = file.statements.findIndex(
			statement =>
				!ts.isExpressionStatement(statement) ||
				!ts.isStringLiteral(statement.expression)
		)
		if (start === -1) return file
		const body = file.statements.slice(start)
		const imports = body.filter(ts.isImportDeclaration)
		return context.factory.updateSourceFile(file, [
			...file.statements.slice(0, start),
			...imports,
			...(emitsEsm(ts, context.getCompilerOptions(), file) ?
				[]
			:	versionGuardsOf(ts, context.factory, imports)),
			...body.filter(statement => !ts.isImportDeclaration(statement))
		])
	}

// whether tsc leaves a file's imports as ES imports, which fail to link where
// the module doesn't export a name, and so need no guard. Without a module
// option, TypeScript 6 and later emit ESM.
const emitsEsm = (
	ts: TypeScript,
	options: ts.CompilerOptions,
	file: ts.SourceFile
): boolean => {
	const { module } = options
	if (module === undefined) return Number.parseInt(ts.version, 10) >= 6
	if (
		module === ts.ModuleKind.Node16 ||
		module === ts.ModuleKind.Node18 ||
		module === ts.ModuleKind.Node20 ||
		module === ts.ModuleKind.NodeNext
	)
		return file.impliedNodeFormat === ts.ModuleKind.ESNext
	return (
		module === ts.ModuleKind.ES2015 ||
		module === ts.ModuleKind.ES2020 ||
		module === ts.ModuleKind.ES2022 ||
		module === ts.ModuleKind.ESNext ||
		module === ts.ModuleKind.Preserve
	)
}

// a named import fails to link in ESM when arktype/runtime doesn't export it,
// but tsc's CommonJS reads it off the module as undefined, which nothing else
// in a precompiled module checks, so only CommonJS output gets this guard. An
// ES import's own linking fails there, and a guard is a top-level statement,
// which would stop a bundler dropping a module whose exports go unused. Reusing
// the import's own identifier keeps tsc rewriting it to that read, whether or
// not the import is aliased.
const versionGuardsOf = (
	ts: TypeScript,
	factory: ts.NodeFactory,
	imports: readonly ts.ImportDeclaration[]
): ts.Statement[] =>
	imports.flatMap(({ importClause }) => {
		const bindings = importClause?.namedBindings
		if (!bindings || !ts.isNamedImports(bindings)) return []
		return bindings.elements
			.filter(({ name, propertyName }) =>
				(propertyName ?? name).text.startsWith(versionExportPrefix)
			)
			.map(({ name, propertyName }) =>
				factory.createIfStatement(
					factory.createStrictInequality(name, factory.createTrue()),
					factory.createThrowStatement(
						factory.createNewExpression(
							factory.createIdentifier("Error"),
							undefined,
							[
								factory.createStringLiteral(
									writeVersionMismatchMessage((propertyName ?? name).text)
								)
							]
						)
					)
				)
			)
	})

const versionExportPrefix = "precompiledForArktype_"

const rewriterOf =
	(
		ts: TypeScript,
		rewrites: (specifier: string) => boolean,
		onRewrite: () => void
	): ts.TransformerFactory<ts.SourceFile> =>
	context => {
		const specifierOf = (node: ts.Node) =>
			ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ?
				node.moduleSpecifier
			: (
				ts.isCallExpression(node) &&
				(node.expression.kind === ts.SyntaxKind.ImportKeyword ||
					(ts.isIdentifier(node.expression) &&
						node.expression.text === "require"))
			) ?
				node.arguments[0]
			:	undefined
		const visit = (node: ts.Node): ts.Node => {
			const specifier = specifierOf(node)
			if (
				!specifier ||
				!ts.isStringLiteral(specifier) ||
				!rewrites(specifier.text)
			)
				return ts.visitEachChild(node, visit, context)
			onRewrite()
			return ts.visitEachChild(
				node,
				child =>
					child === specifier ?
						context.factory.createStringLiteral("arktype/runtime")
					:	visit(child),
				context
			)
		}
		return file => ts.visitEachChild(file, visit, context)
	}

// errors written for size load a copy of arktype/schema's runtime in place of
// the one the modules ark emit writes import, which only a bundler or
// @ark/aot/node can swap in, so ark emit writes them for speed unless they're
// set to size, which it refuses. Validators are still written as optimize says
const emittedSettingsOf = (
	set: PrecompilePluginOptions
): PrecompilePluginOptions =>
	set.runtime === "arktype" || set.optimizeErrors !== undefined ?
		set
	:	{ ...set, optimizeErrors: "speed" }

export const writeEmittedVariantMessage = (variant: RuntimeVariant): string =>
	`A build with ${writeVariantOption(variant)} loads a copy of arktype/schema's runtime in place of the one arktype/runtime imports, which only a bundler or @ark/aot/node can do, so ark emit can't build with it${variant === "lean" ? '. Leave optimizeErrors unset, or set it to "speed", to emit what optimize: "size" writes otherwise' : ""}`

export const writeVersionMismatchMessage = (versionExport: string): string =>
	`This module needs arktype/runtime to export ${versionExport}, which it doesn't, so it was precompiled for another version of arktype. Rebuild it with ark emit.`

export const writeUnemittedMessage = (tsconfig: string): string =>
	`${tsconfig} emits no JavaScript for ark emit to precompile. Name the tsconfig tsc builds with --tsconfig.`
