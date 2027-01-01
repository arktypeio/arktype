import { attest, contextualize } from "@ark/attest"
import { type } from "arktype"

contextualize(() => {
	it("trim", () => {
		const trim = type("string.trim")
		attest(trim("  foo  ")).equals("foo")
		attest(trim(5).toString()).snap("must be a string")
	})

	it("trim.preformatted", () => {
		const Trimmed = type("string.trim.preformatted")
		attest(Trimmed("a\nb")).snap("a\nb")
		attest(Trimmed("a\n").toString()).snap("must be trimmed")
	})

	it("lower", () => {
		const lower = type("string.lower")
		attest(lower("FOO")).equals("foo")
		attest(lower(5).toString()).snap("must be a string")
	})

	it("lower.preformatted", () => {
		const Lower = type("string.lower.preformatted")
		attest(Lower("var")).snap("var")
		attest(Lower("newVar").toString()).snap("must be lowercase")
		attest(Lower("Ä").toString()).snap("must be lowercase")
	})

	it("upper", () => {
		const upper = type("string.upper")
		attest(upper("foo")).equals("FOO")
		attest(upper(5).toString()).snap("must be a string")
	})

	it("upper.preformatted", () => {
		const Upper = type("string.upper.preformatted")
		attest(Upper("VAR")).snap("VAR")
		attest(Upper("CONST_VAR")).snap("CONST_VAR")
		attest(Upper("myVar").toString()).snap("must be uppercase")
		attest(Upper("ä").toString()).snap("must be uppercase")
	})

	it("capitalize", () => {
		const capitalize = type("string.capitalize")
		attest(capitalize("foo")).equals("Foo")
		attest(capitalize("𐐨abc")).equals("𐐀abc")
		attest(capitalize(5).toString()).snap("must be a string")
	})

	it("capitalize.preformatted", () => {
		const Capitalized = type("string.capitalize.preformatted")
		attest(Capitalized("Foo")).equals("Foo")
		attest(Capitalized("bar").toString()).snap("must be capitalized")
		attest(Capitalized("éclair").toString()).snap("must be capitalized")
	})

	it("normalize", () => {
		const normalize = type("string.normalize")
		attest(normalize("\u00F1")).equals("ñ")
		attest(normalize("\u006E\u0303")).equals("ñ")
		attest(normalize("\u00F1")).equals(normalize("\u006E\u0303"))
		attest(normalize(5).toString()).snap("must be a string")
	})
})
