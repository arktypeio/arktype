import {
	append,
	conflatenate,
	flatMorph,
	hasOwn,
	nameOf,
	omit,
	printable,
	spliterate,
	throwParseError,
	WeakCache,
	type array,
	type describe,
	type dict,
	type Key,
	type listable,
	type mutable
} from "@ark/util"
import { BaseConstraint } from "../constraint.ts"
import {
	holdsSameChildren,
	ioOf,
	type BaseNode,
	type GettableKeyOrNode,
	type KeyOrKeyNode
} from "../node.ts"
import type { Morph } from "../roots/morph.ts"
import { typeOrTermExtends, type BaseRoot } from "../roots/root.ts"
import type { BaseScope } from "../scope.ts"
import {
	isDecidedByAllows,
	type NodeCompiler,
	type TransformStep
} from "../shared/compile.ts"
import type {
	attachmentsOf,
	BaseErrorContext,
	BaseNodeInput,
	declareNode
} from "../shared/declare.ts"
import {
	implementNode,
	type nodeImplementationOf,
	type StructuralKind
} from "../shared/implement.ts"
import { $ark } from "../shared/registry.ts"
import {
	copyDeclared,
	copyOf,
	keepOwn,
	holdsOnlyIndices,
	isDeletableKeyOf,
	mergeTransformed,
	setOwnValue,
	TransformErrors
} from "../shared/transform.ts"
import { errorFromContext } from "../shared/errors.ts"
import type { FailureSite, SiteContext } from "../shared/issues.ts"
import {
	addMorphErrs,
	allowsInBranch,
	applyValue,
	inPlaceShapeOf,
	transform,
	transformedInApply,
	transformsValid,
	travKey,
	type AliasDepth,
	type InternalTraversal,
	type TraversalKind
} from "../shared/traversal.ts"
import {
	composing,
	hasArkKind,
	isNode,
	isResolutionFinal,
	makeRootAndArrayPropertiesMutable
} from "../shared/utils.ts"
import { writeInvalidPropertyKeyMessage, type Index } from "./index.ts"
import { Optional, type OptionalNode } from "./optional.ts"
import type { Prop } from "./prop.ts"
import type { Required } from "./required.ts"
import type { Sequence } from "./sequence.ts"
import { arrayIndexMatcher, arrayPathKeyOf, maxArrayLength } from "./shared.ts"

/**
 * - `"ignore"` (default) - allow and preserve extra properties
 * - `"reject"` - disallow extra string keys
 * - `"delete"` - output only declared keys
 */
export type UndeclaredKeyBehavior = "ignore" | UndeclaredKeyHandling

export type UndeclaredKeyHandling = "reject" | "delete"

export interface UndeclaredErrorContext extends BaseErrorContext<"undeclared"> {
	/** the undeclared key's value */
	readonly data: unknown
}

export declare namespace Structure {
	export interface Inner {
		readonly optional?: readonly Optional.Node[]
		readonly required?: readonly Required.Node[]
		readonly index?: readonly Index.Node[]
		readonly sequence?: Sequence.Node
		// "ignore" only where a scope's onUndeclaredKey is another
		readonly undeclared?: UndeclaredKeyBehavior
		/**
		 * the order an object built as output lists its declared keys in.
		 * keys it doesn't list follow in canonical order, required first
		 */
		readonly order?: readonly Key[]
	}

	export namespace Inner {
		export type mutable = makeRootAndArrayPropertiesMutable<Inner>
	}

	export interface Input extends Inner, BaseNodeInput {}

	export interface Declaration extends declareNode<{
		kind: "structure"
		inner: Inner
		prerequisite: object
		childKind: StructuralKind
	}> {}

	export type Node = StructureNode
}

const createStructuralWriter =
	(childStringProp: "expression" | "description") => (node: StructureNode) => {
		if (node.props.length || node.index) {
			const parts = node.index?.map(index => index[childStringProp]) ?? []
			for (const prop of node.props) parts.push(prop[childStringProp])

			if (node.undeclared) parts.push(`+ (undeclared): ${node.undeclared}`)

			const objectLiteralDescription = `{ ${parts.join(", ")} }`
			return node.sequence ?
					`${objectLiteralDescription} & ${node.sequence.description}`
				:	objectLiteralDescription
		}
		return node.sequence?.description ?? "{}"
	}

const structuralDescription = createStructuralWriter("description")
const structuralExpression = createStructuralWriter("expression")

const implementation: nodeImplementationOf<Structure.Declaration> =
	implementNode<Structure.Declaration>({
		kind: "structure",
		ownErr: false,
		applyConfig: (inner, config) =>
			inner.undeclared === undefined ?
				config.onUndeclaredKey === "ignore" ?
					inner
				:	{ ...inner, undeclared: config.onUndeclaredKey }
			: inner.undeclared === "ignore" && config.onUndeclaredKey === "ignore" ?
				omit(inner, { undeclared: 1 })
			:	inner,
		keys: {
			required: {
				child: true,
				reduceIo: (ioKind, inner, nodes) => {
					// ensure we don't overwrite nodes added by optional
					inner.required = append(
						inner.required,
						nodes!.map(node => ioOf(node, ioKind))
					)
					return
				}
			},
			optional: {
				child: true,
				reduceIo: (ioKind, inner, nodes) => {
					if (ioKind === "in") {
						inner.optional = nodes!.map(node => node._in as OptionalNode)
						return
					}

					// a default's prop is required on output, where it keeps its order
					if (!inner.order && nodes!.some(node => node.hasDef())) {
						inner.order = conflatenate<Prop.Node>(inner.required, nodes).map(
							node => node.key
						)
					}

					for (const node of nodes!) {
						inner[node.outProp.kind] = append(
							inner[node.outProp.kind],
							node.outProp._out as Prop.Node
						) as never
					}
				}
			},
			index: {
				child: true
			},
			sequence: {
				child: true
			},
			order: {
				unserialized: true
			},
			undeclared: {
				reduceIo: (ioKind, inner, value) => {
					// if base is "delete", undeclared keys are "ignore" (i.e. unconstrained)
					// on input and "reject" on output. "ignore" is explicit so a scope's
					// onUndeclaredKey isn't reapplied to the input.
					inner.undeclared =
						value === "delete" ?
							ioKind === "in" ?
								"ignore"
							:	"reject"
						:	(value as UndeclaredKeyBehavior)
				}
			}
		},
		defaults: {
			description: structuralDescription
		}
	})

const noSiblings: array<BaseConstraint> = []

// a keyword's predicate isn't user code. a union's cases hold what its branches
// do. every node finding none reaches none too, so a cycle is walked once
const reachesUserCode = (root: BaseNode): boolean => {
	const final = isResolutionFinal()
	const reached = new Set<BaseNode>()
	const reaches = (node: BaseNode): boolean => {
		if (node.userCode) return true
		if (!node.hasAlias || reached.has(node)) return false
		if (node.c.reachesUserCode !== undefined) return node.c.reachesUserCode
		reached.add(node)
		const found =
			node.is("alias") ?
				reaches(node.resolution)
			:	node.children.some(reaches) ||
				(!node.is("union") && node.otherRefs.some(reaches))
		if (found && final) node.c.reachesUserCode = true
		return found
	}
	if (reaches(root)) return true
	if (final) for (const node of reached) node.c.reachesUserCode = false
	return false
}

// 0 compares data itself, 1 reads a primitive it points to, 2 walks an object
const branchCost = (branch: BaseRoot): number => {
	const basis = branch.is("intersection") ? branch.basis : branch
	if (basis?.is("unit"))
		return basis.domain === "string" || basis.domain === "bigint" ? 1 : 0
	if (!basis?.is("domain") || basis.domain === "object") return 2
	return basis.domain === "number" ? 0 : 1
}

const allowsRank = (prop: Prop.Node): number =>
	prop.value.costly ? 3 : Math.max(...prop.value.branches.map(branchCost))

// cheaper props first, though never across one calling user code
const orderedForAllows = (props: array<Prop.Node>): array<Prop.Node> => {
	const ordered: Prop.Node[] = []
	let run: Prop.Node[] = []
	const flush = () =>
		ordered.push(...run.sort((l, r) => allowsRank(l) - allowsRank(r)))
	for (const prop of props) {
		if (reachesUserCode(prop.value)) {
			flush()
			ordered.push(prop)
			run = []
		} else run.push(prop)
	}
	flush()
	return ordered
}

interface CopyOptions {
	/** whether the site is the first that can change out, so out is still data */
	first?: boolean
}

// an array declaring only indices is copied by slice
const sliceOf = (data: array): unknown[] => Array.prototype.slice.call(data)

export class StructureNode extends BaseConstraint<Structure.Declaration> {
	constructor(...args: ConstructorParameters<typeof BaseConstraint>) {
		super(...args)
		// a set engine rejects duplicate keys in order with its other reduce errors
		if (!$ark.sets) {
			const seen: Record<Key, true | undefined> = Object.create(null)
			for (const prop of this.props) {
				if (prop.key in seen)
					throwParseError(writeDuplicateKeyMessage(prop.key))
				seen[prop.key] = true
			}
		}
		this.alters ||= this.structMorph !== undefined
	}

	// JSON lists each kind of constraint and each prop's key in order
	override sameInner(r: StructureNode): boolean | undefined {
		if (
			this.undeclared !== r.undeclared ||
			!this.sequence !== !r.sequence ||
			this.index?.length !== r.index?.length ||
			this.required?.length !== r.required?.length ||
			this.optional?.length !== r.optional?.length
		)
			return false
		for (let i = 0; i < (this.required?.length ?? 0); i++)
			if (this.required![i].key !== r.required![i].key) return false
		for (let i = 0; i < (this.optional?.length ?? 0); i++)
			if (this.optional![i].key !== r.optional![i].key) return false
		return holdsSameChildren(this, r) ? true : undefined
	}

	/** how undeclared keys are constrained, if they are */
	get handlesUndeclared(): UndeclaredKeyHandling | undefined {
		return this.undeclared === "ignore" ? undefined : this.undeclared
	}

	// deleting undeclared keys picks them by each signature's Allows
	protected override get ctxSel(): boolean {
		return (
			(this.undeclared === "delete" &&
				!!this.index?.some(node => node.signature.ctxPred)) ||
			super.ctxSel
		)
	}

	implied: BaseRoot = $ark.kw.object.internal
	impliedBy: array<BaseConstraint> =
		this.inner.sequence?.impliedBy ?? noSiblings

	props: array<Prop.Node> = conflatenate<Prop.Node>(
		this.required,
		this.optional
	)

	private _orderedProps: array<Prop.Node> | undefined
	/** its props in the order they're checked and an output lists them */
	get inOrder(): array<Prop.Node> {
		return (this._orderedProps ??=
			this.order ? orderProps(this.props, this.order) : this.props)
	}

	/** the keys of its props in the order an output lists them */
	get keyOrder(): Key[] {
		return this.inOrder.map(prop => prop.key)
	}

	// a literal of the required props its order starts with, then the rest in order
	get resultLayout(): [literal: array<Prop.Node>, added: array<Prop.Node>] {
		const props = this.inOrder
		let i = 0
		while (i < props.length && props[i].required) i++
		return [props.slice(0, i), props.slice(i)]
	}

	// a key it doesn't declare is reported from its site
	override get failSite(): FailureSite {
		return (this.c.failSite ??= {
			v: { code: "undeclared", meta: this.meta } as SiteContext,
			vb: undefined,
			mb: undefined
		}) as FailureSite
	}

	private _allowsProps: array<Prop.Node> | undefined
	get allowsProps(): array<Prop.Node> {
		return (this._allowsProps ??= orderedForAllows(this.inOrder))
	}

	private _byKey: Record<Key, Prop.Node | undefined> | undefined
	/** its props, keyed by key */
	get byKey(): Record<Key, Prop.Node | undefined> {
		// on a null prototype, "__proto__" is a key and "toString" isn't
		return (this._byKey ??= Object.assign(
			Object.create(null),
			Object.fromEntries(this.props.map(node => [node.key, node]))
		))
	}

	get expression(): string {
		return (this.c.expression ??= composing(() => structuralExpression(this)))
	}

	get requiredKeys(): Key[] {
		return this.required?.map(node => node.key) ?? []
	}

	get literalKeys(): Key[] {
		return this.props.map(node => node.key)
	}

	_keyof: BaseRoot | undefined
	keyof(): BaseRoot {
		if (this._keyof) return this._keyof
		let branches = this.$.units(this.literalKeys).branches
		if (this.index) {
			for (const { signature } of this.index)
				branches = branches.concat(signature.branches)
		}
		return (this._keyof = this.$.node("union", { branches }))
	}

	map(flatMapProp: PropFlatMapper): StructureNode {
		return this.$.node(
			"structure",
			this.inOrder
				.flatMap(flatMapProp)
				.reduce((structureInner: Structure.Inner.mutable, mapped) => {
					const originalProp = this.byKey[mapped.key]
					structureInner.order = append(structureInner.order, mapped.key)

					if (isNode(mapped)) {
						if (mapped.kind !== "required" && mapped.kind !== "optional") {
							return throwParseError(
								`Map result must have kind "required" or "optional" (was ${mapped.kind})`
							)
						}

						structureInner[mapped.kind] = append(
							structureInner[mapped.kind] as any,
							mapped
						)
						return structureInner
					}

					const mappedKind = mapped.kind ?? originalProp?.kind ?? "required"

					// extract the inner keys from the map result in case a node was spread,
					// which would otherwise lead to invalid keys
					const mappedPropInner: Prop.Inner = flatMorph(
						mapped as BaseMappedPropInner,
						(k, v) => (k in Optional.impl.keys ? [k, v] : [])
					) as never

					structureInner[mappedKind] = append(
						structureInner[mappedKind] as any,
						this.$.node(mappedKind, mappedPropInner)
					)

					return structureInner
				}, {})
		)
	}

	assertHasKeys(keys: array<KeyOrKeyNode>): void {
		const invalidKeys = keys.filter(k => !typeOrTermExtends(k, this.keyof()))

		if (invalidKeys.length) {
			return throwParseError(
				writeInvalidKeysMessage(this.expression, invalidKeys)
			)
		}
	}

	get(indexer: GettableKeyOrNode, ...path: array<GettableKeyOrNode>): BaseRoot {
		let value: BaseRoot | undefined
		let required = false

		const key = indexerToKey(indexer)

		if (
			(typeof key === "string" || typeof key === "symbol") &&
			this.byKey[key]
		) {
			value = this.byKey[key]!.value
			required = this.byKey[key]!.required
		}

		if (this.index) {
			for (const n of this.index) {
				if (typeOrTermExtends(key, n.signature))
					value = value?.and(n.value) ?? n.value
			}
		}

		if (
			this.sequence &&
			typeOrTermExtends(key, $ark.kw.nonNegativeIntegerString)
		) {
			if (hasArkKind(key, "root")) {
				if (this.sequence.variadic)
					// if there is a variadic element and we're accessing an index, return a union
					// of all possible elements. If there is no variadic expression, we're in a tuple
					// so this access wouldn't be safe based on the array indices
					value = value?.and(this.sequence.element) ?? this.sequence.element
			} else {
				const index = Number.parseInt(key as string)
				if (index < this.sequence.leading.length) {
					const fixedElement = this.sequence.leading[index].node
					value = value?.and(fixedElement) ?? fixedElement
					required ||= index < this.sequence.preLen
				} else if (this.sequence.variadic) {
					// ideally we could return something more specific for postfix
					// but there is no way to represent it using an index alone
					const nonFixedElement = this.$.node("union", {
						branches: this.sequence.trail
					})
					value = value?.and(nonFixedElement) ?? nonFixedElement
				}
			}
		}

		if (!value) {
			if (
				this.sequence?.variadic &&
				hasArkKind(key, "root") &&
				key.extends($ark.kw.number)
			) {
				return throwParseError(
					writeNumberIndexMessage(key.expression, this.sequence.expression)
				)
			}
			return throwParseError(writeInvalidKeysMessage(this.expression, [key]))
		}

		const result = value.get(...path)
		return required ? result : result.or($ark.kw.undefined)
	}

	pick(...keys: KeyOrKeyNode[]): StructureNode {
		this.assertHasKeys(keys)
		const inner = this.filterKeys("pick", keys)
		delete inner.sequence
		return this.$.node("structure", inner)
	}

	omit(...keys: KeyOrKeyNode[]): StructureNode {
		this.assertHasKeys(keys)
		const inner = this.filterKeys("omit", keys)
		delete inner.sequence
		return this.$.node("structure", inner)
	}

	optionalize(...keys: KeyOrKeyNode[]): StructureNode {
		return withKind(this, "optional", keys)
	}

	require(...keys: KeyOrKeyNode[]): StructureNode {
		return withKind(this, "required", keys)
	}

	// as a spread would, keys keep this structure's order and r's new keys follow
	merge(r: StructureNode): StructureNode {
		const inner =
			this.index || r.index || r.sequence ?
				this.filterKeys("omit", [r.keyof()])
				// a named key is omitted exactly if r names it
			:	this.withoutKeysOf(r)

		if (r.required) inner.required = append(inner.required, r.required)
		if (r.optional) inner.optional = append(inner.optional, r.optional)
		if (r.index) inner.index = append(inner.index, r.index)
		if (r.sequence) inner.sequence = r.sequence
		if (r.undeclared) inner.undeclared = r.undeclared
		else delete inner.undeclared
		inner.order = [...this.keyOrder, ...r.keyOrder]
		return this.$.node("structure", inner)
	}

	private withoutKeysOf(r: StructureNode): Structure.Inner.mutable {
		const result = makeRootAndArrayPropertiesMutable(this.inner)
		if (result.required)
			result.required = result.required.filter(prop => !(prop.key in r.byKey))
		if (result.optional)
			result.optional = result.optional.filter(prop => !(prop.key in r.byKey))
		return result
	}

	private filterKeys(
		operation: "pick" | "omit",
		keys: array<BaseRoot | Key>
	): Structure.Inner.mutable {
		const result = makeRootAndArrayPropertiesMutable(this.inner)

		const shouldKeep = (key: KeyOrKeyNode) => {
			const matchesKey = keys.some(k => typeOrTermExtends(key, k))
			return operation === "pick" ? matchesKey : !matchesKey
		}

		if (result.required)
			result.required = result.required.filter(prop => shouldKeep(prop.key))

		if (result.optional)
			result.optional = result.optional.filter(prop => shouldKeep(prop.key))

		if (result.index)
			result.index = result.index.filter(index => shouldKeep(index.signature))

		return result
	}

	tAllows(data: object, ctx: InternalTraversal | AliasDepth): boolean {
		const props = this.allowsProps
		for (let i = 0; i < props.length; i++)
			if (!props[i].tAllows(data, ctx)) return false

		if (this.sequence && !this.sequence.tAllows(data as never, ctx))
			return false

		if (this.index || this.undeclared === "reject") {
			const keys = this.index ? ownKeysOf(data) : Object.keys(data)
			const isArray = Array.isArray(data)
			const hasCtx = typeof ctx === "object"

			for (let i = 0; i < keys.length; i++) {
				const k = keys[i]

				if (this.index) {
					const pathKey = isArray ? arrayPathKeyOf(k) : k
					for (const node of this.index) {
						if (node.allowsKey(k, ctx)) {
							if (!hasCtx) {
								if (!node.value.tAllows(data[k as never], ctx)) return false
							} else {
								ctx.path.push(pathKey)
								const ok = node.value.tAllows(data[k as never], ctx)
								ctx.path.pop()
								if (!ok) return false
							}
						}
					}
				}

				if (
					this.undeclared === "reject" &&
					typeof k === "string" &&
					!this.declaresKey(k)
				)
					return false
			}
		}

		return true
	}

	tApply(data: object, ctx: InternalTraversal): void {
		if (this.sharesTfs && transformsValid(ctx)) this.applySharedKeys(data, ctx)
		else applyStructure(this, data, ctx)
	}

	protected _traverse(
		trav: TraversalKind,
		data: object,
		ctx: InternalTraversal,
		transformsKeys = true,
		// whether code compiled to write in place called it
		inPlace = false
	): boolean {
		return trav === "Allows" ?
				this.tAllows(data, ctx)
			:	applyStructure(this, data, ctx, transformsKeys, inPlace)
	}

	tTransform(data: object, ctx: InternalTraversal): unknown {
		const errN = ctx.errN
		const copies = !this.writesInto(ctx)
		let out: any = data
		const tfKey = (
			k: Key,
			value: unknown,
			node: BaseNode,
			input = value,
			pathKey: PropertyKey = k
		) => {
			let transformed = travKey(pathKey, () => transform(ctx, node, input), ctx)
			if (input !== value)
				transformed = mergeTransformed(input, value, transformed)
			if (Object.is(transformed, value)) return value
			if (out === data && copies) out = this.copy(data)
			setOwnValue(out, k, transformed)
			return transformed
		}
		const hasIndexedProp = this.hasIndexedProp
		const props = this.inOrder
		for (let i = 0; i < props.length; i++) {
			const prop = props[i]
			// a value its default replaces isn't transformed first
			if (!hasIndexedProp) {
				if (prop.value.tfs && prop.holdsValue(data))
					tfKey(prop.key, data[prop.key as never], prop.value)
				continue
			}
			if (!prop.holdsValue(data)) continue
			const keyErrorCount = ctx.errN
			const input: unknown = data[prop.key as never]
			let value = input
			const steps = this.tfsOf(prop)
			const listed =
				steps.some(step => step.indexed) && isDeletableKeyOf(data, prop.key)
			for (const step of steps) {
				if (ctx.errN > keyErrorCount) break
				if (step.indexed && !listed) continue
				if (step.signature && !allowsInBranch(ctx, step.signature, prop.key))
					continue
				value = tfKey(
					prop.key,
					value,
					step.node,
					value === input || (step.node as BaseRoot).allows(value) ?
						value
					:	input
				)
			}
		}
		if (this.slicesSeq)
			out = this.sequence!.tfElems(data as array, ctx, sliceOf)
		else if (this.sequence?.tfs) {
			const transformedSequence =
				this.undeclared === "delete" && ctx.inPlace ?
					this.sequence.tfElems(
						out as array,
						ctx,
						out === data ? copyOf : undefined
					)
				:	transform(ctx, this.sequence, out)
			if (transformedSequence !== out)
				out = this.copy(out, transformedSequence as object)
		}
		if (this.index) {
			const keys = ownKeysOf(data)
			const isArray = Array.isArray(data)
			for (let i = 0; i < keys.length; i++) {
				const k = keys[i]
				if (hasIndexedProp && k in this.byKey) continue
				let input: unknown
				let value: unknown
				let keyErrorCount: number | undefined
				for (const node of this.index) {
					if (!node.value.tfs || !allowsInBranch(ctx, node.signature, k))
						continue
					if (keyErrorCount === undefined) {
						keyErrorCount = ctx.errN
						value = input = data[k as never]
					} else if (ctx.errN > keyErrorCount) break
					value = tfKey(
						k,
						value,
						node.value,
						value === input || node.value.allows(value) ? value : input,
						isArray ? arrayPathKeyOf(k) : k
					)
				}
			}
		}
		if (ctx.errN > errN) return data
		return this.applyStructMorph(data, out, ctx)
	}

	// a key several constraints transform, one of which can fail
	get sharesTfs(): boolean {
		return (
			this.index !== undefined &&
			this.tfs &&
			(this.hasIndexedProp || this.index.length > 1) &&
			(this.props.some(prop => canFailTransforming(prop.value)) ||
				this.index.some(index => canFailTransforming(index.value)))
		)
	}

	applySharedKeys(
		data: object,
		ctx: InternalTraversal,
		// code compiled to write in place says so, as its ctx is any other's
		inPlace: boolean | undefined = ctx.inPlace
	): boolean {
		const errN = ctx.errN
		applyStructure(this, data, ctx, false, inPlace)
		for (const prop of this.inOrder)
			if (prop.holdsValue(data)) this.tfSharedKey(data, prop.key, ctx, inPlace)
		const isArray = Array.isArray(data)
		for (const k of ownKeysOf(data)) {
			if (!(k in this.byKey))
				this.tfSharedKey(data, k, ctx, inPlace, isArray ? arrayPathKeyOf(k) : k)
		}
		return !ctx.failFast || ctx.errN === errN
	}

	/** transforms a key's value through each constraint transforming it: its prop or the index signatures it matches */
	private tfSharedKey(
		data: object,
		k: Key,
		ctx: InternalTraversal,
		inPlace: boolean | undefined,
		pathKey: PropertyKey = k
	): void {
		const prop = this.byKey[k]
		if (prop && !this.tfsOf(prop).length) return
		const constraints: BaseNode[] = prop ? [prop.value] : []
		// a declared key data inherits or hides is no key of an index signature
		const listed = !prop || isDeletableKeyOf(data, k)
		if (listed) {
			for (const index of this.index!) {
				if (allowsInBranch(ctx, index.signature, k))
					constraints.push(index.value)
			}
		}
		const steps: TransformStep[] =
			prop ?
				this.tfsOf(prop).filter(step => listed || !step.indexed)
			:	constraints.filter(n => n.tfs).map(node => ({ node }))
		const input: unknown = data[k as never]
		if (
			!steps.length ||
			!travKey(
				pathKey,
				() => constraints.every(n => allowsInBranch(ctx, n, input)),
				ctx
			)
		)
			return
		const errN = ctx.errN
		let value = input
		for (const step of steps) {
			if (ctx.errN > errN) break
			if (step.signature && !allowsInBranch(ctx, step.signature, k)) continue
			const stepInput =
				value === input || step.node.allows(value) ? value : input
			const transformed = travKey(
				pathKey,
				() =>
					transform(
						ctx,
						inPlace ? writingInPlace(step.node) : step.node,
						stepInput
					),
				ctx
			)
			value =
				stepInput === value ? transformed : (
					mergeTransformed(stepInput, value, transformed)
				)
		}
		transformedInApply(ctx, value)
	}

	/** applies its defaults and structural morphs to data, writing into `out` */
	applyStructMorph(
		data: object,
		out: object,
		ctx: InternalTraversal | undefined
	): object | TransformErrors {
		const sliced = out !== data && this.slicesSeq
		let failed: TransformErrors | undefined
		for (let i = 0; i < this.defaultable.length; i++) {
			if (!this.defaultable[i].holdsValue(data)) {
				if (out === data && !this.writesInto(ctx)) out = this.copy(data)
				const defaulted = this.defaultable[i].defMorph(
					out as never,
					ctx as never
				)
				if (defaulted instanceof TransformErrors)
					failed = defaulted.addTo(failed)
			}
		}
		const sequence = this.sequence
		if (sequence?.defaultables) {
			for (let i = 0; i < sequence.defLen; i++) {
				if (sequence.holdsElement(data as array, sequence.preLen + i)) continue
				if (out === data && !this.writesInto(ctx)) out = this.copy(data)
				const defaulted = sequence.defMorphs[i](out as never, ctx as never)
				if (defaulted instanceof TransformErrors)
					failed = defaulted.addTo(failed)
			}
		}
		if (failed) {
			// a transform without ctx returns its errors
			if (!ctx) return failed
			addMorphErrs(ctx, failed)
		}
		// an object's copy drops a declared key data holds as a non-enumerable own prop
		const keepDeclared = () => {
			if (sequence) return
			for (const prop of this.inOrder) {
				if (!hasOwn(out, prop.key) && hasOwn(data, prop.key))
					setOwnValue(out, prop.key, data[prop.key as never])
			}
		}
		if (out !== data) keepDeclared()
		if (this.undeclared !== "delete" || sliced) return out
		// a result is built of own values, so data's own "__proto__" is copied
		// only where it's declared, as compiled
		if (
			Object.getPrototypeOf(out) !== Object.prototype ||
			(hasOwn(out, "__proto__") && this.declaresKey("__proto__"))
		) {
			const undeclaredKeys = ownKeysOf(data).filter(k => !this.declaresKey(k))
			if (!undeclaredKeys.length) return out
			const copiedOnDelete = out === data
			if (copiedOnDelete) out = this.copy(data)
			for (const k of undeclaredKeys) delete out[k as never]
			if (copiedOnDelete) keepDeclared()
			return out
		}
		const result: Record<Key, unknown> = {}
		for (const prop of this.inOrder)
			if (prop.key in out) setOwnValue(result, prop.key, out[prop.key as never])
		for (const prop of this.protoProps) {
			if (!this.tfsOf(prop).length && !hasOwn(data, prop.key))
				delete result[prop.key]
		}
		if (this.index) {
			for (const k of ownKeysOf(out)) {
				if (!(k in this.byKey) && this.declaresKey(k))
					setOwnValue(result, k, out[k as never])
			}
		}
		return result
	}

	// a structure deleting undeclared keys copies what it writes
	private writesInto(ctx: { inPlace?: boolean } | undefined): boolean {
		return !!ctx?.inPlace && this.undeclared !== "delete"
	}

	private copy(data: object, copy = copyOf(data)): object {
		if (this.sequence) {
			for (const prop of this.inOrder) {
				if (hasOwn(data, prop.key))
					setOwnValue(copy, prop.key, data[prop.key as never])
			}
		}
		return copy
	}

	/** its props whose key `Object.prototype` has, which data can inherit */
	readonly protoProps: Prop.Node[] = this.props.filter(
		prop => prop.key in Object.prototype
	)

	private _hasIndexedProp: boolean | undefined
	get hasIndexedProp(): boolean {
		return (this._hasIndexedProp ??=
			this.index !== undefined &&
			this.props.some(prop =>
				this.index!.some(
					index => index.signature.allowsCtx || index.signature.allows(prop.key)
				)
			))
	}

	private _tfsByKey: Record<Key, TransformStep[]> | undefined
	/** the steps transforming prop's value, shared by the constraints transforming its key */
	tfsOf(prop: Prop.Node): TransformStep[] {
		const cached = this._tfsByKey?.[prop.key]
		if (cached) return cached
		const tfs: TransformStep[] = prop.value.tfs ? [{ node: prop.value }] : []
		if (!this.index) return tfs
		for (const index of this.index) {
			if (!index.value.tfs || index.value === prop.value) continue
			if (index.signature.allowsCtx) {
				tfs.push({
					node: index.value,
					signature: index.signature,
					indexed: true
				})
			} else if (index.signature.allows(prop.key))
				tfs.push({ node: index.value, indexed: true })
		}
		if (!isResolutionFinal()) return tfs
		return ((this._tfsByKey ??= Object.create(null))[prop.key] = tfs)
	}

	// in order, so data missing several gets them as declared
	readonly defaultable: Optional.Node.withDefault[] =
		this.optional?.some(prop => prop.hasDef()) ?
			(this.inOrder.filter(prop =>
				prop.hasDef()
			) as Optional.Node.withDefault[])
		:	[]

	declaresKey = (k: Key): boolean =>
		k in this.byKey ||
		this.index?.some(n => n.signature.allows(k)) ||
		(this.sequence !== undefined &&
			typeof k === "string" &&
			arrayIndexMatcher.test(k) &&
			+k < maxArrayLength)

	/** writes whether `k` is a declared key */
	_jsDeclaresKey(js: NodeCompiler): string {
		const parts: string[] = []
		if (this.index) {
			for (const index of this.index)
				parts.push(js.allows(index.signature, "k"))
		}

		if (this.sequence) {
			parts.push(
				`typeof k === "string" && ${js.ref(arrayIndexMatcher)}.test(k) && +k < ${maxArrayLength}`
			)
		}

		// if parts is empty, this is a structure like { "+": "reject" }
		// that declares no keys other than its props, so return false
		return parts.join(" || ") || "false"
	}

	// copied by slice: declares only indices and no cycle runs through it
	get slicesSeq(): boolean {
		return (
			this.undeclared === "delete" &&
			!this.props.length &&
			!this.index &&
			!!this.sequence?.tfs &&
			!this.sequence.hasAlias
		)
	}

	/** the morph it applies to data as a whole, like deleting undeclared keys */
	readonly structMorph: Morph | undefined = getPossibleMorph(this)

	compile(js: NodeCompiler): unknown {
		if (js.trav === "Transform") return this.jsTf(js)
		if (js.trav === "Apply" && this.sharesTfs) {
			js.if(`${js.ref(transformsValid)}(ctx)`, () =>
				js.return(
					`${js.ref(this)}.applySharedKeys(data, ctx${js.inPlace ? ", true" : ""})`
				)
			)
		}

		const conjunction = js.trav === "Apply" ? this.jsConjunction(js) : undefined
		if (conjunction !== undefined) return js.return(conjunction)

		for (const prop of this.propsOf(js)) js.check(prop)

		if (this.sequence) js.check(this.sequence)

		if (this.index) {
			js.const("keys", "Object.keys(data)")
				.const("isArray", "Array.isArray(data)")
				.for("i < keys.length", () =>
					this.jsEntry(js.const("k", "keys[i]"), "string")
				)
			if (this.indexSyms) {
				js.loop("for (const k of Object.getOwnPropertySymbols(data))", () =>
					this.jsEntry(js, "symbol")
				)
			}
		} else if (this.undeclared === "reject") {
			if (js.trav === "Allows" && js.jsonInput && this.countsKeys)
				this.jsKeyCount(js, () => js.return(true))
			js.forIn("data", () => this.jsEntry(js, "string"))
		}

		return js.return(true)
	}

	/** writes a direct monomorphic Apply for speed builds, avoiding megamorphic ctx._k */
	compileDirectApply(js: NodeCompiler): void {
		const props = this.propsOf(js)
		type DirectPropPlan =
			| { kind: "expr"; expr: string }
			| {
					kind: "primFail"
					prop: Prop.Node
					cond: string
					key: string
					code: string
					expected: string
					missing: string
			  }
			| {
					kind: "reqDirect"
					prop: Prop.Node
					key: string
					apply: string
					expected: string
			  }
			| {
					kind: "reqBy"
					prop: Prop.Node
					key: string
					allows: string
					apply: string
					expected: string
			  }
			| {
					kind: "opt"
					prop: Prop.Node
					key: string
					allows?: string
					cond?: string
					apply: string
			  }
			| { kind: "fallback"; prop: Prop.Node }

		const plans: DirectPropPlan[] = []
		let needsDirect = false
		for (const prop of props) {
			const expr = prop.jsExpression(js)
			if (expr === undefined) {
				plans.push({ kind: "fallback", prop })
				continue
			}
			const primFail =
				/^(.+) \|\| !runtime\.failsKey\(ctx, data, ("(?:[^"\\]|\\.)*"|[\w$]+), ("(?:[^"\\]|\\.)*"), ("(?:[^"\\]|\\.)*")(?:, ("(?:[^"\\]|\\.)*"))?\)$/.exec(
					expr
				)
			if (primFail) {
				needsDirect = true
				plans.push({
					kind: "primFail",
					prop,
					cond: primFail[1],
					key: primFail[2],
					code: primFail[3],
					expected: primFail[4],
					missing: primFail[5] ?? primFail[4]
				})
				continue
			}
			const reqDirect =
				/^!ctx\._k\(([\w$]+), data, ("(?:[^"\\]|\\.)*"|[\w$]+), ("(?:[^"\\]|\\.)*")\)$/.exec(
					expr
				)
			if (reqDirect) {
				needsDirect = true
				plans.push({
					kind: "reqDirect",
					prop,
					apply: reqDirect[1],
					key: reqDirect[2],
					expected: reqDirect[3]
				})
				continue
			}
			const reqBy =
				/^!runtime\.reqKeyBy\(ctx, ([\w$]+), ([\w$]+), data, ("(?:[^"\\]|\\.)*"|[\w$]+), ("(?:[^"\\]|\\.)*")\)$/.exec(
					expr
				)
			if (reqBy) {
				needsDirect = true
				plans.push({
					kind: "reqBy",
					prop,
					allows: reqBy[1],
					apply: reqBy[2],
					key: reqBy[3],
					expected: reqBy[4]
				})
				continue
			}
			const optBy =
				/^!runtime\.optKeyBy\(ctx, ([\w$]+), ([\w$]+), data, ("(?:[^"\\]|\\.)*"|[\w$]+)\)$/.exec(
					expr
				)
			if (optBy) {
				needsDirect = true
				plans.push({
					kind: "opt",
					prop,
					allows: optBy[1],
					apply: optBy[2],
					key: optBy[3]
				})
				continue
			}
			const opt =
				/^!runtime\.optKey\(ctx, ([\w$]+), data, ("(?:[^"\\]|\\.)*"|[\w$]+)\)$/.exec(
					expr
				)
			if (opt) {
				needsDirect = true
				plans.push({
					kind: "opt",
					prop,
					apply: opt[1],
					key: opt[2]
				})
				continue
			}
			const optCond =
				/^!\((?:"(?:[^"\\]|\\.)*"|[\w$]+) in data\) \|\| !\( *!\((.+)\) && ctx\._k\(([\w$]+), data, ("(?:[^"\\]|\\.)*"|[\w$]+)\)\)$/.exec(
					expr
				)
			if (optCond) {
				needsDirect = true
				plans.push({
					kind: "opt",
					prop,
					cond: optCond[1],
					apply: optCond[2],
					key: optCond[3]
				})
				continue
			}
			plans.push({ kind: "expr", expr })
		}

		const directUndeclared =
			!this.index &&
			!this.sequence &&
			this.undeclared === "reject" &&
			js.undeclaredFails?.(this) ===
				'runtime.failsVal(ctx, data, k, "undeclared", "removed")'
		if (directUndeclared) needsDirect = true

		if (
			!needsDirect &&
			!this.sequence &&
			!this.index &&
			this.undeclared !== "reject" &&
			plans.every(p => p.kind === "expr")
		) {
			const conj =
				plans
					.map(p => `(${(p as { kind: "expr"; expr: string }).expr})`)
					.join(" && ") || "true"
			js.return(conj)
			return
		}

		if (needsDirect) js.const("_p", "ctx._p ?? ctx.path").line("let _v")
		const emitMissing = (key: string, expected: string) =>
			js
				.line(`_p.push(${key})`)
				.if(`ctx._e(data, "required", ${expected})`, () =>
					js.line("_p.pop()").return(false)
				)
				.line("_p.pop()")
		for (const plan of plans) {
			if (plan.kind === "expr") js.if(`!(${plan.expr})`, () => js.return(false))
			else if (plan.kind === "primFail") {
				const access = `data${js.prop(plan.prop.key)}`
				js.if(`!(${plan.cond})`, () =>
					js
						.line(`_v = ${access}`)
						.line(`_p.push(${plan.key})`)
						.if(
							`_v === undefined && !(${plan.key} in data) ? ctx._e(data, "required", ${plan.missing}) : ctx._e(_v, ${plan.code}, ${plan.expected})`,
							() => js.line("_p.pop()").return(false)
						)
						.line("_p.pop()")
				)
			} else if (plan.kind === "reqDirect") {
				const access = `data${js.prop(plan.prop.key)}`
				js.line(`_v = ${access}`)
				const run = () =>
					js
						.line(`_p.push(${plan.key})`)
						.if(`!${plan.apply}(_v, ctx)`, () =>
							js.line("_p.pop()").return(false)
						)
						.line("_p.pop()")
				// a non-structure value its Allows decides enters its Apply only
				// where it fails; nested structures are entered directly so failing
				// nested objects (especially strict ones) don't run twice
				const isObjectProp =
					plan.prop.value.is("intersection") &&
					!!plan.prop.value.structure &&
					!plan.prop.value.structure.sequence
				const checksAllows =
					js.checksKeysAllowsFirst &&
					!isObjectProp &&
					isDecidedByAllows(plan.prop.value)
				if (
					checksAllows &&
					!plan.prop.value.allowsCtx &&
					rejectsUndefined(plan.prop.value)
				) {
					js.if(`!${js.traversal(plan.prop.value, "Allows")}(_v, ctx)`, () =>
						js
							.line(`_p.push(${plan.key})`)
							.if(
								`_v === undefined && !(${plan.key} in data) ? ctx._e(data, "required", ${plan.expected}) : !${plan.apply}(_v, ctx)`,
								() => js.line("_p.pop()").return(false)
							)
							.line("_p.pop()")
					)
				} else {
					js.if(`_v === undefined && !(${plan.key} in data)`, () =>
						emitMissing(plan.key, plan.expected)
					).else(() =>
						checksAllows ?
							js.if(`!${js.traversal(plan.prop.value, "Allows")}(_v, ctx)`, run)
						:	run()
					)
				}
			} else if (plan.kind === "reqBy") {
				const access = `data${js.prop(plan.prop.key)}`
				js.line(`_v = ${access}`)
				const run = () =>
					js
						.line(`_p.push(${plan.key})`)
						.if(`!${plan.apply}(_v, ctx)`, () =>
							js.line("_p.pop()").return(false)
						)
						.line("_p.pop()")
				if (!plan.prop.value.allowsCtx && rejectsUndefined(plan.prop.value)) {
					js.if(`!${plan.allows}(_v, ctx)`, () =>
						js
							.line(`_p.push(${plan.key})`)
							.if(
								`_v === undefined && !(${plan.key} in data) ? ctx._e(data, "required", ${plan.expected}) : !${plan.apply}(_v, ctx)`,
								() => js.line("_p.pop()").return(false)
							)
							.line("_p.pop()")
					)
				} else {
					js.if(`_v === undefined && !(${plan.key} in data)`, () =>
						emitMissing(plan.key, plan.expected)
					).else(() => js.if(`!${plan.allows}(_v, ctx)`, run))
				}
			} else if (plan.kind === "opt") {
				const access = `data${js.prop(plan.prop.key)}`
				const run = (valExpr: string) =>
					js
						.line(`_p.push(${plan.key})`)
						.if(`!${plan.apply}(${valExpr}, ctx)`, () =>
							js.line("_p.pop()").return(false)
						)
						.line("_p.pop()")
				if (plan.cond)
					js.if(`${plan.key} in data && !(${plan.cond})`, () => run(access))
				else {
					js.line(`_v = ${access}`)
					js.if(`_v !== undefined || ${plan.key} in data`, () =>
						plan.allows ?
							js.if(`!${plan.allows}(_v, ctx)`, () => run("_v"))
						:	run("_v")
					)
				}
			} else js.check(plan.prop)
		}

		if (this.sequence) js.check(this.sequence)

		if (this.index) {
			js.const("keys", "Object.keys(data)")
				.const("isArray", "Array.isArray(data)")
				.for("i < keys.length", () =>
					this.jsEntry(js.const("k", "keys[i]"), "string")
				)
			if (this.indexSyms) {
				js.loop("for (const k of Object.getOwnPropertySymbols(data))", () =>
					this.jsEntry(js, "symbol")
				)
			}
		} else if (directUndeclared) {
			const stringProps = this.props.filter(
				prop => typeof prop.key === "string"
			)
			js.forIn("data", () => {
				if (stringProps.length) compileDeclaredKeySwitch(js, stringProps)
				js.line("if (!Object.prototype.hasOwnProperty.call(data, k)) continue")
				return js
					.line("_p.push(k)")
					.if('ctx._e(data[k], "undeclared", "removed")', () =>
						js.line("_p.pop()").return(false)
					)
					.line("_p.pop()")
			})
		} else if (this.undeclared === "reject")
			js.forIn("data", () => this.jsEntry(js, "string"))

		js.return(true)
	}

	// not where it declares a key Object.prototype has, which `in` finds even unheld
	get countsKeys(): boolean {
		return (
			!this.index &&
			!this.sequence &&
			this.props.every(
				prop => typeof prop.key === "string" && !(prop.key in Object.prototype)
			)
		)
	}

	/** writes `onCount` for a plain object whose key count is that of the declared keys it holds */
	private jsKeyCount(js: NodeCompiler, onCount: () => NodeCompiler): void {
		const held = [
			`${this.required?.length ?? 0}`,
			...(this.optional ?? []).map(
				prop => `+(${js.serialize(prop.key)} in data)`
			)
		]
		js.if("Object.getPrototypeOf(data) === Object.prototype", () =>
			js
				.let("n", 0)
				.loop("for (const k in data)", () => js.line("n++"))
				.if(`n === ${held.join(" + ")}`, onCount)
		)
	}

	// an Apply reporting one issue checks props as Allows does
	private propsOf(js: NodeCompiler): array<Prop.Node> {
		return js.trav === "Allows" || js.reportsFirst ?
				this.allowsProps
			:	this.inOrder
	}

	/** writes its check as one condition: with nothing to loop over, it holds while each child does */
	jsConjunction(js: NodeCompiler): string | undefined {
		if (js.trav === "Transform" || this.index || this.undeclared === "reject")
			return
		const children = [
			...this.propsOf(js),
			...(this.sequence ? [this.sequence] : [])
		]
		return children.map(child => js.inv(child)).join(" && ") || "true"
	}

	/** writes its Transform */
	private jsTf(js: NodeCompiler): void {
		const transformedProps = this.inOrder.filter(
			prop => this.tfsOf(prop).length
		)
		const transformedIndex = this.index?.filter(index => index.value.tfs) ?? []
		const deletes = this.undeclared === "delete"
		const transformedChildren = transformedProps.flatMap(prop =>
			this.tfsOf(prop).map(step => step.node)
		)
		for (const index of transformedIndex) transformedChildren.push(index.value)
		if (this.sequence?.tfs) transformedChildren.push(this.sequence)
		transformedChildren.push(...this.defaultable)
		js.initTf(transformedChildren)
		// a transform of its sequence alone, copying nothing else, returns what that returns
		if (
			transformedChildren.length === 1 &&
			transformedChildren[0] === this.sequence &&
			!this.slicesSeq &&
			!this.sequence.defaultables &&
			!this.inOrder.length &&
			!deletes &&
			!js.checksErrs
		) {
			js.return(js.inv(this.sequence, { arg: "data" }))
			return
		}
		if (
			transformedChildren.length >= 2 &&
			transformedChildren.length === this.defaultable.length
		)
			this.jsCopyOnce(js)
		js.let("out", "data")
		// a lone site nothing after can fail completes its copy itself
		const once =
			transformedChildren.length === 1 &&
			transformedProps.length === 1 &&
			!js.needsCtx
		for (let i = 0; i < transformedProps.length; i++) {
			const prop = transformedProps[i]
			const { key, optional } = prop
			const keyExpr = js.serialize(key)
			const onChange = () => {
				this.jsCopy(js, { first: i === 0 }).line(
					jsSetOwnProp(js, "out", key, `transformed${i}`)
				)
				if (once) this.jsDeclaredCopy(js, [key])
			}
			js.const(`value${i}`, `data${js.prop(key)}`).tfKey(
				`transformed${i}`,
				`value${i}`,
				this.tfsOf(transformedProps[i]),
				{
					keyExpr,
					ownKey: `Object.prototype.${typeof key === "symbol" ? "hasOwnProperty" : "propertyIsEnumerable"}.call(data, ${keyExpr})`,
					...(optional ? { condition: prop.jsHoldsValue(js, "data") } : {}),
					...(deletes ? {} : { onChange })
				}
			)
		}
		if (this.slicesSeq)
			this.sequence!.jsElemTfs(js, "Array.prototype.slice.call(data)")
		else if (this.sequence?.tfs) {
			if (deletes && js.inPlace) {
				this.sequence.jsElemTfs(js, `${js.ref(copyOf)}(data)`)
				if (this.inOrder.length)
					js.if("out !== data", () => this.jsCopyProps(js, "data", "out"))
			} else {
				js.tfKey("transformedSequence", "data", [{ node: this.sequence }], {
					onChange: () =>
						this.jsCopyProps(js, "out", "transformedSequence").set(
							"out",
							"transformedSequence"
						)
				})
			}
		}
		if (transformedIndex.length) {
			js.const("isArray", "Array.isArray(data)")
			this.jsForOwnKeys(js, "data", () => {
				if (this.hasIndexedProp)
					js.if(`k in ${js.ref(this.byKey)}`, () => js.line("continue"))
				const tfKey = (steps: TransformStep[]) =>
					js.const("value", "data[k]").tfKey("transformed", "value", steps, {
						keyExpr: "k",
						pathKeyExpr: jsArrayPathKey(js),
						onChange: () =>
							this.jsCopy(js).line(
								`${js.ref(setOwnValue)}(out, k, transformed)`
							)
					})
				if (transformedIndex.length === 1) {
					return js.if(
						js.inv(transformedIndex[0].signature, {
							arg: "k",
							kind: "Allows"
						}),
						() => tfKey([{ node: transformedIndex[0].value }])
					)
				}
				return tfKey(
					transformedIndex.map(index => ({
						node: index.value,
						signature: index.signature
					}))
				)
			})
		}
		js.retIfFailed()
		if (deletes) {
			return this.jsDeleteTransform(
				js,
				transformedProps,
				this.sequence?.tfs || transformedIndex.length !== 0
			)
		}
		this.jsDefaults(js, {
			first: transformedChildren.length === this.defaultable.length
		})
		if (!once) this.jsDeclaredCopy(js)
		js.return("out")
	}

	/** writes the copy of a plain object missing every default, its only changes, once */
	private jsCopyOnce(js: NodeCompiler): NodeCompiler {
		if (this.hasMorph || this.undeclared === "delete" || js.inPlace) return js
		const keys = this.defaultable.map(prop => prop.key)
		return js.if(
			`${keys.map(k => `!(${js.serialize(k)} in data) && `).join("")}${this.jsShapeCheck(js)}Object.getPrototypeOf(data) === Object.prototype`,
			() => {
				js.const("out", "{ ...data }")
				for (const prop of this.defaultable)
					compileDefault(js, prop, "out", true)
				return this.jsDeclaredCopy(js, keys).return("out")
			}
		)
	}

	/** writes the defaults of its missing keys */
	private jsDefaults(js: NodeCompiler, options?: CopyOptions): NodeCompiler {
		// a default can fail, but where none is written, the check before stands
		if (!this.defaultable.length && !this.sequence?.defaultables) return js
		let first = options?.first === true
		for (const node of this.defaultable) {
			js.if(`!(${node.jsHoldsValue(js, "data")})`, () =>
				compileDefault(
					this.jsCopy(js, { first }),
					node,
					"out",
					!node.defaultsUndefined
				)
			)
			first = false
		}
		this.jsSequenceDefaults(js)
		return js.retIfFailed()
	}

	/** writes `out`, which a transform writes into: data at the first site and where it writes in place */
	private jsCopy(js: NodeCompiler, options?: CopyOptions): NodeCompiler {
		if (this.writesInto(js)) return js
		const copy = () =>
			this.sequence ?
				this.jsCopyProps(
					js.set("out", `${js.ref(copyOf)}(data)`),
					"data",
					"out"
				)
			:	js.set(
					"out",
					`${this.jsShapeCheck(js)}Object.getPrototypeOf(data) === Object.prototype ? { ...data } : ${js.ref(copyOf)}(data)`
				)
		return options?.first ? copy() : js.if("out === data", copy)
	}

	/** writes the check of data's shape, reading a required key first; copyOf handles data without it */
	jsShapeCheck(js: NodeCompiler): string {
		return this.required ?
				`${js.serialize(this.required[0].key)} in data && `
			:	""
	}

	/** writes the copy of data's declared keys, those in `written` aside */
	jsDeclaredCopy(js: NodeCompiler, written?: Key[]): NodeCompiler {
		if (this.sequence || this.writesInto(js)) return js
		const copyKeys = () => {
			const ownKeys: string[] = []
			for (const prop of this.inOrder) {
				if (written?.includes(prop.key) || prop.key in Object.prototype)
					continue
				ownKeys.push(js.serialize(prop.key))
			}
			if (ownKeys.length)
				js.line(`${js.ref(keepOwn)}(out, data, ${ownKeys.join(", ")})`)
			// out inherits these, so only an own one is missing
			for (const prop of this.protoProps) {
				js.if(
					`!Object.prototype.hasOwnProperty.call(out, ${js.serialize(prop.key)}) && Object.prototype.hasOwnProperty.call(data, ${js.serialize(prop.key)})`,
					() =>
						js.line(
							jsSetOwnProp(js, "out", prop.key, `data${js.prop(prop.key)}`)
						)
				)
			}
			return js
		}
		return written === undefined ? js.if("out !== data", copyKeys) : copyKeys()
	}

	/** writes the copy of data's props: an array's copy has only its enumerable props */
	private jsCopyProps(
		js: NodeCompiler,
		from: string,
		to: string
	): NodeCompiler {
		for (const prop of this.inOrder) {
			js.if(
				`Object.prototype.hasOwnProperty.call(${from}, ${js.serialize(prop.key)})`,
				() =>
					js.line(jsSetOwnProp(js, to, prop.key, `${from}${js.prop(prop.key)}`))
			)
		}
		return js
	}

	/** writes the defaults of a sequence's missing elements */
	private jsSequenceDefaults(js: NodeCompiler): void {
		const sequence = this.sequence
		if (!sequence?.defaultables) return
		const defaultables = sequence.defaultables
		const writeDefault = (i: number) => {
			const [node, defaultValue] = defaultables[i]
			const morph = sequence.defMorphs[i]
			return typeof defaultValue !== "function" && !node.tfs ?
					js.line(
						`out[${sequence.preLen + i}] = ${serializeDefault(js, defaultValue)}`
					)
				:	compileDefaultMorph(
						js,
						sequence,
						`${js.ref(morph)}(out${morph.length === 2 ? ", ctx" : ""})`,
						"out"
					)
		}
		// an undefined element is replaced too, so each is checked on its own
		if (sequence.defaultsUndefined) {
			for (let i = 0; i < defaultables.length; i++) {
				js.if(
					`!(${sequence.jsHoldsElement(true, sequence.preLen + i)})`,
					() => {
						this.jsCopy(js)
						return writeDefault(i)
					}
				)
			}
			return
		}
		js.if(`data.length < ${sequence.preLen + sequence.defLen}`, () => {
			this.jsCopy(js)
			for (let i = 0; i < defaultables.length; i++)
				js.if(`data.length <= ${sequence.preLen + i}`, () => writeDefault(i))
			return js
		})
	}

	/** writes the deletion of undeclared keys from a copy of data, after its transforms and defaults */
	private jsDeleteFromCopy(
		js: NodeCompiler,
		transformedProps: Prop.Node[]
	): NodeCompiler {
		for (let i = 0; i < transformedProps.length; i++) {
			const prop = transformedProps[i]
			const changed = js.cmpTfd(
				this.tfsOf(prop),
				`transformed${i}`,
				"!==",
				`value${i}`
			)
			js.if(changed, () =>
				this.jsCopy(js).line(
					jsSetOwnProp(js, "out", prop.key, `transformed${i}`)
				)
			)
		}
		this.jsDefaults(js)
		const deletes = () =>
			this.jsForOwnKeys(
				js,
				"data",
				() =>
					js.if(
						`!(k in ${js.ref(this.byKey)}) && !(${this._jsDeclaresKey(js)})`,
						() => this.jsCopy(js).line("delete out[k]")
					),
				"dataKeys",
				"dataSymbols",
				true
			)
		if (this.sequence) js.if("!indexed", deletes)
		else deletes()
		this.jsDeclaredCopy(js)
		return js.return("out")
	}

	/** writes the deletion of undeclared keys: from a copy where data has them, else into a literal of the declared ones */
	private jsDeleteTransform(
		js: NodeCompiler,
		transformedProps: Prop.Node[],
		outMayBeCopied: boolean
	): void {
		const deleteFromCopy = (js: NodeCompiler) =>
			this.jsDeleteFromCopy(js, transformedProps)
		if (this.sequence) {
			// only an array with non-index keys is scanned for undeclared ones
			js.const(
				"indexed",
				`${this.slicesSeq ? "out !== data || " : ""}${js.ref(holdsOnlyIndices)}(data)`
			)
			const unchanged = ["indexed"]
			if (outMayBeCopied) unchanged.push("out === data")
			for (let i = 0; i < transformedProps.length; i++) {
				unchanged.push(
					js.cmpTfd(
						this.tfsOf(transformedProps[i]),
						`transformed${i}`,
						"===",
						`value${i}`
					)
				)
			}
			for (const node of this.defaultable)
				unchanged.push(node.jsHoldsValue(js, "data"))
			const sequence = this.sequence
			if (sequence.defaultsUndefined) {
				// an undefined element is replaced too, so each is checked on its own
				for (let i = 0; i < sequence.defLen; i++) {
					unchanged.push(
						`(${sequence.jsHoldsElement(true, sequence.preLen + i)})`
					)
				}
			} else if (sequence.defaultables)
				unchanged.push(`data.length >= ${sequence.preLen + sequence.defLen}`)
			js.if(unchanged.join(" && "), () => js.return("data"))
			deleteFromCopy(js)
			return
		}
		// out is data unless an index signature's value changed, when it's a
		// spread of data, which skips a declared key data holds as a
		// non-enumerable own prop. Nothing has written a declared key to it
		const unchanged = outMayBeCopied ? "data" : "out"
		const outputOf = (prop: Prop.Node) => {
			const i = transformedProps.indexOf(prop)
			return i === -1 ? `${unchanged}${js.prop(prop.key)}` : `transformed${i}`
		}
		const [literal, added] = this.resultLayout
		const literalOf = (
			props: array<Prop.Node>,
			valueOf: (prop: Prop.Node) => string
		) =>
			`{ ${props
				.map(
					prop =>
						`${
							typeof prop.key === "symbol" ? `[${js.ref(prop.key)}]`
							: prop.key === "__proto__" ? '["__proto__"]'
							: prop.serializedKey
						}: ${valueOf(prop)}`
				)
				.join(", ")} }`
		// a literal's __proto__ is its prototype, which null would make null
		if (js.copiesValues || this.declaresKey("__proto__"))
			js.const("result", literalOf(literal, outputOf))
		else {
			// a key with a plain default is written whether data holds it or not,
			// so where it follows the literal's keys it has a slot there too:
			// added after, it's the key each result grows a store to hold
			const slots = [...literal]
			for (const prop of added) {
				if (!hasPlainDefault(prop)) break
				slots.push(prop)
			}
			js.const(
				"result",
				literalOf(slots, () => "null")
			)
			for (const prop of literal)
				js.line(jsSetOwnProp(js, "result", prop.key, outputOf(prop), true))
		}
		const copies =
			this.declaresKey("__proto__") ?
				`Object.getPrototypeOf(data) !== Object.prototype || Object.prototype.hasOwnProperty.call(data, "__proto__")`
			:	"Object.getPrototypeOf(data) !== Object.prototype"
		// checked after the literal's reads
		js.if(copies, () =>
			!this.defaultable.length && !this.protoProps.length && !this.index ?
				js.return(
					`${js.ref(copyDeclared)}(data, [${this.inOrder.map(prop => js.serialize(prop.key)).join(", ")}]${
						transformedProps.length ?
							`, [${transformedProps.map((prop, i) => `${js.serialize(prop.key)}, value${i}, transformed${i}`).join(", ")}]`
						:	""
					})`
				)
			:	js.outline(
					`${js.nameOf(this.id)}Copy`,
					[
						"out",
						...transformedProps.flatMap((_, i) => [
							`value${i}`,
							`transformed${i}`
						])
					],
					deleteFromCopy
				)
		)
		for (const prop of added) {
			const store = () =>
				js.line(jsSetOwnProp(js, "result", prop.key, outputOf(prop), true))
			if (prop.is("required")) store()
			else {
				js.if(prop.jsHoldsValue(js, "data"), store)
				if (prop.hasDef())
					js.else(() => compileDefault(js, prop, "result", true))
			}
		}
		for (const prop of this.protoProps) {
			if (transformedProps.includes(prop)) continue
			js.if(
				`!Object.prototype.hasOwnProperty.call(data, ${js.serialize(prop.key)})`,
				() => js.line(`delete result${js.prop(prop.key)}`)
			)
		}
		if (this.index) {
			this.jsForOwnKeys(
				js,
				"out",
				() =>
					js.if(
						`!(k in ${js.ref(this.byKey)}) && (${this._jsDeclaresKey(js)})`,
						() => js.line(`${js.ref(setOwnValue)}(result, k, out[k])`)
					),
				"outKeys",
				"outSymbols"
			)
		}
		js.retIfFailed().return("result")
	}

	// without a set engine, any signature may match a symbol key
	private get indexSyms(): boolean {
		return !!this.index?.some(
			node => !$ark.sets || !node.signature.extends($ark.kw.string)
		)
	}

	/** writes a loop of `k` over the own keys of `object` */
	private jsForOwnKeys(
		js: NodeCompiler,
		object: string,
		body: () => NodeCompiler,
		keys = "keys",
		symbols = "symbols",
		withSymbols = this.indexSyms
	): NodeCompiler {
		js.const(keys, `Object.keys(${object})`)
		if (withSymbols) {
			js.const(symbols, `Object.getOwnPropertySymbols(${object})`).if(
				`${symbols}.length`,
				() => js.line(`${keys}.push(...${symbols})`)
			)
		}
		return js.for(`i < ${keys}.length`, () => {
			js.const("k", `${keys}[i]`)
			return body()
		})
	}

	/** writes the check of one of data's entries */
	protected jsEntry(
		js: NodeCompiler,
		keyDomain: "string" | "symbol"
	): NodeCompiler {
		if (this.index) {
			for (const node of this.index) {
				js.if(js.allows(node.signature, "k"), () =>
					js.travKey(
						keyDomain === "string" ? jsArrayPathKey(js) : "k",
						"data[k]",
						node.value
					)
				)
			}
		}

		if (this.undeclared === "reject" && keyDomain === "string") {
			// for...in also reaches inherited keys, which aren't undeclared
			const isOwn = "Object.prototype.hasOwnProperty.call(data, k)"
			const skipsInherited = !this.index && !this.sequence
			if (skipsInherited) js.line(`if (!${isOwn}) continue`)
			const props = this.props.filter(prop => typeof prop.key === keyDomain)
			if (props.length) compileDeclaredKeySwitch(js, props)
			const reject = () =>
				js.trav === "Allows" ?
					js.return(false)
				:	js.if(js.undeclaredFails?.(this) ?? js.error(this, "k"), () =>
						js.return(false)
					)
			const declaresKey = this._jsDeclaresKey(js)
			const conditions = declaresKey === "false" ? [] : [`!(${declaresKey})`]
			if (!this.index && !skipsInherited) conditions.push(isOwn)
			if (conditions.length) js.if(conditions.join(" && "), reject)
			else reject()
		}

		return js
	}
}

const applyStructure = (
	structure: StructureNode,
	data: object,
	ctx: InternalTraversal,
	transformsKeys = true,
	// whether code compiled to write in place called it
	inPlace = false
): boolean => {
	const errN = ctx.errN
	const props = structure.inOrder
	for (let i = 0; i < props.length; i++) {
		const prop = props[i]
		// a prop's Apply would transform before an index signature checks it
		if (transformsKeys) prop.tApply(data as never, ctx)
		else if (prop.key in data) {
			ctx.path.push(prop.key)
			applyValue(
				inPlace ? inPlaceShapeOf(prop.value) : prop.value,
				data[prop.key as never],
				ctx,
				false
			)
			ctx.path.pop()
		} else if (prop.is("required")) {
			ctx.path.push(prop.key)
			ctx.nodeError(prop.errorCtx, data)
			ctx.path.pop()
		}

		if (ctx.failFast && ctx.errN > errN) return false
	}

	if (structure.sequence) {
		structure.sequence.tApply(data as never, ctx)
		if (ctx.failFast && ctx.errN > errN) return false
	}

	if (structure.index || structure.undeclared === "reject") {
		const keys = structure.index ? ownKeysOf(data) : Object.keys(data)
		const isArray = Array.isArray(data)

		for (let i = 0; i < keys.length; i++) {
			const k = keys[i]

			if (structure.index) {
				const pathKey = isArray ? arrayPathKeyOf(k) : k
				for (const node of structure.index) {
					if (node.allowsKey(k, ctx)) {
						ctx.path.push(pathKey)
						applyValue(
							inPlace ? inPlaceShapeOf(node.value) : node.value,
							data[k as never],
							ctx,
							transformsKeys
						)
						ctx.path.pop()
						if (ctx.failFast && ctx.errN > errN) return false
					}
				}
			}

			if (
				structure.undeclared === "reject" &&
				typeof k === "string" &&
				!structure.declaresKey(k)
			) {
				errorFromContext(ctx, {
					code: "undeclared",
					relativePath: [k],
					data: data[k as never],
					meta: structure.meta
				})

				if (ctx.failFast) return false
			}
		}
	}

	return true
}

// a structure's props of the other kind as this one, all of them or those at
// keys. A prop changing kind would move to its kind's canonical place
const withKind = (
	structure: StructureNode,
	to: Prop.Kind,
	keys: KeyOrKeyNode[]
): StructureNode => {
	const from = to === "required" ? "optional" : "required"
	const convert = (prop: Prop.Node): Prop.Node =>
		prop.is("optional") ?
			structure.$.node("required", { key: prop.key, value: prop.requiredValue })
		:	structure.$.node("optional", prop.inner)
	const { required: _, optional: __, ...inner } = structure.inner
	const next: dict = {}
	if (keys.length) {
		structure.assertHasKeys(keys)
		const moved: Prop.Node[] = []
		const kept: Prop.Node[] = []
		for (const prop of structure[from] ?? []) {
			;(keys.some(k => typeOrTermExtends(prop.key, k)) ? moved : kept).push(
				prop
			)
		}
		if (!moved.length) return structure
		if (kept.length) next[from] = kept
		next[to] = [...(structure[to] ?? []), ...moved.map(convert)]
	} else {
		if (inner.sequence) {
			next.sequence =
				to === "required" ?
					inner.sequence.require()
				:	inner.sequence.optionalize()
		}
		next[to] = structure.props.map(prop =>
			prop.is(from) ? convert(prop) : prop
		)
	}
	return structure.$.node("structure", {
		...inner,
		...next,
		order: structure.keyOrder
	})
}

// `k` as its path names it, where a loop over data's keys has declared isArray
const jsArrayPathKey = (js: NodeCompiler): string =>
	`(isArray ? ${js.ref(arrayPathKeyOf)}(k) : k)`

const defaultableMorphsCache = new WeakCache<Morph>()

type PartiallyInitializedStructure = attachmentsOf<Structure.Declaration> &
	Pick<Structure.Node, "defaultable" | "declaresKey" | "inOrder">

const constructStructuralMorphCacheKey = (
	node: PartiallyInitializedStructure
): string => {
	let cacheKey = ""

	// nameOf names each morph uniquely without registering, which would keep it alive
	for (let i = 0; i < node.defaultable.length; i++)
		cacheKey += `${nameOf(node.defaultable[i].defMorph)} `

	if (node.sequence?.defMorphs.length)
		cacheKey += `${nameOf(node.sequence.defMorphs)} `

	if (node.undeclared === "delete") {
		cacheKey += "delete !("
		// in the order its result lists them
		for (const n of node.inOrder) cacheKey += n.serializedKey + " | "
		if (node.index)
			for (const index of node.index) cacheKey += index.signature.id + " | "
		if (node.sequence) {
			if (node.sequence.maxLength === null)
				cacheKey += $ark.kw.nonNegativeIntegerString.id
			else {
				for (let i = 0; i < node.sequence.tuple.length; i++)
					cacheKey += i + " | "
			}
		}
		cacheKey += ")"
	}

	return cacheKey
}

// a node compiled to write in place keeps the transform that copies as its
// own, which is what a method reading the node would call
const writingInPlace = (node: BaseNode): BaseNode =>
	node.c.transformInPlace ?
		// defined, since a frozen node's own can't be assigned over
		Object.create(node, { tTransform: { value: node.c.transformInPlace } })
	:	node

const getPossibleMorph = (
	node: PartiallyInitializedStructure
): Morph | undefined => {
	const cacheKey = constructStructuralMorphCacheKey(node)
	if (!cacheKey) return undefined

	const cached = defaultableMorphsCache.get(cacheKey)
	if (cached) return cached

	const $arkStructuralMorph: Morph<any> = (data, ctx) =>
		(node as Structure.Node).applyStructMorph(data, data, ctx)

	return defaultableMorphsCache.set(cacheKey, $arkStructuralMorph)
}

// assigning "__proto__" or an inherited accessor/read-only property invokes
// prototype setters or throws instead of defining an own key
const jsSetOwnProp = (
	js: NodeCompiler,
	target: string,
	key: Key,
	value: string,
	isPlain = false
): string =>
	key === "__proto__" ?
		`Object.defineProperty(${target}, "__proto__", { value: ${value}, writable: true, enumerable: true, configurable: true })`
	: key in Object.prototype ?
		`${js.ref(setOwnValue)}(${target}, ${js.serialize(key)}, ${value})`
	: isPlain ? `${target}${js.prop(key)} = ${value}`
	: `Object.getPrototypeOf(${target}) === Object.prototype ? (${target}${js.prop(key)} = ${value}) : ${js.ref(setOwnValue)}(${target}, ${js.serialize(key)}, ${value})`

export const compileDefault = (
	js: NodeCompiler,
	node: Optional.Node.withDefault,
	out: string,
	isPlain = false
): NodeCompiler => {
	if (hasPlainDefault(node)) {
		return js.line(
			jsSetOwnProp(
				js,
				out,
				node.key,
				serializeDefault(js, node.default),
				isPlain
			)
		)
	}
	return compileDefaultMorph(
		js,
		node,
		`${js.ref(node.defMorph)}(${out}${node.defMorph.length === 2 ? ", ctx" : ""})`,
		out
	)
}

// one compileDefault writes as a value, calling nothing
const hasPlainDefault = (node: Prop.Node): boolean =>
	node.hasDef() && typeof node.default !== "function" && !node.value.tfs

// -0 would serialize as 0
const serializeDefault = (js: NodeCompiler, value: unknown): string =>
	Object.is(value, -0) ? "-0" : js.serialize(value)

const canFailTransforming = (node: BaseNode): boolean =>
	node.hasMorph || node.tfCtx

// only a default on a node that hasMorph can return TransformErrors
const compileDefaultMorph = (
	js: NodeCompiler,
	node: BaseNode,
	call: string,
	out: string
): NodeCompiler =>
	node.hasMorph ?
		js
			.const("defaulted", call)
			.if(`defaulted !== ${out}`, () => js.addMorphErrs("defaulted"))
	:	js.line(call)

// whether a node's basis structurally rejects undefined without running allows()
const rejectsUndefined = (node: BaseRoot): boolean =>
	node.is("intersection") ? node.basis !== null
	: node.is("union") ? node.branches.every(rejectsUndefined)
	: node.isBasis() && !(node.is("unit") && node.unit === undefined)

const compileDeclaredKeySwitch = (
	js: NodeCompiler,
	props: Prop.Node[]
): NodeCompiler =>
	js.block("switch (k)", () =>
		js.line(
			`${props.map(prop => `case ${js.serialize(prop.key)}:`).join(" ")} continue`
		)
	)

const orderProps = (
	props: array<Prop.Node>,
	order: readonly Key[]
): Prop.Node[] => {
	const ordered: Prop.Node[] = []
	for (const k of order) {
		const prop = props.find(prop => prop.key === k)
		if (prop && !ordered.includes(prop)) ordered.push(prop)
	}
	if (ordered.length < props.length)
		for (const prop of props) if (!ordered.includes(prop)) ordered.push(prop)
	return ordered
}

// an order listing the props as they're sorted is dropped
export const normalizeOrder = (inner: mutable<Structure.Inner>): void => {
	const required = inner.required ?? []
	const optional = inner.optional ?? []
	if (
		inner.order?.length === required.length + optional.length &&
		inner.order.every(
			(k, i) =>
				k ===
				(i < required.length ? required[i] : optional[i - required.length]).key
		)
	)
		delete inner.order
}

export const ownKeysOf = (data: object): Key[] => {
	const keys: Key[] = Object.keys(data)
	const symbols = Object.getOwnPropertySymbols(data)
	if (symbols.length) keys.push(...symbols)
	return keys
}

export type PropFlatMapper = (entry: Prop.Node) => listable<MappedPropInner>

export type MappedPropInner = BaseMappedPropInner | OptionalMappedPropInner

// this assumes the props on Required.Inner are a subset of those on Optional.Inner
export interface BaseMappedPropInner extends Required.Inner {
	kind?: "required" | "optional"
}

export interface OptionalMappedPropInner extends Optional.Inner {
	kind: "optional"
}

export const Structure = {
	impl: implementation,
	Node: StructureNode
}

const indexerToKey = (indexable: GettableKeyOrNode): KeyOrKeyNode => {
	if (hasArkKind(indexable, "root") && indexable.is("unit"))
		indexable = indexable.unit as Key
	if (typeof indexable === "number") indexable = `${indexable}`
	return indexable
}

export const writeNumberIndexMessage = (
	indexExpression: string,
	sequenceExpression: string
): string =>
	`${indexExpression} is not allowed as an array index on ${sequenceExpression}. Use the 'nonNegativeIntegerString' keyword instead.`

export type NormalizedIndex = {
	index?: Index.Node
	required?: Required.Node[]
	optional?: Optional.Node[]
}

/** extract enumerable named props from an index signature */
export const normalizeIndex = (
	signature: BaseRoot,
	value: BaseRoot,
	$: BaseScope
): NormalizedIndex => {
	const [enumerableBranches, nonEnumerableBranches] = spliterate(
		signature.branches,
		k => k.is("unit")
	)

	for (const n of enumerableBranches) {
		if (typeof n.unit !== "string" && typeof n.unit !== "symbol")
			throwParseError(writeInvalidPropertyKeyMessage(signature.expression))
	}

	if (
		nonEnumerableBranches.length &&
		(signature.hasMorph ||
			(!signature.equals($ark.kw.string) &&
				!signature.equals($ark.kw.symbol) &&
				!signature.equals($ark.kw.key) &&
				!signature.extends($ark.kw.key)))
	)
		throwParseError(writeInvalidPropertyKeyMessage(signature.expression))

	if (!enumerableBranches.length) {
		return {
			index: $.node("index", { signature: signature as Index.KeyNode, value })
		}
	}

	const normalized: NormalizedIndex = {}

	for (const n of enumerableBranches) {
		// since required can be reduced to optional if it has a default or
		// optional meta on its value, we have to assign it depending on the
		// compiled kind
		const prop = $.node("required", { key: n.unit as Key, value })
		normalized[prop.kind] = append(normalized[prop.kind], prop as never)
	}

	if (nonEnumerableBranches.length) {
		normalized.index = $.node("index", {
			signature: $.node("union", {
				branches: nonEnumerableBranches
			}) as Index.KeyNode,
			value
		})
	}

	return normalized
}

export const typeKeyToString = (k: KeyOrKeyNode): string =>
	hasArkKind(k, "root") ? k.expression : printable(k)

export const writeInvalidKeysMessage = <
	o extends string,
	keys extends array<KeyOrKeyNode>
>(
	o: o,
	keys: keys
): string =>
	`Key${keys.length === 1 ? "" : "s"} ${keys.map(typeKeyToString).join(", ")} ${keys.length === 1 ? "does" : "do"} not exist on ${o}`

export const writeDuplicateKeyMessage = <key extends Key>(
	key: key
): writeDuplicateKeyMessage<key> => `Duplicate key ${printable(key) as never}`

export type writeDuplicateKeyMessage<key extends Key> =
	`Duplicate key ${describe<key>}`
