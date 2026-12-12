import Link from "next/link"
import { BoatLane } from "./BoatLane.tsx"
import { Brand } from "./Brand.tsx"
import { CopyPage } from "./CopyPage.tsx"
import { MenuButton } from "./MobileNav.tsx"
import { RunningHeadEffects } from "./RunningHeadEffects.tsx"
import { SearchIconButton } from "./SearchTrigger.tsx"
import { ThemeToggle } from "./ThemeToggle.tsx"

export type RunningHeadSection = { title: string; url: string }

export type RunningHeadProps = {
	section: RunningHeadSection
	/** the page's title, which joins the section once its heading scrolls away */
	title: string
	markdownUrl: string
}

/**
 * The one line over the reading area, as a book's running head: the section
 * on the left, joined by the chapter once its opening has scrolled away (as a
 * chapter's first page carries no running head), and the page's one action on
 * the right. Its rule is the waterline the boat drifts along. On phones it
 * also holds what the ledger does on wider screens: menu, brand, search, theme.
 */
export const RunningHead = ({
	section,
	title,
	markdownUrl
}: RunningHeadProps) => (
	<header className="running">
		<div className="running-in">
			<BoatLane className="running-boat" />
			<MenuButton />
			<Brand />
			<p className="running-title">
				<Link href={section.url} prefetch={false}>
					{section.title}
				</Link>
				<a className="running-chapter" href="#main" title="Back to top">
					{title}
				</a>
			</p>
			<CopyPage markdownUrl={markdownUrl} />
			<SearchIconButton />
			<ThemeToggle className="running-theme" />
		</div>
		<RunningHeadEffects />
	</header>
)
