import { attest, contextualize } from "@ark/attest"
import { registeredReference } from "@ark/schema"
import { type } from "arktype"
import type { Out } from "arktype/internal/attributes.ts"

contextualize(() => {
	const parseNumber = (s: string) => Number(s)

	it("applies to input", () => {
		const stringIsLong = (s: string) => s.length > 5
		const ParseLongNumber = type("string")
			.pipe(parseNumber)
			.filter(stringIsLong)

		attest<(In: string) => Out<number>>(ParseLongNumber.t)

		attest(ParseLongNumber.json).snap({
			morphs: [
				{ domain: "string", predicate: [registeredReference(stringIsLong)] },
				registeredReference(parseNumber)
			]
		})

		attest(ParseLongNumber("123456")).snap(123456)
		attest(ParseLongNumber("123").toString()).snap(
			"must be valid according to stringIsLong"
		)
		attest(ParseLongNumber(123456).toString()).snap("must be a string")
	})

	it("predicate inferred on input", () => {
		const stringIsIntegerLike = (s: string): s is `${bigint}` =>
			/^-?\d+$/.test(s)
		const ParseIntegerLike = type("string")
			.pipe(parseNumber)
			.filter(stringIsIntegerLike)

		attest<(In: `${bigint}`) => Out<number>>(ParseIntegerLike.t)

		attest(ParseIntegerLike.json).snap({
			morphs: [
				{
					domain: "string",
					predicate: [registeredReference(stringIsIntegerLike)]
				},
				registeredReference(parseNumber)
			]
		})

		attest(ParseIntegerLike("123456")).snap(123456)
		attest(ParseIntegerLike("3.14159").toString()).snap(
			"must be valid according to stringIsIntegerLike"
		)
		attest(ParseIntegerLike(123456).toString()).snap("must be a string")
	})

	it("preserves nested morphs and drops non-matching union branches on type guards", () => {
		const Nested = type({ a: "string.numeric.parse" }).filter(
			(x): x is { a: "1" } => x.a === "1"
		)
		attest<{ a: number }>(Nested.infer)
		attest<{ a: "1" }>(Nested.inferIn)
		attest(Nested.assert({ a: "1" })).equals({ a: 1 })

		const Union = type("string.numeric.parse")
			.or("boolean")
			.filter((x): x is string => typeof x === "string")
		attest<number>(Union.infer)
		attest<string>(Union.inferIn)
		attest(Union.assert("42")).equals(42)
	})
})
