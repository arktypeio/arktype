"use client"

import { useEffect, useRef, useState } from "react"
import { withBase } from "../../lib/basePath.ts"
import { playgroundSnippetOf, visibleCodeOf } from "./codeExtract.ts"

export type PlaygroundButtonProps = {
	/** changes when a tabbed code frame switches panels so the link updates */
	activeTab?: string | undefined
}

const playgroundHrefFor = (snippet: string) =>
	withBase(
		`/playground?code=${encodeURIComponent(encodeURIComponent(snippet))}`
	)

/**
 * Opens the frame's visible ArkType TypeScript snippet in /playground.
 * Only appears on ts/tsx frames that reference `type(`, `type.`, `codec(`,
 * `graph(`, or `"arktype"`, matching the DOM extraction logic of CopyButton.
 */
export const PlaygroundButton = ({ activeTab }: PlaygroundButtonProps) => {
	const probe = useRef<HTMLSpanElement>(null)
	const [href, setHref] = useState<string | undefined>()

	useEffect(() => {
		const update = () => {
			const frame = probe.current?.closest(".cb")
			const pre = frame && visibleCodeOf(frame)
			const snippet = pre ? playgroundSnippetOf(pre) : undefined
			setHref(snippet ? playgroundHrefFor(snippet) : undefined)
		}
		update()
		const details = probe.current?.closest("details")
		if (!details) return
		details.addEventListener("toggle", update)
		return () => details.removeEventListener("toggle", update)
	}, [activeTab])

	return (
		<span ref={probe} className="cb-try-slot">
			{href && (
				<a
					className="cb-try"
					href={href}
					target="_blank"
					rel="noreferrer"
					aria-label="Try snippet in ArkType Playground"
					title="Try in Playground"
				>
					Try{" "}
					<span className="cb-try-arrow" aria-hidden>
						↗
					</span>
				</a>
			)}
		</span>
	)
}
