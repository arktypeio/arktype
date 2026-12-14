// typechecked against the built packages with each supported TypeScript
// version in CI to ensure inference holds outside the version we test with
import { regex } from "arkregex"
import { fromJsonSchema, match, scope, type } from "arktype"
import { codec } from "arktype/codecs"
import { graph } from "arktype/graph"

type equals<l, r> =
	(<t>() => t extends l ? 1 : 0) extends <t>() => t extends r ? 1 : 0 ? true
	:	false

const assertEquals = <l, r>(
	..._: equals<l, r> extends true ? [] : [never]
) => {}

export const User = type({
	name: "string",
	age: "number.integer >= 0",
	"email?": "string.email",
	tags: "string[]",
	role: "'admin' | 'user' = 'user'"
})

assertEquals<
	typeof User.infer,
	{
		name: string
		age: number
		email?: string
		tags: string[]
		role: "admin" | "user"
	}
>()

assertEquals<
	typeof User.inferIn,
	{
		name: string
		age: number
		email?: string
		tags: string[]
		role?: "admin" | "user"
	}
>()

export const Parsed = type("string.numeric.parse").pipe(n => `${n}` as const)

assertEquals<typeof Parsed.inferIn, string>()
assertEquals<typeof Parsed.infer, `${number}`>()

export const Tuple = type(["string", "number?", "...", "boolean[]"])

assertEquals<typeof Tuple.infer, [string, number?, ...boolean[]]>()

export const Union = type({ kind: "'a'", a: "number" }).or({
	kind: "'b'",
	b: "string"
})

assertEquals<
	typeof Union.infer,
	{ kind: "a"; a: number } | { kind: "b"; b: string }
>()

assertEquals<
	type.infer<{ blob: "Blob"; file: "File"; headers: "Headers"; url: "URL" }>,
	{ blob: Blob; file: File; headers: Headers; url: URL }
>()

const Age = type("number | undefined")

// keeps undefined where TS drops it from an optional key, as it does without
// exactOptionalPropertyTypes
export const Aged = type({ age: Age, ages: [Age] })

assertEquals<
	typeof Aged.infer,
	{ age: number | undefined; ages: [number | undefined] }
>()

// a Type piped to is read the same way, so it kept its undefined only with
// exactOptionalPropertyTypes
export const PipedToAge = type("unknown").pipe(Age)

assertEquals<typeof PipedToAge.infer, number | undefined>()

export const ToAge = type("unknown").to(Age)

assertEquals<typeof ToAge.infer, number | undefined>()

// a cast has no required marker to read, so it's still read through the
// optional one
export const Cast = type({
	c: {} as type.cast<{ a: 1 }>,
	u: {} as type.cast<string | undefined>
})

assertEquals<typeof Cast.infer, { c: { a: 1 }; u: string | undefined }>()

// an optional key declared to allow undefined can be defined to, whether or
// not undefined is dropped from it
export const DeclaredUndefinable = type
	.declare<{ a?: string | undefined; "@"?: number | undefined }>()
	.type({
		"a?": "string | undefined",
		"\\@": "number | undefined?"
	})

// so can one whose definition allows undefined only on the side declared: a
// morph's output, a morph's input or the input of a default
export const DeclaredUndefinableOut = type
	.declare<{ f?: string | undefined }, { side: "out" }>()
	.type({
		"f?": ["string", "=>", (s: string): string | undefined => s]
	})

export const DeclaredUndefinableIn = type
	.declare<{ f?: string | undefined }, { side: "in" }>()
	.type({
		"f?": ["string | undefined", "=>", (s: string | undefined) => s ?? ""]
	})

export const DeclaredUndefinableDefault = type
	.declare<{ f?: string | undefined }, { side: "in" }>()
	.type({
		f: ["string | undefined", "=", "x"]
	})

const boxOf = type("<t>", { box: "t" })
export const StringBox = boxOf("string")

assertEquals<typeof StringBox.infer, { box: string }>()

const $ = scope({
	Node: { value: "number", "next?": "Node" },
	List: { head: "Node" }
})
// not exported, since TS 7.1 rejects declaration emit for anonymous cyclic
// types (TS5088) that earlier versions elided to `any`
// https://github.com/microsoft/TypeScript/issues/64656
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const types = $.export()

assertEquals<typeof types.List.infer.head.value, number>()

// @ts-expect-error invalid keywords in a scope are type errors
scope({ name: "strng" })

// a morph's parameter is typed from the alias before it, which TS has to
// infer the scope without the morph to do
export const Morphs = scope({
	Named: { name: "string" },
	toName: ["Named", "=>", named => named.name]
}).export()

assertEquals<typeof Morphs.toName.inferIn, { name: string }>()
assertEquals<typeof Morphs.toName.infer, string>()

// infers each callback's parameter from the Types it pairs
export const EpochMs = codec("number.integer", "Date", {
	decode: n => new Date(n),
	encode: d => d.getTime()
})

assertEquals<typeof EpochMs.inferIn, number>()
assertEquals<typeof EpochMs.infer, Date>()

const parseInteger = (s: string) => Number.parseInt(s)

// callbacks that aren't contextually typed aren't inferred from either
export const Integer = codec("string", "number", {
	decode: parseInteger,
	encode: (n: number) => `${n}`
})

assertEquals<typeof Integer.infer, number>()

export const On = codec("1", "true", { decode: () => true, encode: () => 1 })

assertEquals<typeof On.infer, true>()

export const TimestampGraph = graph({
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

export const GraphEvent = type({ name: "string", at: TimestampGraph })
export const GraphEventIsoToMs = GraphEvent.project("iso", "ms")

assertEquals<typeof GraphEventIsoToMs.inferIn, { name: string; at: string }>()
assertEquals<typeof GraphEventIsoToMs.infer, { name: string; at: number }>()

export const LiftedGraph = graph
	.lift(GraphEvent)
	.vertex("json", "string.json")
	.edge("json", "iso", {
		to: s => JSON.parse(s),
		from: v => JSON.stringify(v)
	})

export const LiftedFromJson = LiftedGraph.project("json", "date")

assertEquals<typeof LiftedFromJson.inferIn, string>()
assertEquals<typeof LiftedFromJson.infer, { name: string; at: Date }>()

export const Mapped = type({ kind: "'a'", a: "string" })
	.or({ kind: "'b'", b: "number" })
	.map(prop => prop)

assertEquals<
	typeof Mapped.infer,
	{ kind: "a"; a: string } | { kind: "b"; b: number }
>()

export const sizeOf = match({
	string: s => s.length,
	number: n => n,
	default: "assert"
})

assertEquals<ReturnType<typeof sizeOf>, number>()

export const Id = regex("^id-(\\d+)$")

assertEquals<typeof Id.infer, `id-${string}`>()

// @ts-expect-error invalid keywords are type errors
type({ name: "strng" })

export const FromJsonSchema = fromJsonSchema({
	type: "object",
	properties: {
		name: { type: "string" },
		age: { type: "integer", minimum: 0 }
	},
	required: ["name"]
})

assertEquals<typeof FromJsonSchema.infer, { name: string; age?: number }>()
