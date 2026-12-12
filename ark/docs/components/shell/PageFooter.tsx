import Link from "next/link"
import type { ReactNode } from "react"
import type { Neighbors } from "../../lib/content/pageTree.ts"

export type PageFooterProps = Neighbors & {
	/** the page's colophon, for screens with no margin to set it in */
	children?: ReactNode
}

/**
 * The turn of the page: previous and next across one rule, then the page's
 * colophon where the margin isn't there to hold it, and the site's own.
 */
export const PageFooter = ({ previous, next, children }: PageFooterProps) => (
	<>
		{(previous || next) && (
			<nav className="pager" aria-label="Previous and next page">
				{previous && (
					<Link href={previous.url} className="pg prev" rel="prev">
						<span className="pg-dir">
							<span className="pg-arrow" aria-hidden>
								←
							</span>{" "}
							Previous
						</span>
						<span className="pg-title">{previous.frontmatter.title}</span>
					</Link>
				)}
				{next && (
					<Link href={next.url} className="pg next" rel="next">
						<span className="pg-dir">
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
			{children}
			<p className="imprint">
				Set in Newsreader, Atkinson Hyperlegible and Cascadia Code.
			</p>
		</footer>
	</>
)
