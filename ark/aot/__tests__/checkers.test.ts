import { attest, contextualize } from "@ark/attest"
import { fromHere } from "@ark/fs"
import { precompile, type PrecompileUnpluginOptions } from "@ark/aot/unplugin"
import { type } from "arktype"
import { precompileStandalone } from "arktype/internal/standalone.ts"
import { build, transform } from "esbuild"
import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { normalized, runPlain, tempPath, writeFixture } from "./utils.ts"

// arktype's packages resolve to their source in this repo
const conditions = ["ark-ts", "production"]

const bundle = async (root: string, opts: PrecompileUnpluginOptions = {}) => {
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

// what a bundle logs, then the error ending it
const behaviorOf = (js: string) => {
	const { stdout, stderr } = spawnSync(
		process.execPath,
		["--conditions", "ark-ts", "--input-type=module"],
		{ input: js, cwd: fromHere(), encoding: "utf8" }
	)
	return `${stdout}${stderr.match(/^\w*Error\b.*$/m)?.[0] ?? ""}`
}

const smallest = { preset: "smallest" } as const

// a build chooses compiled code for a program too small to repay checkers.
// Thirty of these were 122 modules, which compiled now gzips smaller than (as
// saas, of 121), so seventy pass the 256 a build weighs compiled code below
const repaying = Array.from(
	{ length: 70 },
	(_, i) =>
		`export const F${i} = type({ a${i}: "string > ${i}", b${i}: "number > ${i}", c${i}: "string < ${i + 9}" })`
).join("\n")

const appOf = (narrow: string, body: string) => `import { type } from "arktype"

const isLong = ${narrow}
const N = type("string").narrow(isLong)
const run = (f: () => unknown) => {
	globalThis.calls = 0
	const out = f()
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out), globalThis.calls)
}
${body}
${repaying}
`

const body = "globalThis.calls++; return s.length > (globalThis.limit ?? 2)"
// `arguments` leaves it unproved, so it's written as it was before a build could
// tell a callback can't reach its ctx
const proved = `function (s: string) { ${body} }`
const unproved = `function (s: string) { void arguments; ${body} }`

contextualize(function (this: Mocha.Suite) {
	// each case bundles, which a loaded machine slows past mocha's default
	this.timeout(120_000)

	const fixture = (name: string, main: string) =>
		writeFixture({ "main.ts": main }, tempPath("checkers", name))

	const itRunsAsUnproved = (
		name: string,
		source: string,
		forms: [proved: string, unproved: string, checker: string] = [
			proved,
			unproved,
			"dNaBy("
		]
	) =>
		it(name, async () => {
			const dir = name.replace(/\W+/g, "-")
			const expected = behaviorOf(
				await bundle(fixture(`${dir}-unproved`, appOf(forms[1], source)))
			)
			const root = fixture(`${dir}-proved`, appOf(forms[0], source))
			attest(behaviorOf(await bundle(root))).equals(expected)
			const checkers = await bundle(root, smallest)
			attest(checkers.includes(forms[2])).equals(true)
			attest(behaviorOf(checkers)).equals(expected)
		})

	describe("what it writes", () => {
		it("reads as arktype does, whichever check holds its text", async () => {
			const root = fixture(
				"writes",
				`import { type } from "arktype"

const T = type({
	positive: "number > 0",
	nonNegative: "number >= 0",
	negative: "number < 0",
	nonPositive: "number <= 0",
	more: "number > 5",
	least: "number >= 5",
	less: "number < 5",
	most: "number <= 5",
	integer: "number % 1",
	even: "number % 2",
	third: "number % 3",
	"optional?": "string.uuid"
})
const Missing = type({ id: "string.uuid", ip: "string.ip", list: "string[]" })

console.log(String(T({ positive: 0, nonNegative: -1, negative: 0, nonPositive: 1, more: 5, least: 4, less: 5, most: 6, integer: 1.5, even: 3, third: 4, optional: 1 })))
console.log(String(Missing({})))
console.log(String(Missing({ id: 1, ip: "x", list: [1] })))
${repaying}
`
			)
			attest(behaviorOf(await bundle(root, smallest)))
				.snap(`positive must be positive
nonNegative must be non-negative
negative must be negative
nonPositive must be non-positive
more must be more than 5
least must be at least 5
less must be less than 5
most must be at most 5
integer must be an integer
even must be even
third must be a multiple of 3
optional must be a UUID
id must be a string (was missing)
ip must be a string (was missing)
list must be an array (was missing)
id must be a UUID
ip must be an IP address
list[0] must be a string
`)
		})

		it("rejects NaN and Infinity on exclusive numeric ranges", async () => {
			const root = fixture(
				"exclusiveNonFinite",
				`import { type } from "arktype"

const T = type({
	pos: "number > 0",
	neg: "number < 0",
	intPos: "number.integer > 0",
	between: "0 < number < 10"
})
for (const n of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
	console.log(T.allows({ pos: n, neg: -1, intPos: 1, between: 5 }), T.allows({ pos: 1, neg: n, intPos: 1, between: 5 }), T.allows({ pos: 1, neg: -1, intPos: n, between: 5 }), T.allows({ pos: 1, neg: -1, intPos: 1, between: n }))
	console.log(String(T({ pos: n, neg: n, intPos: n, between: n })))
}
console.log(T.allows({ pos: 1, neg: -1, intPos: 1, between: 5 }))
${repaying}
`
			)
			attest(behaviorOf(await bundle(root, smallest)))
				.snap(`false false false false
pos must be a number
neg must be a number
intPos must be a number
between must be a number
false false false false
pos must be a number
neg must be a number
intPos must be a number
between must be a number
false false false false
pos must be a number
neg must be a number
intPos must be a number
between must be a number
true
`)
		})
	})

	it("describes a union told apart by domain from its cases", async () => {
		const root = fixture(
			"domains",
			`import { type } from "arktype"

const T = type({
	text: "string | undefined",
	list: "string[] | undefined",
	shape: type({ x: "number" }).or("undefined"),
	count: "number > 0 | undefined | null",
	either: "string | number[]"
})
console.log(String(T({ text: 1, list: 1, shape: 1, count: "1", either: true })))
console.log(String(T({ text: undefined, list: [1], shape: { x: "1" }, count: 0, either: [""] })))
${repaying}
`
		)
		// as arktype prints them
		const expected = `text must be a string or undefined
list must be an array or undefined
shape must be an object or undefined
count must be a number, undefined or null
either must be a string or an array
list[0] must be a string
shape.x must be a number
count must be positive
either[0] must be a number
`
		attest(behaviorOf(await bundle(root))).equals(expected)
		const checkers = await bundle(root, smallest)
		attest(behaviorOf(checkers)).equals(expected)
		// each read from what its cases describe, none written
		attest(checkers.match(/ or (?:undefined|null|an array)"/g)).equals(null)
	})

	describe("a message configured for a Type", () => {
		// each issue's code, what it expects and its message, then the summary
		const printing = `const print = (out: unknown) =>
	console.log(out instanceof type.errors ? out.issues.map(issue => \`\${issue.code} \${issue.expected}: \${issue.message}\`).join("\\n") + "\\n" + out.summary : JSON.stringify(out))`

		// a site written with a message of its own: its code, what it expects,
		// then the message
		const sitesSaying =
			/\b(?:siteOf|codeSiteOf)\d*\("\w+", (?:void 0|"(?:[^"\\]|\\.)*"), "/

		it("is said by the checker of what its field checks, at each site and where the key is missing", async () => {
			const root = fixture(
				"says",
				`import { type } from "arktype"

${printing}
const Form = type({
	name: type("string > 0").configure({ message: "Name is required." }),
	nickname: type("string > 0").configure({ message: "Nickname is required." }),
	agreed: type("boolean").configure({ message: "Agree to continue." }),
	plan: type("'free' | 'paid'").configure({ message: "Pick a plan." }),
	"note?": type("string <= 3").configure({ message: "Note is too long." }),
	plain: "string > 0"
})
print(Form({}))
print(Form({ name: "", nickname: 1, agreed: "yes", plan: "pro", note: "long", plain: "" }))
print(Form({ name: "a", nickname: "b", agreed: true, plan: "paid", plain: "p" }))
print(type({ form: Form }).or({ form: "null" })({ form: { name: "" } }))
${repaying}
`
			)
			// as arktype prints them
			const expected = `required a string: Name is required.
required a string: Nickname is required.
required boolean: Agree to continue.
required "free" or "paid": Pick a plan.
required a string: must be a string (was missing)
name: Name is required.
nickname: Nickname is required.
agreed: Agree to continue.
plan: Pick a plan.
plain must be a string (was missing)
minLength non-empty: Name is required.
domain a string: Nickname is required.
discriminant boolean: Agree to continue.
discriminant "free" or "paid": Pick a plan.
maxLength at most 3 characters: Note is too long.
minLength non-empty: must be non-empty
name: Name is required.
nickname: Nickname is required.
agreed: Agree to continue.
plan: Pick a plan.
note: Note is too long.
plain must be non-empty
{"name":"a","nickname":"b","agreed":true,"plan":"paid","plain":"p"}
minLength non-empty: Name is required.
required a string: Nickname is required.
required boolean: Agree to continue.
required "free" or "paid": Pick a plan.
required a string: must be a string (was missing)
form.name: Name is required.
form.nickname: Nickname is required.
form.agreed: Agree to continue.
form.plan: Pick a plan.
form.plain must be a string (was missing)
`
			attest(behaviorOf(await bundle(root))).equals(expected)
			const checkers = await bundle(root, smallest)
			attest(behaviorOf(checkers)).equals(expected)
			// each field passes its message directly to its checker without a dSay wrapper or sites of its own
			attest(checkers.includes("dSay(")).equals(false)
			attest(sitesSaying.test(checkers)).equals(false)
			attest(checkers.includes("dReq(")).equals(false)
		})

		it("is said by each check it's configured for where its root checks keys or calls a narrow", async () => {
			const root = fixture(
				"says-checks",
				`import { type } from "arktype"

${printing}
const isEven = (n: number) => n % 2 === 0
const Form = type({
	tags: type("string[] > 0").configure({ message: "Add a tag." }),
	owner: type({ id: "string", "age?": "number" }).configure({ message: "Pick an owner." }),
	amount: type("number >= 0").configure({ message: "Enter an amount." }).narrow(isEven)
})
print(Form({}))
print(Form({ tags: [], owner: 1, amount: -1 }))
print(Form({ tags: [1], owner: { age: "1" }, amount: 1 }))
print(Form({ tags: 1, owner: { id: "a" }, amount: "1" }))
print(Form({ tags: ["a"], owner: { id: "a" }, amount: 2 }))
${repaying}
`
			)
			// as arktype prints them: what a field holds keeps its own text
			const expected = `required an array: Add a tag.
required an object: Pick an owner.
required a number: must be a number (was missing)
tags: Add a tag.
owner: Pick an owner.
amount must be a number (was missing)
minLength non-empty: Add a tag.
domain an object: Pick an owner.
min non-negative: Enter an amount.
tags: Add a tag.
owner: Pick an owner.
amount: Enter an amount.
domain a string: must be a string
required a string: must be a string (was missing)
domain a number: must be a number
predicate valid according to isEven: must be valid according to isEven
tags[0] must be a string
owner.id must be a string (was missing)
owner.age must be a number
amount must be valid according to isEven
proto an array: Add a tag.
domain a number: Enter an amount.
tags: Add a tag.
amount: Enter an amount.
{"tags":["a"],"owner":{"id":"a"},"amount":2}
`
			attest(behaviorOf(await bundle(root))).equals(expected)
			const checkers = await bundle(root, smallest)
			attest(behaviorOf(checkers)).equals(expected)
			attest(sitesSaying.test(checkers)).equals(false)
			// the missing key of a field whose checks say it, not its checker (amount uses dNaBy directly)
			attest(checkers.match(/dReq\(/g)?.length).equals(2)
			// what a narrowed field checks ahead of its narrow is one checker,
			// which says the message its checks share once
			attest(checkers.match(/"Enter an amount\."/g)?.length).equals(1)
		})

		it("is said by one checker of a pattern, however many Types say it", async () => {
			const root = fixture(
				"says-pattern",
				`import { type } from "arktype"

${printing}
const email = () => type("string.email").configure({ message: "Enter an email." })
const Invite = type({ to: email(), code: type(/^[a-z]+$/).configure({ message: "Letters only." }) })
const Reply = type({ from: email(), code: "string" })
print(Invite({ to: "a", code: "A" }))
print(Reply({ from: 1, code: "A" }))
print(Reply({ from: "a@b.co", code: "A" }))
${repaying}
`
			)
			// as arktype prints them
			const expected = `pattern an email address: Enter an email.
pattern matched by ^[a-z]+$: Letters only.
to: Enter an email.
code: Letters only.
domain a string: Enter an email.
from: Enter an email.
{"from":"a@b.co","code":"A"}
`
			attest(behaviorOf(await bundle(root))).equals(expected)
			const checkers = await bundle(root, smallest)
			attest(behaviorOf(checkers)).equals(expected)
			// the RegExp of what's checked without the message is arktype's own,
			// so both Types read one checker, neither a function passed it
			attest(checkers.match(/"Enter an email\."/g)?.length).equals(1)
			attest(checkers.match(/@\[\\dA-Za-z\]/g)?.length).equals(1)
		})

		it("is said over the one checker of a keyword, whatever each Type says of it", async () => {
			const root = fixture(
				"says-keyword",
				`import { type } from "arktype"

${printing}
const Order = type({
	id: "string.uuid",
	customerId: type("string.uuid").configure({ message: "Choose a customer." }),
	"couponId?": type("string.uuid").configure({ message: "That coupon isn't valid." }),
	"code?": type(/^a+$/).or("number").configure({ message: "Enter a number, or all a." })
})
print(Order({ id: "a", customerId: "b", couponId: 1, code: "ab" }))
print(Order({ id: "f47ac10b-58cc-4372-a567-0e02b2c3d479" }))
${repaying}
`
			)
			// as arktype prints them
			const expected = `pattern a UUID: must be a UUID
pattern a UUID: Choose a customer.
domain a UUID: That coupon isn't valid.
pattern matched by ^a+$: Enter a number, or all a.
id must be a UUID
customerId: Choose a customer.
couponId: That coupon isn't valid.
code: Enter a number, or all a.
required a string: Choose a customer.
customerId: Choose a customer.
`
			attest(behaviorOf(await bundle(root))).equals(expected)
			const checkers = await bundle(root, smallest)
			attest(behaviorOf(checkers)).equals(expected)
			// each message is passed inline to the shared checker, whose RegExp is written once
			attest(checkers.match(/\[89ab]/g)?.length).equals(1)
			attest(checkers.includes("dSay(")).equals(false)
		})
	})

	it("has the runtime fill a node its own traversals read, where a callback reads its ctx", async () => {
		// a definition holding what a call returns is made by a factory, which
		// declares each node before the traversals reading it
		const root = fixture(
			"ctx-shape",
			`import { type } from "arktype"

const print = (out: unknown) =>
	console.log(out instanceof type.errors ? out.issues.map(issue => \`\${issue.code} \${issue.path.join(".")}: \${issue.message}\`).join("\\n") : JSON.stringify(out))
const evenOver = (min: number) =>
	type("number").narrow((n, ctx) => (n > min && n % 2 === 0) || ctx.mustBe(\`even and over \${min}\`))
const Limited = type({ name: "string", count: evenOver(2) }).narrow(
	(data, ctx) => { const held = ctx; return data.count < 10 || held.reject({ message: "Too many.", path: ["count"] }) }
)
print(Limited({}))
print(Limited({ name: "n", count: 3 }))
print(Limited({ name: "n", count: 12 }))
print(Limited({ name: "n", count: 4 }))
print(Limited.allows({ name: "n", count: 4 }))
print(Limited.allows({ name: "n", count: 12 }))
print(type({ items: Limited.array() })({ items: [{ name: "n", count: 4 }, { name: 1, count: 12 }] }))
${repaying}
`
		)
		// as arktype prints them
		const expected = `required name: must be a string (was missing)
required count: must be a number (was missing)
predicate count: must be even and over 2
predicate count: Too many.
{"name":"n","count":4}
true
false
domain items.1.name: must be a string
`
		attest(behaviorOf(await bundle(root))).equals(expected)
		const checkers = await bundle(root, smallest)
		attest(behaviorOf(checkers)).equals(expected)
		// neither shape writes its own members or the function answering allows
		attest(checkers.match(/ctxNode\({[^}]*}, [^)]*, shape\d+\)/g)).equals([
			"ctxNode({ checksCtx: true, reportsPred: true }, traversals1[0], traversals1[1], void 0, shape0)",
			"ctxNode({ checksCtx: true, reportsPred: true }, traversals2[0], traversals2[1], void 0, shape0)"
		])
		attest(checkers.includes("allowsUntracked(shape")).equals(false)
	})

	it("creates the node of a checker whose callback reads its ctx from its Apply", async () => {
		const root = fixture(
			"ctx-node",
			`import { type } from "arktype"

const print = (out: unknown) =>
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
const Counted = type({ count: "number" }).narrow(
	(data, ctx) => { const held = ctx; return data.count < 10 || held.reject({ message: "Too many.", path: ["count"] }) }
)
const Listed = type({ items: Counted.array() })
print(Counted({ count: 12 }))
print(Counted.allows({ count: 4 }))
print(Listed({ items: [{ count: 4 }, { count: 12 }] }))
print(Listed.allows({ items: [{ count: 12 }] }))
${repaying}
`
		)
		// as arktype prints them
		const expected = `count: Too many.
true
count: Too many.
false
`
		attest(behaviorOf(await bundle(root))).equals(expected)
		const checkers = await bundle(root, smallest)
		attest(behaviorOf(checkers)).equals(expected)
		// neither its flags nor an Allows written from its Apply
		attest(
			checkers
				.match(/\b(?:readingCtxNode|ctxNode)\(\w+Apply\b[^)]*\)/g)
				?.map(node => node.replace(/\w+Apply/, "Apply"))
		).equals(["readingCtxNode(Apply)", "readingCtxNode(Apply)"])
	})

	it("fails a union no branch allows where a callback reading its ctx has its root's Allows ask", async () => {
		const root = fixture(
			"ctx-union",
			`import { type } from "arktype"

const print = (t: { (data: unknown): unknown; allows(data: unknown): boolean }, data: unknown) => {
	const out = t(data)
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out), t.allows(data))
}
const shallow = (data: unknown, ctx: { path: unknown[] }) => ctx.path.length < 3
const Either = type({ a: "string" }).or({ b: "number" })
const Held = type({ either: Either }).narrow(shallow)
print(Held, { either: {} })
print(Held, { either: 1 })
print(Held, { either: { b: 1 } })
// a case a key doesn't tell from the rest, an element, and a sibling's callback
print(type({ either: type({ kind: "'a'" }).or({ b: "number" }) }).narrow(shallow), { either: { kind: "b" } })
print(type({ eithers: Either.array() }).narrow(shallow), { eithers: [{ a: "" }, {}] })
print(type({ either: Either, name: type("string").narrow(shallow) }), { either: {}, name: "" })
${repaying}
`
		)
		// as arktype prints them
		const expected = `either.a must be a string or either.b must be a number false
either must be an object false
{"either":{"b":1}} true
either.b must be a number or either.kind must be "a" false
eithers[1].a must be a string or eithers[1].b must be a number false
either.a must be a string or either.b must be a number false
`
		attest(behaviorOf(await bundle(root))).equals(expected)
		attest(behaviorOf(await bundle(root, smallest))).equals(expected)
	})

	it("passes a ctx to a key's callback where a structure that transforms is asked before its filter", async () => {
		const root = fixture(
			"ctx-filter",
			`import { type } from "arktype"

const print = (out: unknown) =>
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
// reports more than it returns, so it's passed the ctx it's called with
const named = (s: string, ctx: { mustBe(expected: string): boolean }) => s !== "" || (ctx.mustBe("named"), ctx.mustBe("set"))
// its filter reads data as it came, so only once its keys allow it
const User = type({ name: type("string").narrow(named), role: "string = 'user'" }).filter(user => user.name !== "root")
print(User({ name: "" }))
print(User({ name: 1 }))
print(User({ name: "root" }))
print(User({ name: "ann" }))
${repaying}
`
		)
		// as arktype prints them
		const expected = `name must be named
name must be set
name must be a string
must be valid according to an anonymous predicate
{"name":"ann","role":"user"}
`
		attest(behaviorOf(await bundle(root))).equals(expected)
		attest(behaviorOf(await bundle(root, smallest))).equals(expected)
	})

	it("returns what a factory created before for the same function, keyed by an object its module declares", async () => {
		const root = fixture(
			"intern-holder",
			`import { type } from "arktype"

// each call's narrow reads its own min, so a Type holding one is passed it
const over = (min: number) => type("number").narrow(n => n > min)
const Low = over(2)
const A = type({ n: Low })
const B = type({ n: Low })
const C = type({ n: over(4) })
console.log(A === B, A === C)
console.log(A.allows({ n: 3 }), C.allows({ n: 3 }))
${repaying}
`
		)
		// as arktype compares them
		const expected = "true false\ntrue false\n"
		attest(behaviorOf(await bundle(root))).equals(expected)
		const checkers = await bundle(root, smallest)
		attest(behaviorOf(checkers)).equals(expected)
		attest(
			checkers.match(/\binterned\d* = .*$|\bintern\w*\(interned\d*/gm)
		).snap([
			"interned0 = {};",
			"interned1 = {};",
			"interned2 = {};",
			"internIn(interned1",
			"internIn(interned1",
			"internIn(interned2",
			"internIn(interned0"
		])
	})

	describe("a union's issue", () => {
		const printed = `const printIssues = (out: unknown) => console.log(JSON.stringify(out instanceof type.errors ? out.issues : out))

const Alike = type({ ip: "string.ip" })
const Unlike = type({ id: "string.uuid | string.email" })

printIssues(Alike({ ip: "x" }))
printIssues(Alike({ ip: 1 }))
printIssues(Unlike({ id: "x" }))
console.log(JSON.stringify(Alike["~standard"].validate({ ip: "x" })))
console.log(JSON.stringify(Unlike["~standard"].validate({ id: 1 })))
`

		it("reads as arktype's, whether its branches can only fail alike or not", async () => {
			const root = fixture(
				"union-issue",
				`import { type } from "arktype"\n\n${printed}${repaying}\n`
			)
			const written = behaviorOf(await bundle(root, smallest))
			attest(written).equals(behaviorOf(await bundle(root)))
			attest(written)
				.snap(`[{"code":"union","path":["ip"],"expected":"must be an IP address","message":"must be an IP address","errors":[{"code":"pattern","path":["ip"],"expected":"an IP address","message":"must be an IP address"},{"code":"pattern","path":["ip"],"expected":"an IP address","message":"must be an IP address"}]}]
[{"code":"union","path":["ip"],"expected":"an IP address","message":"must be an IP address"}]
[{"code":"union","path":["id"],"expected":"must be an email address or a UUID","message":"must be an email address or a UUID","errors":[{"code":"pattern","path":["id"],"expected":"an email address","message":"must be an email address"},{"code":"pattern","path":["id"],"expected":"a UUID","message":"must be a UUID"}]}]
{"issues":[{"code":"union","path":["ip"],"expected":"must be an IP address","message":"must be an IP address","errors":[{"code":"pattern","path":["ip"],"expected":"an IP address","message":"must be an IP address"},{"code":"pattern","path":["ip"],"expected":"an IP address","message":"must be an IP address"}]}],"message":"ip must be an IP address"}
{"issues":[{"code":"union","path":["id"],"expected":"a string or a UUID","message":"must be a string or a UUID"}],"message":"id must be a string or a UUID"}
`)
		})
	})

	it("reads a domain or null as arktype does", async () => {
		const root = fixture(
			"nullable",
			`import { type } from "arktype"

const T = type({
	plain: "string | null",
	refined: "(string > 1) | null",
	count: "(number >= 1) | null",
	flag: "boolean | null",
	object: type({ a: "string" }).or("null"),
	written: type({ a: "number = 1" }).or("null")
})
const print = (data: unknown) => {
	const out = T(data)
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
}
print({ plain: null, refined: null, count: null, flag: null, object: null, written: null })
print({ plain: "a", refined: "ab", count: 1, flag: true, object: { a: "a" }, written: {} })
print({ plain: 1, refined: "a", count: 0, flag: 1, object: 1, written: 1 })
print({ plain: {}, refined: 1, count: "a", flag: "a", object: {}, written: { a: "a" } })
// a function is an object to arktype, so its keys are checked
print({ plain: null, refined: null, count: null, flag: null, object: Object.assign(() => {}, { a: "a" }), written: Object.assign(() => {}, { a: "a" }) })
${repaying}
`
		)
		const written = await bundle(root, smallest)
		attest(written.includes("dNu(")).equals(true)
		attest(written.includes('"object"')).equals(true)
		attest(behaviorOf(written)).equals(behaviorOf(await bundle(root)))
	})

	it("reads type.errors as the class it holds, even from a site", async () => {
		const root = fixture(
			"errors-class",
			`import { type } from "arktype"

const isErrors = (out: unknown) => out instanceof type.errors
const T = type("string").narrow(s => !(s instanceof type.errors))

console.log(isErrors(T(1)), isErrors(T("a")), typeof type?.errors)
${repaying}
`
		)
		attest(behaviorOf(await bundle(root, smallest))).snap(
			"true false function\n"
		)
	})

	describe("a narrow that reads only its argument", () => {
		itRunsAsUnproved(
			"runs as often at each depth, beside what transforms",
			`const Deep = type({
	a: N,
	"b?": N,
	c: { d: N, e: { f: N, g: "string = 'x'" } },
	list: N.array()
})
const good = { a: "abc", c: { d: "abc", e: { f: "abc" } }, list: ["abc"] }
run(() => Deep(good))
run(() => Deep({ ...good, a: "x" }))
run(() => Deep({ ...good, b: "x" }))
run(() => Deep({ ...good, c: { d: "x", e: { f: "x" } } }))
run(() => Deep({ ...good, list: ["abc", "x", "y"] }))
run(() => Deep({ list: [] }))
run(() => Deep.allows({ ...good, c: { d: "x", e: { f: "abc" } } }))
run(() => ["abc", "x"].filter(N.allows))
`
		)

		itRunsAsUnproved(
			"runs in the order it did, past what Allows checks first",
			`const Ordered = type({ a: N, b: "string", c: { d: N }, e: "number", f: N, g: "string.email", h: "string[]" })
const good = { a: "abc", b: "b", c: { d: "abc" }, e: 1, f: "abc", g: "a@b.co", h: [] }
run(() => Ordered(good))
run(() => Ordered.allows({ ...good, a: "x", b: 1 }))
run(() => Ordered.allows({ ...good, c: { d: "x" }, f: "x", g: 1 }))
run(() => Ordered.allows({ ...good, f: "x", h: 1 }))
run(() => Ordered({ ...good, c: { d: "x" }, f: "x", g: 1 }))
`
		)

		itRunsAsUnproved(
			"runs as often in each kind of union",
			`const Nullable = type({ v: N.or("null") })
run(() => Nullable({ v: "x" }))
run(() => Nullable({ v: null }))
const Keyed = type({ k: "'a'", v: N }).or({ k: "'b'", v: N, w: N })
run(() => Keyed({ k: "b", v: "x", w: "y" }))
run(() => Keyed({ k: "c", v: "x" }))
const Unkeyed = type({ k: "'a'", v: N, w: N }).or({ v: "number", w: N })
run(() => Unkeyed({ k: "a", v: "x", w: "y" }))
run(() => Unkeyed({ v: 1, w: "y" }))
run(() => Unkeyed({ v: 1, w: "abc" }))
const Plain = N.or(type("string").narrow(isLong).atMostLength(1))
run(() => Plain("x"))
run(() => Plain("abc"))
`
		)

		itRunsAsUnproved(
			"runs when it's called, not when its errors are read",
			`const Limited = type({ s: N })
const errors = Limited({ s: "x" })
globalThis.limit = 0
console.log(String(errors))
globalThis.limit = 2
console.log(String(Limited({ s: "x" })))
`
		)

		it("answers allows true whatever truthy value it returned", async () => {
			const root = fixture(
				"truthy",
				`import { type } from "arktype"
const yes = ((s: any) => (s.length > 1 ? "yes" : 0)) as any
const generates = function* (s: string) {
	yield s
} as any
const Alone = type("unknown").narrow(yes)
const Narrowed = type("string").narrow(yes)
const Twice = type("string").narrow(yes).narrow(s => s.length < 9)
const Piped = type("string")
	.narrow(yes)
	.pipe(s => s.length)
const Generates = type("string").narrow(generates)
const Either = Narrowed.or("number")
console.log(
	[Alone, Narrowed, Twice, Piped, Generates, Either].map(t => [
		t.allows("abc"),
		t.allows("a")
	])
)
${repaying}
`
			)
			const checkers = await bundle(root, smallest)
			attest(checkers.includes("dNaF(")).equals(true)
			attest(checkers.includes("dPredBy(")).equals(true)
			const expected = `[
  [ true, false ],
  [ true, false ],
  [ true, false ],
  [ true, false ],
  [ true, true ],
  [ true, false ]
]
`
			attest(behaviorOf(checkers)).equals(expected)
			attest(behaviorOf(await bundle(root))).equals(expected)
			attest(behaviorOf(await bundle(root, { optimize: "size" }))).equals(
				expected
			)
			attest(
				behaviorOf(await bundle(root, { ...smallest, prune: false }))
			).equals(expected)
		})

		it("names its function, or what's written for it", async () => {
			const root = fixture(
				"names",
				`import { type } from "arktype"

const isLong = (s: string) => s.length > 2
const T = type({
	named: type("string").narrow(isLong),
	anonymous: type("string").narrow(s => s.length > 2),
	described: type("string").narrow(isLong).describe("long"),
	configured: type("string").narrow(isLong).configure({ message: "too short" }),
	bare: type("unknown").narrow(isLong as never),
	"missing?": type("string").narrow(isLong)
})
console.log(String(T({ named: "x", anonymous: "x", described: "x", configured: "x", bare: "x", missing: "x" })))
console.log(String(T({})))
${repaying}
`
			)
			// a message written out for a key's value is set apart from its
			// path, and is the missing key's too
			const expected = `named must be valid according to isLong
anonymous must be valid according to an anonymous predicate
described must be long
configured: too short
bare must be valid according to isLong
missing must be valid according to isLong
named must be a string (was missing)
anonymous must be a string (was missing)
described must be long (was missing)
configured: too short
bare must be present (was missing)
`
			attest(behaviorOf(await bundle(root))).equals(expected)
			attest(behaviorOf(await bundle(root, smallest))).equals(expected)
		})

		for (const [name, narrow] of Object.entries({
			"a default past its param": `(s: string, ctx: any = undefined) => ctx ? ctx.reject("reached") : s.length > 5`,
			"a rest past its param": `(s: string, ...[ctx]: any[]) => ctx ? ctx.reject("reached") : s.length > 5`,
			arguments: `function (s: string) { const ctx = arguments[1]; return ctx ? ctx.reject("reached") : s.length > 5 }`,
			eval: `function (s: string) { const ctx = eval("arguments[1]"); return ctx ? ctx.reject("reached") : s.length > 5 }`
		})) {
			it(`reaches its ctx by ${name}, so isn't proved`, async () => {
				const root = fixture(
					name.replace(/\W+/g, "-"),
					appOf(narrow, `console.log(String(type({ s: N })({ s: "abc" })))`)
				)
				const expected = "s must be reached\n"
				attest(behaviorOf(await bundle(root))).equals(expected)
				const checkers = await bundle(root, smallest)
				attest(checkers.includes("dNaBy(")).equals(false)
				attest(checkers.includes("dPredBy(")).equals(false)
				attest(behaviorOf(checkers)).equals(expected)
			})
		}

		it("stays apart from one of its arity that reaches its ctx", async () => {
			const root = fixture(
				"apart",
				`import { type } from "arktype"

const isLong = (s: string) => s.length > 5
const reaches = function (s: string) { const ctx = arguments[1]; return ctx ? ctx.reject("reached") : s.length > 5 }
const A = type({ s: type("string").narrow(isLong) })
const B = type({ s: type("string").narrow(reaches) })
console.log(String(A({ s: "abc" })))
console.log(String(B({ s: "abc" })))
${repaying}
`
			)
			const expected = `s must be valid according to isLong
s must be reached
`
			attest(behaviorOf(await bundle(root))).equals(expected)
			attest(behaviorOf(await bundle(root, smallest))).equals(expected)
		})

		it("needs no Traversal", async () => {
			const js = await bundle(
				fixture(
					"noTraversal",
					appOf(proved, `console.log(String(type({ s: N })({ s: "x" })))`)
				)
			)
			attest(/\bclass Traversal\b/.test(js)).equals(false)
		})
	})

	it("writes a narrow that tests its data or rejects with a message where its field is checked", async () => {
		const main = `import { type } from "arktype"
import { isSlug } from "./helpers.ts"

const print = (out: unknown) =>
	console.log(out instanceof type.errors ? out.issues.map(issue => \`\${issue.code} \${issue.path.join(".")} \${issue.expected}: \${issue.message}\`).join("\\n") : JSON.stringify(out))
const Post = type({
	slug: type("1 <= string <= 20").narrow((s, ctx) => isSlug(s) || ctx.reject({ message: "Use lowercase letters and dashes." })),
	title: type("1 <= string <= 20").configure({ message: "Title must be 1 to 20 characters." }).narrow((s, ctx) => s.trim() === s ? true : ctx.reject({ message: "Title can't start or end with a space." })),
	"tags?": type("string").narrow((s, ctx) => !s.includes(",") || ctx.reject({ message: "One tag at a time." })).array()
})
print(Post({ slug: "A", title: " a", tags: ["a,b", 1] }))
print(Post({ slug: "", title: "" }))
print(Post({ slug: "a-b", title: "a", tags: ["a"] }))
print(Post.allows({ slug: "A", title: "a" }))
${repaying}
`
		const root = writeFixture(
			{
				"main.ts": main,
				"helpers.ts": `const slug = /^[a-z-]+$/\n\nexport const isSlug = (s: string) => slug.test(s)\n`
			},
			tempPath("checkers", "rejects")
		)
		// as arktype prints them
		const expected = behaviorOf(await bundle(root, { prune: false }))
		attest(expected)
			.snap(`predicate slug valid according to an anonymous predicate: Use lowercase letters and dashes.
predicate title valid according to an anonymous predicate: Title can't start or end with a space.
predicate tags.0 valid according to an anonymous predicate: One tag at a time.
domain tags.1 a string: must be a string
minLength slug non-empty: must be non-empty
minLength title non-empty: Title must be 1 to 20 characters.
{"slug":"a-b","title":"a","tags":["a"]}
false
`)
		attest(behaviorOf(await bundle(root))).equals(expected)
		const checkers = await bundle(root, smallest)
		attest(behaviorOf(checkers)).equals(expected)
		// each is one call where its field or element is checked, after the checker of what
		// it narrows: no variable holds it and no site sets one
		attest(checkers.match(/\bdNa(?:FR)?\(/g)?.length).equals(3)
		attest(/\bdNa\([^)]*, isSlug, "Use lowercase/.test(checkers)).equals(true)
		attest(/sethole|\bheld\(/.test(checkers)).equals(false)
		// and each fails at a site, so nothing its root is passed is a Traversal
		attest(/\bclass Traversal\b/.test(checkers)).equals(false)
	})

	describe("a narrow after what it narrows", () => {
		// the narrow counts its calls: what it narrows failing stops it, and one
		// that transforms is checked before it, which is passed data as it came
		const narrowing = (
			definition: string,
			by: "narrow" | "filter"
		) => `import { type } from "arktype"

const show = (out: unknown) =>
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out), globalThis.calls)
globalThis.calls = 0
const T = ${definition}.${by}((o, ctx) => {
	globalThis.calls++
	return o.name !== "root" || ctx.reject({ message: \`Pick another name than \${JSON.stringify(o.name)}.\` })
})
show(T({ name: " ada " }))
show(T({ name: "root" }))
show(T({ name: 5 }))
show(T({ name: "root", age: "old" }))
show(T.allows({ name: "root" }))
${repaying}
`
		const formsIn = (js: string) =>
			["dInt", "dT", "dTF"].filter(form => new RegExp(`\\b${form}\\(`).test(js))

		it("ships only what narrows a checker where none it narrows transforms", async () => {
			const root = fixture(
				"narrow-checking",
				narrowing(`type({ name: "string", "age?": "number" })`, "narrow")
			)
			const js = await bundle(root, smallest)
			attest(formsIn(js)).equals(["dInt"])
			attest(behaviorOf(js)).equals(runPlain(root))
			attest(runPlain(root)).snap(`{"name":" ada "} 1
Pick another name than "root". 3
name must be a string 3
age must be a number 3
false 4
`)
		})

		// a narrow of what a shape writes is a morph's, so only a filter, which
		// is passed what the shape is, narrows one in its own checker
		it("ships only what narrows a transform where each it narrows is one", async () => {
			const root = fixture(
				"narrow-transforming",
				narrowing(
					`type({ name: "string", "age?": "number", role: "string = 'user'" })`,
					"filter"
				)
			)
			const js = await bundle(root, smallest)
			attest(formsIn(js)).equals(["dInt", "dT"])
			attest(behaviorOf(js)).equals(runPlain(root))
			attest(runPlain(root)).snap(`{"name":" ada ","role":"user"} 1
Pick another name than "root". 3
name must be a string 3
age must be a number 3
false 4
`)
		})
	})

	it("builds a Type the module declaring it reads to what one read from another module builds to", async () => {
		// enough Types checking alike that what they share is declared once
		const forms = Array.from(
			{ length: 8 },
			(_, i) =>
				`const Form${i} = type({ name${i}: "string > 2", count${i}: "number >= 0", "note${i}?": "string" })`
		)
		const declaring = (
			exported: string
		) => `${exported}const User = type({ name: "string > 2", "age?": "number >= 0" })
${exported}const Post = type({ title: "string", author: User, tags: "string[]" })
${forms.map(form => `${exported}${form}`).join("\n")}
`
		// a handler a Type, one of them reading a Type another Type reads too
		const reading = `const show = (out: unknown) => console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
const handlers = {
	User: (data: unknown) => show(User(data)),
	Post: (data: unknown) => show(Post(data)),
${forms.map((_, i) => `\tForm${i}: (data: unknown) => show(Form${i}(data))`).join(",\n")}
}
handlers.User({ name: "abc" })
handlers.User({ name: "a", age: -1 })
handlers.Post({ title: "t", author: { name: "abc" }, tags: [] })
handlers.Post({ title: 1, author: { name: "a" }, tags: [1] })
handlers.Form7({ name7: "abc", count7: 0 })
handlers.Form7({ name7: "a", count7: -1, note7: 1 })
`
		const apart = writeFixture(
			{
				"types.ts": `import { type } from "arktype"\n\n${declaring("export ")}`,
				"main.ts": `import { type } from "arktype"\nimport { Post, User, ${forms.map((_, i) => `Form${i}`).join(", ")} } from "./types.ts"\n\n${reading}`
			},
			tempPath("checkers", "read-apart")
		)
		const together = fixture(
			"read-together",
			`import { type } from "arktype"\n\n${declaring("")}\n${reading}`
		)
		const minifiedLengthOf = async (js: string) =>
			(await transform(js, { minify: true, format: "esm" })).code.length
		const [split, colocated] = await Promise.all([
			bundle(apart, smallest),
			bundle(together, smallest)
		])
		attest(behaviorOf(colocated)).snap(`{"name":"abc"}
name must be at least 3 characters
age must be non-negative
{"title":"t","author":{"name":"abc"},"tags":[]}
title must be a string
author.name must be at least 3 characters
tags[0] must be a string
{"name7":"abc","count7":0}
name7 must be at least 3 characters
count7 must be non-negative
note7 must be a string
`)
		attest(behaviorOf(colocated)).equals(behaviorOf(split))
		// its validator is the unit it's created from, as an exported one's is,
		// where a const of its own beside the unit would cost each Type a name
		attest(await minifiedLengthOf(colocated)).equals(
			await minifiedLengthOf(split)
		)
	})

	it("builds what declare<X>().type(T) defines to what T builds to, wherever it's read", async () => {
		const addressOf = (
			written: (def: string) => string
		) => `import { type, type Traversal } from "arktype"
const Address = type({ line1: "string" })
const isLine = (a: typeof Address.infer, ctx: Traversal) => a.line1.length > 2 || ctx.reject({ expected: "a full line" })
export const Line = ${written("Address.narrow(isLine)")}
export const unlessSaved = (saved: string | undefined) =>
	${written("Address.narrow((a, ctx) => a.line1 === saved || isLine(a, ctx))")}
`
		const main = `import { type } from "arktype"
import { Line, unlessSaved } from "./address.ts"
const Account = type({ address: Line.or(type.undefined) })
const edit = (saved: string | undefined) => {
	const address = unlessSaved(saved).or(type.undefined)
	return Account.merge({ address })
}
const show = (out: unknown) => console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
show(Line({ line1: "a" }))
show(Account({ address: { line1: "a" } }))
show(Account({ address: undefined }))
show(edit("a")({ address: { line1: "a" } }))
show(edit("b")({ address: { line1: "a" } }))
`
		const bundleAs = (name: string, written: (def: string) => string) =>
			bundle(
				writeFixture(
					{ "address.ts": addressOf(written), "main.ts": main },
					tempPath("checkers", `declare-${name}`)
				)
			)
		const [declared, passed] = await Promise.all([
			bundleAs(
				"declared",
				def => `type.declare<{ line1: string }>().type(${def})`
			),
			bundleAs("passed", def => def)
		])
		attest(behaviorOf(declared)).snap(`must be a full line
address must be a full line
{}
{"address":{"line1":"a"}}
address must be a full line
`)
		// the same but for the fixture's path, which also names its runtime module
		const unplaced = (js: string, name: string) =>
			normalized(js.split(`declare-${name}`).join("declare"))
		attest(unplaced(declared, "declared")).equals(unplaced(passed, "passed"))
	})

	it("builds a tuple expression spread as declare<X>().type's arguments to what type builds it to", async () => {
		const mainOf = (
			written: (declared: string, args: string) => string
		) => `import { type } from "arktype"
const A = type({ kind: "'a'" })
const B = type({ kind: "'b'" })
const Letter = ${written(`"a" | "b"`, `"===", "a", "b"`)}
const Kind = ${written(`{ kind: "a" } | { kind: "b" }`, `A, "|", B`)}
const show = (out: unknown) => console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
show(Letter("b"))
show(Letter("c"))
show(Kind({ kind: "a" }))
show(Kind({ kind: "c" }))
`
		const bundleAs = (
			name: string,
			written: (declared: string, args: string) => string
		) =>
			bundle(
				writeFixture(
					{ "main.ts": mainOf(written) },
					tempPath("checkers", `declare-spread-${name}`)
				)
			)
		const [declared, passed] = await Promise.all([
			bundleAs(
				"declared",
				(declared, args) => `type.declare<${declared}>().type(${args})`
			),
			bundleAs("passed", (_, args) => `type(${args})`)
		])
		attest(behaviorOf(declared)).snap(`"b"
must be "a" or "b"
{"kind":"a"}
kind must be "a" or "b"
`)
		const unplaced = (js: string, name: string) =>
			normalized(js.split(`declare-spread-${name}`).join("declare-spread"))
		attest(unplaced(declared, "declared")).equals(unplaced(passed, "passed"))
	})

	it("writes once what creates a validator, whichever way its root finds its issues", async () => {
		const root = fixture(
			"one-creator",
			`import { type } from "arktype"

const show = (out: unknown) => console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
const Plain = type({ name: "string" })
const Rejecting = type({ name: type("string").narrow((s, ctx) => s.length > 2 || ctx.reject({ message: "Too short." })) })
const Reporting = type({ name: type("string").narrow((s, ctx) => s.length > 2 || ctx.mustBe("long")) })
// a getter valid when asked again: a root with a narrow passes its data, as
// arktype does, where one without fails it as a whole
const once = () => { let reads = 0; return { get name() { return reads++ ? "abc" : 1 } } }
for (const T of [Plain, Rejecting, Reporting]) {
	show(T({ name: "abc" }))
	show(T({ name: "x" }))
	show(T({ name: 1 }))
	show(T({}))
	show(T(once()))
	try { T.assert({ name: 1 }) } catch (e) { console.log(e.message) }
}
${repaying}
`
		)
		const whole = behaviorOf(await bundle(root, { prune: false }))
		const js = await bundle(root, smallest)
		// arktype's but for that one line of a root without a narrow
		attest(
			behaviorOf(js)
				.split("\n")
				.filter(line => line !== "is invalid")
		).equals(whole.split("\n").filter((_, i) => i !== 4))
		attest(behaviorOf(js)).snap(`{"name":"abc"}
{"name":"x"}
name must be a string
name must be a string (was missing)
is invalid
name must be a string
{"name":"abc"}
name: Too short.
name must be a string
name must be a string (was missing)
{"name":"abc"}
name must be a string
{"name":"abc"}
name must be long
name must be a string
name must be a string (was missing)
{"name":"abc"}
name must be a string
`)
		attest(js.match(/vendor: "arktype"/g)?.length).equals(1)
		for (const finder of ["dErrors", "dApply", "applyErrors"]) {
			attest(
				new RegExp(
					`[=,] ${finder}\\b|\\b${finder}\\((?:dAsChecker\\()?apply`
				).test(js)
			).equals(true)
		}
	})

	// what a narrow that reports is run through, whatever it's proved of
	const atEachDepth = `const Deep = type({
	a: N,
	"b?": N,
	c: { d: N, e: { f: N, g: "string = 'x'" } },
	list: N.array()
})
const good = { a: "abc", c: { d: "abc", e: { f: "abc" } }, list: ["abc"] }
run(() => Deep(good))
run(() => Deep({ ...good, a: "x" }))
run(() => Deep({ ...good, b: "x" }))
run(() => Deep({ ...good, c: { d: "x", e: { f: "x" } } }))
run(() => Deep({ ...good, list: ["abc", "x", "y"] }))
run(() => Deep({ list: [] }))
run(() => Deep.allows({ ...good, c: { d: "x", e: { f: "abc" } } }))
run(() => ["abc", "x"].filter(N.allows))
run(() => N("x"))
run(() => N.allows("x"))
`
	const inEachUnion = `const Nullable = type({ v: N.or("null") })
run(() => Nullable({ v: "x" }))
run(() => Nullable({ v: null }))
const Keyed = type({ k: "'a'", v: N }).or({ k: "'b'", v: N, w: N })
run(() => Keyed({ k: "b", v: "x", w: "y" }))
run(() => Keyed({ k: "c", v: "x" }))
const Unkeyed = type({ k: "'a'", v: N, w: N }).or({ v: "number", w: N })
run(() => Unkeyed({ k: "a", v: "x", w: "y" }))
run(() => Unkeyed({ v: 1, w: "abc" }))
const Piped = N.pipe(s => s.length)
run(() => Piped("abc"))
run(() => Piped("x"))
const Above = type({ p: Piped, q: N })
run(() => Above({ p: "abc", q: "abc" }))
run(() => Above({ p: "x", q: "x" }))
`

	describe("a narrow that reaches its ctx only to return what it reports", () => {
		// the same callback either way: holding its ctx leaves it unproved
		const reporting = (returns: string): [string, string, string] => [
			`function (s: string, ctx: any) { globalThis.calls++; return ${returns} }`,
			`function (s: string, ctx: any) { const held = ctx; globalThis.calls++; return ${returns.replace("ctx.", "held.")} }`,
			"dPredCtx("
		]
		const long = "s.length > (globalThis.limit ?? 2)"

		it("is compiled as arktype compiles it in cache mode, which reads no proof", async () => {
			const [narrow] = reporting(`${long} || ctx.mustBe("long")`)
			const js = await bundle(
				fixture(
					"cache-mode",
					`import { type } from "arktype"

const N = type("string").narrow(${narrow})
globalThis.calls = 0
console.log(String(N("x")), N.allows("x"), String(type({ a: N })({ a: "x" })), globalThis.calls)
`
				),
				{ runtime: "arktype" }
			)
			// a node's and what holds it: a unit keyed by flags arktype's node won't
			// have is one nothing reads, so isn't written
			attest(js.split("~arktype/units/").length - 2).equals(2)
			attest(behaviorOf(js)).equals("must be long false a must be long 5\n")
		})

		itRunsAsUnproved(
			"runs as often at each depth, reporting where it fails",
			atEachDepth,
			reporting(`${long} || ctx.mustBe("long")`)
		)

		itRunsAsUnproved(
			"runs as often in each kind of union, and above a morph",
			inEachUnion,
			reporting(
				`${long} ? true : ctx.reject({ message: \`short by \${3 - s.length}\` })`
			)
		)

		itRunsAsUnproved(
			"reports only where it runs with a ctx, leaving what it returns falsy alone",
			`const T = type({ s: N })
run(() => T({ s: "abcdef" }))
run(() => T({ s: "abc" }))
run(() => T({ s: "x" }))
run(() => T.allows({ s: "abc" }))
`,
			reporting(`s.length > 2 && (s.length > 4 || ctx.mustBe("longer"))`)
		)

		// what calls it passes its data and its ctx alone
		itRunsAsUnproved(
			"takes a param past its ctx, which nothing passes",
			`const T = type({ s: N, deep: { t: N.array() } })
run(() => T({ s: "x", deep: { t: ["abc", "y"] } }))
run(() => T.allows({ s: "x", deep: { t: [] } }))
run(() => N("x"))
`,
			[
				`function (s: string, ctx: any, expected?: string) { globalThis.calls++; return ${long} || ctx.reject({ expected: expected ?? "long" }) }`,
				`function (s: string, ctx: any, expected?: string) { const held = ctx; globalThis.calls++; return ${long} || held.reject({ expected: expected ?? "long" }) }`,
				"dPredCtx("
			]
		)

		// each is spread where its issue is raised, as an array's literal can be
		itRunsAsUnproved(
			"reports at a path an array's literal writes",
			`const T = type({ s: N, deep: { t: N.array() } })
run(() => T({ s: "x", deep: { t: ["abc", "y"] } }))
run(() => T({ s: "abc", deep: { t: [] } }))
run(() => T.allows({ s: "x", deep: { t: [] } }))
run(() => N("x"))
`,
			reporting(
				`${long} || ctx.reject({ path: s === "x" ? ["at", 0] : ["elsewhere"], relativePath: ["under"], message: "short" })`
			)
		)

		for (const errors of ["first", "none"] as const) {
			it(`behaves as unproved with errors "${errors}"`, async () => {
				const source = `const T = type({ a: N, b: { c: N } })
run(() => T({ a: "abc", b: { c: "abc" } }))
run(() => T({ a: "x", b: { c: "x" } }))
run(() => T.allows({ a: "x", b: { c: "abc" } }))
`
				const [provedForm, unprovedForm] = reporting(
					`${long} || ctx.mustBe("long")`
				)
				const of = async (form: string, dir: string) =>
					behaviorOf(
						await bundle(fixture(`${errors}-${dir}`, appOf(form, source)), {
							errors
						})
					)
				attest(await of(provedForm, "proved")).equals(
					await of(unprovedForm, "unproved")
				)
			})
		}

		for (const [name, narrow] of Object.entries({
			"ignoring what it returns": `function (s: string, ctx: any) { if (s.length > 2) return true; ctx.reject({ message: "short" }); return true }`,
			"holding what it returns": `function (s: string, ctx: any) { const reported = s.length > 2 || ctx.mustBe("long"); return reported }`,
			"before what it returns": `(s: string, ctx: any) => ctx.mustBe("long") || s.length > 2`,
			"in a function of its own": `(s: string, ctx: any) => [1].every(() => s.length > 2 || ctx.mustBe("long"))`,
			"through error, which returns what it adds": `(s: string, ctx: any) => s.length > 2 || ctx.error("long")`,
			"through a key it computes": `(s: string, ctx: any) => s.length > 2 || ctx["mustBe"]("long")`,
			"reading it for its report": `(s: string, ctx: any) => s.length > 2 || ctx.mustBe(ctx.path.join())`,
			"from the default of a param past it": `(s: string, ctx: any, depth = ctx.path.length) => (depth < 9 && s.length > 2) || ctx.mustBe("long")`,
			"with a path a report can't spread": `(s: string, ctx: any) => s.length > 2 || ctx.reject({ relativePath: 1, message: "short" })`,
			"as an async function, whose promise passes": `async (s: string, ctx: any) => s.length > 2 || ctx.mustBe("long")`,
			"past what arguments hold": `function (s: string, ctx: any) { return s.length > 2 || arguments[1].mustBe("long") }`
		})) {
			it(`reaches its ctx ${name}, so isn't proved`, async () => {
				const root = fixture(
					`reach-${name.replace(/\W+/g, "-")}`,
					appOf(
						narrow,
						`const tell = (f: () => unknown) => { try { console.log(String(f())) } catch (e) { console.log(e.constructor.name) } }
tell(() => type({ s: N })({ s: "abc" }).s)
tell(() => type({ s: N })({ s: "x" }))
tell(() => type({ s: N }).allows({ s: "x" }))
`
					)
				)
				const whole = behaviorOf(await bundle(root, { prune: false }))
				const js = await bundle(root, smallest)
				attest(js.includes("dPredCtx(")).equals(false)
				attest(behaviorOf(await bundle(root))).equals(whole)
				attest(behaviorOf(js)).equals(whole)
			})
		}
	})

	describe("a narrow that tests its data or rejects with a message", () => {
		const long = "s.length > (globalThis.limit ?? 2)"
		// the same callback either way: holding its ctx leaves it unproved
		const rejecting: [string, string, string] = [
			`(s: string, ctx: any) => (globalThis.calls++, ${long}) || ctx.reject({ message: "Too short." })`,
			`(s: string, ctx: any) => { const held = ctx; globalThis.calls++; return ${long} || held.reject({ message: "Too short." }) }`,
			"dNaRej"
		]

		itRunsAsUnproved(
			"fails where its ctx would reject, at each depth",
			atEachDepth,
			rejecting
		)

		itRunsAsUnproved(
			"fails where its ctx would reject in each kind of union, and above a morph",
			inEachUnion,
			rejecting
		)

		// an alias's code is compiled, and passes it the ctx its root made
		itRunsAsUnproved(
			"rejects through its root's ctx where a cycle holds it",
			`const Tree = type({ name: N, "children?": "this[]" })
run(() => Tree({ name: "abc", children: [{ name: "x" }, { name: "abc", children: [{ name: "y" }] }] }))
run(() => Tree({ name: "x" }))
const Holder = type({ tree: Tree, n: N })
run(() => Holder({ tree: { name: "x", children: [{ name: "y" }] }, n: "z" }))
run(() => Holder({ tree: { name: "abc" }, n: "abc" }))
run(() => Holder.allows({ tree: { name: "abc", children: [{ name: "x" }] }, n: "abc" }))
`,
			rejecting
		)

		itRunsAsUnproved(
			"says its own message under one configured for its Type, which what it narrows says",
			`const Said = N.configure({ message: "Configured." })
const T = type({ s: Said, "t?": Said })
run(() => T({ s: "x" }))
run(() => T({ s: 1 }))
run(() => T({}))
run(() => T({ s: "abc", t: "y" }))
run(() => Said("x"))
`,
			rejecting
		)

		// a helper many fields share: nothing passes it a param past its ctx,
		// and whichever message it computes, it's a message
		itRunsAsUnproved(
			"says a message it computes as it runs, with a param past its ctx",
			`const T = type({ s: N, "t?": N.array() })
run(() => T({ s: "x", t: ["abc", "", "y"] }))
run(() => T({ s: "abc" }))
run(() => T.allows({ s: "x" }))
run(() => N(""))
`,
			[
				`function (s: string, ctx: any, said?: string) { if (!(globalThis.calls++, ${long})) { return ctx.reject({ message: said ?? (s ? \`Short by \${3 - s.length}.\` : "Required.") }) } return true }`,
				`function (s: string, ctx: any, said?: string) { const held = ctx; globalThis.calls++; if (!(${long})) { return held.reject({ message: said ?? (s ? \`Short by \${3 - s.length}.\` : "Required.") }) } return true }`,
				"dNaRej("
			]
		)

		for (const errors of ["first", "none"] as const) {
			it(`behaves as unproved with errors "${errors}"`, async () => {
				const source = `const T = type({ a: N, b: { c: N } })
run(() => T({ a: "abc", b: { c: "abc" } }))
run(() => T({ a: "x", b: { c: "x" } }))
run(() => T.allows({ a: "x", b: { c: "abc" } }))
`
				const of = async (form: string, dir: string) =>
					behaviorOf(
						await bundle(
							fixture(`rejecting-${errors}-${dir}`, appOf(form, source)),
							{ ...smallest, errors }
						)
					)
				attest(await of(rejecting[0], "proved")).equals(
					await of(rejecting[1], "unproved")
				)
			})
		}

		it("needs no Traversal", async () => {
			const js = await bundle(
				fixture(
					"rejecting-noTraversal",
					appOf(
						rejecting[0],
						`run(() => type({ s: N, "t?": N.array() })({ s: "x", t: ["abc", "y"] }))`
					)
				),
				smallest
			)
			attest(js.includes("dNaRej(")).equals(true)
			attest(/\bclass Traversal\b/.test(js)).equals(false)
			attest(behaviorOf(js)).snap(`s: Too short.
t[1]: Too short. 4
`)
		})

		for (const [name, narrow] of Object.entries({
			"reading its ctx in what it tests": `(s: string, ctx: any) => (ctx.path.length < 9 && s.length > 2) || ctx.reject({ message: "short" })`,
			"with a message that may be undefined, which is none": `(s: string, ctx: any) => s.length > 2 || ctx.reject({ message: globalThis.said })`,
			"with more than a message": `(s: string, ctx: any) => s.length > 2 || ctx.reject({ message: "short", expected: "long" })`,
			"through mustBe": `(s: string, ctx: any) => s.length > 2 || ctx.mustBe("long")`,
			"after a statement of its own": `(s: string, ctx: any) => { const length = s.length; return length > 2 || ctx.reject({ message: "short" }) }`
		})) {
			it(`rejects ${name}, so is passed its root's ctx`, async () => {
				const root = fixture(
					`rejecting-${name.replace(/\W+/g, "-")}`,
					appOf(
						narrow,
						`run(() => type({ s: N })({ s: "abc" }))
run(() => type({ s: N })({ s: "x" }))
run(() => type({ s: N }).allows({ s: "x" }))
`
					)
				)
				const whole = behaviorOf(await bundle(root, { prune: false }))
				const js = await bundle(root, smallest)
				attest(js.includes("dNaRej")).equals(false)
				attest(js.includes("dPredDyn(")).equals(false)
				attest(behaviorOf(js)).equals(whole)
			})
		}
	})

	describe("a default a narrow checks", () => {
		const defaulted = (
			declared: string,
			amount: string
		) => `import { type } from "arktype"

${declared}
const tell = (f: () => unknown) => { try { console.log(String(f())) } catch (e) { console.log(e.constructor.name, e.message) } }
tell(() => {
	const T = type({ amount: ${amount}, "label?": "string" })
	return JSON.stringify(T({})) + " " + T({ amount: 3 })
})
${repaying}
`
		const itChecks = (
			name: string,
			where: "as the build runs" | "where its Type is created",
			declared: string,
			amount: string,
			// a module beside it, which what's declared imports from
			helpers?: string
		) =>
			it(`${name}, ${where}`, async () => {
				const root = writeFixture(
					{
						"main.ts": defaulted(declared, amount),
						...(helpers === undefined ? {} : { "helpers.ts": helpers })
					},
					tempPath("checkers", `default-${name.replace(/\W+/g, "-")}`)
				)
				const whole = behaviorOf(await bundle(root, { prune: false }))
				attest(behaviorOf(await bundle(root))).equals(whole)
				const js = await bundle(root, smallest)
				attest(behaviorOf(js)).equals(whole)
				attest(js.includes("checkDefault(")).equals(
					where === "where its Type is created"
				)
			})

		// each reads its data alone, so passes whatever the program holds
		itChecks(
			"passes one that reads only its data",
			"as the build runs",
			"",
			`type("number").narrow(n => n % 5 === 0).default(0)`
		)
		itChecks(
			"passes one that would reject with a message",
			"as the build runs",
			`const fives = (n: number, ctx: any) => n % 5 === 0 || ctx.reject({ message: "Must be a multiple of 5." })`,
			`type("number").narrow(fives).default(10)`
		)
		// arktype's ParseError is thrown where the program creates the Type
		itChecks(
			"is rejected by its narrow",
			"where its Type is created",
			"",
			`type("number").narrow((n, ctx) => n % 5 === 0 || ctx.reject({ message: "Must be a multiple of 5." })).default(3)`
		)
		// a program that sets it otherwise before the Type is created would pass
		// another default, or fail this one
		itChecks(
			"is checked by what its narrow reads of its module",
			"where its Type is created",
			"const step = { size: 5 }",
			`type("number").narrow(n => n % step.size === 0).default(0)`
		)
		itChecks(
			"is checked by a narrow that reads its ctx",
			"where its Type is created",
			"",
			`type("number").narrow((n, ctx) => ctx.path.length < 9 && n % 5 === 0).default(0)`
		)
		itChecks(
			"is checked by a narrow that isn't a static helper",
			"where its Type is created",
			"",
			`type("number").narrow(n => { let rest = n; while (rest >= 5) rest -= 5; return rest === 0 }).default(0)`
		)
		// a function another module exports is the site's helper, as one its
		// definition calls is
		const safe = `type("number").narrow((n, ctx) => isSafe(n) || ctx.reject({ message: "Must be safe to count." }))`
		itChecks(
			"passes one whose narrow calls what another module exports",
			"as the build runs",
			`import { isSafe } from "./helpers.ts"`,
			`${safe}.default(0)`,
			`export const isSafe = (n: number) => Number.isSafeInteger(n)\n`
		)
		itChecks(
			"is rejected by what its narrow calls of another module",
			"where its Type is created",
			`import { isSafe } from "./helpers.ts"`,
			`${safe}.default(0.5)`,
			`export const isSafe = (n: number) => Number.isSafeInteger(n)\n`
		)
		// the site imports the helper it ran, so its module still loads first
		itChecks(
			"passes one whose narrow calls what a module that runs code exports",
			"as the build runs",
			`import { isSafe } from "./helpers.ts"`,
			`${safe}.default(0)`,
			`console.log("helpers loaded")\n\nexport const isSafe = (n: number) => Number.isSafeInteger(n)\n`
		)
		// what the helper reads of its module is a value the program may hold otherwise
		itChecks(
			"is checked by what its narrow's helper reads of another module",
			"where its Type is created",
			`import { isSafe } from "./helpers.ts"`,
			`${safe}.default(0)`,
			`const limits = { max: 2 ** 53 }\n\nexport const isSafe = (n: number) => n < limits.max\n`
		)
	})

	describe("a morph", () => {
		const morphApp = (body: string) => `import { type } from "arktype"

const run = (f: () => unknown) => {
	globalThis.calls = []
	const out = f()
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out, (_, v) => v === undefined ? "undefined" : Object.is(v, -0) ? "-0" : v), globalThis.calls.join())
}
const trim = function (s: string) { globalThis.calls.push("trim:" + s); return s.trim() }
const N = type("number")
const parse = function (s: string) { globalThis.calls.push("parse:" + s); return N(Number(s)) }
const Trim = type("string").pipe(trim)
const Bounded = Trim.to("1 <= string <= 3")
const Parsed = type("string").pipe(parse)
const Positive = Parsed.to("number > 0")
${body}
${repaying}
`
		// a compiled build's messages are arktype's
		const expected = (plain: string) => plain

		const itRunsAsCompiled = (name: string, body: string) =>
			it(name, async () => {
				const root = fixture(
					`morph-${name.replace(/\W+/g, "-")}`,
					morphApp(body)
				)
				const compiled = behaviorOf(await bundle(root))
				attest(compiled).equals(expected(runPlain(root)))
				const checkers = await bundle(root, smallest)
				attest(checkers.includes("dMorph(")).equals(true)
				attest(behaviorOf(checkers)).equals(compiled)
			})

		itRunsAsCompiled(
			"runs at each depth, once on data it allows and as it finds issues on data it doesn't",
			`const Deep = type({ a: Trim, "b?": Bounded, c: { d: Bounded, e: Trim.array() }, f: Bounded.array() })
const good = { a: " a ", c: { d: " d ", e: [" e "] }, f: [" f "] }
run(() => Deep(good))
run(() => good)
run(() => Deep({ ...good, b: "    " }))
run(() => Deep({ ...good, c: { d: " long long ", e: [1] } }))
run(() => Deep({ ...good, f: [" f ", "  ", " long long "] }))
run(() => Deep({ a: 1 }))
run(() => Deep({ ...good, a: 1 }))
run(() => Deep.allows({ ...good, f: 1 }))
run(() => Bounded("  "))
run(() => Trim(1))
`
		)

		itRunsAsCompiled(
			"writes only a shape's keys that transform or default, copying the rest as data holds them",
			`const Shape = type({ a: "string", b: "number", c: "string", lit: "number = 1", fn: type("string[]").default(() => ["x"]), t: Trim })
const Failing = type({ a: "string", b: "number", c: "string", lit: "number = 1", fn: type("string[]").default(() => ["x"]), p: Positive })
const inheriting = (own: object) => Object.assign(Object.create({ c: "inherited" }), own)
run(() => Shape({ a: "a", b: 1, c: "c", t: " t " }))
run(() => Shape({ a: "a", b: 1, c: "c", lit: 2, fn: ["y"], t: "t" }))
run(() => Shape(inheriting({ a: "a", b: 1, t: " t " })))
run(() => Failing({ a: "a", b: 1, c: "c", p: "2" }))
run(() => Failing({ a: "a", b: 1, c: "c", p: "-1" }))
run(() => Failing(inheriting({ a: "a", b: 1, lit: 3, p: "3" })))
`
		)

		itRunsAsCompiled(
			"writes what it returns, even undefined, null or -0",
			`const Nothing = type("string").pipe(() => undefined)
const Null = type("string").pipe(() => null)
const Zero = type("number").pipe(function (n) { return n === 1 ? -0 : n })
const Same = type("number").pipe(function (n) { return n })
run(() => Nothing("a"))
run(() => type({ a: Nothing, b: Null, "c?": Nothing })({ a: "a", b: "b", c: "c" }))
run(() => Nothing.or("number")("a"))
run(() => Null.or("number")("a"))
run(() => type({ k: "'a'", v: "string" }).pipe(() => null).or({ k: "'b'" })({ k: "a", v: "" }))
run(() => type({ n: Zero })({ n: 1 }))
run(() => Zero.array()([1]))
const unchanged = { n: Number.NaN }
run(() => type({ n: Same })(unchanged) === unchanged)
`
		)

		itRunsAsCompiled(
			"fails with what a morph returns, with or without a traversal",
			`const Deep = type({ a: Parsed, list: Parsed.array(), nested: { b: Parsed } })
run(() => Parsed("x"))
run(() => Deep({ a: "x", list: ["1", "x"], nested: { b: "x" } }))
run(() => Deep({ a: "x", list: 1, nested: { b: "x" } }))
const Mixed = type({ x: Parsed, y: Positive, z: Trim, "o?": Positive })
run(() => Mixed({ x: "1", y: "2", z: " z " }))
run(() => Mixed({ x: "a", y: "b", z: " z " }))
run(() => Mixed({ x: "a", y: "-1", z: " z ", o: "-2" }))
run(() => Mixed({ x: 1, y: "b", z: " z ", o: 1 }))
run(() => Positive.array()(["1", "x", "-1"]))
run(() => Deep({ a: "1", list: [], nested: { b: "1" } }))
const Few = Positive.array().atLeastLength(1).atMostLength(2)
run(() => Few([]))
run(() => Few(["1", "2", "3"]))
run(() => type({ f: Few })({ f: ["1", "-1"] }))
`
		)

		itRunsAsCompiled(
			"transforms each value as its own where a morph within another throws",
			`const Throws = type("string").pipe(function (s) { if (s === "throw") throw new Error("thrown"); return s })
const Inner = type({ t: Throws, p: Parsed })
const Catching = type("string").pipe(function (s) { try { return Inner({ t: s, p: "1" }) } catch (e) { return e.message } })
const Outer = type({ c: Catching, p: Parsed, l: Parsed.array() })
run(() => Outer({ c: "throw", p: "x", l: ["1", "x"] }))
run(() => Outer({ c: "ok", p: "2", l: [] }))
run(() => { try { return Inner({ t: "throw", p: "x" }) } catch (e) { return e.message } })
run(() => Inner({ t: "ok", p: "x" }))
`
		)

		itRunsAsCompiled(
			"transforms its head first, running no step where it failed",
			`const Head = type({ a: Trim }).pipe(function (o) { globalThis.calls.push("head"); return { ...o, tagged: true } })
run(() => Head({ a: " a " }))
run(() => Head({ a: 1 }))
const Failing = type({ a: Parsed }).pipe(function (o) { globalThis.calls.push("after"); return o })
run(() => Failing({ a: "x" }))
const FailingCtx = type({ a: Positive }).pipe(function (o) { globalThis.calls.push("after"); return o })
run(() => FailingCtx({ a: "1" }))
run(() => FailingCtx({ a: "-1" }))
run(() => type({ d: "string = 'x'" }).pipe(function (o) { return o.d })({}))
run(() => type({ h: Head, f: FailingCtx })({ h: { a: " a " }, f: { a: "-1" } }))
const NoHead = type("unknown").pipe(function (v) { return [v] })
run(() => NoHead(1))
run(() => type({ v: NoHead })({}))
`
		)

		itRunsAsCompiled(
			"keeps a key's fate beside morphs where it rejects or deletes the undeclared",
			`const Closed = type({ "+": "reject", a: Trim, "b?": Bounded })
run(() => Closed({ a: " a ", b: "  " }))
run(() => Closed({ a: 1, c: 1 }))
run(() => Closed(Object.assign(Object.create({ c: 1 }), { a: " a " })))
run(() => Closed(1))
const Deleting = type({ "+": "delete", a: Trim, "b?": Bounded })
run(() => Deleting({ a: " a ", c: 1 }))
run(() => Deleting({ a: " a ", b: "  ", c: 1 }))
class Holder { a = " a "; c = 1 }
run(() => { const out = Deleting(new Holder()); return [out instanceof Holder, Object.keys(out), out.a] })
const date = Object.assign(new Date(0), { a: " a " })
run(() => { const out = type({ a: Trim })(date); return [out === date, out.a] })
`
		)

		itRunsAsCompiled(
			"takes a union's branch, above and below what's compiled",
			`const Nullable = Trim.or("null")
run(() => Nullable(null))
run(() => type({ n: Nullable })({ n: 1 }))
const Keyed = type({ k: "'a'", v: Trim }).or({ k: "'b'", v: Bounded })
run(() => Keyed({ k: "a", v: " a " }))
run(() => Keyed({ k: "b", v: "  " }))
run(() => Keyed({ k: "c", v: " b " }))
run(() => type({ u: Keyed })({ u: { k: "b", v: "  " } }))
const Unkeyed = type("string > 3").pipe(trim).or(type("string < 2").pipe(function (s) { return s.length }))
const Above = type({ i: Unkeyed, t: Trim, b: Bounded, p: Parsed })
run(() => Above({ i: " a b ", t: " t ", b: " b ", p: "1" }))
run(() => Above({ i: "", t: " t ", b: "  ", p: "x" }))
run(() => Above({ i: 1, t: 1, b: 1, p: 1 }))
`
		)

		itRunsAsCompiled(
			"pipes to what transforms, or fails below its path",
			`const json = function (s: string) { return JSON.parse(s) }
const ToDefault = type("string").pipe(json).to({ d: "string = 'x'" })
run(() => ToDefault("{}"))
run(() => type({ t: ToDefault })({ t: '{"d":1}' }))
const ToMorph = type("string").pipe(json).to({ a: Trim, "b?": Bounded })
run(() => ToMorph('{"a":" a ","b":"  "}'))
run(() => type({ t: ToMorph, u: ToMorph.array() })({ t: '{"a":1}', u: ['{"a":1}', '{"a":" a "}'] }))
const Twice = Trim.to("string > 1").pipe(function (s) { return s.length }).to("number < 3")
run(() => Twice(" ab "))
run(() => type({ t: Twice })({ t: " abc " }))
const data = { e: "x" }
run(() => type("object").pipe(function (o) { return o }).to({ e: "string" })(data) === data)
`
		)

		itRunsAsCompiled(
			"reads a keyword's morph, a description and a configured message",
			`const K = type({ s: "string.trim", l: "string.lower" })
run(() => K({ s: " a ", l: "A" }))
run(() => K({ s: 1, l: "A" }))
const Tr = type("string.trim").to("1 <= string <= 3")
run(() => type({ t: Tr, "o?": Tr, l: Tr.array() })({ t: "    ", o: "    ", l: ["   ", "a"] }))
const Described = Trim.to("string > 1").describe("a long trimmed")
run(() => Described(" a "))
run(() => type({ m: Described })({}))
const Message = Bounded.configure({ message: "bad" })
run(() => Message("  "))
run(() => type({ m: Message })({ m: "  " }))
`
		)

		// a size build compiles a unit it can't write as a checker, which is then
		// read as compiled
		for (const [name, opts] of Object.entries({
			'with errors "first"': { errors: "first" },
			"writing in place": { mutatesInput: true }
		} as const)) {
			it(`runs as arktype does in a size build ${name}`, async () => {
				const root = fixture(
					`morph-size-${name.replace(/\W+/g, "-")}`,
					morphApp(`const Deep = type({ a: Trim, k: { s: "string.trim" } })
run(() => Deep({ a: " a ", k: { s: 1 } }))
run(() => Deep({ a: 1, k: { s: " s " } }))
run(() => Deep({ a: " a ", k: { s: " s " } }))
run(() => Trim(" t "))
`)
				)
				const js = await bundle(root, { optimize: "size", ...opts })
				attest(behaviorOf(js)).equals(expected(runPlain(root)))
			})
		}
	})

	describe("a key a checker doesn't declare", () => {
		itRunsAsUnproved(
			"is rejected as compiled code rejects it",
			`const Closed = type({ "+": "reject", a: N, "b?": "string" })
run(() => Closed({ a: "abc" }))
run(() => Closed({ a: "abc", b: "b" }))
run(() => Closed({ a: "abc", c: 1 }))
run(() => Closed({ a: "x", c: 1, d: 2 }))
run(() => Closed({ a: "abc", toString: 1 }))
run(() => Closed({ a: "abc", constructor: 1 }))
run(() => Closed(Object.create({ a: "abc", inherited: 1 })))
run(() => Closed(JSON.parse('{"a":"abc","__proto__":1}')))
run(() => Closed("abc"))
run(() => Closed.allows({ a: "abc", c: 1 }))
const Defaulted = type({ "+": "reject", a: N, b: "string = 'x'" })
run(() => Defaulted({ a: "abc" }))
run(() => Defaulted({ a: "abc", c: 1 }))
run(() => Defaulted({ a: "x", c: 1 }))
const Written = type({ "+": "reject", a: "string" }).configure({ expected: "closed" })
run(() => Written({ a: "abc", c: 1 }))
const Deep = type({ "+": "reject", a: { "+": "reject", b: N } })
run(() => Deep({ a: { b: "x", c: 1 }, d: 1 }))
const Empty = type({ "+": "reject" })
run(() => Empty({}))
run(() => Empty({ a: 1 }))
run(() => Empty([]))
const List = type({ "+": "reject", a: "string" }).array()
run(() => List([{ a: "a" }, { a: "a", b: 1 }]))
`
		)

		itRunsAsUnproved(
			"is deleted as compiled code deletes it",
			`const Del = type({ "+": "delete", a: N, "b?": "string", c: "string = 'x'", d: { "+": "delete", e: "number = 1" } })
const good = { a: "abc", d: {} }
run(() => Del(good))
run(() => Del({ ...good, extra: 1, b: "b" }))
run(() => Del({ ...good, a: "x", extra: 1 }))
run(() => Del({ ...good, d: { e: "x", extra: 1 } }))
run(() => Del("abc"))
class Extra { a = "abc"; d = { e: 2 }; extra = 1; get g() { return 1 } }
const extra = new Extra()
const copied = Del(extra)
console.log(copied === extra, copied instanceof Extra, JSON.stringify(copied), JSON.stringify(extra))
class Declared { a = "abc"; c = "c"; d = { e: 2 } }
const declared = new Declared()
const kept = Del(declared)
console.log(kept === declared, kept instanceof Declared, JSON.stringify(kept))
const sym = Symbol("s")
const held = Object.assign(Object.create({ inherited: 1 }), { a: "abc", d: {}, [sym]: 1 })
const out = Del(held)
console.log(sym in out, "inherited" in out, Object.keys(out), Object.getPrototypeOf(out) === Object.getPrototypeOf(held))
const frozen = Object.freeze({ a: "abc", c: "c", d: Object.freeze({ e: 1 }) })
console.log(Del(frozen) === frozen, JSON.stringify(Del(frozen)))
const proto = JSON.parse('{"a":"abc","d":{},"__proto__":{"x":1}}')
console.log(JSON.stringify(Del(proto)), Object.keys(Del(proto)))
const List = type({ "+": "delete", a: "string", o: "string = 'z'" }).array()
console.log(JSON.stringify(List([{ a: "a" }, { a: "b", o: "o", p: 1 }])))
const Keyed = type({ "+": "delete", k: "'a'", v: N }).or({ "+": "delete", k: "'b'", w: "number = 1" })
console.log(JSON.stringify(Keyed({ k: "a", v: "abc", x: 1 })), JSON.stringify(Keyed({ k: "b", x: 1 })), String(Keyed({ k: "a", v: "x" })))
const Nullable = type({ o: type({ "+": "delete", a: "string" }).or("null") })
console.log(JSON.stringify(Nullable({ o: { a: "a", b: 1 } })), JSON.stringify(Nullable({ o: null })))
const Parent = type({ child: { "+": "delete", a: "string" }, other: "string = 'y'" })
console.log(JSON.stringify(Parent({ child: { a: "a", b: 1 } })))
const unchanged = { child: { a: "a" }, other: "o" }
console.log(Parent(unchanged) === unchanged, Parent(unchanged).child === unchanged.child)
const Env = type({ "+": "delete", a: "string" })
process.env.a = "abc"
process.env.kept = "1"
const fromEnv = Env(process.env)
console.log(fromEnv === process.env, JSON.stringify(fromEnv), process.env.kept)
class Tagged { a = "abc"; extra = 1; get [Symbol.toStringTag]() { return "T" } }
const tagged = new Tagged()
console.log(Env(tagged) === tagged, Object.keys(tagged))
`
		)

		// the case above compares builds with each other, which agree where each
		// runs a narrow twice, so this counts against arktype's once per check
		it("runs a narrow once where it deletes", async () => {
			const root = fixture(
				"deletes-once",
				appOf(
					unproved,
					`const Del = type({ "+": "delete", a: N, c: "string = 'x'", d: { "+": "delete", e: N } })
run(() => Del({ a: "abc", d: { e: "abc", x: 1 }, x: 1 }))
const Listed = type({ "+": "delete", l: N.array() })
run(() => Listed({ l: ["abc", "abcd"], x: 1 }))
run(() => Listed.array()([{ l: ["abc"] }, { l: ["abcd"], x: 1 }]))`
				)
			)
			attest(behaviorOf(await bundle(root)))
				.snap(`{"a":"abc","c":"x","d":{"e":"abc"}} 2
{"l":["abc","abcd"]} 2
[{"l":["abc"]},{"l":["abcd"]}] 2
`)
		})
	})

	it("leaves a key a Type ignores, whatever the program's config does", async () => {
		const root = writeFixture(
			{
				"config.ts": `import { configure } from "arktype/config"

configure({ onUndeclaredKey: "delete" })
`,
				"main.ts": `import "./config.ts"
import { type } from "arktype"

export const Ignoring = type({ "+": "ignore", a: "string" })
export const Deleting = type({ a: "string" })
const data = { a: "a", z: 1 }
console.log(JSON.stringify(Ignoring(data)), Ignoring.allows(data))
console.log(JSON.stringify(Deleting(data)))
${repaying}
`
			},
			tempPath("checkers", "ignored")
		)
		attest(
			behaviorOf(await bundle(root, { ...smallest, config: "config.ts" }))
		).equals('{"a":"a","z":1} true\n{"a":"a"}\n')
	})

	it("transforms a key whose callback reads ctx, which sees the key's path", async () => {
		const root = fixture(
			"ctxUnderDeleting",
			`import { type } from "arktype"

const paths: unknown[] = []
const isValid = (value: unknown, ctx: any) => {
	paths.push([...ctx.path])
	return value !== "bad" || ctx.mustBe("valid")
}
const T = type({
	outer: { "+": "delete", v: type("string").narrow(isValid) },
	other: "number"
})
const Piped = type("string.json.parse").pipe(T)
const show = (out: unknown) =>
	console.log(
		out instanceof type.errors ?
			out.summary
		:	JSON.stringify(out),
		JSON.stringify(paths.splice(0))
	)
show(T({ outer: { v: "a", extra: 1 }, other: 1 }))
show(T({ outer: { v: "bad" }, other: 1 }))
show(Piped('{ "outer": { "v": "bad" }, "other": 1 }'))
${repaying}
`
		)
		attest(behaviorOf(await bundle(root, smallest))).equals(runPlain(root))
	})

	it("writes a ctx's propString as arktype writes a path: a key, an index, a key that isn't an identifier and a symbol", async () => {
		const root = fixture(
			"ctxPropString",
			`import { type } from "arktype"

const tag = Symbol("tag")
const seen: string[] = []
const isValid = (value: unknown, ctx: any) => {
	seen.push(ctx.propString)
	return value !== "bad" || ctx.mustBe("valid")
}
const Leaf = type("string").narrow(isValid)
const T = type({
	plain: Leaf,
	"a key": Leaf,
	items: Leaf.array(),
	nested: { "0": Leaf, [tag]: Leaf },
	record: { "[string]": Leaf }
})
const show = (out: unknown) =>
	console.log(
		out instanceof type.errors ?
			out.summary
		:	JSON.stringify(out),
		JSON.stringify(seen.splice(0).sort())
	)
show(Leaf("a"))
show(
	T({
		plain: "a",
		"a key": "b",
		items: ["c", "bad"],
		nested: { "0": "d", [tag]: "e" },
		record: { "x y": "f", z: "bad" }
	})
)
${repaying}
`
		)
		const dynamic = runPlain(root)
		attest(dynamic).snap(`"a" [""]
items[1] must be valid
record.z must be valid ["[\\"a key\\"]","[\\"a key\\"]","items[0]","items[0]","items[1]","items[1]","nested[\\"0\\"]","nested[Symbol(tag)]","plain","plain","record.z","record[\\"x y\\"]"]
`)
		attest(behaviorOf(await bundle(root, smallest))).equals(dynamic)
		attest(behaviorOf(await bundle(root))).equals(dynamic)
	})

	it("writes a ctx's propString where no key of the program is bracketed and its narrow only tests", async () => {
		const root = fixture(
			"ctxPropStringPlain",
			`import { type } from "arktype"

const seen: string[] = []
const isShort = (value: string, ctx: any) => {
	seen.push(ctx.propString)
	return ctx.propString.length < 9 && value.length < 3
}
const T = type({ a: { b: type("string").narrow(isShort) }, c: "number" })
const show = (out: unknown) =>
	console.log(
		out instanceof type.errors ?
			out.summary
		:	JSON.stringify(out),
		JSON.stringify(seen.splice(0))
	)
show(T({ a: { b: "ok" }, c: 1 }))
show(T({ a: { b: "long" }, c: "1" }))
${repaying}
`
		)
		const dynamic = runPlain(root)
		attest(dynamic).snap(`{"a":{"b":"ok"},"c":1} ["a.b"]
a.b must be valid according to isShort
c must be a number ["a.b","a.b"]
`)
		attest(behaviorOf(await bundle(root, smallest))).equals(dynamic)
	})

	it("checks a transforming key a pipe reaches before applying it where no callback reads ctx", async () => {
		const root = fixture(
			"checkedByPipe",
			appOf(
				proved,
				`const T = type({ outer: { "+": "delete", v: N }, other: "number" })
const Piped = type("string.json.parse").pipe(T)
run(() => Piped('{ "outer": { "v": "a" }, "other": 1 }'))
`
			)
		)
		const compiled = behaviorOf(await bundle(root))
		attest(compiled).equals("outer.v must be valid according to isLong 3\n")
		attest(behaviorOf(await bundle(root, smallest))).equals(compiled)
	})

	it("finds what a default a function returns fails where a key beside its shape fails", async () => {
		const root = fixture(
			"failingDefaultBeside",
			appOf(
				proved,
				`const low = () => { globalThis.calls++; return 1 }
const Limits = type({ max: type("number > 5").default(low) })
const Settings = type({ "name?": "string", limits: Limits, "all?": Limits.array() })
run(() => Settings({ name: 1, limits: {} }))
run(() => Settings({ limits: {} }))
run(() => Settings({ name: 1, limits: { max: 9 }, all: [{ max: 6 }, {}] }))
run(() => Settings({ name: 1, limits: { max: 9 } }))
`
			)
		)
		const compiled = behaviorOf(await bundle(root))
		attest(compiled).equals(
			`name must be a string
limits.max must be more than 5 1
limits.max must be more than 5 1
name must be a string
all[1].max must be more than 5 1
name must be a string 0
`
		)
		attest(behaviorOf(await bundle(root, smallest))).equals(compiled)
	})

	it("reads a failing value once at each depth, with no ctx", async () => {
		const js = await bundle(
			fixture(
				"failingOnce",
				appOf(
					proved,
					`const Deep = type({ a: { b: { c: { d: { e: N } } } } })
run(() => Deep.allows({ a: { b: { c: { d: { e: "x" } } } } }))
`
				)
			),
			smallest
		)
		attest(behaviorOf(js)).equals("false 1\n")
	})

	it("reads each key of an object once where it asks for its first", async () => {
		const js = await bundle(
			fixture(
				"readsKeysOnce",
				`import { type } from "arktype"

const User = type({ id: "string.uuid", email: "string.email", joined: "string.date.iso", tags: "string[]" })
const reads: string[] = []
const user = {}
for (const [key, value] of Object.entries({ id: "1f0c3a52-7b1e-4c5d-9a8b-2e3f4a5b6c7d", email: "ada@example.com", joined: "2026-10-09", tags: [] }))
	Object.defineProperty(user, key, { enumerable: true, get: () => (reads.push(key), value) })
console.log(User.allows(user), User(user) === user, reads.join())
`
			),
			smallest
		)
		// a size build asks for its first key, reading none
		attest(js.includes('"id" in data')).equals(true)
		attest(behaviorOf(js)).equals(
			"true true id,email,joined,tags,id,email,joined,tags\n"
		)
	})

	describe("a shape of many keys that may be absent", () => {
		const optionalKeys = Array.from(
			{ length: 48 },
			(_, i) => `"k${i}?": "string"`
		).join(", ")

		const app = (body: string) => `import { type } from "arktype"

const show = (out: unknown) =>
	console.log(
		out instanceof type.errors ?
			out.summary
		:	[JSON.stringify(out), Object(out).constructor?.name, Object.keys(Object(out))]
	)
${body}
${repaying}
`

		const itWritesAsArktype = (
			name: string,
			body: string,
			forms: ("dObj" | "dClosed" | "dT" | "dDel" | "dTF" | "dDelFail")[] = [
				"dDel"
			]
		) =>
			it(name, async () => {
				const root = fixture(`sited-${name.replace(/\W+/g, "-")}`, app(body))
				const js = await bundle(root, smallest)
				attest(
					(["dClosed", "dT", "dDel", "dTF", "dDelFail"] as const).filter(form =>
						js.includes(`/* @__PURE__ */ ${form}(`)
					)
				).equals(forms.filter(f => f !== "dObj"))
				attest(behaviorOf(js)).equals(runPlain(root))
			})

		itWritesAsArktype(
			"deletes keys it doesn't declare, the rest in its order",
			`const T = type({ "+": "delete", a: "string", ${optionalKeys}, z: "number" })
show(T({ z: 1, k3: "x", a: "a", other: 1 }))
show(T({ a: "a", z: 1, k1: undefined }))
show(T({ a: 1, k47: 2 }))
show(T(1))
console.log(T.allows({ a: "a", z: 1, k47: 1 }), T.allows({ a: "a", z: 1, k47: "x" }), T.allows({ a: "a" }))
class Held { a = "a"; z = 1; k2 = "x"; other = 1 }
show(T(new Held()))
show(T(Object.create({ a: "a", z: 1, k4: "inherited" })))
show(T(Object.defineProperties({}, { a: { value: "a" }, z: { value: 1 }, k5: { value: "hidden" } })))`
		)

		const parsing = `const Bad = type("number")
const parsed = type("string").pipe(s => (s === "bad" ? Bad(s) : s.length))`

		itWritesAsArktype(
			"writes each default and transform where it deletes",
			`${parsing}
const T = type({
	"+": "delete",
	parsed,
	"maybeParsed?": parsed,
	literal: "number = 1",
	byFunction: type("string[]").default(() => ["x"]),
	nested: { "+": "delete", a: "string" },
	${optionalKeys}
})
show(T({ parsed: "1", other: 1, nested: { a: "a", b: 1 } }))
show(T({ parsed: "1", maybeParsed: "22", literal: 3, byFunction: [], k0: "x", nested: { a: "a" } }))
show(T({ parsed: "bad", nested: { a: "a" } }))
show(T({ parsed: "bad", maybeParsed: "bad", nested: { a: "a" } }))
show(T({ parsed: "1", nested: {} }))
const Literal = type({ "+": "delete", literal: "number = 1", "nested?": { "+": "delete", a: "string" }, ${optionalKeys} })
show(Literal({ other: 1, nested: { a: "a", b: 1 }, k1: "x" }))
show(Literal({ literal: 2 }))
class Held { parsed = "1"; other = 1; nested = { a: "a", b: 1 } }
const held = T(new Held())
show(held)`,
			["dDel", "dDelFail"]
		)

		itWritesAsArktype(
			"only transforming what can change without deleting",
			`${parsing}
const Parsing = type({ parsed, "maybeParsed?": parsed, byFunction: type("string[]").default(() => ["x"]), ${optionalKeys} })
const Literal = type({ literal: "number = 1", ${optionalKeys} })
const data = { parsed: "1", other: 1, k3: "x" }
show(Parsing(data))
show(Parsing({ parsed: "bad" }))
const hidden = Object.defineProperty({ other: 1 }, "k3", { value: "hidden" })
const out: any = Literal(hidden)
show(out)
console.log(out.k3, out === hidden)
const full = { literal: 2, k1: "x" }
console.log(Literal(full) === full)`,
			["dT", "dTF"]
		)

		itWritesAsArktype(
			"rejects keys it doesn't declare",
			`const T = type({ "+": "reject", a: "string", ${optionalKeys} })
show(T({ a: "a", k1: "x" }))
show(T({ a: "a", other: 1 }))
console.log(T.allows({ a: "a", k1: "x" }), T.allows({ a: "a", other: 1 }), T.allows(Object.create({ other: 1, a: "a" })))`,
			["dClosed"]
		)

		itWritesAsArktype(
			"finds what's present as arktype does, reading no further than a failure",
			`const T = type({ a: "string", u: "string | undefined", "a-b?": "number", "class?": "number", ${optionalKeys} })
const present = { a: "a", u: undefined }
console.log(T.allows(present), T.allows({ a: "a" }), T.allows({ a: "a", u: "u", "a-b": 1, class: 1 }), T.allows({ a: "a", u: "u", "a-b": "x" }), T.allows({ a: "a", u: "u", class: "x" }))
show(T({ a: "a" }))
console.log(T.allows(Object.create({ ...present, k1: 1 })), T.allows({ ...present, k1: undefined }))
console.log(T.allows(Object.defineProperty({ ...present }, "k2", { value: 1 })))
console.log(T.allows(new Proxy({ ...present }, { has: (data, k) => k === "k3" || k in data, get: (data, k) => k === "k3" ? 1 : (data as any)[k] })))
console.log(T.allows({ a: 1, u: "u", get k0(): string { throw new Error("read past a failure") } }))`,
			["dObj"]
		)

		it("holds nothing a closed shape or a failing transform calls where its shapes do neither", async () => {
			const root = fixture(
				"sited-open",
				app(`const T = type({ literal: "number = 1", ${optionalKeys} })
const data = { k1: "x", other: 1 }
const out: any = T(data)
show(out)
console.log(out === data, T({ literal: 2 }).literal, T.allows({ k1: 1 }))
show(T({ k1: 1, k2: 2 }))`)
			)
			const js = await bundle(root, smallest)
			attest(
				["dT(", "dTF(", "class DirectWritten", "dClosed("].filter(name =>
					js.includes(name)
				)
			).equals(["dT("])
			attest(behaviorOf(js)).equals(runPlain(root))
		})

		it("writes a default replacing undefined where config says it does", async () => {
			const root = writeFixture(
				{
					"config.ts": `import { configure } from "arktype/config"
configure({ exactOptionalPropertyTypes: false })
`,
					"main.ts": `import "./config.ts"
${app(`const T = type({ "+": "delete", literal: "number = 1", byFunction: type("string[]").default(() => ["x"]), "maybe?": "string", ${optionalKeys} })
show(T({}))
show(T({ literal: undefined, byFunction: undefined, maybe: undefined, k1: undefined }))
show(T({ literal: 2, byFunction: [], maybe: "x", k1: "y" }))
show(T({ literal: "x" }))`)}`
				},
				tempPath("checkers", "sited-config")
			)
			const js = await bundle(root, { ...smallest, config: "config.ts" })
			attest(js.includes(" dDelFail(")).equals(true)
			attest(behaviorOf(js)).equals(runPlain(root))
		})
	})

	describe("a root in a cycle", () => {
		it("compiles a root `this` names, so cyclic data stops at the alias depth", () => {
			// `this` resolves to a node equal to the root, not the root itself. A
			// checker's Allows passes no depth on, so one written for it would
			// follow cyclic data until the stack overflows
			const { code } = precompileStandalone(
				{ T: type({ foo: { bar: "this" } }) },
				{ configured: false, optimize: "size" }
			)
			attest(code.includes("runtime.sited(")).equals(false)
			const root = writeFixture(
				{
					"artifact.js": code,
					"main.ts": `import { T } from "./artifact.js"

const cyclic: any = { foo: {} }
cyclic.foo.bar = cyclic
const validator = T()
console.log(validator.allows(cyclic), validator(cyclic) === cyclic, validator.allows({ foo: { bar: { foo: 1 } } }))
`
				},
				tempPath("checkers", "cyclic-root")
			)
			attest(runPlain(root)).equals("true true false\n")
		})

		it("fails data where a filter is asked of a cycle whose keys transform", async () => {
			const root = fixture(
				"cyclic-filter",
				`import { type } from "arktype"

const print = (out: unknown) =>
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
// asked before its keys' morphs run, so of a structure that transforms
const Comment = type({ text: "string.trim", "reply?": "this" }).filter(comment => comment.text !== "")
print(Comment({ text: 1 }))
print(Comment({ text: " a ", reply: { text: 1 } }))
print(Comment({ text: "" }))
print(Comment({ text: " a ", reply: { text: " b " } }))
${repaying}
`
			)
			const checkers = await bundle(root, smallest)
			attest(checkers.includes("holdingAlias(")).equals(true)
			// as arktype prints them
			attest(behaviorOf(checkers)).equals(`text must be a string
reply.text must be a string
must be valid according to an anonymous predicate
{"text":"a","reply":{"text":"b"}}
`)
		})

		it("passes a ctx to a key's callback where a filter is asked of a cycle whose keys transform", async () => {
			const root = fixture(
				"cyclic-ctx-filter",
				`import { type } from "arktype"

const print = (out: unknown) =>
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))
const named = (s: string, ctx: { mustBe(expected: string): boolean }) => s !== "" || (ctx.mustBe("named"), ctx.mustBe("set"))
const Comment = type({ by: type("string").narrow(named), text: "string.trim", "reply?": "this" }).filter(comment => comment.by !== "root")
print(Comment({ by: "", text: " a " }))
print(Comment({ by: "root", text: "" }))
print(Comment({ by: "a", text: " a ", reply: { by: "b", text: " b " } }))
${repaying}
`
			)
			// as arktype prints them
			attest(behaviorOf(await bundle(root, smallest))).equals(`by must be named
by must be set
must be valid according to an anonymous predicate
{"by":"a","text":"a","reply":{"by":"b","text":"b"}}
`)
		})
	})

	describe("unit-literal array defaults and selective partial/required", () => {
		it("precompiles unit-literal array defaults with fresh copies in speed and size builds", async () => {
			const root = writeFixture(
				{
					"main.ts": `import { type } from "arktype"

const Config = type({
	hosts: "string[] = ['localhost']",
	ports: "number[] = [3000, 8080]",
	dates: "Date[] = [d'2025-01-01']",
	mixed: "(bigint | undefined)[] = [-5n, undefined, 2n]"
})
const a: any = Config.assert({})
a.hosts.push("mutated")
const b: any = Config.assert({})
console.log(
	JSON.stringify(a.hosts),
	JSON.stringify(b.hosts),
	JSON.stringify(b.ports),
	b.dates[0].toISOString(),
	a.hosts !== b.hosts,
	a.dates[0] !== b.dates[0],
	b.mixed.map((x: unknown) => (typeof x === "bigint" ? x.toString() + "n" : String(x))).join(",")
)
const Base = type({ a: "string", b: "number", "c?": "boolean" })
const P = Base.partial("a")
const R = P.required("a", "c")
console.log(P.allows({ b: 1 }), P.allows({}), R.allows({ a: "x", b: 1, c: true }), R.allows({ a: "x", b: 1 }))
`
				},
				tempPath("checkers", "array-literal-defaults")
			)
			const expected = runPlain(root)
			attest(expected).equals(
				'["localhost","mutated"] ["localhost"] [3000,8080] 2025-01-01T00:00:00.000Z true true -5n,undefined,2n\ntrue false true false\n'
			)
			attest(behaviorOf(await bundle(root))).equals(expected)
			attest(behaviorOf(await bundle(root, smallest))).equals(expected)
		})
	})

	describe("labeled morphs and post-morph narrows", () => {
		it("preserves labels across speed, size, smallest, first and none error modes", async () => {
			const root = writeFixture(
				{
					"main.ts": `import { lineOf, type } from "arktype"

const DeleteRange = type({ "+": "delete", start: "string", end: "string" })
	.narrow((r, ctx) => r.end >= r.start || ctx.mustBe("valid range"))
	.label("Date range")
const DefaultedCfg = type({ a: "string = 'x'" })
	.narrow((r, ctx) => r.a.length > 1 || ctx.mustBe("long enough"))
	.label("Config")
const Form = type({
	name: type("string.trim").to("string > 0").label("Full name"),
	port: type("string.integer.parse").to("1 <= number <= 65535").label("Port")
})
const Payload = type("string.json.parse").to({ name: "string" }).label("Payload")

const show = (t: any, input: unknown) => {
	const out = t(input)
	if (out instanceof type.errors)
		console.log(JSON.stringify([out.summary, out.issues.map(lineOf)]))
	else console.log("ok")
}
show(DeleteRange, { start: "2", end: "1" })
show(DefaultedCfg, {})
show(Form, { name: "   ", port: "99999" })
show(Payload, "{}")
show(Payload, "123")
${repaying}
`
				},
				tempPath("checkers", "labeled-morphs")
			)
			const expected = runPlain(root)
			attest(expected).equals(
				[
					JSON.stringify([
						"Date range must be valid range",
						["Date range must be valid range"]
					]),
					JSON.stringify([
						"Config must be long enough",
						["Config must be long enough"]
					]),
					JSON.stringify([
						"Full name must be non-empty\nPort must be at most 65535",
						["Full name must be non-empty", "Port must be at most 65535"]
					]),
					JSON.stringify([
						"name must be a string (was missing)",
						["name must be a string (was missing)"]
					]),
					JSON.stringify([
						"Payload must be an object",
						["Payload must be an object"]
					])
				].join("\n") + "\n"
			)
			attest(behaviorOf(await bundle(root))).equals(expected)
			attest(behaviorOf(await bundle(root, { optimize: "size" }))).equals(
				expected
			)
			attest(behaviorOf(await bundle(root, smallest))).equals(expected)
			// errors: "first" keeps the first labeled issue on each failure
			attest(
				behaviorOf(await bundle(root, { optimize: "size", errors: "first" }))
			).equals(
				[
					JSON.stringify([
						"Date range must be valid range",
						["Date range must be valid range"]
					]),
					JSON.stringify([
						"Config must be long enough",
						["Config must be long enough"]
					]),
					JSON.stringify([
						"Full name must be non-empty",
						["Full name must be non-empty"]
					]),
					JSON.stringify([
						"name must be a string (was missing)",
						["name must be a string (was missing)"]
					]),
					JSON.stringify([
						"Payload must be an object",
						["Payload must be an object"]
					])
				].join("\n") + "\n"
			)
			// errors: "none" still fails cleanly without crashing
			attest(
				behaviorOf(await bundle(root, { optimize: "size", errors: "none" }))
			).equals(
				[
					JSON.stringify(["is invalid", ["is invalid"]]),
					JSON.stringify(["is invalid", ["is invalid"]]),
					JSON.stringify(["is invalid", ["is invalid"]]),
					JSON.stringify(["is invalid", ["is invalid"]]),
					JSON.stringify(["is invalid", ["is invalid"]])
				].join("\n") + "\n"
			)
		})

		it("preserves declared non-enumerable own props when deleting undeclared keys", async () => {
			const root = fixture(
				"delete-non-enum",
				`import { type } from "arktype"

const Clean = type({ a: "string", secret: "string", "+": "delete" })
class WithHidden {
	a = "hi"
	extra = 1
	constructor() {
		Object.defineProperty(this, "secret", { value: "keep", enumerable: false })
	}
}
const nullProto = Object.assign(Object.create(null), { a: "hi", extra: 1 })
Object.defineProperty(nullProto, "secret", { value: "keep", enumerable: false })

const out1 = Clean(new WithHidden()) as any
const out2 = Clean(nullProto) as any
console.log(JSON.stringify([out1.a, out1.secret, "extra" in out1, out1 instanceof WithHidden]))
console.log(JSON.stringify([out2.a, out2.secret, "extra" in out2, Object.getPrototypeOf(out2) === null]))
${repaying}
`
			)
			const expected = `["hi","keep",false,true]\n["hi","keep",false,true]\n`
			attest(behaviorOf(await bundle(root))).equals(expected)
			attest(behaviorOf(await bundle(root, { optimize: "size" }))).equals(
				expected
			)
			attest(behaviorOf(await bundle(root, smallest))).equals(expected)
		})

		it("rejects undeclared keys on both nested and parent closed shapes in size mode", async () => {
			const root = fixture(
				"deep-reject-closed",
				`import { type } from "arktype"

const Deep = type({
	name: "string",
	nested: { foo: "string", num: "number" }
}).onDeepUndeclaredKey("reject")

const show = (out: unknown) =>
	console.log(out instanceof type.errors ? out.summary : JSON.stringify(out))

show(Deep({ name: "ok", nested: { foo: "bar", num: 1 } }))
show(Deep({ name: "ok", extra: "x", nested: { foo: "bar", num: 1, innerExtra: "y" } }))
show(Deep({ name: "ok", nested: { foo: "bar", num: "bad", innerExtra: "y" } }))
${repaying}
`
			)
			const plain = runPlain(root)
			attest(behaviorOf(await bundle(root, { optimize: "size" }))).equals(plain)
			attest(behaviorOf(await bundle(root, smallest))).equals(plain)
		})
	})
})
