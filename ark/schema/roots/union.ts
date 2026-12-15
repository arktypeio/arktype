import {
	appendUnique,
	domainOf,
	hasDomain,
	registeredNameOf,
	serializePrimitive,
	unset,
	type SerializablePrimitive,
	type SerializedPrimitive,
	type array,
	type omit,
	type show
} from "@ark/util"
import type { nodeOfKind } from "../kinds.ts"
import { forgetReferences, type BaseNode } from "../node.ts"
import { Disjoint } from "../shared/disjoint.ts"
import {
	canJit,
	compileSerializedValue,
	expectedOf,
	isDecidedByAllows,
	isSingleReadCond,
	objectCondition,
	returnsTransformErrors,
	type InvokeOptions,
	type NodeCompiler,
	type SwitchCase
} from "../shared/compile.ts"
import type { IntersectionNode } from "./intersection.ts"
import type { StructureNode } from "../structure/structure.ts"
import type { Prop } from "../structure/prop.ts"
import type {
	ArkEnv,
	BaseErrorContext,
	BaseNodeInput,
	declareNode
} from "../shared/declare.ts"
import {
	errorFromNodeAt,
	errorFromUnion,
	type ArkError
} from "../shared/errors.ts"
import type { UnionSite } from "../shared/issues.ts"
import {
	implementNode,
	type RootKind,
	type UnionChildKind,
	type nodeImplementationOf
} from "../shared/implement.ts"
import {
	$ark,
	reference,
	registryName,
	type RegisteredReference
} from "../shared/registry.ts"
import { transformKept } from "../shared/transform.ts"
import {
	allowsInBranch,
	allowsInBranchBy,
	applyMember,
	transform,
	transformed,
	transformResolution,
	type AliasDepth,
	type InternalTraversal,
	type Traversal
} from "../shared/traversal.ts"
import {
	composing,
	describeBranches,
	describeCases,
	expressBranches,
	isAbsent,
	valueAtPath
} from "../shared/utils.ts"
import { compilePropsAllows } from "../structure/prop.ts"
import type { Domain } from "./domain.ts"
import type { Morph } from "./morph.ts"
import { BaseRoot } from "./root.ts"
import type { Unit } from "./unit.ts"

export declare namespace Union {
	export type ChildKind = UnionChildKind

	export type ChildNode = nodeOfKind<ChildKind>

	export interface Inner {
		readonly branches: readonly ChildNode[]
		readonly ordered?: true
	}

	// a union's branches are flattened when it's created, so any root can be one
	export interface Input extends BaseNodeInput {
		readonly branches: readonly BaseRoot[]
		readonly ordered?: true
	}

	export interface ErrorContext extends BaseErrorContext<"union"> {
		errors: readonly ArkError[]
	}

	export interface Declaration extends declareNode<{
		kind: "union"
		inner: Inner
		errorCtx: ErrorContext
		reducibleTo: RootKind
		childKind: UnionChildKind
	}> {}

	export type Node = UnionNode
}

export type DiscriminantErrorContext = {
	[kind in DiscriminantKind]: DiscriminantErrorContextOf<kind>
}[DiscriminantKind]

interface DiscriminantErrorContextOf<
	kind extends DiscriminantKind
> extends BaseErrorContext<"discriminant"> {
	readonly discriminantKind: kind
	/**
	 * the domains or unit values the discriminant expected, with Array for
	 * an object case only arrays reach
	 */
	readonly cases: readonly (kind extends "domain" ? DomainCase : unknown)[]
	/** the discriminant is at a key, so meta describes the value around it */
	readonly onKey: boolean
	/** the discriminant key is not in its parent; false unless onKey */
	readonly absent: boolean
	readonly data: unknown
}

const implementation: nodeImplementationOf<Union.Declaration> =
	implementNode<Union.Declaration>({
		kind: "union",
		ownErr: true,
		bareKey: "branches",
		keys: {
			ordered: {
				// input and output sets don't transform, so branch order is redundant
				reduceIo: () => {}
			},
			branches: {
				child: true
			}
		},
		defaults: {
			description: node =>
				node.distribute(branch => branch.description, describeBranches)
		}
	})

export class UnionNode extends BaseRoot<Union.Declaration> {
	get isBoolean(): boolean {
		return (
			this.branches.length === 2 &&
			this.branches[0].hasUnit(false) &&
			this.branches[1].hasUnit(true)
		)
	}

	get unitBranches(): (Unit.Node | Morph.Node)[] {
		// only a morph's input can be a unit where it isn't one itself
		return (this.c.unitBranches ??= this.branches.filter(
			(n): n is Unit.Node | Morph.Node =>
				n.is("unit") || (n.is("morph") && n._in.is("unit"))
		))
	}

	// every case node discriminate creates, even for a discriminant it abandons
	readonly caseNodes: BaseRoot[] = []

	get discriminant(): Discriminant | null {
		if (this.c.disc === undefined) {
			// null while discriminating, which can read this union's references
			this.c.disc = null
			try {
				this.c.disc = this.discriminate()
			} catch (e) {
				// a predicate that threw while discriminating throws at each read,
				// rather than leaving the union undiscriminated after the first
				this.c.disc = undefined
				throw e
			}
		}
		return this.c.disc
	}

	/** the cases of its discriminant, by the serialized value each branch is discriminated by */
	get discCases(): DiscriminantCases {
		return (this.c.discCases ??= casesOf(this.discriminant!))
	}

	/** whether a miss of its own value lists its branches: if one is described, as an indiscriminable union's does */
	get missLists(): boolean {
		return (this.c.missLists ??=
			!isAuthored(this) &&
			this.discriminant!.path.length === 0 &&
			this.branches.some(isAuthored))
	}

	/** the description of what its discriminant expects */
	get discDesc(): string {
		return (this.c.discDesc ??=
			isAuthored(this) ? this.meta.description! : describeCases(this.discCases))
	}

	// a standalone issue reads only the union's description
	override get failSite(): UnionSite {
		return (this.c.failSite ??= {
			meta: this.meta,
			description: expectedOf(this.meta, this.description)
		}) as UnionSite
	}

	// a described union's miss is reported at its own path
	get missPath(): array<PropertyKey> {
		return isAuthored(this) ? [] : this.discriminant!.path
	}

	/** the meta its discriminant's errors are written with: at a key, expected and actual describe the object around it */
	get discMeta(): ArkEnv.meta {
		return (this.c.discMeta ??= metaAtDiscriminant(
			this.meta,
			this.missPath,
			this.branches
		))
	}

	get expression(): string {
		return (this.c.expression ??= composing(() =>
			this.distribute(expressBranch, expressBranches)
		))
	}

	discriminate(): Discriminant | null {
		this.caseNodes.length = 0
		// an alias branch is replaced by its resolution before the union is used
		if (this.topAlias) return null
		const discriminant = $ark.sets?.discriminate(this) ?? null
		if (this.c.byId)
			for (const node of this.caseNodes) Object.assign(this.c.byId, node.byId)

		// what was read of its references while discriminating lacks its cases
		forgetReferences(this)
		return discriminant
	}

	override get otherRefs(): readonly BaseNode[] {
		// discriminating creates the case nodes
		void this.discriminant
		return this.caseNodes
	}

	// an indiscriminable union picks the branch it transforms by its Allows
	protected override get ctxSel(): boolean {
		const discriminant = this.discriminant
		if (!discriminant || discriminant.ownEnumerableDefault) return true
		for (const k in discriminant.cases) {
			const caseNode = discriminant.cases[k]
			if (caseNode !== true && caseNode.tfCtx) return true
		}
		return false
	}

	get topMorphs(): array<Morph> {
		return this.branches.reduce(
			(morphs, branch) => appendUnique(morphs, branch.topMorphs),
			[] as Morph[]
		)
	}

	/**
	 * the branches whose only transform is deleting undeclared keys, each
	 * allowing data another allows and would delete other keys of. Data more
	 * than one allows keeps each key any of them does, so no order among them
	 * decides what it becomes
	 */
	get joined(): ReadonlySet<BaseRoot> {
		return (this.c.joined ??= joinedOf(this))
	}

	/** whether data more than one branch allows is transformed by each of them */
	get keepsAny(): boolean {
		return this.joined.size !== 0
	}

	// what joined branches make of data they share has keys of each, which the
	// output of neither declares, so theirs is what they allow
	override getIo(ioKind: "in" | "out"): BaseNode {
		if (ioKind === "in" || !this.keepsAny) return super.getIo(ioKind)
		return this.$.node("union", {
			branches: this.branches.map(branch =>
				this.joined.has(branch) ? branch._in : branch._out
			)
		})
	}

	get brief(): string {
		return this.distribute(branch => branch.brief, describeBranches)
	}

	/**
	 * the discriminant an uncompiled check reads. A Type compiled later checks
	 * its first data through its branches, sparing that call discriminating
	 * every union on the data's path. A predicate reading ctx is only called for
	 * the branch compiled code picks, and a node never compiled checks as
	 * compiled code would. A union that transforms does so by the case its
	 * discriminant picks, which is then the one that must allow the data: a
	 * branch allows what its morph declares it takes, so another could allow
	 * data that case rejects. This reads no cache: whether something else had
	 * already discriminated the union (a binding sizing its references by id,
	 * a describe of a miss) would decide which branches' predicates are called
	 */
	private get uncompiledDisc(): Discriminant | null {
		return this.checksCtx || this.tfs || !canJit(this.$.cfg) ?
				this.discriminant
			:	null
	}

	tAllows(data: unknown, ctx: InternalTraversal | AliasDepth): boolean {
		const discriminant = this.uncompiledDisc
		if (!discriminant) {
			const branches = this.branches
			for (let i = 0; i < branches.length; i++) {
				const b = branches[i]
				if (
					b.checksCtx ?
						allowsInBranch(ctx as Traversal, b, data)
					:	b.tAllows(data, ctx)
				)
					return true
			}
			return false
		}
		const k = caseKeyOf(discriminant, valueAtPath(discriminant.path, data))
		const caseNode = discriminant.cases[k]
		if (
			caseNode === true ||
			(caseNode &&
				((
					discriminant.ownEnumerableDefault &&
					k !== "default" &&
					caseNode.checksCtx
				) ?
					allowsInBranch(ctx as Traversal, caseNode, data)
				:	caseNode.tAllows(data, ctx)))
		)
			return true
		if (
			discriminant.ownEnumerableDefault &&
			k !== "default" &&
			!isOwnEnumerablePath(discriminant.path, data)
		) {
			const fallback = discriminant.cases.default as BaseRoot
			return fallback.checksCtx ?
					allowsInBranch(ctx as Traversal, fallback, data)
				:	fallback.tAllows(data, ctx)
		}
		return false
	}

	tApply(data: unknown, ctx: InternalTraversal): void {
		const discriminant = this.discriminant
		if (discriminant) {
			const value = valueAtPath(discriminant.path, data)
			const k = caseKeyOf(discriminant, value)
			const caseNode = discriminant.cases[k]
			if (caseNode === true) return
			if (caseNode === undefined) {
				this.applyMiss(data, ctx, value)
				return
			}
			if (k === "default") {
				this.applyDefault(data, ctx, value)
				return
			}
			if (
				discriminant.ownEnumerableDefault &&
				!isOwnEnumerablePath(discriminant.path, data) &&
				allowsInBranch(ctx, discriminant.cases.default as BaseRoot, data)
			)
				return
			const member = discriminant.members?.[k]
			if (member) applyMember(caseNode, data, ctx, member)
			else caseNode.tApply(data, ctx)
			return
		}
		this.applyBranches(data, ctx)
	}

	// a discriminant that can't be read from data tells no branch apart
	applyMiss(data: unknown, ctx: InternalTraversal, value: unknown): boolean {
		if (this.missLists || !readsPath(this.discriminant!.path, data))
			this.applyBranches(data, ctx)
		else this.errorFromMiss(ctx, data, value)
		return !ctx.failFast
	}

	// the branches without the discriminant fail beside its miss
	applyDefault(data: unknown, ctx: InternalTraversal, value: unknown): boolean {
		ctx.pushBr()
		applyMember(this.discriminant!.cases.default as BaseRoot, data, ctx)
		const failed = ctx.popBr()!.error as ArkError | undefined
		if (!failed) return true
		if (this.missLists || !readsPath(this.discriminant!.path, data))
			this.applyBranches(data, ctx)
		else {
			ctx.pushBr()
			this.errorFromMiss(ctx, data, value)
			const miss = ctx.popBr()!.error as ArkError
			errorFromUnion(ctx, [miss, failed], this.meta, data)
		}
		return !ctx.failFast
	}

	private errorFromMiss(
		ctx: InternalTraversal,
		data: unknown,
		value: unknown
	): ArkError {
		const path = this.missPath
		const absent = value === undefined && isAbsent(path, data)
		return errorFromNodeAt(
			ctx,
			this.missContexts[absent ? 1 : 0],
			path,
			path.length ? value : data
		)
	}

	// built once, as a node's is, so its errors share a builder
	private get missContexts(): omit<DiscriminantErrorContext, "data">[] {
		return (this.c.missContexts ??= [false, true].map(
			(absent): omit<DiscriminantErrorContext, "data"> => ({
				code: "discriminant",
				...this.discCases,
				onKey: this.missPath.length !== 0,
				absent,
				description: this.discDesc,
				meta: this.discMeta
			})
		))
	}

	applyBranches(data: unknown, ctx: InternalTraversal): void {
		const errors: ArkError[] = []
		for (let i = 0; i < this.branches.length; i++) {
			const branch = this.branches[i]
			ctx.pushBr()
			applyMember(branch, data, ctx)
			if (!ctx.hasError()) {
				ctx.popBr()
				return
			}
			errors.push(ctx.popBr()!.error as ArkError)
		}
		errorFromUnion(ctx, errors, this.meta, data)
	}

	tTransform(data: unknown, ctx: InternalTraversal): unknown {
		// the case it picks can differ from the first branch allowing data
		const discriminant = this.discriminant
		if (discriminant) {
			const k = caseKeyOf(discriminant, valueAtPath(discriminant.path, data))
			const caseNode = discriminant.cases[k]
			if (
				discriminant.ownEnumerableDefault &&
				k !== "default" &&
				caseNode !== true &&
				!isOwnEnumerablePath(discriminant.path, data) &&
				(!caseNode || !allowsInBranch(ctx, caseNode, data))
			) {
				const fallback = discriminant.cases.default as BaseRoot
				if (allowsInBranch(ctx, fallback, data))
					return fallback.tfs ? transform(ctx, fallback, data) : data
			}
			if (caseNode === true || !caseNode?.tfs) return data
			const member = discriminant.members?.[k]
			return member ?
					transformResolution(
						ctx,
						member.id,
						data,
						caseNode.tTransform!,
						caseNode
					)
				:	transform(ctx, caseNode, data)
		}
		if (this.keepsAny) return this.tfKept(data, ctx)
		// Apply also takes the first valid branch
		for (let i = 0; i < this.branches.length; i++) {
			const branch = this.branches[i]
			if (allowsInBranch(ctx, branch, data))
				return branch.tfs ? transform(ctx, branch, data) : data
		}
		return this.tfCtx ? data : unset
	}

	/** transforms data by each joined branch allowing it */
	private tfKept(data: unknown, ctx: InternalTraversal): unknown {
		// each branch is checked before any transforms, as one writing a builtin
		// in place could delete a key another requires
		const allowing: BaseRoot[] = []
		for (let i = 0; i < this.branches.length; i++) {
			const branch = this.branches[i]
			if (!allowsInBranch(ctx, branch, data)) continue
			// one that deletes nothing keeps all the others do
			if (!branch.tfs) return data
			// any other allowing data transforms it the same
			if (!this.joined.has(branch)) return transform(ctx, branch, data)
			allowing.push(branch)
		}
		if (!allowing.length) return this.tfCtx ? data : unset
		return transformKept(
			data,
			ctx,
			allowing.map(branch => branch.tTransform!),
			allowing
		)
	}

	jsCond(js: NodeCompiler, data: string): string | undefined {
		if (
			(js.trav !== "Allows" || js.shortest) &&
			this.isBoolean &&
			this.branches[0].is("unit") &&
			this.branches[1].is("unit")
		)
			return `typeof ${data} === "boolean"`
		if (this.branches.length > maxInlinedBranches) return
		const conditions: string[] = []
		for (const branch of this.branches) {
			const condition = branch.jsCond?.(js, data)
			if (condition === undefined) return
			conditions.push(condition.includes("&&") ? `(${condition})` : condition)
		}
		return conditions.join(" || ") || "false"
	}

	override jsAllowsCond(js: NodeCompiler, data: string): string | undefined {
		if (
			js.trav !== "Allows" ||
			js.shortest ||
			this.hasAlias ||
			this.checksCtx ||
			this.allowsCtx
		)
			return undefined
		if (
			this.isBoolean &&
			this.branches[0].is("unit") &&
			this.branches[1].is("unit")
		)
			return `${data} === true || ${data} === false`
		const direct = this.jsCond(js, data)
		if (direct !== undefined) return direct
		if (this.branches.length > maxInlinedBranches) return undefined
		if (
			this.discriminant &&
			!(this.discriminant.kind === "domain" && this.branches.length === 2)
		)
			return undefined
		const branches =
			this.discriminant ?
				this.branches[1].is("unit") ?
					[this.branches[1], this.branches[0]]
				:	this.branches
			:	this.branches
		const conditions: string[] = []
		for (const branch of branches) {
			const condition =
				branch.jsCond?.(js, data) ?? branch.jsAllowsCond?.(js, data)
			if (condition === undefined) return undefined
			conditions.push(
				condition.includes("&&") || condition.includes("||") ?
					`(${condition})`
				:	condition
			)
		}
		return conditions.join(" || ") || "false"
	}

	compile(js: NodeCompiler): void {
		if (js.trav === "Apply" && js.enumApply) {
			const call = js.enumApply(this)
			if (call !== undefined) {
				js.return(call)
				return
			}
		}
		const discriminant = this.discriminant
		if (!discriminant) return this.jsIndisc(js)
		// two branches of different domains are checked in turn, a unit first
		if (
			js.trav === "Allows" &&
			discriminant.kind === "domain" &&
			this.branches.length === 2
		) {
			const [a, b] = this.branches
			return this.jsIndisc(js, b.is("unit") ? [b, a] : [a, b])
		}

		// we need to access the path as optional so we don't throw if it isn't present
		const value = `data${discriminant.path.map(k => js.prop(k, true)).join("")}`
		const cases = discriminant.cases
		const fallback =
			discriminant.ownEnumerableDefault ?
				(cases.default as BaseRoot)
			:	undefined
		const ownEnumGuard =
			fallback ?
				`!${compileOwnEnumerablePath(js, discriminant.path)}`
			:	undefined
		const fallbackAllows =
			fallback ? jsAllowsInBranch(js, fallback, { kind: "Allows" }) : undefined
		const written: SwitchCase[] = []
		const caseBodies = new Map<number, (js: NodeCompiler) => unknown>()
		for (const k in cases) {
			const v = cases[k]
			// a case transforming nothing returns data as the switch's end does
			if (
				js.trav === "Transform" &&
				(v === true || !v.tfs) &&
				!("default" in cases)
			)
				continue
			const caseCondition =
				k === "default" ? k
				: k.startsWith(registeredPrefix) ?
					`case ${js.ref($ark[k.slice(registeredPrefix.length)] as never)}`
				:	`case ${k}`
			const member = discriminant.members?.[k]
			let caseResult: string
			if (js.trav === "Transform") {
				const caseTf =
					v !== true && v.tfs ? invokeTransform(js, v, member) : "data"
				if (
					fallback &&
					k !== "default" &&
					v !== true &&
					(v.tfs || fallback.tfs)
				) {
					const vAllows = jsAllowsInBranch(js, v, { kind: "Allows" })
					const fallbackTf =
						fallback.tfs ? invokeTransform(js, fallback) : "data"
					caseResult = `(${ownEnumGuard} && !(${vAllows}) && ${fallbackAllows}) ? ${fallbackTf} : ${caseTf}`
				} else caseResult = caseTf
			} else if (v === true) caseResult = "true"
			else if (js.trav !== "Apply") {
				const isInlinableBranch =
					!js.shortest &&
					!fallback &&
					v.is("intersection") &&
					!v.basis &&
					!v.preStruct.length &&
					!v.inner.predicate &&
					!v.tfs &&
					!v.hasAlias &&
					v.structure &&
					!v.structure.index &&
					!v.structure.sequence &&
					!v.structure.undeclared &&
					v.structure.allowsProps.length > 0 &&
					v.structure.allowsProps.length <= 4
				let inlineBranch: string | undefined
				if (isInlinableBranch) {
					const props = v.structure!.allowsProps
					const needsBlock =
						discriminant.kind !== "domain" &&
						props.some(
							p =>
								!p.allowsWithoutKeyIn ||
								(p.value.is("intersection") &&
									(p.value.jsAllowsCond !== undefined ||
										p.value.inlinableVariadicAllows !== undefined)) ||
								(p.value.is("union") &&
									p.value.jsAllowsCond?.(js, "_") !== undefined) ||
								(p.value.jsCond !== undefined && !isSingleReadCond(p.value))
						)
					if (needsBlock) {
						caseBodies.set(written.length, caseJs => {
							const rem = compilePropsAllows({
								js: caseJs,
								props,
								onBreak: () => caseJs.return(false),
								onReturnFail: () => caseJs.return(false)
							})
							return caseJs.return(rem.join(" && ") || "true")
						})
						inlineBranch = ""
					} else
						inlineBranch = props.map(p => `(${js.condition(p)})`).join(" && ")
				}
				caseResult =
					fallback && k !== "default" ?
						`(${jsAllowsInBranch(js, v)}) || (${ownEnumGuard} && ${fallbackAllows})`
					:	(inlineBranch ?? js.inv(v))
			} else if (k === "default") {
				caseResult =
					js.defaultFails?.(this, v) ??
					`${js.ref(this)}.applyDefault(data, ctx, ${value})`
			} else {
				const applyCase = member ? js.applyMember(v, member) : js.inv(v)
				// a cycle member is applied as `enter ?? exit`, which can't be an
				// operand of `||` unless it's parenthesized
				caseResult =
					!fallback ? applyCase
					: member?.hasAlias ?
						`(${ownEnumGuard} && ${fallbackAllows}) || (${applyCase})`
					:	`(${ownEnumGuard} && ${fallbackAllows}) || ${applyCase}`
			}
			written.push([caseCondition, caseResult])
		}
		const otherwise =
			js.trav === "Allows" ? "false"
			: js.trav === "Transform" ? "data"
			: (js.missFails?.(this) ??
				`${js.ref(this)}.applyMiss(data, ctx, ${value})`)
		// an Apply of one domain or a unit it allows, as `T | null`, needn't switch
		if (
			js.trav === "Apply" &&
			discriminant.kind === "domain" &&
			written.length === 2
		) {
			const unitIndex = written.findIndex(
				([label, result]) =>
					result === "true" &&
					(label === `case "null"` || label === `case "undefined"`)
			)
			const [label, result] = written[1 - unitIndex] ?? []
			if (
				unitIndex !== -1 &&
				label !== `case "object"` &&
				label !== `case "null"` &&
				label !== "default"
			) {
				js.return(
					`${value} === ${written[unitIndex][0].slice(6, -1)} || (typeof ${value} === ${label!.slice(5)} ? ${result} : ${otherwise})`
				)
				return
			}
		}
		if (caseBodies.size && discriminant.kind !== "domain") {
			js.block(`switch (${value})`, () => {
				for (const [i, [label, returned]] of written.entries()) {
					const body = caseBodies.get(i)
					if (body) {
						js.block(`${label}:`, () => (body(js), js))
						continue
					}
					const next = written[i + 1]
					const fallsThrough =
						!caseBodies.has(i + 1) &&
						label !== "default" &&
						next?.[0] !== "default" &&
						next?.[1] === returned
					js.line(fallsThrough ? `${label}:` : `${label}: return ${returned}`)
				}
				return js
			}).return(otherwise)
			return
		}
		js.switch(
			discriminant.kind === "domain" ?
				compileDomainOf(
					value,
					written.map(([label]) => label)
				)
			:	value,
			written,
			otherwise
		)
	}

	/** writes the check of branches no discriminant tells apart */
	private jsIndisc(js: NodeCompiler, branches = this.branches): void {
		if (js.trav === "Apply" && !this.hasAlias && isDecidedByAllows(this)) {
			for (const branch of this.branches) {
				js.if(
					branch.jsCond?.(js, "data") ?? js.inv(branch, { kind: "Allows" }),
					() => js.return(true)
				)
			}
			js.return(
				js.unionFails?.(this) ??
					`!ctx.failsUnion([${this.branches.map(branch => js.traversal(branch, "Apply")).join(", ")}], ${js.site(this)}, data)`
			)
		} else if (js.trav === "Apply") {
			js.const("errors", "[]")
			for (const branch of this.branches) {
				js.line("ctx.pushBr()")
					.line(js.applyMember(branch))
					.if("!ctx.hasError()", () => js.line("ctx.popBr()").return(true))
					.line("errors.push(ctx.popBr().error)")
			}
			if (js.listedFails) js.return(js.listedFails(this))
			else {
				js.line(
					`${js.ref(errorFromUnion)}(ctx, errors, ${js.ref(this.meta)}, data)`
				).return("!ctx.failFast")
			}
		} else if (js.trav === "Allows") {
			if (
				!js.shortest &&
				!this.hasAlias &&
				!this.allowsCtx &&
				!this.checksCtx &&
				branches.length >= 2 &&
				branches.length <= maxInlinedBranches &&
				branches.every(isSimpleObjectBranch)
			) {
				const firstKey = branches[0].structure.allowsProps[0].key
				const branchExprs = branches.map(branch => {
					const conds = branch.structure.allowsProps.map(prop =>
						prop.value.jsCond!(js, `data${js.prop(prop.key)}`)!
					)
					return conds.length === 1 ? conds[0] : `(${conds.join(" && ")})`
				})
				js.block("switch (data)", () =>
					js
						.line("case null: case undefined: break")
						.line("default:")
						.line(`data${js.prop(firstKey)}`)
						.if(
							`${objectCondition} && (${branchExprs.map(c => `(${c})`).join(" || ")})`,
							() => js.return(true)
						)
				).return(false)
				return
			}
			for (const branch of branches) {
				js.if(
					(branch.checksCtx ? undefined : branch.jsCond?.(js, "data")) ??
						jsAllowsInBranch(js, branch),
					() => js.return(true)
				)
			}
			js.return(false)
		} else {
			// unless it requires ctx, a root checks for unset instead of calling its Allows
			const disallowed = this.tfCtx ? "data" : compileSerializedValue(unset)
			if (this.keepsAny) js.const("allowing", "[]")
			for (const branch of this.branches) {
				js.if(
					branch.jsCond?.(js, "data") ?? js.inv(branch, { kind: "Allows" }),
					() =>
						// each joined branch is checked before any transforms, as tfKept does
						branch.tfs && this.joined.has(branch) ?
							js.line(`allowing.push(${js.traversal(branch, "Transform")})`)
						:	js.return(branch.tfs ? invokeTransform(js, branch) : "data")
				)
			}
			js.return(
				this.keepsAny ?
					`allowing.length ? ${js.ref(transformKept)}(data, ctx, allowing) : ${disallowed}`
				:	disallowed
			)
		}
	}

	get nestedExpr(): string {
		// boolean and never are already single keywords
		return this.isBoolean || this.isNever() ?
				this.expression
			:	`(${this.expression})`
	}
}

export const Union = {
	impl: implementation,
	Node: UnionNode
}

const maxInlinedBranches = 4

const isInlineUnionObjProp = (prop: Prop.Node): boolean =>
	prop.allowsWithoutKeyIn &&
	typeof prop.key !== "symbol" &&
	isSingleReadCond(prop.value) &&
	(prop.value.is("domain") ||
		(prop.value.is("union") && prop.value.isBoolean) ||
		(prop.value.is("unit") && typeof prop.value.unit !== "symbol"))

const isSimpleObjectBranch = (
	branch: BaseRoot
): branch is IntersectionNode & { structure: StructureNode } =>
	branch.is("intersection") &&
	branch.inner.domain?.domain === "object" &&
	!branch.preStruct.length &&
	!branch.inner.predicate &&
	!branch.tfs &&
	!branch.hasAlias &&
	!branch.allowsCtx &&
	!!branch.structure &&
	!branch.structure.index &&
	!branch.structure.sequence &&
	!branch.structure.undeclared &&
	branch.structure.allowsProps.length > 0 &&
	branch.structure.allowsProps.length <= 3 &&
	branch.structure.allowsProps.every(isInlineUnionObjProp)

const noneJoined: ReadonlySet<BaseRoot> = new Set()

const joinedOf = (node: UnionNode): ReadonlySet<BaseRoot> => {
	// an ordered union transforms by the first branch allowing data, and without
	// a set engine no union's branches were found to overlap
	if (node.ordered || !node.alters || !$ark.sets) return noneJoined
	const joinable: BaseRoot[] = node.branches.filter(
		branch => branch.deletesOnly
	)
	let joined: Set<BaseRoot> | undefined
	for (let i = 0; i < joinable.length - 1; i++) {
		const l = joinable[i]
		for (let j = i + 1; j < joinable.length; j++) {
			const r = joinable[j]
			if (
				(l.alters || r.alters) &&
				!l.sameMorphs(r) &&
				!($ark.sets.intersect(l._in, r._in, node.$) instanceof Disjoint)
			)
				(joined ??= new Set()).add(l).add(r)
		}
	}
	return joined ?? noneJoined
}

// a function's is "object"; without an object case, any but null's is its typeof
export const compileDomainOf = (
	value: string,
	labels: readonly string[]
): string =>
	labels.includes(`case "object"`) ?
		`typeof ${value} === "object" ? ${value} === null ? "null" : "object" : typeof ${value} === "function" ? "object" : typeof ${value}`
	: labels.includes(`case "null"`) ?
		`${value} === null ? "null" : typeof ${value}`
	:	`typeof ${value}`

// an intersection binds more tightly than a union, so it never needs parens
const expressBranch = (branch: Union.ChildNode): string =>
	branch.is("intersection") ? branch.expression : branch.nestedExpr

const propIsEnumerable = Object.prototype.propertyIsEnumerable

const isOwnEnumerablePath = (
	path: readonly PropertyKey[],
	data: unknown
): boolean => {
	let cur: unknown = data
	for (let i = 0; i < path.length; i++) {
		if (!hasDomain(cur, "object")) return false
		const k = path[i]
		if (!propIsEnumerable.call(cur, k)) return false
		cur = (cur as Record<PropertyKey, unknown>)[k]
	}
	return true
}

// an error a branch's predicate adds through ctx fails only that branch
const jsAllowsInBranch = (
	js: NodeCompiler,
	branch: BaseRoot,
	opts?: InvokeOptions
): string =>
	branch.checksCtx ?
		`${js.ref(allowsInBranchBy)}(ctx, ${js.traversal(branch, "Allows")}, data)`
	:	js.inv(branch, opts)

const compileOwnEnumerablePath = (
	js: NodeCompiler,
	path: readonly PropertyKey[]
): string => {
	const checks: string[] = []
	let cur = "data"
	for (let i = 0; i < path.length; i++) {
		const k = path[i]
		const keyExpr = typeof k === "symbol" ? js.ref(k) : JSON.stringify(k)
		checks.push(
			`${cur} !== null && (typeof ${cur} === "object" || typeof ${cur} === "function") && Object.prototype.propertyIsEnumerable.call(${cur}, ${keyExpr})`
		)
		cur = `${cur}${js.prop(k)}`
	}
	return `(${checks.join(" && ")})`
}

const readsPath = (path: array<PropertyKey>, data: unknown): boolean => {
	let parent: any = data
	for (const k of path) {
		if (
			typeof k === "number" ? !Array.isArray(parent) : Object(parent) !== parent
		)
			return false
		parent = parent[k]
	}
	return true
}

const quotedDomain: Record<Domain, string> = {
	bigint: '"bigint"',
	boolean: '"boolean"',
	null: '"null"',
	number: '"number"',
	object: '"object"',
	string: '"string"',
	symbol: '"symbol"',
	undefined: '"undefined"'
}

const caseKeyOf = (discriminant: Discriminant, value: unknown): string => {
	const k =
		discriminant.kind === "domain" ?
			quotedDomain[domainOf(value)]
		:	unitKeyOf(value)
	return k !== undefined && discriminant.cases[k] !== undefined ? k : "default"
}

// object and symbol units are registered, so an unregistered value matches none
const unitKeyOf = (value: unknown): string | undefined => {
	if (!hasDomain(value, "object") && typeof value !== "symbol")
		return serializePrimitive(value as SerializablePrimitive)
	const name = registeredNameOf(value)
	return name && reference(name)
}

const registeredPrefix = `${registryName}.`

export type DiscriminantCases = {
	[kind in DiscriminantKind]: Pick<
		DiscriminantErrorContextOf<kind>,
		"discriminantKind" | "cases"
	>
}[DiscriminantKind]

export type DomainCase = Domain | "Array"

const casesOf = (discriminant: Discriminant): DiscriminantCases => {
	const keys = Object.keys(discriminant.cases).filter(k => k !== "default")
	return discriminant.kind === "domain" ?
			{
				discriminantKind: "domain",
				cases: Object.freeze(
					keys.map(k =>
						k === '"object"' && isArrayCase(discriminant.cases[k]) ?
							"Array"
						:	(k.slice(1, -1) as Domain)
					)
				)
			}
		:	{ discriminantKind: "unit", cases: Object.freeze(keys.map(unitOf)) }
}

// a description someone wrote, not a keyword's phrase or a default
const isAuthored = (node: { meta: ArkEnv.meta }): boolean =>
	node.meta.description !== undefined && node.meta.keyword === undefined

const isArrayCase = (caseNode: BaseRoot | true): boolean =>
	caseNode !== true && caseNode._in.extends($ark.kw.Array.internal)

/**
 * @internal a union's meta, labeled as its branches are where it has no
 * label of its own: a value each branch labels alike is labeled so, as each
 * would say, whether it fails at its discriminant or its key is missing
 */
export const metaLabeledAlike = (
	meta: ArkEnv.meta,
	branches: readonly BaseRoot[]
): ArkEnv.meta => {
	if (meta.label !== undefined) return meta
	const label = branches[0]?.meta.label
	return (
			label === undefined ||
				branches.some(branch => branch.meta.label !== label)
		) ?
			meta
		:	{ ...meta, label }
}

const metaAtDiscriminant = (
	meta: ArkEnv.meta,
	path: array<PropertyKey>,
	branches: readonly BaseRoot[]
): ArkEnv.meta => {
	if (path.length === 0) return metaLabeledAlike(meta, branches)
	// the key it misses isn't the value a label names
	const { expected, actual, label, ...rest } = meta
	return rest
}

const unitOf = (k: string): unknown =>
	k.startsWith(registeredPrefix) ? $ark[k.slice(registeredPrefix.length)]
	: k.endsWith("n") ? BigInt(k.slice(0, -1))
	: k === "undefined" ? undefined
	: k.endsWith("Infinity") ? Number(k)
	: JSON.parse(k)

// a branch whose transform doesn't require ctx returns its errors rather than adding them
const invokeTransform = (
	js: NodeCompiler,
	branch: BaseRoot,
	member?: BaseRoot
): string =>
	member ?
		`${js.ref(transformResolution)}(ctx, "${js.nameOf(member.id)}", data, ${js.refToId(branch.id, { kind: "Transform" })})`
	: js.needsCtx && returnsTransformErrors(branch) ?
		`${js.ref(transformed)}(ctx, ${js.inv(branch)}, data)`
	:	js.inv(branch)

export type CaseKey<kind extends DiscriminantKind = DiscriminantKind> =
	DiscriminantKind extends kind ? string : DiscriminantKinds[kind] | "default"

export type DiscriminantLocation<
	kind extends DiscriminantKind = DiscriminantKind
> = {
	path: PropertyKey[]
	/** the discriminant's path as optional-chained property accesses */
	pathStr: string
	kind: kind
}

export interface Discriminant<
	kind extends DiscriminantKind = DiscriminantKind
> extends DiscriminantLocation<kind> {
	cases: DiscriminatedCases<kind>
	// the cyclic branch a case was pruned from, entered in its place
	members?: { [caseKey in CaseKey<kind>]?: BaseRoot }
	// whether a default branch was excluded from a case solely via own-enumerable-only checks
	ownEnumerableDefault?: true
}

export type CaseContext = {
	branchIndices: number[]
	condition: nodeOfKind<DiscriminantKind> | Domain.Enumerable
}

export type CaseDiscriminant = nodeOfKind<DiscriminantKind> | Domain.Enumerable

export type DiscriminatedCases<
	kind extends DiscriminantKind = DiscriminantKind
> = {
	[caseKey in CaseKey<kind>]: BaseRoot | true
}

export type DiscriminantKinds = {
	domain: Domain
	unit: SerializedPrimitive | RegisteredReference
}

export type DiscriminantKind = show<keyof DiscriminantKinds>
