import {
	domainOf,
	functionNameOf,
	getBuiltinNameOfConstructor,
	isArray,
	isValidDate,
	timeOf,
	objectKindDescriptions,
	throwParseError,
	type BuiltinObjectKind,
	type Constructor
} from "@ark/util"
import { boundUnits, type BoundUnit } from "../refinements/unit.ts"
import type { NodeCompiler } from "../shared/compile.ts"
import type { BaseErrorContext, declareNode } from "../shared/declare.ts"
import {
	implementNode,
	type nodeImplementationOf
} from "../shared/implement.ts"
import { registeredReference } from "../shared/registry.ts"
import type { TraverseAllows } from "../shared/traversal.ts"
import { InternalBasis } from "./basis.ts"

export declare namespace Proto {
	export type Reference = Constructor | BuiltinObjectKind

	export interface Inner<proto extends Constructor = Constructor> {
		readonly proto: proto
		readonly dateAllowsInvalid?: boolean
	}

	export interface ErrorContext extends BaseErrorContext<"proto">, Inner {}

	export interface Declaration
		extends declareNode<{
			kind: "proto"
			inner: Inner
			errorCtx: ErrorContext
		}> {}

	export type Node = ProtoNode
}

const implementation: nodeImplementationOf<Proto.Declaration> =
	implementNode<Proto.Declaration>({
		kind: "proto",
		ownErr: true,
		bareKey: "proto",
		keys: {
			proto: {
				serialize: ctor =>
					getBuiltinNameOfConstructor(ctor) ?? registeredReference(ctor)
			},
			dateAllowsInvalid: {}
		},
		// like a number's options, set only where it or config allows
		applyConfig: (inner, config) => {
			if (inner.proto !== Date) return inner
			const { dateAllowsInvalid, ...rest } = inner
			const allowsInvalid = dateAllowsInvalid ?? config.dateAllowsInvalid
			return allowsInvalid || config.dateAllowsInvalid ?
					{ ...rest, dateAllowsInvalid: allowsInvalid }
				:	rest
		},
		defaults: {
			description: node => {
				const builtinName = getBuiltinNameOfConstructor(node.proto)
				return builtinName ?
						objectKindDescriptions[builtinName]
					:	`an instance of ${functionNameOf(node.proto) || "an anonymous class"}`
			}
		}
	})

export class ProtoNode extends InternalBasis<Proto.Declaration> {
	constructor(...args: ConstructorParameters<typeof InternalBasis>) {
		super(...args)
		if (typeof this.proto !== "function")
			throwParseError(Proto.writeInvalidSchemaMessage(this.proto))
		if (this.dateAllowsInvalid !== undefined && this.proto !== Date)
			throwParseError(Proto.writeBadInvalidDateMessage(this.proto))
	}

	override sameInner(r: ProtoNode): boolean {
		return (
			this.proto === r.proto && this.dateAllowsInvalid === r.dateAllowsInvalid
		)
	}

	builtinName: BuiltinObjectKind | null = getBuiltinNameOfConstructor(
		this.proto
	)
	/** whether it rejects an invalid Date, as `Date` does unless `dateAllowsInvalid` */
	private readonly checksInvalid =
		this.proto === Date && !this.dateAllowsInvalid

	// Array.isArray is realm-safe; `instanceof Array` rejects arrays from other
	// windows/vm contexts (https://github.com/arktypeio/arktype/issues/1597).
	private readonly isArrayProto = this.proto === Array

	// Date.prototype's methods throw on an object only inheriting it
	tAllows: TraverseAllows =
		this.checksInvalid ? data => data instanceof Date && isValidDate(data)
		: this.proto === Date ?
			data => data instanceof Date && timeOf(data) !== undefined
		: this.isArrayProto ? data => isArray(data)
		: data => data instanceof this.proto

	jsCond(js: NodeCompiler, data: string): string {
		return (
			this.checksInvalid ?
				`${data} instanceof Date && ${js.ref(isValidDate)}(${data})`
			: this.proto === Date ?
				`${data} instanceof Date && ${js.ref(timeOf)}(${data}) !== undefined`
			: this.isArrayProto ? `Array.isArray(${data})`
			: `${data} instanceof ${this.builtinName ?? js.ref(this.proto)}`
		)
	}

	expression: string =
		this.dateAllowsInvalid ? "Date | InvalidDate" : functionNameOf(this.proto)

	get nestedExpr(): string {
		return this.dateAllowsInvalid ? `(${this.expression})` : this.expression
	}

	readonly domain = "object"

	get brief(): string {
		return this.meta.keyword === undefined && this.meta.expected === undefined ?
				this.description
			:	implementation.defaults.description(this)
	}

	override readonly boundUnit: BoundUnit | undefined =
		this.isArrayProto ? boundUnits.item : undefined
}

export const Proto = {
	impl: implementation,
	Node: ProtoNode,
	writeBadInvalidDateMessage: (actual: Constructor): string =>
		`dateAllowsInvalid may only be specified with constructor Date (was ${functionNameOf(actual)})`,
	writeInvalidSchemaMessage: (actual: unknown): string =>
		`instanceOf operand must be a function (was ${domainOf(actual)})`
}
