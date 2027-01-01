import type { ArkError, Locale, Says, Traversal } from "@ark/schema"
import {
	FileConstructor,
	hasOwn,
	isDigitCode,
	isIso8601,
	type Fn,
	type Json
} from "@ark/util"
import type {
	EmptyCollectionLiteral,
	inferDefaultLiteral
} from "../parser/shift/operator/default.ts"
import type { FormDataValue, ParsedFormData } from "./FormData.ts"
import type { KeywordPhraseAlias } from "./phrases.ts"

// takes its noun, since importing phrases.ts would load @ark/schema
const keywordError = <alias extends KeywordPhraseAlias>(
	alias: alias,
	description: string
): { code: "predicate"; description: string; meta: { keyword: alias } } => ({
	code: "predicate",
	description,
	meta: { keyword: alias }
})

const integerParseError = /* @__PURE__ */ keywordError(
	"string.integer.parse",
	"an integer in the range Number.MIN_SAFE_INTEGER to Number.MAX_SAFE_INTEGER"
)

export const parseInteger = (
	s: string,
	ctx: Traversal,
	says?: Says
): number | ArkError => {
	const parsed = Number.parseInt(s)
	return Number.isSafeInteger(parsed) ? parsed : (
			ctx.error({ ...integerParseError, ...says })
		)
}

export const parseBoolean = (s: "true" | "false"): boolean => s === "true"

export const parseNumeric = (s: string): number => Number(s)

// Infinity takes at least five characters ("1e309"), so a shorter numeric string is finite
export const parsesFinite = (s: string): boolean =>
	s.length < 5 || Number.isFinite(Number(s))

export const capitalizeString = (s: string): string => {
	const first = s.codePointAt(0)
	if (first === undefined) return s
	const firstCharacter = String.fromCodePoint(first)
	return firstCharacter.toUpperCase() + s.slice(firstCharacter.length)
}

export const lowercaseString = (s: string): string => s.toLowerCase()

export const uppercaseString = (s: string): string => s.toUpperCase()

export const trimString = (s: string): string => s.trim()

// https://github.com/validatorjs/validator.js/blob/master/src/lib/isLuhnNumber.js
export const isLuhnValid = (creditCardInput: string): boolean => {
	const sanitized = creditCardInput.replace(/[ -]+/g, "")
	let sum = 0
	let digit: string
	let tmpNum: number
	let shouldDouble = false
	for (let i = sanitized.length - 1; i >= 0; i--) {
		digit = sanitized.substring(i, i + 1)
		tmpNum = Number.parseInt(digit, 10)
		if (shouldDouble) {
			tmpNum *= 2
			sum += tmpNum >= 10 ? (tmpNum % 10) + 1 : tmpNum
		} else sum += tmpNum

		shouldDouble = !shouldDouble
	}
	return !!(sum % 10 === 0 ? sanitized : false)
}

export const isParsableDate = (s: string): boolean => readDate(s) !== undefined

const dateParseError = /* @__PURE__ */ keywordError(
	"string.date.parse",
	"a parsable date"
)

export const parseDate = (
	s: string,
	ctx: Traversal,
	says?: Says
): Date | ArkError => readDate(s) ?? ctx.error({ ...dateParseError, ...says })

// a date that doesn't exist, like 2025-02-29, isn't an ISO 8601 date either
const isoDateParseError = /* @__PURE__ */ keywordError(
	"string.date.iso",
	"an ISO 8601 date or date-time"
)

// a calendar, week or ordinal date, then a time whose last unit can have a fraction, then an offset
const isoDateParts =
	/^([+-]?\d{4})(?:-?(?:(\d{2})(?:-?(\d{2}))?|W(\d{2})(?:-?([1-7]))?|(\d{3})))?(?:T(\d{2})(?::?(\d{2})(?::?(\d{2}))?)?(?:[,.](\d+))?(?:[Zz]|([+-])(\d{2})(?::?(\d{2}))?)?)?$/

// read in UTC unless it has an offset, so it's one instant on every machine
const isoDateOf = (parts: RegExpExecArray): Date | undefined => {
	const [
		,
		yearPart,
		month,
		day,
		week,
		weekday,
		ordinal,
		hour,
		minute,
		second,
		fraction,
		offsetSign,
		offsetHours,
		offsetMinutes
	] = parts
	const year = +yearPart
	const date = new Date(0)
	// a week is in the year of its Thursday, and January 4th is in week 1
	date.setUTCFullYear(
		year,
		+(month ?? 1) - 1,
		week ? 4 : +(ordinal ?? day ?? 1)
	)
	if (week) date.setUTCDate(7 * +week - ((date.getUTCDay() + 6) % 7))
	if (
		week || ordinal ?
			date.getUTCFullYear() !== year
		:	date.getUTCDate() !== +(day ?? 1)
	)
		return
	if (week) date.setUTCDate(date.getUTCDate() + +(weekday ?? 1) - 4)
	// a fraction is of the last unit given, read to the millisecond
	const unit =
		second ? 1000
		: minute ? 60_000
		: 3_600_000
	const ms =
		fraction ?
			Math.floor((+fraction.slice(0, 9).padEnd(9, "0") * unit) / 1e9)
		:	0
	if (hour === "24" && (+(minute ?? 0) || +(second ?? 0) || ms)) return
	// a time with an offset ahead of UTC is that much earlier in UTC
	const offset =
		offsetSign ?
			(+offsetHours * 60 + +(offsetMinutes ?? 0)) *
			(offsetSign === "+" ? -1 : 1)
		:	0
	date.setUTCHours(+(hour ?? 0), +(minute ?? 0) + offset, +(second ?? 0), ms)
	return date
}

// a calendar date on a day past the 28th, which iso8601Matcher takes only in
// a month that has it
const lateDay = /^([+-]?\d{4}(-?)(?:0[1-9]|1[0-2])\2)(?:29|3[01])(?=T|$)/

// an ISO date is read as string.date.iso.parse reads it, other forms by the host's Date
const readDate = (s: string): Date | undefined => {
	if (isIso8601(s)) {
		const parts = isoDateParts.exec(s)
		return parts ? isoDateOf(parts) : undefined
	}
	// an ISO date but for a day its month doesn't have, e.g. 2025-02-30, which
	// new Date would roll into the next month
	const on28th = s.replace(lateDay, (_, monthOf: string) => `${monthOf}28`)
	if (on28th !== s && isIso8601(on28th)) return
	const date = new Date(s)
	return Number.isNaN(date.valueOf()) ? undefined : date
}

export const parseIsoDate = (
	s: string,
	ctx: Traversal,
	says?: Says
): Date | ArkError => {
	const parts = isoDateParts.exec(s)
	return (
		(parts && isoDateOf(parts)) ?? ctx.error({ ...isoDateParseError, ...says })
	)
}

// parsed as a number so the string is treated as milliseconds
export const parseEpoch = (s: string): Date => new Date(Number.parseInt(s))

/**
 * As per the ECMA-262 specification:
 * A time value supports a slightly smaller range of -8,640,000,000,000,000 to 8,640,000,000,000,000 milliseconds.
 *
 * @see https://262.ecma-international.org/15.0/index.html#sec-time-values-and-time-range
 */
export const maxEpoch = 8640000000000000

export const epochDescriptions = {
	domain: "a number representing a Unix timestamp",
	min: "a Unix timestamp after -8640000000000000",
	max: "a Unix timestamp before 8640000000000000"
}

// number.epoch's phrase describes its errors
const epochMeta = { keyword: "number.epoch" } as const

export const isEpochString = (
	s: string,
	ctx: Traversal,
	says?: Says
): boolean => {
	const n = Number.parseInt(s)
	return (
		!Number.isFinite(n) ?
			ctx.reject({
				code: "domain",
				data: n,
				description: epochDescriptions.domain,
				meta: epochMeta,
				domain: "number",
				...says
			})
		: n < -maxEpoch ?
			ctx.reject({
				code: "min",
				data: n,
				description: epochDescriptions.min,
				meta: epochMeta,
				rule: -maxEpoch,
				...says
			})
		: n > maxEpoch ?
			ctx.reject({
				code: "max",
				data: n,
				description: epochDescriptions.max,
				meta: epochMeta,
				rule: maxEpoch,
				...says
			})
		:	true
	)
}

const jsonString = "a JSON string"

const jsonError = /* @__PURE__ */ keywordError("string.json", jsonString)

export const isJsonString = (
	s: string,
	ctx: Traversal,
	says?: Says
): boolean => {
	try {
		JSON.parse(s)
		return true
	} catch (e) {
		if (!(e instanceof SyntaxError)) throw e
		return ctx.reject({ ...jsonError, cause: e, ...says })
	}
}

const jsonParseError = /* @__PURE__ */ keywordError(
	"string.json.parse",
	jsonString
)

// Infinity has a positive exponent or 309 digits in a row, so only every 309th index is read
const mayOverflow = (s: string): boolean => {
	if (positiveExponent.test(s)) return true
	for (let i = 308; i < s.length; i += 309) {
		if (!isDigitCode(s.charCodeAt(i))) continue
		let start = i
		while (isDigitCode(s.charCodeAt(start - 1))) start--
		let end = i
		while (isDigitCode(s.charCodeAt(end + 1))) end++
		if (end - start >= 308) return true
	}
	return false
}

const positiveExponent = /\d[Ee]\+?\d/

const rejectInfinity = (k: string, v: unknown) => {
	if (v === Infinity || v === -Infinity)
		throw new SyntaxError("Number is out of range")
	return v
}

export const parseJson = (
	s: string,
	ctx: Traversal,
	says?: Says
): Json | ArkError => {
	if (s.length === 0) return ctx.error({ ...jsonParseError, ...says })
	try {
		return JSON.parse(
			s,
			!ctx.config.numberAllowsInfinity && mayOverflow(s) ?
				rejectInfinity
			:	undefined
		)
	} catch (e) {
		if (!(e instanceof SyntaxError)) throw e
		return ctx.error({ ...jsonParseError, cause: e, ...says })
	}
}

const jsonSerializable = "a JSON-serializable value"

const jsonStringifyError = /* @__PURE__ */ keywordError(
	"object.json.stringify",
	jsonSerializable
)

export const stringifyJson = (
	data: Json,
	ctx?: Traversal
): string | ArkError => {
	try {
		const result = JSON.stringify(data)
		if (result !== undefined) return result
		if (!ctx) throw new TypeError("Value is not JSON-serializable")
		return ctx.error(jsonStringifyError)
	} catch (e) {
		if (!ctx || !(e instanceof TypeError)) throw e
		return ctx.error({ ...jsonStringifyError, cause: e })
	}
}

// inverses of parse keywords, which arktype/codecs encodes with
export const writeIsoDate = (date: Date): string => {
	const iso = date.toISOString()
	// ECMAScript pads negative years to 6 digits (-000001-...); string.date.iso expects 4 (-0001-...)
	return iso.startsWith("-00") ? `-${iso.slice(3)}` : iso
}

export const writeEpoch = (date: Date): string => `${date.getTime()}`

export const writeUrl = (url: URL): string => url.href

// a string already in a format keyword's output format is its own encoding
export const keepFormatted = (s: string): string => s

// keyed by form, since a predicate's name is printed in its description
export const normalizationsByForm = {
	NFC: {
		predicate: (s: string): boolean => s.normalize("NFC") === s,
		morphs: (s: string): string => s.normalize("NFC")
	},
	NFD: {
		predicate: (s: string): boolean => s.normalize("NFD") === s,
		morphs: (s: string): string => s.normalize("NFD")
	},
	NFKC: {
		predicate: (s: string): boolean => s.normalize("NFKC") === s,
		morphs: (s: string): string => s.normalize("NFKC")
	},
	NFKD: {
		predicate: (s: string): boolean => s.normalize("NFKD") === s,
		morphs: (s: string): string => s.normalize("NFKD")
	}
}

// a thunk so each traversal's is its own
export const emptyCollectionDefaults = {
	"[]": () => [],
	"{}": () => ({})
} as const satisfies {
	[literal in EmptyCollectionLiteral]: () => inferDefaultLiteral<literal>
}

// returns a thunk producing a fresh array copy on each call
export const arrayDefault = (elements: readonly unknown[]): (() => unknown[]) =>
	elements.some(e => e instanceof Date) ?
		() => elements.map(e => (e instanceof Date ? new Date(e) : e))
	:	() => [...elements]

const regexPattern = "a regex pattern"

const regexError = /* @__PURE__ */ keywordError("string.regex", regexPattern)

export const isRegexPattern = (
	s: string,
	ctx: Traversal,
	says?: Says
): boolean => {
	try {
		new RegExp(s)
		return true
	} catch (e) {
		return ctx.reject({ ...regexError, cause: e, ...says })
	}
}

/** en's phrases of the keywords that write the errors they raise through ctx */
export const raisedErrorPhrases = {
	"object.json.stringify": jsonSerializable,
	"string.json": jsonString,
	"string.json.parse": jsonString,
	"string.regex": regexPattern
} as const satisfies Record<string, Locale.KeywordPhrase>

// lowercase http(s) with up to 3 alphabetic host labels always parses; more labels, digits, hyphens, ports or uppercase fall through to URL.canParse
const plainUrl = /^https?:\/\/[a-z]+(?:\.[a-z]+){0,2}(?:[#/?]|$)/

const isParsableUrlFallback = (s: string): boolean =>
	s.includes(":") && URL.canParse(s)

// a string without a colon has no scheme, so fails; kept <= 30 B bytecode for V8 small-function inlining
export const isParsableUrl = ((s: string): boolean =>
	plainUrl.test(s) || isParsableUrlFallback(s)) satisfies Fn

const urlParseError = /* @__PURE__ */ keywordError(
	"string.url.parse",
	"a URL string"
)

export const parseUrl = (
	s: string,
	ctx: Traversal,
	says?: Says
): URL | ArkError => {
	try {
		return new URL(s)
	} catch {
		return ctx.error({ ...urlParseError, ...says })
	}
}

export const parseFormData = (data: FormData): ParsedFormData => {
	const result: ParsedFormData = {}

	// no cast is actually required here, but with
	// typescript.tsserver.experimental.enableProjectDiagnostics: true
	// this file periodically displays as having an error, likely due to the
	// lack of a `File` type.
	type FormDataEntries = [string, FormDataValue][]
	for (const [k, v] of data as {} as FormDataEntries) {
		if (hasOwn(result, k)) {
			const existing = result[k]
			if (typeof existing === "string" || existing instanceof FileConstructor)
				result[k] = [existing, v]
			else existing.push(v)
		} else if (k === "__proto__") {
			Object.defineProperty(result, k, {
				value: v,
				writable: true,
				enumerable: true,
				configurable: true
			})
		} else result[k] = v
	}
	return result
}
