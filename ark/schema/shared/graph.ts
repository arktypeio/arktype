import { omit, throwParseError, type Thunk } from "@ark/util"
import {
	referencesWithoutCases,
	type BaseNode,
	type DeepNodeTransformContext,
	type DeepNodeTransformHandlers,
	type DeepNodeTransformMapper
} from "../node.ts"
import type { Morph, MorphNode } from "../roots/morph.ts"
import type { BaseRoot } from "../roots/root.ts"
import type { Union } from "../roots/union.ts"
import type { BaseScope } from "../scope.ts"
import { withoutUndefined } from "../structure/optional.ts"
import type { Sequence } from "../structure/sequence.ts"
import type { Structure } from "../structure/structure.ts"
import type { TypeMeta } from "./declare.ts"
import { $ark } from "./registry.ts"
import {
	assertUnchecked,
	defining,
	hasArkKind,
	isResolutionFinal
} from "./utils.ts"

// inverses of morphs whose nodes are created without one, like keywords'
export const inverses: WeakMap<Morph, Morph> = new WeakMap()

// input domains of registered inverses (each morph's declared output),
// enforced when piping to a target drops declaredOut from the morph node
export const inverseIns: WeakMap<Morph, Thunk<BaseRoot>> = new WeakMap()

// maps each graph's unique identity carrier morph back to its BaseGraph
export const graphsByCarrier: WeakMap<Morph, BaseGraph> = new WeakMap()

const projections = new WeakMap<BaseRoot, Map<string, BaseRoot>>()

export const writeMissingInverseMessage = (expression: string): string =>
	`A morph must have an inverse to be encoded: ${expression}`

export const writeUnknownVertexMessage = (
	vertex: string,
	available: readonly string[]
): string =>
	`Vertex "${vertex}" does not exist in graph (available: ${available.join(", ")})`

export const writeDuplicateVertexMessage = (vertex: string): string =>
	`Vertex "${vertex}" already exists in graph`

export const writeSelfEdgeMessage = (vertex: string): string =>
	`Cannot add a self-edge on vertex "${vertex}"`

export const writeUnreachableVertexMessage = (
	from: string,
	to: string
): string => `No path from "${from}" to "${to}"`

export const writeAmbiguousPathMessage = (
	from: string,
	to: string,
	pathA: readonly string[],
	pathB: readonly string[]
): string =>
	`Ambiguous shortest path from "${from}" to "${to}": ${pathA.join(" -> ")} and ${pathB.join(" -> ")}. Add a direct edge to disambiguate.`

export const writePartialGraphVertexMessage = (
	present: string,
	missing: string,
	available: readonly string[]
): string =>
	`Graph defines vertex "${present}" but not "${missing}" (available: ${available.join(", ")})`

export const writeEmptyGraphMessage = (): string =>
	"A graph must define at least one vertex"

export const writeLiftEmptyGraphMessage = (expression: string): string =>
	`Cannot lift "${expression}": no common graph representations found`

type GraphStep =
	| { kind: "edge"; from: string; to: string; morph: Morph }
	| { kind: "lifted"; from: string; to: string }

type LiftedSpec = {
	readonly base: BaseRoot
	readonly vertices: ReadonlySet<string>
	readonly edges: ReadonlyMap<string, ReadonlySet<string>>
}

export class BaseGraph {
	readonly $: BaseScope
	readonly vertices: Readonly<Record<string, BaseRoot>>
	readonly edges: ReadonlyMap<string, ReadonlyMap<string, Morph>>
	private _carrier?: MorphNode
	private readonly lifted: LiftedSpec | undefined
	private readonly projected = new Map<string, BaseRoot>()

	constructor(
		vertices: Record<string, BaseRoot>,
		edges: ReadonlyMap<string, ReadonlyMap<string, Morph>>,
		$: BaseScope,
		lifted?: LiftedSpec
	) {
		const names = Object.keys(vertices)
		if (!names.length) throwParseError(writeEmptyGraphMessage())
		this.$ = $
		this.vertices = Object.freeze(Object.assign(Object.create(null), vertices))
		this.edges = edges
		this.lifted = lifted
	}

	get carrier(): MorphNode {
		if (this._carrier) return this._carrier
		const names = Object.keys(this.vertices)
		const vertexIns = names.map(name => {
			const v = this.vertices[name]
			return v.is("morph") ? v._in : v
		})
		const head =
			vertexIns.length === 1 ?
				vertexIns[0]
			:	this.$.node("union", { branches: vertexIns })
		const carrierFn: Morph = (data: unknown) => data
		graphsByCarrier.set(carrierFn, this)
		return (this._carrier = this.$.fin(
			this.$.node("morph", {
				morphs: [head, carrierFn],
				declaredOut: head
			})
		) as MorphNode)
	}

	at(vertex: string): BaseRoot {
		if (!(vertex in this.vertices)) {
			throwParseError(
				writeUnknownVertexMessage(vertex, Object.keys(this.vertices))
			)
		}
		return this.vertices[vertex]
	}

	vertex(name: string, root: BaseRoot): BaseGraph {
		if (name in this.vertices)
			throwParseError(writeDuplicateVertexMessage(name))
		return new BaseGraph(
			{ ...this.vertices, [name]: root },
			cloneEdges(this.edges),
			this.$,
			this.lifted
		)
	}

	edge(from: string, to: string, morph: Morph, inverse?: Morph): BaseGraph {
		this.at(from)
		this.at(to)
		if (from === to) throwParseError(writeSelfEdgeMessage(from))
		const next = cloneEdges(this.edges)
		setEdge(next, from, to, morph)
		if (inverse) setEdge(next, to, from, inverse)
		return new BaseGraph({ ...this.vertices }, next, this.$, this.lifted)
	}

	/** all edge morph functions this graph (and any lifted base) holds, for AOT hole tracking */
	edgeMorphs(): Morph[] {
		const morphs: Morph[] = []
		for (const targets of this.edges.values())
			for (const morph of targets.values()) morphs.push(morph)
		if (this.lifted) {
			const embedded = collectEmbeddedGraphs(this.lifted.base)
			for (const g of embedded.graphs) morphs.push(...g.edgeMorphs())
		}
		return morphs
	}

	path(from: string, to: string): readonly GraphStep[] {
		this.at(from)
		this.at(to)
		if (from === to) return []
		const result = this.findShortestPath(from, to)
		if (result.kind === "unreachable")
			throwParseError(writeUnreachableVertexMessage(from, to))
		if (result.kind === "ambiguous") {
			throwParseError(
				writeAmbiguousPathMessage(from, to, result.pathA, result.pathB)
			)
		}
		return result.steps
	}

	tryPath(from: string, to: string): readonly GraphStep[] | undefined {
		if (!(from in this.vertices) || !(to in this.vertices)) return undefined
		if (from === to) return []
		const result = this.findShortestPath(from, to)
		return result.kind === "unique" ? result.steps : undefined
	}

	private neighborsOf(u: string): GraphStep[] {
		const out: GraphStep[] = []
		const explicit = this.edges.get(u)
		if (explicit) {
			for (const [to, morph] of explicit)
				out.push({ kind: "edge", from: u, to, morph })
		}
		const liftedTargets = this.lifted?.edges.get(u)
		if (liftedTargets) {
			for (const to of liftedTargets)
				if (!explicit?.has(to)) out.push({ kind: "lifted", from: u, to })
		}
		return out
	}

	private findShortestPath(
		from: string,
		to: string
	):
		| { kind: "unique"; steps: readonly GraphStep[] }
		| { kind: "unreachable" }
		| { kind: "ambiguous"; pathA: string[]; pathB: string[] } {
		const dist = new Map<string, number>([[from, 0]])
		const firstPath = new Map<string, GraphStep[]>([[from, []]])
		const secondNames = new Map<string, string[]>()
		const queue: string[] = [from]
		let targetDist = Number.POSITIVE_INFINITY

		for (let i = 0; i < queue.length; i++) {
			const u = queue[i]
			const d = dist.get(u)!
			if (d >= targetDist) break
			const uSteps = firstPath.get(u)!
			const uAlt = secondNames.get(u)
			for (const step of this.neighborsOf(u)) {
				const w = step.to
				const nextDist = d + 1
				const prevDist = dist.get(w)
				if (prevDist === undefined) {
					dist.set(w, nextDist)
					firstPath.set(w, [...uSteps, step])
					if (uAlt) secondNames.set(w, [...uAlt, w])
					if (w === to) targetDist = nextDist
					else queue.push(w)
				} else if (prevDist === nextDist) {
					if (!secondNames.has(w))
						secondNames.set(w, [...vertexNamesOf(from, uSteps), w])
				}
			}
		}

		const steps = firstPath.get(to)
		if (!steps) return { kind: "unreachable" }
		const alt = secondNames.get(to)
		if (alt) {
			return {
				kind: "ambiguous",
				pathA: vertexNamesOf(from, steps),
				pathB: alt
			}
		}
		return { kind: "unique", steps }
	}

	project(from: string, to: string = from): BaseRoot {
		this.at(from)
		this.at(to)
		if (from === to) return this.vertices[from]
		const cacheKey = `${from}\0${to}`
		const cached = this.projected.get(cacheKey)
		if (cached) return cached

		const steps = this.path(from, to)
		// coalesce contiguous lifted hops into a single structural pass
		const segments: GraphStep[] = []
		for (let i = 0; i < steps.length; i++) {
			const step = steps[i]
			if (step.kind === "lifted") {
				let j = i
				while (steps[j + 1]?.kind === "lifted") j++
				segments.push({ kind: "lifted", from: step.from, to: steps[j].to })
				i = j
			} else segments.push(step)
		}

		// fold right-to-left so each intermediate vertex is validated once
		// (the downstream segment already starts by validating step.to)
		let acc: BaseRoot | undefined
		for (let i = segments.length - 1; i >= 0; i--) {
			const segment = segments[i]
			if (segment.kind === "lifted") {
				const lifted = projectNode(this.lifted!.base, segment.from, segment.to)
				acc = acc ? lifted.pipe(acc) : lifted
			} else {
				const fromNode = this.vertices[segment.from]
				const toNode = this.vertices[segment.to]
				const reverse = this.edges.get(segment.to)?.get(segment.from)
				const hop = this.$.node("morph", {
					morphs: [fromNode, segment.morph],
					...(reverse ? { inverse: reverse } : {})
				})
				acc = hop.pipe(acc ?? toNode)
			}
		}

		const result = this.$.fin(acc!)
		this.projected.set(cacheKey, result)
		return result
	}

	static lift(root: BaseRoot): BaseGraph {
		const embedded = collectEmbeddedGraphs(root)
		if (!embedded.graphs.length && !embedded.hasNonCarrierMorph)
			throwParseError(writeLiftEmptyGraphMessage(root.expression))

		// intersect vertex names across all embedded graphs; non-carrier morphs
		// (codecs and parse keywords) act as 2-vertex graphs over { in, out }
		const common =
			embedded.graphs.length ?
				Object.keys(embedded.graphs[0].vertices).filter(
					name =>
						embedded.graphs.every(g => name in g.vertices) &&
						(!embedded.hasNonCarrierMorph || name === "in" || name === "out")
				)
			:	["in", "out"]

		if (!common.length)
			throwParseError(writeLiftEmptyGraphMessage(root.expression))

		const commonSet = new Set(common)
		const vertices: Record<string, BaseRoot> = Object.create(null)
		for (const name of common) vertices[name] = projectNode(root, name, name)

		const liftedEdges = new Map<string, Set<string>>()
		if (!embedded.graphs.length) {
			liftedEdges.set("in", new Set(["out"]))
			if (canEncode(root)) liftedEdges.set("out", new Set(["in"]))
			return new BaseGraph(vertices, new Map(), root.$, {
				base: root,
				vertices: commonSet,
				edges: liftedEdges
			})
		}

		// derive atomic lifted edges: pairs (u, w) where every embedded graph has
		// a unique shortest path u -> w with no shared intermediate vertex in common
		const reversible = !embedded.hasNonCarrierMorph || canEncode(root)
		for (const u of common) {
			for (const w of common) {
				if (u === w) continue
				if (
					embedded.hasNonCarrierMorph &&
					u === "out" &&
					w === "in" &&
					!reversible
				)
					continue
				const paths: (readonly GraphStep[])[] = []
				let allReachable = true
				for (const g of embedded.graphs) {
					const p = g.tryPath(u, w)
					if (!p) {
						allReachable = false
						break
					}
					paths.push(p)
				}
				if (!allReachable) continue
				const intermediates = intermediateVerticesIn(paths[0], commonSet)
				let splitByCommon = false
				for (const m of intermediates) {
					if (
						paths.every(p =>
							p.some((s, idx) => idx < p.length - 1 && s.to === m)
						)
					) {
						splitByCommon = true
						break
					}
				}
				if (splitByCommon) continue
				let targets = liftedEdges.get(u)
				if (!targets) {
					targets = new Set()
					liftedEdges.set(u, targets)
				}
				targets.add(w)
			}
		}

		return new BaseGraph(vertices, new Map(), root.$, {
			base: root,
			vertices: commonSet,
			edges: liftedEdges
		})
	}
}

export const graphOf = (node: BaseNode): BaseGraph | undefined => {
	if (!node.is("morph")) return undefined
	for (const m of node.morphs) {
		if (!hasArkKind(m, "root")) {
			const g = graphsByCarrier.get(m)
			if (g) return g
		}
	}
	return undefined
}

const carrierGraphOf = (inner: Morph.Inner): BaseGraph | undefined => {
	for (const m of inner.morphs) {
		if (!hasArkKind(m, "root")) {
			const g = graphsByCarrier.get(m)
			if (g) return g
		}
	}
	return undefined
}

const collectEmbeddedGraphs = (
	root: BaseRoot
): { graphs: BaseGraph[]; hasNonCarrierMorph: boolean } => {
	const seenGraphs = new Set<BaseGraph>()
	const graphs: BaseGraph[] = []
	let hasNonCarrierMorph = false
	const visited = new Set<BaseNode>()
	const queue: BaseNode[] = [root]
	for (let i = 0; i < queue.length; i++) {
		const current = queue[i]
		if (visited.has(current)) continue
		visited.add(current)
		if (current.is("morph")) {
			const g = graphOf(current)
			if (g) {
				if (!seenGraphs.has(g)) {
					seenGraphs.add(g)
					graphs.push(g)
				}
				continue
			}
			hasNonCarrierMorph = true
		}
		for (const ref of referencesWithoutCases(current))
			if (!visited.has(ref)) queue.push(ref)
		if (
			current.is("alias") &&
			!current.isIo &&
			!visited.has(current.resolution)
		)
			queue.push(current.resolution)
	}
	return { graphs, hasNonCarrierMorph }
}

const canEncode = (root: BaseRoot): boolean => {
	try {
		encode(root)
		return true
	} catch {
		return false
	}
}

const intermediateVerticesIn = (
	steps: readonly GraphStep[],
	allowed: ReadonlySet<string>
): string[] => {
	const out: string[] = []
	for (let i = 0; i < steps.length - 1; i++)
		if (allowed.has(steps[i].to)) out.push(steps[i].to)
	return out
}

const vertexNamesOf = (from: string, steps: readonly GraphStep[]): string[] => [
	from,
	...steps.map(s => s.to)
]

const cloneEdges = (
	edges: ReadonlyMap<string, ReadonlyMap<string, Morph>>
): Map<string, Map<string, Morph>> => {
	const copy = new Map<string, Map<string, Morph>>()
	for (const [from, targets] of edges) copy.set(from, new Map(targets))
	return copy
}

const setEdge = (
	edges: Map<string, Map<string, Morph>>,
	from: string,
	to: string,
	morph: Morph
): void => {
	let targets = edges.get(from)
	if (!targets) {
		targets = new Map()
		edges.set(from, targets)
	}
	targets.set(to, morph)
}

export const encode = (node: BaseRoot): BaseRoot =>
	projectNode(node, "out", "in")

export const projectNode = (
	node: BaseRoot,
	from: string,
	to: string = from
): BaseRoot => {
	const cacheKey = `${from}\0${to}`
	let byPair = projections.get(node)
	const cached = byPair?.get(cacheKey)
	if (cached) return cached

	const directGraph = graphOf(node)
	if (
		directGraph &&
		from in directGraph.vertices &&
		to in directGraph.vertices
	) {
		const projected = applyLabel(directGraph.project(from, to), node.meta.label)
		const finalized = node.$.fin(projected)
		if (!byPair) {
			byPair = new Map()
			projections.set(node, byPair)
		}
		byPair.set(cacheKey, finalized)
		return finalized
	}

	const isFinal = isResolutionFinal()
	// discard any check left over from an earlier failed parse
	if (isFinal) defining(() => {})
	let raw: BaseRoot
	try {
		raw = projectedOf(node, from, to)
	} catch (e) {
		// discard any check queued for synthetic aliases of a failed projection
		if (isFinal) defining(() => {})
		throw e
	}
	assertUnchecked()
	const finalized = node.$.fin(raw)
	if (!byPair) {
		byPair = new Map()
		projections.set(node, byPair)
	}
	byPair.set(cacheKey, finalized)
	return finalized
}

const projectedOf = (node: BaseRoot, from: string, to: string): BaseRoot => {
	const isEncode = from === "out" && to === "in"
	const isExtractIn = from === "in" && to === "in"
	const isExtractOut = from === "out" && to === "out"
	const isForward = from === "in" && to === "out"

	// whether each branch of a union or head of a morph transforms, read from
	// the original before its children transform, as a branch reaching an alias
	// that's still being projected can't resolve yet
	const branchTfs: boolean[][] = []
	const headTfs: boolean[] = []
	const originalOptionalValues: BaseRoot[] = []
	const originalSequenceDefaultables: (readonly BaseRoot[] | undefined)[] = []

	const mapper: DeepNodeTransformHandlers = {
		morph: (inner, ctx) => {
			const g = carrierGraphOf(inner)
			if (g) {
				if (isEncode) headTfs.pop()
				const hasFrom = from in g.vertices
				const hasTo = to in g.vertices
				if (hasFrom && hasTo)
					return applyLabel(g.project(from, to), inner.meta?.label)
				if (hasFrom !== hasTo) {
					throwParseError(
						writePartialGraphVertexMessage(
							hasFrom ? from : to,
							hasFrom ? to : from,
							Object.keys(g.vertices)
						)
					)
				}
				return inner
			}
			if (isEncode) return invert(inner, headTfs.pop()!, node.$, mapper, ctx)
			if (isExtractIn) {
				return (
					inner.declaredIn ??
					(hasArkKind(inner.morphs[0], "root") ?
						inner.morphs[0]
					:	$ark.kw.unknown.internal)
				)
			}
			if (isExtractOut) {
				const last = inner.morphs[inner.morphs.length - 1]
				return (
					inner.declaredOut ??
					(inner.morphs.length > 1 && hasArkKind(last, "root") ?
						last
					:	$ark.kw.unknown.internal)
				)
			}
			if (isForward) return inner
			// named projection over a non-carrier morph: project any piped target nodes
			let changed = false
			const morphs = inner.morphs.map((m, i) => {
				if (i === 0 || !hasArkKind(m, "root")) return m
				const next = m.transformWithin(mapper, ctx) as BaseRoot | undefined
				if (next && next !== m) {
					changed = true
					return next
				}
				return m
			})
			return changed ? { ...inner, morphs } : inner
		},
		optional: inner => {
			if (!("default" in inner)) return inner
			const origValue = originalOptionalValues.pop()
			if (isEncode || isExtractOut) {
				return node.$.node("required", {
					...omit(inner, { default: 1 }),
					value: decodedValueOf(inner.value, node.$)
				})
			}
			if (isExtractIn) return omit(inner, { default: 1 })
			if (origValue === inner.value) return inner
			return isDefaultAllowedBy(inner.value, inner.default) ? inner : (
					node.$.node("required", {
						...omit(inner, { default: 1 }),
						value: decodedValueOf(inner.value, node.$)
					})
				)
		},
		structure: inner => requireDefaulted(inner),
		sequence: inner => {
			const origNodes = originalSequenceDefaultables.pop()
			return isEncode || isExtractOut ?
					requireDefaultables(inner, node.$)
				:	projectDefaultables(inner, origNodes, node.$)
		},
		union: inner => projectUnion(inner, branchTfs.pop()!, node.$)
	}

	return node.transform(mapper, {
		shouldTf: n => {
			const tfs = n.tfs || (n.is("optional") && n.hasDef())
			if (tfs && n.is("union"))
				branchTfs.push(n.branches.map(b => transformsOnProject(b, from, to)))
			if (tfs && isEncode && n.is("morph"))
				headTfs.push(n.head ? transformsOnProject(n.head, from, to) : false)
			if (tfs && n.is("optional") && n.hasDef())
				originalOptionalValues.push(n.value)
			if (tfs && n.is("sequence")) {
				originalSequenceDefaultables.push(
					n.defaultables?.map(([defaultNode]) => defaultNode)
				)
			}
			return tfs
		}
	}) as never
}

const isDefaultAllowedBy = (
	value: BaseRoot,
	defaultValue: unknown
): boolean => {
	const sample =
		typeof defaultValue === "function" ?
			(defaultValue as () => unknown)()
		:	defaultValue
	return value._in.allows(sample)
}

// whether a branch reaches a transform that survives projection (morphs and
// undeclared: "delete"), excluding defaults stripped to required/prefix and
// graph carriers projected to a plain vertex (from === to)
const transformsOnProject = (
	root: BaseRoot,
	from: string,
	to: string
): boolean => {
	if (!root.tfs) return false
	const isExtract =
		(from === "in" && to === "in") || (from === "out" && to === "out")
	const visited = new Set<BaseNode>()
	const queue: BaseNode[] = [root]
	for (let i = 0; i < queue.length; i++) {
		for (const ref of referencesWithoutCases(queue[i])) {
			if (visited.has(ref)) continue
			visited.add(ref)
			if (ref.is("morph")) {
				const g = graphOf(ref)
				if (g) {
					if (from in g.vertices && to in g.vertices) {
						if (from !== to) return true
						continue
					}
					return true
				}
				if (!isExtract) return true
			}
			if (ref.is("structure") && ref.undeclared === "delete") return true
			if (ref.is("alias") && !ref.isIo) queue.push(ref.resolution)
		}
	}
	return false
}

const projectUnion = (
	inner: Union.Inner,
	tfs: readonly boolean[],
	$: BaseScope
): Union.Input => {
	if (inner.ordered) {
		return {
			...inner,
			branches: sortByTfs(inner.branches, tfs),
			ordered: true
		}
	}
	const plain: BaseRoot[] = []
	const morphed: BaseRoot[] = []
	for (let i = 0; i < inner.branches.length; i++) {
		const branch = inner.branches[i]
		// a branch without morphs (like a plain branch, or one whose only
		// transform was a default) projects values unchanged
		if (branch.hasAlias ? tfs[i] : branch.tfs) morphed.push(branch)
		else plain.push(branch)
	}
	if (!plain.length) return { ...inner, branches: morphed }
	if (!morphed.length) return inner
	// validate transforming branches pairwise as an unordered union so
	// overlapping projected outputs throw even alongside a plain branch
	const morphedBranches =
		morphed.length > 1 ?
			$.node("union", { branches: morphed }).branches
		:	morphed
	const overlapsPlain = plain.some(p =>
		morphedBranches.some(m => p._in.overlaps(m._in))
	)
	if (!overlapsPlain || morphedBranches.every(b => b.deletesOnly))
		return { ...inner, branches: [...plain, ...morphedBranches] }
	const plainBranches =
		plain.length > 1 ? $.node("union", { branches: plain }).branches : plain
	return {
		...inner,
		// a branch without morphs projects a value unchanged, so try it before
		// an overlapping transforming branch
		branches: [...plainBranches, ...morphedBranches],
		ordered: true
	}
}

const sortByTfs = (
	branches: readonly BaseRoot[],
	tfs: readonly boolean[]
): BaseRoot[] =>
	branches
		.map((branch, i) => [branch, tfs[i]] as const)
		.sort((l, r) => Number(l[1]) - Number(r[1]))
		.map(([branch]) => branch)

const invert = (
	inner: Morph.Inner & { meta?: TypeMeta },
	headTransforms: boolean,
	$: BaseScope,
	mapper: DeepNodeTransformMapper,
	ctx: DeepNodeTransformContext
): BaseRoot => {
	let encoder = inner.declaredOut ?? $ark.kw.unknown.internal
	let encoderTfs = false
	// an inverse inverts the one function among its node's morphs
	let inverse = inner.inverse
	// a node first is the input, which the encoder ends by piping to
	const head = hasArkKind(inner.morphs[0], "root") ? inner.morphs[0] : undefined
	for (let i = inner.morphs.length - 1; i >= (head ? 1 : 0); i--) {
		const morph = inner.morphs[i]
		if (hasArkKind(morph, "root")) {
			const morphTfs = transformsOnProject(morph, "out", "in")
			// encoded by the same transform, so an alias it reaches that's
			// already being encoded, like one cycling back through this pipe,
			// resolves to that encoder rather than encoding it again
			encoder = pipeEncoder(
				encoder,
				morph.transformWithin(mapper, ctx) ?? $ark.kw.unknown.internal,
				encoderTfs,
				morphTfs,
				$
			)
			encoderTfs ||= morphTfs
			continue
		}
		const inverseIn = inverseIns.get(morph)?.()
		if (inverseIn) {
			encoder = pipeEncoder(encoder, inverseIn, encoderTfs, false, $)
			encoderTfs ||= encoder.is("morph")
		}
		encoder = $.node("morph", {
			morphs: [
				encoder,
				inverse ??
					inverses.get(morph) ??
					throwParseError(
						writeMissingInverseMessage($.node("morph", inner).expression)
					)
			],
			inverse: morph
		})
		encoderTfs = true
		inverse = undefined
	}
	const decodedIn = inner.declaredIn ?? head
	const result =
		decodedIn ?
			pipeEncoder(
				encoder,
				decodedIn,
				encoderTfs,
				inner.declaredIn ? false : headTransforms,
				$
			)
		:	encoder
	return applyLabel(result, inner.meta?.label)
}

const applyLabel = (result: BaseRoot, label: string | undefined): BaseRoot =>
	label !== undefined ?
		(result.transform(
			(_kind, nodeInner) => ({
				...nodeInner,
				meta: { ...nodeInner.meta, label }
			}),
			{
				shouldTf: n => n.kind !== "structure" && n.kind !== "alias"
			}
		) as BaseRoot)
	:	result

const pipeEncoder = (
	encoder: BaseRoot,
	next: BaseRoot,
	encoderTfs: boolean,
	nextTfs: boolean,
	$: BaseScope
): BaseRoot => {
	if (encoder.isUnknown()) return next
	if (next.isUnknown() || encoder === next) return encoder
	// a node that only transforms through an alias has alters === false,
	// so rawPipeOnce would intersect it (and any open synthetic alias)
	if ((encoderTfs && !encoder.alters) || (nextTfs && !next.alters)) {
		return encoder.is("morph") ?
				$.node("morph", {
					...encoder.inner,
					morphs: [...encoder.morphs, next]
				})
			:	$.node("morph", { morphs: [encoder, next] })
	}
	return encoder.rawPipeOnce(next)
}

// a defaulted key or element is always present in what was decoded
const requireDefaulted = (inner: Structure.Inner): Structure.Inner => {
	if (!inner.optional) return inner
	const props = [...(inner.required ?? []), ...inner.optional]
	return {
		...inner,
		required: props.filter(prop => prop.is("required")),
		optional: props.filter(prop => prop.is("optional")),
		order: inner.order ?? props.map(prop => prop.key)
	} as never
}

const requireDefaultables = (
	{ defaultables = [], ...inner }: Sequence.Inner,
	$: BaseScope
): Sequence.Inner => ({
	...inner,
	prefix: [
		...(inner.prefix ?? []),
		...defaultables.map(([node]) => decodedValueOf(node, $))
	]
})

const projectDefaultables = (
	inner: Sequence.Inner,
	origNodes: readonly BaseRoot[] | undefined,
	$: BaseScope
): Sequence.Inner => {
	if (!inner.defaultables?.length) return inner
	const allValid = inner.defaultables.every(
		([node, def], i) => origNodes?.[i] === node || isDefaultAllowedBy(node, def)
	)
	return allValid ? inner : requireDefaultables(inner, $)
}

// without exactOptionalPropertyTypes, a default replaces undefined, so it's
// never what was decoded
const decodedValueOf = (value: BaseRoot, $: BaseScope): BaseRoot =>
	$.cfg.exactOptionalPropertyTypes === false ? withoutUndefined(value) : value
