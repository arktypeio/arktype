// a library built on arktype, exporting each shape of Type whose declaration
// tsc writes out. testBuild.ts emits its declarations against the build.
import {
	annotatingFallback,
	ark,
	ArkErrors,
	byAncestorPath,
	byPath,
	configure,
	declare,
	define,
	firstIssue,
	flatByPath,
	flatMessagesByPath,
	fn,
	fromJsonSchema,
	generic,
	keywords,
	lineOf,
	match,
	messageIn,
	scope,
	ToJsonSchemaError,
	type,
	type ArkError,
	type FromJsonSchema as FromJsonSchemaFn,
	type Locale,
	type Module,
	type ReadableIssue,
	type Scope,
	type ScopeParser
} from "arktype"
import { codec } from "arktype/codecs"
import { graph, project } from "arktype/graph"
import {
	describeCause,
	describeMissing,
	groupByPath,
	isolate,
	labelOf,
	listPattern,
	printedActualOf,
	writeKeywordExpected
} from "arktype/i18n"
import { de } from "arktype/locales/de"
import { en } from "arktype/locales/en"
import { regex } from "arktype/regex"

export const User = type({ name: "string", age: "number" })
export const Name = type("string")
export const Age = type("number")
export const Born = type("Date")
export const Tags = type("string[]")
export const Pair = type(["string", "...", "number[]"])
export const Flag = type("boolean")
export const Unknown = type("unknown")
export const Enumerated = type.enumerated("a", 1, true)
export const Instance = type.instanceOf(Map)
export const Or = type("string").or("number")
export const And = type.and({ a: "string" }, { b: "string" })
export const Merged = User.merge({ email: "string.email" })
export const Picked = User.pick("name")
export const PartialName = User.partial("name")
export const RequiredName = PartialName.required("name")
export const Keys = User.keyof()
export const Props = User.props
export const Users = User.array()
export const Narrowed = type("number").narrow(
	(n, ctx) => n > 0 || ctx.mustBe("positive")
)
export const Branded = type("string").brand("id")

export const Parsed = type("string.numeric.parse")
export const ParsedIn = Parsed.in
export const ParsedOut = Parsed.out
export const Piped = type("string").pipe(s => s.length)
export const PipedTo = type("string").pipe(s => s.length, type("number > 0"))
export const To = type("string").to("number")
export const Json = type("string.json.parse")
export const Form = type("FormData.parse")
export const Defaulted = type({ role: "'admin' | 'member' = 'member'" })
export const DefaultedProps = Defaulted.props
export const WithDefault = type("number").default(0)
export const EpochMs = codec("number.integer", "Date", {
	decode: n => new Date(n),
	encode: d => d.getTime()
})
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
export const EventWithGraph = type({ name: "string", at: TimestampGraph })
export const EventProjected = EventWithGraph.project("iso", "ms")
export const LiftedGraph = graph
	.lift(EventWithGraph)
	.vertex("json", "string.json")
	.edge("json", "iso", {
		to: s => JSON.parse(s),
		from: v => JSON.stringify(v)
	})

export const types = scope({ id: "string", user: { id: "id" } })
export const scopeCfg = types.config
export const Owned = types.type({ owner: "user" })
export const typeOf = types.type
export const matchOf = types.match
export const exported = types.export()
export const nested = scope({
	"#hidden": "string",
	sub: scope({ x: "string" }).export()
}).export()
export const generics = scope({ "box<t>": { box: "t" } }).export()
export const BoxOf = generic("t")({ box: "t" })
export const Box = BoxOf("string")
export const definition = define({ a: "string" })
export const declared = type.declare<{ a: string }>().type({ a: "string" })
export const makeUser = () => type({ made: "string" })

export const matcher = match({
	string: s => s.length,
	number: n => n,
	default: "assert"
})
export const kindMatcher = match
	.in<{ kind: string }>()
	.at("kind")
	.match({ "'a'": o => o, default: "never" })
export const length = fn("string", ":", "number")(s => s.length)
export const join = fn(
	"string",
	"...",
	"number[]",
	":",
	"string"
)((s, ...n) => s + n.join())

export const pattern = regex("^a(b)?$")
export const FromJsonSchema = fromJsonSchema({
	type: "object",
	properties: { name: { type: "string" } },
	required: ["name"]
})
export const FromStandardSchema = fromJsonSchema(User)
export const intersection = FromJsonSchema.and(User)
// public values, methods, metadata, keywords, locales and helpers
export const userMeta = User.meta
export const userConfigure = User.configure
export const userJsonSchema = User.toJsonSchema()
export const toJsonSchemaMethod = User.toJsonSchema
export const toJsonSchemaErrorCtor = ToJsonSchemaError
export const fallback = annotatingFallback
export const kw = keywords
export const kwString = keywords.string
export const kwStringBase64 = keywords.string.base64
export const kwStringBoolean = keywords.string.boolean
export const kwStringDate = keywords.string.date
export const kwStringDateIso = keywords.string.date.iso
export const kwStringDateIsoDate = keywords.string.date.iso.date
export const kwStringNormalizeNfc = keywords.string.normalize.NFC
export const kwStringUpper = keywords.string.upper
export const kwNumber = keywords.number
export const kwObject = keywords.object
export const kwObjectJson = keywords.object.json
export const kwJson = keywords.json
export const kwUnknown = keywords.unknown
export const kwArray = keywords.Array
export const kwArrayIndex = type.arrayIndex
export const kwTypedArray = keywords.TypedArray
export const kwFormData = keywords.FormData
export const arkScope = ark
export const scopeFn = scope
export const codecFn = codec
export const graphFn = graph
export const projectFn = project
export const typeFn = type
export const typeModule = type.module
export const typeSchema = type.schema
export const matchFn = match
export const fnFn = fn
export const genericFn = generic
export const defineFn = define
export const declareFn = declare
export const configureFn = configure
export const fromJsonSchemaFn = fromJsonSchema
export const regexFn = regex
export const arkErrorsCtor = ArkErrors
export const summaryInOf = (errors: ArkErrors) => errors.summaryIn
export const messageInFn = messageIn
export const formatErrorIn = (error: ArkError, locale: Locale) =>
	messageIn(error, locale)
export const byPathFn = byPath
export const byAncestorPathFn = byAncestorPath
export const flatByPathFn = flatByPath
export const firstIssueFn = firstIssue
export const flatMessagesByPathFn = flatMessagesByPath
export const formatErrorLine = lineOf
export const formatReadableIssue = (issue: ReadableIssue): string =>
	lineOf(issue)
export const enLocale = en
export const deLocale = de
export const spreadLocale = { ...de, tag: "de-AT" }
export const i18nHelpers = {
	describeCause,
	describeMissing,
	groupByPath,
	isolate,
	labelOf,
	listPattern,
	printedActualOf,
	writeKeywordExpected
}
export type ExportedHelpers = [
	FromJsonSchemaFn,
	ScopeParser,
	Module.infer<typeof exported>,
	Module.infer.In<typeof exported>,
	Module.infer.Out<typeof exported>,
	Scope.infer<typeof types>,
	Scope.infer.In<typeof types>,
	Scope.infer.Out<typeof types>
]

// each generic keyword, declared by its Hkt
export const RecordOf = type.Record
export const recordKeyword = keywords.Record
export const pickKeyword = keywords.Pick
export const omitKeyword = keywords.Omit
export const partialKeyword = keywords.Partial
export const requiredKeyword = keywords.Required
export const excludeKeyword = keywords.Exclude
export const extractKeyword = keywords.Extract
export const mergeKeyword = keywords.Merge
export const liftFromKeyword = keywords.Array.liftFrom
