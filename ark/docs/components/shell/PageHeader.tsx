export type PageHeaderProps = {
	title: string
	description: string
	/**
	 * what the page is filed under: the ledger group it is in, e.g.
	 * "Definitions", or a post's date
	 */
	kicker?: string | undefined
	/** the page's place among its section's chapters, counting from 1 */
	chapter?: number | undefined
}

/**
 * A chapter's opening: what it is filed under and its number, its title, a
 * lede, and a rule to close the opening. The section is named by the running
 * head above, so it isn't repeated here.
 */
export const PageHeader = ({
	title,
	description,
	kicker,
	chapter
}: PageHeaderProps) => (
	<header className="chapter-head">
		{(kicker || chapter) && (
			<p className="chapter-kicker">
				{kicker && <span>{kicker}</span>}
				{chapter && (
					<span className="chapter-no">
						<span className="chapter-numero" aria-hidden>
							№
						</span>
						<span className="visually-hidden">Chapter </span>
						{String(chapter).padStart(2, "0")}
					</span>
				)}
			</p>
		)}
		<h1>{title}</h1>
		<p className="chapter-lede">{description}</p>
		<span className="chapter-rule" aria-hidden />
	</header>
)
