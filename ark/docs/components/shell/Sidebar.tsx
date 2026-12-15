import Link from "next/link"
import type { ReactNode } from "react"
import type { PageIcon } from "../../lib/content/frontmatter.ts"
import type {
	NavFolder,
	NavItem,
	NavPage,
	Page,
	PageTree,
	Section
} from "../../lib/content/pageTree.ts"
import { ReleaseNotice } from "./ReleaseBanner.tsx"
import { LedgerSearch } from "./SearchTrigger.tsx"
import { SectionSwitcher } from "./SectionSwitcher.tsx"
import { ShortcutsTrigger } from "./ShortcutsDialog.tsx"
import { containsPage, volumesOf } from "./sections.ts"
import { SidebarEffects } from "./SidebarEffects.tsx"

const githubUrl = "https://github.com/arktypeio/arktype"
const discordUrl = "https://arktype.io/discord"

export type LedgerProps = {
	tree: PageTree
	section: Section
	page: Page
}

/**
 * What the ledger holds under its brand: search, the section being read (and
 * the way to the others), that section's chapters in their groups, and the
 * site's few links. It is the whole of the docs' navigation, so no page needs
 * a top bar.
 */
export const Ledger = ({ tree, section, page }: LedgerProps) => (
	<>
		<LedgerSearch />
		<SectionSwitcher sections={volumesOf(tree)} current={section.id} />
		<div className="ledger-scroll">
			<nav className="ledger-index" aria-label={section.title}>
				{groupsOf(section.items).map((group, i) => (
					<div className="li-group" key={group.title ?? i}>
						{group.title && <p className="li-label">{group.title}</p>}
						<ul>
							{group.items.map((item, i) => (
								<LedgerItem key={i} item={item} page={page} />
							))}
						</ul>
					</div>
				))}
			</nav>
		</div>
		<div className="ledger-foot">
			<ReleaseNotice />
			<div className="ledger-links">
				<Link href="/playground" prefetch={false} className="ledger-play">
					Playground
				</Link>
				<a
					className="ledger-star"
					href={githubUrl}
					target="_blank"
					rel="noreferrer"
					aria-label="Star ArkType on GitHub"
				>
					<svg
						className="star-glyph"
						viewBox="0 0 16 16"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.25"
						strokeLinejoin="round"
						aria-hidden
					>
						<path d="M8 1.9 9.85 5.65 14 6.25 11 9.18 11.71 13.3 8 11.35 4.29 13.3 5 9.18 2 6.25 6.15 5.65Z" />
					</svg>
					GitHub
				</a>
				<a className="ext" href={discordUrl} target="_blank" rel="noreferrer">
					Discord
				</a>
				<ShortcutsTrigger />
			</div>
		</div>
		<SidebarEffects />
	</>
)

type Group = { title?: string; items: NavItem[] }

const groupsOf = (items: NavItem[]): Group[] => {
	const groups: Group[] = [{ items: [] }]
	for (const item of items) {
		if (item.kind === "separator") groups.push({ title: item.title, items: [] })
		else groups.at(-1)!.items.push(item)
	}
	return groups.filter(group => group.items.length)
}

/** where a folder without a page of its own leads: its first page */
const pageUrlOf = (item: NavItem): string | undefined =>
	item.kind === "page" ? item.page.url
	: item.kind === "folder" ?
		(item.index?.url ?? item.items.map(pageUrlOf).find(Boolean))
	:	undefined

type LedgerItemProps = { item: NavItem; page: Page }

const LedgerItem = ({ item, page }: LedgerItemProps) => {
	if (item.kind === "separator") return null
	if (item.kind === "page") {
		return (
			<li>
				<LedgerLink
					href={item.page.url}
					current={item.page === page}
					icon={item.page.frontmatter.icon}
				>
					{item.page.frontmatter.title}
				</LedgerLink>
			</li>
		)
	}
	if (item.kind === "link") {
		// a heading's link: the margin lists those
		if (item.url.includes("#")) return null
		return (
			<li>
				<LedgerLink href={item.url} current={false}>
					{item.title}
				</LedgerLink>
			</li>
		)
	}
	// a folder is one entry; on its own page, its pages are listed under it
	// (anchor links aren't: the margin already lists the page's headings)
	const href = pageUrlOf(item)
	if (!href) return null
	const subs = containsPage(item, page) ? item.items.filter(isSubPage) : []
	return (
		<li>
			<LedgerLink
				href={href}
				current={href === page.url}
				icon={item.icon ?? item.index?.frontmatter.icon}
			>
				{item.title}
			</LedgerLink>
			{subs.length > 0 && (
				<ul className="li-subs">
					{subs.map((sub, i) => {
						const subPage = sub.kind === "page" ? sub.page : sub.index
						return (
							<li key={i}>
								<Link
									href={pageUrlOf(sub)!}
									prefetch={false}
									className="sub"
									aria-current={subPage === page ? "page" : undefined}
								>
									{sub.kind === "page" ? sub.page.frontmatter.title : sub.title}
								</Link>
							</li>
						)
					})}
				</ul>
			)}
		</li>
	)
}

const isSubPage = (item: NavItem): item is NavPage | NavFolder =>
	pageUrlOf(item) !== undefined

type LedgerLinkProps = {
	href: string
	current: boolean
	icon?: PageIcon | undefined
	children: ReactNode
}

const LedgerLink = ({ href, current, icon, children }: LedgerLinkProps) => (
	<Link
		href={href}
		prefetch={false}
		aria-current={current ? "page" : undefined}
	>
		{children}
		{icon && (
			<span className="li-tag" data-icon={icon}>
				{icon === "New" ? "new" : "advanced"}
			</span>
		)}
	</Link>
)
