// formats tested faster than by their RegExps; each accepts its RegExp's language
import { isDigitCode } from "./numbers.ts"

// unsigned, so codes below each range wrap above it
const isHexCode = (code: number) =>
	(code - 48) >>> 0 < 10 || ((code | 32) - 97) >>> 0 < 6

export const uuidMatcher: RegExp =
	/^(?:[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-[1-8][\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}|0{8}-(?:0{4}-){3}0{12}|[Ff]{8}-(?:[Ff]{4}-){3}[Ff]{12})$/

// uuidMatcher, its classes written out: V8 loops a class counted past 3 through a
// register, ~23 instructions per char against ~7, where charCodeAt costs ~37
const uuidWrittenOut =
	/^(?:[\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f]-[\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f]-[1-8][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f]-[89ABab][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f]-[\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f][\dA-Fa-f]|0{8}-(?:0{4}-){3}0{12}|[Ff]{8}-(?:[Ff]{4}-){3}[Ff]{12})$/

// split nil/max into a fallback pattern so V8 skips JITing that branch on normal UUIDs
const uuidMainCompact =
	/^[\da-f]{3}[\da-f]{3}[\da-f]{2}-[\da-f]{3}[\da-f]-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{3}[\da-f]{3}[\da-f]{3}[\da-f]{3}$/i

const uuidSentinelCompact = /^([0f])\1{7}-(?:\1{4}-){3}\1{12}$/i

// its length rejects most strings before the RegExp
export const isUuid = (s: string): boolean =>
	s.length === 36 && uuidWrittenOut.test(s)

/** Compact UUID validator used by size-optimized precompiled builds. */
export const isUuidCompact = (s: string): boolean =>
	s.length === 36 && (uuidMainCompact.test(s) || uuidSentinelCompact.test(s))

// based on https://github.com/validatorjs/validator.js/blob/master/src/lib/isIP.js
export const ipv4Matcher: RegExp =
	/^((?:(?:[1-9]|1\d|2[0-4])?\d|25[0-5])\.){3}(?:(?:[1-9]|1\d|2[0-4])?\d|25[0-5])$/

// the index after the segment at i, or -1
const ipv4SegmentEnd = (s: string, i: number, length: number) => {
	const first = s.charCodeAt(i++) - 48
	if (!(first >= 0 && first <= 9)) return -1
	// a segment starting with 0 is 0
	if (first === 0 || i === length) return i
	const second = s.charCodeAt(i) - 48
	if (!(second >= 0 && second <= 9) || ++i === length) return i
	const third = s.charCodeAt(i) - 48
	if (!(third >= 0 && third <= 9)) return i
	return first * 100 + second * 10 + third <= 255 ? i + 1 : -1
}

// the index after an address at i, or -1
const ipv4AddressEnd = (s: string, i: number, length: number) => {
	i = ipv4SegmentEnd(s, i, length)
	for (let dots = 0; dots < 3; dots++) {
		if (s.charCodeAt(i) !== 46) return -1
		i = ipv4SegmentEnd(s, i + 1, length)
	}
	return i
}

export const isIpv4 = (s: string): boolean =>
	ipv4AddressEnd(s, 0, s.length) === s.length

/** Compact 4-octet IPv4 validator used by size-optimized precompiled builds. */
export const isIpv4Compact = (s: string): boolean => {
	const len = s.length
	if (len < 7 || len > 15) return false
	let i = 0
	let c: number
	for (let seg = 4; seg--;) {
		if (i && s.charCodeAt(i++) !== 46) return false
		let v = s.charCodeAt(i++) - 48
		if (!(v >= 0 && v <= 9)) return false
		if (v) {
			// s.charCodeAt(len) is NaN so the loop terminates at end-of-string without i < len
			while ((c = s.charCodeAt(i) - 48) >= 0 && c <= 9) {
				v = v * 10 + c
				i++
			}
			if (v > 255) return false
		}
	}
	return i === len
}

// V8 compiles a copy of a non-capturing group per repetition when there are few, so those capture
export const ipv6Matcher: RegExp =
	/^(?:(?:(?:[\dA-Fa-f]{1,4}:){6}|::(?:[\dA-Fa-f]{1,4}:){0,5}|[\dA-Fa-f]{1,4}::(?:[\dA-Fa-f]{1,4}:){0,4}|([\dA-Fa-f]{1,4}:){2}:([\dA-Fa-f]{1,4}:){0,3}|([\dA-Fa-f]{1,4}:){3}:([\dA-Fa-f]{1,4}:){0,2}|(?:[\dA-Fa-f]{1,4}:){4}:([\dA-Fa-f]{1,4}:)?|(?:[\dA-Fa-f]{1,4}:){5}:)(?:[\dA-Fa-f]{1,4}:[\dA-Fa-f]{1,4}|((?:(?:[1-9]|1\d|2[0-4])?\d|25[0-5])\.){3}(?:(?:[1-9]|1\d|2[0-4])?\d|25[0-5]))|(?:([\dA-Fa-f]{1,4}:){1,6}|:):[\dA-Fa-f]{0,4}|(?:[\dA-Fa-f]{1,4}:){7}:)(%[\d.A-Za-z]+)?$/

// the compressed alternative is (h:){1,7} or ":", then ":", then hextets that
// can't start with a colon: it always holds exactly one "::" and never ":::",
// so it needs no lookaheads for either (dropping them saved 12-13 B gzip in
// saas and made every input class 13-38% faster); the one left caps it at 7 hextets
const v6CompactPattern =
	/^(?:(?:[\da-f]{1,4}:){7}[\da-f]{1,4}|(?!(?:[\da-f]+:+){7}[\da-f])(?:(?:[\da-f]{1,4}:){1,7}|:):(?:(?:[\da-f]{1,4}:){0,6}[\da-f]{1,4})?)(?:%[\d.a-z]+)?$/i

/** Compact IPv6 validator used by size-optimized precompiled builds. */
export const isIpv6Compact = (s: string): boolean => {
	const h = s.charCodeAt(0) | 32
	if (h < 48 || (h > 58 && h < 97) || h > 102) return false
	if (v6CompactPattern.test(s)) return true
	if (!s.includes(".")) return false
	const p = s.indexOf("%")
	const addr = ~p ? s.slice(0, p) : s
	const colon = addr.lastIndexOf(":") + 1
	return (
		!!colon &&
		isIpv4Compact(addr.slice(colon)) &&
		v6CompactPattern.test(addr.slice(0, colon) + "0:0" + (~p ? s.slice(p) : ""))
	)
}

// a zone's letters, digits and dots, from i to the end
const isZoneFrom = (s: string, i: number, length: number) => {
	if (i === length) return false
	while (i < length) {
		const code = s.charCodeAt(i++)
		if (!(isDigitCode(code) || code === 46 || ((code | 32) - 97) >>> 0 < 26))
			return false
	}
	return true
}

export const isIpv6 = (s: string): boolean => {
	const length = s.length
	let segments = 0
	let isCompressed = false
	// where the segment being read starts
	let start = 0
	// where the address ends, before a zone
	let end = 0
	for (; end < length; end++) {
		const code = s.charCodeAt(end)
		if (code === 58) {
			if (end !== start) {
				if (end - start > 4) return false
				segments++
			} else if (end === 0) {
				// "::" at the start
				if (s.charCodeAt(1) !== 58) return false
			} else if (isCompressed) return false
			else isCompressed = true
			start = end + 1
		} else if (!isHexCode(code)) {
			// an IPv4 address ends an address as its last 2 segments
			if (code === 46) {
				end = ipv4AddressEnd(s, start, length)
				if (end === -1 || (end !== length && s.charCodeAt(end) !== 37))
					return false
				segments += 2
				start = end
			} else if (code !== 37) return false
			break
		}
	}
	if (start !== end) {
		if (end - start > 4) return false
		segments++
	}
	// a colon ends an address only in "::"
	else if (s.charCodeAt(end - 1) === 58 && s.charCodeAt(end - 2) !== 58)
		return false
	return (
		(isCompressed ? segments < 8 : segments === 8) &&
		(end === length || isZoneFrom(s, end + 1, length))
	)
}

// ISO 8601 date/time modernized from https://github.com/validatorjs/validator.js/blob/master/src/lib/isISO8601.js
// Based on https://tc39.es/ecma262/#sec-date-time-string-format, the T
// delimiter for date/time is mandatory. Written without lookaheads or
// backreferences so JSON Schema (RE2) and fast-check can read it:
// - extended (YYYY-MM-DD) and basic (YYYYMMDD) dates are separate alternatives
//   so mixed delimiters are rejected
// - extended (HH:mm:ss) and basic (HHmmss) times are separate alternatives,
//   with 24:00 / 2400 allowing only zero seconds and fractional parts
// - a day must exist in its month, so February 29th and ordinal day 366 are
//   alternatives after a leap year: divisible by 4 and not by 100, or by 400
// - week 53 exists only in 53-week ISO years (determined by year mod 400)
export const iso8601Matcher: RegExp =
	/^(?:[+-]?(?:\d{4}(?:-(?:(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|1\d|2[0-8]))?|(?:0[13-9]|1[0-2])-(?:29|30)|(?:0[13578]|1[02])-31)|(?:(?:0[1-9]|1[0-2])(?:0[1-9]|1\d|2[0-8])|(?:0[13-9]|1[0-2])(?:29|30)|(?:0[13578]|1[02])31)|-?(?:W(?:0[1-9]|[1-4]\d|5[0-2])(?:-?[1-7])?|00[1-9]|0[1-9]\d|[12]\d\d|3(?:[0-5]\d|6[0-5])))?|(?:\d\d(?:0[48]|[2468][048]|[13579][26])|(?:[02468][048]|[13579][26])00)(?:-02-29|0229|-?366))|\+?(?:(?:[02468][048]|[13579][26])(?:0[49]|15|2[06]|3[27]|4[38]|54|6[05]|7[16]|8[28]|9[39])|(?:[02468][159]|[13579][37])(?:05|1[16]|2[28]|3[39]|44|5[06]|6[17]|7[28]|8[49]|95)|(?:[02468][26]|[13579][048])(?:0[17]|1[28]|2[49]|35|4[06]|5[27]|6[38]|74|8[05]|9[16])|(?:[02468][37]|[13579][159])(?:[27]0|[38]1|[49]2|[05]3|[16]4|25|[37]6|87|[049]8|59))-?W53(?:-?[1-7])?)(?:T(?:(?:[01]\d|2[0-3])(?:(?::[0-5]\d){1,2}|(?:[0-5]\d){1,2})?(?:[,.]\d+)?|24(?::00(?::00)?|00(?:00)?)(?:[,.]0+)?)(?:[Zz]|[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?)?)?$/

// syntactic structure of iso8601Matcher, capturing calendar fields checked
// below; the sign isn't captured since only "-" matters, read from the first char
const iso8601Structure =
	/^[+-]?(\d{4})(?:-(\d\d)(?:-(\d\d))?|(\d\d)(\d\d)|-?(?:W(\d\d)(?:-?[1-7])?|(\d{3})))?(?:T(?:(?:[01]\d|2[0-3])(?:(?::[0-5]\d){1,2}|(?:[0-5]\d){1,2})?(?:[,.]\d+)?|24(?::00(?::00)?|00(?:00)?)(?:[,.]0+)?)(?:[Zz]|[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?)?)?$/

// a subset of iso8601Matcher with days 01..28 across months 01..12, YYYY-MM-DD or
// with THH:mm:ss (00..23), a .fraction and Z: every date in it is calendar-valid
// without slicing fields, and days 29..31 or hours 24+ fall through to
// iso8601Structure. Each field is a class its lookahead bounds, where the
// alternations (0[1-9]|1[0-2]) and (0[1-9]|1\d|2[0-8]) cost V8 ~1.5x the time
// compiling it at its first two tests, as a cold process does (~140us -> ~95us),
// and the hour's lookahead tests what isIso8601Compact read of its chars
const commonIso8601Subset =
	/^\d{4}-(?!00|1[3-9])[01]\d-(?!00|29)[0-2]\d(?:T(?!2[4-9])[0-2]\d:[0-5]\d:[0-5]\d(?:\.\d+)?Z?)?$/

// whether s starts as iso8601Matcher's strings do: a digit, + or -
const startsIso8601 = (s: string): boolean => {
	const code = s.charCodeAt(0)
	return isDigitCode(code) || code === 43 || code === 45
}

// exact runtime equivalent of iso8601Matcher without the 400-year RE2 table.
// Reading the sign from c, inlining the week-53 test (was an isoYearEndDay
// helper called for y and y - 1) and the shorter month length saved 20-26 B
// gzip in the saas and shop bundles and are 2-7% faster through
// iso8601Structure with no input class slower (10 alternating processes)
export const isIso8601Compact = (s: string): boolean => {
	// a string that can't start one is rejected before both RegExps; inlined
	// instead of startsIso8601 so size builds don't ship isDigitCode (NaN fails
	// > 47). The looser c > 42 && c < 58 is 4 B smaller but sends "," "." "/"
	// through both RegExps, 4x slower for them
	const c = s.charCodeAt(0)
	if (!((c > 47 && c < 58) || c === 43 || c === 45)) return false
	if (commonIso8601Subset.test(s)) return true
	const m = iso8601Structure.exec(s)
	if (!m) return false
	const y = +m[1]
	const mo = +(m[2] || m[4])
	const d = +(m[3] || m[5])
	const w = +m[6]
	const ord = +m[7]
	// y % 100 === 0 is divisible by 400 iff divisible by 16 (y & 15 === 0)
	const leap = +!(y & (y % 100 ? 3 : 15))
	return !(
		mo < 1 ||
		mo > 12 ||
		d < 1 ||
		// 31 days in odd months before August and even ones from it
		d > (mo - 2 ? 30 | ((mo + (mo >> 3)) & 1) : 28 + leap) ||
		w < 1 ||
		// a year has 53 ISO weeks iff Dec 31 is a Thursday or Dec 31 of y - 1 is
		// a Wednesday. With p the weekday of Dec 31 (0 = Sunday), p(y) - p(y - 1)
		// is 1 + leap, so that is p(y) = 4 or p(y) = 4 + leap: p - 4 in 0..leap.
		// Year 0 gives p = 0 and no week 53, as iso8601Matcher's table has it.
		// Short-circuited so dates and times skip the divisions
		(w > 52 &&
			(w > 53 ||
				c === 45 ||
				(((y + (y >> 2) - ((y / 100) | 0) + ((y / 400) | 0)) % 7) - 4) >>> 0 >
					leap)) ||
		ord < 1 ||
		ord > 365 + leap
	)
}

// iso8601Matcher's YYYY-MM-DD and YYYY-MM-DDTHH:mm:ss with a fraction and Z or an
// offset, which V8 tests faster than its alternations, for days every month has
const commonIso8601 =
	/^\d\d\d\d-(?:0[1-9]|1[0-2])-(?:1\d|0[1-9]|2[0-8])(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:[,.]\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/

// a string that can't start one is rejected before the RegExps
export const isIso8601 = (s: string): boolean =>
	startsIso8601(s) && (commonIso8601.test(s) || isIso8601Compact(s))

// ISO 8601 / RFC 3339 calendar-valid YYYY-MM-DD date (years 0000-9999), without
// lookaheads or backreferences so JSON Schema (RE2) and fast-check read it
export const iso8601DateMatcher: RegExp =
	/^(?:\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|02-(?:0[1-9]|1\d|2[0-8]))|(?:\d\d(?:0[48]|[2468][048]|[13579][26])|(?:[02468][048]|[13579][26])00)-02-29)$/

export const isIso8601Date = (s: string): boolean => {
	if (s.length !== 10 || s.charCodeAt(4) !== 45 || s.charCodeAt(7) !== 45)
		return false
	const y0 = s.charCodeAt(0) - 48
	const y1 = s.charCodeAt(1) - 48
	const y2 = s.charCodeAt(2) - 48
	const y3 = s.charCodeAt(3) - 48
	const m0 = s.charCodeAt(5) - 48
	const m1 = s.charCodeAt(6) - 48
	const d0 = s.charCodeAt(8) - 48
	const d1 = s.charCodeAt(9) - 48
	if (
		(y0 | y1 | y2 | y3 | m0 | m1 | d0 | d1) < 0 ||
		y0 > 9 ||
		y1 > 9 ||
		y2 > 9 ||
		y3 > 9 ||
		m0 > 9 ||
		m1 > 9 ||
		d0 > 9 ||
		d1 > 9
	)
		return false
	const month = m0 * 10 + m1
	const day = d0 * 10 + d1
	if (month < 1 || month > 12 || day < 1) return false
	if (day <= 28) return true
	if (month === 2) {
		if (day > 29) return false
		const year = y0 * 1000 + y1 * 100 + y2 * 10 + y3
		return (year & 3) === 0 && (year % 100 !== 0 || year % 400 === 0)
	}
	return (
		day <= (month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31)
	)
}

// lookahead-free (RE2 & fast-check safe) dot-atom local part and RFC 1123 domain labels:
// rejects leading/trailing/consecutive dots and leading/trailing domain hyphens while
// allowing apostrophes (RFC 5322 atext) and punycode labels (xn--). The domain is
// one run of labels joined by a dot or hyphens, then the TLD, rather than a
// repeated label group V8 would unroll: the same language (25M strings agree),
// compiled ~15us faster at its first test, which is most of a cold login's
// first parse, and no slower hot
export const emailMatcher: RegExp =
	/^[\w%'+-]+(?:\.[\w%'+-]+)*@[\dA-Za-z]+(?:(?:\.|-+)[\dA-Za-z]+)*\.[A-Za-z]{2,}$/

// exact runtime equivalent of emailMatcher for short strings without Irregexp entry overhead;
// stays < 380 B bytecode so TurboFan inlines it into compiled object validators
export const isEmail = (s: string): boolean => {
	const len = s.length
	if (len > 16) return emailMatcher.test(s)
	if (len < 6) return false
	let i = 0
	let prevDot = 1
	let c: number
	while (i < len - 4) {
		c = s.charCodeAt(i++)
		if (((c | 32) - 97) >>> 0 < 26) {
			prevDot = 0
			continue
		}
		if (c === 64) {
			if (prevDot) return false
			let ls = i
			let ok = 0
			while (i < len) {
				c = s.charCodeAt(i++)
				if (((c | 32) - 97) >>> 0 < 26) continue
				if (c === 46) {
					if (i - 1 === ls || s.charCodeAt(i - 2) === 45) return false
					ls = i
					ok = 1
					continue
				}
				if ((c - 48) >>> 0 < 10) {
					ok = 0
					continue
				}
				if (c === 45 && i - 1 !== ls) {
					ok = 0
					continue
				}
				return false
			}
			return ok === 1 && len - ls >= 2
		}
		if (c === 46) {
			if (prevDot) return false
			prevDot = 1
			continue
		}
		// ASCII [37..57] mask for `%` (37), `'` (39), `+` (43), `-` (45), and `0-9` (48-57)
		if (c === 95 || ((c - 37) >>> 0 < 21 && (0x1ff945 >>> (c - 37)) & 1)) {
			prevDot = 0
			continue
		}
		return false
	}
	return false
}
