import {
	domainDescriptions,
	printable,
	throwInternalError,
	throwParseError,
	type array,
	type join
} from "@ark/util"
import {
	ioOf,
	referencesWithoutCases,
	writeInnerJson,
	type BaseNode
} from "../node.ts"
import type { NodeCompiler } from "../shared/compile.ts"
import type { declareNode } from "../shared/declare.ts"
import {
	implementNode,
	type nodeImplementationOf
} from "../shared/implement.ts"
import {
	aliasVisits,
	applyResolution,
	enterResolution,
	exitResolution,
	maxAliasDepth,
	maxAliasVisits,
	transformResolution,
	type AliasDepth,
	type InternalTraversal
} from "../shared/traversal.ts"
import { $ark, nodesById, type NodeId } from "../shared/registry.ts"
import {
	assertUnchecked,
	hasArkKind,
	inProgress,
	isIoFinal,
	isResolutionFinal,
	leaveResolution,
	ownUnchecked
} from "../shared/utils.ts"
import { BaseRoot } from "./root.ts"

export const writeUnresolvableMessage = <token extends string>(
	token: token
): writeUnresolvableMessage<token> => `'${token}' is unresolvable`

export type writeUnresolvableMessage<token extends string> =
	`'${token}' is unresolvable`

export declare namespace Alias {
	export interface Inner<alias extends string = string> {
		readonly reference: alias
		readonly resolve?: () => BaseRoot
		readonly operator?: string
		readonly operands?: readonly BaseRoot[]
	}

	export interface Declaration extends declareNode<{
		kind: "alias"
		inner: Inner
	}> {}

	export type Node = AliasNode
}

const implementation: nodeImplementationOf<Alias.Declaration> =
	implementNode<Alias.Declaration>({
		kind: "alias",
		ownErr: false,
		bareKey: "reference",
		keys: {
			reference: {
				serialize: s => {
					const referenced = nodesById.get(s)
					if (hasArkKind(referenced, "root")) return referenced.json
					return s.startsWith("$") ? s : `$ark.${s}`
				}
			},
			resolve: {
				serialize: () => null
			},
			operator: {},
			operands: {
				child: false,
				serialize: () => null
			}
		},
		fixJson: json => ({ reference: json.reference }),
		defaults: {
			description: node => node.expression
		}
	})

export class AliasNode extends BaseRoot<Alias.Declaration> {
	readonly expression: string

	/** strong reference to the resolved root so cyclic graphs collect as one unit */
	get target(): BaseRoot | undefined {
		return this.c.aliasTarget
	}

	set target(node: BaseRoot | undefined) {
		this.c.aliasTarget = node
	}

	constructor(...args: ConstructorParameters<typeof BaseRoot>) {
		super(...args)
		// written now, so a later resolution stays a reference
		this.c.fullJson = writeInnerJson(this)
		this.expression = expressionOf(this)
		const referenced = nodesById.get(this.reference)
		if (hasArkKind(referenced, "context")) {
			referenced.isReferencedById = true
			;(referenced.aliases ??= []).push(this)
			if (!referenced.alias && !this.operator)
				referenced.isReferencedAsThis = true
		} else if (hasArkKind(referenced, "root")) this.target = referenced
	}
	readonly structure = undefined
	// Allows bounds only aliases referencing their definition while it's parsed
	closes = true

	get resolution(): BaseRoot {
		if (this.c.resolution) return this.c.resolution
		if (resolvingAliases.includes(this)) {
			const names = resolvingAliases.map(aliasNameOf)
			const cycle = names.slice(names.lastIndexOf(aliasNameOf(this)))
			const start = cycle.indexOf([...cycle].sort()[0])
			const path = [...cycle.slice(start), ...cycle.slice(0, start)]
			return throwParseError(writeShallowCycleErrorMessage(path[0], path))
		}
		const isFinal = isResolutionFinal()
		const readsIo =
			isIoFinal() &&
			(this.isIo ||
				hasArkKind(nodesById.get(this.reference) ?? this.target, "root"))
		resolvingAliases.push(this)
		inProgress.resolutions++
		inProgress.cyclic++
		if (readsIo) inProgress.ioReads++
		let resolution: BaseRoot
		let resolved = false
		try {
			resolution = this._resolve()
			if (resolution.is("alias")) resolution = resolution.resolution
			if (this.resolve) resolution.c.isAliasResolution = true
			if (
				this.resolve || (!this.c.aliasResolve && this.reference[0] !== "$") ?
					isFinal
				:	this.$.resolved
			) {
				this.c.resolution = resolution
				// kept before what's waiting to be checked is, here or by whatever
				// is resolving it, so if that fails or is discarded it's resolved,
				// and checked, again rather than read as if it had passed
				ownUnchecked(() => {
					this.c.resolution = undefined
				})
			}
			resolved = true
		} finally {
			resolvingAliases.pop()
			leaveResolution(resolved)
			if (readsIo) inProgress.ioReads--
		}
		assertUnchecked()
		return resolution
	}

	protected _resolve(): BaseRoot {
		if (this.resolve) return this.resolve()
		if (this.c.aliasResolve) return this.c.aliasResolve()
		if (this.reference[0] === "$")
			return this.$.resolveRoot(this.reference.slice(1))

		const id = this.reference as NodeId

		let resolution = nodesById.get(id) ?? this.target
		if (hasArkKind(resolution, "context") && resolution.alias) {
			return resolution.phase === "member" ?
					resolution.resolution!
				:	resolution.$.resolveRoot(resolution.alias)
		}
		const seen: NodeId[] = []
		while (hasArkKind(resolution, "context")) {
			if (seen.includes(resolution.id)) {
				return throwParseError(
					writeShallowCycleErrorMessage(resolution.id, seen)
				)
			}

			seen.push(resolution.id)
			resolution = nodesById.get(resolution.id)
		}
		if (resolution === undefined && !seen.length)
			return throwParseError(writeUnresolvableMessage(this.reference))
		if (!hasArkKind(resolution, "root")) {
			return throwInternalError(`Unexpected resolution for reference ${this.reference}
Seen: [${seen.join("->")}] 
Resolution: ${printable(resolution)}`)
		}
		this.target = resolution
		return resolveShallowAliases(resolution)
	}

	get isIo(): boolean {
		return this.operator === "In" || this.operator === "Out"
	}

	get hasResolvableOperands(): boolean {
		return this.operands!.every(isResolvable)
	}

	operandsBesides(node: BaseNode): BaseRoot[] | undefined {
		if (this.operator !== "&") return
		const others = this.operands!.filter(
			operand => identityOf(operand) !== identityOf(node)
		)
		return others.length < this.operands!.length ? others : undefined
	}

	get brief(): string {
		return isResolutionFinal() ?
				this.resolution.brief
			:	domainDescriptions.object
	}

	override getIo(ioKind: "in" | "out"): BaseRoot {
		if (!isIoFinal() || !this.tfs) return this
		const operator = ioKind === "in" ? "In" : "Out"
		return this.$.lazilyResolve(
			() => {
				const aliases: AliasNode[] = [this]
				let io = ioOf(this.resolution, ioKind)
				while (io.is("alias") && io.operator === operator) {
					const aliased = io.operands![0] as AliasNode
					if (aliases.includes(aliased)) return $ark.kw.never.internal
					aliases.push(aliased)
					io = ioOf(aliased.resolution, ioKind)
				}
				return io
			},
			`${operator}<${identityOf(this)}>`,
			operator,
			[this]
		)
	}

	get nestedExpr(): string {
		if (this.operator === "&" || this.operator === "=>")
			return `(${this.expression})`
		const referenced = nodesById.get(this.reference) ?? this.target
		return (
				referenced !== this &&
					hasArkKind(referenced, "root") &&
					referenced.expression === this.expression
			) ?
				referenced.nestedExpr
			:	this.expression
	}

	tAllows(data: unknown, ctx: InternalTraversal | AliasDepth): boolean {
		if (!this.closes) return this.resolution.tAllows(data, ctx)
		if (typeof ctx === "number") {
			if (ctx < maxAliasDepth && ++aliasVisits.count <= maxAliasVisits)
				return this.resolution.tAllows(data, ctx + 1)
			const tracked = aliasVisits.exceed(data)
			if (!tracked) return false
			ctx = tracked
		}
		return (
			enterResolution(ctx, this.resolution.id, data) ??
			exitResolution(ctx, this.resolution.tAllows(data, ctx))
		)
	}

	tApply(data: unknown, ctx: InternalTraversal): void {
		const resolution = this.resolution
		applyResolution(resolution.id, resolution, data, ctx)
	}

	tTransform(data: unknown, ctx: InternalTraversal): unknown {
		return transformResolution(
			ctx,
			this.resolution.id,
			data,
			this.resolution.tTransform!,
			this.resolution
		)
	}

	compile(js: NodeCompiler): void {
		const resolution = this.resolution
		const id = resolution.id
		if (js.trav === "Transform") {
			js.return(
				`${js.ref(transformResolution)}(ctx, "${js.nameOf(id)}", data, ${js.refToId(id, { kind: "Transform" })})`
			)
			return
		}
		if (js.trav === "Apply") {
			js.return(js.resolution(resolution, id))
			return
		}
		const traverse = js.inv(resolution)
		if (!this.closes) {
			js.return(traverse)
			return
		}
		const allows = js.refToId(id, { kind: "Allows" })
		const visits = js.ref(aliasVisits)
		js.if(`typeof ctx === "number"`, () =>
			js
				.if(
					`ctx < ${maxAliasDepth} && ++${visits}.count <= ${maxAliasVisits}`,
					() => js.return(`${allows}(data, ctx + 1)`)
				)
				.set("ctx", `${visits}.exceed(data)`)
				.if("!ctx", () => js.return("false"))
		)
		js.return(
			`${js.ref(enterResolution)}(ctx, "${js.nameOf(id)}", data) ?? ${js.ref(exitResolution)}(ctx, ${traverse})`
		)
	}
}

const expressionOf = (node: AliasNode): string => {
	if (node.operands) {
		const joinsOperands = node.operator === "&" || node.operator === "=>"
		const operands = node.operands.map(operand =>
			joinsOperands ? operand.nestedExpr
			: nestsOperations(operand) ? "..."
			: operand.expression
		)
		return joinsOperands ?
				operands.join(node.operator)
			:	`${node.operator}<${operands.join(", ")}>`
	}
	const referenced = nodesById.get(node.reference) ?? node.target
	if (hasArkKind(referenced, "root")) return referenced.expression
	if (!hasArkKind(referenced, "context")) return node.reference
	return referenced.alias ? `$${referenced.alias}` : (referenced.name ?? "this")
}

const operationsOf = (node: BaseRoot, seen: BaseRoot[] = []): AliasNode[] => {
	if (!node.hasAlias || seen.includes(node)) return []
	seen.push(node)
	const operations: AliasNode[] = []
	for (const reference of referencesWithoutCases(node)) {
		if (!reference.is("alias")) continue
		if (reference.operands) operations.push(reference)
		else {
			const referenced = nodesById.get(reference.reference) ?? reference.target
			if (hasArkKind(referenced, "root"))
				operations.push(...operationsOf(referenced, seen))
		}
	}
	return operations
}

const nestsOperations = (arg: BaseRoot): boolean =>
	operationsOf(arg).some(operation =>
		operation.operands!.some(operand => operationsOf(operand).length !== 0)
	)

const aliasNameOf = (node: AliasNode): string =>
	node.expression[0] === "$" ? node.expression.slice(1) : node.expression

const resolvingAliases: AliasNode[] = []

export const resolveShallowAliases = (node: BaseRoot): BaseRoot => {
	if (!node.topAlias) return node
	if (node.is("alias")) return node.resolution
	if (node.is("union")) {
		return node.$.node("union", {
			...node.inner,
			branches: node.branches.map(resolveShallowAliases),
			meta: node.meta
		} as never)
	}
	if (node.is("morph")) {
		return node.$.node("morph", {
			...node.inner,
			morphs:
				node.head ?
					[resolveShallowAliases(node.head), ...node.piped]
				:	node.morphs,
			meta: node.meta
		} as never)
	}
	return throwInternalError(
		`Unexpected shallow alias in ${node.kind} node ${node.expression}`
	)
}

export const identityOf = (node: BaseNode): string =>
	node.is("alias") ? node.reference : node.id

// the aliases isResolvable is following, so a shallow cycle back to one, which
// resolving it would report, ends the walk rather than repeating it
const followedAliases: AliasNode[] = []

export const isResolvable = (node: BaseRoot): boolean => {
	if (!node.topAlias) return true
	if (node.is("union")) return node.branches.every(isResolvable)
	if (node.is("morph")) return !node.head || isResolvable(node.head)
	if (
		!node.is("alias") ||
		resolvingAliases.includes(node) ||
		followedAliases.includes(node)
	)
		return false
	if (node.isIo) return isResolvable(node.operands![0])
	// a transform's alias resolves to what it transformed once the transform returns
	if (node.resolve && !node.operator) return isResolutionFinal()
	const referenced = nodesById.get(node.reference) ?? node.target
	if (!hasArkKind(referenced, "root")) return false
	followedAliases.push(node)
	try {
		return isResolvable(referenced)
	} finally {
		followedAliases.pop()
	}
}

export const writeShallowCycleErrorMessage = <
	name extends string,
	seen extends array<string>
>(
	name: name,
	seen: seen
): writeShallowCycleErrorMessage<name, seen> =>
	`Alias '${name}' has a shallow resolution cycle: ${[...seen, name].join("->")}` as never

export type writeShallowCycleErrorMessage<
	name extends string,
	seen extends array<string>
> = `Alias '${name}' has a shallow resolution cycle: ${join<[...seen, name], "->">}`

export const Alias = {
	impl: implementation,
	Node: AliasNode
}
