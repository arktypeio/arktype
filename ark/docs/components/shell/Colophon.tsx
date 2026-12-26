export type ColophonProps = {
	editUrl: string
	markdownUrl: string
	/** when the page's source last changed, as an ISO date */
	updated?: string | undefined
	/** when a blog post was announced, as an ISO date (shown instead of `updated`) */
	published?: string | undefined
}

const dateFormat = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC"
})

type DatedProps = { label: string; date: string }

const Dated = ({ label, date }: DatedProps) => (
	<span className="colophon-date">
		{label} <time dateTime={date}>{dateFormat.format(new Date(date))}</time>
	</span>
)

/**
 * The page's colophon: when it last changed and its two sources, the Markdown
 * and the file on GitHub. The only place a page links to either. It is set in
 * the margin on wide screens and at the article's foot below them.
 */
export const Colophon = ({
	editUrl,
	markdownUrl,
	updated,
	published
}: ColophonProps) => (
	<p className="colophon">
		{published ?
			<Dated label="Published" date={published} />
		:	updated && <Dated label="Updated" date={updated} />}
		<span className="colophon-links">
			<a href={markdownUrl}>Markdown</a>
			<a className="ext" href={editUrl} target="_blank" rel="noreferrer">
				Edit
			</a>
		</span>
	</p>
)
