import type {
	writeNonStructuralOperandMessage,
	writeUnsatisfiableExpressionError
} from "@ark/schema"
import type {
	arkKeyOf,
	array,
	brand,
	Brand,
	ErrorMessage,
	typeToString
} from "@ark/util"
import type {
	InferredMorph,
	TerminallyInferredObject
} from "../../attributes.ts"
import type { TypedArray } from "../../keywords/TypedArray.ts"
import type { inferAstRoot } from "./infer.ts"
import type { astToString } from "./utils.ts"
import type { validateAst } from "./validate.ts"

export type validateKeyof<operandAst, $, args> =
	inferAstRoot<operandAst, $, args> extends infer data ?
		isKeyofOperand<data> extends true ?
			isKeylessBuiltin<unbrandKeyofOperand<data>> extends true ?
				ErrorMessage<
					writeUnsatisfiableExpressionError<`keyof ${astToString<operandAst>}`>
				>
			:	validateAst<operandAst, $, args>
		:	writeKeyofOperandError<data>
	:	never

/**
 * Whether t has keys in TypeScript that keyof can't read at runtime, where
 * it's unsatisfiable: the keys of an object are its props and index
 * signatures, which an array's indices and a builtin's methods aren't. An
 * object TypeScript gives no keys either, like {}, isn't one: its keyof is
 * inferred as never
 */
export type isKeylessBuiltin<t> =
	true extends (t extends unknown ? isKeylessBuiltinBranch<t> : never) ?
		[arkKeyOf<t>] extends [never] ?
			false
		:	true
	:	false

type isKeylessBuiltinBranch<branch> =
	branch extends array ?
		[Exclude<keyof branch, keyof unknown[] | `${number}`>] extends [never] ?
			true
		:	never
	: branch extends BuiltinObject ?
		[Exclude<keyof branch, builtinKeyOf<branch>>] extends [never] ?
			true
		:	never
	:	never

// TerminallyInferredObject leaves out Function so that a morph is distilled,
// and the typed arrays, which are inferred through their keyword
export type BuiltinObject =
	| TerminallyInferredObject
	| Function
	| TypedArray.$[keyof TypedArray.$]

type builtinKeyOf<branch> =
	BuiltinObject extends infer builtin ?
		builtin extends unknown ?
			branch extends builtin ?
				keyof builtin
			:	never
		:	never
	:	never

/**
 * An object, read through a brand, no branch of which is a morph, as at
 * runtime, where a morph has no keys and any is unknown
 */
export type isKeyofOperand<data> =
	[data] extends [never] ? true
	: unknown extends data ? false
	: [unbrandKeyofOperand<data>] extends [object] ?
		[Extract<data, InferredMorph>] extends [never] ?
			true
		:	false
	:	false

export type writeKeyofOperandError<data> = ErrorMessage<
	writeNonStructuralOperandMessage<
		"keyof",
		unknown extends data ? "unknown"
		: [unbrandKeyofOperand<data>] extends [object] ?
			typeToString<Extract<data, InferredMorph>>
		:	typeToString<unbrandKeyofOperand<data>>
	>
>

/**
 * A brand intersects what it brands with an object, so a branded string
 * would pass for an object and a branded object would have its brand as a
 * key. keyof reads what was branded, as at runtime
 */
export type unbrandKeyofOperand<t> =
	// most operands have no brand to infer a base from
	t extends { readonly [brand]: unknown } ?
		t extends Brand<infer base, unknown> ?
			// which can be branded itself. Read by name rather than by recursion,
			// which TypeScript can't compare two Types' keyof methods through
			base extends { readonly [brand]: unknown } ?
				base extends Brand<infer twice, unknown> ?
					twice
				:	base
			:	base
		:	t
	:	t
