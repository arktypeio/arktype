import {
	hasArkKind,
	type arkKind,
	type BaseParseContext,
	type BaseRoot,
	type GenericAst,
	type resolvableReferenceIn
} from "@ark/schema"
import {
	hasOwn,
	Scanner,
	throwInternalError,
	throwParseError,
	type anyOrNever,
	type Backslash,
	type BigintLiteral,
	type ErrorMessage,
	type noSuggest,
	type NumberLiteral,
	type WhitespaceChar
} from "@ark/util"
import type { DateLiteral } from "../attributes.ts"
import type { ambientOf } from "../config.ts"
import type { InnerParseResult, resolutionToAst } from "../scope.ts"
import type { InferredAst, inferAstRoot } from "./ast/infer.ts"
import { RuntimeState, type RootedRuntimeState } from "./reduce/dynamic.ts"
import type {
	BranchOperator,
	Comparator,
	InvertedComparators,
	MaxComparator,
	StringifiablePrefixOperator
} from "./reduce/shared.ts"
import type { s, StaticState } from "./reduce/static.ts"
import type { EnclosingQuote } from "./shift/operand/enclosed.ts"
import { writeInvalidGenericArgCountMessage } from "./shift/operand/genericArgs.ts"
import type { parseOperand } from "./shift/operand/operand.ts"
import { writeMissingRightOperandMessage } from "./shift/operand/unenclosed.ts"
import { parseDefault } from "./shift/operator/default.ts"
import {
	writeUnexpectedCharacterMessage,
	type parseOperator
} from "./shift/operator/operator.ts"

// a generic's parameter or `this` is what its name references ahead of a
// keyword or private alias, as an expression resolves it and as parseString
// infers it. Only a public alias is found first, which ark's own aren't to a
// definition checked in it, where each is a keyword
const isArg = (name: string, ctx: BaseParseContext): boolean =>
	ctx.args !== undefined &&
	hasOwn(ctx.args, name) &&
	(ctx.$.isBuiltin || !ctx.$.exportedNames.includes(name))

// a generic found this way is missing its args, as it is to parseString, even
// if a parameter shares its name. Left to an expression, that name would
// resolve to the parameter
const maybeResolveReference = (
	name: string,
	ctx: BaseParseContext
): BaseRoot | undefined => {
	if (isArg(name, ctx)) return
	const resolution = ctx.$.maybeResolve(name)
	if (hasArkKind(resolution, "generic")) {
		return throwParseError(
			writeInvalidGenericArgCountMessage(name, resolution.names, [])
		)
	}
	return resolution
}

export const parseString = (
	def: string,
	ctx: BaseParseContext
): InnerParseResult => {
	const aliasResolution = maybeResolveReference(def, ctx)
	if (aliasResolution) return aliasResolution

	if (def.endsWith("[]")) {
		const possibleElementResolution = maybeResolveReference(
			def.slice(0, -2),
			ctx
		)
		if (possibleElementResolution) return possibleElementResolution.rawArray()
	}

	const s = new RuntimeState(new Scanner(def), ctx)

	const node = fullStringParse(s)

	if (s.finalizer === ">") {
		const beforeGt = s.sc.scanned.trimEnd().slice(0, -1).trimEnd()
		throwParseError(
			s.trailingRightBounded || beforeGt.endsWith(">") ?
				writeUnexpectedCharacterMessage(">")
			:	writeMissingRightOperandMessage(">")
		)
	}

	return node
}

/**
 * Try to parse the definition from right to left using the most common syntax.
 * This can be much more efficient for simple definitions.
 */
export type parseString<def extends string, $, args> =
	def extends keyof $ ?
		def extends noSuggest ? parseNonReference<def, $, args>
		: $[def] extends GenericAst ?
			[$[def]] extends [anyOrNever] ?
				resolutionToAst<def, $[def]>
			:	ErrorMessage<
					writeInvalidGenericArgCountMessage<def, $[def]["names"], []>
				>
		:	resolutionToAst<def, $[def]>
	: def extends `${string}[]` ?
		def extends `${infer child}[]` ?
			child extends keyof $ ?
				child extends noSuggest ?
					parseNonReference<def, $, args>
				:	[resolutionToAst<child, $[child]>, "[]"]
			: resolveAmbient<child, $> extends [unknown] ?
				parseAmbientReference<def, child, resolveAmbient<child, $>[0], $, args>
			:	parseNonReference<def, $, args>
		:	never
	: resolveAmbient<def, $> extends [unknown] ?
		parseAmbientReference<def, def, resolveAmbient<def, $>[0], $, args>
	:	parseNonReference<def, $, args>

type parseNonReference<def extends string, $, args> =
	def extends `${EnclosingQuote}${string}` ?
		parseQuotedToken<def> extends infer ast ?
			null extends ast ?
				parseExpression<def, $, args>
			:	ast
		:	never
	: def extends `${string}${" " | "|"}${string}` ? parseExpression<def, $, args>
	: def extends NumberLiteral | BigintLiteral ?
		parseOperandToken<def, $, args> extends infer ast ?
			null extends ast ?
				fullStringParse<s.initialize<def>, $, args>
			:	ast
		:	never
	:	fullStringParse<s.initialize<def>, $, args>

type parseExpression<def extends string, $, args> =
	def extends `${string}${"(" | "|>"}${string}` | `/${string}` ?
		fullStringParse<s.initialize<def>, $, args>
	: def extends `${string} = ${string}` ? parseDefaultExpression<def, $, args>
	: def extends `${string} | ${string}` ? parseSpacedUnion<def, def, $, args>
	: def extends `${string}|${string}` ? parseOperandUnion<def, def, $, args>
	: parseBoundedOperand<def, $, args>

// " = " starts a default only if what precedes it parses
type parseDefaultExpression<def extends string, $, args> =
	def extends `${infer base} = ${infer value}` ?
		parseString<base, $, args> extends (
				| ErrorMessage
				| readonly [unknown, "?" | "="]
				| readonly [unknown, "=", unknown]
		) ?
			fullStringParse<s.initialize<def>, $, args>
		:	parseDefault<parseString<base, $, args>, ` ${value}`>
	:	never

// wrapped so a generic def isn't distributed over keywords
type resolveAmbient<reference extends string, $, ambient = ambientOf<$>> =
	[`#${reference}`] extends [keyof $] ? null
	: [reference] extends [keyof ambient] ? [ambient[reference]]
	: reference extends `${string}.${string}` ?
		reference extends `${infer submodule}.${infer name}` ?
			[submodule] extends [keyof $] ? null
			: [`#${submodule}`] extends [keyof $] ? null
			: [submodule] extends [keyof ambient] ?
				resolveSubmodule<ambient[submodule], name>
			:	null
		:	null
	:	null

type resolveSubmodule<submodule, reference> =
	// never, like the keyword never, is no module, and a naked check would
	// distribute over it, so it's left to tryResolveSubmodule's error
	[submodule] extends [never] ? null
	: submodule extends { [arkKind]: "module" } ?
		[reference] extends [keyof submodule] ? [submodule[reference]]
		: reference extends `${infer nested}.${infer name}` ?
			[nested] extends [keyof submodule] ?
				resolveSubmodule<submodule[nested], name>
			:	null
		:	null
	:	null

type parseAmbientReference<
	def extends string,
	reference extends string,
	resolution,
	$,
	args
> =
	[reference] extends [keyof args] ? fullStringParse<s.initialize<def>, $, args>
	: [resolution] extends [GenericAst] ?
		fullStringParse<s.initialize<def>, $, args>
	: def extends reference ? resolutionToAst<reference, resolution>
	: [resolutionToAst<reference, resolution>, "[]"]

// a union of plain operands is split on "|", and anything else is scanned
type parseOperandUnion<
	def extends string,
	unscanned extends string,
	$,
	args,
	union = undefined
> =
	unscanned extends `${infer head}|${infer tail}` ?
		parseOperandToken<trimSpaces<head>, $, args> extends infer ast ?
			null extends ast ?
				fullStringParse<s.initialize<def>, $, args>
			:	parseOperandUnion<
					def,
					tail,
					$,
					args,
					[union] extends [undefined] ? ast : [union, "|", ast]
				>
		:	never
	: parseOperandToken<trimSpaces<unscanned>, $, args> extends infer ast ?
		null extends ast ?
			fullStringParse<s.initialize<def>, $, args>
		:	[union, "|", ast]
	:	never

type parseSpacedUnion<
	def extends string,
	unscanned extends string,
	$,
	args,
	union = undefined
> =
	unscanned extends `${infer head} | ${infer tail}` ?
		parseOperandToken<head, $, args> extends infer ast ?
			null extends ast ?
				fullStringParse<s.initialize<def>, $, args>
			:	parseSpacedUnion<
					def,
					tail,
					$,
					args,
					[union] extends [undefined] ? ast : [union, "|", ast]
				>
		:	never
	: parseOperandToken<unscanned, $, args> extends infer ast ?
		null extends ast ?
			fullStringParse<s.initialize<def>, $, args>
		:	[union, "|", ast]
	:	never

// null unless token is a quoted string, number or reference tryResolve would resolve directly
type parseOperandToken<token extends string, $, args> =
	token extends `${string}[]` ?
		token extends `${infer child}[]` ?
			parseOperandToken<child, $, args> extends infer ast ?
				null extends ast ?
					null
				:	[ast, "[]"]
			:	never
		:	never
	: token extends `${EnclosingQuote}${string}` ? parseQuotedToken<token>
	: [token] extends [keyof args] ? null
	: token extends keyof $ ?
		token extends noSuggest ?
			null
		:	referenceToAst<token, $[token]>
	: resolveAmbient<token, $> extends [unknown] ?
		referenceToAst<token, resolveAmbient<token, $>[0]>
	: `#${token}` extends keyof $ ? null
	: token extends `${string}${WhitespaceChar}${string}` ? null
	: token extends NumberLiteral<infer n> ? InferredAst<n, token>
	: token extends BigintLiteral<infer b> ? InferredAst<b, token>
	: null

type parseQuotedToken<token extends string> =
	token extends `'${infer content}'` ?
		content extends `${string}${"'" | Backslash}${string}` ?
			null
		:	InferredAst<content, token>
	: token extends `"${infer content}"` ?
		content extends `${string}${'"' | Backslash}${string}` ?
			null
		:	InferredAst<content, token>
	:	null

// only number literal limits separated from their operand by single spaces
type parseBoundedOperand<def extends string, $, args> =
	def extends `${infer l} ${infer comparator extends Comparator} ${infer r}` ?
		parseOperandToken<l, $, args> extends (
			InferredAst<Date | number, `${infer min extends number | DateLiteral}`>
		) ?
			[comparator, r] extends (
				[
					"<" | "<=",
					`${infer operand} ${infer maxComparator extends MaxComparator} ${infer max}`
				]
			) ?
				parseRightBound<operand, max, $, args> extends (
					[infer ast, infer maxLimit]
				) ?
					[min, InvertedComparators[comparator], [ast, maxComparator, maxLimit]]
				:	fullStringParse<s.initialize<def>, $, args>
			:	fullStringParse<s.initialize<def>, $, args>
		: parseRightBound<l, r, $, args> extends [infer ast, infer limit] ?
			[ast, comparator, limit]
		:	fullStringParse<s.initialize<def>, $, args>
	:	fullStringParse<s.initialize<def>, $, args>

type parseRightBound<operand extends string, limit extends string, $, args> =
	parseOperandToken<operand, $, args> extends infer ast ?
		null extends ast ? null
		: // parseOperandToken never resolves a date literal
		[ast] extends [InferredAst<Date | number, `${number}`>] ? null
		: parseOperandToken<limit, $, args> extends (
			InferredAst<unknown, `${infer value extends number | DateLiteral}`>
		) ?
			[ast, value]
		:	null
	:	never

type referenceToAst<reference extends string, resolution> =
	resolutionToAst<reference, resolution> extends infer ast ?
		ast extends GenericAst ?
			null
		:	ast
	:	never

type trimSpaces<token extends string> =
	token extends ` ${infer rest}` ? trimSpaces<rest>
	: token extends `${infer rest} ` ? trimSpaces<rest>
	: token

export type inferString<def extends string, $, args> = inferAstRoot<
	parseString<def, $, args>,
	$,
	args
>

export type BaseCompletions<$, args, otherSuggestions extends string = never> =
	| resolvableReferenceIn<$>
	| resolvableReferenceIn<ambientOf<$>>
	| (keyof args & string)
	| StringifiablePrefixOperator
	| otherSuggestions

export const fullStringParse = (s: RuntimeState): InnerParseResult => {
	s.parseOperand()
	let result: InnerParseResult = parseUntilFinalizer(s).root
	if (!result) {
		return throwInternalError(
			`Root was unexpectedly unset after parsing string '${s.sc.scanned}'`
		)
	}

	if (s.finalizer === "=") result = parseDefault(s as RootedRuntimeState)
	else if (s.finalizer === "?") {
		result = [result, "?"]
		// a property is optional to TypeScript where its definition ends with
		// "?", which whitespace after it would hide
		if (s.sc.skipSpace() && !s.sc.peek)
			throwParseError(whitespaceAfterOptionalMessage)
	}
	// only a generic's args end at ",", so one here is unexpected whatever
	// follows it, as extractFinalizedResult has it (parseString reports ">")
	else if (s.finalizer === ",")
		throwParseError(writeUnexpectedCharacterMessage(","))

	s.sc.skipSpace()
	if (s.sc.peek) {
		// throw a parse error if non-whitespace characters made it here without being parsed
		throwParseError(writeUnexpectedCharacterMessage(s.sc.peek))
	}
	return result
}

type fullStringParse<s extends StaticState, $, args> = extractFinalizedResult<
	parseUntilFinalizer<s, $, args>
>

export const parseUntilFinalizer = (s: RuntimeState): RootedRuntimeState => {
	while (s.finalizer === undefined) next(s)

	return s as RootedRuntimeState
}

export type parseUntilFinalizer<s extends StaticState, $, args> =
	s["finalizer"] extends undefined ?
		parseUntilFinalizer<next<s, $, args>, $, args>
	:	s

const next = (s: RuntimeState): void =>
	s.hasRoot() ? s.parseOperator() : s.parseOperand()

type next<s extends StaticState, $, args> =
	s["root"] extends undefined ? parseOperand<s, $, args>
	:	parseOperator<s, $, args>

export type extractFinalizedResult<s extends StaticState> =
	s["finalizer"] extends "" ? s["root"]
	: s["finalizer"] extends ErrorMessage ? s["finalizer"]
	: s["finalizer"] extends "?" ?
		s["unscanned"] extends "" ? [s["root"], "?"]
		: Scanner.skipWhitespace<s["unscanned"]> extends `${infer next}${string}` ?
			ErrorMessage<writeUnexpectedCharacterMessage<next>>
		:	ErrorMessage<whitespaceAfterOptionalMessage>
	: s["finalizer"] extends "=" ? parseDefault<s["root"], s["unscanned"]>
	: s["finalizer"] extends ">" ? finalizeTrailingGt<s>
	: ErrorMessage<writeUnexpectedCharacterMessage<s["finalizer"] & string>>

type finalizeTrailingGt<s extends StaticState> =
	Scanner.skipWhitespace<s["unscanned"]> extends "" ?
		s["scanned"] extends `${infer before}>` ?
			trimTrailingSpace<before> extends `${string}>` ?
				ErrorMessage<writeUnexpectedCharacterMessage<">">>
			: trimTrailingSpace<before> extends `${string})` ?
				ErrorMessage<writeMissingRightOperandMessage<">">>
			: trailingAst<s["root"]> extends readonly [unknown, Comparator, unknown] ?
				ErrorMessage<writeUnexpectedCharacterMessage<">">>
			:	ErrorMessage<writeMissingRightOperandMessage<">">>
		:	ErrorMessage<writeUnexpectedCharacterMessage<">">>
	:	ErrorMessage<writeUnexpectedCharacterMessage<">">>

type trimTrailingSpace<s extends string> =
	s extends `${infer rest}${WhitespaceChar}` ? trimTrailingSpace<rest> : s

type trailingAst<ast> =
	ast extends readonly [unknown, BranchOperator, infer r] ? trailingAst<r>
	: ast extends readonly ["keyof", infer r] ? trailingAst<r>
	: ast extends readonly [infer l, "#", unknown] ? trailingAst<l>
	: ast

export const whitespaceAfterOptionalMessage =
	"Optional definitions like 'string?' must end with '?' (was followed by whitespace)"

export type whitespaceAfterOptionalMessage =
	typeof whitespaceAfterOptionalMessage
