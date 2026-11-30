import type { BaseNode } from "arktype/schema"
import { throwInternalError } from "arktype/util"
import { letrec, type Arbitrary, type LetrecValue } from "fast-check"
import type { Ctx } from "../fastCheckContext.ts"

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
	resolving: Set<string>
): boolean => {
	if (node.is("alias")) {
		const id = node.resolution.id
		if (resolving.has(id)) return false
		resolving.add(id)
		const result = hasFiniteMember(node.resolution, resolving)
		resolving.delete(id)
		return result
	}
	if (node.is("union"))
		return node.children.some(child => hasFiniteMember(child, resolving))
	if (node.is("morph")) {
		const input = node.declaredIn ?? node.head
		return !input || hasFiniteMember(input, resolving)
	}
	if (!node.is("intersection") || !node.structure) return true
	const structure = node.structure
	const minLength =
		node.inner.minLength?.rule ?? node.inner.exactLength?.rule ?? 0
	const sequence = structure.sequence
	if (
		structure.required?.every(prop =>
			hasFiniteMember(prop.value, resolving)
		) === false
	)
		return false
	if (!sequence) return true
	if (
		sequence.prefix?.some(el => !hasFiniteMember(el, resolving)) ||
		sequence.postfix?.some(el => !hasFiniteMember(el, resolving))
	)
		return false
	// omitting an optional tuple element omits every element after it, so
	// reaching minLength requires the first `needed` maybes (and variadic if more)
	const needed = Math.max(0, minLength - sequence.preLen - sequence.postLen)
	const requiredMaybeCount = Math.min(needed, sequence.maybes.length)
	for (let i = 0; i < requiredMaybeCount; i++)
		if (!hasFiniteMember(sequence.maybes[i], resolving)) return false

	if (needed > sequence.maybes.length) {
		return (
			sequence.variadic !== undefined &&
			hasFiniteMember(sequence.variadic, resolving)
		)
	}
	return true
}
