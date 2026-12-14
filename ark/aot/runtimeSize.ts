import type { StandaloneModules } from "arktype/internal/standalone.ts"
import { readFileSync } from "node:fs"
import { createRequire, isBuiltin } from "node:module"
import { gzipSync } from "node:zlib"
import { visitorKeys, type Node } from "oxc-parser"
import { SourceModule } from "./module.ts"
import { typeKeys, type Binding } from "./scope.ts"
import { compactedOf, minifiedLengthOf, runtimeReadsOf } from "./smaller.ts"

// resolved as the precompiler's own arktype resolves it
let runtimeFile: string | undefined

const runtimeFileOf = () =>
	(runtimeFile ??= resolvedFileOf("arktype/runtime", import.meta.url))

/** about the length a minifier leaves of modules and the runtime they read */
export const minifiedSizeOf = ({
	code,
	modules
}: Pick<StandaloneModules, "code" | "modules">): number => {
	const text = [code, ...Object.values(modules)].join("\n")
	return (
		minifiedLengthOf(text) +
		reachedLengthOf(runtimeFileOf(), runtimeReadsOf(text))
	)
}

export type ProgramSizes = {
	min: number
	gzip: number
}

/**
 * about the length a minifier leaves of a program: its code, and what that
 * reaches of its modules and the runtime, each declaration once, as a bundler
 * drops what nothing reads, like the Apply of a validator read only for
 * allows. And about what gzip leaves of that, which is what a browser
 * downloads: of one text where the program is one chunk, or where its sites
 * load apart, of each site with what it alone reaches, and of what more
 * than one share, as a bundler splits them into chunks each gzipped alone.
 * Compiled code gzips small for repeating itself, which it does only within
 * a chunk: gzipped as one text, a page's compiled code is counted as
 * repeating every other page's
 */
export const programSizesOf = (
	written: WrittenModules,
	loadsApart = false
): ProgramSizes => {
	const { code, codeText, reached, sites } = programReachOf(written)
	let min = code
	for (const declared of reached) min += declared.length
	if (!loadsApart) {
		let text = codeText
		for (const declared of reached) text += declared.text + "\n"
		return { min, gzip: gzippedLengthOf(text) }
	}
	const readers = new Map<Declared, number>()
	for (const site of sites) {
		for (const declared of site.reached)
			readers.set(declared, (readers.get(declared) ?? 0) + 1)
	}
	let gzip = 0
	for (const site of sites) {
		let text = site.code
		for (const declared of site.reached)
			if (readers.get(declared) === 1) text += declared.text + "\n"
		gzip += gzippedLengthOf(text)
	}
	let shared = ""
	for (const declared of reached)
		if (readers.get(declared) !== 1) shared += declared.text + "\n"
	return { min, gzip: gzip + gzippedLengthOf(shared) }
}

const gzippedLengthOf = (code: string): number =>
	gzipSync(compactedOf(code)).length

type WrittenModules = Record<
	string,
	Pick<StandaloneModules, "code" | "modules">
>

type ProgramReach = {
	// about the length a minifier leaves of the program's own code
	code: number
	codeText: string
	reached: Set<Declared>
	// each site's code and what its imports reach
	sites: SiteReach[]
}

type SiteReach = {
	code: string
	reached: Set<Declared>
}

// a program's code's length, and what that reaches of its modules and the runtime
const programReachOf = (written: WrittenModules): ProgramReach => {
	const program = `\0${++programs}:`
	for (const id in written) {
		for (const specifier in written[id].modules)
			virtualSources.set(program + specifier, written[id].modules[specifier])
	}
	let length = 0
	let text = ""
	const reached = new Set<Declared>()
	const sites: SiteReach[] = []
	try {
		for (const id in written) {
			const { code } = written[id]
			length += minifiedLengthOf(code)
			text += code
			const site = moduleAt(program + id, code)
			const siteReach: SiteReach = { code, reached: new Set() }
			for (const declared of reachedBy(site.id, importedNamesOf(site))) {
				reached.add(declared)
				siteReach.reached.add(declared)
			}
			sites.push(siteReach)
		}
	} finally {
		for (const file in modulesByFile) if (file.startsWith(program)) forget(file)
		for (const file of virtualSources.keys())
			if (file.startsWith(program)) virtualSources.delete(file)
	}
	const codeText = text
	for (const declared of reached) text += declared.text
	for (const declared of reachedBy(runtimeFileOf(), runtimeReadsOf(text)))
		reached.add(declared)
	return { code: length, codeText, reached, sites }
}

// a program's modules, read by the specifiers its code imports them by
const virtualSources = new Map<string, string>()
let programs = 0

// what a site imports from a program's modules, each by its local name
const importedNamesOf = (site: SourceModule): string[] =>
	Object.keys(site.scopes.root.bindings).filter(name => {
		const binding = site.scopes.root.bindings[name]
		return (
			binding.kind === "import" &&
			!!declaredAs(binding)?.module.id.startsWith("\0")
		)
	})

const forget = (file: string) => {
	const { bindings } = modulesByFile[file].scopes.root
	for (const name in bindings) declaredByBinding.delete(bindings[name])
	delete modulesByFile[file]
}

/**
 * about the length a minifier leaves of the declarations a module's exports
 * reach through its imports, private helpers too, each counted once
 */
export const reachedLengthOf = (
	file: string | undefined,
	names: Iterable<string>
): number => {
	let length = 0
	for (const declared of reachedBy(file, names)) length += declared.length
	return length
}

export interface RuntimeReaches {
	lengths: number[]
	// the indices of the lengths each export reaches
	reached: Record<string, number[]>
}

/** what minifiedSizeOf counts of the runtime, for code that can't read it */
export const runtimeReachesOf = (names: Iterable<string>): RuntimeReaches => {
	const indices = new Map<Declared, number>()
	const lengths: number[] = []
	const reached: Record<string, number[]> = {}
	for (const name of names) {
		reached[name] = [...reachedBy(runtimeFileOf(), [name])].map(declared => {
			let index = indices.get(declared)
			if (index === undefined)
				indices.set(declared, (index = lengths.push(declared.length) - 1))
			return index
		})
	}
	return { lengths, reached }
}

/**
 * the names of the declarations a module's exports reach that read themselves
 * through another. A minifier that counts references, as Next.js 16.0's does
 * through a chunk holding a direct eval, drops none of them once nothing else
 * reads one, nor anything they reach
 */
export const reachedCyclesOf = (
	file: string | undefined,
	names: Iterable<string>
): string[] => {
	const cyclic: string[] = []
	for (const declared of reachedBy(file, names)) {
		const reached = new Set<Declared>()
		for (const read of readsOf(declared)) reachFrom(read, reached)
		if (reached.has(declared)) cyclic.push(declared.binding.name)
	}
	return cyclic.sort()
}

/** those of the runtime */
export const runtimeCyclesOf = (names: Iterable<string>): string[] =>
	reachedCyclesOf(runtimeFileOf(), names)

const reachedBy = (
	file: string | undefined,
	names: Iterable<string>
): Set<Declared> => {
	const reached = new Set<Declared>()
	for (const name of names) {
		const declared = exportedBy(file, name) ?? localOf(file, name)
		if (declared) reachFrom(declared, reached)
	}
	return reached
}

const reachFrom = (declared: Declared, reached: Set<Declared>): void => {
	if (reached.has(declared)) return
	reached.add(declared)
	for (const read of readsOf(declared)) reachFrom(read, reached)
}

interface Declared {
	binding: Binding
	module: SourceModule
	text: string
	length: number
	reads?: Declared[]
}

const localOf = (file: string | undefined, name: string) => {
	const binding = file && modulesByFile[file]?.scopes.root.bindings[name]
	return binding ? declaredAs(binding) : undefined
}

const modulesByFile: Record<string, SourceModule> = {}
const declaredByBinding = new Map<Binding, Declared>()

const moduleAt = (file: string, source?: string): SourceModule => {
	if (modulesByFile[file]) return modulesByFile[file]
	const module = (modulesByFile[file] = new SourceModule(
		file,
		source ?? virtualSources.get(file) ?? readFileSync(file, "utf8"),
		file
	))
	const { bindings } = module.scopes.root
	// each name a pattern declares is one declaration, counted once
	const byDeclaration = new Map<Node, Declared>()
	for (const name in bindings) {
		const binding = bindings[name]
		let declared = byDeclaration.get(binding.declaration)
		if (!declared) {
			const text = javaScriptOf(module, binding.declaration)
			declared = { binding, module, text, length: minifiedLengthOf(text) }
			byDeclaration.set(binding.declaration, declared)
		}
		declaredByBinding.set(binding, declared)
	}
	return module
}

const resolvedFileOf = (
	specifier: string,
	importer: string
): string | undefined => {
	// a program's module, as its code imports it
	if (importer.startsWith("\0")) {
		const program = importer.slice(0, importer.indexOf(":") + 1)
		if (virtualSources.has(program + specifier)) return program + specifier
		importer = import.meta.url
	}
	if (isBuiltin(specifier)) return
	try {
		const resolved = createRequire(importer).resolve(specifier)
		return isBuiltin(resolved) ? undefined : resolved
	} catch {
		// e.g. a package without a require condition, whose code isn't counted
		return
	}
}

const exportedBy = (
	file: string | undefined,
	name: string
): Declared | undefined => {
	if (!file) return
	const { scopes } = moduleAt(file)
	const entry = scopes.exportsByName[name]
	if (entry?.kind === "binding") return declaredAs(entry.binding)
	if (entry?.kind === "reexport")
		return exportedBy(resolvedFileOf(entry.specifier, file), entry.name)
	if (entry) return
	for (const specifier of scopes.starExports) {
		const declared = exportedBy(resolvedFileOf(specifier, file), name)
		if (declared) return declared
	}
}

const declaredAs = (binding: Binding): Declared | undefined => {
	const declared = declaredByBinding.get(binding)
	if (!declared || binding.kind !== "import") return declared
	const specifier = binding.declaration
	// a namespace import's module isn't counted
	if (
		specifier.type !== "ImportSpecifier" ||
		specifier.parent?.type !== "ImportDeclaration"
	)
		return
	return exportedBy(
		resolvedFileOf(specifier.parent.source.value, declared.module.id),
		specifier.imported.type === "Identifier" ?
			specifier.imported.name
		:	specifier.imported.value
	)
}

const readsOf = (declared: Declared): Declared[] => {
	if (declared.reads) return declared.reads
	const { binding, module } = declared
	const { start, end } = binding.declaration
	const reads: Declared[] = (declared.reads = [])
	for (const reference of module.scopes.references) {
		const read = reference.binding
		if (
			read &&
			read !== binding &&
			read.scope === module.scopes.root &&
			reference.id.start >= start &&
			reference.id.end <= end
		) {
			const readDeclared = declaredAs(read)
			if (readDeclared) reads.push(readDeclared)
		}
	}
	return reads
}

// a runtime read from source, as in this repo, is minified once its types are stripped
const javaScriptOf = (module: SourceModule, declaration: Node): string => {
	const code = module.textOf(declaration)
	if (!/\.[cm]?tsx?$/.test(module.id)) return code
	const chars = code.split("")
	const blank = ({ start, end }: Node) => {
		for (let i = start; i < end; i++) chars[i - declaration.start] = " "
	}
	const visit = (node: Node) => {
		if (
			(node.type === "PropertyDefinition" && node.declare) ||
			node.type === "TSIndexSignature" ||
			node.type === "TSDeclareFunction" ||
			node.type.startsWith("TSAbstract")
		)
			return blank(node)
		for (const k of visitorKeys[node.type] ?? []) {
			const child = (node as never)[k] as Node | (Node | null)[] | null
			for (const item of Array.isArray(child) ? child : [child]) {
				if (!item) continue
				if (k in typeKeys) blank(item)
				else visit(item)
			}
		}
	}
	visit(declaration)
	return chars.join("")
}
