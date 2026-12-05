import {
	GenericRoot,
	type arkKind,
	type BaseParseContext,
	type GenericAst,
	type GenericParamAst,
	type GenericParamDef,
	type genericParamNames,
	type LazyGenericBody
} from "@ark/schema"
import {
	throwParseError,
	type anyOrNever,
	type array,
	type Brand,
	type Callable,
	type conform,
	type ErrorMessage,
	type ErrorType,
	type Hkt,
	type isSafelyMappable,
	type JsonStructure,
	type Key,
	type Primitive,
	type Scanner,
	type show,
	type WhitespaceChar
} from "@ark/util"
import type {
	Default,
	distill,
	InferredMorph,
	isInferredDefault,
	TerminallyInferredObject
} from "./attributes.ts"
import type { type } from "./keywords/keywords.ts"
import type { RecordHkt } from "./keywords/ts.ts"
import type { inferAstRoot } from "./parser/ast/infer.ts"
import type { validateAst } from "./parser/ast/validate.ts"
import type { inferDefinition } from "./parser/definition.ts"
import { RuntimeState } from "./parser/reduce/dynamic.ts"
import type { s, StaticState } from "./parser/reduce/static.ts"
import { shiftUntilTerminator } from "./parser/shift/tokens.ts"
import { parseUntilFinalizer } from "./parser/string.ts"
import type { Scope } from "./scope.ts"
import type { Type } from "./type.ts"

export type ParameterString<params extends string = string> = `<${params}>`

export type extractParams<s extends ParameterString> =
	s extends ParameterString<infer params> ? params : never

export type validateParameterString<s extends ParameterString, $> =
	parseGenericParams<extractParams<s>, $> extends infer e extends ErrorMessage ?
		e
	:	s

export type validateGenericArg<
	arg,
	param extends GenericParamAst,
	$,
	def = unknown
> =
	unknown extends param[1] ? unknown
	: inferDefinition<arg, $> extends infer inferred ?
		satisfiesGenericConstraint<inferred, param[1]> extends true ?
			def extends RecordHkt ?
				[inferred] extends [Key] ?
					unknown
				:	ErrorType<[`Invalid argument for ${param[0]}`, expected: param[1]]>
			:	unknown
		:	ErrorType<[`Invalid argument for ${param[0]}`, expected: param[1]]>
	:	never

export type satisfiesGenericConstraint<t, constraint> =
	// any is unknown at runtime, which satisfies no constraint but unknown
	unknown extends t ? false
	: [distill.In<t>] extends [constraint] ? true
	: stripConstraintDefaults<constraint> extends infer c ?
		[constraintKindsOf<c>] extends [noConstraintKinds<"default">] ?
			[constraintInput<t>] extends [c] ?
				true
			:	false
		: [stripConstraintDefaults<t>] extends [c] ? true
		: [t, c] extends (
			[InferredMorph<infer ti, infer to>, InferredMorph<infer ci, infer co>]
		) ?
			c extends (...args: never) => anyOrNever ? false
			: t extends (...args: never) => anyOrNever ? false
			: [constraintInput<ti>, distill.Out<to["t"]>] extends (
				[constraintInput<ci>, distill.Out<co["t"]>]
			) ?
				true
			:	false
		:	false
	:	never

type ConstraintTransformKind = "default" | "morph"

type ConstraintArrayKey = keyof unknown[] | `${number}`

type indexedConstraintKinds<t> = {
	[
		k in keyof t as string extends k ? ""
		: symbol extends k ? ""
		: k
	]-?: constraintKindsOf<t[k]>
}

// mirrors distilledSidesOf so cyclic types short-circuit without TS2589
type constraintKindsOf<t> =
	t extends undefined ? never
	: [t] extends [anyOrNever] ? never
	: unknown extends t ? never
	: t extends Brand | TerminallyInferredObject | Primitive ? never
	: t extends Function ?
		t extends (...args: never) => anyOrNever ? never
		: t extends InferredMorph<infer i> ? "morph" | constraintKindsOf<i>
		: never
	: t extends Default ? "default"
	: t extends array ?
		keyof t extends ConstraintArrayKey ?
			{ [i: number]: constraintKindsOf<t[number]> }
		:	{
				[k in number | Exclude<keyof t, ConstraintArrayKey>]: constraintKindsOf<
					t[k]
				>
			}
	: [keyof t] extends [never] ? never
	: isSafelyMappable<t> extends true ?
		string extends keyof t ? indexedConstraintKinds<t>
		: symbol extends keyof t ? indexedConstraintKinds<t>
		: { [k in keyof t]-?: constraintKindsOf<t[k]> }
	:	never

type noConstraintKinds<ignored extends ConstraintTransformKind = never> =
	| ignored
	| { readonly [k: PropertyKey]: noConstraintKinds<ignored> }

// mirrors runtime withoutDefaults while keeping brands and morphs intact
type stripConstraintDefaults<t> =
	[constraintKindsOf<t>] extends [noConstraintKinds<"morph">] ? t
	:	_stripConstraint<t, false>

// mirrors runtime morph.extends: strips defaults and unwraps morph inputs while keeping brands
type constraintInput<t> =
	[constraintKindsOf<t>] extends [noConstraintKinds] ? t
	:	_stripConstraint<t, true>

type _stripConstraint<t, unwrapMorph extends boolean> =
	t extends undefined ? t
	: [t] extends [anyOrNever] ? t
	: unknown extends t ? unknown
	: t extends Brand | TerminallyInferredObject | Primitive ? t
	: t extends Function ?
		t extends (...args: never) => anyOrNever ? t
		: t extends InferredMorph<infer i, infer o> ?
			unwrapMorph extends true ?
				_stripConstraint<i, true>
			:	(In: _stripConstraint<i, false>) => o
		:	t
	: t extends Default<infer base> ? _stripConstraint<base, unwrapMorph>
	: t extends array ?
		t[number][] extends t ?
			t extends unknown[] ?
				_stripConstraint<t[number], unwrapMorph>[]
			:	readonly _stripConstraint<t[number], unwrapMorph>[]
		: t extends unknown[] ? stripTupleDefaults<[...t], [], unwrapMorph>
		: Readonly<stripTupleDefaults<[...t], [], unwrapMorph>>
	: [keyof t] extends [never] ? t
	: isSafelyMappable<t> extends true ?
		show<
			{
				[
					k in keyof t as isInferredDefault<t[k]> extends true ? never : k
				]: _stripConstraint<t[k], unwrapMorph>
			} & {
				[
					k in keyof t as isInferredDefault<t[k]> extends true ? k : never
				]?: _stripConstraint<t[k], unwrapMorph>
			}
		>
	:	t

type stripTupleDefaults<
	t extends array,
	prefix extends array,
	unwrapMorph extends boolean
> =
	t extends readonly [infer head, ...infer tail] ?
		stripTupleDefaults<
			tail,
			isInferredDefault<head> extends true ?
				[...prefix, _stripConstraint<head, unwrapMorph>?]
			:	[...prefix, _stripConstraint<head, unwrapMorph>],
			unwrapMorph
		>
	:	[...prefix, ...{ [i in keyof t]: _stripConstraint<t[i], unwrapMorph> }]

export type GenericInstantiator<
	params extends array<GenericParamAst>,
	def,
	$,
	args$
> =
	params["length"] extends 1 ?
		{
			// precomputing the results as default parameters is more efficient
			// here than inferring them into aliases conditionally as we do in
			// some of type's methods
			<const a, r = instantiateGeneric<def, params, [a], $, args$>>(
				a: type.validate<a, args$> & validateGenericArg<a, params[0], args$>
			): r extends infer _ ? _ : never
		}
	: params["length"] extends 2 ?
		{
			<const a, const b, r = instantiateGeneric<def, params, [a, b], $, args$>>(
				...args: [
					type.validate<a, args$> &
						validateGenericArg<a, params[0], args$, def>,
					type.validate<b, args$> & validateGenericArg<b, params[1], args$>
				]
			): r extends infer _ ? _ : never
		}
	: params["length"] extends 3 ?
		{
			<
				const a,
				const b,
				const c,
				r = instantiateGeneric<def, params, [a, b, c], $, args$>
			>(
				...args: [
					type.validate<a, args$> & validateGenericArg<a, params[0], args$>,
					type.validate<b, args$> & validateGenericArg<b, params[1], args$>,
					type.validate<c, args$> & validateGenericArg<c, params[2], args$>
				]
			): r extends infer _ ? _ : never
		}
	: params["length"] extends 4 ?
		{
			<
				const a,
				const b,
				const c,
				const d,
				r = instantiateGeneric<def, params, [a, b, c, d], $, args$>
			>(
				...args: [
					type.validate<a, args$> & validateGenericArg<a, params[0], args$>,
					type.validate<b, args$> & validateGenericArg<b, params[1], args$>,
					type.validate<c, args$> & validateGenericArg<c, params[2], args$>,
					type.validate<d, args$> & validateGenericArg<d, params[3], args$>
				]
			): r extends infer _ ? _ : never
		}
	: params["length"] extends 5 ?
		{
			<
				const a,
				const b,
				const c,
				const d,
				const e,
				r = instantiateGeneric<def, params, [a, b, c, d, e], $, args$>
			>(
				...args: [
					type.validate<a, args$> & validateGenericArg<a, params[0], args$>,
					type.validate<b, args$> & validateGenericArg<b, params[1], args$>,
					type.validate<c, args$> & validateGenericArg<c, params[2], args$>,
					type.validate<d, args$> & validateGenericArg<d, params[3], args$>,
					type.validate<e, args$> & validateGenericArg<e, params[4], args$>
				]
			): r extends infer _ ? _ : never
		}
	: params["length"] extends 6 ?
		{
			<
				const a,
				const b,
				const c,
				const d,
				const e,
				const f,
				r = instantiateGeneric<def, params, [a, b, c, d, e, f], $, args$>
			>(
				...args: [
					type.validate<a, args$> & validateGenericArg<a, params[0], args$>,
					type.validate<b, args$> & validateGenericArg<b, params[1], args$>,
					type.validate<c, args$> & validateGenericArg<c, params[2], args$>,
					type.validate<d, args$> & validateGenericArg<d, params[3], args$>,
					type.validate<e, args$> & validateGenericArg<e, params[4], args$>,
					type.validate<f, args$> & validateGenericArg<f, params[5], args$>
				]
			): r extends infer _ ? _ : never
		}
	:	(
			error: ErrorMessage<`You may not define more than 6 positional generic parameters`>
		) => never

type instantiateGeneric<
	def,
	params extends array<GenericParamAst>,
	args,
	$,
	args$
> = Type<
	[def] extends [Hkt] ?
		Hkt.apply<def, { [i in keyof args]: inferDefinition<args[i], args$> }>
	:	inferDefinition<def, $, bindGenericArgs<params, args$, args>>,
	args$
>

type bindGenericArgs<params extends array<GenericParamAst>, $, args> = {
	[i in keyof params & `${number}` as params[i][0]]: inferDefinition<
		args[i & keyof args],
		$
	>
}

type baseGenericResolutions<params extends array<GenericParamAst>, $> =
	baseGenericConstraints<params> extends infer baseConstraints ?
		{ [k in keyof baseConstraints]: Type<baseConstraints[k], $> }
	:	never

export type baseGenericConstraints<params extends array<GenericParamAst>> = {
	[i in keyof params & `${number}` as params[i][0]]: params[i][1]
}

export interface Generic<
	params extends array<GenericParamAst> = array<GenericParamAst>,
	bodyDef = unknown,
	$ = {},
	arg$ = $
> extends Callable<GenericInstantiator<params, bodyDef, $, arg$>> {
	[arkKind]: "generic"
	t: GenericAst<params, bodyDef, $, arg$>

	bodyDef: bodyDef
	params: { [i in keyof params]: [params[i][0], Type<params[i][1], $>] }
	names: genericParamNames<params>
	constraints: { [i in keyof params]: Type<params[i][1], $> }

	$: Scope<$>
	arg$: Scope<arg$>

	internal: GenericRoot
	json: JsonStructure
}

export type GenericConstructor<
	params extends array<GenericParamAst> = array<GenericParamAst>,
	bodyDef = unknown,
	$ = {},
	arg$ = {}
> = new () => Generic<params, bodyDef, $, arg$>

export const Generic: GenericConstructor = GenericRoot as never

export type GenericDeclaration<
	name extends string = string,
	params extends ParameterString = ParameterString
> = `${name}${params}`

export type parseValidGenericParams<def extends ParameterString, $> = conform<
	parseGenericParams<extractParams<def>, $>,
	array<GenericParamAst>
>

export const emptyGenericParameterMessage =
	"An empty string is not a valid generic parameter name"

export type emptyGenericParameterMessage = typeof emptyGenericParameterMessage

export type parseGenericParams<def extends string, $> = parseNextNameChar<
	Scanner.skipWhitespace<def>,
	"",
	[],
	$
>

type ParamsTerminator = WhitespaceChar | ","

export const parseGenericParamName = (
	sc: Scanner,
	result: GenericParamDef[],
	ctx: BaseParseContext
): GenericParamDef[] => {
	sc.skipSpace()
	const name = shiftUntilTerminator(sc)
	if (name === "") {
		// if we've reached the end of the string and have parsed at least one
		// param, return the valid result
		if (sc.peek === "" && result.length) return result
		return throwParseError(emptyGenericParameterMessage)
	}

	sc.skipSpace()

	return _parseOptionalConstraint(sc, name, result, ctx)
}

type parseName<
	unscanned extends string,
	result extends array<GenericParamAst>,
	$
> = parseNextNameChar<Scanner.skipWhitespace<unscanned>, "", result, $>

type parseNextNameChar<
	unscanned extends string,
	name extends string,
	result extends array<GenericParamAst>,
	$
> =
	unscanned extends `${infer peek}${infer nextUnscanned}` ?
		peek extends ParamsTerminator ?
			name extends "" ? ErrorMessage<emptyGenericParameterMessage>
			: peek extends "," ?
				parseName<nextUnscanned, [...result, [name, unknown]], $>
			: peek extends WhitespaceChar ?
				_parseOptionalConstraint<nextUnscanned, name, result, $>
			:	never
		:	parseNextNameChar<nextUnscanned, `${name}${peek}`, result, $>
	: name extends "" ? result
	: [...result, [name, unknown]]

const extendsToken = "extends "

type extendsToken = typeof extendsToken

const _parseOptionalConstraint = (
	sc: Scanner,
	name: string,
	result: GenericParamDef[],
	ctx: BaseParseContext
): GenericParamDef[] => {
	sc.skipSpace()
	if (sc.unscanned.startsWith(extendsToken)) sc.jumpForward(extendsToken.length)
	else {
		// if we don't have a contraining token here, return now so we can
		// assume in the rest of the function body we do have a constraint
		if (sc.peek === ",") sc.shift()
		result.push(name)
		return parseGenericParamName(sc, result, ctx)
	}

	const s = parseUntilFinalizer(new RuntimeState(sc, ctx))
	result.push([name, s.root])

	return parseGenericParamName(sc, result, ctx)
}

type _parseOptionalConstraint<
	unscanned extends string,
	name extends string,
	result extends array<GenericParamAst>,
	$
> =
	Scanner.skipWhitespace<unscanned> extends (
		`${extendsToken}${infer nextUnscanned}`
	) ?
		parseUntilFinalizer<s.initialize<nextUnscanned>, $, {}> extends (
			infer finalArgState extends StaticState
		) ?
			validateAst<finalArgState["root"], $, {}> extends (
				infer e extends ErrorMessage
			) ?
				e
			:	parseName<
					finalArgState["unscanned"],
					[...result, [name, inferAstRoot<finalArgState["root"], $, {}>]],
					$
				>
		:	never
	:	parseName<
			Scanner.skipWhitespace<unscanned> extends `,${infer nextUnscanned}` ?
				nextUnscanned
			:	unscanned,
			[...result, [name, unknown]],
			$
		>

type genericParamDefToAst<schema extends GenericParamDef, $> =
	schema extends string ? [schema, unknown]
	: schema extends readonly [infer name, infer def] ?
		[name, inferDefinition<def, $>]
	:	never

export type genericParamDefsToAst<defs extends array<GenericParamDef>, $> = [
	...{ [i in keyof defs]: genericParamDefToAst<defs[i], $> }
]

export type GenericParser<$ = {}> = <
	const paramsDef extends array<GenericParamDef>
>(
	...params: {
		[i in keyof paramsDef]: paramsDef[i] extends (
			readonly [infer name, infer def]
		) ?
			readonly [name, type.validate<def, $>]
		:	// if the param  is only a name, no validation is required
			paramsDef[i]
	}
) => GenericBodyParser<genericParamDefsToAst<paramsDef, $>, $>

// each returns through r, as a generic call written as an argument of another
// is otherwise left for a second pass of inferring that call once TypeScript
// sees it return a callable type, and a definition referencing the Generic
// has failed by then
interface GenericBodyParser<params extends array<GenericParamAst>, $> {
	<const body, r = Generic<params, body, $, $>>(
		body: type.validate<body, $, baseGenericConstraints<params>>
	): r extends infer _ ? _ : never

	<hkt extends Hkt.constructor, r = Generic<params, InstanceType<hkt>, $, $>>(
		instantiateDef: LazyGenericBody<baseGenericResolutions<params, $>>,
		hkt: hkt
	): r extends infer _ ? _ : never
}
