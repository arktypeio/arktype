import { attest, contextualize } from "@ark/attest"
import { emptyBrandNameMessage } from "@ark/schema"
import { type, type Brand, type Json } from "arktype"

contextualize(() => {
	it("fluent", () => {
		const T = type("string").brand("foo")
		attest(T.t).type.toString.snap('Brand<string, "foo">')
		attest<Brand<string, "foo">>(T.infer)
		attest<string>(T.inferIn)

		// no effect at runtime
		attest(T.expression).equals("string")

		const out = T("moo")
		attest<Brand<string, "foo"> | type.errors>(out)
	})

	it("string", () => {
		const T = type("number#cool")
		attest(T.t).type.toString.snap('Brand<number, "cool">')
		attest<Brand<number, "cool">>(T.infer)
		attest<number>(T.inferIn)

		attest(T.expression).equals("number")

		const out = T(5)
		attest<Brand<number, "cool"> | type.errors>(out)
	})

	it("empty name", () => {
		// @ts-expect-error
		attest(() => type("string").brand("")).throwsAndHasTypeError(
			emptyBrandNameMessage
		)
		// @ts-expect-error
		attest(() => type("string#")).throwsAndHasTypeError(emptyBrandNameMessage)
	})

	it("branded again by the same name", () => {
		const T = type("string#id").brand("id")
		attest(T.t).type.toString.snap('Brand<Brand<string, "id">, "id">')
		attest<string>(T.inferIn)
		attest<{ a: string }>(type({ a: T }).inferIn)
	})

	it("name with !", () => {
		const T = type("string#a!b")
		attest<Brand<string, "a!b">>(T.infer)
		attest(T.expression).equals("string")
	})

	it("followed by !=", () => {
		const T = type("number#id!=0")
		attest<Brand<number, "id">>(T.infer)
		attest(T.json).equals(type("number<0|number>0").json)
	})

	it("in object", () => {
		const T = type({
			foo: "string#foo",
			bar: "string.json.parse#json"
		})

		attest(T.t).type.toString.snap(`{
	foo: Brand<string, "foo">
	bar: (In: string) => To<Brand<Json, "json">>
}`)
		attest<{
			foo: Brand<string, "foo">
			bar: Brand<Json, "json">
		}>(T.infer)
		attest<{
			foo: string
			bar: string
		}>(T.inferIn)
	})

	it("in union", () => {
		const T = type("string#foo | boolean")

		attest(T.t).type.toString.snap(`boolean | Brand<string, "foo">`)
		attest<boolean | Brand<string, "foo">>(T.infer)
		attest<boolean | string>(T.inferIn)
	})

	it("from morph", () => {
		const Fluent = type("string.numeric.parse").brand("num")

		attest(Fluent.t).type.toString.snap(
			'(In: string) => To<Brand<number, "num">>'
		)
		attest<Brand<number, "num">>(Fluent.infer)
		attest<string>(Fluent.inferIn)

		const String = type("string.numeric.parse#num")

		attest(String.json).equals(Fluent.json)
		attest<typeof Fluent.t>(String.t)
	})

	it("intersection brands what its base intersects to", () => {
		const Ab = type("string#id").and("'a' | 'b'")
		attest<Brand<"a", "id"> | Brand<"b", "id">>(Ab.t)
		attest<"a" | "b">(Ab.inferIn)
		attest<typeof Ab.t>(type("('a' | 'b') & string#id").t)

		const Pair = type({ a: "string" }).brand("pair").and({ b: "number" })
		attest<Brand<{ a: string; b: number }, "pair">>(Pair.t)
		attest<{ a: string; b: number }>(Pair.inferIn)
		attest(Pair.expression).snap("{ a: string, b: number }")
	})

	it("docs example", () => {
		const Fluent = type.number.divisibleBy(2).brand("even")

		attest<Brand<number, "even">>(Fluent.t)
		attest<number>(Fluent.inferIn)
		attest<Brand<number, "even">>(Fluent.infer)

		const String = type("(number % 2)#even")
		attest<typeof Fluent>(String).is(Fluent)
	})

	it("partial and required brand what their base maps to", () => {
		const Pair = type({ a: "string", "b?": "number" }).brand("pair")
		const Loose = Pair.partial()
		attest<Brand<{ a?: string; b?: number }, "pair">>(Loose.t)
		// the input is read from the brand, which recorded both keys as they were
		attest<{ a?: string; b?: number }>(Loose.inferIn)
		const Strict = Pair.required("b")
		attest<Brand<{ a: string; b: number }, "pair">>(Strict.t)
		attest<{ a: string; b: number }>(Strict.inferIn)
		const Tuple = type(["string", "number?"]).brand("pair").partial()
		attest<[string?, number?]>(Tuple.inferIn)
	})

	it("partial and required map what a brand of a brand brands", () => {
		const Twice = type({ a: "string" }).brand("id").brand("id").partial()
		attest<{ a?: string }>(Twice.inferIn)
		attest<Brand<Brand<{ a?: string }, "id">, "id">>(Twice.t)
	})

	it("partial and required map each branch of a union under its own brand", () => {
		const Either = type({ a: "string" })
			.brand("x")
			.or(type({ b: "number" }).brand("y"))
			.partial()
		attest<Brand<{ a?: string }, "x"> | Brand<{ b?: number }, "y">>(Either.t)
		attest<{ a?: string } | { b?: number }>(Either.inferIn)
		// beside a branch with no brand
		const Mixed = type({ "a?": "string" })
			.brand("x")
			.or({ "b?": "number" })
			.required()
		attest<Brand<{ a: string }, "x"> | { b: number }>(Mixed.t)
		attest<{ a: string } | { b: number }>(Mixed.inferIn)
		attest(Mixed({}).toString()).snap(
			"a must be a string or b must be a number"
		)
	})

	it("keyof, omit and merge read a branded object's props", () => {
		const User = type({ id: "string", "age?": "number" }).brand("user")
		const Key = User.keyof()
		attest<"id" | "age">(Key.t)
		attest(Key.expression).snap('"age" | "id"')
		// like one picked from, the copy isn't branded
		const Anonymous = User.omit("id")
		attest<{ age?: number }>(Anonymous.t)
		attest<{ age?: number }>(Anonymous.inferIn)
		attest(Anonymous.expression).snap("{ age?: number }")
		// through a brand of a brand
		const Twice = type({ left: "string", right: "number" })
			.brand("id")
			.brand("id")
		attest<"left" | "right">(Twice.keyof().t)
		attest<{ right: number }>(Twice.omit("left").t)
		// each branch of a union under its own
		const Either = type({ a: "string" }).brand("x").or({ a: "number", b: "1" })
		attest<"a">(Either.keyof().t)
		attest<{} | { b: 1 }>(Either.omit("a").t)
		// nor is a merged copy branded, whichever operand was
		const Named = User.merge({ name: "string" })
		attest<{ id: string; age?: number; name: string }>(Named.t)
		attest<{ id: string; age?: number; name: string }>(Named.inferIn)
		attest(Named.expression).snap("{ id: string, name: string, age?: number }")
		const NamedFirst = type({ name: "string" }).merge(User)
		attest<{ name: string; id: string; age?: number }>(NamedFirst.t)
		attest<{ name: string; id: string; age?: number }>(NamedFirst.inferIn)
		const Pair = type.merge(User, { name: "string" })
		attest<{ id: string; age?: number; name: string }>(Pair.t)
		attest<{ id: string; age?: number; name: string }>(Pair.inferIn)
		// a key in common is the later operand's, as for unbranded objects
		const Triple = type.merge(User, { name: "string" }, { "id?": "number" })
		attest<{ age?: number; name: string; id?: number }>(Triple.t)
		attest<{ age?: number; name: string; id?: number }>(Triple.inferIn)
		attest(Triple.expression).snap(
			"{ name: string, age?: number, id?: number }"
		)
		attest<{ left: string; right: number; c: 1 }>(Twice.merge({ c: "1" }).t)
		attest<{ c: 1; left: string; right: number }>(
			type({ c: "1" }).merge(Twice).t
		)
		attest<{ a: string; c: 1 } | { a: number; b: 1; c: 1 }>(
			Either.merge({ c: "1" }).t
		)
		// a spread and the Merge keyword copy the same way
		const Spread = type({ "...": User, name: "string" })
		attest<{ id: string; age?: number; name: string }>(Spread.t)
		attest<{ id: string; age?: number; name: string }>(Spread.inferIn)
		const merged = type.scope({
			User,
			Name: { name: "string" },
			Merged: "Merge<User, Name>"
		})
		attest<{ id: string; age?: number; name: string }>(
			merged.type("Merged").inferIn
		)
	})

	it("preserves variant methods on branded types", () => {
		const Id = type("string#Id").atLeastLength(1)
		attest<Brand<string, "Id">>(Id.infer)
		attest<string>(Id.inferIn)
		attest<Brand<string, "Id">>(Id.assert("abc"))
		attest(Id("abc") as unknown).equals("abc")
		attest(Id("").toString()).snap("must be non-empty")

		// as a pattern intersected in a definition is
		const A = type("string#id").matching("^a")
		const Expected = type("string#id & /^a/")
		attest<typeof Expected.t>(A.t)
		attest(A.expression).snap("/^a/")

		const Cents = type("number#Cents").moreThan(0)
		attest<Brand<number, "Cents">>(Cents.infer)
		attest<number>(Cents.inferIn)
		attest<Brand<number, "Cents">>(Cents.assert(5))
		attest(Cents(5) as unknown).equals(5)
		attest(Cents(0).toString()).snap("must be positive")

		const Tags = type("string[]#Tags").atLeastLength(1)
		attest<Brand<string[], "Tags">>(Tags.infer)
		attest<Brand<string[], "Tags">>(Tags.assert(["a"]))
		attest(Tags(["a"]) as unknown).equals(["a"])
		attest(Tags([]).toString()).snap("must be non-empty")

		const Created = type("Date#Created").atOrAfter(new Date(0))
		attest<Brand<Date, "Created">>(Created.infer)

		const User = type({ id: "string", name: "string" }).brand("User")
		attest<{ id: string }>(User.pick("id").infer)

		// branded non-string/number primitives and branded primitive unions resolve to BaseType, not ObjectType
		const Flag = type("boolean#Flag")
		attest<Brand<true, "Flag"> | Brand<false, "Flag">>(Flag.infer)
		// @ts-expect-error
		attest(() => Flag.pick).type.errors("Property 'pick' does not exist")

		const Amt = type("bigint#Amt")
		attest<Brand<bigint, "Amt">>(Amt.infer)
		// @ts-expect-error
		attest(() => Amt.pick).type.errors("Property 'pick' does not exist")

		const IdOrCents = type("string#Id | number#Cents")
		attest<Brand<string, "Id"> | Brand<number, "Cents">>(IdOrCents.infer)
		// @ts-expect-error
		attest(() => IdOrCents.pick).type.errors("Property 'pick' does not exist")
	})

	it("union of a branded primitive and an object isn't an object", () => {
		const IdOrIds = type("string#id | string[]")
		attest<Brand<string, "id"> | string[]>(IdOrIds.infer)
		// @ts-expect-error
		attest(() => IdOrIds.pick).type.errors("Property 'pick' does not exist")
		// a branded object still is
		const Tags = type("string[]#tags").atLeastLength(1)
		attest<Brand<string[], "tags">>(Tags.infer)
	})

	it("preserves brand on readonly and excludes brand key from structural ops", () => {
		const Obj = type({ x: "string", y: "number" }).brand("x")
		const Ro = Obj.readonly()
		attest<Brand<{ readonly x: string; readonly y: number }, "x">>(Ro.infer)
		attest<{ readonly x: string; readonly y: number }>(Ro.inferIn)

		// @ts-expect-error
		attest(() => Obj.get(" brand"))
			.throws('Key " brand" does not exist')
			.type.errors("not assignable to parameter")
		// @ts-expect-error
		attest(() => Obj.pick(" brand"))
			.throws('Key " brand" does not exist')
			.type.errors("not assignable to parameter")
	})

	it("distills nested morphs and defaults inside branded objects and tuples", () => {
		const MorphedObj = type({ a: "string.numeric.parse" }).brand("B")
		attest<Brand<{ a: number }, "B">>(MorphedObj.infer)
		attest<{ a: string }>(MorphedObj.inferIn)
		attest<Brand<{ a: number }, "B">>(MorphedObj.assert({ a: "42" }))
		attest(MorphedObj.assert({ a: "42" }) as unknown).equals({ a: 42 })

		const DefaultedObj = type({ a: "string = 'x'" }).brand("B")
		attest<Brand<{ a: string }, "B">>(DefaultedObj.infer)
		attest<{ a?: string }>(DefaultedObj.inferIn)
		attest<Brand<{ a: string }, "B">>(DefaultedObj.assert({}))
		attest(DefaultedObj.assert({}) as unknown).equals({ a: "x" })

		const MorphedTuple = type(["string.numeric.parse"]).brand("B")
		attest<Brand<[number], "B">>(MorphedTuple.infer)
		attest<[string]>(MorphedTuple.inferIn)

		const DefaultedTuple = type(["string = 'x'"]).brand("B")
		attest<Brand<[string], "B">>(DefaultedTuple.infer)
		attest<[string?]>(DefaultedTuple.inferIn)

		// distinct double-branded types survive distillation intact
		const DoubleMorphed = type("string.numeric.parse").brand("A").brand("B")
		attest<Brand<Brand<number, "A">, "B">>(DoubleMorphed.infer)
		attest<string>(DoubleMorphed.inferIn)

		const DoubleInObj = type({
			a: "string.numeric.parse",
			b: type("number").brand("A").brand("B")
		})
		attest<{ a: number; b: Brand<Brand<number, "A">, "B"> }>(DoubleInObj.infer)

		const DoubleBesideDefault = type({
			a: "string = 'x'",
			b: type("number").brand("A").brand("B")
		})
		attest<{ a: string; b: Brand<Brand<number, "A">, "B"> }>(
			DoubleBesideDefault.infer
		)
	})
})
