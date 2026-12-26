import { cx } from "class-variance-authority"
import { RotateCcwIcon } from "lucide-react"

export interface RestoreDefaultProps {
	onClick: () => void
	variant?: "full" | "icon"
	className?: string
}

export const RestoreDefault = ({
	onClick,
	variant = "full",
	className
}: RestoreDefaultProps) => {
	if (variant === "icon") {
		return (
			<button
				type="button"
				className={cx("pg-icon-btn", className)}
				onClick={onClick}
				title="Restore Default Code"
				aria-label="Restore Default Code"
			>
				<RotateCcwIcon size={15} />
			</button>
		)
	}

	return (
		<button
			type="button"
			className={cx("pg-restore-btn", className)}
			onClick={onClick}
		>
			<RotateCcwIcon size={15} />
			Restore Default Code
		</button>
	)
}
