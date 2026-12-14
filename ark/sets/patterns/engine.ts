import {
	$ark,
	Disjoint,
	hasFastPatternTest,
	type BaseConstraint,
	type BaseNode,
	type BaseRoot,
	type BaseScope,
	type Intersection,
	type IntersectionContext,
	type Pattern,
	type PatternAlgebra,
	type PatternLengthConstraint
} from "@ark/schema"
import {
	MAX_PRODUCT_STATES,
	acceptsExactLength,
	canonicalDfaKey,
	canonicalizeDfa,
	compileRegexToDfa,
	intersectDfa,
	isEmptyDfa,
	isSubsetDfa,
	isUniversalDfa,
	lengthBoundsOf,
	minimizeDfa,
	singleStringOf,
	type LengthBounds,
	type SymbolicDfa
} from "./automaton.ts"
import { emitDfaRegex } from "./emit.ts"

const MAX_CACHE_ENTRIES = 4096
const MAX_CANONICAL_EMIT_LENGTH = 512
const MAX_DISJOINT_LENGTH_SCAN = 256

const compiledBySpec = new Map<string, SymbolicDfa | null>()
const canonicalBySpec = new Map<string, SymbolicDfa | null>()
// maps Myhill-Nerode canonical UTF-16 DFA key -> canonical Pattern.Inner
const canonicalInnerByKey = new Map<string, Pattern.Inner>()
const boundsByDfa = new WeakMap<SymbolicDfa, LengthBounds | null>()

const setBounded = <v>(map: Map<string, v>, key: string, value: v): v => {
	if (map.size >= MAX_CACHE_ENTRIES) map.delete(map.keys().next().value!)
	map.set(key, value)
	return value
}

const specKey = (rule: string, flags?: string): string =>
	`${flags ?? ""}\0${rule}`

const compileSpec = (rule: string, flags?: string): SymbolicDfa | null => {
	const key = specKey(rule, flags)
	const cached = compiledBySpec.get(key)
	if (cached !== undefined) return cached
	return setBounded(compiledBySpec, key, compileRegexToDfa(rule, flags))
}

const canonicalSpec = (rule: string, flags?: string): SymbolicDfa | null => {
	const key = specKey(rule, flags)
	const cached = canonicalBySpec.get(key)
	if (cached !== undefined) return cached
	const raw = compileSpec(rule, flags)
	return setBounded(canonicalBySpec, key, raw ? canonicalizeDfa(raw) : null)
}

const canonicalPatternDfa = (node: Pattern.Node): SymbolicDfa | null =>
	canonicalSpec(node.rule, node.flags)

const getLengthBounds = (dfa: SymbolicDfa): LengthBounds | null => {
	let cached = boundsByDfa.get(dfa)
	if (cached === undefined) {
		cached = lengthBoundsOf(dfa)
		boundsByDfa.set(dfa, cached)
	}
	return cached
}

const reducePattern = (
	inner: Pattern.Inner,
	$: BaseScope
): Pattern.Node | undefined => {
	const canon = canonicalSpec(inner.rule, inner.flags)
	if (!canon) return undefined

	// universal, empty, and single-string patterns reduce to string / never / unit at intersection level
	if (
		isUniversalDfa(canon) ||
		isEmptyDfa(canon) ||
		singleStringOf(canon) !== null
	)
		return undefined

	const key = canonicalDfaKey(canon)
	// preserve builtin regexes with dedicated fast runtime validators (isUuid, isIpv4, etc.)
	if (hasFastPatternTest(inner.rule, inner.flags)) {
		if (!canonicalInnerByKey.has(key))
			setBounded(canonicalInnerByKey, key, inner)
		return undefined
	}

	const existing = canonicalInnerByKey.get(key)
	if (existing) {
		return existing.rule === inner.rule && existing.flags === inner.flags ?
				undefined
			:	$.node("pattern", existing, { reduced: true })
	}

	// emit from raw u DFA when u-mode is cleaner, or from canonical UTF-16 DFA;
	// only rewrite rule when emitted canonical regex is at least as compact as input
	const raw = compileSpec(inner.rule, inner.flags)!
	const emitted = emitDfaRegex(raw, inner.rule.length)
	const chosen: Pattern.Inner =
		(
			emitted &&
			(emitted.rule.length < inner.rule.length ||
				(emitted.rule.length === inner.rule.length &&
					(emitted.flags?.length ?? 0) <= (inner.flags?.length ?? 0)))
		) ?
			emitted
		:	inner

	setBounded(canonicalInnerByKey, key, chosen)
	return chosen === inner ? undefined : (
			$.node("pattern", chosen, { reduced: true })
		)
}

const reducePatternToRoot = (
	pattern: Pattern.Node,
	$: BaseScope
): BaseRoot | undefined => {
	const canon = canonicalPatternDfa(pattern)
	if (!canon) return undefined
	if (isUniversalDfa(canon)) return $ark.kw.unknown.internal
	if (isEmptyDfa(canon)) return $ark.kw.never.internal
	const single = singleStringOf(canon)
	if (single !== null) return $.node("unit", { unit: single })
	return undefined
}

// drops any stacked pattern already implied by the intersection of the others
// (handles multi-pattern intersections whose combined regex exceeded the emit budget)
const pruneRedundantPatterns = (constraints: BaseConstraint[]): void => {
	const patternIndices: number[] = []
	for (let i = 0; i < constraints.length; i++)
		if (constraints[i].is("pattern")) patternIndices.push(i)
	if (patternIndices.length < 2) return

	const removed = new Set<number>()
	for (let k = patternIndices.length - 1; k >= 0; k--) {
		const idx = patternIndices[k]
		const target = canonicalPatternDfa(constraints[idx] as Pattern.Node)
		if (!target) continue

		let rest: SymbolicDfa | null = null
		for (let j = 0; j < patternIndices.length; j++) {
			const otherIdx = patternIndices[j]
			if (otherIdx === idx || removed.has(otherIdx)) continue
			const dfa = canonicalPatternDfa(constraints[otherIdx] as Pattern.Node)
			if (!dfa) continue
			if (!rest) {
				rest = dfa
				continue
			}
			const next = intersectDfa(rest, dfa, MAX_PRODUCT_STATES)
			if (next) rest = next
		}
		if (rest && isSubsetDfa(rest, target) === true) removed.add(idx)
	}

	if (removed.size > 0) {
		for (let i = constraints.length - 1; i >= 0; i--)
			if (removed.has(i)) constraints.splice(i, 1)
	}
}

const intersectPatterns = (
	l: Pattern.Node,
	r: Pattern.Node,
	ctx: IntersectionContext
): BaseNode | Disjoint | null => {
	const dfaL = canonicalPatternDfa(l)
	const dfaR = canonicalPatternDfa(r)
	if (!dfaL || !dfaR) return null

	if (isEmptyDfa(dfaL) || isEmptyDfa(dfaR))
		return Disjoint.init("assignability", l, r)

	if (isSubsetDfa(dfaL, dfaR) === true) return l
	if (isSubsetDfa(dfaR, dfaL) === true) return r

	const prod = intersectDfa(dfaL, dfaR, MAX_PRODUCT_STATES)
	if (!prod) return null

	if (isEmptyDfa(prod)) return Disjoint.init("assignability", l, r)

	const single = singleStringOf(prod)
	if (single !== null) return ctx.$.node("unit", { unit: single })

	const minProd = minimizeDfa(prod)
	const key = canonicalDfaKey(minProd)
	const existing = canonicalInnerByKey.get(key)
	if (existing) return ctx.$.node("pattern", existing, { reduced: true })

	// if both operands were u-mode, prefer emitting from their u-mode product
	// when cleaner than expanded UTF-16 surrogate pairs
	const maxLen = Math.max(
		MAX_CANONICAL_EMIT_LENGTH,
		(l.rule.length + r.rule.length) * 2
	)
	const rawL = compileSpec(l.rule, l.flags)
	const rawR = compileSpec(r.rule, r.flags)
	let emitted =
		rawL?.unicode && rawR?.unicode ?
			(() => {
				const uProd = intersectDfa(rawL, rawR, MAX_PRODUCT_STATES)
				return uProd ? emitDfaRegex(minimizeDfa(uProd), maxLen) : null
			})()
		:	null
	emitted ??= emitDfaRegex(minProd, maxLen)
	if (!emitted) return null

	setBounded(canonicalInnerByKey, key, emitted)
	return ctx.$.node("pattern", emitted, { reduced: true })
}

const intersectLength = (
	pattern: Pattern.Node,
	length: PatternLengthConstraint
): BaseNode | Disjoint | null => {
	const dfa = canonicalPatternDfa(pattern)
	if (!dfa) return null
	if (isEmptyDfa(dfa)) return Disjoint.init("assignability", pattern, length)

	const bounds = getLengthBounds(dfa)
	if (!bounds) return null

	const n = length.rule
	switch (length.kind) {
		case "minLength":
			return (
				bounds.max < n ? Disjoint.init("assignability", pattern, length)
				: bounds.min >= n ? pattern
				: null
			)
		case "maxLength":
			return (
				bounds.min > n ? Disjoint.init("assignability", pattern, length)
				: bounds.max <= n ? pattern
				: null
			)
		case "exactLength": {
			if (bounds.min === n && bounds.max === n) return pattern
			return acceptsExactLength(dfa, bounds, n) === false ?
					Disjoint.init("assignability", pattern, length)
				:	null
		}
		case "notEqualLength": {
			if (bounds.min === n && bounds.max === n)
				return Disjoint.init("assignability", pattern, length)
			return acceptsExactLength(dfa, bounds, n) === false ? pattern : null
		}
	}
}

const disjointOf = (node: BaseNode): Disjoint | undefined => {
	if (!node.is("intersection")) return
	const { inner } = node as Intersection.Node
	const patterns = inner.pattern
	if (!patterns?.length) return

	const lengthRef =
		inner.exactLength ??
		inner.maxLength ??
		inner.minLength ??
		inner.notEqualLength?.[0]
	if (patterns.length === 1 && !lengthRef) return

	let combined: SymbolicDfa | null = null
	let firstPattern: Pattern.Node | undefined
	for (const p of patterns) {
		const dfa = canonicalPatternDfa(p)
		if (!dfa) continue
		if (!combined) {
			combined = dfa
			firstPattern = p
			continue
		}
		const next = intersectDfa(combined, dfa, MAX_PRODUCT_STATES)
		if (!next) continue
		combined = next
		if (isEmptyDfa(combined))
			return Disjoint.init("assignability", firstPattern!, p)
	}
	if (!combined || !firstPattern || !lengthRef) return

	const bounds = getLengthBounds(combined)
	if (!bounds) return

	const minAllowed = Math.max(
		bounds.min,
		inner.exactLength?.rule ?? 0,
		inner.minLength?.rule ?? 0
	)
	const maxAllowed = Math.min(
		bounds.max,
		inner.exactLength?.rule ?? Number.POSITIVE_INFINITY,
		inner.maxLength?.rule ?? Number.POSITIVE_INFINITY
	)

	if (minAllowed > maxAllowed)
		return Disjoint.init("assignability", firstPattern, lengthRef)

	if (maxAllowed - minAllowed <= MAX_DISJOINT_LENGTH_SCAN) {
		const excluded = new Set(inner.notEqualLength?.map(e => e.rule) ?? [])
		for (let len = minAllowed; len <= maxAllowed; len++) {
			if (excluded.has(len)) continue
			if (acceptsExactLength(combined, bounds, len) !== false) return
		}
		return Disjoint.init("assignability", firstPattern, lengthRef)
	}
}

export { compileRegexToDfa, dfaAccepts } from "./automaton.ts"

export const patternAlgebra: PatternAlgebra = {
	reducePattern,
	reducePatternToRoot,
	pruneRedundantPatterns,
	intersectPatterns,
	intersectLength,
	disjointOf
}

export const installPatternAlgebra = (): void => {
	$ark.patterns = patternAlgebra
}

export const withPatternAlgebra = <t>(enabled: boolean, fn: () => t): t => {
	const previous = $ark.patterns
	const target = enabled ? patternAlgebra : undefined
	if (previous === target) return fn()
	$ark.patterns = target
	try {
		return fn()
	} finally {
		$ark.patterns = previous
	}
}
