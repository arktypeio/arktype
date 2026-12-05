import type {
	MessageConfig,
	ExactLength,
	ExclusiveNumericRangeSchema,
	InclusiveNumericRangeSchema,
	Pattern
} from "@ark/schema"
import type { regex } from "arkregex"
import type { inferIntersection } from "../attributes.ts"
import type { BaseType } from "./base.ts"

// as a pattern intersected in a definition is
type matching<t extends string, pattern, $> =
	inferIntersection<t, pattern> extends infer narrowed extends string ?
		Type<narrowed, $>
	:	never

type flagsOf<schema> =
	schema extends { flags?: infer flags } ?
		undefined extends flags ?
			Exclude<flags, undefined> extends infer defined extends string ?
				[defined] extends [never] ? ""
				: string extends defined ? string
				: defined | ""
			:	""
		: flags extends string ? flags
		: ""
	:	""

type validatePatternSchema<schema> =
	schema extends string ? regex.validate<schema>
	: schema extends RegExp ? schema
	: schema extends Pattern.ExpandedSchema ?
		{
			readonly [k in keyof schema]: k extends "rule" ?
				string extends flagsOf<schema> ?
					schema[k]
				:	regex.validate<schema[k] & string, flagsOf<schema>>
			:	schema[k]
		}
	:	Pattern.Schema

/** @ts-ignore cast variance */
interface Type<out t extends string = string, in out $ = {}> extends BaseType<
	t,
	$
> {
	matching<const schema>(
		schema: validatePatternSchema<schema>,
		message?: MessageConfig<"pattern">
	): schema extends string ? matching<t, regex.infer<schema>, $>
	: schema extends RegExp ?
		schema extends { infer: infer pattern extends string } ?
			matching<t, pattern, $>
		:	this
	: schema extends Pattern.ExpandedSchema ?
		string extends flagsOf<schema> ?
			this
		:	matching<t, regex.infer<schema["rule"], flagsOf<schema>>, $>
	:	this

	atLeastLength(
		schema: InclusiveNumericRangeSchema,
		message?: MessageConfig<"minLength">
	): this

	atMostLength(
		schema: InclusiveNumericRangeSchema,
		message?: MessageConfig<"maxLength">
	): this

	moreThanLength(
		schema: ExclusiveNumericRangeSchema,
		message?: MessageConfig<"minLength">
	): this

	lessThanLength(
		schema: ExclusiveNumericRangeSchema,
		message?: MessageConfig<"maxLength">
	): this

	exactlyLength(
		schema: ExactLength.Schema,
		message?: MessageConfig<"exactLength">
	): this
}

export type { Type as StringType }
