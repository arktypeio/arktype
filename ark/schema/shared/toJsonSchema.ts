import {
	getBuiltinNameOfConstructor,
	hasDomain,
	printable,
	throwInternalError,
	type Constructor,
	type Domain,
	type Json,
	type requireKeys,
	type satisfy
} from "@ark/util"
import type { Predicate } from "../predicate.ts"
import { defaultValueSerializer, type ConstraintKind } from "./implement.ts"
import {
	ToJsonSchemaError,
	type JsonSchema,
	type writeDefaultJsonSchema,
	type writeNullableJsonSchema,
	type writeUnionJsonSchema
} from "./jsonSchema.ts"
import { namedReference, registeredReference } from "./registry.ts"
import type {
	StandardJSONSchemaV1,
	StandardSchemaV1
} from "./standardSchema.ts"

/** the Types from another copy of arktype, like 2.x, by the morph that validates with each */
export const foreignTypesByMorph: WeakMap<Function, StandardSchemaV1> =
	new WeakMap()

const throwFallback = <code extends ToJsonSchema.Code>(
	ctx: ToJsonSchema.ContextByCode[code]
): never => ToJsonSchema.throw(ctx.code, ctx)

const defaultConfig: ToJsonSchema.Context = {
	target: "draft-2020-12",
	dialect: "https://json-schema.org/draft/2020-12/schema",
	useRefs: false,
	aliasDefs: false,
	fallback: {
		arrayObject: throwFallback,
		arrayPostfix: throwFallback,
		arrayPrefix: throwFallback,
		defaultValue: throwFallback,
		defs: throwFallback,
		domain: throwFallback,
		indexKey: throwFallback,
		morph: throwFallback,
		patternFlags: throwFallback,
		patternIntersection: throwFallback,
		predicate: throwFallback,
		proto: throwFallback,
		symbolKey: throwFallback,
		unit: throwFallback,
		date: throwFallback
	}
}

const annotate = <schema extends JsonSchema>(
	base: schema,
	keyword: string,
	value: unknown
): schema => ({ ...base, [`x-arktype-${keyword}`]: value })

const appendAnnotation = <schema extends JsonSchema>(
	base: schema,
	keyword: string,
	value: unknown
): schema =>
	annotate(base, keyword, [
		...(((base as Record<string, unknown>)[`x-arktype-${keyword}`] as
			| unknown[]
			| undefined) ?? []),
		value
	])

// a schema has one pattern, so each other is a schema of allOf
const allOfPatterns = (
	ctx: ToJsonSchema.PatternIntersectionContext
): JsonSchema.String => {
	const { allOf = [] } = ctx.base as { allOf?: readonly JsonSchema[] }
	return { ...ctx.base, allOf: [...allOf, { pattern: ctx.pattern }] } as never
}

// writes what JSON Schema can't express as x-arktype-* keywords
export const annotatingFallback: ToJsonSchema.HandlerByCode = {
	arrayObject: ctx => annotate(ctx.base, "object", ctx.object),
	arrayPostfix: ctx => annotate(ctx.base, "postfix", ctx.elements),
	arrayPrefix: ({ base, elements, items }) => {
		const annotated = annotate(base, "prefix", elements)
		return items ? annotate(annotated, "items", items) : annotated
	},
	// written as the default itself
	defaultValue: ctx => defaultValueSerializer(ctx.value),
	defs: ctx => annotate(ctx.base, "defs", ctx.defs),
	domain: ctx => annotate(ctx.base, "domain", ctx.domain),
	indexKey: ctx =>
		appendAnnotation(ctx.base, "index", { key: ctx.key, value: ctx.value }),
	morph: ctx => annotate(ctx.base, "out", ctx.out),
	patternFlags: ctx =>
		appendAnnotation(ctx.base, "patterns", {
			rule: ctx.pattern,
			flags: ctx.flags
		}),
	patternIntersection: ctx => allOfPatterns(ctx),
	predicate: ctx =>
		appendAnnotation(ctx.base, "predicates", namedReference(ctx.predicate)),
	proto: ctx =>
		annotate(
			ctx.base,
			"proto",
			getBuiltinNameOfConstructor(ctx.proto) ?? registeredReference(ctx.proto)
		),
	symbolKey: ctx =>
		appendAnnotation(ctx.base, "symbolKeys", {
			key: ctx.key && registeredReference(ctx.key),
			value: ctx.value,
			optional: ctx.optional
		}),
	unit: ctx =>
		annotate(
			ctx.base,
			"unit",
			ctx.unit instanceof Date ? ctx.unit.toISOString()
			: hasDomain(ctx.unit, "object") || typeof ctx.unit === "symbol" ?
				registeredReference(ctx.unit)
			:	defaultValueSerializer(ctx.unit)
		),
	date: ctx => {
		const base = {
			...ctx.base,
			"x-arktype-proto": "Date",
			...(ctx.before && { "x-arktype-before": ctx.before.toISOString() }),
			...(ctx.after && { "x-arktype-after": ctx.after.toISOString() })
		}
		return ctx.notEqual ?
				annotate(
					base,
					"notEqual",
					ctx.notEqual.map(date => date.toISOString())
				)
			:	base
	}
}

const keepBase = (ctx: { base: JsonSchema }): never => ctx.base as never

// Standard JSON Schema converters only throw for unsupported options, so these
// keep what's representable
const standardFallback: ToJsonSchema.HandlerByCode = {
	arrayObject: keepBase,
	// draft-07 tuples keep their prefix in items
	arrayPostfix: ({ base: { items, additionalItems, ...base } }) =>
		(Array.isArray(items) ? { ...base, items } : base) as never,
	arrayPrefix: keepBase,
	defaultValue: () => undefined,
	// beside the $refs, which point to #/definitions/ here, so the schema
	// resolves its own, and a caller can move them to components.schemas
	defs: ({ base, defs }) => ({ ...base, definitions: defs }),
	domain: keepBase,
	// rejecting undeclared keys would reject those the index allows
	indexKey: ({ base }) => {
		const { additionalProperties, ...rest } = base
		return additionalProperties === false ? rest : base
	},
	morph: keepBase,
	patternFlags: keepBase,
	// JSON Schema can require each pattern, so each is kept
	patternIntersection: allOfPatterns,
	predicate: keepBase,
	proto: keepBase,
	symbolKey: keepBase,
	unit: keepBase,
	date: keepBase
}

export interface UnionJsonSchemaWriters {
	union: typeof writeUnionJsonSchema
	nullable: typeof writeNullableJsonSchema
	default: typeof writeDefaultJsonSchema
}

// a build passes its own as an option keyed by this, to see which of a
// fallback's results writing a union reads
export const unionJsonSchemaWritersKey: unique symbol = Symbol(
	"unionJsonSchemaWriters"
)

export const ToJsonSchema = {
	Error: ToJsonSchemaError,
	throw: (...args: ConstructorParameters<typeof ToJsonSchemaError>): never => {
		throw new ToJsonSchema.Error(...args)
	},
	throwOperandError: (kind: ConstraintKind, schema: JsonSchema): never =>
		throwInternalError(
			`Unexpected JSON Schema input for ${kind}: ${printable(schema)}`
		),
	defaultConfig,
	standardFallback
}

export declare namespace ToJsonSchema {
	export type Unjsonifiable = object | symbol | bigint | undefined

	export type Error = InstanceType<typeof ToJsonSchema.Error>

	export interface BaseContext<
		code extends Code,
		base extends JsonSchema = JsonSchema
	> {
		code: code
		base: base
	}

	// a default is a value, not a schema, so there's no base a handler could
	// return as the default of the schema it is in, making it contain itself:
	// ctx => ctx.base omits it
	export interface DefaultValueContext {
		code: "defaultValue"
		base?: undefined
		value: Unjsonifiable
	}

	export interface ArrayObjectContext extends BaseContext<
		"arrayObject",
		JsonSchema.Array
	> {
		object: JsonSchema.Object
	}

	export interface ArrayPostfixContext extends BaseContext<
		"arrayPostfix",
		VariadicArraySchema
	> {
		elements: readonly JsonSchema[]
	}

	export interface ArrayPrefixContext extends BaseContext<
		"arrayPrefix",
		JsonSchema.Array
	> {
		elements: readonly JsonSchema[]
		/** the elements after the prefix, if any */
		items?: JsonSchema
	}

	export interface DefsContext extends BaseContext<"defs", JsonSchema> {
		defs: Record<string, JsonSchema>
	}

	export interface DomainContext extends BaseContext<"domain", JsonSchema> {
		domain: satisfy<Domain, "symbol" | "bigint" | "undefined">
	}

	export interface IndexKeyContext extends BaseContext<
		"indexKey",
		JsonSchema.Object
	> {
		key: JsonSchema.String
		value: JsonSchema
	}

	export interface MorphContext extends BaseContext<"morph", JsonSchema> {
		out: JsonSchema | null
	}

	export interface PatternFlagsContext extends BaseContext<
		"patternFlags",
		JsonSchema.String
	> {
		pattern: string
		flags: string
	}

	export interface PatternIntersectionContext extends BaseContext<
		"patternIntersection",
		StringSchemaWithPattern
	> {
		pattern: string
	}

	export interface PredicateContext extends BaseContext<
		"predicate",
		JsonSchema
	> {
		predicate: Predicate
	}

	export interface ProtoContext extends BaseContext<"proto", JsonSchema> {
		proto: Constructor
	}

	export type SymbolKeyContext =
		| IndexSymbolKeyContext
		| RequiredSymbolKeyContext
		| OptionalSymbolKeyContext

	interface IndexSymbolKeyContext extends BaseContext<
		"symbolKey",
		JsonSchema.Object
	> {
		key: null
		value: JsonSchema
		optional: false
	}

	interface RequiredSymbolKeyContext extends BaseContext<
		"symbolKey",
		JsonSchema.Object
	> {
		key: symbol
		value: JsonSchema
		optional: false
	}

	interface OptionalSymbolKeyContext extends BaseContext<
		"symbolKey",
		JsonSchema.Object
	> {
		key: symbol
		value: JsonSchema
		optional: true
		default?: Json
	}

	export interface UnitContext extends BaseContext<"unit", JsonSchema> {
		unit: Unjsonifiable
	}

	export interface DateContext extends BaseContext<"date", JsonSchema> {
		before?: Date
		after?: Date
		/** each Date excluded with `!=` */
		notEqual?: readonly Date[]
	}

	export interface ContextByCode {
		arrayObject: ArrayObjectContext
		arrayPostfix: ArrayPostfixContext
		arrayPrefix: ArrayPrefixContext
		defaultValue: DefaultValueContext
		defs: DefsContext
		domain: DomainContext
		indexKey: IndexKeyContext
		morph: MorphContext
		patternFlags: PatternFlagsContext
		patternIntersection: PatternIntersectionContext
		predicate: PredicateContext
		proto: ProtoContext
		symbolKey: SymbolKeyContext
		unit: UnitContext
		date: DateContext
	}

	export type Code = keyof ContextByCode

	export type FallbackContext = ContextByCode[Code]

	export type HandlerByCode = satisfy<
		{ [code in Code]: (ctx: ContextByCode[code]) => unknown },
		{
			arrayObject: (ctx: ArrayObjectContext) => JsonSchema.Structure
			arrayPostfix: (ctx: ArrayPostfixContext) => VariadicArraySchema
			arrayPrefix: (ctx: ArrayPrefixContext) => JsonSchema.Array
			// undefined omits the default
			defaultValue: (ctx: DefaultValueContext) => Json | undefined
			defs: (ctx: DefsContext) => JsonSchema
			domain: (ctx: DomainContext) => JsonSchema
			indexKey: (ctx: IndexKeyContext) => JsonSchema.Object
			morph: (ctx: MorphContext) => JsonSchema
			patternFlags: (ctx: PatternFlagsContext) => JsonSchema.String
			patternIntersection: (
				ctx: PatternIntersectionContext
			) => JsonSchema.String
			predicate: (ctx: PredicateContext) => JsonSchema
			proto: (ctx: ProtoContext) => JsonSchema
			symbolKey: (ctx: SymbolKeyContext) => JsonSchema.Object
			unit: (ctx: UnitContext) => JsonSchema
			date: (ctx: DateContext) => JsonSchema
		}
	>

	export type VariadicArraySchema = requireKeys<JsonSchema.Array, "items">

	export type StringSchemaWithPattern = requireKeys<
		JsonSchema.String,
		"pattern"
	>

	// undefined only omits a default, which no other code's result can be
	export type UniversalFallback = (
		ctx: FallbackContext
	) => JsonSchema | undefined

	export interface FallbackObject extends Partial<HandlerByCode> {
		default?: UniversalFallback
	}

	export type FallbackOption = UniversalFallback | FallbackObject

	export type Target = satisfy<
		StandardJSONSchemaV1.Target,
		"draft-2020-12" | "draft-07" | "openapi-3.0" | "openapi-3.1"
	>

	export interface Options {
		/** value to assign to the generated $schema key
		 *
		 *  - set to `null` to omit the `$schema` key
		 *  - does not affect the contents of the generated schema
		 *  - if `target` is also specified, `dialect` takes precedence
		 *
		 * @default "https://json-schema.org/draft/2020-12/schema"
		 */
		dialect?: string | null
		/**
		 * Shorthand for specifying the target JSON Schema version.
		 * Maps to the appropriate `dialect` URL.
		 *
		 *  - "draft-2020-12" -> "https://json-schema.org/draft/2020-12/schema"
		 *  - "draft-07" -> "http://json-schema.org/draft-07/schema#"
		 *  - "openapi-3.0" -> no $schema, for an OpenAPI 3.0 Schema Object
		 *  - "openapi-3.1" -> no $schema, for an OpenAPI 3.1 Schema Object,
		 *    which is draft-2020-12 with its $refs into #/components/schemas
		 *
		 * If `dialect` is also specified, `dialect` takes precedence.
		 */
		target?: Target
		useRefs?: boolean
		/**
		 * Which aliases of the Type's scope are written once as definitions,
		 * named by the alias, with a `$ref` wherever they're used. A cyclic
		 * alias always is.
		 *
		 *  - `true`: every exported alias, and each of a submodule's, but one
		 *    that resolves to a basis like `string` or `"a"`
		 *  - a list of names, private ones included, for exactly those
		 *
		 * A part is matched by what it is, not where it came from, so a part
		 * equal to an alias's resolution is a `$ref` to it too, and of aliases
		 * that resolve to the same thing, the first is its name.
		 *
		 * @default false
		 */
		aliasDefs?: boolean | readonly string[]
		/**
		 * whether a union written as `oneOf`, since its object branches each
		 * require a different string at one key, names that key with OpenAPI's
		 * `discriminator`, and maps each value to a branch that's a `$ref`
		 *
		 * JSON Schema has no `discriminator` keyword, and a strict validator
		 * like Ajv rejects it unless configured to read it
		 *
		 * @default true for "openapi-3.0" and "openapi-3.1", otherwise false
		 */
		discriminator?: boolean
		/**
		 * Which side of a morph, defaulted key, `"+": "delete"` object, or
		 * `undefined`-allowing property to convert:
		 *  - omitted (default): converts the Type as written (morphs and
		 *    required `undefined` branches invoke `fallback`, defaults are
		 *    written as `default`, and `"+": "delete"` omits `additionalProperties`)
		 *  - `"in"`: the accepted JSON input (drops `undefined` union branches,
		 *    converts morphs as their input, keeps defaults, allows keys
		 *    `"+": "delete"` removes)
		 *  - `"out"`: the serialized output (converts morphs as their output,
		 *    applies defaults, writes `additionalProperties: false` for
		 *    `"+": "delete"`, and drops `undefined` from object property/index
		 *    values and `required`)
		 */
		io?: "in" | "out"
		fallback?: FallbackOption
	}

	export interface Context
		extends
			Required<Omit<Options, "discriminator" | "io">>,
			Pick<Options, "discriminator" | "io"> {
		fallback: HandlerByCode
	}
}
