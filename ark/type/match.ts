import {
	intrinsic,
	throwOnDefault,
	type ArkErrors,
	type BaseRoot,
	type Morph,
	type Union
} from "@ark/schema"
import {
	Callable,
	domainOf,
	throwParseError,
	type conform,
	type ErrorMessage,
	type ErrorType,
	type isDisjoint,
	type Key,
	type mutable,
	type numericStringKeyOf,
	printable,
	type show,
	type unionToTuple,
	type unset
} from "@ark/util"
import type { distill, isDistillableOn, Out } from "./attributes.ts"
import type { type } from "./keywords/keywords.ts"
import type {
	inferDefinition,
	validateDefinition
} from "./parser/definition.ts"
import type { BaseCompletions } from "./parser/string.ts"
import type { bindThis, InternalScope } from "./scope.ts"
import type { Inferred } from "./variants/base.ts"

type MatchParserContext<input = unknown> = {
	cases: Morph[]
	$: unknown
	input: input
	callInput: unknown
	checked: boolean
	key: PropertyKey | null
}

declare namespace ctx {
	export type from<ctx extends MatchParserContext> = ctx

	export type init<
		$,
		input = unknown,
		checked extends boolean = false,
		callInput = unset
	> = from<{
		cases: []
		$: $
		input: input
		callInput: callInput
		checked: checked
		key: null
	}>

	// a definition's input is validated, then its output matched. They differ
	// where it has a morph or a default, which is asked of its shape: a brand
	// changes only its input side, so a branded input is called with its brand
	export type initDef<$, def> =
		inferDefinition<def, $> extends infer inferred ?
			isDistillableOn<inferred, "out"> extends true ?
				init<$, distill.Out<inferred>, true, distill.In<inferred>>
			:	init<$, inferred, true>
		:	never

	export type atKey<ctx extends MatchParserContext, key extends string> = from<{
		cases: ctx["cases"]
		$: ctx["$"]
		input: ctx["input"]
		callInput: ctx["callInput"]
		checked: ctx["checked"]
		key: key
	}>
}

export interface MatchParser<$> extends CaseMatchParser<ctx.init<$>> {
	in<const def>(
		def: type.validate<def, $>
	): ctx.initDef<$, def> extends infer next extends MatchParserContext ?
		ChainableMatchParser<next>
	:	never
	in<const typedInput = never>(
		...args: [typedInput] extends [never] ?
			[
				ErrorMessage<"in requires a definition or type argument (in('string') or in<string>())">
			]
		:	[]
	): ChainableMatchParser<ctx.init<$, typedInput>>
	// include this signature a second time so that e.g. `match.in({ foo: "strin" })` shows the right error
	in<const def>(
		def: type.validate<def, $>
	): ctx.initDef<$, def> extends infer next extends MatchParserContext ?
		ChainableMatchParser<next>
	:	never

	case: CaseParser<ctx.init<$>>

	at: AtParser<ctx.init<$>>
}

type addCasesToContext<
	ctx extends MatchParserContext,
	cases extends unknown[]
> =
	cases extends Morph[] ?
		ctx.from<{
			$: ctx["$"]
			input: ctx["input"]
			callInput: ctx["callInput"]
			cases: [...ctx["cases"], ...cases]
			checked: ctx["checked"]
			key: ctx["key"]
		}>
	:	never

type resolvedCallInput<ctx extends MatchParserContext> =
	[ctx["callInput"]] extends [unset] ? ctx["input"] : ctx["callInput"]

type addDefaultToContext<
	ctx extends MatchParserContext,
	defaultCase extends DefaultCase<ctx>
> = ctx.from<{
	$: ctx["$"]
	input: defaultCase extends "never" ? Morph.In<ctx["cases"][number]>
	:	resolvedCallInput<ctx>
	callInput: ctx["callInput"]
	cases: defaultCase extends "never" | "assert" ? ctx["cases"]
	: defaultCase extends Morph ?
		(
			[ctx["callInput"]] extends [unset] ?
				defaultCase
			:	(In: ctx["callInput"]) => Morph.Out<defaultCase>
		) extends infer normalizedDefault extends Morph ?
			ctx["checked"] extends true ?
				[(In: unknown) => ArkErrors, ...ctx["cases"], normalizedDefault]
			:	[...ctx["cases"], normalizedDefault]
		:	never
	:	// we already are guaranteed ArkErrors as a possible output here
		// so don't bother adding it as an input case
		[...ctx["cases"], (In: resolvedCallInput<ctx>) => ArkErrors]
	checked: ctx["checked"]
	key: ctx["key"]
}>

type CaseKeyKind = "def" | "string"

type casesToMorphTuple<
	cases,
	ctx extends MatchParserContext,
	kind extends CaseKeyKind,
	defs extends (keyof cases)[] = unionToTuple<Exclude<keyof cases, "default">>
> = {
	[i in keyof defs]: cases[defs[i]] extends Morph<never, infer o> ?
		kind extends "def" ?
			(
				In: [ctx["callInput"]] extends [unset] ?
					inferCaseArg<
						defs[i] extends number ? `${defs[i]}` : defs[i],
						ctx,
						"in",
						recordCaseArgs<defs[i]>
					>
				: [
					inferCaseArg<
						defs[i] extends number ? `${defs[i]}` : defs[i],
						ctx,
						"in",
						recordCaseArgs<defs[i]>
					>
				] extends [never] ?
					never
				:	ctx["callInput"]
			) => o
		:	(
				In: [ctx["callInput"]] extends [unset] ?
					_finalizeCaseArg<defs[i], ctx, "in">
				: [_finalizeCaseArg<defs[i], ctx, "in">] extends [never] ? never
				: ctx["callInput"]
			) => o
	:	never
}

type addCasesToParser<
	cases,
	ctx extends MatchParserContext,
	kind extends CaseKeyKind
> =
	cases extends { default: infer defaultDef extends DefaultCase<ctx> } ?
		finalizeMatchParser<
			addCasesToContext<ctx, casesToMorphTuple<cases, ctx, kind>>,
			defaultDef
		>
	:	ChainableMatchParser<
			addCasesToContext<ctx, casesToMorphTuple<cases, ctx, kind>>
		>

type recordCaseArgs<def> =
	def extends `${string}this${string}` ? bindThis<def> : {}

type inferCaseArg<
	def,
	ctx extends MatchParserContext,
	endpoint extends "in" | "out",
	args = bindThis<def>
> = _finalizeCaseArg<inferDefinition<def, ctx["$"], args>, ctx, endpoint>

type _finalizeCaseArg<
	t,
	ctx extends MatchParserContext,
	endpoint extends "in" | "out"
> =
	distill<t, endpoint> extends infer val ?
		unknown extends ctx["input"] ?
			ctx["key"] extends PropertyKey ?
				{ [k in ctx["key"]]: val }
			:	val
		: ctx["key"] extends PropertyKey ?
			narrowAtKey<ctx["input"], ctx["key"], val>
		:	narrowInput<ctx["input"], val>
	:	never

type narrowAtKey<ctxInput, key extends PropertyKey, val> =
	ctxInput extends { [k in key]: infer v } ?
		[v] extends [val] ? ctxInput
		: [v & val] extends [never] ? never
		: showIfSafelyMappable<ctxInput & { [k in key]: val }>
	: key extends keyof ctxInput ?
		[Exclude<ctxInput[key], undefined> & val] extends [never] ?
			[undefined] extends [val] ?
				showIfSafelyMappable<ctxInput & { [k in key]: val }>
			:	never
		:	showIfSafelyMappable<ctxInput & { [k in key]: val }>
	:	showIfSafelyMappable<ctxInput & { [k in key]: val }>

type narrowInput<ctxInput, result> =
	Exclude<ctxInput, result> extends infer rest ?
		[rest] extends [never] ?
			ctxInput
		:	Extract<ctxInput, result> | narrowInputRest<rest, result>
	:	never

type narrowInputRest<rest, result> =
	rest extends unknown ?
		result extends unknown ?
			showIfSafelyMappable<rest & result>
		:	never
	:	never

type showIfSafelyMappable<t> =
	[t] extends [never] ? never
	: show<t> extends infer shown extends t ? shown
	: t

// the context a chain of .case() calls began with, with the cases added since
type withCases<ctx extends MatchParserContext, cases extends Morph[]> = {
	$: ctx["$"]
	input: ctx["input"]
	callInput: ctx["callInput"]
	cases: cases
	checked: ctx["checked"]
	key: ctx["key"]
}

// a chained .case() leaves ctx as it is and adds to cases beside it. A context
// rebuilt for each case would read every other key from the one before it, a
// reference as deep as the chain is long once something resolves it (TS2589
// from about 46 cases)
type CaseParser<
	ctx extends MatchParserContext,
	cases extends Morph[] = ctx["cases"]
> = <const def, ret>(
	def: type.validate<def, ctx["$"]>,
	resolve: (In: inferCaseArg<def, ctx, "out">) => ret
) => ChainedCaseParser<
	ctx,
	[
		...cases,
		[ctx["callInput"]] extends [unset] ?
			// inferring caseIn resolves it as the case is added, where written
			// as the parameter's type it would wait for the matcher's first call
			inferCaseArg<def, ctx, "in"> extends infer caseIn ?
				(In: caseIn) => ret
			:	never
		: [inferCaseArg<def, ctx, "in">] extends [never] ? (In: never) => ret
		: (In: ctx["callInput"]) => ret
	]
>

type validateKey<key extends Key, ctx extends MatchParserContext> =
	ctx["key"] extends Key ? ErrorMessage<doubleAtMessage>
	: ctx["cases"]["length"] extends 0 ?
		keyof ctx["input"] extends never ?
			key
		:	conform<key, keyof ctx["input"]>
	:	ErrorMessage<chainedAtMessage>

interface StringsParser<ctx extends MatchParserContext> {
	<const cases>(
		def: cases extends validateStringCases<cases, ctx> ? cases
		:	validateStringCases<cases, ctx>
	): addCasesToParser<cases, ctx, "string">
}

type validateStringCases<cases, ctx extends MatchParserContext> =
	unknown extends ctx["input"] ?
		{
			[k in keyof cases]?: k extends "default" ? DefaultCase<ctx>
			:	(In: _finalizeCaseArg<k, ctx, "out">) => unknown
			// always autocomplete the "default" key
		} & { default?: DefaultCase<ctx> }
	:	{
			[k in keyof cases]?: k extends "default" ? DefaultCase<ctx>
			: k extends stringValue<ctx> ?
				(In: _finalizeCaseArg<k, ctx, "out">) => unknown
			:	ErrorType<`${k & string} must be a possible string value`>
		} & { [k in stringValue<ctx>]?: unknown } & {
			default?: DefaultCase<ctx>
		}

type stringValue<ctx extends MatchParserContext> =
	ctx["key"] extends null ? Extract<ctx["input"], string>
	: ctx["key"] extends keyof ctx["input"] ?
		Extract<ctx["input"][ctx["key"]], string>
	:	never

interface AtParser<ctx extends MatchParserContext> {
	<const key extends string>(
		key: validateKey<key, ctx>
	): ctx.atKey<ctx, key> extends infer next extends MatchParserContext ?
		ChainableMatchParser<next>
	:	never

	<const key extends string, const cases>(
		key: validateKey<key, ctx>,
		cases: cases &
			atCases<cases, ctx.atKey<ctx, key>> &
			(cases extends validateCases<cases, ctx.atKey<ctx, key>> ? unknown
			:	caseCompletions<ctx.atKey<ctx, key>>)
	): addCasesToParser<cases, ctx.atKey<ctx, key>, "def">
}

interface ChainableMatchParser<ctx extends MatchParserContext> {
	case: CaseParser<ctx>
	match: CaseMatchParser<ctx>
	default: DefaultMethod<ctx>
	at: AtParser<ctx>
	strings: StringsParser<ctx>
}

interface ChainedCaseParser<
	in out ctx extends MatchParserContext,
	in out cases extends Morph[]
> {
	case: CaseParser<ctx, cases>
	match: CaseMatchParser<withCases<ctx, cases>>
	default: DefaultMethod<withCases<ctx, cases>>
	at: AtParser<withCases<ctx, cases>>
	strings: StringsParser<withCases<ctx, cases>>
}

export type DefaultCaseKeyword = "never" | "assert" | "reject"

const defaultCaseKeywords: readonly unknown[] = [
	"never",
	"assert",
	"reject"
] satisfies DefaultCaseKeyword[]

export const writeInvalidDefaultCaseMessage = (defaultCase: unknown): string =>
	`Default case must be a function, "never", "assert" or "reject" (was ${printable(defaultCase)})`

type DefaultCase<ctx extends MatchParserContext = MatchParserContext<any>> =
	| DefaultCaseKeyword
	| Morph<ctx["input"]>

type DefaultMethod<ctx extends MatchParserContext> = <
	const def extends DefaultCase<ctx>
>(
	def: def
) => finalizeMatchParser<ctx, def>

// a case's definition is a key of match's parameter, not a parameter itself, so
// it doesn't need type.validate, which costs 13 more instantiations
type validateCase<def, ctx extends MatchParserContext> = validateDefinition<
	def,
	ctx["$"],
	recordCaseArgs<def>
>

type validateCases<cases, ctx extends MatchParserContext> = {
	[def in keyof cases]?: def extends "default" ? DefaultCase<ctx>
	: def extends number ? (In: inferCaseArg<`${def}`, ctx, "out", {}>) => unknown
	: def extends validateCase<def, ctx> ?
		(In: inferCaseArg<def, ctx, "out", recordCaseArgs<def>>) => unknown
	:	validateCase<def, ctx>
}

type atCases<cases, ctx extends MatchParserContext> = {
	[def in keyof cases]?: def extends "default" ? DefaultCase<ctx>
	: def extends number ? (In: inferCaseArg<`${def}`, ctx, "out", {}>) => unknown
	: def extends validateCase<def, ctx> ?
		(In: inferCaseArg<def, ctx, "out", recordCaseArgs<def>>) => unknown
	:	ErrorType<validateCase<def, ctx>>
}

type caseCompletions<ctx extends MatchParserContext> = {
	[k in BaseCompletions<ctx["$"], {}>]?: (
		In: inferCaseArg<k, ctx, "out", {}>
	) => unknown
} & {
	default?: DefaultCase<ctx>
}

type errorCases<cases, ctx extends MatchParserContext> = atCases<cases, ctx> &
	caseCompletions<ctx>

export type CaseMatchParser<ctx extends MatchParserContext> = <const cases>(
	def: cases extends validateCases<cases, ctx> ? cases : errorCases<cases, ctx>
) => addCasesToParser<cases, ctx, "def">

type finalizeMatchParser<
	ctx extends MatchParserContext,
	defaultCase extends DefaultCase<ctx>
> =
	addDefaultToContext<ctx, defaultCase> extends (
		infer ctx extends MatchParserContext
	) ?
		Match<ctx["input"], ctx["cases"]>
	:	never

export interface Match<
	in out In = any,
	in out cases extends Morph[] = Morph[]
> extends Inferred<
	(In: Morph.In<cases[number]>) => Out<ReturnType<cases[number]>>
> {
	<const data extends In>(
		data: data
	): {
		[i in numericStringKeyOf<cases>]: isDisjoint<
			data,
			Morph.In<cases[i]>
		> extends true ?
			never
		:	Morph.Out<cases[i]>
	}[numericStringKeyOf<cases>]
}

export class InternalMatchParser extends Callable<InternalCaseParserFn> {
	$: InternalScope

	constructor($: InternalScope) {
		super((...args) => new InternalChainedMatchParser($)(...args), {
			bind: $
		})
		this.$ = $
	}

	in(def?: unknown): InternalChainedMatchParser {
		return new InternalChainedMatchParser(
			this.$,
			def === undefined ? undefined : this.$.parse(def)
		)
	}

	at(key: Key, cases?: InternalCases): InternalChainedMatchParser | Match {
		return new InternalChainedMatchParser(this.$).at(key, cases)
	}

	case(when: unknown, then: Morph): InternalChainedMatchParser {
		return new InternalChainedMatchParser(this.$).case(when, then)
	}
}

type InternalCases = Record<string, Morph | DefaultCase>

type InternalCaseParserFn = (
	cases: InternalCases
) => InternalChainedMatchParser | Match

type CaseEntry = [BaseRoot, Morph] | ["default", DefaultCase]

export class InternalChainedMatchParser extends Callable<InternalCaseParserFn> {
	$: InternalScope;
	in: BaseRoot | undefined
	protected key: Key | undefined
	protected branches: BaseRoot[] = []

	constructor($: InternalScope, In?: BaseRoot) {
		super(cases =>
			this.caseEntries(
				Object.entries(cases).map(([k, v]) =>
					k === "default" ? [k, v as never] : [this.$.parse(k), v as Morph]
				)
			)
		)
		this.$ = $
		this.in = In
	}

	at(key: Key, cases?: InternalCases): InternalChainedMatchParser | Match {
		if (this.key !== undefined) throwParseError(doubleAtMessage)
		if (this.branches.length) throwParseError(chainedAtMessage)
		this.key = key
		return cases ? this.match(cases) : this
	}

	case(def: unknown, resolver: Morph): InternalChainedMatchParser {
		return this.caseEntry(this.$.parse(def), resolver)
	}

	protected caseEntry(
		node: BaseRoot,
		resolver: Morph
	): InternalChainedMatchParser {
		const wrappableNode =
			this.key !== undefined ?
				this.$.node("intersection", {
					domain: this.$.node("domain", { domain: "object" }),
					structure: this.$.node("structure", {
						required: [this.$.node("required", { key: this.key, value: node })]
					})
				})
			:	node
		const branch = wrappableNode.pipe(resolver as never)
		this.branches.push(branch)
		return this
	}

	match(cases: InternalCases): InternalChainedMatchParser | Match {
		return this(cases)
	}

	strings(cases: InternalCases): InternalChainedMatchParser | Match {
		return this.caseEntries(
			Object.entries(cases).map(([k, v]) =>
				k === "default" ?
					[k, v as never]
				:	[this.$.node("unit", { unit: k }), v as Morph]
			)
		)
	}

	protected caseEntries(
		entries: CaseEntry[]
	): InternalChainedMatchParser | Match {
		for (let i = 0; i < entries.length; i++) {
			const [k, v] = entries[i]
			if (k === "default") {
				if (i !== entries.length - 1) {
					throwParseError(
						`default may only be specified as the last key of a switch definition`
					)
				}
				return this.default(v)
			}
			if (typeof v !== "function") {
				return throwParseError(
					`Value for case "${k}" must be a function (was ${domainOf(v)})`
				)
			}

			this.caseEntry(k, v)
		}

		return this
	}

	default(defaultCase: DefaultCase): Match {
		if (typeof defaultCase === "function")
			this.case(intrinsic.unknown, defaultCase)
		else if (!defaultCaseKeywords.includes(defaultCase))
			throwParseError(writeInvalidDefaultCaseMessage(defaultCase))

		const shouldThrow = defaultCase === "never" || defaultCase === "assert"

		const schema: mutable<Union.Input> = {
			branches: this.branches,
			ordered: true
		}

		if (shouldThrow) schema.meta = { onFail: throwOnDefault }

		let cases = this.$.node("union", schema)

		// a single-branch union reduces directly to that branch without schema.meta
		if (shouldThrow && cases.meta.onFail !== throwOnDefault)
			cases = cases.configureRefs({ onFail: throwOnDefault }, "self")

		if (!this.in) return this.$.fin(cases) as never

		let inputValidatedCases = this.in.pipe(cases)

		if (shouldThrow) {
			inputValidatedCases = inputValidatedCases.configureRefs(
				{
					onFail: throwOnDefault
				},
				"self"
			)
		}

		return this.$.fin(inputValidatedCases) as never
	}
}

export const chainedAtMessage = `A key matcher must be specified before the first case i.e. match.at('foo') or match.in<object>().at('bar')`
export type chainedAtMessage = typeof chainedAtMessage

export const doubleAtMessage = `At most one key matcher may be specified per expression`
export type doubleAtMessage = typeof doubleAtMessage
