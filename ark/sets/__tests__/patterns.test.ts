import { attest, contextualize } from "@ark/attest"
import { $ark, rootSchema } from "@ark/schema"
import "../index.ts"
import { compileRegexToDfa, dfaAccepts } from "../patterns/automaton.ts"
import { patternAlgebra, withPatternAlgebra } from "../patterns/index.ts"

const testCorpus = [
	"",
	"a",
	"b",
	"c",
	"A",
	"B",
	"k",
	"K",
	"s",
	"S",
	"0",
	"9",
	"_",
	"-",
	" ",
	"\t",
	"\n",
	"\r",
	"\r\n",
	"a\nb",
	"a\n\nb",
	"\na",
	"a\n",
	"ab",
	"abc",
	"abbc",
	"abXbc",
	"ab\nbc",
	"foo",
	"bar",
	"baz",
	"foobar",
	"foo123",
	"admin",
	"admin123",
	"abc123",
	"Abc12345",
	"aaaa",
	"aaaaa",
	"123",
	"1234",
	"a1b2",
	"hello world",
	"foo bar",
	"foobarbaz",
	"\u017f",
	"\u212a",
	"\u{1f600}",
	"\u{1f600}a",
	"\ud83d",
	"\ude00",
	"\ude00\ud83d",
	"é"
]

const patternRoot = (re: RegExp) =>
	rootSchema({
		domain: "string",
		pattern: re.flags ? { rule: re.source, flags: re.flags } : re.source
	})

contextualize(() => {
	it("matches RegExp.prototype.test across syntax and flags", () => {
		const patterns: [string, string?][] = [
			["^[a-z]+$"],
			["^$"],
			["$^"],
			["a^b"],
			["a$b"],
			["^a|b$"],
			["(?:^a|b)c"],
			["foo"],
			["foo", "y"],
			["^a$", "m"],
			["^$", "m"],
			["$^", "m"],
			["^a", "m"],
			["a$", "m"],
			["\\bfoo\\b"],
			["\\Bfoo\\B"],
			["\\b"],
			["\\B"],
			["\\b\\B"],
			["^[a-z]+$", "i"],
			["^[^a]$", "i"],
			["^\\w+$", "iu"],
			["^\\W+$", "iu"],
			["^\\s+$"],
			["^\\S+$"],
			["^.$"],
			["^.$", "s"],
			["^.$", "u"],
			["^\\u{1f600}$", "u"],
			["^\\uD83D\\uDE00$", "u"],
			["^(?=.*[a-z])(?=.*\\d)[a-z\\d]{4,}$"],
			["^(?!admin$)[a-z]+$"],
			["^(?!foo)[a-z]+$"],
			["^[a-z]+(?<=bar)$"],
			["^[a-z]+(?<!bar)$"],
			["^a{2,4}?$"],
			["^[-a]+$"],
			["^[a-]+$"],
			["^(?<word>[a-z]+)$"]
		]

		for (const [source, flags] of patterns) {
			const dfa = compileRegexToDfa(source, flags)
			attest(dfa !== null).equals(true)
			const re = new RegExp(source, flags)
			for (const sample of testCorpus) {
				re.lastIndex = 0
				const expected = re.test(sample)
				const actual = dfaAccepts(dfa!, sample)
				if (actual !== expected) {
					throw new Error(
						`Mismatch for /${source}/${flags ?? ""} on ${JSON.stringify(sample)}: expected ${expected}, got ${actual}`
					)
				}
			}
		}
	})

	it("does not run when $ark.patterns is not installed", () => {
		attest($ark.patterns).equals(undefined)
		const stacked = patternRoot(/^[a-z]+$/).and(patternRoot(/^[0-9]+$/))
		attest(stacked.json).snap({
			domain: "string",
			pattern: ["^[0-9]+$", "^[a-z]+$"]
		})
		attest(patternRoot(/^[a-z]{3}$/).extends(patternRoot(/^[a-z]+$/))).equals(
			false
		)
	})

	it("detects disjoint regexes", () => {
		withPatternAlgebra(true, () => {
			attest(() =>
				patternRoot(/^[a-z]+$/).and(patternRoot(/^[0-9]+$/))
			).throws.snap(
				"ParseError: Intersection of /^[a-z]+$/ and /^\\d+$/ results in an unsatisfiable type"
			)
			attest(patternRoot(/^[a-z]+$/).overlaps(patternRoot(/^[0-9]+$/))).equals(
				false
			)
			attest(patternRoot(/^foo/).overlaps(patternRoot(/^bar/))).equals(false)
			attest(patternRoot(/^\d{3}$/).overlaps(patternRoot(/^\d{4}$/))).equals(
				false
			)
			// 3-way disjoint: each pair overlaps, triple is empty
			attest(() =>
				patternRoot(/^a/).and(patternRoot(/b$/)).and(patternRoot(/^.$/))
			).throws.snap(
				"ParseError: Intersection of /^a[\\s\\S]*b$/ and /^.$/ results in an unsatisfiable type"
			)
			// empty regex reduces to never
			attest(patternRoot(/a^b/).equals(rootSchema([]))).equals(true)
			attest(patternRoot(/a^b/).overlaps(patternRoot(/a/))).equals(false)
		})
	})

	it("normalizes single patterns to canonical minimal form", () => {
		withPatternAlgebra(true, () => {
			// equivalent patterns reduce to identical canonical form
			attest(
				patternRoot(/^[a-z]+$/).equals(patternRoot(/^[a-z][a-z]*$/))
			).equals(true)
			attest(patternRoot(/^[a-z]+$/).equals(patternRoot(/^[a-z]{1,}$/))).equals(
				true
			)
			attest(patternRoot(/^[a-z]+$/).equals(patternRoot(/^[a-z]+$/u))).equals(
				true
			)
			attest(patternRoot(/^[0-9]+$/).equals(patternRoot(/^\d+$/))).equals(true)
			attest(patternRoot(/^(?:ab|ac)$/).equals(patternRoot(/^a[bc]$/))).equals(
				true
			)
			attest(
				patternRoot(/^foo$/i).equals(patternRoot(/^[Ff][Oo][Oo]$/))
			).equals(true)
			// universal pattern reduces to string
			attest(patternRoot(/(?:)/).equals(rootSchema("string"))).equals(true)
			attest(patternRoot(/^[\s\S]*$/).equals(rootSchema("string"))).equals(true)
			// single-string pattern reduces to unit literal
			attest(patternRoot(/^foo$/).json).snap({ unit: "foo" })
			attest(patternRoot(/^$/).json).snap({ unit: "" })
			// empty pattern reduces to never
			attest(patternRoot(/a^b/).json).snap([])
			attest(patternRoot(/\b\B/).json).snap([])
			// union of equivalent patterns collapses to one branch
			attest(
				patternRoot(/^[a-z]+$/).or(patternRoot(/^[a-z][a-z]*$/)).json
			).snap({
				domain: "string",
				pattern: ["^[a-z]+$"]
			})
			// commutative intersection yields identical canonical form
			attest(
				patternRoot(/^a/)
					.and(patternRoot(/z$/))
					.equals(patternRoot(/z$/).and(patternRoot(/^a/)))
			).equals(true)
		})
	})

	it("reduces subsumption, equivalence, and exact single-string intersections", () => {
		withPatternAlgebra(true, () => {
			attest(patternRoot(/^[a-z]{3}$/).extends(patternRoot(/^[a-z]+$/))).equals(
				true
			)
			attest(patternRoot(/^[a-z]+$/).extends(patternRoot(/^[a-z]{3}$/))).equals(
				false
			)
			attest(patternRoot(/^[a-z]+$/).and(patternRoot(/^[a-z]{3}$/)).json).snap({
				domain: "string",
				pattern: ["^[a-z]{3}$"]
			})
			attest(
				patternRoot(/^[a-z]+$/).extends(patternRoot(/^[a-z][a-z]*$/))
			).equals(true)
			attest(
				patternRoot(/^[a-z][a-z]*$/).extends(patternRoot(/^[a-z]+$/))
			).equals(true)
			attest(patternRoot(/^[a-z]+$/).extends(patternRoot(/^[a-z]+$/i))).equals(
				true
			)
			attest(patternRoot(/^[a-z]+$/i).extends(patternRoot(/^[a-z]+$/))).equals(
				false
			)
			// exact single string -> unit
			attest(patternRoot(/^\d*$/).and(patternRoot(/^[a-z]*$/)).json).snap({
				unit: ""
			})
			attest(
				patternRoot(/^(?:foo|bar)$/).and(patternRoot(/^(?:bar|baz)$/)).json
			).snap({ unit: "bar" })
		})
	})

	it("emits compact merged regexes matching the exact intersection", () => {
		withPatternAlgebra(true, () => {
			const pairs: [RegExp, RegExp][] = [
				[/^[a-z]+$/, /^.{3,5}$/],
				[/^[a-z0-9]+$/, /^[^0-9]+$/],
				[/^ab/, /bc$/],
				[/^[\dA-Fa-f]+$/, /^[A-Za-z]*$/],
				[/^\d*$/, /^[\dA-Fa-f]+$/],
				[/^[^A-Z]*$/, /^[^a-z]*$/],
				[/^(?=.*\d)[a-z\d]+$/, /^(?=.*[a-z])[a-z\d]+$/],
				[/^(?!admin$)[a-z]+$/, /^[a-z]{5}$/]
			]

			for (const [l, r] of pairs) {
				const merged = patternRoot(l).and(patternRoot(r))
				const json = merged.json as { pattern?: string[] }
				attest(json.pattern?.length).equals(1)
				for (const sample of testCorpus) {
					const expected = l.test(sample) && r.test(sample)
					const actual = merged.allows(sample)
					if (actual !== expected) {
						throw new Error(
							`Merged ${l} & ${r} -> ${merged.expression} disagreed on ${JSON.stringify(sample)}: expected ${expected}, got ${actual}`
						)
					}
				}
			}

			attest(patternRoot(/^[a-z]+$/).and(patternRoot(/^.{3,5}$/)).json).snap({
				domain: "string",
				pattern: ["^[a-z]{3,5}$"]
			})
			attest(
				patternRoot(/^[a-z0-9]+$/).and(patternRoot(/^[^0-9]+$/)).json
			).snap({
				domain: "string",
				pattern: ["^[a-z]+$"]
			})
		})
	})

	it("handles unicode, mixed u/non-u, length constraints, and safe bailouts", () => {
		withPatternAlgebra(true, () => {
			attest(
				patternRoot(/^[a-z]{3}$/u).extends(patternRoot(/^[a-z]+$/))
			).equals(true)
			attest(
				patternRoot(/^[a-z]{3}$/).extends(patternRoot(/^[a-z]+$/u))
			).equals(true)
			attest(patternRoot(/^\u{1f600}$/u).extends(patternRoot(/^.{2}$/))).equals(
				true
			)
			attest(patternRoot(/^\u{1f600}$/u).overlaps(patternRoot(/^.$/))).equals(
				false
			)
			// unified UTF-16 lowering: /^.$/ (1 UTF-16 unit) is a strict subset of /^.$/u (1 BMP or 2-unit surrogate pair)
			attest(patternRoot(/^.$/).extends(patternRoot(/^.$/u))).equals(true)
			attest(patternRoot(/^.$/u).extends(patternRoot(/^.$/))).equals(false)
			attest(patternRoot(/^.$/u).and(patternRoot(/^.$/)).json).snap({
				domain: "string",
				pattern: ["^.$"]
			})
			attest(patternRoot(/^a/u).equals(patternRoot(/^a/))).equals(true)
			// UTF-16 length of /^.$/u is 1..2
			attest(
				patternRoot(/^.$/u).extends(
					rootSchema({ domain: "string", minLength: 1, maxLength: 2 })
				)
			).equals(true)
			attest(
				patternRoot(/^.$/u).overlaps(
					rootSchema({ domain: "string", minLength: 3 })
				)
			).equals(false)
			// unrealizable surrogate pair in u mode is empty
			attest(
				patternRoot(/^[\ud800][\udc00]$/u).overlaps(patternRoot(/.*/u))
			).equals(false)

			// length constraints
			const len3 = rootSchema({ domain: "string", exactLength: 3 })
			const len4 = rootSchema({ domain: "string", exactLength: 4 })
			const min2 = rootSchema({ domain: "string", minLength: 2 })
			const min5 = rootSchema({ domain: "string", minLength: 5 })
			const max2 = rootSchema({ domain: "string", maxLength: 2 })
			const max5 = rootSchema({ domain: "string", maxLength: 5 })
			const neq3 = rootSchema({ domain: "string", notEqualLength: 3 })
			const neq4 = rootSchema({ domain: "string", notEqualLength: 4 })

			attest(patternRoot(/^[a-z]{3}$/).extends(len3)).equals(true)
			attest(patternRoot(/^[a-z]{3}$/).extends(min2)).equals(true)
			attest(patternRoot(/^[a-z]{3}$/).extends(max5)).equals(true)
			attest(patternRoot(/^[a-z]{3}$/).extends(neq4)).equals(true)
			attest(patternRoot(/^[a-z]{3}$/).overlaps(len4)).equals(false)
			attest(patternRoot(/^[a-z]{3}$/).overlaps(min5)).equals(false)
			attest(patternRoot(/^[a-z]{3}$/).overlaps(max2)).equals(false)
			attest(patternRoot(/^[a-z]{3}$/).overlaps(neq3)).equals(false)
			// exact length gap & length-range gap
			attest(
				patternRoot(/^(?:a|aaa)$/).overlaps(
					rootSchema({ domain: "string", exactLength: 2 })
				)
			).equals(false)
			attest(
				patternRoot(/^(?:a|aaaaa)$/).overlaps(
					rootSchema({ domain: "string", minLength: 2, maxLength: 4 })
				)
			).equals(false)
			// UTF-16 length for astral code point is 2
			attest(
				patternRoot(/^\u{1f600}$/u).extends(
					rootSchema({ domain: "string", exactLength: 2 })
				)
			).equals(true)
			attest(
				patternRoot(/^\u{1f600}$/u).overlaps(
					rootSchema({ domain: "string", exactLength: 1 })
				)
			).equals(false)

			// safe bailouts
			const backref = patternRoot(/^(\w+)\1$/).and(patternRoot(/^[a-z]+$/))
			attest((backref.json as { pattern?: string[] }).pattern?.length).equals(2)
			const prop = patternRoot(/^\p{L}+$/u).and(patternRoot(/^[a-z]+$/u))
			attest((prop.json as { pattern?: string[] }).pattern?.length).equals(2)
			const nonAsciiI = patternRoot(/^é+$/i).and(patternRoot(/^É+$/))
			attest((nonAsciiI.json as { pattern?: string[] }).pattern?.length).equals(
				2
			)
			const midLa = patternRoot(/^a(?=b)b+$/).and(patternRoot(/^ab+$/))
			attest((midLa.json as { pattern?: string[] }).pattern?.length).equals(2)
			const huge = patternRoot(/^a{2000}$/).and(patternRoot(/^a+$/))
			attest((huge.json as { pattern?: string[] }).pattern?.length).equals(2)
			attest(patternAlgebra.disjointOf(rootSchema("string"))).equals(undefined)
		})
	})
})
