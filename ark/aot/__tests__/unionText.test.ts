import { attest, contextualize } from "@ark/attest"
import { precompile, type PrecompileUnpluginOptions } from "@ark/aot/unplugin"
import { build } from "esbuild"
import { join } from "node:path"
import { run, runPlain, tempPath, writeFixture } from "./utils.ts"

// a build's validators write a union's text exactly as arktype does

// arktype's packages resolve to their source in this repo
const source = ["ark-ts"]
const production = ["ark-ts", "production"]

const behaviors: Record<string, string> = {
	"lists what each branch's first issue expected, by its path": `
		show(type({ a: "string", b: "string" }).or({ c: "string" }), {}, { a: 1 }, { a: "", b: 1 }, { c: 1 }, 1, null)
		show(type("Date").or("RegExp").or({ a: "string" }), 1, {})
		show(type("string[]").or("number[]"), 1, [true], ["a", 1])
		show(type(["string", "number"]).or(["number"]), [], [1, 2])
		show(type({ a: "string", "+": "reject" }).or({ b: "string", "+": "reject" }), { a: "", b: "" })
		show(type({ "a.b": "string" }).or({ 0: "string" }), {})
		show(type({ a: "string" }).or({ a: "string", b: "number" }), {}, { a: 1 })
	`,
	"lists a union below the one failing": `
		const Inner = type({ a: "string" }).or({ b: "string" })
		show(Inner.array(), [{}], [1, {}])
		show(type({ k: Inner }), { k: {} }, { k: 1 }, {})
		show(type({ "k?": Inner }), { k: {} }, { k: 1 }, {})
		show(type({ "[string]": Inner }), { k: {}, l: 1 })
		show(type([Inner, "...", "number[]"]), [{}], [1, "a"])
		show(type({ x: { y: Inner } }), { x: { y: {} } }, { x: {} })
		show(type({ x: Inner }).or({ y: Inner }), {}, { x: {} }, { x: {}, y: {} })
		show(type({ x: Inner, y: Inner }), { x: {}, y: {} })
	`,
	"lists the alternatives of a branch beside another's at one path": `
		show(type({ a: "string|number" }).or({ a: "boolean", b: "string" }), {}, { a: null })
		show(type({ v: "'a'|'b'" }).or({ v: "'c'", w: "number" }).or({ w: "string" }), {}, { v: 1 })
		show(type({ v: "'a, b'|'c or d'" }).or({ v: "number", w: "number" }), { v: true }, {})
		show(type({ v: "boolean" }).or({ v: "string", w: "number" }), {}, { v: 1 })
		show(type({ d: type({ k: "'x'", a: "string" }).or({ k: "'y'", b: "string" }) }).or({ d: "string", w: "number" }), {}, { d: {} }, { d: { k: "z" } })
	`,
	"keeps a date's text whole beside another's at one path": `
		show(type({ d: "Date > d'2000-01-01'" }).or({ d: "Date < d'1999-01-01'", e: "string" }), { d: new Date("1999-06-01") })
	`,
	"expects what's listed of a union of bases": `
		const Bases = type("Date|RegExp")
		show(Bases, 1)
		show(type({ o: Bases }), { o: 1 }, {})
		show(type({ "o?": Bases }), { o: 1 })
		show(type({ o: Bases }).or({ p: "string" }), { o: 1 }, {})
		show(type("Date").configure({ expected: "a day" }).or("RegExp"), 1)
		show(type({ o: type("Date").configure({ expected: "a day" }).or("RegExp") }), { o: 1 }, {})
		show(type("Date").configure({ message: "no day" }).or("RegExp"), 1)
		show(type("Date").configure({ actual: "no day" }).or("RegExp"), 1)
	`,
	"lists a morph's input beside what else a union misses": `
		const toString = (v: unknown) => String(v)
		show(type(["string | number", "=>", toString]).or(["object", "@", "a box"]), null, true)
		show(type([[["string", "@", "a thing"], "|", "number"], "=>", toString]).or("object"), null, true)
		show(type({ "x?": "string" }).or([["5n | -0.5", "=>", toString], "@", "a thing"]), -0, true)
		show(type(["string | number", "=>", toString]).or("object").or("null"), true, undefined)
	`,
	"lists once what an object its branches share raises": `
		const { union } = scope({ a: { kids: "union[]", "a?": "string" }, b: { kids: "union[]", "b?": "number" }, union: "a | b" }).export()
		let shared: object = { kids: [], a: 1, b: "x" }
		for (let i = 0; i < 16; i++) shared = { kids: [shared, shared] }
		const issue = union(shared).issues[0]
		console.log(index, issue.errors.length, issue.message)
	`,
	"reports a union of no branches as its own": `
		show(type({ a: "never" }).or({ b: "string" }), {}, { a: 1 })
	`,
	"writes a union's own text, unless another lists it": `
		${[
			`{ description: "a thing" }`,
			`{ expected: "A or B" }`,
			`{ message: "whole" }`,
			`{ message: "whole", expected: "E" }`,
			`{ description: "a thing", expected: "E" }`,
			`{ description: "a thing", message: "whole" }`,
			`{ actual: "that" }`
		]
			.map(meta => {
				const own = `type({ a: "string" }).or({ b: "string" }).configure(${meta})`
				return `
					show(${own}, {})
					show(type({ k: ${own} }), { k: {} }, { k: 1 }, {})
					show(type({ k: ${own} }).or({ z: "string" }), { k: {} }, {})`
			})
			.join("\n")}
		const Described = type("Date|RegExp").describe("a thing")
		show(Described, 1)
		show(type({ k: Described }), { k: 1 })
		show(type({ k: Described }).or({ z: "string" }), { k: 1 })
		const Expected = type("Date|RegExp").configure({ expected: "E" })
		show(Expected, 1)
		show(type({ k: Expected }), { k: 1 })
		const Discriminated = type({ k: "'x'", a: "string" }).or({ k: "'y'", b: "string" }).configure({ expected: "E" })
		show(Discriminated, {}, { k: "z" }, { k: "x" }, 1)
		show(type({ o: Discriminated }), { o: {} }, { o: 1 })
		const DomainDescribed = type("string|number").describe("a thing")
		show(type({ v: DomainDescribed }), {}, { v: null })
		show(type({ v: DomainDescribed }).or({ w: "number" }), {}, { v: null })
	`,
	"lists a default case beside its miss": `
		const Partly = type({ k: "'a'", v: "string" }).or({ k: "'b'" }).or({ z: "number" })
		show(Partly, {}, { k: "c" }, { k: "a" }, { k: "c", z: "x" }, { z: "x" }, 1, null)
		show(type({ o: Partly }), { o: {} }, { o: { k: "c" } }, { o: 1 }, {})
		show(Partly.describe("a part"), {}, { k: "c" }, { k: "a" }, 1)
		show(type({ a: "string", k: "'a'" }).or({ a: "string", k: "'b'" }).or({ z: "number" }), {}, { a: "x" }, { a: 1, k: "c" }, 1)
		show(type({ k: "'a'" }).or({ k: "'b'" }).or("string"), {}, 1, { k: "c" })
		show(type({ o: { k: "'a'" } }).or({ o: { k: "'b'" } }).or({ z: "number" }), {}, { o: 1 }, { o: {} }, { o: { k: "c" } }, { z: "x" }, 1)
		show(type("string").or({ a: "string" }).or(type("number[]")), 1, {}, { a: 1 }, [null], null)
	`,
	"lists a described branch where a miss would": `
		show(type({ k: "'a'" }).describe("A").or({ k: "'b'" }), {}, { k: "c" }, 1)
		show(type("'a'").describe("A").or("'b'").or("string[]"), "c", 1, [1])
	`,
	"lists what a narrow in a branch raises": `
		show(type({ a: type("string").narrow(function raisesNothing(s, ctx) { return ctx.reject({}) }) }).or({ b: "string" }), { a: "x" })
		show(type({ a: type("string").narrow(function raisesActual(s, ctx) { return ctx.reject({ expected: "good", actual: "bad" }) }) }).or({ b: "string" }), { a: "x" })
		show(type({ a: type("string").narrow(function raisesMessage(s, ctx) { return ctx.reject({ message: "whole" }) }) }).or({ b: "string" }), { a: "x" })
		show(type({ a: type("string").narrow(function raisesExpected(s, ctx) { return ctx.mustBe("long") }) }).or({ b: "string" }), { a: "x" })
		show(type({ a: type("string").narrow(function failsIt() { return false }) }).or({ b: "string" }), { a: "x" })
		show(type({ a: type("string").narrow(function reaches(s, ctx) { return ctx.reject({ message: "deep", path: ["d"] }) }) }).or({ b: "string" }), { a: "x" })
		show(type("string").narrow(function bare(s, ctx) { return ctx.reject({}) }), "a")
	`,
	"runs a narrow in a branch as often as arktype": `
		const counted = (s: string, ctx: any) => (globalThis.calls++, s.length > 3 || ctx.mustBe("long"))
		const Counted = type("string").narrow(counted)
		const bare = (s: string) => (globalThis.calls++, s.length > 3)
		const Bare = type("string").narrow(bare)
		const count = (t: any, ...inputs: unknown[]) => {
			for (const input of inputs) {
				globalThis.calls = 0
				show(t, input)
				console.log(index, globalThis.calls)
			}
		}
		${["Counted", "Bare"]
			.map(
				N => `
					count(type({ a: ${N} }).or({ b: ${N} }), { a: "x" }, { b: "x" }, { a: "xxxx" }, { a: "x", b: "x" }, {})
					count(type({ k: "'a'" }).or({ z: ${N} }), { z: "x" }, { z: "xxxx" }, { k: "c", z: "x" }, 1)
					count(type({ o: type({ a: ${N} }).or({ b: ${N} }) }), { o: { a: "x" } }, { o: { b: "xxxx" } })
					count(${N}.or("number"), "x", 1, null)`
			)
			.join("\n")}
	`,
	"prefixes the union whose errors a morph returns": `
		const Inner = type({ a: "string" }).or({ b: "string" })
		const Returned = type("string").pipe(s => Inner(JSON.parse(s)))
		show(Returned, "{}")
		show(type({ p: Returned }), { p: "{}" })
		const Called = type("string").pipe((s, ctx) => (Inner as any)(JSON.parse(s), ctx))
		show(type({ p: Called }), { p: "{}" })
		const To = type("string.json.parse").to(Inner)
		show(type({ p: To }), { p: "{}" })
	`,
	"writes the union a Standard Schema consumer prefixes as if validated alone": `
		const Inner = type({ a: "string" }).or({ b: "string" })
		standard(type({ o: Inner }), { o: {} })
		standard(type({ o: type({ q: { a: "string" } }).or({ q: { b: "string" } }) }), { o: { q: {} } })
		standard(type({ o: type({ q: { a: "string" } }).or({ r: { b: "string" } }) }), { o: {} })
		standard(type({ o: "string|number" }), { o: null })
		standard(type({ p: type("string").pipe(s => Inner(JSON.parse(s))) }), { p: "{}" })
		standard(type({ k: Inner.configure({ description: "a thing" }) }), { k: {} })
		standard(type({ k: Inner.configure({ expected: "E" }) }), { k: {} })
		standard(type({ k: Inner.configure({ message: "whole", expected: "E" }) }), { k: {} })
		standard(type({ k: Inner.configure({ message: "whole" }) }), { k: {} })
	`,
	"says the message its branches' issues share, set apart from its path": `
		const SameString = type("string").configure({ message: "Same" })
		const SameNumber = type("number").configure({ message: "Same" })
		const Sharing = type({ a: SameString }).or({ b: SameNumber })
		show(Sharing, {}, { a: 1, b: "x" }, { a: 1 }, 1)
		show(type({ k: Sharing }), { k: {} }, { k: { a: 1, b: "x" } }, { k: 1 }, {})
		show(type({ k: Sharing }).or({ z: SameString }), { k: {} }, {})
		show(type({ a: SameString }).or({ b: "number" }), {}, { a: 1, b: "x" })
		show(type({ a: SameString }).or({ b: type("number").configure({ message: "Other" }) }), { a: 1, b: "x" })
		show(type({ a: type("string").narrow((s, ctx) => ctx.reject({ message: "Same" })) }).or({ b: SameNumber }), { a: "x", b: "x" })
		show(type({ k: Sharing.configure({ expected: "E" }) }), { k: {} })
		show(type({ k: Sharing.describe("a thing") }), { k: {} })
		show(type({ k: Sharing.configure({ message: "whole" }) }), { k: {} })
		standard(type({ k: Sharing }), { k: {} })
		show(type({ k: Sharing }).pipe(o => o), { k: {} })
	`,
	"lists a description holding `or` as written, as a validator's text alone does": `
		show(type({ v: type("string|number").describe("a thing or other") }).or({ v: "boolean", w: "number" }), { v: null })
	`,
	"expects what a code a narrow raises without text is, as valid": `
		show(type({ a: type("string").narrow((s, ctx) => ctx.reject({ code: "minLength", rule: 5 } as never)) }).or({ b: "string" }), { a: "x" })
		show(type("string").narrow((s, ctx) => ctx.reject({ code: "minLength", rule: 5 } as never)), "x")
	`,
	"expects a union of bases without `must be`": `
		console.log(index, type("Date|RegExp")(1).issues[0].expected)
		console.log(index, type({ o: "Date|RegExp" })({ o: 1 }).issues[0].expected)
	`,
	"checks a discriminated case's labeled required key": `
		const Labeled = type({ type: "'a'", x: type("number >= 0").label("X") }, "|", { type: "'b'", y: "string" })
		show(Labeled, { type: "a", x: 1 }, { type: "b", y: "" }, { type: "a", x: -1 }, { type: "a" }, { type: "b" }, { type: "c" })
		show(type({ type: "'a'", x: type("number >= 0").label("X") }), { type: "a", x: -1 }, { type: "a" })
		const Described = type({ type: "'a'", x: type("number >= 0").describe("an x") }).or({ type: "'b'", y: "string", z: "string | undefined", w: type.enumerated("m", "y") })
		show(Described, { type: "a", x: 0 }, { type: "a", x: -1 }, { type: "a" }, { type: "b", y: "", z: undefined, w: "m" }, { type: "b", y: "", w: "q" })
	`,
	"holds each branch's first issue": `
		const listing = (t: any, input: unknown) =>
			console.log(index, JSON.stringify(t(input).issues.map((issue: any) => [issue.code, issue.path, issue.expected, issue.message, issue.errors.map((e: any) => [e.code, e.path, e.expected, e.message])])))
		listing(type({ o: type({ q: { a: "string" } }).or({ r: { b: "string" } }) }), { o: {} })
		listing(type({ a: "string" }).or({ b: "string" }), {})
	`
}

const appOf = (
	rows: Record<string, string>
) => `import { scope, type } from "arktype"

const standard = (t: any, input: unknown) =>
	console.log(index, JSON.stringify(t["~standard"].validate(input).issues.map((issue: any) => [issue.message, issue.path])))
const show = (t: any, ...inputs: unknown[]) => {
	for (const input of inputs) {
		const out = t(input)
		console.log(index, JSON.stringify([input, out instanceof type.errors ? [out.summary, out.issues.map((issue: any) => [issue.code, issue.path.map(String), issue.expected, issue.message])] : "ok"]))
	}
}
let index = 0
${Object.values(rows)
	.map(row => `{\n${row}\nindex++\n}`)
	.join("\n")}
// a build chooses compiled code for a program too small to repay checkers
${Array.from(
	{ length: 30 },
	(_, i) =>
		`export const F${i} = type({ a${i}: "string > ${i}", b${i}: "number > ${i}", c${i}: "string < ${i + 9}" })`
).join("\n")}
`

const bundle = async (
	root: string,
	conditions: string[],
	opts: PrecompileUnpluginOptions = {}
) => {
	const { outputFiles } = await build({
		entryPoints: [join(root, "main.ts")],
		bundle: true,
		write: false,
		format: "esm",
		conditions,
		logLevel: "silent",
		plugins: [precompile.esbuild({ cwd: root, conditions, ...opts })]
	})
	return outputFiles![0].text
}

const rowsOf = (out: string, index: number) =>
	out.split("\n").filter(line => line.startsWith(`${index} `))

contextualize(function (this: Mocha.Suite) {
	this.timeout(600_000)

	const root = writeFixture(
		{ "main.ts": appOf(behaviors) },
		tempPath("unionText", "behaviors")
	)
	const builds: [string, string][] = []
	let plain: string

	before(async () => {
		plain = runPlain(root)
		builds.push(
			["production", run(await bundle(root, production))],
			["smallest", run(await bundle(root, production, { preset: "smallest" }))],
			["size", run(await bundle(root, production, { optimize: "size" }))],
			["module alone", run(await bundle(root, production, { prune: false }))],
			["source", run(await bundle(root, source))]
		)
	})

	for (const [index, behavior] of Object.keys(behaviors).entries()) {
		it(behavior, () => {
			const expected = rowsOf(plain, index)
			attest(expected.length > 0).equals(true)
			for (const [name, out] of builds)
				attest([name, ...rowsOf(out, index)]).equals([name, ...expected])
		})
	}
})
