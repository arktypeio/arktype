import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { readFileSync } from "node:fs"
import { relative, sep } from "node:path"
import { mdxComponents } from "../../../components/mdx/components.tsx"
import { Colophon } from "../../../components/shell/Colophon.tsx"
import { DocsShell } from "../../../components/shell/DocsShell.tsx"
import { HashRedirect } from "../../../components/shell/HashRedirect.tsx"
import { PageFooter } from "../../../components/shell/PageFooter.tsx"
import { PageHeader } from "../../../components/shell/PageHeader.tsx"
import { Redirect } from "../../../components/shell/Redirect.tsx"
import {
	CheatSheetExplorer,
	KeywordExplorer,
	MigratingExplorer,
	TypeApiExplorer
} from "../../../components/shell/ReferenceExplorer.tsx"
import { RunningHead } from "../../../components/shell/RunningHead.tsx"
import { groupTitleOf } from "../../../components/shell/sections.ts"
import { Ledger } from "../../../components/shell/Sidebar.tsx"
import { MobileToc, Toc } from "../../../components/shell/Toc.tsx"
import { compileMdx } from "../../../lib/content/compile.ts"
import { getPageTree } from "../../../lib/content/docs.ts"
import { parseMdx } from "../../../lib/content/frontmatter.ts"
import {
	neighborsOf,
	sectionOf,
	type Page,
	type PageTree
} from "../../../lib/content/pageTree.ts"
import { repoArkDir } from "../../../lib/content/paths.ts"
import { redirects, redirectTarget } from "../../../lib/content/redirects.ts"
import { withBase } from "../../../lib/basePath.ts"
import { defineMetadata, siteUrl } from "../../metadata.ts"
import "../../styles/folio.css"
import { newsreader, newsreaderItalic } from "../fonts.ts"
import { lastUpdatedOf } from "./lastUpdated.ts"

type Props = { params: Promise<{ slug?: string[] }> }

const urlOf = (slug: string[] = []) => ["/docs", ...slug].join("/")

export const dynamicParams = false

export const generateStaticParams = () => [
	...getPageTree().pages.map(page => ({ slug: page.slug })),
	...Object.keys(redirects).map(url => ({ slug: url.split("/").slice(2) }))
]

/** sections that are products of their own get their name in the title */
const productTitles: Record<string, string> = {
	attest: "Attest",
	regex: "ArkRegex"
}

/** sections of ArkType's docs whose name tells their pages apart, e.g. "Overview" */
const namedSections = new Set(["precompile", "json-schema", "internals"])

const titleOf = (tree: PageTree, page: Page) => {
	const { title } = page.frontmatter
	const product = productTitles[page.section]
	if (product) return `${title} · ${product}`
	const section = sectionOf(tree, page)!.title
	return namedSections.has(page.section) && !title.includes(section) ?
			`${title} · ${section} · ArkType`
		:	undefined
}

export const generateMetadata = async ({
	params
}: Props): Promise<Metadata> => {
	const url = urlOf((await params).slug)
	if (redirectTarget(url))
		return { title: "Redirecting", robots: { index: false } }
	const tree = getPageTree()
	const page = tree.pageByUrl.get(url)
	if (!page) notFound()
	const { title, description, ogImage } = page.frontmatter
	const absolute = titleOf(tree, page)
	const metadata = defineMetadata({
		title,
		description,
		ogImage: ogImage ?? "ogDocs.png",
		...(ogImage && { ogImageAlt: title }),
		url,
		// a shared link's card reads the whole title
		sharedTitle: absolute ?? `${title} · ArkType`
	})
	return {
		...metadata,
		...(absolute && { title: { absolute } })
	}
}

export default async function DocsPage({ params }: Props) {
	const url = urlOf((await params).slug)
	const target = redirectTarget(url)
	if (target) return <Redirect to={target} />

	const tree = getPageTree()
	const page = tree.pageByUrl.get(url)
	if (!page) notFound()
	const section = sectionOf(tree, page)!

	const { body } = parseMdx(readFileSync(page.path, "utf8"))
	const { Content, toc } = await compileMdx(body)
	const entries = page.frontmatter.toc === false ? [] : toc
	const markdownUrl = withBase(`${page.url}.md`)
	const editUrl = `https://github.com/arktypeio/arktype/edit/main/${relative(`${repoArkDir}/..`, page.path).split(sep).join("/")}`
	const isBlog = section.id === "blog"
	// a post's last commit would read as when it was written
	const isPost = isBlog && page.url !== section.url
	const published = isPost ? page.frontmatter.date : undefined
	const colophon = {
		editUrl,
		markdownUrl,
		updated: isPost ? undefined : lastUpdatedOf(page.path),
		published
	}
	// a post is filed under its date, a chapter under its group and number
	const chapter = section.pages.indexOf(page) + 1
	const readingTime = isBlog && !isPost ? undefined : readingTimeOf(body)

	return (
		<>
			<div hidden data-nosnippet>
				Reading this as an agent? This page is Markdown at {markdownUrl}. Index
				of every page: {siteUrl}/llms.txt
			</div>
			<DocsShell
				section={section.id}
				className={`${newsreader.variable} ${newsreaderItalic.variable}`}
				ledger={<Ledger tree={tree} section={section} page={page} />}
				head={
					<RunningHead
						section={section}
						title={page.frontmatter.title}
						markdownUrl={markdownUrl}
					/>
				}
				margin={
					<Toc entries={entries}>
						<Colophon {...colophon} />
					</Toc>
				}
				mobileToc={entries.length > 0 && <MobileToc entries={entries} />}
			>
				<PageHeader
					section={section.id}
					sectionTitle={section.title}
					title={page.frontmatter.title}
					description={page.frontmatter.description}
					kicker={published ? longDate(published) : groupTitleOf(section, page)}
					chapter={isBlog || !chapter ? undefined : chapter}
					readingTime={readingTime}
				/>
				{page.url === "/docs/cheat-sheet" && <CheatSheetExplorer />}
				{page.url === "/docs/keywords" && <KeywordExplorer />}
				{page.url === "/docs/migrating" && <MigratingExplorer />}
				{page.url === "/docs/type-api" && <TypeApiExplorer />}
				<div className="prose">
					<Content components={mdxComponents} />
				</div>
				<PageFooter
					section={section.id}
					markdownUrl={markdownUrl}
					editUrl={editUrl}
					{...(page.listed ? neighborsOf(tree, page) : {})}
				>
					<Colophon {...colophon} />
				</PageFooter>
			</DocsShell>
			<HashRedirect />
		</>
	)
}

const longDateFormat = new Intl.DateTimeFormat("en-US", {
	month: "long",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC"
})

const longDate = (date: string) => longDateFormat.format(new Date(date))

/** estimated prose reading time from raw MDX, omitted on long reference tables */
const readingTimeOf = (mdx: string): string | undefined => {
	const prose = mdx
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/^import\s+.*$/gm, "")
		.replace(/<[^>]+>/g, " ")
		.replace(/[#`*_\-[\]()|>]/g, " ")
		.trim()
	const words = prose ? prose.split(/\s+/).length : 0
	if (!words) return undefined
	const minutes = Math.max(1, Math.round(words / 220))
	if (minutes > 20) return undefined
	return `${minutes} min`
}
