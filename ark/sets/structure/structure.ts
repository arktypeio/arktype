import {
	$ark,
	assertDefaultValueAssignability,
	Disjoint,
	inProgress,
	markUnchecked,
	normalizeIndex,
	normalizeOrder,
	queueUnchecked,
	uncheckedQueued,
	writeDuplicateKeyMessage,
	type BaseNode,
	type BaseRoot,
	type BaseScope,
	type OptionalNode,
	type Structure,
	type nodeOfKind
} from "@ark/schema"
import { throwParseError, type Key } from "@ark/util"
import {
	flattenConstraints,
	flattenInner,
	intersectConstraints,
	sortSiblings
} from "../constraint.ts"
import type { setImplementationOf } from "../implement.ts"
import { intersectNodesRoot } from "../intersections.ts"

const intersectPropsAndIndex = <
	l extends nodeOfKind<"required"> | nodeOfKind<"optional">
>(
	l: l,
	r: nodeOfKind<"index">,
	$: BaseScope
): l | Disjoint | null => {
	const kind = l.required ? "required" : "optional"

	// a signature reading ctx can only decide a key it's traversing
	if (r.signature.allowsCtx || !r.signature.allowsUnused(l.key)) return null

	// a key's transforms apply in turn once each value allows its input
	const intersectValues = (lValue: BaseRoot, rValue: BaseRoot) =>
		lValue.alters && rValue.alters ?
			intersectNodesRoot(lValue._in, rValue._in, $)
		:	intersectNodesRoot(lValue, rValue, $)
	const value = intersectValues(l.value, r.value)
	// a default is a value of its key, which the signature checks as it would
	// one the data held
	if (l.is("optional") && l.hasDef()) {
		assertDefaultValueAssignability(
			value instanceof Disjoint ? $ark.kw.never.internal : r.value,
			l.default,
			l.key
		)
	}
	// a cyclic value a definition's key meets is decided once definitions close
	if (
		kind === "required" &&
		inProgress.definitions &&
		!(value instanceof Disjoint) &&
		value.is("alias")
	) {
		queueUnchecked(() => {
			const resolved = intersectValues(
				resolvedRoot(l.value),
				resolvedRoot(r.value)
			)
			if (resolved instanceof Disjoint)
				resolved.withPrefixKey(l.key, "optional").throw()
		}, `${l.id}&${r.id}`)
	}
	if (value instanceof Disjoint) {
		// absent, since one of the disjoint values rejects undefined
		return kind === "optional" ?
				($.node(
					"optional",
					{ key: l.key, value: $ark.kw.never.internal },
					{ reduced: true }
				) as l)
				// optional, since an index signature doesn't require the key
			:	value.withPrefixKey(l.key, "optional")
	}

	return null
}

const resolvedRoot = (node: BaseRoot): BaseRoot =>
	node.is("alias") ? node.resolution : node

// a number key names the same property as its string
const propertyOf = (key: Key): Key =>
	typeof key === "symbol" ? key : String(key)

const allowedKeys = new WeakMap<Structure.Node, BaseRoot>()

// a sequence declares its indices, and "reject" checks only string keys
export const allowedKeysOf = (node: Structure.Node): BaseRoot => {
	let keys = allowedKeys.get(node)
	if (!keys) {
		keys = node.keyof()
		if (node.sequence)
			keys = keys.rawOr($ark.kw.nonNegativeIntegerString.internal)
		if (node.undeclared === "reject") keys = keys.rawOr($ark.kw.symbol.internal)
		allowedKeys.set(node, keys)
	}
	return keys
}

// how many leading indices are checked one by one for a bound
const maxCountedIndices = 1024

// how many leading indices keys allow, or null if every index a sequence can
// have or if they allow more than are counted. A bound is only ever where keys
// reject an index, since one keys like /^\d+$/ allow past the count would make
// a longer array that's allowed disjoint
const allowedIndexCountOf = (
	keys: BaseRoot,
	sequence: nodeOfKind<"sequence">
): number | null => {
	if ($ark.kw.nonNegativeIntegerString.internal.extends(keys)) return null
	const max = Math.min(
		sequence.maxLength ?? maxCountedIndices,
		maxCountedIndices
	)
	let count = 0
	while (count < max && keys.allowsUnused(`${count}`)) count++
	if (count === sequence.maxLength) return null
	return count < maxCountedIndices || !keys.allowsUnused(`${count}`) ?
			count
		:	null
}

// the element at an index below a sequence's minLength
const requiredElementAt = (
	sequence: nodeOfKind<"sequence">,
	i: number
): BaseRoot => {
	const variadicEnd = sequence.preLen + sequence.minVariadicLength
	return (
		i < sequence.preLen ? sequence.prefix![i]
		: i < variadicEnd ? sequence.variadic!
		: sequence.postfix![i - variadicEnd]
	)
}

// narrows other's optional props, index signatures and sequence to the keys a
// structure with undeclared keys allows, with node on the left of a disjoint
// for each required key or element it doesn't
const narrowToKeysOf = (
	node: Structure.Node,
	other: Structure.Node,
	otherInner: {
		optional?: readonly OptionalNode[]
		index?: readonly nodeOfKind<"index">[]
		sequence?: nodeOfKind<"sequence">
	},
	derived: OptionalNode[],
	roots: BaseRoot[],
	$: BaseScope
): Disjoint => {
	const disjoint = new Disjoint()
	const keys = allowedKeysOf(node)
	const count =
		node.undeclared === "reject" && other.sequence ?
			allowedIndexCountOf(keys, other.sequence)
		:	null
	if (count !== null) {
		const sequence = other.sequence!
		if (sequence.minLength > count) {
			const value = requiredElementAt(sequence, count)
			disjoint.push(
				...Disjoint.init(
					"presence",
					$ark.kw.never.internal,
					value
				).withPrefixKey(count, "required")
			)
		}
		// as a length bound, 0 would be an exact length, which a union could
		// mistake for a discriminant of node, which needn't be an array
		else if (count === 0) {
			otherInner.sequence = $.node("sequence", {
				variadic: $ark.kw.never.internal
			})
		} else {
			roots.push(
				$.node("intersection", {
					proto: $.node("proto", { proto: Array }),
					// at least 1, so it doesn't reduce to an exact length
					maxLength: $.node("maxLength", { rule: count }) as never
				})
			)
		}
	}
	for (const k of other.requiredKeys) {
		if (keys.allowsUnused(k)) continue
		disjoint.add("presence", $ark.kw.never.internal, other.byKey[k]!.value, {
			path: [k],
			undeclared: node.handlesUndeclared
		})
	}
	if (otherInner.optional) {
		otherInner.optional = otherInner.optional.filter(n =>
			keys.allowsUnused(n.key)
		)
	}
	if (otherInner.index) {
		otherInner.index = otherInner.index.flatMap(n => {
			if (n.signature.extends(keys)) return n
			const overlap = intersectNodesRoot(keys, n.signature, $)
			if (overlap instanceof Disjoint) return []
			const normalized = normalizeIndex(overlap, n.value, $)
			// an index's value, which a loose scope doesn't widen
			for (const prop of normalized.required ?? [])
				derived.push($.node("optional", prop.inner, { reduced: true }))
			derived.push(...(normalized.optional ?? []))
			return normalized.index ?? []
		})
	}
	return disjoint
}

export const structure: setImplementationOf<Structure.Declaration> = {
	sort: inner => {
		if (inner.required) inner.required = sortSiblings(inner.required)
		if (inner.optional) inner.optional = sortSiblings(inner.optional)
		if (inner.index) inner.index = sortSiblings(inner.index)
		normalizeOrder(inner)
	},
	intersections: {
		structure: (l, r, ctx) => {
			const lInner = { ...l.inner }
			const rInner = { ...r.inner }
			const disjointResult = new Disjoint()
			// props an index signature narrows to once the other side's keys
			// are known. they can't be added to the side they came from, where
			// a prop with the same key would never be merged with them
			const lDerived: OptionalNode[] = []
			const rDerived: OptionalNode[] = []
			// length bounds on an array a closed structure narrows
			const roots: BaseRoot[] = []
			if (l.handlesUndeclared) {
				disjointResult.push(
					...narrowToKeysOf(l, r, rInner, rDerived, roots, ctx.$)
				)
			}
			if (r.handlesUndeclared) {
				disjointResult.push(
					...narrowToKeysOf(r, l, lInner, lDerived, roots, ctx.$).invert()
				)
			}

			// as a spread would, keys keep l's order and r's new keys follow
			const baseInner: Structure.Inner.mutable =
				l.props.length || r.props.length ?
					{ order: [...l.keyOrder, ...r.keyOrder] }
				:	{}

			if (l.undeclared || r.undeclared) {
				baseInner.undeclared =
					l.undeclared === "reject" || r.undeclared === "reject" ? "reject"
					: l.undeclared === "delete" || r.undeclared === "delete" ? "delete"
					: "ignore"
			}

			const childIntersectionResult = intersectConstraints({
				kind: "structure",
				baseInner,
				// an inner the other side didn't narrow is its node's
				l:
					r.handlesUndeclared ?
						flattenConstraints(lInner)
					:	flattenInner(l.inner),
				// l's derived props precede r's constraints to meet them as l operands
				r: [
					...lDerived,
					...(l.handlesUndeclared ?
						flattenConstraints(rInner)
					:	flattenInner(r.inner)),
					...rDerived
				],
				roots,
				ctx
			})

			if (childIntersectionResult instanceof Disjoint)
				disjointResult.push(...childIntersectionResult)

			if (disjointResult.length) return disjointResult

			// a prop meets the other side's index signatures as in one literal
			if ((l.index && r.props.length) || (r.index && l.props.length)) {
				const uncheckedBefore = uncheckedQueued()
				const result =
					structure.reduce!(
						(childIntersectionResult as Structure.Node).inner,
						ctx.$
					) ?? childIntersectionResult
				if (
					uncheckedQueued() > uncheckedBefore &&
					!(result instanceof Disjoint)
				)
					markUnchecked(result as BaseNode)
				return result
			}

			return childIntersectionResult
		}
	},
	reduce: (inner, $) => {
		if (!inner.required && !inner.optional) return

		const uncheckedBefore = uncheckedQueued()
		const seen = new Set<Key>()
		let updated = false
		const newOptionalProps: OptionalNode[] =
			inner.optional ? [...inner.optional] : []

		// required keys precede optional ones, each checked for duplicates and
		// against index signatures
		const required = inner.required ?? []
		const props = inner.optional ? [...required, ...inner.optional] : required
		for (let i = 0; i < props.length; i++) {
			const prop = props[i]
			const key = propertyOf(prop.key)
			if (seen.has(key)) throwParseError(writeDuplicateKeyMessage(prop.key))
			seen.add(key)
			if (!inner.index) continue
			for (const index of inner.index) {
				const intersection = intersectPropsAndIndex(prop, index, $)
				if (intersection instanceof Disjoint) return intersection
				// only an optional prop narrows to a new node
				if (intersection !== null) {
					newOptionalProps[i - required.length] = intersection as OptionalNode
					updated = true
				}
			}
		}

		if (updated) {
			const reduced = $.node(
				"structure",
				{ ...inner, optional: newOptionalProps },
				{ reduced: true }
			)
			if (uncheckedQueued() > uncheckedBefore) markUnchecked(reduced)
			return reduced
		}
	}
}
