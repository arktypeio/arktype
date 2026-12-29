import { attest, contextualize } from "@ark/attest"
import { fromHere } from "@ark/fs"
import { Precompiler, type PrecompileOptions } from "@ark/aot"
import { linkBundle } from "@ark/aot/internal/link.ts"
import { productionDefaults } from "@ark/aot/internal/presets.ts"
import { emitPrecompiled } from "@ark/aot/internal/emit.ts"
import { writeIssueFeaturesInto } from "@ark/aot/internal/features.ts"
import {
	addLoaded,
	programAsBuilt,
	scanProgram,
	unseenProblemOf,
	writeKeptMembersMessage,
	writeUnseenMessage,
	type BuiltImport,
	type BuiltModule,
	type LoadedSources
} from "@ark/aot/internal/scan.ts"
import {
	writeLaterLoaderReadMessage,
	writeLaterTransformReadMessage,
	writeUnbuiltReadMessage
} from "@ark/aot/internal/messages.ts"
import {
	pruneBeforePluginMessage,
	writePruneHostMessage
} from "@ark/aot/internal/settings.ts"
import { configs } from "@ark/aot/eslint"
import { precompile as bunPlugin } from "@ark/aot/bun"
import { register } from "@ark/aot/node"
import turbopack from "@ark/aot/turbopack"
import { precompile, type PrecompileUnpluginOptions } from "@ark/aot/unplugin"
import { Linter } from "eslint"
import { noIssueFeatures } from "arktype/internal/standalone.ts"
import { rspack } from "@rspack/core"
import {
	build,
	context,
	transform,
	transformSync,
	type BuildFailure,
	type BuildOptions,
	type Plugin
} from "esbuild"
import {
	build as viteBuild,
	defaultClientConditions,
	type InlineConfig,
	type Plugin as VitePlugin,
	type Rolldown
} from "vite"
import { rollup, type Plugin as RollupPlugin } from "rollup"
import webpack, { type Stats } from "webpack"
import { spawnSync } from "node:child_process"
import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from "node:fs"
import { join, posix, relative, win32 } from "node:path"
import { stripVTControlCharacters } from "node:util"
import {
	memoryHost,
	normalized,
	run,
	runBundle,
	runCli,
	runPlain,
	tempPath,
	writeFixture
} from "./utils.ts"

const types = `import { type } from "arktype"

export const User = type({ name: "string" })
`

// 64 Types of 48 keys, each a range no other is, so no two share a unit:
// compiled, they outweigh arktype
const ranges = `import { type } from "arktype"

${Array.from(
	{ length: 64 },
	(_, i) =>
		`const T${i} = type({ ${Array.from({ length: 48 }, (_, j) => `k${j}: "number < ${i * 48 + j + 1}"`).join(", ")} })`
).join("\n")}

console.log(${Array.from({ length: 64 }, (_, i) => `T${i}({})`).join(", ")})
`

// a barrel re-exporting what arktype/runtime lacks, which only sites read, or,
// renamed, nothing
const arkBarrel = (extension: string) => ({
	[`ark${extension}`]: `export { match as ark_match, scope, type } from "arktype"\n`,
	[`main${extension}`]: `import { ark_match, scope, type } from "./ark${extension}"

const types = scope({ user: { name: "string" } }).export()
const Id = type("string")

console.log(String(types.user({ name: 5 })), Id("x"))
`
})

// errors "none" fails through one module named for what it does, whose issue
// is found once read only where the program calls a validator
const callingFrom = (types: string) =>
	`import { User } from "${types}"\n\nconsole.log(String(User({ name: 5 })))\n`

// a module arktype's plugin wrote, importing under a second name what the
// plugin imported for its validators: a change to code the plugin wrote
const importingAgain = (code: string) =>
	code.replace(
		/(\w+) as (\$?\w+) } from "~arktype/,
		'$1 as $2, $1 as Again } from "~arktype'
	)

const assertingFrom = (types: string) =>
	`import { User } from "${types}"\n\ntry {\n\tUser.assert({ name: 5 })\n} catch (e) {\n\tconsole.log(e.message)\n}\n`

// the program from /main.ts, as a bundle's scan reads it
const programFrom = (files: Record<string, string>) =>
	scanProgram("test", [{ id: "/main.ts" }], {
		resolve: async (specifier, importer) => {
			// a package installed in /node_modules, or one left external
			if (!specifier.startsWith(".")) {
				const id = `/node_modules/${specifier}/index.js`
				return id in files ? id : null
			}
			const id = posix.join(posix.dirname(importer), specifier)
			return id in files ? id : undefined
		},
		readFile: id => files[id],
		isTransformed: id => !id.startsWith("/node_modules/"),
		idOf: id => id,
		cwd: "/"
	})

// what a production build for size reads of a program from /main.ts, or the
// errors failing its build
const usageFrom = async (
	files: Record<string, string>,
	opts?: PrecompileOptions
) => {
	const precompiler = new Precompiler(memoryHost(files), {
		preset: "smallest",
		cwd: "/",
		...opts
	})
	const scanned = await programFrom(files)
	if (typeof scanned === "string") return scanned
	// a module that fails its build would hide what the scan read
	for (const id in scanned.modules) {
		const errors = precompiler
			.precompile(files[id], id)
			.diagnostics.filter(diagnostic => diagnostic.severity === "error")
		if (errors.length) return errors.map(error => error.message)
	}
	return precompiler.scan(scanned)
}

// what a production build writes of `id` in the program from /main.ts, then
// each module of units that reads
const writtenFrom = async (
	files: Record<string, string>,
	id: string,
	opts: PrecompileOptions
) => {
	const precompiler = new Precompiler(memoryHost(files), {
		cwd: "/",
		...productionDefaults,
		...opts
	})
	const scanned = await programFrom(files)
	if (typeof scanned === "string") return scanned
	precompiler.scan(scanned)
	const { code, modules } = precompiler.precompile(
		files[id],
		id,
		undefined,
		scanned.key
	)
	return normalized([
		code,
		...Object.entries(modules).map(
			([specifier, code]) => `// ${specifier}\n${code}`
		)
	])
}

// the members a production build for size leaves out of the program's
// validators, why it leaves none where it can't, or the errors failing its
// build
const droppedFrom = async (
	files: Record<string, string>,
	opts?: PrecompileOptions
) => {
	const usage = await usageFrom(files, opts)
	if (typeof usage === "string" || Array.isArray(usage)) return usage
	if (!usage.unpruned) return usage.dropped
	// the reason alone, where it keeps every member
	const [before, after] = writeKeptMembersMessage("\0", everyMember).split("\0")
	return usage.unpruned.startsWith(before) && usage.unpruned.endsWith(after) ?
			usage.unpruned.slice(before.length, -after.length)
		:	usage.unpruned
}

// main.ts reading types.ts's User as `read` does
const droppedReading = (read: string, files: Record<string, string> = {}) =>
	droppedFrom({
		"/types.ts": types,
		"/main.ts": `import { User } from "./types.ts"\n\n${read}\n`,
		...files
	})

const everyMember = ["assert", "meta", "~standard", "methods", "withContext"]

// a lazy build passes the factory creating Admin the User it read
const composed = {
	"/types.ts": types,
	"/admin.ts": `import { type } from "arktype"\nimport { User } from "./types.ts"\n\nexport const Admin = type({ user: User })`,
	"/main.ts": `import { Admin } from "./admin.ts"\n\nAdmin({})`
}

contextualize(function (this: Mocha.Suite) {
	// each bundle starts a precompiler of its own, which a loaded machine slows
	this.timeout(60_000)

	describe("reads it recognizes", () => {
		it("a call", async () => {
			attest(await droppedReading("User({})")).equals(everyMember)
		})

		it(".allows", async () => {
			attest(await droppedReading("User.allows({})")).equals(everyMember)
		})

		it(".withContext followed to what reads the bound validator", async () => {
			attest(
				await droppedReading(
					`const Bound = User.withContext({ locale: "en" })\nBound({})`
				)
			).snap(["assert", "meta", "~standard", "methods"])
			attest(
				await droppedReading(
					`const Bound = User.withContext({ locale: "en" })\nBound.assert({})`
				)
			).snap(["meta", "~standard", "methods"])
			attest(
				await droppedReading(
					`User.withContext({ locale: "en" })["~standard"].validate({})`
				)
			).snap(["assert", "meta", "methods"])
		})

		it("at a key it's stored at, past a type's computed key, which nothing reads as the program runs", async () => {
			attest(
				await droppedReading(
					`const keys = { a: "a" } as const
interface Named {
	[keys.a]: string
}
const forms: { schema?: typeof User } = {}
forms.schema = User
console.log(forms.schema?.allows({} satisfies Partial<Named>))`
				)
			).equals(everyMember)
		})

		it("through a const choosing between validators", async () => {
			const admin = {
				"/admin.ts": `import { type } from "arktype"\n\nexport const Admin = type({ name: "string", role: "'admin'" })`
			}
			attest(
				await droppedReading(
					`import { Admin } from "./admin.ts"\nconst T = import.meta.env.DEV ? Admin : User\n\nT.assert({})`,
					admin
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`import { Admin } from "./admin.ts"\nconst T = (import.meta.env.DEV && Admin) || User\n\nT({})`,
					admin
				)
			).equals(everyMember)
			attest(
				await droppedReading(
					`import { Admin } from "./admin.ts"\nconst T = import.meta.env.DEV ? Admin : User\n\nconsole.log(T)`,
					admin
				)
			).equals(everyMember)
		})

		it("what a dependency it's passed to reads", async () => {
			// as @hono/standard-validator, validating through ~standard
			const validator = {
				"/node_modules/validator/index.js": `export const sValidator = (target, schema) => async value => (await schema["~standard"].validate(value)).issues`
			}
			attest(
				await droppedReading(
					`import { sValidator } from "validator"\n\nsValidator("json", User)`,
					validator
				)
			).snap(["assert", "meta", "methods", "withContext"])
			// Trimmed only passed to the factory creating Admin, which finds its
			// functions by it, reading no member
			attest(
				await droppedFrom({
					...validator,
					"/main.ts": `import { type } from "arktype"\nimport { sValidator } from "validator"\n\nconst Trimmed = type("string").pipe(s => s.trim())\nconst Admin = type({ name: Trimmed })\n\nsValidator("json", Admin)`
				})
			).snap(["assert", "meta", "methods", "withContext"])
			// as the MCP SDK, storing it at a key it reads later
			const server = {
				"/node_modules/server/index.js": `export class McpServer {
	tools = {}
	registerTool(name, config, handler) {
		this.tools[name] = { config, handler }
	}
	call(name, args) {
		const { config } = this.tools[name]
		return "~standard" in config.inputSchema ? config.inputSchema["~standard"].validate(args) : config.inputSchema.assert(args)
	}
}`
			}
			attest(
				await droppedReading(
					`import { McpServer } from "server"\n\nnew McpServer().registerTool("t", { inputSchema: User }, () => {})`,
					server
				)
			).snap(["meta", "methods", "withContext"])
		})

		describe("what a production factory reads of what it's passed", () => {
			const production = { preset: undefined, creationChecks: "none" } as const
			const even = `import { type } from "arktype"

export const Even = type("number").narrow(n => n % 2 === 0)
export const Named = type({ name: "string" })
export const Fields = { even: Even, name: type("string") }
`

			const droppedFromMain = (main: string) =>
				droppedFrom(
					{
						"/types.ts": even,
						"/main.ts": `import { type } from "arktype"\n${main}\n`
					},
					production
				)

			it("a Type's holes off the object holding it", async () => {
				attest(
					await droppedFromMain(
						`import { Fields } from "./types.ts"\n\nconst T = type({ even: Fields.even, name: Fields.name })\nT({})`
					)
				).equals(everyMember)
			})

			it("nothing of an input past a parameter it reads", async () => {
				attest(
					await droppedFromMain(
						`import { Named } from "./types.ts"\n\nconst T = type({ named: Named }).narrow(o => !!o)\nT({})`
					)
				).equals(everyMember)
			})

			it("a member a site's value depends on", async () => {
				attest(
					await droppedFrom(
						{
							"/types.ts": `import { type } from "arktype"\n\nexport const Tagged = type("string").configure({ tag: "a" })\n`,
							"/main.ts": `import { type } from "arktype"\nimport { Tagged } from "./types.ts"\n\nconst T = type.enumerated(Tagged.meta.tag)\nT("a")\n`
						},
						production
					)
				).snap(
					"main.ts:2:10 passes Tagged to a factory that checks it, which may read any member"
				)
			})

			it("a Type through a member of another", async () => {
				attest(
					await droppedFrom(
						{
							"/types.ts": `import { type } from "arktype"\n\nconst Named = type({ name: "string" })\nexport const Holding = type("string").configure({ schema: Named })\n`,
							"/main.ts": `import { type } from "arktype"\nimport { Holding } from "./types.ts"\n\nconst H = { held: Holding }\nconst T = type({ a: H.held.meta.schema })\nT({})\n`
						},
						production
					)
				).snap(
					"main.ts:4:7 passes H to a factory that checks it, which may read any member"
				)
			})
		})

		it("each member a dependency may read", async () => {
			attest(
				await droppedReading(`import { check } from "checker"\n\ncheck(User)`, {
					"/node_modules/checker/index.js": `export const check = t => [t.meta, String(t)]`
				})
			).snap(["assert", "~standard", "withContext"])
			// which keys it has depends on each, so listing them loses track
			attest(
				await droppedReading(`import { check } from "checker"\n\ncheck(User)`, {
					"/node_modules/checker/index.js": `export const check = t => Object.keys(t)`
				})
			).snap(
				"the validator at types.ts:3:21 is lost where node_modules/checker/index.js:1:27 lists its keys"
			)
			attest(
				await droppedReading(`import { check } from "checker"\n\ncheck(User)`, {
					"/node_modules/checker/index.js": `export const check = (t, k) => k in t`
				})
			).snap(
				"the validator at types.ts:3:21 is lost where node_modules/checker/index.js:1:37 tests it for a key the build can't name"
			)
			// as the MCP SDK's bundled ajv reading `fs[f]`, a dependency's read at a
			// key it doesn't name may find what holds it, so passing that on keeps
			// each member, as losing track there does, without a warning
			attest(
				await droppedReading(
					`import { Store } from "store"\n\nconst store = new Store()\nstore.keep("a", { v: User })\nstore.show(console.log)`,
					{
						"/node_modules/store/index.js": `export class Store {
	held = {}
	keep(name, holder) {
		this.held[name] = holder
	}
	show(cb, key) {
		cb({ entry: this.held[key] })
	}
}`
					}
				)
			).equals([])
		})

		it(".assert", async () => {
			attest(await droppedReading("User.assert({})")).snap([
				"meta",
				"~standard",
				"methods",
				"withContext"
			])
		})

		it("~standard", async () => {
			attest(await droppedReading(`User["~standard"].validate({})`)).snap([
				"assert",
				"meta",
				"methods",
				"withContext"
			])
		})

		it(".meta", async () => {
			attest(await droppedReading("console.log(User.meta)")).snap([
				"assert",
				"~standard",
				"methods",
				"withContext"
			])
		})

		it("traverse()", async () => {
			attest(await droppedReading("User.traverse({})")).snap([
				"assert",
				"meta",
				"~standard",
				"withContext"
			])
		})

		it("from(), which calls assert", async () => {
			attest(await droppedReading("User.from({})")).snap([
				"meta",
				"~standard",
				"withContext"
			])
		})

		it("toString()", async () => {
			attest(
				await droppedFrom(
					{
						"/types.ts": types,
						"/main.ts": `import { User } from "./types.ts"\n\nUser.toString()`
					},
					{ members: { expression: true } }
				)
			).snap(["assert", "meta", "~standard", "withContext"])
		})

		it("nothing in an introspection member the build bakes", async () => {
			attest(await droppedReading("console.log(User.expression)")).equals(
				everyMember
			)
		})

		it("joins what each module reads", async () => {
			attest(
				await droppedReading(`import "./other.ts"\nUser.assert({})`, {
					"/other.ts": `import { User } from "./types.ts"\n\nUser.meta`
				})
			).snap(["~standard", "methods", "withContext"])
		})

		it("through a renamed re-export", async () => {
			attest(
				await droppedFrom({
					"/types.ts": types,
					"/barrel.ts": `export { User as Account } from "./types.ts"`,
					"/main.ts": `import { Account } from "./barrel.ts"\n\nAccount.assert({})`
				})
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("through export *", async () => {
			attest(
				await droppedFrom({
					"/types.ts": types,
					"/barrel.ts": `export * from "./types.ts"`,
					"/main.ts": `import { User } from "./barrel.ts"\n\nUser({})`
				})
			).equals(everyMember)
		})

		it("off a namespace", async () => {
			attest(
				await droppedFrom({
					"/types.ts": types,
					"/main.ts": `import * as t from "./types.ts"\n\nt.User.assert({})`
				})
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("through a default export", async () => {
			attest(
				await droppedFrom({
					"/types.ts": `import { type } from "arktype"\n\nconst User = type({ name: "string" })\n\nexport default User`,
					"/main.ts": `import User from "./types.ts"\n\nUser({})`
				})
			).equals(everyMember)
		})

		it("through a default export of a binding", async () => {
			attest(
				await droppedFrom({
					"/types.ts": `import { type } from "arktype"\n\nconst User = type({ name: "string" })\n\nexport default User`,
					"/main.ts": `import User from "./types.ts"\n\nUser.assert({})`
				})
			).equals(["meta", "~standard", "methods", "withContext"])
		})

		it("an entry's own validator, which it doesn't export", async () => {
			attest(
				await droppedFrom({
					"/main.ts": `import { type } from "arktype"\n\nconst User = type({ name: "string" })\n\nUser.assert({})`
				})
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("nothing in a definition the build precompiles", async () => {
			attest(
				await droppedFrom({
					"/types.ts": `${types}\nexport const Admin = type({ user: User })`,
					"/main.ts": `import { Admin } from "./types.ts"\n\nAdmin({})`
				})
			).equals(everyMember)
		})

		it("nothing in an import a factory is passed but doesn't check", async () => {
			attest(
				await droppedFrom(composed, {
					preset: undefined,
					creationChecks: "none"
				})
			).equals(everyMember)
		})

		it("nothing in a validator a factory finds its functions by", async () => {
			attest(
				await droppedFrom(
					{
						"/types.ts": `import { type } from "arktype"\n\nexport const Trimmed = type("string").pipe(s => s.trim())`,
						"/admin.ts": `import { type } from "arktype"\nimport { Trimmed } from "./types.ts"\n\nexport const Admin = type({ name: Trimmed })`,
						"/main.ts": `import { Admin } from "./admin.ts"\n\nAdmin({})`
					},
					{ preset: undefined, creationChecks: "none" }
				)
			).equals(everyMember)
			attest(
				await droppedFrom({
					"/main.ts": `import { type } from "arktype"\n\nconst Trimmed = type("string").pipe(s => s.trim())\nconst Admin = type({ name: Trimmed, "alias?": Trimmed.or("undefined") })\n\nAdmin({})`
				})
			).equals(everyMember)
		})

		it("nothing in a type-only import", async () => {
			attest(
				await droppedReading(
					`import type { User as T } from "./types.ts"\nexport const f = (u: T) => User({})`
				)
			).equals(everyMember)
		})

		it("keeps a member the options set", async () => {
			attest(
				await droppedFrom(
					{
						"/types.ts": types,
						"/main.ts": `import { User } from "./types.ts"\n\nUser({})`
					},
					{ members: { assert: true } }
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a function a definition keeps", async () => {
			attest(
				await droppedFrom({
					"/types.ts": `${types}\nexport const Named = type("string").narrow(s => User.allows({ name: s }))`,
					"/main.ts": `import { Named } from "./types.ts"\n\nNamed({})`
				})
			).equals(everyMember)
		})
	})

	describe("reads it follows past what shows no reference", () => {
		it("a method reading it off the object holding it as this", async () => {
			attest(
				await droppedReading(`const users = { schema: User, parse(data: unknown) { return this.schema.assert(data) } }
users.parse({})`)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a getter reading it off the object holding it as this", async () => {
			attest(
				await droppedReading(`const holder = { _schema: User, get schema() { return this._schema } }
holder.schema.assert({})`)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a constructor parameter property", async () => {
			attest(
				await droppedReading(`class Users {
	constructor(readonly schema: typeof User) {}
	parse(data: unknown) { return this.schema.assert(data) }
}
new Users(User).parse({})`)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a constructor parameter property with a default", async () => {
			attest(
				await droppedReading(`class Users {
	constructor(private schema = User) {}
	parse(data: unknown) { return this.schema.assert(data) }
}
new Users().parse({})`)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("what .flat() returns of an array holding it", async () => {
			attest(await droppedReading(`[[User]].flat()[0].assert({})`)).snap([
				"meta",
				"~standard",
				"methods",
				"withContext"
			])
		})

		it("what .flatMap() returns of an array holding it", async () => {
			attest(
				await droppedReading(`[User].flatMap(t => [t])[0].assert({})`)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("what .reduceRight() returns of an array holding it", async () => {
			attest(
				await droppedReading(`[User, User].reduceRight((_, t) => t).assert({})`)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:3:1 reduces it with .reduceRight"
			)
		})

		it("what .values() and .entries() return of an array or object holding it", async () => {
			attest(
				await droppedReading(`[User].values().next().value!.assert({})`)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:3:1 calls .values on what holds it"
			)
			attest(
				await droppedReading(`[User].entries().next().value![1].assert({})`)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:3:1 calls .entries on what holds it"
			)
			attest(
				await droppedReading(
					`const o = { s: User }\nObject.entries(o)[0][1].assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("an object inheriting it through Object.create", async () => {
			attest(
				await droppedReading(
					`Object.create({ schema: User }).schema.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("an object inheriting it through __proto__", async () => {
			attest(
				await droppedReading(`const child: { schema: typeof User } = { __proto__: { schema: User } } as never
child.schema.assert({})`)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:3:53 sets it as a prototype, which inherits its members"
			)
		})

		it("a template tag it's passed", async () => {
			attest(
				await droppedReading(`const tag = (_: TemplateStringsArray, v: typeof User) => v
tag\`\${User}\`.assert({})`)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:7 passes it to a template tag"
			)
			attest(await droppedReading(`console.log(String.raw\`\${User}\`)`)).snap([
				"assert",
				"meta",
				"~standard",
				"withContext"
			])
		})

		it("joining an array holding it", async () => {
			attest(await droppedReading(`console.log([User].join())`)).snap([
				"assert",
				"meta",
				"~standard",
				"withContext"
			])
			attest(await droppedReading(`console.log([User].join(", "))`)).snap([
				"assert",
				"meta",
				"~standard",
				"withContext"
			])
		})

		it("a mapper Array.from passes it", async () => {
			attest(
				await droppedReading(`Array.from([User], t => t.assert({}))`)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(`Array.from([User], t => t)[0].assert({})`)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(`Array.from([1], () => User)[0].assert({})`)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`Array.from({ length: 1, 0: User }).map(t => t.assert({}))`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`Array.from({ length: 1, 0: User }, undefined).map(t => t.assert({}))`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`console.log(Array.from({ length: 1, 0: User }).join())`
				)
			).snap(["assert", "meta", "~standard", "withContext"])
			attest(
				await droppedReading(
					`declare const fn: (t: typeof User) => unknown\nArray.from([User], fn)`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:20 passes it to a callback the build can't follow"
			)
			attest(
				await droppedReading(
					`Array.from([1], function (this: any) { return this.assert({}) }, User)`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:3:66 passes it to Array.from, which the build can't follow"
			)
			attest(
				await droppedReading(
					`const args: any = [[1], function (this: any) { return this.assert({}) }, User]\n;(Array.from as any)(...args)`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:22 passes it to Array.from, which the build can't follow"
			)
			attest(
				await droppedReading(
					`const rest: any = [function (this: any) { return this.assert({}) }, User]\n;(Array.from as any)([1], ...rest)`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:27 passes it to Array.from, which the build can't follow"
			)
			attest(
				await droppedReading(
					`const head: any = [[1], function (this: any) { return this.assert({}) }]\n;(Array.from as any)(...head, User)`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:31 passes it to Array.from, which the build can't follow"
			)
			attest(
				await droppedReading(
					`const head: any = [[1], function (this: any) { return this().assert({}) }]\n;(Array.from as any)(...head, () => User)`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:31 returns it from a function whose calls the build can't follow"
			)
		})

		it("a method a dependency reads it through as this", async () => {
			attest(
				await droppedReading(
					`import { callParse } from "dep"\nconst o = { schema: User, callParse }\no.callParse()`,
					{
						"/node_modules/dep/index.js": `export function callParse() { return this.schema.assert({}) }`
					}
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`import { validate } from "dep"\nconst o = { schema: User, data: {}, validate }\no.validate()`,
					{
						"/node_modules/dep/index.js": `export const validate = function () { return this.schema.assert(this.data) }`
					}
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a method copied from another object that reads it as this", async () => {
			attest(
				await droppedReading(
					`const base = { run() { return this.user.assert({}) } }\nconst o = { ...base, user: User }\no.run()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a method reading it off an alias of this", async () => {
			attest(
				await droppedReading(
					`const o = { user: User, run() { const self = this; return self.user.assert({}) } }\no.run()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("what valueOf returns of what holds it", async () => {
			attest(
				await droppedReading(`const o = { s: User }\no.valueOf().s.assert({})`)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const o = { s: User }\nconst { s } = o.valueOf()\ns.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(await droppedReading(`User.valueOf().assert({})`)).snap([
				"meta",
				"~standard",
				"methods",
				"withContext"
			])
		})

		it("an object inheriting it through an assigned __proto__", async () => {
			attest(
				await droppedReading(
					`const o: any = {}\no.__proto__ = User\no.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:1 sets it as a prototype, which inherits its members"
			)
			attest(
				await droppedReading(
					`const o: any = {}\no["__proto__"] = User\no.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:1 sets it as a prototype, which inherits its members"
			)
		})

		it("a method patched onto Array.prototype or Object.prototype", async () => {
			attest(
				await droppedReading(
					`(Array.prototype as any).first = function () { return this[0] }\n;([User] as any).first().assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:2 calls .first on what holds it"
			)
			attest(
				await droppedReading(
					`(Object.prototype as any).self = Object.prototype.valueOf\nconst o = { s: User }\n;(o as any).self().s.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:5:2 calls .self on what holds it"
			)
			attest(
				await droppedReading(
					`(Object.getPrototypeOf([]) as any).first = function () { return this[0] }\n;([User] as any).first().assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:2 calls .first on what holds it"
			)
			attest(
				await droppedReading(
					`(globalThis.Array.prototype as any).first = function () { return this[0] }\n;([User] as any).first().assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:2 calls .first on what holds it"
			)
			attest(
				await droppedReading(
					`(globalThis.Object.prototype as any).self = Object.prototype.valueOf\nconst o = { s: User }\n;(o as any).self().s.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:5:2 calls .self on what holds it"
			)
			attest(
				await droppedReading(
					`const { prototype } = Array as any\nprototype.first = function () { return this[0] }\n;([User] as any).first().assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:5:2 calls .first on what holds it"
			)
			attest(
				await droppedReading(
					`([] as any).__proto__.first = function () { return this[0] }\n;([User] as any).first().assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:2 calls .first on what holds it"
			)
			attest(
				await droppedReading(
					`const Arr: any = Array\nArr.prototype.first = function () { return this[0] }\n;([User] as any).first().assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:5:2 calls .first on what holds it"
			)
		})

		it("a computed call whose key isn't a constant", async () => {
			attest(
				await droppedReading(
					`const o = { s: User }\n;(o as any)[\`value\${"Of"}\`]().s.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:2 calls a computed key on what holds it"
			)
			attest(
				await droppedReading(
					`const k = Math.random() < 2 ? "valueOf" : "toString"\nconst o = { s: User }\n;(o as any)[k]().s.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:5:2 calls a computed key on what holds it"
			)
			attest(
				await droppedReading(
					`const key = () => "valueOf"\nconst o = { s: User }\n;(o as any)[key()]().s.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:5:2 calls a computed key on what holds it"
			)
			attest(
				await droppedReading(
					`import { k } from "dep"\nconst o = { s: User }\n;(o as any)[k]().s.assert({})`,
					{ "/node_modules/dep/index.js": `export const k = "valueOf"` }
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:5:2 calls a computed key on what holds it"
			)
			attest(
				await droppedReading(
					`const call = (o: any, k: string) => o[k]()\nconst o = { s: User }\ncall(o, "valueOf").s.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:3:37 calls a computed key on what holds it"
			)
			attest(
				await droppedReading(
					`const key = () => "valueOf"\n;([User] as any)[key()]()[0].assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:2 calls a computed key on what holds it"
			)
		})

		it("a forwarding helper called with a builtin, class method, reassigned let, imported builtin or bind", async () => {
			attest(
				await droppedReading(
					`const forward = (fn: Function) => function (this: unknown) { return fn.apply(this, []) }
const o = { s: User, self: forward(Object.prototype.valueOf) }
o.self().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`import { memo } from "./memo.ts"
class Repo { find() { return (this as any).schema.assert({}) } }
const repo = { schema: User, find: memo(Repo.prototype.find) }
repo.find()`,
					{
						"/memo.ts": `export const memo = (func: Function) => {
	let done = false
	let result: unknown
	return function (this: unknown, ...args: unknown[]) {
		const thisArg = this
		if (!done) {
			done = true
			result = func.apply(thisArg, args)
		}
		return result
	}
}`
					}
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`let fn: Function = () => 0
const o = { s: User, self() { return fn.call(this) } }
fn = Object.prototype.valueOf
o.self().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const forward = (fn: Function) => function (this: unknown) { return fn.bind(this)() }
const o = { s: User, self: forward(Object.prototype.valueOf) }
o.self().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`import { valueOf } from "./util.ts"
const o = { s: User, self() { return valueOf.call(this) } }
;(o.self() as any).s.assert({})`,
					{ "/util.ts": `export const valueOf = Object.prototype.valueOf` }
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a class member detached onto or inherited by an object literal", async () => {
			attest(
				await droppedReading(
					`class Validates { validate(this: any, d: unknown) { return this.schema.assert(d) } }
const api = { schema: User, validate: Validates.prototype.validate }
api.validate({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`class A { static parse() { return (this as any).s.assert({}) } }
const o = { s: User, parse: A.parse }
o.parse()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`class A { parse = function (this: any) { return this.s.assert({}) } }
const o = { s: User, parse: new A().parse }
o.parse()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`class A { parse() { return (this as any).s.assert({}) } }
const a = new A()
const o = { s: User, parse: a.parse }
o.parse()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`class A { parse() { return (this as any).s.assert({}) } }
const o = { __proto__: A.prototype, s: User }
;(o as any).parse()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`class A { parse() { return (this as any).s.assert({}) } }
const o: any = { s: User }
Object.assign(o, { parse: A.prototype.parse })
o.parse()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a class method detached by a computed read whose key isn't a constant", async () => {
			attest(
				await droppedReading(
					`class C { get(k: string) { return (this as any)[k] } validate() { return (this as any).s.assert({}) } }
const o = { s: User, m: new C().get("validate") }
o.m()`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:3:28 returns it from a function whose calls the build can't follow"
			)
			attest(
				await droppedReading(
					`class C { validate() { return (this as any).s.assert({}) } }
const pick = (x: any, k: string) => x[k]
const k = Math.random() < 2 ? "validate" : "other"
const o = { s: User, m: pick(new C(), k) }
o.m()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a private class method detached through a getter", async () => {
			attest(
				await droppedReading(
					`class A { #m() { return (this as any).s.assert({}) } get m() { return this.#m } }
const o = { s: User, m: new A().m }
o.m()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a forwarding callee whose call the program overrides", async () => {
			attest(
				await droppedReading(
					`const f = function (): any { return 0 }
;(f as any).call = (t: unknown) => t
const o = { s: User, self() { return f.call(this) } }
o.self().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const f = function (): any { return 0 }
const g: any = f
g.call = (t: unknown) => t
const o = { s: User, self() { return f.call(this) } }
o.self().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const patch = (fn: any) => { fn.call = (t: unknown) => t }
const f = function (): any { return 0 }
patch(f)
const o = { s: User, self() { return f.call(this) } }
o.self().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const g = function f(): any {
	;(f as any).call = (t: unknown) => t
	return 0
}
g()
const o = { s: User, self() { return g.call(this) } }
o.self().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const g = function f(): any {
	const o = { s: User, self() { return f.call(this) } }
	return o.self()
}
;(g as any).call = (t: unknown) => t
g().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`import f from "./helper.ts"
import f2 from "./helper.ts"
;(f2 as any).call = (t: unknown) => t
const o = { s: User, self() { return f.call(this) } }
o.self().s.assert({})`,
					{ "/helper.ts": `export default (): any => 0` }
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`;(Function.prototype as any).call = function (t: unknown) { return t }
const f = function (): any { return 0 }
const o = { s: User, self() { return f.call(this) } }
o.self().s.assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:6:1 calls .self on what holds it"
			)
		})

		it("a method detached from an object literal through an inherited __proto__ member", async () => {
			attest(
				await droppedReading(
					`const P = { get leak(): any { return (this as any).m } }
const L1 = { __proto__: P, m() { return (this as any).s.assert({}) } }
const o = { s: User, m: (L1 as any).leak }
o.m()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const P = { leak(): any { return (this as any).m } }
const L1 = { __proto__: P, m() { return (this as any).s.assert({}) } }
const o = { s: User, m: (L1 as any).leak() }
o.m()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a method detached from another object literal through valueOf, this or computed keys", async () => {
			attest(
				await droppedReading(
					`const other = { run() { return (this as any).user.assert({}) } }\nconst o = { user: User, run: other.run.valueOf() }\no.run()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const other = { run() { return (this as any).user.assert({}) } }\nconst o = { user: User, run: (other.valueOf() as typeof other).run }\no.run()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const other = { run() { return (this as any).user.assert({}) }, getFn() { return this.run } }\nconst o = { user: User, run: other.getFn() }\no.run()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`const logger = { read(key: string): any { return (this as any)[key] } }\nconst o = { user: User, read: logger.read("read") }\no.read("user").assert({})`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:3:43 returns it from a function whose calls the build can't follow"
			)
			attest(
				await droppedReading(
					`const fn = Object.prototype.valueOf\nconst alias = fn\nconst o = { s: User, self() { return alias.call(this) as typeof o } }\no.self().s.assert({})`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("an unrelated member read through this, which a validator at another key isn't", async () => {
			attest(
				await droppedReading(
					`const users = { schema: User, name: "users", label() { return this.name } }\nconsole.log(users.label(), users.schema.allows({}))`
				)
			).snap(["assert", "meta", "~standard", "methods", "withContext"])
		})

		it("an unrelated read of the key, where a helper forwards this", async () => {
			attest(
				await droppedReading(
					`import { debounce, debounceDeferred } from "./debounce.ts"
const schemas = { user: User }
const x = { user: { a: 1 } }
console.log(debounce, debounceDeferred, Object.keys({ ...x.user }), schemas.user.assert({}))`,
					{
						"/debounce.ts": `export const debounce = (fn: (...args: never[]) => void) =>
	function (this: unknown, ...args: never[]) {
		fn.apply(this, args)
	}
export const debounceDeferred = (fn: (...args: never[]) => void) =>
	function (this: unknown, ...args: never[]) {
		const self = this
		setTimeout(() => fn.apply(self, args), 0)
	}`
					}
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`import { debounce } from "./debounce.ts"
const store = { user: User, save: debounce(() => 1) }
const x = { user: { a: 1 } }
console.log(store.save(), Object.keys({ ...x.user }), store.user.assert({}))`,
					{
						"/debounce.ts": `export const debounce = (fn: (...args: never[]) => unknown) =>
	function (this: unknown, ...args: never[]) {
		return fn.apply(this, args)
	}`
					}
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("an unrelated dependency function or prototype method that passes or returns this", async () => {
			attest(
				await droppedReading(
					`import { h, render } from "preactish"
const schemas = { props: User }
const x = { props: { a: 1 } }
console.log(typeof h, typeof render, Object.keys({ ...x.props }), schemas.props.assert({}))`,
					{
						"/node_modules/preactish/index.js": `function M(c) { return c }
export function Component(props) { this.props = props }
Component.prototype.forceUpdate = function () { M(this) }
export function h(t, p) { return { t, p } }
export function render(v) { return v }
export function unused() { return M(this) }`
					}
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`import { h } from "preactish"
const make = () => ({ props: User })
const x = { props: { a: 1 } }
console.log(typeof h, Object.keys({ ...x.props }), make().props.assert({}))`,
					{
						"/node_modules/preactish/index.js": `function M(c) { return c }
export function Component(props) { this.props = props }
Component.prototype.forceUpdate = function () { M(this) }
export function h(t, p) { return { t, p } }
export function unused() { return M(this) }`
					}
				)
			).snap(["meta", "~standard", "methods", "withContext"])
			attest(
				await droppedReading(
					`import { Emitter } from "emitter"
const schemas = { user: User }
const e = new Emitter()
e.on("x", () => schemas.user.assert({}))
e.emit("x")`,
					{
						"/node_modules/emitter/index.js": `export function Emitter() { this.handlers = {} }
Emitter.prototype.on = function (k, f) { (this.handlers[k] ??= []).push(f); return this }
Emitter.prototype.emit = function (k, ...a) { for (const f of this.handlers[k] ?? []) f(...a) }
export const copy = u => ({ ...u.user })`
					}
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("an unrelated read of the key, where another object's method reads this", async () => {
			attest(
				await droppedReading(
					`const logger = { prefix: "log", format(key: "prefix") { return \`\${this.prefix}:\${this[key]}\` } }
const other = { user: "ada", greet() { return this.user } }
const schemas = { user: User }
const x = { user: { a: 1 } }
console.log(logger.format("prefix"), other.greet(), Object.keys({ ...x.user }), schemas.user.assert({}))`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("a method copied from a nested object literal that reads it as this", async () => {
			attest(
				await droppedReading(
					`const outer = { inner: { run() { return this.user.assert({}) } } }
const o = { ...outer.inner, user: User }
o.run()`
				)
			).snap(["meta", "~standard", "methods", "withContext"])
		})
	})

	describe("reads that keep every member", () => {
		it("an entry's export", async () => {
			attest(await droppedReading(`export { User }`)).snap(
				"main.ts exports User, which code outside the bundle may read"
			)
		})

		it("an argument to a function the build can't follow", async () => {
			attest(
				await droppedReading(
					`declare const send: (t: unknown) => void\nsend(User)`
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:4:6 passes it to send, which the build can't follow"
			)
		})

		it("a property", async () => {
			attest(await droppedReading(`export const types = { User }`)).snap(
				"main.ts exports types, which code outside the bundle may read"
			)
		})

		it("a namespace read whole", async () => {
			attest(
				await droppedFrom({
					"/types.ts": types,
					"/main.ts": `import * as t from "./types.ts"\n\nconsole.log(t)`
				})
			).snap("main.ts:3:13 reads the namespace t, which holds User, whole")
		})

		it("export * as", async () => {
			attest(
				await droppedFrom({
					"/types.ts": types,
					"/barrel.ts": `export * as t from "./types.ts"`,
					"/main.ts": `import { t } from "./barrel.ts"\n\nt.User({})`
				})
			).snap(
				"barrel.ts:1:1 re-exports types.ts as a namespace, which may read its User any way"
			)
		})

		it("a dynamic import", async () => {
			attest(await droppedReading(`await import("./types.ts")`)).snap(
				"main.ts:3:7 loads types.ts by import(), which may read its User any way"
			)
		})

		it("require", async () => {
			attest(
				await droppedFrom({
					"/types.ts": types,
					"/main.ts": `const { User } = require("./types.ts")\n\nUser({})`
				})
			).snap(
				"main.ts:1:18 loads types.ts by require(), which may read its User any way"
			)
		})

		it("eval", async () => {
			attest(await droppedReading(`User({})\neval("User.assert({})")`)).snap(
				"main.ts:4:1 calls eval, which may read any binding"
			)
		})

		it("a validator created outside a const", async () => {
			attest(
				await droppedFrom({
					"/main.ts": `import { type } from "arktype"\n\ndeclare const send: (t: unknown) => void\nsend(type({ name: "string" }))`
				})
			).snap(
				"the validator at main.ts:4:6 is lost where main.ts:4:6 passes it to send, which the build can't follow"
			)
		})

		it("an import a factory checks", async () => {
			attest(
				await droppedFrom(composed, {
					preset: undefined,
					creationChecks: "types"
				})
			).snap(
				"admin.ts:2:10 passes User to a factory that checks it, which may read any member"
			)
		})

		it("still reads what the program reads whole of a validator a factory reads", async () => {
			const usage = await usageFrom(
				{
					"/types.ts": `import { type } from "arktype"\n\nexport const Tagged = type("string").configure({ tag: "a" })\nexport const Other = type({ other: "string" })\n`,
					"/main.ts": `import { type } from "arktype"\nimport { Tagged, Other } from "./types.ts"\n\nconst T = type.enumerated(Tagged.meta.tag)\nT("a")\nOther({})\n`
				},
				{ preset: undefined, creationChecks: "none" }
			)
			if (typeof usage === "string" || Array.isArray(usage))
				throw new Error(String(usage))
			attest(usage.written).equals(true)
			attest(usage.dropped).equals([])
			attest(usage.baked).snap([
				"main.ts:4:11 bakes nothing (dataflow)",
				"types.ts:3:23 bakes nothing (dataflow)",
				"types.ts:4:22 bakes nothing (dataflow)"
			])
		})

		it("a Scope", async () => {
			attest(
				await droppedFrom({
					"/main.ts": `import { scope } from "arktype"\n\nconst $ = scope({ user: { name: "string" } }).export()\n\n$.user({})`
				})
			).snap(
				"main.ts creates a Scope, Module or Generic, whose validators it can't follow"
			)
		})

		it("JSX", async () => {
			attest(
				await droppedFrom({
					"/types.ts": types,
					"/main.ts": `import "./view.tsx"`,
					"/view.tsx": `import { User } from "./types.ts"\n\nexport const view = <User />`
				})
			).snap(
				"the validator at types.ts:3:21 is lost where view.tsx:3:22 reads it in <User />, which the build can't follow"
			)
		})
	})

	describe("what issues may hold", () => {
		const issuesOf = async (main: string, opts?: PrecompileOptions) => {
			const usage = await usageFrom({ "/main.ts": main }, opts)
			return typeof usage === "string" || Array.isArray(usage) ?
					usage
				:	usage.issues
		}

		it("of a program read whole, like one an entry exports", async () => {
			attest(
				await issuesOf(
					`import { type } from "arktype"\n\nexport const User = type({ name: "string" })\n`
				)
			).snap({
				reportsIndices: false,
				bracketsKeys: false,
				writesText: false,
				callsSiteText: false,
				listsUnions: false,
				rewritesUnions: true,
				traversesUnions: false,
				appliesValues: false,
				transformsBranches: false,
				failsInBranches: false,
				discriminatesBooleans: false,
				labelsValues: false,
				joinsKept: false,
				reportsUndeclared: false,
				marksFailedItems: false,
				testsKeysIn: false,
				readsContext: false,
				readsIssues: true,
				readsSummary: true,
				readsErrors: true,
				holdsExpression: false,
				namesTraversalError: true,
				mayDefineTraversalError: true,
				findsOnRead: true,
				stopsAtFirst: false
			})
			attest(
				await issuesOf(
					`import { type } from "arktype"\n\nexport const Tagged = type({ tags: "string[]" })\n`
				)
			).snap({
				reportsIndices: true,
				bracketsKeys: false,
				writesText: false,
				callsSiteText: false,
				listsUnions: false,
				rewritesUnions: true,
				traversesUnions: false,
				appliesValues: false,
				transformsBranches: false,
				failsInBranches: false,
				discriminatesBooleans: false,
				labelsValues: false,
				joinsKept: false,
				reportsUndeclared: false,
				marksFailedItems: false,
				testsKeysIn: false,
				readsContext: false,
				readsIssues: true,
				readsSummary: true,
				readsErrors: true,
				holdsExpression: false,
				namesTraversalError: true,
				mayDefineTraversalError: true,
				findsOnRead: true,
				stopsAtFirst: false
			})
		})

		it("a union's issue on a Traversal, a callback's", async () => {
			attest(
				await issuesOf(
					`import { type } from "arktype"\n\nconst Keep = () => true\n\nexport const Either = type({ a: "string" }).or({ b: "number" }).narrow(Keep).pipe(data => data)\n`
				)
			).snap({
				reportsIndices: true,
				bracketsKeys: true,
				writesText: true,
				callsSiteText: false,
				listsUnions: true,
				rewritesUnions: true,
				traversesUnions: true,
				appliesValues: false,
				transformsBranches: false,
				failsInBranches: false,
				discriminatesBooleans: false,
				labelsValues: false,
				joinsKept: false,
				reportsUndeclared: false,
				marksFailedItems: false,
				testsKeysIn: false,
				readsContext: true,
				readsIssues: true,
				readsSummary: true,
				readsErrors: true,
				holdsExpression: false,
				namesTraversalError: true,
				mayDefineTraversalError: true,
				findsOnRead: false,
				stopsAtFirst: false
			})
		})

		describe("of what checkers hold", () => {
			// enough that checkers repay the runtime they read: past the 256 modules a
			// build weighs compiled code below
			const repaying = Array.from(
				{ length: 90 },
				(_, i) =>
					`export const F${i} = type({ a${i}: "string > ${i}", b${i}: "number > ${i}" })`
			).join("\n")

			const heldBy = async (definition: string) => {
				const issues = await issuesOf(
					`import { type } from "arktype"\n\nexport const T = ${definition}\n${repaying}\n`
				)
				return typeof issues === "object" && !Array.isArray(issues) ?
						Object.entries(issues)
							.filter(
								([k, on]) =>
									on &&
									[
										"appliesValues",
										"transformsBranches",
										"failsInBranches",
										"discriminatesBooleans"
									].includes(k)
							)
							.map(([k]) => k)
					:	issues
			}

			it("nothing of a morph where none's held", async () => {
				attest(await heldBy(`type({ a: "string" })`)).equals([])
			})

			it("a value applied by what holds it", async () => {
				attest(
					await heldBy(`type({ a: type("string").pipe(s => s.trim()) })`)
				).equals(["appliesValues"])
			})

			it("a union whose branch writes only literals can't fail", async () => {
				attest(
					await heldBy(`type({ k: "'a'", b: "string = 'x'" }).or({ k: "'c'" })`)
				).equals(["transformsBranches"])
			})

			it("a union whose branch holds a morph can", async () => {
				attest(
					await heldBy(
						`type({ k: "'a'", b: type("string").pipe(s => s.trim()) }).or({ k: "'c'" })`
					)
				).equals(["appliesValues", "transformsBranches", "failsInBranches"])
			})

			it("a union told apart by a boolean", async () => {
				attest(
					await heldBy(
						`type({ ok: "true", a: "string" }).or({ ok: "false", b: "number" })`
					)
				).equals(["discriminatesBooleans"])
			})
		})

		it("brackets the undeclared keys a structure rejects, which come from data", async () => {
			attest(
				await issuesOf(
					`import { type } from "arktype"\n\nexport const Strict = type({ name: "string" }).onUndeclaredKey("reject")\n`
				)
			).snap({
				reportsIndices: false,
				bracketsKeys: true,
				writesText: false,
				callsSiteText: false,
				listsUnions: false,
				rewritesUnions: true,
				traversesUnions: false,
				appliesValues: false,
				transformsBranches: false,
				failsInBranches: false,
				discriminatesBooleans: false,
				labelsValues: false,
				joinsKept: false,
				reportsUndeclared: true,
				marksFailedItems: false,
				testsKeysIn: false,
				readsContext: false,
				readsIssues: true,
				readsSummary: true,
				readsErrors: true,
				holdsExpression: false,
				namesTraversalError: true,
				mayDefineTraversalError: true,
				findsOnRead: true,
				stopsAtFirst: false
			})
		})

		it("a site's text called only where a function writes it, which a message that's a string needs no call for", async () => {
			const texts = async (definition: string) => {
				const issues = await issuesOf(
					`import { type } from "arktype"\n\nexport const T = ${definition}\n`
				)
				return (
					typeof issues === "object" &&
					!Array.isArray(issues) && [issues.writesText, issues.callsSiteText]
				)
			}
			attest(await texts(`type({ a: "string" })`)).equals([false, false])
			attest(
				await texts(
					`type({ a: type("string").configure({ message: "Enter text" }) })`
				)
			).equals([true, false])
			attest(
				await texts(
					`type({ a: type("string").configure({ message: ctx => "Enter " + ctx.expected }) })`
				)
			).equals([true, true])
		})

		it("a label only where a message names one, as one configured says it as written", async () => {
			const labels = async (definition: string) => {
				const issues = await issuesOf(
					`import { type } from "arktype"\n\nexport const T = ${definition}\n`
				)
				return (
					typeof issues === "object" &&
					!Array.isArray(issues) && [issues.labelsValues, issues.callsSiteText]
				)
			}
			attest(await labels(`type({ a: "string" })`)).equals([false, false])
			attest(await labels(`type({ a: type("string").label("A") })`)).equals([
				true,
				true
			])
			attest(
				await labels(
					`type({ a: type("string").label("A").message("Enter text") })`
				)
			).equals([false, false])
		})

		it("a validator's expression only where one holds it, as one that's printed does", async () => {
			const holdsExpression = async (read: string) => {
				const issues = await issuesOf(
					`import { type } from "arktype"\n\nconst User = type({ name: "string" })\n\nconsole.log(${read})\n`
				)
				return (
					typeof issues === "object" &&
					!Array.isArray(issues) &&
					issues.holdsExpression
				)
			}
			attest(await holdsExpression("String(User)")).equals(true)
			// written where it's read, so the validator holds none
			attest(await holdsExpression("User.expression")).equals(false)
			attest(await holdsExpression("User({})")).equals(false)
		})

		it("TraversalError's class only where a program may name it, to test what an assert threw", async () => {
			const namesTraversalError = async (
				imports: string,
				read: string,
				opts?: PrecompileOptions
			) => {
				const issues = await issuesOf(
					`${imports}\n\nconst User = type({ name: "string" })\n\ntry {\n\tUser.assert({})\n} catch (e) {\n\tconsole.log(${read})\n}\n`,
					opts
				)
				return (
					typeof issues === "object" &&
					!Array.isArray(issues) &&
					issues.namesTraversalError
				)
			}
			const named = `import { type } from "arktype"`
			attest(await namesTraversalError(named, "(e as Error).message")).equals(
				false
			)
			attest(
				await namesTraversalError(
					`import { type, TraversalError } from "arktype"`,
					"e instanceof TraversalError"
				)
			).equals(true)
			// exported again, for code the build doesn't follow to name
			attest(
				await namesTraversalError(
					`import { type } from "arktype"\nexport { TraversalError as Thrown } from "arktype"`,
					"(e as Error).message"
				)
			).equals(true)
			// an assert set true is one code the build can't see may call, which
			// has no name for the class unless the program exports or names it
			const kept: PrecompileOptions = { members: { assert: true } }
			attest(
				await namesTraversalError(named, "(e as Error).message", kept)
			).equals(false)
			attest(
				await namesTraversalError(
					`import { type } from "arktype"\nexport { TraversalError as Thrown } from "arktype"`,
					"(e as Error).message",
					kept
				)
			).equals(true)
			attest(
				await namesTraversalError(
					`import { type, TraversalError } from "arktype"`,
					"e instanceof TraversalError",
					kept
				)
			).equals(true)
			// dead arktype imports (e.g. folded scope().type() or unused TraversalError) leak neither errors nor thrown
			const deadScope = await issuesOf(
				`import { type, scope, TraversalError } from "arktype"\nconst User = scope({ name: "string" }).type("name")\nconsole.log(User.allows("a"))\n`
			)
			attest(
				typeof deadScope === "object" &&
					!Array.isArray(deadScope) && {
						readsErrors: deadScope.readsErrors,
						namesTraversalError: deadScope.namesTraversalError
					}
			).equals({ readsErrors: false, namesTraversalError: false })
			// node:* builtins and external packages without arktype do not set mayDefineTraversalError
			const withBuiltin = await usageFrom({
				"/main.ts": `import { join } from "node:path"\nimport { clsx } from "clsx"\nimport { type } from "arktype"\nconst User = type({ name: "string" })\nconsole.log(join("a", clsx("b")), User.allows({ name: "a" }))\n`,
				"/node_modules/clsx/package.json": `{"name":"clsx","version":"1.0.0"}`,
				"/node_modules/clsx/index.js": `export const clsx = (...a) => a.join(" ")`
			})
			attest(
				typeof withBuiltin === "object" &&
					!Array.isArray(withBuiltin) &&
					withBuiltin.issues?.mayDefineTraversalError
			).equals(false)
			// naming TraversalError does not force validator identity interning
			const withThrown = await writtenFrom(
				{
					"/main.ts": `import { type, TraversalError } from "arktype"\nconst A = type({ name: "string" })\nconst B = type({ name: "string" })\ntry {\n\tA.assert({})\n\tB.assert({})\n} catch (e) {\n\tconsole.log(e instanceof TraversalError)\n}\n`
				},
				"/main.ts",
				{}
			)
			attest(
				Array.isArray(withThrown) &&
					withThrown.some(text => text.includes("intern"))
			).equals(false)
		})

		const bundleMain = async (
			root: string,
			opts: PrecompileUnpluginOptions = {}
		) => {
			const { outputFiles } = await build({
				entryPoints: [join(root, "main.ts")],
				bundle: true,
				write: false,
				format: "esm",
				conditions: ["production", "ark-ts"],
				logLevel: "silent",
				plugins: [
					precompile.esbuild({
						cwd: root,
						conditions: ["production", "ark-ts"],
						...opts
					})
				]
			})
			return outputFiles[0].text
		}

		it("stops at the first issue without FirstIssues when errors is first", async () => {
			const root = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const User = type({ a: "string", b: "number" })

const out = User({})
console.log(out instanceof type.errors ? out.count : 0, out instanceof type.errors ? out.summary : "")
`
				},
				tempPath("stopsAtFirst")
			)
			const js = await bundleMain(root, { errors: "first" })
			attest(js.includes("FirstIssues")).equals(false)
			attest(run(js).trim()).equals("1 b must be a number (was missing)")
		})

		it("stops at the first issue after a listed union failure when errors is first", async () => {
			const root = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const Branch = type({ a: "string" }).or({ b: "number" })
const Wrapper = type({ u: Branch, c: "number" })
const List = Branch.array()

const out1 = Wrapper({ u: {}, c: "bad" })
const out2 = List([{}, {}])
console.log(
	out1 instanceof type.errors ? out1.count : 0,
	out2 instanceof type.errors ? out2.count : 0
)
`
				},
				tempPath("stopsAtFirstUnion")
			)
			const js = await bundleMain(root, { errors: "first" })
			attest(run(js).trim()).equals("1 1")
		})

		it("does not unwrap assert-only validators read by non-.assert operations", async () => {
			const root = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const Destructured = type({ a: "string" })
const { assert } = Destructured

const Inspected = type({ b: "number" })
const hasAssert = "assert" in Inspected && typeof Inspected === "function"

const Passed = type({ c: "boolean" })
const runAssert = (v: typeof Passed, data: unknown) => v.assert(data)

const Optional = type({ d: "string" })

console.log(
	JSON.stringify([
		assert({ a: "ok" }),
		hasAssert,
		Inspected.assert({ b: 1 }),
		runAssert(Passed, { c: true }),
		Optional?.assert({ d: "hi" })
	])
)
`
				},
				tempPath("smallestAssertNonMember")
			)
			const js = await bundleMain(root, { preset: "smallest" })
			attest(run(js).trim()).equals(
				'[{"a":"ok"},true,{"b":1},{"c":true},{"d":"hi"}]'
			)
		})

		it("folds withContext to identity when no callback reads context", async () => {
			const root = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

export const User = type({ name: "string" })
console.log(User.withContext({ locale: "en" }) === User)
`
				},
				tempPath("foldWithContext")
			)
			const js = await bundleMain(root)
			attest(js.includes("withContextOf")).equals(false)
			attest(run(js).trim()).equals("true")
		})

		it("unwraps a private assert-only smallest validator and uses throwIssues", async () => {
			const root = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const User = type({ name: "string" })

export const validate = (data: unknown) => User.assert(data)
try {
	validate({})
} catch (e) {
	console.log((e as Error).name, (e as Error).message)
}
`
				},
				tempPath("smallestAssert")
			)
			const js = await bundleMain(root, { preset: "smallest" })
			attest(js.includes("foundErrors")).equals(false)
			attest(js.includes("throwOnDefault")).equals(false)
			attest(js.includes(".assert(")).equals(false)
			attest(run(js).trim()).equals(
				"TraversalError name must be a string (was missing)"
			)
		})

		it("preserves private assert-only smallest creator when allows is also exposed", async () => {
			const root = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const Base = type({ name: "string", nested: { count: "number" } })
const Safe = Base.onDeepUndeclaredKey("delete")
const Strict = Base.onDeepUndeclaredKey("reject")

export const parseSafe = (data: unknown) => Safe.assert(data)
export const parseStrict = (data: unknown) => Strict.assert(data)
export const assertLoose = (data: unknown) => Base.allows(data)
export const assertStrict = (data: unknown) => Strict.allows(data)

console.log(
	JSON.stringify([
		parseSafe({ name: "a", extra: 1, nested: { count: 2, drop: true } }),
		assertLoose({ name: "a", nested: { count: 2 } }),
		assertStrict({ name: "a", extra: 1, nested: { count: 2 } })
	])
)
`
				},
				tempPath("smallestAssertWithAllows")
			)
			const js = await bundleMain(root, { preset: "smallest" })
			attest(run(js).trim()).equals(
				'[{"name":"a","nested":{"count":2}},true,false]'
			)
		})

		describe("written into the runtime modules that read them", () => {
			const issues = { ...noIssueFeatures, writesText: true }

			const written = (code: string, id = "/node_modules/arktype/out/a.js") =>
				writeIssueFeaturesInto(id, code, issues)

			it("writes each read as what it is, and leaves the import out", () => {
				attest(
					written(`import { siteOf } from "./sites.js";
import { listsUnions, writesText as writesText2 } from "./shared/issueFeatures.js";
import { failsAt, transformsBranches } from "arktype/schema/runtime";
const line = (issue) => (listsUnions ? issue._l : void 0) ?? issue.message;
const text = (issue) => writesText2 && issue._c ? ": " : " ";
const branches = (t) => transformsBranches && t ? failsAt(t) : siteOf(t);
`)
				).snap(`import { siteOf } from "./sites.js";

import { failsAt } from "arktype/schema/runtime";
const line = (issue) => ((false) ? issue._l : void 0) ?? issue.message;
const text = (issue) => (true) && issue._c ? ": " : " ";
const branches = (t) => (false) && t ? failsAt(t) : siteOf(t);
`)
			})

			it("keeps the import of one the module exports again, with its reads written", () => {
				attest(
					written(`import { appliesValues, failsAt } from "arktype/schema/runtime";
const fails = (checker) => appliesValues && checker.e ? checker.e : failsAt;
export { appliesValues, fails };
`)
				).snap(`import { appliesValues, failsAt } from "arktype/schema/runtime";
const fails = (checker) => (false) && checker.e ? checker.e : failsAt;
export { appliesValues, fails };
`)
			})

			it("writes one held in an object by its name with the name", () => {
				attest(
					written(`import { writesText } from "./issueFeatures.ts";
export const features = { writesText, text: writesText };
`)
				).snap(`
export const features = { writesText: (true), text: (true) };
`)
			})

			it("leaves a name another module exports, or a scope declares again", () => {
				attest(
					written(`import { writesText } from "./standalone/sites.js";
import { readsErrors } from "./shared/issueFeatures.js";
const inner = (readsErrors) => readsErrors && writesText;
export const outer = readsErrors ? inner : writesText;
`)
				).snap(`import { writesText } from "./standalone/sites.js";

const inner = (readsErrors) => readsErrors && writesText;
export const outer = (false) ? inner : writesText;
`)
			})

			it("leaves esbuild nothing to warn of in arktype's own modules, whatever a build found", async () => {
				// esbuild warns that `&&` after a bare `false` always returns it, in
				// a module that isn't a dependency's, as arktype's is in a workspace
				const allOn: typeof noIssueFeatures = Object.fromEntries(
					Object.keys(noIssueFeatures).map(k => [k, true])
				) as never
				for (const features of [noIssueFeatures, allOn]) {
					for (const file of [
						fromHere("..", "..", "schema", "shared", "issues.ts"),
						fromHere("..", "..", "schema", "shared", "issuesLean.ts"),
						fromHere("..", "..", "schema", "shared", "listed.ts"),
						fromHere("..", "..", "type", "runtime.ts"),
						fromHere("..", "..", "type", "checkers.ts")
					]) {
						const code = writeIssueFeaturesInto(
							file,
							readFileSync(file, "utf8"),
							features
						)
						attest(code === undefined).equals(false)
						const { warnings } = await transform(code!, { loader: "ts" })
						attest([file, ...warnings.map(({ text }) => text)]).equals([file])
					}
				}
			})

			it("answers nothing for a module that imports none", () => {
				attest(
					written(
						`const writesText = (context) => !!context?.c;\nexport const text = writesText({});\n`
					)
				).equals(undefined)
				attest(written(`export const a = 1;\n`)).equals(undefined)
			})
		})
	})

	describe("what a program reads of its errors", () => {
		const readOf = async (body: string, imports = `{ type }`) => {
			const usage = await usageFrom({
				"/main.ts": `import ${imports} from "arktype"\n\nconst T = type({ name: "string" })\n\n${body}\n`
			})
			if (typeof usage === "string" || Array.isArray(usage))
				throw new Error(`${usage}`)
			return [usage.issues!.readsSummary, usage.issues!.readsErrors]
		}
		const neither = [false, false]
		const whole = [true, true]

		it("past a test for them, nothing of them", async () => {
			attest(
				await readOf(
					`const out = T({})\nconsole.log(out instanceof type.errors ? out.issues : out)`
				)
			).equals(neither)
			attest(
				await readOf(
					`const out = T({})\nif (!(out instanceof type.errors)) console.log(out)`
				)
			).equals(neither)
			attest(
				await readOf(
					`const out = T({})\nconst check = () => {\n\tif (out instanceof type.errors) return out.count\n\treturn out\n}\nconsole.log(check)`
				)
			).equals(neither)
			attest(
				await readOf(
					`import { ArkErrors } from "arktype"\nconst out = T({})\nif (out instanceof ArkErrors) throw out.issues\nconsole.log(out)`
				)
			).equals(neither)
		})

		it("its summary apart from the rest", async () => {
			attest(
				await readOf(
					`const out = T({})\nconsole.log(out instanceof type.errors ? out.summary : out)`
				)
			).equals([true, false])
		})

		it("before a test or without one, as they may be there", async () => {
			attest(await readOf(`console.log(T({}))`)).equals(whole)
			attest(await readOf(`const out = T({})\nconsole.log(out)`)).equals(whole)
			attest(
				await readOf(
					`const out = T({})\nconsole.log(out)\nif (out instanceof type.errors) throw out.issues`
				)
			).equals(whole)
			// no statement after the test is past it
			attest(
				await readOf(
					`const out = T({})\nif (out instanceof type.errors) console.log(out.issues)\nconsole.log(out)`
				)
			).equals(whole)
		})

		it("by a test for something else, or a read of another member", async () => {
			attest(
				await readOf(
					`const out = T({})\nconsole.log(out instanceof Error ? out : 1)`
				)
			).equals(whole)
			attest(
				await readOf(
					`const out = T({})\nif (out instanceof type.errors) out.throw()`
				)
			).equals(whole)
		})

		it("in a hoisted function, which may run before the test", async () => {
			attest(
				await readOf(
					`const out = T({})\nrun()\nif (out instanceof type.errors) throw out.issues\nfunction run() {\n\tconsole.log(out)\n}`
				)
			).equals(whole)
		})

		it("where the class itself is read", async () => {
			attest(await readOf(`console.log(type.errors)\nT({})`)).equals(whole)
			attest(await readOf(`T.assert({})`)).equals(whole)
		})

		it("through a module re-exporting arktype's, as it's read there", async () => {
			const readThrough = async (barrel: string, body: string) => {
				const usage = await usageFrom({
					"/ark.ts": barrel,
					"/main.ts": `import { type } from "arktype"\nimport { arkType } from "./ark.ts"\n\nconst T = type({ name: "string" })\n\n${body}\n`
				})
				if (typeof usage === "string" || Array.isArray(usage))
					throw new Error(`${usage}`)
				return [usage.issues!.readsSummary, usage.issues!.readsErrors]
			}
			const printed = `console.log(String(new arkType.errors()))\nT({})`
			attest(
				await readThrough(
					`export { type as arkType } from "arktype"\n`,
					printed
				)
			).equals(whole)
			attest(await readThrough(`export * from "arktype"\n`, printed)).equals(
				whole
			)
			attest(
				await readThrough(
					`export { type as arkType } from "arktype"\n`,
					`const out = T({})\nconsole.log(out instanceof arkType.errors ? out.issues : out)`
				)
			).equals(neither)
			attest(
				await readThrough(
					`export * as arkType from "arktype"\n`,
					`console.log(String(new arkType.ArkErrors()))\nT({})`
				)
			).equals(whole)
		})
	})

	describe("held in an object literal", () => {
		const schemas = `import { type } from "arktype"

export const schemas = { user: type({ name: "string" }), post: type({ title: "string" }) }
`

		it("read at its key", async () => {
			attest(
				await droppedFrom({
					"/types.ts": schemas,
					"/main.ts": `import { schemas } from "./types.ts"\n\nschemas.user({})\nschemas.post.allows({})\n`
				})
			).equals(everyMember)
			attest(
				await droppedFrom({
					"/types.ts": schemas,
					"/main.ts": `import { schemas } from "./types.ts"\n\nschemas.user.assert({})\n`
				})
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("read at a computed key, which may be any held", async () => {
			attest(
				await droppedFrom({
					"/types.ts": schemas,
					"/main.ts": `import { schemas } from "./types.ts"\n\nconst k = process.argv[2] as "user" | "post"\nschemas[k].assert({})\n`
				})
			).snap(["meta", "~standard", "methods", "withContext"])
		})

		it("held by a const the module reads", async () => {
			attest(
				await droppedReading(
					"const all = { user: User } as const\nconsole.log(all.user({}))"
				)
			).equals(everyMember)
		})

		it("nested", async () => {
			attest(
				await droppedReading(
					"const api = { v1: { user: User } }\napi.v1.user.allows({})\napi.v1.other?.assert({})"
				)
			).snap(["assert", "meta", "~standard", "methods", "withContext"])
		})

		it("but not where the object is read whole", async () => {
			attest(
				await droppedReading(
					"declare const send: (t: unknown) => void\nconst all = { user: User }\nsend(Object.values(all))"
				)
			).snap(
				"the validator at types.ts:3:21 is lost where main.ts:5:6 stores it at a key the build can't name"
			)
		})

		it("and where its key is computed", async () => {
			attest(
				await droppedReading(
					'const k = "user"\nconst all = { [k]: User }\nall.user({})'
				)
			).equals(everyMember)
		})
	})

	describe("programs it can't read", () => {
		it("a specifier it can't resolve", async () => {
			attest(await droppedReading(`import "./unresolved.ts"\nUser({})`)).snap(
				'main.ts:3:1 imports "./unresolved.ts", which doesn\'t resolve to a file'
			)
		})

		it("a module of another language", async () => {
			attest(
				await droppedReading(`import "./view.vue"\nUser({})`, {
					"/view.vue": "<script setup>User.assert({})</script>"
				})
			).snap("main.ts:3:1 imports view.vue, which isn't a script it can read")
		})

		it("a computed dynamic import", async () => {
			attest(
				await droppedReading(`const path = "./types.ts"\nawait import(path)`)
			).snap("main.ts:4:7 imports a module by a computed specifier")
		})

		it("but a specifier holding a dollar sign, like a TanStack Router splat route's", async () => {
			attest(
				await droppedReading('await import("./$.ts")\nUser({})', {
					"/$.ts": "export const splat = true"
				})
			).equals(everyMember)
		})

		it("a computed require", async () => {
			attest(
				await droppedReading(`const path = "./types.ts"\nrequire(path)`)
			).snap("main.ts:4:1 calls require() by a computed specifier")
		})

		it("but a member named require", async () => {
			attest(
				await droppedReading(
					`interface Auth { require(): boolean }\nconst auth: Auth = { require: () => true }\nconst make = () => {\n\tfunction require() { return true }\n\treturn { require }\n}\nauth.require()\nmake()\nUser({})`
				)
			).equals(everyMember)
		})

		it("require read as a value", async () => {
			attest(await droppedReading(`const load = require`)).snap(
				"main.ts:3:14 reads require other than to call it"
			)
		})

		it("import.meta.glob", async () => {
			attest(await droppedReading(`import.meta.glob("./*.ts")\nUser({})`)).snap(
				"main.ts:3:1 reads import.meta.glob, which may load modules it can't name"
			)
		})

		it("but import.meta.env", async () => {
			attest(await droppedReading(`if (import.meta.env.PROD) User({})`)).equals(
				everyMember
			)
		})

		it("but import.meta.hot, which a bundle reads as undefined", async () => {
			attest(
				await droppedReading(
					`if (import.meta.hot) import.meta.hot.accept()\nUser({})`
				)
			).equals(everyMember)
		})

		it("but import.meta.webpackHot, or a flag Nuxt defines", async () => {
			attest(
				await droppedReading(
					`if (import.meta.webpackHot) import.meta.webpackHot.accept()\nif (import.meta.client && !import.meta.dev) User({})`
				)
			).equals(everyMember)
		})

		it("but a URL import.meta locates", async () => {
			attest(
				await droppedReading(
					`new URL("./logo.svg", import.meta.url)\nimport.meta.resolve("./types.ts")\nimport.meta.dirname\nUser({})`
				)
			).equals(everyMember)
		})

		it("but a module Vite loads as a string or a worker", async () => {
			attest(
				await droppedReading(
					`import source from "./types.ts?raw"\nimport logo from "./logo.svg?url"\nimport Reader from "./reader.ts?worker&inline"\nUser({})`,
					{
						"/types.ts?raw": "",
						"/logo.svg?url": "",
						"/reader.ts?worker&inline": ""
					}
				)
			).equals(everyMember)
		})
	})

	describe("dependencies", () => {
		// main.ts importing fw, a package whose index.js holds `fw`
		const droppedThrough = (fw: string, files: Record<string, string> = {}) =>
			droppedFrom({
				"/types.ts": types,
				"/main.ts": `import "fw"\n`,
				"/node_modules/fw/index.js": fw,
				...files
			})

		it("reads the program a dependency imports, as Nuxt's runtime imports its pages, past what it loads unnamed", async () => {
			const page = {
				"/page.ts": `import { User } from "./types.ts"\n\nUser.assert({})\n`
			}
			for (const fw of [
				`export const routes = [() => import("../../page.ts")]\n`,
				`import.meta.glob("./*.js")\nrequire(process.env.PLUGIN)\nimport "../../page.ts"\n`
			]) {
				attest(await droppedThrough(fw, page)).equals([
					"meta",
					"~standard",
					"methods",
					"withContext"
				])
			}
		})

		it("keeps what a dependency may read of a module it imports", async () => {
			attest(await droppedThrough(`import "../../types.ts"\n`)).snap(
				"types.ts exports User, which a dependency may read"
			)
		})
	})

	describe("validators larger than arktype", () => {
		// about how many times arktype's size a scan says they are, if more than once
		const timesFrom = async (opts: PrecompileOptions) => {
			const usage = await usageFrom(
				{ "/main.ts": ranges },
				{ preset: undefined, ...opts }
			)
			return typeof usage === "string" || Array.isArray(usage) ?
					usage
				:	usage.timesArktype?.toFixed(1)
		}

		it("sizes them where they're compiled for speed with optimize unset", async () => {
			attest(await timesFrom({})).snap("1.1")
		})

		it("doesn't under the smallest preset, which writes them as checkers", async () => {
			attest(await timesFrom({ preset: "smallest" })).equals(undefined)
		})

		it("doesn't where optimize is set to speed", async () => {
			attest(await timesFrom({ optimize: "speed" })).equals(undefined)
		})

		const conditions = ["ark-ts", "production"]
		const root = writeFixture({ "main.ts": ranges }, tempPath("larger"))
		// a production bundle's warnings and code
		const built = async (
			opts: PrecompileUnpluginOptions,
			options: BuildOptions = {}
		) => {
			const { outputFiles, warnings } = await build({
				entryPoints: [join(root, "main.ts")],
				absWorkingDir: root,
				bundle: true,
				write: false,
				format: "esm",
				minify: true,
				conditions,
				logLevel: "silent",
				plugins: [precompile.esbuild({ conditions, ...opts })],
				...options
			})
			return [warnings.map(({ text }) => text), outputFiles![0].text] as const
		}

		it("writes them for size where a browser loads the bundle, as optimize: size would", async () => {
			const [warnings, js] = await built({})
			attest(warnings).snap([
				'precompile: compiled to check fastest, this bundle\'s validators would be about 1.1 times the size of arktype, which they replace, so the build wrote them as calls to checkers they share, as optimize: "size" does. Set optimize: "size", or preset: "smallest" to also create each as its module loads, to build so without this warning and without reading the bundle twice, or optimize: "speed" to compile them.'
			])
			const [setWarnings, setJs] = await built({
				optimize: "size",
				optimizeErrors: "speed"
			})
			attest(setWarnings).equals([])
			attest(js === setJs).equals(true)
		})

		it("leaves a server's compiled, saying nothing", async () => {
			const node = { platform: "node" } as const
			const [warnings, js] = await built({}, node)
			attest(warnings).equals([])
			// each key compiled code fails by name, which a checker is declared at
			const failed = (code: string) => code.split('"k47"').length - 1
			// as optimize: "speed" compiles them, whose errors also wait to be read
			const [, compiled] = await built({ optimize: "speed" }, node)
			attest(failed(js)).equals(failed(compiled))
			const [, sized] = await built({ optimize: "size" }, node)
			attest(failed(sized)).equals(0)
		})
	})

	describe("ids", () => {
		it("names each module as the precompiler does", async () => {
			const files: Record<string, string> = {
				"C:\\app\\main.ts": `import { User } from "./types.ts"\n\nUser({})`,
				"C:\\app\\types.ts": types
			}
			// as Vite writes them on Windows
			const scanned = await scanProgram("test", [{ id: "C:/app/main.ts" }], {
				resolve: async (specifier, importer) =>
					win32.join(win32.dirname(importer), specifier).replace(/\\/g, "/"),
				readFile: id => files[win32.normalize(id)],
				isTransformed: () => true,
				idOf: win32.normalize,
				cwd: "C:\\app"
			})
			attest(typeof scanned !== "string" && scanned.entries).equals([
				"C:\\app\\main.ts"
			])
			attest(typeof scanned !== "string" && scanned.targets).equals({
				"C:\\app\\main.ts": { "./types.ts": "C:\\app\\types.ts" },
				"C:\\app\\types.ts": {}
			})
		})

		it("fails a bundle loading a file under two ids unalike", () => {
			const loaded: LoadedSources = new Map()
			addLoaded(loaded, "/app/main.ts", "User({})")
			addLoaded(loaded, "/app/main.ts", "User.assert({})")
			addLoaded(loaded, "/app/main.ts", "User({})")
			attest(
				unseenProblemOf(
					{
						key: "test",
						entries: ["/app/main.ts"],
						modules: {
							"/app/main.ts": { source: "User({})", transformed: true }
						},
						targets: { "/app/main.ts": {} },
						arkImports: {},
						dynamicImports: [],
						exposed: []
					},
					{ entries: ["/app/main.ts"], modules: ["/app/main.ts"], edges: [] },
					loaded,
					new Set(),
					"/app"
				)
			).equals(
				writeUnseenMessage(
					"it built main.ts from other code than it read, as a plugin ahead of arktype's rewrote it after it read its file",
					"List precompile.vite() right after your framework's plugin and ahead of react(), a Babel plugin or another that rewrites modules, or set prune: false to build them whole"
				)
			)
		})
	})

	describe("esbuild", () => {
		// arktype's packages resolve to their source in this repo
		const conditions = ["ark-ts", "production"]

		const root = writeFixture(
			{
				"types.ts": types,
				"main.ts": `import { type } from "arktype"
import { User } from "./types.ts"

const out = User({ name: 5 })
console.log(out instanceof type.errors ? out.summary : out)
`,
				"allowing.ts": `import { type } from "arktype"

const User = type({ name: "string" })
console.log(User.allows({ name: 5 }), User.allows({ name: "Ada" }))
`,
				// a dependency the build bundles without reading it
				"node_modules/dep/package.json": JSON.stringify({
					name: "dep",
					type: "module",
					main: "index.js"
				}),
				"node_modules/dep/index.js": `import { TraversalError } from "arktype"

export const isThrown = e => e instanceof TraversalError
`
			},
			tempPath("pruned")
		)

		const bundle = async (
			opts: PrecompileUnpluginOptions = {},
			{ plugins = [], ...options }: BuildOptions = {}
		) => {
			const { outputFiles } = await build({
				...(!options.stdin && { entryPoints: [join(root, "main.ts")] }),
				bundle: true,
				write: false,
				format: "esm",
				minify: true,
				conditions,
				logLevel: "silent",
				plugins: [
					precompile.esbuild({ preset: "smallest", conditions, ...opts }),
					...plugins
				],
				...options
			})
			return outputFiles![0].text
		}

		describe("a define writing code no module's text holds", () => {
			const reading = {
				stdin: {
					contents: `import { User } from "./types.ts"
const local = User
console.log(READ, String(User({ name: 5 })))
`,
					resolveDir: root
				}
			}

			it("builds whole where one names a binding, whose read is of a member no build baked", async () => {
				const options = { ...reading, define: { READ: "local.expression" } }
				const warnings = await warningsOf({ preset: undefined }, options)
				attest(warnings.map(({ text }) => text)).snap([
					"prune: off, because define names local in local.expression, which may read a validator where no module's text shows it, so the build keeps every member of its validators. Set prune: false to build them whole without this warning."
				])
				attest(run(await bundle({ preset: undefined }, options)))
					.snap(`undefined name must be a string
`)
				// as a development build resolves the runtime, where the read throws
				const development = [...conditions, "development"]
				const out = runBundle(
					await bundle(
						{ preset: undefined, conditions: development },
						{ ...options, conditions: development }
					)
				)
				attest(/^Error: .*$/m.exec(out.stderr)?.[0]).snap(
					'Error: expression isn\'t precompiled: set members["expression"] true in the precompile options'
				)
			})

			it("prunes where each names a literal or a global", async () => {
				const options = {
					...reading,
					define: {
						READ: `"literal"`,
						"process.env.NODE_ENV": `"production"`,
						global: "globalThis"
					}
				}
				attest(await warningsOf({ preset: undefined }, options)).equals([])
				const js = await bundle({ preset: undefined }, options)
				attest(js.includes("~standard")).equals(false)
				attest(run(js)).equals("literal name must be a string\n")
			})
		})

		const warningsOf = async (
			opts: PrecompileUnpluginOptions,
			{ plugins = [], ...options }: BuildOptions = {}
		) =>
			(
				await build({
					...(!options.stdin && { entryPoints: [join(root, "main.ts")] }),
					absWorkingDir: root,
					bundle: true,
					write: false,
					format: "esm",
					conditions,
					logLevel: "silent",
					plugins: [precompile.esbuild({ conditions, ...opts }), ...plugins],
					...options
				})
			).warnings

		it("leaves out of a production build what no read needs", async () => {
			const whole = await bundle({ prune: false })
			attest(run(whole)).snap("name must be a string\n")
			attest(whole.includes("~standard")).equals(true)
			for (const preset of ["smallest", undefined] as const) {
				const pruned = await bundle({ preset })
				attest(run(pruned)).equals(run(whole))
				attest(pruned.includes("~standard")).equals(false)
			}
		})

		it("prints a Type's expression when an array holding it is joined", async () => {
			const joinedRoot = writeFixture(
				{
					"main.ts": `import { type } from "arktype"\nconsole.log([type({ t1: "string" })].join())\n`
				},
				tempPath("joined")
			)
			const options: BuildOptions = {
				entryPoints: [join(joinedRoot, "main.ts")],
				absWorkingDir: joinedRoot
			}
			for (const preset of ["smallest", undefined] as const) {
				const pruned = await bundle({ cwd: joinedRoot, preset }, options)
				attest(run(pruned)).equals("Type<{ t1: string }>\n")
				attest(pruned.includes("~standard")).equals(false)
			}
		})

		it("prunes when bundling a Node builtin package like events", async () => {
			const eventsRoot = writeFixture(
				{
					"node_modules/events/package.json": JSON.stringify({
						name: "events",
						main: "./events.js"
					}),
					"node_modules/events/events.js": `function EventEmitter() {}
EventEmitter.prototype.listeners = function () { return [] }
module.exports = EventEmitter
module.exports.EventEmitter = EventEmitter
`,
					"main.ts": `import { EventEmitter } from "events"
import { type } from "arktype"

const User = type({ name: "string" })
console.log(new EventEmitter().listeners("x").length, User.allows({ name: "Ada" }))
`
				},
				tempPath("events")
			)
			for (const platform of ["browser", "node"] as const) {
				const buildOptions: BuildOptions = {
					entryPoints: [join(eventsRoot, "main.ts")],
					absWorkingDir: eventsRoot,
					platform
				}
				attest(
					await warningsOf(
						{ cwd: eventsRoot, preset: undefined, prune: true },
						buildOptions
					)
				).equals([])
				const pruned = await bundle(
					{ cwd: eventsRoot, preset: undefined, prune: true },
					buildOptions
				)
				attest(pruned.includes("~standard")).equals(false)
				attest(run(pruned)).equals("0 true\n")
			}
		})

		it("reads undefined for a member it didn't bake, where code outside it reads one", async () => {
			// code outside the bundle reads what an entry exports
			const reads = [
				"lib.User.expression",
				"lib.User.toJsonSchema",
				'lib.User["~standard"].jsonSchema',
				"String(lib.User)",
				"JSON.stringify({ User: lib.User })"
			]
			const exporting = {
				format: "iife",
				globalName: "lib",
				stdin: {
					contents: `export { User } from "./types.ts"`,
					resolveDir: root
				},
				footer: {
					js: `for (const read of [${reads.map(read => `() => ${read}`).join(", ")}]) {
	try {
		console.log(read())
	} catch (e) {
		console.log(e.message)
	}
}`
				}
			} as const
			for (const preset of ["smallest", undefined] as const) {
				// a function with no toJSON is left out of what holds it
				attest(run(await bundle({ preset }, exporting))).equals(
					"undefined\nundefined\nundefined\nType\n{}\n"
				)
			}
		})

		it("drops what reads what no validator's issues hold", async () => {
			const files = writeFixture(
				{
					"user.ts": `import { type } from "arktype"\n\nconsole.log(type({ name: "string" })({ name: 5 }).toString())\n`,
					"tagged.ts": `import { type } from "arktype"\n\nconsole.log(type({ tags: "string[]" })({ tags: ["a", 5] }).toString())\n`,
					"keyed.ts": `import { type } from "arktype"\n\nconsole.log(type({ "first-name": "string" })({ "first-name": 5 }).toString())\n`,
					"flagged.ts": `import { type } from "arktype"

const Flagged = type({ name: "string" }).narrow((_, ctx) =>
	ctx.reject({ path: ["flags", 0], message: "Set a flag." })
)

console.log(Flagged({ name: "Ada" }).toString())
`,
					"asserted.ts": `import { type } from "arktype"

try {
	type({ name: "string", age: "number" }).assert({ name: 5, age: "5" })
} catch (e) {
	console.log((e as Error).message)
}
`,
					"island.ts": `import { type } from "arktype"

try {
	// @ark-runtime
	type({ name: "string", age: "number" }).assert({ name: 5, age: "5" })
} catch (e) {
	console.log((e as Error).message)
}
`,
					"exported.ts": `import { type } from "arktype"

export const User = type({ name: "string" })

console.log(User({ name: 5 }).toString())
`
				},
				tempPath("prunedIssues")
			)
			const bundleOf = (entry: string) =>
				bundle({ preset: undefined }, { entryPoints: [join(files, entry)] })
			const user = await bundleOf("user.ts")
			attest(run(user)).snap("name must be a string\n")
			attest(user.includes("`[${")).equals(false)
			attest(user.includes("JSON.stringify(")).equals(false)
			// nor the pattern that tells a key to bracket
			attest(user.includes("[$_a-z]")).equals(false)
			attest(user.includes(".text?.(")).equals(false)
			const tagged = await bundleOf("tagged.ts")
			attest(run(tagged)).snap("tags[1] must be a string\n")
			attest(tagged.includes("`[${")).equals(true)
			attest(tagged.includes("JSON.stringify(")).equals(false)
			attest(tagged.includes(".text?.(")).equals(false)
			// a key that isn't an identifier is bracketed, as arktype writes it
			const keyed = await bundleOf("keyed.ts")
			attest(run(keyed)).snap('["first-name"] must be a string\n')
			attest(keyed.includes("JSON.stringify(")).equals(true)
			// a callback may raise an issue at any path, with any text, which a
			// colon sets apart from its path
			const flagged = await bundleOf("flagged.ts")
			attest(run(flagged)).snap("flags[0]: Set a flag.\n")
			attest(flagged.includes("`[${")).equals(true)
			// which its traversal raises, where no site's text is called
			attest(flagged.includes(".text?.(")).equals(false)
			const asserted = await bundleOf("asserted.ts")
			attest(run(asserted)).snap(`name must be a string
age must be a number
`)
			attest(asserted.includes("._t")).equals(false)
			// arktype's own errors write a TraversalError's message
			const island = await bundleOf("island.ts")
			attest(run(island)).snap(`name must be a string
age must be a number
`)
			attest(island.includes("._t")).equals(true)
			// an entry's export is read whole, in a bundle flattening nothing
			const exported = await bundle(
				{ preset: undefined },
				{
					entryPoints: [join(files, "exported.ts")],
					splitting: true,
					outdir: join(files, "out")
				}
			)
			attest(run(exported)).snap("name must be a string\n")
			attest(exported.includes(".text?.(")).equals(false)
		})

		it("allows as a boolean where a narrow returns otherwise", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const Named = type("string").narrow(s => s.length as never)

console.log(Named.allows("Ada"), Named.allows(""))
`
				},
				tempPath("prunedNarrow")
			)
			const js = await bundle(
				{ preset: undefined },
				{ entryPoints: [join(files, "main.ts")] }
			)
			attest(run(js)).snap("true false\n")
		})

		it("finds issues as a call returns where no read calls a validator", async () => {
			const asserting = await bundle(
				{ preset: undefined },
				{
					stdin: {
						contents: `import { User } from "./types.ts"

let reads = 0
const counting = {
	get name() {
		reads++
		return 5
	}
}
User.allows(counting)
const allowsReads = reads
// rejected, then read as valid by the Apply finding its issues
const flipping = {
	get name() {
		return reads++ < 2 * allowsReads ? 5 : "Ada"
	}
}
for (const data of [{ name: 5 }, flipping]) {
	try {
		User.assert(data)
	} catch (e) {
		console.log((e as Error).message)
	}
}
`,
						resolveDir: root,
						loader: "ts"
					}
				}
			)
			attest(run(asserting)).snap("name must be a string\nis invalid\n")
			// errors finding their issues once read hold the data until then,
			// which only a called validator's do
			attest(asserting.includes("._d=")).equals(false)
			const calling = await bundle({ preset: undefined })
			attest(calling.includes("._d=")).equals(true)
			// as the class its build wrote to, with no class beside it that waits
			attest(calling.includes("setPrototypeOf")).equals(false)
			// errors written for size also wait to find theirs until read
			attest(
				(await bundle({ preset: undefined, optimizeErrors: "size" })).includes(
					"._d="
				)
			).equals(true)
		})

		it("finds a failing call's issues once they're read, as a build that leaves the runtime as written does", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { firstIssue, type } from "arktype"

const User = type({ name: "string", age: "number" })
// reports through a traversal, whose errors are built with nothing to find
const Even = type("number").narrow((n, ctx) => n % 2 === 0 || ctx.mustBe("even"))

const read = (out: unknown) => (out instanceof type.errors ? out.summary : out)
const data: Record<string, unknown> = { name: 5, age: "x" }
const out = User(data)
// found in the data as it is when they're first read
data.name = "Ada"
console.log(read(out))
// and kept
data.age = 1
console.log(read(out), out instanceof type.errors && out.count)
const unread = User({ name: 5, age: "x" })
console.log(unread instanceof type.errors && firstIssue(unread).message)
console.log(read(unread))
console.log(read(Even(3)), read(Even(2)))
try {
	User.assert({ name: 5, age: 1 })
} catch (e) {
	console.log((e as Error).message)
}
console.log(User({}) instanceof type.errors, JSON.stringify(User({ name: "Ada", age: 1 })))
`
				},
				tempPath("prunedUnread")
			)
			const entry = { entryPoints: [join(files, "main.ts")] }
			const written = await bundle({ preset: undefined }, entry)
			attest(run(written)).snap(`age must be a number
age must be a number 1
must be a string
name must be a string
age must be a number
must be even 2
name must be a string
true {"name":"Ada","age":1}
`)
			// errors of a runtime no build wrote wait as a class beside theirs
			attest(
				run(await bundle({ preset: undefined, prune: false }, entry))
			).equals(run(written))
		})

		it("reads a validator's errors by path as arktype does", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { byPath, flatByPath, flatMessagesByPath, type } from "arktype"
import * as ark from "arktype"

const Order = type({
	email: "string.email & string > 10",
	"first-name": "string",
	items: type({ id: "number % 2" }).array()
})

const out = Order({ email: "x", "first-name": 1, items: [{ id: 3 }, { id: "y" }] })
if (out instanceof type.errors) {
	// the first issue of the two at email
	console.log(Object.entries(byPath(out)).map(([k, e]) => \`\${k}: \${e.message}\`).join("|"))
	console.log(Object.entries(flatByPath(out)).map(([k, es]) => \`\${k}: \${es.map(e => e.code)}\`).join("|"))
	console.log(JSON.stringify(flatMessagesByPath(out)))
	console.log(Object.entries(ark.byAncestorPath(out)).map(([k, es]) => \`\${k}: \${es.length}\`).join("|"))
}
`
				},
				tempPath("prunedReaders")
			)
			const written = await bundle(
				{ preset: undefined },
				{ entryPoints: [join(files, "main.ts")] }
			)
			attest(run(written))
				.snap(`email: must be an email address|["first-name"]: must be a string|items[0].id: must be even|items[1].id: must be a number
email: pattern,minLength|["first-name"]: domain|items[0].id: divisor|items[1].id: domain
{"email":["must be an email address","must be at least 11 characters"],"[\\"first-name\\"]":["must be a string"],"items[0].id":["must be even"],"items[1].id":["must be a number"]}
: 5|email: 2|["first-name"]: 1|items: 2|items[0]: 1|items[0].id: 1|items[1]: 1|items[1].id: 1
`)
			// the same as arktype reads its own errors
			attest(run(written)).equals(runPlain(files))
		})

		it("formats each error line with lineOf as arktype does", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { firstIssue, lineOf, type } from "arktype"
import * as ark from "arktype"

const Root = type("string")
const Order = type({
	name: type("string").describe("a customer name"),
	"first-name": "string",
	note: type("string").message("Enter a note"),
	price: type("number > 0").label("Unit price"),
	billing: {
		price: type("number > 0").label("Unit price")
	},
	items: type({
		id: "number % 2",
		price: type("number > 0").label("Unit price")
	}).array(),
	branch: type({ a: "string" }).or({ b: "number" })
})

const rootOut = Root(1)
if (rootOut instanceof type.errors)
	console.log(lineOf(firstIssue(rootOut)) === rootOut.summary, lineOf(rootOut.issues[0]))

const out = Order({
	"first-name": 1,
	note: 2,
	price: 0,
	billing: { price: 0 },
	items: [{ id: 3, price: 0 }],
	branch: {}
})
if (out instanceof type.errors) {
	const lines = out.issues.map(ark.lineOf)
	console.log(lines.join("\\n") === out.summary)
	console.log(lines.join("\\n"))
}
`
				},
				tempPath("prunedLineOf")
			)
			const written = await bundle(
				{ preset: undefined },
				{ entryPoints: [join(files, "main.ts")] }
			)
			attest(run(written)).snap(`true must be a string
true
name must be a customer name (was missing)
["first-name"] must be a string
note: Enter a note
Unit price must be positive
billing: Unit price must be positive
items[0].id must be even
items[0]: Unit price must be positive
branch.a must be a string or branch.b must be a number
`)
			// identical to dynamic arktype
			attest(run(written)).equals(runPlain(files))

			// also matches under smallest preset (issuesLean + checkers)
			const smallestWritten = await bundle(
				{ preset: "smallest" },
				{ entryPoints: [join(files, "main.ts")] }
			)
			attest(run(smallestWritten)).equals(run(written))
		})

		it("formats each error line with lineOf under reduced error modes", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { firstIssue, lineOf, type } from "arktype"
import * as ark from "arktype"

const Root = type("string")
const Order = type({
	price: type("number > 0").label("Unit price"),
	name: type("string").describe("a customer name")
})

const rootOut = Root(1)
if (rootOut instanceof type.errors)
	console.log(lineOf(firstIssue(rootOut)) === rootOut.summary, lineOf(rootOut.issues[0]))

const out = Order({ price: 0 })
if (out instanceof type.errors) {
	const lines = out.issues.map(ark.lineOf)
	console.log(lines.join("\\n") === out.summary)
	console.log(lines.join("\\n"))
}
`
				},
				tempPath("prunedLineOfReduced")
			)
			// errors: "first" formats the first issue identically to summary
			const firstWritten = await bundle(
				{ preset: undefined, errors: "first" },
				{ entryPoints: [join(files, "main.ts")] }
			)
			attest(run(firstWritten)).snap(`true must be a string
true
Unit price must be positive
`)

			// errors: "none" formats the undetailed issue identically to summary
			const noneWritten = await bundle(
				{ preset: undefined, errors: "none" },
				{ entryPoints: [join(files, "main.ts")] }
			)
			attest(run(noneWritten)).snap(`true is invalid
true
is invalid
`)
		})

		it("builds a regex from a pattern known only at runtime as arktype does", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { regex, type } from "arktype"
import * as ark from "arktype"
import { regex as fromArkregex } from "arktype/regex"

const Slug = type({ slug: regex("^[a-z]+$") })
const matcherOf = (source: string) => regex(source, "i")
const exact = (source: string) => fromArkregex(\`^\${source}$\`)

console.log(matcherOf(process.argv[2] ?? "ab+").test("xABBy"))
console.log(exact("a.c").test("abc"), exact("a.c").test("abcd"))
console.log(ark.regex.as("^(?<id>\\\\d+)$").exec("12")?.groups?.id)
console.log(Slug.allows({ slug: "ok" }), Slug.allows({ slug: "No" }))
// a bare read, which arktype/runtime serves
const makers = [ark.regex]
console.log(makers[0]("x+", "g").flags)
`
				},
				tempPath("prunedRegex")
			)
			const written = await bundle(
				{ preset: undefined },
				{ entryPoints: [join(files, "main.ts")] }
			)
			attest(run(written)).snap(`true
true false
12
true false
g
`)
			attest(run(written)).equals(runPlain(files))
			// each call written as new RegExp, minified as `g=e=>new RegExp(e,"i")`
			attest(/=>new RegExp\(\w+,"i"\)/.test(written)).equals(true)
			attest(written.includes('new RegExp("^(?<id>\\\\d+)$")')).equals(true)
		})

		it("serializes a ~standard failure and result.issues with JSON.stringify when ArkErrors#toJSON is pruned", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const Login = type({ password: "string >= 12", amount: "number" })
const bad = Login["~standard"].validate({ password: "hunter2", amount: 10n })
console.log(JSON.stringify(bad))
if (bad.issues) {
	console.log(JSON.stringify(bad.issues))
	console.log(
		Array.isArray(bad.issues),
		(bad.issues[0] as { data?: unknown }).data,
		(bad.issues[1] as { data?: unknown }).data === 10n
	)
}
console.log(JSON.stringify(Login["~standard"].validate({ password: "long-enough-pw", amount: 1 })))
`
				},
				tempPath("prunedStandardJson")
			)
			const entry = { entryPoints: [join(files, "main.ts")] }
			const unpruned = run(
				await bundle({ preset: undefined, prune: false }, entry)
			)
			const defaultPruned = run(await bundle({ preset: undefined }, entry))
			const smallestPruned = run(await bundle({ preset: "smallest" }, entry))
			attest(defaultPruned).equals(unpruned)
			attest(smallestPruned).equals(unpruned)
			attest(defaultPruned)
				.snap(`{"issues":[{"code":"minLength","path":["password"],"expected":"at least 12 characters","message":"must be at least 12 characters"},{"code":"domain","path":["amount"],"expected":"a number","message":"must be a number"}],"message":"password must be at least 12 characters\\namount must be a number"}
[{"code":"minLength","path":["password"],"expected":"at least 12 characters","message":"must be at least 12 characters"},{"code":"domain","path":["amount"],"expected":"a number","message":"must be a number"}]
true hunter2 true
{"value":{"password":"long-enough-pw","amount":1}}
`)
		})

		it("joins a path's keys where none is an index or needs brackets", async () => {
			const summary = (definition: string, data: string) =>
				`import { type } from "arktype"

const T = type(${definition})
const out = T(${data})
console.log(out instanceof type.errors ? out.summary : out)
`
			const files = writeFixture(
				{
					"joined.ts": summary(
						`{ a: { b: { c: "string" } } }`,
						`{ a: { b: { c: 1 } } }`
					),
					"bracketed.ts": summary(
						`{ a: { "b-c": "string[]" } }`,
						`{ a: { "b-c": [1] } }`
					)
				},
				tempPath("prunedPaths")
			)
			const summarizing = (entry: string) =>
				bundle({ preset: undefined }, { entryPoints: [join(files, entry)] })
			const joined = await summarizing("joined.ts")
			attest(run(joined)).snap(`a.b.c must be a string
`)
			attest(joined.includes('.join(".")')).equals(true)
			const bracketed = await summarizing("bracketed.ts")
			attest(run(bracketed)).snap(`a["b-c"][0] must be a string
`)
			attest(bracketed.includes('.join(".")')).equals(false)
		})

		it("throws an Error only where no module, a dependency included, imports TraversalError", async () => {
			const thrownBy = (imports: string, test: string) =>
				bundle(
					{ preset: undefined },
					{
						stdin: {
							contents: `import { User } from "./types.ts"
${imports}
try {
	User.assert({ name: 5 })
} catch (e) {
	const thrown = e as Error & { arkErrors: { count: number } }
	console.log(
		String(thrown),
		thrown.arkErrors.count,
		Object.keys(thrown),
		thrown instanceof Error,
		${test}
	)
}
`,
							resolveDir: root,
							loader: "ts"
						}
					}
				)
			const unnamed = await thrownBy("", "thrown.name")
			const named = await thrownBy(
				`import { TraversalError } from "arktype"`,
				"thrown instanceof TraversalError"
			)
			attest(run(unnamed))
				.snap(`TraversalError: name must be a string 1 [ 'name' ] true TraversalError
`)
			attest(run(named))
				.snap(`TraversalError: name must be a string 1 [ 'name' ] true true
`)
			attest(unnamed.includes("extends Error")).equals(false)
			attest(named.includes("extends Error")).equals(true)
			// a dependency's import isn't read, so the class is kept for it alone
			const depended = await thrownBy(
				`import { isThrown } from "dep"`,
				"isThrown(thrown)"
			)
			attest(run(depended)).equals(run(named))
			attest(depended.includes("extends Error")).equals(true)
		})

		it("writes a Standard Schema failure's message, its errors' summary, where a program reads ~standard alone", async () => {
			const failing = (opts: PrecompileUnpluginOptions) =>
				bundle(opts, {
					stdin: {
						contents: `import { User } from "./types.ts"

const failure = User["~standard"].validate({ name: 5 }) as { message?: string }
console.log(Object.keys(failure), failure.message)
`,
						resolveDir: root,
						loader: "ts"
					}
				})
			const expected = `[ 'issues', 'message' ] name must be a string
`
			// errors written for speed, then for size, then as arktype writes them
			attest(run(await failing({ preset: undefined }))).equals(expected)
			attest(run(await failing({}))).equals(expected)
			attest(run(await failing({ runtime: "arktype" }))).equals(expected)
		})

		it("returns what a narrow finds valid once asked again, as arktype does", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

let calls = 0
const isEvenCall = (s: string) => ++calls % 2 === 0
const Flips = type("string").narrow(isEvenCall)
const Holds = type({ flips: Flips, d: "string = 'x'" })
const matches = /a/g
const Matches = type("string").narrow(s => matches.test(s))
console.log(
	Flips("a"),
	Flips.assert("b"),
	Holds({ flips: "c", d: "" }),
	Holds.assert({ flips: "d", d: "" }),
	Matches("a"),
	Matches("a"),
	Matches("a")
)
`
				},
				tempPath("flippingNarrow")
			)
			const plain = runPlain(files)
			attest(plain).snap(
				"a b { flips: 'c', d: '' } { flips: 'd', d: '' } a a a\n"
			)
			for (const preset of [undefined, "smallest"] as const) {
				attest(
					run(
						await bundle({ preset }, { entryPoints: [join(files, "main.ts")] })
					)
				).equals(plain)
			}
		})

		it("names an undeclared key as the whole build does", async () => {
			const files = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const Strict = type({ name: "string" }).onUndeclaredKey("reject")
console.log(Strict({ name: "Ada", 0: 1, "a-b": 2 }).toString())
`
				},
				tempPath("prunedUndeclared")
			)
			const options = { entryPoints: [join(files, "main.ts")] }
			const pruned = await bundle({ preset: undefined }, options)
			attest(run(pruned)).snap(
				'["0"] must be removed\n["a-b"] must be removed\n'
			)
			attest(
				run(await bundle({ preset: undefined, prune: false }, options))
			).equals(run(pruned))
		})

		it("leaves out what no read of a map holding validators needs", async () => {
			const warnings = await warningsOf(
				{ preset: undefined },
				{
					stdin: {
						contents: `import { User } from "./types.ts"

const schemas = { user: User }
console.log(String(schemas.user({ name: 5 })))
`,
						resolveDir: root,
						loader: "ts"
					}
				}
			)
			attest(warnings.map(warning => warning.text)).equals([])
		})

		it("throws from from() where no read asserts", async () => {
			const js = await bundle(
				{ preset: undefined },
				{
					stdin: {
						contents: `import { User } from "./types.ts"

try {
	User.from({ name: 5 })
} catch (e) {
	console.log((e as Error).message)
}
`,
						resolveDir: root,
						loader: "ts"
					}
				}
			)
			attest(run(js)).snap("name must be a string\n")
		})

		it("bundles a program reading only .allows as its checkers", async () => {
			const stdin = {
				contents: `import "./allowing.ts"`,
				resolveDir: root,
				loader: "ts" as const
			}
			const allowing = await bundle({}, { stdin })
			attest(run(allowing)).snap("false true\n")
			// neither what writes an issue nor a validator around its checker
			attest([allowing.includes("_e("), allowing.includes("allows")]).equals([
				false,
				false
			])
			attest(
				allowing.length <=
					(await bundle({ preset: undefined }, { stdin })).length
			).equals(true)
		})

		it("writes a validator called with its data alone as its Apply", async () => {
			const applied = await bundle({ preset: undefined })
			attest(run(applied)).snap("name must be a string\n")
			attest(applied.includes("allows")).equals(false)
			// a call passing more keeps where the validator reads it
			const handling = {
				contents: `import { User } from "./types.ts"

console.log(User({ name: 5 }, undefined, () => "handled"))
`,
				resolveDir: root,
				loader: "ts"
			} as const
			for (const errors of [undefined, "none"] as const) {
				attest(
					run(await bundle({ preset: undefined, errors }, { stdin: handling }))
				).equals("handled\n")
			}
		})

		it("keeps a build other than for production whole, unless prune: true", async () => {
			const development = { conditions: ["ark-ts"] }
			attest(await bundle({}, development)).equals(
				await bundle({ prune: false }, development)
			)
			attest(
				(await bundle({ prune: true }, development)).includes("~standard")
			).equals(false)
		})

		it("keeps a bundle whole where a plugin after it may load a module", async () => {
			const plugins = [{ name: "after", setup: () => {} }]
			attest(await bundle({}, { plugins })).equals(
				await bundle({ prune: false }, { plugins })
			)
			attest(
				(await warningsOf({}, { plugins })).map(warning => warning.text)
			).snap([
				"prune: off, because a plugin follows arktype's among esbuild's plugins, which may load a module after it reads the bundle, so the build keeps every member of its validators. Move arktype's plugin last, or set prune: false to build them whole without this warning."
			])
			attest(await warningsOf({ prune: false }, { plugins })).equals([])
			const last = await build({
				entryPoints: [join(root, "main.ts")],
				bundle: true,
				write: false,
				conditions,
				logLevel: "silent",
				plugins: [...plugins, precompile.esbuild({ conditions })]
			})
			attest(last.warnings).equals([])
			attest(last.outputFiles[0].text.includes("~standard")).equals(false)
			const errors = await bundle({ prune: true }, { plugins }).then(
				() => [],
				(e: BuildFailure) => e.errors.map(error => error.text)
			)
			attest(errors).equals([pruneBeforePluginMessage])
		})

		it("warns where it keeps each member members leaves to it", async () => {
			const main = join(root, "main.ts")
			const source = readFileSync(main, "utf8")
			writeFileSync(
				main,
				`${source}declare const send: (o: object) => void\nsend({ User })\n`
			)
			const textsOf = async (opts: PrecompileUnpluginOptions) =>
				(await warningsOf(opts)).map(warning => warning.text)
			const members = Object.fromEntries(
				everyMember.map(member => [member, true])
			)
			try {
				attest(await textsOf({ preset: undefined })).snap([
					"prune: keeping assert, meta, ~standard, methods and withContext, because the validator at types.ts:3:21 is lost where main.ts:7:6 passes it to send, which the build can't follow. Set assert, meta, ~standard, methods and withContext in members, each true where code reads it, like ~standard where a library validates with it, else false, to build without this warning."
				])
				attest(await textsOf({ members: { assert: true } })).snap([
					"prune: keeping meta, ~standard, methods and withContext, because the validator at types.ts:3:21 is lost where main.ts:7:6 passes it to send, which the build can't follow. Set meta, ~standard, methods and withContext in members, each true where code reads it, like ~standard where a library validates with it, else false, to build without this warning."
				])
				attest(await textsOf({ members })).equals([])
				// setting what it kept changes nothing it writes
				attest(await bundle({ members })).equals(await bundle())
			} finally {
				writeFileSync(main, source)
			}
		})

		it("fails a bundle holding a module another plugin loaded, writing nothing", async () => {
			const outdir = join(root, "out")
			const loader: Plugin = {
				name: "loader",
				setup: build =>
					build.onLoad({ filter: /[/\\]main\.ts$/ }, () => ({
						contents: `import { User } from "./types.ts"\n\nconsole.log(User.assert({ name: "Ada" }))\n`,
						loader: "ts",
						resolveDir: root
					}))
			}
			const result = await build({
				entryPoints: [join(root, "main.ts")],
				absWorkingDir: root,
				bundle: true,
				outdir,
				format: "esm",
				conditions,
				logLevel: "silent",
				plugins: [
					loader,
					precompile.esbuild({ preset: "smallest", conditions })
				]
			}).catch((e: { errors: { text: string }[] }) => e)
			attest(
				"errors" in result && result.errors.map(error => error.text)
			).equals([writeUnseenMessage("another plugin loaded main.ts")])
			attest(existsSync(join(outdir, "main.js"))).equals(false)
		})

		it("fails a bundle importing a module unlike its scan read it", async () => {
			const files = writeFixture(
				{
					"types.ts": types,
					"reader.ts": `import { User } from "./types.ts"\n\nexport const read = () => User({})\n`,
					"asserter.ts": `import { User } from "./types.ts"\n\nexport const read = () => User.assert({})\n`,
					"main.ts": `import { read } from "./reader.ts"\n\nconsole.log(read())\n`
				},
				tempPath("prunedResolved")
			)
			let res = 0
			// resolves reader.ts as the scan reads it, then as asserter.ts
			const swap: Plugin = {
				name: "swap",
				setup: build =>
					build.onResolve({ filter: /reader\.ts$/ }, () => ({
						path: join(files, res++ ? "asserter.ts" : "reader.ts")
					}))
			}
			const result = await build({
				entryPoints: [join(files, "main.ts")],
				absWorkingDir: files,
				bundle: true,
				write: false,
				format: "esm",
				conditions,
				logLevel: "silent",
				plugins: [swap, precompile.esbuild({ preset: "smallest", conditions })]
			}).catch((e: { errors: { text: string }[] }) => e)
			attest(
				"errors" in result && result.errors.map(error => error.text)
			).equals([writeUnseenMessage("asserter.ts imports types.ts")])
		})

		it("prunes a module import() loads, which splitting builds as an entry", async () => {
			const files = writeFixture(
				{
					"types.ts": types,
					"reader.ts": `import { User } from "./types.ts"\n\nexport const read = () => User.allows({})\n`,
					"main.ts": `const { read } = await import("./reader.ts")\n\nconsole.log(read())\n`
				},
				tempPath("prunedSplit")
			)
			const { outputFiles } = await build({
				entryPoints: [join(files, "main.ts")],
				absWorkingDir: files,
				bundle: true,
				splitting: true,
				write: false,
				outdir: join(files, "out"),
				format: "esm",
				conditions,
				logLevel: "silent",
				plugins: [precompile.esbuild({ preset: "smallest", conditions })]
			})
			writeFixture(
				Object.fromEntries(
					outputFiles!.map(({ path, text }) => [relative(files, path), text])
				),
				files
			)
			attest(
				spawnSync(process.execPath, [join(files, "out", "main.js")], {
					encoding: "utf8"
				}).stdout
			).snap("false\n")
			attest(
				outputFiles!.some(({ text }) => text.includes("~standard"))
			).equals(false)
		})

		it("reads an entry from stdin or named from its working directory without ./", async () => {
			const stdin = {
				contents: readFileSync(join(root, "main.ts"), "utf8"),
				resolveDir: root,
				loader: "ts"
			} as const
			const cwd = { absWorkingDir: root, outdir: "out" }
			for (const options of [
				{ stdin },
				{ entryPoints: ["main.ts"], ...cwd },
				{ entryPoints: [{ in: "main.ts", out: "main" }], ...cwd },
				{ entryPoints: { main: "main.ts" }, ...cwd }
			] as BuildOptions[]) {
				const js = await bundle({}, options)
				attest(run(js)).snap("name must be a string\n")
				attest(js.includes("~standard")).equals(false)
			}
		})

		it("rereads what each rebuild reads", async () => {
			const files = writeFixture(
				{
					"types.ts": types,
					"main.ts": `${readFileSync(join(root, "main.ts"))}`
				},
				tempPath("prunedRebuilt")
			)
			const main = join(files, "main.ts")
			const ctx = await context({
				entryPoints: [main],
				bundle: true,
				write: false,
				format: "esm",
				conditions,
				logLevel: "silent",
				plugins: [precompile.esbuild({ preset: "smallest", conditions })]
			})
			try {
				const first = (await ctx.rebuild()).outputFiles![0].text
				attest(run(first)).snap("name must be a string\n")
				writeFileSync(
					main,
					`import { User } from "./types.ts"\n\nconsole.log(User.assert({ name: "Ada" }))\n`
				)
				const second = (await ctx.rebuild()).outputFiles![0].text
				attest(run(second)).snap("{ name: 'Ada' }\n")
			} finally {
				await ctx.dispose()
			}
		})

		it("writes again as a rebuild's edit changes how the program fails", async () => {
			const files = writeFixture(
				{ "types.ts": types, "main.ts": callingFrom("./types.ts") },
				tempPath("prunedRebuiltFailure")
			)
			const main = join(files, "main.ts")
			const options = (): BuildOptions => ({
				entryPoints: [main],
				bundle: true,
				write: false,
				format: "esm",
				conditions,
				logLevel: "silent",
				plugins: [precompile.esbuild({ errors: "none", conditions })]
			})
			const ctx = await context(options())
			try {
				await ctx.rebuild()
				writeFileSync(main, assertingFrom("./types.ts"))
				const rebuilt = (await ctx.rebuild()).outputFiles![0].text
				attest(run(rebuilt)).snap("is invalid\n")
				attest(rebuilt).equals((await build(options())).outputFiles![0].text)
			} finally {
				await ctx.dispose()
			}
		})
	})

	describe("linking", () => {
		const units = {
			"~arktype/a": `import * as runtime from "arktype/runtime"

const aAllows = /* @__PURE__ */ runtime.props({ name: runtime.string })

export { aAllows }
`,
			"~arktype/create":
				"export const create = allows => data => allows(data)\n"
		}

		const main = `import { aAllows as $ark_aAllows } from "~arktype/a"
import { create as $ark_create } from "~arktype/create"

export const A = /* @__PURE__ */ $ark_create($ark_aAllows)
`

		// what a module creating `A` from its source links to
		const linkedMain = (code: string, modules: Record<string, string> = {}) =>
			linkBundle(
				{ "/main.ts": { source: "export const A = type({})", code } },
				{ ...units, ...modules }
			)!.sites["/main.ts"].code

		it("writes a checker read once where it's read", () => {
			attest(linkedMain(main)).snap(`
import { create as $ark_create } from "~arktype/create"
import * as $ark_runtime from "arktype/runtime"

export const A = /* @__PURE__ */ $ark_create(/* @__PURE__ */ $ark_runtime.props({ name: $ark_runtime.string }))
`)
		})

		it("keeps a checker read twice", () => {
			const code = `${main}export const B = /* @__PURE__ */ $ark_create($ark_aAllows)\n`
			attest(linkedMain(code)).equals(code)
		})

		it("keeps a checker a statement writes to", () => {
			attest(
				linkedMain(main, {
					"~arktype/a": units["~arktype/a"].replace(
						"export {",
						"aAllows.t = data => data\n\nexport {"
					)
				})
			).equals(main)
		})

		it("keeps a checker reading a global the reader declares", () => {
			const code = main.replace("export", "const String = 0\n\nexport")
			attest(
				linkedMain(code, {
					"~arktype/a": units["~arktype/a"].replace("runtime.string", "String")
				})
			).equals(code)
		})

		describe("a checker a site creates its validator from", () => {
			const b = `import * as runtime from "arktype/runtime"
import { aAllows } from "~arktype/a"

const bAllows = /* @__PURE__ */ runtime.props({ a: aAllows })

export { bAllows }
`
			const code = `${main}import { bAllows as $ark_bAllows } from "~arktype/b"

export const B = /* @__PURE__ */ $ark_create($ark_bAllows)
`
			const linkedWith = (
				code: string,
				exposesAllows: boolean,
				id = "/main.ts"
			) =>
				linkBundle(
					{ [id]: { source: "export const A = type({})", code } },
					{ ...units, "~arktype/b": b },
					{ exposesAllows }
				)!

			it("is declared as the validator where validators expose allows", () => {
				const linked = linkedWith(code, true)
				const [declared] = Object.entries(linked.modules).filter(
					([specifier]) => specifier.startsWith("~arktype/a-")
				)
				attest(normalized(`// ${declared[0]}\n${declared[1]}`))
					.snap(`// ~arktype/a-#0
import * as runtime from "arktype/runtime"
import { create } from "~arktype/create"

const aAllows = /* @__PURE__ */ create(/* @__PURE__ */ runtime.props({ name: runtime.string }))

export { aAllows }
`)
				attest(normalized(linked.sites["/main.ts"].code))
					.snap(`import { aAllows as $ark_aAllows } from "~arktype/a-#0"
import { create as $ark_create } from "~arktype/create"
import { aAllows as A } from "~arktype/a-#0"
import * as $ark_runtime from "arktype/runtime"

export { A }


export const B = /* @__PURE__ */ $ark_create(/* @__PURE__ */ $ark_runtime.props({ a: /* @__PURE__ */ $ark_runtime.allowsOf($ark_aAllows) }))
`)
			})

			it("counts where validators don't", () => {
				const linked = linkedWith(code, false)
				attest(linked.unexposed).equals(1)
				attest(normalized(linked.sites["/main.ts"].code))
					.snap(`import { aAllows as $ark_aAllows } from "~arktype/a"
import { create as $ark_create } from "~arktype/create"
import * as $ark_runtime from "arktype/runtime"

export const A = /* @__PURE__ */ $ark_create($ark_aAllows)


export const B = /* @__PURE__ */ $ark_create(/* @__PURE__ */ $ark_runtime.props({ a: $ark_aAllows }))
`)
			})

			it("keeps one two sites create validators from, each its own", () => {
				const twice = `${code}export const C = /* @__PURE__ */ $ark_create($ark_aAllows)\n`
				const linked = linkedWith(twice, true)
				attest(linked.unexposed).equals(0)
				attest(linked.modules["~arktype/a"]).equals(units["~arktype/a"])
			})

			it("stays the one a unit reads where a bundle is linked again, as its site names it", () => {
				// two sites create from b, so b stays a unit, reading the validator a is
				const twice = `${code}export const C = /* @__PURE__ */ $ark_create($ark_bAllows)\n`
				const linked = linkedWith(twice, true)
				const again = linkBundle(
					{
						"/main.ts": {
							source: "export const A = type({})",
							code: linked.sites["/main.ts"].code
						}
					},
					linked.modules,
					{ exposesAllows: true }
				)
				// the site's `export { $ark_aAllows as A }` reads it too, so no copy
				// of what creates it is written into b
				const modules = again?.modules ?? linked.modules
				const [, b] = Object.entries(modules).find(([specifier]) =>
					specifier.startsWith("~arktype/b")
				)!
				attest(b.match(/const bAllows = .*/)?.[0]).snap(
					"const bAllows = /* @__PURE__ */ runtime.props({ a: /* @__PURE__ */ runtime.allowsOf(aAllows) })"
				)
			})

			// as a handler reads the Type declared beside it
			const readHere = (reads: string, ahead = "") =>
				`${main.replace("export const A", `${ahead}const A`)}import { bAllows as $ark_bAllows } from "~arktype/b"

export const B = /* @__PURE__ */ $ark_create($ark_bAllows)
${reads}`

			it("is declared as the validator its site's own code reads, each read naming the unit", () => {
				const linked = linkedWith(
					readHere(
						`export const handlers = { A, run: data => A(data), all: [A.assert] }
export { A as Renamed, A }
`,
						"const later = () => A\n"
					),
					true
				)
				attest(
					Object.entries(linked.modules).find(([specifier]) =>
						specifier.startsWith("~arktype/a-")
					)?.[1]
				).snap(`import * as runtime from "arktype/runtime"
import { create } from "~arktype/create"

const aAllows = /* @__PURE__ */ create(/* @__PURE__ */ runtime.props({ name: runtime.string }))

export { aAllows }
`)
				attest(
					normalized(linked.sites["/main.ts"].code)
						.split("\n")
						.filter(line => line && !line.startsWith("import "))
				).snap([
					"const later = () => $ark_aAllows",
					"export const B = /* @__PURE__ */ $ark_create(/* @__PURE__ */ $ark_runtime.props({ a: /* @__PURE__ */ $ark_runtime.allowsOf($ark_aAllows) }))",
					"export const handlers = { A: $ark_aAllows, run: data => $ark_aAllows(data), all: [$ark_aAllows.assert] }",
					"export { $ark_aAllows as Renamed, $ark_aAllows as A }"
				])
			})

			it("stays a const its module reads as it loads ahead of declaring it, writes, or names in JSX", () => {
				const created = "const A = /* @__PURE__ */ $ark_create($ark_aAllows)"
				const kept = (code: string, id = "/main.ts") =>
					linkedWith(code, true, id).sites[id].code.includes(created)
				// which throws where it's a const, and wouldn't of an import
				attest(kept(readHere("", "console.log(A)\n"))).equals(true)
				attest(kept(readHere("", "(() => A)()\n"))).equals(true)
				attest(kept(readHere("", "class Early { static a = A }\n"))).equals(
					true
				)
				attest(kept(readHere("A = B\n"))).equals(true)
				attest(
					kept(readHere("export const view = <A />\n"), "/main.tsx")
				).equals(true)
				// as does one created each time a function runs
				attest(
					linkedWith(
						`${main.replace("export const A = /* @__PURE__ */ $ark_create($ark_aAllows)", "export const make = () => {\n\tconst A = /* @__PURE__ */ $ark_create($ark_aAllows)\n\treturn A\n}")}import { bAllows as $ark_bAllows } from "~arktype/b"

export const B = /* @__PURE__ */ $ark_create($ark_bAllows)
`,
						true
					).sites["/main.ts"].code.includes(created)
				).equals(true)
			})

			it("stays one object where a bundle is linked again and its site reads it once", () => {
				const once = `${main.replace("export const A", "const A")}export const registry = [A]\n`
				const linked = linkBundle(
					{ "/main.ts": { source: "const A = type({})", code: once } },
					units,
					{ isOneChunk: true }
				)!
				const site = linked.sites["/main.ts"].code
				attest(site.match(/export const registry = .*/)?.[0]).snap(
					"export const registry = [$ark_aAllows]"
				)
				const again = linkBundle(
					{ "/main.ts": { source: "const A = type({})", code: site } },
					linked.modules,
					{ isOneChunk: true }
				)
				// written where it's read, it would be created wherever that runs
				attest(again?.sites["/main.ts"].code ?? site).equals(site)
			})
		})

		it("declares a one-chunk bundle's units in one module, as its sites read them", () => {
			const linked = linkBundle(
				{
					"/main.ts": {
						source: "export const A = type({})",
						code: `import { aAllows as $ark_aAllows } from "~arktype/a"
import { create as $ark_create } from "~arktype/create"

export const A = /* @__PURE__ */ $ark_create($ark_aAllows)
`
					}
				},
				{
					...units,
					"~arktype/a": units["~arktype/a"].replace(
						"export {",
						"const a = [aAllows]\n\nexport { a, "
					)
				},
				{ isOneChunk: true }
			)!
			attest(
				normalized(
					Object.entries(linked.modules).map(
						([specifier, code]) => `// ${specifier}\n${code}`
					)
				)
			).snap([
				'// ~arktype/#0\nimport * as runtime from "arktype/runtime"\nconst create = allows => data => allows(data)\nconst aAllows = /* @__PURE__ */ create(/* @__PURE__ */ runtime.props({ name: runtime.string }))\nexport { aAllows, create }'
			])
			attest(normalized(linked.sites["/main.ts"].code))
				.snap(`import { aAllows as $ark_aAllows } from "~arktype/#0"
import { create as $ark_create } from "~arktype/#0"
import { aAllows as A } from "~arktype/#0"

export { A }
`)
		})

		describe("units many modules read, in a bundle of many chunks", () => {
			const reading = (name: string) =>
				`import { ${name}Allows as $ark_${name}Allows } from "~arktype/${name}"\n\nexport const ${name.toUpperCase()} = /* @__PURE__ */ $ark_create($ark_${name}Allows)\n`

			// each of count modules creating a validator from `a`, and each of
			// the first seven from the others
			const linked = (count: number, others: Record<string, string>) =>
				linkBundle(
					Object.fromEntries(
						Array.from({ length: count }, (_, i) => [
							`/m${i}.ts`,
							{
								source: "export const A = type({})",
								code: `${main}${
									i < 7 ?
										Object.keys(others)
											.map(specifier => reading(specifier.slice(9)))
											.join("")
									:	""
								}`
							}
						])
					),
					{ ...units, ...others },
					{ sharesUnits: true }
				)!

			const printed = (modules: Record<string, string>) =>
				normalized(
					Object.entries(modules).map(
						([specifier, code]) => `// ${specifier}\n${code}`
					)
				)

			const b = units["~arktype/a"].replace(/aAllows/g, "bAllows")

			it("are declared in one module, which each reads them from", () => {
				const { modules, sites } = linked(8, { "~arktype/b": b })
				// one seven modules read, the only unit they alone reach, is left
				attest(printed(modules)).snap([
					'// ~arktype/#0\nimport * as runtime from "arktype/runtime"\nconst aAllows = /* @__PURE__ */ runtime.props({ name: runtime.string })\nconst create = allows => data => allows(data)\nexport { aAllows, create }',
					'// ~arktype/b\nimport * as runtime from "arktype/runtime"\n\nconst bAllows = /* @__PURE__ */ runtime.props({ name: runtime.string })\n\nexport { bAllows }\n'
				])
				attest(normalized(sites["/m0.ts"].code))
					.snap(`import { aAllows as $ark_aAllows } from "~arktype/#0"
import { create as $ark_create } from "~arktype/#0"

export const A = /* @__PURE__ */ $ark_create($ark_aAllows)
import { bAllows as $ark_bAllows } from "~arktype/b"

export const B = /* @__PURE__ */ $ark_create($ark_bAllows)
`)
			})

			it("are declared with each unit the same sites reach, reading what more reach from its module", () => {
				const { modules } = linked(8, {
					"~arktype/b": b,
					"~arktype/c": `import * as runtime from "arktype/runtime"
import { aAllows } from "~arktype/a"

const cAllows = /* @__PURE__ */ runtime.props({ a: aAllows })

export { cAllows }
`,
					// one declaring a function, as a cell does its setter, stays apart
					"~arktype/d": `let d

function setD() {
	d = arguments[0]
}

const dAllows = data => d(data)

export { dAllows, setD }
`
				})
				attest(printed(modules)).snap([
					'// ~arktype/#0\nimport * as runtime from "arktype/runtime"\nconst aAllows = /* @__PURE__ */ runtime.props({ name: runtime.string })\nconst create = allows => data => allows(data)\nexport { aAllows, create }',
					'// ~arktype/#1\nimport * as runtime from "arktype/runtime"\nimport { aAllows as aAllows } from "~arktype/#0"\nconst bAllows = /* @__PURE__ */ runtime.props({ name: runtime.string })\nconst cAllows = /* @__PURE__ */ runtime.props({ a: aAllows })\nexport { bAllows, cAllows }',
					"// ~arktype/d\nlet d\n\nfunction setD() {\n\td = arguments[0]\n}\n\nconst dAllows = data => d(data)\n\nexport { dAllows, setD }\n"
				])
			})

			it("are written with what the sites reach alone, through whichever unit reads it", () => {
				const twice = (name: string) =>
					`import { ${name}Allows as $ark_${name}Allows } from "~arktype/${name}"\nexport const ${name.toUpperCase()} = /* @__PURE__ */ $ark_create($ark_${name}Allows)\nexport const ${name.toUpperCase()}2 = /* @__PURE__ */ $ark_create($ark_${name}Allows)\n`
				const { modules } = linkBundle(
					{
						"/main.ts": {
							source: "export const B = type({})",
							code: `import { create as $ark_create } from "~arktype/create"\n${twice("b")}${twice("d")}`
						}
					},
					{
						...units,
						// its node and the unit it holds are what a Type only called leaves unread
						"~arktype/b": `import * as runtime from "arktype/runtime"
import { aAllows } from "~arktype/a"

const bAllows = /* @__PURE__ */ runtime.props({ name: runtime.string })
const b = [bAllows]
const bNode = /* @__PURE__ */ runtime.freeze({ allows: b[0] })
const held = aAllows
const heldNode = /* @__PURE__ */ runtime.freeze({ allows: held })

export { bAllows, b, bNode, held, heldNode }
`,
						// not declarations alone, so kept whole, with what it imports
						"~arktype/d": `import { eAllows } from "~arktype/e"
let d

function setD() {
	d = arguments[0]
}

const dAllows = data => d(data) && eAllows(data)

export { dAllows, setD }
`,
						"~arktype/e": `import * as runtime from "arktype/runtime"

const eAllows = /* @__PURE__ */ runtime.props({ title: runtime.string })
const eNode = /* @__PURE__ */ runtime.freeze({ allows: eAllows })

export { eAllows, eNode }
`
					},
					{ sharesUnits: true }
				)!
				attest(printed(modules)).snap([
					'// ~arktype/#0-#1\nimport * as runtime from "arktype/runtime"\nconst create = allows => data => allows(data)\nconst bAllows = /* @__PURE__ */ runtime.props({ name: runtime.string })\nconst eAllows = /* @__PURE__ */ runtime.props({ title: runtime.string })\nexport { create, bAllows, eAllows }',
					'// ~arktype/d-#2\nimport { eAllows } from "~arktype/#0-#1"\nlet d\n\nfunction setD() {\n\td = arguments[0]\n}\n\nconst dAllows = data => d(data) && eAllows(data)\n\nexport { dAllows, setD }\n'
				])
			})

			it("declare a call two of them write once, unless a function reads a name in it", () => {
				const shape = `/* @__PURE__ */ runtime.props({ a: aAllows, name: runtime.string, title: runtime.string })`
				const unit = (name: string, allows: string) =>
					`import * as runtime from "arktype/runtime"
import { aAllows } from "~arktype/a"

const ${name}Allows = ${allows}

export { ${name}Allows }
`
				const { modules } = linked(8, {
					"~arktype/b": unit("b", `/* @__PURE__ */ runtime.optional(${shape})`),
					"~arktype/c": unit(
						"c",
						`/* @__PURE__ */ runtime.elementsOf(${shape})`
					),
					// called once `aAllows` may be another: left as written
					"~arktype/e": unit("e", `data => ${shape}(data)`)
				})
				attest(printed(modules)[1]).snap(`// ~arktype/#1
import * as runtime from "arktype/runtime"
import { aAllows as aAllows } from "~arktype/#0"
const #2 = /* @__PURE__ */ runtime.props({ a: aAllows, name: runtime.string, title: runtime.string })
const bAllows = /* @__PURE__ */ runtime.optional(#2)
const cAllows = /* @__PURE__ */ runtime.elementsOf(#2)
const eAllows = data => /* @__PURE__ */ runtime.props({ a: aAllows, name: runtime.string, title: runtime.string })(data)
export { bAllows, cAllows, eAllows }`)
			})
		})

		describe("a checker a program writes often", () => {
			const often =
				'/* @__PURE__ */ runtime.optional(/* @__PURE__ */ runtime.units(["first", "second"]))'
			const unitsWriting = (call: string, count: number) =>
				Object.fromEntries(
					Array.from({ length: count }, (_, i) => [
						`~arktype/k${i}`,
						`import * as runtime from "arktype/runtime"

const k${i}Allows = /* @__PURE__ */ runtime.props({ k${i}: ${call} })

export { k${i}Allows }
`
					])
				)
			const reading = (count: number) =>
				Array.from(
					{ length: count },
					(_, i) =>
						`import { k${i}Allows as $ark_k${i}Allows } from "~arktype/k${i}"\nexport const K${i} = /* @__PURE__ */ $ark_create($ark_k${i}Allows)\nexport const L${i} = /* @__PURE__ */ $ark_create($ark_k${i}Allows)\n`
				).join("")
			const shared = (call: string, count: number, isOneChunk = false) =>
				linkBundle(
					{
						"/main.ts": {
							source: "export const A = type({})",
							code: `import { create as $ark_create } from "~arktype/create"\n${reading(count)}`
						}
					},
					{ ...units, ...unitsWriting(call, count) },
					{ sharesChecks: true, isOneChunk }
				)!

			const moduleOf = (modules: Record<string, string>, name: string) =>
				Object.values(modules).find(code => code.includes(`const ${name} =`))!

			it("is made once, each reading that", () => {
				const { modules } = shared(often, 7)
				// its units are shared in turn, as long and as often written
				attest(
					Object.values(modules).filter(code =>
						code.includes("= /* @__PURE__ */ runtime.optional(")
					).length
				).equals(1)
				attest(
					Object.values(modules).filter(code =>
						code.includes(
							'= /* @__PURE__ */ runtime.units(["first", "second"])'
						)
					).length
				).equals(1)
				attest(
					moduleOf(modules, "k0Allows").includes("runtime.optional")
				).equals(false)
			})

			it("is written where it's written less than a shared one costs", () => {
				attest(
					moduleOf(shared(often, 6).modules, "k0Allows").includes(often)
				).equals(true)
				const short = "/* @__PURE__ */ runtime.units([1, 2])"
				attest(
					moduleOf(shared(short, 9).modules, "k0Allows").includes(short)
				).equals(true)
			})

			it("is written where it reads what's declared beside it", () => {
				const reads = `/* @__PURE__ */ runtime.optional(/* @__PURE__ */ runtime.props({ held, first: runtime.string, second: runtime.string }))`
				attest(
					moduleOf(shared(reads, 7).modules, "k0Allows").includes(reads)
				).equals(true)
			})

			it("leaves what a site creates its validator from, already linked", () => {
				const { sites } = linkBundle(
					{ "/main.ts": { source: "export const A = type({})", code: main } },
					units,
					{ sharesChecks: true, isOneChunk: true }
				)!
				attest(sites["/main.ts"].code.includes("$ark_create(")).equals(true)
			})
		})

		describe("creators alike but for what finds a root's issues", () => {
			const creator = (name: string, takes: string, found: string) =>
				`import * as runtime from "arktype/runtime"

const ${name} = (${takes}, meta = runtime.emptyMeta) => {
	const validator = (data, _, onFail) => allows(data) ? data : ${found}
	validator.assert = data => allows(data) ? data : ${found.replace("onFail", "runtime.throwOnDefault")}
	validator.meta = meta
	return validator
}

export { ${name} }
`
			const found = "runtime.foundErrors(allows, data, onFail)"
			const applied = "runtime.applyIssues(allows, data, onFail)"
			const traversed =
				"runtime.applyErrors(allows, data, runtime.runtimeConfig, onFail, runtime.Traversal)"
			const linkedWith = (
				creators: Record<string, string>,
				sharesCreators = true
			) =>
				linkBundle(
					{
						"/main.ts": {
							source: "export const A = type({})",
							code: `import { aAllows as $ark_aAllows } from "~arktype/a"
${Object.keys(creators)
	.map(
		specifier =>
			`import { ${specifier.slice(9)} as $ark_${specifier.slice(9)} } from "${specifier}"\n`
	)
	.join("")}${Object.keys(creators)
								.map(
									(specifier, i) =>
										`export const A${i} = /* @__PURE__ */ $ark_${specifier.slice(9)}($ark_aAllows)\nexport const B${i} = /* @__PURE__ */ $ark_${specifier.slice(9)}($ark_aAllows)\n`
								)
								.join("")}`
						}
					},
					{ ...units, ...creators },
					{ sharesCreators }
				)
			const declarationsIn = (modules: Record<string, string>) =>
				Object.values(modules)
					.flatMap(code => code.match(/^const create\w+ = .*$/gm) ?? [])
					.sort()

			it("are written once, each other passing the first what it finds them with", () => {
				const { modules } = linkedWith({
					"~arktype/createFound": creator("createFound", "allows", found),
					"~arktype/createApplied": creator("createApplied", "allows", applied),
					"~arktype/createListed": creator("createListed", "[allows]", applied),
					"~arktype/createTraversed": creator(
						"createTraversed",
						"allows",
						traversed
					)
				})!
				attest(declarationsIn(modules)).snap([
					"const createApplied = (allows, meta = runtime.emptyMeta, found = runtime.applyIssues) => {",
					"const createFound = (allows, meta = runtime.emptyMeta) => createApplied(allows, meta, runtime.foundErrors)",
					"const createListed = ([allows], meta = runtime.emptyMeta) => createApplied(allows, meta, runtime.applyIssues)",
					"const createTraversed = (allows, meta = runtime.emptyMeta) => createApplied(allows, meta, (apply, data, onFail) => runtime.applyErrors(apply, data, runtime.runtimeConfig, onFail, runtime.Traversal))"
				])
				// each call of what found them, its assert's too, is the one passed
				const first = Object.values(modules).find(code =>
					code.includes("const createApplied = ")
				)!
				attest(first.match(/\bfound\(allows, data, [\w.]+\)/g)).snap([
					"found(allows, data, onFail)",
					"found(allows, data, runtime.throwOnDefault)"
				])
				attest(/runtime\.applyIssues\(/.test(first)).equals(false)
			})

			it("are left where they differ otherwise, or the build isn't one of checkers", () => {
				const creators = {
					"~arktype/createFound": creator("createFound", "allows", found),
					"~arktype/createApplied": creator("createApplied", "allows", applied)
				}
				const written = [
					"const createApplied = (allows, meta = runtime.emptyMeta) => {",
					"const createFound = (allows, meta = runtime.emptyMeta) => {"
				]
				attest(declarationsIn(linkedWith(creators, false)!.modules)).equals(
					written
				)
				// one taking its root's Apply too finds its issues with that
				const unlike = {
					...creators,
					"~arktype/createApplied": creator(
						"createApplied",
						"allows, apply",
						"runtime.applyIssues(apply, data, onFail)"
					)
				}
				attest(declarationsIn(linkedWith(unlike)!.modules)).equals([
					"const createApplied = (allows, apply, meta = runtime.emptyMeta) => {",
					written[1]
				])
				// and one alone is written as it was
				attest(
					declarationsIn(
						linkedWith({
							"~arktype/createFound": creators["~arktype/createFound"]
						})!.modules
					)
				).equals([written[1]])
			})
		})

		it("renames a module it writes into, which another may read unlinked", () => {
			const b = `import * as runtime from "arktype/runtime"
import { aAllows } from "~arktype/a"

const bAllows = /* @__PURE__ */ runtime.props({ a: aAllows })

export { bAllows }
`
			const linked = linkBundle(
				{
					"/main.ts": {
						source: "export const B = type({})",
						code: `import { bAllows as $ark_bAllows } from "~arktype/b"
import { create as $ark_create } from "~arktype/create"

export const B = /* @__PURE__ */ $ark_create($ark_bAllows)
export const C = /* @__PURE__ */ $ark_create($ark_bAllows)
`
					}
				},
				{ ...units, "~arktype/b": b }
			)!
			attest(
				normalized(
					Object.entries(linked.modules).map(
						([specifier, code]) => `// ${specifier}\n${code}`
					)
				)
			).snap([
				'// ~arktype/a\nimport * as runtime from "arktype/runtime"\n\nconst aAllows = /* @__PURE__ */ runtime.props({ name: runtime.string })\n\nexport { aAllows }\n',
				"// ~arktype/create\nexport const create = allows => data => allows(data)\n",
				'// ~arktype/b-#0\nimport * as runtime from "arktype/runtime"\n\n\nconst bAllows = /* @__PURE__ */ runtime.props({ a: /* @__PURE__ */ runtime.props({ name: runtime.string }) })\n\nexport { bAllows }\n'
			])
			attest(normalized(linked.sites["/main.ts"].code))
				.snap(`import { bAllows as $ark_bAllows } from "~arktype/b-#0"
import { create as $ark_create } from "~arktype/create"

export const B = /* @__PURE__ */ $ark_create($ark_bAllows)
export const C = /* @__PURE__ */ $ark_create($ark_bAllows)
`)
		})

		it("shares what a program of many chunks writes often before writing a unit into the site reading it once", async () => {
			// one hundred thirty pages, each loaded by import() as a chunk of its own,
			// of a Type of eight non-empty strings and one optional: past the 256
			// modules a build weighs compiled code below, so written as Direct checkers.
			// At twenty-four and forty-eight, compiled gzipped smaller, chunk by chunk
			const files: Record<string, string> = { "/main.ts": "" }
			for (let i = 0; i < 130; i++) {
				const keys = Array.from(
					{ length: 8 },
					(_, k) => `k${i}_${k}: "string > 0"`
				)
				files["/main.ts"] +=
					`import("./p${i}.ts").then(m => m.P${i}["~standard"].validate({}))\n`
				files[`/p${i}.ts`] =
					`import { type } from "arktype"\n\nexport const P${i} = type({ ${keys.join(", ")}, note: "string | undefined" })\n`
			}
			attest(
				await writtenFrom(files, "/p0.ts", {
					optimize: "size",
					lazy: false,
					members: {
						expression: false,
						description: false,
						json: false,
						toJSON: false,
						toJsonSchema: false,
						"~standard.jsonSchema": false,
						assert: false,
						methods: false,
						withContext: false
					}
				})
			).snap([
				'import "arktype"\nimport { #0 as $ark_#0 } from "~arktype/#1-#2"\n\nimport { #3Allows as $ark_#3Allows } from "~arktype/#4-#5"\nimport * as $ark_runtime from "arktype/runtime"\nimport { #6Allows as $ark_#6Allows } from "~arktype/#4-#5"\n\nexport const P0 = /* @__PURE__ */ $ark_#0(function _$d(d) { let _$r; return d != null && (_$r = d.k0_0, d instanceof Object || Object(d) === d) ? $ark_#3Allows(_$r) && $ark_#3Allows(d.k0_1) && $ark_#3Allows(d.k0_2) && $ark_#3Allows(d.k0_3) && $ark_#3Allows(d.k0_4) && $ark_#3Allows(d.k0_5) && $ark_#3Allows(d.k0_6) && $ark_#3Allows(d.k0_7) && $ark_runtime.dHas(d, "note", $ark_#6Allows, $ark_#6Allows) : $ark_runtime.dF(d, _$d) })\n',
				'// ~arktype/#1-#2\nimport { precompiledForArktype_$version as precompiledForArktype_$version } from "arktype/runtime"\nimport { #0 as #0 } from "~arktype/#4-#5"\n() => precompiledForArktype_$version;\nexport { #0 }',
				'// ~arktype/#4-#5\nimport * as runtime from "arktype/runtime"\nconst #0 = (allows, meta = runtime.unfrozenMeta) => {\n\tconst validator = (data, pipedFromCtx, onFail) => allows(data) ? data : runtime.dErrors(allows, data, (pipedFromCtx ? errors => pipedFromCtx.piped(errors) : onFail))\n\tvalidator.meta = meta\n\tvalidator.allows = allows\n\tvalidator["~standard"] = {\n\t\tvendor: "arktype",\n\t\tversion: 1,\n\t\tvalidate: (input, options) => runtime.standardValidated(validator, input, options)\n\t}\n\treturn validator\n}\nconst #3Allows = /* @__PURE__ */ runtime.dSR(void 0, 1)\nconst #6Allows = /* @__PURE__ */ runtime.dDom({ string: 1, undefined: 1 })\nexport { #0, #3Allows, #6Allows }'
			])
		})

		it("specializes failsIn in one-chunk size builds (inlines <= 3 or loops, dispatches hotter targets via _$fk[0..])", () => {
			const makeOne = (
				calls: string
			) => `import * as runtime from "arktype/runtime"

const isStr = data => typeof data === "string"
const isNum = data => typeof data === "number"

const check = (data, ctx) => ${calls}

export { isStr, isNum, check }
`
			const inlined = linkBundle(
				{
					"/main.ts": {
						source: "export {}",
						code: `import { check, isStr } from "~arktype/a"
import * as runtime from "arktype/runtime"

export const top = (data, ctx) => !runtime.failsIn(ctx, isStr, data, "kebab-key", "a string") && check(data, ctx)
`
					}
				},
				{
					"~arktype/a": makeOne(
						`!runtime.failsIn(ctx, isStr, data, "name", "a string") && runtime.failsIn(ctx, isNum, data, "bad", "a number")`
					)
				},
				{ isOneChunk: true }
			)!
			const inlinedOne = Object.values(inlined.modules)[0]
			attest(inlinedOne.includes("_$fk")).equals(false)
			attest(inlinedOne.includes("failsIn")).equals(false)
			attest(
				inlinedOne.includes(
					'ctx?._e ? !ctx._k(isStr, data, "name", "a string") : isStr(data.name)'
				)
			).equals(true)
			attest(
				inlinedOne.includes(
					'ctx?._e ? ctx._k(isNum, data, "bad", "a number") : !isNum(data.bad)'
				)
			).equals(true)
			attest(
				inlined.sites["/main.ts"].code.includes('data["kebab-key"]')
			).equals(true)

			const dispatched = linkBundle(
				{
					"/main.ts": {
						source: "export {}",
						code: `import { check, isStr } from "~arktype/a"
import * as runtime from "arktype/runtime"

export const top = (data, ctx) => !runtime.failsIn(ctx, isStr, data, "d", "a string") && check(data, ctx)
`
					}
				},
				{
					"~arktype/a": makeOne(
						`!runtime.failsIn(ctx, isNum, data, "a", "a number") && !runtime.failsIn(ctx, isStr, data, "b", "a string") && !runtime.failsIn(ctx, isStr, data, "c", "a string") && (() => { for (let i = 0; i < 1; i++) if (runtime.failsIn(ctx, isNum, data, i)) return false; return true })()`
					)
				},
				{ isOneChunk: true }
			)!
			const dispatchedOne = Object.values(dispatched.modules)[0]
			attest(
				dispatchedOne.includes(
					"const _$fk = [isStr, isNum].map(fn => (ctx, data, key, ...missing) => ctx?._e ? !ctx._k(fn, data, key, ...missing) : fn(data[key]))"
				)
			).equals(true)
			attest(
				dispatchedOne.includes('_$fk[0](ctx, data, "b", "a string")')
			).equals(true)
			attest(
				dispatchedOne.includes('_$fk[1](ctx, data, "a", "a number")')
			).equals(true)
			attest(
				dispatchedOne.includes(
					"ctx?._e ? ctx._k(isNum, data, i) : !isNum(data[i])"
				)
			).equals(true)
			attest(
				dispatched.sites["/main.ts"].code.includes("_$fk[0](ctx, data,")
			).equals(true)

			// A parenthesized final argument (a record's computed key)
			// must keep its closing paren in the rewritten call (#1860).
			const parenthesizedKey = linkBundle(
				{
					"/main.ts": {
						source: "export {}",
						code: `import { check } from "~arktype/a"

export const top = (data, ctx, k, isArray) => check(data, ctx, k, isArray)
`
					}
				},
				{
					"~arktype/a": `import * as runtime from "arktype/runtime"

const isStr = data => typeof data === "string"

const check = (data, ctx, k, isArray) => !runtime.failsIn(ctx, isStr, data, (isArray ? Number(k) : k))

export { isStr, check }
`
				},
				{ isOneChunk: true }
			)!
			const parenthesizedOne = Object.values(parenthesizedKey.modules)[0]
			attest(
				parenthesizedOne.includes(
					"ctx?._e ? !ctx._k(isStr, data, isArray ? Number(k) : k) : isStr(data[isArray ? Number(k) : k])"
				)
			).equals(true)
		})

		it("asks an object for its first dispatched key ahead of its dispatched calls", () => {
			const linked = linkBundle(
				{
					"/main.ts": {
						source: "export {}",
						code: `import { object, branch, discriminated } from "~arktype/a"\n\nexport const all = [object, branch, discriminated]\n`
					}
				},
				{
					"~arktype/a": `import * as runtime from "arktype/runtime"

const isStr = data => typeof data === "string"
const isNum = data => typeof data === "number"

// returns unless data is an object, then reads its keys only by dispatched calls
const object = (data, ctx) => {
	if (!(Object(data) === data)) {
		return false
	}
	return !runtime.failsIn(ctx, isStr, data, "a", "a string") && !runtime.failsIn(ctx, isNum, data, "b", "a number")
}

// a union's branch, whose caller checked data is an object
const branch = (data, ctx) => !runtime.failsIn(ctx, isStr, data, "c", "a string") && !runtime.failsIn(ctx, isNum, data, "d", "a number")

// reads data.kind itself before its first dispatched call
const discriminated = (data, ctx) => {
	if (!(Object(data) === data)) {
		return false
	}
	return data.kind === "x" && !runtime.failsIn(ctx, isStr, data, "e", "a string") && !runtime.failsIn(ctx, isNum, data, "f", "a number")
}

export { object, branch, discriminated }
`
				},
				{ isOneChunk: true }
			)!
			attest(Object.values(linked.modules)[0])
				.snap(`import * as runtime from "arktype/runtime"
const branch = (data, ctx) => _$fk[0](ctx, data, "c", "a string") && _$fk[1](ctx, data, "d", "a number")
const object = (data, ctx) => {
	if (!(Object(data) === data)) {
		return false
	}
	return ("a" in data, _$fk[0](ctx, data, "a", "a string")) && _$fk[1](ctx, data, "b", "a number")
}
const discriminated = (data, ctx) => {
	if (!(Object(data) === data)) {
		return false
	}
	return data.kind === "x" && _$fk[0](ctx, data, "e", "a string") && _$fk[1](ctx, data, "f", "a number")
}
const isNum = data => typeof data === "number"
const isStr = data => typeof data === "string"
const _$fk = [isStr, isNum].map(fn => (ctx, data, key, ...missing) => ctx?._e ? !ctx._k(fn, data, key, ...missing) : fn(data[key]))
export { object, branch, discriminated }`)
		})

		it("shares unreadErrors plain and transform creators alike", () => {
			const creatorSrc = (name: string, takes: string, valid: string) =>
				`import * as runtime from "arktype/runtime"

const ${name} = (${takes}, meta = runtime.unfrozenMeta) => {
	const validator = (data, pipedFromCtx, onFail) => allows(data) ? ${valid} : runtime.unreadErrors(allows, data, (pipedFromCtx ? errors => pipedFromCtx.piped(errors) : onFail))
	validator.meta = meta
	return validator
}

export { ${name} }
`
			const linked = linkBundle(
				{
					"/main.ts": {
						source: "export {}",
						code: `import { aAllows } from "~arktype/a"
import { createPlain } from "~arktype/createPlain"
import { createTransform } from "~arktype/createTransform"
export const A = /* @__PURE__ */ createPlain(aAllows)
export const B = /* @__PURE__ */ createTransform(aAllows, d => d)
`
					}
				},
				{
					...units,
					"~arktype/createPlain": creatorSrc("createPlain", "allows", "data"),
					"~arktype/createTransform": creatorSrc(
						"createTransform",
						"allows, transform",
						"transform(data)"
					)
				},
				{ sharesCreators: true }
			)!
			const joined = Object.values(linked.modules).join("\n")
			attest(joined.includes("(transform ? transform(data) : data)")).equals(
				true
			)
			attest(
				joined.includes(
					"const createTransform = (allows, transform, meta) => createPlain(allows, meta, transform)"
				)
			).equals(true)
		})

		it("shares Direct creators failing with a name, one returning data and one its transform", () => {
			const creatorSrc = (name: string, valid: string) =>
				`import * as runtime from "arktype/runtime"

const ${name} = (allows) => {
	const validator = (data, _, onFail) => allows(data) ? ${valid} : runtime.dErrors(allows, data, onFail)
	validator._ = allows
	return validator
}

export { ${name} }
`
			const sites = {
				"/main.ts": {
					source: "export {}",
					code: `import { aAllows } from "~arktype/a"
import { createPlain } from "~arktype/createPlain"
import { createMorphed } from "~arktype/createMorphed"
export const A = /* @__PURE__ */ createPlain(aAllows)
export const B = /* @__PURE__ */ createMorphed(aAllows)
`
				}
			}
			const creators = {
				...units,
				"~arktype/createPlain": creatorSrc("createPlain", "data"),
				"~arktype/createMorphed": creatorSrc("createMorphed", "allows.t(data)")
			}
			const linked = linkBundle(sites, creators, { sharesCreators: true })!
			const joined = Object.values(linked.modules).join("\n")
			attest(joined.match(/^const create\w+ = .*$/gm)?.sort()).snap([
				"const createMorphed = (allows) => {",
				"const createPlain = createMorphed"
			])
			attest(
				joined.includes(
					"allows(data) ? t ? t(data) : data : runtime.dErrors(allows, data, onFail)"
				)
			).equals(true)
			const one = Object.values(
				linkBundle(sites, creators, { sharesCreators: true, isOneChunk: true })!
					.modules
			).join("\n")
			attest(one.match(/^const create\w+ = .*$/gm)).snap([
				"const createMorphed = (allows) => {"
			])
			attest(one.includes("createMorphed as createPlain")).equals(true)
		})
	})

	describe("vite", () => {
		const conditions = ["ark-ts"]

		const root = writeFixture(
			{
				"types.ts": types,
				"main.ts": `import { type } from "arktype"
import { User } from "./types.ts"

const out = User({ name: 5 })
console.log(out instanceof type.errors ? out.summary : out)
`,
				"index.html": `<!doctype html>
<script type="module" src="/main.ts"></script>
`
			},
			tempPath("prunedVite")
		)

		// Vite reads its mode from NODE_ENV
		const bundle = async (
			opts: PrecompileUnpluginOptions = {},
			{
				plugins = [],
				following = [],
				lib = true,
				onwarn,
				define,
				at = root
			}: {
				at?: string
				plugins?: VitePlugin[]
				following?: VitePlugin[]
				lib?: boolean
				onwarn?: (warning: { message: string; plugin?: string }) => void
				define?: Record<string, unknown>
			} = {}
		) => {
			const { NODE_ENV } = process.env
			process.env.NODE_ENV = "production"
			try {
				const config: InlineConfig = {
					root: at,
					configFile: false,
					logLevel: "silent",
					...(define && { define }),
					plugins: [
						...plugins,
						precompile.vite({ conditions, ...opts }),
						...following
					],
					resolve: { conditions: [...conditions, ...defaultClientConditions] },
					build: {
						write: false,
						minify: true,
						...(lib && { lib: { entry: "main.ts", formats: ["es"] } }),
						...(onwarn && { rollupOptions: { onwarn } })
					}
				}
				const result = (await viteBuild(config)) as
					| Rolldown.RolldownOutput
					| Rolldown.RolldownOutput[]
				const [{ output }] = Array.isArray(result) ? result : [result]
				return output.find(chunk => chunk.type === "chunk")!.code
			} finally {
				if (NODE_ENV === undefined) delete process.env.NODE_ENV
				else process.env.NODE_ENV = NODE_ENV
			}
		}

		describe("a define writing code no module's text holds", () => {
			const warned = (warnings: string[]) => (warning: { message: string }) => {
				warnings.push(warning.message)
			}

			it("builds whole where one names a binding", async () => {
				const warnings: string[] = []
				const js = await bundle(
					{},
					{ define: { UNUSED: "local.expression" }, onwarn: warned(warnings) }
				)
				attest(
					warnings.some(warning =>
						warning.includes("define names local in local.expression")
					)
				).equals(true)
				attest(js.includes("~standard")).equals(true)
			})

			it("prunes where each names a literal, a global or plain data", async () => {
				const warnings: string[] = []
				const js = await bundle(
					{},
					{
						define: {
							LITERAL: `"literal"`,
							GLOBAL: "globalThis",
							DATA: { text: "two words" },
							COUNT: 1
						},
						onwarn: warned(warnings)
					}
				)
				attest(warnings.filter(warning => warning.includes("prune"))).equals([])
				attest(js.includes("~standard")).equals(false)
			})
		})

		it("leaves out of a production build what no read needs", async () => {
			const pruned = await bundle()
			const whole = await bundle({ prune: false })
			attest(run(pruned)).snap("name must be a string\n")
			attest(run(whole)).equals(run(pruned))
			attest(whole.includes("~standard")).equals(true)
			attest(pruned.includes("~standard")).equals(false)
			// nor what reads an index, which no validator's issues hold
			attest(whole.includes("`[${")).equals(true)
			attest(pruned.includes("`[${")).equals(false)
		})

		it("builds a barrel re-exporting what arktype/runtime lacks for sites to read", async () => {
			const barrel = writeFixture(
				{ ...arkBarrel(".ts"), "index.html": "" },
				tempPath("prunedViteBarrel")
			)
			attest(run(await bundle({}, { at: barrel }))).equals(
				"name must be a string x\n"
			)
		})

		it("leaves out what no read needs where a module accepts hot updates", async () => {
			const main = join(root, "main.ts")
			const source = readFileSync(main, "utf8")
			writeFileSync(
				main,
				`${source}\nif (import.meta.hot) import.meta.hot.accept()\n`
			)
			try {
				const pruned = await bundle()
				attest(run(pruned)).snap("name must be a string\n")
				attest(pruned.includes("~standard")).equals(false)
			} finally {
				writeFileSync(main, source)
			}
		})

		it("warns where a module reads import.meta.glob", async () => {
			const main = join(root, "main.ts")
			const source = readFileSync(main, "utf8")
			writeFileSync(main, `${source}import.meta.glob("./*.ts")\n`)
			const warnings: string[] = []
			try {
				// Rolldown also warns where plugins take most of a build's time
				await bundle(
					{},
					{
						onwarn: warning => {
							if (warning.plugin === "arktype") warnings.push(warning.message)
						}
					}
				)
				attest(warnings).snap([
					"prune: off, because main.ts:6:1 reads import.meta.glob, which may load modules it can't name, so the build keeps every member of its validators. Set prune: false to build them whole without this warning."
				])
				warnings.length = 0
				// which builds it as it was built
				const whole = await bundle(
					{ prune: false },
					{
						onwarn: warning => {
							if (warning.plugin === "arktype") warnings.push(warning.message)
						}
					}
				)
				attest(warnings).equals([])
				attest(whole).equals(await bundle())
			} finally {
				writeFileSync(main, source)
			}
		})

		it("leaves out what no read needs where a module imports a file as a string", async () => {
			const main = join(root, "main.ts")
			const source = readFileSync(main, "utf8")
			writeFileSync(join(root, "notes.md"), "# notes\n")
			writeFileSync(
				main,
				`${source}\nimport notes from "./notes.md?raw"\nconsole.log(notes)\n`
			)
			try {
				const pruned = await bundle()
				attest(run(pruned)).snap("name must be a string\n# notes\n\n")
				attest(pruned.includes("~standard")).equals(false)
			} finally {
				writeFileSync(main, source)
			}
		})

		it("leaves out what no read needs where a module only stripped code imports is refused", async () => {
			const main = join(root, "main.ts")
			const source = readFileSync(main, "utf8")
			const files = {
				"route.ts": `import { session } from "./context.ts"\nexport const loader = () => session\nexport const view = "view"\n`,
				"context.ts": `import { db } from "./db.server.ts"\nexport const session = db\n`,
				"db.server.ts": `export const db = "db"\n`
			}
			for (const [name, text] of Object.entries(files))
				writeFileSync(join(root, name), text)
			writeFileSync(
				main,
				`${source}\nimport { view } from "./route.ts"\nconsole.log(view)\n`
			)
			// as React Router refuses a .server module in the client build, and
			// removes a route's loader after arktype's plugin reads it
			const refusing: VitePlugin = {
				name: "refusing",
				enforce: "pre",
				resolveId: id => {
					if (id.endsWith(".server.ts")) throw new Error(`refused ${id}`)
				}
			}
			const stripping: VitePlugin = {
				name: "stripping",
				transform: (code, id) =>
					id.endsWith("route.ts") ?
						code.replace(/^.*(?:context|loader).*$/gm, "")
					:	undefined
			}
			const warnings: string[] = []
			try {
				const pruned = await bundle(
					{},
					{
						plugins: [refusing, stripping],
						onwarn: warning => {
							if (warning.plugin === "arktype") warnings.push(warning.message)
						}
					}
				)
				attest(run(pruned)).snap("name must be a string\nview\n")
				attest(pruned.includes("~standard")).equals(false)
				attest(warnings).equals([])
			} finally {
				writeFileSync(main, source)
				for (const name in files) rmSync(join(root, name))
			}
		})

		it("reads a page's module scripts", async () => {
			const pruned = await bundle({}, { lib: false })
			attest(pruned.includes("~standard")).equals(false)
			attest(
				(await bundle({ prune: false }, { lib: false })).includes("~standard")
			).equals(true)
		})

		it("keeps a page with an inline module script whole", async () => {
			const page = join(root, "index.html")
			const html = readFileSync(page, "utf8")
			writeFileSync(
				page,
				`${html}<script type="module">console.log(1)</script>\n`
			)
			try {
				attest(await bundle({}, { lib: false })).equals(
					await bundle({ prune: false }, { lib: false })
				)
			} finally {
				writeFileSync(page, html)
			}
		})

		// main.ts importing `imports` too, beside a component and a dependency
		// importing `dependency`
		const importing = async <t>(
			imports: string,
			run: () => Promise<t>,
			dependency = "../../config.ts"
		) => {
			const main = join(root, "main.ts")
			const source = readFileSync(main, "utf8")
			writeFileSync(join(root, "Form.svelte"), "<script>\n</script>\n")
			writeFileSync(join(root, "config.ts"), "export const debug = false\n")
			writeFileSync(main, `${imports}\n${source}`)
			writeFixture(
				{
					"package.json": "{}",
					"index.js": `import ${JSON.stringify(dependency)}\n`
				},
				join(root, "node_modules", "fw")
			)
			try {
				return await run()
			} finally {
				writeFileSync(main, source)
			}
		}

		// compiles a component and writes a virtual module, each reading
		// `read`, as Svelte's plugin and SvelteKit's do
		const framework = (read: string): VitePlugin => {
			const code = `import { User } from ${JSON.stringify(join(root, "types.ts"))}\nexport default ${read}\n`
			return {
				name: "framework",
				enforce: "pre",
				resolveId: id => (id === "$app/routes" ? "\0app/routes" : undefined),
				load: id => (id === "\0app/routes" ? code : undefined),
				transform: (_, id) => (id.endsWith(".svelte") ? code : undefined)
			}
		}

		it("reads a module another plugin compiles, like a Svelte component, or writes", async () => {
			for (const specifier of ["./Form.svelte", "$app/routes"]) {
				const pruned = await importing(
					`import read from "${specifier}"\nconsole.log(read)`,
					() =>
						bundle(
							{},
							{ plugins: [framework('User.assert({ name: "Ada" }).name')] }
						)
				)
				attest(run(pruned)).snap("Ada\nname must be a string\n")
				attest(pruned.includes("~standard")).equals(false)
			}
		})

		it("reads a component's script a plugin serves as a .ts module with no file, as Vue's does", async () => {
			const script = `import { User } from ${JSON.stringify(join(root, "types.ts"))}\nexport default User.assert({ name: "Ada" }).name\n`
			const vue: VitePlugin = {
				name: "vue",
				enforce: "pre",
				resolveId: id =>
					id.endsWith(".vue?vue&type=script&setup=true&lang.ts") ? id : (
						undefined
					),
				load: id =>
					id.endsWith(".vue?vue&type=script&setup=true&lang.ts") ? script : (
						undefined
					),
				transform: (_, id) =>
					id.endsWith(".vue") ?
						`import script from ${JSON.stringify(`${id}?vue&type=script&setup=true&lang.ts`)}\nexport default script\n`
					:	undefined
			}
			writeFileSync(
				join(root, "App.vue"),
				'<script setup lang="ts"></script>\n'
			)
			const pruned = await importing(
				'import read from "./App.vue"\nconsole.log(read)',
				() => bundle({}, { plugins: [vue] })
			)
			attest(run(pruned)).snap("Ada\nname must be a string\n")
			attest(pruned.includes("~standard")).equals(false)
		})

		it("reads a virtual module written as a script, like Nuxt's", async () => {
			// as Nuxt resolves virtual:nuxt:...paths.mjs, an id the plugin
			// transforms, with no file to read it from
			const nuxt: VitePlugin = {
				name: "nuxt",
				enforce: "pre",
				resolveId: id => (id === "virtual:nuxt:paths.mjs" ? id : undefined),
				load: id =>
					id === "virtual:nuxt:paths.mjs" ?
						`import { User } from ${JSON.stringify(join(root, "types.ts"))}\nexport default User.assert({ name: "Ada" }).name\n`
					:	undefined
			}
			const warnings: string[] = []
			const pruned = await importing(
				'import read from "virtual:nuxt:paths.mjs"\nconsole.log(read)',
				() =>
					bundle(
						{},
						{
							plugins: [nuxt],
							onwarn: warning => {
								if (warning.plugin === "arktype") warnings.push(warning.message)
							}
						}
					)
			)
			attest(run(pruned)).snap("Ada\nname must be a string\n")
			attest(pruned.includes("~standard")).equals(false)
			attest(warnings).equals([])
		})

		it("leaves out what no read needs where a dependency imports a module holding no validator", async () => {
			const pruned = await importing(
				'import "fw"\nimport { debug } from "./config.ts"\nconsole.log(debug)',
				() => bundle()
			)
			attest(run(pruned)).snap("false\nname must be a string\n")
			attest(pruned.includes("~standard")).equals(false)
		})

		it("reads the program a dependency imports, as Nuxt's runtime imports its pages", async () => {
			writeFileSync(
				join(root, "page.ts"),
				'import { User } from "./types.ts"\nconsole.log(User.assert({ name: "Ada" }).name)\n'
			)
			const pruned = await importing(
				'import "fw"',
				() => bundle(),
				"../../page.ts"
			)
			attest(run(pruned)).snap("Ada\nname must be a string\n")
			attest(pruned.includes("~standard")).equals(false)
		})

		it("fails a bundle where a plugin following it adds an import to a dependency", async () => {
			const adding: VitePlugin = {
				name: "adding",
				transform: (code, id) =>
					id.endsWith("/fw/index.js") ?
						`import "../../types.ts"\n${code}`
					:	undefined
			}
			const message = await importing('import "fw"', () =>
				bundle({}, { following: [adding] }).then(
					() => "",
					(e: Error) => stripVTControlCharacters(e.message)
				)
			)
			const expected = writeUnseenMessage(
				"the bundle it built reads more than the modules it read: types.ts exports User, which a dependency may read. Another plugin wrote or rewrote a module after it read it",
				"List precompile.vite() right after your framework's plugin and ahead of react(), a Babel plugin or another that rewrites modules, or set prune: false to build them whole"
			)
			attest(message.slice(-expected.length)).equals(expected)
		})

		it("builds a stylesheet another plugin emits as an entry, as Nuxt's server build does", async () => {
			writeFileSync(join(root, "theme.css"), "p { color: goldenrod }\n")
			const emitting: VitePlugin = {
				name: "emitting",
				buildStart() {
					this.emitFile({ type: "chunk", id: join(root, "theme.css?inline") })
				}
			}
			const pruned = await bundle({}, { plugins: [emitting] })
			attest(run(pruned)).snap("name must be a string\n")
			attest(pruned.includes("~standard")).equals(false)
		})

		it("resolves each import as a require, which Rollup's CommonJS plugin answers without loading it", async () => {
			// resolves an alias, as Nuxt's ~/ is
			const aliasing: VitePlugin = {
				name: "aliasing",
				enforce: "pre",
				resolveId: specifier =>
					specifier.startsWith("~/") ?
						join(root, specifier.slice(2))
					:	undefined
			}
			// loads the module of the program an import resolves to, as
			// @rollup/plugin-commonjs does a .js file to tell whether it's
			// CommonJS, which waits on arktype's transform
			const loading: VitePlugin = {
				name: "loading",
				enforce: "pre",
				async resolveId(specifier, importer, options) {
					const custom = options.custom as
						| { "node-resolve"?: { isRequire?: boolean } }
						| undefined
					if (!importer || custom?.["node-resolve"]?.isRequire) return
					const resolved = await this.resolve(specifier, importer, {
						...options,
						skipSelf: true
					})
					if (resolved?.id.startsWith(root)) await this.load(resolved)
					return resolved
				}
			}
			// removed after, as tsc can't resolve its alias
			const aliased = join(root, "aliased.ts")
			writeFileSync(
				aliased,
				'import { User } from "~/types.ts"\nexport const name = User.assert({ name: "Ada" }).name\n'
			)
			try {
				const pruned = await importing(
					'import { name } from "~/aliased.ts"\nconsole.log(name)',
					() => bundle({}, { plugins: [aliasing, loading] })
				)
				attest(run(pruned)).snap("Ada\nname must be a string\n")
				attest(pruned.includes("~standard")).equals(false)
			} finally {
				rmSync(aliased)
			}
		})

		it("fails a bundle where a plugin ahead of it adds a read of a member it left out", async () => {
			const asserting: VitePlugin = {
				name: "asserting",
				enforce: "pre",
				transform: (code, id) =>
					id.endsWith("/main.ts") ?
						code.replace("User({ name: 5 })", "User.assert({ name: 5 })")
					:	undefined
			}
			const message = await bundle({}, { plugins: [asserting] }).then(
				() => "",
				(e: Error) => stripVTControlCharacters(e.message)
			)
			const expected = writeUnseenMessage(
				"the bundle it built reads more than the modules it read: a module reads assert of a validator. Another plugin wrote or rewrote a module after it read it",
				"List precompile.vite() right after your framework's plugin and ahead of react(), a Babel plugin or another that rewrites modules, or set prune: false to build them whole"
			)
			attest(message.slice(-expected.length)).equals(expected)
		})

		describe("a plugin following it, whose transform runs on what it wrote", () => {
			// rewrites a module once arktype's transform has, as a plugin
			// listed after it does whatever its enforce
			const rewriting = (
				rewrite: (code: string) => string,
				file = "main.ts",
				enforce?: "pre" | "post"
			): VitePlugin => ({
				name: "rewriting",
				...(enforce && { enforce }),
				transform: (code, id) =>
					id.endsWith(`/${file}`) ? rewrite(code) : undefined
			})
			const adding = (read: string, enforce?: "pre" | "post") =>
				rewriting(code => `${code}console.log(${read})\n`, "main.ts", enforce)
			const failureOf = (
				following: VitePlugin[],
				opts: PrecompileUnpluginOptions = {}
			) =>
				bundle(opts, { following }).then(
					() => "it built",
					(e: Error) => stripVTControlCharacters(e.message)
				)

			it("fails a bundle where it adds a read of a member it left out, naming the setting that keeps it", async () => {
				const message = await failureOf([
					adding('User.assert({ name: "Ada" }).name')
				])
				const expected =
					"rewriting transformed main.ts after arktype's plugin read it, and the program as built reads what the build left out of its validators: a module reads assert of a validator. Set assert true in members, or prune: false to build each validator whole."
				attest(message.slice(-expected.length)).equals(expected)
			})

			it("builds that read with the member set true, which throws the errors arktype does", async () => {
				// no module the build read reads a call's errors whole, as what
				// assert throws needs
				const kept = await bundle(
					{ members: { assert: true } },
					{
						following: [
							adding(
								"(() => {\n\ttry {\n\t\tUser.assert({ name: 5 })\n\t} catch (e) {\n\t\treturn String(e)\n\t}\n})()"
							)
						]
					}
				)
				attest(run(kept)).snap(
					"name must be a string\nTraversalError: name must be a string\n"
				)
				attest(kept.includes("~standard")).equals(false)
			})

			// each other read one might add, whatever its enforce: a member no
			// setting alone keeps, as the program as built may then pass the
			// validator on, an introspection member, and the errors of a call
			for (const [added, read, unseen, members, enforce] of [
				[
					"~standard",
					'typeof User["~standard"]',
					"a module reads ~standard of a validator",
					["~standard"],
					undefined
				],
				[
					"expression, as one run last",
					"User.expression",
					"a module reads expression of a validator",
					["expression"],
					"post"
				],
				[
					"a validator passed to a function, as one run first",
					"(f => f(User))(u => typeof u.assert)",
					"a module reads expression of a validator",
					[],
					"pre"
				],
				[
					"the errors a call returns",
					"String(out)",
					"a module reads the errors a validator returns",
					[],
					undefined
				]
			] as const) {
				it(`fails a bundle where it adds a read of ${added}`, async () => {
					const message = await failureOf([adding(read, enforce)])
					const expected = writeLaterTransformReadMessage(
						"main.ts",
						unseen,
						["rewriting"],
						[...members]
					)
					attest(message.slice(-expected.length)).equals(expected)
				})
			}

			it("names each plugin whose transform follows its own", async () => {
				const erasing: VitePlugin = {
					name: "erasing",
					enforce: "post",
					transform: () => undefined
				}
				const message = await failureOf([adding("User.expression"), erasing])
				const expected = writeLaterTransformReadMessage(
					"main.ts",
					"a module reads expression of a validator",
					["rewriting", "erasing"],
					["expression"]
				)
				attest(message.slice(-expected.length)).equals(expected)
			})

			it("prunes a module it rewrites without adding a read", async () => {
				const pruned = await bundle(
					{},
					{
						following: [
							rewriting(
								code =>
									`const built = () => "built"\n${code.split("\n").join("\n\n")}\nconsole.log(built())\n`
							)
						]
					}
				)
				attest(run(pruned)).snap("name must be a string\nbuilt\n")
				attest(pruned.includes("~standard")).equals(false)
			})

			it("prunes a module holding validators that it adds to", async () => {
				const pruned = await bundle(
					{},
					{
						following: [
							rewriting(
								code =>
									`${code}\nconst checked = (data) => {\n\tUser(data)\n\treturn "checked"\n}\nconsole.log(checked({ name: "Ada" }))\n`,
								"types.ts"
							)
						]
					}
				)
				attest(run(pruned)).snap("checked\nname must be a string\n")
				attest(pruned.includes("~standard")).equals(false)
			})

			it("fails a bundle where it adds a read to a module holding validators", async () => {
				const message = await failureOf([
					rewriting(
						code => `${code}\nconsole.log(User.expression)\n`,
						"types.ts"
					)
				])
				const expected = writeLaterTransformReadMessage(
					"types.ts",
					"a module reads expression of a validator",
					["rewriting"],
					["expression"]
				)
				attest(message.slice(-expected.length)).equals(expected)
			})

			it("fails a bundle where it changes what arktype's plugin wrote of a module", async () => {
				const message = await failureOf([rewriting(importingAgain, "types.ts")])
				const expected =
					"rewriting changed the validators arktype's plugin wrote in types.ts, so the build can't check what the program as built reads of them. Give it enforce: \"pre\" and list it ahead of precompile.vite(), or set prune: false to build each validator whole."
				attest(message.slice(-expected.length)).equals(expected)
			})
		})

		it("fails a bundle a plugin ahead of it rewrote to read what no validator bakes", async () => {
			for (const [name, read] of [
				["validate", 'schema["~standard"].validate({})'],
				["describe", "schema.expression"]
			]) {
				writeFixture(
					{
						"package.json": "{}",
						"index.js": `export const ${name} = schema => ${read}\n`
					},
					join(root, "node_modules", name)
				)
			}
			// it keeps every member, as it can't follow the call, but bakes
			// what the dependency's dataflow reads, which validates only
			const describing: VitePlugin = {
				name: "describing",
				enforce: "pre",
				transform: (code, id) =>
					id.endsWith("/main.ts") ?
						code.replace(/validate/g, "describe")
					:	undefined
			}
			const message = await importing(
				'import { validate } from "validate"\nimport { User as Read } from "./types.ts"\nconsole.log(validate(Read))',
				() =>
					bundle({}, { plugins: [describing] }).then(
						() => "",
						(e: Error) => stripVTControlCharacters(e.message)
					)
			)
			const expected = writeUnseenMessage(
				"the bundle it built reads more than the modules it read: a module reads expression of a validator. Another plugin wrote or rewrote a module after it read it",
				"List precompile.vite() right after your framework's plugin and ahead of react(), a Babel plugin or another that rewrites modules, or set prune: false to build them whole"
			)
			attest(message.slice(-expected.length)).equals(expected)
		})

		it("prunes a module a plugin ahead of it rewrites, reading it as it was built", async () => {
			// as a Babel plugin like the React Compiler's reformats every module
			const reformatting: VitePlugin = {
				name: "reformatting",
				enforce: "pre",
				transform: (code, id) =>
					id.endsWith("/main.ts") ?
						`${code.split("\n").join("\n\n")}\n// built`
					:	undefined
			}
			const pruned = await bundle({}, { plugins: [reformatting] })
			attest(run(pruned)).snap("name must be a string\n")
			attest(pruned.includes("~standard")).equals(false)
		})

		describe("a module holding validators a plugin ahead of it rewrites", () => {
			const reformatting: VitePlugin = {
				name: "reformatting",
				enforce: "pre",
				transform: (code, id) =>
					id.endsWith("/types.ts") ?
						`${code.split("\n").join("\n\n")}\n// built`
					:	undefined
			}

			it("is written as it wrote the others", async () => {
				const rewritten = await bundle(
					{ optimize: "size" },
					{ plugins: [reformatting] }
				)
				attest(rewritten).equals(await bundle({ optimize: "size" }))
			})

			it("reads the units it declares in one function", async () => {
				const rewritten = await bundle({}, { plugins: [reformatting] })
				attest(run(rewritten)).snap("name must be a string\n")
				// its validator is the function's, declaring no unit twice
				attest(rewritten).equals(await bundle())
			})
		})

		it("prunes a module a plugin ahead of it splits, as TanStack Router does a route", async () => {
			writeFileSync(
				join(root, "route.ts"),
				'import { User } from "./types.ts"\nexport const name = User.assert({ name: "Ada" }).name\n'
			)
			const splitting: VitePlugin = {
				name: "splitting",
				enforce: "pre",
				resolveId: (id, importer) =>
					id === "./route.ts?split" && importer ?
						join(root, "route.ts?split")
					:	undefined,
				load: id =>
					id.endsWith("/route.ts?split") ?
						'import { User } from "./types.ts"\nexport const name = User.assert({ name: "Ada" }).name\n'
					:	undefined,
				transform: (_, id) =>
					id.endsWith("/route.ts") ?
						'export { name } from "./route.ts?split"\n'
					:	undefined
			}
			const pruned = await importing(
				'import { name } from "./route.ts"\nconsole.log(name)',
				() => bundle({}, { plugins: [splitting] })
			)
			attest(run(pruned)).snap("Ada\nname must be a string\n")
			attest(pruned.includes("~standard")).equals(false)
		})

		it("writes again as a watch build's edit changes how the program fails", async () => {
			const files = writeFixture(
				{ "types.ts": types, "main.ts": callingFrom("./types.ts") },
				tempPath("prunedViteWatched")
			)
			const config = (outDir: string, watch: boolean): InlineConfig => ({
				root: files,
				configFile: false,
				logLevel: "silent",
				plugins: [precompile.vite({ conditions, errors: "none" })],
				resolve: { conditions: [...conditions, ...defaultClientConditions] },
				build: {
					outDir,
					minify: true,
					lib: { entry: "main.ts", formats: ["es"], fileName: "main" },
					watch: watch ? {} : null
				}
			})
			const built = (outDir: string) =>
				readFileSync(join(files, outDir, "main.js"), "utf8")
			const { NODE_ENV } = process.env
			process.env.NODE_ENV = "production"
			try {
				const watcher = (await viteBuild(
					config("watched", true)
				)) as Rolldown.RolldownWatcher
				let ends = 0
				await new Promise<void>((resolve, reject) =>
					watcher.on("event", event => {
						if (event.code === "ERROR") return reject(event.error)
						if (event.code === "BUNDLE_END") void event.result.close()
						if (event.code !== "END") return
						if (++ends === 1)
							writeFileSync(join(files, "main.ts"), assertingFrom("./types.ts"))
						else resolve()
					})
				)
				await watcher.close()
				await viteBuild(config("built", false))
				attest(run(built("watched"))).snap("is invalid\n")
				attest(built("watched")).equals(built("built"))
			} finally {
				if (NODE_ENV === undefined) delete process.env.NODE_ENV
				else process.env.NODE_ENV = NODE_ENV
			}
		})
	})

	describe("rollup", () => {
		const conditions = ["ark-ts"]

		const root = writeFixture(
			{ "types.ts": types, "main.ts": callingFrom("./types.ts") },
			tempPath("prunedRollup")
		)
		// erases types once arktype's transform has read them, as
		// @rollup/plugin-typescript listed after it does, dropping each comment
		const stripping: RollupPlugin = {
			name: "stripping",
			transform: (code, id) =>
				id.endsWith(".ts") ?
					transformSync(code, { loader: "ts" }).code
				:	undefined
		}
		const rewriting = (
			file: string,
			rewrite: (code: string) => string
		): RollupPlugin => ({
			name: "rewriting",
			transform: (code, id) =>
				id.endsWith(`/${file}`) ? rewrite(code) : undefined
		})
		// Rollup has no mode, so a production build says what it is
		const failureOf = (following: RollupPlugin) =>
			rollup({
				input: join(root, "main.ts"),
				plugins: [
					precompile.rollup({ cwd: root, conditions, prune: true }),
					stripping,
					following
				],
				onwarn: () => {}
			}).then(
				async bundle => {
					await bundle.close()
					return "it built"
				},
				(e: Error) => stripVTControlCharacters(e.message)
			)

		it("fails a bundle where a plugin following it adds a read of a member it left out", async () => {
			const message = await failureOf(
				rewriting(
					"main.ts",
					code => `${code}console.log(User.assert({ name: "Ada" }).name)\n`
				)
			)
			const expected =
				"stripping, rewriting transformed main.ts after arktype's plugin read it, and the program as built reads what the build left out of its validators: a module reads assert of a validator. Set assert true in members, or prune: false to build each validator whole."
			attest(message.slice(-expected.length)).equals(expected)
		})

		it("fails a bundle where a plugin following it changes what it wrote of a module", async () => {
			const message = await failureOf(rewriting("types.ts", importingAgain))
			const expected =
				"stripping, rewriting changed the validators arktype's plugin wrote in types.ts, so the build can't check what the program as built reads of them. List them ahead of precompile.rollup(), or set prune: false to build each validator whole."
			attest(message.slice(-expected.length)).equals(expected)
		})
	})

	describe("webpack and Rspack", () => {
		const compilers = {
			webpack: [webpack, precompile.webpack],
			Rspack: [rspack, precompile.rspack]
		} as const

		type Compiler = keyof typeof compilers

		const names = Object.keys(compilers) as Compiler[]

		const configOf = (
			name: Compiler,
			root: string,
			opts: PrecompileUnpluginOptions,
			config?: object
		) => ({
			mode: "production" as const,
			context: root,
			entry: "./main.js",
			target: "node",
			output: { path: join(root, "out", name), filename: "main.js" },
			plugins: [compilers[name][1]({ cwd: root, ...opts }) as never],
			...config
		})

		const built = (compiler: webpack.Compiler) =>
			new Promise<Stats | undefined>((resolve, reject) =>
				compiler.run((error, stats) =>
					compiler.close(() => (error ? reject(error) : resolve(stats)))
				)
			)

		// a production build's bundle, as the compiler writes it
		const bundle = async (
			name: Compiler,
			root: string,
			opts: PrecompileUnpluginOptions = {},
			config?: object
		) => {
			const stats = await built(
				(compilers[name][0] as typeof webpack)(
					configOf(name, root, opts, config)
				)
			)
			if (stats?.hasErrors()) throw new Error(stats.toString("errors-only"))
			return readFileSync(join(root, "out", name, "main.js"), "utf8")
		}

		const output = (js: string, cwd?: string) =>
			spawnSync(process.execPath, { input: js, encoding: "utf8", cwd }).stdout

		// the warnings a build ends with, each as its text alone: Rspack marks one
		// `⚠ ` and ends its line, and where its output is colored, as on a CI
		// runner, wraps the mark in escapes and adds an entry holding only a reset
		const collecting = (warnings: string[]) => ({
			apply: (compiler: webpack.Compiler) =>
				compiler.hooks.done.tap("collecting", stats => {
					for (const { message } of stats.toJson({ all: false, warnings: true })
						.warnings ?? []) {
						const text = stripVTControlCharacters(message)
							.trim()
							.replace(/^⚠ /, "")
						if (text) warnings.push(text)
					}
				})
		})

		// a build writing more than one file, as CommonJS
		const splitBundle = async (name: Compiler, root: string) => {
			const stats = await built(
				(compilers[name][0] as typeof webpack)(
					configOf(
						name,
						root,
						{},
						{
							output: {
								path: join(root, "out", name),
								filename: "main.cjs",
								chunkFilename: "[name].cjs"
							}
						}
					)
				)
			)
			if (stats?.hasErrors()) throw new Error(stats.toString("errors-only"))
		}

		const readsStandard = `import { User } from "./types.js"

console.log(typeof User["~standard"].validate)
`

		// a Type exported with a type of its name, which merges with its const
		// but not with the import of its validator arktype's plugin writes:
		// SWC, as Rsbuild runs it after the plugin, then reads `export { User }`
		// as the type's and erases it
		describe("Rspack transpiling with SWC after it", () => {
			const user = `import { type } from "arktype"

export const User = type({ name: "string" })
export type User = typeof User.infer
`

			const fixture = (test: string, files: Record<string, string>) =>
				writeFixture(files, tempPath("prunedWebpack", "swc", test))

			const swc = {
				entry: "./main.ts",
				module: {
					rules: [
						{
							test: /\.ts$/,
							loader: "builtin:swc-loader",
							options: {
								jsc: { parser: { syntax: "typescript" }, target: "es2022" }
							}
						}
					]
				}
			}

			it("builds a module exporting a Type and a type of its name", async () => {
				const root = fixture("sameName", {
					"types.ts": user,
					"main.ts": `import { User } from "./types.ts"

console.log(User.assert({ name: "Ada" }).name)
`
				})
				attest(output(await bundle("Rspack", root, {}, swc))).equals("Ada\n")
			})

			// Team's reading User links its validator into the module for size
			it("builds a module exporting Types and types of their names for size", async () => {
				const root = fixture("sameNameLinked", {
					"types.ts": `${user}export const Team = type({ lead: User })
export interface Team extends Readonly<typeof Team.infer> {}
`,
					"main.ts": `import { Team, User } from "./types.ts"

console.log(User.assert({ name: "Ada" }).name, Team.allows({ lead: {} }))
`
				})
				attest(
					output(await bundle("Rspack", root, { preset: "smallest" }, swc))
				).equals("Ada false\n")
			})
		})

		for (const name of names) {
			describe(name, () => {
				const fixture = (test: string, files: Record<string, string>) =>
					writeFixture(
						{ "types.js": types, ...files },
						tempPath("prunedWebpack", name, test)
					)

				const cacheOf = (root: string) =>
					name === "webpack" ?
						{
							cache: {
								type: "filesystem",
								cacheDirectory: join(root, "cache")
							}
						}
					:	{
							cache: {
								type: "persistent",
								storage: {
									type: "filesystem",
									directory: join(root, "cache")
								}
							}
						}

				it("builds a barrel re-exporting what arktype/runtime lacks for sites to read", async () => {
					const root = fixture("arkBarrel", arkBarrel(".js"))
					attest(output(await bundle(name, root))).equals(
						"name must be a string x\n"
					)
				})

				it("prints the name of a narrow an introspection reads, where nothing else reads its Type", async () => {
					const root = fixture("introspectedNarrow", {
						"types.js": `import { type } from "arktype"

const isPositive = n => n > 0

export const User = type({ age: type("number").narrow(isPositive) })
`,
						"main.js": `import { User } from "./types.js"

console.log(User.expression)
console.log(User.description)
`
					})
					// a minifier inlining isPositive leaves arktype nothing to name
					const js = await bundle(
						name,
						root,
						{},
						{ optimization: { minimize: false } }
					)
					attest(output(js)).snap(`{ age: number & isPositive }
{ age: a number and valid according to isPositive }
`)
				})

				describe("the issue features a program's validators write", () => {
					const reading = `import { User } from "./types.js"

console.log(String(User({ name: [5] })))
`
					const named = (js: string) =>
						Object.keys(noIssueFeatures).filter(feature => js.includes(feature))

					it("are written where the runtime reads them, leaving the bundle none to fold", async () => {
						const root = fixture("issueFeatures", { "main.js": reading })
						// as it's written, before a minifier could fold a constant
						const js = await bundle(
							name,
							root,
							{},
							{ optimization: { minimize: false } }
						)
						attest(named(js)).equals([])
						attest(output(js)).equals("name must be a string\n")
					})

					it("are written again where a cached build's program holds another", async () => {
						const root = fixture("issueFeaturesCached", { "main.js": reading })
						const config = {
							optimization: { minimize: false },
							...cacheOf(root)
						}
						attest(output(await bundle(name, root, {}, config))).equals(
							"name must be a string\n"
						)
						// an index in a path, which the first program's issues never hold
						writeFileSync(
							join(root, "types.js"),
							`import { type } from "arktype"

export const User = type({ name: "string[]" })
`
						)
						const js = await bundle(name, root, {}, config)
						attest(named(js)).equals([])
						attest(output(js)).equals("name[0] must be a string\n")
					})

					it("leave printing a validator no expression to read where none holds one", async () => {
						const held = await bundle(
							name,
							fixture("expressionHeld", {
								"main.js": `import { User } from "./types.js"

console.log(String(User))
`
							})
						)
						attest(output(held)).equals("Type<{ name: string }>\n")
						const unheld = await bundle(
							name,
							fixture("expressionUnheld", { "main.js": reading })
						)
						attest(unheld.includes("Type<")).equals(false)
					})
				})

				describe("a narrow reading what another run of its module could change", () => {
					// esbuild passes one like it to each validator, as a chunk
					// imported again runs again: cells.test.ts, "a function
					// reading state"
					const counting = `import { type } from "arktype"

let calls = 0
const isCounted = s => ++calls < 3 && s.length > 2

export const Name = type("string").narrow(isCounted)
export const User = type({ name: Name })
`
					const main = `import { Name, User } from "./types.js"

console.log(Name.allows("abc"), User.allows({ name: "abc" }), Name.allows("abc"))
`
					const unminified = { optimization: { minimize: false } }
					const setsCell = (js: string) => /\bsethole\w+\(/.test(js)

					it("is held by a variable, as the runtime runs a module it holds once", async () => {
						const root = fixture("runsOnce", {
							"types.js": counting,
							"main.js": main
						})
						const js = await bundle(name, root, {}, unminified)
						attest(setsCell(js)).equals(true)
						attest(output(js)).equals("true true false\n")
						attest(
							output(await bundle(name, root, { prune: false }, unminified))
						).equals("true true false\n")
					})

					it("is passed to each validator of a file built as two modules", async () => {
						const root = fixture("builtApart", {
							"types.js": counting,
							"other.js": `import { Name } from "./types.js"\n\nexport const others = Name.allows("abc")\n`,
							"main.js": `import { others } from "./other.js"\n${main}console.log(others)\n`
						})
						const layered = {
							...unminified,
							experiments: { layers: true },
							module: { rules: [{ issuer: /other\.js$/, layer: "other" }] }
						}
						const js = await bundle(name, root, {}, layered)
						attest(setsCell(js)).equals(false)
						// each module of the file counts its own calls
						attest(output(js)).equals("true true false\ntrue\n")
					})
				})

				describe("a define writing code no module's text holds", () => {
					const reading = {
						"main.js": `import { User } from "./types.js"
const local = User

console.log(READ, String(User({ name: 5 })))
`
					}

					const defining = (root: string, definitions: object) => {
						const warnings: string[] = []
						return bundle(
							name,
							root,
							{},
							{
								plugins: [
									compilers[name][1]({ cwd: root }) as never,
									new compilers[name][0].DefinePlugin(
										definitions as never
									) as never,
									collecting(warnings) as never
								]
							}
						).then(js => ({ js, warnings }))
					}

					it("builds whole where one names a binding", async () => {
						const { js, warnings } = await defining(
							fixture("define", reading),
							{ READ: "local.expression" }
						)
						attest(
							warnings.some(warning =>
								warning.includes("define names local in local.expression")
							)
						).equals(true)
						attest(js.includes("~standard")).equals(true)
					})

					it("reads code nested under a key", async () => {
						const { warnings } = await defining(
							fixture("defineNested", {
								"main.js": `import { User } from "./types.js"

console.log(READ.member, String(User({ name: 5 })))
`
							}),
							{ READ: { member: "User.description" } }
						)
						attest(
							warnings.some(warning =>
								warning.includes("define names User in User.description")
							)
						).equals(true)
					})

					it("prunes beside ProvidePlugin, which names modules", async () => {
						const root = fixture("provide", reading)
						const warnings: string[] = []
						const js = await bundle(
							name,
							root,
							{},
							{
								plugins: [
									compilers[name][1]({ cwd: root }) as never,
									new compilers[name][0].DefinePlugin({
										READ: JSON.stringify("literal")
									}) as never,
									new compilers[name][0].ProvidePlugin({
										Provided: ["buffer", "Buffer"]
									}) as never,
									collecting(warnings) as never
								]
							}
						)
						attest(warnings).equals([])
						attest(js.includes("~standard")).equals(false)
					})

					it("prunes where each names a literal or a global", async () => {
						const { js, warnings } = await defining(
							fixture("defineLiteral", reading),
							{
								READ: JSON.stringify("literal"),
								"process.env.TEXT": JSON.stringify("two words"),
								GLOBAL: "globalThis",
								COUNT: 1,
								NESTED: { ON: true }
							}
						)
						attest(warnings).equals([])
						attest(js.includes("~standard")).equals(false)
						attest(output(js)).equals("literal name must be a string\n")
					})
				})

				describe("a loader after the plugin's", () => {
					const rewriting = (rewrite: (code: string) => string) => ({
						module: {
							rules: [
								{
									test: /main\.js$/,
									loader: fromHere("rewriteLoader.ts"),
									options: { rewrite }
								}
							]
						}
					})

					// each read a Babel plugin after it might add, which it can't
					// have seen as it read the module: a member it leaves out, an
					// introspection member it bakes only where it sees one read,
					// and code it passes the validator to
					for (const [added, read, unseen] of [
						[
							"assert",
							"typeof User.assert",
							"a module reads assert of a validator"
						],
						[
							"~standard",
							'typeof User["~standard"]',
							"a module reads ~standard of a validator"
						],
						[
							"a function reading assert",
							"(f => f(User))(u => typeof u.assert)",
							"a module reads expression of a validator"
						],
						[
							"expression",
							"User.expression",
							"a module reads expression of a validator"
						],
						[
							"JSON.stringify",
							"JSON.stringify(User)",
							"a module reads toJSON of a validator"
						]
					]) {
						it(`fails a build where it adds a read of ${added}`, async () => {
							const root = fixture(`loaderAfter-${added.replace(/\W/g, "")}`, {
								"main.js": `import { User } from "./types.js"

console.log(String(User({ name: 5 })))
`
							})
							const message = await bundle(
								name,
								root,
								{},
								rewriting(code => `${code}console.log(${read})\n`)
							).then(
								() => "it built",
								(e: Error) => e.message
							)
							attest(
								message.includes(
									writeLaterLoaderReadMessage("main.js", unseen, [
										relative(root, fromHere("rewriteLoader.ts")).replace(
											/\\/g,
											"/"
										)
									])
								)
							).equals(true)
						})
					}

					it("fails a build where it adds a read of a call's errors, which no module it read reads", async () => {
						const root = fixture("loaderAfterErrors", {
							"main.js": `import { User } from "./types.js"

const out = User({ name: 5 })
console.log(User.allows({ name: 5 }))
`
						})
						const message = await bundle(
							name,
							root,
							{},
							rewriting(code => `${code}console.log(out.summary)\n`)
						).then(
							() => "it built",
							(e: Error) => e.message
						)
						attest(
							message.includes(
								writeLaterLoaderReadMessage(
									"main.js",
									"a module reads the summary of the errors a validator returns",
									[
										relative(root, fromHere("rewriteLoader.ts")).replace(
											/\\/g,
											"/"
										)
									]
								)
							)
						).equals(true)
					})

					it("prunes where it moves a read without adding one", async () => {
						const root = fixture("loaderAfterMoves", {
							"main.js": `import { User } from "./types.js"

console.log(User.expression, String(User({ name: 5 })))
`
						})
						const js = await bundle(
							name,
							root,
							{},
							rewriting(
								code =>
									`const read = () => User.expression\n${code.replace("User.expression", "read()")}`
							)
						)
						attest(js.includes("~standard")).equals(false)
						attest(output(js)).equals(
							"{ name: string } name must be a string\n"
						)
					})
				})

				describe("a module an inline loader request keeps from the plugin", () => {
					// a request's path, which a string literal can't hold with backslashes
					const identity = fromHere("identityLoader.ts").replace(/\\/g, "/")

					for (const prefix of ["-!", "!!", "!"]) {
						it(`reads what ${prefix} imports reads, as it can't write it`, async () => {
							const root = fixture(
								`inlineLoader-${
									prefix === "-!" ? "normal"
									: prefix === "!!" ? "all"
									: "own"
								}`,
								{
									"reader.js": `import { User } from "./types.js"

export const use = () => User.expression
`,
									"main.js": `import { use } from "${prefix}${identity}!./reader.js"

console.log(use())
`
								}
							)
							attest(output(await bundle(name, root))).equals(
								"{ name: string }\n"
							)
						})
					}

					it("refuses to read a file the plugin writes one way and not another", async () => {
						const root = fixture("inlineLoader-both", {
							"reader.js": `import { User } from "./types.js"

export const use = () => User.expression
`,
							"main.js": `import { use } from "./reader.js"
import { use as inlined } from "-!${identity}!./reader.js"

console.log(use(), inlined())
`
						})
						const warnings: string[] = []
						const js = await bundle(
							name,
							root,
							{},
							{
								plugins: [
									compilers[name][1]({ cwd: root }) as never,
									collecting(warnings) as never
								]
							}
						)
						attest(warnings.join("\n").includes("from two codes")).equals(true)
						// built one module at a time, what the inline request reads is
						// missed, so it reads a member no build baked
						attest(
							spawnSync(process.execPath, {
								input: js,
								encoding: "utf8"
							}).stdout
						).equals("{ name: string } undefined\n")
					})
				})

				describe("a package declaring no side effects", () => {
					const noSideEffects = {
						"package.json": JSON.stringify({
							type: "module",
							sideEffects: false
						})
					}

					const reads = (imported: string) => `${imported}

console.log(String(User({ name: 5 })))
`

					const shapes: Record<string, Record<string, string>> = {
						"imported directly": {
							"main.js": reads(`import { User } from "./types.js"`)
						},
						"through a named re-export": {
							"barrel.js": `export { User } from "./types.js"\n`,
							"main.js": reads(`import { User } from "./barrel.js"`)
						},
						"through a star re-export": {
							"barrel.js": `export * from "./types.js"\n`,
							"main.js": reads(`import { User } from "./barrel.js"`)
						},
						"through a star re-export and a rename": {
							"barrel.js": `export * from "./types.js"
export { User as Renamed } from "./types.js"
`,
							"main.js": reads(`import { Renamed as User } from "./barrel.js"`)
						},
						"through a chain of re-exports": {
							"outer.js": `export * from "./barrel.js"\n`,
							"barrel.js": `export { User } from "./types.js"\n`,
							"main.js": reads(`import { User } from "./outer.js"`)
						},
						"through a namespace": {
							"barrel.js": `export * from "./types.js"\n`,
							"main.js": `import * as all from "./barrel.js"

console.log(String(all.User({ name: 5 })))
`
						},
						"imported dynamically": {
							"barrel.js": `export { User } from "./types.js"\n`,
							"main.js": `import(/* webpackMode: "eager" */ "./barrel.js").then(({ User }) =>
	console.log(String(User({ name: 5 })))
)
`
						},
						"as a default export": {
							"types.js": `import { type } from "arktype"

export default type({ name: "string" })
`,
							"main.js": reads(`import User from "./types.js"`)
						},
						"under another name": {
							"types.js": `import { type } from "arktype"

const Local = type({ name: "string" })

export { Local as User }
`,
							"main.js": reads(`import { User } from "./types.js"`)
						}
					}

					for (const [shape, files] of Object.entries(shapes)) {
						for (const concatenateModules of [true, false]) {
							it(`keeps a validator ${shape}, ${concatenateModules ? "concatenating" : "not concatenating"} modules`, async () => {
								const root = fixture(
									`noSideEffects-${shape}-${concatenateModules}`.replace(
										/ /g,
										"-"
									),
									{ ...noSideEffects, ...files }
								)
								const js = await bundle(
									name,
									root,
									{},
									{ optimization: { concatenateModules } }
								)
								attest(output(js)).equals("name must be a string\n")
							})
						}
					}

					it("keeps both of two validators a module holds, when both are read", async () => {
						const root = fixture("noSideEffects-both", {
							...noSideEffects,
							"types.js": `import { type } from "arktype"

export const First = type({ name: "string" })
export const Second = type({ age: "number" })
`,
							"barrel.js": `export { First } from "./types.js"
export { Second } from "./types.js"
`,
							"main.js": `import { First, Second } from "./barrel.js"

console.log(String(First({ name: 5 })), String(Second({ age: "a" })))
`
						})
						attest(output(await bundle(name, root))).equals(
							"name must be a string age must be a number\n"
						)
					})

					it("leaves out a validator nothing reads of a module one is read from", async () => {
						const root = fixture("noSideEffects-other", {
							...noSideEffects,
							"types.js": `import { type } from "arktype"

export const User = type({ name: "string" })
export const Other = type({ uniqueOther: "string" })
`,
							"main.js": reads(`import { User } from "./types.js"`)
						})
						const js = await bundle(name, root)
						attest(js.includes("uniqueOther")).equals(false)
						attest(output(js)).equals("name must be a string\n")
					})

					it("builds no more than a raw build of a re-export nothing asks for", async () => {
						const root = fixture("noSideEffects-unasked", {
							...noSideEffects,
							"unasked.js": `import { type } from "arktype"

export const Unasked = type({ uniqueUnasked: "string" })
Unasked.expression
`,
							"types.js": `import { type } from "arktype"

export const User = type({ name: "string" })
export { Unasked } from "./unasked.js"
`,
							"main.js": reads(`import { User } from "./types.js"`)
						})
						const js = await bundle(name, root)
						attest(js.includes("uniqueUnasked")).equals(false)
						attest(output(js)).equals("name must be a string\n")
					})

					it("keeps a validator defined from one a deferred import holds", async () => {
						const root = fixture("noSideEffects-deferredImport", {
							...noSideEffects,
							"held.js": `import { type } from "arktype"

export const Held = type({ uniqueHeld: "string" })
`,
							"holder.js": `import { type } from "arktype"
import { Held } from "./held.js"

export const Holder = type({ held: Held })
export { User } from "./types.js"
`,
							"main.js": reads(`import { User } from "./holder.js"`)
						})
						const js = await bundle(name, root)
						attest(js.includes("uniqueHeld")).equals(false)
						attest(output(js)).equals("name must be a string\n")
					})

					it("answers a build its cache kept as one with no cache", async () => {
						const root = fixture("noSideEffects-cached", {
							...noSideEffects,
							"barrel.js": `export { User } from "./types.js"\n`,
							"main.js": reads(`import { User } from "./barrel.js"`)
						})
						const cache = cacheOf(root)
						const cold = await bundle(name, root, {}, cache)
						attest(output(cold)).equals("name must be a string\n")
						attest(cold).equals(await bundle(name, root))
						attest(await bundle(name, root, {}, cache)).equals(cold)
					})

					it("reads a member through a re-export", async () => {
						const root = fixture("noSideEffects-member", {
							...noSideEffects,
							"barrel.js": `export { User } from "./types.js"\n`,
							"main.js": `import { User } from "./barrel.js"

console.log(User.expression, String(User({ name: 5 })))
`
						})
						attest(output(await bundle(name, root))).equals(
							"{ name: string } name must be a string\n"
						)
					})
				})

				it("leaves out what no read needs, as an esbuild build does", async () => {
					const root = fixture("pruned", {
						"main.js": `import { type } from "arktype"
import { User } from "./types.js"

const out = User({ name: 5 })
console.log(out instanceof type.errors ? out.summary : out)
`
					})
					const pruned = await bundle(name, root)
					attest(output(pruned)).snap("name must be a string\n")
					attest(pruned.includes("~standard")).equals(false)
					const whole = await bundle(name, root, { prune: false })
					attest(output(whole)).equals(output(pruned))
					attest(whole.includes("~standard")).equals(true)
				})

				it("leaves an anonymous function its name, though a minifier inlines what sets it", async () => {
					const root = fixture("anonymous", {
						"main.js": `import { type } from "arktype"

const Even = type("number").narrow(n => n % 2 === 0)
console.log(Even(1).summary)
`
					})
					const js = await bundle(name, root)
					attest(output(js)).snap(
						"must be valid according to an anonymous predicate\n"
					)
				})

				it("reads the file an alias resolves an import to", async () => {
					const root = fixture("aliased", {
						"reader.js": readsStandard,
						"main.js": `import "@reader"\n`
					})
					const js = await bundle(
						name,
						root,
						{},
						{ resolve: { alias: { "@reader": join(root, "reader.js") } } }
					)
					attest(output(js)).snap("function\n")
				})

				it("reads the file a condition resolves an import to", async () => {
					const root = fixture("conditioned", {
						"package.json": JSON.stringify({
							imports: {
								"#reader": { custom: "./reader.js", default: "./plain.js" }
							}
						}),
						"reader.js": readsStandard,
						"plain.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`,
						"main.js": `import "#reader"\n`
					})
					const js = await bundle(
						name,
						root,
						{},
						{ resolve: { conditionNames: ["custom", "import", "..."] } }
					)
					attest(output(js)).snap("function\n")
				})

				it("reads a module as a loader ahead wrote it", async () => {
					const root = fixture("loaderAhead", {
						"reads.ts": `export default (source: string) => source + 'console.log(typeof User.assert)\\n'\n`,
						"main.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`
					})
					const js = await bundle(
						name,
						root,
						{},
						{
							module: {
								rules: [
									{
										test: /main\.js$/,
										enforce: "pre",
										loader: join(root, "reads.ts")
									}
								]
							}
						}
					)
					attest(output(js)).snap("\nfunction\n")
				})

				it("leaves whole what an import a later loader adds reaches", async () => {
					const root = fixture("loaderAfter", {
						"adds.ts": `export default (source: string) => source + 'import { User } from "./types.js"\\nconsole.log(typeof User["~standard"].validate)\\n'\n`,
						"uses.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`,
						"main.js": `import "./uses.js"\n`
					})
					const js = await bundle(
						name,
						root,
						{},
						{
							module: {
								rules: [{ test: /main\.js$/, loader: join(root, "adds.ts") }]
							}
						}
					)
					attest(output(js)).snap("\nfunction\n")
				})

				it("leaves whole what a generated entry imports", async () => {
					const root = fixture("generated", {
						"generates.ts": `export default () => 'import { User } from "./types.js"\\nconsole.log(typeof User["~standard"].validate)\\n'\n`,
						"uses.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`
					})
					const js = await bundle(
						name,
						root,
						{},
						{ entry: [`${join(root, "generates.ts")}!`, "./uses.js"] }
					)
					attest(output(js)).snap("function\n\n")
				})

				it("leaves whole what a loader's stylesheet module imports", async () => {
					const root = fixture("stylesheet", {
						"styles.css": "",
						"generates.ts": `export default () => 'import { User } from "./types.js"\\nconsole.log(typeof User["~standard"].validate)\\n'\n`,
						"main.js": `import "./styles.css"\nimport { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`
					})
					const js = await bundle(
						name,
						root,
						{},
						{
							module: {
								rules: [
									{
										test: /\.css$/,
										type: "javascript/auto",
										loader: join(root, "generates.ts")
									}
								]
							}
						}
					)
					attest(output(js)).snap("function\n\n")
				})

				it("builds each module on its own where a file builds from two codes", async () => {
					const root = fixture("twoCodes", {
						"suffix.ts": `export default (source: string) => source + 'export const suffixed = true\\n'\n`,
						"other.js": `export { suffixed } from "./types.js"\n`,
						"main.js": `import { User } from "./types.js"
import { suffixed } from "./other.js"

console.log(User({ name: "" }).name, suffixed)
`
					})
					const config = {
						module: {
							rules: [
								{
									test: /types\.js$/,
									issuer: /other\.js$/,
									enforce: "pre",
									loader: join(root, "suffix.ts")
								}
							]
						}
					}
					const stats = await built(
						(compilers[name][0] as typeof webpack)(
							configOf(name, root, {}, config)
						)
					)
					const { errors, warnings } = stats!.toJson({
						all: false,
						errors: true,
						warnings: true
					})
					attest(errors).equals([])
					attest(
						warnings?.map(({ message }) => message.includes("two codes"))
					).equals([true])
					const js = readFileSync(join(root, "out", name, "main.js"), "utf8")
					attest(output(js)).snap(" true\n")
					attest(js).equals(await bundle(name, root, { prune: false }, config))
				})

				// as Next.js builds a package `experimental.optimizePackageImports`
				// lists: its SWC loader, after the plugin's, writes each import of
				// the package's entry as a request for the names it takes, and
				// next-barrel-loader builds that request as those re-exports alone,
				// or, where the entry isn't a barrel, as a re-export of the file
				const builtThroughBarrels = async (
					test: string,
					files: Record<string, string>
				) => {
					const root = fixture(test, {
						"optimize.ts": `export default (source: string) =>
	source.replace(
		/\\{ ([^}]*) \\} from "(\\.\\/ui\\/index\\.js)"/g,
		(_, names: string, entry: string) =>
			\`{ \${names} } from "__barrel_optimize__?names=\${names.split(", ").join(",")}!=!\${entry}"\`
	)
`,
						"barrel.ts": `import { readFileSync } from "node:fs"

export default function (this: { resourcePath: string; getOptions(): { names: string[] } }) {
	const entry = readFileSync(this.resourcePath, "utf8")
	const reExports = this.getOptions().names.map(
		name => new RegExp(\`export \\\\{ \${name} \\\\} from "[^"]*"\`).exec(entry)?.[0]
	)
	return reExports.includes(undefined) ?
			\`export * from \${JSON.stringify(this.resourcePath)}\`
		:	reExports.join("\\n")
}
`,
						"ui/package.json": `{ "name": "ui", "type": "module" }`,
						"ui/a.js": `export const a = 1\n`,
						"ui/b.js": `export const b = 2\n`,
						"other.js": `export { b } from "./ui/index.js"\n`,
						"main.js": `import { type } from "arktype"
import { a, User } from "./ui/index.js"
import { b } from "./other.js"

const out = User({ name: 5 })
console.log(out instanceof type.errors ? out.summary : out, a, b)
`,
						...files
					})
					const rules = [
						{
							test: /__barrel_optimize__/,
							use: ({ resourceQuery }: { resourceQuery: string }) => [
								{
									loader: join(root, "barrel.ts"),
									// as Next.js names each, so the bundler builds one for each set of names
									ident: `barrel:${resourceQuery}`,
									options: {
										names: resourceQuery.slice("?names=".length).split(",")
									}
								}
							]
						},
						{ test: /(?:main|other)\.js$/, loader: join(root, "optimize.ts") }
					]
					const stats = await built(
						(compilers[name][0] as typeof webpack)(
							configOf(name, root, {}, { module: { rules } })
						)
					)
					const { errors, warnings } = stats!.toJson({
						all: false,
						errors: true,
						warnings: true
					})
					attest(errors).equals([])
					attest(warnings).equals([])
					return readFileSync(join(root, "out", name, "main.js"), "utf8")
				}

				it("prunes a validator read through the modules Next.js's optimizePackageImports builds a package's entry as", async () => {
					const js = await builtThroughBarrels("barrels", {
						"ui/index.js": `export { a } from "./a.js"\nexport { b } from "./b.js"\nexport { User } from "./user.js"\n`,
						"ui/user.js": `import { type } from "arktype"

export const User = type({ name: "string" })
`
					})
					attest(output(js)).equals("name must be a string 1 2\n")
					attest(js.includes("~standard")).equals(false)
				})

				it("keeps a member a module reads off a validator it imports through one of them", async () => {
					const js = await builtThroughBarrels("barrels-read", {
						"ui/index.js": `export { a } from "./a.js"\nexport { b } from "./b.js"\nexport { User } from "./user.js"\n`,
						"ui/user.js": `import { type } from "arktype"

export const User = type({ name: "string" })
`,
						"other.js": `import { User } from "./ui/index.js"

export { b } from "./ui/index.js"
export const validate = User["~standard"].validate
`,
						"main.js": `import { a, User } from "./ui/index.js"
import { b, validate } from "./other.js"

console.log(User.allows({ name: "" }), validate({ name: 5 }).issues[0].message, a, b)
`
					})
					attest(output(js)).equals("true must be a string 1 2\n")
					attest(js.includes("assert")).equals(false)
				})

				it("prunes a validator defined by an entry optimizePackageImports lists that isn't a barrel", async () => {
					const js = await builtThroughBarrels("barrels-entry", {
						"ui/index.js": `import { type } from "arktype"

export { a } from "./a.js"
export const b = 2
export const User = type({ name: "string" })
`
					})
					attest(output(js)).equals("name must be a string 1 2\n")
					attest(js.includes("~standard")).equals(false)
				})

				const queried = {
					"validated.js": `import { type } from "arktype"

const check = () => true

export const V = type("string").narrow(check)
`,
					"main.js": `import { V as A } from "./validated.js?v=1"
import { V as B } from "./validated.js?v=2"

console.log(A("a"), B("b"))
`
				}

				const attestFails = async (build: Promise<string>, message: string) =>
					attest(
						await build.then(
							() => `it built, not failing with ${message}`,
							(e: Error) => (e.message.includes(message) ? message : e.message)
						)
					).equals(message)

				const queriedMessage =
					"can't be precompiled in a module another plugin writes"

				it("fails where a query builds a file that defines a validator again", async () => {
					const root = fixture("queried", queried)
					await attestFails(bundle(name, root), queriedMessage)
					await attestFails(
						bundle(name, root, { prune: false }),
						queriedMessage
					)
				})

				it("reads what a queried module reads", async () => {
					const root = fixture("queriedRead", {
						"reader.js": readsStandard,
						"uses.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`,
						"main.js": `import "./uses.js"\nimport "./reader.js?v=1"\n`
					})
					attest(output(await bundle(name, root))).snap("\nfunction\n")
				})

				it("reads past a query a rule builds as text", async () => {
					const root = fixture("queriedAsset", {
						...queried,
						"main.js": `import text from "./validated.js?raw"\n\nconsole.log(typeof text)\n`
					})
					const js = await bundle(
						name,
						root,
						{},
						{
							module: {
								rules: [{ resourceQuery: /raw/, type: "asset/source" }]
							}
						}
					)
					attest(output(js)).snap("string\n")
				})

				it("runs the config module first though a loader drops the import that loads it", async () => {
					const root = fixture("configured", {
						"elides.ts": `import { transformSync } from "esbuild"\n\nexport default (source: string) => transformSync(source, { loader: "ts", target: "esnext" }).code\n`,
						"ark-config.ts": `import { configure } from "arktype/config"\n\nconfigure({ exactOptionalPropertyTypes: false })\n`,
						"ark.ts": `import "./ark-config.ts"\n\nexport { type } from "arktype"\n`,
						// enough that its validators are written to a module of their own
						"main.ts": `import { type } from "./ark.ts"\n\nconst all = [${Array.from(
							{ length: 24 },
							(_, i) => `type({ "a${i}?": "string", b${i}: "number" })`
						).join(
							", "
						)}]\n\nconsole.log(all[0]({ a0: undefined, b0: 1 }).a0)\n`
					})
					const js = await bundle(
						name,
						root,
						{ config: "./ark-config.ts", preset: "smallest" },
						{
							entry: "./main.ts",
							resolve: { extensions: [".ts", ".js"] },
							module: {
								rules: [
									{
										test: /\.ts$/,
										exclude: /elides\.ts$/,
										loader: join(root, "elides.ts")
									}
								]
							}
						}
					)
					attest(output(js)).snap("undefined\n")
				})

				it("fails a build as a module it writes fails to precompile", async () => {
					const root = fixture("refused", {
						"main.js": `import { User } from "./types.js"\n\nconst read = User\nconsole.log(Object.keys(read))\n`
					})
					const message = await bundle(name, root).then(
						() => "it built",
						(e: Error) => e.message
					)
					attest(
						message.includes("Object.keys(read) reflects on a Type")
					).equals(true)
				})

				it("fails a build as a loader after it refuses what it wrote", async () => {
					const root = fixture("refusedAfter", {
						"refuses.ts": `export default (source: string) => {\n\tif (source.includes("~arktype")) throw new Error("refused its imports")\n\treturn source\n}\n`,
						"main.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`
					})
					const message = await bundle(
						name,
						root,
						{},
						{
							module: {
								rules: [
									{ test: /types\.js$/, loader: join(root, "refuses.ts") }
								]
							}
						}
					).then(
						() => "it built",
						(e: Error) => e.message
					)
					attest(message.includes("refused its imports")).equals(true)
				})

				it("runs the config module first though arktype is imported ahead of it", async () => {
					const root = fixture("configuredAfter", {
						"ark-config.js": `import { configure } from "arktype/config"\n\nconfigure({ exactOptionalPropertyTypes: false })\n`,
						"main.js": `import { type } from "arktype"\nimport "./ark-config.js"\n\nconst all = [${Array.from(
							{ length: 24 },
							(_, i) => `type({ "a${i}?": "string", b${i}: "number" })`
						).join(
							", "
						)}]\n\nconsole.log(all[0]({ a0: undefined, b0: 1 }).a0)\n`
					})
					const js = await bundle(name, root, {
						config: "./ark-config.js",
						preset: "smallest"
					})
					attest(output(js)).snap("undefined\n")
				})

				it("reads what a computed import reaches", async () => {
					const root = fixture("computed", {
						"types/a.js": types,
						"main.js": `const name = process.argv[2] ?? "a"
import(\`./types/\${name}.js\`).then(({ User }) =>
	console.log(typeof User.assert)
)
`
					})
					await splitBundle(name, root)
					attest(
						spawnSync(process.execPath, [join(root, "out", name, "main.cjs")], {
							encoding: "utf8"
						}).stdout
					).snap("function\n")
				})

				it("reads what a worker it builds reads", async () => {
					const root = fixture("worker", {
						"worker.js": `import { parentPort } from "node:worker_threads"
import { User } from "./types.js"

parentPort.postMessage(typeof User["~standard"].validate)
`,
						"main.js": `import { Worker } from "node:worker_threads"
import { User } from "./types.js"

console.log(User({ name: "" }).name)
new Worker(new URL("./worker.js", import.meta.url))
`
					})
					await splitBundle(name, root)
					const dir = join(root, "out", name)
					attest(
						readdirSync(dir).some(
							file =>
								file !== "main.cjs" &&
								readFileSync(join(dir, file), "utf8").includes("~standard")
						)
					).equals(true)
				})

				// the bundler built a module for each file the specifier can name,
				// so the build reads what they export rather than give up
				const computedImport = (page: string) => ({
					"pages/shown.js": page,
					"main.js": `import { User } from "./types.js"

const load = name => import(\`./pages/\${name}.js\`)
load("shown").then(page =>
	console.log(User({ name: "" }).name, typeof page.shown)
)
`
				})

				const outputOfSplit = async (root: string) => {
					const warnings: string[] = []
					const stats = await built(
						(compilers[name][0] as typeof webpack)(
							configOf(
								name,
								root,
								{},
								{
									output: {
										path: join(root, "out", name),
										filename: "main.cjs",
										chunkFilename: "[name].cjs"
									},
									plugins: [
										compilers[name][1]({ cwd: root }) as never,
										collecting(warnings)
									]
								}
							)
						)
					)
					if (stats?.hasErrors()) throw new Error(stats.toString("errors-only"))
					const dir = join(root, "out", name)
					return {
						warnings,
						keepsStandard: readdirSync(dir).some(file =>
							readFileSync(join(dir, file), "utf8").includes("~standard")
						),
						stdout: spawnSync(process.execPath, ["main.cjs"], {
							cwd: dir,
							encoding: "utf8"
						}).stdout
					}
				}

				it("prunes past an import() of a computed specifier where what it may load exports no validator", async () => {
					const root = fixture(
						"computedImport",
						computedImport(`export const shown = true\n`)
					)
					attest(await outputOfSplit(root)).equals({
						warnings: [],
						keepsStandard: false,
						stdout: " boolean\n"
					})
				})

				it("keeps each member where an import() of a computed specifier may load a validator", async () => {
					const root = fixture(
						"computedImport-validator",
						computedImport(`import { type } from "arktype"

export const shown = type({ shown: "string" })
`)
					)
					attest(await outputOfSplit(root)).equals({
						warnings: [
							"prune: keeping assert, meta, ~standard, methods and withContext, because pages/shown.js exports shown, which a dependency may read. Set assert, meta, ~standard, methods and withContext in members, each true where code reads it, like ~standard where a library validates with it, else false, to build without this warning."
						],
						keepsStandard: true,
						stdout: " function\n"
					})
				})

				it("writes validators that would outweigh arktype for size where its target is a browser", async () => {
					const root = fixture("larger", { "main.js": ranges })
					const warningsOf = async (config: object) => {
						const warnings: string[] = []
						const stats = await built(
							(compilers[name][0] as typeof webpack)(
								configOf(
									name,
									root,
									{},
									{
										...config,
										plugins: [
											compilers[name][1]({ cwd: root }) as never,
											collecting(warnings)
										]
									}
								)
							)
						)
						if (stats?.hasErrors())
							throw new Error(stats.toString("errors-only"))
						return warnings
					}
					attest(await warningsOf({ target: "web" })).equals([
						'precompile: compiled to check fastest, this bundle\'s validators would be about 1.1 times the size of arktype, which they replace, so the build wrote them as calls to checkers they share, as optimize: "size" does. Set optimize: "size", or preset: "smallest" to also create each as its module loads, to build so without this warning and without reading the bundle twice, or optimize: "speed" to compile them.'
					])
					// a server's are left compiled
					attest(await warningsOf({ target: "node" })).equals([])
				})

				it("answers a build its cache kept as one with no cache, whichever file a read moved to", async () => {
					const root = fixture("cached", {
						"reader.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`,
						"main.js": `import "./reader.js"\n`
					})
					const cache = cacheOf(root)
					const uncached = () => bundle(name, root)
					const cold = await bundle(name, root, {}, cache)
					attest(cold.includes("~standard")).equals(false)
					attest(cold).equals(await uncached())
					attest(await bundle(name, root, {}, cache)).equals(cold)
					writeFileSync(join(root, "reader.js"), readsStandard)
					const edited = await bundle(name, root, {}, cache)
					attest(output(edited)).snap("function\n")
					attest(edited).equals(await uncached())
				})

				it("answers a build its cache kept as a loader ahead wrote it", async () => {
					const root = fixture("cachedAhead", {
						"reads.ts": `export default (source: string) => source + 'console.log(typeof User["~standard"].validate)\\n'\n`,
						"main.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`
					})
					const config = (cached: object) => ({
						...cached,
						module: {
							rules: [
								{
									test: /main\.js$/,
									enforce: "pre",
									loader: join(root, "reads.ts")
								}
							]
						}
					})
					const cache = cacheOf(root)
					const cold = await bundle(name, root, {}, config(cache))
					attest(output(cold)).snap("\nfunction\n")
					attest(await bundle(name, root, {}, config(cache))).equals(cold)
				})

				const calling = callingFrom("./types.js")
				const asserting = assertingFrom("./types.js")

				it("answers a build its cache kept as one with no cache, where an edit changes how the program fails", async () => {
					const root = fixture("cachedFailure", { "main.js": calling })
					const cache = cacheOf(root)
					await bundle(name, root, { errors: "none" }, cache)
					writeFileSync(join(root, "main.js"), asserting)
					const edited = await bundle(name, root, { errors: "none" }, cache)
					attest(output(edited)).snap("is invalid\n")
					attest(edited).equals(await bundle(name, root, { errors: "none" }))
				})

				it("reads again as a watch build's file changes", async () => {
					const root = fixture("watched", {
						"reader.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`,
						"main.js": `import "./reader.js"\n`
					})
					const compiler = (compilers[name][0] as typeof webpack)(
						configOf(name, root, {})
					)
					const outputs: string[] = []
					await new Promise<void>((resolve, reject) => {
						const watching = compiler.watch({}, (error, stats) => {
							if (error) return reject(error)
							if (stats?.hasErrors())
								return reject(new Error(stats.toString("errors-only")))
							outputs.push(
								output(readFileSync(join(root, "out", name, "main.js"), "utf8"))
							)
							if (outputs.length === 1)
								writeFileSync(join(root, "reader.js"), readsStandard)
							else watching!.close(() => resolve())
						})
					})
					attest(outputs).equals(["\n", "function\n"])
				})

				it("writes again as a watch build's edit changes how the program fails", async () => {
					const root = fixture("watchedFailure", { "main.js": calling })
					const compiler = (compilers[name][0] as typeof webpack)(
						configOf(name, root, { errors: "none" })
					)
					const bundles: string[] = []
					await new Promise<void>((resolve, reject) => {
						const watching = compiler.watch({}, (error, stats) => {
							if (error) return reject(error)
							if (stats?.hasErrors())
								return reject(new Error(stats.toString("errors-only")))
							bundles.push(
								readFileSync(join(root, "out", name, "main.js"), "utf8")
							)
							if (bundles.length === 1)
								writeFileSync(join(root, "main.js"), asserting)
							else watching!.close(() => resolve())
						})
					})
					attest(output(bundles[1])).snap("is invalid\n")
					attest(bundles[1]).equals(
						await bundle(name, root, { errors: "none" })
					)
				})

				it("names a cycle as a one-off build does after a watch build's edit elsewhere", async () => {
					const m0 = (min: number) =>
						`import { type } from "arktype"\n\nexport const Item0 = type({ count0: "number >= ${min}" })\nexport const samples0 = [[Item0, { count0: -1 }]]\n`
					const root = fixture("watchedNames", {
						"m0.js": m0(0),
						"features.js": `import { scope } from "arktype"\n\nconst $ = scope({ node: { value: "number", "next?": "node" } }).export()\nexport const samples = [[$.node, { value: 1, next: { value: "2" } }]]\n`,
						"main.js": `import { samples0 } from "./m0.js"\nimport { samples } from "./features.js"\n\nfor (const [t, d] of [...samples0, ...samples]) console.log(String(t(d)))\n`
					})
					const compiler = (compilers[name][0] as typeof webpack)(
						configOf(name, root, {})
					)
					const bundles: string[] = []
					await new Promise<void>((resolve, reject) => {
						const watching = compiler.watch({}, (error, stats) => {
							if (error) return reject(error)
							if (stats?.hasErrors())
								return reject(new Error(stats.toString("errors-only")))
							bundles.push(
								readFileSync(join(root, "out", name, "main.js"), "utf8")
							)
							if (bundles.length === 1)
								writeFileSync(join(root, "m0.js"), m0(1000))
							else watching!.close(() => resolve())
						})
					})
					attest(output(bundles[1])).snap(`count0 must be at least 1000
next.value must be a number
`)
					attest(bundles[1]).equals(await bundle(name, root))
				})

				it("prunes each of a multi-compiler's builds by its own reads", async () => {
					const root = fixture("multi", {
						"reads.js": readsStandard,
						"calls.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`
					})
					const configOfEntry = (entry: string) => ({
						...configOf(name, root, {}),
						name: entry,
						entry: `./${entry}.js`,
						output: {
							path: join(root, "out", name),
							filename: `${entry}.js`
						}
					})
					await new Promise<void>((resolve, reject) => {
						const compiler = (compilers[name][0] as unknown as typeof webpack)([
							configOfEntry("reads"),
							configOfEntry("calls")
						] as never)
						compiler.run((error, stats) =>
							compiler.close(() =>
								error ? reject(error)
								: stats?.hasErrors() ?
									reject(new Error(stats.toString("errors-only")))
								:	resolve()
							)
						)
					})
					const emitted = (entry: string) =>
						readFileSync(join(root, "out", name, `${entry}.js`), "utf8")
					attest(output(emitted("reads"))).snap("function\n")
					attest(emitted("calls").includes("~standard")).equals(false)
				})
			})
		}

		// Rspack's child compilations can't load unplugin's virtual modules
		// Rspack has no such hook, as it only adds a module as it makes them
		it("fails where a webpack plugin builds a module once it read them", async () => {
			const root = writeFixture(
				{
					"types.js": types,
					"late.js": readsStandard,
					"main.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`
				},
				tempPath("prunedWebpack", "late")
			)
			const late = {
				apply: (compiler: webpack.Compiler) =>
					compiler.hooks.thisCompilation.tap("late", compilation =>
						compilation.hooks.finishModules.tapAsync("late", (_, done) =>
							compilation.addInclude(
								root,
								compiler.webpack.EntryPlugin.createDependency("./late.js", {
									name: "main"
								}),
								{ name: "main" },
								error => done(error ?? undefined)
							)
						)
					)
			}
			const failure = await bundle(
				"webpack",
				root,
				{},
				{ plugins: [precompile.webpack({ cwd: root }) as never, late as never] }
			).then(
				() => "it built",
				(e: Error) => e.message
			)
			attest(
				failure.includes(
					writeUnseenMessage("a plugin built late.js once it had read them")
				)
			).equals(true)
		})

		it("builds a webpack child compilation's modules whole", async () => {
			const root = writeFixture(
				{
					"types.js": types,
					"child.js": `import { User } from "./types.js"\n\nexport const validate = User["~standard"].validate\n`,
					"main.js": `import { User } from "./types.js"\n\nconsole.log(User({ name: "" }).name)\n`
				},
				tempPath("prunedWebpack", "child")
			)
			const child = {
				apply: (compiler: webpack.Compiler) =>
					compiler.hooks.make.tapAsync("child", (compilation, done) =>
						compilation
							.createChildCompiler("child", { filename: "child.js" }, [
								new compiler.webpack.EntryPlugin(root, "./child.js", {
									name: "child"
								})
							])
							.runAsChild(error => done(error ?? undefined))
					)
			}
			const js = await bundle(
				"webpack",
				root,
				{},
				{
					plugins: [precompile.webpack({ cwd: root }) as never, child as never]
				}
			)
			attest(js.includes("~standard")).equals(false)
			attest(
				readFileSync(join(root, "out", "webpack", "child.js"), "utf8").includes(
					"~standard"
				)
			).equals(true)
		})

		it("builds whole where a define's value is written at build time", async () => {
			const root = writeFixture(
				{
					"types.js": types,
					"main.js": `import { User } from "./types.js"

console.log(READ, String(User({ name: 5 })))
`
				},
				tempPath("prunedWebpack", "webpack", "runtimeValue")
			)
			const warnings: string[] = []
			await bundle(
				"webpack",
				root,
				{},
				{
					plugins: [
						precompile.webpack({ cwd: root }) as never,
						new webpack.DefinePlugin({
							READ: webpack.DefinePlugin.runtimeValue(() => "User.expression")
						}) as never,
						collecting(warnings) as never
					]
				}
			)
			attest(
				warnings.some(warning =>
					warning.includes("define writes READ at build time")
				)
			).equals(true)
		})

		it("fails a build webpack leaves an export it reads unbuilt in", async () => {
			const root = writeFixture(
				{
					"package.json": JSON.stringify({
						type: "module",
						sideEffects: false
					}),
					"types.js": types,
					"main.js": `import { User } from "./types.js"

console.log(String(User({ name: 5 })))
`
				},
				tempPath("prunedWebpack", "webpack", "forgets")
			)
			// as a webpack that came to defer them otherwise might
			const forgets = {
				apply: (compiler: webpack.Compiler) =>
					compiler.hooks.thisCompilation.tap("forgets", compilation =>
						compilation.hooks.rebuildModule.tap("forgets", module =>
							(
								compilation as unknown as {
									_lazyBarrels: { _modules: WeakMap<object, unknown> }
								}
							)._lazyBarrels._modules.delete(module)
						)
					)
			}
			const error: Error = await bundle(
				"webpack",
				root,
				{},
				{
					plugins: [
						precompile.webpack({ cwd: root }) as never,
						forgets as never
					]
				}
			).then(
				() => new Error("built"),
				e => e
			)
			attest(
				error.message.includes(writeUnbuiltReadMessage("types.js", "User"))
			).equals(true)
		})
	})

	describe("programAsBuilt", () => {
		const moduleOf = (
			id: string | undefined,
			source?: string | null,
			...imports: BuiltImport[]
		): BuiltModule => ({
			id,
			source,
			transformed: true,
			mappings: undefined,
			imports
		})

		const importOf = (
			specifier: string | undefined,
			target: BuiltModule
		): BuiltImport => ({ specifier, isDynamic: false, target })

		const readOf = (...entries: BuiltModule[]) =>
			programAsBuilt("1", entries, {
				isTransformed: id => !id.includes("node_modules"),
				cwd: "/app"
			})

		it("refuses a file built from two codes", () => {
			attest(readOf(moduleOf("/app/a.ts", null))).equals(
				"it built a.ts from two codes"
			)
			attest(
				readOf(moduleOf("/app/a.ts", ""), moduleOf("/app/a.ts", "export {}"))
			).equals("it built a.ts from two codes")
		})

		it("refuses a specifier a module imports as two files", () => {
			const source = `import "./c.ts"`
			attest(
				readOf(
					moduleOf(
						"/app/a.ts",
						source,
						importOf("./c.ts", moduleOf("/app/one/c.ts", "")),
						importOf("./c.ts", moduleOf("/app/two/c.ts", ""))
					)
				)
			).equals(`a.ts imports "./c.ts" as both one/c.ts and two/c.ts`)
		})

		it("refuses a module it can't read or parse", () => {
			attest(readOf(moduleOf("/app/a.ts"))).equals("a.ts can't be read")
			attest(readOf(moduleOf("/app/a.ts", "const"))).equals(
				"a.ts:1:6 can't be parsed"
			)
		})

		it("exposes what a generated module, or an import its text doesn't name, reaches", () => {
			const read = readOf(
				moduleOf(
					undefined,
					undefined,
					importOf("./page.ts", moduleOf("/app/page.ts", ""))
				),
				moduleOf(
					"/app/main.ts",
					`import "./named.ts"`,
					importOf("./named.ts", moduleOf("/app/named.ts", "")),
					importOf("./added.ts", moduleOf("/app/added.ts", "")),
					importOf(undefined, moduleOf("/app/unnamed.ts", ""))
				)
			)
			attest(typeof read !== "string" && read.exposed).equals([
				"/app/added.ts",
				"/app/page.ts",
				"/app/unnamed.ts"
			])
		})

		it("writes no program as one chunk where one imports another dynamically", () => {
			const read = readOf(
				moduleOf("/app/main.ts", `import("./lazy.ts")`, {
					specifier: "./lazy.ts",
					isDynamic: true,
					target: moduleOf("/app/lazy.ts", "")
				})
			)
			if (typeof read === "string") throw new Error(read)
			attest(read.dynamicImports).equals(["/app/lazy.ts"])
			attest(read.isOneChunk).equals(false)
		})

		it("reads what a dependency imports, not the dependency", () => {
			const read = readOf(
				moduleOf(
					"/app/main.ts",
					`import "dep"`,
					importOf(
						"dep",
						moduleOf(
							"/app/node_modules/dep/index.js",
							undefined,
							importOf("../../held.ts", moduleOf("/app/held.ts", ""))
						)
					)
				)
			)
			if (typeof read === "string") throw new Error(read)
			attest(Object.keys(read.modules)).equals(["/app/held.ts", "/app/main.ts"])
			attest(read.exposed).equals(["/app/held.ts"])
			attest(read.isOneChunk).equals(false)
		})

		it("answers alike however the bundler found its modules", () => {
			const reading = (reversed: boolean) => {
				const imports = [
					importOf("./a.ts", moduleOf("/app/a.ts", "")),
					importOf("./b.ts", moduleOf("/app/b.ts", ""))
				]
				return readOf(
					moduleOf(
						"/app/main.ts",
						`import "./a.ts"\nimport "./b.ts"`,
						...(reversed ? imports.reverse() : imports)
					)
				)
			}
			attest(JSON.stringify(reading(true))).equals(
				JSON.stringify(reading(false))
			)
		})
	})

	describe("hosts that can't prune", () => {
		// prune: true as ark.json sets it, read from beside package.json
		const settled = writeFixture(
			{
				"package.json": "{}",
				"ark.json": JSON.stringify({ precompile: { prune: true } })
			},
			tempPath("prunedSettings")
		)

		const refusals = (refuse: (opts: PrecompileUnpluginOptions) => unknown) =>
			[{ prune: true }, { cwd: settled }].map(opts => {
				try {
					refuse(opts)
				} catch (e) {
					return (e as Error).message
				}
			})

		it("refuses it with Node's driver", () => {
			attest(refusals(register)).equals([
				writePruneHostMessage("Node"),
				writePruneHostMessage("Node")
			])
		})

		it("refuses it with Bun's plugin", () => {
			attest(refusals(bunPlugin)).equals([
				writePruneHostMessage("Bun"),
				writePruneHostMessage("Bun")
			])
		})

		it("refuses it with Turbopack's loader", () => {
			attest(
				refusals(opts =>
					turbopack.call(
						{
							getOptions: () => opts,
							resourcePath: "a.ts",
							addDependency: () => {}
						} as never,
						""
					)
				)
			).equals([
				writePruneHostMessage("a loader outside `next build`"),
				writePruneHostMessage("a loader outside `next build`")
			])
		})

		it("refuses it with ark emit", () => {
			attest(refusals(emitPrecompiled)).equals([
				writePruneHostMessage("ark emit"),
				writePruneHostMessage("ark emit")
			])
			for (const { stderr, status } of [
				runCli(fromHere(), "--emit", "--prune"),
				runCli(settled, "--emit")
			]) {
				attest(status).equals(2)
				attest(stderr.startsWith(writePruneHostMessage("ark emit"))).equals(
					true
				)
			}
		})

		it("lets ark check a build that prunes", () => {
			for (const { stdout, status } of [
				runCli(settled, "--check", "--prune"),
				runCli(settled, "--check")
			]) {
				attest([status, stdout]).equals([
					0,
					"0 sites in 0 files: 0 accepted (100.0%)\n"
				])
			}
		})
	})

	describe("fromJsonSchema and Object.freeze/seal on Types", () => {
		it("precompiles fromJsonSchema and Object.freeze/seal cleanly across speed, smallest, prune, ark check and eslint", async () => {
			const main = `import { fromJsonSchema, type } from "arktype"

export const Tags = fromJsonSchema({
	type: "array",
	items: { type: "string" }
})
export const FrozenA = Object.freeze(type({ a: "string" }))
const T = type({ b: "number" })
export const FrozenB = Object.freeze(T)
export const SealedB = Object.seal(T)
export const NonExtB = Object.preventExtensions(T)

const out = Tags(["a", "b"])
const mapped = out instanceof type.errors ? [] : out.map(s => s.toUpperCase())
const bad = Tags["~standard"].validate([1])
const issues = "issues" in bad && bad.issues ? bad.issues.map(i => i.message) : []
const stdSchema = Tags["~standard"].jsonSchema.input({ target: "draft-2020-12" })
const directSchema = Tags.toJsonSchema()

console.log(
	JSON.stringify({
		mapped,
		issues,
		stdType: stdSchema.type,
		directType: directSchema.type,
		aOk: FrozenA({ a: "hi" }),
		aBad: FrozenA({ a: 1 }) instanceof type.errors,
		bOk: FrozenB({ b: 42 }),
		bBad: FrozenB({ b: "x" }) instanceof type.errors,
		sealedOk: SealedB.allows({ b: 1 }),
		nonExtOk: NonExtB.allows({ b: 2 }),
		isFrozen: Object.isFrozen(FrozenA),
		isSealed: Object.isSealed(SealedB),
		isExtensible: Object.isExtensible(NonExtB)
	})
)
`
			const root = writeFixture(
				{ "package.json": `{"type":"module"}`, "main.ts": main },
				tempPath("prune", "fromJsonSchema-freeze")
			)
			const expected = runPlain(root)
			attest(JSON.parse(expected)).snap({
				mapped: ["A", "B"],
				issues: ["must be a string"],
				stdType: "array",
				directType: "array",
				aOk: { a: "hi" },
				aBad: true,
				bOk: { b: 42 },
				bBad: true,
				sealedOk: true,
				nonExtOk: true,
				isFrozen: true,
				isSealed: true,
				isExtensible: false
			})
			for (const opts of [
				{ prune: true },
				{ preset: "smallest", prune: true }
			] as PrecompileUnpluginOptions[]) {
				const { outputFiles } = await build({
					entryPoints: [join(root, "main.ts")],
					bundle: true,
					write: false,
					format: "esm",
					conditions: ["ark-ts", "production"],
					logLevel: "silent",
					plugins: [
						precompile.esbuild({
							cwd: root,
							conditions: ["ark-ts", "production"],
							...opts
						})
					]
				})
				attest(run(outputFiles![0].text)).equals(expected)
			}
			const check = runCli(root, "--check", "--prune")
			attest([check.status, check.stderr]).equals([0, ""])
			const linted = new Linter({ configType: "flat", cwd: root }).verify(
				main,
				[configs.recommended],
				{ filename: join(root, "main.ts") }
			)
			attest(linted).equals([])
		}).timeout(120_000)

		it("bakes introspection in the defining module when an exported Type is frozen/sealed under freeze: false per-module mode", () => {
			const files = {
				"/a.ts": `import { type } from "arktype"
export const FrozenUser = Object.freeze(type({ name: "string" }))
const Base = type({ count: "number" })
Object.seal(Base)
export const SealedCount = Base
export const NonExtFlag = type({ ok: "boolean" })
Object.preventExtensions(NonExtFlag)
`,
				"/b.ts": `import { FrozenUser, NonExtFlag, SealedCount } from "./a.ts"
console.log(JSON.stringify({
	frozen: FrozenUser.toJsonSchema().type,
	sealed: SealedCount.toJsonSchema().type,
	nonExt: NonExtFlag.toJsonSchema().type,
	ok: FrozenUser.allows({ name: "Ada" })
}))
`
			}
			const compiler = new Precompiler(memoryHost(files), {
				cwd: "/",
				freeze: false,
				inline: true
			})
			const outA = compiler.precompile(files["/a.ts"], "/a.ts")
			const outB = compiler.precompile(files["/b.ts"], "/b.ts")
			attest([outA.diagnostics, outB.diagnostics]).equals([[], []])
			// importer must not emit a deferred bakeInto wrapper for frozen/sealed/non-extensible exports
			attest(outB.code.includes("bakeInto")).equals(false)
			const dir = writeFixture(
				{
					"package.json": `{"type":"module"}`,
					"a.js": outA.code,
					"b.js": outB.code.replace("./a.ts", "./a.js")
				},
				tempPath("prune", "freeze-false-per-module")
			)
			const res = spawnSync(
				process.execPath,
				["--conditions", "ark-ts", join(dir, "b.js")],
				{ cwd: dir, encoding: "utf8" }
			)
			attest([res.status, res.stderr, JSON.parse(res.stdout)]).equals([
				0,
				"",
				{ frozen: "object", sealed: "object", nonExt: "object", ok: true }
			])
		})
	})
})
