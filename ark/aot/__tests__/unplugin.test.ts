import { attest, contextualize } from "@ark/attest"
import { fromHere } from "@ark/fs"
import { AnswerCache } from "@ark/aot/internal/cache.ts"
import {
	emitDeclarations,
	writeDeclareFrameworkMessage,
	writeDeclaredOutsideMessage
} from "@ark/aot/internal/declare.ts"
import {
	writeStandaloneDependencyMessage,
	withAllowUnsafe,
	unbundledMessage,
	writeBundledDependentMessage,
	writeBundledExternalMessage,
	writeExternalizedMessage,
	writeNextExternalMessage,
	writeFilelessImportMessage,
	writeLaterLoaderCommonJsMessage,
	writeLoadedFirstMessage,
	writePrecompiledDependencyMessage,
	writeUncachedModuleMessage,
	writeUntransformedImportMessage,
	writeUnwrittenModuleMessage,
	writeWatchedSettingsMessage
} from "@ark/aot/internal/messages.ts"
import {
	writeEntryHelperMessage,
	writeUntransformedHelperMessage
} from "@ark/aot/internal/scan.ts"
import { precompile, type PrecompileUnpluginOptions } from "@ark/aot/unplugin"
import {
	context,
	build as esbuild,
	transformSync,
	type BuildOptions,
	type Plugin
} from "esbuild"
import { spawnSync } from "node:child_process"
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from "node:fs"
import { basename, isAbsolute, join, relative, sep } from "node:path"
import { stripVTControlCharacters } from "node:util"
import { Worker } from "node:worker_threads"
import { rollup, watch, type Plugin as RollupPlugin } from "rollup"
import {
	createBuilder,
	createServer,
	createServerModuleRunner,
	build as viteBuild,
	defaultClientConditions,
	defaultServerConditions,
	normalizePath,
	type InlineConfig,
	type Plugin as VitePlugin,
	type Rolldown
} from "vite"
import { rspack } from "@rspack/core"
import { startVitest } from "vitest/node"
import webpack, { type Stats } from "webpack"
import { configureAfterTypeMessage } from "arktype/schema"
import {
	writeCreatedBeforeConfigureMessage,
	writtenConfigMessage
} from "arktype/schema/runtime"
import {
	packageFiles,
	run,
	runBundle,
	runPlain,
	tempDir,
	tempPath,
	undetailedOutput,
	writeFixture,
	writeLibrary,
	writeUndetailed
} from "./utils.ts"

const app = fromHere("app")
const configured = fromHere("configured")
const firstConfigured = fromHere("firstConfigured")
const messaged = fromHere("messaged")
const mutatingConfigured = fromHere("mutatingConfigured")
const library = writeLibrary()
const undetailed = writeUndetailed()

// arktype's packages resolve to their source in this repo
const conditions = ["ark-ts"]

const viteConfig = (
	opts?: PrecompileUnpluginOptions,
	root = app
): InlineConfig => ({
	root,
	configFile: false,
	logLevel: "silent",
	plugins: opts ? [precompile.vite({ ...opts, conditions })] : [],
	resolve: { conditions: [...conditions, ...defaultClientConditions] },
	ssr: {
		resolve: {
			conditions: [...conditions, ...defaultServerConditions],
			externalConditions: conditions
		}
	}
})

const restoreNodeEnv = (env: string | undefined) => {
	if (env === undefined) delete process.env.NODE_ENV
	else process.env.NODE_ENV = env
}

// Vite reads its mode from NODE_ENV, which its first run in a process sets
const withNodeEnv = async <t>(env: string, run: () => Promise<t>) => {
	const { NODE_ENV } = process.env
	process.env.NODE_ENV = env
	try {
		return await run()
	} finally {
		restoreNodeEnv(NODE_ENV)
	}
}

// Vitest sets NODE_ENV only where nothing has, as a build earlier in the file does
const runVitest = (
	root: string,
	opts: PrecompileUnpluginOptions,
	env: Record<string, string> = {},
	fsModuleCachePath?: string
) =>
	withNodeEnv("test", async () => {
		const vitest = await startVitest(
			[],
			{
				root,
				config: false,
				watch: false,
				reporters: [],
				testTimeout: 60_000,
				env,
				...(fsModuleCachePath && { fsModuleCache: true, fsModuleCachePath })
			},
			viteConfig(opts, root)
		)
		await vitest.close()
		return vitest.state
	})

// how many of a run's tests failed and passed
const outcomesOf = (state: Awaited<ReturnType<typeof runVitest>>) => ({
	failed: state.getCountOfFailedTests(),
	passed: state
		.getFiles()
		.flatMap(file => file.tasks)
		.filter(task => task.result?.state === "pass").length
})

const bundlers = {
	vite: async (opts?: PrecompileUnpluginOptions, root = app) => {
		const [{ output }] = (await viteBuild({
			...viteConfig(opts, root),
			build: {
				write: false,
				minify: true,
				lib: { entry: "main.ts", formats: ["es"] }
			}
		})) as Rolldown.RolldownOutput[]
		return output[0].code
	},
	esbuild: async (
		opts?: PrecompileUnpluginOptions,
		root = app,
		minify = true
	) => {
		const { outputFiles } = await esbuild({
			entryPoints: [join(root, "main.ts")],
			bundle: true,
			write: false,
			format: "esm",
			minify,
			conditions,
			logLevel: "silent",
			plugins: opts ? [precompile.esbuild({ ...opts, conditions })] : []
		})
		return outputFiles[0].text
	}
}

interface RawHooks {
	webpack(compiler: {
		options: {
			cache: object | false
			mode?: string
			module: { rules: object[] }
		}
		hooks: { compilation: { tap(): void }; thisCompilation: { tap(): void } }
	}): void
	resolveId: {
		handler(
			this: object,
			id: string,
			importer: string
		): Promise<string | undefined>
	}
	transform: {
		handler(this: object, code: string, id: string): Promise<{ code: string }>
	}
	load: { handler(id: string): string | undefined }
}

// each thread a process starts takes the next id
const nextThreadId = () => {
	const worker = new Worker("", { eval: true })
	void worker.terminate()
	return worker.threadId
}

// a minified class prints its error's name, as `ce [ParseError]: `
const thrownBy = (js: string) =>
	/^(?:[\w$]+ \[)?\w*Error]?: (.*)$/m.exec(runBundle(js).stderr)?.[1]

const fakePackage = (
	path: string,
	name: string,
	version: string,
	manifest: object = {}
) =>
	packageFiles(
		name,
		{
			"index.js":
				"export const type = () => {}\nexport class ArkErrors {}\nexport const registerPrecompiledUnits = () => {}\n"
		},
		{
			version,
			...manifest,
			exports: {
				".": "./index.js",
				"./runtime": "./index.js",
				"./internal": "./index.js",
				"./*": "./*"
			}
		},
		path
	)

// the versions the precompiler runs on
const versionOf = (dir: string): string =>
	JSON.parse(readFileSync(fromHere("..", "..", dir, "package.json"), "utf8"))
		.version
const arktypeVersion = versionOf("type")
const schemaVersion = versionOf("schema")

// declarations are keyed by TypeScript's paths, which use / on Windows too
const tsPath = (path: string) => path.split(sep).join("/")

// where a package the precompiler runs on is, from the program's root, as
// messages print it
const ownPath = (dir: string) =>
	relative(dependencies, fromHere("..", "..", dir))
		.split(sep)
		.join("/")

const versionHint =
	"A precompiled validator is written for the arktype it was built with. Install one version of each, so @ark/aot imports what the program does."

// a program whose packages import arktype, one of them from a copy of its own
const dependencyFiles = {
	...fakePackage("node_modules/arktype", "arktype", arktypeVersion),
	...fakePackage(
		"node_modules/arktype/node_modules/@ark/schema",
		"@ark/schema",
		schemaVersion
	),
	...fakePackage("node_modules/@ark/schema", "@ark/schema", "0.1.0"),
	...fakePackage("node_modules/shared", "shared", "1.0.0"),
	"node_modules/shared/index.js":
		'import { type } from "arktype"\nexport const shared = typeof type\n',
	"node_modules/shared/other.js":
		'import { type } from "arktype"\nexport const other = typeof type\n',
	// as @hono/arktype-validator, which reads only `type.errors`
	...fakePackage("node_modules/adapter", "adapter", "1.0.0"),
	"node_modules/adapter/index.js":
		'import { type, ArkErrors } from "arktype"\nexport const failed = out => out instanceof type.errors || out instanceof ArkErrors\nexport const shadowed = type => type.string\n',
	"adapter.ts":
		'import { failed, shadowed } from "adapter"\nconsole.log(failed, shadowed)\n',
	...fakePackage("node_modules/forked", "forked", "1.0.0"),
	...fakePackage(
		"node_modules/forked/node_modules/arktype",
		"arktype",
		"2.1.0"
	),
	"node_modules/forked/index.js":
		'import { type } from "arktype"\nexport const forked = typeof type\n',
	// a workspace that upgraded arktype without @ark/aot
	...fakePackage("upgraded/node_modules/arktype", "arktype", "9.0.0", {
		arkAotVersion: "9.1.0"
	}),
	"upgraded/main.ts":
		'import { type } from "arktype"\nexport const T = type("string")\n',
	...fakePackage("node_modules/prebuilt", "prebuilt", "1.0.0"),
	"node_modules/prebuilt/index.js":
		'import { registerPrecompiledUnits } from "arktype/runtime"\nexport const prebuilt = typeof registerPrecompiledUnits\n',
	"node_modules/prebuilt/other.js":
		'import { registerPrecompiledUnits } from "arktype/runtime"\nexport const other = typeof registerPrecompiledUnits\n',
	"prebuilt.ts":
		'import { prebuilt } from "prebuilt"\nimport { other } from "prebuilt/other.js"\nconsole.log(prebuilt, other)\n',
	"shared.ts":
		'import { shared } from "shared"\nimport { other } from "shared/other.js"\nconsole.log(shared, other)\n',
	"forked.ts":
		'import { type } from "arktype"\nimport { forked } from "forked"\nexport const T = type("string")\nconsole.log(forked)\n',
	"schema.ts":
		'import "@ark/schema"\nimport { type } from "arktype"\nexport const T = type("string")\n'
}

let dependencies: string

const buildDependency = async (
	entry: string,
	opts: PrecompileUnpluginOptions = {}
) => {
	const result = await esbuild({
		entryPoints: [join(dependencies, entry)],
		absWorkingDir: dependencies,
		bundle: true,
		write: false,
		format: "esm",
		logLevel: "silent",
		plugins: [precompile.esbuild({ ...opts, cwd: dependencies })]
	}).catch((e: { errors: { text: string }[] }) => e)
	const relativeTo = (messages: { text: string }[]) =>
		messages.map(({ text }) => text.split(`${dependencies}/`).join(""))
	return {
		errors: relativeTo(result.errors),
		warnings: "warnings" in result ? relativeTo(result.warnings) : []
	}
}

// written while parsing a definition, which a standalone build never does
const parserMessage = "is unresolvable"

const cycles: Record<string, PrecompileUnpluginOptions["members"]> = {
	cycle: undefined,
	cycleFirst: { expression: true, json: true },
	cycleArrow: { json: true },
	// throws a ParseError, as arktype does, so its builds allow it
	setInStep: { expression: true }
}

contextualize(function (this: Mocha.Suite) {
	this.timeout(60_000)

	before(() => {
		dependencies = writeFixture(dependencyFiles)
	})

	// so the processes later suites spawn don't inherit the mode a build set
	const { NODE_ENV } = process.env
	after(() => restoreNodeEnv(NODE_ENV))

	const expected = runPlain(app)

	for (const [name, bundle] of Object.entries(bundlers)) {
		it(`${name} standalone or cache`, async () => {
			const withArktype = await bundle()
			const standalone = await bundle({})
			attest(run(standalone)).equals(expected)
			attest([
				withArktype.includes(parserMessage),
				standalone.includes(parserMessage)
			]).equals([true, false])
			attest(run(await bundle({ runtime: "arktype" }))).equals(expected)
		})

		it(`${name} configured`, async () => {
			const opts = { cwd: configured, config: "config.ts" }
			const standalone = await bundle(opts, configured)
			attest(run(standalone)).equals(runPlain(configured))
			attest(standalone.includes(parserMessage)).equals(false)
			attest(
				run(await bundle({ ...opts, runtime: "arktype" }, configured))
			).equals(runPlain(configured))
			attest(
				run(await bundle({ cwd: messaged, config: "config.ts" }, messaged))
			).equals(runPlain(messaged))
		})
	}

	// a production build doesn't check a read precedes what it reads
	for (const minify of [true, false]) {
		it(`esbuild ${minify ? "" : "unminified "}import cycles`, async () => {
			for (const [fixture, members] of Object.entries(cycles)) {
				const root = fromHere(fixture)
				const opts = { cwd: root, members, allowUnsafe: true }
				attest(
					run(
						await bundlers.esbuild(
							minify ? { ...opts, creationChecks: "types" } : opts,
							root,
							minify
						)
					)
				).equals(runPlain(root))
			}
		})
	}

	it("esbuild runtime islands", async () => {
		const islands = fromHere("islands")
		const standalone = await bundlers.esbuild(
			{ cwd: islands, config: "config.ts" },
			islands
		)
		attest(run(standalone)).equals(runPlain(islands))
		attest(standalone.includes(parserMessage)).equals(true)
	})

	it("esbuild packages that opt in", async () => {
		const standalone = await bundlers.esbuild({ cwd: library }, library)
		attest(run(standalone)).equals(runPlain(library))
		attest(standalone.includes(parserMessage)).equals(false)
	})

	// a package the build precompiles imports the runtime as it transforms it,
	// which isn't a package shipping what another build precompiled
	it("packages that opt in, inline", async () => {
		const standalone = await bundlers.esbuild(
			{ cwd: library, inline: true },
			library
		)
		attest(run(standalone)).equals(runPlain(library))
		attest(
			run(await bundlers.vite({ cwd: library, inline: true }, library))
		).equals(runPlain(library))
	})

	// the package's inline import of arktype/runtime resolves as main.ts's import of arktype does, where Vite keeps a path the plugin's resolver expands, as it does an 8.3 name on Windows
	it("vite packages that opt in, inline, through a symlink", async () => {
		const config = viteConfig({ cwd: library, inline: true }, library)
		const [{ output }] = (await viteBuild({
			...config,
			resolve: { ...config.resolve, preserveSymlinks: true },
			build: {
				write: false,
				minify: true,
				lib: { entry: "main.ts", formats: ["es"] }
			}
		})) as Rolldown.RolldownOutput[]
		attest(run(output[0].code)).equals(runPlain(library))
	})

	it("esbuild static introspection", async () => {
		const introspected = fromHere("introspected")
		const standalone = await bundlers.esbuild(
			{ cwd: introspected, members: { toJsonSchema: true } },
			introspected
		)
		attest(run(standalone)).equals(runPlain(introspected))
	})

	it("esbuild writes a schema with a library's fallback, as arktype does", async () => {
		const root = writeFixture(
			{
				// as hono-openapi and @orpc/arktype convert a Type they're passed
				"main.ts": `import { type } from "arktype"

const User = type({ name: "string", "tags?": "string[]" })
const Task = type({
	id: "string.integer.parse",
	createdAt: "Date | null",
	at: type("Date").describe("when")
}).narrow(() => true)

const convert = (t: typeof User | typeof Task, opts: object) => {
	try {
		return t.toJsonSchema(opts)
	} catch (e) {
		return String(e)
	}
}

// hono-openapi's, and @orpc/arktype's
const keepBase = (ctx: { base: object }) => ctx.base
const date = { date: (ctx: { base: object }) => ({ ...ctx.base, format: "date-time" }) }

console.log(
	JSON.stringify(
		[User, Task].flatMap(t => [keepBase, date].map(fallback => convert(t, { fallback })))
	)
)
`
			},
			tempPath("fallback")
		)
		const standalone = await bundlers.esbuild(
			{ cwd: root, members: { toJsonSchema: true } },
			root
		)
		attest(run(standalone)).equals(runPlain(root))
	})

	it("esbuild encodes where an import loads arktype/codecs, as arktype does", async () => {
		const root = writeFixture(
			{
				"codecs.ts": `import { codec } from "arktype/codecs"
export const EpochMs = codec("number.integer", "Date", {
	decode: n => new Date(n),
	encode: d => d.getTime()
})
`,
				"main.ts": `import { type } from "arktype"
import { EpochMs } from "./codecs.ts"

const Event = type({ at: EpochMs, day: "string.date.iso.parse" })
const encode = (event: unknown) => Event.encode(event)
const encoded = encode({ at: new Date(5), day: new Date(0) })
const refused = encode({ at: 5, day: new Date(0) })
console.log(JSON.stringify(encoded), refused instanceof type.errors && refused.summary)
`
			},
			tempPath("codecsImported")
		)
		const plain = runPlain(root)
		attest(plain)
			.snap(`{"at":5,"day":"1970-01-01T00:00:00.000Z"} at must be a Date
`)
		attest(run(await bundlers.esbuild({ cwd: root }, root))).equals(plain)
	})

	it("esbuild projects and encodes graphs and prunes arktype/graph", async () => {
		const root = writeFixture(
			{
				"graphs.ts": `import { graph } from "arktype/graph"
export const Ts = graph({
	iso: "string.date.iso",
	ms: "number.integer",
	date: "Date"
})
	.edge("iso", "date", {
		to: s => new Date(s),
		from: d => d.toISOString()
	})
	.edge("ms", "date", {
		to: n => new Date(n),
		from: d => d.getTime()
	})
`,
				"main.ts": `import { type } from "arktype"
import { graph } from "arktype/graph"
import { Ts } from "./graphs.ts"

const Event = type({ name: "string", at: Ts })
const EventGraph = graph
	.lift(Event)
	.vertex("json", "string.json")
	.edge("json", "iso", {
		to: s => JSON.parse(s),
		from: v => JSON.stringify(v)
	})

const isoToMs = Event.project("iso", "ms")
const msToIso = isoToMs.encode
const fromJson = EventGraph.project("json", "date")
const toJson = fromJson.encode
const iso = Ts.vertices.iso("1970-01-01T00:00:00.001Z")
const ms = isoToMs({ name: "launch", at: iso })
const back = msToIso(ms)
const parsed = fromJson('{"name":"launch","at":"1970-01-01T00:00:00.005Z"}')
const wire = toJson(parsed)
console.log(JSON.stringify([ms, back, parsed.at.getTime(), wire]))
`
			},
			tempPath("graphImported")
		)
		const plain = runPlain(root)
		attest(plain)
			.snap(`[{"name":"launch","at":1},{"name":"launch","at":"1970-01-01T00:00:00.001Z"},5,"{\\"name\\":\\"launch\\",\\"at\\":\\"1970-01-01T00:00:00.005Z\\"}"]
`)
		const bundled = await bundlers.esbuild({ cwd: root }, root)
		attest(bundled.includes("arktype/graph")).equals(false)
		attest(run(bundled)).equals(plain)
	})

	it("esbuild writes no NUL into its output", async () => {
		const standalone = await bundlers.esbuild({}, app, false)
		attest(standalone.includes("~arktype/")).equals(true)
		attest(standalone.includes("\0")).equals(false)
	})

	it("esbuild validates a user class instanceOf union at runtime", async () => {
		const root = writeFixture(
			{
				"package.json": `{"type":"module"}`,
				"main.ts": `import { type } from "arktype"
class Local { x = 1 }
export const A = type.instanceOf(Local).or("null")
const inst = new Local()
const badObj = A({})
const badNum = A(1)
console.log(JSON.stringify({
	instOk: A(inst) === inst,
	nullOk: A(null) === null,
	badObjSummary: badObj instanceof type.errors ? badObj.summary : "",
	badNumSummary: badNum instanceof type.errors ? badNum.summary : ""
}))
`
			},
			fromHere("temp", "instanceOfUnion")
		)
		attest(
			JSON.parse(run(await bundlers.esbuild({ cwd: root }, root, false)))
		).equals({
			instOk: true,
			nullOk: true,
			badObjSummary: "must be an instance of Local",
			badNumSummary: "must be an object or null"
		})
	})

	it("esbuild validates through default and named JSON imports", async () => {
		const root = writeFixture(
			{
				"package.json": `{"type":"module"}`,
				"data.json": `{"values":["a","b"],"kind":"string"}`,
				"main.ts": `import { type } from "arktype"
import data from "./data.json" with { type: "json" }
import { kind, values } from "./data.json"
export const E = type.enumerated(...data.values)
export const K = type({ k: kind })
export const N = type.enumerated(...values)
console.log(JSON.stringify({
	eOk: E("a"),
	eBad: E("c") instanceof type.errors,
	kOk: K({ k: "hi" }),
	kBad: K({ k: 1 }) instanceof type.errors,
	nOk: N("b")
}))
`
			},
			fromHere("temp", "jsonImports")
		)
		attest(JSON.parse(run(await bundlers.esbuild({ cwd: root }, root)))).equals(
			{
				eOk: "a",
				eBad: true,
				kOk: { k: "hi" },
				kBad: true,
				nOk: "b"
			}
		)
	})

	it("esbuild reads a .js module as JSX where its build's loader says to", async () => {
		const root = writeFixture(
			{
				"package.json": `{"type":"module"}`,
				"main.js": `import { type } from "arktype"
export const User = type({ name: "string" })
export const View = () => <div>{User.expression}</div>
`
			},
			fromHere("temp", "jsxInJs")
		)
		for (const prune of [false, true]) {
			const { outputFiles } = await esbuild({
				entryPoints: [join(root, "main.js")],
				absWorkingDir: root,
				bundle: true,
				write: false,
				format: "esm",
				conditions,
				logLevel: "silent",
				loader: { ".js": "jsx" },
				jsx: "automatic",
				external: ["react/jsx-runtime"],
				plugins: [
					precompile.esbuild({
						cwd: root,
						conditions,
						prune,
						members: { expression: true }
					})
				]
			})
			attest(
				outputFiles[0].text
					.split("\n")
					.filter(line => line.includes("{ name: string }"))
			).snap(['  return "{ name: string }";'])
		}
	})

	it("esbuild reads a BOM in package.json, and warns where a dependency's isn't JSON", async () => {
		const root = writeFixture(
			{
				"package.json": `\uFEFF${JSON.stringify({
					name: "bom-bundle",
					type: "module",
					dependencies: { "bom-dep": "1.0.0", "bad-dep": "1.0.0" }
				})}`,
				"node_modules/bom-dep/package.json": `\uFEFF${JSON.stringify({
					name: "bom-dep",
					type: "module"
				})}`,
				"node_modules/bad-dep/package.json": `{not valid json`,
				"main.ts": `import { type } from "arktype"
const User = type({ name: "string" })
console.log(JSON.stringify(User({ name: "ada" })))
`
			},
			fromHere("temp", "bomManifests")
		)
		const originalWarn = console.warn
		const warnings: string[] = []
		console.warn = (...args: unknown[]) => warnings.push(args.join(" "))
		let code: string
		try {
			code = await bundlers.esbuild({ cwd: root }, root)
		} finally {
			console.warn = originalWarn
		}
		attest(JSON.parse(run(code))).equals({ name: "ada" })
		// the parse error is the runtime's own wording
		attest(
			warnings.map(warning =>
				warning.replace(
					/isn't JSON: .*; ignoring/,
					"isn't JSON: <parse error>; ignoring"
				)
			)
		).equals([
			`precompile: ${join(root, "node_modules", "bad-dep", "package.json")} isn't JSON: <parse error>; ignoring it for dependency precompilation`
		])
	})

	it("vite standalone for SSR", async () => {
		const config = viteConfig({})
		const { output } = (await viteBuild({
			...config,
			ssr: { ...config.ssr, noExternal: true },
			build: { write: false, ssr: "main.ts" }
		})) as Rolldown.RolldownOutput
		attest(run(output[0].code)).equals(expected)
	})

	it("vite's development server and module runner", async () => {
		const root = writeFixture({
			"main.ts": `import { type } from "arktype"
import { inspect } from "node:util"

export const User = type({ a: "string" })
export const isErrors = User({ a: 1 }) instanceof type.errors
export const inspected = inspect(User({ a: 1 }))
export let thrown = ""
try {
	User.assert({ a: 1 })
} catch (e) {
	thrown = String(e)
}
export const describe = (t: { description: string }) => t.description
`
		})
		// a dependency Vite would otherwise leave to Node, as an installed one is
		mkdirSync(join(root, "node_modules"))
		symlinkSync(
			fromHere("..", "..", "type"),
			join(root, "node_modules/arktype")
		)
		const results: unknown[] = []
		for (const opts of [
			{ members: { expression: true } },
			{ errors: "none" }
		] as const) {
			const config = viteConfig(opts, root)
			const server = await withNodeEnv("development", () =>
				createServer({
					...config,
					resolve: { ...config.resolve, preserveSymlinks: true },
					ssr: { resolve: { ...config.ssr!.resolve, externalConditions: [] } }
				})
			)
			const runner = createServerModuleRunner(server.environments.ssr)
			try {
				const { User, isErrors, inspected, thrown, describe } =
					await runner.import("/main.ts")
				let unbaked = ""
				try {
					describe(User)
				} catch (e) {
					unbaked = (e as Error).message
				}
				results.push([isErrors, inspected, thrown, unbaked])
			} finally {
				await runner.close()
				await server.close()
			}
		}
		attest(results).snap([
			[
				true,
				"ArkErrors {\n  summary: 'a must be a string',\n  issues: [\n    {\n      code: 'domain',\n      path: [ 'a' ],\n      data: 1,\n      expected: 'a string',\n      message: 'must be a string'\n    }\n  ]\n}",
				"TraversalError: a must be a string",
				// a build reading one module at a time bakes each member into its exports
				""
			],
			[
				true,
				"ArkErrors {\n  summary: 'is invalid',\n  issues: [\n    {\n      code: 'predicate',\n      path: [],\n      data: { a: 1 },\n      expected: 'valid',\n      message: 'is invalid'\n    }\n  ]\n}",
				"TraversalError: is invalid",
				""
			]
		])
	})

	it("vite's development server rewrites the importers of a changed Type", async () => {
		const page = (max: number) =>
			`import { type } from "arktype"\n\nexport const Page = type({ n: "number <= ${max}" })\n`
		const root = writeFixture({
			"page.ts": page(1),
			"search.ts": `import { type } from "arktype"
import { Page } from "./page.ts"

export const Search = type({ q: "string" }).and(Page)
`,
			"main.ts": `import { type } from "arktype"
import { Search } from "./search.ts"

export const allows = (n: number) => !(Search({ q: "", n }) instanceof type.errors)
`
		})
		mkdirSync(join(root, "node_modules"))
		symlinkSync(
			fromHere("..", "..", "type"),
			join(root, "node_modules/arktype")
		)
		const config = viteConfig({}, root)
		const server = await withNodeEnv("development", () =>
			createServer({
				...config,
				resolve: { ...config.resolve, preserveSymlinks: true },
				ssr: { resolve: { ...config.ssr!.resolve, externalConditions: [] } }
			})
		)
		const runner = createServerModuleRunner(server.environments.ssr, {
			hmr: false
		})
		try {
			const before = (await runner.import("/main.ts")).allows(2)
			const file = join(root, "page.ts")
			writeFileSync(file, page(2))
			// Vite's id for a file, which writes / on Windows
			const pageModule = server.environments.ssr.moduleGraph.getModuleById(
				normalizePath(file)
			)!
			server.watcher.emit("change", file)
			for (let waited = 0; pageModule.transformResult; waited += 10) {
				if (waited > 10_000) throw new Error("page.ts was never invalidated")
				await new Promise(resolve => setTimeout(resolve, 10))
			}
			runner.clearCache()
			attest([before, (await runner.import("/main.ts")).allows(2)]).equals([
				false,
				true
			])
		} finally {
			await runner.close()
			await server.close()
		}
	})

	it("vite's development server with hmr off rewrites the importers of a changed module", async () => {
		const limitSource = (n: number) => `export const L = ${n}\n`
		const root = writeFixture({
			"limit.ts": limitSource(5),
			"main.ts": `import { type } from "arktype"
import { L } from "./limit.ts"
export const N = type(\`number <= \${L}\`)
export const check = (v: number) => !(N(v) instanceof type.errors)
`
		})
		mkdirSync(join(root, "node_modules"))
		symlinkSync(
			fromHere("..", "..", "type"),
			join(root, "node_modules/arktype")
		)
		const config = viteConfig({}, root)
		const server = await withNodeEnv("development", () =>
			createServer({
				...config,
				server: { hmr: false },
				resolve: { ...config.resolve, preserveSymlinks: true },
				ssr: { resolve: { ...config.ssr!.resolve, externalConditions: [] } }
			})
		)
		try {
			const before = (await server.ssrLoadModule("/main.ts")).check(9)
			const file = join(root, "limit.ts")
			writeFileSync(file, limitSource(9))
			const limitModule = server.environments.ssr.moduleGraph.getModuleById(
				normalizePath(file)
			)!
			server.watcher.emit("change", file)
			for (let waited = 0; limitModule.transformResult; waited += 10) {
				if (waited > 10_000) throw new Error("limit.ts was never invalidated")
				await new Promise(resolve => setTimeout(resolve, 10))
			}
			attest([
				before,
				(await server.ssrLoadModule("/main.ts")).check(9)
			]).equals([false, true])
		} finally {
			await server.close()
		}
	})

	it("vitest in watch mode reruns a test whose Type's module changed", async () => {
		const shapeSource = (fieldType: string) =>
			`import { type } from "arktype"\nexport const Shape = type({ a: "${fieldType}" })\n`
		const root = writeFixture({
			"b.ts": shapeSource("string"),
			"main.ts": `import { type } from "arktype"
import { Shape } from "./b.ts"
export const U = type({ inner: Shape })
`,
			"main.test.ts": `import { expect, test } from "vitest"
import { type } from "arktype"
import { U } from "./main.ts"
test("validates", () => {
	const out = U({ inner: { a: 42 } })
	expect(out instanceof type.errors ? out.summary : "ok").toBe("ok")
})
`
		})
		mkdirSync(join(root, "node_modules"))
		symlinkSync(
			fromHere("..", "..", "type"),
			join(root, "node_modules/arktype")
		)
		const previousExitCode = process.exitCode
		let runs = 0
		let resolveRerun: (() => void) | undefined
		const rerunDone = new Promise<void>(resolve => {
			resolveRerun = resolve
		})
		await withNodeEnv("test", async () => {
			const vitest = await startVitest(
				[],
				{
					root,
					config: false,
					include: ["main.test.ts"],
					watch: true,
					reporters: [
						{
							onTestRunEnd() {
								runs++
								if (runs >= 2) resolveRerun?.()
							}
						}
					],
					testTimeout: 30_000
				},
				viteConfig({}, root)
			)
			try {
				// Shape expects a string, not 42
				const initial = vitest.state.getFiles()[0]?.tasks[0]?.result
				attest([initial?.state, initial?.errors?.[0]?.message]).equals([
					"fail",
					"expected 'inner.a must be a string' to be 'ok' // Object.is equality"
				])
				const shapeFile = join(root, "b.ts")
				writeFileSync(shapeFile, shapeSource("number"))
				vitest.vite.watcher.emit("change", shapeFile)
				let timer: ReturnType<typeof setTimeout> | undefined
				try {
					await Promise.race([
						rerunDone,
						new Promise<never>((_, reject) => {
							timer = setTimeout(
								() => reject(new Error("Vitest watch rerun timed out")),
								20_000
							)
						})
					])
				} finally {
					clearTimeout(timer)
				}
				attest([
					vitest.state.getFiles()[0]?.tasks[0]?.result?.state,
					vitest.state.getCountOfFailedTests()
				]).equals(["pass", 0])
			} finally {
				await vitest.close()
				// watch mode attaches a stdin listener and sets exitCode on failures
				process.stdin.pause()
				process.stdin.unref?.()
				process.exitCode = previousExitCode
			}
		})
	})

	it("fails a build whose external option takes arktype from the bundle", async () => {
		const thrownBy = (build: () => Promise<unknown>) =>
			build().then(
				() => "built",
				(e: Error) => stripVTControlCharacters(e.message)
			)
		const config = viteConfig({})
		attest([
			await thrownBy(() =>
				viteBuild({
					...config,
					build: {
						write: false,
						lib: { entry: "main.ts", formats: ["es"] },
						rolldownOptions: { external: id => id === "arktype" }
					}
				})
			),
			await thrownBy(async () =>
				(
					await createServer({
						...config,
						ssr: { ...config.ssr, external: ["arktype"] }
					})
				).close()
			)
		]).equals([
			withAllowUnsafe(writeExternalizedMessage("arktype", "external")),
			withAllowUnsafe(writeExternalizedMessage("arktype", "ssr.external"))
		])
	})

	it("fails a webpack build whose externals take arktype, naming Next.js's setting in an app that depends on it", async () => {
		const errorsOf = async (name: string, manifest: object) => {
			const root = writeFixture(
				{
					"package.json": JSON.stringify(manifest),
					"main.js":
						'import { type } from "arktype"\n\nconsole.log(type("string")("a"))\n'
				},
				tempPath("webpackExternals", name)
			)
			const compiler = webpack({
				mode: "production",
				context: root,
				entry: "./main.js",
				target: "node",
				output: { path: join(root, "out") },
				// as Next.js leaves the pages router's dependencies on the server
				externals: ["arktype"],
				plugins: [precompile.webpack({ cwd: root })]
			})
			const stats = await new Promise<Stats | undefined>((resolve, reject) =>
				compiler.run((error, stats) =>
					compiler.close(() => (error ? reject(error) : resolve(stats)))
				)
			)
			return stats?.toJson().errors?.map(error => error.message)
		}
		attest([
			await errorsOf("plain", { type: "module" }),
			await errorsOf("next", {
				type: "module",
				dependencies: { next: "15.5.4" }
			})
		]).equals([
			[withAllowUnsafe(writeExternalizedMessage("arktype", "externals"))],
			[withAllowUnsafe(writeNextExternalMessage("arktype", true))]
		])
		// webpack reads what Next.js leaves external, so bundling arktype alone is checked too
		attest(writeNextExternalMessage("arktype", true)).snap(
			"Next.js leaves the pages router's dependencies external on the server, so it leaves arktype to be loaded at runtime rather than bundled with the runtime the program's precompiled validators use, so the program can load a copy of arktype that isn't theirs, e.g. one whose `type.errors` isn't the class of their errors. Add `bundlePagesRouterDependencies: true` to next.config.js, so Next.js bundles them as it does the app router's, or add \"arktype\" to `transpilePackages`, so it bundles only those, and leave arktype out of `serverExternalPackages`."
		)
		// a dependency that loads arktype is bundled with it
		const forDependency = writeNextExternalMessage("my-forms", true)
		attest(forDependency.slice(forDependency.indexOf("Add "))).snap(
			'Add `bundlePagesRouterDependencies: true` to next.config.js, so Next.js bundles them as it does the app router\'s, or add "my-forms", "arktype" to `transpilePackages`, so it bundles only those, and leave my-forms out of `serverExternalPackages`.'
		)
	})

	const readsErrors = `import { type } from "arktype"

export const failed = out => out instanceof type.errors
`

	describe("fails a build whose externals take a package reaching arktype", () => {
		const errorsOf = async (
			build: typeof webpack | typeof rspack,
			plugin: (opts: { cwd: string }) => unknown,
			name: string,
			externals: string[],
			main = `import { failed } from ${JSON.stringify(externals[0])}\n\nconsole.log(failed)\n`
		) => {
			const root = writeFixture(
				{
					"package.json": JSON.stringify({ type: "module" }),
					"main.js": main,
					"node_modules/reads-errors/package.json": JSON.stringify({
						name: "reads-errors",
						peerDependencies: { arktype: "*" }
					}),
					"node_modules/reads-errors/index.js": readsErrors,
					"node_modules/wraps-errors/package.json": JSON.stringify({
						name: "wraps-errors",
						dependencies: { "reads-errors": "*" }
					}),
					"node_modules/wraps-errors/index.js":
						'export { failed } from "reads-errors"\n',
					"node_modules/native/package.json": JSON.stringify({
						name: "native"
					}),
					// as a package manager that doesn't hoist installs it
					"node_modules/bundled/package.json": JSON.stringify({
						name: "bundled",
						type: "module",
						exports: "./index.js",
						dependencies: { nested: "*" }
					}),
					"node_modules/bundled/index.js": 'export { failed } from "nested"\n',
					"node_modules/bundled/node_modules/nested/package.json":
						JSON.stringify({
							name: "nested",
							peerDependencies: { arktype: "*" }
						}),
					"node_modules/bundled/node_modules/nested/index.js": readsErrors,
					// a workspace package its exports name the source of
					"packages/ts-errors/package.json": JSON.stringify({
						name: "ts-errors",
						type: "module",
						exports: "./src/index.ts",
						dependencies: { arktype: "*" }
					}),
					"packages/ts-errors/src/index.ts": readsErrors
				},
				tempPath("webpackReachingExternals", name)
			)
			// linked from its own directory, as a workspace links it
			rmSync(join(root, "node_modules/ts-errors"), { force: true })
			symlinkSync("../packages/ts-errors", join(root, "node_modules/ts-errors"))
			const compiler = (build as typeof webpack)({
				mode: "production",
				context: root,
				entry: "./main.js",
				target: "node",
				output: { path: join(root, "out") },
				externals,
				plugins: [plugin({ cwd: root }) as never]
			})
			const stats = await new Promise<Stats | undefined>((resolve, reject) =>
				compiler.run((error, stats) =>
					compiler.close(() => (error ? reject(error) : resolve(stats)))
				)
			)
			// Rspack marks each error with a × and ends it with a newline, and
			// colors both where the terminal supports it, as CI's does
			return stats?.toJson().errors?.map(error =>
				stripVTControlCharacters(error.message)
					.replace(/^\s*× /, "")
					.trimEnd()
			)
		}

		it("directly or through what it depends on", async () => {
			const leaves = (name: string) => [
				withAllowUnsafe(writeExternalizedMessage(name, "externals"))
			]
			attest(
				await errorsOf(webpack, precompile.webpack, "direct", ["reads-errors"])
			).equals(leaves("reads-errors"))
			attest(
				await errorsOf(webpack, precompile.webpack, "through", ["wraps-errors"])
			).equals(leaves("wraps-errors"))
			attest(
				await errorsOf(rspack as never, precompile.rspack, "rspack", [
					"wraps-errors"
				])
			).equals(leaves("wraps-errors"))
		})

		it("as a workspace package shipping its TypeScript source", async () => {
			attest(
				await errorsOf(webpack, precompile.webpack, "source", ["ts-errors"])
			).equals([
				withAllowUnsafe(writeExternalizedMessage("ts-errors", "externals"))
			])
		})

		it("as the module importing it resolves it", async () => {
			attest(
				await errorsOf(
					webpack,
					precompile.webpack,
					"nested",
					["nested"],
					'import { failed } from "bundled"\n\nconsole.log(failed)\n'
				)
			).equals([
				withAllowUnsafe(writeExternalizedMessage("nested", "externals"))
			])
		})

		it("allows one that doesn't", async () => {
			attest(
				await errorsOf(webpack, precompile.webpack, "native", ["native"])
			).equals([])
		})
	})

	describe("fails a bundle leaving external a package importing arktype", () => {
		const dependent = (name: string) =>
			writeFixture(
				{
					"package.json": JSON.stringify({ type: "module" }),
					"main.ts": `import { type } from "arktype"
import { failed } from "reads-errors"

const out = type({ a: "string" })({ a: 1 })
console.log(out instanceof type.errors, failed(out))
`,
					"declaring.ts": `import { type } from "arktype"
import { vendorOf } from "declares-arktype"

console.log(vendorOf(type({ a: "string" })))
`,
					"subpath.ts": `import { type } from "arktype"
import { plain } from "has-subpaths/plain"

console.log(plain(type({ a: "string" })))
`,
					"otherSubpath.ts": `import { failed } from "has-subpaths/errors"

console.log(failed)
`,
					"computed.ts": `import { load } from "computes-imports"

console.log(load)
`,
					"defining.ts": `import { Defined } from "defines-types"

console.log(Defined({ a: "ok" }))
`,
					"node_modules/defines-types/package.json": JSON.stringify({
						name: "defines-types",
						type: "module",
						exports: "./index.js",
						peerDependencies: { arktype: "*" }
					}),
					"node_modules/defines-types/index.js": `import { type } from "arktype"

export const Defined = type({ a: "string" })
`,
					"hoisting.ts": `import { failed } from "bundled"

console.log(failed)
`,
					"node_modules/reads-errors/package.json": JSON.stringify({
						name: "reads-errors",
						type: "module",
						exports: "./index.js",
						peerDependencies: { arktype: "*" }
					}),
					"node_modules/reads-errors/index.js": readsErrors,
					// as hono-openapi's converter does, reading a Type it's passed
					"node_modules/declares-arktype/package.json": JSON.stringify({
						name: "declares-arktype",
						type: "module",
						exports: "./index.js",
						peerDependencies: { arktype: "*" },
						peerDependenciesMeta: { arktype: { optional: true } }
					}),
					"node_modules/declares-arktype/index.js": `export const vendorOf = schema =>
	schema["~standard"].vendor === "arktype"
`,
					// as @hookform/resolvers does, importing arktype from one subpath
					"node_modules/has-subpaths/package.json": JSON.stringify({
						name: "has-subpaths",
						type: "module",
						exports: { "./plain": "./plain.js", "./errors": "./errors.js" },
						peerDependencies: { arktype: "*" }
					}),
					"node_modules/has-subpaths/plain.js":
						'export const plain = schema => schema["~standard"]\n',
					"node_modules/has-subpaths/errors.js": readsErrors,
					"node_modules/computes-imports/package.json": JSON.stringify({
						name: "computes-imports",
						type: "module",
						exports: "./index.js",
						peerDependencies: { arktype: "*" }
					}),
					"node_modules/computes-imports/index.js":
						"export const load = name => import(`./vendors/${name}.js`)\n",
					"node_modules/computes-imports/vendors/arktype.js": readsErrors,
					"node_modules/bundled/package.json": JSON.stringify({
						name: "bundled",
						type: "module",
						exports: "./index.js",
						dependencies: { nested: "*" }
					}),
					"node_modules/bundled/index.js": 'export { failed } from "nested"\n',
					"node_modules/bundled/node_modules/nested/package.json":
						JSON.stringify({
							name: "nested",
							type: "module",
							exports: "./index.js",
							peerDependencies: { arktype: "*" }
						}),
					"node_modules/bundled/node_modules/nested/index.js": readsErrors
				},
				tempPath("bundledDependents", name)
			)
		const ssrBuild = (
			root: string,
			{
				entry = "main.ts",
				noExternal = [],
				opts = {}
			}: {
				entry?: string
				noExternal?: string[]
				opts?: PrecompileUnpluginOptions
			} = {}
		) => {
			const config = viteConfig({ cwd: root, ...opts }, root)
			return viteBuild({
				...config,
				ssr: { ...config.ssr, noExternal },
				build: { write: false, ssr: entry }
			}) as Promise<Rolldown.RolldownOutput>
		}
		const messageOf = (build: Promise<unknown>) =>
			build.then(
				() => "built",
				(e: Error) => e.message
			)
		const leaves = (name: string, noExternal?: string) =>
			withAllowUnsafe(writeBundledDependentMessage(name, noExternal))

		it("vite's server leaves it where ssr.noExternal doesn't name it", async () => {
			attest(
				(await messageOf(ssrBuild(dependent("ssr")))).includes(
					leaves("reads-errors", "ssr.noExternal")
				)
			).equals(true)
		})

		it("so one ssr.noExternal names reads the runtime's errors", async () => {
			const { output } = await ssrBuild(dependent("inlined"), {
				noExternal: ["reads-errors"]
			})
			attest(run(output[0].code)).equals("true true\n")
		})

		it("names the option of another server environment", async () => {
			const root = dependent("environment")
			const builder = await createBuilder({
				...viteConfig({ cwd: root }, root),
				environments: {
					edge: {
						consumer: "server",
						build: { write: false, ssr: "main.ts" }
					}
				},
				builder: {}
			})
			attest(
				(await messageOf(builder.build(builder.environments.edge))).includes(
					leaves("reads-errors", "environments.edge.resolve.noExternal")
				)
			).equals(true)
		})

		it("allows one only declaring arktype", async () => {
			attest(
				await messageOf(
					ssrBuild(dependent("declaring"), { entry: "declaring.ts" })
				)
			).equals("built")
		})

		it("reads the subpath the program imports", async () => {
			attest(
				await messageOf(ssrBuild(dependent("plain"), { entry: "subpath.ts" }))
			).equals("built")
			attest(
				(
					await messageOf(
						ssrBuild(dependent("subpath"), { entry: "otherSubpath.ts" })
					)
				).includes(leaves("has-subpaths", "ssr.noExternal"))
			).equals(true)
		})

		it("assumes a computed import reaches what its package imports", async () => {
			attest(
				(
					await messageOf(
						ssrBuild(dependent("computed"), { entry: "computed.ts" })
					)
				).includes(leaves("computes-imports", "ssr.noExternal"))
			).equals(true)
		})

		it("names the setting that builds one defining Types", async () => {
			const defining = { entry: "defining.ts" }
			attest(
				(await messageOf(ssrBuild(dependent("defines"), defining))).includes(
					withAllowUnsafe(writeStandaloneDependencyMessage("defines-types"))
				)
			).equals(true)
			for (const mode of ["aot", "arktype"] as const) {
				const { output } = await ssrBuild(dependent(`defines-${mode}`), {
					...defining,
					opts: { dependencies: { "defines-types": mode } }
				})
				attest(run(output[0].code)).equals("{ a: 'ok' }\n")
			}
		})

		it("warns with allowUnsafe, and runtime: arktype shares it", async () => {
			attest(
				await messageOf(
					ssrBuild(dependent("unsafe"), { opts: { allowUnsafe: true } })
				)
			).equals("built")
			attest(
				await messageOf(
					ssrBuild(dependent("arktype"), { opts: { runtime: "arktype" } })
				)
			).equals("built")
		})

		it("rollup, by the file a tool resolves it to", async () => {
			const root = dependent("rollup")
			const file = join(root, "node_modules/reads-errors/index.js")
			const message = await messageOf(
				rollup({
					input: join(root, "main.ts"),
					logLevel: "silent",
					makeAbsoluteExternalsRelative: false,
					plugins: [
						{
							name: "externals",
							resolveId: id =>
								id === "reads-errors" ? { id: file, external: true } : null
						},
						precompile.rollup({ cwd: root, conditions }),
						{
							name: "strip",
							transform: code => transformSync(code, { loader: "ts" }).code
						}
					]
				})
			)
			attest(message.includes(leaves("reads-errors"))).equals(true)
		})

		const esbuildMessage = (name: string, entry: string, external: string) => {
			const root = dependent(name)
			return esbuild({
				entryPoints: [join(root, entry)],
				bundle: true,
				write: false,
				format: "esm",
				logLevel: "silent",
				conditions,
				external: [external],
				plugins: [precompile.esbuild({ cwd: root, conditions })]
			}).then(
				() => "built",
				(e: { errors: { text: string }[] }) => e.errors[0].text
			)
		}

		it("esbuild, as the module importing it resolves it", async () => {
			attest(await esbuildMessage("esbuild", "hoisting.ts", "nested")).equals(
				leaves("nested")
			)
		})

		it("esbuild, with both a package defining Types needs", async () => {
			attest(
				await esbuildMessage("esbuildDefines", "defining.ts", "defines-types")
			).equals(
				withAllowUnsafe(
					`${writeBundledDependentMessage("defines-types", undefined)}\n${writeStandaloneDependencyMessage("defines-types")}`
				)
			)
		})
	})

	describe("fails a bundle another plugin leaves arktype external in, as tsup and tsdown do", () => {
		// where `pattern` matches, as a tool externalizing dependencies would
		const externalizing = (pattern: RegExp) => ({
			esbuild: {
				name: "externals",
				setup: build =>
					build.onResolve({ filter: pattern }, ({ path }) => ({
						path,
						external: true
					}))
			} satisfies Plugin,
			rollup: {
				name: "externals",
				resolveId: id => (pattern.test(id) ? { id, external: true } : null)
			} satisfies RollupPlugin
		})
		const esbuildMessage = (pattern: RegExp) =>
			esbuild({
				entryPoints: [join(app, "main.ts")],
				bundle: true,
				write: false,
				format: "esm",
				conditions,
				logLevel: "silent",
				plugins: [
					externalizing(pattern).esbuild,
					precompile.esbuild({ cwd: app, conditions })
				]
			}).then(
				() => "built",
				(e: { errors: { text: string }[] }) => e.errors[0].text
			)
		const rollupMessage = (pattern: RegExp) =>
			rollup({
				input: join(app, "main.ts"),
				logLevel: "silent",
				plugins: [
					externalizing(pattern).rollup,
					precompile.rollup({ cwd: app, conditions }),
					{
						name: "strip",
						transform: (code, id) =>
							id.endsWith(".ts") ?
								transformSync(code, { loader: "ts" }).code
							:	null
					},
					{
						name: "resolve",
						resolveId: (id, importer) =>
							importer && id.startsWith(".") ? join(importer, "..", id) : null
					}
				]
			}).then(
				() => "built",
				(e: Error) => stripVTControlCharacters(e.message)
			)

		it("esbuild", async () => {
			attest(await esbuildMessage(/^arktype$/)).equals(
				withAllowUnsafe(writeBundledExternalMessage("arktype"))
			)
		})

		it("rollup", async () => {
			attest([
				await rollupMessage(/^arktype$/),
				// a second copy of the runtime, bundled for the program's imports
				await rollupMessage(/^arktype\/runtime$/)
			]).equals([
				withAllowUnsafe(writeBundledExternalMessage("arktype")),
				withAllowUnsafe(writeBundledExternalMessage("arktype/runtime"))
			])
		})

		it("builds where every copy of a package arktype's runtime imports is external", async () => {
			attest(
				await esbuild({
					entryPoints: [join(app, "main.ts")],
					bundle: true,
					write: false,
					format: "esm",
					conditions,
					logLevel: "silent",
					packages: "external",
					plugins: [precompile.esbuild({ cwd: app, conditions })]
				}).then(() => "built")
			).equals("built")
		})
	})

	it("vite builds the same bundle from a cache an earlier build left", async () => {
		const cacheDir = tempDir()
		const build = async () => {
			const [{ output }] = (await withNodeEnv("production", () =>
				viteBuild({
					...viteConfig({}),
					cacheDir,
					build: {
						write: false,
						minify: true,
						lib: { entry: "main.ts", formats: ["es"] }
					}
				})
			)) as Rolldown.RolldownOutput[]
			return output[0].code
		}
		const first = await build()
		attest(await build()).equals(first)
		attest(run(first)).equals(expected)
	})

	it("vite emits declarations", async () => {
		const declared = fromHere("declared")
		const [{ output }] = (await viteBuild({
			...viteConfig({ cwd: declared, declare: true }, declared),
			build: {
				write: false,
				lib: { entry: "src/index.ts", formats: ["es"] }
			}
		})) as Rolldown.RolldownOutput[]
		const assets = output.filter(file => file.type === "asset")
		attest(assets.map(file => file.fileName).sort()).snap([
			"aliases.d.ts",
			"common.d.ts",
			"cycles.d.ts",
			"enums.d.ts",
			"index.d.ts",
			"nested/augments.d.ts",
			"nested/base.d.ts",
			"node.d.ts",
			"scoped.d.ts",
			"shapes.d.ts",
			"users.d.ts",
			"~arktype.d.ts"
		])
		attest(
			assets.find(file => file.fileName === "~arktype.d.ts")?.source
		).equals(
			emitDeclarations({ cwd: declared }).files[
				tsPath(join(declared, "out", "~arktype.d.ts"))
			]
		)
	})

	// TypeScript's diagnostics for this tsconfig, warned where declarations emit
	const warnedDeclaring = async (
		declare: (config: InlineConfig) => unknown
	) => {
		const layouts = fromHere("declaredLayouts")
		const config = viteConfig(
			{ cwd: layouts, declare: true, tsconfig: "tsconfig.broken.json" },
			layouts
		)
		const warnings: unknown[] = []
		const { warn } = console
		console.warn = (...args: unknown[]) => warnings.push(args)
		try {
			await declare(config)
		} finally {
			console.warn = warn
		}
		return warnings
	}

	it("vite emits no declarations while serving or watching", async () => {
		attest(
			await warnedDeclaring(async config =>
				(await createServer(config)).close()
			)
		).equals([])
		attest(
			await warnedDeclaring(async config => {
				const watcher = (await viteBuild({
					...config,
					build: {
						write: false,
						watch: {},
						lib: { entry: "src/index.ts", formats: ["es"] }
					}
				})) as Rolldown.RolldownWatcher
				await new Promise(resolve =>
					watcher.on("event", event => {
						if (event.code === "END" || event.code === "ERROR") resolve(event)
					})
				)
				await watcher.close()
			})
		).equals([])
	})

	it("vite declares once for an app's environments", async () => {
		const warnings = await warnedDeclaring(async config => {
			const builder = await createBuilder({
				...config,
				environments: {
					client: {
						build: { write: false, rollupOptions: { input: "src/index.ts" } }
					},
					ssr: { build: { write: false, ssr: "src/index.ts" } }
				},
				builder: {}
			})
			await builder.buildApp()
		})
		attest(warnings).snap([
			[
				"tsconfig.broken.json(3,23): error TS5023: Unknown compiler option 'notAnOption'.\n"
			]
		])
	})

	it("vite refuses declarations outside the bundle", async () => {
		const layouts = fromHere("declaredLayouts")
		const message = await viteBuild({
			...viteConfig(
				{ cwd: layouts, declare: true, tsconfig: "tsconfig.outside.json" },
				layouts
			),
			build: { write: false, lib: { entry: "src/index.ts", formats: ["es"] } }
		}).then(
			() => "",
			(e: Error) => e.message
		)
		attest(
			message.includes(
				writeDeclaredOutsideMessage(
					tsPath(join(layouts, "src", "index.d.ts")),
					tsPath(join(layouts, "out"))
				)
			)
		).equals(true)
	})

	it("vite skips declare when the build already failed", async () => {
		const layouts = fromHere("declaredLayouts")
		const message = await viteBuild({
			...viteConfig(
				{ cwd: layouts, declare: true, tsconfig: "tsconfig.outside.json" },
				layouts
			),
			build: {
				write: false,
				lib: { entry: "src/does-not-exist.ts", formats: ["es"] }
			}
		}).then(
			() => "",
			(e: Error) => e.message
		)
		attest(message.includes("does-not-exist")).equals(true)
		attest(message.includes("outside")).equals(false)
	})

	it("esbuild refuses declare", () => {
		attest(() => precompile.esbuild({ declare: true })).throws(
			writeDeclareFrameworkMessage("esbuild")
		)
	})

	it("esbuild refuses a build that doesn't bundle", async () => {
		const errors = await esbuild({
			entryPoints: [join(app, "main.ts")],
			write: false,
			logLevel: "silent",
			plugins: [precompile.esbuild({ cwd: app, conditions })]
		}).then(
			() => [],
			(e: { errors: { text: string }[] }) => e.errors.map(error => error.text)
		)
		attest(errors).equals([unbundledMessage])
	})

	it("reports the lines of a module a plugin ahead of it transpiled", async () => {
		const root = writeFixture({
			"main.ts": `import { type } from "arktype"

interface Settings {
	limit: number
}

const settings: Settings = { limit: Math.random() }

export const User = type({ name: \`string <= \${settings.limit}\` })
`
		})
		// loads TypeScript as JavaScript, as Rollup's TypeScript plugin does
		const transpile = {
			name: "transpile",
			load: (id: string) => {
				if (!id.endsWith(".ts")) return
				const { code, map } = transformSync(readFileSync(id, "utf8"), {
					loader: "ts",
					sourcemap: "external",
					sourcefile: id
				})
				return { code, map }
			}
		}
		const message = await viteBuild({
			...viteConfig({ cwd: root }, root),
			plugins: [transpile, precompile.vite({ cwd: root, conditions })],
			build: { write: false, lib: { entry: "main.ts", formats: ["es"] } }
		}).then(
			() => "",
			(e: Error) => e.message
		)
		// what the plugin threw, after Vite's header naming the module, which
		// Vite colors where it detects a CI
		attest(stripVTControlCharacters(message).split("\nError: ")[1])
			.snap(`main.ts:9:21  type({ name: \`string <= \${settings.limit}\` }) cannot be precompiled
  \`settings\` is \`{ limit: Math.random() }\` (main.ts:7:7)
  \`Math.random\` is not one of the build's pure built-ins
  Replace \`Math.random()\` with a value the build can read, like a literal or a const holding one, or put // @ark-runtime on the line before the definition, so arktype defines it at runtime.`)
	})

	// a list that grew with the build made a 100-module build 15 times slower
	it("esbuild watches each module's own imports, once", async () => {
		const count = 30
		const files: Record<string, string> = {
			"main.ts": `export * from "./m${count - 1}.ts"\n`
		}
		for (let i = 0; i < count; i++) {
			files[`m${i}.ts`] =
				i === 0 ?
					'import { type } from "arktype"\n\nexport const T0 = type({ a: "string" })\n'
				:	`import { type } from "arktype"\nimport { T${i - 1} } from "./m${i - 1}.ts"\n\nexport const T${i} = type({ a: "string", prev: T${i - 1}.pick("a") })\n`
		}
		const root = writeFixture(files, tempPath("watchedChain"))
		const plugin = precompile.esbuild({ cwd: root, conditions })
		const watchedBy: Record<string, string[]> = {}
		const record = (path: string, watchFiles: string[] = []) => {
			const watched = watchFiles.filter(file => file.startsWith(root))
			if (watched.length) {
				;(watchedBy[relative(root, path)] ??= []).push(
					...watched.map(file => relative(root, file))
				)
			}
		}
		await esbuild({
			entryPoints: [join(root, "main.ts")],
			bundle: true,
			write: false,
			format: "esm",
			conditions,
			logLevel: "silent",
			plugins: [
				{
					name: plugin.name,
					setup: build =>
						plugin.setup({
							...build,
							onResolve: (options, callback) =>
								build.onResolve(options, async args => {
									const result = await callback(args)
									record(`resolved ${args.path}`, result?.watchFiles)
									return result
								}),
							onLoad: (options, callback) =>
								build.onLoad(options, async args => {
									const result = await callback(args)
									record(args.path, result?.watchFiles)
									return result
								})
						})
				}
			]
		})
		attest(watchedBy["m3.ts"]).equals(["m2.ts", "m1.ts", "m0.ts"])
		const closureOf = (file: string) =>
			Array.from({ length: Number(file.slice(1, -3)) }, (_, i) => `m${i}.ts`)
		attest(
			Object.entries(watchedBy).filter(
				([file, watched]) =>
					[...watched].sort().join() !== closureOf(file).sort().join()
			)
		).equals([])
		attest(Object.keys(watchedBy).length).equals(count - 1)
	})

	it("esbuild rebuilds what reads a changed Type", async () => {
		const max = (n: number) =>
			`import { type } from "arktype"\n\nexport const Max = type("number <= ${n}")\n`
		const root = writeFixture(
			{
				"max.ts": max(1),
				"limited.ts": `import { type } from "arktype"
import { Max } from "./max.ts"

export const Limited = type({ n: Max })
`,
				"other.ts": `import { type } from "arktype"

export const Other = type({ s: "string" })
`,
				"main.ts": `import { type } from "arktype"
import { Limited } from "./limited.ts"
import { Other } from "./other.ts"

console.log(Limited({ n: 2 }) instanceof type.errors, Other({ s: "" }) instanceof type.errors)
`
			},
			tempPath("rebuilt")
		)
		const ctx = await context({
			entryPoints: [join(root, "main.ts")],
			bundle: true,
			write: false,
			format: "esm",
			conditions,
			logLevel: "silent",
			plugins: [precompile.esbuild({ cwd: root, conditions })]
		})
		try {
			const outputs = [run((await ctx.rebuild()).outputFiles![0].text)]
			// kept from the first build, until a file it was precompiled from changes
			writeFileSync(join(root, "max.ts"), max(2))
			outputs.push(run((await ctx.rebuild()).outputFiles![0].text))
			attest(outputs).equals(["true false\n", "false false\n"])
		} finally {
			await ctx.dispose()
		}
	})

	it("webpack rebuilds what reads a changed Type, watching only files on disk", async () => {
		const max = (n: number) =>
			`import { type } from "arktype"\n\nexport const Max = type("number <= ${n}")\n`
		const root = writeFixture(
			{
				"max.js": max(1),
				"main.js": `import { type } from "arktype"
import { Max } from "./max.js"

console.log(type({ n: Max })({ n: 2 }) instanceof type.errors)
`
			},
			tempPath("webpackRebuilt")
		)
		const compiler = webpack({
			mode: "development",
			context: root,
			entry: "./main.js",
			target: "node",
			devtool: false,
			output: { path: join(root, "out") },
			plugins: [precompile.webpack({ cwd: root })]
		})
		const outputs: string[] = []
		// a watched file missing from disk is purged after each build, which
		// cost unplugin's virtual modules a rewrite of every other
		const missing: string[] = []
		await new Promise<void>((resolve, reject) => {
			const watching = compiler.watch({}, (error, stats) => {
				if (error) return reject(error)
				for (const file of stats!.compilation.fileDependencies)
					if (!existsSync(file)) missing.push(file)
				outputs.push(run(readFileSync(join(root, "out", "main.js"), "utf8")))
				if (outputs.length === 1) writeFileSync(join(root, "max.js"), max(2))
				else watching!.close(() => resolve())
			})
		})
		attest(outputs).equals(["true\n", "false\n"])
		attest(missing).equals([])
	})

	it("webpack does not register ~arktype/* in unplugin's virtual filesystem via resolverFactory", async () => {
		const root = writeFixture(
			{
				"main.js": `import { type } from "arktype"

export const User = type({ name: "string" })
console.log(User({ name: "Ada" }).name)
`
			},
			tempPath("webpackResolverVirtual")
		)
		let virtualRequest: string | undefined
		let resolvedPath: string | false | undefined
		const probe = {
			apply: (compiler: webpack.Compiler) => {
				compiler.hooks.compilation.tap("probe", compilation => {
					compilation.hooks.finishModules.tapPromise("probe", async () => {
						for (const mod of compilation.modules) {
							for (const dep of mod.dependencies) {
								const req = (dep as { request?: string }).request
								if (req?.startsWith("~arktype/")) {
									virtualRequest = req
									break
								}
							}
							if (virtualRequest) break
						}
						if (!virtualRequest) return
						const resolver = compilation.resolverFactory.get("normal")
						resolvedPath = await new Promise<string | false | undefined>(
							resolve =>
								resolver.resolve({}, root, virtualRequest!, {}, (_err, res) =>
									resolve(res)
								)
						)
					})
				})
			}
		}
		const compiler = webpack({
			mode: "production",
			context: root,
			entry: "./main.js",
			target: "node",
			devtool: false,
			output: { path: join(root, "out") },
			plugins: [precompile.webpack({ cwd: root }), probe]
		})
		await new Promise<void>((resolve, reject) => {
			compiler.run((error, stats) => {
				compiler.close(() => {
					if (error) return reject(error)
					if (stats?.hasErrors())
						return reject(new Error(stats.toString("errors-only")))
					resolve()
				})
			})
		})
		attest(virtualRequest?.startsWith("~arktype/")).equals(true)
		attest(resolvedPath).equals(undefined)
		attest(run(readFileSync(join(root, "out", "main.js"), "utf8"))).equals(
			"Ada\n"
		)
	})

	it("keeps a configured worker until its config changes", async () => {
		const root = tempPath("watched")
		const write = (file: string, text: string) =>
			writeFixture({ [file]: text }, root)
		const configure = (onUndeclaredKey: string) =>
			write(
				"config.ts",
				`import { configure } from "arktype/config"\n\nconfigure({ onUndeclaredKey: "${onUndeclaredKey}" })\n`
			)
		configure("delete")
		write("label.ts", 'export const label = "first"\n')
		write(
			"main.ts",
			'import "./config.ts"\nimport { type } from "arktype"\nimport { label } from "./label.ts"\n\nconsole.log(label, JSON.stringify(type({ a: "string" })({ a: "x", b: 1 })))\n'
		)
		const first = nextThreadId()
		const build = await context({
			entryPoints: [join(root, "main.ts")],
			bundle: true,
			write: false,
			format: "esm",
			conditions,
			logLevel: "silent",
			plugins: [
				precompile.esbuild({ cwd: root, config: "config.ts", conditions })
			]
		})
		const rebuilt = async () => run((await build.rebuild()).outputFiles[0].text)
		const printed = [await rebuilt()]
		write("label.ts", 'export const label = "second"\n')
		printed.push(await rebuilt())
		const unchanged = nextThreadId()
		configure("ignore")
		printed.push(await rebuilt())
		await build.dispose()
		attest(printed).equals([
			'first {"a":"x"}\n',
			'second {"a":"x"}\n',
			'second {"a":"x","b":1}\n'
		])
		attest([unchanged - first - 1, nextThreadId() - unchanged - 1]).equals([
			1, 1
		])
	})

	describe("settings that change while it watches", () => {
		const writeSettings = (root: string, settings: object) =>
			writeFileSync(
				join(root, "ark.json"),
				JSON.stringify({ precompile: settings })
			)

		// a program whose output depends on its settings, as errors: "first"
		// does, and the text of a module named alike under each, as
		// optimize: "size" writes an expression's
		const settingsApp = (main = "main.ts") => {
			const root = writeFixture({
				[main]:
					'import { type } from "arktype"\n\nconst User = type({ name: "string", age: "number" })\n\nconsole.log(String(User({})), User.expression)\n'
			})
			writeSettings(root, { errors: "first" })
			mkdirSync(join(root, "node_modules"))
			symlinkSync(
				fromHere("..", "..", "type"),
				join(root, "node_modules/arktype")
			)
			return root
		}

		const stripping: RollupPlugin = {
			name: "stripping",
			transform: (code, id) =>
				id.endsWith(".ts") ?
					transformSync(code, { loader: "ts" }).code
				:	undefined
		}

		// each bundle a watch build writes, and each error it fails with
		const watched = () => {
			const bundles: string[] = []
			const errors: string[] = []
			const collecting = {
				name: "collecting",
				generateBundle: (
					_: unknown,
					bundle: Record<string, { type: string; code?: string }>
				) => {
					bundles.push(
						Object.values(bundle)
							.map(output => output.code ?? "")
							.join("\n")
					)
				}
			}
			const onEvent = (event: {
				code: string
				error?: { message: string }
			}) => {
				if (event.code === "ERROR")
					errors.push(stripVTControlCharacters(event.error!.message))
			}
			// once the build has written or failed as many times, writing again
			// what a watcher may not yet have watched
			const settled = async (count: number, write?: () => void) => {
				for (let waited = 0; bundles.length + errors.length < count;) {
					if ((waited += 50) > 20_000)
						throw new Error(`waited for build ${count} in vain`)
					if (write && waited % 1000 === 0) write()
					await new Promise(resolve => setTimeout(resolve, 50))
				}
			}
			return { bundles, errors, collecting, onEvent, settled }
		}

		it("rollup rebuilds each module under them, as ark.json is written", async () => {
			const root = settingsApp()
			rmSync(join(root, "ark.json"))
			const plugins = () => [
				precompile.rollup({ cwd: root, conditions }),
				stripping
			]
			const { bundles, collecting, onEvent, settled } = watched()
			const watcher = watch({
				input: join(root, "main.ts"),
				plugins: [...plugins(), collecting],
				output: { dir: join(root, "out") },
				watch: { buildDelay: 50 },
				onwarn: () => {}
			})
			watcher.on("event", onEvent)
			try {
				await settled(1)
				const write = () => writeSettings(root, { optimize: "size" })
				write()
				await settled(2, write)
			} finally {
				await watcher.close()
			}
			const fresh = await rollup({
				input: join(root, "main.ts"),
				plugins: plugins(),
				onwarn: () => {}
			})
			const { output } = await fresh.generate({})
			attest(bundles[1] === bundles[0]).equals(false)
			attest(bundles[1]).equals(output[0].code)
		})

		it("vite rebuilds each module under them, or fails where they change its config", async () => {
			const root = settingsApp()
			const { bundles, errors, collecting, onEvent, settled } = watched()
			const built = (watch: object | null = null) =>
				withNodeEnv("production", async () => {
					const config = viteConfig({ cwd: root }, root)
					return viteBuild({
						...config,
						plugins: [...config.plugins!, collecting],
						build: {
							write: false,
							minify: false,
							lib: { entry: "main.ts", formats: ["es"] },
							watch
						}
					})
				})
			const watcher = (await built({})) as Rolldown.RolldownWatcher
			watcher.on("event", onEvent)
			try {
				await settled(1)
				writeSettings(root, { optimize: "size" })
				await settled(2)
				// arktype's own runtime, which Vite's config inlines
				writeSettings(root, { runtime: "arktype" })
				await settled(3)
			} finally {
				await watcher.close()
			}
			writeSettings(root, { optimize: "size" })
			await built()
			attest(bundles[1] === bundles[0]).equals(false)
			attest(bundles[1]).equals(bundles[2])
			attest(
				errors.map(error =>
					error.endsWith(writeWatchedSettingsMessage("ark.json", "vite"))
				)
			).equals([true])
		})

		// in development throughout, as Vite reads its mode again as it restarts
		it("vite's dev server restarts under them", () =>
			withNodeEnv("development", async () => {
				const root = settingsApp()
				const served = async () => {
					const server = await createServer(viteConfig({ cwd: root }, root))
					return {
						server,
						code: async () => (await server.transformRequest("/main.ts"))?.code
					}
				}
				const { server, code } = await served()
				let restarted: string | undefined
				try {
					const before = await code()
					writeSettings(root, { optimize: "size" })
					server.watcher.emit("change", join(root, "ark.json"))
					// a request it answers while restarting fails
					for (let waited = 0; ; waited += 50) {
						restarted = await code().catch(() => undefined)
						if (restarted !== undefined && restarted !== before) break
						if (waited > 20_000) throw new Error("it never restarted")
						await new Promise(resolve => setTimeout(resolve, 50))
					}
				} finally {
					await server.close()
				}
				const fresh = await served()
				try {
					attest<string>(restarted).equals((await fresh.code())!)
				} finally {
					await fresh.server.close()
				}
			}))

		it("webpack fails under them, watching them as each module's", async () => {
			const root = settingsApp("main.js")
			const compiler = webpack({
				mode: "development",
				context: root,
				entry: "./main.js",
				target: "node",
				devtool: false,
				output: { path: join(root, "out") },
				plugins: [precompile.webpack({ cwd: root })]
			})
			// each build's errors, as its compilation's: one rejected from the
			// compiler's own hook fails the compiler, which Next's dev server
			// then waits on for good instead of showing it
			const errors: string[][] = []
			const watching = compiler.watch({}, (error, stats) => {
				errors.push(
					error ?
						[`the compiler failed: ${error.message}`]
					:	stats!
							.toJson({ all: false, errors: true })
							.errors!.map(error => error.message)
				)
				if (errors.length === 1) writeSettings(root, { optimize: "size" })
			})
			for (let waited = 0; errors.length < 2 && waited < 20_000; waited += 50)
				await new Promise(resolve => setTimeout(resolve, 50))
			await new Promise(resolve => watching!.close(resolve))
			attest(errors).equals([
				[],
				[writeWatchedSettingsMessage("ark.json", "webpack")]
			])
		})

		it("esbuild fails under them until they're restored", async () => {
			const root = settingsApp()
			const ctx = await context({
				entryPoints: [join(root, "main.ts")],
				bundle: true,
				write: false,
				format: "esm",
				conditions,
				logLevel: "silent",
				plugins: [precompile.esbuild({ cwd: root, conditions })]
			})
			const rebuilt = () =>
				ctx.rebuild().then(
					result => result.outputFiles[0].text,
					(e: { errors: { text: string }[] }) =>
						e.errors.map(error => error.text)
				)
			try {
				const first = await rebuilt()
				writeSettings(root, { optimize: "size" })
				const changed = await rebuilt()
				writeSettings(root, { errors: "first" })
				attest([changed, (await rebuilt()) === first]).equals([
					[writeWatchedSettingsMessage("ark.json", "esbuild")],
					true
				])
			} finally {
				await ctx.dispose()
			}
		})
	})

	it("fails once per dependency importing arktype, or warns with allowUnsafe", async () => {
		const shared = writeStandaloneDependencyMessage("shared")
		const prebuilt = writePrecompiledDependencyMessage("prebuilt")
		attest(await buildDependency("shared.ts")).equals({
			errors: [shared],
			warnings: []
		})
		attest(await buildDependency("prebuilt.ts")).equals({
			errors: [withAllowUnsafe(prebuilt)],
			warnings: []
		})
		attest(await buildDependency("shared.ts", { runtime: "arktype" })).equals({
			errors: [],
			warnings: []
		})
		attest(await buildDependency("shared.ts", { allowUnsafe: true })).equals({
			errors: [],
			warnings: [shared]
		})
		attest(await buildDependency("prebuilt.ts", { allowUnsafe: true })).equals({
			errors: [],
			warnings: [prebuilt]
		})
	})

	it("precompiles a dependency the program's settings name", async () => {
		const root = writeFixture(
			{
				"package.json": '{ "type": "module" }',
				...packageFiles("untagged", {
					"index.js":
						'import { type } from "arktype"\n\nexport const Tagged = type({ tag: "string" })\n',
					"index.d.ts":
						'export declare const Tagged: import("arktype").Type<{ tag: string }>\n'
				}),
				"main.ts": readFileSync(join(library, "main.ts"), "utf8").replace(
					'from "tagged"',
					'from "untagged"'
				)
			},
			tempPath("untagged")
		)
		const refused = await bundlers
			.esbuild({ cwd: root }, root)
			.catch((e: { errors: { text: string }[] }) => e.errors[0].text)
		attest(refused).equals(writeStandaloneDependencyMessage("untagged"))
		const standalone = await bundlers.esbuild(
			{ cwd: root, dependencies: { untagged: "aot" } },
			root
		)
		attest(run(standalone)).equals(runPlain(library))
		attest(standalone.includes(parserMessage)).equals(false)
	})

	it("runs a dependency the program's settings name on arktype", async () => {
		const root = writeFixture(
			{
				"package.json": '{ "type": "module" }',
				// as drizzle-arktype creates Types from tables
				...packageFiles("tables", {
					"index.js":
						'import { type } from "arktype"\n\nexport const typeOf = columns => type(Object.fromEntries(columns.map(c => [c, "string"])))\n',
					"index.d.ts":
						'export declare const typeOf: (columns: string[]) => import("arktype").Type<Record<string, string>>\n'
				}),
				"config.ts":
					'import { configure } from "arktype/config"\n\nconfigure({ onUndeclaredKey: "delete" })\n',
				"main.ts": `import "./config.ts"
import { type } from "arktype"
import { typeOf } from "tables"

const Row = typeOf(["name"])
const Email = type({ email: "string.email" })

const failed = [Row({ name: 1 }), Email({ email: "x" })]
console.log(
	JSON.stringify([
		Row({ name: "Ada", extra: 1 }),
		failed.map(out => out instanceof type.errors && out.summary),
		(await Row["~standard"].validate({})).issues?.map(issue => issue.message)
	])
)
`
			},
			tempPath("tables")
		)
		const opts = {
			cwd: root,
			config: "config.ts",
			dependencies: { tables: "arktype" }
		} as const
		const expected = runPlain(root)
		attest(JSON.parse(expected)).snap([
			{ name: "Ada" },
			["name must be a string", "email must be an email address"],
			["must be a string (was missing)"]
		])
		// the dependency's Types are arktype's, and only Email is precompiled
		const precompiled = (out: string) => out.replace(' (was \\"x\\")', "")
		for (const bundle of [
			await bundlers.esbuild(opts, root),
			await withNodeEnv("production", () => bundlers.vite(opts, root))
		])
			attest(run(bundle)).equals(precompiled(expected))
	})

	it("runs a workspace package the program's settings name on arktype", async () => {
		const root = writeFixture(
			{
				"package.json": '{ "type": "module" }',
				// linked as a pnpm, npm or yarn workspace links it, from its own directory
				...packageFiles(
					"@acme/tables",
					{
						"index.js":
							'import { type } from "arktype"\n\nexport const typeOf = columns => type(Object.fromEntries(columns.map(c => [c, "string"])))\n'
					},
					{},
					"packages/tables"
				),
				"main.ts": `import { type } from "arktype"
import { typeOf } from "@acme/tables"

// columns the build can't know, as a table read from a database's schema
const Row = typeOf(JSON.parse(process.env.COLUMNS ?? '["name"]'))
console.log(JSON.stringify([Row({ name: "Ada" }), Row({ name: 1 }) instanceof type.errors]))
`
			},
			tempPath("workspaceTables")
		)
		rmSync(join(root, "node_modules"), { recursive: true, force: true })
		mkdirSync(join(root, "node_modules", "@acme"), { recursive: true })
		symlinkSync(
			"../../packages/tables",
			join(root, "node_modules", "@acme", "tables")
		)
		const opts = {
			cwd: root,
			dependencies: { "@acme/tables": "arktype" }
		} as const
		const expected = runPlain(root)
		attest(JSON.parse(expected)).snap([{ name: "Ada" }, true])
		for (const bundle of [
			await bundlers.esbuild(opts, root),
			await withNodeEnv("production", () => bundlers.vite(opts, root))
		])
			attest(run(bundle)).equals(expected)
	})

	it("builds a dependency reading only what arktype's runtime exports", async () => {
		attest(await buildDependency("adapter.ts")).equals({
			errors: [],
			warnings: []
		})
	})

	it("names a Vite plugin ahead of it that transforms the config module", async () => {
		const root = writeFixture(
			{
				"config.ts":
					'import { configure } from "arktype/config"\n\nconfigure({ onUndeclaredKey: "delete" })\n',
				"main.ts":
					'import "./config.ts"\nimport { type } from "arktype"\n\nexport const User = type({ name: "string" })\n'
			},
			tempPath("transformedConfig")
		)
		const rewrite: VitePlugin = {
			name: "rewrite-config",
			enforce: "pre",
			transform: (code, id) =>
				id.endsWith("config.ts") ? code.replace("delete", "reject") : undefined
		}
		const build = (plugins: (VitePlugin | VitePlugin[])[]) =>
			viteBuild({
				...viteConfig(undefined, root),
				plugins,
				build: { write: false, lib: { entry: "main.ts", formats: ["es"] } }
			}).then(
				() => "built",
				(e: Error) => {
					const message = stripVTControlCharacters(e.message)
					// main.ts's error about the same configuration may race in after it
					return message
						.slice(message.indexOf("config.ts:"))
						.split("\n[plugin ")[0]
				}
			)
		const arktype = precompile.vite({ config: "config.ts", conditions })
		attest(await build([rewrite, arktype]))
			.snap(`config.ts:3:1  configure() is given other values than arktype in this thread already applied
  a module the configuration reads was given anew, as when it's edited while the build runs or a plugin ahead of arktype's transforms it, and arktype can't change its configuration once set
  Restart the build to apply an edit to config.ts. If it wasn't edited, exclude it from rewrite-config, which transforms it, since the build configures arktype from the module as written and the program must configure it the same.`)
		attest(
			await build([
				precompile.vite({ config: "config.ts", conditions }),
				rewrite
			])
		).equals("built")
	})

	it("fails where a module it can't precompile imports arktype", async () => {
		const root = writeFixture(
			{
				"Form.svelte":
					'<script>\nimport { type } from "arktype"\nexport const Login = type({ user: "string" })\n</script>\n',
				"main.js": 'import { Login } from "./Form.svelte"\nconsole.log(Login)\n'
			},
			tempPath("untransformed")
		)
		// loads a component's script, as Svelte's plugin compiles it
		const svelte: Plugin = {
			name: "svelte",
			setup: build =>
				build.onLoad({ filter: /\.svelte$/ }, args => ({
					contents: /<script>([\S\s]*)<\/script>/.exec(
						readFileSync(args.path, "utf8")
					)![1],
					loader: "js"
				}))
		}
		const build = (allowUnsafe?: true) =>
			esbuild({
				entryPoints: [join(root, "main.js")],
				bundle: true,
				write: false,
				format: "esm",
				conditions,
				logLevel: "silent",
				plugins: [
					precompile.esbuild({ cwd: root, conditions, allowUnsafe }),
					svelte
				]
			}).catch((e: { errors: { text: string }[] }) => e)
		const message = writeUntransformedImportMessage(
			join(root, "Form.svelte"),
			"arktype",
			root
		)
		attest((await build()).errors.map(error => error.text)).snap([
			"Form.svelte imports arktype, which a standalone build resolves to arktype/runtime, where defining a Type throws, as it can't precompile a module that isn't JavaScript or TypeScript. Move what it reads off arktype into a .ts module it imports: define its Types there, and check for errors with a function exported from there, like `export const isInvalid = (out: unknown) => out instanceof type.errors`."
		])
		const unsafe = await build(true)
		attest("warnings" in unsafe && unsafe.warnings.map(w => w.text)).equals([
			message
		])
	})

	describe("an import only the bundler resolves", () => {
		// an alias in the bundler's config alone, as Nuxt's #shared without
		// the tsconfig.json that would name it, imported from JavaScript, which
		// the repo's typecheck skips
		const root = writeFixture(
			{
				"shared/types.ts":
					'import { type } from "arktype"\n\nexport const User = type({ name: "string" })\n',
				"main.js":
					'import { User } from "#shared/types"\n\nconsole.log(String(User.errors))\n',
				"allows.js":
					'import { User } from "#shared/types"\n\nconsole.log(User.allows({ name: "Ada" }))\n',
				"Form.svelte": "<script>\n</script>\n",
				"form.js": 'import read from "./Form.svelte"\n\nconsole.log(read)\n',
				// an alias to arktype, which the bundler resolves through this
				// plugin while the precompiler waits on its answer
				"validation.js":
					'import { type } from "#validation"\n\nconst User = type({ name: "string" })\n\nconsole.log(User.allows({ name: "Ada" }))\n',
				// read as the build starts, before a module asks the bundler
				"config.js":
					'import { configure } from "arktype/config"\nimport { describe } from "#shared/describe"\n\nconfigure({ domain: { description: describe } })\n',
				"shared/describe.ts": 'export const describe = () => "a numeral"\n'
			},
			tempPath("aliased")
		)
		const shared = join(root, "shared")
		const failure =
			"main.js:3:20  User.errors reads errors, which a standalone validator lacks"

		it("vite", async () => {
			// compiles a component reading User.errors, as Svelte's does
			const svelte: VitePlugin = {
				name: "svelte",
				enforce: "pre",
				transform: (_, id) =>
					id.endsWith(".svelte") ?
						'import { User } from "#shared/types"\n\nexport default String(User.errors)\n'
					:	undefined
			}
			const config = viteConfig(undefined, root)
			const build = (entry: string, opts?: PrecompileUnpluginOptions) =>
				viteBuild({
					...config,
					plugins: [
						svelte,
						precompile.vite({ ...opts, cwd: root, conditions })
					],
					resolve: {
						...config.resolve,
						alias: [
							{ find: /^#shared\//, replacement: `${shared}/` },
							{ find: /^#validation$/, replacement: "arktype" }
						]
					},
					build: { write: false, lib: { entry, formats: ["es"] } }
				}).then(
					() => [],
					(e: { errors?: Error[] } & Error) =>
						(e.errors ?? [e]).map(
							e => stripVTControlCharacters(e.message).split("\n")[0]
						)
				)
			attest(await build("allows.js")).equals([])
			attest(await build("main.js")).equals([failure])
			attest(await build("form.js")).equals([
				"Form.svelte:3:23  User.errors reads errors, which a standalone validator lacks"
			])
			attest(await build("validation.js")).equals([])
			attest(await build("allows.js", { config: "config.js" })).equals([])
		})

		it("esbuild", async () => {
			const alias: Plugin = {
				name: "alias",
				setup: build => {
					// in the file namespace, as most plugins resolve
					build.onResolve(
						{ filter: /^#shared\//, namespace: "file" },
						args => ({
							path: join(shared, `${args.path.slice("#shared/".length)}.ts`)
						})
					)
					// naming no namespace, as many plugins resolve
					build.onResolve(
						{ filter: /^#validation$/ },
						({ kind, importer, resolveDir }) =>
							build.resolve("arktype", { kind, importer, resolveDir })
					)
				}
			}
			const build = (entry: string) =>
				esbuild({
					entryPoints: [join(root, entry)],
					bundle: true,
					write: false,
					conditions,
					logLevel: "silent",
					plugins: [alias, precompile.esbuild({ cwd: root, conditions })]
				}).then(
					() => [],
					(e: { errors: { text: string }[] }) =>
						e.errors.map(e => e.text.split("\n")[0])
				)
			attest(await build("main.js")).equals([failure])
			attest(await build("validation.js")).equals([])
		})

		it("webpack", async () => {
			const compiler = webpack({
				mode: "production",
				context: root,
				entry: "./main.js",
				target: "node",
				output: { path: join(root, "out") },
				resolve: { alias: { "#shared": shared }, extensions: [".ts", ".js"] },
				plugins: [precompile.webpack({ cwd: root })]
			})
			const stats = await new Promise<Stats | undefined>((resolve, reject) =>
				compiler.run((error, stats) =>
					compiler.close(() => (error ? reject(error) : resolve(stats)))
				)
			)
			attest(
				stats?.toJson().errors?.map(error => error.message.includes(failure))
			).equals([true])
		})
	})

	it("bundles the files arktype's runtime imports where Rollup leaves dependencies to Node", async () => {
		const root = writeFixture(
			{
				"main.ts":
					'import { type } from "arktype"\n\nconst User = type({ name: "string" })\nconst out = User({ name: 5 })\n\nconsole.log(out instanceof type.errors ? out.summary : out)\n'
			},
			tempPath("leftToNode")
		)
		// leaves dependencies to Node, as Nitro's development build does, resolving
		// a relative import of one to false, whose path Rollup then writes from
		// the inputs' directory rather than the output's
		const leaving: RollupPlugin = {
			name: "leaving",
			resolveId: (specifier, importer) =>
				!importer || importer.startsWith(root) ? undefined
				: specifier.startsWith(".") ? false
				: { id: specifier, external: true }
		}
		const stripping: RollupPlugin = {
			name: "stripping",
			transform: (code, id) =>
				id.endsWith(".ts") ?
					transformSync(code, { loader: "ts" }).code
				:	undefined
		}
		const build = await rollup({
			input: join(root, "main.ts"),
			plugins: [precompile.rollup({ conditions }), leaving, stripping],
			onwarn: () => {}
		})
		const { output } = await build.generate({ format: "es" })
		attest(
			output[0].imports.filter(id => isAbsolute(id) || id.startsWith("."))
		).equals([])
		writeFileSync(join(root, "main.mjs"), output[0].code)
		attest(runPlain(root, "main.mjs")).snap("name must be a string\n")
	})

	describe("modules another plugin writes", () => {
		const root = writeFixture(
			{
				"types.ts":
					'import { type } from "arktype"\n\nexport const User = type({ name: "string" })\n',
				"Form.svelte": "<script>\n</script>\n",
				"main.js": 'import read from "./Form.svelte"\n\nconsole.log(read)\n'
			},
			tempPath("unwritten")
		)
		// compiles a component reading User as `read` does, as Svelte's does
		const svelte = (read: string): VitePlugin => ({
			name: "svelte",
			enforce: "pre",
			transform: (_, id) =>
				id.endsWith(".svelte") ?
					`import { User } from "./types.ts"\n\nexport default ${read}\n`
				:	undefined
		})
		const build = (read: string, opts: PrecompileUnpluginOptions = {}) =>
			viteBuild({
				...viteConfig(undefined, root),
				plugins: [
					svelte(read),
					precompile.vite({ cwd: root, conditions, ...opts })
				],
				build: { write: false, lib: { entry: "main.js", formats: ["es"] } }
			}).then(
				() => [],
				(e: { errors?: Error[] } & Error) =>
					(e.errors ?? [e]).map(e => stripVTControlCharacters(e.message))
			)

		it("builds one reading what a validator has", async () => {
			attest(await build('User.allows({ name: "Ada" })')).equals([])
		})

		it("fails one reading what a validator lacks, as each build checks", async () => {
			const failure = [
				"Form.svelte:3:16  User.errors reads errors, which a standalone validator lacks"
			]
			const messages = await build("User.errors")
			attest(messages.map(message => message.split("\n")[0])).equals(failure)
			for (const prune of [true, false]) {
				attest(
					(
						await withNodeEnv("production", () =>
							build("User.errors", { prune })
						)
					).map(message => message.split("\n")[0])
				).equals(failure)
			}
		})

		it("fails one reading what only a precompiled site could", async () => {
			attest(await build("User.description")).snap([
				"Form.svelte:3:16  User.description can't be precompiled in a module another plugin writes\n  the build reads Form.svelte only once another plugin has written it, so it can't write a validator there\n  Move it into a .ts or .js module of its own that this one imports, which the build precompiles, or build with runtime: \"arktype\"."
			])
		})

		it("fails a development server's", async () => {
			const server = await withNodeEnv("development", () =>
				createServer({
					...viteConfig(undefined, root),
					plugins: [
						svelte("User.errors"),
						precompile.vite({ cwd: root, conditions })
					]
				})
			)
			try {
				const message = await server.environments.client
					.transformRequest("/Form.svelte")
					.then(
						() => "",
						(e: Error) => e.message
					)
				attest(message.split("\n")[0]).equals(
					"Form.svelte:3:16  User.errors reads errors, which a standalone validator lacks"
				)
			} finally {
				await server.close()
			}
		})

		it("fails a build listing it ahead of TanStack Router's code splitter", async () => {
			const message = await viteBuild({
				...viteConfig(undefined, root),
				plugins: [
					precompile.vite({ cwd: root, conditions }),
					{
						name: "tanstack-router:code-splitter:compile-reference-file",
						enforce: "pre"
					}
				]
			}).then(
				() => "",
				(e: Error) => e.message
			)
			attest(message).snap(
				"arktype's plugin is listed ahead of TanStack Router's, which splits a route's code after arktype's precompiles it, into modules it reads unprecompiled. List precompile.vite() after tanstackRouter() in vite.config's plugins."
			)
		})
	})

	describe("fails where a module it leaves can call a helper it folds", () => {
		const root = writeFixture(
			{
				"fields.ts":
					'import { type } from "arktype"\nexport const text = (max: number) => type(`0 < string <= ${max}`)\n',
				"Form.svelte":
					'<script>\nimport { text } from "./fields.ts"\nexport const Name = text(50)\n</script>\n',
				"main.ts":
					'import { text } from "./fields.ts"\nexport const Bio = text(500)\nconsole.log(Bio)\n',
				"form.js": 'import { Name } from "./Form.svelte"\nconsole.log(Name)\n'
			},
			tempPath("unfolded")
		)
		const scriptOf = (path: string) =>
			/<script>([\S\s]*)<\/script>/.exec(readFileSync(path, "utf8"))![1]
		const untransformed = writeUntransformedHelperMessage(
			"Form.svelte",
			"fields.ts",
			"text"
		)

		it("esbuild", async () => {
			// loads a component's script, as Svelte's plugin compiles it
			const svelte: Plugin = {
				name: "svelte",
				setup: build =>
					build.onLoad({ filter: /\.svelte$/ }, args => ({
						contents: scriptOf(args.path),
						loader: "js",
						resolveDir: root
					}))
			}
			const build = (entry: string) =>
				esbuild({
					entryPoints: [join(root, entry)],
					bundle: true,
					write: false,
					format: "esm",
					conditions,
					logLevel: "silent",
					plugins: [precompile.esbuild({ cwd: root, conditions }), svelte]
				}).then(
					() => [],
					(e: { errors: { text: string }[] }) => e.errors.map(e => e.text)
				)
			attest(await build("main.ts")).equals([])
			attest(await build("form.js")).equals([untransformed])
			attest(await build("fields.ts")).equals([
				writeEntryHelperMessage("fields.ts", "text")
			])
		})

		it("vite", async () => {
			const build = (input: string) =>
				viteBuild({
					...viteConfig(undefined, root),
					plugins: [
						precompile.vite({ cwd: root, conditions }),
						{
							name: "svelte",
							load: id => (id.endsWith(".svelte") ? scriptOf(id) : undefined)
						}
					],
					build: {
						write: false,
						rollupOptions: { input: join(root, input) }
					}
				}).then(
					() => [],
					(e: { errors?: Error[]; message: string }) =>
						e.errors?.map(e => e.message) ?? [e.message]
				)
			attest(await build("main.ts")).equals([])
			// the plugin reading what others write refuses the call first
			attest(await build("form.js")).equals([
				"Form.svelte:3:21  text(50) can't be precompiled in a module another plugin writes\n  the build reads Form.svelte only once another plugin has written it, so it can't write a validator there\n  Move it into a .ts or .js module of its own that this one imports, which the build precompiles, or build with runtime: \"arktype\"."
			])
		})

		const compilers = {
			webpack: [webpack, precompile.webpack],
			Rspack: [rspack, precompile.rspack]
		} as const
		const loaded = writeFixture(
			{
				"fields.js":
					'import { type } from "arktype"\nexport const text = max => type(`0 < string <= ${max}`)\n',
				"Form.svelte":
					'<script>\nimport { text } from "./fields.js"\nexport const Name = text(50)\n</script>\n',
				"form.js": 'import { Name } from "./Form.svelte"\nconsole.log(Name)\n',
				"svelte.cjs":
					"module.exports = source => /<script>([\\S\\s]*)<\\/script>/.exec(source)[1]\n"
			},
			tempPath("unfoldedWebpack")
		)
		for (const name of Object.keys(compilers) as (keyof typeof compilers)[]) {
			it(name, async () => {
				const [compile, plugin] = compilers[name]
				const compiler = (compile as typeof webpack)({
					mode: "production",
					context: loaded,
					entry: "./form.js",
					target: "node",
					output: { path: join(loaded, "out", name) },
					module: {
						rules: [{ test: /\.svelte$/, loader: join(loaded, "svelte.cjs") }]
					},
					plugins: [plugin({ cwd: loaded }) as never]
				})
				const stats = await new Promise<Stats | undefined>((resolve, reject) =>
					compiler.run((error, stats) =>
						compiler.close(() => (error ? reject(error) : resolve(stats)))
					)
				)
				// the plugin reading what others write refuses the call first
				attest(
					stats
						?.toJson()
						.errors?.map(error =>
							stripVTControlCharacters(error.message).includes(
								"Form.svelte:3:21  text(50) can't be precompiled in a module another plugin writes"
							)
						)
				).equals([true])
			})
		}
	})

	describe("fails where a module with no file of its own imports arktype", () => {
		const source =
			'import { type } from "arktype"\nexport const User = type({ name: "string" })\n'
		const url = `data:text/javascript,${encodeURIComponent(source)}`
		const root = writeFixture(
			{ "main.js": `export { User } from ${JSON.stringify(url)}\n` },
			tempPath("fileless")
		)
		const failure = (id: string) => writeFilelessImportMessage(id, "arktype")

		it("esbuild", async () => {
			const build = (options: BuildOptions) =>
				esbuild({
					bundle: true,
					write: false,
					format: "esm",
					absWorkingDir: root,
					conditions: [...conditions, "production"],
					logLevel: "silent",
					...options
				}).then(
					() => [],
					(e: { errors: { text: string }[] }) => e.errors.map(e => e.text)
				)
			// a plugin's own namespace, as Sury's benchmark loads its entries
			const virtual: Plugin = {
				name: "virtual",
				setup: build => {
					build.onResolve({ filter: /^virtual:/ }, args => ({
						path: args.path,
						namespace: "virtual"
					}))
					build.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({
						contents: source,
						loader: "js",
						resolveDir: root
					}))
				}
			}
			attest(
				await build({
					entryPoints: ["virtual:schemas"],
					plugins: [virtual, precompile.esbuild({ cwd: root, conditions })]
				})
			).equals([failure("virtual:schemas")])
			attest(
				await build({
					stdin: { contents: source, resolveDir: root },
					plugins: [precompile.esbuild({ cwd: root, conditions })]
				})
			).equals([failure("<stdin>")])
			// esbuild names it as a file where both of these are set
			attest(
				await build({
					stdin: { contents: source, resolveDir: root, sourcefile: "main.ts" },
					plugins: [precompile.esbuild({ cwd: root, conditions })]
				})
			).equals([failure("<stdin>")])
		})

		it("vite", async () => {
			const message = await viteBuild({
				...viteConfig(undefined, root),
				plugins: [
					{
						name: "virtual",
						resolveId: id =>
							id === "virtual:schemas" ? "\0virtual:schemas" : undefined,
						load: id => (id === "\0virtual:schemas" ? source : undefined)
					},
					precompile.vite({ cwd: root, conditions })
				],
				build: { write: false, rollupOptions: { input: "virtual:schemas" } }
			}).then(
				() => [],
				(e: { errors: Error[] }) => e.errors.map(e => e.message)
			)
			attest(message).equals([failure("virtual:schemas")])
		})

		it("webpack", async () => {
			const compiler = webpack({
				mode: "production",
				context: root,
				entry: "./main.js",
				target: "node",
				output: { path: join(root, "out") },
				plugins: [precompile.webpack({ cwd: root })]
			})
			const stats = await new Promise<Stats | undefined>((resolve, reject) =>
				compiler.run((error, stats) =>
					compiler.close(() => (error ? reject(error) : resolve(stats)))
				)
			)
			// webpack follows it with hints for a failed resolution
			attest(
				stats
					?.toJson()
					.errors?.map(error => error.message.includes(failure(url)))
			).equals([true])
		})
	})

	it("fails where another esbuild plugin loads a module ahead of it", async () => {
		const root = writeFixture(
			{
				"main.ts":
					'import { type } from "arktype"\nexport const User = type({ name: "string" })\n'
			},
			tempPath("loadedFirst")
		)
		const loader: Plugin = {
			name: "loader",
			setup: build =>
				build.onLoad({ filter: /\.ts$/ }, args => ({
					contents: readFileSync(args.path, "utf8"),
					loader: "ts"
				}))
		}
		const errors = await esbuild({
			entryPoints: [join(root, "main.ts")],
			bundle: true,
			write: false,
			conditions,
			logLevel: "silent",
			plugins: [loader, precompile.esbuild({ cwd: root, conditions })]
		}).then(
			() => [],
			(e: { errors: { text: string }[] }) => e.errors.map(e => e.text)
		)
		attest(errors).equals([
			writeLoadedFirstMessage(join(root, "main.ts"), "arktype", root)
		])
	})

	it("fails for a second copy of arktype, of another version", async () => {
		const vite = (runtime?: "arktype") =>
			viteBuild({
				root: dependencies,
				configFile: false,
				logLevel: "silent",
				plugins: [precompile.vite({ runtime, cwd: dependencies })],
				build: { write: false, lib: { entry: "forked.ts", formats: ["es"] } }
			}).then(
				() => "",
				(e: Error) => e.message
			)
		const report = `arktype resolves to more than one copy
  ${arktypeVersion} at node_modules/arktype, reached from forked.ts
  2.1.0 at node_modules/forked/node_modules/arktype, reached from node_modules/forked/index.js`
		for (const runtime of [undefined, "arktype"] as const) {
			const { errors } = await buildDependency("forked.ts", { runtime })
			attest(errors.some(text => text.includes(report))).equals(true)
			attest((await vite(runtime)).includes(report)).equals(true)
			if (runtime) continue
			// its copy is also a version other than the build's own
			attest(errors.filter(text => text.includes("@ark/aot runs on"))).equals([
				`arktype resolves to 2.1.0, but @ark/aot runs on ${arktypeVersion}
  2.1.0 at node_modules/forked/node_modules/arktype, reached from node_modules/forked/index.js
  ${arktypeVersion} at ${ownPath("type")}, which @ark/aot imports
  ${versionHint}`
			])
		}
	})

	it("names the @ark/aot released with a program's own arktype", async () => {
		attest(
			(await buildDependency("upgraded/main.ts")).errors.filter(text =>
				text.includes("arktype resolves to")
			)
		).equals([
			`upgraded/main.ts:1:22  arktype resolves to 9.0.0, but @ark/aot runs on ${arktypeVersion}
  9.0.0 at upgraded/node_modules/arktype, reached from upgraded/main.ts
  ${arktypeVersion} at ${ownPath("type")}, which @ark/aot imports
  A precompiled validator is written for the arktype it was built with. Install the @ark/aot released with arktype 9.0.0, so it imports what the program does: npm i -D @ark/aot@9.1.0`
		])
	})

	it("bundles only the Types and members a program reads", async () => {
		const files = {
			"user.ts": `import { type } from "arktype"

console.log("user.ts")
export const User = type({ name: "string", age: "number.integer" })
export const Unimported = type({ a: "'unimported'" })
`,
			// TypeScript's defaults, which drop an import nothing reads
			"tsconfig.json": "{}"
		}
		const validated = writeFixture(
			{
				...files,
				"main.ts": `import { ArkErrors, type } from "arktype"
import { User } from "./user.ts"

const out = User({ name: 1, age: 1 })
console.log(out instanceof ArkErrors, out instanceof type.errors)
`
			},
			tempPath("imported")
		)
		const bundle = await bundlers.esbuild({ cwd: validated }, validated)
		attest(run(bundle)).equals("user.ts\ntrue true\n")
		attest(bundle.includes("unimported")).equals(false)
		// a Type read only for introspection needs no validator
		for (const [name, main] of Object.entries({
			introspectedOnly: `import { type } from "arktype"

const User = type({ name: "string", age: "number.integer" })
console.log(JSON.stringify(User.toJsonSchema()))
`,
			introspectedImport: `import { User } from "./user.ts"

console.log(JSON.stringify(User.toJsonSchema()))
`
		})) {
			const root = writeFixture({ ...files, "main.ts": main }, tempPath(name))
			const introspected = await bundlers.esbuild({ cwd: root }, root)
			attest(run(introspected)).equals(runPlain(root))
			attest(introspected.includes("tAllows")).equals(false)
		}
	})

	it("a Type another module writes", async () => {
		const root = writeFixture(
			{
				"containers.ts": `import { type } from "arktype"
export const H = { a: type("string") }
`,
				"mutate.ts": `import { type } from "arktype"
import { H } from "./containers.ts"
H.a = type("number") as never
`,
				"main.ts": `import { type } from "arktype"
import "./mutate.ts"
import { H } from "./containers.ts"
const T = type({ x: H.a })
console.log(T.allows({ x: 1 }))
`
			},
			tempPath("writtenElsewhere")
		)
		// production's, which checks nothing at creation
		const build = (opts: PrecompileUnpluginOptions) =>
			esbuild({
				entryPoints: [join(root, "main.ts")],
				bundle: true,
				write: false,
				format: "esm",
				conditions: [...conditions, "production"],
				logLevel: "silent",
				plugins: [precompile.esbuild({ cwd: root, conditions, ...opts })]
			}).then(
				({ outputFiles }) => outputFiles[0].text,
				(e: { errors: { text: string }[] }) => e.errors.map(e => e.text)
			)
		attest(runPlain(root)).equals("true\n")
		// a pruned build reads the whole program, so refuses the site
		attest(await build({})).snap([
			"main.ts:4:11  type({ x: H.a }) cannot be precompiled\n  `H` is imported from containers.ts\n  `H` is written at mutate.ts:3:1, so its value at the site is not known\n  Write the value whole in its literal. Where it differs by case, define a Type for each case and choose one at runtime."
		])
		// one reading a module at a time checks the Type it reads off the holder
		attest(thrownBy((await build({ prune: false })) as string)).snap(
			"`H.a` is another Type, but was precompiled as the Type it was at build"
		)
	})

	it("a holder a module loads in a way the build doesn't follow", async () => {
		const root = writeFixture(
			{
				"containers.ts": `export const H = { limit: 3 }
`,
				"main.ts": `import { type } from "arktype"
import { H } from "./containers.ts"
export const load = () => import("./containers.ts")
const T = type({ x: \`string <= \${H.limit}\` })
console.log(T.allows({ x: "abc" }), T.allows({ x: "abcd" }))
`,
				"written.ts": `import { type } from "arktype"
import { H } from "./containers.ts"
const { H: loaded } = await import("./containers.ts")
loaded.limit = 4
const T = type({ x: \`string <= \${H.limit}\` })
console.log(T.allows({ x: "abc" }))
`
			},
			tempPath("looseHolder")
		)
		const build = (opts: PrecompileUnpluginOptions, entry = "main.ts") =>
			esbuild({
				entryPoints: [join(root, entry)],
				bundle: true,
				write: false,
				format: "esm",
				conditions: [...conditions, "production"],
				logLevel: "silent",
				plugins: [precompile.esbuild({ cwd: root, conditions, ...opts })]
			}).then(
				({ outputFiles }) => outputFiles[0].text,
				(e: { errors: { text: string }[] }) => e.errors.map(e => e.text)
			)
		// a pruned build reads the whole program, and where it can't tell that
		// nothing writes the value, precompiles the site as a build reading one
		// module does: its factory checks the value it read
		attest(run((await build({})) as string)).equals("true false\n")
		attest(run((await build({ prune: false })) as string)).equals(
			"true false\n"
		)
		attest(thrownBy((await build({}, "written.ts")) as string)).equals(
			"`H.limit` is 4, but was precompiled as 3"
		)
	})

	it("a list a site reads whole, which a production build checks by a digest", async () => {
		const site = `const T = type({ currency: type.enumerated(...currencies) })
console.log(T.allows({ currency: "ALL" }), T.allows({ currency: "USD" }))
`
		const root = writeFixture(
			{
				"containers.ts": `export const currencies = ["AED", "AFN", "ALL", "AMD"]
`,
				"main.ts": `import { type } from "arktype"
import { currencies } from "./containers.ts"
${site}`,
				"written.ts": `import { type } from "arktype"
import { currencies } from "./containers.ts"
const loaded = await import("./containers.ts")
loaded.currencies[2] = "XXX"
${site}`
			},
			tempPath("digestedHolder")
		)
		const build = (opts: PrecompileUnpluginOptions, entry = "main.ts") =>
			esbuild({
				entryPoints: [join(root, entry)],
				bundle: true,
				write: false,
				format: "esm",
				conditions: [...conditions, "production"],
				logLevel: "silent",
				plugins: [precompile.esbuild({ cwd: root, conditions, ...opts })]
			}).then(({ outputFiles }) => outputFiles[0].text)
		const checksOf = (js: string) =>
			js
				.match(/^ +check(?:Digest|Facts|Input)\(.*$/gm)
				?.map(line => line.trim())
		const js = await build({})
		attest(checksOf(js)).snap([
			'checkDigest(p0, "1cl1e3qjbc7", "`currencies`");'
		])
		attest(run(js)).equals("true false\n")
		attest(thrownBy(await build({}, "written.ts"))).equals(
			"`currencies` holds other keys or values than it was precompiled with"
		)
		// what checks each Type it receives names each value too
		attest(checksOf(await build({ creationChecks: "types" }))).snap([
			'checkFacts(describeShape(p0), "an array of length 4", "`currencies`");',
			'checkInput(p0[0], "AED", "`currencies[0]`");',
			'checkInput(p0[1], "AFN", "`currencies[1]`");',
			'checkInput(p0[2], "ALL", "`currencies[2]`");',
			'checkInput(p0[3], "AMD", "`currencies[3]`");'
		])
		// one written for size checks as much, and doesn't hold what names it
		const small = await build({ optimize: "size" })
		attest(checksOf(small)).snap(['checkDigest(p0, "1cl1e3qjbc7");'])
		attest(run(small)).equals("true false\n")
		attest(thrownBy(await build({ optimize: "size" }, "written.ts"))).equals(
			"A value a validator reads holds other keys or values than it was precompiled with"
		)
	})

	it("a Type read off a holder", async () => {
		const root = writeFixture(
			{
				"containers.ts": `import { type } from "arktype"
export const H = { a: type("string") }
export const Other = type("number")
`,
				"main.ts": `import { type } from "arktype"
import { H, Other } from "./containers.ts"
const T = type({ x: H.a })
console.log(T.allows({ x: "a" }), Other.allows(1))
`,
				"plain.ts": `import { type } from "arktype"
import { Other } from "./containers.ts"
const T = type({ x: Other })
console.log(T.allows({ x: 1 }))
`
			},
			tempPath("readOffHolder")
		)
		const build = (entry: string) =>
			esbuild({
				entryPoints: [join(root, entry)],
				bundle: true,
				write: false,
				format: "esm",
				conditions: [...conditions, "production"],
				logLevel: "silent",
				plugins: [precompile.esbuild({ cwd: root, conditions })]
			}).then(({ outputFiles }) => outputFiles[0].text)
		const js = await build("main.ts")
		attest(run(js)).equals("true true\n")
		// a write the build couldn't see, as code it doesn't read may make
		const written = js.replace(/^var T = /m, "H.a = Other\n$&")
		attest(thrownBy(written)).snap(
			"`H.a` is another Type, but was precompiled as the Type it was at build"
		)
		// a program reading no Type off a holder holds no ids to compare
		attest((await build("plain.ts")).includes("holdHoles")).equals(false)
	})

	it("undetailed bundles", async () => {
		const reads = join(undetailed, "reads")
		const message = `${join(undetailed, "node_modules", "reads", "index.js")} imports arktype/schema, which a build with errors: "none" can't load beside its runtime, a copy of arktype/schema's whose errors are a class of their own. Import what it reads from arktype, which a standalone build resolves to that runtime, or build without errors: "none".`
		for (const bundler of ["esbuild", "vite"] as const) {
			attest(
				run(
					await bundlers[bundler](
						{ cwd: undetailed, errors: "none" },
						undetailed
					)
				)
			).equals(undetailedOutput)
			const failed = await bundlers[bundler](
				{ cwd: reads, errors: "none" },
				reads
			).then(
				() => "",
				(e: Error) => e.message
			)
			attest(failed.includes(message)).equals(true)
		}
		// in this repo the runtime it loads in place of @ark/schema's re-exports it
		const { metafile } = await esbuild({
			entryPoints: [join(undetailed, "main.ts")],
			// which each input's path is relative to
			absWorkingDir: fromHere("..", "..", ".."),
			bundle: true,
			write: false,
			metafile: true,
			conditions,
			logLevel: "silent",
			plugins: [
				precompile.esbuild({ cwd: undetailed, errors: "none", conditions })
			]
		})
		attest(
			Object.keys(metafile.inputs).filter(path =>
				path.includes("schema/runtime")
			)
		).snap(["ark/schema/runtime.ts", "ark/schema/runtimeNone.ts"])
	})

	it("resolves the runtime of webpack's mode", async () => {
		const resolvedIn = async (mode: string) => {
			const [plugin] = precompile.raw(
				{ cwd: app, conditions },
				{
					framework: "webpack",
					webpack: { compiler: {} as never },
					versions: {}
				}
			) as unknown as [RawHooks]
			plugin.webpack({
				options: { cache: false, mode, module: { rules: [] } },
				hooks: {
					compilation: { tap: () => {} },
					thisCompilation: { tap: () => {} }
				}
			})
			const resolved = await plugin.resolveId.handler.call(
				{ warn: () => {} },
				"arktype",
				join(app, "main.ts")
			)
			return relative(fromHere("..", ".."), resolved!).replace(/\\/g, "/")
		}
		attest([
			await resolvedIn("development"),
			await resolvedIn("production")
		]).snap(["type/runtimeDevelopment.ts", "type/runtime.ts"])
	})

	it("resolves the runtime of the mode Rsbuild gives each compiler", async () => {
		const resolvedIn = async (mode: string) => {
			const [plugin] = precompile.raw(
				{ cwd: app, conditions },
				{ framework: "rsbuild", versions: {} }
			) as unknown as [
				RawHooks & {
					rsbuild: { setup(api: object): void }
				}
			]
			const plugins: { apply(compiler: object): void }[] = []
			plugin.rsbuild.setup({
				modifyRspackConfig: (modify: (config: object) => void) =>
					modify({ plugins })
			})
			for (const { apply } of plugins) {
				apply({
					context: app,
					options: { cache: false, mode, module: { rules: [] } },
					hooks: {
						compilation: { tap: () => {} },
						thisCompilation: { tap: () => {} }
					}
				})
			}
			const resolved = await plugin.resolveId.handler.call(
				{ warn: () => {} },
				"arktype",
				join(app, "main.ts")
			)
			return relative(fromHere("..", ".."), resolved!).replace(/\\/g, "/")
		}
		attest([
			await resolvedIn("development"),
			await resolvedIn("production")
		]).snap(["type/runtimeDevelopment.ts", "type/runtime.ts"])
	})

	it("resolves the runtime of Farm's mode, leaving it the files it loads", async () => {
		const farmPlugin = precompile.farm({ cwd: app, conditions }) as unknown as {
			configResolved(config: object): void
			resolve: {
				executor(
					params: object,
					context: object
				): Promise<{
					resolvedPath: string
				} | null>
			}
			load: { executor(params: object, context: object): Promise<unknown> }
		}
		const context = { warn: () => {}, error: () => {} }
		const resolvedIn = async (mode: string) => {
			farmPlugin.configResolved({ compilation: { mode } })
			const resolved = await farmPlugin.resolve.executor(
				{ source: "arktype", importer: join(app, "main.ts"), kind: "import" },
				context
			)
			return relative(fromHere("..", ".."), resolved!.resolvedPath).replace(
				/\\/g,
				"/"
			)
		}
		attest([
			await resolvedIn("development"),
			await resolvedIn("production")
		]).snap(["type/runtimeDevelopment.ts", "type/runtime.ts"])
		// Farm fails a load a plugin answers with nothing
		attest(
			await farmPlugin.load.executor(
				{
					resolvedPath: fromHere(
						"..",
						"..",
						"schema",
						"shared",
						"issueFeatures.ts"
					),
					query: []
				},
				context
			)
		).equals(null)
	})

	it("loads the modules a webpack build's cache kept", async () => {
		const cache = {
			type: "filesystem",
			cacheLocation: join(writeFixture({}), "default-production")
		}
		// each build of a process, the second restoring what the first cached
		const webpackBuild = () => {
			const [plugin] = precompile.raw(
				{ cwd: app, conditions },
				{
					framework: "webpack",
					webpack: { compiler: {} as never },
					versions: {}
				}
			) as unknown as [RawHooks]
			plugin.webpack({
				options: { cache, module: { rules: [] } },
				hooks: {
					compilation: { tap: () => {} },
					thisCompilation: { tap: () => {} }
				}
			})
			return plugin
		}
		const id = join(app, "schemas.ts")
		const transformed = await webpackBuild().transform.handler.call(
			{ addWatchFile: () => {}, warn: () => {} },
			readFileSync(id, "utf8"),
			id
		)
		const specifiers = [...transformed.code.matchAll(/"(~arktype\/[^"]+)"/g)]
		const cached = webpackBuild()
		attest(
			specifiers.every(([, specifier]) =>
				cached.load.handler(`\0${specifier}`)?.includes("arktype/runtime")
			)
		).equals(true)
		attest(() => cached.load.handler("\0~arktype/lost")).throws(
			writeUncachedModuleMessage(
				"~arktype/lost",
				join(cache.cacheLocation, "arktype")
			)
		)
	})

	it("versions a persistent cache by the code and options, ark.json's included", () => {
		const root = writeFixture({ "package.json": "{}" })
		const versionOf = (cache: { type: string; version?: string }) => {
			const [plugin] = precompile.raw(
				{ cwd: root, conditions },
				{
					framework: "webpack",
					webpack: { compiler: {} as never },
					versions: {}
				}
			) as unknown as [RawHooks]
			plugin.webpack({
				options: { cache, module: { rules: [] } },
				hooks: {
					compilation: { tap: () => {} },
					thisCompilation: { tap: () => {} }
				}
			})
			return cache.version
		}
		const unset = versionOf({ type: "filesystem" })
		attest(versionOf({ type: "filesystem" })).equals(unset)
		// as the cache's own directory turns over once the code changes
		attest(unset?.includes(basename(new AnswerCache(root).dir))).equals(true)
		writeFileSync(
			join(root, "ark.json"),
			JSON.stringify({ precompile: { errors: "none" } })
		)
		const none = versionOf({ type: "filesystem" })
		attest(none === unset).equals(false)
		attest(versionOf({ type: "persistent", version: "app" })).equals(
			`app ${none}`
		)
	})

	it("names a module no build wrote, where nothing caches it", () => {
		// Vite's, followed by the plugin reading what others write
		const [{ load }] = precompile.raw(
			{ cwd: app, conditions },
			{ framework: "vite", versions: {} }
		) as unknown as RawHooks[]
		attest(() => load.handler("\0~arktype/lost")).throws(
			writeUnwrittenModuleMessage("~arktype/lost")
		)
	})

	it("throws a module's errors from its root, without the precompiler's stack", async () => {
		const root = writeFixture({
			"main.ts":
				'import { type } from "arktype"\n\nexport const T = type(`number < ${Math.random()}`)\n'
		})
		const thrownBy = async (opts: PrecompileUnpluginOptions) => {
			const [{ transform }] = precompile.raw(
				{ ...opts, cwd: root, conditions },
				{ framework: "vite", versions: {} }
			) as unknown as RawHooks[]
			const thrown = (await transform.handler
				.call(
					{ addWatchFile: () => {}, warn: () => {} },
					readFileSync(join(root, "main.ts"), "utf8"),
					join(root, "main.ts")
				)
				.catch((e: Error) => e)) as Error
			return [thrown.message, thrown.stack]
		}
		attest(await thrownBy({})).snap([
			"main.ts:3:18  type(`number < ${Math.random()}`) cannot be precompiled\n  `Math.random` is not one of the build's pure built-ins\n  Replace `Math.random()` with a value the build can read, like a literal or a const holding one, or put // @ark-runtime on the line before the definition, so arktype defines it at runtime.",
			""
		])
		// thrown by the precompiler's worker rather than reported for a module
		attest(await thrownBy({ config: "missing.ts" })).snap([
			"The config module missing.ts can't be read. Name a module that exists as the build's config.",
			""
		])
	})

	it("checks a default where its Type is created", async () => {
		const files = {
			// a schema the build can write without the predicate's name
			"config.ts": `import { configure } from "arktype/config"

configure({ toJsonSchema: { fallback: { predicate: ctx => ctx.base } } })
`,
			"limits.ts": `export const limits = { min: 0 }
`,
			"raise.ts": `import { limits } from "./limits.ts"

limits.min = 10
`,
			"t.ts": `import { type } from "arktype"
import { limits } from "./limits.ts"

export const T = type({ a: type(["number", ":", n => n > limits.min]).default(5) })
`
		}
		// a bundler drops a module of such a package whose exports nothing reads
		const sideEffectFree = {
			...files,
			"config.ts": `${files["config.ts"]}export const configured = true\n`,
			"raise.ts": `${files["raise.ts"]}export const raised = true\n`,
			"package.json": `{ "type": "module", "sideEffects": false }`
		}
		const reading = (
			name: string,
			specifier: string
		) => `import { configured } from "./config.ts"
import { raised } from "./raise.ts"
import { ${name} } from "${specifier}"

console.log(configured, raised, JSON.stringify(${name}.toJsonSchema()))
`
		// a site reading any of a module's Types runs its other creations
		const siblings = `${files["t.ts"]}export const U = type({ b: "string" })\n`
		const programs: Record<string, Record<string, string>> = {
			imported: {
				...files,
				"main.ts": `import "./config.ts"
import "./raise.ts"
import { T } from "./t.ts"

console.log(JSON.stringify(T.toJsonSchema()))
`
			},
			unread: {
				...files,
				"main.ts": `import "./config.ts"
import "./raise.ts"
import { type } from "arktype"
import { limits } from "./limits.ts"

const T = type({ a: type(["number", ":", n => n > limits.min]).default(5) })
console.log("unread")
`
			},
			sideEffectFree: { ...sideEffectFree, "main.ts": reading("T", "./t.ts") },
			sibling: {
				...sideEffectFree,
				"t.ts": siblings,
				"main.ts": reading("U", "./t.ts")
			},
			workspace: {
				"config.ts": sideEffectFree["config.ts"],
				"raise.ts": `import { limits } from "pkg/limits"

limits.min = 10
export const raised = true
`,
				"main.ts": reading("U", "pkg/t"),
				"package.json": `{ "type": "module" }`,
				"packages/pkg/limits.ts": files["limits.ts"],
				"packages/pkg/t.ts": siblings,
				"packages/pkg/package.json": `{ "name": "pkg", "type": "module", "sideEffects": false, "exports": { "./t": "./t.ts", "./limits": "./limits.ts" } }`
			},
			helped: {
				...sideEffectFree,
				"t.ts": `${files["t.ts"]}export const make = () => type({ b: "string" })\n`,
				"u.ts": `import { make } from "./t.ts"

export const U = make()
`,
				"main.ts": reading("U", "./u.ts")
			}
		}
		const results: Record<string, unknown> = {}
		for (const [name, program] of Object.entries(programs)) {
			const root = writeFixture(program, tempPath(`defaulted${name}`))
			if (name === "workspace") {
				rmSync(join(root, "node_modules"), { recursive: true, force: true })
				mkdirSync(join(root, "node_modules"))
				symlinkSync("../packages/pkg", join(root, "node_modules", "pkg"))
			}
			results[name] = thrownBy(
				await bundlers.esbuild({ cwd: root, config: "config.ts" }, root)
			)
		}
		attest(results).snap({
			imported: "Default must be valid according to an anonymous predicate",
			unread: "Default must be valid according to an anonymous predicate",
			sideEffectFree:
				"Default must be valid according to an anonymous predicate",
			sibling: "Default must be valid according to an anonymous predicate",
			workspace: "Default must be valid according to an anonymous predicate",
			helped: "Default must be valid according to an anonymous predicate"
		})
	})

	it("fixes the configuration of dropped Types", async () => {
		const root = writeFixture(
			{
				"config.ts":
					'import { configure } from "arktype/config"\n\nconfigure({ onUndeclaredKey: "delete" })\n',
				"unread.ts":
					'import { type } from "arktype"\n\nconst schema = type({ dropped: "string" }).toJsonSchema()\n',
				"main.ts": 'import "./unread.ts"\nimport "./config.ts"\n'
			},
			tempPath("dropped")
		)
		// Node on Windows ends each line it prints of an uncaught error with \r\n
		const stderrOf = (args: string[], input?: string) =>
			spawnSync(process.execPath, args, {
				cwd: root,
				input,
				encoding: "utf8"
			}).stderr.replace(/\r\n/g, "\n")
		attest(
			stderrOf(["--conditions", "ark-ts", "main.ts"]).includes(
				configureAfterTypeMessage
			)
		).equals(true)
		const bundle = await bundlers.esbuild(
			{ cwd: root, config: "config.ts" },
			root
		)
		attest(bundle.includes("dropped")).equals(false)
		attest(
			stderrOf(["--input-type=module"], bundle).includes(
				writeCreatedBeforeConfigureMessage("unread.ts", "./config.ts")
			)
		).equals(true)
	})

	describe("a size build's validators, created as their module loads", () => {
		const list = Array.from(
			{ length: 24 },
			(_, i) => `type({ "a${i}?": "string", b${i}: "number" })`
		)
		const types = list.join(", ")
		const config =
			'import { configure } from "arktype/config"\n\nconfigure({ exactOptionalPropertyTypes: false })\n'
		const read = "all[0]({ a0: undefined, b0: 1 }).a0"
		const run = async (
			name: string,
			files: Record<string, string>,
			prune?: boolean
		) => {
			const root = writeFixture(files, tempPath("configFirst", name))
			const bundle = await bundlers.esbuild(
				{ cwd: root, config: "config.ts", preset: "smallest", prune },
				root
			)
			const { stdout, stderr } = spawnSync(
				process.execPath,
				["--input-type=module"],
				{ cwd: root, input: bundle, encoding: "utf8" }
			)
			return (
				stdout ||
				stderr
					.split(/\r?\n/)
					.find(line => line.includes("configure"))
					?.replace(/^.*ParseError]: /, "")
			)
		}

		it("run the config module first, though arktype is imported ahead of it", async () => {
			attest(
				await run("after", {
					"config.ts": config,
					"main.ts": `import { type } from "arktype"\nimport "./config.ts"\n\nconst all = [${types}]\n\nconsole.log(${read})\n`
				})
			).snap("undefined\n")
			attest(
				await run(
					"afterPruned",
					{
						"config.ts": config,
						"main.ts": `import { type } from "arktype"\nimport "./config.ts"\n\nconst all = [${types}]\n\nconsole.log(${read})\n`
					},
					true
				)
			).snap("undefined\n")
		})

		it("run the config module first, though it's what an import of arktype loads", async () => {
			attest(
				await run(
					"through",
					{
						"config.ts": config,
						"ark.ts": `import "./config.ts"\n\nexport { type } from "arktype"\n`,
						"main.ts": `import { type } from "./ark.ts"\n\nconsole.log([${types}][0]({ a0: undefined, b0: 1 }).a0)\n`
					},
					true
				)
			).snap("undefined\n")
		})

		// the program loads the config module after a module creating only once called
		const lazy = {
			exported: [`export const make = () => [${types}]`, "lib.make()"],
			// an export of it calls nothing
			specified: [
				`const make = () => [${types}]\nexport { make }`,
				"lib.make()"
			],
			// though an import cycle could call it as the module loads
			importing: [
				`import { n } from "./n.ts"\n\nexport const make = () => [${types}, n]`,
				"lib.make()"
			],
			method: [
				`export class C {\n\tmake() {\n\t\treturn [${types}]\n\t}\n}`,
				"new lib.C().make()"
			],
			field: [`export class C {\n\tall = [${types}]\n}`, "new lib.C().all"]
		}
		const runLazy = async (prefix: string, prune: boolean) => {
			const results: Record<string, string | undefined> = {}
			for (const [name, [lib, made]] of Object.entries(lazy)) {
				results[name] = await run(
					`${prefix}-${name}`,
					{
						"config.ts": config,
						"n.ts": "export const n = 1\n",
						"lib.ts": `import { type } from "arktype"\n${lib}\n`,
						"main.ts": `import * as lib from "./lib.ts"\nimport "./config.ts"\n\nconst all = ${made}\n\nconsole.log(${read})\n`
					},
					prune
				)
			}
			return results
		}

		it("run the config module first where the program loads it after a module creating only once called", async () => {
			attest(await runLazy("lazy", true)).snap({
				exported: "undefined\n",
				specified: "undefined\n",
				importing: "undefined\n",
				method: "undefined\n",
				field: "undefined\n"
			})
		})

		// as it can't tell whether the program loads it
		it("run the config module first ahead of a module creating only once called, reading each module alone", async () => {
			attest(await runLazy("lazyAlone", false)).snap({
				exported: "undefined\n",
				specified: "undefined\n",
				importing: "undefined\n",
				method: "undefined\n",
				field: "undefined\n"
			})
		})

		it("fail where the program loads it after a module calling another's factory as it loads", async () => {
			const files = (main: string) => ({
				"config.ts": config,
				"lib.ts": `import { type } from "arktype"\n\nexport const make = () => [${types}]\n`,
				"made.ts": `import { make } from "./lib.ts"\n\nexport const all = make()\n`,
				"main.ts": main
			})
			attest(
				await run(
					"madeAhead",
					files(
						`import { all } from "./made.ts"\nimport "./config.ts"\n\nconsole.log(${read})\n`
					),
					true
				).catch(
					(e: { errors: { text: string }[] }) => e.errors[0].text.split("\n")[0]
				)
			).snap(
				'main.ts:1:1  import { all } from "./made.ts" loads made.ts, which creates a Type, before the config module config.ts runs configure()'
			)
			// the factory's module first, as what calls it runs configured
			attest(
				await run(
					"madeAfter",
					files(
						`import "./lib.ts"\nimport "./config.ts"\nimport { all } from "./made.ts"\n\nconsole.log(${read})\n`
					),
					true
				)
			).snap("undefined\n")
		})

		it("fail as arktype does where the program loads it after a module creating as it loads", async () => {
			attest(
				await run(
					"unseenOrder",
					{
						"config.ts": config,
						"lib.ts": `import { type } from "arktype"\n\n${Array.from(
							{ length: 24 },
							(_, i) =>
								`export const T${i} = type({ "a${i}?": "string", b${i}: "number" })`
						).join("\n")}\n`,
						// no order the build can read, as it reads no query
						"main.ts": `import { T0 } from "./lib.ts?v=1"\nimport "./config.ts"\n\nconsole.log(T0({ a0: undefined, b0: 1 }).a0)\n`
					},
					true
				)
			).snap("lib.ts creates a Type before configure() runs")
		})

		it("fail where the program loads it after a module creating as it loads, whatever the statement", async () => {
			// none a declaration's first site
			const atLoad = {
				element: `export const all = [${types}]`,
				declarator: `${list.map((t, i) => `export const X${i} = 1, T${i} = ${t}`).join("\n")}\nexport const all = [T0]`,
				// beside sites in a function, which alone would run once it's called
				exported: `export default ${list[0]}\nexport const make = () => [${list.slice(1)}]`,
				// holding no Type the build reads, so what imports it isn't checked
				statement: `export const all: unknown[] = []\n${list.map(t => `all.push(${t})`).join("\n")}`,
				// in a function the module calls as it loads
				called: `const make = () => [${types}]\nexport const all = make()`,
				immediate: `export const all = (() => [${types}])()`,
				// in a field of a class the module constructs as it loads
				constructed: `class C {\n\tall = [${types}]\n}\n\nexport const { all } = new C()`
			}
			const results: Record<string, (string | undefined)[]> = {}
			for (const [name, lib] of Object.entries(atLoad)) {
				const filesOf = (specifier: string) => ({
					"config.ts": config,
					"lib.ts": `import { type } from "arktype"\n\n${lib}\n`,
					"main.ts": `import * as lib from "${specifier}"\nimport "./config.ts"\n\nconst all = lib.all ?? [lib.default]\n\nconsole.log(${read})\n`
				})
				results[name] = [
					// as it loads, through an import whose order the build can't read
					await run(`unseen-${name}`, filesOf("./lib.ts?v=1"), true),
					// as R3 where it can
					await run(`seen-${name}`, filesOf("./lib.ts"), true).catch(
						(e: { errors: { text: string }[] }) =>
							e.errors[0].text.split("\n")[0]
					)
				]
			}
			attest(results).snap({
				element: [
					"lib.ts creates a Type before configure() runs",
					'main.ts:1:1  import * as lib from "./lib.ts" loads lib.ts, which creates a Type, before the config module config.ts runs configure()'
				],
				declarator: [
					"lib.ts creates a Type before configure() runs",
					'main.ts:1:1  import * as lib from "./lib.ts" loads lib.ts, which creates a Type, before the config module config.ts runs configure()'
				],
				exported: [
					"lib.ts creates a Type before configure() runs",
					'main.ts:1:1  import * as lib from "./lib.ts" loads lib.ts, which creates a Type, before the config module config.ts runs configure()'
				],
				statement: [
					"lib.ts creates a Type before configure() runs",
					"lib.ts creates a Type before configure() runs"
				],
				called: [
					"lib.ts creates a Type before configure() runs",
					'main.ts:1:1  import * as lib from "./lib.ts" loads lib.ts, which creates a Type, before the config module config.ts runs configure()'
				],
				immediate: [
					"lib.ts creates a Type before configure() runs",
					'main.ts:1:1  import * as lib from "./lib.ts" loads lib.ts, which creates a Type, before the config module config.ts runs configure()'
				],
				constructed: [
					"lib.ts creates a Type before configure() runs",
					"lib.ts creates a Type before configure() runs"
				]
			})
		}).timeout(180_000)

		it("fail as arktype does where nothing imports the config module", async () => {
			attest(
				await run("unimported", {
					"config.ts": config,
					"main.ts": `import { type } from "arktype"\n\nconst all = [${types}]\n\nconsole.log(${read})\n`
				})
			).snap("main.ts creates a Type before configure() runs")
			attest(
				await run(
					"unimportedPruned",
					{
						"config.ts": config,
						"main.ts": `import { type } from "arktype"\n\nconst all = [${types}]\n\nconsole.log(${read})\n`
					},
					true
				)
			).snap("main.ts creates a Type before configure() runs")
		})
	})

	it("no configuration check without configure", async () => {
		const bundle = await bundlers.esbuild({ cwd: app })
		attest(
			[writtenConfigMessage, "[object Date]"].filter(text =>
				bundle.includes(text)
			)
		).equals([])
	})

	it("throws writing a frozen input from CommonJS", async () => {
		const root = writeFixture(
			{
				"main.ts": `import { type } from "arktype"

const T = type(["Function", "&", { "a?": "string.trim" }])
try {
	T(Object.freeze(Object.assign(() => 5, { a: " x " })))
} catch (e) {
	console.log((e as Error).name)
}
`,
				// esbuild adds the directive itself where a tsconfig implies it
				"tsconfig.json": "{}"
			},
			tempPath("commonjs")
		)
		// for size, a transforming traversal in its module is strict itself
		for (const optimize of ["speed", "size"] as const) {
			const { outputFiles } = await esbuild({
				entryPoints: [join(root, "main.ts")],
				bundle: true,
				write: false,
				format: "cjs",
				logLevel: "silent",
				conditions,
				plugins: [precompile.esbuild({ cwd: root, conditions, optimize })]
			})
			attest(
				spawnSync(process.execPath, ["--input-type=commonjs"], {
					input: outputFiles[0].text,
					encoding: "utf8"
				}).stdout
			).equals("TypeError\n")
		}
	})

	it("vitest", async () => {
		for (const runtime of [undefined, "arktype"] as const) {
			const state = await runVitest(
				app,
				{ runtime },
				{ ARKTYPE_RUNTIME: runtime ?? "" }
			)
			attest(outcomesOf(state)).equals({ failed: 0, passed: 2 })
		}
	})

	it("vitest reruns with its module cache", async () => {
		const fsModuleCachePath = tempDir()
		const runs: object[] = []
		for (let run = 0; run < 2; run++)
			runs.push(outcomesOf(await runVitest(app, {}, {}, fsModuleCachePath)))
		attest(runs).equals([
			{ failed: 0, passed: 2 },
			{ failed: 0, passed: 2 }
		])
	})

	it("vitest checks factories at creation", async () => {
		const checks = fromHere("checks")
		const state = await runVitest(checks, { cwd: checks })
		attest(
			state
				.getFiles()
				.flatMap(file => file.tasks)
				.map(task => `${task.result?.state} ${task.name}`)
		).snap([
			"pass creates each validator from what the build read",
			"pass a mocked module",
			"pass a mocked static helper",
			"pass a mutated import",
			"pass a mutated import another site reads elsewhere",
			"pass a mutated plain object",
			"pass a polyfilled builtin"
		])
	})

	// each held a worker thread, about 150 MB, until the process exited,
	// so a CI shard running a few dozen ran out of memory
	describe("releases the worker of a compiler that closes", () => {
		const threadsStatus = "/proc/self/status"
		const threads = () =>
			Number(/^Threads:\s+(\d+)/m.exec(readFileSync(threadsStatus, "utf8"))![1])
		// a worker exits once it answers the close, a moment after the compiler's
		const settledThreads = async (atMost: number) => {
			for (let waited = 0; threads() > atMost && waited < 10_000; waited += 50)
				await new Promise(resolve => setTimeout(resolve, 50))
			return threads()
		}
		for (const [name, compile, plugin] of [
			["webpack", webpack, precompile.webpack],
			["Rspack", rspack, precompile.rspack]
		] as const) {
			it(`a failing production build on ${name}`, async function () {
				if (!existsSync(threadsStatus)) this.skip()
				const root = writeFixture(
					{
						"main.ts": `import { type } from "arktype"\nexport const T = type(\`number < \${Math.random()}\`)\n`
					},
					tempPath("closedWorker", name)
				)
				const build = () => {
					const compiler = (compile as typeof webpack)({
						mode: "production",
						context: root,
						entry: "./main.ts",
						target: "node",
						cache: false,
						output: { path: join(root, "out") },
						plugins: [plugin({ cwd: root }) as never]
					})
					return new Promise<number>((resolve, reject) =>
						compiler.run((error, stats) =>
							compiler.close(() =>
								error ?
									reject(error)
								:	resolve(
										stats!.toJson({ all: false, errors: true }).errors!.length
									)
							)
						)
					)
				}
				// the first starts the threads every build shares
				attest(await build()).equals(1)
				const before = await settledThreads(Infinity)
				for (let i = 0; i < 3; i++) attest(await build()).equals(1)
				// threads left once the three closed, none of them a worker
				const leaked = (await settledThreads(before)) - before
				attest(Math.max(leaked, 0)).equals(0)
			})
		}

		it("a Vite dev server", async function () {
			if (!existsSync(threadsStatus)) this.skip()
			const root = writeFixture(
				{
					"main.ts": `import { type } from "arktype"\nexport const T = type({ a: "string" })\n`
				},
				tempPath("closedWorker", "vite")
			)
			const serve = async () => {
				const server = await createServer(viteConfig({ cwd: root }, root))
				try {
					// a transform starts its worker
					return (await server.transformRequest("/main.ts"))!.code.length > 0
				} finally {
					await server.close()
				}
			}
			attest(await serve()).equals(true)
			const before = await settledThreads(Infinity)
			for (let i = 0; i < 3; i++) attest(await serve()).equals(true)
			const leaked = (await settledThreads(before)) - before
			attest(Math.max(leaked, 0)).equals(0)
		})
	})

	it("builds a program whole where its scan runs out of memory, naming the heap limit", () => {
		// 40 modules of 200 kB, which the scan holds at about 50 times their
		// size, twice the limit, where a module at a time is well within it
		const functionOf = (m: number, f: number) =>
			`export function f${m}_${f}(a, b) {\n\tconst s = { t: a + ${f}, items: [b, a, "${m}-${f}"] }\n\treturn s.t > ${m} ? s.items.map((x, i) => ({ x, i })) : [s]\n}\n`
		const files: Record<string, string> = {
			"types.js": `import { type } from "arktype"\nexport const User = type({ name: "string" })\n`,
			// read for its side effects, so no module importing arktype reads its imports
			"widgets.js": "",
			"main.js": `import "./widgets.js"\nimport { User } from "./types.js"\nconsole.log(User({ name: 5 }).toString())\n`,
			"build.ts": `import { precompile } from "@ark/aot/unplugin"
import { rspack } from "@rspack/core"
import { join } from "node:path"

const compiler = rspack({
	mode: "production",
	context: import.meta.dirname,
	entry: "./main.js",
	target: "node",
	cache: false,
	output: { path: join(import.meta.dirname, "out") },
	plugins: [precompile.rspack({ cwd: import.meta.dirname })]
})
compiler.run((error, stats) =>
	compiler.close(() => {
		if (error) throw error
		const { warnings, errors } = stats.toJson({ all: false, warnings: true, errors: true })
		console.log(JSON.stringify([warnings, errors].map(all => all.map(({ message }) => message))))
	})
)
`
		}
		for (let m = 0; m < 40; m++) {
			files[`w${m}.js`] = Array.from({ length: 1200 }, (_, f) =>
				functionOf(m, f)
			).join("")
			files["widgets.js"] +=
				`import { f${m}_0 } from "./w${m}.js"\nf${m}_0(1, 2)\n`
		}
		const root = writeFixture(files, tempPath("outOfMemory"))
		const { stdout, stderr } = spawnSync(
			process.execPath,
			["--conditions", "ark-ts", "build.ts"],
			{
				cwd: root,
				encoding: "utf8",
				env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=256" }
			}
		)
		const [warnings, errors] = JSON.parse(stdout || stderr) as string[][]
		attest(errors).equals([])
		attest(
			warnings.map(warning =>
				stripVTControlCharacters(warning).trim().replace(/^⚠ /, "")
			)
		).equals([
			"prune: off, because @ark/aot's precompiler ran out of memory reading the bundle's modules, at its heap limit of 256 MB, so the build keeps every member of its validators. To prune, give it more with NODE_OPTIONS=--max-old-space-size=512, or set prune: false to build them whole without this warning."
		])
		attest(
			spawnSync(process.execPath, [join(root, "out", "main.js")], {
				encoding: "utf8"
			}).stdout
		).equals("name must be a string\n")
	})

	// TypeScript compiling to CommonJS requires each import where it stands,
	// where a bundler reading ES modules would have hoisted it
	describe("a loader compiling TypeScript to CommonJS", () => {
		const transpiler = `const { createRequire } = require("node:module")
const ts = createRequire(${JSON.stringify(fromHere("..", "package.json"))})("typescript-6")
module.exports = source => ts.transpileModule(source, {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
`
		const types = `import { type } from "arktype"
export const U = type({ name: "string", "age?": "number" })
`
		const barreled = {
			"package.json": `{ "type": "module", "sideEffects": false }`,
			"types.ts": types,
			"barrel.ts": `export * from "./types.ts"\n`
		}
		// has no arktype import, so what it bakes with is imported for it
		const readsExpression = `import * as all from "./barrel.ts"
console.log((all.U as any).expression)
`
		const readsErrors = `import { type } from "arktype"
const out = type({ name: "string" })({ name: 1 })
console.log(out instanceof type.errors, String(out))
`
		const programs: Record<
			string,
			[
				files: Record<string, string>,
				opts: PrecompileUnpluginOptions,
				expected: string
			]
		> = {
			"a namespace passed whole": [
				{
					...barreled,
					"main.ts": `import * as all from "./barrel.ts"
console.log(Object.keys(all), String((all.U as any)({ name: 1 })))
`
				},
				{ prune: false },
				"[ 'U' ] name must be a string\n"
			],
			"a namespace once it loads": [
				{
					...barreled,
					"barrel.ts": `export { U } from "./types.ts"\n`,
					"main.ts": `import("./barrel.ts").then(all => console.log(String((all.U as any)({ name: 1 }))))\n`
				},
				{ prune: false },
				"name must be a string\n"
			],
			"an introspection member": [
				{ ...barreled, "main.ts": readsExpression },
				{},
				"{ name: string, age?: number }\n"
			],
			"a namespace a barrel exports as a member": [
				{
					...barreled,
					"barrel.ts": `export * as ns from "./types.ts"\n`,
					"main.ts": `import { ns } from "./barrel.ts"
console.log((ns.U as any).expression)
`
				},
				{},
				"{ name: string, age?: number }\n"
			],
			"a read above arktype's import": [
				{
					...barreled,
					"main.ts": `${readsExpression}import { type } from "arktype"
console.log(type({ a: "string" }).expression)
`
				},
				{},
				"{ name: string, age?: number }\n{ a: string }\n"
			],
			"a read above another import, which still loads after it": [
				{
					...barreled,
					"other.ts": `console.log("other")\nexport const other = 1\n`,
					"main.ts": `${readsExpression}import { other } from "./other.ts"\nconsole.log(other)\n`
				},
				{},
				"{ name: string, age?: number }\nother\n1\n"
			],
			"imports split by types, which still load in order": [
				{
					...barreled,
					"other.ts": `console.log("other")\nexport const other = 1\n`,
					"main.ts": `type First = 1
import * as all from "./barrel.ts"
interface Second {}
import { other } from "./other.ts"
console.log((all.U as any).expression, other)
`
				},
				{},
				"other\n{ name: string, age?: number } 1\n"
			],
			"a directive, which stays first": [
				{ ...barreled, "main.ts": `"use strict"\n${readsExpression}` },
				{},
				"{ name: string, age?: number }\n"
			],
			"a hashbang, which stays first": [
				{ ...barreled, "main.ts": `#!/usr/bin/env node\n${readsExpression}` },
				{},
				"{ name: string, age?: number }\n"
			],
			"an input its site can't name": [
				{
					"suffix.ts": `export const suffix = "[]"\n`,
					"helpers.ts": `import { suffix } from "./suffix.ts"
export const list = (def: string) => def + suffix
`,
					"main.ts": `import { type } from "arktype"
import { list } from "./helpers.ts"
const L = type(list("string"))
console.log(String(L(1)))
`
				},
				{ prune: false },
				"must be an array\n"
			],
			"a unit a size build links into a site": [
				{
					"a.ts": `import { type } from "arktype"
export const A = type({ name: "string", "age?": "number" })
export const a = A({ name: "a" })
export const allowed = A.allows({ name: "b" })
`,
					"b.ts": `import { type } from "arktype"
export const B = type({ title: "string", "n?": "number" })
export const b = B({ title: "c" })
`,
					"c.ts": `import { type } from "arktype"
import { A } from "./a.ts"
export const C = type({ a: A, b: "boolean" })
export const c = C({ a: { name: "d" }, b: true })
export const unallowed = C.allows(1)
`,
					"main.ts": `import { A, a, allowed } from "./a.ts"
import { B, b } from "./b.ts"
import { C, c, unallowed } from "./c.ts"
console.log(String(A({})), a, allowed, String(B({})), b, String(C({})), c, unallowed)
`
				},
				{ preset: "smallest" },
				"name must be a string (was missing) { name: 'a' } true title must be a string (was missing) { title: 'c' } a must be an object (was missing)\nb must be boolean (was missing) { a: { name: 'd' }, b: true } false\n"
			],
			"a read of type.errors, which reads the class it holds": [
				{ "main.ts": readsErrors },
				{},
				"true name must be a string\n"
			],
			"a read of type.errors in a size build": [
				{ "main.ts": readsErrors },
				{ preset: "smallest" },
				"true name must be a string\n"
			],
			"inlined modules, which load ahead of the code": [
				{ ...barreled, "main.ts": readsExpression },
				{ inline: true },
				"{ name: string, age?: number }\n"
			]
		}
		const compilers = {
			webpack: [webpack, precompile.webpack],
			Rspack: [rspack, precompile.rspack]
		} as const
		for (const name of Object.keys(compilers) as (keyof typeof compilers)[]) {
			describe(name, () => {
				for (const reads in programs) {
					it(reads, async () => {
						const [files, opts, expected] = programs[reads]
						const root = writeFixture(
							{ ...files, "transpile.cjs": transpiler },
							tempPath("commonJsLoader", name, reads.replace(/ /g, "-"))
						)
						const [compile, plugin] = compilers[name]
						const build = (opts: PrecompileUnpluginOptions) => {
							const compiler = (compile as typeof webpack)({
								mode: "production",
								context: root,
								entry: "./main.ts",
								target: "node",
								cache: false,
								output: { path: join(root, "out"), filename: "main.cjs" },
								module: {
									rules: [
										{ test: /\.ts$/, loader: join(root, "transpile.cjs") }
									]
								},
								plugins: [plugin({ cwd: root, ...opts }) as never]
							})
							return new Promise<Stats | undefined>((resolve, reject) =>
								compiler.run((error, stats) =>
									compiler.close(() => (error ? reject(error) : resolve(stats)))
								)
							)
						}
						// a pruned build can't follow what the CommonJS the loader
						// writes reads of a validator
						if (opts.prune !== false) {
							const errors =
								(await build(opts))
									?.toJson()
									.errors?.map(({ message }) => message) ?? []
							attest(errors.length).equals(1)
							attest(
								Object.keys(files).some(file =>
									errors[0].includes(
										writeLaterLoaderCommonJsMessage(file, ["transpile.cjs"])
									)
								)
							).equals(true)
						}
						const stats = await build({ ...opts, prune: false })
						attest(stats?.toJson().errors).equals([])
						const { stdout, stderr } = spawnSync(
							process.execPath,
							[join(root, "out", "main.cjs")],
							{ encoding: "utf8" }
						)
						attest([stdout, stderr]).equals([expected, ""])
					})
				}
			})
		}

		it("builds a module written as CommonJS, which a loader after the plugin's leaves as it reads", async () => {
			const root = writeFixture(
				{
					// as tsc built a workspace package
					"built/package.json": `{ "name": "built" }`,
					"built/limits.js": `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.max = void 0;
exports.max = 5;
`,
					"touch.cjs": `module.exports = source => source + "\\n// built\\n"\n`,
					"main.js": `import { type } from "arktype"
import { max } from "./built/limits.js"

const Name = type(\`string <= \${max}\`)
console.log(Name.allows("abc"), Name.allows("abcdef"))
`
				},
				tempPath("commonJsLoader", "written")
			)
			const compiler = webpack({
				mode: "production",
				context: root,
				entry: "./main.js",
				target: "node",
				cache: false,
				output: { path: join(root, "out"), filename: "main.cjs" },
				module: {
					rules: [
						{
							test: /\.js$/,
							exclude: /node_modules/,
							loader: join(root, "touch.cjs")
						}
					]
				},
				plugins: [precompile.webpack({ cwd: root }) as never]
			})
			const stats = await new Promise<Stats | undefined>((resolve, reject) =>
				compiler.run((error, stats) =>
					compiler.close(() => (error ? reject(error) : resolve(stats)))
				)
			)
			attest(stats?.toJson().errors?.map(({ message }) => message)).equals([])
			const { stdout, stderr } = spawnSync(
				process.execPath,
				[join(root, "out", "main.cjs")],
				{ encoding: "utf8" }
			)
			attest([stdout, stderr]).equals(["true false\n", ""])
		})
	})

	// as SWC's loader does on Next's webpack build, it drops the types that
	// told the build a parameter holds no Type, so the module as built is one
	// it would refuse, but no validator reaches what it read
	describe("a loader compiling TypeScript to ES modules after it", () => {
		const transpiler = `const { createRequire } = require("node:module")
const ts = createRequire(${JSON.stringify(fromHere("..", "package.json"))})("typescript-6")
module.exports = source => ts.transpileModule(source, {
	compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText
`
		const compilers = {
			webpack: [webpack, precompile.webpack],
			Rspack: [rspack, precompile.rspack]
		} as const
		for (const name of Object.keys(compilers) as (keyof typeof compilers)[]) {
			it(`prunes a module whose types it drops on ${name}`, async () => {
				const root = writeFixture(
					{
						"package.json": `{ "type": "module", "sideEffects": false }`,
						"header.ts": `import { type } from "arktype"

export const Title = type("string")

export interface Described {
	describe: string
}

export function header(input: Described) {
	return input.describe
}
`,
						"main.ts": `import { type } from "arktype"
import { header, Title } from "./header.ts"

const User = type({ name: "string" })

console.log(header({ describe: "read" }), String(User({ name: 1 })), Title("t"))
`,
						"transpile.cjs": transpiler
					},
					tempPath("esmLoader", name)
				)
				const [compile, plugin] = compilers[name]
				const compiler = (compile as typeof webpack)({
					mode: "production",
					context: root,
					entry: "./main.ts",
					target: "node",
					cache: false,
					output: { path: join(root, "out"), filename: "main.cjs" },
					module: {
						rules: [{ test: /\.ts$/, loader: join(root, "transpile.cjs") }]
					},
					plugins: [plugin({ cwd: root }) as never]
				})
				const stats = await new Promise<Stats | undefined>((resolve, reject) =>
					compiler.run((error, stats) =>
						compiler.close(() => (error ? reject(error) : resolve(stats)))
					)
				)
				attest(stats?.toJson().errors).equals([])
				const { stdout } = spawnSync(
					process.execPath,
					[join(root, "out", "main.cjs")],
					{ encoding: "utf8" }
				)
				attest(stdout).equals("read name must be a string t\n")
			})
		}
	})

	// a production build rebuilds the modules its validators are written into
	// as make finishes, the only time Rspack 2.3.3 and later allow it, and once
	// what other plugins add then is built
	describe("a production build's modules, rebuilt as make finishes", () => {
		const compilers = {
			webpack: [webpack, precompile.webpack],
			Rspack: [rspack, precompile.rspack]
		} as const
		for (const name of Object.keys(compilers) as (keyof typeof compilers)[]) {
			it(`prunes a module a plugin adds as make finishes on ${name}`, async () => {
				const root = writeFixture(
					{
						"package.json": `{ "type": "module" }`,
						"types.js": `import { type } from "arktype"

export const User = type({ name: "string" })
`,
						// what it reads of User is pruned unless the build reads it
						"late.js": `import { User } from "./types.js"

console.log("late", User.allows({ name: "b" }))
`,
						"main.js": `import { User } from "./types.js"

console.log(String(User({ name: 1 })))
`
					},
					tempPath("finishMake", name)
				)
				const [compile, plugin] = compilers[name]
				// as webpack's HTML entries and shared modules are added
				const late = {
					apply: (compiler: webpack.Compiler) =>
						compiler.hooks.finishMake.tapAsync("late", (compilation, done) =>
							compilation.addEntry(
								root,
								compiler.webpack.EntryPlugin.createDependency("./late.js", {
									name: "main"
								}),
								{ name: "main" },
								error => done(error ?? undefined)
							)
						)
				}
				const compiler = (compile as typeof webpack)({
					mode: "production",
					context: root,
					entry: "./main.js",
					target: "node",
					cache: false,
					output: { path: join(root, "out"), filename: "main.cjs" },
					plugins: [plugin({ cwd: root }) as never, late as never]
				})
				const stats = await new Promise<Stats | undefined>((resolve, reject) =>
					compiler.run((error, stats) =>
						compiler.close(() => (error ? reject(error) : resolve(stats)))
					)
				)
				attest(stats?.toJson().errors?.map(({ message }) => message)).equals([])
				const { stdout, stderr } = spawnSync(
					process.execPath,
					[join(root, "out", "main.cjs")],
					{ encoding: "utf8" }
				)
				attest([stdout, stderr]).equals([
					"name must be a string\nlate true\n",
					""
				])
			})
		}
	})

	// unplugin's loader takes each module outside node_modules, as the check of
	// what another plugin writes matches every id, so one that read a module as
	// text would write an asset's bytes as other bytes
	describe("a module the bundler doesn't build as a script", () => {
		const compilers = {
			webpack: [webpack, precompile.webpack],
			Rspack: [rspack, precompile.rspack]
		} as const
		const names = Object.keys(compilers) as (keyof typeof compilers)[]
		// bytes that aren't UTF-8, then the word the check's code filter passes,
		// then each byte there is
		const photo = Buffer.concat([
			Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x80, 0xc3, 0x28]),
			Buffer.from(" import "),
			Buffer.from(Array.from({ length: 256 }, (_, byte) => byte))
		])
		const main = `import { type } from "arktype"
import photo from "./photo.jpg"

const User = type({ name: "string" })

console.log(typeof photo, String(User({ name: 1 })))
`
		const build = async (
			name: keyof typeof compilers,
			root: string,
			config: object = {}
		) => {
			const [compile, plugin] = compilers[name]
			const compiler = (compile as typeof webpack)({
				mode: "production",
				context: root,
				entry: "./main.js",
				target: "node",
				cache: false,
				output: {
					path: join(root, "out"),
					filename: "main.cjs",
					assetModuleFilename: "[name][ext]"
				},
				module: { rules: [{ test: /\.jpg$/, type: "asset/resource" }] },
				plugins: [plugin({ cwd: root }) as never],
				...config
			})
			return new Promise<Stats | undefined>((resolve, reject) =>
				compiler.run((error, stats) =>
					compiler.close(() => (error ? reject(error) : resolve(stats)))
				)
			)
		}
		const outputOf = (root: string) =>
			spawnSync(process.execPath, [join(root, "out", "main.cjs")], {
				encoding: "utf8"
			}).stdout

		for (const name of names) {
			it(`emits an imported asset's bytes as they are on ${name}`, async () => {
				const root = writeFixture(
					{
						"package.json": `{ "type": "module", "sideEffects": false }`,
						"main.js": main
					},
					tempPath("asset", name)
				)
				writeFileSync(join(root, "photo.jpg"), photo)
				const stats = await build(name, root)
				attest(stats?.toJson().errors).equals([])
				attest(
					readFileSync(join(root, "out", "photo.jpg")).equals(photo)
				).equals(true)
				attest(outputOf(root)).equals("string name must be a string\n")
			})

			it(`maps a module it writes to its source on ${name}`, async () => {
				const root = writeFixture(
					{
						"package.json": `{ "type": "module", "sideEffects": false }`,
						"main.js": main
					},
					tempPath("mapped", name)
				)
				writeFileSync(join(root, "photo.jpg"), photo)
				const stats = await build(name, root, { devtool: "source-map" })
				attest(stats?.toJson().errors).equals([])
				const map = JSON.parse(
					readFileSync(join(root, "out", "main.cjs.map"), "utf8")
				) as { sources: string[]; sourcesContent: string[] }
				const source = map.sources.findIndex(source =>
					source.endsWith("/main.js")
				)
				attest(map.sourcesContent[source]).equals(main)
			})

			// a bundler escapes a `#` in a module's path, which would otherwise
			// start a fragment, so the path it gives of a module isn't its file's
			it(`prunes a module whose path holds a # on ${name}`, async () => {
				const root = writeFixture(
					{
						"package.json": `{ "type": "module", "sideEffects": false }`,
						"c#/user.js": `import { type } from "arktype"

export const User = type({ name: "string" })
`,
						"c#/main.js": `import { User } from "./user.js"

console.log(String(User({ name: 1 })))
`
					},
					tempPath("hashed", name)
				)
				const stats = await build(name, root, { entry: "./c#/main.js" })
				attest(stats?.toJson().errors).equals([])
				attest(stats?.toJson().warnings).equals([])
				attest(outputOf(root)).equals("name must be a string\n")
			})
		}
	})
})
