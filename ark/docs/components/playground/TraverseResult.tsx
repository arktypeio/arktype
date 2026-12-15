import { hasArkKind } from "@ark/schema"
import { printable, unset } from "@ark/util"
import type { type } from "arktype"
import type { ResultKind } from "./utils.ts"

export type TraverseResult = type.errors | unset | {} | null | undefined

export declare namespace TraverseResult {
	export type Props = {
		traversed: TraverseResult
	}
}

export const TraverseResult = ({ traversed }: TraverseResult.Props) => {
	const resultKind: ResultKind =
		hasArkKind(traversed, "errors") ? "failure"
		: traversed === unset ? "none"
		: "success"

	return (
		<div className="pg-panel" data-kind={resultKind}>
			<div className="pg-panel-head">
				<h2 className="pg-panel-title">
					{resultKind === "failure" ? "ArkErrors" : "Out"}
				</h2>
			</div>
			<pre
				className="pg-traverse-out"
				// a long result scrolls, so the keyboard needs to reach it
				tabIndex={0}
			>
				<code>
					{resultKind === "none" ?
						"(variable was never set)"
					: resultKind === "failure" ?
						(traversed as type.errors).summary
					:	printable(traversed, { quoteKeys: false, indent: 4 })}
				</code>
			</pre>
		</div>
	)
}
