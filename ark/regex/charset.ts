import type {
	Backslash,
	contains,
	ErrorMessage,
	noSuggest,
	Scanner,
	writeUnclosedGroupMessage
} from "@ark/util"
import type {
	HexDigit,
	isHexDigits,
	NonZeroDigit,
	RegexClassChar,
	shiftFourHexDigits,
	shiftTwoHexDigits,
	StringDigit,
	UnicodePropertyChar,
	UnicodeStringProperty,
	validateUnicodeProperty,
	writeInvalidUnicodePropertyMessage,
	writeUnnecessaryEscapeMessage
} from "./escape.ts"
import type { Flags, UnicodeFlag } from "./regex.ts"
import type { Control, foldCase, s, State } from "./state.ts"

type CharsetMode = "" | UnicodeFlag

type charsetModeOf<flags extends Flags> =
	contains<flags, "v"> extends true ? "v"
	: contains<flags, "u"> extends true ? "u"
	: ""

type UnicodeSetScanResult<
	scanned extends string = string,
	remaining extends string = string,
	nested extends boolean = boolean
> = [scanned: scanned, remaining: remaining, nested: nested]

// Under the ES2024 `v` flag, `[` opens a nested character class, so scanning for
// the closing `]` must track unescaped `[`/`]` nesting depth while preserving
// backslash escapes for subsequent character/escape validation.
type shiftUnicodeSetBody<
	unscanned extends string,
	depth extends 1[] = [1],
	nested extends boolean = false,
	acc extends string = ""
> =
	unscanned extends `${infer head}]${infer tail}` ?
		head extends `${string}${Backslash}${string}` ?
			unscanned extends `${infer beforeBs}${Backslash}${infer afterBs}` ?
				beforeBs extends `${infer beforeBracket}[${infer afterBracket}` ?
					shiftUnicodeSetBody<
						`${afterBracket}${Backslash}${afterBs}`,
						[...depth, 1],
						true,
						`${acc}${beforeBracket}[`
					>
				: afterBs extends Scanner.shift<infer escaped, infer rest> ?
					shiftUnicodeSetBody<
						rest,
						depth,
						nested,
						`${acc}${beforeBs}${Backslash}${escaped}`
					>
				:	null
			:	never
		: head extends `${infer beforeBracket}[${infer afterBracket}` ?
			shiftUnicodeSetBody<
				`${afterBracket}]${tail}`,
				[...depth, 1],
				true,
				`${acc}${beforeBracket}[`
			>
		: depth extends [1] ? UnicodeSetScanResult<`${acc}${head}`, tail, nested>
		: depth extends [1, ...infer parentDepth extends 1[]] ?
			shiftUnicodeSetBody<tail, parentDepth, nested, `${acc}${head}]`>
		:	never
	:	null

export type parseCharset<
	s extends State,
	unscanned extends string,
	mode extends CharsetMode = charsetModeOf<s["flags"]>
> =
	mode extends "v" ?
		shiftUnicodeSetBody<unscanned> extends (
			UnicodeSetScanResult<infer scanned, infer remaining, boolean>
		) ?
			parseScannedCharset<s, scanned, remaining, "v">
		:	s.error<writeUnclosedGroupMessage<"]">>
	: Scanner.shiftUntilEscapable<unscanned, "]", Backslash> extends (
		Scanner.shiftResult<infer scanned, infer nextUnscanned>
	) ?
		nextUnscanned extends `]${infer remaining}` ?
			parseScannedCharset<s, scanned, remaining, mode>
		:	s.error<writeUnclosedGroupMessage<"]">>
	:	never

type parseScannedCharset<
	s extends State,
	scanned extends string,
	remaining extends string,
	mode extends CharsetMode
> =
	// we don't care about the contents of the negated char set because we can't infer it
	scanned extends Scanner.shift<"^", infer negatedBody> ?
		parseNegatedCharset<s, negatedBody, remaining, mode>
	: parseNonNegatedCharset<scanned, never, null, mode> extends (
		infer result extends string
	) ?
		[result] extends [never] ? s.error<emptyCharacterSetMessage>
		: result extends ErrorMessage ? s.error<result>
		: s["caseInsensitive"][0] extends false ?
			s.shiftQuantifiable<s, result, remaining>
		:	shiftCaseInsensitiveCharset<s, result, remaining>
	:	never

type parseNegatedCharset<
	s extends State,
	body extends string,
	remaining extends string,
	mode extends CharsetMode
> =
	body extends "" ? s.shiftQuantifiable<s, string, remaining>
	: (
		mode extends "v" ? true
		: body extends (
			`${string}${mode extends UnicodeFlag ? "-" | Backslash : "-"}${string}`
		) ?
			true
		:	false
	) extends true ?
		parseNonNegatedCharset<body, never, null, mode, ""> extends (
			infer result extends ErrorMessage
		) ?
			s.error<result>
		: mode extends "v" ?
			classMayContainStrings<body> extends true ?
				s.error<negatedClassStringsMessage>
			:	s.shiftQuantifiable<s, string, remaining>
		:	s.shiftQuantifiable<s, string, remaining>
	:	s.shiftQuantifiable<s, string, remaining>

type shiftCaseInsensitiveCharset<
	s extends State,
	chars extends string,
	remaining extends string
> =
	string extends chars ? s.shiftQuantifiable<s, chars, remaining>
	: expandCharsetCasing<chars, contains<s["flags"], UnicodeFlag>> extends (
		infer expanded extends string
	) ?
		[expanded] extends [chars] ? s.shiftQuantifiable<s, chars, remaining>
		: s["caseInsensitive"][1]["length"] extends 6 ?
			s.shiftQuantifiable<s, string, remaining>
		:	s.shiftCasedChar<s, expanded, remaining>
	:	never

type expandCharsetCasing<char extends string, unicode extends boolean> =
	char extends unknown ?
		`${number}` extends char ?
			char
		:	foldCase<char, unicode>
	:	never

type ClassShorthand<t extends string = string> = {
	shorthand: t
}

type UnicodeAndOpMarker = noSuggest<"unicodeAndOp">

type VSetOp = "" | "u" | "--" | "&&"

type unwrapRangeEndpoint<endpoint> =
	endpoint extends ClassShorthand<infer t> ? t
	: endpoint extends string ? endpoint
	: string

type parseNonNegatedCharset<
	chars extends string,
	set extends string,
	lastChar extends string | ClassShorthand | null,
	mode extends CharsetMode,
	vOp extends VSetOp = ""
> =
	parseChar<chars, mode> extends (
		[infer result, infer unscanned extends string]
	) ?
		result extends UnescapedDashMarker ?
			parseDash<unscanned, set, lastChar, mode, vOp>
		: result extends UnicodeAndOpMarker ?
			lastChar extends null ? ErrorMessage<invalidClassSetOperationMessage>
			: unscanned extends "" ? ErrorMessage<invalidClassSetOperationMessage>
			: vOp extends "u" | "--" ? ErrorMessage<invalidClassSetOperationMessage>
			: parseNonNegatedCharset<unscanned, string, null, mode, "&&">
		: result extends ErrorMessage ? result
		: mode extends "v" ?
			lastChar extends null ?
				parseNonNegatedCharset<
					unscanned,
					set | (result extends ClassShorthand<infer t> ? t : result & string),
					result & (string | ClassShorthand),
					mode,
					vOp
				>
			: vOp extends "--" | "&&" ? ErrorMessage<invalidClassSetOperationMessage>
			: parseNonNegatedCharset<
					unscanned,
					set | (result extends ClassShorthand<infer t> ? t : result & string),
					result & (string | ClassShorthand),
					mode,
					"u"
				>
		: result extends ClassShorthand<infer t> ?
			parseNonNegatedCharset<unscanned, set | t, result, mode, vOp>
		: result extends string ?
			parseNonNegatedCharset<unscanned, set | result, result, mode, vOp>
		:	never
	:	set

type parseDash<
	unscanned extends string,
	set extends string,
	lastChar extends string | ClassShorthand | null,
	mode extends CharsetMode,
	vOp extends VSetOp
> =
	lastChar extends string | ClassShorthand ?
		mode extends "v" ?
			unscanned extends `-${infer afterDash}` ?
				afterDash extends "" | `-${string}` ?
					ErrorMessage<invalidClassSetOperationMessage>
				: vOp extends "u" | "&&" ? ErrorMessage<invalidClassSetOperationMessage>
				: parseNonNegatedCharset<afterDash, string, null, mode, "--">
			: vOp extends "--" | "&&" ? ErrorMessage<invalidClassSetOperationMessage>
			: parseRangeEnd<unscanned, set, lastChar, mode, "u">
		:	parseRangeEnd<unscanned, set, lastChar, mode, vOp>
	: mode extends "v" ? ErrorMessage<invalidClassDashMessage>
	: // leading -, treat as literal
		parseNonNegatedCharset<unscanned, set | "-", "-", mode, vOp>

type parseRangeEnd<
	unscanned extends string,
	set extends string,
	lastChar extends string | ClassShorthand,
	mode extends CharsetMode,
	vOp extends VSetOp
> =
	parseChar<unscanned, mode> extends (
		[infer rangeEnd, infer next extends string]
	) ?
		rangeEnd extends ErrorMessage ? rangeEnd
		: rangeEnd extends UnicodeAndOpMarker ?
			ErrorMessage<invalidClassSetOperationMessage>
		: mode extends UnicodeFlag ?
			lastChar extends ClassShorthand ? ErrorMessage<invalidClassRangeMessage>
			: rangeEnd extends ClassShorthand ? ErrorMessage<invalidClassRangeMessage>
			: inferRangeAndContinue<
					lastChar & string,
					rangeEnd extends UnescapedDashMarker ? "-" : rangeEnd & string,
					next,
					set,
					mode,
					vOp
				>
		:	inferRangeAndContinue<
				unwrapRangeEndpoint<lastChar>,
				rangeEnd extends UnescapedDashMarker ? "-"
				:	unwrapRangeEndpoint<rangeEnd>,
				next,
				set,
				mode,
				vOp
			>
	: mode extends "v" ? ErrorMessage<invalidClassDashMessage>
	: // trailing -, treat as literal
		set | "-"

type inferRangeAndContinue<
	start extends string,
	end extends string,
	next extends string,
	set extends string,
	mode extends CharsetMode,
	vOp extends VSetOp
> =
	inferRange<start, end> extends infer ranged extends string ?
		ranged extends ErrorMessage ?
			ranged
		:	parseNonNegatedCharset<next, set | ranged, null, mode, vOp>
	:	never

type AsciiOrder =
	"\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\n\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u0014\u0015\u0016\u0017\u0018\u0019\u001a\u001b\u001c\u001d\u001e\u001f !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~\u007f"

type isRangeOutOfOrder<start extends string, end extends string> =
	start extends end ? false
	: AsciiOrder extends `${string}${start}${string}${end}${string}` ? false
	: string extends start | end ? false
	: `${number}` extends start ? false
	: `${number}` extends end ? false
	: AsciiOrder extends `${string}${end}${string}${start}${string}` ? true
	: AsciiOrder extends `${string}${end}${string}` ? true
	: false

// don't infer the full union of characters for ranges as it would blow up tsc
// immediately, but handle cases like 0-9 better than just `string`
type inferRange<start extends string, end extends string> =
	isRangeOutOfOrder<start, end> extends true ?
		ErrorMessage<writeOutOfOrderRangeMessage<start, end>>
	: start | end extends StringDigit ? `${number}`
	: string

type UnescapedDashMarker = noSuggest<"dash">

type OctalDigit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7"

type LowOctalStart = "0" | "1" | "2" | "3"

type AsciiLetter =
	| "a"
	| "b"
	| "c"
	| "d"
	| "e"
	| "f"
	| "g"
	| "h"
	| "i"
	| "j"
	| "k"
	| "l"
	| "m"
	| "n"
	| "o"
	| "p"
	| "q"
	| "r"
	| "s"
	| "t"
	| "u"
	| "v"
	| "w"
	| "x"
	| "y"
	| "z"
	| "A"
	| "B"
	| "C"
	| "D"
	| "E"
	| "F"
	| "G"
	| "H"
	| "I"
	| "J"
	| "K"
	| "L"
	| "M"
	| "N"
	| "O"
	| "P"
	| "Q"
	| "R"
	| "S"
	| "T"
	| "U"
	| "V"
	| "W"
	| "X"
	| "Y"
	| "Z"

type ClassSetReservedPunctuator =
	| "!"
	| "#"
	| "%"
	| "&"
	| ","
	| ":"
	| ";"
	| "<"
	| "="
	| ">"
	| "@"
	| "`"
	| "~"

type ClassSetReservedDoublePunctuatorChar =
	| Exclude<ClassSetReservedPunctuator, "&">
	| "$"
	| "*"
	| "+"
	| "."
	| "?"
	| "^"

type consumeOctal0To3<s extends string> =
	s extends `${OctalDigit}${OctalDigit}${infer rest}` ? rest
	: s extends `${OctalDigit}${infer rest}` ? rest
	: s

type consumeOctal4To7<s extends string> =
	s extends `${OctalDigit}${infer rest}` ? rest : s

type ClassSetForbiddenUnescaped = "(" | ")" | "{" | "}" | "/" | "|"

type validateNestedUnicodeSet<body extends string> =
	body extends "" ? string
	: body extends Scanner.shift<"^", infer inner> ?
		inner extends "" ? string
		: parseNonNegatedCharset<inner, never, null, "v", ""> extends (
			infer e extends ErrorMessage
		) ?
			e
		: classMayContainStrings<inner> extends true ?
			ErrorMessage<negatedClassStringsMessage>
		:	string
	: parseNonNegatedCharset<body, never, null, "v", ""> extends (
		infer e extends ErrorMessage
	) ?
		e
	:	string

// scans a \q{...} body to its closing brace. A \u{...} escape inside it has
// braces of its own, so the first unescaped } isn't necessarily the end
type shiftClassStringBody<
	unscanned extends string,
	content extends string = ""
> =
	unscanned extends `${Backslash}u{${infer hex}}${infer rest}` ?
		shiftClassStringBody<rest, `${content}${Backslash}u{${hex}}`>
	: unscanned extends `${Backslash}${infer escaped}${infer rest}` ?
		shiftClassStringBody<rest, `${content}${Backslash}${escaped}`>
	: unscanned extends `}${infer rest}` ? [content, rest]
	: unscanned extends `${infer char}${infer rest}` ?
		shiftClassStringBody<rest, `${content}${char}`>
	:	null

type HighSurrogates =
	"\ud800\ud801\ud802\ud803\ud804\ud805\ud806\ud807\ud808\ud809\ud80a\ud80b\ud80c\ud80d\ud80e\ud80f\ud810\ud811\ud812\ud813\ud814\ud815\ud816\ud817\ud818\ud819\ud81a\ud81b\ud81c\ud81d\ud81e\ud81f\ud820\ud821\ud822\ud823\ud824\ud825\ud826\ud827\ud828\ud829\ud82a\ud82b\ud82c\ud82d\ud82e\ud82f\ud830\ud831\ud832\ud833\ud834\ud835\ud836\ud837\ud838\ud839\ud83a\ud83b\ud83c\ud83d\ud83e\ud83f\ud840\ud841\ud842\ud843\ud844\ud845\ud846\ud847\ud848\ud849\ud84a\ud84b\ud84c\ud84d\ud84e\ud84f\ud850\ud851\ud852\ud853\ud854\ud855\ud856\ud857\ud858\ud859\ud85a\ud85b\ud85c\ud85d\ud85e\ud85f\ud860\ud861\ud862\ud863\ud864\ud865\ud866\ud867\ud868\ud869\ud86a\ud86b\ud86c\ud86d\ud86e\ud86f\ud870\ud871\ud872\ud873\ud874\ud875\ud876\ud877\ud878\ud879\ud87a\ud87b\ud87c\ud87d\ud87e\ud87f\ud880\ud881\ud882\ud883\ud884\ud885\ud886\ud887\ud888\ud889\ud88a\ud88b\ud88c\ud88d\ud88e\ud88f\ud890\ud891\ud892\ud893\ud894\ud895\ud896\ud897\ud898\ud899\ud89a\ud89b\ud89c\ud89d\ud89e\ud89f\ud8a0\ud8a1\ud8a2\ud8a3\ud8a4\ud8a5\ud8a6\ud8a7\ud8a8\ud8a9\ud8aa\ud8ab\ud8ac\ud8ad\ud8ae\ud8af\ud8b0\ud8b1\ud8b2\ud8b3\ud8b4\ud8b5\ud8b6\ud8b7\ud8b8\ud8b9\ud8ba\ud8bb\ud8bc\ud8bd\ud8be\ud8bf\ud8c0\ud8c1\ud8c2\ud8c3\ud8c4\ud8c5\ud8c6\ud8c7\ud8c8\ud8c9\ud8ca\ud8cb\ud8cc\ud8cd\ud8ce\ud8cf\ud8d0\ud8d1\ud8d2\ud8d3\ud8d4\ud8d5\ud8d6\ud8d7\ud8d8\ud8d9\ud8da\ud8db\ud8dc\ud8dd\ud8de\ud8df\ud8e0\ud8e1\ud8e2\ud8e3\ud8e4\ud8e5\ud8e6\ud8e7\ud8e8\ud8e9\ud8ea\ud8eb\ud8ec\ud8ed\ud8ee\ud8ef\ud8f0\ud8f1\ud8f2\ud8f3\ud8f4\ud8f5\ud8f6\ud8f7\ud8f8\ud8f9\ud8fa\ud8fb\ud8fc\ud8fd\ud8fe\ud8ff\ud900\ud901\ud902\ud903\ud904\ud905\ud906\ud907\ud908\ud909\ud90a\ud90b\ud90c\ud90d\ud90e\ud90f\ud910\ud911\ud912\ud913\ud914\ud915\ud916\ud917\ud918\ud919\ud91a\ud91b\ud91c\ud91d\ud91e\ud91f\ud920\ud921\ud922\ud923\ud924\ud925\ud926\ud927\ud928\ud929\ud92a\ud92b\ud92c\ud92d\ud92e\ud92f\ud930\ud931\ud932\ud933\ud934\ud935\ud936\ud937\ud938\ud939\ud93a\ud93b\ud93c\ud93d\ud93e\ud93f\ud940\ud941\ud942\ud943\ud944\ud945\ud946\ud947\ud948\ud949\ud94a\ud94b\ud94c\ud94d\ud94e\ud94f\ud950\ud951\ud952\ud953\ud954\ud955\ud956\ud957\ud958\ud959\ud95a\ud95b\ud95c\ud95d\ud95e\ud95f\ud960\ud961\ud962\ud963\ud964\ud965\ud966\ud967\ud968\ud969\ud96a\ud96b\ud96c\ud96d\ud96e\ud96f\ud970\ud971\ud972\ud973\ud974\ud975\ud976\ud977\ud978\ud979\ud97a\ud97b\ud97c\ud97d\ud97e\ud97f\ud980\ud981\ud982\ud983\ud984\ud985\ud986\ud987\ud988\ud989\ud98a\ud98b\ud98c\ud98d\ud98e\ud98f\ud990\ud991\ud992\ud993\ud994\ud995\ud996\ud997\ud998\ud999\ud99a\ud99b\ud99c\ud99d\ud99e\ud99f\ud9a0\ud9a1\ud9a2\ud9a3\ud9a4\ud9a5\ud9a6\ud9a7\ud9a8\ud9a9\ud9aa\ud9ab\ud9ac\ud9ad\ud9ae\ud9af\ud9b0\ud9b1\ud9b2\ud9b3\ud9b4\ud9b5\ud9b6\ud9b7\ud9b8\ud9b9\ud9ba\ud9bb\ud9bc\ud9bd\ud9be\ud9bf\ud9c0\ud9c1\ud9c2\ud9c3\ud9c4\ud9c5\ud9c6\ud9c7\ud9c8\ud9c9\ud9ca\ud9cb\ud9cc\ud9cd\ud9ce\ud9cf\ud9d0\ud9d1\ud9d2\ud9d3\ud9d4\ud9d5\ud9d6\ud9d7\ud9d8\ud9d9\ud9da\ud9db\ud9dc\ud9dd\ud9de\ud9df\ud9e0\ud9e1\ud9e2\ud9e3\ud9e4\ud9e5\ud9e6\ud9e7\ud9e8\ud9e9\ud9ea\ud9eb\ud9ec\ud9ed\ud9ee\ud9ef\ud9f0\ud9f1\ud9f2\ud9f3\ud9f4\ud9f5\ud9f6\ud9f7\ud9f8\ud9f9\ud9fa\ud9fb\ud9fc\ud9fd\ud9fe\ud9ff\uda00\uda01\uda02\uda03\uda04\uda05\uda06\uda07\uda08\uda09\uda0a\uda0b\uda0c\uda0d\uda0e\uda0f\uda10\uda11\uda12\uda13\uda14\uda15\uda16\uda17\uda18\uda19\uda1a\uda1b\uda1c\uda1d\uda1e\uda1f\uda20\uda21\uda22\uda23\uda24\uda25\uda26\uda27\uda28\uda29\uda2a\uda2b\uda2c\uda2d\uda2e\uda2f\uda30\uda31\uda32\uda33\uda34\uda35\uda36\uda37\uda38\uda39\uda3a\uda3b\uda3c\uda3d\uda3e\uda3f\uda40\uda41\uda42\uda43\uda44\uda45\uda46\uda47\uda48\uda49\uda4a\uda4b\uda4c\uda4d\uda4e\uda4f\uda50\uda51\uda52\uda53\uda54\uda55\uda56\uda57\uda58\uda59\uda5a\uda5b\uda5c\uda5d\uda5e\uda5f\uda60\uda61\uda62\uda63\uda64\uda65\uda66\uda67\uda68\uda69\uda6a\uda6b\uda6c\uda6d\uda6e\uda6f\uda70\uda71\uda72\uda73\uda74\uda75\uda76\uda77\uda78\uda79\uda7a\uda7b\uda7c\uda7d\uda7e\uda7f\uda80\uda81\uda82\uda83\uda84\uda85\uda86\uda87\uda88\uda89\uda8a\uda8b\uda8c\uda8d\uda8e\uda8f\uda90\uda91\uda92\uda93\uda94\uda95\uda96\uda97\uda98\uda99\uda9a\uda9b\uda9c\uda9d\uda9e\uda9f\udaa0\udaa1\udaa2\udaa3\udaa4\udaa5\udaa6\udaa7\udaa8\udaa9\udaaa\udaab\udaac\udaad\udaae\udaaf\udab0\udab1\udab2\udab3\udab4\udab5\udab6\udab7\udab8\udab9\udaba\udabb\udabc\udabd\udabe\udabf\udac0\udac1\udac2\udac3\udac4\udac5\udac6\udac7\udac8\udac9\udaca\udacb\udacc\udacd\udace\udacf\udad0\udad1\udad2\udad3\udad4\udad5\udad6\udad7\udad8\udad9\udada\udadb\udadc\udadd\udade\udadf\udae0\udae1\udae2\udae3\udae4\udae5\udae6\udae7\udae8\udae9\udaea\udaeb\udaec\udaed\udaee\udaef\udaf0\udaf1\udaf2\udaf3\udaf4\udaf5\udaf6\udaf7\udaf8\udaf9\udafa\udafb\udafc\udafd\udafe\udaff\udb00\udb01\udb02\udb03\udb04\udb05\udb06\udb07\udb08\udb09\udb0a\udb0b\udb0c\udb0d\udb0e\udb0f\udb10\udb11\udb12\udb13\udb14\udb15\udb16\udb17\udb18\udb19\udb1a\udb1b\udb1c\udb1d\udb1e\udb1f\udb20\udb21\udb22\udb23\udb24\udb25\udb26\udb27\udb28\udb29\udb2a\udb2b\udb2c\udb2d\udb2e\udb2f\udb30\udb31\udb32\udb33\udb34\udb35\udb36\udb37\udb38\udb39\udb3a\udb3b\udb3c\udb3d\udb3e\udb3f\udb40\udb41\udb42\udb43\udb44\udb45\udb46\udb47\udb48\udb49\udb4a\udb4b\udb4c\udb4d\udb4e\udb4f\udb50\udb51\udb52\udb53\udb54\udb55\udb56\udb57\udb58\udb59\udb5a\udb5b\udb5c\udb5d\udb5e\udb5f\udb60\udb61\udb62\udb63\udb64\udb65\udb66\udb67\udb68\udb69\udb6a\udb6b\udb6c\udb6d\udb6e\udb6f\udb70\udb71\udb72\udb73\udb74\udb75\udb76\udb77\udb78\udb79\udb7a\udb7b\udb7c\udb7d\udb7e\udb7f\udb80\udb81\udb82\udb83\udb84\udb85\udb86\udb87\udb88\udb89\udb8a\udb8b\udb8c\udb8d\udb8e\udb8f\udb90\udb91\udb92\udb93\udb94\udb95\udb96\udb97\udb98\udb99\udb9a\udb9b\udb9c\udb9d\udb9e\udb9f\udba0\udba1\udba2\udba3\udba4\udba5\udba6\udba7\udba8\udba9\udbaa\udbab\udbac\udbad\udbae\udbaf\udbb0\udbb1\udbb2\udbb3\udbb4\udbb5\udbb6\udbb7\udbb8\udbb9\udbba\udbbb\udbbc\udbbd\udbbe\udbbf\udbc0\udbc1\udbc2\udbc3\udbc4\udbc5\udbc6\udbc7\udbc8\udbc9\udbca\udbcb\udbcc\udbcd\udbce\udbcf\udbd0\udbd1\udbd2\udbd3\udbd4\udbd5\udbd6\udbd7\udbd8\udbd9\udbda\udbdb\udbdc\udbdd\udbde\udbdf\udbe0\udbe1\udbe2\udbe3\udbe4\udbe5\udbe6\udbe7\udbe8\udbe9\udbea\udbeb\udbec\udbed\udbee\udbef\udbf0\udbf1\udbf2\udbf3\udbf4\udbf5\udbf6\udbf7\udbf8\udbf9\udbfa\udbfb\udbfc\udbfd\udbfe\udbff"
type LowSurrogates =
	"\udc00\udc01\udc02\udc03\udc04\udc05\udc06\udc07\udc08\udc09\udc0a\udc0b\udc0c\udc0d\udc0e\udc0f\udc10\udc11\udc12\udc13\udc14\udc15\udc16\udc17\udc18\udc19\udc1a\udc1b\udc1c\udc1d\udc1e\udc1f\udc20\udc21\udc22\udc23\udc24\udc25\udc26\udc27\udc28\udc29\udc2a\udc2b\udc2c\udc2d\udc2e\udc2f\udc30\udc31\udc32\udc33\udc34\udc35\udc36\udc37\udc38\udc39\udc3a\udc3b\udc3c\udc3d\udc3e\udc3f\udc40\udc41\udc42\udc43\udc44\udc45\udc46\udc47\udc48\udc49\udc4a\udc4b\udc4c\udc4d\udc4e\udc4f\udc50\udc51\udc52\udc53\udc54\udc55\udc56\udc57\udc58\udc59\udc5a\udc5b\udc5c\udc5d\udc5e\udc5f\udc60\udc61\udc62\udc63\udc64\udc65\udc66\udc67\udc68\udc69\udc6a\udc6b\udc6c\udc6d\udc6e\udc6f\udc70\udc71\udc72\udc73\udc74\udc75\udc76\udc77\udc78\udc79\udc7a\udc7b\udc7c\udc7d\udc7e\udc7f\udc80\udc81\udc82\udc83\udc84\udc85\udc86\udc87\udc88\udc89\udc8a\udc8b\udc8c\udc8d\udc8e\udc8f\udc90\udc91\udc92\udc93\udc94\udc95\udc96\udc97\udc98\udc99\udc9a\udc9b\udc9c\udc9d\udc9e\udc9f\udca0\udca1\udca2\udca3\udca4\udca5\udca6\udca7\udca8\udca9\udcaa\udcab\udcac\udcad\udcae\udcaf\udcb0\udcb1\udcb2\udcb3\udcb4\udcb5\udcb6\udcb7\udcb8\udcb9\udcba\udcbb\udcbc\udcbd\udcbe\udcbf\udcc0\udcc1\udcc2\udcc3\udcc4\udcc5\udcc6\udcc7\udcc8\udcc9\udcca\udccb\udccc\udccd\udcce\udccf\udcd0\udcd1\udcd2\udcd3\udcd4\udcd5\udcd6\udcd7\udcd8\udcd9\udcda\udcdb\udcdc\udcdd\udcde\udcdf\udce0\udce1\udce2\udce3\udce4\udce5\udce6\udce7\udce8\udce9\udcea\udceb\udcec\udced\udcee\udcef\udcf0\udcf1\udcf2\udcf3\udcf4\udcf5\udcf6\udcf7\udcf8\udcf9\udcfa\udcfb\udcfc\udcfd\udcfe\udcff\udd00\udd01\udd02\udd03\udd04\udd05\udd06\udd07\udd08\udd09\udd0a\udd0b\udd0c\udd0d\udd0e\udd0f\udd10\udd11\udd12\udd13\udd14\udd15\udd16\udd17\udd18\udd19\udd1a\udd1b\udd1c\udd1d\udd1e\udd1f\udd20\udd21\udd22\udd23\udd24\udd25\udd26\udd27\udd28\udd29\udd2a\udd2b\udd2c\udd2d\udd2e\udd2f\udd30\udd31\udd32\udd33\udd34\udd35\udd36\udd37\udd38\udd39\udd3a\udd3b\udd3c\udd3d\udd3e\udd3f\udd40\udd41\udd42\udd43\udd44\udd45\udd46\udd47\udd48\udd49\udd4a\udd4b\udd4c\udd4d\udd4e\udd4f\udd50\udd51\udd52\udd53\udd54\udd55\udd56\udd57\udd58\udd59\udd5a\udd5b\udd5c\udd5d\udd5e\udd5f\udd60\udd61\udd62\udd63\udd64\udd65\udd66\udd67\udd68\udd69\udd6a\udd6b\udd6c\udd6d\udd6e\udd6f\udd70\udd71\udd72\udd73\udd74\udd75\udd76\udd77\udd78\udd79\udd7a\udd7b\udd7c\udd7d\udd7e\udd7f\udd80\udd81\udd82\udd83\udd84\udd85\udd86\udd87\udd88\udd89\udd8a\udd8b\udd8c\udd8d\udd8e\udd8f\udd90\udd91\udd92\udd93\udd94\udd95\udd96\udd97\udd98\udd99\udd9a\udd9b\udd9c\udd9d\udd9e\udd9f\udda0\udda1\udda2\udda3\udda4\udda5\udda6\udda7\udda8\udda9\uddaa\uddab\uddac\uddad\uddae\uddaf\uddb0\uddb1\uddb2\uddb3\uddb4\uddb5\uddb6\uddb7\uddb8\uddb9\uddba\uddbb\uddbc\uddbd\uddbe\uddbf\uddc0\uddc1\uddc2\uddc3\uddc4\uddc5\uddc6\uddc7\uddc8\uddc9\uddca\uddcb\uddcc\uddcd\uddce\uddcf\uddd0\uddd1\uddd2\uddd3\uddd4\uddd5\uddd6\uddd7\uddd8\uddd9\uddda\udddb\udddc\udddd\uddde\udddf\udde0\udde1\udde2\udde3\udde4\udde5\udde6\udde7\udde8\udde9\uddea\uddeb\uddec\udded\uddee\uddef\uddf0\uddf1\uddf2\uddf3\uddf4\uddf5\uddf6\uddf7\uddf8\uddf9\uddfa\uddfb\uddfc\uddfd\uddfe\uddff\ude00\ude01\ude02\ude03\ude04\ude05\ude06\ude07\ude08\ude09\ude0a\ude0b\ude0c\ude0d\ude0e\ude0f\ude10\ude11\ude12\ude13\ude14\ude15\ude16\ude17\ude18\ude19\ude1a\ude1b\ude1c\ude1d\ude1e\ude1f\ude20\ude21\ude22\ude23\ude24\ude25\ude26\ude27\ude28\ude29\ude2a\ude2b\ude2c\ude2d\ude2e\ude2f\ude30\ude31\ude32\ude33\ude34\ude35\ude36\ude37\ude38\ude39\ude3a\ude3b\ude3c\ude3d\ude3e\ude3f\ude40\ude41\ude42\ude43\ude44\ude45\ude46\ude47\ude48\ude49\ude4a\ude4b\ude4c\ude4d\ude4e\ude4f\ude50\ude51\ude52\ude53\ude54\ude55\ude56\ude57\ude58\ude59\ude5a\ude5b\ude5c\ude5d\ude5e\ude5f\ude60\ude61\ude62\ude63\ude64\ude65\ude66\ude67\ude68\ude69\ude6a\ude6b\ude6c\ude6d\ude6e\ude6f\ude70\ude71\ude72\ude73\ude74\ude75\ude76\ude77\ude78\ude79\ude7a\ude7b\ude7c\ude7d\ude7e\ude7f\ude80\ude81\ude82\ude83\ude84\ude85\ude86\ude87\ude88\ude89\ude8a\ude8b\ude8c\ude8d\ude8e\ude8f\ude90\ude91\ude92\ude93\ude94\ude95\ude96\ude97\ude98\ude99\ude9a\ude9b\ude9c\ude9d\ude9e\ude9f\udea0\udea1\udea2\udea3\udea4\udea5\udea6\udea7\udea8\udea9\udeaa\udeab\udeac\udead\udeae\udeaf\udeb0\udeb1\udeb2\udeb3\udeb4\udeb5\udeb6\udeb7\udeb8\udeb9\udeba\udebb\udebc\udebd\udebe\udebf\udec0\udec1\udec2\udec3\udec4\udec5\udec6\udec7\udec8\udec9\udeca\udecb\udecc\udecd\udece\udecf\uded0\uded1\uded2\uded3\uded4\uded5\uded6\uded7\uded8\uded9\udeda\udedb\udedc\udedd\udede\udedf\udee0\udee1\udee2\udee3\udee4\udee5\udee6\udee7\udee8\udee9\udeea\udeeb\udeec\udeed\udeee\udeef\udef0\udef1\udef2\udef3\udef4\udef5\udef6\udef7\udef8\udef9\udefa\udefb\udefc\udefd\udefe\udeff\udf00\udf01\udf02\udf03\udf04\udf05\udf06\udf07\udf08\udf09\udf0a\udf0b\udf0c\udf0d\udf0e\udf0f\udf10\udf11\udf12\udf13\udf14\udf15\udf16\udf17\udf18\udf19\udf1a\udf1b\udf1c\udf1d\udf1e\udf1f\udf20\udf21\udf22\udf23\udf24\udf25\udf26\udf27\udf28\udf29\udf2a\udf2b\udf2c\udf2d\udf2e\udf2f\udf30\udf31\udf32\udf33\udf34\udf35\udf36\udf37\udf38\udf39\udf3a\udf3b\udf3c\udf3d\udf3e\udf3f\udf40\udf41\udf42\udf43\udf44\udf45\udf46\udf47\udf48\udf49\udf4a\udf4b\udf4c\udf4d\udf4e\udf4f\udf50\udf51\udf52\udf53\udf54\udf55\udf56\udf57\udf58\udf59\udf5a\udf5b\udf5c\udf5d\udf5e\udf5f\udf60\udf61\udf62\udf63\udf64\udf65\udf66\udf67\udf68\udf69\udf6a\udf6b\udf6c\udf6d\udf6e\udf6f\udf70\udf71\udf72\udf73\udf74\udf75\udf76\udf77\udf78\udf79\udf7a\udf7b\udf7c\udf7d\udf7e\udf7f\udf80\udf81\udf82\udf83\udf84\udf85\udf86\udf87\udf88\udf89\udf8a\udf8b\udf8c\udf8d\udf8e\udf8f\udf90\udf91\udf92\udf93\udf94\udf95\udf96\udf97\udf98\udf99\udf9a\udf9b\udf9c\udf9d\udf9e\udf9f\udfa0\udfa1\udfa2\udfa3\udfa4\udfa5\udfa6\udfa7\udfa8\udfa9\udfaa\udfab\udfac\udfad\udfae\udfaf\udfb0\udfb1\udfb2\udfb3\udfb4\udfb5\udfb6\udfb7\udfb8\udfb9\udfba\udfbb\udfbc\udfbd\udfbe\udfbf\udfc0\udfc1\udfc2\udfc3\udfc4\udfc5\udfc6\udfc7\udfc8\udfc9\udfca\udfcb\udfcc\udfcd\udfce\udfcf\udfd0\udfd1\udfd2\udfd3\udfd4\udfd5\udfd6\udfd7\udfd8\udfd9\udfda\udfdb\udfdc\udfdd\udfde\udfdf\udfe0\udfe1\udfe2\udfe3\udfe4\udfe5\udfe6\udfe7\udfe8\udfe9\udfea\udfeb\udfec\udfed\udfee\udfef\udff0\udff1\udff2\udff3\udff4\udff5\udff6\udff7\udff8\udff9\udffa\udffb\udffc\udffd\udffe\udfff"

type HighSurrogateHex2 = "8" | "9" | "a" | "A" | "b" | "B"
type LowSurrogateHex2 = "c" | "C" | "d" | "D" | "e" | "E" | "f" | "F"

type shiftSurrogateHex<s extends string, secondDigit extends string> =
	s extends `${infer h1}${infer h2}${infer h3}${infer h4}${infer rest}` ?
		h1 extends "d" | "D" ?
			h2 extends secondDigit ?
				h3 extends HexDigit ?
					h4 extends HexDigit ?
						rest
					:	null
				:	null
			:	null
		:	null
	:	null

// in ES2024 `[^...]`, every alternative of `\q{...}` must be a single code point
type shiftQAtom<s extends string> =
	s extends `${Backslash}${infer after}` ?
		after extends `u{${string}}${infer rest}` ? rest
		: after extends `u${infer h}` ?
			shiftSurrogateHex<h, HighSurrogateHex2> extends (
				infer afterHigh extends string
			) ?
				afterHigh extends `${Backslash}u${infer lowH}` ?
					shiftSurrogateHex<lowH, LowSurrogateHex2> extends (
						infer afterPair extends string
					) ?
						afterPair
					:	afterHigh
				:	afterHigh
			: shiftFourHexDigits<h> extends infer rest extends string ? rest
			: never
		: after extends `x${infer h}` ?
			shiftTwoHexDigits<h> extends infer rest extends string ?
				rest
			:	never
		: after extends `c${Scanner.shift<string, infer rest>}` ? rest
		: after extends Scanner.shift<string, infer rest> ? rest
		: never
	: s extends Scanner.shift<infer first, infer rest> ?
		rest extends "" ? ""
		: rest extends Scanner.shift<infer second, infer afterPair> ?
			HighSurrogates extends `${string}${first}${string}` ?
				LowSurrogates extends `${string}${second}${string}` ?
					afterPair
				:	rest
			:	rest
		:	rest
	:	never

type isSingleCharQAlt<alt extends string> =
	alt extends "" ? false
	: shiftQAtom<alt> extends "" ? true
	: false

// whether a \q{...} body has an alternative that isn't one code point. An
// escaped | like \q{\|} is a character, not a separator
type classStringMayContainStrings<
	body extends string,
	alt extends string = ""
> =
	body extends `${Backslash}u{${infer hex}}${infer rest}` ?
		classStringMayContainStrings<rest, `${alt}${Backslash}u{${hex}}`>
	: body extends `${Backslash}${infer escaped}${infer rest}` ?
		classStringMayContainStrings<rest, `${alt}${Backslash}${escaped}`>
	: body extends `|${infer rest}` ?
		isSingleCharQAlt<alt> extends true ?
			classStringMayContainStrings<rest>
		:	true
	: body extends `${infer char}${infer rest}` ?
		classStringMayContainStrings<rest, `${alt}${char}`>
	: isSingleCharQAlt<alt> extends true ? false
	: true

// ES2024 MayContainStrings for the contents of a v-flag class, which [^...]
// forbids: a union may if any operand may, A--B only if A may, and A&&B only
// if every operand may. A nested [^...] never may (its own check covers it)
type classMayContainStrings<
	body extends string,
	op extends "" | "--" | "&&" = "",
	first extends boolean | null = null,
	some extends boolean = false,
	every extends boolean = true
> =
	body extends "" ?
		op extends "--" ? first & boolean
		: op extends "&&" ? every
		: some
	: body extends `--${infer rest}` ?
		classMayContainStrings<rest, "--", first, some, every>
	: body extends `&&${infer rest}` ?
		classMayContainStrings<rest, "&&", first, some, every>
	: shiftOperandMayContainStrings<body> extends (
		[infer strings extends boolean, infer rest extends string]
	) ?
		classMayContainStrings<
			rest,
			op,
			first extends null ? strings : first,
			some extends true ? true : strings,
			every extends false ? false : strings
		>
	:	false

type shiftOperandMayContainStrings<body extends string> =
	body extends `${Backslash}q{${infer qBody}` ?
		shiftClassStringBody<qBody> extends (
			[infer content extends string, infer rest extends string]
		) ?
			[classStringMayContainStrings<content>, rest]
		:	[false, ""]
	: body extends `${Backslash}p{${infer prop}}${infer rest}` ?
		[prop extends UnicodeStringProperty ? true : false, rest]
	: body extends `${Backslash}${Scanner.shift<string, infer rest>}` ?
		[false, rest]
	: body extends `[${infer afterOpen}` ?
		shiftUnicodeSetBody<afterOpen> extends (
			UnicodeSetScanResult<infer inner, infer rest, boolean>
		) ?
			[inner extends `^${string}` ? false : classMayContainStrings<inner>, rest]
		:	[false, ""]
	: body extends Scanner.shift<string, infer rest> ? [false, rest]
	: [false, ""]

type parseChar<unscanned extends string, mode extends CharsetMode> =
	unscanned extends Scanner.shift<infer lookahead, infer next> ?
		lookahead extends Backslash ?
			next extends Scanner.shift<infer escaped, infer postEscaped> ?
				parseEscapedSetSequence<escaped, postEscaped, mode>
			:	never
		: mode extends "v" ?
			lookahead extends "[" ?
				shiftUnicodeSetBody<next> extends (
					UnicodeSetScanResult<infer inner, infer afterNested, boolean>
				) ?
					validateNestedUnicodeSet<inner> extends infer e extends ErrorMessage ?
						[e, ""]
					:	[ClassShorthand<string>, afterNested]
				:	[ErrorMessage<writeUnclosedGroupMessage<"]">>, ""]
			: lookahead extends ClassSetForbiddenUnescaped ?
				[ErrorMessage<invalidClassSetOperationMessage>, ""]
			: lookahead extends "&" ?
				next extends `&${infer afterAmp}` ?
					afterAmp extends `&${string}` ?
						[ErrorMessage<invalidClassSetOperationMessage>, ""]
					:	[UnicodeAndOpMarker, afterAmp]
				:	[lookahead, next]
			: lookahead extends ClassSetReservedDoublePunctuatorChar ?
				next extends `${lookahead}${string}` ?
					[ErrorMessage<invalidClassSetOperationMessage>, ""]
				:	[lookahead, next]
			:	[lookahead extends "-" ? UnescapedDashMarker : lookahead, next]
		:	[lookahead extends "-" ? UnescapedDashMarker : lookahead, next]
	:	// return null if called on an empty string
		null

type parseEscapedSetSequence<
	escaped extends string,
	postEscaped extends string,
	mode extends CharsetMode
> =
	escaped extends UnicodePropertyChar ?
		mode extends UnicodeFlag ?
			postEscaped extends `{${infer prop}}${infer afterProp}` ?
				validateUnicodeProperty<
					escaped,
					prop,
					mode extends "v" ? true : false
				> extends infer msg extends string ?
					[ErrorMessage<msg>, ""]
				:	[ClassShorthand<string>, afterProp]
			:	[ErrorMessage<writeInvalidUnicodePropertyMessage<escaped>>, ""]
		:	[escaped, postEscaped]
	: escaped extends "q" ?
		mode extends "v" ?
			postEscaped extends `{${infer qBody}` ?
				shiftClassStringBody<qBody> extends (
					[string, infer afterQ extends string]
				) ?
					[ClassShorthand<string>, afterQ]
				:	[ErrorMessage<invalidClassStringDisjunctionMessage>, ""]
			:	[ErrorMessage<invalidClassStringDisjunctionMessage>, ""]
		: mode extends "u" ? [ErrorMessage<writeUnnecessaryEscapeMessage<"q">>, ""]
		: ["q", postEscaped]
	: escaped extends "x" ?
		shiftTwoHexDigits<postEscaped> extends infer afterHex extends string ?
			[string, afterHex]
		: mode extends UnicodeFlag ? [ErrorMessage<invalidHexEscapeMessage>, ""]
		: ["x", postEscaped]
	: escaped extends "u" ?
		mode extends UnicodeFlag ?
			postEscaped extends `{${infer hex}}${infer afterBraced}` ?
				isHexDigits<hex> extends true ?
					[string, afterBraced]
				:	[ErrorMessage<invalidUnicodeEscapeMessage>, ""]
			: shiftFourHexDigits<postEscaped> extends infer afterU4 extends string ?
				[string, afterU4]
			:	[ErrorMessage<invalidUnicodeEscapeMessage>, ""]
		: shiftFourHexDigits<postEscaped> extends infer afterU4 extends string ?
			[string, afterU4]
		:	["u", postEscaped]
	: escaped extends "c" ?
		mode extends UnicodeFlag ?
			postEscaped extends Scanner.shift<infer ctrl, infer afterCtrl> ?
				ctrl extends AsciiLetter ?
					[string, afterCtrl]
				:	[ErrorMessage<invalidControlEscapeMessage>, ""]
			:	[ErrorMessage<invalidControlEscapeMessage>, ""]
		: postEscaped extends Scanner.shift<infer ctrl, infer afterCtrl> ?
			ctrl extends AsciiLetter | StringDigit | "_" ?
				[string, afterCtrl]
			:	["c", postEscaped]
		:	["c", postEscaped]
	: escaped extends "0" ?
		mode extends UnicodeFlag ?
			postEscaped extends `${StringDigit}${string}` ?
				[ErrorMessage<invalidDecimalEscapeMessage>, ""]
			:	["\0", postEscaped]
		: postEscaped extends `${OctalDigit}${string}` ?
			[string, consumeOctal0To3<postEscaped>]
		:	["\0", postEscaped]
	: escaped extends NonZeroDigit ?
		mode extends UnicodeFlag ?
			[ErrorMessage<writeUnnecessaryEscapeMessage<escaped>>, ""]
		: escaped extends OctalDigit ?
			[
				string,
				escaped extends LowOctalStart ? consumeOctal0To3<postEscaped>
				:	consumeOctal4To7<postEscaped>
			]
		:	[escaped, postEscaped]
	: escaped extends "d" ? [ClassShorthand<`${number}`>, postEscaped]
	: escaped extends "s" | RegexClassChar ? [ClassShorthand<string>, postEscaped]
	: // in a set, \b is a backspace and an escape that's unnecessary elsewhere
	// matches its character, unless the u or v flag makes it a SyntaxError
	escaped extends "b" ? ["\b", postEscaped]
	: escaped extends keyof EscapedControlChars ?
		[EscapedControlChars[escaped], postEscaped]
	: mode extends "v" ?
		escaped extends Control | "/" | "-" | ClassSetReservedPunctuator ?
			[escaped, postEscaped]
		:	[ErrorMessage<writeUnnecessaryEscapeMessage<escaped>>, ""]
	: mode extends "u" ?
		escaped extends Control | "/" | "-" ?
			[escaped, postEscaped]
		:	[ErrorMessage<writeUnnecessaryEscapeMessage<escaped>>, ""]
	:	[escaped, postEscaped]

type EscapedControlChars = {
	n: "\n"
	t: "\t"
	r: "\r"
	f: "\f"
	v: "\v"
}

export const emptyCharacterSetMessage =
	"Empty character set [] is unsatisfiable"

export type emptyCharacterSetMessage = typeof emptyCharacterSetMessage

export const invalidClassRangeMessage =
	"Character class escape cannot be used as a range endpoint with the 'u' or 'v' flag"

export type invalidClassRangeMessage = typeof invalidClassRangeMessage

export const invalidDecimalEscapeMessage =
	"Decimal escapes other than '\\0' are not allowed with the 'u' or 'v' flag"

export type invalidDecimalEscapeMessage =
	"Decimal escapes other than '\0' are not allowed with the 'u' or 'v' flag"

export const invalidHexEscapeMessage =
	"Invalid hexadecimal escape in character class"

export type invalidHexEscapeMessage = typeof invalidHexEscapeMessage

export const invalidUnicodeEscapeMessage =
	"Invalid Unicode escape in character class"

export type invalidUnicodeEscapeMessage = typeof invalidUnicodeEscapeMessage

export const invalidControlEscapeMessage =
	"Invalid control escape in character class"

export type invalidControlEscapeMessage = typeof invalidControlEscapeMessage

export const invalidClassDashMessage =
	"Unescaped '-' cannot appear outside a range in character class with the 'v' flag"

export type invalidClassDashMessage = typeof invalidClassDashMessage

export const negatedClassStringsMessage =
	"A negated character class can't contain strings with the 'v' flag"

export type negatedClassStringsMessage = typeof negatedClassStringsMessage

export const invalidClassSetOperationMessage =
	"Invalid set operation in character class with the 'v' flag"

export type invalidClassSetOperationMessage =
	typeof invalidClassSetOperationMessage

export const invalidClassStringDisjunctionMessage =
	"\\\\q must be followed by {...} in character class with the 'v' flag"

export type invalidClassStringDisjunctionMessage =
	"\\q must be followed by {...} in character class with the 'v' flag"

export const loneClosingBracketMessage =
	"Lone character class bracket: escape ']' with '\\\\]' to match literally with the 'u' or 'v' flag"

export type loneClosingBracketMessage =
	"Lone character class bracket: escape ']' with '\\]' to match literally with the 'u' or 'v' flag"

export const writeOutOfOrderRangeMessage = <
	start extends string,
	end extends string
>(
	start: start,
	end: end
): writeOutOfOrderRangeMessage<start, end> =>
	`Range '${start}-${end}' is out of order in character class`

export type writeOutOfOrderRangeMessage<
	start extends string,
	end extends string
> = `Range '${start}-${end}' is out of order in character class`
