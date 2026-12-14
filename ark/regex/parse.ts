import type { Backslash, contains, ErrorMessage, Scanner } from "@ark/util"
import type { loneClosingBracketMessage, parseCharset } from "./charset.ts"
import type { parseEscape } from "./escape.ts"
import type { parseGroup } from "./group.ts"
import type {
	loneClosingBraceMessage,
	parseBuiltinQuantifier,
	parsePossibleRange,
	QuantifyingChar
} from "./quantify.ts"
import type { UnicodeFlag } from "./regex.ts"
import type {
	Anchor,
	AnchorMarker,
	Control,
	foldCase,
	s,
	State
} from "./state.ts"

export type parseState<s extends State> =
	s["unscanned"] extends ErrorMessage ? s["unscanned"]
	: s["unscanned"] extends "" ? s.finalize<s>
	: parseState<next<s>>

// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_expressions/Cheatsheet
export type next<s extends State> =
	s["unscanned"] extends Scanner.shift<infer lookahead, infer unscanned> ?
		lookahead extends "." ? s.shiftQuantifiable<s, string, unscanned>
		: lookahead extends Backslash ? parseEscape<s, unscanned>
		: lookahead extends "|" ? s.finalizeBranch<s, unscanned>
		: lookahead extends Anchor ?
			// with m, ^ and $ also match at line breaks, so they don't anchor the pattern
			s["multiline"] extends true ?
				s.shiftQuantifiable<s, "", unscanned>
			:	s.anchor<s, AnchorMarker<lookahead>, unscanned>
		: lookahead extends "(" ? parseGroup<s, unscanned>
		: lookahead extends ")" ? s.popGroup<s, unscanned>
		: lookahead extends QuantifyingChar ?
			parseBuiltinQuantifier<s, lookahead, unscanned>
		: lookahead extends "{" ? parsePossibleRange<s, unscanned>
		: lookahead extends "}" ?
			contains<s["flags"], UnicodeFlag> extends true ?
				s.error<loneClosingBraceMessage>
			:	s.shiftQuantifiable<s, "}", unscanned>
		: lookahead extends "[" ? parseCharset<s, unscanned>
		: lookahead extends "]" ?
			contains<s["flags"], UnicodeFlag> extends true ?
				s.error<loneClosingBracketMessage>
			:	s.shiftQuantifiable<s, "]", unscanned>
		: s["caseInsensitive"][0] extends false ?
			shiftPlain<s, lookahead, unscanned>
		:	shiftCaseInsensitiveChar<s, lookahead, unscanned>
	:	never

// scan consecutive plain characters in one state transition, keeping the final
// character in `root` so a following quantifier applies only to it
type shiftPlain<
	s extends State,
	char extends string,
	unscanned extends string
> =
	unscanned extends Scanner.shift<infer next, infer rest> ?
		next extends Control ?
			s.shiftQuantifiable<s, char, unscanned>
		:	shiftLiteralRun<s, rest, char, next>
	:	s.shiftQuantifiable<s, char, unscanned>

type shiftLiteralRun<
	s extends State,
	unscanned extends string,
	prefix extends string,
	last extends string
> =
	unscanned extends Scanner.shift<infer next, infer rest> ?
		next extends Control ?
			s.shiftQuantifiableRun<s, prefix, last, unscanned>
		:	shiftLiteralRun<s, rest, `${prefix}${last}`, next>
	:	s.shiftQuantifiableRun<s, prefix, last, "">

type shiftCaseInsensitiveChar<
	s extends State,
	char extends string,
	unscanned extends string
> =
	Lowercase<char> extends Uppercase<char> ?
		s.shiftQuantifiable<s, char, unscanned>
	: s["caseInsensitive"][1]["length"] extends 6 ?
		s.shiftQuantifiable<s, string, unscanned>
	:	s.shiftCasedChar<
			s,
			foldCase<char, contains<s["flags"], UnicodeFlag>>,
			unscanned
		>
