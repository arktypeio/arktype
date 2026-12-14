import {
	createDepthIdentifier,
	type Arbitrary,
	type DepthIdentifier,
	type LetrecLooselyTypedTie
} from "fast-check"

export type Ctx = {
	seenIntersectionIds: Record<string, true>
	arbitrariesByIntersectionId: Record<string, Arbitrary<unknown>>
	activeIds: Set<string>
	tieStack: LetrecLooselyTypedTie[]
	depthIdentifier: DepthIdentifier
}

export const initializeContext = (): Ctx => ({
	seenIntersectionIds: {},
	arbitrariesByIntersectionId: {},
	activeIds: new Set(),
	tieStack: [],
	depthIdentifier: createDepthIdentifier()
})
