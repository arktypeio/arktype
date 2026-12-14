import { keywords } from "arktype"
import {
	ArkErrors,
	hasArkKind,
	type BaseRoot,
	type NodeKind,
	type nodeOfKind
} from "arktype/schema"
import {
	defineValue,
	hasKey,
	throwError,
	throwInternalError,
	unset
} from "arktype/util"
import * as fc from "fast-check"
import {
	extractLengthBounds,
	getPossiblyWeightedArray,
	isArrayIndexKey,
	spreadVariadicElements
} from "./arbitraries/array.ts"
import { buildDomainArbitrary } from "./arbitraries/domain.ts"
import { buildCyclicArbitrary, hasFiniteMember } from "./arbitraries/object.ts"
import { buildProtoArbitrary } from "./arbitraries/proto.ts"
import type { Ctx } from "./fastCheckContext.ts"

export const buildArbitrary = (
	node: nodeOfKind<NodeKind>,
	ctx: Ctx
): fc.Arbitrary<unknown> => {
	if (node.hasAlias && !ctx.tieStack.length)
		return buildCyclicArbitrary(node, () => buildArbitrary(node, ctx), ctx)
	switch (node.kind) {
		case "intersection": {
			ctx.seenIntersectionIds[node.id] = true
			const added = !ctx.activeIds.has(node.id)
			ctx.activeIds.add(node.id)
			try {
				// unknown and narrowed unknown are intersections with no basis;
				// a basis-less intersection with a structure still constrains object/array shape
				const basisArbitrary =
					node.basis === null ?
						node.structure ?
							buildStructureArbitrary(node, ctx)
						:	fc.anything()
					: node.basis.kind === "domain" ?
						buildDomainArbitrary[node.basis.domain](node, ctx)
					:	buildProtoArbitrary(node.basis.proto, node, ctx)

				// generated around the values a != excludes or a narrow filters
				const excluded = [
					...(node.inner.notEqual ?? []),
					...(node.inner.notEqualLength ?? [])
				]
				const predicates = node.inner.predicate ?? []
				const intersectionArbitrary =
					excluded.length || predicates.length ?
						basisArbitrary.filter(
							data =>
								excluded.every(ex => ex.tAllows(data as never)) &&
								predicates.every(pred => pred.allows(data as never))
						)
					:	basisArbitrary

				ctx.arbitrariesByIntersectionId[node.id] = intersectionArbitrary

				return intersectionArbitrary
			} finally {
				if (added) ctx.activeIds.delete(node.id)
			}
		}
		case "domain":
			if (node.domain in buildDomainArbitrary)
				return buildDomainArbitrary[node.domain](node, ctx)

			return throwInternalError(`${node.domain} is not supported`)
		case "union": {
			if (!node.children.length)
				throwError("Cannot generate values for an unsatisfiable type ('never')")
			if (!ctx.tieStack.length) {
				return fc.oneof(
					...node.children.map(child => buildArbitrary(child, ctx))
				)
			}
			ctx.seenIntersectionIds[node.id] = true
			// past maxDepth, oneof only takes its first branch, so branches that
			// can't recurse (or can terminate without recursing into an active cycle) come first
			const added = !ctx.activeIds.has(node.id)
			ctx.activeIds.add(node.id)
			try {
				// drop branches that have no finite member at all so oneof never picks them
				const finiteChildren = node.children.filter(child =>
					hasFiniteMember(child, new Set())
				)
				const branches =
					finiteChildren.length ? finiteChildren : [...node.children]
				const unionArbitrary = fc.oneof(
					{ maxDepth: 4, depthIdentifier: ctx.depthIdentifier },
					...[...branches]
						.sort(
							(l, r) =>
								branchRecursionRank(l, ctx) - branchRecursionRank(r, ctx)
						)
						.map(child => buildArbitrary(child, ctx))
				)
				ctx.arbitrariesByIntersectionId[node.id] = unionArbitrary
				return unionArbitrary
			} finally {
				if (added) ctx.activeIds.delete(node.id)
			}
		}
		case "unit":
			return fc.constant(node.unit)
		case "proto":
			return buildProtoArbitrary(node.proto, node, ctx)
		case "structure":
			return buildStructureArbitrary(node as never, ctx)
		case "index":
			return buildIndexSignatureArbitrary([node], ctx)
		case "required":
		case "optional":
			return buildArbitrary(node.value as never, ctx)
		case "morph":
			return buildMorphArbitrary(node, ctx)
		case "alias":
			if (ctx.tieStack.length < 1)
				throwInternalError("Tie has not been initialized")

			const tie = ctx.tieStack[ctx.tieStack.length - 1]

			const id = node.resolution.id

			// a synthetic alias's resolution isn't among the children, so it's built here
			if (!(id in ctx.seenIntersectionIds)) {
				ctx.seenIntersectionIds[id] = true
				ctx.arbitrariesByIntersectionId[id] = buildArbitrary(
					node.resolution as never,
					ctx
				)
			}

			return tie(id)
	}
	throwInternalError(`${node.kind} is not supported`)
}

export const buildStructureArbitrary = (
	node: nodeOfKind<"intersection">,
	ctx: Ctx
): fc.Arbitrary<unknown> => {
	const structure = node.structure

	if (node.basis?.is("domain") || (!node.basis && !structure?.sequence)) {
		if (structure === undefined)
			throwInternalError("Expected a structure node.")

		if (!hasKey(structure, "index") || !structure.index)
			return buildObjectArbitrary(structure, ctx)

		const indexArbitrary = buildIndexSignatureArbitrary(
			structure.index,
			ctx,
			structure.undeclared
		)
		if (!structure.props.length) return indexArbitrary

		// declared props replace index keys that share their name
		return fc
			.tuple(indexArbitrary, buildObjectArbitrary(structure, ctx))
			.map(([indexed, declared]) => {
				const result: Record<PropertyKey, unknown> =
					Object.getPrototypeOf(declared) === null ? Object.create(null) : {}
				for (const key of Reflect.ownKeys(indexed))
					defineValue(result, key, indexed[key as never])
				for (const prop of structure.props) delete result[prop.key]
				for (const key of Reflect.ownKeys(declared))
					defineValue(result, key, declared[key as never])
				return result
			})
	}

	const seq = structure?.sequence
	const fcArrayConstraints: fc.ArrayConstraints = {}
	if (seq) {
		if (seq.minLength > 0) fcArrayConstraints.minLength = seq.minLength
		if (seq.maxLength !== null) fcArrayConstraints.maxLength = seq.maxLength
	}
	if (node.inner.exactLength) {
		fcArrayConstraints.minLength = Math.max(
			fcArrayConstraints.minLength ?? 0,
			node.inner.exactLength.rule
		)
		fcArrayConstraints.maxLength =
			fcArrayConstraints.maxLength !== undefined ?
				Math.min(fcArrayConstraints.maxLength, node.inner.exactLength.rule)
			:	node.inner.exactLength.rule
	}
	if (node.inner.minLength) {
		fcArrayConstraints.minLength = Math.max(
			fcArrayConstraints.minLength ?? 0,
			node.inner.minLength.rule
		)
	}
	if (node.inner.maxLength) {
		fcArrayConstraints.maxLength =
			fcArrayConstraints.maxLength !== undefined ?
				Math.min(fcArrayConstraints.maxLength, node.inner.maxLength.rule)
			:	node.inner.maxLength.rule
	}

	const clampMaxLength = (bound: number) => {
		fcArrayConstraints.maxLength =
			fcArrayConstraints.maxLength !== undefined ?
				Math.min(fcArrayConstraints.maxLength, bound)
			:	bound
	}

	const universalIndexes: nodeOfKind<"index">[] = []
	const selectiveIndexes: nodeOfKind<"index">[] = []
	for (const idx of structure?.index ?? []) {
		if (matchesAllStrings(idx.signature)) universalIndexes.push(idx)
		else if (!isSymbolOnly(idx.signature)) selectiveIndexes.push(idx)
	}

	let universalValue: BaseRoot | undefined
	if (universalIndexes.length) {
		universalValue = universalIndexes
			.slice(1)
			.reduce(
				(acc, idx) => acc.intersect(idx.value).toNeverIfDisjoint(),
				universalIndexes[0].value
			)
		if (universalValue.isNever()) clampMaxLength(0)
		else if (seq) {
			for (const el of seq.prefix ?? []) {
				if (el.intersect(universalValue).toNeverIfDisjoint().isNever()) {
					throwError(
						"No array element satisfies the intersected index signature constraints."
					)
				}
			}
			for (const el of seq.postfix ?? []) {
				if (el.intersect(universalValue).toNeverIfDisjoint().isNever()) {
					if (!seq.maybes.length) {
						throwError(
							"No array element satisfies the intersected index signature constraints."
						)
					}
					clampMaxLength(seq.preLen + seq.maybes.length)
					break
				}
			}
			for (let m = 0; m < seq.maybes.length; m++) {
				if (
					seq.maybes[m].intersect(universalValue).toNeverIfDisjoint().isNever()
				) {
					clampMaxLength(seq.preLen + m)
					break
				}
			}
			if (
				seq.variadic &&
				seq.variadic.intersect(universalValue).toNeverIfDisjoint().isNever()
			)
				clampMaxLength(seq.preLen + seq.maybes.length + seq.postLen)
		}
	}

	const effectiveElement = (el: BaseRoot): BaseRoot =>
		universalValue ? el.intersect(universalValue).toNeverIfDisjoint() : el

	let lengthProp: nodeOfKind<"required" | "optional"> | undefined
	const indexProps: IndexedArrayProp[] = []
	const extraProps: nodeOfKind<"required" | "optional">[] = []
	const forbiddenLengths = new Set<number>()
	const declaredIndexKeys = new Set<number>()

	const applyIndexConstraint = (
		index: number,
		optional: boolean,
		declared: BaseRoot
	) => {
		if (declared.isNever()) {
			if (!optional) {
				throwError(
					`No array element at index ${index} satisfies the intersected constraints.`
				)
			}
			clampMaxLength(index)
			return
		}
		if (!optional) {
			fcArrayConstraints.minLength = Math.max(
				fcArrayConstraints.minLength ?? 0,
				index + 1
			)
		}
		if (!seq) {
			const value = effectiveElement(declared) as nodeOfKind<NodeKind>
			if (value.isNever()) {
				if (!optional) {
					throwError(
						`No array element at index ${index} satisfies the intersected constraints.`
					)
				}
				clampMaxLength(index)
				return
			}
			indexProps.push({ index, optional, value, declared })
			return
		}
		const leadingLen = seq.preLen + seq.maybes.length
		if (index < leadingLen) {
			const baseEl =
				index < seq.preLen ? seq.prefix![index] : seq.maybes[index - seq.preLen]
			const value = declared
				.intersect(effectiveElement(baseEl))
				.toNeverIfDisjoint() as nodeOfKind<NodeKind>
			if (value.isNever()) {
				if (!optional) {
					throwError(
						`No array element at index ${index} satisfies the intersected constraints.`
					)
				}
				clampMaxLength(index)
				return
			}
			indexProps.push({ index, optional, value, declared })
			return
		}
		if (!seq.variadic) return

		const varValue = declared
			.intersect(effectiveElement(seq.variadic))
			.toNeverIfDisjoint() as nodeOfKind<NodeKind>
		if (varValue.isNever()) clampMaxLength(index + seq.postLen)

		let hasSatisfiablePostfix = false
		const minVarLen = leadingLen + seq.postLen
		for (let p = 0; p < seq.postLen; p++) {
			const collidingLength = index - p + seq.postLen
			if (collidingLength < minVarLen) continue
			const postValue = declared
				.intersect(effectiveElement(seq.postfix![p]))
				.toNeverIfDisjoint()
			if (postValue.isNever()) forbiddenLengths.add(collidingLength)
			else hasSatisfiablePostfix = true
		}

		if (varValue.isNever() && !hasSatisfiablePostfix) {
			if (!optional) {
				throwError(
					`No array element at index ${index} satisfies the intersected constraints.`
				)
			}
			clampMaxLength(index)
			return
		}
		indexProps.push({ index, optional, value: varValue, declared })
	}

	for (const prop of structure?.props ?? []) {
		if (prop.key === "length") {
			lengthProp = prop
			const bounds = extractLengthBounds(prop.value as never)
			if (bounds.unsatisfiable)
				throwError(`No array length satisfies ${prop.value.expression}.`)
			if (bounds.min !== undefined) {
				fcArrayConstraints.minLength = Math.max(
					fcArrayConstraints.minLength ?? 0,
					bounds.min
				)
			}
			if (bounds.max !== undefined) clampMaxLength(bounds.max)
		} else if (isArrayIndexKey(prop.key)) {
			const index = Number(prop.key)
			declaredIndexKeys.add(index)
			const declared = indexedValueOf(structure?.index, prop) as BaseRoot
			applyIndexConstraint(index, prop.optional, declared)
		} else extraProps.push(prop)
	}

	const scanSelectiveIndexes = (scanHi: number) => {
		for (let i = 0; i < scanHi; i++) {
			if (
				fcArrayConstraints.maxLength !== undefined &&
				i >= fcArrayConstraints.maxLength
			)
				break
			if (declaredIndexKeys.has(i)) continue
			const key = String(i)
			let matched: BaseRoot | undefined
			for (const idx of selectiveIndexes) {
				if (!idx.signature.allows(key)) continue
				matched =
					matched ? matched.intersect(idx.value).toNeverIfDisjoint() : idx.value
			}
			if (matched) applyIndexConstraint(i, true, matched)
		}
	}

	const maxReasonableArrayLength = 10_000
	if (!lengthProp && selectiveIndexes.length) {
		const scanHi = Math.min(
			fcArrayConstraints.maxLength ?? (fcArrayConstraints.minLength ?? 0) + 10,
			maxReasonableArrayLength
		)
		scanSelectiveIndexes(scanHi)
		if (fcArrayConstraints.maxLength === undefined)
			fcArrayConstraints.maxLength = scanHi
	}

	if (forbiddenLengths.size) {
		let lo = fcArrayConstraints.minLength ?? 0
		while (forbiddenLengths.has(lo)) lo++
		if (lo > 0 || fcArrayConstraints.minLength !== undefined)
			fcArrayConstraints.minLength = lo
		if (fcArrayConstraints.maxLength !== undefined) {
			let hi = fcArrayConstraints.maxLength
			while (hi >= lo && forbiddenLengths.has(hi)) hi--
			fcArrayConstraints.maxLength = hi
		}
	}

	if (
		fcArrayConstraints.minLength !== undefined &&
		fcArrayConstraints.maxLength !== undefined &&
		fcArrayConstraints.minLength > fcArrayConstraints.maxLength
	) {
		throwError(
			`No array length satisfies constraints (${fcArrayConstraints.minLength}..${fcArrayConstraints.maxLength}).`
		)
	}

	if ((fcArrayConstraints.minLength ?? 0) > maxReasonableArrayLength) {
		throwError(
			`Cannot generate array with minLength ${fcArrayConstraints.minLength} (exceeds maximum ${maxReasonableArrayLength}).`
		)
	}

	const sequenceArbitraryOf =
		seq && sequenceArbitraryFor(seq, ctx, universalValue)
	let untypedElementArbitrary: fc.Arbitrary<unknown> | undefined
	const buildArrOf = (
		constraints: fc.ArrayConstraints
	): fc.Arbitrary<unknown[]> => {
		if (constraints.maxLength === 0) return fc.tuple()
		if (sequenceArbitraryOf) return sequenceArbitraryOf(constraints)
		untypedElementArbitrary ??=
			universalValue && !universalValue.isNever() ?
				buildArbitrary(universalValue as never, ctx)
			:	fc.anything()
		return fc.array(untypedElementArbitrary, constraints)
	}

	let arrArbitrary: fc.Arbitrary<unknown[]>
	if (lengthProp) {
		const lengthValue = lengthProp.value
		const lo = fcArrayConstraints.minLength ?? 0
		const searchHi = Math.min(
			fcArrayConstraints.maxLength ?? maxReasonableArrayLength,
			maxReasonableArrayLength
		)
		// lengths within 256 of the lowest are preferred, but sparse ones, e.g.
		// `number % 500`, are searched for up to the maximum
		let validLengths: number[] = []
		for (
			let len = lo;
			len <= searchHi &&
			validLengths.length < 32 &&
			(len <= lo + 256 || !validLengths.length);
			len++
		) {
			if (!forbiddenLengths.has(len) && lengthValue.allows(len))
				validLengths.push(len)
		}
		if (selectiveIndexes.length && validLengths.length) {
			scanSelectiveIndexes(validLengths[validLengths.length - 1])
			validLengths = validLengths.filter(
				len =>
					len >= (fcArrayConstraints.minLength ?? 0) &&
					(fcArrayConstraints.maxLength === undefined ||
						len <= fcArrayConstraints.maxLength) &&
					!forbiddenLengths.has(len)
			)
		}
		if (!validLengths.length) {
			throwError(
				`No array length within ${lo}..${searchHi} satisfies ${lengthValue.expression}.`
			)
		}
		// each length's arbitrary is built here, once, rather than in a .chain
		// at generation time: there the tie stack is empty, so a cyclic
		// element would rebuild its whole letrec, unbounded by maxDepth, per value.
		// In a cycle, only the shortest few lengths are offered, and past
		// maxDepth oneof takes the shortest, so nesting stays small
		const lengths =
			ctx.tieStack.length ? validLengths.slice(0, 4) : validLengths
		const byLength = lengths.map(len =>
			buildArrOf({ minLength: len, maxLength: len })
		)
		arrArbitrary =
			byLength.length === 1 ? byLength[0]
			: ctx.tieStack.length ?
				fc.oneof(
					{ maxDepth: 4, depthIdentifier: ctx.depthIdentifier },
					...byLength
				)
			:	fc.oneof(...byLength)
	} else {
		const lo = fcArrayConstraints.minLength ?? 0
		const hi = fcArrayConstraints.maxLength
		const holes = [...forbiddenLengths]
			.filter(l => l > lo && (hi === undefined || l < hi))
			.sort((a, b) => a - b)
		if (!holes.length) arrArbitrary = buildArrOf(fcArrayConstraints)
		else {
			const intervals: fc.ArrayConstraints[] = []
			let start = lo
			for (const hole of holes) {
				if (start <= hole - 1)
					intervals.push({ minLength: start, maxLength: hole - 1 })
				start = hole + 1
			}
			if (hi === undefined || start <= hi) {
				intervals.push(
					hi !== undefined ?
						{ minLength: start, maxLength: hi }
					:	{ minLength: start }
				)
			}
			const byInterval = intervals.map(c => buildArrOf(c))
			arrArbitrary =
				byInterval.length === 1 ? byInterval[0]
				: ctx.tieStack.length ?
					fc.oneof(
						{ maxDepth: 4, depthIdentifier: ctx.depthIdentifier },
						...byInterval
					)
				:	fc.oneof(...byInterval)
		}
	}

	if (indexProps.length) {
		// an index prop's value is only generated once the array is known to
		// reach it: generating it unconditionally recursed forever through a
		// cyclic value, and omitting it afterwards meant truncating the array,
		// which broke its length prop, prefix or postfix
		const postfix = seq?.variadic ? (seq.postfix ?? []) : []
		const leadingLen = seq ? seq.preLen + seq.maybes.length : 0
		const minVarLen = leadingLen + postfix.length
		const arbByNodeId = new Map<string, fc.Arbitrary<unknown>>()
		const cachedBuild = (n: nodeOfKind<NodeKind>) => {
			let arb = arbByNodeId.get(n.id)
			if (!arb) {
				arb = buildArbitrary(n, ctx)
				arbByNodeId.set(n.id, arb)
			}
			return arb
		}
		const indexArbitraries = indexProps.map(
			({ index, value, declared }): IndexArbitraries => ({
				index,
				arbitrary: value.isNever() ? undefined : cachedBuild(value),
				// which postfix element an index lands on depends on the array's
				// length, so its value is also built against each postfix element
				// it can land on (undefined where they're disjoint: forbiddenLengths
				// above keeps the index off those)
				postfixArbitraries: postfix.map((element, p) => {
					if (index - p < leadingLen) return
					const atPostfix = declared
						.intersect(effectiveElement(element))
						.toNeverIfDisjoint()
					return atPostfix.isNever() ? undefined : (
							cachedBuild(atPostfix as never)
						)
				})
			})
		)
		const elementArbitraryAt = (
			{ index, arbitrary, postfixArbitraries }: IndexArbitraries,
			length: number
		): fc.Arbitrary<unknown> => {
			const p =
				postfix.length && length >= minVarLen ?
					index - (length - postfix.length)
				:	-1
			if (p < 0) {
				return (
					arbitrary ??
					throwInternalError(
						`Index ${index} of a length ${length} array lands on a disjoint element.`
					)
				)
			}
			return (
				postfixArbitraries[p] ??
				throwInternalError(
					`Index ${index} of a length ${length} array lands on a disjoint postfix element.`
				)
			)
		}
		arrArbitrary = arrArbitrary.chain(arr => {
			const present = indexArbitraries.filter(({ index }) => index < arr.length)
			if (!present.length) return fc.constant(arr)
			return fc
				.tuple(...present.map(prop => elementArbitraryAt(prop, arr.length)))
				.map(values => {
					const out = [...arr]
					for (let i = 0; i < present.length; i++)
						out[present[i].index] = values[i]
					return out
				})
		})
	}

	if (extraProps.length) {
		// Array.prototype keys like `toString` / `valueOf` / `constructor` are
		// always present via inheritance, so an optional prop whose value rejects
		// the inherited prototype member must be written as an own property
		const forceRequired = new Set<PropertyKey>()
		for (const prop of extraProps) {
			const value = indexedValueOf(structure?.index, prop)
			if (
				prop.optional &&
				typeof prop.key === "string" &&
				prop.key in emptyArray &&
				!value.allows(emptyArray[prop.key as never] as never)
			) {
				if (value.isNever()) {
					throwError(
						`No array value satisfies property '${prop.key}' (inherited from Array.prototype).`
					)
				}
				forceRequired.add(prop.key)
			}
		}
		const objectArbitrary = buildPropsArbitrary(
			extraProps,
			structure?.index,
			ctx,
			forceRequired
		)
		return fc.tuple(arrArbitrary, objectArbitrary).map(([arr, record]) => {
			const out = [...arr]
			for (const key of Reflect.ownKeys(record))
				defineValue(out, key, record[key as never])
			return out
		})
	}

	return arrArbitrary
}

const emptyArray: unknown[] = []

const matchesAllStrings = (signature: BaseRoot): boolean =>
	signature.is("domain") ? signature.domain === "string"
	: signature.is("union") ?
		signature.children.some(child => matchesAllStrings(child as never))
	:	false

const isSymbolOnly = (signature: BaseRoot): boolean =>
	signature.is("domain") ? signature.domain === "symbol"
	: signature.is("unit") ? typeof signature.unit === "symbol"
	: signature.is("union") ?
		signature.children.every(child => isSymbolOnly(child as never))
	: signature.is("intersection") ?
		signature.basis !== null && isSymbolOnly(signature.basis as never)
	:	false

type IndexArbitraries = {
	index: number
	arbitrary: fc.Arbitrary<unknown> | undefined
	postfixArbitraries: (fc.Arbitrary<unknown> | undefined)[]
}

type IndexedArrayProp = {
	index: number
	optional: boolean
	/** the prop's value intersected with the element before any postfix */
	value: nodeOfKind<NodeKind>
	declared: BaseRoot
}

const branchRecursionRank = (branch: nodeOfKind<NodeKind>, ctx: Ctx): number =>
	!branch.hasAlias ? 0
	: hasFiniteMember(branch, new Set(ctx.activeIds)) ? 1
	: 2

export const buildObjectArbitrary = (
	node: nodeOfKind<"structure">,
	ctx: Ctx
): fc.Arbitrary<Record<string, unknown>> =>
	buildPropsArbitrary(node.props, node.index, ctx)

const emptyObject: Record<string, unknown> = {}

const buildPropsArbitrary = (
	props: readonly nodeOfKind<"required" | "optional">[],
	indexNodes: readonly nodeOfKind<"index">[] | undefined,
	ctx: Ctx,
	forceRequired?: ReadonlySet<PropertyKey>
): fc.Arbitrary<Record<string, unknown>> => {
	const requiredKeys: PropertyKey[] = []
	const arbitrariesByKey: Record<PropertyKey, fc.Arbitrary<unknown>> = {}
	const protoConflictKeys: PropertyKey[] = []
	let hasDepthBoundedOptional = false
	let hasProtoKey = false

	for (const prop of props) {
		const value = indexedValueOf(indexNodes, prop)
		const isRequired = !prop.optional || Boolean(forceRequired?.has(prop.key))
		// an optional key no index value allows is left out; if it collides with
		// Object.prototype, the object still needs a null prototype to hide it
		if (value.isNever()) {
			if (isRequired) {
				throwError(
					`Cannot generate values for required property '${String(prop.key)}' with unsatisfiable type ('never').`
				)
			}
			if (typeof prop.key === "string" && prop.key in emptyObject)
				protoConflictKeys.push(prop.key)
			continue
		}
		if (isRequired) requiredKeys.push(prop.key)
		if (prop.key === "__proto__") hasProtoKey = true
		if (
			!isRequired &&
			typeof prop.key === "string" &&
			prop.key in emptyObject &&
			!value.allows(emptyObject[prop.key] as never)
		)
			protoConflictKeys.push(prop.key)
		if (!isRequired && ctx.tieStack.length && value.hasAlias) {
			hasDepthBoundedOptional = true
			requiredKeys.push(prop.key)
			defineValue(
				arbitrariesByKey,
				prop.key,
				fc.oneof(
					{ maxDepth: 4, depthIdentifier: ctx.depthIdentifier },
					fc.constant(unset),
					buildArbitrary(value, ctx)
				)
			)
		} else defineValue(arbitrariesByKey, prop.key, buildArbitrary(value, ctx))
	}

	const base = fc.record(arbitrariesByKey, { requiredKeys } as never)
	if (!hasDepthBoundedOptional && !hasProtoKey && !protoConflictKeys.length)
		return base
	return base.map(record => {
		const needsNullProto = protoConflictKeys.some(
			key =>
				!Object.prototype.hasOwnProperty.call(record, key) ||
				record[key as never] === unset
		)
		const out: Record<PropertyKey, unknown> =
			needsNullProto ? Object.create(null) : {}
		for (const key of Reflect.ownKeys(record)) {
			const val = record[key as never]
			if (val !== unset) defineValue(out, key, val)
		}
		return out as Record<string, unknown>
	})
}

// a key an index signature also matches must satisfy both values
const indexedValueOf = (
	indexNodes: readonly nodeOfKind<"index">[] | undefined,
	prop: nodeOfKind<"required" | "optional">
): nodeOfKind<NodeKind> => {
	const matching = indexNodes?.filter(index => index.signature.allows(prop.key))
	if (!matching?.length) return prop.value as never
	return matching.reduce(
		(value, index) => value.intersect(index.value).toNeverIfDisjoint(),
		prop.value
	) as never
}

const neverIndexProbeKeys = ["a", "b", "0", "_", "!", "A", ""] as const

const buildIndexSignatureArbitrary = (
	indexNodes: readonly nodeOfKind<"index">[],
	ctx: Ctx,
	undeclared?: "reject" | "delete" | "ignore"
): fc.Arbitrary<Record<string, unknown>> => {
	if (indexNodes.every(idx => idx.value.isNever())) {
		if (
			undeclared === "reject" ||
			indexNodes.some(idx => matchesAllStrings(idx.signature)) ||
			!neverIndexProbeKeys.some(k =>
				indexNodes.every(idx => !idx.signature.allows(k))
			)
		)
			return fc.constant(null).map(() => ({}))
		const allowedKey = fc
			.string()
			.filter(k => indexNodes.every(idx => !idx.signature.allows(k)))
		return fc.dictionary(allowedKey, fc.anything())
	}
	if (indexNodes.length === 1) return getDictionaryArbitrary(indexNodes[0], ctx)

	const dictionaryArbitraries = []
	for (const indexNode of indexNodes)
		dictionaryArbitraries.push(getDictionaryArbitrary(indexNode, ctx))

	return fc.tuple(...dictionaryArbitraries).map(arbs => {
		const recordArb: Record<PropertyKey, unknown> = {}
		for (const arb of arbs) {
			for (const key of Reflect.ownKeys(arb))
				defineValue(recordArb, key, arb[key as never])
		}
		// a key several signatures match must satisfy each of their values
		for (const key of Reflect.ownKeys(recordArb)) {
			if (
				!indexNodes.every(
					index =>
						!index.signature.allows(key) || index.value.allows(recordArb[key])
				)
			)
				delete recordArb[key]
		}
		return recordArb as Record<string, unknown>
	})
}

const getDictionaryArbitrary = (node: nodeOfKind<"index">, ctx: Ctx) => {
	// a never-valued index signature forbids matching keys, so it only allows {}
	if (node.value.isNever()) return fc.constant(null).map(() => ({}))
	const signatureArbitrary = buildArbitrary(node.signature, ctx)
	const valueArbitrary = buildArbitrary(node.value as never, ctx)

	//signatureArbitrary can be a symbol or string arbitrary
	const dictionaryArbitrary = fc.dictionary(
		signatureArbitrary as never,
		valueArbitrary
	)
	// in a cycle, a value with no base case of its own, e.g. { "[string]": "node" },
	// only terminates in an empty dictionary, so past maxDepth this yields {}
	return ctx.tieStack.length ?
			fc.oneof(
				{ maxDepth: 2, depthIdentifier: `id:${node.id}` },
				{ arbitrary: fc.constant(null).map(() => ({})), weight: 1 },
				{ arbitrary: dictionaryArbitrary, weight: 2 }
			)
		:	dictionaryArbitrary
}

type SequenceArbitraryOf = (
	refinements: fc.ArrayConstraints
) => fc.Arbitrary<unknown[]>

// builds the sequence's element arbitraries once, on first use, so arrays of
// several lengths can share them
const sequenceArbitraryFor = (
	node: nodeOfKind<"sequence">,
	ctx: Ctx,
	universalValue?: BaseRoot
): SequenceArbitraryOf => {
	let elementArbitraries: fc.Arbitrary<unknown>[] | undefined
	return refinements => {
		elementArbitraries ??= node.tuple.map(element => {
			const elNode =
				universalValue ?
					element.node.intersect(universalValue).toNeverIfDisjoint()
				:	element.node
			// unreachable optional/variadic slots whose intersection is never
			// are guarded by maxLength above so this placeholder is never sampled
			return elNode.isNever() ?
					fc.constant(undefined)
				:	buildArbitrary(elNode as never, ctx)
		})
		//Arrays will always have a single element and the kind will be variadic
		if (node.tuple.length === 1 && node.tuple[0].kind === "variadic") {
			return getPossiblyWeightedArray(
				fc.array(elementArbitraries[0], refinements),
				node,
				refinements,
				ctx
			)
		}
		return spreadVariadicElements(elementArbitraries, node, refinements, ctx)
	}
}

type MorphInverses = {
	parseJson: unknown
	parseNumeric: unknown
	parseInteger: unknown
	parseBoolean: unknown
	parseDate: unknown
	parseIsoDate: unknown
	parseEpoch: unknown
	parseUrl: unknown
	safeInteger: BaseRoot
	isoDateRange: BaseRoot
	stringKeepMorphs: Set<unknown>
}

type MorphKeyword = { internal: BaseRoot } | { root: { internal: BaseRoot } }

const morphStepOf = (kw: MorphKeyword) =>
	("internal" in kw ? kw.internal : kw.root.internal).assertIs("morph").piped[0]

let cachedMorphInverses: MorphInverses | undefined

const getMorphInverses = (): MorphInverses => {
	if (cachedMorphInverses) return cachedMorphInverses
	const safeInteger = keywords.number.integer.internal
		.intersect(keywords.number.safe.internal)
		.toNeverIfDisjoint()
	const isoDateRange = keywords.Date.atOrAfter(
		new Date("-009999-01-01T00:00:00.000Z")
	).atOrBefore(new Date("9999-12-31T23:59:59.999Z")).internal
	cachedMorphInverses = {
		parseJson: morphStepOf(keywords.string.json.parse),
		parseNumeric: morphStepOf(keywords.string.numeric.parse),
		parseInteger: morphStepOf(keywords.string.integer.parse),
		parseBoolean: morphStepOf(keywords.string.boolean.parse),
		parseDate: morphStepOf(keywords.string.date.parse),
		parseIsoDate: morphStepOf(keywords.string.date.iso.parse),
		parseEpoch: morphStepOf(keywords.string.date.epoch.parse),
		parseUrl: morphStepOf(keywords.string.url.parse),
		safeInteger,
		isoDateRange,
		stringKeepMorphs: new Set([
			morphStepOf(keywords.string.trim),
			morphStepOf(keywords.string.lower),
			morphStepOf(keywords.string.upper),
			morphStepOf(keywords.string.capitalize),
			morphStepOf(keywords.string.normalize.NFC),
			morphStepOf(keywords.string.normalize.NFD),
			morphStepOf(keywords.string.normalize.NFKC),
			morphStepOf(keywords.string.normalize.NFKD)
		])
	}
	return cachedMorphInverses
}

const acceptsMorph = (node: nodeOfKind<"morph">, data: unknown): boolean =>
	(!node.declaredIn || node.declaredIn.allows(data)) &&
	!(node.traverse(data) instanceof ArkErrors)

const safeJsonStringify = (value: unknown): string | undefined => {
	try {
		return JSON.stringify(value)
	} catch {
		return undefined
	}
}

const formatIsoDate = (date: Date): string => {
	const iso = date.toISOString()
	// ECMAScript pads negative years to 6 digits (-000001-...); string.date.iso expects 4
	return iso.startsWith("-00") ? `-${iso.slice(3)}` : iso
}

const buildMorphArbitrary = (
	node: nodeOfKind<"morph">,
	ctx: Ctx
): fc.Arbitrary<unknown> => {
	const inv = getMorphInverses()
	const firstStep = node.piped[0]
	const secondStep = node.piped[1]
	const target =
		secondStep !== undefined && hasArkKind(secondStep, "root") ?
			secondStep
		:	undefined

	if (target) {
		if (firstStep === inv.parseJson) {
			return buildArbitrary(target as never, ctx)
				.map(safeJsonStringify)
				.filter(
					(s): s is string => typeof s === "string" && acceptsMorph(node, s)
				)
		}
		if (firstStep === inv.parseNumeric) {
			const out = target.intersect(keywords.number.root).toNeverIfDisjoint()
			return buildArbitrary(out as never, ctx)
				.map(n =>
					typeof n === "number" && Number.isFinite(n) ? String(n) : undefined
				)
				.filter(
					(s): s is string => typeof s === "string" && acceptsMorph(node, s)
				)
		}
		if (firstStep === inv.parseInteger) {
			const out = target.intersect(inv.safeInteger).toNeverIfDisjoint()
			return buildArbitrary(out as never, ctx)
				.map(n => String(n))
				.filter(s => acceptsMorph(node, s))
		}
		if (firstStep === inv.parseBoolean) {
			const out = target
				.intersect(keywords.boolean.internal)
				.toNeverIfDisjoint()
			return buildArbitrary(out as never, ctx)
				.map(b => String(b))
				.filter(s => acceptsMorph(node, s))
		}
		if (firstStep === inv.parseDate) {
			const out = target.intersect(keywords.Date.internal).toNeverIfDisjoint()
			return buildArbitrary(out as never, ctx)
				.map(d => formatIsoDate(d as Date))
				.filter(s => acceptsMorph(node, s))
		}
		if (firstStep === inv.parseIsoDate) {
			const out = target.intersect(inv.isoDateRange).toNeverIfDisjoint()
			return buildArbitrary(out as never, ctx)
				.map(d => formatIsoDate(d as Date))
				.filter(s => acceptsMorph(node, s))
		}
		if (firstStep === inv.parseEpoch) {
			const out = target.intersect(keywords.Date.internal).toNeverIfDisjoint()
			return buildArbitrary(out as never, ctx)
				.map(d => String((d as Date).getTime()))
				.filter(s => acceptsMorph(node, s))
		}
		if (firstStep === inv.parseUrl) {
			const out = target.intersect(keywords.URL.internal).toNeverIfDisjoint()
			return buildArbitrary(out as never, ctx)
				.map(u => (u as URL).href)
				.filter(s => acceptsMorph(node, s))
		}
		if (
			inv.stringKeepMorphs.has(firstStep) &&
			node.head?.is("domain") &&
			node.head.domain === "string"
		) {
			const out = target.intersect(keywords.string.root).toNeverIfDisjoint()
			return buildArbitrary(out as never, ctx).filter(s =>
				acceptsMorph(node, s)
			)
		}
	}

	const headOffset = node.head ? 1 : 0
	if (
		node.meta.keyword === "string.json.parse" ||
		(!node.declaredIn &&
			node.head?.is("domain") &&
			node.head.domain === "string" &&
			firstStep === inv.parseJson)
	) {
		const needsFilter = node.piped.some(
			(step, i) =>
				hasArkKind(step, "root") || (i > 0 && !node.contextFree[i + headOffset])
		)
		return needsFilter ?
				fc.json().filter(s => acceptsMorph(node, s))
			:	fc.json()
	}

	const input = node.declaredIn ?? node.head
	const base = input ? buildArbitrary(input as never, ctx) : fc.anything()
	const hasDownstreamCheck = node.piped.some(
		(step, i) => hasArkKind(step, "root") || !node.contextFree[i + headOffset]
	)
	return hasDownstreamCheck ? base.filter(v => acceptsMorph(node, v)) : base
}
