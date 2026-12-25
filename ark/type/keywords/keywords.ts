import {
	RootModule,
	type ArkErrors,
	type arkKind,
	type flatResolutionsOf
} from "@ark/schema"
import {
	defineLazily,
	defineProperties,
	type Brand,
	type inferred
} from "@ark/util"
import type { distill, InferredMorph, Out, To } from "../attributes.ts"
import type { DeclarationParser } from "../declare.ts"
import type { FnParser } from "../fn.ts"
import type { GenericParser } from "../generic.ts"
import type { MatchParser } from "../match.ts"
import type { BoundModule, Module } from "../module.ts"
import type {
	inferDefinition,
	instantiateDefinition,
	validateDefinitionArgument
} from "../parser/definition.ts"
import {
	$arkTypeRegistry,
	InternalScope,
	type bindThis,
	type Scope
} from "../scope.ts"
import type {
	DefinitionParser,
	SchemaParser,
	Type,
	TypeParser
} from "../type.ts"
import type { BaseType } from "../variants/base.ts"
import { builtinDefinitions, type arkBuiltins } from "./builtins.ts"
import { prototypeDefinitions, type arkPrototypes } from "./constructors.ts"
import { number } from "./number.ts"
import { deferDefinition, deferredRecord } from "../deferred.ts"
import { string } from "./string.ts"
import {
	jsonData,
	object,
	tsGenericDefinitions,
	tsKeywordDefinitions,
	unknown,
	type arkTsGenerics,
	type arkTsKeywords
} from "./ts.ts"

export interface Ark
	extends Omit<Ark.keywords, keyof Ark.wrapped>, Ark.wrapped {}

export declare namespace Ark {
	export interface keywords
		extends
			arkTsKeywords.$,
			arkTsGenerics.$,
			// don't include TypedArray since it is only a Module
			arkPrototypes.keywords,
			arkBuiltins.$ {}

	export interface wrapped extends arkPrototypes.wrapped {
		string: string.submodule
		number: number.submodule
		object: object.submodule
		json: jsonData.submodule
		unknown: unknown.submodule
	}

	export type flat = flatResolutionsOf<Ark>

	export interface typeAttachments extends arkTsKeywords.$ {
		arrayIndex: arkPrototypes.$["Array"]["index"]
		Key: arkBuiltins.$["Key"]
		Record: arkTsGenerics.$["Record"]
		Date: arkPrototypes.$["Date"]
		Array: arkPrototypes.$["Array"]["root"]
	}

	export interface boundTypeAttachments<$> extends Omit<
		BoundModule<typeAttachments, $>,
		arkKind
	> {}
}

export const ark: Scope<Ark> = new InternalScope(
	{
		...tsKeywordDefinitions,
		...tsGenericDefinitions,
		...prototypeDefinitions,
		...builtinDefinitions,
		string,
		number,
		object,
		json: jsonData,
		unknown
	},
	{ prereducedAliases: true, name: "ark" },
	true
) as never

const arkExports: Module<Ark> = ark.internal.exportLazily() as never

export const keywords: Module<Ark> = defineProperties(
	new RootModule({}),
	arkExports
) as never

defineProperties($arkTypeRegistry.ambient, arkExports)

const typeAttachments = {} as Ark.boundTypeAttachments<any>

for (const [k, resolve] of Object.entries({
	string: () =>
		deferDefinition("string", ark.internal as never) ?? arkExports.string.root,
	number: () =>
		deferDefinition("number", ark.internal as never) ?? arkExports.number.root,
	bigint: () =>
		deferDefinition("bigint", ark.internal as never) ?? arkExports.bigint,
	boolean: () =>
		deferDefinition("boolean", ark.internal as never) ?? arkExports.boolean,
	symbol: () =>
		deferDefinition("symbol", ark.internal as never) ?? arkExports.symbol,
	undefined: () =>
		deferDefinition("undefined", ark.internal as never) ?? arkExports.undefined,
	null: () => deferDefinition("null", ark.internal as never) ?? arkExports.null,
	object: () =>
		deferDefinition("object", ark.internal as never) ?? arkExports.object.root,
	unknown: () => arkExports.unknown.root,
	false: () =>
		deferDefinition("false", ark.internal as never) ?? arkExports.false,
	true: () => deferDefinition("true", ark.internal as never) ?? arkExports.true,
	never: () => arkExports.never,
	arrayIndex: () => arkExports.Array.index,
	Key: () => arkExports.Key,
	Record: () => arkExports.Record,
	Array: () => arkExports.Array.root,
	Date: () => arkExports.Date
}))
	defineLazily(typeAttachments, k, resolve)

$arkTypeRegistry.typeAttachments = typeAttachments

export const type: TypeParser<{}> = defineProperties(
	ark.type,
	// future scopes add these directly from the
	// registry when their TypeParsers are instantiated
	typeAttachments
) as never

Object.defineProperty(type, "Record", {
	value: deferredRecord(
		ark.internal as never,
		() => arkExports.Record as never
	),
	enumerable: true
})

export declare namespace type {
	export interface cast<to> {
		[inferred]?: to
	}

	export type errors = ArkErrors

	export type validate<
		def,
		$ = {},
		args = bindThis<def>
	> = validateDefinitionArgument<def, $, args>

	export type instantiate<
		def,
		$ = {},
		args = bindThis<def>
	> = instantiateDefinition<def, $, args>

	export type infer<def, $ = {}, args = bindThis<def>> = distill.Out<
		inferDefinition<def, $, args>
	>

	export namespace infer {
		export type In<def, $ = {}, args = {}> = distill.In<
			inferDefinition<def, $, args>
		>

		export type Out<def, $ = {}, args = {}> = distill.Out<
			inferDefinition<def, $, args>
		>

		export namespace introspectable {
			export type Out<def, $ = {}, args = {}> = distill.introspectable.Out<
				inferDefinition<def, $, args>
			>
		}
	}

	export type brand<t, id> =
		t extends InferredMorph<infer i, infer o> ?
			o["introspectable"] extends true ?
				(In: i) => To<Brand<o["t"], id>>
			:	(In: i) => Out<Brand<o["t"], id>>
		:	Brand<t, id>

	/** @ts-ignore cast variance */
	export interface Any<out t = any, $ = any> extends BaseType<t, $> {}
}

export type type<t = unknown, $ = {}> = Type<t, $>

export const match: MatchParser<{}> = ark.match as never

export const fn: FnParser<{}> = ark.fn as never

export const generic: GenericParser<{}> = ark.generic as never

export const schema: SchemaParser<{}> = ark.schema as never

export const define: DefinitionParser<{}> = ark.define as never

export const declare: DeclarationParser<{}> = ark.declare as never
