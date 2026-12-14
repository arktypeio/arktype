import { attest, contextualize } from "@ark/attest"
import {
	emailMatcher,
	ipv4Matcher,
	ipv6Matcher,
	isEmail,
	isIpv4Compact,
	isIpv6Compact,
	isIso8601Compact,
	iso8601Matcher,
	isUuid,
	isUuidCompact,
	uuidMatcher
} from "@ark/util"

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
			attest(isUuidCompact(s)).equals(true)
			attest(uuidMatcher.test(s)).equals(true)
		}

		const invalid = [
			"FFFFFFFF-FFFF-0FFF-FFFF-FFFFFFFFFFFF",
			"ffffffff-ffff-0fff-ffff-ffffffffffff",
			"00000000-0000-0000-0000-000000000001"
		]
		for (const s of invalid) {
			attest(isUuid(s)).equals(false)
			attest(isUuidCompact(s)).equals(false)
			attest(uuidMatcher.test(s)).equals(false)
		}
	})

	it("isUuidCompact matches uuidMatcher on version, variant, and invalid characters", () => {
		const base = "20354d7a-e4fe-47Af-8fF6-187bca92f3f9"
		for (const ch of "0189abABfgFG-\u0130\u017f\u212a") {
			for (const idx of [0, 8, 14, 19, 35]) {
				const s = base.slice(0, idx) + ch + base.slice(idx + 1)
				attest(isUuidCompact(s)).equals(uuidMatcher.test(s))
			}
		}
		attest(isUuidCompact("")).equals(false)
		attest(isUuidCompact(base + "0")).equals(false)
	})

	it("isIpv4Compact matches ipv4Matcher across valid and boundary addresses", () => {
		const edges = [
			"",
			"0.0.0.0",
			"255.255.255.255",
			"192.168.1.1",
			"192.168.1.256",
			"192.168.01.1",
			"192.168.1.01",
			"00.0.0.0",
			"0.0.0.00",
			".1.2.3",
			"1..2.3",
			"1.2.3.",
			"1.2.3",
			"1.2.3.4.",
			"1.2.3.4.5",
			"111.111.111.111",
			"111.111.111.1111"
		]
		for (const s of edges) attest(isIpv4Compact(s)).equals(ipv4Matcher.test(s))
		for (let i = 0; i <= 300; i++) {
			for (let pos = 0; pos < 4; pos++) {
				const parts = ["1", "10", "255", "0"]
				parts[pos] = `${i}`
				const s = parts.join(".")
				attest(isIpv4Compact(s)).equals(ipv4Matcher.test(s))
			}
		}
		for (const badSeg of ["", "00", "01", "0255", "1a", "-1", "+1", "0a"]) {
			for (let pos = 0; pos < 4; pos++) {
				const parts = ["1", "10", "255", "0"]
				parts[pos] = badSeg
				const s = parts.join(".")
				attest(isIpv4Compact(s)).equals(ipv4Matcher.test(s))
			}
		}
	})

	it("isIpv6Compact matches ipv6Matcher across full, compressed, IPv4-embedded and zoned addresses", () => {
		const edges = [
			"",
			":",
			"::",
			":::",
			"::::1",
			"::1",
			"1::",
			"1:::",
			"::1:",
			":1::",
			"::1::",
			"1::2::3",
			"F255:a256::F",
			"2001:0db8:85a3:08d3:1319:8a2e:0370:7344",
			"1:2:3:4:5:6:7:8",
			"1:2:3:4:5:6:7:8:9",
			"1:2:3:4:5:6:7:",
			":1:2:3:4:5:6:7",
			"1:2:3:4:5:6:7::",
			"1:2:3:4:5:6:7::8",
			"::1:2:3:4:5:6:7",
			"::1:2:3:4:5:6:7:8",
			"1:2::3:4:5:6:7",
			"1:2::3:4:5:6:7:8",
			"1:2:3:4:5:6:1.2.3.4",
			"1:2:3:4:5:6::1.2.3.4",
			"::ffff:192.168.1.1",
			"::ffff:192.168.1.256",
			"1:2.3:1.2.3.4",
			"::1%eth0",
			"::1%eth0.1",
			"::ffff:1.2.3.4%eth0.1",
			"::1%",
			"::1%eth_0",
			"invalid",
			"\x10::1",
			"192.168.1.1"
		]
		for (const s of edges) attest(isIpv6Compact(s)).equals(ipv6Matcher.test(s))
	})

	it("isIso8601Compact rejects empty and non-date prefixes as iso8601Matcher does", () => {
		for (const s of [
			"",
			"not-a-date",
			" 2026-01-01",
			"2026-01-01",
			"+2026-01-01",
			"-2026-01-01",
			"2026-01-28",
			"2026-01-29",
			"2026-02-28",
			"2026-02-29",
			"2024-02-29",
			"1900-02-29",
			"2000-02-29",
			"2026-04-30",
			"2026-04-31",
			"2026-00-01",
			"2026-01-00",
			"2026-13-01",
			"2026-12-13T24:00:00Z",
			"2026-12-13T25:00:00Z",
			"2020-W53",
			"2026-W53"
		])
			attest(isIso8601Compact(s)).equals(iso8601Matcher.test(s))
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
