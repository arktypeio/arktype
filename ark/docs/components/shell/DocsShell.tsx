import { cx } from "class-variance-authority"
import type { ReactNode } from "react"
import { Drawer } from "./MobileNav.tsx"

export type DocsShellProps = {
	/** active section id, e.g. "(arktype)", "precompile", "regex", "blog" */
	section?: string | undefined
	/** the ledger's contents, which are also the drawer's on phones */
	ledger: ReactNode
	/** the running head over the reading area */
	head: ReactNode
	/** the margin beside the article: its contents and colophon */
	margin?: ReactNode
	/** the outline bar that replaces the margin where there is no room for one */
	mobileToc?: ReactNode
	className?: string | undefined
	children: ReactNode
}

/**
 * The docs as a book spread: the ledger down the left edge, then the page,
 * which is a running head over the article and its margin.
 */
export const DocsShell = ({
	section,
	ledger,
	head,
	margin,
	mobileToc,
	className,
	children
}: DocsShellProps) => (
	<div className={cx("folio", className)} data-section={section}>
		<Drawer>{ledger}</Drawer>
		<div className="folio-page">
			{head}
			{mobileToc}
			<div className="spread">
				<main className="docs-main" id="main">
					<article className="docs-article">{children}</article>
				</main>
				<aside className="margin" aria-label="This page">
					{margin}
				</aside>
			</div>
		</div>
	</div>
)
