/** parts of a twoslash block that aren't the code itself */
const decorations =
	".twoslash-popup-container, .twoslash-meta-line, .twoslash-completion-list, .query-block, .twoslash-error-line"

/** returns the visible `<pre>` inside a `.cb` frame (handles single blocks and tabbed frames) */
export const visibleCodeOf = (frame: Element): HTMLElement | undefined =>
	[
		...frame.querySelectorAll<HTMLElement>(
			":scope > pre, :scope > .tab-panel > pre"
		)
	].find(pre => pre.checkVisibility())

/** extracts plain runnable source from a highlighted `<pre>`, stripping Twoslash decorations */
export const extractCodeOf = (pre: Element): string => {
	const clone = pre.cloneNode(true) as HTMLElement
	for (const node of clone.querySelectorAll(decorations)) node.remove()
	for (const node of clone.querySelectorAll<HTMLElement>("[data-indent]"))
		node.textContent = node.dataset.indent!
	return clone.textContent ?? ""
}

const runnableLangs = new Set(["ts", "tsx", "typescript"])

const playgroundEligible =
	/\b(?:type|codec|graph)\s*[.(]|from\s+["']arktype(?:\/[^"']*)?["']/

/** imports supported natively by the standalone /playground runtime */
const playgroundPackages = new Set([
	"arktype",
	"arktype/codecs",
	"arktype/graph"
])

const importStatement =
	/(?:^|\n)[\t ]*import\b([^\n]*?)\bfrom\s+["']([^"']+)["']|(?:^|\n)[\t ]*import\s+["']([^"']+)["']/g

const hasUnsupportedImport = (code: string): boolean => {
	for (const match of code.matchAll(importStatement)) {
		const clause = match[1]
		const specifier = match[2] ?? match[3]
		if (clause && /^\s*type\b/.test(clause)) continue
		if (!playgroundPackages.has(specifier)) return true
	}
	return false
}

const usesTypeApi = /\btype\s*[.(]/
const usesCodecApi = /\bcodec\s*[.(]/
const usesGraphApi = /\bgraph\s*[.(]/

const importsArktype = /from\s+["']arktype["']/
const importsCodecs = /from\s+["']arktype\/codecs["']/
const importsGraph = /from\s+["']arktype\/graph["']/

const declaresThing = /^[\t ]*(?:export\s+)?(?:const|let|var)\s+Thing\b/m
const declaresOut = /^[\t ]*(?:export\s+)?(?:const|let|var)\s+out\b/m

const nonTypeFactory =
	/^(?:type\.(?:module|generic|fn|errors|define|scope|match)\b|type\s*\(\s*["']<)/

const immediateCallOnLine = /\)\s*\(|\.(?:assert|from|allows)\s*\(/

const primarySchemaDecl =
	/^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*((?:(?:type|codec|fromJsonSchema)\b|[A-Za-z_$][\w$]*\.(?:project|at)\s*\()[^\n]*)$/gm

const bareSchemaCall =
	/^((?:type(?!\.(?:module|generic|fn|errors|define|scope|match|raw)\b)(?!\s*\(\s*["']<)|codec)\s*(?:\([^;\n]*\)|\.[A-Za-z_$][\w$]*(?:\([^;\n]*\))*))(?=\s*(?:\/\/[^\n]*)?$)/m

const escapeRegExp = (value: string) =>
	value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const invocationOf = (body: string, name: string): string | undefined =>
	body.match(
		new RegExp(
			`^[\\t ]*(?:export\\s+)?const\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${escapeRegExp(name)}\\s*\\(`,
			"m"
		)
	)?.[1]

/** whether a `<pre>` holds a runnable TypeScript ArkType snippet for /playground */
export const playgroundSnippetOf = (pre: HTMLElement): string | undefined => {
	const lang = pre.dataset.lang?.toLowerCase()
	if (!lang || !runnableLangs.has(lang)) return undefined
	const code = extractCodeOf(pre).trim()
	if (!code || !playgroundEligible.test(code) || hasUnsupportedImport(code))
		return undefined

	const schemaNames = [...code.matchAll(primarySchemaDecl)]
		.filter(m => !nonTypeFactory.test(m[2]) && !immediateCallOnLine.test(m[2]))
		.map(m => m[1])
	const invokedName = schemaNames.findLast(name => invocationOf(code, name))
	const primaryName = invokedName ?? schemaNames.at(-1)
	const hasThing = declaresThing.test(code)
	const bareMatch =
		!hasThing && !primaryName ? code.match(bareSchemaCall) : null
	const hasBareCall = Boolean(
		bareMatch && !immediateCallOnLine.test(bareMatch[1])
	)

	// only mount Try ↗ when the snippet defines or invokes a callable Type/codec
	// that can bind `Thing` cleanly in Playground without ReferenceError/TypeError
	if (!hasThing && !primaryName && !hasBareCall) return undefined

	const body =
		hasBareCall ? code.replace(bareSchemaCall, "const Thing = $1") : code

	const imports: string[] = []
	if (usesTypeApi.test(body) && !importsArktype.test(body))
		imports.push('import { type } from "arktype"')
	if (usesCodecApi.test(body) && !importsCodecs.test(body))
		imports.push('import { codec } from "arktype/codecs"')
	if (usesGraphApi.test(body) && !importsGraph.test(body))
		imports.push('import { graph } from "arktype/graph"')

	let snippet = imports.length > 0 ? `${imports.join("\n")}\n\n${body}` : body

	// Playground's live Parse & Traverse panels read top-level `Thing` and `out`.
	const hasOut = declaresOut.test(body)
	const trailers: string[] = []

	if (!hasThing && primaryName) trailers.push(`const Thing = ${primaryName}`)

	if (!hasOut) {
		const invocation = primaryName ? invocationOf(body, primaryName) : undefined
		trailers.push(
			invocation ? `const out = ${invocation}` : "const out = Thing({})"
		)
	}

	if (trailers.length > 0) snippet = `${snippet}\n\n${trailers.join("\n")}`
	return snippet
}
