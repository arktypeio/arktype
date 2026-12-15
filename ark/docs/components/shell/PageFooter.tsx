import Link from "next/link"
import type { ReactNode } from "react"
import type { Neighbors } from "../../lib/content/pageTree.ts"
import { SectionMark } from "../icons/SectionMark.tsx"

const githubUrl = "https://github.com/arktypeio/arktype"

export type PageFooterProps = Neighbors & {
	/** active section id for the bookplate colophon seal */
	section?: string | undefined
	/** path to the page's raw Markdown */
	markdownUrl?: string | undefined
	/** GitHub edit URL for this page */
	editUrl?: string | undefined
	/** the page's colophon, for screens with no margin to set it in */
	children?: ReactNode
}

/**
 * The turn of the page: previous and next leaf spread across one rule, then
 * the monograph bookplate colophon bar and typographic imprint.
 */
export const PageFooter = ({
	previous,
	next,
	section,
	markdownUrl,
	editUrl,
	children
}: PageFooterProps) => {
	const singleSide =
		previous && !next ? "prev"
		: !previous && next ? "next"
		: undefined
	return (
		<>
			{(previous || next) && (
				<nav
					className="pager"
					data-single={singleSide}
					aria-label="Previous and next page"
				>
					{previous && (
						<Link href={previous.url} className="pg prev" rel="prev">
							<span className="pg-dir">
								<span className="pg-arrow" aria-hidden>
									←
								</span>{" "}
								Previous
								<kbd className="pg-key" aria-hidden>
									[
								</kbd>
							</span>
							<span className="pg-title">{previous.frontmatter.title}</span>
						</Link>
					)}
					{next && (
						<Link href={next.url} className="pg next" rel="next">
							<span className="pg-dir">
								<kbd className="pg-key" aria-hidden>
									]
								</kbd>
								Next{" "}
								<span className="pg-arrow" aria-hidden>
									→
								</span>
							</span>
							<span className="pg-title">{next.frontmatter.title}</span>
						</Link>
					)}
				</nav>
			)}
			<footer className="page-foot">
				<div className="bookplate" aria-label="Page colophon">
					{section && (
						<span className="bookplate-seal" aria-hidden>
							<SectionMark section={section} />
						</span>
					)}
					<div className="bookplate-links">
						<a
							className="bookplate-star ext"
							href={githubUrl}
							target="_blank"
							rel="noreferrer"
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
							<span>Star on GitHub</span>
						</a>
						<Link
							href="/playground"
							prefetch={false}
							className="bookplate-link ext"
						>
							Open Playground
						</Link>
						{markdownUrl && (
							<a className="bookplate-link" href={markdownUrl}>
								View Markdown
							</a>
						)}
						{editUrl && (
							<a
								className="bookplate-link ext"
								href={editUrl}
								target="_blank"
								rel="noreferrer"
							>
								Edit on GitHub
							</a>
						)}
					</div>
				</div>
				<div className="page-foot-meta">
					{children}
					<p className="imprint">
						Set in Newsreader, Atkinson Hyperlegible and Cascadia Code
						<span className="imprint-sep" aria-hidden>
							·
						</span>
						<span className="imprint-license">MIT</span>
					</p>
				</div>
			</footer>
		</>
	)
}
