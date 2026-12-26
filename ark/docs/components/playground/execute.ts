import { unset } from "@ark/util"
import * as arktypeExports from "arktype"
import * as arktypeCodecs from "arktype/codecs"
import * as arktypeGraph from "arktype/graph"
import type { ParseResult } from "./ParseResult.tsx"
import type { TraverseResult } from "./TraverseResult.tsx"
import {
	playgroundOutVariableName,
	playgroundTypeVariableName
} from "./utils.ts"

export interface ExecutionResult {
	parsed: ParseResult
	traversed: TraverseResult
	/** the editor's code, then that code as it ran, its types stripped */
	source?: string
	js?: string
}

if (
	!("type" in globalThis) ||
	!("codec" in globalThis) ||
	!("graph" in globalThis)
)
	Object.assign(globalThis, arktypeExports, arktypeCodecs, arktypeGraph)

// an import declaration from the start of a line to the end of the one its
// specifier is on: `import` then, unless it's for side effects alone, a clause
// of names, braces, commas and `*` over any number of lines up to `from`, then
// a quoted specifier. Requiring the specifier leaves alone a line of a
// template literal that only starts with the word, and `import(` or
// `import.meta` at the start of a statement
const importDeclaration =
	/^[\t ]*import\b(?:\s*[\s\w$*,{}]+?\s*from)?\s*(["'])[^\n"']*\1.*(?:\n|$)/gm

/** the editor's code as a function body, arktype's exports being globals */
export const isolate = (code: string): string =>
	code.replace(importDeclaration, "").replace(/^\s*export\s+const/gm, "const")

/** runs isolated code, returning the values of the names it declares */
export const evaluate = (
	isolated: string,
	names: readonly string[],
	params: Record<string, unknown> = {}
): Record<string, unknown> =>
	new Function(
		...Object.keys(params),
		`${isolated}
        return { ${names.join(", ")} }`
	)(...Object.values(params))

export const executeCode = (code: string): ExecutionResult => {
	try {
		const {
			[playgroundTypeVariableName]: parsed,
			[playgroundOutVariableName]: traversed
		} = evaluate(isolate(code), [
			playgroundTypeVariableName,
			playgroundOutVariableName
		])

		return {
			parsed: parsed as ParseResult,
			traversed: traversed as TraverseResult,
			js: code
		}
	} catch (e) {
		return {
			parsed:
				e instanceof Error ? e : new ReferenceError(playgroundTypeVariableName),
			traversed: unset
		}
	}
}
