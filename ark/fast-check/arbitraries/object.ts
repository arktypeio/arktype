import { hasArkKind, type BaseNode } from "arktype/schema"
import { throwInternalError } from "arktype/util"
import { letrec, type Arbitrary, type LetrecValue } from "fast-check"
import type { Ctx } from "../fastCheckContext.ts"
import { isArrayIndexKey, minValidLengthFor } from "./array.ts"

export const buildCyclicArbitrary = (
	node: BaseNode,
	buildRoot: () => Arbitrary<unknown>,
	ctx: Ctx
): Arbitrary<unknown> => {
	if (!hasFiniteMember(node, new Set()))
		throwInternalError("Infinitely deep cycles are not supported.")
	const objectArbitrary: LetrecValue<unknown> = letrec(tie => {
		ctx.tieStack.push(tie)
		const arbitraries: Record<string, Arbitrary<unknown>> = {
			root: buildRoot(),
			...ctx.arbitrariesByIntersectionId
		}
		ctx.tieStack.pop()
		// an intersection still being built encloses the root, so an alias to
		// it, e.g. from a type parsed as its own alias, ties to the root
		for (const id in ctx.seenIntersectionIds)
			arbitraries[id] ??= arbitraries.root
		return arbitraries
	})
	return (objectArbitrary as never)["root"]
}

// an alias already being resolved can't contribute to a finite member
export const hasFiniteMember = (
	node: BaseNode,
	resolving: Set<string>,
	memo: Map<string, boolean> = new Map()
): boolean => {
	if (node.is("alias")) {
		const id = node.resolution.id
		const cached = memo.get(id)
		if (cached !== undefined) return cached
		if (resolving.has(id)) return false
		const hadResolving = resolving.size > 0
		resolving.add(id)
		const result = hasFiniteMember(node.resolution, resolving, memo)
		resolving.delete(id)
		// `true` holds under any superset of resolving; `false` is exact when
		// nothing outside `id` was blocked
		if (result || !hadResolving) memo.set(id, result)
		return result
	}
	if (node.is("union"))
		return node.children.some(child => hasFiniteMember(child, resolving, memo))
	if (node.is("morph")) {
		const input = node.declaredIn ?? node.head
		if (input && !hasFiniteMember(input, resolving, memo)) return false
		return node.piped.every(
			step =>
				!hasArkKind(step, "root") || hasFiniteMember(step, resolving, memo)
		)
	}
	if (!node.is("intersection") || !node.structure) return true
	const structure = node.structure
	let minLength = Math.max(
		node.inner.minLength?.rule ?? 0,
		node.inner.exactLength?.rule ?? 0
	)
	const sequence = structure.sequence
	if (
		structure.required?.every(prop =>
			hasFiniteMember(prop.value, resolving, memo)
		) === false
	)
		return false
	if (!sequence) return true
	for (const prop of structure.props) {
		if (prop.key === "length") {
			const minValid = minValidLengthFor(prop.value, minLength)
			if (minValid === undefined) return false
			minLength = Math.max(minLength, minValid)
		} else if (!prop.optional && isArrayIndexKey(prop.key))
			minLength = Math.max(minLength, Number(prop.key) + 1)
	}
	if (node.inner.notEqualLength?.length) {
		while (node.inner.notEqualLength.some(ex => ex.rule === minLength))
			minLength++
	}
	const maxLength = node.inner.exactLength?.rule ?? node.inner.maxLength?.rule
	if (
		(maxLength !== undefined && minLength > maxLength) ||
		(sequence.maxLength !== null && minLength > sequence.maxLength)
	)
		return false
	if (
		sequence.prefix?.some(el => !hasFiniteMember(el, resolving, memo)) ||
		sequence.postfix?.some(el => !hasFiniteMember(el, resolving, memo))
	)
		return false
	// omitting an optional tuple element omits every element after it, so
	// reaching minLength requires the first `needed` maybes (and variadic if more)
	const needed = Math.max(0, minLength - sequence.preLen - sequence.postLen)
	const requiredMaybeCount = Math.min(needed, sequence.maybes.length)
	for (let i = 0; i < requiredMaybeCount; i++)
		if (!hasFiniteMember(sequence.maybes[i], resolving, memo)) return false

	if (needed > sequence.maybes.length) {
		return (
			sequence.variadic !== undefined &&
			hasFiniteMember(sequence.variadic, resolving, memo)
		)
	}
	return true
}
