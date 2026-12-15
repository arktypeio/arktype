import Link from "next/link"
import { BoatLane } from "./BoatLane.tsx"
import { Brand } from "./Brand.tsx"
import { CopyPage } from "./CopyPage.tsx"
import { MenuButton } from "./MobileNav.tsx"
import { RunningHeadEffects } from "./RunningHeadEffects.tsx"
import { SearchIconButton } from "./SearchTrigger.tsx"
import { ThemeToggle } from "./ThemeToggle.tsx"

const githubUrl = "https://github.com/arktypeio/arktype"

export type RunningHeadSection = { id?: string; title: string; url: string }

export type RunningHeadProps = {
	section: RunningHeadSection
	/** the page's title, which joins the section once its heading scrolls away */
	title: string
	markdownUrl: string
}

const ExLibrisStar = () => (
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
)

/**
 * The one line over the reading area, as a book's running head: the section
 * on the left (joined by the chapter once its opening scrolls away), a serene
 * open horizon track for the Ark boat across the middle, and quiet engraved
 * monograph actions (Playground, GitHub Star, Copy page) on the right.
 */
export const RunningHead = ({
	section,
	title,
	markdownUrl
}: RunningHeadProps) => (
	<header className="running">
		<div className="running-in">
			<MenuButton />
			<Brand />
			<p className="running-title">
				<Link href={section.url} prefetch={false}>
					{section.title}
				</Link>
				<a className="running-chapter" href="#main" title="Back to top">
					{title}
				</a>
				<span className="running-section" aria-hidden />
			</p>
			<BoatLane className="running-boat" interactive />
			<div className="running-actions">
				<Link
					href="/playground"
					prefetch={false}
					className="running-play"
					title="Open ArkType Playground"
				>
					Playground
					<span className="running-play-arrow" aria-hidden>
						↗
					</span>
				</Link>
				<a
					className="running-star"
					href={githubUrl}
					target="_blank"
					rel="noreferrer"
					aria-label="Star arktypeio/arktype on GitHub"
					title="Star arktypeio/arktype on GitHub"
				>
					<ExLibrisStar />
					<span>Star</span>
				</a>
				<span className="running-sep" aria-hidden />
			</div>
			<CopyPage markdownUrl={markdownUrl} />
			<SearchIconButton />
			<ThemeToggle className="running-theme" />
		</div>
		<RunningHeadEffects />
	</header>
)
