import { attest, contextualize } from "@ark/attest"
import {
	anchoredSource,
	capitalize,
	deanchoredSource,
	uncapitalize
} from "@ark/util"

contextualize(() => {
	it("capitalize", () => {
		attest(capitalize("foo")).equals("Foo")
		attest(capitalize("")).equals("")
	})

	it("uncapitalize", () => {
		attest(uncapitalize("Foo")).equals("foo")
		attest(uncapitalize("")).equals("")
	})

	it("anchoredSource", () => {
		attest(anchoredSource("abc|def")).equals("^(?:abc|def)$")
	})

	it("deanchoredSource unwraps only the outer group", () => {
		attest(deanchoredSource("^(?:^abc$)$")).equals("^abc$")
	})

	it("deanchoredSource preserves non-wrapping outer groups", () => {
		attest(deanchoredSource("^(?:a)|(?:b)$")).equals("(?:a)|(?:b)")
		attest(deanchoredSource(/^(?:a)(?:b)$/)).equals("(?:a)(?:b)")
		attest(deanchoredSource(/^(?:a(b)c)$/)).equals("a(b)c")
		attest(deanchoredSource(/^(?:[)])$/)).equals("[)]")
		attest(deanchoredSource(/^(?:a\))$/)).equals("a\\)")
	})

	it("deanchoredSource strips bare anchors", () => {
		attest(deanchoredSource(/^abc$/)).equals("abc")
		attest(deanchoredSource("abc")).equals("abc")
	})
})
