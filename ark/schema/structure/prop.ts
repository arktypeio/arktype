import { printable, type Key } from "@ark/util"
import { BaseConstraint } from "../constraint.ts"
import type { nodeOfKind } from "../kinds.ts"
import { flatRefsAt, type KeyOrKeyNode } from "../node.ts"
import type { VariadicAllowsInfo } from "../roots/intersection.ts"
import type { BaseRoot } from "../roots/root.ts"
import {
	compileSerializedValue,
	isDecidedByAllows,
	isSingleReadCond,
	type NodeCompiler
} from "../shared/compile.ts"
import type { RootKind } from "../shared/implement.ts"
import { $ark } from "../shared/registry.ts"
import {
	applyValue,
	type AliasDepth,
	type InternalTraversal
} from "../shared/traversal.ts"
import type { Optional } from "./optional.ts"
import type { Required } from "./required.ts"
import { compileVariadicAllowsLoop } from "./sequence.ts"

export declare namespace Prop {
	export type Kind = "required" | "optional"

	export type Node = nodeOfKind<Kind>

	export interface Inner {
		readonly key: Key
		readonly value: BaseRoot
	}

	export interface Declaration<kind extends Kind = Kind> {
		kind: kind
		prerequisite: object
		stacks: true
		childKind: RootKind
	}
}

export abstract class BaseProp<
	kind extends Prop.Kind = Prop.Kind
> extends BaseConstraint<
	kind extends "required" ? Required.Declaration : Optional.Declaration
> {
	get required(): boolean {
		return this.kind === "required"
	}

	get optional(): boolean {
		return this.kind === "optional"
	}

	get implied(): BaseRoot {
		return $ark.kw.object.internal
	}

	get serializedKey(): string {
		return compileSerializedValue(this.key)
	}

	/** its key as a path prints it, a symbol by its name */
	get keyStr(): string {
		return typeof this.key === "string" ?
				formatPropKey(this.key)
			:	printable(this.key)
	}

	protected override initFlat(): void {
		this.c.flatRefs = flatRefsAt(this.key, this.value)
		this.c.flatMorphs = []
	}

	protected override get foldPathKey(): KeyOrKeyNode {
		return this.key
	}

	override sameInner(r: BaseProp): boolean | undefined {
		if (this.key !== r.key) return false
		return (
				this.value === r.value &&
					(this.inner as Optional.Inner).default ===
						(r.inner as Optional.Inner).default &&
					this.hasDef() === r.hasDef()
			) ?
				true
			:	undefined
	}

	/** whether it's an optional prop with a default */
	hasDef(): this is Optional.Node.withDefault {
		return "default" in this.inner
	}

	/** whether data has a value at its key, which its value transforms and a default leaves alone */
	holdsValue(data: object): boolean {
		return this.key in data
	}

	/** writes whether `data` holds its key with a value */
	jsHoldsValue(js: NodeCompiler, data: string): string {
		return `${js.serialize(this.key)} in ${data}`
	}

	tAllows(data: object, ctx: InternalTraversal | AliasDepth): boolean {
		if (this.key in data) {
			if (typeof ctx !== "object")
				return this.value.tAllows((data as any)[this.key], ctx)
			ctx.path.push(this.key)
			const ok = this.value.tAllows((data as any)[this.key], ctx)
			ctx.path.pop()
			return ok
		}
		return this.optional
	}

	tApply(data: object, ctx: InternalTraversal): void {
		if (this.key in data) {
			ctx.path.push(this.key)
			applyValue(this.value, (data as any)[this.key], ctx)
			ctx.path.pop()
		} else if (this.is("required")) {
			ctx.path.push(this.key)
			ctx.nodeError(this.errorCtx, data)
			ctx.path.pop()
		}
	}

	compile(js: NodeCompiler): void {
		const expression = this.jsExpression(js)
		if (expression !== undefined) {
			js.return(expression)
			return
		}
		const key = js.serialize(this.key)
		js.if(`${key} in data`, () =>
			js.travKey(key, `data${js.prop(this.key)}`, this.value)
		)

		if (this.is("required")) {
			js.else(() =>
				js.trav === "Apply" ?
					js.if(js.error(this, key), () => js.return(false))
				:	js.return(false)
			)
		}

		js.return(true)
	}

	/** whether a required property's value rejects undefined in Allows without an explicit `key in data` check */
	get allowsWithoutKeyIn(): boolean {
		return (
			this.is("required") &&
			this.value.branches.every(branch => {
				// Allows checks a morph's input
				const input = branch.is("morph") ? branch.head : branch
				const basis = input?.is("intersection") ? input.basis : input
				return (
					!!basis?.isBasis() && !(basis.is("unit") && basis.unit === undefined)
				)
			})
		)
	}

	jsExpression(js: NodeCompiler): string | undefined {
		const key = js.serialize(this.key)
		const value = `data${js.prop(this.key)}`
		// a value no branch of which allows undefined fails a missing key too
		if (
			this.allowsWithoutKeyIn &&
			(js.trav === "Allows" || (!this.value.tfs && !this.value.entersAlias))
		) {
			if (js.trav === "Apply") {
				const enumHolds = js.requiredEnumHolds?.(this, key)
				if (enumHolds !== undefined) return enumHolds
				// a value a condition decides is checked by it before it's applied,
				// a union by its branches
				const condition =
					isDecidedByAllows(this.value) && this.value.jsCond?.(js, value)
				const site = condition && js.failingSiteOf?.(this)
				const fails =
					this.value.isBasis() ? `!${js.error(this, key, "data", value)}`
					: site ? `!${js.failsSite(site, "data", key, value)}`
					: js.passesIn(
							`${(condition && js.failingApplyOf?.(this.value)) || js.traversal(this.value, "Apply")}, data, ${js.applied(key, value, js.site(this))}`,
							{
								checked: !!condition,
								allows:
									condition || this.value.allowsCtx ?
										undefined
									:	js.allows(this.value, value)
							}
						)
				if (condition) return `${condition} || ${fails}`
				return fails
			}
			// a value whose predicates read ctx is checked at its key's path
			if (this.value.allowsCtx && this.value.checksCtx) return
			return (
				this.value.jsCond?.(js, value) ?? js.inv(this.value, { arg: value })
			)
		}
		const fails = js.keyFails(key, value, this.value)
		if (fails === undefined) return
		return (
			this.is("optional") ? js.optionalKeyHolds(key, fails)
			: js.trav === "Apply" ?
				js.requiredKeyHolds(key, fails, js.error(this, key))
			:	`${key} in data && !(${fails})`
		)
	}
}

export type PropsAllowsSpec = {
	js: NodeCompiler
	props: readonly Prop.Node[]
	read?: Prop.Node | undefined
	initialConds?: readonly string[] | undefined
	onBreak: () => unknown
	onReturnFail: () => unknown
}

const argSlot = "\0@ark_v@\0"

const bindArgRead = (
	cond: string,
	varName: string,
	rawExpr: string
): string => {
	const idx = cond.indexOf(argSlot)
	if (idx === -1) return cond
	const after = cond
		.slice(idx + argSlot.length)
		.split(argSlot)
		.join(varName)
	return `${cond.slice(0, idx)}(${varName} = ${rawExpr})${after}`
}

type PropAllowsStep = {
	prop: Prop.Node
	isRead: boolean
	rawExpr: string
	variadicSpec?: VariadicAllowsInfo | undefined
	singleCond?: string | undefined
	inlineCond?: string | undefined
}

/**
 * emits optimized Allows checks for props in speed builds, returning any trailing
 * un-flushed conjunction expressions to combine with subsequent checks or `return true`
 */
export const compilePropsAllows = ({
	js,
	props,
	read,
	initialConds = [],
	onBreak,
	onReturnFail
}: PropsAllowsSpec): string[] => {
	const inlineCondOf = (val: BaseRoot, arg: string): string | undefined =>
		val.jsAllowsCond?.(js, arg) ?? val.jsCond?.(js, arg)
	let needsV = false
	let needsA = false
	const steps: PropAllowsStep[] = props.map(prop => {
		const isRead = prop === read
		const rawExpr = isRead ? "_r" : `data${js.prop(prop.key)}`
		const val = prop.value
		const variadicSpec =
			val.is("intersection") ? val.inlinableVariadicAllows : undefined
		if (variadicSpec) {
			if (!isRead) needsA = true
			return { prop, isRead, rawExpr, variadicSpec }
		}
		if (val.allowsCtx && val.checksCtx) return { prop, isRead, rawExpr }
		if (isRead) {
			return {
				prop,
				isRead,
				rawExpr,
				inlineCond: inlineCondOf(val, "_r")
			}
		}
		if (
			val.jsCond &&
			isSingleReadCond(val) &&
			!val.jsAllowsCond?.(js, argSlot)
		) {
			return {
				prop,
				isRead,
				rawExpr,
				singleCond: val.jsCond(js, rawExpr)
			}
		}
		const inlineCond = inlineCondOf(val, argSlot)
		if (inlineCond !== undefined && inlineCond.includes(argSlot)) needsV = true
		return { prop, isRead, rawExpr, inlineCond }
	})
	const decls = [...(needsV ? ["_v"] : []), ...(needsA ? ["_a"] : [])]
	if (decls.length) js.line(`var ${decls.join(", ")}`)

	const conds = [...initialConds]
	const flushConds = () => {
		if (!conds.length) return
		js.if(`!(${conds.join(" && ")})`, () => (onBreak(), js))
		conds.length = 0
	}
	const emitStatementsFor = ({
		prop,
		isRead,
		rawExpr,
		variadicSpec,
		singleCond,
		inlineCond
	}: PropAllowsStep) => {
		const val = prop.value
		if (variadicSpec) {
			const arrExpr = isRead ? rawExpr : "_a"
			if (!isRead) js.set("_a", rawExpr)
			compileVariadicAllowsLoop({
				js,
				arrExpr,
				preConds: variadicSpec.preConds,
				variadic: variadicSpec.variadic,
				onArrFail: onBreak,
				onElemFail: onReturnFail
			})
			return
		}
		if (val.allowsCtx && val.checksCtx) {
			js.if(`!${js.inv(prop)}`, () => (onBreak(), js))
			return
		}
		if (singleCond !== undefined) {
			js.if(`!(${singleCond})`, () => (onBreak(), js))
			return
		}
		if (inlineCond !== undefined) {
			const bound = isRead ? inlineCond : bindArgRead(inlineCond, "_v", rawExpr)
			js.if(`!(${bound})`, () => (onBreak(), js))
			return
		}
		js.if(
			`!${js.inv(val, { arg: rawExpr, kind: "Allows" })}`,
			() => (onBreak(), js)
		)
	}
	for (const step of steps) {
		const { prop, isRead, rawExpr, variadicSpec, singleCond, inlineCond } = step
		const val = prop.value
		if (prop.allowsWithoutKeyIn) {
			if (variadicSpec) {
				if (!isRead && !variadicSpec.preConds.length) {
					conds.push(`Array.isArray(_a = ${rawExpr})`)
					flushConds()
					compileVariadicAllowsLoop({
						js,
						arrExpr: "_a",
						preConds: variadicSpec.preConds,
						variadic: variadicSpec.variadic,
						onArrFail: onBreak,
						onElemFail: onReturnFail,
						skipIsArray: true
					})
				} else {
					flushConds()
					emitStatementsFor(step)
				}
				continue
			}
			if (val.allowsCtx && val.checksCtx) {
				conds.push(`(${js.inv(prop)})`)
				continue
			}
			if (isRead) {
				conds.push(
					`(${inlineCond ?? js.inv(val, { arg: "_r", kind: "Allows" })})`
				)
				continue
			}
			if (singleCond !== undefined) {
				conds.push(`(${singleCond})`)
				continue
			}
			if (inlineCond !== undefined) {
				conds.push(`(${bindArgRead(inlineCond, "_v", rawExpr)})`)
				continue
			}
			conds.push(`(${js.inv(val, { arg: rawExpr, kind: "Allows" })})`)
			continue
		}
		if (!isRead && val.allowsCtx && val.checksCtx) {
			conds.push(`(${js.inv(prop)})`)
			continue
		}
		if (!isRead && prop.is("optional") && singleCond !== undefined) {
			const key = js.serialize(prop.key)
			conds.push(`(!(${key} in data) || (${singleCond}))`)
			continue
		}
		flushConds()
		const key = js.serialize(prop.key)
		if (prop.is("required")) {
			js.if(`!(${key} in data)`, () => (onBreak(), js))
			emitStatementsFor(step)
		} else {
			const present = () => (emitStatementsFor(step), js)
			js.if(`${key} in data`, present)
		}
	}
	return conds
}

const formatPropKey = (key: string): string =>
	(
		key === "" ||
		key.endsWith("?") ||
		(key.startsWith("[") && key.endsWith("]")) ||
		key === "+ (undeclared)" ||
		key.includes(":") ||
		key.includes(",")
	) ?
		JSON.stringify(key)
	:	key
