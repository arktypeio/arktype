"use client"

import { ChevronDownIcon } from "lucide-react"
import { usePathname } from "next/navigation"
import {
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode
} from "react"
import type { TocEntry } from "../../lib/content/headings.ts"
import { useScrollspy } from "./scrollspy.ts"

const useActiveEntry = (entries: TocEntry[]) =>
	useScrollspy(useMemo(() => entries.map(entry => entry.id), [entries]))

/** the shallowest heading depth, so a page of only H3s doesn't render as all subs */
const topDepth = (entries: TocEntry[]) =>
	Math.min(...entries.map(entry => entry.depth))

type TocLinksProps = {
	entries: TocEntry[]
	active: number
	onSelect?: () => void
}

const TocLinks = ({ entries, active, onSelect }: TocLinksProps) => {
	const top = topDepth(entries)
	return entries.map((entry, i) => (
		<li key={entry.id} className={entry.depth > top ? "sub" : undefined}>
			<a
				href={`#${entry.id}`}
				aria-current={i === active ? "true" : undefined}
				onClick={onSelect}
			>
				{entry.title}
			</a>
		</li>
	))
}

export type TocProps = {
	entries: TocEntry[]
	/** the page's colophon, set at the foot of the margin */
	children?: ReactNode
}

/**
 * The page's margin: its sections as Roman-numbered marginal notes with a
 * smoothly gliding gilded diamond and vertical reading-progress hairline,
 * and the colophon anchored at its foot.
 */
export const Toc = ({ entries, children }: TocProps) => {
	const active = useActiveEntry(entries)
	const scroller = useRef<HTMLDivElement>(null)
	const track = useRef<HTMLDivElement>(null)
	const list = useRef<HTMLOListElement>(null)
	const mark = useRef<HTMLSpanElement>(null)

	useLayoutEffect(() => {
		const link = list.current?.querySelectorAll("a")[active]
		const container = scroller.current
		const trackEl = track.current
		if (!link || !mark.current || !container || !trackEl) return
		// the link's top: both the gilded diamond and silk progress thread align to its first line
		const y = `${link.offsetTop}px`
		trackEl.style.setProperty("--y", y)
		mark.current.style.setProperty("--y", y)
		const top =
			link.getBoundingClientRect().top - container.getBoundingClientRect().top
		if (top < 48 || top > container.clientHeight - link.offsetHeight - 48)
			container.scrollTop += top - container.clientHeight / 3
	}, [active])

	useEffect(() => {
		const article = document.querySelector<HTMLElement>(".docs-article")
		const element = track.current
		if (!article || !element) return
		let raf = 0
		const update = () => {
			raf = 0
			const rect = article.getBoundingClientRect()
			const read = -rect.top / Math.max(1, rect.height - innerHeight)
			const clamped = Math.min(1, Math.max(0, read)).toFixed(3)
			element.style.setProperty("--read-progress", clamped)
			element.style.setProperty("--progress", clamped)
		}
		const onScroll = () => {
			if (!raf) raf = requestAnimationFrame(update)
		}
		update()
		addEventListener("scroll", onScroll, { passive: true })
		addEventListener("resize", onScroll)
		return () => {
			if (raf) cancelAnimationFrame(raf)
			removeEventListener("scroll", onScroll)
			removeEventListener("resize", onScroll)
		}
	}, [entries])

	return (
		<>
			<div className="margin-scroll" ref={scroller}>
				{entries.length > 0 && (
					<nav className="toc" aria-labelledby="toc-label">
						<p className="margin-label" id="toc-label">
							Contents
						</p>
						<div className="toc-track" ref={track}>
							<span className="toc-progress" aria-hidden />
							<ol className="toc-list" ref={list}>
								<TocLinks entries={entries} active={active} />
							</ol>
							<span className="toc-mark" ref={mark} aria-hidden />
						</div>
					</nav>
				)}
			</div>
			{children}
		</>
	)
}

export type MobileTocProps = {
	entries: TocEntry[]
}

/** the outline bar under the running head where there is no room for a margin */
export const MobileToc = ({ entries }: MobileTocProps) => {
	const active = useActiveEntry(entries)
	const [open, setOpen] = useState(false)
	const bar = useRef<HTMLDivElement>(null)
	const button = useRef<HTMLButtonElement>(null)
	const list = useRef<HTMLOListElement>(null)
	const pathname = usePathname()

	useEffect(() => setOpen(false), [pathname])

	useEffect(() => {
		const article = document.querySelector<HTMLElement>(".docs-article")
		const element = bar.current
		if (!article || !element) return
		const update = () => {
			const rect = article.getBoundingClientRect()
			const read = -rect.top / Math.max(1, rect.height - innerHeight)
			element.style.setProperty(
				"--progress",
				Math.min(1, Math.max(0, read)).toFixed(3)
			)
		}
		update()
		addEventListener("scroll", update, { passive: true })
		addEventListener("resize", update)
		return () => {
			removeEventListener("scroll", update)
			removeEventListener("resize", update)
		}
	}, [])

	useLayoutEffect(() => {
		const element = list.current
		const link = element?.querySelector<HTMLElement>("[aria-current]")
		if (!open || !element || !link) return
		element.scrollTop =
			link.offsetTop - (element.clientHeight - link.offsetHeight) / 2
	}, [open])

	useEffect(() => {
		if (!open) return
		const onPointerDown = (e: PointerEvent) => {
			if (!bar.current?.contains(e.target as Node)) setOpen(false)
		}
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return
			if (bar.current?.contains(document.activeElement)) button.current?.focus()
			setOpen(false)
		}
		document.addEventListener("pointerdown", onPointerDown)
		document.addEventListener("keydown", onKeyDown)
		return () => {
			document.removeEventListener("pointerdown", onPointerDown)
			document.removeEventListener("keydown", onKeyDown)
		}
	}, [open])

	const top = topDepth(entries)
	const entry = entries[active]
	let parent = active
	while (parent > 0 && entries[parent].depth > top) parent--
	const current =
		entry && entry.depth > top && parent !== active ?
			`${entries[parent].title} · ${entry.title}`
		:	entry?.title

	return (
		<div className="mtoc" ref={bar}>
			<button
				ref={button}
				type="button"
				className="mtoc-btn"
				aria-expanded={open}
				aria-controls="mtoc-list"
				onClick={() => setOpen(!open)}
			>
				<span className="mtoc-label">Contents</span>
				<span className="mtoc-current">{current}</span>
				<ChevronDownIcon aria-hidden />
			</button>
			<ol className="mtoc-list" id="mtoc-list" ref={list} hidden={!open}>
				<TocLinks
					entries={entries}
					active={active}
					onSelect={() => setOpen(false)}
				/>
			</ol>
			<span className="mtoc-progress" aria-hidden />
		</div>
	)
}
