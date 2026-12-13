import { attest, contextualize } from "@ark/attest"
import {
	isNumericString,
	isWellFormedNumber,
	nearestFloat,
	numericStringMatcher,
	tryParseNumeric,
	tryParseNumericOrUndef
} from "@ark/util"

contextualize(() => {
	describe("nearestFloat", () => {
		it("0", () => {
			attest(nearestFloat(0)).equals(Number.MIN_VALUE)
			attest(nearestFloat(0, "-")).equals(-Number.MIN_VALUE)
		})

		it("small integer", () => {
			attest(nearestFloat(2)).snap(2.0000000000000004)
			attest(nearestFloat(-2)).snap(-1.9999999999999998)
		})

		it("small decimal", () => {
			attest(nearestFloat(2.1)).snap(2.1000000000000005)
			attest(nearestFloat(-2.1)).snap(-2.0999999999999996)
		})

		it("large integer", () => {
			attest(nearestFloat(5555555555555555)).equals(5555555555555556)
			attest(nearestFloat(5555555555555555, "-")).equals(5555555555555554)
			attest(nearestFloat(-5555555555555555)).snap(-5555555555555554)
			attest(nearestFloat(-5555555555555555, "-")).equals(-5555555555555556)
		})

		it("an infinity toward the finite floats", () => {
			attest(nearestFloat(-Infinity)).equals(-Number.MAX_VALUE)
			attest(nearestFloat(Infinity, "-")).equals(Number.MAX_VALUE)
			attest(nearestFloat(Number.MAX_VALUE)).equals(Infinity)
			attest(nearestFloat(-Number.MAX_VALUE, "-")).equals(-Infinity)
		})

		it("throws where no float is in that direction", () => {
			attest(() => nearestFloat(Infinity)).throws.snap(
				"RangeError: No float is after Infinity"
			)
			attest(() => nearestFloat(-Infinity, "-")).throws.snap(
				"RangeError: No float is before -Infinity"
			)
			attest(() => nearestFloat(Number.NaN)).throws.snap(
				"RangeError: No float is after NaN"
			)
			attest(() => nearestFloat(Number.NaN, "-")).throws.snap(
				"RangeError: No float is before NaN"
			)
		})
	})

	describe("number matchers", () => {
		it("wellFormedNumberMatcher rejects decimal-only numbers", () => {
			attest(isWellFormedNumber(".5")).equals(false)
			attest(isWellFormedNumber("0.5")).equals(true)
		})

		it("numericStringMatcher accepts decimal-only numbers", () => {
			for (const s of [".5", "0.5", "-.5", "-0.5", "-.05", "-.50", "-.5e-2"]) {
				attest(isNumericString(s)).equals(true)
				attest(numericStringMatcher.test(s)).equals(true)
			}
			for (const s of ["-.", "-.0", "-.00", "-.0e5", "-00.5"]) {
				attest(isNumericString(s)).equals(false)
				attest(numericStringMatcher.test(s)).equals(false)
			}
		})

		it("wellFormedNumberMatcher rejects trailing zeros in decimals", () => {
			attest(isWellFormedNumber("0.10")).equals(false)
			attest(isWellFormedNumber("0.1")).equals(true)
		})

		it("numericStringMatcher accepts trailing zeros in decimals", () => {
			attest(isNumericString("0.10")).equals(true)
			attest(isNumericString("0.1")).equals(true)
		})

		it("both matchers reject negative zero", () => {
			attest(isWellFormedNumber("-0")).equals(false)
			attest(isNumericString("-0")).equals(false)
		})

		it("both matchers accept valid integers", () => {
			attest(isWellFormedNumber("123")).equals(true)
			attest(isNumericString("123")).equals(true)
			attest(isWellFormedNumber("-123")).equals(true)
			attest(isNumericString("-123")).equals(true)
		})

		it("both matchers accept valid decimals", () => {
			attest(isWellFormedNumber("123.456")).equals(true)
			attest(isNumericString("123.456")).equals(true)
			attest(isWellFormedNumber("-123.456")).equals(true)
			attest(isNumericString("-123.456")).equals(true)
		})

		it("wellFormedNumberMatcher requires an integer portion", () => {
			attest(isWellFormedNumber("")).equals(false)
			attest(isWellFormedNumber("-")).equals(false)
		})

		// https://github.com/arktypeio/arktype/issues/1448
		it("numericStringMatcher accepts exponents", () => {
			const results = Object.fromEntries(
				[
					"5.7e-10",
					"1E5",
					"1e+5",
					".5e3",
					"0e0",
					"1e",
					"1e+",
					"e5",
					"1.e5",
					"-0e5",
					"-0.0E-3"
				].map(s => {
					const isNumeric = isNumericString(s)
					attest(numericStringMatcher.test(s)).equals(isNumeric)
					return [s, isNumeric]
				})
			)
			attest(results).snap({
				"5.7e-10": true,
				"1E5": true,
				"1e+5": true,
				".5e3": true,
				"0e0": true,
				"1e": false,
				"1e+": false,
				e5: false,
				"1.e5": false,
				"-0e5": false,
				"-0.0E-3": false
			})
		})

		it("numericStringMatcher requires an integer or decimal portion", () => {
			attest(isNumericString("")).equals(false)
			attest(isNumericString("-")).equals(false)
		})
	})

	describe("tryParseNumeric", () => {
		it("matches Number() bit-for-bit across fast paths and boundaries", () => {
			const valid = [
				"0",
				"1",
				"12",
				"123",
				"1234",
				"12345",
				"999999999999999",
				"-1",
				"-42",
				"-999999999999999",
				"0.0",
				".0",
				".5",
				"-.5",
				"0.5",
				"-0.5",
				"12.34",
				"-12.34",
				"19.99",
				"1.005",
				"0.12345678901234",
				"-0.12345678901234",
				"9999999999999.99",
				"-9999999999999.99",
				"1.2300000000000",
				"9007199254740993",
				"5.7e-10"
			]
			for (const s of valid) {
				attest(Object.is(tryParseNumeric(s), Number(s))).equals(true)
				attest(Object.is(tryParseNumericOrUndef(s), Number(s))).equals(true)
			}

			const invalid: unknown[] = [
				"",
				"-",
				".",
				"-.",
				"-0",
				"-0.0",
				"-0.00",
				"-.0",
				"-00",
				"00.5",
				"-00.5",
				"01",
				"-01",
				"1.",
				"-1.",
				"1e400",
				" 12",
				"12 ",
				"NaN",
				"Infinity",
				123,
				null,
				undefined
			]
			for (const s of invalid) {
				attest(Number.isNaN(tryParseNumeric(s))).equals(true)
				attest(tryParseNumericOrUndef(s)).equals(undefined)
			}
		})
	})
})
