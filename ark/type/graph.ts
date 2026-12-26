import {
	hasArkKind,
	intrinsic,
	MorphNode,
	type ArkError,
	type ArkErrors,
	type BaseRoot,
	type Morph
} from "@ark/schema"
// installs projection and encoding, which .project and .encode require
import {
	BaseGraph,
	graphOf,
	inverseIns,
	inverses,
	projectNode
} from "@ark/schema/graph"
import type { ErrorMessage, inferred, noInfer, show } from "@ark/util"
import type {
	distill,
	GraphVertexMap,
	inferProjection,
	liftedRepresentationKeyOf,
	Representation,
	validateProjectKey
} from "./attributes.ts"
import { registerKeywordInverses } from "./keywordInverses.ts"
import { type } from "./keywords/keywords.ts"
import type { inferDefinition } from "./parser/definition.ts"
import type { BaseType } from "./variants/base.ts"
import type { instantiateType } from "./variants/instantiate.ts"

registerKeywordInverses(inverses, inverseIns)

export type { Representation } from "./attributes.ts"

export type GraphBidirectionalEdge<from, to> = {
	to: Morph<distill.Out<from>, distill.In<to> | ArkError | ArkErrors>
	from: Morph<distill.Out<to>, distill.In<from> | ArkError | ArkErrors>
}

export type GraphEdgeDef<from, to> =
	| Morph<distill.Out<from>, distill.In<to> | ArkError | ArkErrors>
	| GraphBidirectionalEdge<from, to>

type validateNewVertexName<
	name extends string,
	vertices extends GraphVertexMap
> =
	name extends keyof vertices ?
		ErrorMessage<`Vertex '${name}' already exists in graph`>
	:	name

export interface Graph<
	vertices extends GraphVertexMap = GraphVertexMap,
	$ = {}
> extends BaseType<Representation<vertices>, $> {
	/** map of each named representation to its plain Type */
	readonly vertices: {
		readonly [k in keyof vertices]: instantiateType<vertices[k], $>
	}

	/** get the plain Type for a single named representation */
	at<const v extends keyof vertices & string>(
		vertex: v
	): instantiateType<vertices[v], $>

	/** return a new Graph with an additional vertex derived from existing ones */
	vertex<
		const name extends string,
		nextT,
		next extends GraphVertexMap = show<vertices & { [k in name]: nextT }>
	>(
		name: validateNewVertexName<name, vertices>,
		derive: (g: Graph<vertices, $>) => { readonly [inferred]: nextT }
	): Graph<next, $>

	/** return a new Graph with an additional vertex definition */
	vertex<
		const name extends string,
		const def,
		next extends GraphVertexMap = show<
			vertices & { [k in name]: inferDefinition<def, $> }
		>
	>(
		name: validateNewVertexName<name, vertices>,
		def: type.validate<def, $>
	): Graph<next, $>

	/** return a new Graph with a directed edge (or bidirectional `{ to, from }` pair) */
	edge<
		const from extends keyof vertices & string,
		const to extends Exclude<keyof vertices & string, from>
	>(
		from: from,
		to: to,
		morph: noInfer<GraphEdgeDef<vertices[from], vertices[to]>, from | to>
	): Graph<vertices, $>
}

export type GraphParser = (<
	const defs extends Record<string, unknown>,
	vertices extends GraphVertexMap = {
		[k in keyof defs]: inferDefinition<defs[k]>
	}
>(vertices: { [k in keyof defs]: type.validate<defs[k]> }) => Graph<
	vertices,
	{}
>) & {
	/**
	 * Lift a composite definition or Type containing embedded Graphs (or codecs)
	 * into a first-class Graph over their common representations, allowing
	 * additional entity-level vertices and edges to be attached.
	 */
	lift: <
		const def,
		t = inferDefinition<def>,
		keys extends string = liftedRepresentationKeyOf<t>,
		vertices extends GraphVertexMap = {
			[k in keys]: inferProjection<t, k, k>
		}
	>(
		def: type.validate<def>
	) => Graph<vertices, {}>
}

// Graph carriers inherit from MorphNode.prototype via a shared prototype so
// every Graph shares one V8 fast-property map with zero extra own slots, and
// metadata methods (.label, .describe, .configure, .message) preserve Graph
const GraphPrototype: object = Object.create(MorphNode.prototype, {
	vertices: {
		get(this: BaseRoot) {
			return graphOf(this)!.vertices
		},
		enumerable: false,
		configurable: true
	},
	at: {
		value(this: BaseRoot, vertex: string) {
			return graphOf(this)!.at(vertex)
		},
		enumerable: false,
		configurable: true
	},
	vertex: {
		value(this: BaseRoot, name: string, defOrFn: unknown) {
			const base = graphOf(this)!
			const resolved =
				typeof defOrFn === "function" && !hasArkKind(defOrFn, "root") ?
					(defOrFn as (g: unknown) => unknown)(this)
				:	defOrFn
			return wrapGraph(base.vertex(name, type(resolved as never).internal))
		},
		enumerable: false,
		configurable: true
	},
	edge: {
		value(
			this: BaseRoot,
			from: string,
			to: string,
			morphOrPair: Morph | GraphBidirectionalEdge<unknown, unknown>
		) {
			const base = graphOf(this)!
			const next =
				typeof morphOrPair === "function" ?
					base.edge(from, to, morphOrPair)
				:	base.edge(from, to, morphOrPair.to, morphOrPair.from)
			return wrapGraph(next)
		},
		enumerable: false,
		configurable: true
	},
	configureRefs: {
		value(
			this: BaseRoot,
			meta: Parameters<BaseRoot["configureRefs"]>[0],
			selector?: Parameters<BaseRoot["configureRefs"]>[1]
		) {
			const configured = MorphNode.prototype.configureRefs.call(
				this,
				meta,
				selector
			)
			return (
					graphOf(configured) &&
						Object.getPrototypeOf(configured) !== GraphPrototype
				) ?
					Object.setPrototypeOf(configured, GraphPrototype)
				:	configured
		},
		enumerable: false,
		configurable: true
	}
})

const wrapGraph = (base: BaseGraph): Graph =>
	Object.setPrototypeOf(base.carrier, GraphPrototype) as never

const createGraph = (defs: Record<string, unknown>): Graph => {
	const vertices: Record<string, BaseRoot> = Object.create(null)
	let $ = intrinsic.unknown.$
	for (const name of Object.keys(defs)) {
		const root = type(defs[name] as never).internal
		vertices[name] = root
		$ = root.$
	}
	return wrapGraph(new BaseGraph(vertices, new Map(), $))
}

const liftGraph = (def: unknown): Graph =>
	wrapGraph(BaseGraph.lift(type(def as never).internal))

/**
 * Create a symmetric representation {@link Graph} with named vertices and directed morph edges.
 * Graphs can be embedded directly in `type(...)` definitions and projected between any connected vertices.
 * @example
 * const Timestamp = graph({
 *     iso: "string.date.iso",
 *     ms: "number.integer",
 *     date: "Date"
 * })
 *     .edge("iso", "date", { to: s => new Date(s), from: d => d.toISOString() })
 *     .edge("ms", "date", { to: n => new Date(n), from: d => d.getTime() })
 *
 * const Event = type({ name: "string", at: Timestamp })
 * const isoToMs = Event.project("iso", "ms")
 */
export const graph: GraphParser = Object.assign(createGraph, {
	lift: liftGraph
}) as never

export type ProjectParser = <
	t,
	$,
	const from extends string,
	const to extends string = from,
	r = instantiateType<inferProjection<t, from, to>, $>
>(
	target: BaseType<t, $>,
	from: validateProjectKey<t, from>,
	to?: validateProjectKey<t, to>
) => r extends infer _ ? _ : never

/**
 * Project a {@link Type} containing embedded representation graphs from one vertex to another.
 */
export const project: ProjectParser = (target, from, to) =>
	projectNode(target.internal, from, to) as never
