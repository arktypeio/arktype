import type {
	BaseRoot,
	NodeKind,
	nodeOfKind,
	SequenceTuple
} from "arktype/schema"
import * as fc from "fast-check"
import type { Ctx } from "../fastCheckContext.ts"

export const isArrayIndexKey = (key: PropertyKey): key is string =>
	typeof key === "string" &&
	/^(?:0|[1-9]\d*)$/.test(key) &&
	Number(key) < 0xffffffff

export type LengthBounds = {
	min?: number
	max?: number
	unsatisfiable?: true
}

export const extractLengthBounds = (
	node: nodeOfKind<NodeKind>
): LengthBounds => {
	if (node.is("unit")) {
		const u = node.unit
		if (typeof u !== "number" || !Number.isInteger(u) || u < 0)
			return { unsatisfiable: true }
		return { min: u, max: u }
	}
	if (node.is("domain"))
		return node.domain === "number" ? {} : { unsatisfiable: true }
	if (node.is("proto")) return { unsatisfiable: true }
	if (node.is("intersection")) {
		if (
			node.basis &&
			!(node.basis.is("domain") && node.basis.domain === "number")
		)
			return { unsatisfiable: true }
		const out: LengthBounds = {}
		if (node.inner.min) {
			const r = node.inner.min.rule
			const min = node.inner.min.exclusive ? Math.floor(r) + 1 : Math.ceil(r)
			out.min = Math.max(0, min)
		}
		if (node.inner.max) {
			const r = node.inner.max.rule
			const max = node.inner.max.exclusive ? Math.ceil(r) - 1 : Math.floor(r)
			if (max < 0) return { unsatisfiable: true }
			out.max = max
		}
		if (out.min !== undefined && out.max !== undefined && out.min > out.max)
			return { unsatisfiable: true }
		return out
	}
	if (node.is("union")) {
		let min: number | undefined
		let max: number | undefined
		let minUnbounded = false
		let maxUnbounded = false
		let hasSatisfiable = false
		for (const child of node.children) {
			const b = extractLengthBounds(child as never)
			if (b.unsatisfiable) continue
			hasSatisfiable = true
			if (b.min === undefined) minUnbounded = true
			else if (!minUnbounded)
				min = min === undefined ? b.min : Math.min(min, b.min)
			if (b.max === undefined) maxUnbounded = true
			else if (!maxUnbounded)
				max = max === undefined ? b.max : Math.max(max, b.max)
		}
		if (!hasSatisfiable) return { unsatisfiable: true }
		return {
			...(!minUnbounded && min !== undefined ? { min } : {}),
			...(!maxUnbounded && max !== undefined ? { max } : {})
		}
	}
	return {}
}

export const minValidLengthFor = (
	lengthNode: BaseRoot,
	startMin: number
): number | undefined => {
	const bounds = extractLengthBounds(lengthNode as never)
	if (bounds.unsatisfiable) return undefined
	const lo = Math.max(startMin, bounds.min ?? 0)
	if (bounds.max !== undefined && lo > bounds.max) return undefined
	if (lengthNode.allows(lo)) return lo
	const searchHi = Math.min(bounds.max ?? lo + 256, lo + 256)
	for (let len = lo + 1; len <= searchHi; len++)
		if (lengthNode.allows(len)) return len
	if (bounds.max !== undefined && bounds.max <= searchHi) return undefined
	// sparse length constraint beyond lo + 256 (e.g. `number % 500 >= 1`)
	return lo + 1
}

export const getPossiblyWeightedArray = (
	arrArbitrary: fc.Arbitrary<unknown[]>,
	node: nodeOfKind<"sequence">,
	refinements: fc.ArrayConstraints,
	ctx: Ctx
): fc.Arbitrary<unknown[]> =>
	ctx.tieStack.length && !refinements.minLength ?
		fc.oneof(
			{
				maxDepth: 2,
				depthIdentifier: `id:${node.id}`
			},
			{ arbitrary: fc.constant(null).map<unknown[]>(() => []), weight: 1 },
			{
				arbitrary: arrArbitrary,
				weight: 2
			}
		)
	:	arrArbitrary

const isOmittable = (element: SequenceTuple[number]) =>
	element.kind === "optionals" || element.kind === "defaultables"

type TupleLengthOption = {
	end: number
	variadicConstraints?: fc.ArrayConstraints
}

export const spreadVariadicElements = (
	elementArbitraries: fc.Arbitrary<unknown>[],
	node: nodeOfKind<"sequence">,
	refinements: fc.ArrayConstraints,
	ctx: Ctx
): fc.Arbitrary<unknown[]> => {
	const tupleElements = node.tuple
	const omittableCount = tupleElements.filter(isOmittable).length
	const options: TupleLengthOption[] = []

	for (
		let omittablesIncluded = 0;
		omittablesIncluded <= omittableCount;
		omittablesIncluded++
	) {
		// omitting an element omits every element after it, so those are never
		// generated, e.g. a cyclic optional element
		let end = 0
		let omittablesSeen = 0
		while (
			end < tupleElements.length &&
			!(
				isOmittable(tupleElements[end]) &&
				omittablesSeen++ === omittablesIncluded
			)
		)
			end++

		const included = tupleElements.slice(0, end)
		const hasVariadic = included.some(el => el.kind === "variadic")
		const fixedCount = hasVariadic ? included.length - 1 : included.length

		if (!hasVariadic) {
			if (
				(refinements.minLength === undefined ||
					fixedCount >= refinements.minLength) &&
				(refinements.maxLength === undefined ||
					fixedCount <= refinements.maxLength)
			)
				options.push({ end })
			continue
		}

		const minLength = Math.max(0, (refinements.minLength ?? 0) - fixedCount)
		const maxLength =
			refinements.maxLength !== undefined ?
				refinements.maxLength - fixedCount
			:	undefined
		if (maxLength === undefined || minLength <= maxLength) {
			options.push({
				end,
				variadicConstraints:
					maxLength !== undefined ? { minLength, maxLength } : { minLength }
			})
		}
	}

	if (!options.length) {
		throw new Error(
			`No tuple length satisfies length constraints (${refinements.minLength ?? 0}..${refinements.maxLength ?? "∞"}).`
		)
	}

	const optionArbitraries = options.map(({ end, variadicConstraints }) => {
		const tupleArbitraries = tupleElements
			.slice(0, end)
			.map((element, i) =>
				element.kind === "variadic" ?
					getPossiblyWeightedArray(
						fc.array(elementArbitraries[i], variadicConstraints),
						node,
						variadicConstraints ?? {},
						ctx
					)
				:	elementArbitraries[i]
			)
		return fc
			.tuple(...tupleArbitraries)
			.map(values =>
				values.flatMap((value, i) =>
					tupleElements[i].kind === "variadic" ? (value as unknown[]) : [value]
				)
			)
	})

	return (
		optionArbitraries.length === 1 ? optionArbitraries[0]
		: ctx.tieStack.length ?
			fc.oneof(
				{ maxDepth: 4, depthIdentifier: ctx.depthIdentifier },
				...optionArbitraries
			)
		:	fc.oneof(...optionArbitraries)
	)
}
