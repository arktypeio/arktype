import type {
	NavItem,
	Page,
	PageTree,
	Section
} from "../../lib/content/pageTree.ts"

/** what each section is for, in the ledger's section switcher */
const blurbs: Record<string, string> = {
	"(arktype)": "the validator",
	precompile: "validators at build time",
	regex: "regex with types",
	attest: "type-level testing",
	"json-schema": "convert and compare",
	internals: "nodes and schemas",
	blog: "releases and notes"
}

export type DocsSection = {
	id: string
	title: string
	url: string
	blurb: string
}

/** every section the ledger's switcher lists: the docs' sections, then the blog */
export const volumesOf = (tree: PageTree): DocsSection[] =>
	tree.sections.map(section => ({
		id: section.id,
		title: section.title,
		url: section.url,
		blurb: blurbs[section.id] ?? section.description
	}))

/** the docs' sections, without the blog, which the top nav links to itself */
export const docsSectionsOf = (tree: PageTree): DocsSection[] =>
	volumesOf(tree).filter(section => section.id !== "blog")

/** whether a page is a navigation item or inside one */
export const containsPage = (item: NavItem, page: Page): boolean =>
	(item.kind === "page" && item.page === page) ||
	(item.kind === "folder" &&
		(item.index === page ||
			item.items.some(child => containsPage(child, page))))

/** the title of the sidebar group (a `---Label---` separator) a page is in */
export const groupTitleOf = (
	section: Section,
	page: Page
): string | undefined => {
	let group: string | undefined
	for (const item of section.items) {
		if (item.kind === "separator") group = item.title
		else if (containsPage(item, page)) return group
	}
}
