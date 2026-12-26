import { cx } from "class-variance-authority"
import { CheckIcon, LinkIcon } from "lucide-react"
import { useState } from "react"
import { copyToClipboard } from "./utils.ts"

export interface ShareLinkProps {
	onShare: () => string
	className?: string
}

export const ShareLink = ({ onShare, className }: ShareLinkProps) => {
	const [copied, setCopied] = useState(false)

	const handleClick = async () => {
		const url = onShare()
		const success = await copyToClipboard(url)

		if (success) {
			setCopied(true)
			setTimeout(() => setCopied(false), 2000)
		}
	}

	return (
		<button
			type="button"
			className={cx("pg-icon-btn", className)}
			data-copied={copied || undefined}
			onClick={handleClick}
			title="Copy shareable link"
			aria-label="Copy shareable link"
		>
			{copied ?
				<CheckIcon size={15} />
			:	<LinkIcon size={15} />}
		</button>
	)
}
