import { attest, contextualize } from "@ark/attest"
import {
	writeNonStructuralOperandMessage,
	writeUnresolvableMessage,
	writeUnsatisfiableExpressionError
} from "@ark/schema"
import type { ErrorType } from "@ark/util"
import { scope, type, type Type } from "arktype"
import { writeMissingRightOperandMessage } from "arktype/internal/parser/shift/operand/unenclosed.ts"

contextualize(() => {
	it("autocompletion", () => {
		// @ts-expect-error
		attest(() => type("k")).completions({ k: ["keyof"] })
	})

	it("root expression", () => {
		const T = type("keyof", { foo: "string" })
		attest<"foo">(T.t)
		const Expected = type("===", "foo")
		attest(T.expression).equals(Expected.expression)
	})

	it("object literal", () => {
		const T = type({ a: "123", b: "123" }).keyof()
		attest<"a" | "b">(T.infer)
		attest(T.json).equals(type("'a'|'b'").json)
	})

	it("all-optional and empty object literals", () => {
		const Opt = type({ "a?": "string" }).keyof()
		attest<"a">(Opt.infer)
		attest(Opt.json).equals(type("'a'").json)

		const Partial = type({ a: "string", b: "number" }).partial().keyof()
		attest<"a" | "b">(Partial.infer)
		attest(Partial.json).equals(type("'a' | 'b'").json)

		const Empty = type({})
		attest(() => Empty.keyof()).throws(
			writeUnsatisfiableExpressionError("keyof {}")
		)
		const emptyLiteralKeyof = () => Empty.keyof().infer
		attest<() => never>(emptyLiteralKeyof)

		const OmittedEmpty = type({ a: "string" }).omit("a")
		attest(() => OmittedEmpty.keyof()).throws(
			writeUnsatisfiableExpressionError("keyof {}")
		)
		const emptyKeyof = () => OmittedEmpty.keyof().infer
		attest<() => never>(emptyKeyof)
	})

	it("a builtin whose TypeScript keys aren't props", () => {
		// @ts-expect-error
		attest(() => type("keyof Date")).throwsAndHasTypeError(
			writeUnsatisfiableExpressionError("keyof Date")
		)
		// @ts-expect-error
		attest(() => type("(keyof string[])[]")).throwsAndHasTypeError(
			writeUnsatisfiableExpressionError("keyof string[]")
		)
		// @ts-expect-error
		attest(() => type(["keyof", ["string", "number"]]))
			.throws(writeUnsatisfiableExpressionError("keyof [string, number]"))
			.type.errors(writeUnsatisfiableExpressionError("keyof"))
		// @ts-expect-error
		attest(() => type("keyof", "Date"))
			.throws(writeUnsatisfiableExpressionError("keyof Date"))
			.type.errors(writeUnsatisfiableExpressionError("keyof"))
	})

	it("a builtin whose TypeScript keys aren't props, chained", () => {
		const mapKeyof = () => type("Map").keyof()
		attest(mapKeyof).throws(writeUnsatisfiableExpressionError("keyof Map"))
		attest<() => ErrorType<writeUnsatisfiableExpressionError<"keyof">>>(
			mapKeyof
		)
		const tupleKeyof = () => type(["string", "number"]).keyof()
		attest(tupleKeyof).throws(
			writeUnsatisfiableExpressionError("keyof [string, number]")
		)
		attest<() => ErrorType<writeUnsatisfiableExpressionError<"keyof">>>(
			tupleKeyof
		)
		// read through a brand, as at runtime
		const brandedKeyof = () => type("Date").brand("created").keyof()
		attest(brandedKeyof).throws(writeUnsatisfiableExpressionError("keyof Date"))
		attest<() => ErrorType<writeUnsatisfiableExpressionError<"keyof">>>(
			brandedKeyof
		)
	})

	it("a typed array", () => {
		const chained = () => type("TypedArray.Uint8").keyof()
		attest(chained).throws(
			writeUnsatisfiableExpressionError("keyof Uint8Array")
		)
		attest<() => ErrorType<writeUnsatisfiableExpressionError<"keyof">>>(chained)
		// @ts-expect-error
		attest(() => type("keyof TypedArray.Float64"))
			.throws(writeUnsatisfiableExpressionError("keyof Float64Array"))
			.type.errors(
				writeUnsatisfiableExpressionError("keyof TypedArray.Float64")
			)
	})

	it("a builtin intersected with props", () => {
		const T = type("string[]").and({ a: "1" }).keyof()
		attest(T.expression).snap('"a"')
		const FromString = type("keyof", type({ a: "1" }).and("Date"))
		attest(FromString.expression).snap('"a"')
	})

	it("a receiver known only as an object Type", () => {
		const keysOf = <T extends Type<object>>(T: T) => T.keyof().array()
		attest(keysOf(type({ a: "1" })).expression).snap('"a"[]')
	})

	it("a receiver known only as an array or builtin Type", () => {
		const arrayKeysOf = <T extends Type<string[] & { a: string }>>(T: T) =>
			T.keyof().array()
		attest(arrayKeysOf(type("string[]").and({ a: "string" })).expression).snap(
			'"a"[]'
		)
		const dateKeysOf = <T extends Type<Date & { a: string }>>(T: T) =>
			T.keyof().array()
		attest(dateKeysOf(type({ a: "string" }).and("Date")).expression).snap(
			'"a"[]'
		)
	})

	it("overlapping union", () => {
		const T = type({ a: "number", b: "boolean" })
			.or({ b: "number", c: "string" })
			.keyof()
		attest<"b">(T.infer)
		attest(T.json).equals(type("'b'").json)
	})

	it("non-overlapping union", () => {
		attest(() => type({ a: "number" }).or({ b: "number" }).keyof()).throws(
			writeUnsatisfiableExpressionError(`keyof { a: number } | { b: number }`)
		)
	})

	it("tuple expression", () => {
		const T = type(["keyof", { a: "string" }])
		attest<"a">(T.infer)
		attest(T.json).equals(type("'a'").json)
	})

	it("keyof non-object in union", () => {
		// @ts-expect-error
		attest(() => type({ a: "number" }).or("bigint").keyof())
			.throws(writeNonStructuralOperandMessage("keyof", "bigint"))
			.type.errors("Property 'keyof' does not exist")
	})

	it("non-object", () => {
		// @ts-expect-error
		attest(() => type("keyof undefined")).throwsAndHasTypeError(
			writeNonStructuralOperandMessage("keyof", "undefined")
		)
	})

	it("branded non-object", () => {
		// @ts-expect-error
		attest(() => type("keyof string#id")).throwsAndHasTypeError(
			writeNonStructuralOperandMessage("keyof", "string")
		)
	})

	it("non-object tuple expression", () => {
		// @ts-expect-error
		attest(() => type(["keyof", "string"])).throwsAndHasTypeError(
			writeNonStructuralOperandMessage("keyof", "string")
		)
		// @ts-expect-error
		attest(() => type(["keyof", "number#id"])).throwsAndHasTypeError(
			writeNonStructuralOperandMessage("keyof", "number")
		)
	})

	it("args expression", () => {
		attest<"a">(type("keyof", { a: "string" }).infer)
		// @ts-expect-error
		attest(() => type("keyof", "string")).throwsAndHasTypeError(
			writeNonStructuralOperandMessage("keyof", "string")
		)
		// @ts-expect-error
		attest(() => type("keyof", "string.json.parse"))
			.throws("keyof operand must be an object (was (In: string) => Out<")
			.type.errors("keyof operand must be an object (was Function)")
		// @ts-expect-error
		attest(() => type("keyof", "unknown.any")).throwsAndHasTypeError(
			writeNonStructuralOperandMessage("keyof", "unknown")
		)
	})

	it("morph", () => {
		// @ts-expect-error
		attest(() => type("keyof string.numeric.parse"))
			.throws("keyof operand must be an object (was (In: ")
			.type.errors("keyof operand must be an object (was Function)")
		// @ts-expect-error
		attest(() => type(["keyof", "string.json.parse"]))
			.throws("keyof operand must be an object (was (In: string) => Out<")
			.type.errors("keyof operand must be an object (was Function)")
	})

	it("any", () => {
		// @ts-expect-error
		attest(() => type("keyof unknown.any")).throwsAndHasTypeError(
			writeNonStructuralOperandMessage("keyof", "unknown")
		)
	})

	it("missing operand", () => {
		// @ts-expect-error
		attest(() => type("keyof "))
			.throws(writeMissingRightOperandMessage("keyof", ""))
			// it tries to autocomplete, so this is just a possible completion that would be included
			.type.errors("keyof Array")
	})

	it("invalid operand", () => {
		// @ts-expect-error
		attest(() => type("keyof nope")).throwsAndHasTypeError(
			writeUnresolvableMessage("nope")
		)
	})

	it("parses what's chained from it as a definition", () => {
		const K = type({ a: "number" }).keyof().or("null | 1")
		attest<"a" | 1 | null>(K.t)
		attest(K.expression).snap('"a" | 1 | null')
		// "null" is also a node schema, of a domain no compiled check allows
		const Nullable = type({ a: "number" }).keyof().or("null")
		attest<"a" | null>(Nullable.t)
		attest(Nullable.json).equals(type("'a' | null").json)
		// its first call isn't compiled
		for (let call = 0; call < 2; call++) attest(Nullable(null)).equals(null)
		const $ = scope({ ab: { a: "1", b: "1" } })
		attest($.type("ab").keyof().or("ab").expression).snap(
			'{ a: 1, b: 1 } | "a" | "b"'
		)
	})
})

contextualize.each(
	"scoped",
	() =>
		scope({
			ab: {
				a: "1",
				"b?": "1"
			},
			bc: {
				b: "1",
				"c?": "1"
			}
		}),
	it => {
		it("multiple keyofs", $ => {
			// @ts-expect-error
			attest(() => $.type("keyof keyof ab")).throwsAndHasTypeError(
				"keyof operand must be an object"
			)
		})

		it("groupable", $ => {
			const T = $.type("(keyof ab & string)[]")
			attest<("a" | "b")[]>(T.t)
			attest(T.json).equals(type("===", "a", "b").array().json)
		})

		it("intersection precedence", $ => {
			const T = $.type("keyof bc & string")
			attest<"b" | "c">(T.t)
			attest(T.json).equals(type("===", "b", "c").json)
		})

		it("branded object", $ => {
			const T = $.type("keyof ab#id")
			attest<"a" | "b">(T.t)
			attest(T.json).equals(type("===", "a", "b").json)
			const Tuple = $.type(["keyof", "ab#id"])
			attest<"a" | "b">(Tuple.t)
		})

		it("union precedence", $ => {
			const T = $.type("keyof ab | bc")
			attest<"a" | "b" | { b: 1; c?: 1 }>(T.t)
			attest(T.expression).snap('{ b: 1, c?: 1 } | "a" | "b"')
		})
	}
)
