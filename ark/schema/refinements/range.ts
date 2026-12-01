import {
	isKeyOf,
	isValidDate,
	printable,
	printDecimal,
	throwParseError,
	type array,
	type propValueOf,
	type satisfy
} from "@ark/util"
import { InternalPrimitiveConstraint } from "../constraint.ts"
import type { nodeOfKind } from "../kinds.ts"
import type { NodeCompiler } from "../shared/compile.ts"
import type { BaseNodeDeclaration, BaseNodeInput } from "../shared/declare.ts"
import type { RangeKind } from "./kinds.ts"
import type { BoundUnitInput } from "./unit.ts"
export * from "./unit.ts"

export interface BaseRangeDeclaration extends BaseNodeDeclaration {
	kind: RangeKind
	inner: BaseRangeInner
}

export abstract class BaseRange<
	d extends BaseRangeDeclaration
> extends InternalPrimitiveConstraint<d> {
	declare readonly exclusive?: true
	readonly expression: string

	constructor(
		...args: ConstructorParameters<typeof InternalPrimitiveConstraint>
	) {
		super(...args)
		if (this.opKind === "length")
			assertLengthRule(this.kind as LengthBoundKind, this.rule as number)
		else if (this.opKind === "value") {
			if (typeof this.rule !== "number" || Number.isNaN(this.rule))
				throwParseError(writeInvalidRangeRuleMessage(this.kind, this.rule))
		} else if (!(this.rule instanceof Date) || !isValidDate(this.rule))
			throwParseError(writeInvalidRangeRuleMessage(this.kind, this.rule))
		this.expression = `${this.comparator} ${
			this.opKind === "date" ?
				`d'${this.stringLimit}'`
			:	printDecimal(this.rule as number)
		}`
	}

	override sameInner(r: BaseRange<d>): boolean | undefined {
		// a Date's rule is written as a string, and NaN is equal to itself once written
		if (!Number.isFinite(this.rule) || !Number.isFinite(r.rule))
			return undefined
		return this.rule === r.rule && this.exclusive === r.exclusive
	}

	/** the kind of data its bound applies to: a value, a length or a date */
	get opKind(): OperandKindsByBoundKind[d["kind"]] {
		return operandKindsByBoundKind[this.kind]
	}

	get comparator(): RelativeComparator {
		return compileComparator(this.kind, this.exclusive)
	}

	/** its rule as a number, a Date's time where it's a Date */
	get numRule(): number {
		return this.rule.valueOf()
	}

	get limitKind(): LimitKind {
		return this.comparator["0"] === "<" ? "upper" : "lower"
	}

	jsCond(js: NodeCompiler, data: string): string {
		const actual =
			this.opKind === "value" ? data
			: this.opKind === "length" ? `${data}.length`
			: `${data}.valueOf()`
		return `${actual} ${this.comparator} ${js.num(this.numRule)}`
	}

	get stringLimit(): string {
		return this.opKind === "date" ?
				dateLimitToString(this.numRule)
			:	`${this.numRule}`
	}

	isStricterThan(
		r: nodeOfKind<d["kind"] | pairedRangeKind<d["kind"]>>
	): boolean {
		const thisLimitIsStricter =
			this.limitKind === "upper" ?
				this.numRule < r.numRule
			:	this.numRule > r.numRule
		return (
			thisLimitIsStricter ||
			(this.numRule === r.numRule && this.exclusive === true && !r.exclusive)
		)
	}

	overlapsRange(r: nodeOfKind<pairedRangeKind<d["kind"]>>): boolean {
		if (this.isStricterThan(r)) return false
		if (this.numRule === r.numRule && (this.exclusive || r.exclusive))
			return false
		return true
	}

	overlapIsUnit(r: nodeOfKind<pairedRangeKind<d["kind"]>>): boolean {
		return this.numRule === r.numRule && !this.exclusive && !r.exclusive
	}
}

export interface BaseRangeInner {
	readonly rule: LimitValue
}

export type LimitValue = Date | number

export type LimitSchemaValue = Date | number | string

export type LimitInnerValue<kind extends RangeKind = RangeKind> =
	kind extends "before" | "after" ? Date : number

export interface UnknownExpandedRangeSchema extends BaseNodeInput {
	readonly rule: LimitSchemaValue
	readonly exclusive?: boolean
	readonly unit?: BoundUnitInput
}

export type UnknownRangeSchema = LimitSchemaValue | UnknownExpandedRangeSchema

export interface ExclusiveExpandedDateRangeSchema extends BaseNodeInput {
	rule: LimitSchemaValue
	exclusive?: true
}

export type ExclusiveDateRangeSchema =
	| LimitSchemaValue
	| ExclusiveExpandedDateRangeSchema

export interface InclusiveExpandedDateRangeSchema extends BaseNodeInput {
	rule: LimitSchemaValue
	exclusive?: false
}

export type InclusiveDateRangeSchema =
	| LimitSchemaValue
	| InclusiveExpandedDateRangeSchema

export interface ExclusiveNormalizedNumericRangeSchema extends BaseNodeInput {
	rule: number
	exclusive?: true
	unit?: BoundUnitInput
}

export type ExclusiveNumericRangeSchema =
	| number
	| ExclusiveNormalizedNumericRangeSchema

export interface InclusiveNormalizedNumericRangeSchema extends BaseNodeInput {
	rule: number
	exclusive?: false
	unit?: BoundUnitInput
}

export type InclusiveNumericRangeSchema =
	| number
	| InclusiveNormalizedNumericRangeSchema

export type LimitKind = "lower" | "upper"

export type RelativeComparator<kind extends LimitKind = LimitKind> = {
	lower: ">" | ">="
	upper: "<" | "<="
}[kind]

export const boundKindPairsByLower: BoundKindPairsByLower = {
	min: "max",
	minLength: "maxLength",
	after: "before"
}

type BoundKindPairsByLower = {
	min: "max"
	minLength: "maxLength"
	after: "before"
}

type BoundKindPairsByUpper = {
	max: "min"
	maxLength: "minLength"
	before: "after"
}

export type pairedRangeKind<kind extends RangeKind> =
	kind extends LowerBoundKind ? BoundKindPairsByLower[kind]
	:	BoundKindPairsByUpper[kind & UpperBoundKind]

export type LowerBoundKind = keyof typeof boundKindPairsByLower

export type LowerNode = nodeOfKind<LowerBoundKind>

export type UpperBoundKind = propValueOf<typeof boundKindPairsByLower>

export type UpperNode = nodeOfKind<UpperBoundKind>

export type NumericallyBoundable = string | number | array

export type Boundable = NumericallyBoundable | Date

export type LengthBoundKind =
	| "minLength"
	| "maxLength"
	| "exactLength"
	| "notEqualLength"

export const writeInvalidLengthBoundMessage = <
	kind extends LengthBoundKind,
	limit extends number
>(
	kind: kind,
	limit: limit
): writeInvalidLengthBoundMessage<kind, limit> =>
	`${kind} bound must be a positive integer (was ${limit})`

export type writeInvalidLengthBoundMessage<
	kind extends LengthBoundKind,
	limit extends number
> = `${kind} bound must be a positive integer (was ${limit})`

export const writeInvalidRangeRuleMessage = (
	kind: RangeKind,
	limit: unknown
): string =>
	`${kind} bound must be ${kind === "before" || kind === "after" ? "a valid Date" : "a number"} (was ${printable(limit)})`

export const assertLengthRule = (kind: LengthBoundKind, rule: number): void => {
	if (!Number.isInteger(rule) || rule < 0)
		throwParseError(writeInvalidLengthBoundMessage(kind, rule))
}

type OperandKindsByBoundKind = satisfy<
	Record<RangeKind, BoundOperandKind>,
	{
		min: "value"
		max: "value"
		minLength: "length"
		maxLength: "length"
		after: "date"
		before: "date"
	}
>

const operandKindsByBoundKind: OperandKindsByBoundKind = {
	min: "value",
	max: "value",
	minLength: "length",
	maxLength: "length",
	after: "date",
	before: "date"
} as const

export const compileComparator = (
	kind: RangeKind,
	exclusive: boolean | undefined
): RelativeComparator =>
	`${isKeyOf(kind, boundKindPairsByLower) ? ">" : "<"}${
		exclusive ? "" : "="
	}` as const

export type BoundOperandKind = "value" | "length" | "date"

export type LengthBoundableData = string | array

export type DateRangeKind = "before" | "after"

export const dateLimitToString = (limit: LimitSchemaValue): string =>
	typeof limit === "string" ? limit : new Date(limit).toISOString()

export const writeUnboundableMessage = <root extends string>(
	root: root
): writeUnboundableMessage<root> =>
	`Bounded expression ${root} must be exactly one of number, string, Array, or Date`

export type writeUnboundableMessage<root extends string> =
	`Bounded expression ${root} must be exactly one of number, string, Array, or Date`
