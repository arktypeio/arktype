import { attest, contextualize } from "@ark/attest"
import { $ark } from "@ark/schema"
import { scope, type } from "arktype"
import { withPatternAlgebra } from "arksets/patterns/engine"

contextualize(() => {
	it("stays disabled by default without importing arktype/patterns", () => {
		attest($ark.patterns).equals(undefined)
		attest(type(/^[a-z]{3}$/).extends(/^[a-z]+$/)).equals(false)
		attest(type("string.uuid.v4").extends("string.uuid")).equals(false)
	})

	it("reduces built-in string keywords and toJsonSchema with pattern algebra", () => {
		withPatternAlgebra(true, () => {
			attest(type("string.uuid.v4").extends("string.uuid")).equals(true)
			attest(type("string.uuid").extends("string.uuid.v4")).equals(false)
			attest(type("string.uuid.v4").overlaps("string.uuid.v7")).equals(false)
			attest(type("string.uuid").extends("string == 36")).equals(true)
			attest(type("string.ip.v4").overlaps("string.ip.v6")).equals(false)
			attest(type("string.digits").extends("string.alphanumeric")).equals(true)
			attest(type("string.alpha").extends("string.alphanumeric")).equals(true)
			attest(type("string.hex").extends("string.alphanumeric")).equals(true)
			attest(type("string.integer").extends("string.numeric")).equals(true)
			attest(type("string.digits & string.alpha").json).snap({ unit: "" })
			attest(type("string.digits & string.hex").json).snap({
				domain: "string",
				pattern: ["^\\d+$"]
			})
			attest(type("string.hex & string.alpha").json).snap({
				domain: "string",
				pattern: ["^[A-Fa-f]+$"]
			})
			attest(type(/^a/).and(/z$/).toJsonSchema()).snap({
				$schema: "https://json-schema.org/draft/2020-12/schema",
				type: "string",
				pattern: "^a[\\s\\S]*z$"
			})
		})
	})

	it("normalizes equivalent patterns, units, universal, and empty regexes", () => {
		withPatternAlgebra(true, () => {
			attest(type(/^[a-z]+$/).equals(/^[a-z][a-z]*$/)).equals(true)
			attest(type(/^[a-z]*$/i).extends("string.alpha")).equals(true)
			attest(type("string.alpha").extends(/^[a-z]*$/i)).equals(true)
			attest(type(/^[0-9]*$/).extends("string.digits")).equals(true)
			attest(type("string.digits").extends(/^[0-9]*$/)).equals(true)
			attest(type({ a: /^[a-z]+$/ }).equals({ a: /^[a-z][a-z]*$/ })).equals(
				true
			)
			attest(type(/^foo$/).equals("'foo'")).equals(true)
			attest(type(/(?:)/).equals("string")).equals(true)
			attest(type(/a^b/).equals("never")).equals(true)
			// large (>64-state) equivalent regexes equate even when nested via canonical DFA interning
			const uuidA =
				/^(?:[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-[1-8][\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}|0{8}-(?:0{4}-){3}0{12}|[Ff]{8}-(?:[Ff]{4}-){3}[Ff]{12})$/
			const uuidB =
				/^(?:[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[1-8][0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}|00000000-0000-0000-0000-000000000000|[Ff]{8}-[Ff]{4}-[Ff]{4}-[Ff]{4}-[Ff]{12})$/
			attest(type(uuidA).equals(uuidB)).equals(true)
			attest(type({ id: uuidA }).equals({ id: uuidB })).equals(true)
			attest(type(uuidA).array().equals(type(uuidB).array())).equals(true)
			attest(
				scope({ id: uuidA })
					.export()
					.id.equals(scope({ id: uuidB }).export().id)
			).equals(true)
			attest(type(/^a/u).equals(/^a/)).equals(true)
			attest(type(/^.$/).extends(/^.$/u)).equals(true)
			attest(type("string.uuid").extends(uuidB)).equals(true)
			attest(type(uuidB).extends("string.uuid")).equals(true)
		})
	})

	it("eagerly catches disjoint pattern intersections even in deferred definitions", () => {
		withPatternAlgebra(true, () => {
			attest(() => type(/^[a-z]+$/).and(/^[0-9]+$/)).throws.snap(
				"ParseError: Intersection of /^[a-z]+$/ and /^\\d+$/ results in an unsatisfiable type"
			)
			attest(() => type("string.uuid.v4 & string.uuid.v7")).throws(
				"unsatisfiable"
			)
			attest(() => type("/^[a-z]{3}$/ & string >= 5")).throws("unsatisfiable")
		})
	})
})
