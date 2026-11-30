import { keywords } from "arktype"
import type { BaseRoot, NodeKind, nodeOfKind } from "arktype/schema"
import {
	defineValue,
	hasKey,
	throwError,
	throwInternalError,
	unset
} from "arktype/util"
import * as fc from "fast-check"
import {
	getPossiblyWeightedArray,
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
		case "morph": {
			if (
				node.meta.keyword === "string.json.parse" ||
				(!node.declaredIn &&
					node.head?.is("domain") &&
					node.head.domain === "string" &&
					node.morphs[1] ===
						keywords.string.json.parse.internal.assertIs("morph").morphs[1])
			)
				return fc.json()
			const input = node.declaredIn ?? node.head
			return input ? buildArbitrary(input as never, ctx) : fc.anything()
		}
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

		const indexArbitrary = buildIndexSignatureArbitrary(structure.index, ctx)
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

	const fcArrayConstraints: fc.ArrayConstraints = {}
	if (node.inner.exactLength) {
		fcArrayConstraints.minLength = node.inner.exactLength.rule
		fcArrayConstraints.maxLength = node.inner.exactLength.rule
	}
	if (node.inner.minLength)
		fcArrayConstraints.minLength = node.inner.minLength.rule
	if (node.inner.maxLength)
		fcArrayConstraints.maxLength = node.inner.maxLength.rule

	let lengthProp: nodeOfKind<"required" | "optional"> | undefined
	const indexProps: IndexedArrayProp[] = []
	const extraProps: nodeOfKind<"required" | "optional">[] = []

	for (const prop of structure?.props ?? []) {
		if (prop.key === "length") {
			lengthProp = prop
			const bounds = extractLengthBounds(prop.value as never)
			if (bounds.min !== undefined) {
				fcArrayConstraints.minLength = Math.max(
					fcArrayConstraints.minLength ?? 0,
					bounds.min
				)
			}
			if (bounds.max !== undefined) {
				fcArrayConstraints.maxLength =
					fcArrayConstraints.maxLength !== undefined ?
						Math.min(fcArrayConstraints.maxLength, bounds.max)
					:	bounds.max
			}
		} else if (isArrayIndexKey(prop.key)) {
			const index = Number(prop.key)
			const seq = structure?.sequence
			const baseEl = elementNodeAt(seq, index)
			const value = (
				baseEl ?
					prop.value.intersect(baseEl).toNeverIfDisjoint()
				:	prop.value) as nodeOfKind<NodeKind>
			if (value.isNever()) {
				if (!prop.optional) {
					throwError(
						`No array element at index ${index} satisfies the intersected constraints.`
					)
				}
				fcArrayConstraints.maxLength =
					fcArrayConstraints.maxLength !== undefined ?
						Math.min(fcArrayConstraints.maxLength, index)
					:	index
			} else {
				if (!prop.optional) {
					fcArrayConstraints.minLength = Math.max(
						fcArrayConstraints.minLength ?? 0,
						index + 1
					)
				}
				// if a postfix element could land at `index` and is disjoint from `value`,
				// push minLength past the postfix overlap so `index` lands in the variadic range
				if (seq?.postLen && seq.variadic && index >= seq.preLen) {
					for (let p = 0; p < seq.postLen; p++) {
						const collidingLength = index - p + seq.postLen
						if (collidingLength < seq.preLen + seq.postLen) continue
						if (
							prop.value
								.intersect(seq.postfix![p])
								.toNeverIfDisjoint()
								.isNever()
						) {
							fcArrayConstraints.minLength = Math.max(
								fcArrayConstraints.minLength ?? 0,
								collidingLength + 1
							)
						}
					}
				}
				indexProps.push({
					index,
					optional: prop.optional,
					value,
					declared: prop.value
				})
			}
		} else extraProps.push(prop)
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

	const maxReasonableArrayLength = 10_000
	if ((fcArrayConstraints.minLength ?? 0) > maxReasonableArrayLength) {
		throwError(
			`Cannot generate array with minLength ${fcArrayConstraints.minLength} (exceeds maximum ${maxReasonableArrayLength}).`
		)
	}

	const sequenceArbitraryOf =
		structure?.sequence && sequenceArbitraryFor(structure.sequence, ctx)
	const buildArrOf = (
		constraints: fc.ArrayConstraints
	): fc.Arbitrary<unknown[]> =>
		constraints.maxLength === 0 ? fc.tuple()
		: sequenceArbitraryOf ? sequenceArbitraryOf(constraints)
		: fc.array(fc.anything(), constraints)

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
		const validLengths: number[] = []
		for (
			let len = lo;
			len <= searchHi &&
			validLengths.length < 32 &&
			(len <= lo + 256 || !validLengths.length);
			len++
		)
			if (lengthValue.allows(len)) validLengths.push(len)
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
	} else arrArbitrary = buildArrOf(fcArrayConstraints)

	if (indexProps.length) {
		// an index prop's value is only generated once the array is known to
		// reach it: generating it unconditionally recursed forever through a
		// cyclic value, and omitting it afterwards meant truncating the array,
		// which broke its length prop, prefix or postfix
		const seq = structure?.sequence
		const postfix = seq?.variadic ? (seq.postfix ?? []) : []
		const indexArbitraries = indexProps.map(
			({ index, value, declared }): IndexArbitraries => ({
				index,
				arbitrary: buildArbitrary(value, ctx),
				// which postfix element an index lands on depends on the array's
				// length, so its value is also built against each postfix element
				// it can land on (undefined where they're disjoint: the minLength
				// bump above keeps the index off those)
				postfixArbitraries: postfix.map((element, p) => {
					if (index - p < (seq?.preLen ?? 0)) return
					const atPostfix = declared.intersect(element).toNeverIfDisjoint()
					return atPostfix.isNever() ? undefined : (
							buildArbitrary(atPostfix as never, ctx)
						)
				})
			})
		)
		const elementArbitraryAt = (
			{ index, arbitrary, postfixArbitraries }: IndexArbitraries,
			length: number
		): fc.Arbitrary<unknown> => {
			const p = index - (length - postfix.length)
			if (p < 0) return arbitrary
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
			if (
				prop.optional &&
				typeof prop.key === "string" &&
				prop.key in emptyArray &&
				!prop.value.allows(emptyArray[prop.key as never] as never)
			)
				forceRequired.add(prop.key)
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

const isArrayIndexKey = (key: PropertyKey): key is string =>
	typeof key === "string" &&
	/^(?:0|[1-9]\d*)$/.test(key) &&
	Number(key) < 0xffffffff

const elementNodeAt = (
	sequence: nodeOfKind<"sequence"> | undefined,
	index: number
): nodeOfKind<NodeKind> | undefined => {
	if (!sequence) return undefined
	if (index < sequence.preLen) return sequence.prefix?.[index] as never
	const maybeIndex = index - sequence.preLen
	if (maybeIndex < sequence.maybes.length)
		return sequence.maybes[maybeIndex] as never
	if (sequence.variadic) return sequence.variadic as never
	if (sequence.postLen) {
		const postIndex = index - sequence.preLen
		if (postIndex >= 0 && postIndex < sequence.postLen)
			return sequence.postfix?.[postIndex] as never
	}
	return undefined
}

type IndexArbitraries = {
	index: number
	arbitrary: fc.Arbitrary<unknown>
	postfixArbitraries: (fc.Arbitrary<unknown> | undefined)[]
}

type IndexedArrayProp = {
	index: number
	optional: boolean
	/** the prop's value intersected with the element before any postfix */
	value: nodeOfKind<NodeKind>
	declared: BaseRoot
}

type LengthBounds = {
	min?: number
	max?: number
}

const extractLengthBounds = (node: nodeOfKind<NodeKind>): LengthBounds => {
	if (node.is("unit")) {
		const u = node.unit
		if (typeof u !== "number" || !Number.isInteger(u) || u < 0)
			throwError(`No array length satisfies ${String(u)}.`)
		return { min: u, max: u }
	}
	if (node.is("intersection")) {
		const out: LengthBounds = {}
		if (node.inner.min) {
			const r = node.inner.min.rule
			const min = node.inner.min.exclusive ? Math.floor(r) + 1 : Math.ceil(r)
			out.min = Math.max(0, min)
		}
		if (node.inner.max) {
			const r = node.inner.max.rule
			const max = node.inner.max.exclusive ? Math.ceil(r) - 1 : Math.floor(r)
			if (max < 0) throwError(`No array length satisfies <= ${max}.`)
			out.max = max
		}
		return out
	}
	if (node.is("union")) {
		let min: number | undefined
		let max: number | undefined
		let minUnbounded = false
		let maxUnbounded = false
		for (const child of node.children) {
			const b = extractLengthBounds(child as never)
			if (b.min === undefined) minUnbounded = true
			else if (!minUnbounded)
				min = min === undefined ? b.min : Math.min(min, b.min)
			if (b.max === undefined) maxUnbounded = true
			else if (!maxUnbounded)
				max = max === undefined ? b.max : Math.max(max, b.max)
		}
		return {
			...(!minUnbounded && min !== undefined ? { min } : {}),
			...(!maxUnbounded && max !== undefined ? { max } : {})
		}
	}
	return {}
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
		// an optional key no index value allows is left out
		if (value.isNever()) continue
		const isRequired = !prop.optional || Boolean(forceRequired?.has(prop.key))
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

const buildIndexSignatureArbitrary = (
	indexNodes: readonly nodeOfKind<"index">[],
	ctx: Ctx
): fc.Arbitrary<Record<string, unknown>> => {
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
	ctx: Ctx
): SequenceArbitraryOf => {
	let elementArbitraries: fc.Arbitrary<unknown>[] | undefined
	return refinements => {
		elementArbitraries ??= node.tuple.map(element =>
			buildArbitrary(element.node as never, ctx)
		)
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
