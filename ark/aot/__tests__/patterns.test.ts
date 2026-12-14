import { attest, contextualize } from "@ark/attest"
import { renderDiagnostic } from "@ark/aot"
import { runtimeSpecifiers } from "@ark/aot/internal/host.ts"
import { precompile } from "./utils.ts"

contextualize(() => {
	it("reduces regex intersections at build time when arktype/patterns is imported", () => {
		const result = precompile(`import "arktype/patterns"
import { type } from "arktype"
export const Sub = type(/^[a-z]+$/).and(/^[a-z]{3}$/)
export const Merged = type(/^[a-z]+$/).and(/^.{3,5}$/)
export const Single = type(/^\\d*$/).and(/^[a-z]*$/)
export const Exact = type(/^foo$/)
export const Dedup = type(/^[a-z]+$/).or(/^[a-z][a-z]*$/)
export const Univ = type(/(?:)/)
export const Schema = type(/^a/).and(/z$/).toJsonSchema()`)

		attest(result.diagnostics).equals([])
		// all generated validator code combined
		const generated = Object.values(result.modules).join("\n")
		// Sub reduced to a single regex (/^[a-z]{3}$/), not both
		attest(generated.includes("^[a-z]{3}$")).equals(true)
		// Dedup collapsed to one canonical regex (/^[a-z]+$/), not a union with [a-z][a-z]*
		attest(generated.includes("^[a-z][a-z]*$")).equals(false)
		// Merged reduced to a single regex (/^[a-z]{3,5}$/)
		attest(generated.includes("^[a-z]{3,5}$")).equals(true)
		// Single reduced to an exact empty-string literal check
		attest(generated.includes('=== ""')).equals(true)
		// Exact single-string regex reduced to exact literal check
		attest(generated.includes('=== "foo"')).equals(true)
		// Univ reduced to plain string check (no regex)
		attest(generated.includes("(?:)")).equals(false)
		// toJsonSchema folded without patternIntersection error
		attest(generated.includes('"^a[\\\\s\\\\S]*z$"')).equals(true)
		// standalone builds alias arktype/patterns to arktype/runtime (0 DFA bytes)
		attest(runtimeSpecifiers.includes("arktype/patterns")).equals(true)
	})

	it("reports disjoint regexes at build time when arktype/patterns is imported", () => {
		const result = precompile(`import "arktype/patterns"
import { type } from "arktype"
export const Empty = type(/^[a-z]+$/).and(/^[0-9]+$/)`)

		attest(result.diagnostics.map(renderDiagnostic)).snap([
			"/main.ts:3:22  type(/^[a-z]+$/).and(/^[0-9]+$/) throws a ParseError\n  Intersection of /^[a-z]+$/ and /^\\d+$/ results in an unsatisfiable type\n  Fix the definition, which throws the same ParseError at runtime, or set allowUnsafe: true to build anyway, with a warning."
		])
	})

	it("keeps unreduced parity when arktype/patterns is not imported", () => {
		const result = precompile(`import { type } from "arktype"
export const Stacked = type(/^[a-z]+$/).and(/^[0-9]+$/)`)

		attest(result.diagnostics).equals([])
		const generated = Object.values(result.modules).join("\n")
		attest(generated.includes("^[a-z]+$")).equals(true)
		attest(generated.includes("^[0-9]+$")).equals(true)
	})

	it("applies arktype/patterns imported from a shared module", () => {
		const result = precompile(
			`import "./setup.ts"
import { type } from "arktype"
export const Merged = type(/^[a-z]+$/).and(/^.{3,5}$/)`,
			{
				"/setup.ts": `import "arktype/patterns"\n`
			}
		)

		attest(result.diagnostics).equals([])
		const generated = Object.values(result.modules).join("\n")
		attest(generated.includes("^[a-z]{3,5}$")).equals(true)
	})
})
