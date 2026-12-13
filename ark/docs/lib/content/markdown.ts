import type {
	Code,
	List,
	ListItem,
	Nodes,
	Paragraph,
	Parent,
	PhrasingContent,
	Root,
	RootContent,
	Table
} from "mdast"
import { gfmToMarkdown } from "mdast-util-gfm"
import type { MdxJsxFlowElement, MdxJsxTextElement } from "mdast-util-mdx-jsx"
import { toMarkdown } from "mdast-util-to-markdown"
import { visit } from "unist-util-visit"
import { siteUrl } from "../../app/metadata.ts"
import { captionOf } from "../../components/home/boardFacts.ts"
import { installCommand } from "../../components/installCommand.ts"
import { shapeEmitted, shapeSource } from "../../components/precompile/shape.ts"
import snippetContentsById from "../../components/snippets/contentsById.ts"
import { benchNotes, benchTable, jitComparison } from "../bench/bench.ts"
import {
	leftOutText,
	ownSpeedTable,
	ownTable,
	resultsTable,
	runsTable,
	standingsTable,
	type OwnTableId,
	type TextTable
} from "../bench/boardTables.ts"
import type { CategoryId } from "../bench/leaderboard.ts"
import { unitBoards } from "../bench/units.ts"
import {
	claims,
	draftOf,
	isPending,
	presetSizeRows,
	sizeChart,
	speedChart,
	standingsAsOf,
	type BenchmarkChart,
	type Claim,
	type ClaimId
} from "../claims.ts"
import {
	sizeCostTable,
	sizeCrossoverTableOf,
	sizeFitTableOf,
	sizeTableOf,
	sizeTexts,
	type SizeCorpusId,
	type SizeMetric,
	type SizeTable,
	type SizeTextId
} from "../bench/sizeScale.ts"
import { keywordRowsByTable, type KeywordTableName } from "../keywords.ts"
import { twoslashLangs, twoslashOptions } from "../shiki.ts"
import { expandComponents } from "./expand.ts"
import { parseMdxTree, type Frontmatter } from "./frontmatter.ts"
import { collectHeadings } from "./headings.ts"
import { twoslasher } from "./twoslash.ts"

/**
 * A page as Markdown that reads like the rendered page: components become
 * the Markdown they stand for, twoslash directives are removed and each
 * `// ^?` result and `// @errors` diagnostic is written in as a comment.
 */
export const mdxToMarkdown = (
	frontmatter: Frontmatter,
	body: string
): string => {
	const tree = parseMdxTree(body)
	expandComponents(tree)
	// strips [#custom-id] from headings
	collectHeadings(tree)
	transform(tree)
	const markdown = toMarkdown(tree, {
		bullet: "-",
		emphasis: "_",
		fences: true,
		listItemIndent: "one",
		rule: "-",
		// unpadded cells keep generated tables small
		extensions: [gfmToMarkdown({ tablePipeAlign: false })]
	})
	return `# ${frontmatter.title}\n\n> ${frontmatter.description}\n\n${markdown.trim()}\n`
}

type Jsx = MdxJsxFlowElement | MdxJsxTextElement

const warned = new Set<string>()

const transform = (tree: Root) => {
	visit(tree, (node, i, parent) => {
		if (!parent || i === undefined) return
		// prettier wraps a paragraph holding a component at 80 columns, which
		// Markdown reads as soft breaks, so join them back into the sentence
		if (node.type === "text") node.value = node.value.replace(/\s*\n\s*/g, " ")
		if (node.type === "link" && node.url.startsWith("/"))
			node.url = siteUrl + node.url
		if (node.type === "code") {
			node.value = codeForMarkdown(node)
			delete node.meta
			return
		}
		let replacement: RootContent[] | undefined
		if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement")
			replacement = jsxToMarkdown(node)
		else if (
			node.type === "mdxFlowExpression" ||
			node.type === "mdxTextExpression" ||
			node.type === "mdxjsEsm"
		)
			replacement = []
		if (!replacement) return
		parent.children.splice(i, 1, ...(replacement as never[]))
		// revisit the replacement, which may hold more components
		return i
	})
	visit(tree, mergeAdjacentLinkLists)
}

const attr = (node: Jsx, name: string): string | undefined => {
	const found = node.attributes.find(
		attribute => attribute.type === "mdxJsxAttribute" && attribute.name === name
	)
	if (!found || found.type !== "mdxJsxAttribute") return
	if (found.value === null || found.value === undefined) return "true"
	if (typeof found.value === "string") return found.value
	// an expression like rows={[...]}, which content only uses for literals
	return JSON.stringify(new Function(`return (${found.value.value})`)())
}

const jsonAttr = <t>(node: Jsx, name: string): t | undefined => {
	const value = attr(node, name)
	return value === undefined ? undefined : JSON.parse(value)
}

/** text with each URL in it as a link, which Markdown writes unescaped */
const phrasing = (text: string): PhrasingContent[] =>
	text
		.split(/(https?:\/\/[^\s)]*[^\s),.:;])/)
		.filter(Boolean)
		.map(part =>
			/^https?:\/\//.test(part) ?
				{ type: "link", url: part, children: [{ type: "text", value: part }] }
			:	{ type: "text", value: part }
		)

const paragraph = (text: string, strong = false): Paragraph => ({
	type: "paragraph",
	children:
		strong ? [{ type: "strong", children: phrasing(text) }] : phrasing(text)
})

const linkItem = (title: string, href: string, description?: string): List => ({
	type: "list",
	ordered: false,
	spread: false,
	data: { linkList: true } as never,
	children: [
		{
			type: "listItem",
			spread: false,
			children: [
				{
					type: "paragraph",
					children: [
						{
							type: "link",
							url: href.startsWith("/") ? siteUrl + href : href,
							children: [{ type: "text", value: title }]
						},
						...(description ?
							[{ type: "text" as const, value: `: ${description}` }]
						:	[])
					]
				}
			]
		}
	]
})

const table = (
	header: (string | RootContent)[],
	rows: (string | RootContent)[][]
): Table => ({
	type: "table",
	align: header.map(() => null),
	children: [header, ...rows].map(cells => ({
		type: "tableRow",
		children: cells.map(cell => ({
			type: "tableCell",
			children: [
				...(typeof cell === "string" ? phrasing(cell) : [cell as never])
			]
		}))
	}))
})

const sizeTable = ({ header, rows }: SizeTable) => table(header, rows)

const textTable = ({ header, rows }: TextTable) => table(header, rows)

const claimMarkdown = (claim: Claim<string>) =>
	`${draftOf(claim)}${isPending(claim) ? " (pending)" : ""}`

/** a claim as text where its component is inline, else as a paragraph */
const claimContent = (node: Jsx, claim: Claim<string>): RootContent[] => {
	const text = claimMarkdown(claim)
	return node.type === "mdxJsxTextElement" ?
			[{ type: "text", value: text }]
		:	[paragraph(text)]
}

/** a chart's caption, then its bars as a list */
const claimChartMarkdown = (chart: BenchmarkChart): RootContent[] => [
	{
		type: "paragraph",
		children: [
			{ type: "strong", children: [{ type: "text", value: chart.title }] },
			{
				type: "text",
				value: ` (${chart.unit}, lower is better): ${claimMarkdown(chart.detail).replace(/\.$/, "")}. Source: `
			},
			{
				type: "link",
				url: chart.source.href,
				children: [{ type: "text", value: chart.source.label }]
			}
		]
	},
	{
		type: "list",
		ordered: false,
		spread: false,
		children: chart.bars.map(bar => ({
			type: "listItem",
			spread: false,
			children: [
				paragraph(
					`${bar.name}: ${bar.value === null ? "pending" : bar.value.toLocaleString("en-US")}`
				)
			]
		}))
	}
]

const calloutLabels: Record<string, string> = {
	info: "Note",
	warn: "Warning",
	error: "Error",
	tip: "Tip"
}

const jsxToMarkdown = (node: Jsx): RootContent[] => {
	const children = node.children as RootContent[]
	switch (node.name) {
		case "Callout":
			return [
				{
					type: "blockquote",
					children: [
						paragraph(
							attr(node, "title") ??
								calloutLabels[attr(node, "type") ?? "info"],
							true
						),
						...(children as never[])
					]
				}
			]
		case "SyntaxTab": {
			const kind = node.attributes.find(
				attribute => attribute.type === "mdxJsxAttribute"
			)
			return [
				paragraph(kind?.type === "mdxJsxAttribute" ? kind.name : "", true),
				...children
			]
		}
		case "Tabs":
			return tabsToMarkdown(node)
		case "InstallationTabs":
			return [
				{
					type: "code",
					lang: "bash",
					value: installCommand("npm", {
						pkg: attr(node, "pkg"),
						dev: attr(node, "dev") === "true"
					})
				}
			]
		case "CodeBlock": {
			const fromFile = attr(
				node,
				"fromFile"
			) as keyof typeof snippetContentsById
			const code: Code = {
				type: "code",
				lang: attr(node, "lang") ?? "ts",
				value: fromFile ? snippetContentsById[fromFile] : toPlainText(node)
			}
			code.value = codeForMarkdown(code)
			return [code]
		}
		case "LinkCard":
			return [
				linkItem(
					attr(node, "title")!,
					attr(node, "href")!,
					attr(node, "description")
				)
			]
		case "KeywordTable": {
			const name = attr(node, "name") as KeywordTableName
			return [
				table(
					["Alias", "Description"],
					keywordRowsByTable[name].map(({ alias, description }) => [
						{ type: "inlineCode", value: alias },
						description
					])
				)
			]
		}
		case "Claim": {
			const claim = claims[attr(node, "id") as ClaimId]
			if (attr(node, "ifBacked") && isPending(claim)) return []
			return claimContent(node, claim)
		}
		case "Headline":
			return claimContent(node, claims.headline)
		case "HeadlineNote":
			return [
				paragraph(`${claimMarkdown(claims.headlineNote)} ${standingsAsOf.text}`)
			]
		case "StandingsAsOf":
			return node.type === "mdxJsxTextElement" ?
					[{ type: "text", value: standingsAsOf.text }]
				:	[paragraph(standingsAsOf.text)]
		case "BoardRuns":
			return [textTable(runsTable())]
		case "BoardLeftOut": {
			const text = leftOutText(attr(node, "category") as CategoryId)
			return text ? [paragraph(text)] : []
		}
		case "BenchmarkChart": {
			const { head, rows } = benchTable()
			return [
				table(
					head,
					rows.map(row => [
						row.scenario,
						...row.cells,
						row.fastestOther,
						row.versus
					])
				),
				...benchNotes().map(note => paragraph(note))
			]
		}
		case "JitComparison": {
			const { summary, header, rows, note } = jitComparison()
			return [paragraph(summary), table(header, rows), paragraph(note)]
		}
		case "BoardCaption":
			return [
				paragraph(
					`${captionOf(unitBoards[attr(node, "category") as CategoryId])}.`,
					true
				)
			]
		case "BoardStandings":
			return [textTable(standingsTable(attr(node, "category") as CategoryId))]
		case "BoardResults":
			return [textTable(resultsTable(attr(node, "category") as CategoryId))]
		case "OwnSpeed":
			return [textTable(ownSpeedTable())]
		case "OwnResults":
			return [textTable(ownTable(attr(node, "table") as OwnTableId))]
		case "LivePrecompile":
			return [
				{ type: "code", lang: "ts", value: shapeSource },
				paragraph("What ships for it, as the precompiler emits it:"),
				{
					type: "code",
					lang: "js",
					value: [shapeEmitted.main, ...shapeEmitted.helpers].join("\n\n")
				}
			]
		case "PresetSizeTable":
			return [
				table(
					[
						"App, gzipped production bundle",
						{ type: "inlineCode", value: '"fastest"' },
						{ type: "inlineCode", value: '"smallest"' },
						"Valibot"
					],
					presetSizeRows.map(row => [
						row.label,
						row.default,
						row.smallest,
						row.valibot
					])
				)
			]
		case "SizeScaleParagraph":
		case "SizeScaleText": {
			const text = sizeTexts[attr(node, "id") as SizeTextId]
			return (
				!text ? []
				: node.type === "mdxJsxTextElement" ? [{ type: "text", value: text }]
				: [paragraph(text)]
			)
		}
		case "SizeScaleTable":
			return [
				sizeTable(
					sizeTableOf(
						attr(node, "corpus") as SizeCorpusId,
						attr(node, "metric") as SizeMetric
					)
				)
			]
		case "SizeScaleFits":
			return [sizeTable(sizeFitTableOf(attr(node, "corpus") as SizeCorpusId))]
		case "SizeScaleCrossovers":
			return [
				sizeTable(sizeCrossoverTableOf(attr(node, "corpus") as SizeCorpusId))
			]
		case "SizeScaleCosts":
			return [sizeTable(sizeCostTable)]
		// its numbers are the table's after it
		case "SizeScaleChart":
			return []
		case "ClaimCharts":
			return [
				...[speedChart, sizeChart].flatMap(claimChartMarkdown),
				paragraph(
					`${claimMarkdown(claims.chartsSummary)} Each chart names its benchmark and the options ArkType was built with.`
				)
			]
		case "summary":
			return [paragraph(toPlainText(node).trim(), true)]
		case "video": {
			const src = attr(node, "src")
			return src ? [linkItem("Video", src)] : []
		}
		// purely visual or navigational, nothing to carry over
		case "AnchorAliases":
		case "MainAutoplayDemo":
		case "RuntimeBenchmarksGraph":
			return []
		// containers whose content reads fine on its own
		case "ApiMembers":
		case "ApiMember":
		case "SyntaxTabs":
			return children
		default:
			// other HTML elements, e.g. <details>, read fine as their content
			if (node.name && /^[A-Z]/.test(node.name) && !warned.has(node.name)) {
				warned.add(node.name)
				console.warn(
					`writeMarkdown: <${node.name}> has no Markdown form, so only its children were kept`
				)
			}
			return children
	}
}

const tabsToMarkdown = (node: Jsx): RootContent[] => {
	const items = jsonAttr<string[]>(node, "items") ?? []
	let i = 0
	return (node.children as RootContent[]).flatMap(child => {
		if (child.type !== "mdxJsxFlowElement" || child.name !== "Tab")
			return [child]
		const label = attr(child, "value") ?? items[i]
		i++
		return [
			...(label ? [paragraph(label, true)] : []),
			...(child.children as RootContent[])
		]
	})
}

const toPlainText = (node: Nodes): string =>
	"value" in node ? node.value
	: "children" in node ? node.children.map(toPlainText).join("")
	: ""

/** consecutive link cards become one list rather than lists separated by comments */
const mergeAdjacentLinkLists = (node: Nodes) => {
	if (!("children" in node)) return
	const parent = node as Parent
	for (let i = parent.children.length - 1; i > 0; i--) {
		const current = parent.children[i]
		const previous = parent.children[i - 1]
		if (
			current.type === "list" &&
			previous.type === "list" &&
			(current.data as { linkList?: boolean })?.linkList &&
			(previous.data as { linkList?: boolean })?.linkList
		) {
			previous.children.push(...(current.children as ListItem[]))
			parent.children.splice(i, 1)
		}
	}
}

/**
 * A code block as it reads on the page, with each `// ^?` query's result and
 * each `// @errors` diagnostic written in as a comment under its line, unless
 * the snippet already describes that error in a comment.
 */
export const codeForMarkdown = (code: Code): string => {
	const lang = code.lang ?? ""
	if (!twoslashLangs.includes(lang)) return code.value
	if (!/^\s*\/\/\s*(\^\?|@errors)/m.test(code.value))
		return stripTwoslash(code.value)

	let result: ReturnType<typeof twoslasher>
	try {
		result = twoslasher(code.value, lang, twoslashOptions)
	} catch (e) {
		// as on the page, a failing snippet only fails a production build
		if (process.env.NODE_ENV === "production") throw e
		return stripTwoslash(code.value)
	}
	const lines = result.code.split("\n")
	const commentsByLine = new Map<number, string[]>()
	for (const node of result.nodes) {
		if (node.type !== "query" && node.type !== "error") continue
		if (node.type === "error" && hasErrorComment(lines, node.line)) continue
		const text =
			node.type === "query" ?
				node.text
			:	`TypeScript: ${node.text.replace(/^TypeScript:\s*/, "")}`
		const comments = commentsByLine.get(node.line) ?? []
		comments.push(...text.replace(/\u200b/g, "").split("\n"))
		commentsByLine.set(node.line, comments)
	}
	for (const [line, comments] of [...commentsByLine].sort(
		(l, r) => r[0] - l[0]
	)) {
		const indent = /^\s*/.exec(lines[line])![0]
		lines.splice(line + 1, 0, ...comments.map(text => `${indent}// ${text}`))
	}
	return trimBlankLines(lines.map(removeNotation)).join("\n")
}

const runtimeResultPattern = /^(?:throws|ArkErrors|\w*Error)\b/

/** whether a line's compile error is already written as a comment beside or above it */
const hasErrorComment = (lines: string[], line: number) => {
	if (/^\s*\/\/ TypeScript:/.test(lines[line - 1] ?? "")) return true
	const trailing = /\S\s+\/\/\s+(.*)$/.exec(lines[line])?.[1]
	return trailing !== undefined && !runtimeResultPattern.test(trailing)
}

const removeNotation = (line: string) =>
	line.replace(/\s*\/\/ \[!code [^\]]+]/, "")

const trimBlankLines = (lines: string[]) => {
	while (lines[0]?.trim() === "") lines.shift()
	while (lines.at(-1)?.trim() === "") lines.pop()
	return lines
}

/** removes hidden lines and compiler directives that only twoslash reads */
const stripTwoslash = (code: string): string => {
	const lines = code.split("\n")
	const cutIndex = lines.findIndex(line => line.trim() === "// ---cut---")
	const visible: string[] = []
	let inCut = false

	for (const line of lines.slice(cutIndex + 1)) {
		const trimmed = line.trim()
		if (trimmed === "// ---cut-after---") break
		if (trimmed === "// ---cut-start---") inCut = true
		else if (trimmed === "// ---cut-end---") inCut = false
		else if (inCut || /^\/\/ @(?!ts-)\w+(:.*)?$/.test(trimmed)) continue
		else if (/^\/\/\s*\^[?|]/.test(trimmed)) {
			const annotation = trimmed.replace(/^\/\/\s*\^[?|]\s*/, "")
			if (annotation) visible.push(`${/^\s*/.exec(line)![0]}// ${annotation}`)
		} else visible.push(removeNotation(line))
	}

	return trimBlankLines(visible).join("\n")
}
