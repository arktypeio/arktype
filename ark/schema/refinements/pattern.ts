import {
	emailMatcher,
	ipv4Matcher,
	ipv6Matcher,
	isEmail,
	isIpv4,
	isIpv4Compact,
	isIpv6,
	isIpv6Compact,
	isIso8601,
	isIso8601Compact,
	isIso8601Date,
	isNumericString,
	iso8601DateMatcher,
	iso8601Matcher,
	isUuid,
	isUuidCompact,
	isWellFormedInteger,
	numericStringMatcher,
	throwParseError,
	uuidMatcher,
	wellFormedIntegerMatcher
} from "@ark/util"
import { InternalPrimitiveConstraint } from "../constraint.ts"
import type { BaseRoot } from "../roots/root.ts"
import type { NodeCompiler } from "../shared/compile.ts"
import type {
	BaseErrorContext,
	BaseNodeInput,
	declareNode
} from "../shared/declare.ts"
import {
	implementNode,
	type nodeImplementationOf
} from "../shared/implement.ts"
import { $ark } from "../shared/registry.ts"
import { matchesRepeated } from "../shared/traversal.ts"

export declare namespace Pattern {
	export interface ExpandedSchema extends BaseNodeInput {
		readonly rule: string
		readonly flags?: string
	}

	export interface Inner {
		readonly rule: string
		readonly flags?: string
	}

	export type Schema = ExpandedSchema | string | RegExp

	export interface ErrorContext extends BaseErrorContext<"pattern">, Inner {}

	export interface Declaration extends declareNode<{
		kind: "pattern"
		inner: Inner
		stacks: true
		prerequisite: string
		errorCtx: ErrorContext
	}> {}

	export type Node = PatternNode
}

const implementation: nodeImplementationOf<Pattern.Declaration> =
	implementNode<Pattern.Declaration>({
		kind: "pattern",
		bareKey: "rule",
		keys: {
			rule: {},
			flags: {}
		},
		coversNoun: true,
		coversExpr: true,
		ownErr: true,
		stacks: true,
		defaults: {
			description: node => `matched by ${node.rule}`
		}
	})

// a function testing the strings a RegExp matches, by its expression
const testsByExpression: { [expression: string]: (s: string) => boolean } = {
	[`${emailMatcher}`]: isEmail,
	[`${numericStringMatcher}`]: isNumericString,
	[`${wellFormedIntegerMatcher}`]: isWellFormedInteger,
	[`${uuidMatcher}`]: isUuid,
	[`${ipv4Matcher}`]: isIpv4,
	[`${ipv6Matcher}`]: isIpv6,
	[`${iso8601Matcher}`]: isIso8601,
	[`${iso8601DateMatcher}`]: isIso8601Date
}

// patterns a size build tests by a function: smaller than their RE2-safe
// RegExp or faster within budget (isIpv4Compact ~270 B beats ipv4Matcher on both
// valid and invalid; isUuidCompact saves ~100 B via /i; isIpv6Compact saves ~15 B
// over ipv6Matcher while cutting invalid cost ~7x)
const shortestTestsByExpression: {
	[expression: string]: (s: string) => boolean
} = {
	[`${iso8601Matcher}`]: isIso8601Compact,
	[`${uuidMatcher}`]: isUuidCompact,
	[`${ipv4Matcher}`]: isIpv4Compact,
	[`${ipv6Matcher}`]: isIpv6Compact
}

export const hasFastPatternTest = (
	rule: string,
	flags: string | undefined
): boolean => {
	const expression = `${regexOf(rule, flags)}`
	return (
		expression in testsByExpression || expression in shortestTestsByExpression
	)
}

// a whole string of one atom repeated without bound, e.g. /^[ab]+$/
const repeatedAtom =
	/^\^(?:\[(?:[^\\\]]|\\.)*]|\\[DSWdsw]|\\[^\dA-Za-z]|[^$()*+?[\\\]^{|}])(?:[*+]|{\d+,})\$$/

// m changes what ^ and $ match, v what a class holds, g or y where matching starts
const isRepeatedAtom = (rule: string, flags: string | undefined) =>
	(flags === undefined || /^[disu]*$/.test(flags)) && repeatedAtom.test(rule)

// a string definition's literal escapes only /, so the source is written as is
// but for / and line terminators
const escapesInRegexLiteral: Record<string, string> = {
	"/": "\\/",
	"\n": "\\n",
	"\r": "\\r",
	"\u2028": "\\u2028",
	"\u2029": "\\u2029"
}

// a class or its escape counted exactly, read from the left so that neither an
// escaped [ nor what a class holds starts one. Under v a class can nest, but a {
// in one is an error, so what ends a class and precedes a count ends the outermost
const countedAtom =
	/(\\[DSWdsw]|\[(?:\\[\S\s]|[^\\\]])*])(?:{(\d+)}(?!\?))?|\\[\S\s]/g

// V8 unrolls a count up to 3
const minWrittenOut = 4
const maxWrittenOutLength = 1024

// the same language, for what V8 tests fastest: past 3 it loops a counted class
// through a register, where written out one bounds check covers the run. The
// choices and captures are the same, so it backtracks as its source does
const writtenOut = (instance: RegExp): RegExp => {
	const { source, flags } = instance
	if (!source.includes("{")) return instance
	const written = source.replace(
		countedAtom,
		(token, atom: string | undefined, count: string | undefined) =>
			(
				count &&
				+count >= minWrittenOut &&
				+count * atom!.length <= maxWrittenOutLength
			) ?
				atom!.repeat(+count)
			:	token
	)
	return written === source || written.length > maxWrittenOutLength ?
			instance
		:	new RegExp(written, flags)
}

// a RegExp's own SyntaxError, as a ParseError like one in a regex literal's
const regexOf = (rule: string, flags: string | undefined): RegExp => {
	try {
		return new RegExp(rule, flags)
	} catch (e) {
		return throwParseError(String(e))
	}
}

const writeRegexLiteral = (rule: string, flags = ""): string =>
	`/${rule.replace(/\\.|[\n\r/\u2028\u2029]/g, token => escapesInRegexLiteral[token] ?? token)}/${flags}`

type CharTest = (expr: string) => string

// compiles anchored fixed-length ASCII patterns (e.g. /^[A-Z]{3}-\d{4}$/,
// /^\d{4}-\d{2}-\d{2}$/, /^#[0-9a-f]{6}$/) to inline charCodeAt checks,
// avoiding JS->Irregexp call overhead in speed builds
const fixedAsciiCond = (
	rule: string,
	flags: string | undefined,
	data: string
): string | undefined => {
	if (flags || !rule.startsWith("^") || !rule.endsWith("$")) return
	const body = rule.slice(1, -1)
	if (!body.length) return
	const tests: CharTest[] = []
	let i = 0
	const len = body.length
	while (i < len) {
		let test: CharTest
		const ch = body[i]
		if (ch === "\\") {
			if (++i >= len) return
			const esc = body[i++]
			if (esc === "d") test = e => `(${e} - 48) >>> 0 < 10`
			else if ("-._/:\\+ ".includes(esc)) {
				const code = esc.charCodeAt(0)
				test = e => `${e} === ${code}`
			} else return
		} else if (ch === "[") {
			const end = body.indexOf("]", i + 1)
			if (end === -1 || end === i + 1 || body[i + 1] === "^") return
			const cls = body.slice(i + 1, end)
			i = end + 1
			const parts: ((e: string) => string)[] = []
			let j = 0
			while (j < cls.length) {
				if (cls[j] === "\\") {
					if (++j >= cls.length) return
					const esc = cls[j++]
					if (esc === "d") parts.push(e => `(${e} - 48) >>> 0 < 10`)
					else if ("-._/:\\".includes(esc)) {
						const code = esc.charCodeAt(0)
						parts.push(e => `${e} === ${code}`)
					} else return
					continue
				}
				const c1 = cls.charCodeAt(j)
				if (c1 >= 128) return
				if (j + 2 < cls.length && cls[j + 1] === "-" && cls[j + 2] !== "\\") {
					const c2 = cls.charCodeAt(j + 2)
					if (c2 >= 128 || c2 < c1) return
					const span = c2 - c1 + 1
					parts.push(e => `(${e} - ${c1}) >>> 0 < ${span}`)
					j += 3
				} else {
					parts.push(e => `${e} === ${c1}`)
					j++
				}
			}
			if (!parts.length || parts.length > 3) return
			test =
				parts.length === 1 ?
					parts[0]
				:	e => `(${parts.map(p => p(e)).join(" || ")})`
		} else if ("^$.*+?(){}|".includes(ch)) return
		else {
			const code = ch.charCodeAt(0)
			if (code >= 128) return
			i++
			test = e => `${e} === ${code}`
		}
		let count = 1
		if (i < len && body[i] === "{") {
			const close = body.indexOf("}", i + 1)
			if (close === -1) return
			const raw = body.slice(i + 1, close)
			if (!/^\d+$/.test(raw)) return
			count = +raw
			if (count < 1 || count > 16) return
			i = close + 1
		}
		if (i < len && "*+?".includes(body[i])) return
		if (tests.length + count > 16) return
		for (let k = 0; k < count; k++) tests.push(test)
	}
	if (!tests.length) return
	const checks = tests.map((t, idx) => t(`${data}.charCodeAt(${idx})`))
	return `(${data}.length === ${tests.length} && ${checks.join(" && ")})`
}

export class PatternNode extends InternalPrimitiveConstraint<Pattern.Declaration> {
	constructor(
		...args: ConstructorParameters<typeof InternalPrimitiveConstraint>
	) {
		super(...args)
		if (fixedAsciiCond(this.rule, this.flags, "_") === undefined)
			this.costly = true
	}

	readonly instance: RegExp = regexOf(this.rule, this.flags)
	// what a speed build and arktype test
	readonly tested: RegExp = writtenOut(this.instance)
	// what a size build tests: written out where that adds little, as V8
	// tests it faster (parse constraints 29.6 -> 25.6ns for \d{4} written out)
	readonly smallTested: RegExp =
		this.tested.source.length <= this.instance.source.length + 16 ?
			this.tested
		:	this.instance
	readonly expression: string = writeRegexLiteral(this.rule, this.flags)
	readonly test: ((s: string) => boolean) | undefined =
		testsByExpression[`${this.instance}`]
	readonly shortestTest: ((s: string) => boolean) | undefined =
		shortestTestsByExpression[`${this.instance}`]
	readonly isRepeated: boolean = isRepeatedAtom(this.rule, this.flags)
	// g and y make test start from lastIndex, which it also advances
	private readonly resetsLastIndex =
		this.instance.global || this.instance.sticky

	tAllows: (string: string) => boolean =
		this.test ??
		(this.isRepeated ? string => matchesRepeated(this.tested, string)
		: this.resetsLastIndex ?
			string => {
				this.tested.lastIndex = 0
				return this.tested.test(string)
			}
		:	this.tested.test.bind(this.tested))

	// a ref, so a pattern the engine rejects fails only its definition
	jsCond(js: NodeCompiler, data: string): string {
		const test = js.shortest ? this.shortestTest : this.test
		if (test) return `${js.ref(test)}(${data})`
		if (!js.shortest) {
			const fixed = fixedAsciiCond(this.rule, this.flags, data)
			if (fixed) return fixed
		}
		const instance = js.ref(js.shortest ? this.smallTested : this.tested)
		if (this.isRepeated)
			return `${js.ref(matchesRepeated)}(${instance}, ${data})`
		return this.resetsLastIndex ?
				`(${instance}.lastIndex = 0, ${instance}.test(${data}))`
			:	`${instance}.test(${data})`
	}

	readonly implied: BaseRoot = $ark.kw.string.internal
}

export const Pattern = {
	impl: implementation,
	Node: PatternNode
}
