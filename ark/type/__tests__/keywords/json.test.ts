import { attest, contextualize } from "@ark/attest"
import type { Json } from "@ark/util"
import { scope, type } from "arktype"
import type { To } from "arktype/internal/attributes.ts"

contextualize(() => {
	it("string.json", () => {
		const parseJson = type("string.json")
		attest(parseJson('{"a": "hello"}')).snap('{"a": "hello"}')
		attest(parseJson(123).toString()).snap("must be a string")

		attest(parseJson("{").toString()).snap("must be a JSON string")
		attest(parseJson("pw=hunter2").toString()).snap("must be a JSON string")
	})

	it("string.json.parse", () => {
		const parseJson = type("string.json.parse")

		attest(parseJson('{"a": "hello"}')).snap({ a: "hello" })
		attest(parseJson(123)?.toString()).snap("must be a string")

		attest(parseJson("{")?.toString()).snap("must be a JSON string")
		attest(parseJson("pw=hunter2")?.toString()).snap("must be a JSON string")
		attest(parseJson.meta).snap({
			description: "a JSON string",
			keyword: "string.json.parse"
		})
	})

	it("what string.json and string.json.parse raise is written as their Type is configured", () => {
		attest(type("string.json").describe("a payload")("{").toString()).snap(
			"must be a payload"
		)
		attest(
			type("string.json.parse").describe("a payload")("{")?.toString()
		).snap("must be a payload")
		attest(type("string.json").message("Send JSON")("{").toString()).snap(
			"Send JSON"
		)
		const Parse = type("string.json.parse").message("Send JSON")
		attest(Parse("{")?.toString()).snap("Send JSON")
		attest(Parse("")?.toString()).snap("Send JSON")
		// what parsing threw is still its cause
		attest(
			((Parse("{") as type.errors).issues[0] as { cause?: unknown }).cause
		).instanceOf(SyntaxError)
		attest(Parse("[1]")).snap([1])
	})

	it("string.json.parse outputs only what its out allows", () => {
		const parseJson = type("string.json.parse")
		attest(parseJson.out.allows(parseJson("null"))).equals(true)
		const overflow = parseJson("[1e400]")
		if (!(overflow instanceof type.errors)) throw new Error("expected errors")
		attest(overflow.toString()).snap("must be a JSON string")
		attest((overflow.issues[0] as { cause?: unknown }).cause).instanceOf(
			SyntaxError
		)
		attest(parseJson(`-1${"0".repeat(310)}`)?.toString()).snap(
			"must be a JSON string"
		)
		// a long string or exponent is parsed rejecting Infinity, and passes
		attest(parseJson(`["${"0".repeat(400)}", 1e+21]`)).equals([
			"0".repeat(400),
			1e21
		])
	})

	it("json", () => {
		const T = type("json")
		attest<Json>(T.infer)
		for (const data of [
			"",
			0,
			false,
			null,
			[],
			{},
			Object.create(null),
			{ a: [1, { b: null }] }
		])
			attest(T(data)).is(data)

		attest(T(undefined)?.toString()).snap(
			"must be a number, a string, an object, boolean or null"
		)
		for (const data of [
			undefined,
			5n,
			Symbol("s"),
			() => {},
			NaN,
			Infinity,
			new Date(0),
			new Map(),
			[undefined],
			{ a: undefined },
			{ a: { b: 5n } },
			[[NaN]]
		])
			attest(T.allows(data)).equals(false)
	})

	it("json is object.json and the JSON primitives", () => {
		const T = type("json")
		attest(
			T.equals(type("string | number | boolean | null | object.json"))
		).equals(true)
		attest(T.and("object").equals(type("object.json"))).equals(true)
	})

	it("json.stringify", () => {
		const T = type("json.stringify")
		attest<(In: Json) => To<string>>(T.t)
		attest(T.out.expression).snap("string")
		for (const data of ["a", 5, true, null, [1, "b"], { a: { b: null } }])
			attest(T(data)).equals(JSON.stringify(data))

		attest(T({ a: 5n }).toString()).snap(
			"a must be a number, a string, an object, boolean or null"
		)
		const cyclic: Record<string, unknown> = {}
		cyclic.self = cyclic
		attest(T(cyclic).toString()).snap("must be a JSON-serializable value")
	})

	it("json in definitions", () => {
		const T = type({ body: "json", "extra?": "json[]" })
		attest<{ body: Json; extra?: Json[] }>(T.infer)
		attest(T.allows({ body: null, extra: [1, {}] })).equals(true)
		attest(T.allows({ body: undefined })).equals(false)
		// a scope's own json still wins
		const { x } = scope({ json: "string", x: "json" }).export()
		attest<string>(x.infer)
		attest(x.expression).snap("string")
	})
})
