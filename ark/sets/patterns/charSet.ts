export type CharSet = readonly number[]

export const BMP_MAX = 0xffff
export const UNICODE_MAX = 0x10ffff

export const EMPTY_CHAR_SET: CharSet = []
export const FULL_BMP_CHAR_SET: CharSet = [0, BMP_MAX]
export const FULL_UNICODE_CHAR_SET: CharSet = [0, UNICODE_MAX]

export const DIGIT_CHAR_SET: CharSet = [0x30, 0x39]
export const WORD_CHAR_SET: CharSet = [
	0x30, 0x39, 0x41, 0x5a, 0x5f, 0x5f, 0x61, 0x7a
]
// under /iu, \w also matches U+017F (long s) and U+212A (Kelvin sign)
export const WORD_IU_CHAR_SET: CharSet = [
	0x30, 0x39, 0x41, 0x5a, 0x5f, 0x5f, 0x61, 0x7a, 0x17f, 0x17f, 0x212a, 0x212a
]
export const SPACE_CHAR_SET: CharSet = [
	0x09, 0x0d, 0x20, 0x20, 0xa0, 0xa0, 0x1680, 0x1680, 0x2000, 0x200a, 0x2028,
	0x2029, 0x202f, 0x202f, 0x205f, 0x205f, 0x3000, 0x3000, 0xfeff, 0xfeff
]
export const LINE_TERM_CHAR_SET: CharSet = [
	0x0a, 0x0a, 0x0d, 0x0d, 0x2028, 0x2029
]
export const HIGH_SURROGATE_CHAR_SET: CharSet = [0xd800, 0xdbff]
export const LOW_SURROGATE_CHAR_SET: CharSet = [0xdc00, 0xdfff]
export const SURROGATE_CHAR_SET: CharSet = [0xd800, 0xdfff]
export const ASTRAL_CHAR_SET: CharSet = [0x10000, UNICODE_MAX]

export const fullCharSet = (maxChar: number): CharSet =>
	maxChar === BMP_MAX ? FULL_BMP_CHAR_SET : FULL_UNICODE_CHAR_SET

export const charSetOf = (lo: number, hi: number = lo): CharSet =>
	lo > hi ? EMPTY_CHAR_SET : [lo, hi]

export const normalizeRanges = (raw: readonly number[]): CharSet => {
	const count = raw.length >> 1
	if (count === 0) return EMPTY_CHAR_SET
	if (count === 1) return [raw[0], raw[1]]

	const pairs: [number, number][] = []
	for (let i = 0; i < raw.length; i += 2) {
		if (raw[i] <= raw[i + 1]) pairs.push([raw[i], raw[i + 1]])
	}
	if (pairs.length === 0) return EMPTY_CHAR_SET
	pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1])

	const out: number[] = [pairs[0][0], pairs[0][1]]
	for (let i = 1; i < pairs.length; i++) {
		const lo = pairs[i][0]
		const hi = pairs[i][1]
		const prevHi = out[out.length - 1]
		if (lo <= prevHi + 1) {
			if (hi > prevHi) out[out.length - 1] = hi
		} else out.push(lo, hi)
	}
	return out
}

export const unionCharSets = (a: CharSet, b: CharSet): CharSet => {
	if (a.length === 0) return b
	if (b.length === 0) return a
	const out: number[] = []
	let i = 0
	let j = 0
	while (i < a.length || j < b.length) {
		let lo: number
		let hi: number
		if (j >= b.length || (i < a.length && a[i] <= b[j])) {
			lo = a[i]
			hi = a[i + 1]
			i += 2
		} else {
			lo = b[j]
			hi = b[j + 1]
			j += 2
		}
		if (out.length > 0 && lo <= out[out.length - 1] + 1) {
			if (hi > out[out.length - 1]) out[out.length - 1] = hi
		} else out.push(lo, hi)
	}
	return out
}

export const intersectCharSets = (a: CharSet, b: CharSet): CharSet => {
	if (a.length === 0 || b.length === 0) return EMPTY_CHAR_SET
	const out: number[] = []
	let i = 0
	let j = 0
	while (i < a.length && j < b.length) {
		const lo = a[i] > b[j] ? a[i] : b[j]
		const hi = a[i + 1] < b[j + 1] ? a[i + 1] : b[j + 1]
		if (lo <= hi) out.push(lo, hi)
		if (a[i + 1] < b[j + 1]) i += 2
		else j += 2
	}
	return out
}

export const subtractCharSets = (a: CharSet, b: CharSet): CharSet => {
	if (a.length === 0 || b.length === 0) return a
	const out: number[] = []
	let i = 0
	let j = 0
	while (i < a.length) {
		let curLo = a[i]
		const curHi = a[i + 1]
		while (j < b.length && b[j + 1] < curLo) j += 2
		let k = j
		while (k < b.length && b[k] <= curHi) {
			if (b[k] > curLo) out.push(curLo, b[k] - 1)
			curLo = b[k + 1] + 1
			if (curLo > curHi) break
			k += 2
		}
		if (curLo <= curHi) out.push(curLo, curHi)
		i += 2
	}
	return out
}

export const complementCharSet = (a: CharSet, maxChar: number): CharSet => {
	if (a.length === 0) return fullCharSet(maxChar)
	const out: number[] = []
	let cur = 0
	for (let i = 0; i < a.length; i += 2) {
		if (a[i] > cur) out.push(cur, a[i] - 1)
		cur = a[i + 1] + 1
	}
	if (cur <= maxChar) out.push(cur, maxChar)
	return out
}

export const charSetsEqual = (a: CharSet, b: CharSet): boolean => {
	if (a === b) return true
	if (a.length !== b.length) return false
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
	return true
}

export const charSetsOverlap = (a: CharSet, b: CharSet): boolean => {
	let i = 0
	let j = 0
	while (i < a.length && j < b.length) {
		if (a[i] <= b[j + 1] && b[j] <= a[i + 1]) return true
		if (a[i + 1] < b[j + 1]) i += 2
		else j += 2
	}
	return false
}

export const charSetSize = (a: CharSet): number => {
	let total = 0
	for (let i = 0; i < a.length; i += 2) total += a[i + 1] - a[i] + 1
	return total
}

export const charSetContains = (a: CharSet, cp: number): boolean => {
	let lo = 0
	let hi = (a.length >> 1) - 1
	while (lo <= hi) {
		const mid = (lo + hi) >> 1
		const start = a[mid << 1]
		const end = a[(mid << 1) + 1]
		if (cp < start) hi = mid - 1
		else if (cp > end) lo = mid + 1
		else return true
	}
	return false
}

export const charSetKey = (a: CharSet): string => a.join(",")

// exact ECMA-262 case folding for ASCII-closed sets; returns null when non-ASCII
// characters require full Unicode case-folding tables
export const caseFoldCharSet = (
	set: CharSet,
	unicode: boolean
): CharSet | null => {
	if (set.length === 0) return set
	const extra: number[] = []
	for (let i = 0; i < set.length; i += 2) {
		const lo = set[i]
		const hi = set[i + 1]
		if (hi >= 0x80) {
			if (unicode && lo === hi && (lo === 0x17f || lo === 0x212a)) {
				if (lo === 0x17f) extra.push(0x53, 0x53, 0x73, 0x73)
				else extra.push(0x4b, 0x4b, 0x6b, 0x6b)
				continue
			}
			return null
		}
		// uppercase A-Z -> lowercase a-z
		const upperLo = lo > 0x41 ? lo : 0x41
		const upperHi = hi < 0x5a ? hi : 0x5a
		if (upperLo <= upperHi) {
			extra.push(upperLo + 32, upperHi + 32)
			if (unicode) {
				if (upperLo <= 0x4b && 0x4b <= upperHi) extra.push(0x212a, 0x212a)
				if (upperLo <= 0x53 && 0x53 <= upperHi) extra.push(0x17f, 0x17f)
			}
		}
		// lowercase a-z -> uppercase A-Z
		const lowerLo = lo > 0x61 ? lo : 0x61
		const lowerHi = hi < 0x7a ? hi : 0x7a
		if (lowerLo <= lowerHi) {
			extra.push(lowerLo - 32, lowerHi - 32)
			if (unicode) {
				if (lowerLo <= 0x6b && 0x6b <= lowerHi) extra.push(0x212a, 0x212a)
				if (lowerLo <= 0x73 && 0x73 <= lowerHi) extra.push(0x17f, 0x17f)
			}
		}
	}
	return extra.length === 0 ? set : unionCharSets(set, normalizeRanges(extra))
}

// returns sorted unique interval endpoints [p0, p1, ...] for partitioning a list
// of CharSets into disjoint elementary ranges [p_k, p_{k+1} - 1]
export const collectPartitionPoints = (sets: readonly CharSet[]): number[] => {
	const pts: number[] = []
	for (let s = 0; s < sets.length; s++) {
		const set = sets[s]
		for (let i = 0; i < set.length; i += 2) pts.push(set[i], set[i + 1] + 1)
	}
	if (pts.length <= 1) return pts
	pts.sort((a, b) => a - b)
	const unique: number[] = [pts[0]]
	for (let i = 1; i < pts.length; i++) {
		if (pts[i] !== pts[i - 1]) unique.push(pts[i])
	}
	return unique
}
