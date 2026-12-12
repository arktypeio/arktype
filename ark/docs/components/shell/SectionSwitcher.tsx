"use client"

import { ChevronsUpDownIcon } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState } from "react"
import type { DocsSection } from "./sections.ts"

export type SectionSwitcherProps = {
	sections: DocsSection[]
	/** id of the section being read */
	current: string
}

/**
 * The section being read, set like a volume's title on a spine, and the list
 * of the others behind it. It stands in for the top bar's row of section tabs.
 */
export const SectionSwitcher = ({
	sections,
	current
}: SectionSwitcherProps) => {
	const [open, setOpen] = useState(false)
	const root = useRef<HTMLDivElement>(null)
	const toggle = useRef<HTMLButtonElement>(null)
	const list = useRef<HTMLElement>(null)
	const listId = useId()
	const pathname = usePathname()
	const active = sections.find(section => section.id === current) ?? sections[0]

	useEffect(() => setOpen(false), [pathname])

	useEffect(() => {
		if (!open) return
		list.current
			?.querySelector<HTMLElement>("[aria-current]")
			?.focus({ preventScroll: true })
		const onPointerDown = (e: PointerEvent) => {
			if (!root.current?.contains(e.target as Node)) setOpen(false)
		}
		document.addEventListener("pointerdown", onPointerDown)
		return () => document.removeEventListener("pointerdown", onPointerDown)
	}, [open])

	return (
		<div
			className="volumes"
			ref={root}
			onKeyDown={e => {
				if (!open) return
				if (e.key === "Escape") {
					// the drawer closes on Escape too: this one only closes the list
					e.stopPropagation()
					setOpen(false)
					toggle.current?.focus()
					return
				}
				if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
				e.preventDefault()
				const links = [...(list.current?.querySelectorAll("a") ?? [])]
				const i = links.indexOf(document.activeElement as HTMLAnchorElement)
				const step = e.key === "ArrowDown" ? 1 : -1
				links[(i + step + links.length) % links.length]?.focus()
			}}
		>
			<button
				ref={toggle}
				type="button"
				className="vol-current"
				aria-label={`Section: ${active.title}. Switch section`}
				aria-expanded={open}
				aria-controls={listId}
				onClick={() => setOpen(!open)}
			>
				<span className="vol-name">{active.title}</span>
				<span className="vol-blurb">{active.blurb}</span>
				<ChevronsUpDownIcon aria-hidden />
			</button>
			<nav
				ref={list}
				id={listId}
				className="vol-list"
				aria-label="Sections"
				hidden={!open}
			>
				{sections.map(section => (
					<Link
						key={section.id}
						href={section.url}
						prefetch={false}
						aria-current={section.id === current ? "true" : undefined}
						onClick={() => setOpen(false)}
					>
						<span>{section.title}</span>
						<small>{section.blurb}</small>
					</Link>
				))}
			</nav>
		</div>
	)
}
