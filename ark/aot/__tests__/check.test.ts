import { attest, contextualize } from "@ark/attest"
import { fromHere } from "@ark/fs"
import {
	check,
	writeMissingTsconfigMessage,
	writeNoSourcesMessage,
	writeSkippedSourcesMessage
} from "@ark/aot/internal/check.ts"
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { runCli, tempDir, writeFixture } from "./utils.ts"

const cwd = fromHere("checked")

const arktypeVersion: string = JSON.parse(
	readFileSync(fromHere("..", "..", "type", "package.json"), "utf8")
).version

contextualize(function (this: Mocha.Suite) {
	// most tests run the CLI, a fresh process that loads arktype and the precompiler
	this.timeout(60_000)

	it("fails a site that throws a ParseError", () => {
		const root = writeFixture({
			"main.ts": `import { type } from "arktype"\nexport const A = type("string & number")\nexport const B = type("string")\n`
		})
		attest(check([], { cwd: root }).lines).snap([
			'main.ts:2:18  type("string & number") throws a ParseError\n  Intersection of string and number results in an unsatisfiable type\n  Fix the definition, which throws the same ParseError at runtime, or set allowUnsafe: true to build anyway, with a warning.',
			"main.ts:3:18  accepted",
			"2 sites in 1 file: 1 accepted (50.0%)"
		])
		attest(check([], { cwd: root, allowUnsafe: true }).lines).snap([
			'main.ts:2:18  type("string & number") throws a ParseError\n  Intersection of string and number results in an unsatisfiable type\n  Fix the definition, which throws the same ParseError at runtime.',
			"main.ts:2:18  accepted",
			"main.ts:3:18  accepted",
			"2 sites in 1 file: 2 accepted (100.0%)"
		])
	})

	it("accepts a tuple expression spread as declare<X>().type's arguments", () => {
		const root = writeFixture({
			"main.ts": `import { type } from "arktype"
const A = type({ kind: "'a'" })
const B = type({ kind: "'b'" })
export const Letter = type.declare<"a" | "b">().type("===", "a", "b")
export const Kind = type.declare<{ kind: "a" } | { kind: "b" }>().type(A, "|", B)
`
		})
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:11  accepted",
			"main.ts:3:11  accepted",
			"main.ts:4:23  accepted",
			"main.ts:5:21  accepted",
			"4 sites in 1 file: 4 accepted (100.0%)"
		])
	})

	it("accepts reading a validator's errors by path", () => {
		const root = writeFixture({
			"main.ts": `import { byAncestorPath, byPath, flatByPath, flatMessagesByPath, lineOf, messageIn, type } from "arktype"
const User = type({ name: "string" })
export const read = (data: unknown) => {
	const out = User(data)
	return out instanceof type.errors ?
			[byPath(out), flatByPath(out), flatMessagesByPath(out), byAncestorPath(out), out.issues.map(lineOf)]
		:	out
}
export const translate = (data: unknown) => {
	const out = User(data)
	return out instanceof type.errors ? messageIn(out.issues[0], {} as never) : out
}
`
		})
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:14  accepted",
			'main.ts:11:38  messageIn(out.issues[0], {} as never) calls messageIn, which arktype/runtime doesn\'t export\n  Read `out.issues[0].message`, which a standalone validator writes in English, or build with runtime: "arktype" to write it in a locale.',
			"1 site in 1 file: 1 accepted (100.0%), 1 error outside a site"
		])
	})

	it("reads errors off a Type chained from a keyword of type", () => {
		const root = writeFixture({
			"main.ts": `import { type } from "arktype"
const Digits = type.string.matching(/^\\d+$/, "Digits only")
const Amount = type.number.moreThan(0, "Enter an amount")
export const digits = (data: unknown) => {
	const out = Digits(data)
	return out instanceof type.errors ? out.issues[0]?.message : out
}
export const amount = (data: unknown) => {
	const out = Amount(data)
	return out instanceof type.errors ? out.issues[0]?.message : out
}
export const name = (data: unknown) => {
	const out = type.string(data)
	return out instanceof type.errors ? out.issues[0]?.message : out
}
`
		})
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:16  accepted",
			"main.ts:3:16  accepted",
			"main.ts:13:14  accepted",
			"3 sites in 1 file: 3 accepted (100.0%)"
		])
	})

	it("checks a fixture as its own project under a directory reading options", () => {
		// as a temp dir holding a package.json and a config calling the plugin
		const parent = writeFixture({
			"package.json": `{ "dependencies": { "puppeteer": "1" } }`,
			"base.ts": `import { precompile } from "@ark/aot/unplugin"\nexport const configOf = opts => ({ plugins: [precompile.vite({ ...opts })] })\n`
		})
		const root = writeFixture(
			{
				"main.ts": `import { type } from "arktype"\nexport const A = type("string")\n`
			},
			tempDir("ark-precompile-", parent)
		)
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:18  accepted",
			"1 site in 1 file: 1 accepted (100.0%)"
		])
	})

	it("reads a module whose only arktype import is arktype/codecs", () => {
		const root = writeFixture({
			"main.ts": `import { codec } from "arktype/codecs"\nexport const EpochMs = codec("number.integer", "Date", {\n\tdecode: n => new Date(n),\n\tencode: d => d.getTime()\n})\n`
		})
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:24  accepted",
			"1 site in 1 file: 1 accepted (100.0%)"
		])
	})

	it("reads a module whose only arktype import is arktype/graph", () => {
		const root = writeFixture({
			"main.ts": `import { graph } from "arktype/graph"\nconst Ts = graph({ iso: "string.date.iso", ms: "number.integer", date: "Date" })\n\t.edge("iso", "date", { to: s => new Date(s), from: d => d.toISOString() })\n\t.edge("ms", "date", { to: n => new Date(n), from: d => d.getTime() })\nexport const IsoToMs = Ts.project("iso", "ms")\n`
		})
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:12  accepted",
			"main.ts:5:24  accepted",
			"2 sites in 1 file: 2 accepted (100.0%)"
		])
	})

	it("skips the output of a project, not a source directory named like it", () => {
		const site = `import { type } from "arktype"\nexport const A = type("string")\n`
		const root = writeFixture({
			"package.json": "{}",
			"main.ts": site,
			"dist/main.js": site,
			"out/main.js": site,
			"build/nested/main.js": site,
			// a workspace package's output, beside its own manifest
			"packages/lib/package.json": "{}",
			"packages/lib/dist/main.js": site,
			// source, which the bundler transforms too
			"src/build/schema.ts": site,
			"src/out/schema.ts": site,
			"src/dist/schema.ts": site
		})
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:18  accepted",
			"src/build/schema.ts:2:18  accepted",
			"src/dist/schema.ts:2:18  accepted",
			"src/out/schema.ts:2:18  accepted",
			"4 sites in 4 files: 4 accepted (100.0%)"
		])
		// named, as a directory or by a file in it, as a glob finds it
		attest(check(["src/build"], { cwd: root }).files).equals(1)
		attest(check(["src/build/schema.ts"], { cwd: root }).files).equals(1)
		attest(() => check(["dist"], { cwd: root })).throws(
			writeSkippedSourcesMessage(["dist"])
		)
		attest(() => check(["packages/lib"], { cwd: root })).throws(
			writeSkippedSourcesMessage(["packages/lib"])
		)
	})

	it("skips a directory only where a tsconfig.json sits beside it", () => {
		const site = `import { type } from "arktype"\nexport const A = type("string")\n`
		const root = writeFixture({
			"app/tsconfig.json": "{}",
			"app/build/main.ts": site,
			"scripts/build/main.ts": site
		})
		attest(check([], { cwd: root }).lines).snap([
			"scripts/build/main.ts:2:18  accepted",
			"1 site in 1 file: 1 accepted (100.0%)"
		])
	})

	it("reads the scripts in a directory named like a script", () => {
		const site = `import { type } from "arktype"\nexport const A = type("string")\n`
		const root = writeFixture({
			"package.json": "{}",
			"src/schema.ts": site,
			"src/widgets/Download.tsx/index.tsx": site
		})
		const expected = [
			"src/schema.ts:2:18  accepted",
			"src/widgets/Download.tsx/index.tsx:2:18  accepted",
			"2 sites in 2 files: 2 accepted (100.0%)"
		]
		attest(check(["src"], { cwd: root }).lines).equals(expected)
		attest(check(["src/**"], { cwd: root }).lines).equals(expected)
		attest(check([], { cwd: root }).lines).equals(expected)
	})

	it("writes a report larger than a pipe's buffer whole", () => {
		const definitions = Array.from(
			{ length: 20 },
			(_, i) => `export const T${i} = type({ name: "strin" })`
		)
		const files: Record<string, string> = { "package.json": "{}" }
		for (let i = 0; i < 20; i++) {
			files[`src/f${i}.ts`] =
				`import { type } from "arktype"\n${definitions.join("\n")}\n`
		}
		const root = writeFixture(files)
		// spawnSync reads stdout through a pipe
		const json = runCli(root, "--check", "src", "--json")
		attest(json.status).equals(1)
		attest(json.stdout.length > 131072).equals(true)
		attest(JSON.parse(json.stdout).errors).equals(400)
		const text = runCli(root, "--check", "src")
		attest(text.status).equals(1)
		attest(text.stdout.trimEnd().split("\n").pop()).equals(
			"400 sites in 20 files: 0 accepted (0.0%)"
		)
	})

	it("resolves past a tsconfig it cannot load", () => {
		attest(check([], { cwd: fromHere("unloadableTsconfig") }).lines).snap([
			"site.ts:4:21  accepted",
			"1 site in 2 files: 1 accepted (100.0%)"
		])
	})

	it("applies a tsconfig's paths to a file its include leaves out", () => {
		// as esbuild, Bun and a bundler's alias for the same names do, though
		// TypeScript applies them only to what the tsconfig includes
		const root = writeFixture({
			"tsconfig.json": `{ "compilerOptions": { "paths": { "@app/*": ["./src/*"] } }, "include": ["src"] }`,
			"src/user.ts": `import { type } from "arktype"\nexport const User = type({ name: "string" })\n`,
			"tests/user.test.ts": `import { type } from "arktype"\nimport { User } from "@app/user.ts"\nexport const Users = type({ users: User.array() })\n`
		})
		attest(check([], { cwd: root }).lines).snap([
			"src/user.ts:2:21  accepted",
			"tests/user.test.ts:3:22  accepted",
			"2 sites in 2 files: 2 accepted (100.0%)"
		])
	})

	it("reports a refused definition once, naming it where another composes it", () => {
		const root = writeFixture({
			"limits.ts": `import { type } from "arktype"\nexport const Limited = type(\`string <= \${Number(process.env.MAX)}\`)\n`,
			"main.ts": `import { type } from "arktype"\nimport { Limited } from "./limits.ts"\nexport const A = Limited.array()\nexport const B = type({ b: Limited })\n`
		})
		attest(check([], { cwd: root }).lines).snap([
			"limits.ts:2:24  type(`string <= ${Number(process.env.MAX)}`) cannot be precompiled\n  `process` is a global the build does not read\n  Replace `process.env.MAX` with a value the build can read, like a literal or a const holding one, or put // @ark-runtime on the line before the definition, so arktype defines it at runtime.",
			"main.ts:3:18  Limited.array composes `Limited`, which can't be precompiled\n  `Limited` is imported from limits.ts\n  `process` is a global the build does not read\n  Fix the definition it composes, as that one's report says, and the build precompiles this one with it.",
			"main.ts:4:18  type({ b: Limited }) cannot be precompiled\n  `Limited` is imported from limits.ts\n  `process` is a global the build does not read\n  Fix the definition it composes, as that one's report says, and the build precompiles this one with it.",
			"2 sites in 2 files: 0 accepted (0.0%), 1 error outside a site"
		])
	})

	it("says where an island can't define what a runtime value defines", () => {
		const root = writeFixture({
			"main.ts": `import { type } from "arktype"
const Address = type({ line1: "string" })
declare const useSaved: () => string
const useLimit = () => {
	const limit = useSaved()
	if (!limit) throw new Error("no limit")
	return limit.length
}
export const Form = () => {
	const limit = useLimit()
	return type({ address: Address, note: \`string <= \${limit}\` })
}
export const Field = () => type(\`string <= \${useLimit()}\`)
`
		})
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:17  accepted",
			'main.ts:11:9  type({ address: Address, note: `string <= ${limit}` }) cannot be precompiled\n  `limit` is `useLimit()` (main.ts:10:8)\n  `useLimit()` calls a hook, whose result is known only as a component renders\n  Replace `useLimit()` with a value the build can read, like a literal or a const holding one, or build with runtime: "arktype", so arktype defines it at runtime. A // @ark-runtime island can\'t define this one alone, as what it composes is precompiled.',
			"main.ts:13:28  type(`string <= ${useLimit()}`) cannot be precompiled\n  `useLimit()` calls a hook, whose result is known only as a component renders\n  Replace `useLimit()` with a value the build can read, like a literal or a const holding one, or put // @ark-runtime on the line before the definition, so arktype defines it at runtime.",
			"3 sites in 1 file: 1 accepted (33.3%)"
		])
	})

	it("reads what only types a value as data", () => {
		// a Type reads undefined for \`infer\` as a validator does, and what's
		// typed by it is data however deep the path
		const root = writeFixture({
			"main.ts": `import { type } from "arktype"
export const Group = type({ name: "string", cards: type({ id: "string" }).array() })
export const defaults = { values: Group.infer }
interface Props {
	name: typeof Group.infer.name
	cards: typeof Group.infer.cards
}
export const idsOf = ({ cards }: Props) => cards.map(card => card.id)
type Cards = typeof Group.inferIn.cards
export const firstOf = (cards: Cards) => cards.filter(card => card.id)[0]
`
		})
		attest(check([], { cwd: root }).lines).snap([
			"main.ts:2:22  accepted",
			"1 site in 1 file: 1 accepted (100.0%)"
		])
	})

	it("reads a module binding no Type as one that holds none", () => {
		// each reads members named like a Type's off values it can't follow,
		// which are data where no import binds a Type
		const root = writeFixture({
			"schemas.ts": `import { type } from "arktype"
export const Shape = type({ size: "number" })
export type Shape = typeof Shape.infer
export type ShapeSchema = typeof Shape
export const SIZES = [1, 2] as const
`,
			"panel.ts": `import type { Shape } from "./schemas.ts"
class Component<P> {
	declare props: P
}
export class Panel extends Component<{ shape: Shape; label: string }> {
	render() {
		const { label } = this.props
		return label + this.props.shape.size
	}
}
`,
			"sizes.ts": `import { SIZES, type Shape } from "./schemas.ts"
export const labelsOf = (shapes: Shape[], each: (item: any) => string) =>
	shapes.map(shape => each(shape) + SIZES.length)
export const labelOf = (run: (read: (item: any) => string) => string) =>
	run(item => item.label)
`,
			// one reading a Type it imports may hold it anywhere
			"held.ts": `import { Shape } from "./schemas.ts"
const held: any = { schema: Shape }
export const nullable = () => held.schema.or("null")
`,
			// a value import queried by typeof or an exported Type alias is still checked
			"queried.ts": `import { Shape } from "./schemas.ts"
export function nullable(t: typeof Shape) {
	let n = t.or("null")
	return n
}
`,
			"aliased.ts": `import type { ShapeSchema } from "./schemas.ts"
export function nullable(t: ShapeSchema) {
	let n = t.or("null")
	return n
}
`
		})
		attest(check([], { cwd: root }).lines).snap([
			'aliased.ts:3:10  t.or reads or, which a standalone validator lacks\n  `t` is a parameter of nullable, so it may be a Type, which the standalone runtime replaces with a validator\n  Make nullable a Generic, which the build precompiles where it\'s called: `const nullable = type("<t>", "t | null")`.',
			"held.ts:3:31  accepted",
			'queried.ts:3:10  t.or reads or, which a standalone validator lacks\n  `t` is a parameter of nullable, so it may be a Type, which the standalone runtime replaces with a validator\n  Make nullable a Generic, which the build precompiles where it\'s called: `const nullable = type("<t>", "t | null")`.',
			"schemas.ts:2:22  accepted",
			"2 sites in 6 files: 2 accepted (100.0%), 2 errors outside a site"
		])
	})

	it("reports refusals while writing a site", () => {
		attest(
			check([], {
				cwd: fromHere("calledHoles"),
				config: "config.ts"
			}).lines
		).snap([
			"main.ts:6:18  type(\"string\").narrow(() => lenient) can't be precompiled yet\n  arktype calls `() => lenient` (main.ts:6:40)\n  Standalone builds can't precompile every definition yet. Put // @ark-runtime on the line before it, so arktype defines it at runtime.",
			"main.ts:8:29  accepted",
			"2 sites in 2 files: 1 accepted (50.0%)"
		])
	})

	it("refuses text a standalone validator can't write", () => {
		attest(
			check([], { cwd: fromHere("unwritten"), config: "config.ts" }).lines
		).snap([
			'main.ts:5:23  scope( { T: "string" }, { domain: { message: "no" } } ).exp… can\'t be precompiled yet\n  a scope\'s configured domain message can\'t be precompiled to a standalone validator\n  A standalone validator writes text configured for a code only from configure(). Configure it there, or on each Type with .configure(), or build with runtime: "arktype".',
			'main.ts:9:25  type("string").narrow(isLong) can\'t be precompiled yet\n  a configured predicate message that a narrow or morph raises can\'t be precompiled to a standalone validator\n  A standalone validator writes what a narrow or morph raises from what it passes to ctx.reject(). Pass the text there, or build with runtime: "arktype".',
			"main.ts:10:22  type(\"string | number\").configure({ message: ctx => `${ctx.… can't be precompiled yet\n  `number | string`'s message writer, which reads each branch's errors can't be precompiled to a standalone validator\n  A standalone validator keeps no union branch's errors. Configure the text as a string, or build with runtime: \"arktype\".",
			"3 sites in 2 files: 0 accepted (0.0%)"
		])
	})

	it("rejects configured errors other than the build's", () => {
		attest(
			([undefined, "first"] as const).map(
				errors =>
					check([], {
						cwd: fromHere("firstConfigured"),
						config: "config.ts",
						errors
					}).lines
			)
		).snap([
			[
				'config.ts:4:1  arktype is configured with errors: "first", where the build\'s errors are "all"\n  Build with the errors arktype is configured with, in ark.json: { "precompile": { "errors": "first" } }',
				"main.ts:4:21  accepted",
				'scoped.ts:5:18  scope({ U: { b: "number" } }, { errors: "none" }) can\'t be precompiled yet\n  arktype is configured with errors: "none", where the build\'s errors are "all"\n  Build with the errors arktype is configured with, in ark.json: { "precompile": { "errors": "none" } }, or leave errors out of the Scope\'s configuration.',
				"2 sites in 3 files: 1 accepted (50.0%), 1 error outside a site"
			],
			[
				"main.ts:4:21  accepted",
				'scoped.ts:5:18  scope({ U: { b: "number" } }, { errors: "none" }) can\'t be precompiled yet\n  arktype is configured with errors: "none", where the build\'s errors are "first"\n  Build with the errors arktype is configured with, in ark.json: { "precompile": { "errors": "none" } }, or leave errors out of the Scope\'s configuration.',
				"2 sites in 3 files: 1 accepted (50.0%)"
			]
		])
	})

	it("requires the import arktype requires for a configured errors", () => {
		attest(
			check([], {
				cwd: fromHere("unimported"),
				config: "config.ts",
				errors: "first"
			}).lines
		).snap([
			'config.ts:3:1  errors: "first" requires import "arktype/errors"\n  Import "arktype/errors" in the config module, as arktype throws creating a Type without it.',
			"main.ts:4:18  accepted",
			"1 site in 2 files: 1 accepted (100.0%), 1 error outside a site"
		])
	})

	it("rejects other configured mutatesInput", () => {
		attest(
			([undefined, true] as const).map(
				mutatesInput =>
					check([], {
						cwd: fromHere("mutatingConfigured"),
						config: "config.ts",
						mutatesInput
					}).lines
			)
		).snap([
			[
				'config.ts:4:1  arktype is configured with mutatesInput: true, where the build\'s mutatesInput is false\n  Build with the mutatesInput arktype is configured with, in ark.json: { "precompile": { "mutatesInput": true } }',
				"main.ts:4:21  accepted",
				'scoped.ts:5:18  scope({ U: { b: "string.trim" } }, { mutatesInput: "always"… can\'t be precompiled yet\n  arktype is configured with mutatesInput: "always", where the build\'s mutatesInput is false\n  Build with the mutatesInput arktype is configured with, in ark.json: { "precompile": { "mutatesInput": "always" } }, or leave mutatesInput out of the Scope\'s configuration.',
				"2 sites in 3 files: 1 accepted (50.0%), 1 error outside a site"
			],
			[
				"main.ts:4:21  accepted",
				'scoped.ts:5:18  scope({ U: { b: "string.trim" } }, { mutatesInput: "always"… can\'t be precompiled yet\n  arktype is configured with mutatesInput: "always", where the build\'s mutatesInput is true\n  Build with the mutatesInput arktype is configured with, in ark.json: { "precompile": { "mutatesInput": "always" } }, or leave mutatesInput out of the Scope\'s configuration.',
				"2 sites in 3 files: 1 accepted (50.0%)"
			]
		])
	})

	it("refuses a Node too old for it", () => {
		const { status, stderr } = spawnSync(
			process.execPath,
			[
				"--conditions",
				"ark-ts",
				"--import",
				'data:text/javascript,Object.defineProperty(process.versions, "node", { value: "22.11.0" })',
				fromHere("..", "cli.ts"),
				"--check"
			],
			{ cwd, encoding: "utf8" }
		)
		attest([status, stderr]).equals([
			1,
			"@ark/aot needs Node 22.12 or later (this is 22.11.0)\n"
		])
	})

	it("fails where a build would, or under a rate", () => {
		attest(runCli(cwd, "--check").status).equals(1)
		attest(runCli(cwd, "--check", "--fail-under", "50").status).equals(0)
		attest(runCli(cwd, "--check", "--fail-under", "60").status).equals(1)
		const cached = runCli(cwd, "--check", "--runtime", "arktype", "forms.ts")
		// a build with runtime: "arktype" only warns
		attest(cached.status).equals(0)
		attest(cached.stdout).snap(`forms.ts:4:21  accepted
forms.ts:11:16  type(\`string <= \${limit}\`) cannot be precompiled
  \`limit\` is a parameter of makeField (forms.ts:9:27); its value is known only at runtime
  With runtime: "arktype", arktype defines this at runtime.
forms.ts:17:16  type(\`string <= \${limit}\`) cannot be precompiled
  \`limit\` is a parameter of makeRuntimeField (forms.ts:15:34); its value is known only at runtime
  With runtime: "arktype", arktype defines this at runtime.
3 sites in 1 file: 1 accepted (33.3%)
`)
	})

	it("warns as a production bundle would where it can't prune", () => {
		const root = writeFixture({
			"types.ts": `import { type } from "arktype"\nexport const User = type({ name: "string" })\n`,
			"main.ts": `import { User } from "./types.ts"\nconst pages = import.meta.glob("./pages/*.ts")\nUser({})\n`,
			"types.test.ts": `import { User } from "./types.ts"\nconsole.log(User)\n`
		})
		const { NODE_ENV } = process.env
		process.env.NODE_ENV = "production"
		try {
			attest(check([], { cwd: root }).lines).snap([
				"types.ts:2:21  accepted",
				"prune: off, because main.ts:2:15 reads import.meta.glob, which may load modules it can't name, so the build keeps every member of its validators. Set prune: false to build them whole without this warning.",
				"1 site in 3 files: 1 accepted (100.0%)"
			])
			// a test isn't in the bundle
			writeFileSync(
				join(root, "main.ts"),
				`import { User } from "./types.ts"\nUser({})\n`
			)
			attest(check([], { cwd: root }).lines).snap([
				"types.ts:2:21  accepted",
				"1 site in 3 files: 1 accepted (100.0%)"
			])
		} finally {
			if (NODE_ENV === undefined) delete process.env.NODE_ENV
			else process.env.NODE_ENV = NODE_ENV
		}
	})

	it("names the components only the build checks", () => {
		const root = writeFixture({
			"src/types.ts": `import { type } from "arktype"\nexport const User = type({ name: "string" })\n`,
			"src/Form.svelte": `<script>\n\timport { User } from "./types.ts"\n</script>\n\n<p>{User({}) instanceof Error}</p>\n`,
			"src/Page.vue": `<script setup>\nimport Form from "./Form.vue"\n</script>\n`,
			"src/Static.astro": `<p>no imports</p>\n`
		})
		attest(check(["src/**/*.ts"], { cwd: root }).lines).snap([
			"src/types.ts:2:21  accepted",
			"src/Form.svelte and 1 other component aren't checked here, as the build checks a component once its framework compiles it",
			"1 site in 1 file: 1 accepted (100.0%)"
		])
		attest(check([], { cwd: root, runtime: "arktype" }).lines).snap([
			"src/types.ts:2:21  accepted",
			"1 site in 1 file: 1 accepted (100.0%)"
		])
	})

	it("fails where a dependency resolves arktype to a copy of its own", () => {
		const arktype = (version: string) => ({
			"package.json": JSON.stringify({
				name: "arktype",
				version,
				type: "module",
				exports: { ".": "./index.js", "./runtime": "./index.js" }
			}),
			"index.js": "export const type = () => {}\nexport class ArkErrors {}\n"
		})
		const at = (dir: string, files: Record<string, string>) =>
			Object.fromEntries(
				Object.entries(files).map(([path, text]) => [`${dir}/${path}`, text])
			)
		const root = writeFixture({
			...at("node_modules/arktype", arktype(arktypeVersion)),
			...at("node_modules/adapter/node_modules/arktype", arktype("2.1.0")),
			"node_modules/adapter/package.json": JSON.stringify({
				name: "adapter",
				version: "1.0.0",
				type: "module",
				exports: "./index.js",
				dependencies: { arktype: "2.1.0" }
			}),
			// as @hono/arktype-validator, which a standalone build runs as it is
			"node_modules/adapter/index.js":
				'import { type } from "arktype"\nexport const failed = out => out instanceof type.errors\n',
			"main.ts":
				'import { type } from "arktype"\nimport { failed } from "adapter"\nexport const T = type("string")\nconsole.log(failed)\n'
		})
		const { lines, errors } = check([], { cwd: root })
		attest(lines[1]).equals(`arktype resolves to more than one copy
  ${arktypeVersion} at node_modules/arktype, reached from main.ts
  2.1.0 at node_modules/adapter/node_modules/arktype, reached from node_modules/adapter/index.js
  Types and errors from one copy aren't recognized by another. Install one version of each, e.g. with your package manager's dedupe or overrides.`)
		// each as a build fails, the second also naming where @ark/aot's own arktype is
		attest(lines.map(line => line.split("\n")[0])).equals([
			"main.ts:3:18  accepted",
			"arktype resolves to more than one copy",
			`arktype resolves to 2.1.0, but @ark/aot runs on ${arktypeVersion}`,
			"1 site in 1 file: 1 accepted (100.0%), 2 errors outside a site"
		])
		attest(errors).equals(2)
	})

	it("fails on an error outside every site", () => {
		const dir = fromHere("unconfigured")
		attest(check([], { cwd: dir }).lines).snap([
			'config.ts:3:1  configure() is called, but the build has no `config` module\n  Name this module as the build\'s config in ark.json: { "precompile": { "config": "./config.ts" } }',
			"main.ts:4:21  accepted",
			"1 site in 2 files: 1 accepted (100.0%), 1 error outside a site"
		])
		attest(runCli(dir, "--check", "--fail-under", "0").status).equals(1)
	})

	it("runtime islands under --errors none or --optimize-errors size", () => {
		attest(
			[
				["--errors", "none"],
				["--optimize-errors", "size"]
			].flatMap(args =>
				runCli(cwd, "--check", ...args)
					.stdout.split(/\n(?! )/)
					.filter(line => line.includes("runtime island returns"))
			)
		).snap([
			'forms.ts:17:2  a runtime island returns arktype\'s errors, which aren\'t instances of type.errors under errors: "none"\n  a build whose errors say only that data is invalid gives its validators a runtime of their own\n  Precompile the definition, or build without errors: "none".',
			'forms.ts:17:2  a runtime island returns arktype\'s errors, which aren\'t instances of type.errors under optimizeErrors: "size"\n  a build writing its errors for size gives its validators a runtime of their own\n  Precompile the definition, or build with optimizeErrors: "speed".'
		])
	})

	it("reads a directory a pattern matches as the scripts it holds", () => {
		const root = writeFixture({
			"package.json": "{}",
			"src/main.ts": `import { type } from "arktype"\n\nexport const User = type({ name: "string" })\n`,
			"src/forms/login.ts": `import { type } from "arktype"\n\nexport const Login = type({ email: "string.email" })\n`,
			"src/styles.css": "body {}\n",
			"src/types.d.ts": "export {}\n"
		})
		const expected = [
			"src/forms/login.ts:3:22  accepted",
			"src/main.ts:3:21  accepted",
			"2 sites in 2 files: 2 accepted (100.0%)"
		]
		attest(check(["src/**"], { cwd: root }).lines).equals(expected)
		attest(check(["src"], { cwd: root }).lines).equals(expected)
		attest(check(["src", "src/**/*.ts"], { cwd: root }).lines).equals(expected)
	})

	it("checks a script outside cwd that a checked one imports, as the build transforms it", () => {
		const helpers = `import { type Type, type } from "arktype"\n\nexport const checked = (base: Type, match?: Type) =>\n\t(match ?? type.unknown).narrow(data => base.allows(data))\n`
		const root = writeFixture({
			"lib/package.json": `{ "name": "lib", "exports": "./helpers.ts" }`,
			"lib/helpers.ts": helpers,
			"shared/helpers.ts": helpers,
			"app/package.json": `{ "dependencies": { "lib": "workspace:*" } }`,
			"app/main.ts": `import { type } from "arktype"\nimport { checked } from "lib"\nimport { checked as shared } from "../shared/helpers.ts"\n\nexport const A = checked(type("string"))\nexport const B = shared(type("number"))\n`
		})
		// as a workspace links it
		mkdirSync(join(root, "app", "node_modules"))
		symlinkSync(join(root, "lib"), join(root, "app", "node_modules", "lib"))
		attest(
			check([], { cwd: join(root, "app") }).lines.map(
				line => line.split("\n")[0]
			)
		).snap([
			"main.ts:5:26  accepted",
			"main.ts:6:25  accepted",
			"../lib/helpers.ts:4:2  (match ?? type.unknown).narrow reads narrow, which a standalone validator lacks",
			"../lib/helpers.ts:4:12  accepted",
			"../shared/helpers.ts:4:2  (match ?? type.unknown).narrow reads narrow, which a standalone validator lacks",
			"../shared/helpers.ts:4:12  accepted",
			"4 sites in 3 files: 4 accepted (100.0%), 2 errors outside a site"
		])
	})

	it("fails the patterns among several that name no script, naming only them", () => {
		const root = writeFixture({
			"package.json": "{}",
			"src/main.ts": `import { type } from "arktype"\n\nexport const User = type({ name: "string" })\n`
		})
		attest(() => check(["src", "srcc"], { cwd: root })).throws(
			writeNoSourcesMessage(["srcc"], root)
		)
		attest(() => check(["srcc", "src", "nope/*.ts"], { cwd: root })).throws(
			writeNoSourcesMessage(["srcc", "nope/*.ts"], root)
		)
	})

	it("says a path holding scripts only in directories it skips isn't a typo", () => {
		const root = writeFixture({
			"package.json": "{}",
			"src/main.ts": `import { type } from "arktype"\n\nexport const User = type({ name: "string" })\n`,
			"scripts/package.json": "{}",
			"scripts/build/make.ts": "export {}\n",
			"scripts/out/emit.ts": "export {}\n",
			"types/index.d.ts": "export {}\n",
			"empty/readme.md": "# nothing to check\n"
		})
		attest(() => check(["src", "scripts"], { cwd: root })).throws(
			writeSkippedSourcesMessage(["scripts"])
		)
		attest(() => check(["types", "scripts"], { cwd: root })).throws(
			writeSkippedSourcesMessage(["types", "scripts"])
		)
		attest(() => check(["empty", "scripts"], { cwd: root })).throws(
			`${writeNoSourcesMessage(["empty"], root)}\n${writeSkippedSourcesMessage(["scripts"])}`
		)
	})

	it("reads the options a plugin call passes", () => {
		const root = writeFixture({
			"package.json": "{}",
			"vite.config.ts": `import { precompile } from "@ark/aot/unplugin"\nimport { defineConfig } from "vite"\n\nexport default defineConfig({\n\tplugins: [precompile.vite({ config: "src/config.ts", include: /src/ })]\n})\n`,
			"src/config.ts": `import { configure } from "arktype/config"\n\nconfigure({ onUndeclaredKey: "delete" })\n`,
			"src/main.ts": `import "./config.ts"\nimport { type } from "arktype"\n\nexport const User = type({ name: "string" })\n`
		})
		attest(check(["src/**/*.ts"], { cwd: root }).lines).snap([
			"vite.config.ts:5:12  precompile.vite() sets config, so ark check does too",
			"src/main.ts:4:21  accepted",
			"1 site in 2 files: 1 accepted (100.0%)"
		])
	})

	it("fails where a plugin call's options can't be read", () => {
		const root = writeFixture({
			"package.json": "{}",
			"build.ts": `import { precompile } from "@ark/aot/unplugin"\nimport { build } from "esbuild"\n\nconst config = "config.ts"\nawait build({ plugins: [precompile.esbuild({ config, errors: "first" })] })\n`,
			"vitest.config.ts": `import { precompile } from "@ark/aot/unplugin"\n\nexport default { plugins: [precompile.vite({ errors: "all" })] }\n`,
			"config.ts": `import "arktype/errors"\nimport { configure } from "arktype/config"\n\nconfigure({ errors: "first" })\n`
		})
		const result = runCli(root, "--check", "config.ts")
		attest(`${result.status} ${result.stderr}`).snap(
			'1 build.ts:5:25  ark check can\'t read the `config` precompile.esbuild() is passed, so it can\'t check what the build does\n  Set config in ark.json (or package.json\'s "ark" key), as { "precompile": { "config": ... } }, which precompile.esbuild() reads too, or pass it to ark check as --config.\n'
		)
		attest(() =>
			check(["config.ts"], { cwd: root, config: "config.ts" })
		).throws.snap(
			"Error: vitest.config.ts:3:28  precompile.vite() sets errors other than precompile.esbuild() at build.ts:5:25, so ark check can't tell which build to check\n  Pass the one to check as --errors, or set it once in ark.json (or package.json's \"ark\" key)."
		)
		attest(
			check(["config.ts"], { cwd: root, config: "config.ts", errors: "first" })
				.lines
		).snap(["0 sites in 1 file: 0 accepted (100.0%)"])
	})

	it("checks a build whose prune it can't read, as Nuxt's documented config sets it", () => {
		const root = writeFixture({
			"package.json": "{}",
			"nuxt.config.ts": `import { precompile } from "@ark/aot/unplugin"\n\nexport default defineNuxtConfig({\n\tnitro: {\n\t\trollupConfig: {\n\t\t\tplugins: [precompile.rollup({ prune: process.env.NODE_ENV === "production" })]\n\t\t}\n\t}\n})\n`,
			"main.ts": `import { type } from "arktype"\n\nexport const User = type({ name: "string" })\n`
		})
		attest(check(["main.ts"], { cwd: root }).lines).snap([
			"main.ts:3:21  accepted",
			"1 site in 1 file: 1 accepted (100.0%)"
		])
	})

	it("reports the config load order a plugin call's config fails", () => {
		const root = writeFixture({
			"package.json": "{}",
			"vite.config.ts": `import { precompile } from "@ark/aot/unplugin"\n\nexport default { plugins: [precompile.vite({ config: "src/config.ts" })] }\n`,
			"src/config.ts": `import { configure } from "arktype/config"\n\nconfigure({ onUndeclaredKey: "delete" })\n`,
			"src/schemas.ts": `import { type } from "arktype"\n\nexport const User = type({ name: "string" })\n`,
			"src/main.ts": `import { User } from "./schemas.ts"\nimport "./config.ts"\n\nconsole.log(User({ name: "a", extra: 1 }))\n`
		})
		attest(check(["src/**/*.ts"], { cwd: root }).lines).snap([
			"vite.config.ts:3:28  precompile.vite() sets config, so ark check does too",
			'src/main.ts:1:1  import { User } from "./schemas.ts" loads src/schemas.ts, which creates a Type, before the config module src/config.ts runs configure()\n  unless the program loaded src/config.ts earlier, creating the Type throws\n  Import src/config.ts first, before any module that creates a Type, or set allowUnsafe: true to build anyway, with a warning.',
			"src/schemas.ts:3:21  accepted",
			"1 site in 3 files: 1 accepted (100.0%), 1 error outside a site"
		])
	})

	it("reads a plugin or loader required, namespaced or imported by import()", () => {
		const linesOf = (file: string, source: string) => {
			const root = writeFixture({
				"package.json": "{}",
				[file]: source,
				"config.ts": `import "arktype/errors"\nimport { configure } from "arktype/config"\n\nconfigure({ errors: "first" })\n`
			})
			try {
				return check(["config.ts"], { cwd: root }).lines[0]
			} catch (e) {
				return String(e)
			}
		}
		const options = `{ config: "config.ts", errors: "first" }`
		attest([
			linesOf(
				"webpack.config.cjs",
				`const { precompile } = require("@ark/aot/unplugin")\n\nmodule.exports = { plugins: [precompile.webpack(${options})] }\n`
			),
			linesOf(
				"next.config.js",
				`const aot = require("@ark/aot/unplugin")\n\nmodule.exports = { webpack: config => [aot.precompile.webpack(${options})] }\n`
			),
			linesOf(
				"vite.config.ts",
				`import * as aot from "@ark/aot/unplugin"\n\nexport default { plugins: [aot.precompile.vite(${options})] }\n`
			),
			linesOf(
				"vite.config.ts",
				`export default async () => {\n\tconst { precompile } = await import("@ark/aot/unplugin")\n\treturn { plugins: [precompile.vite(${options})] }\n}\n`
			),
			linesOf(
				"next.config.js",
				`module.exports = {\n\tturbopack: { rules: { "*.ts": { loaders: [{ loader: require.resolve("@ark/aot/turbopack"), options: ${options} }] } } }\n}\n`
			),
			// a call it can't follow stops it rather than checking another build
			linesOf(
				"vite.config.ts",
				`import { precompile } from "@ark/aot/unplugin"\n\nconst plugins = [precompile.vite]\n\nexport default { plugins: [plugins[0](${options})] }\n`
			)
		]).snap([
			"webpack.config.cjs:3:30  precompile.webpack() sets config, errors, so ark check does too",
			"next.config.js:3:40  aot.precompile.webpack() sets config, errors, so ark check does too",
			"vite.config.ts:3:28  aot.precompile.vite() sets config, errors, so ark check does too",
			"vite.config.ts:3:21  precompile.vite() sets config, errors, so ark check does too",
			"next.config.js:2:44  the @ark/aot/turbopack loader sets config, errors, so ark check does too",
			'Error: vite.config.ts:1:1  ark check can\'t read the options the plugin is passed, so it can\'t check what the build does\n  Set the options in ark.json (or package.json\'s "ark" key), as { "precompile": { ... } }, which the plugin reads too, or pass each to ark check as a flag.'
		])
	})

	it("rejects invalid arguments", () => {
		attest(
			[
				["--runtime", "strict"],
				["--fail-under", "most"],
				["--members", "assert"],
				["--mutates-input", "yes"],
				["--config", "missing.ts"],
				["--creation-checks", "bogus"],
				["--runtime", "arktype", "--creation-checks", "types"]
			].map(args => {
				const result = runCli(cwd, "--check", ...args)
				return `${result.status} ${result.stderr.split("\n")[0]}`
			})
		).snap([
			'2 runtime must be "arktype" (was "strict")',
			"2 --fail-under must be a percentage (was most)",
			"2 --members must be JSON (was assert)",
			'2 mutatesInput must be "always", false or true (was "yes")',
			"1 The config module missing.ts can't be read. Name a module that exists as the build's config.",
			'2 creationChecks must be "helpers", "none" or "types" (was "bogus")',
			'2 creationChecks chooses what a standalone build writes, which runtime: "arktype" doesn\'t. Remove runtime: "arktype" to precompile, or remove creationChecks.'
		])
	})

	it("fails a path, glob or tsconfig that names nothing", () => {
		attest(
			[
				["nope.ts"],
				["src/*.nothing", "also-nope.ts"],
				["--tsconfig", "nope.json"]
			].map(args => {
				const result = runCli(cwd, "--check", ...args)
				return [result.status, result.stdout, result.stderr]
			})
		).equals([
			[1, "", `${writeNoSourcesMessage(["nope.ts"], cwd)}\n`],
			[
				1,
				"",
				`${writeNoSourcesMessage(["src/*.nothing", "also-nope.ts"], cwd)}\n`
			],
			[1, "", `${writeMissingTsconfigMessage(join(cwd, "nope.json"))}\n`]
		])
	})

	it("reads an option that takes a number as one", () => {
		// as the same check without the flag exits
		attest(
			runCli(cwd, "--check", "--fail-under", "50", "--baked-limit", "500")
				.status
		).equals(0)
		attest(
			["many", "0"].map(limit => {
				const result = runCli(cwd, "--check", "--baked-limit", limit)
				return `${result.status} ${result.stderr.split("\n")[0]}`
			})
		).equals([
			"2 --baked-limit must be a number (was many)",
			"2 bakedLimit must be the characters a site's baked introspection may total (was 0)"
		])
		attest(
			runCli(cwd, "--help").stdout.match(/\[--baked-limit [^\]]+]/)?.[0]
		).equals("[--baked-limit <number>]")
	})

	it("accepts a BOM in package.json and exits 1 without usage for invalid JSON manifests", () => {
		const bomRoot = writeFixture({
			"package.json": `\uFEFF{"name":"bom-cli","type":"module"}`,
			"main.ts": `import { type } from "arktype"\nexport const A = type("string")\n`
		})
		const ok = runCli(bomRoot, "--check")
		attest([ok.status, ok.stderr]).equals([0, ""])

		const badRoot = writeFixture({
			"package.json": `{not json`,
			"main.ts": `import { type } from "arktype"\nexport const A = type("string")\n`
		})
		const bad = runCli(badRoot, "--check")
		attest(bad.status).equals(1)
		// the parse error is the runtime's own wording, and no usage follows it
		attest(
			bad.stderr.replace(/isn't JSON: .*/, "isn't JSON: <parse error>")
		).equals(`${join(badRoot, "package.json")} isn't JSON: <parse error>\n`)
	})

	it("prints --version and emits structured JSON with --check --json", () => {
		const aotVersion: string = JSON.parse(
			readFileSync(fromHere("..", "package.json"), "utf8")
		).version
		const ver = runCli(cwd, "--version")
		attest([ver.status, ver.stdout, ver.stderr]).equals([
			0,
			`${aotVersion}\n`,
			""
		])

		const okRoot = writeFixture({
			"main.ts": `import { type } from "arktype"\nexport const User = type({ name: "string" })\n`
		})
		const ok = runCli(okRoot, "--check", "--json")
		attest(ok.status).equals(0)
		attest(ok.stderr).equals("")
		attest(JSON.parse(ok.stdout)).snap({
			files: 1,
			sites: 1,
			accepted: 1,
			islands: 0,
			rate: 100,
			errors: 0,
			errorsOutsideSites: 0,
			diagnostics: []
		})

		const failRoot = writeFixture({
			"main.ts": `import { type } from "arktype"\nexport const Bad = type("string & number")\nexport const Good = type("string")\n`
		})
		const failed = runCli(failRoot, "--check", "--json")
		attest(failed.status).equals(1)
		attest(failed.stderr).equals("")
		attest(JSON.parse(failed.stdout)).snap({
			files: 1,
			sites: 2,
			accepted: 1,
			islands: 0,
			rate: 50,
			errors: 1,
			errorsOutsideSites: 0,
			diagnostics: [
				{
					severity: "error",
					rule: "parse",
					file: "main.ts",
					line: 2,
					column: 20,
					start: 50,
					end: 73,
					message: 'type("string & number") throws a ParseError',
					reasons: [
						"Intersection of string and number results in an unsatisfiable type"
					],
					hint: "Fix the definition, which throws the same ParseError at runtime, or set allowUnsafe: true to build anyway, with a warning."
				}
			]
		})

		// --fail-under works with --json too
		const passUnder = runCli(
			failRoot,
			"--check",
			"--json",
			"--fail-under",
			"50"
		)
		attest(passUnder.status).equals(0)
		attest(JSON.parse(passUnder.stdout).rate).equals(50)

		// --emit rejects --json
		const emitJson = runCli(okRoot, "--emit", "--json")
		attest(emitJson.status).equals(2)
		attest(emitJson.stderr.split("\n")[0]).equals(
			"ark emit does not take --json"
		)
	})

	it("emits structured JSON on stdout for pre-check failures under --check --json", () => {
		const okRoot = writeFixture({
			"package.json": "{}",
			"main.ts": `import { type } from "arktype"\nexport const User = type({ name: "string" })\n`
		})

		const noSources = runCli(okRoot, "--check", "nothing/*.ts", "--json")
		attest([noSources.status, noSources.stderr]).equals([1, ""])
		attest(JSON.parse(noSources.stdout)).equals({
			files: 0,
			sites: 0,
			accepted: 0,
			islands: 0,
			rate: 0,
			errors: 1,
			errorsOutsideSites: 1,
			diagnostics: [
				{
					severity: "error",
					message: writeNoSourcesMessage(["nothing/*.ts"], okRoot)
				}
			]
		})

		const missingTsconfig = runCli(
			okRoot,
			"--check",
			"--tsconfig",
			"nope.json",
			"--json"
		)
		attest([missingTsconfig.status, missingTsconfig.stderr]).equals([1, ""])
		attest(JSON.parse(missingTsconfig.stdout)).equals({
			files: 0,
			sites: 0,
			accepted: 0,
			islands: 0,
			rate: 0,
			errors: 1,
			errorsOutsideSites: 1,
			diagnostics: [
				{
					severity: "error",
					message: writeMissingTsconfigMessage(join(okRoot, "nope.json"))
				}
			]
		})

		const badFlag = runCli(okRoot, "--check", "--fail-under", "most", "--json")
		attest([badFlag.status, badFlag.stderr]).equals([2, ""])
		attest(JSON.parse(badFlag.stdout)).equals({
			files: 0,
			sites: 0,
			accepted: 0,
			islands: 0,
			rate: 0,
			errors: 1,
			errorsOutsideSites: 1,
			diagnostics: [
				{
					severity: "error",
					message: "--fail-under must be a percentage (was most)"
				}
			]
		})

		const brokenJsonRoot = writeFixture({
			"package.json": "{}",
			"ark.json": "{not json",
			"main.ts": `import { type } from "arktype"\nexport const A = type("string")\n`
		})
		const brokenJson = runCli(brokenJsonRoot, "--check", "--json")
		attest([brokenJson.status, brokenJson.stderr]).equals([1, ""])
		const brokenParsed = JSON.parse(brokenJson.stdout)
		attest({
			...brokenParsed,
			diagnostics: brokenParsed.diagnostics.map(
				(d: { severity: string; message: string }) => ({
					...d,
					message: d.message.replace(
						/isn't JSON: .*/,
						"isn't JSON: <parse error>"
					)
				})
			)
		}).equals({
			files: 0,
			sites: 0,
			accepted: 0,
			islands: 0,
			rate: 0,
			errors: 1,
			errorsOutsideSites: 1,
			diagnostics: [
				{
					severity: "error",
					message: `${join(brokenJsonRoot, "ark.json")} isn't JSON: <parse error>`
				}
			]
		})

		const invalidArkJsonRoot = writeFixture({
			"package.json": "{}",
			"ark.json": JSON.stringify({ precompile: { runtime: "bogus" } }),
			"main.ts": `import { type } from "arktype"\nexport const A = type("string")\n`
		})
		const invalidArkJson = runCli(invalidArkJsonRoot, "--check", "--json")
		attest([invalidArkJson.status, invalidArkJson.stderr]).equals([2, ""])
		attest(JSON.parse(invalidArkJson.stdout)).equals({
			files: 0,
			sites: 0,
			accepted: 0,
			islands: 0,
			rate: 0,
			errors: 1,
			errorsOutsideSites: 1,
			diagnostics: [
				{
					severity: "error",
					message: `${join(invalidArkJsonRoot, "ark.json")}: precompile.runtime must be "arktype" (was "bogus")`
				}
			]
		})
	})

	it("skips dangling symlinks and rejects empty --fail-under", () => {
		const dir = writeFixture({
			"package.json": "{}",
			"main.ts": `import { type } from "arktype"\nexport const A = type("string")\n`
		})
		symlinkSync(join(dir, "missing.ts"), join(dir, "dangling.ts"))
		const report = check([], { cwd: dir })
		attest(report.errors).equals(0)
		attest(report.accepted).equals(1)

		const emptyFailUnder = runCli(dir, "--check", "--fail-under", "")
		attest(emptyFailUnder.status).equals(2)
		attest(
			emptyFailUnder.stderr.includes("--fail-under must be a percentage")
		).equals(true)
	})
})
