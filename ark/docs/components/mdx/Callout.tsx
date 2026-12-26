import type { ReactNode } from "react"

export type CalloutType = "info" | "warn" | "error" | "tip"

export type CalloutProps = {
	/** @default "info" */
	type?: CalloutType
	/** plain text */
	title?: string
	children: ReactNode
}

const labels = {
	info: "note",
	warn: "warning",
	error: "error",
	tip: "tip"
} satisfies Record<CalloutType, string>

/**
 * An inset note, set off from the text by a rule that carries its type as a
 * label, so it reads without its color. A note rather than an `<aside>`,
 * which would add a nameless landmark.
 */
export const Callout = ({ type = "info", title, children }: CalloutProps) => (
	<div className="callout" role="note" data-type={type}>
		<p className="co-type">{labels[type] ?? labels.info}</p>
		<div className="co-body">
			{title && <p className="co-title">{title}</p>}
			{children}
		</div>
	</div>
)
