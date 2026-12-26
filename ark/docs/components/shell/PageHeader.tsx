import { SectionMark } from "../icons/SectionMark.tsx"

export type PageHeaderProps = {
	title: string
	description: string
	/** active section id for its bespoke ex-libris colophon mark */
	section?: string | undefined
	/** section title fallback when the page has no group kicker (e.g. Blog index) */
	sectionTitle?: string | undefined
	/**
	 * what the page is filed under: the ledger group it is in, e.g.
	 * "Definitions", or a post's date
	 */
	kicker?: string | undefined
	/** the page's place among its section's chapters, counting from 1 */
	chapter?: number | undefined
	/** quiet static reading time estimate, e.g. "3 min" */
	readingTime?: string | undefined
}

/**
 * A chapter's opening: its section colophon mark, what it is filed under, its
 * number and quiet reading time, its title, a lede, and a rule to close.
 */
export const PageHeader = ({
	title,
	description,
	section,
	sectionTitle,
	kicker,
	chapter,
	readingTime
}: PageHeaderProps) => {
	const label = kicker ?? sectionTitle
	return (
		<header className="chapter-head">
			{(section || label || chapter || readingTime) && (
				<p className="chapter-kicker">
					{section && (
						<span className="chapter-emblem" aria-hidden>
							<SectionMark section={section} />
						</span>
					)}
					{label && <span className="chapter-group">{label}</span>}
					{chapter && (
						<span className="chapter-no">
							<span className="chapter-numero" aria-hidden>
								№
							</span>
							<span className="visually-hidden">Chapter </span>
							{String(chapter).padStart(2, "0")}
						</span>
					)}
					{readingTime && <span className="chapter-read">{readingTime}</span>}
				</p>
			)}
			<h1>{title}</h1>
			<p className="chapter-lede">{description}</p>
			<span className="chapter-rule" aria-hidden />
		</header>
	)
}
