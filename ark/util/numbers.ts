import { throwError, throwParseError } from "./errors.ts"

export type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9

export type NumberLiteral<n extends number = number> = `${n}`

/** a number written as its TypeScript name, which has no literal type */
export type NonFiniteNumberLiteral = keyof typeof nonFiniteNumbers

export const nonFiniteNumbers = {
	NaN,
	Infinity,
	"-Infinity": -Infinity
}

export type BigintLiteral<n extends bigint = bigint> = `${n}n`

export type IntegerLiteral<n extends bigint = bigint> = `${n}`

export type NonNegativeIntegerLiteral<n extends bigint = bigint> =
	| `${Digit}`
	| (`${Exclude<Digit, 0>}${string}` & `${n}`)

/*
 * The goal of the number literal and bigint literal regular expressions is to:
 *
 *   1. Ensure definitions form a bijection with the values they represent.
 *   2. Attempt to mirror TypeScript's own format for stringification of numeric
 *      values such that the regex should match a given definition if any only if
 *      a precise literal type will be inferred (in TS4.8+).
 */

/**
 *  Matches a well-formatted numeric expression according to the following rules:
 *    1. Must include an integer portion (i.e. '.321' must be written as '0.321')
 *    2. The first digit of the value must not be 0, unless the entire integer portion is 0
 *    3. If the value includes a decimal, its last digit may not be 0
 *    4. The value may not be "-0"
 */
export const wellFormedNumberMatcher: RegExp =
	/^(?:(?!^-0\.?0*$)(?:-?(?:(?:0|[1-9]\d*)(?:\.\d*[1-9])?)))$/

export const isWellFormedNumber: RegExp["test"] = s =>
	wellFormedNumberMatcher.test(s)

/**
 * Similar to wellFormedNumber but more permissive in the following ways:
 *
 *  - Allows numbers without an integer portion like ".5" (well-formed equivalent is "0.5")
 *  - Allows decimals with trailing zeroes like "0.10" (well-formed equivalent is "0.1")
 *  - Allows an exponent like "5.7e-10", as Number() does
 */
export const numericStringMatcher: RegExp =
	// "-0" is excluded by requiring a nonzero digit after "-", not a lookahead,
	// since it's a JSON Schema pattern, which RE2 (e.g. LLM structured outputs)
	// can't read with one
	/^(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+|-(?:[1-9]\d*(?:\.\d+)?|0?\.\d*[1-9]\d*))(?:[Ee][+-]?\d+)?$/

export const isDigitCode = (code: number): boolean => code >= 48 && code <= 57

// numericStringMatcher's language past a leading non-negative integer
const isNumericTail = (s: string, i: number, code: number): boolean => {
	const isNegative = i === 0 && code === 45
	let isZero = true
	if (isNegative) {
		code = s.charCodeAt(++i)
		if (code === 48) code = s.charCodeAt(++i)
		else if (code > 48 && code <= 57) {
			isZero = false
			do code = s.charCodeAt(++i)
			while (isDigitCode(code))
		} else if (code !== 46) return false
	}
	if (code === 46) {
		code = s.charCodeAt(++i)
		if (!isDigitCode(code)) return false
		do {
			if (code !== 48) isZero = false
			code = s.charCodeAt(++i)
		} while (isDigitCode(code))
	}
	if (code === 69 || code === 101) {
		code = s.charCodeAt(++i)
		if (code === 43 || code === 45) code = s.charCodeAt(++i)
		if (!isDigitCode(code)) return false
		do code = s.charCodeAt(++i)
		while (isDigitCode(code))
	}
	return i === s.length && !(isNegative && isZero)
}

// numericStringMatcher's language, read without the RegExp; small fast path for
// non-negative integers so TurboFan inlines it into loops
export const isNumericString = (s: string): boolean => {
	const len = s.length
	const code = s.charCodeAt(0)
	if (len === 1) return (code - 48) >>> 0 < 10
	if (code > 48 && code <= 57) {
		for (let i = 1; i < len; i++) {
			const c = s.charCodeAt(i)
			if ((c - 48) >>> 0 > 9) return isNumericTail(s, i, c)
		}
		return true
	}
	if (code === 48) return isNumericTail(s, 1, s.charCodeAt(1))
	return (code === 45 || code === 46) && isNumericTail(s, 0, code)
}

const numericPow10 = [
	1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14
]

const parseNumericFallback = (v: string): number => {
	if (!isNumericString(v)) return NaN
	const parsed = Number(v)
	return Number.isFinite(parsed) ? parsed : NaN
}

const parseSimpleDecimal = (
	v: string,
	len: number,
	neg: number,
	intPart: number,
	dotIdx: number
): number => {
	if (v.charCodeAt(dotIdx) !== 46) return parseNumericFallback(v)
	const fracStart = dotIdx + 1
	const fracLen = len - fracStart
	if (fracLen === 0 || fracLen > 14 || dotIdx - neg + fracLen > 15)
		return parseNumericFallback(v)
	let num = intPart
	for (let i = fracStart; i < len; i++) {
		const d = v.charCodeAt(i) - 48
		if (d >>> 0 > 9) return parseNumericFallback(v)
		num = num * 10 + d
	}
	if (neg && num === 0) return NaN
	const val = num / numericPow10[fracLen]
	return neg ? -val : val
}

const parseNumericSlow = (v: string): number => {
	const len = v.length
	const c0 = v.charCodeAt(0)
	if (c0 > 48 && c0 <= 57 && len <= 15) {
		let n = c0 - 48
		for (let i = 1; i < len; i++) {
			const c = v.charCodeAt(i)
			if (c === 46) return parseSimpleDecimal(v, len, 0, n, i)
			const d = c - 48
			if (d >>> 0 > 9) return parseNumericFallback(v)
			n = n * 10 + d
		}
		return n
	}
	if (c0 === 45 && len >= 2 && len <= 16) {
		const d1 = v.charCodeAt(1) - 48
		if (d1 >= 1 && d1 <= 9) {
			let n = d1
			for (let i = 2; i < len; i++) {
				const c = v.charCodeAt(i)
				if (c === 46) return parseSimpleDecimal(v, len, 1, n, i)
				const d = c - 48
				if (d >>> 0 > 9) return parseNumericFallback(v)
				n = n * 10 + d
			}
			return -n
		}
		if (len >= 4 && v.charCodeAt(1) === 48 && v.charCodeAt(2) === 46)
			return parseSimpleDecimal(v, len, 1, 0, 2)
		if (len >= 3 && v.charCodeAt(1) === 46)
			return parseSimpleDecimal(v, len, 1, 0, 1)
	}
	if (len <= 15) {
		if (c0 === 48 && len >= 3 && v.charCodeAt(1) === 46)
			return parseSimpleDecimal(v, len, 0, 0, 1)
		if (c0 === 46 && len >= 2) return parseSimpleDecimal(v, len, 0, 0, 0)
	}
	return parseNumericFallback(v)
}

const parseNumericSlowOrUndef = (v: string): number | undefined => {
	const r = parseNumericSlow(v)
	return r === r ? r : undefined
}

// Smi-preserving variant of tryParseNumeric: returns undefined instead of NaN on
// failure so V8 keeps small integer results as tagged Smis without Float64 boxing
export const tryParseNumericOrUndef = (v: unknown): number | undefined => {
	if (typeof v !== "string") return undefined
	const len = v.length
	if (len === 0) return undefined
	const c0 = v.charCodeAt(0) - 48
	if (len === 1) return c0 >>> 0 < 10 ? c0 : undefined
	if ((c0 - 1) >>> 0 < 9 && len <= 15) {
		const d1 = v.charCodeAt(1) - 48
		if (d1 >>> 0 > 9) return parseNumericSlowOrUndef(v)
		let n = c0 * 10 + d1
		if (len === 2) return n
		for (let i = 2; i < len; i++) {
			const d = v.charCodeAt(i) - 48
			if (d >>> 0 > 9) return parseNumericSlowOrUndef(v)
			n = n * 10 + d
		}
		return n
	}
	return parseNumericSlowOrUndef(v)
}

// single-pass validate + parse for string.numeric.parse; returns finite number or NaN
export const tryParseNumeric = (v: unknown): number => {
	if (typeof v !== "string") return NaN
	const len = v.length
	if (len === 0) return NaN
	const code = v.charCodeAt(0)
	if (len === 1) {
		const d = code - 48
		return d >>> 0 < 10 ? d : NaN
	}
	if ((code - 49) >>> 0 < 9 && len <= 15) {
		let n = code - 48
		const d1 = v.charCodeAt(1) - 48
		if (d1 >>> 0 > 9) return parseNumericSlow(v)
		n = n * 10 + d1
		if (len === 2) return n
		const d2 = v.charCodeAt(2) - 48
		if (d2 >>> 0 > 9) return parseNumericSlow(v)
		n = n * 10 + d2
		if (len === 3) return n
		const d3 = v.charCodeAt(3) - 48
		if (d3 >>> 0 > 9) return parseNumericSlow(v)
		n = n * 10 + d3
		if (len === 4) return n
		for (let i = 4; i < len; i++) {
			const d = v.charCodeAt(i) - 48
			if (d >>> 0 > 9) return parseNumericSlow(v)
			n = n * 10 + d
		}
		return n
	}
	return parseNumericSlow(v)
}

export const numberLikeMatcher = /^-?\d*\.?\d*$/
const isNumberLike = (s: string) => s.length !== 0 && numberLikeMatcher.test(s)

/**
 *  Matches a well-formatted integer according to the following rules:
 *    1. must begin with an integer, the first digit of which cannot be 0 unless the entire value is 0
 *    2. The value may not be "-0"
 */
export const wellFormedIntegerMatcher: RegExp =
	// "-0" is excluded without a lookahead, as numericStringMatcher's is
	/^(?:0|-?[1-9]\d*)$/

// wellFormedIntegerMatcher's language, read without the RegExp
export const isWellFormedInteger = (s: string): boolean => {
	const length = s.length
	let i = s.charCodeAt(0) === 45 ? 1 : 0
	const code = s.charCodeAt(i)
	// 0 is the one integer starting with 0, and "-0" is excluded
	if (code === 48) return length === 1
	if (!(code > 48 && code <= 57)) return false
	while (++i < length) if (!isDigitCode(s.charCodeAt(i))) return false
	return true
}

export const integerLikeMatcher = /^-?\d+$/
const isIntegerLike = (s: string) => integerLikeMatcher.test(s)

type NumericLiteralKind = "number" | "bigint" | "integer"

const numericLiteralDescriptions = {
	number: "a number",
	bigint: "a bigint",
	integer: "an integer"
} as const

type numericLiteralDescriptions = typeof numericLiteralDescriptions

export type writeMalformedNumericLiteralMessage<
	def extends string,
	kind extends NumericLiteralKind
> = `'${def}' was parsed as ${numericLiteralDescriptions[kind]} but could not be narrowed to a literal value. Avoid unnecessary leading or trailing zeros and other abnormal notation`

export const writeMalformedNumericLiteralMessage = <
	def extends string,
	kind extends NumericLiteralKind
>(
	def: def,
	kind: kind
): writeMalformedNumericLiteralMessage<def, kind> =>
	`'${def}' was parsed as ${numericLiteralDescriptions[kind]} but could not be narrowed to a literal value. Avoid unnecessary leading or trailing zeros and other abnormal notation`

type ValidationKind = "number" | "integer"

const parseKind = (def: string, kind: ValidationKind) =>
	kind === "number" ? Number(def) : Number.parseInt(def)

const isKindLike = (def: string, kind: ValidationKind) =>
	kind === "number" ? isNumberLike(def) : isIntegerLike(def)

export const tryParseNumber = <errorOnFail extends boolean | string>(
	token: string,
	options?: NumericParseOptions<errorOnFail>
): errorOnFail extends true | string ? number : number | undefined =>
	parseNumeric(token, "number", options)

// TypeScript reads a number from any token JS does, like 1e3 or 0x10, so each
// is malformed unless it's written as the number prints, which also rejects
// digits past what a number can hold, like 9007199254740993
export const tryParseWellFormedNumber: typeof tryParseNumber = (
	token,
	options
) => {
	const value = Number(token)
	if (token === "" || !Number.isFinite(value))
		return parseNumeric(token, "number", options)
	return printDecimal(value) === token ? value : (
			throwParseError(writeMalformedNumericLiteralMessage(token, "number"))
		)
}

export type tryParseNumber<token extends string, messageOnFail extends string> =
	token extends `${infer n extends number}` ?
		number extends n ?
			writeMalformedNumericLiteralMessage<token, "number">
		:	n
	:	messageOnFail

export type parseNumber<token extends string> =
	token extends `${infer n extends number}` ? n : never

export const tryParseInteger = <errorOnFail extends boolean | string>(
	token: string,
	options?: NumericParseOptions<errorOnFail>
): errorOnFail extends true | string ? number : number | undefined =>
	parseNumeric(token, "integer", options)

// We use bigint to check if the string matches an integer, but here we
// convert it to a plain number by exploiting the fact that TS stringifies
// numbers and bigints the same way.
export type tryParseInteger<
	token extends string,
	messageOnFail extends string
> =
	token extends `${infer b extends bigint}` ?
		bigint extends b ? writeMalformedNumericLiteralMessage<token, "integer">
		: token extends `${infer n extends number}` ? n
		: never
	:	messageOnFail

export type parseInteger<token extends string> =
	token extends `${bigint}` ?
		token extends `${infer n extends number}` ?
			n
		:	never
	:	never

export type parseNonNegativeInteger<token extends string> =
	token extends `-${string}` ? never : parseInteger<token>

export type NumericParseOptions<errorOnFail extends boolean | string> = {
	errorOnFail?: errorOnFail
}

const parseNumeric = <errorOnFail extends boolean | string>(
	token: string,
	kind: ValidationKind,
	options?: NumericParseOptions<errorOnFail>
): errorOnFail extends true | string ? number : number | undefined => {
	const value = parseKind(token, kind)
	if (!Number.isNaN(value) && isKindLike(token, kind)) return value
	return (
		options?.errorOnFail ?
			throwParseError(
				options?.errorOnFail === true ?
					`Failed to parse ${numericLiteralDescriptions[kind]} from '${token}'`
				:	options?.errorOnFail
			)
		:	undefined) as never
}

export const tryParseWellFormedBigint = (def: string): bigint | undefined => {
	if (def[def.length - 1] !== "n") return

	const maybeIntegerLiteral = def.slice(0, -1)
	let value
	try {
		value = BigInt(maybeIntegerLiteral)
	} catch {
		return
	}
	if (wellFormedIntegerMatcher.test(maybeIntegerLiteral)) return value

	// If the definition looks like a bigint but is not well-formed, like 007n,
	// or is one TypeScript reads but can't narrow, like 0x10n, throw.
	if (
		integerLikeMatcher.test(maybeIntegerLiteral) ||
		/^0[box]/i.test(maybeIntegerLiteral)
	)
		return throwParseError(writeMalformedNumericLiteralMessage(def, "bigint"))
}

/**
 * Returns the next or previous representable floating-point number after the given input.
 *
 * @param {"+" | "-"} [direction="+"] - The direction to find the nearest float. "+" for the next float, "-" for the previous float.
 * @throws {RangeError} If no float is in that direction: from NaN, or past Infinity or -Infinity.
 *
 * @example
 * console.log(nearestFloat(0)); // Smallest positive number
 * console.log(nearestFloat(2)); // 2.0000000000000004
 * console.log(nearestFloat(2.1)); // 2.1000000000000005
 * console.log(nearestFloat(2, "-")); // 1.9999999999999998
 * console.log(nearestFloat(2.1, "-")); // 2.0999999999999996
 * // as size of input increases, the increments become larger to stay within what
 * // JS can represent in a numeric value
 * console.log(nearestFloat(5555555555555555)); // 5555555555555556
 * console.log(nearestFloat(5555555555555555, "-")); // 5555555555555554
 * // an infinity's neighbor is the largest finite float
 * console.log(nearestFloat(-Infinity)); // -1.7976931348623157e+308
 */
export const nearestFloat = (n: number, direction: "+" | "-" = "+"): number => {
	// stepping the bits of NaN or past an infinity writes NaN
	if (Number.isNaN(n) || n === (direction === "+" ? Infinity : -Infinity)) {
		return throwError(
			`No float is ${direction === "+" ? "after" : "before"} ${n}`,
			RangeError
		)
	}
	const buffer = new ArrayBuffer(8)
	const f64 = new Float64Array(buffer)
	const u32 = new Uint32Array(buffer)

	f64[0] = n

	if (n === 0) {
		u32[0] = 1
		u32[1] = direction === "-" ? 1 << 31 : 0
	} else if ((n > 0 && direction === "+") || (n < 0 && direction === "-")) {
		if (u32[0]++ === 0xffffffff) u32[1]++
	} else if (u32[0]-- === 0) u32[1]--

	return f64[0]
}

// String writes a number below 1e-6 or from 1e21 with an exponent
export const printDecimal = (n: number): string => {
	const [mantissa, exponent] = `${n}`.split("e")
	if (exponent === undefined) return mantissa
	const sign = mantissa[0] === "-" ? "-" : ""
	const [whole, fraction = ""] = mantissa.slice(sign.length).split(".")
	const digits = whole + fraction
	const point = whole.length + Number(exponent)
	return (
		sign +
		(point <= 0 ? `0.${"0".repeat(-point)}${digits}`
		: point >= digits.length ? digits + "0".repeat(point - digits.length)
		: `${digits.slice(0, point)}.${digits.slice(point)}`)
	)
}
