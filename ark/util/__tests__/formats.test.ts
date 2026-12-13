import { attest, contextualize } from "@ark/attest"
import { emailMatcher, isEmail, isUuid, uuidMatcher } from "@ark/util"

contextualize(() => {
	it("uuid nil and max case-insensitivity", () => {
		const valid = [
			"00000000-0000-0000-0000-000000000000",
			"ffffffff-ffff-ffff-ffff-ffffffffffff",
			"FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
			"fFfFfFfF-FfFf-fFfF-FfFf-fFfFfFfFfFfF"
		]
		for (const s of valid) {
			attest(isUuid(s)).equals(true)
			attest(uuidMatcher.test(s)).equals(true)
		}

		const invalid = [
			"FFFFFFFF-FFFF-0FFF-FFFF-FFFFFFFFFFFF",
			"ffffffff-ffff-0fff-ffff-ffffffffffff",
			"00000000-0000-0000-0000-000000000001"
		]
		for (const s of invalid) {
			attest(isUuid(s)).equals(false)
			attest(uuidMatcher.test(s)).equals(false)
		}
	})

	it("isEmail matches emailMatcher across short and fallback lengths", () => {
		const valid = [
			"a@b.co",
			"a_b@c.de",
			"a%b+c@d.ef",
			"a'b-c@1-2.io",
			"ada@example.com",
			"user@example.com",
			"USER@EXAMPLE.COM",
			"first.last@example.com",
			"o'brien@example.com",
			"user+tag@sub.example.co.uk",
			"user@xn--bcher-kva.example",
			"123@456.789.com"
		]
		for (const s of valid) {
			attest(isEmail(s)).equals(true)
			attest(emailMatcher.test(s)).equals(true)
		}

		const invalid = [
			"",
			"a@b.c",
			"a@b.c1",
			"a@b.12",
			"a@b.c-",
			"a@b.c.",
			"a@b_c.de",
			"a.@b.cd",
			"ab.@b.cd",
			".a@b.cd",
			"a..b@c.de",
			"a@-c.de",
			"a@c-.de",
			"a@c..de",
			"a@.c.de",
			"a@b@c.de",
			"@b.cd",
			"ab@example.c",
			"user.@example.com",
			"user..a@example.com",
			`a@${"a-".repeat(10_000)}!`
		]
		for (const s of invalid) {
			attest(isEmail(s)).equals(false)
			attest(emailMatcher.test(s)).equals(false)
		}

		for (let code = 0; code <= 255; code++) {
			const ch = String.fromCharCode(code)
			const local = `a${ch}b@c.de`
			const dom = `a@b${ch}c.de`
			const tld = `a@b.c${ch}`
			attest(isEmail(local)).equals(emailMatcher.test(local))
			attest(isEmail(dom)).equals(emailMatcher.test(dom))
			attest(isEmail(tld)).equals(emailMatcher.test(tld))
		}
	})
})
