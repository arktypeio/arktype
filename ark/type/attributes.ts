import type { ArkEnv, ArkError, ArkErrors, arkKind, Morph } from "@ark/schema"
import {
	noSuggest,
	type anyOrNever,
	type array,
	type Brand,
	type brand,
	type Hkt,
	type inferred,
	type intersectArrays,
	type isSafelyMappable,
	type noInfer,
	type omit,
	type optionalKeyOf,
	type Primitive,
	type show,
	type unionKeyOf,
	type unionToTuple
} from "@ark/util"
import type { arkPrototypes } from "./keywords/constructors.ts"
import type { type } from "./keywords/keywords.ts"
import type { Type } from "./type.ts"
export type { arkPrototypes as object } from "./keywords/constructors.ts"

export type Comparator = "<" | "<=" | ">" | ">=" | "==" | "!="

export type RegexLiteral<source extends string = string> = `/${source}/`

export type DateLiteral<source extends string = string> =
	| `d"${source}"`
	| `d'${source}'`

export type LimitLiteral = number | DateLiteral

export type normalizeLimit<limit> =
	limit extends DateLiteral<infer source> ? source
	: limit extends number | string ? limit
	: never

// each branch is wrapped in noInfer: a function generic over the Type it's
// passed, like <t>(T: Type<t>) => t, infers t from every variant Type<t>
// could be, and one that doesn't match is inferred from member by member, where
// inferring into a distilled member like inferIn from a brand's base or a
// pipe's input would widen t to it. Inside the conditional rather than
// around it, so a generic t still displays as distill<t, side>
export type distill<t, side extends distill.Side> =
	// returning t as is when nothing changes preserves names like interfaces
	[distilledSidesOf<t>] extends [undistilledOn<side>] ? noInfer<t>
	:	noInfer<_distill<t, side>, t>

// whether distilling t on a side changes anything in it
export type isDistillableOn<t, side extends distill.Side> =
	[distilledSidesOf<t>] extends [undistilledOn<side>] ? false : true

// what a Type's encode writes: its input, with each defaulted key present,
// since encoding an output reads every key the default filled in
// noInfer for the reason distill's branches have it
export type distillEncoded<t> =
	[distilledSidesOf<t>] extends [undistilledOn<"in">] ? noInfer<t>
	:	noInfer<_distill<t, "encoded">, t>

// "encoded" stays internal so declare's side option doesn't accept it
type DistillSide = distill.Side | "encoded"

export declare namespace distill {
	export type Side = "in" | "out" | "knownOut"

	export type In<t> = distill<t, "in">

	export type Out<t> = distill<t, "out">

	export namespace introspectable {
		export type Out<t> = distill<t, "knownOut">
	}
}

// keep in sync with _distill: each part it changes maps to the sides it changes on
type distilledSidesOf<t> =
	t extends undefined ? never
	: [t] extends [anyOrNever] ? never
	: unknown extends t ? never
	: t extends { readonly [brand]: infer b } ?
		[b] extends [never] ? "in"
		: b extends [infer base, unknown] ? "in" | distilledSidesOf<base>
		: "in"
	: t extends TerminallyInferredObject | Primitive ? never
	: t extends Function ?
		t extends (...args: never) => anyOrNever ? never
		: t extends InferredMorph ? distill.Side
		: never
	: t extends Default ? distill.Side
	: t extends Representation ? distill.Side
	: t extends array ?
		// an index signature rather than an array defers recursive arrays like JSON
		keyof t extends ArrayKey ?
			{
				[i: number]: unknown extends t[number] ?
					// an unknown or any element absorbs the rest in t[number],
					// so a tuple with one is read element by element
					elementSidesOf<t>
				:	distilledSidesOf<t[number]>
			}
		:	{ [k in number | Exclude<keyof t, ArrayKey>]: distilledSidesOf<t[k]> }
	: // like object, which a homomorphic mapped type would return as is
	[keyof t] extends [never] ? never
	: isSafelyMappable<t> extends true ?
		string extends keyof t ? indexedSidesOf<t>
		: symbol extends keyof t ? indexedSidesOf<t>
		: { [k in keyof t]-?: distilledSidesOf<t[k]> }
	:	never

type elementSidesOf<t extends array> =
	t extends readonly [infer head, ...infer tail] ?
		distilledSidesOf<head> | elementSidesOf<tail>
	: t extends readonly [...infer init, infer last] ?
		distilledSidesOf<last> | elementSidesOf<init>
	: t[number][] extends t ? distilledSidesOf<t[number]>
	: t extends readonly [(infer head)?, ...infer tail] ?
		distilledSidesOf<head> | elementSidesOf<tail>
	:	distilledSidesOf<t[number]>

// map index signatures to "" so their value types are related
type indexedSidesOf<t> = {
	[
		k in keyof t as string extends k ? ""
		: symbol extends k ? ""
		: k
	]-?: distilledSidesOf<t[k]>
}

type ArrayKey = keyof unknown[] | `${number}`

type undistilledOn<side extends distill.Side> =
	| Exclude<distill.Side, side>
	| { readonly [k: PropertyKey]: undistilledOn<side> }

type _distill<t, side extends DistillSide> =
	// ensure optional keys don't prevent extracting defaults
	t extends undefined ? t
	: [t] extends [anyOrNever] ? t
	: unknown extends t ? unknown
	: t extends { readonly [brand]: infer b } ?
		[b] extends [never] ? t
		: b extends [infer base, infer id] ?
			side extends "in" | "encoded" ?
				// a base branded again is unbranded again
				_distill<base, side>
			:	Brand<_distill<base, side>, id>
		:	t
	: // Function is excluded from TerminallyInferredObjectKind so that
	// those types could be inferred before checking for morphs
	t extends TerminallyInferredObject | Primitive ? t
	: t extends Function ?
		// don't treat functions like () => never as morphs
		t extends (...args: never) => anyOrNever ? t
		: t extends InferredMorph<infer i, infer o> ? distillIo<i, o, side>
		: t
	: t extends Default<infer constraint> ? _distill<constraint, side>
	: t extends Representation<infer vertices> ?
		_distill<vertices[keyof vertices], side>
	: t extends array ? distillArray<t, side>
	: // a type with no keys, like object, has nothing to distill, where mapping
	// it would widen it to {}
	([keyof t] extends [never] ? false : isSafelyMappable<t>) extends true ?
		distillMappable<t, side>
	:	t

type distillMappable<o, side extends DistillSide> =
	side extends "in" ?
		show<
			{
				// this is homomorphic so includes parsed optional keys like "key?": "string"
				[
					k in keyof o as k extends inferredDefaultKeyOf<o> ? never : k
				]: _distill<o[k], side>
			} & {
				[k in inferredDefaultKeyOf<o>]?: _distill<o[k], side>
			}
		>
	:	{ [k in keyof o]: _distill<o[k], side> }

type distillIo<i, o extends Out, side extends DistillSide> =
	side extends "out" ? _distill<o["t"], side>
	: side extends "in" | "encoded" ? _distill<i, side>
	: // out.introspectable only respects To (schema-validated output)
	o extends To<infer validatedOut> ? _distill<validatedOut, side>
	: unknown

type unwrapInput<t> =
	t extends InferredMorph<infer i> ?
		t extends anyOrNever ?
			t
		:	i
	:	t

export type inferredDefaultKeyOf<o> =
	string extends keyof o ? keyof indexedDefaults<o>
	: symbol extends keyof o ? keyof indexedDefaults<o>
	: keyof o extends infer k ?
		k extends keyof o ?
			isInferredDefault<o[k]> extends true ?
				k
			:	never
		:	never
	:	never

// mapped over o's keys, since keyof o absorbs the keys an index signature covers
type indexedDefaults<o> = {
	[k in keyof o as isInferredDefault<o[k]> extends true ? k : never]: 0
}

export type isInferredDefault<v> =
	[unwrapInput<v>] extends [anyOrNever] ? false
	: unwrapInput<v> extends Default ? true
	: false

type distillArray<t extends array, side extends DistillSide> =
	// fast path for non-tuple arrays with no extra props
	// this also allows TS to infer certain recursive arrays like JSON,
	// including readonly recursive arrays without forcing Readonly<...>
	t[number][] extends t ?
		t extends unknown[] ?
			_distill<t[number], side>[]
		:	readonly _distill<t[number], side>[]
	:	distillNonArraykeys<
			t,
			alignReadonly<distillArrayFromPrefix<[...t], side, []>, t>,
			side
		>

type alignReadonly<result extends unknown[], original extends array> =
	original extends unknown[] ? result : Readonly<result>

// re-intersect non-array props for a type like `{ name: string } & string[]`
type distillNonArraykeys<
	originalArray extends array,
	distilledArray,
	side extends DistillSide
> =
	keyof originalArray extends keyof distilledArray ? distilledArray
	:	distilledArray &
			_distill<
				{
					[
						k in keyof originalArray as k extends keyof distilledArray ? never
						:	k
					]: originalArray[k]
				},
				side
			>

type distillArrayFromPrefix<
	t extends array,
	side extends DistillSide,
	prefix extends array
> =
	t extends readonly [infer head, ...infer tail] ?
		distillArrayFromPrefix<
			tail,
			side,
			[side, isInferredDefault<head>] extends ["in", true] ?
				[...prefix, _distill<head, side>?]
			:	[...prefix, _distill<head, side>]
		>
	:	[...prefix, ...distillArrayFromPostfix<t, side, []>]

type distillArrayFromPostfix<
	t extends array,
	side extends DistillSide,
	postfix extends array
> =
	t extends readonly [...infer init, infer last] ?
		distillArrayFromPostfix<init, side, [_distill<last, side>, ...postfix]>
	:	[...{ [i in keyof t]: _distill<t[i], side> }, ...postfix]

/** Objects we don't want to expand during inference like Date or Promise */
export type TerminallyInferredObject = BuiltinTerminalObject | ArkEnv.prototypes

type BuiltinTerminalObject = {
	[k in keyof arkPrototypes.instances]: k extends "Array" | "Function" ? never
	: {} extends arkPrototypes.instances[k] ? never
	: arkPrototypes.instances[k]
}[keyof arkPrototypes.instances]

// as .narrow() infers, a morph's output is narrowed
export type inferPredicate<t, predicate> =
	predicate extends (data: any, ...args: any[]) => data is infer narrowed ?
		t extends InferredMorph<infer i, infer o> ?
			o extends To ?
				(In: i) => To<narrowed>
			:	(In: i) => Out<narrowed>
		:	narrowed
	:	t

export type inferNaryPipe<
	morphs extends readonly Morph[],
	initial = unknown
> = _inferNaryPipe<morphs, initial>

type _inferNaryPipe<remaining extends readonly unknown[], result> =
	remaining extends (
		readonly [infer head extends Morph, ...infer tail extends Morph[]]
	) ?
		_inferNaryPipe<tail, inferMorph<result, head>>
	:	result

export type inferNaryIntersection<types extends readonly unknown[]> =
	number extends types["length"] ?
		_inferNaryIntersection<unionToTuple<types[number]>>
	:	_inferNaryIntersection<types>

type _inferNaryIntersection<types extends readonly unknown[]> =
	types extends readonly [infer first, ...infer rest] ?
		normalizeMorphDistribution<_inferNaryIntersectionLoop<rest, first>>
	:	unknown

type _inferNaryIntersectionLoop<remaining extends readonly unknown[], result> =
	remaining extends readonly [infer head, ...infer tail] ?
		_inferNaryIntersectionLoop<tail, _inferIntersection<result, head, false>>
	:	result

export type inferNaryMerge<types extends readonly unknown[]> =
	number extends types["length"] ? _inferUnorderedMerge<types>
	: types extends readonly [infer first, ...infer rest] ?
		showUnion<_inferNaryMerge<rest, first>>
	:	{}

type showUnion<t> = t extends unknown ? show<t> : never

type _inferUnorderedMerge<
	types extends readonly unknown[],
	optionalKey extends PropertyKey = optionalAtLeastOnceUnionKeyOf<
		types[number]
	>,
	requiredKey extends PropertyKey = Exclude<
		unionKeyOf<types[number]>,
		optionalKey
	>
> = show<
	{
		[k in requiredKey]: types[number] extends infer v ?
			v extends unknown ?
				k extends keyof v ?
					v[k]
				:	never
			:	never
		:	never
	} & {
		[k in optionalKey]?: types[number] extends infer v ?
			v extends unknown ?
				k extends keyof v ?
					v[k]
				:	never
			:	never
		:	never
	}
>

/** Coalesce keys that exist and are optional on one or more branches of a union */
type optionalAtLeastOnceUnionKeyOf<t> =
	t extends unknown ? optionalKeyOf<t> : never

type _inferNaryMerge<remaining extends readonly unknown[], result> =
	remaining extends (
		readonly [infer head, ...infer tail extends readonly unknown[]]
	) ?
		_inferNaryMerge<tail, mergeRaw<result, head>>
	:	result

// same as merge<base, props> without intermediate show<> per step
type mergeRaw<base, props> =
	base extends unknown ?
		props extends unknown ?
				| (keyof base & keyof props)
				| (typeof brand & (keyof base | keyof props)) extends never ?
				base & props
			: typeof brand extends keyof props ?
				omit<base, (keyof props | typeof brand) & keyof base> &
					omit<props, typeof brand & keyof props>
			:	omit<base, (keyof props | typeof brand) & keyof base> & props
		:	never
	:	never

export type inferMorphOut<morph extends Morph> = excludeErrors<
	ReturnType<morph>
>

// check path or arkKind first; most outputs match neither
type excludeErrors<out> =
	out extends { path: unknown } | { [arkKind]: "errors" } ?
		out extends ArkError | ArkErrors ?
			never
		:	out
	:	out

const isMorphOutKey = noSuggest("isMorphOut")

export interface Out<o = any> {
	[isMorphOutKey]: true
	t: o
	introspectable: boolean
}

export interface To<o = any> extends Out<o> {
	introspectable: true
}

export type InferredMorph<i = never, o extends Out = Out> = (In: i) => o

const defaultsToKey = noSuggest("defaultsTo")

export type Default<t = unknown, v = unknown> = { [defaultsToKey]: [t, v] }

export const graphKey = noSuggest("graph")

export type GraphVertexMap = Record<string, unknown>

export type Representation<vertices extends GraphVertexMap = GraphVertexMap> = {
	readonly [graphKey]: vertices
}

export type projectKeyOf<t> =
	[representationKeyOf<t>] extends [never] ? string : representationKeyOf<t>

export type validateProjectKey<t, k extends string> =
	string extends k ? string
	: k extends projectKeyOf<t> ? k
	: projectKeyOf<t>

export type representationKeyOf<t, depth extends 1[] = []> = Extract<
	_representationKeyOf<t, depth>,
	string
>

type _representationKeyOf<t, depth extends 1[] = []> =
	depth["length"] extends 6 ? never
	: t extends undefined ? never
	: [t] extends [anyOrNever] ? never
	: unknown extends t ? never
	: t extends Representation<infer vertices> ? keyof vertices & string
	: t extends { readonly [brand]: infer b } ?
		b extends [infer base, unknown] ?
			_representationKeyOf<base, [...depth, 1]>
		:	never
	: t extends TerminallyInferredObject | Primitive ? never
	: t extends Function ?
		t extends (...args: never) => anyOrNever ? never
		: t extends InferredMorph<infer i, infer o> ?
			| "in"
			| "out"
			| _representationKeyOf<i, [...depth, 1]>
			| _representationKeyOf<o["t"], [...depth, 1]>
		:	never
	: t extends Default<infer base> ? _representationKeyOf<base, [...depth, 1]>
	: t extends array ?
		keyof t extends ArrayKey ?
			unknown extends t[number] ?
				elementRepresentationKeysOf<t, [...depth, 1]>
			:	_representationKeyOf<t[number], [...depth, 1]>
		:	_representationKeyOf<t[number | Exclude<keyof t, ArrayKey>], [...depth, 1]>
	: [keyof t] extends [never] ? never
	: isSafelyMappable<t> extends true ?
		string extends keyof t ?
			_representationKeyOf<t[keyof t & string], [...depth, 1]>
		: symbol extends keyof t ?
			_representationKeyOf<t[keyof t & symbol], [...depth, 1]>
		:	{
				[k in keyof t]-?: _representationKeyOf<t[k], [...depth, 1]>
			}[keyof t]
	:	never

type elementRepresentationKeysOf<t extends array, depth extends 1[]> =
	t extends readonly [infer head, ...infer tail] ?
		_representationKeyOf<head, depth> | elementRepresentationKeysOf<tail, depth>
	: t extends readonly [...infer init, infer last] ?
		_representationKeyOf<last, depth> | elementRepresentationKeysOf<init, depth>
	: t[number][] extends t ? _representationKeyOf<t[number], depth>
	: t extends readonly [(infer head)?, ...infer tail] ?
		_representationKeyOf<head, depth> | elementRepresentationKeysOf<tail, depth>
	:	_representationKeyOf<t[number], depth>

export type liftedRepresentationKeyOf<t> = Extract<
	[graphVertexSetsOf<t>] extends [never] ? _representationKeyOf<t>
	: graphVertexSetsOf<t> extends (k: infer k extends string) => void ? k
	: never,
	string
>

type graphVertexSetsOf<t, depth extends 1[] = []> =
	depth["length"] extends 6 ? never
	: t extends undefined ? never
	: [t] extends [anyOrNever] ? never
	: unknown extends t ? never
	: t extends Representation<infer vertices> ?
		(k: keyof vertices & string) => void
	: t extends { readonly [brand]: infer b } ?
		b extends [infer base, unknown] ?
			graphVertexSetsOf<base, [...depth, 1]>
		:	never
	: t extends TerminallyInferredObject | Primitive ? never
	: t extends Function ?
		t extends (...args: never) => anyOrNever ? never
		: t extends InferredMorph ? (k: "in" | "out") => void
		: never
	: t extends Default<infer base> ? graphVertexSetsOf<base, [...depth, 1]>
	: t extends array ?
		keyof t extends ArrayKey ?
			unknown extends t[number] ?
				elementGraphVertexSetsOf<t, [...depth, 1]>
			:	graphVertexSetsOf<t[number], [...depth, 1]>
		:	graphVertexSetsOf<t[number | Exclude<keyof t, ArrayKey>], [...depth, 1]>
	: [keyof t] extends [never] ? never
	: isSafelyMappable<t> extends true ?
		string extends keyof t ?
			graphVertexSetsOf<t[keyof t & string], [...depth, 1]>
		: symbol extends keyof t ?
			graphVertexSetsOf<t[keyof t & symbol], [...depth, 1]>
		:	{ [k in keyof t]-?: graphVertexSetsOf<t[k], [...depth, 1]> }[keyof t]
	:	never

type elementGraphVertexSetsOf<t extends array, depth extends 1[]> =
	t extends readonly [infer head, ...infer tail] ?
		graphVertexSetsOf<head, depth> | elementGraphVertexSetsOf<tail, depth>
	: t extends readonly [...infer init, infer last] ?
		graphVertexSetsOf<last, depth> | elementGraphVertexSetsOf<init, depth>
	: t[number][] extends t ? graphVertexSetsOf<t[number], depth>
	: t extends readonly [(infer head)?, ...infer tail] ?
		graphVertexSetsOf<head, depth> | elementGraphVertexSetsOf<tail, depth>
	:	graphVertexSetsOf<t[number], depth>

export type inferProjection<t, from extends string, to extends string = from> =
	string extends from ? t : _project<t, from, to>

type _project<t, from extends string, to extends string> =
	t extends undefined ? t
	: [t] extends [anyOrNever] ? t
	: unknown extends t ? unknown
	: t extends Representation<infer vertices> ?
		[from] extends [keyof vertices] ?
			[to] extends [keyof vertices] ?
				[from, to] extends [to, from] ?
					vertices[from]
				:	(In: distill.In<vertices[from]>) => To<distill.Out<vertices[to]>>
			:	t
		:	t
	: t extends { readonly [brand]: infer b } ?
		[b] extends [never] ? t
		: b extends [infer base, infer id] ?
			[from, to] extends ["out", "in"] ?
				(In: distill.Out<t>) => To<distillEncoded<t>>
			: [from, to] extends ["in", "in"] ? _project<base, from, to>
			: Brand<_project<base, from, to>, id>
		:	t
	: t extends TerminallyInferredObject | Primitive ? t
	: t extends Function ?
		t extends (...args: never) => anyOrNever ? t
		: t extends InferredMorph<infer i, infer o> ?
			[from, to] extends ["out", "in"] ?
				(In: distill.Out<t>) => To<distillEncoded<t>>
			: [from, to] extends ["in", "in"] ? distill.In<t>
			: [from, to] extends ["out", "out"] ? distill.Out<t>
			: [from, to] extends ["in", "out"] ? t
			: o extends To<infer validatedOut> ?
				(In: _project<i, from, to>) => To<_project<validatedOut, from, to>>
			:	(In: _project<i, from, to>) => o
		:	t
	: t extends Default<infer base, infer v> ?
		[from, to] extends ["out", "in"] | ["out", "out"] | ["in", "in"] ?
			_project<base, from, to>
		: _project<base, from, to> extends infer next ?
			[v extends () => infer r ? r : v] extends [distill.In<next>] ?
				withDefault<next, v>
			:	next
		:	never
	: t extends array ? projectArray<t, from, to>
	: ([keyof t] extends [never] ? false : isSafelyMappable<t>) extends true ?
		projectMappable<t, from, to>
	:	t

type projectMappable<o, from extends string, to extends string> =
	[from, to] extends ["in", "in"] ?
		show<
			{
				[
					k in keyof o as k extends inferredDefaultKeyOf<o> ? never : k
				]: _project<o[k], from, to>
			} & {
				[k in inferredDefaultKeyOf<o>]?: _project<o[k], from, to>
			}
		>
	:	{ [k in keyof o]: _project<o[k], from, to> }

type projectArray<t extends array, from extends string, to extends string> =
	t[number][] extends t ?
		t extends unknown[] ?
			_project<t[number], from, to>[]
		:	readonly _project<t[number], from, to>[]
	:	projectNonArrayKeys<
			t,
			alignReadonly<projectArrayFromPrefix<[...t], from, to, []>, t>,
			from,
			to
		>

type projectNonArrayKeys<
	originalArray extends array,
	projectedArray,
	from extends string,
	to extends string
> =
	keyof originalArray extends keyof projectedArray ? projectedArray
	:	projectedArray &
			_project<
				{
					[
						k in keyof originalArray as k extends keyof projectedArray ? never
						:	k
					]: originalArray[k]
				},
				from,
				to
			>

type projectArrayFromPrefix<
	t extends array,
	from extends string,
	to extends string,
	prefix extends array
> =
	t extends readonly [infer head, ...infer tail] ?
		projectArrayFromPrefix<
			tail,
			from,
			to,
			[from, to] extends ["in", "in"] ?
				isInferredDefault<head> extends true ?
					[...prefix, _project<head, from, to>?]
				:	[...prefix, _project<head, from, to>]
			:	[...prefix, _project<head, from, to>]
		>
	:	[...prefix, ...projectArrayFromPostfix<t, from, to, []>]

type projectArrayFromPostfix<
	t extends array,
	from extends string,
	to extends string,
	postfix extends array
> =
	t extends readonly [...infer init, infer last] ?
		projectArrayFromPostfix<
			init,
			from,
			to,
			[_project<last, from, to>, ...postfix]
		>
	:	[...{ [i in keyof t]: _project<t[i], from, to> }, ...postfix]

// we have to distribute over morphs to preserve the i/o relationship
// this avoids stuff like:
// Default<boolean, true> => Default<true, true> | Default<false, true>
export type withDefault<t, v, undistributed = t> =
	t extends InferredMorph ? addDefaultToMorph<t, v>
	:	Default<Exclude<undistributed, InferredMorph>, v>

export type required<t> = { [k in keyof t]-?: withoutDefault<t[k]> }

export type withoutDefault<t> =
	t extends Default<infer constraint> ? constraint
	: t extends InferredMorph<infer i, infer o> ?
		[i] extends [anyOrNever] ? t
		: [i] extends [Default<infer constraint>] ? (In: constraint) => o
		: t
	:	t

type addDefaultToMorph<t extends InferredMorph, v> =
	[normalizeMorphDistribution<t>] extends [InferredMorph<infer i, infer o>] ?
		(In: Default<i, v>) => o
	:	never

// fast path: most intersections contain no morphs, so avoid computing
// undistributedIn/undistributedOut/Extract/Exclude when none are present
type normalizeMorphDistribution<t> =
	[t] extends [anyOrNever] ? t
	: [t extends InferredMorph ? 1 : never] extends [never] ? t
	: _normalizeMorphDistribution<t>

// will return `boolean` if some morphs are unequal
// so should be compared against `true`
type _normalizeMorphDistribution<
	t,
	undistributedIn = t extends InferredMorph<infer i> ? i : never,
	undistributedOut extends Out = t extends InferredMorph<never, infer o> ?
		[o] extends [To<infer unwrappedOut>] ?
			To<unwrappedOut>
		:	o
	:	never
> =
	// using Extract here rather than distributing normally helps TS collapse the union
	// was otherwise getting duplicated branches, e.g.:
	// (In: boolean) => To<boolean> | (In: boolean) => To<boolean>
	// revert to `t extends InferredMorph...` if it doesn't break the tests in the future
		| (Extract<t, InferredMorph> extends anyOrNever ? never
		  : Extract<t, InferredMorph> extends InferredMorph<infer i, infer o> ?
				[undistributedOut] extends [o] ?
					(In: undistributedIn) => undistributedOut
				: [undistributedIn] extends [i] ?
					(In: undistributedIn) => undistributedOut
				:	t
		  :	never)
		| Exclude<t, InferredMorph> extends infer _ ?
		// needed to avoid normalizeMorphDistribution or similar showing up in finalized type
		_
	:	never

export type defaultFor<t = unknown> =
	| (Primitive extends t ? Primitive
	  : t extends Primitive ? t
	  : never)
	| (() => t)

export type termOrType<t> = t | Type<t, any>

export type inferIntersection<l, r> = normalizeMorphDistribution<
	_inferIntersection<l, r, false>
>

export type inferMorph<t, morph extends Morph> =
	// a Type's [inferred] is required, where type.cast's is optional, so
	// inferring through the cast drops undefined without
	// exactOptionalPropertyTypes
	morph extends { [inferred]: infer tMorph } ? inferPipe<t, tMorph>
	: morph extends type.cast<infer tMorph> ? inferPipe<t, tMorph>
	: inferMorphOut<morph> extends infer out ?
		(In: distill.In<morphInputOf<t>>) => Out<out>
	:	never

// unwrap top-level morph inputs before distilling so chained pipes reuse
// distill.In<i> across steps instead of re-distilling each (In: i) => Out<o>
type morphInputOf<t> =
	t extends InferredMorph<infer i> ?
		t extends (...args: never) => anyOrNever ?
			t
		:	i
	:	t

export type inferPipe<l, r> = normalizeMorphDistribution<
	_inferIntersection<l, r, true>
>

export type inferNarrow<l, r> = normalizeMorphDistribution<
	_inferIntersection<l, r, "narrow">
>

type _inferIntersection<l, r, piped extends boolean | "narrow"> =
	[l & r] extends [infer t extends anyOrNever] ? t
	: l extends InferredMorph<infer lIn, infer lOut> ?
		r extends InferredMorph<never, infer rOut> ?
			piped extends true ? (In: lIn) => rOut
			: // morphs meet only as one morph (a ParseError otherwise), which
			// takes what both do
			r extends InferredMorph<infer rIn> ?
				morphFrom<_inferIntersection<lIn, rIn, false>, rOut>
			:	never
		: piped extends "narrow" ?
			_inferIntersection<lOut["t"], r, false> extends infer out ?
				[out] extends [never] ? never
				: lOut extends To ? (In: lIn) => To<out>
				: (In: lIn) => Out<out>
			:	never
		: piped extends true ? (In: lIn) => To<r>
		: morphFrom<_inferIntersection<lIn, r, false>, lOut>
	: r extends InferredMorph<infer rIn, infer rOut> ?
		morphFrom<_inferIntersection<rIn, l, false>, rOut>
	: l extends Default<infer lBase, infer v> ?
		_inferIntersection<lBase, r, piped> extends infer next ?
			[next] extends [never] ?
				never
			:	Default<next, v>
		:	never
	: r extends Default<infer rBase, infer v> ?
		_inferIntersection<l, rBase, piped> extends infer next ?
			[next] extends [never] ?
				never
			:	Default<next, v>
		:	never
	: // brand what the base intersects to, as distill.In reads the base back
	l extends { readonly [brand]: [infer base, infer id] } ?
		r extends { readonly [brand]: [infer rBase, id] } ?
			Brand<_inferIntersection<base, rBase, piped>, id>
		:	Brand<_inferIntersection<base, r, piped>, id>
	: r extends { readonly [brand]: [infer base, infer id] } ?
		Brand<_inferIntersection<l, base, piped>, id>
	: [l, r] extends [object, object] ?
		// adding this intermediate infer result avoids extra instantiations
		intersectObjects<l, r, piped> extends infer result ?
			result
		:	never
	:	l & r

// a morph whose input intersects to never can't be reached, so it's dropped
// from a union as runtime drops it
type morphFrom<i, o> = [i] extends [never] ? never : (In: i) => o

interface MorphableIntersection<piped extends boolean | "narrow"> extends Hkt<
	[unknown, unknown]
> {
	body: _inferIntersection<this[0], this[1], piped>
}

type intersectObjects<l, r, piped extends boolean | "narrow"> =
	l extends array ?
		r extends array ?
			intersectArrays<l, r, MorphableIntersection<piped>>
		:	// for an intersection with exactly one array operand like { name: string } & string[],
			// don't compute the intersection to avoid including prototype props
			l & r
	: r extends array ? l & r
	: keyof l & keyof r extends never ? show<l & r>
	: // a function or builtin like Date has no morph or default to
	// intersect, and mapping its props would strip its call signatures
	[l, r] extends (
		[TerminallyInferredObject | Function, TerminallyInferredObject | Function]
	) ?
		l & r
	:	show<
			// this looks redundant, but should hit the cache anyways and
			// preserves index signature + optional keys correctly
			{
				[k in keyof l]: k extends keyof r ?
					_inferIntersection<l[k], r[k], piped>
				:	l[k]
			} & {
				[k in keyof r]: k extends keyof l ?
					_inferIntersection<l[k], r[k], piped>
				:	r[k]
			}
		>
