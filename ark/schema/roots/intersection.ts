import { hasDomain, type array, type JsonObject } from "@ark/util"
import type { nodeOfKind } from "../kinds.ts"
import type { RangeKind } from "../refinements/kinds.ts"
import type { LimitKind } from "../refinements/range.ts"
import { holdsSameChildren, type BaseNode } from "../node.ts"
import type { PredicateNode } from "../predicate.ts"
import type { NodeCompiler } from "../shared/compile.ts"
import {
	isRefinedPattern,
	isSingleReadCond,
	notJsCond,
	objectCondition
} from "../shared/compile.ts"
import type { declareNode } from "../shared/declare.ts"
import {
	implementNode,
	type nodeImplementationOf,
	type OpenNodeKind,
	type PrestructuralKind,
	type RefinementKind,
	type StructuralKind
} from "../shared/implement.ts"
import {
	allowsInBranch,
	transform,
	type AliasDepth,
	type InternalTraversal
} from "../shared/traversal.ts"
import {
	composing,
	type makeRootAndArrayPropertiesMutable
} from "../shared/utils.ts"
import { ambientResolver } from "../shared/registry.ts"
import type { Structure } from "../structure/structure.ts"
import { compilePropsAllows, type Prop } from "../structure/prop.ts"
import type { Domain } from "./domain.ts"
import type { Morph } from "./morph.ts"
import type { Proto } from "./proto.ts"
import { BaseRoot } from "./root.ts"

export declare namespace Intersection {
	export type BasisKind = "domain" | "proto"

	export type ChildKind = BasisKind | RefinementKind

	export type FlattenedChildKind = ChildKind | StructuralKind

	export type RefinementsInner = {
		[k in RefinementKind]?: intersectionChildInnerValueOf<k>
	}

	export interface Inner extends RefinementsInner {
		domain?: Domain.Node
		proto?: Proto.Node
		structure?: Structure.Node
		predicate?: array<PredicateNode>
	}

	export namespace Inner {
		export type mutable = makeRootAndArrayPropertiesMutable<Inner>
	}

	export type Declaration = declareNode<{
		kind: "intersection"
		inner: Inner
		reducibleTo: "intersection" | BasisKind
		childKind: ChildKind
	}>

	export type Node = IntersectionNode
}

const implementation: nodeImplementationOf<Intersection.Declaration> =
	implementNode<Intersection.Declaration>({
		kind: "intersection",
		ownErr: false,
		fixJson: ({ structure, ...rest }) =>
			hasDomain(structure, "object") ? { ...structure, ...rest } : rest,
		keys: {
			domain: {
				child: true
			},
			proto: {
				child: true
			},
			structure: {
				child: true,
				serialize: node => {
					if (!node.sequence?.minLength) return node.bareJson
					const { sequence, ...structureJson } = node.bareJson as any
					const { minVariadicLength, ...sequenceJson } = sequence as JsonObject
					const collapsibleSequenceJson =
						sequenceJson.variadic && Object.keys(sequenceJson).length === 1 ?
							sequenceJson.variadic
						:	sequenceJson
					return { ...structureJson, sequence: collapsibleSequenceJson }
				}
			},
			divisor: {
				child: true
			},
			max: {
				child: true
			},
			min: {
				child: true
			},
			maxLength: {
				child: true
			},
			minLength: {
				child: true
			},
			exactLength: {
				child: true
			},
			before: {
				child: true
			},
			after: {
				child: true
			},
			notEqual: {
				child: true
			},
			notEqualLength: {
				child: true
			},
			pattern: {
				child: true
			},
			predicate: {
				child: true
			}
		},
		defaults: {
			description: node => {
				if (node.children.length === 0) return "unknown"

				const basis = writtenBasisOf(node)
				const preStruct = writtenPrestructuralsOf(node)
				const childDescriptions: string[] = []

				if (
					basis &&
					!node.preStruct.some(r => r.impl.coversNoun) &&
					// a keyword's predicate, like string.url's, names its basis
					!(
						!node.structure &&
						node.inner.predicate?.some(p => p.meta.keyword !== undefined)
					)
				)
					childDescriptions.push(basis.description)

				if (preStruct.length) {
					const sortedRefinementDescriptions = preStruct
						.slice()
						// override alphabetization to describe min before max
						.sort((l, r) =>
							l.kind === "min" && r.kind === "max" ? -1
							: l.kind === "max" && r.kind === "min" ? 1
							: 0
						)
						.map(r => r.description)
					childDescriptions.push(...sortedRefinementDescriptions)
				}

				if (node.structure) {
					return childDescriptions.length ?
							`${node.structure.description}${basis ? " & " : " "}${childDescriptions.join(" and ")}`
						:	node.structure.description
				}

				for (const p of node.inner.predicate ?? []) {
					// a keyword can constrain its basis twice with one phrase, like string.creditCard
					if (
						p.meta.description === undefined ||
						!childDescriptions.includes(p.description)
					)
						childDescriptions.push(p.description)
				}

				return childDescriptions.join(" and ")
			}
		}
	})

export class IntersectionNode extends BaseRoot<Intersection.Declaration> {
	basis: nodeOfKind<Intersection.BasisKind> | null =
		this.inner.domain ?? this.inner.proto ?? null

	// children are ordered by kind: basis, preStruct, structure, predicates
	refinements: array<nodeOfKind<RefinementKind>> = this.children.slice(
		this.basis ? 1 : 0
	) as never

	/** its refinements checked before its structure */
	preStruct: array<nodeOfKind<PrestructuralKind>> = this.refinements.slice(
		0,
		this.refinements.length -
			(this.inner.structure ? 1 : 0) -
			(this.inner.predicate?.length ?? 0)
	) as never

	structure: Structure.Node | undefined = this.inner.structure

	get expression(): string {
		return (this.c.expression ??= composing(() =>
			writeIntersectionExpression(this)
		))
	}

	// a structure's JSON is written into its, so each is compared by what's in it
	override sameInner(r: IntersectionNode): boolean | undefined {
		const lBasis = this.basis
		const rBasis = r.basis
		if (lBasis?.kind !== rBasis?.kind) return false
		if (
			lBasis &&
			lBasis !== rBasis &&
			lBasis.sameInner(rBasis as never) === false
		)
			return false
		const lStructure = this.structure
		const rStructure = r.structure
		if (
			lStructure &&
			rStructure &&
			lStructure !== rStructure &&
			lStructure.sameInner(rStructure) === false
		)
			return false
		if (holdsSameChildren(this, r)) return true
		// a structure holding nothing writes nothing, so its absence wouldn't differ
		if (lStructure?.children.length === 0 || rStructure?.children.length === 0)
			return undefined
		if (this.children.length !== r.children.length) return false
		for (let i = 0; i < this.children.length; i++) {
			const lChild = this.children[i]
			const rChild = r.children[i]
			if (
				lChild.kind !== rChild.kind ||
				lChild.sameInner(rChild as never) === false
			)
				return false
		}
		return undefined
	}

	get nestedExpr(): string {
		// an expression written by a single child or an alias is already nestable
		return (
				!this.expression.includes(" ") ||
					this.children.some(child => child.nestedExpr === this.expression)
			) ?
				this.expression
			:	`(${this.expression})`
	}

	get topMorphs(): array<Morph> {
		return this.inner.structure?.structMorph ?
				[this.inner.structure.structMorph]
			:	[]
	}

	get brief(): string {
		return this.basis?.brief ?? "present"
	}

	tAllows(data: unknown, ctx: InternalTraversal | AliasDepth): boolean {
		const children = this.children
		for (let i = 0; i < children.length; i++)
			if (!children[i].tAllows(data as never, ctx)) return false
		return true
	}

	tApply(data: unknown, ctx: InternalTraversal): void {
		const errN = ctx.errN
		if (this.basis) {
			this.basis.tApply(data, ctx)
			if (ctx.errN > errN) return
		}
		if (this.preStruct.length) {
			for (let i = 0; i < this.preStruct.length - 1; i++) {
				this.preStruct[i].tApply(data as never, ctx)
				if (ctx.failFast && ctx.errN > errN) return
			}
			this.preStruct[this.preStruct.length - 1]!.tApply(data as never, ctx)
			if (ctx.errN > errN) return
		}
		if (this.structure) {
			// transformed only if the predicates allow it
			if (this.inner.predicate && this.structure.tfs) {
				if (!allowsInBranch(ctx, this.structure, data)) {
					this.structure.tApply(data as never, ctx)
					if (ctx.errN > errN) return
				}
			} else {
				this.structure.tApply(data as never, ctx)
				if (ctx.errN > errN) return
			}
		}
		if (this.inner.predicate) {
			for (let i = 0; i < this.inner.predicate.length - 1; i++) {
				this.inner.predicate[i].tApply(data as never, ctx)
				if (ctx.errN > errN) return
			}
			this.inner.predicate[this.inner.predicate.length - 1]!.tApply(
				data as never,
				ctx
			)
		}
	}

	tTransform(data: unknown, ctx: InternalTraversal): unknown {
		return transform(ctx, this.structure!, data)
	}

	// an array's sequence is written as this node's loop, unless it recurses through an alias
	private get inlinedSequence(): nodeOfKind<"sequence"> | undefined {
		const structure = this.structure
		if (
			structure?.sequence &&
			!this.inner.predicate &&
			!this.tfs &&
			!structure.sequence.hasAlias &&
			Object.keys(structure.inner).length === 1
		)
			return structure.sequence
	}

	/** checks whether this node's Allows can be emitted inline as a variadic array loop */
	get inlinableVariadicAllows(): VariadicAllowsInfo | undefined {
		const sequence = this.inlinedSequence
		if (
			!sequence?.isVariadicOnly ||
			!sequence.variadic ||
			this.hasAlias ||
			this.allowsCtx ||
			this.tfs ||
			!this.preStruct.every(c => c.jsCond !== undefined) ||
			isRefinedPattern(sequence.variadic)
		)
			return undefined
		return { preConds: this.preStruct, variadic: sequence.variadic }
	}

	private get isBoundedNumber(): boolean {
		const domain = this.inner.domain
		return (
			domain?.domain === "number" &&
			!domain.numberAllowsNaN &&
			!domain.numberAllowsInfinity &&
			(this.inner.divisor !== undefined ||
				(this.inner.min !== undefined &&
					Number.isFinite(this.inner.min.numRule) &&
					this.inner.max !== undefined &&
					Number.isFinite(this.inner.max.numRule)))
		)
	}

	private childAllowsCond(
		js: NodeCompiler,
		child: BaseNode,
		data: string
	): string | undefined {
		if (child === this.basis && !js.shortest && this.isBoundedNumber)
			return `typeof ${data} === "number"`
		const cond = child.jsCond?.(js, data)
		if (cond === undefined) return undefined
		return child.is("predicate") ? `!!(${cond})` : cond
	}

	override jsAllowsCond(js: NodeCompiler, data: string): string | undefined {
		if (
			js.trav !== "Allows" ||
			js.shortest ||
			this.structure ||
			this.hasAlias ||
			this.allowsCtx
		)
			return undefined
		const conds: string[] = []
		for (const child of this.children) {
			const cond = this.childAllowsCond(js, child, data)
			if (cond === undefined) return undefined
			conds.push(
				cond.includes("&&") || cond.includes("||") ? `(${cond})` : cond
			)
		}
		return conds.join(" && ") || "true"
	}

	compile(js: NodeCompiler): void {
		if (js.trav === "Allows") this.jsAllows(js)
		// only a structure can transform an intersection's data
		else if (js.trav === "Transform") js.return(js.inv(this.structure!))
		else this.jsApply(js)
	}

	/** writes its Allows: each child's check, a basis's folded into the first key read */
	private jsAllows(js: NodeCompiler): void {
		const read =
			this.inner.domain?.domain === "object" && !this.preStruct.length ?
				this.structure?.allowsProps[0]
			:	undefined
		const rejection = js.rejection(this)
		// a key is read before data is checked to be an object, in a switch
		// rejecting what none can be read from
		if (read && !js.shortest) {
			const struct = this.structure!
			const readBound =
				read.allowsWithoutKeyIn &&
				(!isSingleReadCond(read.value) ||
					read.value.jsAllowsCond?.(js, "_r") !== undefined) &&
				!(read.value.allowsCtx && read.value.checksCtx)
			const onBreak = () => js.line("break")
			const onReturnFail = () => js.return(rejection)
			const inlineStrict =
				this.children.length === 2 &&
				struct.undeclared === "reject" &&
				!struct.index &&
				!struct.sequence &&
				!struct.tfs &&
				!(js.jsonInput && struct.countsKeys)
			if (inlineStrict) {
				const [preProps, postProps] = splitStrictProps(struct.allowsProps, read)
				js.block("switch (data)", () => {
					js.line("case null: case undefined: break").line("default:")
					if (readBound) js.line(`var _r = data${js.prop(read.key)}`)
					else js.line(`data${js.prop(read.key)}`)
					const preConds = compilePropsAllows({
						js,
						props: preProps,
						read: readBound ? read : undefined,
						initialConds: [objectCondition],
						onBreak,
						onReturnFail
					})
					const emitPost = () => {
						js.forIn("data", () => {
							const keys = struct.props
								.filter(p => typeof p.key === "string")
								.map(p => `case ${js.serialize(p.key)}:`)
							if (keys.length) {
								js.block("switch (k)", () =>
									js.line(`${keys.join(" ")} continue`)
								)
							}
							return js.if(
								"Object.prototype.hasOwnProperty.call(data, k)",
								() => js.return(false)
							)
						})
						if (!postProps.length) return js.return(true)
						const postConds = compilePropsAllows({
							js,
							props: postProps,
							onBreak,
							onReturnFail
						})
						return postConds.length ?
								js.if(postConds.join(" && "), () => js.return(true))
							:	js.return(true)
					}
					if (preConds.length) js.if(preConds.join(" && "), emitPost)
					else emitPost()
					return js
				}).return(rejection)
				return
			}
			if (!struct.index && !struct.sequence && !struct.undeclared) {
				js.block("switch (data)", () => {
					js.line("case null: case undefined: break").line("default:")
					if (readBound) js.line(`var _r = data${js.prop(read.key)}`)
					else js.line(`data${js.prop(read.key)}`)
					const conds = compilePropsAllows({
						js,
						props: struct.allowsProps,
						read: readBound ? read : undefined,
						initialConds: [objectCondition],
						onBreak,
						onReturnFail
					})
					for (const pred of this.inner.predicate ?? []) {
						const pCond = this.childAllowsCond(js, pred, js.data)
						conds.push(pCond ?? `!!(${js.inv(pred)})`)
					}
					return conds.length ?
							js.if(conds.join(" && "), () => js.return(true))
						:	js.return(true)
				}).return(rejection)
				return
			}
			js.block("switch (data)", () =>
				js
					.line("case null: case undefined: break")
					.line("default:")
					.line(`data${js.prop(read.key)}`)
					.if(
						this.children
							.map(child =>
								child === this.basis ?
									objectCondition
								:	`(${js.condition(child)})`
							)
							.join(" && "),
						() => js.return(true)
					)
			).return(rejection)
			return
		}
		const sequence = this.inlinedSequence
		const checks = () => {
			for (const child of this.children) {
				// the last child, returning true once each element is allowed
				if (child === this.structure && sequence) {
					sequence.compile(js)
					return js
				}
				// one checking objects in the fewest bytes reads no key first: its
				// basis rejects null and undefined, and reading a key first only
				// keeps V8's checks of data alike
				if (child !== this.basis || !read || js.fewestBytes)
					js.check(child, { breaks: !js.shortest && rejection !== "false" })
				else {
					js.rejectNullish(this)
						.line(`data${js.prop(read.key)}`)
						.if(`!${objectCondition}`, () => js.return(false))
				}
			}
			return js.return(true)
		}
		// a loop keeps a minifier from joining the checks into one expression,
		// which a build for size allows
		if (js.shortest) checks()
		else if (
			!sequence &&
			rejection === "false" &&
			// a structure or predicate's conjunction is a condition, or its Allows called
			this.children.every(
				child =>
					child.jsCond !== undefined ||
					child.is("structure") ||
					child.is("predicate")
			)
		) {
			js.return(
				this.children
					.map(child => {
						const cond = this.childAllowsCond(js, child, js.data)
						return cond !== undefined ? `(${cond})` : `(${js.condition(child)})`
					})
					.join(" && ") || "true"
			)
		} else if (rejection === "false") checks()
		else js.block("for (;;)", checks).return(rejection)
	}

	/** writes its Apply: a failed basis or prestructural stops it, then its structure and predicates run in turn */
	private jsApply(js: NodeCompiler): void {
		const { basis, preStruct, structure } = this
		const predicates = this.inner.predicate
		if (basis) {
			const condition = basis.jsCond(js, "data")
			if (this.children.length === 1) {
				js.return(`${condition} || !${js.error(basis)}`)
				return
			}
			js.if(`!(${condition})`, () => js.return(`!${js.error(basis)}`))
		}
		if (!structure && !predicates) {
			if (preStruct.length === 1) {
				const cond = preStruct[0].jsCond?.(js, "data")
				if (cond !== undefined) {
					js.return(`${cond} || !${js.error(preStruct[0])}`)
					return
				}
			}
			for (const node of preStruct) js.check(node)
			js.return(true)
			return
		}
		const conditions = preStruct.map(node => node.jsCond(js, "data"))
		if (conditions.length === 1) {
			js.if(notJsCond(preStruct[0], "data", conditions[0]), () =>
				js.return(`!${js.error(preStruct[0])}`)
			)
		} else if (conditions.length) {
			js.if(`!(${conditions.map(c => `(${c})`).join(" && ")})`, () =>
				js.return(
					`!(${conditions.map((c, i) => `(${notJsCond(preStruct[i], "data", c)} && ${js.error(preStruct[i])})`).join(" || ")})`
				)
			)
		}
		if (!predicates) {
			const sequence = this.inlinedSequence
			if (sequence) sequence.compile(js)
			else if (js.directKeyApply && structure && !structure.sharesTfs)
				structure.compileDirectApply(js)
			else js.return(js.inv(structure!))
			return
		}
		// read only where a later check follows one that can add issues
		if (structure || predicates.length > 1) js.initErrCount()
		if (structure) {
			// transformed only if the predicates allow it
			if (structure.tfs) {
				js.if(`!${js.allows(structure)}`, () =>
					js
						.if(`!${js.inv(structure)}`, () => js.return(false))
						.if("ctx.errN > errN", () => js.return(true))
				)
			} else {
				js.if(`!${js.inv(structure)}`, () => js.return(false)).if(
					"ctx.errN > errN",
					() => js.return(true)
				)
			}
		}
		// since predicates can be chained, the first to fail stops this node
		for (const predicate of predicates.slice(0, -1)) {
			js.if(`!${js.inv(predicate)}`, () => js.return(false)).if(
				"ctx.errN > errN",
				() => js.return(true)
			)
		}
		const last = predicates[predicates.length - 1]
		js.return(last.jsApplyExpression(js) ?? js.inv(last))
	}
}

export type VariadicAllowsInfo = {
	preConds: readonly BaseNode[]
	variadic: BaseRoot
}

const isUserCode = (node: BaseNode) => node.userCode
const isStructureNode = (node: BaseNode) => node.is("structure")

// moves trailing nested structural props after the outer for..in check when no prop runs user code
const splitStrictProps = (
	props: readonly Prop.Node[],
	read: Prop.Node
): [preProps: Prop.Node[], postProps: Prop.Node[]] => {
	if (props.some(p => p.value.selectReferences(isUserCode).length > 0))
		return [[...props], []]
	let split = props.length
	while (
		split > 1 &&
		props[split - 1] !== read &&
		props[split - 1].value.selectReferences(isStructureNode).length > 0
	)
		split--
	return [props.slice(0, split), props.slice(split)]
}

export const Intersection = {
	impl: implementation,
	Node: IntersectionNode
}

const writeIntersectionExpression = (node: Intersection.Node) => {
	const basis = writtenBasisOf(node)
	// an operand has at most one right comparator, so a second != is an operand of its own
	let preStruct = writtenPrestructuralsOf(node)
	let excluded = preStruct.filter(isNotEqual)
	if (excluded.length) {
		preStruct = preStruct.filter(n => !isNotEqual(n))
		if (!preStruct.some(isComparator)) {
			preStruct = [...preStruct, excluded[0]]
			excluded = excluded.slice(1)
		}
	}

	// a keyword's predicate has no syntax but its keyword, written in place of the children it holds
	const { keywords, written } = keywordsOf(node)
	preStruct = preStruct.filter(n => !written.has(n))

	const basisExpression =
		keywords.length ? keywords.join(" & ")
		: basis && !node.preStruct.some(n => n.impl.coversExpr) ? basis.nestedExpr
		: ""

	// a range is written as it's parsed, e.g. `1 <= number <= 5`
	const upper = preStruct.find(n => isLimit(n, "upper"))
	const lower = upper && preStruct.find(n => isLimit(n, "lower"))

	// a pattern is an operand of its own, and other refinements follow theirs
	const refinementsExpression = preStruct
		.filter(n => !lower || (n !== lower && n !== upper))
		.map(
			(n, i) =>
				(i === 0 && !basisExpression ? ""
				: n.kind === "pattern" ? " & "
				: " ") + n.expression
		)
		.join("")

	const fullExpression =
		basisExpression === "Array" && refinementsExpression === " == 0" ?
			"[]"
		:	`${basisExpression}${refinementsExpression}`

	let expression =
		node.structure && !written.has(node.structure) ?
			fullExpression ?
				`${node.structure.expression}${basis ? " & " : " "}${fullExpression}`
			:	node.structure.expression
		:	fullExpression

	if (lower) {
		const limit = lower.expression.slice(lower.comparator.length + 1)
		// what it bounds is grouped if it intersects patterns
		const operand = expression.includes(" & ") ? `(${expression})` : expression
		expression = `${limit} ${lower.comparator === ">" ? "<" : "<="} ${operand} ${upper.expression}`
	}

	// a case a union discriminates by domain has no basis of its own
	for (const n of excluded)
		expression += ` & ${(node.basis ?? n.implied).nestedExpr} ${n.expression}`

	// a predicate of its own is named, so the expression doesn't claim its basis
	for (const p of node.inner.predicate ?? []) {
		if (!written.has(p))
			expression += expression ? ` & ${p.expression}` : p.expression
	}

	return expression || "unknown"
}

// written only where the node holds each child the keyword's own does
const keywordsOf = (node: Intersection.Node) => {
	const keywords: string[] = []
	const written = new Set<BaseNode>()
	for (const p of node.inner.predicate ?? []) {
		const keyword = p.meta.keyword
		const resolved =
			keyword === undefined ? undefined : ambientResolver.resolve?.(keyword)
		// a cyclic keyword like object.json is an alias until resolved
		if (!resolved?.is("intersection") || resolved.isCyclic) continue
		const held = resolved.children.map(
			c =>
				node.children.find(
					own =>
						own.kind === c.kind &&
						(own === c ||
							(own.kind !== "predicate" && own.expression === c.expression))
				) ?? (p.equals(c) ? p : undefined)
		)
		if (held.includes(undefined) || !held.includes(p)) continue
		keywords.push(keyword!)
		for (const c of held) written.add(c!)
	}
	return { keywords, written }
}

const isNotEqual = (node: nodeOfKind<PrestructuralKind>) =>
	node.kind === "notEqual" || node.kind === "notEqualLength"

const isComparator = (node: nodeOfKind<PrestructuralKind>) =>
	node.kind !== "pattern" && node.kind !== "divisor"

const isLimit = (
	node: nodeOfKind<PrestructuralKind>,
	limitKind: LimitKind
): node is nodeOfKind<RangeKind> =>
	"limitKind" in node && node.limitKind === limitKind

const writtenBasisOf = (node: Intersection.Node) =>
	(
		node.structure &&
		node.basis?.equals(
			node.structure.sequence?.implied ?? node.structure.implied
		)
	) ?
		null
	:	node.basis

const writtenPrestructuralsOf = (node: Intersection.Node) => {
	const sequence = node.structure?.sequence
	if (!sequence) return node.preStruct
	// minVariadicLength is excluded since it isn't reflected in the intersection's id
	const impliedMinLength = sequence.preLen + sequence.postLen
	return node.preStruct.filter(n =>
		n.kind === "minLength" ? n.rule !== impliedMinLength
		: n.kind === "maxLength" ? n.rule !== sequence.maxLength
		: n.kind !== "exactLength" || impliedMinLength !== sequence.maxLength
	)
}

type intersectionChildInnerValueOf<k extends Intersection.FlattenedChildKind> =
	k extends OpenNodeKind ? readonly nodeOfKind<k>[] : nodeOfKind<k>
