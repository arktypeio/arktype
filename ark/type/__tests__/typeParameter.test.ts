import { attest, contextualize } from "@ark/attest"
import {
	scope,
	type,
	type Brand,
	type Default,
	type Out,
	type To,
	type Type
} from "arktype"

// a function generic over the Type it's passed must infer that Type's t,
// whichever variant (object, array, Date, string...) it instantiates to
const unwrap = <t>(T: Type<t>): t => T.t
const unwrapScoped = <t, $>(T: Type<t, $>): t => T.t

contextualize(() => {
	it("objects", () => {
		// selective .partial(...) and .required(...) once inferred this as
		// { type?: "varchar"; class?: "data_type" }
		const T = type({ type: "'varchar'", class: "'data_type'" })
		attest<{ type: "varchar"; class: "data_type" }>(unwrap(T))
		attest<{ type: "varchar"; class: "data_type" }>(unwrapScoped(T))

		const Optional = type({ a: "string", "b?": "number" })
		attest<{ a: string; b?: number }>(unwrap(Optional))
		attest<{ a: string; b?: number }>(unwrapScoped(Optional))

		const Readonly = type({ a: "string" }).readonly()
		attest<{ readonly a: string }>(unwrap(Readonly))
		attest<{ readonly a: string }>(unwrapScoped(Readonly))

		const Index = type("Record<string, number>")
		attest<Record<string, number>>(unwrap(Index))
		attest<Record<string, number>>(unwrapScoped(Index))

		const SelectivelyPartial = type({ a: "string", b: "number" }).partial("a")
		attest<{ a?: string; b: number }>(unwrap(SelectivelyPartial))
		attest<{ a?: string; b: number }>(unwrapScoped(SelectivelyPartial))
	})

	it("instances", () => {
		// once inferred as each method of Date, Map and Foo
		attest<Date>(unwrap(type("Date")))
		attest<Date>(unwrapScoped(type("Date")))

		attest<Map<unknown, unknown>>(unwrap(type("Map")))
		attest<Map<unknown, unknown>>(unwrapScoped(type("Map")))

		class Foo {
			x = 1
		}
		attest<Foo>(unwrap(type.instanceOf(Foo)))
		attest<Foo>(unwrapScoped(type.instanceOf(Foo)))

		attest<object>(unwrap(type("object")))
		attest<object>(unwrapScoped(type("object")))
	})

	it("arrays and tuples", () => {
		attest<string[]>(unwrap(type("string[]")))
		attest<string[]>(unwrapScoped(type("string[]")))

		const Tuple = type(["string", "number?"])
		attest<[string, number?]>(unwrap(Tuple))
		attest<[string, number?]>(unwrapScoped(Tuple))

		const Variadic = type(["string", "...", "number[]"])
		attest<[string, ...number[]]>(unwrap(Variadic))
		attest<[string, ...number[]]>(unwrapScoped(Variadic))

		const Readonly = type("string[]").readonly()
		attest<readonly string[]>(unwrap(Readonly))
		attest<readonly string[]>(unwrapScoped(Readonly))
	})

	it("primitives", () => {
		attest<string>(unwrap(type("string")))
		attest<string>(unwrapScoped(type("string")))

		attest<1 | 2>(unwrap(type("1 | 2")))
		attest<1 | 2>(unwrapScoped(type("1 | 2")))

		attest<boolean>(unwrap(type("boolean")))
		attest<boolean>(unwrapScoped(type("boolean")))

		attest<unknown>(unwrap(type("unknown")))
		attest<unknown>(unwrapScoped(type("unknown")))

		attest<never>(unwrap(type("never")))
		attest<never>(unwrapScoped(type("never")))
	})

	it("unions", () => {
		const Objects = type({ a: "string" }).or({ b: "number" })
		attest<{ a: string } | { b: number }>(unwrap(Objects))
		attest<{ a: string } | { b: number }>(unwrapScoped(Objects))

		const Mixed = type("string[] | number").or({ a: "string" })
		attest<string[] | number | { a: string }>(unwrap(Mixed))
		attest<string[] | number | { a: string }>(unwrapScoped(Mixed))
	})

	it("brands", () => {
		// a brand was once dropped through the distilled inferIn and inferOut
		attest<Brand<string, "id">>(unwrap(type("string#id")))
		attest<Brand<string, "id">>(unwrapScoped(type("string#id")))

		const Obj = type({ a: "string" }).brand("id")
		attest<Brand<{ a: string }, "id">>(unwrap(Obj))
		attest<Brand<{ a: string }, "id">>(unwrapScoped(Obj))

		const Arr = type("string[]#ids")
		attest<Brand<string[], "ids">>(unwrap(Arr))
		attest<Brand<string[], "ids">>(unwrapScoped(Arr))
	})

	it("morphs and defaults", () => {
		const Parsed = type("string.numeric.parse")
		attest<(In: string) => To<number>>(unwrap(Parsed))
		attest<(In: string) => To<number>>(unwrapScoped(Parsed))

		// once inferred as unknown
		const Piped = type({ a: "string" }).pipe(o => o.a.length)
		attest<(In: { a: string }) => Out<number>>(unwrap(Piped))
		attest<(In: { a: string }) => Out<number>>(unwrapScoped(Piped))

		const Prop = type({ a: "string.numeric.parse" })
		attest<{ a: (In: string) => To<number> }>(unwrap(Prop))
		attest<{ a: (In: string) => To<number> }>(unwrapScoped(Prop))

		const Defaulted = type({ a: "number = 5" })
		attest<{ a: Default<number, 5> }>(unwrap(Defaulted))
		attest<{ a: Default<number, 5> }>(unwrapScoped(Defaulted))
	})

	it("scoped", () => {
		const $ = scope({
			a: { kind: "'a'", value: "string" },
			b: { kind: "'b'", ref: "a" },
			node: { value: "number", "next?": "node" }
		}).export()

		attest<{ kind: "a"; value: string }>(unwrapScoped($.a))
		attest<{ kind: "b"; ref: { kind: "a"; value: string } }>(unwrapScoped($.b))
		attest<typeof $.node.t>(unwrapScoped($.node))
	})

	it("constrained parameter", () => {
		const unwrapObject = <t extends object>(T: Type<t>): t => T.t

		attest<{ a: string }>(unwrapObject(type({ a: "string" })))
		attest<Date>(unwrapObject(type("Date")))
		attest<Brand<string[], "ids">>(unwrapObject(type("string[]#ids")))
	})

	// distill blocks inference with noInfer, which must not reach what a
	// Type's members display, whether t is known or generic
	it("displays distilled members without noInfer", () => {
		const Branded = type("string#id")
		attest(Branded.inferIn).type.toString.snap("string")
		attest(Branded.infer).type.toString.snap('Brand<string, "id">')

		const Piped = type({ a: "string" }).pipe(o => o.a.length)
		attest(Piped.inferIn).type.toString.snap("{ a: string }")
		attest(Piped.inferIntrospectableOut).type.toString.snap("unknown")

		const Parsed = type({ a: "string.numeric.parse", b: "number = 5" })
		attest(Parsed.inferIn).type.toString.snap("{ a: string; b?: number }")
		attest(Parsed.infer).type.toString.snap("{ a: number; b: number }")
		attest(Parsed.in).type.toString.snap("Type<{ a: string; b?: number }, {}>")
		attest(Parsed.out).type.toString.snap("Type<{ a: number; b: number }, {}>")
		attest({} as typeof Parsed.encode).type.toString.snap(`Type<
	(In: {
		a: number
		b: number
	}) => To<{ a: string; b: number }>,
	{}
>`)
		attest(Parsed.assert).type.toString.snap(
			"(data: unknown) => { a: number; b: number }"
		)

		const members = <t>(T: Type<t>) =>
			[T.inferIn, T.infer, T.inferIntrospectableOut, T.encode] as const
		attest(members).type.toString(/^(?![\s\S]*noInfer)[\s\S]*distill</)
	})
})
