import { throwParseError, type dict } from "@ark/util"
import type { BaseConstraint } from "../constraint.ts"
import type { BaseNode } from "../node.ts"
import type { ExactLength } from "../refinements/exactLength.ts"
import type { MaxLength } from "../refinements/maxLength.ts"
import type { MinLength } from "../refinements/minLength.ts"
import type { NotEqualLength } from "../refinements/notEqualLength.ts"
import type { Pattern } from "../refinements/pattern.ts"
import type { BaseRoot } from "../roots/root.ts"
import type { Intersection } from "../roots/intersection.ts"
import type { Discriminant, Union } from "../roots/union.ts"
import type { BaseScope } from "../scope.ts"
import type { Disjoint } from "./disjoint.ts"
import type { IntersectionContext, NodeKind, RootKind } from "./implement.ts"
import type { JsonSchema } from "./jsonSchema.ts"
import { $ark } from "./registry.ts"
import type { ToJsonSchema } from "./toJsonSchema.ts"

// installed by arktype/patterns, so default arktype ships without the DFA engine
export interface PatternAlgebra {
	reducePattern(inner: Pattern.Inner, $: BaseScope): Pattern.Node | undefined
	reducePatternToRoot(pattern: Pattern.Node, $: BaseScope): BaseRoot | undefined
	samePattern(l: Pattern.Node, r: Pattern.Node): boolean | undefined
	sameIntersectionPatterns(
		l: readonly Pattern.Node[],
		r: readonly Pattern.Node[]
	): boolean | undefined
	pruneRedundantPatterns(constraints: BaseConstraint[]): void
	intersectPatterns(
		l: Pattern.Node,
		r: Pattern.Node,
		ctx: IntersectionContext
	): BaseNode | Disjoint | null
	intersectLength(
		pattern: Pattern.Node,
		length:
			| ExactLength.Node
			| MaxLength.Node
			| MinLength.Node
			| NotEqualLength.Node,
		ctx: IntersectionContext
	): BaseNode | Disjoint | null
	disjointOf(node: BaseNode): Disjoint | undefined
}

// installed by arksets, so @ark/schema alone ships without the algebra
export interface SetEngine {
	intersect: InternalNodeIntersection<BaseScope>
	pipe: InternalNodeIntersection<BaseScope>
	constrain(
		l: Intersection.Node,
		inner: Intersection.Inner,
		$: BaseScope
	): BaseRoot | Disjoint
	reduce(
		kind: NodeKind,
		inner: dict,
		$: BaseScope
	): BaseNode | Disjoint | undefined
	// orders a node's unordered children in place, so equal nodes share a key
	sort(kind: NodeKind, inner: dict): void
	discriminate(node: Union.Node): Discriminant | null
	extract(l: BaseRoot, r: BaseRoot): BaseRoot
	exclude(l: BaseRoot, r: BaseRoot): BaseRoot
	toJsonSchema(node: BaseRoot, opts: ToJsonSchema.Options): JsonSchema
	toJsonSchemaRecurse(node: BaseRoot, ctx: ToJsonSchema.Context): JsonSchema
	// proves intersections empty; installed by readers that need it
	disjointOf?(node: BaseNode): Disjoint | undefined
	// the registry the engine was built against, to catch duplicate @ark/schema copies
	registry?: unknown
}

export type InternalNodeIntersection<ctx> = <
	l extends BaseNode,
	r extends BaseNode
>(
	l: l,
	r: r,
	ctx: ctx
) => l["kind"] | r["kind"] extends RootKind ? BaseRoot | Disjoint
:	BaseNode | Disjoint | null

export const sets = (): SetEngine =>
	$ark.sets ?? throwParseError(missingSetEngineMessage)

export const missingSetEngineMessage =
	'Set algebra is not installed (import "arktype" to install it)'

export type missingSetEngineMessage = typeof missingSetEngineMessage
