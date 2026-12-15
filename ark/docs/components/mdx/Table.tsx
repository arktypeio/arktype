"use client"

import {
	Children,
	cloneElement,
	isValidElement,
	useEffect,
	useRef,
	useState,
	type ComponentProps,
	type ReactElement,
	type ReactNode
} from "react"

export type TableProps = ComponentProps<"table"> & {
	/** column widths as space-separated percentages, set by `alignTables` */
	"data-widths"?: string
}

type ElementWithChildren = ReactElement<{ children?: ReactNode }>

type SupportCellProps = {
	children?: ReactNode
	"data-support"?: string
}

const supportDispositions = new Set([
	"supported",
	"opaque",
	"annotation",
	"throws",
	"ignored"
])

const isElement = (node: ReactNode): node is ElementWithChildren =>
	isValidElement(node)

const textOf = (node: ReactNode): string => {
	if (typeof node === "string" || typeof node === "number") return String(node)
	if (Array.isArray(node)) return node.map(textOf).join("")
	if (isElement(node)) return textOf(node.props.children)
	return ""
}

const supportColumnIndexOf = (thead: ElementWithChildren): number => {
	const row = Children.toArray(thead.props.children).find(
		child => isElement(child) && child.type === "tr"
	)
	if (!row || !isElement(row)) return -1
	const cells = Children.toArray(row.props.children).filter(isElement)
	return cells.findIndex(
		cell => textOf(cell).trim().toLowerCase() === "support"
	)
}

type AnnotatedTable = {
	children: ReactNode
	isSupportMatrix: boolean
}

const annotateSupportMatrix = (children: ReactNode): AnnotatedTable => {
	const parts = Children.toArray(children)
	const thead = parts.find(child => isElement(child) && child.type === "thead")
	if (!thead || !isElement(thead)) return { children, isSupportMatrix: false }
	const supportCol = supportColumnIndexOf(thead)
	if (supportCol === -1) return { children, isSupportMatrix: false }

	const annotated = Children.map(children, child => {
		if (!isElement(child) || child.type !== "tbody") return child
		const rows = Children.map(child.props.children, row => {
			if (!isElement(row) || row.type !== "tr") return row
			let col = 0
			const cells = Children.map(row.props.children, cell => {
				if (!isElement(cell)) return cell
				const idx = col++
				if (idx !== supportCol) return cell
				const disposition = textOf(cell).trim().toLowerCase()
				if (!supportDispositions.has(disposition)) return cell
				return cloneElement(cell as ReactElement<SupportCellProps>, {
					"data-support": disposition
				})
			})
			return cloneElement(row, undefined, cells)
		})
		return cloneElement(child, undefined, rows)
	})

	return { children: annotated, isSupportMatrix: true }
}

/**
 * MDX's `table`, scrolling sideways in its own frame rather than widening
 * the page. While it overflows, the frame is a tab stop named for its
 * columns, so it scrolls from the keyboard like a code block.
 */
export const Table = ({
	"data-widths": widths,
	children,
	...props
}: TableProps) => {
	const frame = useRef<HTMLDivElement>(null)
	const [label, setLabel] = useState<string>()
	const { children: tableChildren, isSupportMatrix } =
		annotateSupportMatrix(children)
	useEffect(() => {
		const element = frame.current!
		const observer = new ResizeObserver(() =>
			setLabel(
				element.scrollWidth > element.clientWidth ?
					[...element.querySelectorAll("thead th")]
						.map(th => th.textContent)
						.join(", ") || "table"
				:	undefined
			)
		)
		observer.observe(element)
		observer.observe(element.firstElementChild!)
		return () => observer.disconnect()
	}, [])
	return (
		<div
			ref={frame}
			className="table-scroll"
			{...(label !== undefined && {
				tabIndex: 0,
				role: "region",
				"aria-label": label
			})}
		>
			<table data-support-matrix={isSupportMatrix ? "" : undefined} {...props}>
				{widths && (
					<colgroup>
						{widths.split(" ").map((width, i) => (
							<col key={i} style={{ width: `${width}%` }} />
						))}
					</colgroup>
				)}
				{tableChildren}
			</table>
		</div>
	)
}
