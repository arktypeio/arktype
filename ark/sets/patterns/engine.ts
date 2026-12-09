import {
	$ark,
	Disjoint,
	hasFastPatternTest,
	type BaseConstraint,
	type BaseNode,
	type BaseRoot,
	type BaseScope,
	type ExactLength,
	type Intersection,
	type IntersectionContext,
	type MaxLength,
	type MinLength,
	type NotEqualLength,
	type Pattern,
	type PatternAlgebra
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

const compiledByPattern = new WeakMap<Pattern.Node, SymbolicDfa | null>()
const canonicalByPattern = new WeakMap<Pattern.Node, SymbolicDfa | null>()
const boundsByDfa = new WeakMap<SymbolicDfa, LengthBounds | null>()
// per-scope canonical PatternNode interning keyed by Myhill-Nerode minimal UTF-16 DFA
const internedByScope = new WeakMap<BaseScope, Map<string, Pattern.Node>>()

const MAX_CANONICAL_EMIT_LENGTH = 512
const MAX_DISJOINT_LENGTH_SCAN = 256

export const compilePatternNode = (node: Pattern.Node): SymbolicDfa | null => {
	let cached = compiledByPattern.get(node)
	if (cached === undefined) {
		cached = compileRegexToDfa(node.rule, node.flags)
		compiledByPattern.set(node, cached)
	}
	return cached
}

// returns the unique Myhill-Nerode canonical minimal UTF-16 DFA for a PatternNode
const canonicalPatternDfa = (node: Pattern.Node): SymbolicDfa | null => {
	let cached = canonicalByPattern.get(node)
	if (cached === undefined) {
		const raw = compilePatternNode(node)
		cached = raw ? canonicalizeDfa(raw) : null
		canonicalByPattern.set(node, cached)
	}
	return cached
}

const getLengthBounds = (dfa: SymbolicDfa): LengthBounds | null => {
	let cached = boundsByDfa.get(dfa)
	if (cached === undefined) {
		cached = lengthBoundsOf(dfa)
		boundsByDfa.set(dfa, cached)
	}
	return cached
}

const getScopeInternMap = ($: BaseScope): Map<string, Pattern.Node> => {
	let map = internedByScope.get($)
	if (!map) {
		map = new Map()
		internedByScope.set($, map)
	}
	return map
}

const combinePatternDfas = (
	patterns: readonly Pattern.Node[]
): SymbolicDfa | null => {
	let combined: SymbolicDfa | null = null
	for (const p of patterns) {
		const dfa = canonicalPatternDfa(p)
		if (!dfa) return null
		if (!combined) {
			combined = dfa
			continue
		}
		const next = intersectDfa(combined, dfa, MAX_PRODUCT_STATES)
		if (!next) return null
		combined = next
	}
	return combined ? minimizeDfa(combined) : null
}

const reducePattern = (
	inner: Pattern.Inner,
	$: BaseScope
): Pattern.Node | undefined => {
	const raw = compileRegexToDfa(inner.rule, inner.flags)
	if (!raw) return undefined

	const canon = canonicalizeDfa(raw)
	if (!canon) return undefined

	// universal, empty, and single-string patterns reduce to string / never / unit at intersection level
	if (
		isUniversalDfa(canon) ||
		isEmptyDfa(canon) ||
		singleStringOf(canon) !== null
	)
		return undefined

	const key = canonicalDfaKey(canon)
	const interned = getScopeInternMap($)
	const isFast = hasFastPatternTest(inner.rule, inner.flags)

	if (!isFast) {
		const existing = interned.get(key)
		if (existing) return existing
	}

	// preserve builtin regexes with dedicated fast runtime validators (isUuid, isIpv4, etc.)
	// while still interning them so equivalent user regexes share the fast node
	if (isFast) {
		const fastNode = $.node("pattern", inner, { reduced: true })
		interned.set(key, fastNode)
		return fastNode
	}

	// emit from raw u DFA when u-mode is cleaner, or from canonical UTF-16 DFA;
	// only rewrite rule when emitted canonical regex is at least as compact as input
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

	const node = $.node("pattern", chosen, { reduced: true })
	interned.set(key, node)
	return node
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

const samePattern = (l: Pattern.Node, r: Pattern.Node): boolean | undefined => {
	const dfaL = canonicalPatternDfa(l)
	const dfaR = canonicalPatternDfa(r)
	if (!dfaL || !dfaR) return false
	return canonicalDfaKey(dfaL) === canonicalDfaKey(dfaR)
}

const sameIntersectionPatterns = (
	l: readonly Pattern.Node[],
	r: readonly Pattern.Node[]
): boolean | undefined => {
	if (l.length === 1 && r.length === 1) {
		if (l[0].rule === r[0].rule && l[0].flags === r[0].flags) return true
		return samePattern(l[0], r[0])
	}
	const dfaL = combinePatternDfas(l)
	const dfaR = combinePatternDfas(r)
	if (!dfaL || !dfaR) return undefined
	return canonicalDfaKey(dfaL) === canonicalDfaKey(dfaR)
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
			if (!next) continue
			rest = next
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
	const interned = getScopeInternMap(ctx.$)
	const existing = interned.get(key)
	if (existing) return existing

	// if both operands were u-mode, prefer emitting from their u-mode product
	// when cleaner than expanded UTF-16 surrogate pairs
	const maxLen = Math.max(
		MAX_CANONICAL_EMIT_LENGTH,
		(l.rule.length + r.rule.length) * 2
	)
	const rawL = compilePatternNode(l)
	const rawR = compilePatternNode(r)
	let emitted =
		rawL?.unicode && rawR?.unicode ?
			(() => {
				const uProd = intersectDfa(rawL, rawR, MAX_PRODUCT_STATES)
				return uProd ? emitDfaRegex(minimizeDfa(uProd), maxLen) : null
			})()
		:	null
	emitted ??= emitDfaRegex(minProd, maxLen)
	if (emitted) {
		const node = ctx.$.node("pattern", emitted, { reduced: true })
		interned.set(key, node)
		return node
	}

	return null
}

type LengthConstraintNode =
	| ExactLength.Node
	| MaxLength.Node
	| MinLength.Node
	| NotEqualLength.Node

const intersectLength = (
	pattern: Pattern.Node,
	length: LengthConstraintNode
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
			const ok = acceptsExactLength(dfa, bounds, n)
			return ok === false ?
					Disjoint.init("assignability", pattern, length)
				:	null
		}
		case "notEqualLength": {
			if (bounds.min === n && bounds.max === n)
				return Disjoint.init("assignability", pattern, length)
			const ok = acceptsExactLength(dfa, bounds, n)
			return ok === false ? pattern : null
		}
	}
}

const disjointOf = (node: BaseNode): Disjoint | undefined => {
	if (!node.is("intersection")) return
	const { inner } = node as Intersection.Node
	const patterns = inner.pattern
	if (!patterns || patterns.length === 0) return

	const hasLengthBound = Boolean(
		inner.exactLength ||
		inner.minLength ||
		inner.maxLength ||
		inner.notEqualLength?.length
	)
	if (patterns.length === 1 && !hasLengthBound) return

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
	if (!combined || !firstPattern || !hasLengthBound) return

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
	const lengthRef =
		inner.exactLength ??
		inner.maxLength ??
		inner.minLength ??
		inner.notEqualLength?.[0]

	if (minAllowed > maxAllowed)
		return Disjoint.init("assignability", firstPattern, lengthRef!)

	if (maxAllowed - minAllowed <= MAX_DISJOINT_LENGTH_SCAN) {
		const excluded = new Set(inner.notEqualLength?.map(e => e.rule) ?? [])
		let anyAccepted = false
		for (let len = minAllowed; len <= maxAllowed; len++) {
			if (excluded.has(len)) continue
			const ok = acceptsExactLength(combined, bounds, len)
			if (ok !== false) {
				anyAccepted = true
				break
			}
		}
		if (!anyAccepted)
			return Disjoint.init("assignability", firstPattern, lengthRef!)
	}
}

export { compileRegexToDfa, dfaAccepts } from "./automaton.ts"

export const patternAlgebra: PatternAlgebra = {
	reducePattern,
	reducePatternToRoot,
	samePattern,
	sameIntersectionPatterns,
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
