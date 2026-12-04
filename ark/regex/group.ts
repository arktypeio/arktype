import type {
	Backslash,
	ErrorMessage,
	Scanner,
	writeUnclosedGroupMessage
} from "@ark/util"
import type {
	HexDigit,
	isHexDigits,
	StringDigit,
	stripLeadingZeroes
} from "./escape.ts"
import type { State, s } from "./state.ts"

type LookaroundChar = "=" | "!"

type lookaroundKindOf<char extends LookaroundChar> =
	char extends "=" ? State.UnnamedCaptureKind.lookaround
	:	State.UnnamedCaptureKind.negativeLookaround

export type ModifiableFlag = "i" | "m" | "s"

export type parseGroup<s extends State, unscanned extends string> =
	unscanned extends Scanner.shift<infer lookahead, infer next> ?
		lookahead extends "?" ?
			parseNonCapturingGroup<s, next>
		:	s.pushGroup<s, State.UnnamedCaptureKind.indexed, unscanned, undefined>
	:	s.error<writeUnclosedGroupMessage<")">>

type parseNonCapturingGroup<s extends State, unscanned extends string> =
	unscanned extends Scanner.shift<infer lookahead, infer next> ?
		lookahead extends ":" ?
			s.pushGroup<s, State.UnnamedCaptureKind.noncapturing, next, undefined>
		: lookahead extends LookaroundChar ?
			s.pushGroup<s, lookaroundKindOf<lookahead>, next, undefined>
		: lookahead extends "<" ? parseNamedGroupOrLookbehind<s, next>
		: shiftModifiers<unscanned> extends (
			ShiftedModifiers<infer flags, infer negated, infer following>
		) ?
			following extends ErrorMessage<infer message> ?
				s.error<message>
			:	s.pushGroup<
					s,
					State.UnnamedCaptureKind.noncapturing,
					following,
					"i" extends flags ? true
					: "i" extends negated ? false
					: undefined,
					"m" extends flags ? true
					: "m" extends negated ? false
					: undefined
				>
		:	never
	:	s.error<writeUnclosedGroupMessage<")">>

type ShiftedModifiers<
	flags extends ModifiableFlag = ModifiableFlag,
	negated extends ModifiableFlag = ModifiableFlag,
	unscanned extends string = string
> = [ParsedModifiers<flags, negated>, unscanned]

type ParsedModifiers<
	flags extends ModifiableFlag = ModifiableFlag,
	negated extends ModifiableFlag = ModifiableFlag
> = {
	flags: flags
	negated: negated
}

type shiftModifiers<unscanned extends string> =
	Scanner.shiftUntil<unscanned, ":" | ")"> extends (
		Scanner.shiftResult<infer scanned, infer next>
	) ?
		next extends Scanner.shift<infer terminator, infer following> ?
			terminator extends ":" ?
				parseModifiers<scanned> extends (
					ParsedModifiers<infer flags, infer negated>
				) ?
					ShiftedModifiers<flags, negated, following>
				:	// set unscanned to the error string
					ShiftedModifiers<
						never,
						never,
						ErrorMessage<parseModifiers<scanned> & string>
					>
			:	ShiftedModifiers<
					never,
					never,
					ErrorMessage<unescapedLiteralQuestionMarkMessage>
				>
		:	ShiftedModifiers<
				never,
				never,
				ErrorMessage<writeUnclosedGroupMessage<")">>
			>
	:	never

type parseModifiers<unscanned extends string> = _parseModifiers<
	unscanned,
	never,
	never
>

type _parseModifiers<
	unscanned extends string,
	flags extends ModifiableFlag,
	negated extends ModifiableFlag
> =
	unscanned extends Scanner.shift<infer lookahead, infer next> ?
		lookahead extends "-" ?
			[negated] extends [never] ?
				next extends Scanner.shift<infer modifier, infer next> ?
					modifier extends ModifiableFlag ?
						modifier extends flags | negated ?
							writeDuplicateModifierMessage<modifier>
						:	_parseModifiers<next, flags, negated | modifier>
					: modifier extends "-" ? multipleModifierDashesMessage
					: writeInvalidModifierMessage<modifier>
				: [flags] extends [never] ? missingNegatedModifierMessage
				: ParsedModifiers<flags, never>
			:	multipleModifierDashesMessage
		: lookahead extends ModifiableFlag ?
			lookahead extends flags | negated ?
				writeDuplicateModifierMessage<lookahead>
			: // once "-" has been seen, all subsequent modifiers are negated
			// check if we've already parsed a negation to see how to treat this
			[negated] extends [never] ?
				_parseModifiers<next, flags | lookahead, negated>
			:	_parseModifiers<next, flags, negated | lookahead>
		:	writeInvalidModifierMessage<lookahead>
	:	ParsedModifiers<flags, negated>

export const writeDuplicateModifierMessage = <modifier extends ModifiableFlag>(
	modifier: modifier
): writeDuplicateModifierMessage<modifier> =>
	`Modifier ${modifier} cannot appear multiple times in a single group`

type writeDuplicateModifierMessage<modifier extends ModifiableFlag> =
	`Modifier ${modifier} cannot appear multiple times in a single group`

export const multipleModifierDashesMessage =
	"Modifiers can include at most one '-' to negate subsequent flags"

type multipleModifierDashesMessage = typeof multipleModifierDashesMessage

export const missingNegatedModifierMessage = `- must be followed by the modifier flag to negate ('i', 'm' or 's')`

type missingNegatedModifierMessage = typeof missingNegatedModifierMessage

export const writeInvalidModifierMessage = <char extends string>(
	char: char
): writeInvalidModifierMessage<char> =>
	`Modifier flag ${char} must be 'i', 'm' or 's'`

type writeInvalidModifierMessage<char extends string> =
	`Modifier flag ${char} must be 'i', 'm' or 's'`

type parseNamedGroupOrLookbehind<s extends State, unscanned extends string> =
	unscanned extends (
		Scanner.shift<infer char extends LookaroundChar, infer next>
	) ?
		s.pushGroup<s, lookaroundKindOf<char>, next, undefined>
	: shiftNamedGroup<unscanned> extends (
		Scanner.shiftResult<infer name, infer following>
	) ?
		s.pushGroup<s, name, following, undefined>
	:	s.error<writeUnclosedGroupMessage<")">>

type InvalidGroupNameChar =
	| " "
	| "\t"
	| "\n"
	| "\r"
	| "-"
	| "."
	| "+"
	| "*"
	| "?"
	| "^"
	| "("
	| ")"
	| "["
	| "]"
	| "{"
	| "}"
	| "|"
	| "/"
	| "!"
	| "@"
	| "#"
	| "%"
	| "&"
	| "="
	| ":"
	| ";"
	| ","
	| "<"
	| "'"
	| '"'
	| "`"
	| "~"

type InvalidGroupName =
	| `${StringDigit}${string}`
	| `${string}${InvalidGroupNameChar}${string}`

type AsciiIdentStartHex = {
	"24": "$"
	"41": "A"
	"42": "B"
	"43": "C"
	"44": "D"
	"45": "E"
	"46": "F"
	"47": "G"
	"48": "H"
	"49": "I"
	"4a": "J"
	"4b": "K"
	"4c": "L"
	"4d": "M"
	"4e": "N"
	"4f": "O"
	"50": "P"
	"51": "Q"
	"52": "R"
	"53": "S"
	"54": "T"
	"55": "U"
	"56": "V"
	"57": "W"
	"58": "X"
	"59": "Y"
	"5a": "Z"
	"5f": "_"
	"61": "a"
	"62": "b"
	"63": "c"
	"64": "d"
	"65": "e"
	"66": "f"
	"67": "g"
	"68": "h"
	"69": "i"
	"6a": "j"
	"6b": "k"
	"6c": "l"
	"6d": "m"
	"6e": "n"
	"6f": "o"
	"70": "p"
	"71": "q"
	"72": "r"
	"73": "s"
	"74": "t"
	"75": "u"
	"76": "v"
	"77": "w"
	"78": "x"
	"79": "y"
	"7a": "z"
}

type AsciiIdentDigitHex = {
	"30": "0"
	"31": "1"
	"32": "2"
	"33": "3"
	"34": "4"
	"35": "5"
	"36": "6"
	"37": "7"
	"38": "8"
	"39": "9"
}

type isValidUnicodeHex<
	norm extends string,
	remaining extends string = norm,
	digits extends 1[] = []
> =
	remaining extends Scanner.shift<string, infer rest> ?
		digits["length"] extends 6 ?
			false
		:	isValidUnicodeHex<norm, rest, [...digits, 1]>
	: digits["length"] extends 6 ?
		norm extends `10${string}` ?
			true
		:	false
	:	true

type decodeIdentHex<
	hex extends string,
	isStart extends boolean,
	raw extends string,
	norm extends string = Lowercase<stripLeadingZeroes<hex>>
> =
	norm extends keyof AsciiIdentStartHex ? AsciiIdentStartHex[norm]
	: norm extends keyof AsciiIdentDigitHex ?
		isStart extends true ?
			null
		:	AsciiIdentDigitHex[norm]
	: norm extends `${infer h1}${infer h2}` ?
		h2 extends "" ? null
		: h1 extends "1" | "2" | "3" | "4" | "5" | "6" | "7" ?
			h2 extends HexDigit ? null
			: isValidUnicodeHex<norm> extends true ? raw
			: null
		: isValidUnicodeHex<norm> extends true ? raw
		: null
	:	null

export type decodeGroupName<name extends string> =
	name extends `${string}${Backslash}${string}` ? decodeEscapedGroupName<name>
	: name extends InvalidGroupName ? null
	: name

type decodeEscapedGroupName<
	remaining extends string,
	isStart extends boolean = true,
	acc extends string = ""
> =
	remaining extends `${infer head}${Backslash}${infer afterBs}` ?
		(
			isStart extends true ?
				head extends "" ? true
				: head extends InvalidGroupName ? false
				: true
			: head extends `${string}${InvalidGroupNameChar}${string}` ? false
			: true
		) extends true ?
			afterBs extends `u{${infer hex}}${infer tail}` ?
				isHexDigits<hex> extends true ?
					decodeIdentHex<
						hex,
						head extends "" ? isStart : false,
						`${Backslash}u{${hex}}`
					> extends infer decoded extends string ?
						decodeEscapedGroupName<tail, false, `${acc}${head}${decoded}`>
					:	null
				:	null
			: afterBs extends (
				`u${infer h1}${infer h2}${infer h3}${infer h4}${infer tail}`
			) ?
				h1 extends HexDigit ?
					h2 extends HexDigit ?
						h3 extends HexDigit ?
							h4 extends HexDigit ?
								decodeIdentHex<
									`${h1}${h2}${h3}${h4}`,
									head extends "" ? isStart : false,
									`${Backslash}u${h1}${h2}${h3}${h4}`
								> extends infer decoded extends string ?
									decodeEscapedGroupName<tail, false, `${acc}${head}${decoded}`>
								:	null
							:	null
						:	null
					:	null
				:	null
			:	null
		:	null
	: isStart extends true ?
		remaining extends InvalidGroupName ?
			null
		:	`${acc}${remaining}`
	: remaining extends `${string}${InvalidGroupNameChar}${string}` ? null
	: `${acc}${remaining}`

type shiftNamedGroup<unscanned extends string> =
	unscanned extends `${infer name}>${infer next}` ?
		name extends "" ?
			Scanner.shiftResult<"", ErrorMessage<unnamedCaptureGroupMessage>>
		: decodeGroupName<name> extends infer decoded extends string ?
			Scanner.shiftResult<decoded, next>
		:	Scanner.shiftResult<
				"",
				ErrorMessage<writeInvalidCaptureGroupNameMessage<name>>
			>
	:	Scanner.shiftResult<"", ErrorMessage<writeUnclosedGroupMessage<">">>>

export const writeInvalidCaptureGroupNameMessage = <name extends string>(
	name: name
): writeInvalidCaptureGroupNameMessage<name> =>
	`Capture group name '${name}' is invalid`

export type writeInvalidCaptureGroupNameMessage<name extends string> =
	`Capture group name '${name}' is invalid`

export const unnamedCaptureGroupMessage = "Capture group <> requires a name"

export type unnamedCaptureGroupMessage = typeof unnamedCaptureGroupMessage

export const unescapedLiteralQuestionMarkMessage =
	"literal ? must be escaped at the start of a group"

export type unescapedLiteralQuestionMarkMessage =
	typeof unescapedLiteralQuestionMarkMessage
