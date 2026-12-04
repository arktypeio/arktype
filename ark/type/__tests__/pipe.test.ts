import { attest, contextualize } from "@ark/attest"
import {
	assertNodeKind,
	flatMessagesByPath,
	intrinsic,
	registeredReference,
	writeInvalidOperandMessage,
	type ArkErrors,
	type BaseRoot
} from "@ark/schema"
import {
	discriminantJsonOf,
	writeIndiscriminableMorphMessage,
	writeMorphIntersectionMessage
} from "arksets/internal"
import type { exactEquals } from "@ark/util"
import { keywords, scope, type, type Type } from "arktype"
import type { Out, To } from "arktype/internal/attributes.ts"
import { writeMissingRightOperandMessage } from "arktype/internal/parser/shift/operand/unenclosed.ts"

contextualize(() => {
	it("base", () => {
		const T = type("number").pipe(data => `${data}`)
		attest<Type<(In: number) => Out<string>>>(T)
		attest<string>(T.infer)
		attest<number>(T.in.infer)
		const out = T(5)
		attest<string | type.errors>(out).equals("5")
		const result = T("foo")
		attest(result.toString()).snap("must be a number")
	})

	it("calls a morph without a receiver", () => {
		const T = type("number").pipe(function (this: unknown) {
			return this === undefined
		})
		attest(T(1)).equals(true)
	})

	it("disjoint", () => {
		attest(() => type("number>5").pipe(type("number<3"))).throws.snap(
			"ParseError: Intersection of > 5 and < 3 results in an unsatisfiable type"
		)
	})

	it("to", () => {
		const T = type("string.json.parse").to({
			name: "string",
			age: "number"
		})

		const tOut = T.out
		const Expected = type({
			name: "string",
			age: "number"
		})

		attest<typeof Expected.t>(tOut.t)
		attest(tOut.expression).equals(Expected.expression)
	})

	it("compiled code of a Type includes the node a morph pipes to", () => {
		// a scope shares its nodes by what they check, so these are in one of
		// their own, where nothing has compiled them
		const T = scope({})
			.type({ compiledWith: "string.numeric.parse" })
			.to({ compiledWith: "number > 41" })
		const morphs = T.internal.assertIs("morph").travMorphs
		const to = morphs[morphs.length - 1] as BaseRoot
		attest(to.unitFn).equals(undefined)
		// a Type compiles at its second call
		T({ compiledWith: "42" })
		attest(T({ compiledWith: "42" })).equals({ compiledWith: 42 })
		attest(typeof to.unitFn).equals("function")
		attest(T({ compiledWith: "41" }).toString()).snap(
			"compiledWith must be more than 41"
		)
	})

	describe("to string syntax", () => {
		it("to validator", () => {
			const trimToNonEmpty = type("string.trim |> string > 0")
			const Expected = type("string.trim").to("string > 0")

			attest<typeof Expected>(trimToNonEmpty)
			attest(trimToNonEmpty.expression).equals(Expected.expression)
		})

		it("to morph", () => {
			const trimAndParseNumber = type("string.trim |> string.numeric.parse")
			const Expected = type("string.trim").to("string.numeric.parse")

			attest<typeof Expected>(trimAndParseNumber)
			attest(trimAndParseNumber.expression).equals(Expected.expression)
		})

		it("lower precedence than union", () => {
			const T = type("string.numeric.parse |> number.integer | number.safe")
			const Expected = type("string.numeric.parse").to(
				"number.integer | number.safe"
			)

			attest<typeof Expected>(T)
			attest(T.expression).equals(Expected.expression)
		})

		it("lower precedence than union reversed", () => {
			const T = type("string.numeric.parse | number.integer |> number.safe")
			const Expected = type("string.numeric.parse | number.integer").to(
				"number.safe"
			)

			attest<typeof Expected>(T)
			attest(T.expression).equals(Expected.expression)
		})

		it("branch disjoint from what it's piped to is dropped", () => {
			// as `null |> string` throws, so no data reaches it
			const T = type("null | string.lower |> string")
			attest<(In: string) => To<string>>(T.t)
			attest(T.expression).snap("(In: string) => To<string>")
			attest(T(null).toString()).snap("must be a string")
			// one that intersects it is still piped to it
			const U = type("null | 1 | string.lower |> number")
			attest(U.expression).snap(
				"(In: string) => To<number> | (In: 1) => To<number>"
			)
			attest(U(1)).equals(1)
		})

		it("missing operand", () => {
			// @ts-expect-error
			attest(() => type("string |>")).throws(
				writeMissingRightOperandMessage("|>")
			)
		})
	})

	it("to morph", () => {
		const restringifyUser = (o: object) => JSON.stringify(o)

		const T = type("string.json.parse").to([
			{
				name: "string",
				age: "number"
			},
			"=>",
			restringifyUser
		])

		attest(T.t).type.toString.snap("(In: string) => Out<string>")

		attest<string>(T.infer)
		attest(T.json).snap({
			morphs: [
				"string",
				"$ark.parseJson",
				{
					morphs: [
						{
							required: [
								{ key: "age", value: "number" },
								{ key: "name", value: "string" }
							],
							domain: "object"
						},
						registeredReference(restringifyUser)
					]
				}
			]
		})
	})

	describe("try", () => {
		it("can catch thrown errors", () => {
			const ParseJson = type("string").pipe.try((s): object => JSON.parse(s))

			const out = ParseJson("[]")

			attest<ArkErrors | object>(out)
			attest(out).equals([])

			const badOut = ParseJson("{ unquoted: true }")

			attest(badOut.toString()).satisfies(
				/^must be valid according to an anonymous predicate \(SyntaxError: /
			)
		})

		it("errors carry the morph and what it threw", () => {
			const parseJson = (s: string): unknown => JSON.parse(s)
			const ParseJson = type("string").pipe.try(parseJson)
			const error = (ParseJson("{") as type.errors).issues[0]
			if (error.code !== "predicate") throw new Error()
			attest(error.morph).is(parseJson)
			attest(error.cause instanceof SyntaxError).equals(true)
			attest(error.predicate).equals(undefined)
			attest(error.message).snap(
				"must be valid according to parseJson (SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2))"
			)
		})

		it("try errors print a thrown value String can write", () => {
			const throwing = (thrown: unknown) =>
				type("string").pipe.try(() => {
					throw thrown
				})("x") as type.errors
			attest(throwing(Symbol("thrown")).issues[0].message).snap(
				"must be valid according to an anonymous predicate (Symbol(thrown))"
			)
			attest(throwing(Object.create(null)).issues[0].message).snap(
				"must be valid according to an anonymous predicate"
			)
			const cyclic: any = new Error("cyclic")
			cyclic.self = cyclic
			attest(JSON.parse(JSON.stringify(throwing(cyclic)))[0].message).snap(
				"must be valid according to an anonymous predicate (Error: cyclic)"
			)
			attest(JSON.parse(JSON.stringify(throwing(5n)))[0].message).snap(
				"must be valid according to an anonymous predicate (5)"
			)
		})

		it("configured text reaches try errors", () => {
			const ParseJson = scope(
				{},
				{
					predicate: {
						actual: (data, ctx) =>
							`${data}, which threw ${(ctx.cause as Error).name}`
					}
				}
			)
				.type("string")
				.pipe.try(s => JSON.parse(s))
			attest(ParseJson("{").toString()).snap(
				"must be valid according to an anonymous predicate (SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2))"
			)
		})

		it("preserves validated out", () => {
			const T = type("string").pipe.try(
				s => JSON.parse(s),
				keywords.Array.readonly
			)

			const tOut = T.out
			const ExpectedOut = keywords.Array.readonly

			attest<typeof ExpectedOut.t>(tOut.t)
			attest(tOut.expression).equals(ExpectedOut.expression)
		})
	})

	it("can't directly constrain morph", () => {
		// @ts-expect-error
		attest(() => type("string.numeric.parse").atMostLength(5))
			.throws(
				writeInvalidOperandMessage(
					"maxLength",
					intrinsic.lengthBoundable,
					keywords.string.numeric.parse.internal
				)
			)
			.type.errors("Property 'atMostLength' does not exist")
	})

	it("within type", () => {
		const notMorph = (data: boolean) => !data
		const T = type(["boolean", "=>", notMorph])
		attest<Type<(In: boolean) => Out<boolean>>>(T)

		attest(T.json).snap({
			morphs: [[{ unit: false }, { unit: true }], registeredReference(notMorph)]
		})

		const out = T(true)
		attest<boolean | type.errors>(out).equals(false)
		attest(T(1).toString()).snap("must be boolean")
	})

	it("unit branches", () => {
		const T = type("0 | 1 | 2").pipe(n => n + 1)
		attest<(In: 0 | 1 | 2) => Out<number>>(T.t)

		attest(
			discriminantJsonOf(
				T.internal.select({ method: "assertFind", kind: "union" })
			)
		).snap({
			kind: "unit",
			path: [],
			cases: { "0": true, "1": true, "2": true }
		})

		attest(T(0)).equals(1)
		attest(T(3).toString()).snap("must be 0, 1 or 2")
	})

	it("unit branch a morph's input overlaps, jitless", () => {
		// discriminated, so the union is determinate though the morph's input
		// holds "a", which an uncompiled transform must still send to its case
		const T = scope({}, { jitless: true }).type("string.url.parse | '' | 'a'")
		attest(T("a")).equals("a")
		attest(T("")).equals("")
		attest(T("https://a.b")).instanceOf(URL)
		attest(T("x").toString()).snap("must be a URL string")
	})

	it("type instance reference", () => {
		const User = type({
			name: "string",
			age: "number"
		})
		const parseUser = type("string").pipe(s => JSON.parse(s), User)

		attest<
			(In: string) => To<{
				name: string
				age: number
			}>
		>(parseUser.t)

		const validUser = { name: "David", age: 30 }
		attest(parseUser(JSON.stringify(validUser))).equals(validUser)
		const missingKey = { name: "David" }
		attest(parseUser(JSON.stringify(missingKey)).toString()).snap(
			"age must be a number (was missing)"
		)
	})

	it("many pipes", () => {
		const pipeAlphabet = type("'a'").pipe(
			s => `${s}b` as const,
			s => `${s}c` as const,
			s => `${s}d` as const,
			s => `${s}e` as const,
			s => `${s}f` as const,
			s => `${s}g` as const,
			s => `${s}h` as const,
			s => `${s}i` as const,
			s => `${s}j` as const,
			s => `${s}k` as const,
			s => `${s}l` as const,
			s => `${s}m` as const,
			s => `${s}n` as const,
			s => `${s}o` as const,
			s => `${s}p` as const,
			s => `${s}q` as const,
			s => `${s}r` as const
		)
		attest<"abcdefghijklmnopqr">(pipeAlphabet.infer)
		attest(pipeAlphabet("a")).equals("abcdefghijklmnopqr")
	})

	it("uses pipe for consecutive types", () => {
		const Bar = type({ bar: "number" })
		const T = type({ foo: "string" }).pipe(Bar)
		attest<{
			foo: string
			bar: number
		}>(T.t)
		const Expected = type({ foo: "string", bar: "number" })
		attest(T.json).equals(Expected.json)
	})

	it("extract in/out at path", () => {
		const T = type({
			foo: type("number").pipe(n => `${n}`, type.string)
		})

		attest<{ foo: number }>(T.in.t)
		attest(T.in.expression).snap("{ foo: number }")

		attest<{ foo: string }>(T.out.t)
		attest(T.out.expression).snap("{ foo: string }")
	})

	it("uses pipe for many consecutive types", () => {
		const T = type({ a: "1" }).pipe(
			type({ b: "1" }),
			type({ c: "1" }),
			type({ d: "1" })
		)
		attest<
			Type<{
				a: 1
				b: 1
				c: 1
				d: 1
			}>
		>(T)
		const Expected = type({ a: "1", b: "1", c: "1", d: "1" })
		attest(T.json).equals(Expected.json)
	})

	it("two morphs", () => {
		const inefficientStringIsEmpty = type("string").pipe(
			s => s.length,
			length => length === 0
		)

		attest<(In: string) => Out<boolean>>(inefficientStringIsEmpty.t)
		attest(inefficientStringIsEmpty("")).equals(true)
		attest(inefficientStringIsEmpty("foo")).equals(false)
		attest(inefficientStringIsEmpty(0).toString()).snap("must be a string")
	})

	// https://github.com/arktypeio/arktype/issues/1023
	it("parses what's chained from a keyword's in or out as a definition", () => {
		const In = type("string.trim").in.or("null | 1")
		attest<string | 1 | null>(In.t)
		attest(In.expression).snap("string | 1 | null")
		// "null" is also a node schema, of a domain no compiled check allows
		const Out = type("string.numeric.parse").out.or("null")
		attest<number | null>(Out.t)
		attest(Out.json).equals(type("number | null").json)
		// its first call isn't compiled
		for (let call = 0; call < 2; call++) attest(Out(null)).equals(null)
	})

	it("any as out", () => {
		const T = type("string", "=>", s => s as any)
		attest<string>(T.in.infer)
		attest<any>(T.infer)
	})

	it("any as out beside other props", () => {
		const BesidePlain = type({
			a: ["string", "=>", s => s as any],
			b: "number"
		})
		attest(BesidePlain.infer).type.toString.snap("{ a: any; b: number }")
		attest(BesidePlain.inferIn).type.toString.snap("{ a: string; b: number }")

		const BesideMorph = type({
			a: ["string", "=>", s => s as any],
			n: "string.numeric.parse"
		})
		attest(BesideMorph.infer).type.toString.snap("{ a: any; n: number }")
		attest(BesideMorph.inferIn).type.toString.snap("{ a: string; n: string }")
	})

	it("any as out in an array, tuple or union", () => {
		const MorphAny = type("string", "=>", s => s as any)
		const List = MorphAny.array()
		attest(List.infer).type.toString.snap("any[]")
		attest(List.inferIn).type.toString.snap("string[]")
		const Tuple = type([MorphAny, "number"])
		attest(Tuple.infer).type.toString.snap("[any, number]")
		attest(Tuple.inferIn).type.toString.snap("[string, number]")
		const Union = type({ a: MorphAny }).or("string")
		attest(Union.infer).type.toString.snap("string | { a: any }")
		attest(Union.inferIn).type.toString.snap("string | { a: string }")
	})

	it("any as out in a cyclic scope", () => {
		const types = scope({
			node: { a: ["string", "=>", s => s as any], "next?": "node" }
		}).export()
		attest(types.node.infer).type.toString.snap("{ a: any; next?: any }")
	})

	it("function returning any as out", () => {
		const MorphFnAny = type("string").pipe(
			s => (x: string) => JSON.parse(s + x)
		)
		attest(MorphFnAny.infer).type.toString.snap("(x: string) => any")
		attest(type({ f: MorphFnAny }).infer).type.toString.snap(
			"{ f: (x: string) => any }"
		)
		attest(MorphFnAny.array().infer).type.toString.snap(
			"((x: string) => any)[]"
		)
		attest(type([MorphFnAny, "number"]).infer).type.toString.snap(
			"[(x: string) => any, number]"
		)
		attest(MorphFnAny.or("number").infer).type.toString.snap(
			"number | ((x: string) => any)"
		)
	})

	it("JSON.parse as out", () => {
		const T = type({ parse: type("string").pipe(() => JSON.parse) })
		attest<true, exactEquals<typeof T.infer, { parse: typeof JSON.parse }>>()
	})

	it("never as out", () => {
		const T = type("string", "=>", s => s as never)
		attest<string>(T.in.infer)
		attest<never>(T.infer)
	})

	it("return error", () => {
		const divide100By = type("number", "=>", (n, ctx) =>
			n !== 0 ? 100 / n : ctx.error("non-zero")
		)
		attest<(In: number) => Out<number>>(divide100By.t)
		attest(divide100By(5)).equals(20)
		attest(divide100By(0).toString()).snap("must be non-zero")
	})

	it("stops at a morph returning any error its ctx.error added", () => {
		let piped = 0
		const T = type("string").pipe(
			(s, ctx) => {
				const first = ctx.error("a letter")
				ctx.error("a digit")
				return first
			},
			() => piped++
		)
		attest(T("x").toString()).snap(`must be a letter
must be a digit`)
		attest(piped).equals(0)
	})

	it("passes on an error an earlier morph added as a later one's output", () => {
		let added: unknown
		let received: unknown
		const T = type("string").pipe(
			(s, ctx) => {
				added = ctx.error("a letter")
				return s
			},
			() => added,
			e => {
				received = e
				return "received"
			}
		)
		attest(T("x").toString()).snap("must be a letter")
		attest(received).is(added)
	})

	it("returns a type's output when called with a morph's ctx", () => {
		const T = type("string").pipe((s, ctx) =>
			// a Type's signature takes only data
			type({ a: "string.trim" }).internal(JSON.parse(s), ctx)
		)
		attest(T('{"a":" x "}')).equals({ a: "x" })
	})

	it("flattens an intersection a piped node raises into the one at its path", () => {
		// a cyclic node a morph pipes to is applied in its own traversal, whose errors are merged
		const $ = scope({ node: { s: "(string >= 5) & /^a/", "next?": "node" } })
		const T = type({ s: "string" }).pipe((o, ctx) => {
			ctx.error({ expected: "own", path: ["s"] })
			return o
		}, $.type("node"))
		const out = T({ s: "b" }) as ArkErrors
		attest(out.summary).snap(`s must be own
s must be matched by ^a
s must be at least 5 characters`)
		attest(flatMessagesByPath(out)).snap({
			s: [
				"must be own",
				"must be matched by ^a",
				"must be at least 5 characters"
			]
		})
	})

	it("checks a result only against the errors its morph added", () => {
		let reads = 0
		let counted: object | undefined
		const T = type({ v: "number" })
			.pipe((o, ctx) => {
				// counts each error read in the errors added so far
				counted ??= ctx.errors._ = new Proxy(ctx.errors._, {
					get: (target, k) => {
						if (typeof k === "string" && /^\d+$/.test(k)) reads++
						return Reflect.get(target, k)
					}
				})
				return { w: o.v }
			})
			.array()
		const data = Array.from({ length: 1000 }, (_, i) =>
			i % 2 ? { v: i } : { v: "x" }
		)
		attest(T(data).toString().split("\n").length).equals(500)
		attest(reads < 2 * data.length).equals(true)
	})

	it("at path", () => {
		const T = type({ a: ["string", "=>", data => data.length] })
		attest<{ a: (In: string) => Out<number> }>(T.t)

		const input = { a: "four" }

		const out = T(input)

		attest<{ a: number } | type.errors>(out).equals({ a: 4 })
	})

	it("morph union error paths", () => {
		const Either = type({ a: "string" }).or({ b: "string" })
		const T = type({ v: ["string", "=>", () => Either({})] })

		attest(T({ v: "x" }).toString()).snap(
			"v.a must be a string or v.b must be a string"
		)
	})

	it("nested morph error paths", () => {
		const $ = scope({})
		const Inner = $.type({ c: "number" })
		const Middle = $.type({ b: ["object", "=>", o => Inner(o)] })
		const Outer = $.type({ a: ["object", "=>", o => Middle(o)] })
		const out = Outer({ a: { b: { c: "x" } } }) as ArkErrors

		attest(out.toString()).snap("a.b.c must be a number")
		attest(out.issues[0].path).snap(["a", "b", "c"])
	})

	it("unary morph arity", () => {
		const T = type({
			a: ["string", "=>", (s: string, ...rest: unknown[]) => rest.length]
		})
		attest(T.assert({ a: "x" }).a).equals(0)
	})

	it("calls a morph as it was parsed after its length changes", () => {
		const double = (n: number) => n * 2
		type(["number", "=>", double])
		Object.defineProperty(double, "length", { value: 2 })
		const T = type(["number", "=>", double])
		// compiled once it's used again
		attest([T(1), T(1)]).equals([2, 2])
	})

	it("array props before elements", () => {
		const $ = scope({})
		const calls: string[] = []
		const Trimmed = $.type("string").pipe(s => {
			calls.push(s)
			return s.trim()
		})
		const T = $.type(Trimmed.array()).and({ foo: Trimmed })
		const out = T.assert(Object.assign([" a"], { foo: " f" }))
		attest(calls).equals([" f", " a"])
		attest(out.foo).equals("f")
		attest([...out]).equals(["a"])
	})

	it("doesn't pipe on error", () => {
		const addOne = (o: { a: number }) => o.a + 1
		const appendExclamation = (o: { a: string }) => o.a + "!"
		const A = type({ a: "number" }).pipe(addOne)
		const B = type({ a: "string" }, "=>", appendExclamation)

		const T = B.or(A)

		attest<
			| ((In: { a: string }) => Out<string>)
			| ((In: { a: number }) => Out<number>)
		>(T.t)
		attest(T.json).snap([
			{
				morphs: [
					{ required: [{ key: "a", value: "number" }], domain: "object" },
					registeredReference(addOne)
				]
			},
			{
				morphs: [
					{ required: [{ key: "a", value: "string" }], domain: "object" },
					registeredReference(appendExclamation)
				]
			}
		])

		attest(T({ a: 2 })).snap(3)
	})

	it("in array", () => {
		const types = scope({
			lengthOfString: ["string", "=>", data => data.length],
			mapToLengths: "lengthOfString[]"
		}).export()
		attest<((In: string) => Out<number>)[]>(types.mapToLengths.t)
		const out = types.mapToLengths(["1", "22", "333"])
		attest<number[] | type.errors>(out).equals([1, 2, 3])
	})

	it("object to string", () => {
		const T = type([{ a: "string" }, "=>", data => JSON.stringify(data)])
		const out = T({ a: "foo" })
		attest<string | type.errors>(out).snap('{"a":"foo"}')
	})

	it(".out inferred based on validatedOut", () => {
		const Unvalidated = type("string").pipe(s => s.length)

		attest<number>(Unvalidated.infer)
		// .out won't be known at runtime
		attest<Type<unknown>>(Unvalidated.out)

		const validated = Unvalidated.pipe(type("number"))
		// now that the output is a validated, type, out can be used standalone
		attest<Type<number>>(validated.out)
	})

	it("intersection", () => {
		const stringifyNumberMorph = (data: number) => `${data}`
		const $ = scope({
			b: "3.14",
			a: ["number", "=>", stringifyNumberMorph],
			aAndB: () => $.type("a&b"),
			bAndA: () => $.type("b&a")
		})
		const types = $.export()

		attest<(In: 3.14) => Out<string>>(types.aAndB.t)
		attest(types.aAndB.json).snap({
			morphs: [{ unit: 3.14 }, registeredReference(stringifyNumberMorph)]
		})
		attest<typeof types.aAndB>(types.bAndA)
		attest(types.bAndA).equals(types.aAndB)
	})

	it("intersection keeps its inputs' morphs", () => {
		const id = (o: object) => o
		const A = type({ a: "string.numeric.parse" }).pipe(id)
		const B = type({ b: "string" }).pipe(id)
		const T = A.and(B) as type.Any
		attest(T({ a: "5", b: "x" })).equals({ a: 5, b: "x" })
	})

	it("object intersection", () => {
		const _pipeScopedObjectIntersection = (data: { a: 1 }) => `${data}`
		const $ = scope({
			a: [{ a: "1" }, "=>", _pipeScopedObjectIntersection],
			b: { b: "2" },
			c: "a&b"
		})
		const types = $.export()

		attest(types.c.t).type.toString.snap("(In: { a: 1; b: 2 }) => Out<string>")
		attest(types.c.json).snap({
			morphs: [
				{
					required: [
						{ key: "a", value: { unit: 1 } },
						{ key: "b", value: { unit: 2 } }
					],
					domain: "object"
				},
				registeredReference(_pipeScopedObjectIntersection)
			]
		})
	})

	it("union", () => {
		const _stringifyNumberUnionPipe = (data: number) => `${data}`
		const types = scope({
			a: ["number", "=>", _stringifyNumberUnionPipe],
			b: "boolean",
			aOrB: "a|b",
			bOrA: "b|a"
		}).export()
		attest<boolean | ((In: number) => Out<string>)>(types.aOrB.t)

		attest(types.aOrB.json).snap([
			{
				morphs: ["number", registeredReference(_stringifyNumberUnionPipe)]
			},
			{ unit: false },
			{ unit: true }
		])
		attest<typeof types.aOrB>(types.bOrA)
		attest(types.bOrA.json).equals(types.aOrB.json)
	})

	it("union with output", () => {
		const T = type("number|string.numeric.parse")
		attest<number>(T.infer)
		attest<string | number>(T.inferIn)
	})

	it("deep union", () => {
		const _stringifyNumberUnionPipeDeep = (data: number) => `${data}`
		const types = scope({
			a: { a: ["number>0", "=>", _stringifyNumberUnionPipeDeep] },
			b: { a: "Function" },
			c: "a|b"
		}).export()
		attest<
			| {
					a: (In: number) => Out<string>
			  }
			| {
					a: Function
			  }
		>(types.c.t)

		attest(types.c.json).snap({
			required: [
				{
					key: "a",
					value: [
						{
							morphs: [
								{ domain: "number", min: { exclusive: true, rule: 0 } },
								registeredReference(_stringifyNumberUnionPipeDeep)
							]
						},
						"Function"
					]
				}
			],
			domain: "object"
		})
	})

	it("chained reference", () => {
		const stringToLength = (s: string) => s.length
		const isZeroLength = (n: number) => n === 0
		const $ = scope({
			a: type("string").pipe(stringToLength),
			b: () => $.type("a").pipe(isZeroLength)
		})
		const types = $.export()
		attest<(In: string) => Out<boolean>>(types.b.t)

		attest(types.b.json).snap({
			morphs: [
				"string",
				registeredReference(stringToLength),
				registeredReference(isZeroLength)
			]
		})
	})

	it("chained nested", () => {
		const chainedNestedToLength = (s: string) => s.length
		const chainedNestedGetA = ({ a }: { a: number }) => a === 0
		const $ = scope({
			a: type("string").pipe(chainedNestedToLength),
			b: () => $.type({ a: "a" }).pipe(chainedNestedGetA)
		})

		const types = $.export()
		attest<(In: { a: string }) => Out<boolean>>(types.b.t)
		attest(types.b.json).snap({
			morphs: [
				{
					required: [
						{
							key: "a",
							value: {
								morphs: ["string", registeredReference(chainedNestedToLength)]
							}
						}
					],
					domain: "object"
				},
				registeredReference(chainedNestedGetA)
			]
		})
	})

	it("directly nested", () => {
		const _directlyNestedStringToLength = (s: string) => s.length
		const _directlyNestedRoot = ({ A }: { A: number }) => A === 0
		const A = type("string", "=>", _directlyNestedStringToLength)
		const T = type(
			{
				// doesn't work with a nested tuple expression here due to a TS limitation
				A
			},
			"=>",
			_directlyNestedRoot
		)
		attest<(In: { A: string }) => Out<boolean>>(T.t)
		assertNodeKind(T.internal, "morph")
		attest(T.json).snap({
			morphs: [
				{
					required: [
						{
							key: "A",
							value: {
								morphs: [
									"string",
									registeredReference(_directlyNestedStringToLength)
								]
							}
						}
					],
					domain: "object"
				},
				registeredReference(_directlyNestedRoot)
			]
		})
	})

	it("discriminable tuple union", () => {
		const _discriminableTupleUnionPipe = (s: [string]) => [...s, "!"]
		const $ = scope({
			a: () => $.type(["string"]).pipe(_discriminableTupleUnionPipe),
			b: ["number"],
			c: () => $.type("a|b")
		})
		const types = $.export()

		attest<[number] | ((In: [string]) => Out<string[]>)>(types.c.t)

		attest(discriminantJsonOf(types.c.internal.assertIs("union"))).snap({
			kind: "domain",
			path: ["0"],
			cases: {
				'"number"': {
					sequence: { prefix: ["number"] },
					proto: "Array",
					exactLength: 1
				},
				'"string"': {
					morphs: [
						{
							sequence: { prefix: ["string"] },
							proto: "Array",
							exactLength: 1
						},
						registeredReference(_discriminableTupleUnionPipe)
					]
				}
			}
		})
	})

	it("ArkTypeError not included in return", () => {
		const ParsedInt = type([
			"string",
			"=>",
			(s, ctx) => {
				const result = Number.parseInt(s)
				if (Number.isNaN(result)) return ctx.error("an integer string")

				return result
			}
		])
		attest<(In: string) => Out<number>>(ParsedInt.t)
		attest(ParsedInt("5")).snap(5)
		attest(ParsedInt("five").toString()).snap("must be an integer string")
	})

	it("nullable return", () => {
		const toNullableNumber = type(["string", "=>", s => s.length || null])
		attest<(In: string) => Out<number | null>>(toNullableNumber.t)
	})

	it("undefinable return", () => {
		const toUndefinableNumber = type([
			"string",
			"=>",
			s => s.length || undefined
		])
		attest<(In: string) => Out<number | undefined>>(toUndefinableNumber.t)
	})

	it("null or undefined return", () => {
		const toMaybeNumber = type([
			"string",
			"=>",
			s =>
				s.length === 0 ? undefined
				: s.length === 1 ? null
				: s.length
		])
		attest<(In: string) => Out<number | null | undefined>>(toMaybeNumber.t)
	})

	it("deep intersection", () => {
		const _deepIntersectionPipePlusOne = (data: number) => data + 1
		const types = scope({
			a: { a: ["number>0", "=>", _deepIntersectionPipePlusOne] },
			b: { a: "1" },
			c: "a&b"
		}).export()
		attest<{ a: (In: 1) => Out<number> }>(types.c.t)

		attest(types.c.json).snap({
			required: [
				{
					key: "a",
					value: {
						morphs: [
							{ unit: 1 },
							registeredReference(_deepIntersectionPipePlusOne)
						]
					}
				}
			],
			domain: "object"
		})
	})

	it("morph intersection", () => {
		attest(() =>
			scope({
				a: ["string", "=>", data => `${data}`],
				b: ["string", "=>", data => `${data}!!!`],
				c: "a&b"
			}).export()
		).throws(
			writeMorphIntersectionMessage(
				"(In: string) => Out<unknown>",
				"(In: string) => Out<unknown>"
			)
		)
	})

	it("indiscriminable union", () => {
		attest(() => {
			scope({
				a: ["/.*/", "=>", s => s.trim()],
				b: "string",
				c: "a|b"
			}).export()
		}).throws(
			writeIndiscriminableMorphMessage("string", "(In: /.*/) => Out<unknown>")
		)
	})

	it("deep morph intersection", () => {
		attest(() => {
			scope({
				a: { a: ["number", "=>", data => `${data}`] },
				b: { a: ["number", "=>", data => `${data}!!!`] },
				c: "a&b"
			}).export()
		}).throws(
			writeMorphIntersectionMessage(
				"(In: number) => Out<unknown>",
				"(In: number) => Out<unknown>"
			)
		)
	})

	it("deep indiscriminable", () => {
		const $ = scope({
			a: { foo: ["string", "=>", s => s.trim()] },
			b: { foo: "symbol" },
			c: { bar: "symbol" }
		})

		// this is fine as a | b can be discriminated via foo
		const T = $.type("a|b")
		attest<
			| {
					foo: (In: string) => Out<string>
			  }
			| {
					foo: symbol
			  }
		>(T.t)

		attest(() => $.type("a|c")).throws(
			writeIndiscriminableMorphMessage(
				"{ bar: symbol }",
				"{ foo: (In: string) => Out<unknown> }"
			)
		)
	})

	it("array double intersection", () => {
		attest(() => {
			scope({
				a: { a: ["number>0", "=>", data => data + 1] },
				b: { a: ["number>0", "=>", data => data + 2] },
				c: "a[]&b[]"
			}).export()
		}).throws(
			writeMorphIntersectionMessage(
				"(In: number > 0) => Out<unknown>",
				"(In: number > 0) => Out<unknown>"
			)
		)
	})

	it("indiscriminable union past a redundant branch", () => {
		attest(() =>
			type.or(
				{ "kind?": "'b'" },
				{ a: "number", kind: "1" },
				{ kind: "'b'" },
				type({ kind: "number" }).pipe(o => o)
			)
		).throws(
			writeIndiscriminableMorphMessage(
				"{ a: number, kind: 1 }",
				"(In: { kind: number }) => Out<unknown>"
			)
		)
	})

	it("undiscriminated morph at path", () => {
		attest(() => {
			scope({
				a: { a: ["string", "=>", s => s.trim()] },
				b: { b: "bigint" },
				c: { key: "a|b" }
			}).export()
		}).throws(
			writeIndiscriminableMorphMessage(
				"{ a: (In: string) => Out<unknown> }",
				"{ b: bigint }"
			)
		)
	})

	it("undiscriminated morph shared through a deep DAG", () => {
		// each level doubles the paths to the morph, so comparing their refs
		// pairwise outlasts the timeout
		let Trimmed: type.Any = type(["string", "=>", (s: string) => s.trim()])
		let Unmorphed: type.Any = type("string")
		for (let i = 0; i < 13; i++) {
			Trimmed = type({ "l?": Trimmed, "r?": Trimmed.array() })
			Unmorphed = type({ "l?": Unmorphed, "r?": Unmorphed.array() })
		}
		attest(() => Trimmed.or(Unmorphed)).throws(
			writeIndiscriminableMorphMessage(Unmorphed.expression, Trimmed.expression)
		)
	})

	it("undiscriminated morph at an element", () => {
		const Trimmed = ["string", "=>", (s: string) => s.trim()] as const
		const Measured = ["string", "=>", (s: string) => s.length] as const
		attest(() =>
			type({ a: [Trimmed] }).or({ a: [Measured], b: "string" })
		).throws(
			writeIndiscriminableMorphMessage(
				"{ a: [(In: string) => Out<unknown>] }",
				"{ a: [(In: string) => Out<unknown>], b: string }"
			)
		)
		attest(() =>
			type({ a: [{ b: Trimmed }] }).or({ a: [{ b: Measured }], c: "string" })
		).throws(
			writeIndiscriminableMorphMessage(
				"{ a: [{ b: (In: string) => Out<unknown> }] }",
				"{ a: [{ b: (In: string) => Out<unknown> }], c: string }"
			)
		)
		attest(() =>
			type({ a: [{ b: Trimmed }, "[]"] }).or({
				a: [{ b: Measured }, "[]"],
				c: "string"
			})
		).throws(
			writeIndiscriminableMorphMessage(
				"{ a: { b: (In: string) => Out<unknown> }[] }",
				"{ a: { b: (In: string) => Out<unknown> }[], c: string }"
			)
		)
	})

	it("helper morph intersection", () => {
		attest(() =>
			type("string")
				.pipe(s => s.length)
				.and(type("string").pipe(s => s.length))
		).throws(
			writeMorphIntersectionMessage(
				"(In: string) => Out<unknown>",
				"(In: string) => Out<unknown>"
			)
		)
	})

	it("a morph meets itself", () => {
		const T = type({ n: "string.numeric.parse", id: "string" }).and({
			n: "string.numeric.parse",
			name: "string"
		})
		attest<{ n: (In: string) => To<number>; id: string; name: string }>(T.t)
		attest(T({ n: "1", id: "a", name: "b" })).equals({
			n: 1,
			id: "a",
			name: "b"
		})
		attest<(In: string) => To<number>>(
			type("string.numeric.parse & string.numeric.parse").t
		)
	})

	it("one morph from two inputs takes what both do", () => {
		const toLength = (s: string) => s.length
		const Short = type("'a' | 'bc'").pipe(toLength)
		const T = type("string").pipe(toLength).and(Short)
		attest<(In: "a" | "bc") => Out<number>>(T.t)
		attest(T.expression).snap('(In: "a" | "bc") => Out<unknown>')
		attest(T("bc")).equals(2)
		attest(T("def").toString()).snap('must be "a" or "bc"')
	})

	it("morphs with disjoint inputs are disjoint", () => {
		const X = type("'x'").pipe(() => 1)
		const Y = type("'y'").pipe(() => 2)
		// with the union's other branch, since a root that's never throws
		const Either = X.or("boolean").and(Y.or("boolean"))
		attest<boolean>(Either.t)
		attest(Either.expression).snap("boolean")

		attest(X.overlaps(Y)).equals(false)
		attest(X.extends(Y)).equals(false)
		attest(X.or(Y).extends(X)).equals(false)
		attest(X.extends(X.or(Y))).equals(true)
		attest(() => X.and(Y)).throws.snap(
			'ParseError: Intersection of "x" and "y" results in an unsatisfiable type'
		)
	})

	it("objects disjoint at a key are disjoint whatever morphs they hold", () => {
		const Measured = type({ a: type("string").pipe(s => s.length), k: "'a'" })
		const Trimmed = type({ a: type("string").pipe(s => s.trim()), k: "'b'" })

		attest(Measured.overlaps(Trimmed)).equals(false)
		attest(Measured.extends(Trimmed)).equals(false)
		attest(() => Measured.and(Trimmed)).throws.snap(
			'ParseError: Intersection at k of "a" and "b" results in an unsatisfiable type'
		)
		attest(() =>
			type({ k: "'a'", z: type("string").pipe(s => s.length) }).and({
				k: "'b'",
				z: type("string").pipe(s => s.trim())
			})
		).throws.snap(
			'ParseError: Intersection at k of "a" and "b" results in an unsatisfiable type'
		)
	})

	it("union helper undiscriminated", () => {
		attest(() =>
			type("string")
				.pipe(s => s.length)
				.or("'foo'")
		).throws(
			writeIndiscriminableMorphMessage("(In: string) => Out<unknown>", '"foo"')
		)
	})

	it("indeterminate union hints at a fix", () => {
		attest(() =>
			type("unknown")
				.pipe(v => Number(v))
				.to("number.integer")
				.or("null")
		).throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: (In: unknown) => To<number % 1>
Right: null
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.`)

		const Narrowed = type("string.integer.parse | number.integer | null")
		attest<number | null>(Narrowed.infer)
		attest(Narrowed("5")).equals(5)

		const Piped = type("unknown").pipe(v => (v === null ? v : Number(v)))
		attest(Piped(null)).equals(null)
	})

	// https://github.com/arktypeio/arktype/issues/1613
	it("indeterminate union error identifies conflicting morph paths and names", () => {
		const AnonA = type("string").pipe(val => val)
		const AnonB = type("string").pipe(val => val)
		attest(() => AnonA.array().or(AnonB.array())).throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: (In: string) => Out<unknown>[]
Right: (In: string) => Out<unknown>[]
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.
Conflicting morph at [number] (distinct morphs with identical expressions)`)

		const toPlayerId = (val: string) => val
		const toLocationId = (val: string) => val
		const PlayerSchema = type("string").pipe(toPlayerId)
		const LocationSchema = type("string").pipe(toLocationId)
		attest(() => PlayerSchema.array().or(LocationSchema.array())).throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: (In: string) => Out<unknown>[]
Right: (In: string) => Out<unknown>[]
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.
Conflicting morph at [number]: toLocationId vs toPlayerId`)

		const DescribedA = type("string")
			.pipe(val => val)
			.describe("PlayerId")
		const DescribedB = type("string")
			.pipe(val => val)
			.describe("LocationId")
		attest(() => DescribedA.array().or(DescribedB.array())).throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: (In: string) => Out<unknown>[]
Right: (In: string) => Out<unknown>[]
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.
Conflicting morph at [number]: LocationId vs PlayerId`)
		attest(() => DescribedA.or(DescribedB)).throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: (In: string) => Out<unknown>
Right: (In: string) => Out<unknown>
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.
Conflicting morphs: LocationId vs PlayerId`)

		attest(() => type({ a: "string", x: "string = 'foo'" }).or({ b: "string" }))
			.throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: { a: string, x: string = "foo" }
Right: { b: string }
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.
Conflicting morph at x`)

		attest(() => type(["string", "number = 1"]).or(["string", "number = 2"]))
			.throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: [string, number = 1]
Right: [string, number = 2]
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.
Conflicting morph at [1]`)
	})

	it("allows undiscriminated union if morphs are equal", () => {
		const getObjectValues = (o: { foo: 1 } | { bar: 1 }) => Object.values(o)
		const T = type({ foo: "1" }).or({ bar: "1" }).pipe(getObjectValues)

		attest<
			(
				In:
					| {
							foo: 1
					  }
					| {
							bar: 1
					  }
			) => Out<1[]>
		>(T.t)

		attest(T.json).snap({
			morphs: [
				[
					{ required: [{ key: "bar", value: { unit: 1 } }], domain: "object" },
					{ required: [{ key: "foo", value: { unit: 1 } }], domain: "object" }
				],
				registeredReference(getObjectValues)
			]
		})
		attest(T({ foo: 1 })).snap([1])
		attest(T({ bar: 1 })).snap([1])
		attest(T({ baz: 2 }).toString()).snap("bar must be 1 or foo must be 1")
	})
	it("allows undiscriminated union if morphs at path are equal", () => {
		const T = type({ l: "1", n: "string.numeric.parse" }, "|", {
			r: "1",
			n: "string.numeric.parse"
		})

		attest(T).type.toString.snap(`Type<
	| { l: 1; n: (In: string) => To<number> }
	| { r: 1; n: (In: string) => To<number> },
	{}
>`)

		attest(T.expression).snap(
			"{ l: 1, n: (In: /^(?:(?:0|[1-9]\\d*)(?:\\.\\d+)?|\\.\\d+|-(?:[1-9]\\d*(?:\\.\\d+)?|0?\\.\\d*[1-9]\\d*))(?:[Ee][+-]?\\d+)?$/ & parsesFinite) => Out<number> } | { n: (In: /^(?:(?:0|[1-9]\\d*)(?:\\.\\d+)?|\\.\\d+|-(?:[1-9]\\d*(?:\\.\\d+)?|0?\\.\\d*[1-9]\\d*))(?:[Ee][+-]?\\d+)?$/ & parsesFinite) => Out<number>, r: 1 }"
		)
		attest(T({ l: 1, n: "234" })).snap({ l: 1, n: 234 })
		attest(T({ r: 1, n: "234" })).snap({ r: 1, n: 234 })
		attest(T({ l: 1, r: 1, n: "234" })).snap({ l: 1, r: 1, n: 234 })
		attest(T({ n: "234" }).toString()).snap("l must be 1 or r must be 1")
	})
	it("fails on indiscriminable morph in nested union", () => {
		const indiscriminable = () =>
			type({
				foo: "boolean | string.date.parse"
			}).or({
				foo: "boolean | string.json.parse"
			})

		attest(indiscriminable).throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: { foo: (In: string.date) => Out<Date> | false | true }
Right: { foo: (In: string) => Out<number | string | { [string]: $jsonData } & isPlainObjectOrArray | false | null | true> | false | true }
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.
Conflicting morph at foo: parseDate vs parseJson`)
	})

	it("a morph with no input is narrowed by what it's intersected with", () => {
		const stringify = (data: unknown) => `${data}`
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const Stringify = $.schema({ morphs: [stringify] })
			const T = Stringify.and("number")
			attest(T.json).equals({
				morphs: ["number", registeredReference(stringify)]
			})
			attest($.type("number").and(Stringify).equals(T)).equals(true)
			attest(T(1) as unknown).equals("1")
			attest(T(1) as unknown).equals("1")
			attest(T("1").toString()).equals("must be a number")
			// unknown narrows it no further
			attest(Stringify.and("unknown").json).equals(Stringify.json)
			attest(Stringify.extends("unknown")).equals(true)
			attest(() => Stringify.or("string")).throws(
				writeIndiscriminableMorphMessage(
					"string",
					"(In: unknown) => Out<unknown>"
				)
			)
		}
	})

	it("a morph on another branch of a key's union leaves what the branches share", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const Parsed = $.type({ n: "string.numeric.parse | number" })
			// each allows { n: number } and neither transforms it, so the one
			// allowing more is the union
			const T = $.type({ n: "number" }).or(Parsed)
			attest(T.equals(Parsed)).equals(true)
			attest(Parsed.or({ n: "number" }).equals(Parsed)).equals(true)
			for (let call = 0; call < 3; call++) {
				attest(T({ n: 1 })).equals({ n: 1 })
				attest(T({ n: "2" })).equals({ n: 2 })
				attest(T({ n: "two" }).toString()).equals(
					"n must be a well-formed numeric string"
				)
			}
		}
	})

	it("a union is determinate however its branches were grouped", () => {
		const measure = (s: string) => s.length
		const Zero = type({ n: "0" })
		const Measured = type({ n: ["string", "=>", measure] })
		const T = Zero.or(Zero).or(Measured)
		attest(T.expression).snap("{ n: (In: string) => Out<unknown> | 0 }")
		attest(Zero.or(Zero.or(Measured)).equals(T)).equals(true)

		const double = (n: number) => n * 2
		const Doubled = type({ n: ["number", "=>", double] })
		const Missing = type({ n: "undefined" }).or({ "n?": "undefined" })
		attest(
			Doubled.or({ n: "undefined" }).or({ "n?": "undefined" }).expression
		).snap("{ n?: (In: number) => Out<unknown> | undefined }")
		attest(
			Doubled.or({ n: "undefined" })
				.or({ "n?": "undefined" })
				.equals(Doubled.or(Missing))
		).equals(true)
	})

	it("branches alike only at a case's value are checked as they are", () => {
		const measure = (s: string) => s.length
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			// pruned of k, the first would transform what the second allows
			const T = $.type({
				k: [["'long'", "=>", measure], "|", "'a'"],
				y: "string"
			})
				.or({ k: "'a'", z: "1" })
				.or({ k: "'c'" })
			for (let call = 0; call < 3; call++) {
				attest(T({ k: "a", y: "", z: 1 })).equals({ k: "a", y: "", z: 1 })
				attest(T({ k: "a", z: 1 })).equals({ k: "a", z: 1 })
				attest(T({ k: "long", y: "" })).equals({ k: 4, y: "" })
				attest(T({ k: "c" })).equals({ k: "c" })
				attest(T({ k: "a" }).toString()).equals(
					"y must be a string or z must be 1"
				)
			}
		}
	})

	it("a morph applying to some of what branches share is indeterminate", () => {
		const measure = (s: string) => s.length
		const Measured = type({ n: [["string", "=>", measure], "|", "0"] })
		const Either = type({ n: "string | 0" })
		attest(() => Either.or(Measured)).throws(
			writeIndiscriminableMorphMessage(Either.expression, Measured.expression)
		)
		// a default is given to data the other branch allows without its key
		const Defaulted = type({
			n: [["string", "=>", measure], "|", "0"],
			unit: "string = 'px'"
		})
		const Zero = type({ n: "0" })
		attest(() => Zero.or(Defaulted)).throws(
			writeIndiscriminableMorphMessage(Defaulted.expression, Zero.expression)
		)
		// and a branch deleting undeclared keys deletes those of data the other keeps
		const Stripped = type({
			n: [["string", "=>", measure], "|", "0"],
			"+": "delete"
		})
		attest(() => Zero.or(Stripped)).throws(
			writeIndiscriminableMorphMessage(Zero.expression, Stripped.expression)
		)
	})

	it("one morph each branch applies to different inputs of a key is indeterminate", () => {
		const measure = (v: string | number) => `${v}`.length
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			// both measure n, but only the second measures a number
			const Strings = $.type({ n: [["string", "=>", measure], "|", "number"] })
			const Numbers = $.type({ n: ["number", "=>", measure] })
			const indeterminate = writeIndiscriminableMorphMessage(
				Strings.expression,
				Numbers.expression
			)
			attest(() => Strings.or(Numbers)).throws(indeterminate)
			attest(() => Numbers.or(Strings)).throws(indeterminate)

			// with a shared default, must still throw indeterminate rather than
			// short-circuiting and dropping Numbers
			const StringsDef = $.type({
				n: [["string", "=>", measure], "|", "number"],
				opt: "string = 'x'"
			})
			const NumbersDef = $.type({
				n: ["number", "=>", measure],
				opt: "string = 'x'"
			})
			attest(() => StringsDef.or(NumbersDef)).throws(
				writeIndiscriminableMorphMessage(
					StringsDef.expression,
					NumbersDef.expression
				)
			)
			attest(() => NumbersDef.or(StringsDef)).throws(
				writeIndiscriminableMorphMessage(
					StringsDef.expression,
					NumbersDef.expression
				)
			)

			// measured wherever both allow it, the narrower is the wider's
			const Wider = $.type({ n: ["string", "=>", measure] })
			const Narrower = $.type({ n: ["'a' | 'b'", "=>", measure], id: "string" })
			attest(Narrower.or(Wider).equals(Wider)).equals(true)

			// what neither measures, only one of them allows
			const T = $.type({
				n: [["string", "=>", measure], "|", "0"],
				a: "1"
			}).or({ n: [["string", "=>", measure], "|", "1"], b: "1" })
			for (let call = 0; call < 3; call++) {
				attest(T({ n: "ab", a: 1, b: 1 })).equals({ n: 2, a: 1, b: 1 })
				attest(T({ n: 0, a: 1, b: 1 })).equals({ n: 0, a: 1, b: 1 })
				attest(T({ n: 0, b: 1 }).toString()).equals(
					"a must be 1 or n must be 1"
				)
			}
		}
	})

	it("multiple chained pipes", () => {
		const T = type("string.trim").to("string.lower")

		attest(T.t).type.toString.snap("(In: string) => To<string>")

		attest(T("Success")).equals("success")
		attest(T("success")).equals("success")
		attest(T("SUCCESS  ")).equals("success")
		attest(T("success  ")).equals("success")
	})

	// https://github.com/arktypeio/arktype/issues/1144
	it("multiple chained pipes with literal output", () => {
		const Base = type("string.trim").to("string.lower")

		const T = Base.to("'success'")

		attest<(In: string) => To<"success">>(T.t)

		attest(T("Success")).equals("success")
		attest(T("success")).equals("success")
		attest(T("SUCCESS  ")).equals("success")
		attest(T("success  ")).equals("success")
	})

	const appendLengthMorph = (s: string) => `${s}${s.length}`

	// https://discord.com/channels/957797212103016458/1291014543635517542
	it("repeated Type pipe", () => {
		const appendLength = type("string", "=>", appendLengthMorph)
		const appendLengths = type("string").pipe(appendLength, appendLength)

		attest(appendLengths.json).snap({
			morphs: [
				"string",
				{
					morphs: [
						"string",
						"$ark.appendLengthMorph",
						{ morphs: ["string", "$ark.appendLengthMorph"] }
					]
				}
			]
		})

		attest(appendLengths("a")).snap("a12")
	})

	// https://discord.com/channels/957797212103016458/1291014543635517542
	it("repeated Type pipe with intermediate morph", () => {
		const appendLength = type("string", "=>", appendLengthMorph)

		const appendSeparatorMorph = (s: string) => `${s}|`

		const appendSeparatedLengths = type("string").pipe(
			appendLength,
			appendLength,
			appendSeparatorMorph,
			appendLength,
			appendLength
		)

		attest(appendSeparatedLengths.json).snap({
			morphs: [
				"string",
				{
					morphs: [
						"string",
						registeredReference(appendLengthMorph),
						{ morphs: ["string", registeredReference(appendLengthMorph)] }
					]
				},
				registeredReference(appendSeparatorMorph),
				{
					morphs: [
						"string",
						registeredReference(appendLengthMorph),
						{ morphs: ["string", registeredReference(appendLengthMorph)] }
					]
				}
			]
		})

		attest(appendSeparatedLengths("a")).snap("a12|45")
	})

	it("doesn't lose input prop morphs", () => {
		const T = type({
			foo: type("string").pipe(s => s.length)
		})
			.pipe(o => o)
			.to({
				foo: "number"
			})
		attest(T({ foo: "bar" })).snap({ foo: 3 })

		const types = scope({
			From: { a: ["1", "=>", () => 2] },
			Morph: ["From", "=>", e => e],
			To: { a: "2" }
		}).export()
		const U = types.Morph.pipe(e => e, types.To)
		const out = U({ a: 1 })
		attest<
			| ArkErrors
			| {
					a: 2
			  }
		>(out).snap({ a: 2 })
	})

	// https://github.com/arktypeio/arktype/issues/1185
	it("pipe doesn't run on rejected descendant prop", () => {
		let callCount = 0
		const T = type({
			key: "string"
		}).pipe(v => {
			callCount++
			return v
		})

		const out = T({})

		attest(out.toString()).snap("key must be a string (was missing)")
		attest(callCount).equals(0)
	})

	it("to tuple expression", () => {
		const T = type(["string.json.parse", "|>", { name: "string" }])

		const Expected = type("string.json.parse").to({ name: "string" })

		attest<typeof Expected>(T)
		attest(T.json).equals(Expected.json)
	})

	it("to args expression", () => {
		const T = type("string.json.parse", "|>", { name: "string" })

		const Expected = type("string.json.parse").to({ name: "string" })

		attest<typeof Expected>(T)
		attest(T.json).equals(Expected.json)
	})

	it("infers distributed pipes", () => {
		const T = type("string.numeric.parse | number").to("number > 0")
		attest(T.t).type.toString.snap("number | ((In: string) => To<number>)")
	})

	it("extracted from cyclic type", () => {
		const T = type({
			morphed: "string.numeric.parse",
			"nested?": "this"
		})

		const t = T.assert({ morphed: "5" })

		attest(t).equals({ morphed: 5 })
		attest<number>(t.morphed)
		attest<number | undefined>(t.nested?.morphed)
	})

	it("extract in/out preserves undeclared rejection", () => {
		const T = type({
			"+": "reject",
			foo: "true"
		})

		attest(T.in.expression).snap("{ foo: true, + (undeclared): reject }")
	})

	it("complex morphs are applied on correct path", () => {
		let c: null | 1

		const M = type({
			list: type("object")
				.pipe(e => e)
				.pipe(
					type({
						z: type("unknown").pipe(() => c)
					})
				)
				.array(),
			_: ["unknown", ":", () => true]
		})

		c = null
		attest(() =>
			M.assert({
				list: [{ z: "" }, { z: "" }]
			})
		).throws.snap("TraversalError: _ must be present (was missing)")

		c = 1
		attest(() =>
			M.assert({
				list: [{ z: "" }, { z: "" }]
			})
		).throws.snap("TraversalError: _ must be present (was missing)")
	})

	// https://github.com/arktypeio/arktype/pull/1464
	it("branched optimistic pipe union", () => {
		class TypeA {
			type = "typeA"
			constructor() {}
		}

		class TypeB {
			type = "typeB"
			constructor() {}
		}

		const typeA = new TypeA()

		const Thing = type.or(
			type.instanceOf(TypeB),
			type.string.pipe(_value => new TypeB()),
			type.instanceOf(TypeA).pipe(_value => new TypeB())
		)

		const out = Thing.assert(typeA)
		attest(out).instanceOf(TypeB)
	})

	it("assert with root morph errors", () => {
		const N = type("number")
		const $ = scope({})
		const T = $.type("string").pipe(s => N(s))
		attest(() => T.assert("x")).throws("must be a number")
		attest(() => T.or("boolean").assert("x")).throws("must be a number")
	})

	// https://github.com/arktypeio/arktype/pull/1464
	it("complex pipes", () => {
		const inputData = [
			{
				OuterKey: [
					{
						MiddleKey: [
							{
								InnerKey: []
							}
						]
					}
				]
			}
		]

		const genericSchema = type("Record<string, unknown>[]")
			.pipe.try(arr =>
				arr.map(item => {
					const [kind, value] = Object.entries(item)[0]
					return { kind, value }
				})
			)
			.pipe(
				type({ kind: "string", value: "unknown" })
					.pipe(item => ({ kind: item.kind, value: item.value }))
					.array(),
				arr =>
					arr.reduce<Record<string, { value: unknown }>>(
						(acc, { kind, value }) => {
							acc[kind] = { value }
							return acc
						},
						{}
					),
				type({
					OuterKey: {
						value: type({
							MiddleKey: type({ InnerKey: type("object") })
								.array()
								.pipe(v => v[0])
						}).array()
					}
				})
			)

		const result = genericSchema(inputData)
		attest(result).equals({
			OuterKey: {
				value: [
					{
						MiddleKey: { InnerKey: [] }
					}
				]
			}
		})
	})

	// https://github.com/arktypeio/arktype/pull/1464
	it("nested pipes", () => {
		const parseFirstElementToNumber = type("string[]")
			.pipe(v => v[0])
			.to("string.numeric.parse")

		const extractAndParseFirstElement = type({
			Value: parseFirstElementToNumber
		})
			.array()
			.pipe(v => v[0])

		const Item = type({
			SubItem: extractAndParseFirstElement,
			Meta: {}
		})

		const T = type({
			Item: Item.array()
		})

		const data = {
			Item: [
				{
					SubItem: [
						{
							Value: ["0"]
						}
					]
				},
				{
					SubItem: [
						{
							Value: ["0"]
						}
					]
				}
			]
		}

		const result = T(data)

		attest(result.toString()).snap(`Item[0].Meta must be an object (was missing)
Item[1].Meta must be an object (was missing)`)
	})

	it("type-checks morph parameters on chained and nary pipe", () => {
		// @ts-expect-error
		attest(() => type("string").pipe((n: number) => n.toFixed(2))).type.errors(
			"Type 'string' is not assignable to type 'number'"
		)
		attest(() =>
			type("string")
				.pipe(s => s.length)
				// @ts-expect-error
				.pipe((s: string) => s)
		).type.errors("Type 'number' is not assignable to type 'string'")
		attest(() =>
			type("string").pipe(
				(s: string) => s.length,
				// @ts-expect-error
				(s: string) => s
			)
		).type.errors("Type 'number' is not assignable to type 'string'")
		attest(() =>
			type("string").pipe(
				// @ts-expect-error
				s => s.length,
				(s: string) => s
			)
		).type.errors("not assignable")
		attest(() =>
			// @ts-expect-error
			type("string").pipe.try((n: number) => n.toFixed(2))
		).type.errors("Type 'string' is not assignable to type 'number'")
		attest(() =>
			// @ts-expect-error
			type.pipe(type("string"), (n: number) => n.toFixed(2))
		).type.errors("Type 'string' is not assignable to type 'number'")

		// 18+ morphs hitting variadic overload infer unannotated first morph and check every morph in the chain
		const nineteen = type("'a'").pipe(
			s => `${s}b` as const,
			(s: string) => `${s}c`,
			(s: string) => `${s}d`,
			(s: string) => `${s}e`,
			(s: string) => `${s}f`,
			(s: string) => `${s}g`,
			(s: string) => `${s}h`,
			(s: string) => `${s}i`,
			(s: string) => `${s}j`,
			(s: string) => `${s}k`,
			(s: string) => `${s}l`,
			(s: string) => `${s}m`,
			(s: string) => `${s}n`,
			(s: string) => `${s}o`,
			(s: string) => `${s}p`,
			(s: string) => `${s}q`,
			(s: string) => `${s}r`,
			(s: string) => `${s}s`,
			(s: string) => s.length
		)
		attest<number>(nineteen.infer)
		attest<"a">(nineteen.inferIn)
		attest(nineteen("a")).equals(19)

		const trimmedEighteen = type("string").pipe(
			s => s.trim(),
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s,
			(s: string) => s.length
		)
		attest<number>(trimmedEighteen.infer)
		attest<string>(trimmedEighteen.inferIn)
		attest(trimmedEighteen(" hi ")).equals(2)

		attest(() =>
			type("'a'").pipe(
				(s: "a") => `${s}b` as const,
				(s: string) => `${s}c`,
				(s: string) => `${s}d`,
				(s: string) => `${s}e`,
				(s: string) => `${s}f`,
				(s: string) => `${s}g`,
				(s: string) => `${s}h`,
				(s: string) => `${s}i`,
				(s: string) => `${s}j`,
				(s: string) => `${s}k`,
				(s: string) => `${s}l`,
				(s: string) => `${s}m`,
				(s: string) => `${s}n`,
				(s: string) => `${s}o`,
				(s: string) => `${s}p`,
				(s: string) => `${s}q`,
				(s: string) => `${s}r`,
				(s: string) => s.length,
				// @ts-expect-error
				(s: string) => s
			)
		).type.errors("Type 'number' is not assignable to type 'string'")

		const mismatchedSpread: ((n: number) => string)[] = []
		attest(() =>
			// @ts-expect-error
			type("string").pipe(...mismatchedSpread)
		).type.errors("Type 'string' is not assignable to type 'number'")

		const selfIncompatibleSpread: ((s: string) => number)[] = []
		attest(() =>
			// @ts-expect-error
			type("string").pipe(...selfIncompatibleSpread)
		).type.errors("Type 'number' is not assignable to type 'string'")

		const compatibleSpread: ((s: string) => string)[] = [s => s.trim()]
		const spreadResult = type("string").pipe(...compatibleSpread)
		attest(spreadResult(" hi ")).equals("hi")

		const headPlusRest: [(s: string) => number, ...((n: number) => number)[]] =
			[s => s.length, n => n * 2]
		const headRestResult = type("string").pipe(...headPlusRest)
		attest(headRestResult("abc")).equals(6)

		const multiHeadRest: [
			(s: string) => boolean,
			(b: boolean) => number,
			...((n: number) => number)[]
		] = [s => s.length > 0, b => (b ? 1 : 0), n => n + 10]
		attest(type("string").pipe(...multiHeadRest)("a")).equals(11)

		const restPlusTail: [...((s: string) => string)[], (s: string) => number] =
			[s => s.trim(), s => s.length]
		attest(type("string").pipe(...restPlusTail)(" ab ")).equals(2)

		const badHeadRest: [(n: number) => number, ...((n: number) => number)[]] = [
			n => n
		]
		attest(() =>
			// @ts-expect-error
			type("string").pipe(...badHeadRest)
		).type.errors("Type 'string' is not assignable to type 'number'")

		const badTailRest: [(s: string) => number, ...((s: string) => number)[]] = [
			s => s.length
		]
		attest(() =>
			// @ts-expect-error
			type("string").pipe(...badTailRest)
		).type.errors("Type 'number' is not assignable to type 'string'")
	})

	// https://github.com/arktypeio/arktype/issues/1778
	it("tracks aliases and otherRefs in middle piped nodes", () => {
		const Cyclic = scope({ N: { a: "string", "b?": "N" } }).export().N
		const m = type("string.json.parse").pipe(Cyclic, x => x)
		attest(m.internal.hasAlias).equals(true)
		attest(m.internal.otherRefs.includes(Cyclic.internal)).equals(true)
		attest(m('{"a":"hi","b":{"a":"nested"}}')).equals({
			a: "hi",
			b: { a: "nested" }
		})
		attest(m('{"a":"hi","b":{"a":1}}').toString()).snap("b.a must be a string")
	})

	it("preserves declaredIn when piping a morph with declaredIn", () => {
		const DateTime = type("string.date.parse").pipe(d => d.getTime())
		attest(DateTime.in.allows("2025-01-01")).equals(true)
		attest(DateTime.in.allows("not-a-date")).equals(false)
		attest(DateTime("2025-01-01T00:00:00.000Z")).equals(
			Date.parse("2025-01-01T00:00:00.000Z")
		)

		const UrlHost = type("string.url.parse").pipe(u => u.hostname)
		attest(UrlHost.in.allows("https://arktype.io")).equals(true)
		attest(UrlHost.in.allows("not-a-url")).equals(false)
		attest(UrlHost("https://arktype.io/docs")).equals("arktype.io")
	})

	it("rejects non-function, non-Type operands in .pipe() and .pipe.try()", () => {
		attest(() =>
			(type("string.trim") as any).pipe("string.integer.parse")
		).throws.snap(
			'ParseError: pipe operand must be a function or Type (was "string.integer.parse"). To pipe to a definition, use .to() instead.'
		)
		attest(() =>
			(type("string") as any).pipe((s: string) => s, { a: "string" })
		).throws.snap(
			'ParseError: pipe operand must be a function or Type (was {"a":"string"}). To pipe to a definition, use .to() instead.'
		)
		attest(() => (type("string") as any).pipe(null)).throws.snap(
			"ParseError: pipe operand must be a function or Type (was null). To pipe to a definition, use .to() instead."
		)
		attest(() =>
			(type("string.trim") as any).pipe.try("string.integer.parse")
		).throws.snap(
			'ParseError: pipe operand must be a function or Type (was "string.integer.parse"). To pipe to a definition, use .to() instead.'
		)
	})
})
