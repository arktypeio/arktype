import { attest, contextualize } from "@ark/attest"
import { intrinsic, writeInvalidOperandMessage } from "@ark/schema"
import { regex, scope, type Regex, type Type, type } from "arktype"

contextualize(() => {
	describe("intersection", () => {
		it("distinct strings", () => {
			const T = type("/a/&/b/")
			attest<`${string}a${string}` & `${string}b${string}`>(T.infer)
			attest(T.allows("a")).equals(false)
			attest(T.allows("b")).equals(false)
			attest(T.allows("ab")).equals(true)
		})

		it("identical strings", () => {
			const T = type("/a/&/a/")
			attest(T.json).equals(type("/a/").json)
		})

		it("string and list", () => {
			const Expected = type("/a/&/b/&/c/").json
			attest(type(["/a/", "&", "/b/&/c/"]).json).equals(Expected)
			attest(type(["/a/", "&", "/b/&/c/"]).json).equals(Expected)
		})

		it("redundant string and list", () => {
			const Expected = type("/a/&/b/&/c/").json
			attest(type(["/a/", "&", "/a/&/b/&/c/"]).json).equals(Expected)
			attest(type(["/a/&/b/&/c/", "&", "/c/"]).json).equals(Expected)
		})

		it("distinct lists", () => {
			const T = type(["/a/&/b/", "&", "/c/&/d/"])
			attest(T.json).equals(type("/a/&/b/&/c/&/d/").json)
		})

		it("overlapping lists", () => {
			const T = type(["/a/&/b/", "&", "/c/&/b/"])
			attest(T.json).equals(type("/a/&/b/&/c/").json)
		})

		it("identical lists", () => {
			const T = type(["/a/&/b/", "&", "/b/&/a/"])
			attest(T.json).equals(type("/a/&/b/").json)
		})
	})

	describe("instance", () => {
		it("flagless", () => {
			const T = type(/.*/)
			attest<string>(T.infer)
			attest(T.json).equals(type("/.*/").json)
		})

		it("single flag preserved", () => {
			const T = type(/a/i)
			// the flag should prevent it from reducing to the same regex
			attest(T.json === type("/a/").json).equals(false)
			attest(T.allows("A")).equals(true)
		})

		it("flag order doesn't matter", () => {
			const A = type(/a/gi)
			const B = type(new RegExp("a", "ig"))
			attest(A.json).equals(B.json)
		})

		it("g and y flags keep no state between checks", () => {
			const $ = scope({})
			const G = $.type(/a/g)
			attest([G.allows("a"), G.allows("a"), G.allows("ba")]).equals([
				true,
				true,
				true
			])
			attest(G("a")).equals("a")
			attest(G("a")).equals("a")

			const Y = $.type(/a/y)
			attest([Y.allows("a"), Y.allows("a"), Y.allows("ba")]).equals([
				true,
				true,
				false
			])
		})
	})

	describe("chained", () => {
		it("matching", () => {
			const T = type("string").matching("foo")
			const Expected = type("/foo/")
			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)

			const CaseInsensitive = type("string").matching({
				rule: "^a$",
				flags: "i"
			})
			attest<"a" | "A">(CaseInsensitive.infer)
			attest(CaseInsensitive.allows("A")).equals(true)

			const FromArkRegex = type("string").matching(regex("^ok$", "i"))
			attest<"ok" | "oK" | "Ok" | "OK">(FromArkRegex.infer)
			attest(FromArkRegex.allows("OK")).equals(true)

			const dynFlags = "i" as string
			const DynamicFlags = type("string").matching({
				rule: "^a$",
				flags: dynFlags
			})
			attest<string>(DynamicFlags.infer)
			attest(DynamicFlags.allows("A")).equals(true)
		})

		it("invalid pattern", () => {
			// as a regex literal in a definition throws
			// @ts-expect-error
			attest(() => type("string").matching("a{2,1}"))
				.throws.snap(
					"ParseError: SyntaxError: Invalid regular expression: /a{2,1}/: numbers out of order in {} quantifier"
				)
				.type.errors("Quantifier {2,1} min cannot exceed max")
			// @ts-expect-error
			attest(() => type("string").matching("("))
				.throws("Unterminated group")
				.type.errors("Missing )")
			// @ts-expect-error
			attest(() => type("string").matching({ rule: "a", flags: "zz" }))
				.throws.snap(
					"ParseError: SyntaxError: Invalid flags supplied to RegExp constructor 'zz'"
				)
				.type.errors("Flag 'z' must be one of")
		})

		it("invalid operand", () => {
			// @ts-expect-error
			attest(() => type("number").matching("foo"))
				.throws(
					writeInvalidOperandMessage(
						"pattern",
						intrinsic.string,
						intrinsic.number
					)
				)
				.type.errors("Property 'matching' does not exist")
		})
	})

	it("expression doesn't include string basis", () => {
		const T = type(/^a.*z$/)

		attest(T.expression).snap("/^a.*z$/")
	})

	it("arkregex integration", () => {
		const Email = regex("^.*@.*$")

		attest<Regex<`${string}@${string}`>>(Email)

		const T = type({
			email: Email
		})

		attest(T.expression).snap("{ email: /^.*@.*$/ }")
		attest<
			Type<{
				email: `${string}@${string}`
			}>
		>(T)
	})

	describe("escaped backslash", () => {
		// note: in a TS string, "\\\\d" is two literal backslashes followed by
		// "d", i.e. the four characters `\`, `\`, `d` reach the parser, which is
		// the regex source for a literal backslash + "d" (not the digit class)
		it("string literal matches RegExp instance", () => {
			const FromString = type("/^\\\\d$/")
			const FromInstance = type(/^\\d$/)
			attest(FromString.json).equals(FromInstance.json)
		})

		it("preserves literal backslash", () => {
			const T = type("/^\\\\d$/")
			attest(T.allows("\\d")).equals(true)
			attest(T.allows("5")).equals(false)
		})

		it("lone escaped backslash", () => {
			const T = type("/^\\\\$/")
			attest(T.allows("\\")).equals(true)
		})

		it("single-backslash class still works", () => {
			// "\\d" is a single backslash + "d", i.e. the digit-class metachar
			const T = type("/^\\d+$/")
			attest(T.allows("123")).equals(true)
			attest(T.allows("abc")).equals(false)
		})

		it("escaped terminator preserved", () => {
			const T = type("/^a\\/b$/")
			attest(T.json).snap({ domain: "string", pattern: ["^a/b$"] })
			attest(T.allows("a/b")).equals(true)
		})

		it("escaped terminator in a class", () => {
			const T = type("/^[\\/]$/")
			attest(T.json).snap({ domain: "string", pattern: ["^[/]$"] })
			attest(T.expression).snap("/^[\\/]$/")
			attest(type.raw(T.expression).json).equals(T.json)
		})
	})
})
