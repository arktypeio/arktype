"use client"

import { ChevronsUpDownIcon } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useId, useRef, useState } from "react"
import { SectionMark } from "../icons/SectionMark.tsx"
import type { DocsSection } from "./sections.ts"

const volumeNumerals = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"]

export type SectionSwitcherProps = {
	sections: DocsSection[]
	/** id of the section being read */
	current: string
}

/**
 * The section being read, set like a volume's title on a spine with its
 * bespoke colophon mark, and the collector's slipcase list of the others.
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
				<span className="vol-emblem" aria-hidden>
					<SectionMark section={active.id} />
				</span>
				<span className="vol-copy">
					<span className="vol-name">{active.title}</span>
					<span className="vol-blurb">{active.blurb}</span>
				</span>
				<ChevronsUpDownIcon className="vol-chevron" aria-hidden />
			</button>
			<nav
				ref={list}
				id={listId}
				className="vol-list"
				aria-label="Sections"
				hidden={!open}
			>
				<p className="vol-list-head" aria-hidden>
					Volumes
				</p>
				{sections.map((section, i) => {
					const isBlog = section.id === "blog"
					return (
						<Link
							key={section.id}
							href={section.url}
							prefetch={false}
							data-vol={section.id}
							aria-current={section.id === current ? "true" : undefined}
							onClick={() => setOpen(false)}
						>
							<SectionMark section={section.id} className="vol-item-mark" />
							<span className="vol-item-copy">
								<span>{section.title}</span>
								<small>{section.blurb}</small>
							</span>
							<span
								className={isBlog ? "vol-index is-journal" : "vol-index"}
								aria-hidden
							>
								{isBlog ? "Journal" : (volumeNumerals[i] ?? String(i + 1))}
							</span>
						</Link>
					)
				})}
			</nav>
		</div>
	)
}
