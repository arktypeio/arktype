import {
	type ArkEnv,
	$ark,
	Disjoint,
	compileLiteralPropAccess,
	compileSerializedValue,
	constraintInputOf,
	flatMorphsAreEqual,
	flatRefsAreEqual,
	hasArkKind,
	hashesMatch,
	isCustomBoundUnit,
	isNode,
	isResolutionFinal,
	queueUnchecked,
	reachesDefault,
	sameBoundUnit,
	type Alias,
	type BaseNode,
	type BaseRange,
	type BaseRoot,
	type BaseScope,
	type BoundUnit,
	type CaseContext,
	type CaseDiscriminant,
	type CaseKey,
	type Discriminant,
	type DiscriminantKind,
	type DiscriminantLocation,
	type DiscriminatedCases,
	type DisjointEntry,
	type Domain,
	type FlatRef,
	type Intersection,
	type IntersectionContext,
	type KeyOrKeyNode,
	type Morph,
	type NodeKind,
	type Prop,
	type Sequence,
	type Structure,
	type Union,
	type Unit
} from "@ark/schema"
import {
	arrayEquals,
	flatMorph,
	type dict,
	integerLikeMatcher,
	isDate,
	isEmptyObject,
	range,
	stringifyPath,
	throwParseError,
	type JsonStructure,
	type Key
} from "@ark/util"
import {
	defineRightwardIntersections,
	type setImplementationOf
} from "../implement.ts"
import { sortSiblings } from "../constraint.ts"
import {
	boundUnitOf,
	hasCustomBoundUnit,
	intersectNodesRoot,
	intersectOrPipeNodes,
	sameBoundUnits
} from "../intersections.ts"

export const unionImplementation: setImplementationOf<Union.Declaration> = {
	sort: inner => {
		if (!inner.ordered) inner.branches = sortSiblings(inner.branches)
	},
	reduce: (inner, $) => {
		const reducedBranches = reduceBranches({
			...inner,
			branches: mergeMorphBranches(inner.branches, $)
		})
		if (reducedBranches.length === 1) return reducedBranches[0]

		if (!inner.ordered && isUnknownUnion(reducedBranches))
			return $.node("intersection", {}, { reduced: true })

		if (reducedBranches.length === inner.branches.length) return

		return $.node(
			"union",
			{
				...inner,
				branches: reducedBranches
			},
			{ reduced: true }
		)
	},
	intersections: {
		union: (l, r, ctx) => {
			let resultBranches: readonly Union.ChildNode[] | Disjoint
			if (l.ordered) {
				if (r.ordered) {
					throwParseError(
						writeOrderedIntersectionMessage(l.expression, r.expression)
					)
				}

				resultBranches = intersectBranches(r.branches, l.branches, ctx)
				if (resultBranches instanceof Disjoint) resultBranches.invert()
			} else resultBranches = intersectBranches(l.branches, r.branches, ctx)

			if (resultBranches instanceof Disjoint) return resultBranches

			return ctx.$.node(
				"union",
				unionInner(resultBranches, l.ordered || r.ordered)
			)
		},
		...defineRightwardIntersections("union", (l, r, ctx) => {
			const branches = intersectBranches(l.branches, [r], ctx)
			if (branches instanceof Disjoint) return branches

			if (branches.length === 1) return branches[0]

			return ctx.$.node("union", unionInner(branches, l.ordered))
		})
	}
}

// an ordered union's branches stay in the order given
const unionInner = (
	branches: readonly BaseRoot[],
	ordered: boolean | undefined
): Union.Input => (ordered ? { branches, ordered: true } : { branches })

// a switch compares by ===, which never matches NaN and compares a Date by reference
const isCaseUnit = (node: Unit.Node): boolean =>
	!isDate(node.unit) && !Number.isNaN(node.unit)

const isUndefinedCase = (k: string) => k === "undefined" || k === '"undefined"'

// an optional chain reads undefined at a missing key or below a non-object,
// so below the root undefined is no case
const isUnitCaseAt =
	(depth: number) =>
	(node: BaseRoot): node is Unit.Node =>
		node.is("unit") &&
		isCaseUnit(node) &&
		!(depth && isUndefinedCase(node.jsUnit))

export const discriminateUnion = (node: Union.Node): Discriminant | null => {
	if (node.branches.length < 2) return null
	if (node.unitBranches.length === node.branches.length) {
		// a union of units lists each of them if any can't be a case
		if (!node.unitBranches.every(n => isCaseUnit(n._in as Unit.Node)))
			return null
		const cases = flatMorph(node.unitBranches, (i, n) => [
			`${(n._in as Unit.Node).jsUnit}`,
			n.is("morph") ? n : (true as const)
		])

		return {
			kind: "unit",
			path: [],
			pathStr: "data",
			cases
		}
	}
	let candidates: DiscriminantCandidate[] | undefined =
		!node.ordered && node.branches.length >= 16 ?
			fastCoveringCandidates(node.branches)
		:	undefined
	if (
		!candidates &&
		node.branches.length >= 16 &&
		hasNoObjectDiscriminant(node.branches)
	)
		return null
	if (!candidates) {
		candidates = []
		for (let lIndex = 0; lIndex < node.branches.length - 1; lIndex++) {
			const l = node.branches[lIndex]
			for (let rIndex = lIndex + 1; rIndex < node.branches.length; rIndex++) {
				const r = node.branches[rIndex]
				const result = intersectNodesRoot(l._in, r._in, l.$)
				if (!(result instanceof Disjoint)) continue

				for (const entry of result) {
					if (!entry.kind || entry.optional) continue

					if (entry.kind === "union") {
						addUnitCases(
							candidates,
							entry as DisjointEntry<"union">,
							lIndex,
							rIndex
						)
						continue
					}

					if (entry.kind !== "domain" && entry.kind !== "unit") continue

					const lSerialized = serializedCaseOf(entry.kind, entry.l as never)
					const rSerialized = serializedCaseOf(entry.kind, entry.r as never)

					// an optional chain reads undefined at a missing key or below a non-object
					if (
						!lSerialized ||
						!rSerialized ||
						(entry.path.length &&
							(isUndefinedCase(lSerialized) || isUndefinedCase(rSerialized)))
					)
						continue

					const { cases } = candidateAt(candidates, entry.kind, entry.path)
					addCase(cases, lSerialized, lIndex, entry.l)
					addCase(cases, rSerialized, rIndex, entry.r)
				}
			}
		}

		// a pair's disjoint is its first differing key, so a branch may hold a case
		// at a key no pair recorded
		for (const candidate of candidates) {
			const seen = branchesHeldBy(candidate)
			for (let i = 0; i < node.branches.length; i++) {
				if (seen.has(i)) continue
				for (const [k, condition] of casesHeldAt(node.branches[i], candidate))
					addCase(candidate.cases, k, i, condition)
			}
		}
	}

	const viableCandidates =
		node.ordered ?
			viableOrderedCandidates(candidates, node.branches)
		:	candidates

	if (!viableCandidates.length) return null

	const ctx = createCaseResolutionContext(viableCandidates, node)

	const cases: DiscriminatedCases = {}
	let members: Discriminant["members"]

	for (const k in ctx.best.cases) {
		const resolution = resolveCase(ctx, k)

		if (resolution === null) {
			cases[k] = true
			continue
		}

		// if all the branches ended up back in pruned, we'd loop if we continued
		// so just bail out- nothing left to discriminate
		if (resolution.length === node.branches.length) return null

		if (node.ordered) {
			// ensure the original order of the pruned branches is preserved
			resolution.sort((l, r) => l.originalIndex - r.originalIndex)
		}

		const branches = resolution.map(entry => entry.branch)

		const alreadyReduced =
			!node.ordered &&
			!ctx.defaultPairs.length &&
			branches.length > 1 &&
			allSameAtPath(
				node.branches,
				ctx.best.cases[k].branchIndices,
				ctx.location.path
			)

		const caseNode =
			branches.length === 1 ?
				branches[0]
			:	node.$.node(
					"union",
					unionInner(branches, node.ordered),
					alreadyReduced ? { reduced: true } : undefined
				)

		node.caseNodes.push(caseNode)
		cases[k] = caseNode
		const branch = node.branches[resolution[0].originalIndex]
		if (branches.length === 1 && branch.hasAlias) (members ??= {})[k] = branch
	}

	if (ctx.defaultPairs.length) {
		// we don't have to worry about order here as it is always preserved
		// within defaultPairs
		const branches = ctx.defaultPairs.map(entry => entry.branch)
		cases.default = node.$.node("union", unionInner(branches, node.ordered), {
			reduced: true
		})

		node.caseNodes.push(cases.default)
	}

	return Object.assign(
		ctx.location,
		{ cases },
		members && { members },
		ctx.ownEnumerableDefault &&
			cases.default &&
			cases.default !== true && { ownEnumerableDefault: true as const }
	)
}

// the case of a domain or of a unit a switch can match
const serializedCaseOf = (
	kind: DiscriminantKind,
	condition: Domain.Node | Domain.Enumerable | Unit.Node
): string | undefined =>
	kind === "domain" ?
		`"${typeof condition === "string" ? condition : (condition as Domain.Node).domain}"`
	: isCaseUnit(condition as Unit.Node) ? (condition as Unit.Node).jsUnit
	: undefined

// the candidate of a kind at a path, added if this is its first case
const candidateAt = (
	candidates: DiscriminantCandidate[],
	kind: DiscriminantKind,
	path: PropertyKey[]
): DiscriminantCandidate => {
	let candidate = candidates.find(
		d => arrayEquals(d.path, path) && d.kind === kind
	)
	if (!candidate) candidates.push((candidate = { kind, cases: {}, path }))
	return candidate
}

// each unit of literal unions disjoint at a path is its own case, so data
// matching none misses every branch
const addUnitCases = (
	candidates: DiscriminantCandidate[],
	entry: DisjointEntry<"union">,
	lIndex: number,
	rIndex: number
) => {
	const isCase = isUnitCaseAt(entry.path.length)
	if (!entry.l.every(isCase) || !entry.r.every(isCase)) return
	const candidate = candidateAt(candidates, "unit", entry.path)
	for (const unit of entry.l)
		addCase(candidate.cases, unit.jsUnit, lIndex, unit)
	for (const unit of entry.r)
		addCase(candidate.cases, unit.jsUnit, rIndex, unit)
}

// the cases a branch holds at a candidate's path, each key to it required, as
// a disjoint there finds them
const casesHeldAt = (
	branch: BaseRoot,
	{ kind, path }: DiscriminantCandidate
): [k: string, condition: unknown][] => {
	let value = branch._in
	for (const k of path) {
		const prop =
			typeof k === "number" || !value.is("intersection") ?
				undefined
			:	value.structure?.byKey[k]
		if (!prop?.required) return []
		value = prop.value
	}
	const values = value.branches
	if (kind === "unit") {
		return values.every(isUnitCaseAt(path.length)) ?
				values.map(unit => [unit.jsUnit, unit])
			:	[]
	}
	const domains = new Set(values.map(domainCaseOf))
	if (domains.size !== 1) return []
	const [domain] = domains
	if (!domain || (path.length && domain === "undefined")) return []
	return [domainCase(value, domain)]
}

// a domain's case and what it's discriminated by
const domainCase = (
	node: BaseRoot,
	domain: Domain
): [k: string, condition: unknown] => [
	`"${domain}"`,
	node.is("domain") ? node
	: domain === "undefined" || domain === "null" || domain === "boolean" ? domain
	: $ark.kw[domain]
]

const domainCaseOf = (node: BaseRoot): Domain | undefined => {
	if (node.is("unit")) return node.domain
	if (node.is("domain")) return node.domain
	const basis = node.is("intersection") ? node.basis : null
	return (
		basis?.is("domain") ? basis.domain
		: basis?.is("proto") ? "object"
		: undefined
	)
}

type MutableCaseContext = CaseContext & {
	seen?: Set<number>
}

const addCase = (
	cases: CandidateCases,
	k: string,
	branchIndex: number,
	condition: unknown
) => {
	const existing = cases[k] as MutableCaseContext | undefined
	if (existing) {
		const indices = existing.branchIndices as number[]
		if (existing.seen) {
			if (!existing.seen.has(branchIndex)) {
				existing.seen.add(branchIndex)
				indices.push(branchIndex)
			}
		} else if (!indices.includes(branchIndex)) {
			indices.push(branchIndex)
			if (indices.length >= 8) existing.seen = new Set(indices)
		}
	} else
		cases[k] = { branchIndices: [branchIndex], condition: condition as never }
}

const isOrdinaryProto = (node: BaseNode): boolean =>
	node.is("proto") &&
	!!node.builtinName &&
	node.proto[Symbol.hasInstance] === ordinaryHasInstance

const isObjectIntersection = (node: BaseRoot): node is Intersection.Node =>
	node.is("intersection") &&
	!node.hasAlias &&
	(node.basis === null ?
		node.structure !== undefined
	:	(node.basis.is("domain") && node.basis.domain === "object") ||
		isOrdinaryProto(node.basis))

// if every branch in a case shares the exact same required prop at a depth-1
// discriminant key and has no default-branch overlap, pruning that identical
// constraint from an already-reduced union cannot create new equalities,
// subtypes, or mergeable pairs
const allSameAtPath = (
	branches: readonly Union.ChildNode[],
	branchIndices: readonly number[],
	path: readonly PropertyKey[]
): boolean => {
	if (path.length !== 1 || typeof path[0] === "number") return false
	const key = path[0]
	const first = branches[branchIndices[0]]
	if (!isObjectIntersection(first)) return false
	const firstProp = first.structure?.byKey[key]
	if (!firstProp?.required) return false
	const targetHash = firstProp.hash
	for (let i = 1; i < branchIndices.length; i++) {
		const b = branches[branchIndices[i]]
		if (!isObjectIntersection(b)) return false
		const prop = b.structure?.byKey[key]
		if (!prop?.required || prop.hash !== targetHash) return false
	}
	return true
}

const strictDomainCaseOf = (
	node: BaseRoot,
	hasPath: boolean
): [k: string, condition: unknown] | undefined => {
	if (node.hasAlias) return
	let domain: Domain | undefined
	for (const v of node.branches) {
		if (v.is("proto") && !isOrdinaryProto(v)) return
		if (
			v.is("intersection") &&
			v.basis?.is("proto") &&
			!isOrdinaryProto(v.basis)
		)
			return
		const d = domainCaseOf(v)
		if (!d || (hasPath && d === "undefined")) return
		if (domain === undefined) domain = d
		else if (domain !== d) return
	}
	return domain && domainCase(node, domain)
}

// O(B * K) discovery of covering depth-0 or depth-1 discriminants for large
// unordered unions, returning the exact same top-ranked candidates as the
// pairwise Disjoint scan without O(B^2) intersections
const fastCoveringCandidates = (
	branches: readonly Union.ChildNode[]
): DiscriminantCandidate[] | undefined => {
	let allObject = true
	let domainCovering = true
	const depth0Domains: CandidateCases = {}
	for (let i = 0; i < branches.length; i++) {
		const input = branches[i]._in
		if (
			allObject &&
			(!isObjectIntersection(input) || !input.structure?.required?.length)
		)
			allObject = false
		if (domainCovering) {
			const domCase = strictDomainCaseOf(input, false)
			if (domCase) addCase(depth0Domains, domCase[0], i, domCase[1])
			else domainCovering = false
		}
	}
	if (domainCovering && Object.keys(depth0Domains).length >= 2)
		return [{ kind: "domain", path: [], cases: depth0Domains }]
	if (!allObject) return

	const structureAt = (i: number) =>
		(branches[i]._in as Intersection.Node).structure!
	const isCase = isUnitCaseAt(1)
	const candidates: DiscriminantCandidate[] = []
	for (const { key } of structureAt(0).required!) {
		let unitCovering = true
		let domainCoveringAtKey = true
		const unitCases: CandidateCases = {}
		const domainCases: CandidateCases = {}
		let allRequired = true
		for (let i = 0; i < branches.length; i++) {
			const prop = structureAt(i).byKey[key]
			if (!prop?.required || prop.value.hasAlias) {
				allRequired = false
				break
			}
			const values = prop.value.branches
			if (unitCovering) {
				if (values.length > 0 && values.every(isCase))
					for (const v of values) addCase(unitCases, v.jsUnit, i, v)
				else unitCovering = false
			}
			if (domainCoveringAtKey) {
				const domCase = strictDomainCaseOf(prop.value, true)
				if (domCase) addCase(domainCases, domCase[0], i, domCase[1])
				else domainCoveringAtKey = false
			}
			if (!unitCovering && !domainCoveringAtKey) break
		}
		if (!allRequired) continue
		if (unitCovering && Object.keys(unitCases).length >= 2) {
			// at least one pair of branches is disjoint at this key, found from the
			// branch with the fewest units so a superset union in branches[0] does
			// not hide a clean discriminant
			const unitsAt = (i: number) =>
				structureAt(i).byKey[key]!.value.branches as Unit.Node[]
			let pivot = unitsAt(0)
			for (let i = 1; i < branches.length && pivot.length > 1; i++)
				if (unitsAt(i).length < pivot.length) pivot = unitsAt(i)
			const pivotUnits = new Set(pivot.map(v => v.jsUnit))
			if (
				branches.some((_, i) =>
					unitsAt(i).every(v => !pivotUnits.has(v.jsUnit))
				)
			) {
				candidates.push({ kind: "unit", path: [key], cases: unitCases })
				continue
			}
		}
		if (domainCoveringAtKey && Object.keys(domainCases).length >= 2)
			candidates.push({ kind: "domain", path: [key], cases: domainCases })
	}
	return candidates.length ? candidates : undefined
}

// plain object intersections without index signatures or tuples can only
// produce a unit or domain disjoint at a property key where at least two
// branches have distinct values
const hasNoObjectDiscriminant = (
	branches: readonly Union.ChildNode[]
): boolean => {
	const valueByKey = new Map<Key, BaseRoot>()
	for (let i = 0; i < branches.length; i++) {
		const input = branches[i]._in
		if (
			!input.is("intersection") ||
			input.hasAlias ||
			!input.basis?.is("domain") ||
			input.basis.domain !== "object" ||
			!input.structure ||
			input.structure.index?.length ||
			input.structure.sequence
		)
			return false
		for (const prop of input.structure.props) {
			const seen = valueByKey.get(prop.key)
			if (seen === undefined) valueByKey.set(prop.key, prop.value)
			else if (seen !== prop.value) return false
		}
	}
	return true
}

// whether a branch's input is strictly restricted to its own case(s) at
// candidate.path via required object props (not index signatures, aliases, or
// custom Symbol.hasInstance protos), so it can never overlap any other case
const isStrictlyCoveredAt = (
	branch: BaseRoot,
	candidate: DiscriminantCandidate
): boolean => {
	let value = branch._in
	for (const k of candidate.path) {
		if (typeof k === "number" || !isObjectIntersection(value)) return false
		const prop = value.structure?.byKey[k]
		if (!prop?.required) return false
		value = prop.value
	}
	if (value.hasAlias) return false
	if (candidate.kind === "unit") {
		return (
			value.branches.length > 0 &&
			value.branches.every(isUnitCaseAt(candidate.path.length))
		)
	}
	return strictDomainCaseOf(value, candidate.path.length > 0) !== undefined
}

type CaseResolutionContext = {
	best: DiscriminantCandidate
	location: DiscriminantLocation
	defaultPairs: BranchEntry[]
	node: Union.Node
	ownEnumerableDefault?: true
}

type BranchEntry = {
	originalIndex: number
	branch: BaseRoot
}

const createCaseResolutionContext = (
	viableCandidates: DiscriminantCandidate[],
	node: Union.Node
): CaseResolutionContext => {
	const covering = new Set(
		viableCandidates.filter(
			c => branchesHeldBy(c).size === node.branches.length
		)
	)
	// shorter paths first, then keys every branch holds (no default case), then
	// the most cases
	const ordered = viableCandidates.sort(
		(l, r) =>
			l.path.length - r.path.length ||
			Number(covering.has(r)) - Number(covering.has(l)) ||
			Object.keys(r.cases).length - Object.keys(l.cases).length
	)

	const best = ordered[0]

	const location: DiscriminantLocation = {
		kind: best.kind,
		path: best.path,
		pathStr: optionallyChainPropString(best.path)
	}

	const covered = branchesHeldBy(best)

	const defaultPairs: BranchEntry[] = []
	for (
		let originalIndex = 0;
		originalIndex < node.branches.length;
		originalIndex++
	) {
		const branch = node.branches[originalIndex]
		if (covered.has(originalIndex) && isStrictlyCoveredAt(branch, best))
			continue
		defaultPairs.push({ originalIndex, branch })
	}

	return {
		best,
		location,
		defaultPairs,
		node
	}
}

const branchesHeldBy = (candidate: DiscriminantCandidate): Set<number> => {
	const held = new Set<number>()
	for (const { branchIndices } of Object.values(candidate.cases))
		for (const i of branchIndices) held.add(i)
	return held
}

const resolveCase = (
	ctx: CaseResolutionContext,
	key: CaseKey
): BranchEntry[] | null => {
	const caseCtx = ctx.best.cases[key] as MutableCaseContext
	let resolvedEntries: BranchEntry[] | null = []

	// a branch with several units at the path, like "'a' | 'b'", is a case of each
	for (const originalIndex of caseCtx.branchIndices) {
		const pruned = pruneDiscriminant(
			ctx.node.branches[originalIndex],
			ctx.location
		)
		if (pruned === null) {
			// if any branch of the union has no constraints (i.e. is
			// unknown), the others won't affect the resolution type, but could still
			// remove additional cases from defaultPairs
			resolvedEntries = null
		} else resolvedEntries?.push({ originalIndex, branch: pruned })
	}

	if (ctx.defaultPairs.length) {
		const discriminantNode = discriminantCaseToNode(
			caseCtx.condition,
			ctx.location.path,
			ctx.node.$
		)
		let anyValueDiscriminantNode: BaseRoot | undefined
		const nextDefaults: BranchEntry[] = []
		const branchSet =
			caseCtx.seen ??
			(caseCtx.branchIndices.length >= 8 ?
				new Set(caseCtx.branchIndices)
			:	undefined)

		for (let i = 0; i < ctx.defaultPairs.length; i++) {
			const entry = ctx.defaultPairs[i]
			const inCase =
				branchSet ?
					branchSet.has(entry.originalIndex)
				:	caseCtx.branchIndices.includes(entry.originalIndex)
			if (!inCase) {
				const intersection = intersectNodesRoot(
					entry.branch._in,
					discriminantNode,
					ctx.node.$
				)
				if (
					!(intersection instanceof Disjoint) ||
					disjointLeavesKeyOverlap(entry.branch._in, intersection) ||
					// a branch disjoint above the case may reach it through a primitive's
					// keys, e.g. a string's characters
					(intersection.some(
						disjointEntry =>
							disjointEntry.path.length < ctx.location.path.length
					) &&
						entry.branch._in.overlaps(
							(anyValueDiscriminantNode ??= discriminantCaseToNode(
								caseCtx.condition,
								ctx.location.path,
								ctx.node.$,
								{ fromAnyValue: true }
							))
						))
				) {
					// include cases where an object not including the
					// discriminant path might have that value present as an undeclared key
					const overlapping = pruneDiscriminant(entry.branch, ctx.location)
					if (overlapping === null) resolvedEntries = null
					else {
						resolvedEntries?.push({
							originalIndex: entry.originalIndex,
							branch: overlapping
						})
					}
				} else if (
					disjointUsesOwnEnumerableCheck(entry.branch._in, intersection)
				)
					ctx.ownEnumerableDefault = true
				nextDefaults.push(entry)
			}
		}

		ctx.defaultPairs = nextDefaults
	}

	// branches alike only at the case's value aren't alike once pruned of it;
	// keep them as the union has them so reducing the case stays determinate
	if (
		resolvedEntries &&
		!ctx.node.ordered &&
		resolvedEntries.some(entry => entry.branch.tfs) &&
		!staysDeterminate(resolvedEntries)
	) {
		resolvedEntries = resolvedEntries.map(({ originalIndex }) => ({
			originalIndex,
			branch: ctx.node.branches[originalIndex]
		}))
	}

	return resolvedEntries
}

const viableOrderedCandidates = (
	candidates: DiscriminantCandidate[],
	originalBranches: readonly Union.ChildNode[]
): DiscriminantCandidate[] => {
	const viableCandidates = candidates.filter(candidate => {
		const caseGroups = Object.values(candidate.cases).map(
			caseCtx => caseCtx.branchIndices
		)

		// compare each group against all subsequent groups.
		for (let i = 0; i < caseGroups.length - 1; i++) {
			const currentGroup = caseGroups[i]
			for (let j = i + 1; j < caseGroups.length; j++) {
				const nextGroup = caseGroups[j]

				// for each group pair, check for branches whose order was reversed
				for (const currentIndex of currentGroup) {
					for (const nextIndex of nextGroup) {
						if (currentIndex > nextIndex) {
							if (
								originalBranches[currentIndex]._in.overlaps(
									originalBranches[nextIndex]._in
								)
							) {
								// if the order was not preserved and the branches overlap,
								// this is not a viable discriminant as it cannot guarantee the same behavior
								return false
							}
						}
					}
				}
			}
		}

		// branch groups preserved order for non-disjoint pairs and is viable
		return true
	})

	return viableCandidates
}

export const discriminantCaseToNode = (
	caseDiscriminant: CaseDiscriminant,
	path: PropertyKey[],
	$: BaseScope,
	{ fromAnyValue }: { fromAnyValue?: boolean } = {}
): BaseRoot => {
	let node: BaseRoot =
		caseDiscriminant === "undefined" ? $.node("unit", { unit: undefined })
		: caseDiscriminant === "null" ? $.node("unit", { unit: null })
		: caseDiscriminant === "boolean" ? $.units([true, false])
		: caseDiscriminant.is("domain") && caseDiscriminant.domain === "number" ?
			$.node("domain", typeofNumber)
		:	caseDiscriminant
	for (let i = path.length - 1; i >= 0; i--) {
		const key = path[i]
		const value = node
		// the case is of any data holding the value there, so its keys are
		// open whatever $ configures for undeclared ones
		const structure =
			typeof key === "number" ?
				$.node("structure", {
					undeclared: "ignore",
					sequence: $.node("sequence", {
						// create unknown for preceding elements (could be optimized with safe imports)
						prefix: [...range(key).map(_ => $.node("intersection", {})), value],
						variadic: $.node("intersection", {})
					})
				})
			:	$.node("structure", {
					undeclared: "ignore",
					required: [$.node("required", { key, value })]
				})
		node = $.node(
			"intersection",
			typeof key === "number" ?
				{ proto: $.node("proto", { proto: Array }), structure }
			:	{ domain: $.node("domain", { domain: "object" }), structure }
		)
		if (fromAnyValue && isReadableOnPrimitive(key)) {
			node = $.node("union", {
				branches: [
					node,
					// an index is a key of any object, not only an array's element
					...(typeof key === "number" ?
						[
							$.node("intersection", {
								domain: $.node("domain", { domain: "object" }),
								structure: $.node("structure", {
									undeclared: "ignore",
									required: [$.node("required", { key: `${key}`, value })]
								})
							})
						]
					:	[]),
					$.node("domain", { domain: "string" }),
					$.node("domain", typeofNumber),
					$.node("domain", { domain: "bigint" }),
					$.node("domain", { domain: "symbol" }),
					$.node("unit", { unit: true }),
					$.node("unit", { unit: false })
				]
			})
		}
	}
	return node
}

// a typeof check doesn't exclude NaN or Infinity
const typeofNumber: Domain.Inner = {
	domain: "number",
	numberAllowsNaN: true,
	numberAllowsInfinity: true
}

const optionallyChainPropString = (path: PropertyKey[]): string =>
	path.reduce<string>(
		(acc, k) => acc + compileLiteralPropAccess(k, true),
		"data"
	)

export const intersectBranches = (
	l: readonly Union.ChildNode[],
	r: readonly Union.ChildNode[],
	ctx: IntersectionContext
): readonly Union.ChildNode[] | Disjoint => {
	// If the corresponding r branch is identified as a subtype of an l branch, the
	// value at rIndex is set to null so we can avoid including previous/future
	// intersections in the reduced result.
	const batchesByR: (BaseRoot[] | null)[] = r.map(() => [])
	for (let lIndex = 0; lIndex < l.length; lIndex++) {
		let candidatesByR: { [rIndex: number]: BaseRoot } = {}
		for (let rIndex = 0; rIndex < r.length; rIndex++) {
			if (batchesByR[rIndex] === null) {
				// rBranch is a subtype of an lBranch and
				// will not yield any distinct intersection
				continue
			}
			if (l[lIndex].equals(r[rIndex]) && sameBoundUnits(l[lIndex], r[rIndex])) {
				// Combination of subtype and supertype cases
				batchesByR[rIndex] = null
				candidatesByR = {}
				break
			}
			const branchIntersection = intersectOrPipeNodes(l[lIndex], r[rIndex], ctx)
			if (branchIntersection instanceof Disjoint) {
				// Doesn't tell us anything useful about their relationships
				// with other branches
				continue
			}
			if (branchIntersection.equals(l[lIndex])) {
				// If the current l branch is a subtype of r, intersections
				// with previous and remaining branches of r won't lead to
				// distinct intersections.
				batchesByR[rIndex]!.push(
					sameBoundUnits(branchIntersection, l[lIndex]) ?
						l[lIndex]
					:	branchIntersection
				)
				candidatesByR = {}
				break
			}
			if (
				branchIntersection.equals(r[rIndex]) &&
				sameBoundUnits(branchIntersection, r[rIndex])
			) {
				// If the current r branch is a subtype of l, set its batch to
				// null, removing any previous intersections and preventing any
				// of its remaining intersections from being computed.
				batchesByR[rIndex] = null
			} else {
				// If neither l nor r is a subtype of the other, add their
				// intersection as a candidate (could still be removed if it is
				// determined l or r is a subtype of a remaining branch).
				candidatesByR[rIndex] = branchIntersection
			}
		}
		for (const rIndex in candidatesByR) {
			// batchesByR at rIndex should never be null if it is in candidatesByR
			batchesByR[rIndex]![lIndex] = candidatesByR[rIndex]
		}
	}
	// Compile the reduced intersection result, including:
	// 		1. Remaining candidates resulting from distinct intersections or strict subtypes of r
	// 		2. Original r branches corresponding to indices with a null batch (subtypes of l)
	const resultBranches = batchesByR.flatMap(
		// ensure unions returned from branchable intersections like sequence are flattened
		(batch, i) => batch?.flatMap(branch => branch.branches) ?? r[i]
	)
	return resultBranches.length === 0 ?
			Disjoint.init("union", l, r)
		:	resultBranches
}

// morphs that transform alike are one morph from either input
const mergeMorphBranches = (
	branches: readonly Union.ChildNode[],
	$: BaseScope
): readonly Union.ChildNode[] => {
	if (!branches.some(branch => branch.is("morph"))) return branches
	const merged: Union.ChildNode[] = []
	for (const branch of branches) {
		if (!branch.is("morph")) {
			merged.push(branch)
			continue
		}
		const matchingIndex = merged.findIndex(
			matching => matching.is("morph") && matching.sameMorphs(branch)
		)
		if (matchingIndex === -1) {
			merged.push(branch)
			continue
		}
		const matching = merged[matchingIndex] as Morph.Node
		const mergedHead =
			matching.head && branch.head ?
				matching.head.rawOr(branch.head)
			:	matching._in.rawOr(branch._in)
		merged[matchingIndex] = $.node("morph", {
			...matching.inner,
			morphs: [mergedHead, ...matching.piped]
		})
	}
	return merged
}

const unknownUnionBranches = [
	"string",
	"number",
	"object",
	"bigint",
	"symbol",
	"true",
	"false",
	"undefined",
	"null"
] as const

let unknownUnionHashes: string[] | undefined

// a union of every domain and unit without one allows anything
const isUnknownUnion = (branches: readonly Union.ChildNode[]): boolean => {
	if (branches.length !== unknownUnionBranches.length || !$ark.kw) return false
	unknownUnionHashes ??= unknownUnionBranches
		.map(name => $ark.kw[name].hash)
		.sort()
	return branches.every((branch, i) => branch.hash === unknownUnionHashes![i])
}

const domainBits: Record<Domain, number> = {
	undefined: 1,
	null: 2,
	boolean: 4,
	number: 8,
	string: 16,
	bigint: 32,
	symbol: 64,
	object: 128
}

// a unit's own bit above its domain's
export const unitBitsOf = (domain: Domain): number => domainBits[domain] * 257

const anyUnit = 255 * 256

const anyDomain = 255 + anyUnit

const ordinaryHasInstance = Function.prototype[Symbol.hasInstance]

// what an input it allows could be, read without writing that input. A proto tests
// a unit with `instanceof`, which a class's `Symbol.hasInstance` can answer for any
// domain, though a domain it never tests is disjoint from all but objects
export const domainsOf = (node: BaseRoot): number => {
	if (node.is("unit")) return unitBitsOf(node.domain)
	if (node.is("domain")) return domainBits[node.domain]
	if (node.is("proto")) {
		return isOrdinaryProto(node) ?
				domainBits.object
			:	domainBits.object | anyUnit
	}
	if (node.is("intersection"))
		return node.basis ? domainsOf(node.basis) : anyDomain
	if (node.is("morph"))
		return node.head && !node.declaredIn ? domainsOf(node.head) : anyDomain
	if (node.is("union")) {
		let domains = 0
		for (const branch of node.branches) domains |= domainsOf(branch)
		return domains
	}
	return anyDomain
}

const hasNoMeta = (meta: object): boolean =>
	isEmptyObject(meta) && Object.getOwnPropertySymbols(meta).length === 0

const isBareUnit = (branch: Union.ChildNode): boolean =>
	branch.is("unit") && hasNoMeta(branch.meta)

const pureDomainBitOf = (mask: number): number => {
	const base = mask & 255
	return (
			base !== 0 && (base & (base - 1)) === 0 && (mask & ~(base * 257)) === 0
		) ?
			base
		:	0
}

// appends to the list a map holds at a key
const pushAt = <k, v>(map: Map<k, v[]>, key: k, value: v): void => {
	const list = map.get(key)
	if (list) list.push(value)
	else map.set(key, [value])
}

const requiresProps = (branch: Union.ChildNode): branch is Intersection.Node =>
	branch.is("intersection") &&
	!branch.hasAlias &&
	!!branch.structure?.required?.length

export const reduceBranches = ({
	branches,
	ordered
}: Union.Inner): readonly Union.ChildNode[] => {
	if (branches.length < 2) return branches

	// sorted, equal units are adjacent, and units that aren't equal are disjoint
	if (!ordered && branches.every(isBareUnit))
		return branches.filter((branch, i) => !i || !branch.equals(branches[i - 1]))

	const uniquenessByIndex: Record<number, boolean> = branches.map(() => true)
	// branches sharing no domain are disjoint, most of a union's pairs
	const domains = branches.map(domainsOf)

	const checkPair = (i: number, j: number): void => {
		if (!uniquenessByIndex[j] || !(domains[i] & domains[j])) return
		const l = branches[i]
		const r = branches[j]
		// its props hold the same inputs, except where reading an alias could throw,
		// so that's left for after what would first read one
		const readsInputs =
			l.is("intersection") && r.is("intersection") && !l.hasAlias && !r.hasAlias
		if (readsInputs && requireDisjointProps(l, r, inputOf)) return
		if (l.equals(r)) {
			// only one of two equal branches is marked redundant, so a copy is still
			// included: the undescribed one if only one has meta, otherwise one
			// carrying a custom bound unit, and in an ordered union the first
			uniquenessByIndex[
				(
					!ordered &&
					((!hasNoMeta(l.meta) && hasNoMeta(r.meta)) ||
						(hasNoMeta(l.meta) === hasNoMeta(r.meta) &&
							!hasCustomBoundUnit(l) &&
							hasCustomBoundUnit(r)))
				) ?
					i
				:	j
			] = false
			return
		}
		// units that aren't equal are disjoint
		if (l.is("unit") && r.is("unit")) return
		// an alias branch is reduced once the union is rebuilt from its resolution
		if (l.topAlias || r.topAlias) return
		if (!readsInputs && requireDisjointProps(l._in, r._in, valueOf)) return
		const intersection = intersectNodesRoot(l._in, r._in, branches[0].$)!
		if (intersection instanceof Disjoint) return

		const joined = !ordered && assertDeterminateOverlap(l, r)

		// a joined branch whose input is a subtype of another's keeps keys the
		// other deletes, unless that one deletes none
		if (intersection.equals(l._in)) {
			// of two with the same input, the one deleting none is kept
			if (joined && !l.alters && intersection.equals(r._in))
				uniquenessByIndex[j] = false
			// preserve ordered branches that are a subtype of a subsequent branch
			else uniquenessByIndex[i] = !!ordered || (joined && r.alters)
		} else if (intersection.equals(r._in))
			uniquenessByIndex[j] = joined && l.alters
	}

	const reducePairwise = (indices: readonly number[]): void => {
		for (let a = 0; a < indices.length; a++) {
			const i = indices[a]
			for (let b = a + 1; b < indices.length && uniquenessByIndex[i]; b++)
				checkPair(i, indices[b])
		}
	}

	// many objects are compared only with those alike at a key each requires as
	// a unit, or as one domain: the rest are disjoint there
	const reduceObjectSubset = (
		indices: number[],
		splitKeys: ReadonlySet<Key>,
		depth: number
	): void => {
		if (indices.length >= 16 && depth < 32) {
			const structureAt = (i: number) =>
				(branches[i] as Intersection.Node).structure!
			// closed required-only string-key objects with different key sets are
			// disjoint, so split them before scanning shared keys or pairs
			if (
				depth === 0 &&
				indices.every(i => {
					const s = structureAt(i)
					return (
						s.undeclared === "reject" &&
						!s.optional?.length &&
						!s.index?.length &&
						s.required!.every(prop => typeof prop.key === "string")
					)
				})
			) {
				const keyIds = new Map<Key, number>()
				const byKeySet = new Map<string, number[]>()
				for (const i of indices) {
					const ids = structureAt(i).required!.map(prop => {
						let id = keyIds.get(prop.key)
						if (id === undefined) keyIds.set(prop.key, (id = keyIds.size))
						return id
					})
					pushAt(byKeySet, ids.sort((l, r) => l - r).join(","), i)
				}
				if (byKeySet.size > 1) {
					for (const bucket of byKeySet.values())
						reduceObjectSubset(bucket, splitKeys, depth + 1)
					return
				}
			}
			for (const { key } of structureAt(indices[0]).required!) {
				if (splitKeys.has(key)) continue
				let allRequired = true
				let allUnits = true
				let allPureDomain = true
				for (const i of indices) {
					const prop = structureAt(i).byKey[key]
					if (!prop?.required) {
						allRequired = false
						break
					}
					if (allUnits && !prop.value.is("unit")) allUnits = false
					if (allPureDomain && !pureDomainBitOf(domainsOf(prop.value)))
						allPureDomain = false
					if (!allUnits && !allPureDomain) break
				}
				if (!allRequired || (!allUnits && !allPureDomain)) continue
				const buckets = new Map<unknown, number[]>()
				for (const i of indices) {
					const { value } = structureAt(i).byKey[key]!
					pushAt(
						buckets,
						allUnits ?
							(value as Unit.Node).unitJson
						:	pureDomainBitOf(domainsOf(value)),
						i
					)
				}
				if (buckets.size > 1) {
					const nextSplitKeys = new Set(splitKeys).add(key)
					for (const bucket of buckets.values())
						reduceObjectSubset(bucket, nextSplitKeys, depth + 1)
					return
				}
			}
		}
		reducePairwise(indices)
	}

	const all = branches.map((_, i) => i)
	const byDomain = new Map<number, number[]>()
	if (branches.every(requiresProps)) reduceObjectSubset(all, new Set(), 0)
	else if (
		branches.length >= 16 &&
		domains.every((mask, i) => {
			const bit = pureDomainBitOf(mask)
			if (bit) pushAt(byDomain, bit, i)
			return bit
		})
	) {
		for (const [bit, bucket] of byDomain) {
			if (
				bit === domainBits.object &&
				bucket.every(i => requiresProps(branches[i]))
			)
				reduceObjectSubset(bucket, new Set(), 0)
			else reducePairwise(bucket)
		}
	} else reducePairwise(all)

	const uniqueBranches = branches.filter((_, i) => uniquenessByIndex[i])
	return ordered ? uniqueBranches : mergeAlike(uniqueBranches)
}

const inputOf = (prop: Prop.Node): BaseRoot => prop.value._in

const valueOf = (prop: Prop.Node): BaseRoot => prop.value

// objects requiring a key whose inputs can't meet are disjoint, without
// intersecting the rest of their structures or reading their inputs
const requireDisjointProps = (
	l: BaseRoot,
	r: BaseRoot,
	inputAt: (prop: Prop.Node) => BaseRoot
): boolean => {
	if (!l.is("intersection") || !r.is("intersection")) return false
	const rProps = r.structure?.byKey
	if (!rProps) return false
	const required = l.structure?.required ?? []
	// values telling branches apart are mostly units, decided without their inputs
	// up to the first pair whose intersection could call a predicate or `instanceof`
	for (const prop of required) {
		const match = rProps[prop.key]
		if (!match?.required || prop.value === match.value) continue
		if (valuesAreDisjoint(prop.value, match.value)) return true
		break
	}
	for (const prop of required) {
		const match = rProps[prop.key]
		if (
			match?.required &&
			intersectNodesRoot(inputAt(prop), inputAt(match), l.$) instanceof Disjoint
		)
			return true
	}
	return prefixesAreDisjoint(l, r)
}

// whether values can't meet by their domains, their units, or the first key or
// element both require with values that differ, which is as far as nothing has
// to be intersected
const valuesAreDisjoint = (l: BaseRoot, r: BaseRoot): boolean => {
	if (!(domainsOf(l) & domainsOf(r))) return true
	if (l.is("unit")) return r.is("unit") && l.unitJson !== r.unitJson
	if (!l.is("intersection") || !r.is("intersection")) return false
	const rProps = r.structure?.byKey
	if (rProps) {
		for (const prop of l.structure?.required ?? []) {
			const match = rProps[prop.key]
			if (!match?.required || prop.value === match.value) continue
			return valuesAreDisjoint(prop.value, match.value)
		}
	}
	return prefixesAreDisjoint(l, r)
}

// tuples whose first elements to differ can't meet are disjoint
const prefixesAreDisjoint = (
	l: Intersection.Node,
	r: Intersection.Node
): boolean => {
	const lPrefix = l.structure?.sequence?.prefix
	const rPrefix = r.structure?.sequence?.prefix
	if (!lPrefix || !rPrefix) return false
	for (let i = 0; i < lPrefix.length && i < rPrefix.length; i++) {
		if (lPrefix[i] !== rPrefix[i])
			return valuesAreDisjoint(lPrefix[i], rPrefix[i])
	}
	return false
}

// branches differing in one way union to one branch
const mergeAlike = (
	branches: readonly Union.ChildNode[]
): readonly Union.ChildNode[] => {
	const candidates = mergeCandidates(branches)
	if (!candidates) return branches
	const { rangeCandidates, propGroups } = candidates
	if (rangeCandidates) {
		for (let i = 0; i < branches.length; i++) {
			for (const j of rangeCandidates[i]) {
				const merged = mergeRangeBranches(branches[i], branches[j])
				if (!merged) continue
				return reduceBranches({
					branches: branches.flatMap((branch, k) =>
						k === i ? merged
						: k === j ? []
						: branch
					)
				})
			}
		}
	}
	if (propGroups.length) {
		const mergePass: PropMergePass = {
			replacements: new Map(),
			dropped: new Set(),
			claimed: new Set()
		}
		for (const { key, indices } of propGroups) {
			const available = indices.filter(idx => !mergePass.claimed.has(idx))
			if (available.length >= 2)
				mergePropGroup(branches, available, key, mergePass)
		}
		if (mergePass.replacements.size) {
			return reduceBranches({
				branches: branches.flatMap((branch, k) =>
					mergePass.replacements.has(k) ? mergePass.replacements.get(k)!
					: mergePass.dropped.has(k) ? []
					: branch
				)
			})
		}
	}
	return branches
}

type PropMergePass = {
	replacements: Map<number, Union.ChildNode>
	dropped: Set<number>
	claimed: Set<number>
}

type PropMergeGroup = {
	key: Key
	indices: number[]
}

type MergeCandidates = {
	rangeCandidates: number[][] | undefined
	propGroups: PropMergeGroup[]
}

// the later branches each could merge with: those sharing everything but a
// range or one prop, and for a unit, which could extend any range, every
// intersection
const mergeCandidates = (
	branches: readonly Union.ChildNode[]
): MergeCandidates | undefined => {
	const ids = new Map<unknown, number>()
	const signatureId = (hashOrKey: unknown) => {
		let id = ids.get(hashOrKey)
		if (id === undefined) ids.set(hashOrKey, (id = ids.size))
		return id
	}
	const hashIds = (nodes: readonly BaseNode[]) => {
		if (!nodes.length) return ""
		if (nodes.length === 1) return `${signatureId(nodes[0].hash)}`
		let s = `${signatureId(nodes[0].hash)}`
		for (let i = 1; i < nodes.length; i++) s += `,${signatureId(nodes[i].hash)}`
		return s
	}
	const units: number[] = []
	const intersections: number[] = []
	for (let i = 0; i < branches.length; i++) {
		const branch = branches[i]
		if (branch.is("intersection")) intersections.push(i)
		else if (
			branch.is("unit") &&
			(typeof branch.unit === "number" || branch.unit instanceof Date)
		)
			units.push(i)
	}
	// only an intersection merges, with another or a unit extending its range
	if (!intersections.length || intersections.length + units.length < 2) return
	const rangeAlike = new Map<string, number[]>()
	let hasRangePair = false
	// a range merges with a branch sharing everything else, even with no range of its own
	for (let f = 0; f < rangeFamilies.length; f++) {
		const family = rangeFamilies[f]
		let anyInFamily = false
		for (let idx = 0; idx < intersections.length; idx++) {
			const inner = (branches[intersections[idx]] as Intersection.Node).inner
			for (let k = 0; k < family.kinds.length; k++) {
				if (inner[family.kinds[k]]) {
					anyInFamily = true
					break
				}
			}
			if (anyInFamily) break
		}
		if (!anyInFamily) continue
		for (let idx = 0; idx < intersections.length; idx++) {
			const i = intersections[idx]
			const branch = branches[i] as Intersection.Node
			const key = `${f}:${hashIds(childrenExcept(branch, family.kinds))}`
			const bucket = rangeAlike.get(key)
			if (bucket) {
				bucket.push(i)
				hasRangePair = true
			} else rangeAlike.set(key, [i])
		}
	}
	// props merge only between structures with the same keys, so most never hash
	const byKeys = new Map<string, number[]>()
	for (let idx = 0; idx < intersections.length; idx++) {
		const i = intersections[idx]
		const { structure } = branches[i] as Intersection.Node
		if (!structure) continue
		const props = structure.props
		const keys = new Array<number>(props.length)
		for (let p = 0; p < props.length; p++) keys[p] = signatureId(props[p].key)
		keys.sort((l, r) => l - r)
		const keySig = keys.join()
		const bucket = byKeys.get(keySig)
		if (bucket) bucket.push(i)
		else byKeys.set(keySig, [i])
	}
	const propGroupsBySig = new Map<string, PropMergeGroup>()
	for (const bucket of byKeys.values()) {
		if (bucket.length < 2) continue
		for (let b = 0; b < bucket.length; b++) {
			const i = bucket[b]
			const branch = branches[i] as Intersection.Node
			const structure = branch.structure!
			const rest = `${hashIds(childrenExcept(branch, ["structure"]))}|${structure.undeclared}|${hashIds(structure.index ?? [])}|${structure.sequence?.hash}`
			// the other props keep their order
			const propNodes = structure.props
			const propCount = propNodes.length
			const propIds = new Array<number>(propCount)
			for (let p = 0; p < propCount; p++)
				propIds[p] = signatureId(propNodes[p].hash)
			const prefix = new Array<string>(propCount)
			const suffix = new Array<string>(propCount)
			prefix[0] = ""
			for (let p = 1; p < propCount; p++) {
				prefix[p] =
					p === 1 ? `${propIds[0]}` : `${prefix[p - 1]},${propIds[p - 1]}`
			}
			suffix[propCount - 1] = ""
			for (let p = propCount - 2; p >= 0; p--) {
				suffix[p] =
					p === propCount - 2 ?
						`${propIds[propCount - 1]}`
					:	`${propIds[p + 1]},${suffix[p + 1]}`
			}
			for (let p = 0; p < propCount; p++) {
				const prop = propNodes[p]
				const others =
					!prefix[p] ? suffix[p]
					: !suffix[p] ? prefix[p]
					: `${prefix[p]},${suffix[p]}`
				const sig = `${rest}|${signatureId(prop.key)}|${others}`
				const group = propGroupsBySig.get(sig)
				if (group) group.indices.push(i)
				else propGroupsBySig.set(sig, { key: prop.key, indices: [i] })
			}
		}
	}
	const propGroups: PropMergeGroup[] = []
	for (const group of propGroupsBySig.values())
		if (group.indices.length >= 2) propGroups.push(group)

	let rangeCandidates: number[][] | undefined
	if (hasRangePair || units.length) {
		const candidates = branches.map(() => new Set<number>())
		const pair = (i: number, j: number) =>
			i < j ? candidates[i].add(j) : candidates[j].add(i)
		for (const indices of rangeAlike.values()) {
			for (let a = 0; a < indices.length; a++) {
				for (let b = a + 1; b < indices.length; b++)
					pair(indices[a], indices[b])
			}
		}
		for (const u of units) for (const i of intersections) pair(u, i)
		rangeCandidates = candidates.map(set => [...set].sort((l, r) => l - r))
	}
	if (!rangeCandidates && !propGroups.length) return
	return { rangeCandidates, propGroups }
}

// merge all branches in a prop-alike group that share exact structure/meta
// except at `propKey` in a single O(G) pass rather than O(G^2) pairwise steps
const mergePropGroup = (
	branches: readonly Union.ChildNode[],
	indices: readonly number[],
	propKey: Key,
	pass: PropMergePass
): void => {
	const byMeta = new Map<string, number[]>()
	for (const idx of indices) {
		const branch = branches[idx] as Intersection.Node
		const structure = branch.structure!
		const prop = structure.byKey[propKey]
		if (
			!prop ||
			prop.value.hasAlias ||
			(prop.value.is("union") && prop.value.ordered) ||
			(prop.is("optional") && prop.hasDef())
		)
			continue
		const metaKey = `${JSON.stringify(branch.metaJson)}\0${JSON.stringify(structure.metaJson)}\0${JSON.stringify(prop.metaJson)}`
		pushAt(byMeta, metaKey, idx)
	}
	for (const bucket of byMeta.values()) {
		if (bucket.length < 2) continue
		const leadIdx = bucket[0]
		const lead = branches[leadIdx] as Intersection.Node
		const leadStruct = lead.structure!
		const leadProp = leadStruct.byKey[propKey]!
		const leadRest = childrenExcept(lead, ["structure"])
		const matchedIndices: number[] = []
		const matchedProps: Prop.Node[] = [leadProp]
		for (let b = 1; b < bucket.length; b++) {
			const idx = bucket[b]
			const r = branches[idx] as Intersection.Node
			const rStruct = r.structure!
			if (
				leadStruct.props.length !== rStruct.props.length ||
				leadStruct.undeclared !== rStruct.undeclared ||
				!sameSymbolMeta(lead.meta, r.meta) ||
				!sameSymbolMeta(leadStruct.meta, rStruct.meta) ||
				!nodesEqual(leadStruct.index ?? [], rStruct.index ?? []) ||
				!sequencesMatch(leadStruct.sequence, rStruct.sequence) ||
				!nodesEqual(leadRest, childrenExcept(r, ["structure"]))
			)
				continue
			let otherPropsMatch = true
			for (const prop of leadStruct.props) {
				if (prop.key === propKey) continue
				const match = rStruct.byKey[prop.key]
				if (
					!match ||
					!hashesMatch(prop, match) ||
					!sameSymbolMeta(prop.meta, match.meta) ||
					!sameBoundUnits(prop, match)
				) {
					otherPropsMatch = false
					break
				}
			}
			if (!otherPropsMatch) continue
			const rProp = rStruct.byKey[propKey]!
			if (
				!sameSymbolMeta(leadProp.meta, rProp.meta) ||
				(hashesMatch(leadProp, rProp) && sameBoundUnits(leadProp, rProp))
			)
				continue
			matchedIndices.push(idx)
			matchedProps.push(rProp)
		}
		if (!matchedIndices.length) continue
		const kind = matchedProps.every(p => p.required) ? "required" : "optional"
		const structure: dict = {
			...leadStruct.inner,
			order: leadStruct.keyOrder
		}
		structure[leadProp.kind] = leadStruct[leadProp.kind]!.filter(
			prop => prop !== leadProp
		)
		const mergedValue = lead.$.node("union", {
			branches: matchedProps.flatMap(p => p.value.branches)
		})
		structure[kind] = [
			...((structure[kind] as Prop.Node[] | undefined) ?? []),
			lead.$.node(kind, {
				key: leadProp.key,
				value: mergedValue,
				meta: leadProp.meta
			})
		]
		const merged = lead.$.node("intersection", {
			...lead.inner,
			structure: lead.$.node("structure", {
				...structure,
				meta: leadStruct.meta
			} as never),
			meta: lead.meta
		}) as Union.ChildNode
		pass.replacements.set(leadIdx, merged)
		pass.claimed.add(leadIdx)
		for (const idx of matchedIndices) {
			pass.dropped.add(idx)
			pass.claimed.add(idx)
		}
	}
}

// branches alike but for their range, like 0 < number < 5 and 3 <= number < 10,
// are one if their ranges connect, or meet at a value neither includes, which
// the one excludes. a unit is a range of one value
const mergeRangeBranches = (
	a: Union.ChildNode,
	b: Union.ChildNode
): Union.ChildNode | undefined => {
	const [l, r] = a.is("intersection") ? [a, b] : [b, a]
	if (!l.is("intersection") || allowsUnbounded(l)) return
	const family = rangeFamilies.find(
		family =>
			rangeFamilyMatchesNode(family, l) &&
			family.kinds.some(
				kind => l.inner[kind] || (r.is("intersection") && r.inner[kind])
			)
	)
	if (!family) return
	const rest = childrenExcept(l, family.kinds)
	const rRange =
		r.is("intersection") ?
			nodesEqual(rest, childrenExcept(r, family.kinds)) && rangeOf(r, family)
		: (
			r.is("unit") &&
			(family.lower === "after" ?
				r.unit instanceof Date
			:	typeof r.unit === "number") &&
			rest.every(child => child.allowsUnused(r.unit as never))
		) ?
			pointRange((r.unit as number | Date).valueOf())
		:	undefined
	const range = rRange && mergeRange(rangeOf(l, family), rRange, family)
	if (!range || !sameMeta([l, r])) return
	const bounds = [l, r].flatMap(branch =>
		branch.is("unit") ?
			[branch]
		:	branch.children.filter(child =>
				family.kinds.some(kind => kind === child.kind)
			)
	)
	if (!sameMeta(bounds)) return
	const rangeBounds = bounds.filter(bound => !bound.is("unit"))
	const unit =
		family.lower === "after" ? undefined : boundUnitOf(rangeBounds[0])
	if (
		family.lower !== "after" &&
		!rangeBounds.every(bound => sameBoundUnit(boundUnitOf(bound), unit))
	)
		return
	const inner: dict = { ...l.inner, meta: l.meta }
	for (const kind of family.kinds) delete inner[kind]
	return l.$.node(
		"intersection",
		Object.assign(inner, rangeInner(range, family, bounds[0].meta, unit, l.$))
	) as Union.ChildNode
}

type RangeKind =
	| "min"
	| "max"
	| "notEqual"
	| "minLength"
	| "maxLength"
	| "exactLength"
	| "notEqualLength"
	| "after"
	| "before"

interface RangeFamily {
	lower: "min" | "minLength" | "after"
	upper: "max" | "maxLength" | "before"
	excluded: "notEqual" | "notEqualLength"
	kinds: RangeKind[]
	// lengths and Dates are integers whose bounds are inclusive
	integral: boolean
}

const rangeFamilies: RangeFamily[] = [
	{
		lower: "min",
		upper: "max",
		excluded: "notEqual",
		kinds: ["min", "max", "notEqual"],
		integral: false
	},
	{
		lower: "minLength",
		upper: "maxLength",
		excluded: "notEqualLength",
		kinds: ["minLength", "maxLength", "exactLength", "notEqualLength"],
		integral: true
	},
	{
		lower: "after",
		upper: "before",
		excluded: "notEqual",
		kinds: ["after", "before", "notEqual"],
		integral: true
	}
]

// bounds exclude NaN and invalid Dates, which the basis allows
const allowsUnbounded = (node: Intersection.Node): boolean | undefined =>
	node.inner.domain?.numberAllowsNaN || node.inner.proto?.dateAllowsInvalid

const hasRange = (node: Intersection.Node, family: RangeFamily): boolean =>
	rangeFamilyMatchesNode(family, node) &&
	family.kinds.some(kind => node.inner[kind])

const rangeFamilyMatchesNode = (
	family: RangeFamily,
	node: Intersection.Node
): boolean =>
	family.lower === "after" ? node.inner.proto?.proto === Date
	: family.lower === "min" ? node.inner.domain?.domain === "number"
	: true

interface Limit {
	value: number
	exclusive?: true | undefined
}

// an unbounded side is undefined
interface Range {
	lower: Limit | undefined
	upper: Limit | undefined
	excluded: number[]
}

const rangeOf = (node: Intersection.Node, family: RangeFamily): Range => {
	const exact = family.integral ? node.inner.exactLength : undefined
	const rangeLimitOf = (bound: BaseRange<any> | undefined): Limit | undefined =>
		bound && { value: bound.numRule, exclusive: bound.exclusive }
	return {
		lower:
			exact ? { value: exact.rule } : rangeLimitOf(node.inner[family.lower]),
		upper:
			exact ? { value: exact.rule } : rangeLimitOf(node.inner[family.upper]),
		excluded: (node.inner[family.excluded] ?? []).map(node =>
			node.rule.valueOf()
		)
	}
}

const pointRange = (value: number): Range => ({
	lower: { value },
	upper: { value },
	excluded: []
})

const rangeIncludes = (range: Range, value: number) =>
	(!range.lower ||
		value > range.lower.value ||
		(value === range.lower.value && !range.lower.exclusive)) &&
	(!range.upper ||
		value < range.upper.value ||
		(value === range.upper.value && !range.upper.exclusive)) &&
	!range.excluded.includes(value)

// the range including what either does, if all it adds is one value at most
const mergeRange = (
	l: Range,
	r: Range,
	family: RangeFamily
): Range | undefined => {
	// first starts no later than second
	const [first, second] =
		(
			!l.lower ||
			(r.lower &&
				(l.lower.value < r.lower.value ||
					(l.lower.value === r.lower.value && !l.lower.exclusive)))
		) ?
			[l, r]
		:	[r, l]
	const excluded: number[] = []
	if (first.upper && second.lower) {
		if (
			!family.integral &&
			first.upper.value === second.lower.value &&
			first.upper.exclusive &&
			second.lower.exclusive
		)
			excluded.push(first.upper.value)
		else {
			const distance = second.lower.value - first.upper.value
			if (family.integral && distance === 2)
				excluded.push(first.upper.value + 1)
			else if (distance > (family.integral ? 1 : 0)) return
		}
	}
	excluded.push(
		...first.excluded.filter(value => !rangeIncludes(second, value)),
		...second.excluded.filter(value => !rangeIncludes(first, value))
	)
	return {
		lower: first.lower,
		upper:
			!first.upper || !second.upper ? undefined
			: first.upper.value === second.upper.value ?
				first.upper.exclusive ?
					second.upper
				:	first.upper
			: first.upper.value > second.upper.value ? first.upper
			: second.upper,
		excluded
	}
}

const rangeInner = (
	range: Range,
	family: RangeFamily,
	meta: ArkEnv.meta,
	unit: BoundUnit | undefined,
	$: BaseScope
): object => {
	const ruleOf = (value: number) =>
		family.lower === "after" ? new Date(value) : value
	const bound = (kind: RangeFamily["lower" | "upper"], limit: Limit) =>
		$.node(kind, {
			...constraintInputOf(kind, {
				rule: ruleOf(limit.value),
				exclusive: limit.exclusive,
				...(unit ? { unit } : {})
			} as never),
			meta
		})
	return {
		// no length is less than 0
		...(range.lower &&
			!(family.lower === "minLength" && range.lower.value <= 0) && {
				[family.lower]: bound(family.lower, range.lower)
			}),
		...(range.upper && { [family.upper]: bound(family.upper, range.upper) }),
		...(range.excluded.length && {
			[family.excluded]: range.excluded.map(value =>
				$.node(family.excluded, {
					rule: ruleOf(value),
					...(unit ? { unit } : {}),
					meta
				})
			)
		})
	}
}

export const extractRoot = (l: BaseRoot, r: BaseRoot): BaseRoot =>
	partitionRoot(l, r, { remaining: maxPartitionSplits })[0]

export const excludeRoot = (l: BaseRoot, r: BaseRoot): BaseRoot =>
	partitionRoot(l, r, { remaining: maxPartitionSplits })[1]

const maxPartitionSplits = 64
const maxDateMs = 8_640_000_000_000_000

type PartitionBudget = {
	remaining: number
}

type PartitionResult = {
	extracted: Union.ChildNode[]
	excluded: Union.ChildNode[]
}

const partitionRoot = (
	l: BaseRoot,
	r: BaseRoot,
	budget: PartitionBudget
): [extracted: BaseRoot, excluded: BaseRoot] => {
	const { extracted, excluded } = partitionBranches(l.branches, r, budget)
	return [l.$.schema(extracted) as BaseRoot, l.$.schema(excluded) as BaseRoot]
}

// each branch's partition in turn, after what result already holds
const partitionBranches = (
	branches: readonly Union.ChildNode[],
	rNode: BaseRoot,
	budget: PartitionBudget,
	result: PartitionResult = { extracted: [], excluded: [] }
): PartitionResult => {
	for (const branch of branches) {
		const { extracted, excluded } = partitionBranch(branch, rNode, budget)
		result.extracted.push(...extracted)
		result.excluded.push(...excluded)
	}
	return result
}

const partitionBranch = (
	branch: Union.ChildNode,
	rNode: BaseRoot,
	budget: PartitionBudget
): PartitionResult =>
	branch.extends(rNode) ?
		{ extracted: [branch], excluded: [] }
	:	(budget.remaining > 0 &&
			branch.overlaps(rNode) &&
			(branch.is("morph") ? splitMorphBranch(branch, rNode, budget)
			: branch.is("intersection") ?
				(splitRangeBranch(branch, rNode, budget) ??
				splitPropBranch(branch, rNode, budget))
			:	undefined)) || { extracted: [], excluded: [branch] }

const splitMorphBranch = (
	branch: Morph.Node,
	rNode: BaseRoot,
	budget: PartitionBudget
): PartitionResult | undefined => {
	if (!branch.head || branch.declaredIn) return
	// a morph extends what its input does, or a morph alike whose input its own extends
	const rHeadBranches: Union.ChildNode[] = []
	for (const r of rNode.branches) {
		if (!r.is("morph")) rHeadBranches.push(r)
		else if (branch.sameMorphs(r) && !r.declaredIn && r.head)
			rHeadBranches.push(...r.head.branches)
	}
	if (!rHeadBranches.length) return
	const rHead = branch.$.schema(rHeadBranches) as BaseRoot
	const [extractedHead, excludedHead] = partitionRoot(
		branch.head,
		rHead,
		budget
	)
	if (
		extractedHead.isNever() ||
		excludedHead.isNever() ||
		hashesMatch(extractedHead, branch.head) ||
		hashesMatch(excludedHead, branch.head)
	)
		return
	budget.remaining--
	const withHead = (head: BaseRoot) =>
		branch.$.node("morph", {
			...branch.inner,
			morphs: [head, ...branch.piped],
			meta: branch.meta
		})
	const extracted = withHead(extractedHead)
	if (!extracted.extends(rNode)) return
	return {
		extracted: [...extracted.branches],
		excluded: [...withHead(excludedHead).branches]
	}
}

const normalizeRange = (
	range: Range,
	family: RangeFamily
): Range | undefined => {
	let lower =
		family.lower === "minLength" && (!range.lower || range.lower.value < 0) ?
			{ value: 0 }
		:	range.lower
	let upper = range.upper
	const excludedSet = new Set(range.excluded)
	if (family.integral) {
		if (lower?.exclusive) lower = { value: lower.value + 1 }
		if (upper?.exclusive) upper = { value: upper.value - 1 }
		while (lower && excludedSet.has(lower.value))
			lower = { value: lower.value + 1 }
		while (upper && excludedSet.has(upper.value))
			upper = { value: upper.value - 1 }
		if (family.lower === "after") {
			if (lower && lower.value > maxDateMs) return
			if (upper && upper.value < -maxDateMs) return
			if (lower && lower.value < -maxDateMs) lower = { value: -maxDateMs }
			if (upper && upper.value > maxDateMs) upper = { value: maxDateMs }
		}
		if (lower && upper && lower.value > upper.value) return
	} else {
		if (lower && !lower.exclusive && excludedSet.has(lower.value))
			lower = { value: lower.value, exclusive: true }
		if (upper && !upper.exclusive && excludedSet.has(upper.value))
			upper = { value: upper.value, exclusive: true }
		if (
			lower &&
			upper &&
			(lower.value > upper.value ||
				(lower.value === upper.value && (lower.exclusive || upper.exclusive)))
		)
			return
	}
	const excluded = [...excludedSet]
		.filter(v => (!lower || v > lower.value) && (!upper || v < upper.value))
		.sort((a, b) => a - b)
	return { lower, upper, excluded }
}

// the limit allowing less, the greater of two lower ones (1) or the lesser of
// two upper ones (-1)
const stricterLimit = (
	l: Limit | undefined,
	r: Limit | undefined,
	sign: 1 | -1
): Limit | undefined =>
	!l ? r
	: !r ? l
	: sign * l.value > sign * r.value ? l
	: sign * r.value > sign * l.value ? r
	: l.exclusive ? l
	: r

const intersectRange = (
	l: Range,
	r: Range,
	family: RangeFamily
): Range | undefined =>
	normalizeRange(
		{
			lower: stricterLimit(l.lower, r.lower, 1),
			upper: stricterLimit(l.upper, r.upper, -1),
			excluded: [...l.excluded, ...r.excluded]
		},
		family
	)

// a limit's other side, e.g. what > 5 leaves is <= 5
const outside = (limit: Limit): Limit => ({
	value: limit.value,
	exclusive: limit.exclusive ? undefined : true
})

const subtractRange = (l: Range, r: Range, family: RangeFamily): Range[] =>
	[
		r.lower &&
			intersectRange(
				l,
				{ lower: undefined, upper: outside(r.lower), excluded: [] },
				family
			),
		r.upper &&
			intersectRange(
				l,
				{ lower: outside(r.upper), upper: undefined, excluded: [] },
				family
			),
		...r.excluded.map(
			v => rangeIncludes(l, v) && normalizeRange(pointRange(v), family)
		)
	].filter(part => !!part)

const rRangeOf = (
	r: Union.ChildNode,
	family: RangeFamily
): Range | undefined => {
	if (r.is("intersection"))
		return hasRange(r, family) ? rangeOf(r, family) : undefined
	if (
		r.is("unit") &&
		(family.lower === "after" ? r.unit instanceof Date
		: family.lower === "min" ? typeof r.unit === "number"
		: r.unit === "")
	)
		return pointRange(Number(r.unit))
}

const branchWithRange = (
	branch: Intersection.Node,
	range: Range,
	family: RangeFamily,
	boundMeta: ArkEnv.meta,
	unit: BoundUnit | undefined
): Union.ChildNode | undefined => {
	if (
		family.lower === "minLength" &&
		branch.inner.domain?.domain === "string" &&
		range.lower?.value === 0 &&
		range.upper?.value === 0
	) {
		return (
				childrenExcept(branch, family.kinds).every(child =>
					child.allowsUnused("" as never)
				)
			) ?
				(branch.$.node("unit", {
					unit: "",
					meta: branch.meta
				}) as Union.ChildNode)
			:	undefined
	}
	const inner: dict = { ...branch.inner }
	for (const kind of family.kinds) delete inner[kind]
	Object.assign(inner, rangeInner(range, family, boundMeta, unit, branch.$))
	const reduced = $ark.sets!.reduce("intersection", inner, branch.$)
	if (reduced instanceof Disjoint) return
	return branch.$.node("intersection", {
		...inner,
		meta: branch.meta
	}) as Union.ChildNode
}

const commonBoundUnit = (
	bounds: readonly BaseNode[]
): BoundUnit | undefined => {
	let custom: BoundUnit | undefined | null
	let fallback: BoundUnit | undefined | null
	for (const b of bounds) {
		const unit = boundUnitOf(b)
		if (!unit) continue
		if (isCustomBoundUnit(unit)) {
			if (custom === undefined) custom = unit
			else if (custom !== null && !sameBoundUnit(custom, unit)) custom = null
		} else {
			if (fallback === undefined) fallback = unit
			else if (fallback !== null && !sameBoundUnit(fallback, unit))
				fallback = null
		}
	}
	return custom !== undefined ? (custom ?? undefined) : (fallback ?? undefined)
}

const splitRangeBranch = (
	branch: Intersection.Node,
	rNode: BaseRoot,
	budget: PartitionBudget
): PartitionResult | undefined => {
	if (allowsUnbounded(branch)) return
	const family = rangeFamilies.find(f => hasRange(branch, f))
	if (!family) return
	const lRange = rangeOf(branch, family)
	const bounds = branch.children.filter(child =>
		family.kinds.includes(child.kind as RangeKind)
	)
	const boundMeta = sameMeta(bounds) ? (bounds[0]?.meta ?? {}) : {}
	const boundUnit =
		family.lower === "after" || !bounds.length ?
			undefined
		:	commonBoundUnit(bounds)
	for (const r of rNode.branches) {
		if (!branch.overlaps(r)) continue
		const rRange = rRangeOf(r, family)
		if (!rRange) continue
		const inRange = intersectRange(lRange, rRange, family)
		if (!inRange) continue
		const inNode = branchWithRange(
			branch,
			inRange,
			family,
			boundMeta,
			boundUnit
		)
		if (!inNode || hashesMatch(inNode, branch) || !inNode.extends(rNode))
			continue
		const outRanges = subtractRange(lRange, rRange, family)
		const outNodes = outRanges
			.map(outRange =>
				branchWithRange(branch, outRange, family, boundMeta, boundUnit)
			)
			.filter(outNode => !!outNode && !hashesMatch(outNode, branch))
		if (outRanges.length && !outNodes.length) continue
		budget.remaining--
		return partitionBranches(outNodes as Union.ChildNode[], rNode, budget, {
			extracted: [inNode],
			excluded: []
		})
	}
}

const replaceProp = (
	branch: Intersection.Node,
	prop: Prop.Node,
	kind: Prop.Kind,
	value: BaseRoot
): Union.ChildNode | undefined => {
	const structure = branch.structure!
	const inner: dict = { ...structure.inner, order: structure.keyOrder }
	const nextProp = branch.$.node(
		kind,
		{
			key: prop.key,
			value,
			meta: prop.meta
		},
		{ reduced: true }
	)
	if (kind === prop.kind)
		inner[kind] = structure[kind]!.map(p => (p === prop ? nextProp : p))
	else {
		const remaining = structure[prop.kind]!.filter(p => p !== prop)
		if (remaining.length) inner[prop.kind] = remaining
		else delete inner[prop.kind]
		inner[kind] = [
			...((inner[kind] as Prop.Node[] | undefined) ?? []),
			nextProp
		]
	}
	const nextStructInner = { ...inner, meta: structure.meta }
	const reducedStruct = $ark.sets!.reduce(
		"structure",
		nextStructInner,
		branch.$
	)
	if (reducedStruct instanceof Disjoint) return
	const nextInner = {
		...branch.inner,
		structure: (reducedStruct ??
			branch.$.node("structure", nextStructInner as never, {
				reduced: true
			})) as never
	}
	const reducedIntersection = $ark.sets!.reduce(
		"intersection",
		nextInner,
		branch.$
	)
	if (reducedIntersection instanceof Disjoint) return
	return branch.$.node("intersection", {
		...nextInner,
		meta: branch.meta
	}) as Union.ChildNode
}

// whether narrowing branch's existing props can possibly satisfy r's non-value constraints
const canBranchNarrowTo = (
	branch: Intersection.Node,
	r: Intersection.Node
): boolean => {
	const bStruct = branch.structure!
	const rStruct = r.structure!
	if (
		r.inner.proto &&
		(!branch.inner.proto || !branch.inner.proto.extends(r.inner.proto))
	)
		return false
	if (
		r.inner.predicate &&
		!r.inner.predicate.every(rp =>
			branch.inner.predicate?.some(bp => hashesMatch(bp, rp))
		)
	)
		return false
	for (const req of rStruct.required ?? []) {
		const bProp = bStruct.byKey[req.key]
		if (!bProp || (bProp.is("optional") && bProp.hasDef())) return false
	}
	if (rStruct.undeclared === "reject") {
		if (bStruct.undeclared !== "reject") return false
		for (const bProp of bStruct.required ?? []) {
			if (
				!(bProp.key in rStruct.byKey) &&
				!rStruct.index?.some(idx =>
					idx.signature.allowsUnused(bProp.key as never)
				)
			)
				return false
		}
	} else if (rStruct.undeclared === "delete" && !bStruct.undeclared)
		return false
	if (rStruct.index?.length && !bStruct.undeclared && !bStruct.index?.length)
		return false
	if (rStruct.sequence && !bStruct.sequence) return false
	return true
}

const splitPropBranch = (
	branch: Intersection.Node,
	rNode: BaseRoot,
	budget: PartitionBudget
): PartitionResult | undefined => {
	if (!branch.structure) return
	const rStructures: Intersection.Node[] = []
	for (const r of rNode.branches) {
		const resolved = r.is("alias") ? peekAliasResolution(r) : r
		if (
			resolved?.is("intersection") &&
			resolved.structure &&
			canBranchNarrowTo(branch, resolved) &&
			branch.overlaps(r)
		)
			rStructures.push(resolved)
	}
	if (!rStructures.length) return
	for (const prop of branch.structure.props) {
		if (prop.is("optional") && prop.hasDef()) continue
		const targets: { value: BaseRoot; permitsMissing: boolean }[] = []
		for (const r of rStructures) {
			const rProp = r.structure!.byKey[prop.key]
			if (
				rProp &&
				!prop.value.extends(rProp.value) &&
				prop.value.overlaps(rProp.value)
			)
				targets.push({ value: rProp.value, permitsMissing: rProp.optional })
			if (r.structure!.index) {
				for (const idx of r.structure!.index) {
					if (
						idx.signature.allowsUnused(prop.key as never) &&
						!prop.value.extends(idx.value) &&
						prop.value.overlaps(idx.value)
					)
						targets.push({ value: idx.value, permitsMissing: true })
				}
			}
		}
		for (const { value: target, permitsMissing } of targets) {
			const [extractedVal, excludedVal] = partitionRoot(
				prop.value,
				target,
				budget
			)
			if (
				extractedVal.isNever() ||
				excludedVal.isNever() ||
				hashesMatch(extractedVal, prop.value) ||
				hashesMatch(excludedVal, prop.value)
			)
				continue
			const withExtracted = replaceProp(
				branch,
				prop,
				prop.required || !permitsMissing ? "required" : "optional",
				extractedVal
			)
			const withExcluded = replaceProp(
				branch,
				prop,
				prop.required || permitsMissing ? "required" : "optional",
				excludedVal
			)
			if (
				(withExtracted && hashesMatch(withExtracted, branch)) ||
				(withExcluded && hashesMatch(withExcluded, branch))
			)
				continue
			budget.remaining--
			return partitionBranches(
				[withExtracted, withExcluded].filter(part => !!part),
				rNode,
				budget
			)
		}
	}
}

// a merge keeps a node only if its counterpart has the same meta and bound units
const nodesEqual = (l: readonly BaseNode[], r: readonly BaseNode[]) =>
	arrayEquals(l, r, {
		isEqual: (a, b) =>
			hashesMatch(a, b) &&
			sameSymbolMeta(a.meta, b.meta) &&
			sameBoundUnits(a, b)
	})

const sequencesMatch = (
	l: Sequence.Node | undefined,
	r: Sequence.Node | undefined
) =>
	l && r ?
		hashesMatch(l, r) && sameSymbolMeta(l.meta, r.meta) && sameBoundUnits(l, r)
	:	l === r

const sameSymbolMeta = (l: object, r: object): boolean => {
	const lSyms = Object.getOwnPropertySymbols(l)
	const rSyms = Object.getOwnPropertySymbols(r)
	if (lSyms.length !== rSyms.length) return false
	for (const sym of lSyms) {
		if (
			!Object.prototype.hasOwnProperty.call(r, sym) ||
			!Object.is((l as dict)[sym as never], (r as dict)[sym as never])
		)
			return false
	}
	return true
}

// a merge replaces nodes only if they agree on the meta their replacement keeps
const sameMeta = (nodes: readonly BaseNode[]) => {
	if (nodes.length < 2) return true
	const first = nodes[0]
	const firstJson = JSON.stringify(first.metaJson)
	for (let i = 1; i < nodes.length; i++) {
		const node = nodes[i]
		if (
			JSON.stringify(node.metaJson) !== firstJson ||
			!sameSymbolMeta(first.meta, node.meta)
		)
			return false
	}
	return true
}

const childrenExcept = (node: Intersection.Node, kinds: readonly NodeKind[]) =>
	node.children.filter(child => !kinds.includes(child.kind))

// whether the branches are joined: all either does to data both allow is
// delete undeclared keys, and not the same ones, so that data keeps each key
// either does and neither is transformed before the other
const assertDeterminateOverlap = (
	l: Union.ChildNode,
	r: Union.ChildNode
): boolean => {
	if (l.hasAlias || r.hasAlias) {
		if (!isResolutionFinal()) {
			// aliased branches' transforms and overlap are known once definitions close
			queueUnchecked(() => {
				if (
					(l.tfs || r.tfs) &&
					!l.equals(r) &&
					!(intersectNodesRoot(l._in, r._in, l.$) instanceof Disjoint)
				)
					assertDeterminateOverlap(l, r)
			}, `${l.id}|${r.id}`)
			return false
		}
		if (!l.tfs && !r.tfs) return false
	} else if (!l.alters && !r.alters) return false

	const joined = joinedIfDeterminate(l, r)
	if (joined !== null) return joined

	return throwParseError(
		writeIndiscriminableMorphMessage(
			l.expression,
			r.expression,
			describeIndiscriminableDetails(l, r)
		)
	)
}

const joinedIfDeterminate = (
	l: Union.ChildNode,
	r: Union.ChildNode
): boolean | null => {
	const narrows = narrowsToOverlap(l, r)
	if (sameTransforms(l, r, flatMorphsAreEqual)) {
		// a morph both apply could be one only one applies to some of what they
		// share, like a key's number that one measures and the other allows as
		// it is, unless they apply it to the same inputs, or would once narrowed
		if (sameTransforms(l, r, flatMorphsAllowAlike)) return false
		if (!narrows) return null
		const overlapping = narrowToOverlap(l, r)
		return (
				!overlapping ||
					sameTransforms(overlapping[0], overlapping[1], flatMorphsAllowAlike)
			) ?
				false
			:	null
	}

	if (l.deletesOnly && r.deletesOnly) return true

	// nor does either transform what the other leaves if narrowed, they're one Type
	const overlapping = narrows && narrowToOverlap(l, r)
	return overlapping && overlapping[0].equals(overlapping[1]) ? false : null
}

type FlatMorph = FlatRef<Morph.Node | Intersection.Node>

const sameTransforms = (
	l: BaseRoot,
	r: BaseRoot,
	isEqual: (l: FlatMorph, r: FlatMorph) => boolean
): boolean =>
	arrayEquals(l.topMorphs as Morph[], r.topMorphs as Morph[]) &&
	(l as Morph.Node).inverse === (r as Morph.Node).inverse &&
	arrayEquals(l.flatMorphs, r.flatMorphs, { isEqual }) &&
	arrayEquals(transformingAliasRefsOf(l), transformingAliasRefsOf(r), {
		isEqual: flatRefsAreEqual
	})

const flatMorphsAllowAlike = (l: FlatMorph, r: FlatMorph): boolean =>
	flatMorphsAreEqual(l, r) &&
	(l.node === r.node ||
		!l.node.is("morph") ||
		(l.node._in.extends(r.node._in) && r.node._in.extends(l.node._in)))

// a default is given to data lacking its key even where the other rejects the
// key, which narrowed to it would drop the default, and an alias narrowed is
// one more to resolve
const narrowsToOverlap = (l: Union.ChildNode, r: Union.ChildNode): boolean =>
	!l.hasAlias && !r.hasAlias && !reachesDefault(l) && !reachesDefault(r)

// each narrowed to the input both allow, where a transform one applies only to
// data the other rejects, like a morph on another branch of a key's union, is
// gone
const narrowToOverlap = (
	l: Union.ChildNode,
	r: Union.ChildNode
): [l: BaseRoot, r: BaseRoot] | null => {
	const overlap = intersectNodesRoot(l._in, r._in, l.$)
	if (overlap instanceof Disjoint) return null
	const lOverlap = intersectNodesRoot(l, overlap, l.$)
	if (lOverlap instanceof Disjoint) return null
	const rOverlap = intersectNodesRoot(r, overlap, l.$)
	return rOverlap instanceof Disjoint ? null : [lOverlap, rOverlap]
}

// whether a case's branches, pruned of what told the data they share apart from
// what only one transforms, are still found to do the same to it
const staysDeterminate = (entries: readonly BranchEntry[]): boolean => {
	for (let i = 0; i < entries.length - 1; i++) {
		const l = entries[i].branch as Union.ChildNode
		for (let j = i + 1; j < entries.length; j++) {
			const r = entries[j].branch as Union.ChildNode
			if (
				(l.tfs || r.tfs) &&
				!(intersectNodesRoot(l._in, r._in, l.$) instanceof Disjoint) &&
				joinedIfDeterminate(l, r) === null
			)
				return false
		}
	}
	return true
}

const peekAliasResolution = (alias: Alias.Node): BaseRoot | undefined => {
	const registered = $ark.nodesById.get(alias.reference) ?? alias.target
	if (isNode(registered)) return registered as BaseRoot
	if (hasArkKind(registered, "context") && registered.phase === "member")
		return registered.resolution
	if (alias.resolve && isResolutionFinal()) return alias.resolution
	return undefined
}

const transformingAliasRefsOf = (node: BaseRoot): FlatRef[] =>
	node.flatRefs.filter(ref => ref.node.is("alias") && ref.node.tfs)

const formatFlatPath = (path: readonly KeyOrKeyNode[]): string =>
	stringifyPath(path, {
		stringifyNonKey: node =>
			node.equals($ark.kw.nonNegativeIntegerString.internal) ? "number" : (
				node.expression
			)
	})

const morphLabelOf = (node: Morph.Node): string | undefined => {
	const names = (node.piped as Morph[]).map(m => m.name).filter(Boolean)
	return names.length ? names.join(" -> ") : node.meta.description
}

const defaultMorphsByKey = (node: Union.ChildNode): Map<PropertyKey, Morph> => {
	const map = new Map<PropertyKey, Morph>()
	if (!node.is("intersection") || !node.structure) return map
	for (const p of node.structure.defaultable) map.set(p.key, p.defMorph)
	const seq = node.structure.sequence
	if (seq?.defaultables) {
		const offset = seq.prefix?.length ?? 0
		for (let i = 0; i < seq.defaultables.length; i++)
			map.set(offset + i, seq.defMorphs[i])
	}
	return map
}

const differingDefaultKeys = (
	l: Union.ChildNode,
	r: Union.ChildNode
): string[] => {
	const lDefs = defaultMorphsByKey(l)
	const rDefs = defaultMorphsByKey(r)
	const keys = new Set<PropertyKey>([...lDefs.keys(), ...rDefs.keys()])
	const differing: string[] = []
	for (const k of keys) {
		if (lDefs.get(k) !== rDefs.get(k)) {
			differing.push(
				typeof k === "number" ? `[${k}]` : formatFlatPath([k as Key])
			)
		}
	}
	return differing
}

const describeIndiscriminableDetails = (
	l: Union.ChildNode,
	r: Union.ChildNode
): string | undefined => {
	const conflictPaths = new Set<string>()
	// the refs of one that none of the other's is like, by path
	const unmatched = <ref extends FlatRef>(
		refs: readonly ref[],
		others: readonly ref[],
		isAlike: (l: ref, r: ref) => boolean
	) => {
		const byPath = new Map<string, ref[]>()
		for (const ref of refs) {
			if (!others.some(other => isAlike(ref, other))) {
				const formatted = formatFlatPath(ref.path)
				conflictPaths.add(formatted)
				pushAt(byPath, formatted, ref)
			}
		}
		return byPath
	}
	const lFlatAt = unmatched(l.flatMorphs, r.flatMorphs, flatMorphsAllowAlike)
	const rFlatAt = unmatched(r.flatMorphs, l.flatMorphs, flatMorphsAllowAlike)

	const lAliases = transformingAliasRefsOf(l)
	const rAliases = transformingAliasRefsOf(r)
	unmatched(lAliases, rAliases, flatRefsAreEqual)
	unmatched(rAliases, lAliases, flatRefsAreEqual)

	for (const k of differingDefaultKeys(l, r)) conflictPaths.add(k)

	const paths = [...conflictPaths].sort()
	const sameExpression = l.expression === r.expression

	if (paths.length === 1) {
		const path = paths[0]
		const lRefs = lFlatAt.get(path)
		const rRefs = rFlatAt.get(path)
		if (
			lRefs?.length === 1 &&
			rRefs?.length === 1 &&
			lRefs[0].node.is("morph") &&
			rRefs[0].node.is("morph")
		) {
			const lName = morphLabelOf(lRefs[0].node)
			const rName = morphLabelOf(rRefs[0].node)
			if (lName && rName && lName !== rName)
				return `Conflicting morph at ${path}: ${lName} vs ${rName}`
		}
		return `Conflicting morph at ${path}${sameExpression ? " (distinct morphs with identical expressions)" : ""}`
	}

	if (paths.length > 1) {
		const shown =
			paths.length > 3 ?
				`${paths.slice(0, 3).join(", ")} (+${paths.length - 3} more)`
			:	paths.join(", ")
		return `Conflicting morphs at ${shown}`
	}

	if (l.is("morph") && r.is("morph")) {
		const lName = morphLabelOf(l)
		const rName = morphLabelOf(r)
		if (lName && rName && lName !== rName)
			return `Conflicting morphs: ${lName} vs ${rName}`
		if (sameExpression)
			return `Left and Right have distinct ${l.inverse !== r.inverse ? "codec encoders" : "morphs"} despite identical expressions`
	}

	return undefined
}

type DiscriminantCandidate<kind extends DiscriminantKind = DiscriminantKind> = {
	path: PropertyKey[]
	kind: kind
	cases: CandidateCases<kind>
}

type CandidateCases<kind extends DiscriminantKind = DiscriminantKind> = {
	[caseKey in CaseKey<kind>]: CaseContext
}

export const discriminantJsonOf = (node: Union.Node): JsonStructure | null =>
	node.discriminant && {
		kind: node.discriminant.kind,
		path: node.discriminant.path.map(k =>
			typeof k === "string" ? k : compileSerializedValue(k)
		),
		cases: flatMorph(node.discriminant.cases, (k, caseNode) => [
			k,
			caseNode === true ? caseNode
			: caseNode.is("union") && caseNode.discriminant ?
				discriminantJsonOf(caseNode)!
			:	caseNode.json
		])
	}

const prunesToNull = (node: BaseRoot, kind: DiscriminantKind): boolean => {
	if (node.is("unit")) return kind === "unit" || isDomainUnit(node)
	if (node.is("domain")) {
		return (
			node.domain !== "number" ||
			(!!node.numberAllowsNaN && !!node.numberAllowsInfinity)
		)
	}
	return false
}

export const pruneDiscriminant = (
	discriminantBranch: BaseRoot,
	discriminantCtx: DiscriminantLocation
): BaseRoot | null => {
	const path = discriminantCtx.path
	// fast path for depth-1 required prop removal on plain object intersections
	if (
		path.length === 1 &&
		typeof path[0] !== "number" &&
		discriminantBranch.is("intersection") &&
		discriminantBranch.structure &&
		!discriminantBranch.inner.predicate &&
		!discriminantBranch.structure.undeclared &&
		!discriminantBranch.structure.index &&
		!discriminantBranch.structure.sequence &&
		isEmptyObject(discriminantBranch.meta) &&
		isEmptyObject(discriminantBranch.structure.meta)
	) {
		const key = path[0]
		const struct = discriminantBranch.structure
		const prop = struct.byKey[key]
		if (
			prop?.required &&
			isEmptyObject(prop.meta) &&
			prunesToNull(prop.value, discriminantCtx.kind)
		) {
			const dropDomain =
				discriminantBranch.inner.domain?.domain === "object" &&
				!isReadableOnPrimitive(key)
			const remainingRequired = struct.required!.filter(p => p !== prop)
			const nextInner: dict = { ...discriminantBranch.inner }
			if (dropDomain) delete nextInner.domain
			if (remainingRequired.length || struct.optional?.length) {
				const structInner: dict = { ...struct.inner }
				if (remainingRequired.length) structInner.required = remainingRequired
				else delete structInner.required
				if (structInner.order) {
					const order = (structInner.order as Key[]).filter(k => k !== key)
					if (order.length) structInner.order = order
					else delete structInner.order
				}
				nextInner.structure = discriminantBranch.$.node(
					"structure",
					structInner as never
				)
			} else delete nextInner.structure
			const remainingKeys = Object.keys(nextInner)
			if (!remainingKeys.length) return null
			return discriminantBranch.$.node("intersection", nextInner as never)
		}
	}
	return discriminantBranch.transform(
		(nodeKind, inner) => {
			if (nodeKind === "unit") return null
			// a discriminant's typeof check doesn't exclude NaN or Infinity
			if (nodeKind === "domain") {
				const { domain, numberAllowsNaN, numberAllowsInfinity } =
					inner as Domain.Inner
				if (domain !== "number" || (numberAllowsNaN && numberAllowsInfinity))
					return null
			}
			return inner
		},
		{
			shouldTf: (node, ctx) => {
				if (ctx.path.length > path.length) return false
				for (let i = 0; i < ctx.path.length; i++)
					if (ctx.path[i] !== path[i]) return false

				// pruning a union's branches narrows it, e.g. string | number to number
				if (node.is("union")) return false

				// a predicate implies no basis, so pruning its basis or constraints
				// could let an overlapping case intersect and run it against an invalid value
				if (node.is("intersection") && node.inner.predicate) return false

				if (node.is("domain") && node.domain === "object")
					// if we've already checked a path at least as long as the current one,
					// we don't need to revalidate that we're in an object
					// unless a primitive has its next key
					return !isReadableOnPrimitive(path[ctx.path.length])

				if (
					(node.is("domain") ||
						discriminantCtx.kind === "unit" ||
						isDomainUnit(node)) &&
					ctx.path.length === path.length
				)
					// if the discriminant has already checked the domain at the current path
					// (or a unit literal, implying a domain, or null or undefined, which
					// their domain implies), we don't need to recheck it
					return true

				// we don't need to recurse into index nodes as they will never
				// have a required path therefore can't be used to discriminate
				return node.children.length !== 0 && node.kind !== "index"
			}
		}
	)
}

// a unit its domain holds nothing else of
const isDomainUnit = (node: BaseNode): boolean =>
	node.is("unit") && (node.unit === null || node.unit === undefined)

const primitivePrototypes = [
	String.prototype,
	Number.prototype,
	Boolean.prototype,
	BigInt.prototype,
	Symbol.prototype
]

// an optional chain reads a primitive's keys, e.g. a string's length
const isReadableOnPrimitive = (key: PropertyKey | undefined): boolean =>
	key !== undefined &&
	(typeof key === "number" ||
		(typeof key === "string" && integerLikeMatcher.test(key)) ||
		primitivePrototypes.some(proto => key in proto))

const builtinObjectPrototypes = [
	Object.prototype,
	Array.prototype,
	Function.prototype,
	RegExp.prototype,
	Error.prototype
]

// own non-enumerable properties on built-in objects not already on builtinObjectPrototypes
const builtinNonEnumerableKeys: ReadonlySet<PropertyKey> = new Set([
	"prototype",
	"lastIndex",
	"stack",
	"cause"
])

// keys an optional chain can read on an object even though Object.keys skips them
const isBuiltinNonEnumerableKey = (key: PropertyKey): boolean =>
	builtinNonEnumerableKeys.has(key) ||
	builtinObjectPrototypes.some(proto => key in proto)

// index signatures and undeclared-key handling only inspect own enumerable keys,
// whereas switch (data?.k) reads non-enumerable/inherited keys such as array or
// function .length. A disjoint coming from an index signature (or undeclared
// handling at a built-in non-enumerable key) does not exclude the branch.
const disjointLeavesKeyOverlap = (
	branch: BaseRoot,
	disjoint: Disjoint
): boolean => everyEntryAtUndeclaredKey(branch, disjoint, leavesKeyOverlapAt)

// whether a disjoint excluded a branch solely via own-enumerable-only checks
// ("+": "reject" or an index signature), which do not reject inherited or
// non-enumerable properties read by switch (data?.k)
const disjointUsesOwnEnumerableCheck = (
	branch: BaseRoot,
	disjoint: Disjoint
): boolean =>
	everyEntryAtUndeclaredKey(
		branch,
		disjoint,
		(structure, entry) => !!entry.undeclared || structure.index !== undefined
	)

type UndeclaredKeyCheck = (
	structure: Structure.Node,
	entry: DisjointEntry,
	depth: number,
	key: Key
) => boolean

const leavesKeyOverlapAt: UndeclaredKeyCheck = (
	structure,
	entry,
	depth,
	key
) => {
	if (entry.undeclared) return isBuiltinNonEnumerableKey(key)
	// a disjoint at an undeclared key without undeclared handling comes from an index signature
	if (!structure.index) return false
	if (isBuiltinNonEnumerableKey(key)) return true
	return (
		depth < entry.path.length - 1 &&
		structure.index.some(
			idx =>
				idx.signature.allowsUnused(key) &&
				entryAtUndeclaredKey(idx.value, entry, depth + 1, leavesKeyOverlapAt)
		)
	)
}

const everyEntryAtUndeclaredKey = (
	branch: BaseRoot,
	disjoint: Disjoint,
	check: UndeclaredKeyCheck
): boolean =>
	disjoint.length > 0 &&
	disjoint.every(entry => entryAtUndeclaredKey(branch, entry, 0, check))

// follows an entry's path through the props a node declares to the first key it
// doesn't, where check decides
const entryAtUndeclaredKey = (
	node: BaseRoot,
	entry: DisjointEntry,
	depth: number,
	check: UndeclaredKeyCheck
): boolean => {
	if (depth >= entry.path.length) return false
	if (node.is("alias")) {
		return isResolutionFinal() ?
				entryAtUndeclaredKey(node.resolution, entry, depth, check)
			:	false
	}
	if (node.is("union"))
		return node.branches.some(b => entryAtUndeclaredKey(b, entry, depth, check))
	if (!node.is("intersection") || !node.structure) return false
	const key = entry.path[depth]
	if (typeof key === "number") {
		const sequence = node.structure.sequence
		if (!sequence) return false
		if (!sequence.postfix) {
			const element =
				key < sequence.leading.length ?
					sequence.tuple[key].node
				:	sequence.variadic
			return element ?
					entryAtUndeclaredKey(element, entry, depth + 1, check)
				:	false
		}
		return sequence.tuple.some(el =>
			entryAtUndeclaredKey(el.node, entry, depth + 1, check)
		)
	}
	const prop = node.structure.byKey[key]
	return prop ?
			entryAtUndeclaredKey(prop.value, entry, depth + 1, check)
		:	check(node.structure, entry, depth, key)
}

export const writeIndiscriminableMorphMessage = (
	lDescription: string,
	rDescription: string,
	details?: string
): string =>
	`An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: ${lDescription}
Right: ${rDescription}
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.${details ? `\n${details}` : ""}`

export const writeOrderedIntersectionMessage = (
	lDescription: string,
	rDescription: string
): string => `The intersection of two ordered unions is indeterminate:
Left: ${lDescription}
Right: ${rDescription}`
