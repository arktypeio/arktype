import {
	append,
	conflatenate,
	printable,
	throwInternalError,
	throwParseError,
	type array,
	type mutable,
	type satisfy
} from "@ark/util"
import { BaseConstraint } from "../constraint.ts"

import {
	flatRefsAt,
	ioOf,
	uniqueFlatRefs,
	type BaseNode,
	type KeyOrKeyNode
} from "../node.ts"
import type { ExactLengthNode } from "../refinements/exactLength.ts"
import type { MaxLengthNode } from "../refinements/maxLength.ts"
import type { MinLengthNode } from "../refinements/minLength.ts"
import type { Morph } from "../roots/morph.ts"
import type { BaseRoot } from "../roots/root.ts"
import {
	isDecidedByAllows,
	isRefinedBasis,
	isRefinedPattern,
	isSingleReadCond,
	type NodeCompiler
} from "../shared/compile.ts"
import type { declareNode } from "../shared/declare.ts"
import {
	defaultValueSerializer,
	implementNode,
	type RootKind,
	type nodeImplementationOf
} from "../shared/implement.ts"
import { $ark } from "../shared/registry.ts"
import { missingSetEngineMessage } from "../shared/sets.ts"
import { copyOf } from "../shared/transform.ts"
import {
	applyValue,
	computeDefaultValueMorph,
	rejects,
	transform,
	travKey,
	type AliasDepth,
	type InternalTraversal
} from "../shared/traversal.ts"
import { elided } from "../shared/utils.ts"
import {
	assertDefaultValueAssignability,
	withoutUndefined
} from "./optional.ts"

export declare namespace Sequence {
	export type DefaultableElement = [node: BaseRoot, defaultValue: unknown]

	export interface Inner {
		// a list of fixed position elements starting at index 0
		readonly prefix?: array<BaseRoot>
		// a list of optional elements with default values following prefix
		readonly defaultables?: array<DefaultableElement>
		// a list of optional elements without default values following defaultables
		readonly optionals?: array<BaseRoot>
		// the variadic element (only checked if all optional elements are present)
		readonly variadic?: BaseRoot
		readonly minVariadicLength?: number
		// a list of fixed position elements, the last being the last element of the array
		readonly postfix?: array<BaseRoot>
	}

	export interface Declaration extends declareNode<{
		kind: "sequence"
		inner: Inner
		prerequisite: array
		reducibleTo: "sequence"
		childKind: RootKind
	}> {}

	export type Node = SequenceNode
}

const implementation: nodeImplementationOf<Sequence.Declaration> =
	implementNode<Sequence.Declaration>({
		kind: "sequence",
		ownErr: false,
		bareKey: "variadic",
		keys: {
			prefix: {
				child: true,
				structural: true,
				reduceIo: (ioKind, inner, prefix) => {
					// before defaultables, which reduce first and are required on output
					inner.prefix = [
						...prefix!.map(node => ioOf(node, ioKind)),
						...(inner.prefix ?? [])
					]
				}
			},
			optionals: {
				child: true,
				structural: true,
				reduceIo: (ioKind, inner, optionals) => {
					// after defaultables, which reduce first and are optional on input
					inner.optionals = append(
						inner.optionals,
						optionals!.map(node => ioOf(node, ioKind))
					)
				}
			},
			defaultables: {
				child: defaultables => defaultables.map(element => element[0]),
				structural: true,
				serialize: defaults =>
					defaults.map(element => [
						element[0].bareJson,
						defaultValueSerializer(element[1])
					]),
				reduceIo: (ioKind, inner, defaultables, node) => {
					if (ioKind === "in") {
						inner.optionals = defaultables!.map(d => d[0]._in)
						return
					}

					// a default replaces undefined where it's allowed, so it's not output
					inner.prefix = defaultables!.map(
						d => (node as SequenceNode).requiredOf(d[0])._out
					)
					return
				}
			},
			variadic: {
				child: true,
				structural: true
			},
			minVariadicLength: {},
			postfix: {
				child: true,
				structural: true
			}
		},
		defaults: {
			description: node => {
				if (node.isVariadicOnly) return `${elided(node.variadic!.nestedExpr)}[]`
				const innerDescription = node.tuple
					.map(element =>
						element.kind === "defaultables" ?
							`${elided(element.node.nestedExpr)} = ${printable(element.default, { ownDataOnly: true })}`
						: element.kind === "optionals" ?
							`${elided(element.node.nestedExpr)}?`
						: element.kind === "variadic" ?
							`...${elided(element.node.nestedExpr)}[]`
						:	elided(element.node.expression)
					)
					.join(", ")
				return `[${innerDescription}]`
			}
		}
	})

export class SequenceNode extends BaseConstraint<Sequence.Declaration> {
	constructor(...args: ConstructorParameters<typeof BaseConstraint>) {
		super(...args)
		this.costly = true
		// a configured writer runs as its node is created
		if (
			this.$.cfg.sequence.description !==
			$ark.defaultConfig.sequence.description
		)
			void this.description
		if (this.inner.postfix) {
			if (!this.inner.variadic) throwParseError(postfixWithoutVariadicMessage)
			if (this.inner.optionals || this.inner.defaultables)
				throwParseError(postfixAfterOptionalOrDefaultableMessage)
		}
		if (this.inner.minVariadicLength && !this.inner.variadic) {
			throwParseError(
				"minVariadicLength may not be specified without a variadic element"
			)
		}
		// a set engine adds the length bounds a tuple implies to its intersection,
		// and the undefined its elements allow without exactOptionalPropertyTypes
		if (
			!$ark.sets &&
			(!this.inner.variadic ||
				this.inner.prefix ||
				this.inner.postfix ||
				this.inner.minVariadicLength ||
				(this.isLoose && (this.inner.optionals || this.inner.defaultables)))
		)
			throwParseError(missingSetEngineMessage)
		if (this.inner.defaultables) {
			// a default of undefined would replace undefined with itself
			for (const [node, value] of this.inner.defaultables) {
				assertDefaultValueAssignability(
					this.requiredOf(node),
					value,
					null,
					this
				)
			}
		}
		// a function default can fail as it's applied, like a morph
		this.hasMorph ||= !!this.defaultables?.some(
			([, defaultValue]) => typeof defaultValue === "function"
		)
		this.ctxMorph ||= this.defMorphs.some(morph => morph.length === 2)
	}

	get implied(): BaseRoot {
		return $ark.kw.Array.internal
	}

	tuple: SequenceTuple = sequenceInnerToTuple(this.inner)

	/** how many prefix elements it has */
	preLen: number = this.prefix?.length ?? 0
	/** how many defaultable elements it has */
	defLen: number = this.defaultables?.length ?? 0
	/** how many postfix elements it has */
	postLen: number = this.postfix?.length ?? 0
	/** its defaultable and optional elements, in order */
	maybes: BaseRoot[] = []
	/** its elements before its variadic element, with their kinds */
	leading: array<PrevariadicSequenceElement> = this.tuple.filter(
		(el): el is PrevariadicSequenceElement => {
			if (el.kind === "defaultables" || el.kind === "optionals") {
				this.maybes.push(el.node)
				return true
			}

			return el.kind === "prefix"
		}
	)

	/** its variadic element, if any, then its postfix elements */
	trail: array<BaseRoot> = conflatenate(
		this.variadic && [this.variadic],
		this.postfix
	)

	protected override initFlat(): void {
		this.c.flatRefs = uniqueFlatRefs([
			...this.leading.flatMap((element, i) => flatRefsAt(`${i}`, element.node)),
			...this.trail.flatMap(element =>
				// a postfix index can't be directly represented as a type
				// key, so we just use the same matcher for variadic
				flatRefsAt($ark.kw.nonNegativeIntegerString.internal, element)
			)
		])
		this.c.flatMorphs = []
	}

	isVariadicOnly: boolean = this.leading.length + this.postLen === 0
	minVariadicLength: number = this.inner.minVariadicLength ?? 0
	minLength: number = this.preLen + this.minVariadicLength + this.postLen
	/** the minLength node its length implies, if any */
	minNode: MinLengthNode | null =
		this.minLength === 0 ?
			null
			// cast is safe here as the only time this would not be a
			// MinLengthNode would be when minLength is 0
		:	(this.$.node("minLength", { rule: this.minLength }) as never)
	maxLength: number | null = this.variadic ? null : this.tuple.length
	/** the maxLength or exactLength node its length implies, if any */
	maxNode: MaxLengthNode | ExactLengthNode | null =
		this.maxLength === null ?
			null
		:	this.$.node("maxLength", { rule: this.maxLength })
	impliedBy: array<MaxLengthNode | MinLengthNode | ExactLengthNode> =
		this.minNode ?
			this.maxNode ?
				[this.minNode, this.maxNode]
			:	[this.minNode]
		: this.maxNode ? [this.maxNode]
		: []

	/** whether its optional and defaultable elements allow undefined, without exactOptionalPropertyTypes */
	get isLoose(): boolean {
		return this.$.cfg.exactOptionalPropertyTypes === false
	}

	/** whether its defaults replace undefined too, as they do without exactOptionalPropertyTypes */
	get defaultsUndefined(): boolean {
		return this.isLoose && this.defLen !== 0
	}

	/**
	 * an optional or defaultable element where it's required, which without
	 * exactOptionalPropertyTypes drops the undefined it allowed, as TS's `-?`
	 * does
	 */
	requiredOf(element: BaseRoot): BaseRoot {
		return this.isLoose ? withoutUndefined(element) : element
	}

	/** whether data has a value at `index`, a defaultable element's index, which its default leaves alone */
	holdsElement(data: array, index: number): boolean {
		return (
			index < data.length &&
			!(this.defaultsUndefined && data[index] === undefined)
		)
	}

	/** writes whether data has a value at `index`, which its default leaves alone if it's `defaultable` */
	jsHoldsElement(defaultable: boolean, index: string | number): string {
		return defaultable && this.defaultsUndefined ?
				`${index} < data.length && data[${index}] !== undefined`
			:	`${index} < data.length`
	}

	/** the morphs writing its elements' defaults */
	defMorphs: Morph[] =
		this.defaultables?.map(([node, defaultValue], i) =>
			computeDefaultValueMorph(
				this.preLen + i,
				this.requiredOf(node),
				defaultValue
			)
		) ?? []

	optionalize(): SequenceNode {
		const { prefix, defaultables, ...inner } = this.inner
		// without a prefix, every element is already optional. bailing here
		// preserves defaultables, which would otherwise have to be flattened
		// into optionals to maintain their position relative to the prefix.
		if (!prefix) return this

		return this.$.node("sequence", {
			...inner,
			optionals: conflatenate(prefix, this.maybes)
		})
	}

	require(): SequenceNode {
		const { defaultables, optionals, ...inner } = this.inner
		return this.$.node("sequence", {
			...inner,
			prefix: conflatenate(
				this.prefix,
				this.maybes.map(node => this.requiredOf(node))
			)
		})
	}

	/** the element that checks `data[index]` */
	protected atIndex(data: array, index: number): SequenceElement {
		if (index < this.leading.length) return this.tuple[index]
		const firstPostfixIndex = data.length - this.postLen
		if (index >= firstPostfixIndex)
			return { kind: "postfix", node: this.postfix![index - firstPostfixIndex] }
		return {
			kind: "variadic",
			node:
				this.variadic ??
				throwInternalError(
					`Unexpected attempt to access index ${index} on ${this}`
				)
		}
	}

	// minLength/maxLength should be checked by Intersection before either traversal
	tAllows(data: array, ctx: InternalTraversal | AliasDepth): boolean {
		const variadic = this.variadic
		const hasCtx = typeof ctx === "object"
		if (variadic && !this.leading.length && !this.postLen) {
			if (!hasCtx) {
				for (let i = 0; i < data.length; i++)
					if (!variadic.tAllows(data[i], ctx)) return false
				return true
			}
			for (let i = 0; i < data.length; i++) {
				ctx.path.push(i)
				const ok = variadic.tAllows(data[i], ctx)
				ctx.path.pop()
				if (!ok) return false
			}
			return true
		}

		for (let i = 0; i < data.length; i++) {
			const node = nodeAtIndex(this, data, i)
			if (!hasCtx) {
				if (!node.tAllows(data[i], ctx)) return false
			} else {
				ctx.path.push(i)
				const ok = node.tAllows(data[i], ctx)
				ctx.path.pop()
				if (!ok) return false
			}
		}

		return true
	}

	tApply(data: array, ctx: InternalTraversal): void {
		const errN = ctx.errN
		const variadic =
			!this.leading.length && !this.postLen ? this.variadic : undefined
		for (let i = 0; i < data.length; i++) {
			const node = variadic ?? nodeAtIndex(this, data, i)
			ctx.path.push(i)
			applyValue(node, data[i], ctx)
			ctx.path.pop()
			// bail out of subsequent elements in fail-fast mode (e.g. inside a
			// union branch) so we don't traverse an element whose basis has
			// already failed - see https://github.com/arktypeio/arktype/issues/1458
			if (ctx.failFast && ctx.errN > errN) return
		}
	}

	private _element: BaseRoot | undefined
	get element(): BaseRoot {
		return (this._element ??= this.$.node("union", {
			branches: this.children
		}))
	}

	tTransform(data: array, ctx: InternalTraversal): unknown {
		return this.tfElems(data, ctx, ctx.inPlace ? undefined : copyOf)
	}

	/** transforms data's elements, into the copy before the first change or, without one, in place */
	tfElems(
		data: array,
		ctx: InternalTraversal,
		copy: ((data: array) => object) | undefined
	): array {
		let out = data as unknown[]
		for (let i = 0; i < data.length; i++) {
			const node = this.atIndex(data, i).node
			if (!node.tfs) continue
			// an undefined a default replaces isn't transformed first
			if (
				i >= this.preLen &&
				i < this.preLen + this.defLen &&
				!this.holdsElement(data, i)
			)
				continue
			const element = data[i]
			const transformed = travKey(i, () => transform(ctx, node, element), ctx)
			if (Object.is(transformed, element)) continue
			if (out === data && copy) out = copy(data) as unknown[]
			out[i] = transformed
		}
		return out
	}

	// minLength/maxLength compilation should be handled by Intersection
	compile(js: NodeCompiler): void {
		if (js.trav === "Transform") return this.jsTf(js)
		// like Structure, bail out of subsequent elements in fail-fast mode
		// (e.g. inside a union branch) so we don't traverse an element whose
		// basis has already failed - see
		// https://github.com/arktypeio/arktype/issues/1458
		if (js.trav === "Apply" && js.directKeyApply) {
			const declaresPath = js.mark
			js.const("_p", "ctx._p ?? ctx.path")
			this.jsElements(js, (keyExpr, node) =>
				this.jsDirectApplyElement(js, keyExpr, node)
			)
			js.dropUnreadPath(declaresPath)
		} else {
			let elVarIdx = 0
			this.jsElements(js, (keyExpr, node) => {
				if (
					js.trav === "Allows" &&
					!js.shortest &&
					!isRefinedPattern(node) &&
					!node.allowsCtx &&
					!node.hasAlias
				) {
					const elVar = `_e${elVarIdx++}`
					const allowsCond = node.jsAllowsCond?.(js, elVar)
					if (allowsCond !== undefined) {
						return js
							.const(elVar, `data[${keyExpr}]`)
							.if(`!(${allowsCond})`, () => js.return(false))
					}
				}
				return js.travKey(keyExpr, `data[${keyExpr}]`, node)
			})
		}

		js.return(true)
	}

	private jsDirectApplyElement(
		js: NodeCompiler,
		keyExpr: string,
		node: BaseRoot
	): NodeCompiler {
		const valExpr = `data[${keyExpr}]`
		if (
			node.hasMorph ||
			node.hasAlias ||
			(node.tfs && node.allowsCtx && node.checksCtx)
		)
			return js.travKey(keyExpr, valExpr, node)
		const checksAllowsFirst =
			node.tfs ||
			((js.loopDepth > 0 ||
				(js.checksKeysAllowsFirst && !node.is("union")) ||
				(node.is("union") && !node.discriminant)) &&
				isDecidedByAllows(node))
		const cond =
			node.is("union") && !checksAllowsFirst ?
				undefined
			:	node.jsCond?.(js, valExpr)
		if (cond !== undefined && !node.is("union"))
			return js.travKey(keyExpr, valExpr, node)
		if (checksAllowsFirst && isRefinedBasis(node))
			return js.travKey(keyExpr, valExpr, node)
		const apply = js.traversal(node, "Apply")
		const runApply = (arg: string) =>
			js
				.line(js.pushPath(keyExpr))
				.if(`!${apply}(${arg}, ctx)`, () => js.line(js.popPath()).return(false))
				.line(js.popPath())
		const elem = `_e${js.loopDepth}`
		// an element whose Apply a speed build writes inside this one is
		// applied there, where its failures write their paths as literals
		const mark = js.mark
		if (js.const(elem, valExpr).inlineApply(node, elem, keyExpr)) return js
		js.cut(mark)
		if (!checksAllowsFirst) return runApply(valExpr)
		js.const(elem, valExpr)
		const guard =
			isRefinedPattern(node) ?
				`${js.ref(rejects)}(${js.traversal(node, "Allows")}, ${elem})`
			: cond === undefined ? `!${js.allows(node, elem)}`
			: `!(${node.jsCond!(js, elem)})`
		return js.if(guard, () => runApply(elem))
	}

	private jsTf(js: NodeCompiler): void {
		js.initTf(this.children).let("out", "data")
		// an array written in place is never copied
		this.jsElemTfs(js, js.inPlace ? undefined : `${js.ref(copyOf)}(data)`)
		js.retIfFailed().return("out")
	}

	/** writes the transforms of data's elements, into `copy` before the first change or, without one, in place */
	jsElemTfs(js: NodeCompiler, copy: string | undefined): NodeCompiler {
		let i = 0
		this.jsElements(js, (keyExpr, node) => {
			const element = `element${i}`
			const transformed = `elementTf${i++}`
			return js
				.const(element, `data[${keyExpr}]`)
				.tfKey(transformed, element, [{ node }], {
					keyExpr,
					onChange: () =>
						(copy ? js.if("out === data", () => js.set("out", copy)) : js).line(
							`out[${keyExpr}] = ${transformed}`
						)
				})
		})
		return js
	}

	/** writes the checks of data's elements */
	private jsElements(
		js: NodeCompiler,
		compileElement: (keyExpr: string, node: BaseRoot) => NodeCompiler
	): void {
		// a transform skips each element that would return its input
		const reaches = (node: BaseRoot) => js.trav !== "Transform" || node.tfs

		if (this.prefix) {
			for (const [i, node] of this.prefix.entries())
				if (reaches(node)) compileElement(`${i}`, node)
		}

		for (const [i, node] of this.maybes.entries()) {
			const dataIndex = `${i + this.preLen}`
			if (js.trav === "Transform") {
				if (node.tfs) {
					js.if(this.jsHoldsElement(i < this.defLen, dataIndex), () =>
						compileElement(dataIndex, node)
					)
				}
				continue
			}
			js.if(`${dataIndex} >= data.length`, () => js.return(true))
			compileElement(dataIndex, node)
		}

		const variadic = this.variadic
		const postfix = this.postfix ?? []
		if (!variadic || (!reaches(variadic) && !postfix.some(reaches))) return
		if (postfix.length)
			js.const("firstPostfixIndex", `data.length - ${postfix.length}`)
		if (reaches(variadic)) {
			if (js.trav === "Allows" && !js.shortest && !postfix.length) {
				js.loop(
					`for (let i = ${this.leading.length}, len = data.length; i < len; i++)`,
					() => compileElement("i", variadic)
				)
			} else {
				js.for(
					`i < ${postfix.length ? "firstPostfixIndex" : "data.length"}`,
					() => compileElement("i", variadic),
					this.leading.length
				)
			}
		}
		for (const [i, node] of postfix.entries())
			if (reaches(node)) compileElement(`firstPostfixIndex + ${i}`, node)
	}

	protected override get foldPathKey(): KeyOrKeyNode {
		return $ark.kw.nonNegativeIntegerString.internal
	}

	get expression(): string {
		return this.description
	}
}

// the node that checks `data[index]`, without allocating a descriptor
const nodeAtIndex = (
	seq: SequenceNode,
	data: array,
	index: number
): BaseRoot => {
	if (index < seq.leading.length) return seq.tuple[index].node
	const firstPostfixIndex = data.length - seq.postLen
	if (index >= firstPostfixIndex) return seq.postfix![index - firstPostfixIndex]
	return (
		seq.variadic ??
		throwInternalError(`Unexpected attempt to access index ${index} on ${seq}`)
	)
}

export type VariadicAllowsLoopSpec = {
	js: NodeCompiler
	arrExpr: string
	preConds: readonly BaseNode[]
	variadic: BaseRoot
	onArrFail: () => unknown
	onElemFail: () => unknown
	skipIsArray?: boolean
}

export const compileVariadicAllowsLoop = ({
	js,
	arrExpr,
	preConds,
	variadic,
	onArrFail,
	onElemFail,
	skipIsArray = false
}: VariadicAllowsLoopSpec): void => {
	const arrConds = [
		...(skipIsArray ? [] : [`Array.isArray(${arrExpr})`]),
		...preConds.map(c => c.jsCond!(js, arrExpr))
	].join(" && ")
	if (arrConds) js.if(`!(${arrConds})`, () => (onArrFail(), js))
	js.loop(`for (let i = 0, len = ${arrExpr}.length; i < len; i++)`, () => {
		const elExpr = `${arrExpr}[i]`
		if (
			isSingleReadCond(variadic) &&
			variadic.jsAllowsCond?.(js, "_e") === undefined
		) {
			return js.if(
				`!(${variadic.jsCond!(js, elExpr)})`,
				() => (onElemFail(), js)
			)
		}
		const cond =
			variadic.jsAllowsCond?.(js, "_e") ?? variadic.jsCond?.(js, "_e")
		if (cond !== undefined)
			return js.const("_e", elExpr).if(`!(${cond})`, () => (onElemFail(), js))
		return js.if(
			`!${js.inv(variadic, { arg: elExpr, kind: "Allows" })}`,
			() => (onElemFail(), js)
		)
	})
}

export const Sequence = {
	impl: implementation,
	Node: SequenceNode
}

const sequenceInnerToTuple = (inner: Sequence.Inner): SequenceTuple => {
	const tuple: mutable<SequenceTuple> = []
	if (inner.prefix)
		for (const node of inner.prefix) tuple.push({ kind: "prefix", node })
	if (inner.defaultables) {
		for (const [node, defaultValue] of inner.defaultables)
			tuple.push({ kind: "defaultables", node, default: defaultValue })
	}

	if (inner.optionals)
		for (const node of inner.optionals) tuple.push({ kind: "optionals", node })
	if (inner.variadic) tuple.push({ kind: "variadic", node: inner.variadic })
	if (inner.postfix)
		for (const node of inner.postfix) tuple.push({ kind: "postfix", node })
	return tuple
}

export const postfixAfterOptionalOrDefaultableMessage =
	"A postfix required element cannot follow an optional or defaultable element"

export type postfixAfterOptionalOrDefaultableMessage =
	typeof postfixAfterOptionalOrDefaultableMessage

export const postfixWithoutVariadicMessage =
	"A postfix element requires a variadic element"

export type postfixWithoutVariadicMessage = typeof postfixWithoutVariadicMessage

export type SequenceElement =
	| PrevariadicSequenceElement
	| VariadicSequenceElement
	| PostfixSequenceElement

export type SequenceElementKind = satisfy<
	keyof Sequence.Inner,
	SequenceElement["kind"]
>

export type PrevariadicSequenceElement =
	| PrefixSequenceElement
	| DefaultableSequenceElement
	| OptionalSequenceElement

export type PrefixSequenceElement = {
	kind: "prefix"
	node: BaseRoot
}

export type OptionalSequenceElement = {
	kind: "optionals"
	node: BaseRoot
}

export type PostfixSequenceElement = {
	kind: "postfix"
	node: BaseRoot
}

export type VariadicSequenceElement = {
	kind: "variadic"
	node: BaseRoot
}

export type DefaultableSequenceElement = {
	kind: "defaultables"
	node: BaseRoot
	default: unknown
}

export type SequenceTuple = array<SequenceElement>
