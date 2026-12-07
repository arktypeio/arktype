import { printable, type Key } from "@ark/util"
import { BaseConstraint } from "../constraint.ts"
import type { nodeOfKind } from "../kinds.ts"
import {
	flatRefsAt,
	type BaseNode,
	type DeepNodeTransformation,
	type DeepNodeTransformContext
} from "../node.ts"
import type { BaseRoot } from "../roots/root.ts"
import {
	compileSerializedValue,
	isDecidedByAllows,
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

	protected override _tf(
		mapper: DeepNodeTransformation,
		ctx: DeepNodeTransformContext
	): BaseNode | null {
		ctx.path.push(this.key)
		const result = super._tf(mapper, ctx)
		ctx.path.pop()
		return result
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

	jsExpression(js: NodeCompiler): string | undefined {
		const key = js.serialize(this.key)
		const value = `data${js.prop(this.key)}`
		// a value no branch of which allows undefined fails a missing key too
		if (
			this.is("required") &&
			(js.trav === "Allows" || (!this.value.tfs && !this.value.entersAlias)) &&
			this.value.branches.every(branch => {
				// Allows checks a morph's input
				const input = branch.is("morph") ? branch.head : branch
				const basis = input?.is("intersection") ? input.basis : input
				return (
					!!basis?.isBasis() && !(basis.is("unit") && basis.unit === undefined)
				)
			})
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
					this.value.isBasis() ? `!${js.error(this, key)}`
					: site ? `!${js.failsSite(site, "data", key)}`
					: `!${js.failsIn(`${(condition && js.failingApplyOf?.(this.value)) || js.traversal(this.value, "Apply")}, data, ${js.applied(key, value, js.site(this))}`)}`
				return condition ? `${condition} || ${fails}` : fails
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
