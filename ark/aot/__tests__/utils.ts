import {
	precompileModule,
	Precompiler,
	renderDiagnostic,
	type ModuleAnalysis,
	type PrecompiledModule,
	type PrecompileHost,
	type PrecompileOptions
} from "@ark/aot"
import { fromHere } from "@ark/fs"
import { hasArkKind } from "arktype/schema"
import { spawnSync } from "node:child_process"
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync
} from "node:fs"
import type { Checker } from "@ark/aot/internal/declare.ts"
import type { Plugin } from "esbuild"
import { tmpdir } from "node:os"
import { dirname, join, posix } from "node:path"

const issuesPath = fromHere("..", "..", "schema", "shared", "issues.ts")

// a path under the directory the tests write their fixtures to: temp, or the
// one ARK_AOT_TEMP names, which `pnpm testAot --jobs` gives each shard it runs
// at once, so that two processes writing a fixture of the same name, as a
// file's slices or files sharing a helper here do, don't overwrite each
// other's. It stays inside __tests__, which the precompiler's fingerprint of
// its own code leaves out
export const tempPath = (...segments: string[]): string =>
	join(process.env.ARK_AOT_TEMP ?? fromHere("temp"), ...segments)

// an issues module for issues.ts, as each copy of @ark/schema/runtime bundles its own
export const issuesFrom = (file: string): Plugin => ({
	name: file,
	setup: pluginBuild =>
		pluginBuild.onResolve({ filter: /\/issues\.ts$/ }, args =>
			join(args.resolveDir, args.path) === issuesPath ?
				{ path: join(issuesPath, "..", file) }
			:	undefined
		)
})

// a bare specifier resolves to node_modules, which the build doesn't read
// its paths are POSIX's, though the precompiler joins them with \ on Windows
export const memoryHost = (files: Record<string, string>): PrecompileHost => ({
	resolve: (specifier, importer) =>
		specifier.startsWith(".") ?
			posix.join(posix.dirname(importer), specifier)
		:	`/node_modules/${specifier}/index.js`,
	readFile: path => files[path.split("\\").join("/")]
})

export const analyze = (
	source: string,
	files: Record<string, string> = {},
	opts?: PrecompileOptions
): ModuleAnalysis =>
	new Precompiler(
		memoryHost({ ...files, "/main.ts": source }),
		opts
	).analyzeSites(source, "/main.ts")

export const precompile = (
	source: string,
	files: Record<string, string> = {},
	opts?: PrecompileOptions
): PrecompiledModule =>
	precompileModule(
		source,
		"/main.ts",
		memoryHost({ ...files, "/main.ts": source }),
		opts
	)

// main.ts precompiled as a production bundle's scan writes it, having read
// each file as the whole program, so no factory checks what it reads
export const precompileProgram = (
	source: string,
	files: Record<string, string> = {},
	opts?: PrecompileOptions
): PrecompiledModule => {
	const all = { ...files, "/main.ts": source }
	const precompiler = new Precompiler(memoryHost(all), opts)
	precompiler.readProgram({ modules: modulesOf(all) })
	return precompiler.precompile(source, "/main.ts")
}

// the program a scan reads, which leaves out packages
const modulesOf = (files: Record<string, string>) =>
	Object.fromEntries(
		Object.entries(files).flatMap(([id, source]) =>
			id.includes("/node_modules/") ? [] : [[id, { source }]]
		)
	)

// each site's status, with its value's expression or why it is rejected
export const statusesOf = (
	source: string,
	files?: Record<string, string>,
	opts?: PrecompileOptions
): string[] => statusesIn(analyze(source, files, opts))

// main.ts's statuses, the build having read each file as the whole program,
// as a production bundle's scan or --emit does
export const programStatusesOf = (
	files: Record<string, string>,
	opts?: PrecompileOptions
): string[] => {
	const precompiler = new Precompiler(memoryHost(files), opts)
	precompiler.readProgram({ modules: modulesOf(files) })
	return statusesIn(precompiler.analyzeSites(files["/main.ts"], "/main.ts"))
}

const statusesIn = ({ sites }: ModuleAnalysis): string[] =>
	sites.map(site =>
		[
			`${site.line}:${site.column} ${site.status}${
				site.parseError ? ` (${site.parseError.message})`
				: hasArkKind(site.value, "root") ? ` ${site.value.expression}`
				: ""
			}`,
			...site.reasons
		].join("\n  ")
	)

export const diagnosticsOf = (
	source: string,
	files?: Record<string, string>,
	opts?: PrecompileOptions
): string[] => analyze(source, files, opts).diagnostics.map(renderDiagnostic)

// each site's status, with the inputs it compares or why it is rejected
export const inputsOf = (
	source: string,
	files?: Record<string, string>
): string[][] =>
	analyze(source, files).sites.map(site => [
		`${site.line}:${site.column} ${site.status}`,
		...(site.status === "rejected" ?
			site.reasons
		:	site.inputs.map(
				input => `${input.kind} ${[input.name, ...input.path].join(".")}`
			))
	])

// hashes, quoted 8-char ids and configuration fingerprints. hashOf writes 8
// to 14 characters, so where only a hash goes, a shorter one is read too
const hashPattern =
	/(?<![\da-z])(\$ark\$*|ark\$+)?((?=[\da-z]*\d)(?:[\da-z]{12,}|(?<=\$ark|(?<!\$)ark\$|~arktype\/)[\da-z]{8,}|(?<=")[\da-z]{8}(?="))|(?<=")(?=[\d_a-z]*\d)[\da-z]+_[\da-z]+(?="))(?![\da-z])/g

// hashes change with the runtime's source, so they're numbered in order
export const normalized = <code extends string | string[]>(
	code: code
): code => {
	const indexByHash: Record<string, number> = {}
	const normalize = (s: string) =>
		s
			.replace(
				hashPattern,
				(_, prefix: string | undefined, hash: string) =>
					`${prefix ?? ""}#${(indexByHash[hash] ??= Object.keys(indexByHash).length)}`
			)
			// named by the version, which a release changes
			.replace(/precompiledForArktype_\w+/g, "precompiledForArktype_$version")
	return (
		typeof code === "string" ?
			normalize(code)
		:	code.map(normalize)) as never
}

// a package under node_modules, which git ignores, so tests write it
export const packageFiles = (
	name: string,
	files: Record<string, string>,
	manifest: object = {},
	dir = `node_modules/${name}`
): Record<string, string> => ({
	[`${dir}/package.json`]: JSON.stringify({
		name,
		version: "1.0.0",
		type: "module",
		exports: "./index.js",
		...manifest
	}),
	...Object.fromEntries(
		Object.entries(files).map(([path, text]) => [`${dir}/${path}`, text])
	)
})

// a program importing a package that opts in. Its package is written beside
// the committed program as each file using it loads, which `pnpm testAot
// --jobs` may do in several processes while another builds the program, so
// it's written as writeFixtureInPlace does
export const writeLibrary = (): string =>
	writeFixtureInPlace(
		packageFiles(
			"tagged",
			{
				"index.js":
					'import { type } from "arktype"\n\nexport const Tagged = type({ tag: "string" })\n'
			},
			{ ark: { aot: true } }
		),
		fromHere("library")
	)

// errors "none" programs, reads/ importing a package importing @ark/schema
export const writeUndetailed = (): string =>
	writeFixture(
		{
			"main.ts": `import { type } from "arktype"

const T = type({ a: "string", b: "string.json.parse" })
const errors = T({ a: 1, b: "[" })
console.log(errors instanceof type.errors, String(errors))
console.log(JSON.stringify(T({ a: "a", b: "[1]" })))
try {
	T.assert({ a: 1 })
} catch (e) {
	console.log(String(e), (e as { arkErrors?: unknown }).arkErrors instanceof type.errors)
}
`,
			"reads/main.ts": 'import { reads } from "reads"\n\nconsole.log(reads)\n',
			...packageFiles("reads", {
				"index.js":
					'import { hasArkKind } from "arktype/schema"\n\nexport const reads = typeof hasArkKind\n',
				"index.d.ts": "export declare const reads: string\n"
			})
		},
		tempPath("undetailed")
	)

// what that program logs, its errors saying only that data is invalid
export const undetailedOutput = `true is invalid
{"a":"a","b":[1]}
TraversalError: is invalid true
`

const tempDirs: string[] = []

// a run that fails keeps what it wrote, printing where
process.once("exit", code => {
	if (code && tempDirs.length) console.error(`kept ${tempDirs.join(", ")}`)
	else for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
})

export const tempDir = (
	prefix = "ark-precompile-",
	parent = tmpdir()
): string => {
	// as bundlers write it: through macOS's /var symlink and Windows' 8.3 names
	const dir = realpathSync.native(mkdtempSync(join(parent, prefix)))
	// a project of its own, so nothing reading the nearest package.json walks
	// above it, e.g. into a package.json left in the temp dir
	writeFileSync(join(dir, "package.json"), "{}")
	tempDirs.push(dir)
	return dir
}

export const writeFixture = (
	files: Record<string, string>,
	root = tempDir()
): string => {
	for (const path in files) {
		mkdirSync(dirname(join(root, path)), { recursive: true })
		writeFileSync(join(root, path), files[path])
	}
	return root
}

// a fixture written where another process may read it at once: a file that
// already reads as given is left alone, and one that doesn't is written beside
// it, then renamed into place, so a reader never sees it cut short
const writeFixtureInPlace = (
	files: Record<string, string>,
	root: string
): string => {
	for (const path in files) {
		const target = join(root, path)
		if (readIfExists(target) === files[path]) continue
		mkdirSync(dirname(target), { recursive: true })
		const written = `${target}.${process.pid}.tmp`
		writeFileSync(written, files[path])
		renameSync(written, target)
	}
	return root
}

const readIfExists = (path: string) => {
	try {
		return readFileSync(path, "utf8")
	} catch {
		return
	}
}

// runs a bundle as an ES module
export const runBundle = (js: string) =>
	spawnSync(process.execPath, ["--input-type=module"], {
		input: js,
		encoding: "utf8"
	})

// what a bundle logs
export const run = (js: string): string => runBundle(js).stdout

export const runPlain = (cwd: string, ...args: string[]): string =>
	spawnSync(
		process.execPath,
		["--conditions", "ark-ts", ...(args.length ? args : ["main.ts"])],
		{ cwd, encoding: "utf8" }
	).stdout

export const runCli = (cwd: string, ...args: string[]) =>
	spawnSync(
		process.execPath,
		["--conditions", "ark-ts", fromHere("..", "cli.ts"), ...args],
		{ cwd, encoding: "utf8" }
	)

// each export a consumer reads as another type than its source's
// declarations are keyed by TypeScript's paths, which use / on Windows too
export const tsPath = (path: string): string => path.split("\\").join("/")

// each export a consumer reads as another type than its source's, and each
// error TypeScript reports in a declaration
export const inexactExportsOf = (
	fixture: string,
	checks: Record<string, string>,
	checker?: Checker
): string[] => {
	const lines = [
		"type eq<l, r> = (<_>() => _ extends l ? 1 : 2) extends <_>() => _ extends r ? 1 : 2 ? true : false",
		"type inferOf<t> = t extends { infer: infer o; inferIn: infer i } ? [o, i] : t"
	]
	const exportsByLine = lines.map(() => "")
	const check = (name: string, comparison: string) => {
		exportsByLine.push(name)
		lines.push(`export const _${lines.length}: ${comparison} = true`)
	}
	const src = join(fixture, "src")
	for (const file of readdirSync(src, {
		recursive: true,
		encoding: "utf8"
	}).map(tsPath)) {
		if (!file.endsWith(".ts")) continue
		const module = file.slice(0, -3)
		const id = module.replace(/\//g, "_")
		exportsByLine.push("", "")
		lines.push(
			`import type * as ${id}Source from "./src/${file}"`,
			`import type * as ${id}Declared from "./out/${module}.js"`
		)
		const source = readFileSync(join(src, file), "utf8")
		for (const [, name] of source.matchAll(
			/^export (?:const|function) (\w+)/gm
		)) {
			check(
				`${module}.${name}`,
				`eq<inferOf<typeof ${id}Declared.${name}>, inferOf<typeof ${id}Source.${name}>>`
			)
		}
	}
	for (const name in checks) check(name, checks[name])
	try {
		const cli = runCli(
			fixture,
			"--declare",
			...(checker ? ["--checker", checker] : [])
		)
		if (cli.error) throw cli.error
		if (cli.status !== 0) {
			throw new Error(
				cli.stderr ||
					cli.stdout ||
					`arktype-precompile exited with ${cli.status ?? cli.signal}`
			)
		}
		writeFileSync(join(fixture, "consumer.ts"), lines.join("\n"))
		const { compilerOptions } = JSON.parse(
			readFileSync(join(fixture, "tsconfig.json"), "utf8")
		)
		writeFileSync(
			join(fixture, "tsconfig.consumer.json"),
			JSON.stringify({
				compilerOptions: {
					...compilerOptions,
					noEmit: true,
					skipLibCheck: false,
					skipDefaultLibCheck: true,
					rootDir: undefined,
					types: ["node"]
				},
				files: ["consumer.ts"]
			})
		)
		const tsc = spawnSync(
			process.execPath,
			[
				fromHere("..", "..", "..", "node_modules", "typescript", "bin", "tsc"),
				"-p",
				"tsconfig.consumer.json"
			],
			{ cwd: fixture, encoding: "utf8" }
		)
		if (tsc.error) throw tsc.error
		const inexact = [
			...tsc.stdout.matchAll(/^(consumer\.ts|out\/[^(]+)\((\d+),.*$/gm)
		].map(([text, file, line]) =>
			file === "consumer.ts" ? exportsByLine[+line - 1] || text : text
		)
		if (tsc.status !== 0 && !inexact.length) {
			throw new Error(
				tsc.stderr ||
					tsc.stdout ||
					`tsc exited with ${tsc.status ?? tsc.signal}`
			)
		}
		return inexact
	} finally {
		rmSync(join(fixture, "out"), { recursive: true, force: true })
		rmSync(join(fixture, "consumer.ts"), { force: true })
		rmSync(join(fixture, "tsconfig.consumer.json"), { force: true })
	}
}

// Bun is optional, so its tests run where it is installed, as CI requires
export const hasBun = (): boolean => {
	if (spawnSync("bun", ["--version"]).status === 0) return true
	if (process.env.CI) throw new Error("CI must install Bun to run its tests")
	return false
}

// runs fn in a process whose arktype has neither a configuration nor a Type
export const inFreshProcess = <args extends unknown[], result>(
	fn: (...args: args) => result,
	args = [] as unknown[] as args,
	cwd = fromHere()
): Awaited<result> => {
	const passed = args.map(arg =>
		typeof arg === "function" ? String(arg) : JSON.stringify(arg)
	)
	const { error, status, signal, stdout, stderr } = spawnSync(
		process.execPath,
		["--conditions", "ark-ts", "--input-type=module"],
		{
			cwd,
			encoding: "utf8",
			input: `console.log(JSON.stringify(await (${fn})(${passed.join(", ")})))`
		}
	)
	if (error) throw error
	if (status !== 0)
		throw new Error(stderr || `inFreshProcess exited with ${status ?? signal}`)
	return JSON.parse(stdout)
}
