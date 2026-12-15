"use client"

import { usePathname } from "next/navigation"
import { useEffect } from "react"
import { scrollspyLine } from "./scrollspy.ts"
import { ShortcutsDialog, toggleShortcuts } from "./ShortcutsDialog.tsx"

const romanNumerals = [
	[1000, "M"],
	[900, "CM"],
	[500, "D"],
	[400, "CD"],
	[100, "C"],
	[90, "XC"],
	[50, "L"],
	[40, "XL"],
	[10, "X"],
	[9, "IX"],
	[5, "V"],
	[4, "IV"],
	[1, "I"]
] as const

const toRoman = (value: number) => {
	let n = value
	let out = ""
	for (const [unit, glyph] of romanNumerals) {
		while (n >= unit) {
			out += glyph
			n -= unit
		}
	}
	return out
}

/**
 * Marks the running head once the chapter's own heading has scrolled under
 * it, which is when the head starts naming the chapter and active Roman section.
 */
export const RunningHeadEffects = () => {
	const pathname = usePathname()

	useEffect(() => {
		const head = document.querySelector<HTMLElement>(".running")
		const heading = document.querySelector(".chapter-head h1")
		if (!head || !heading) return
		const observer = new IntersectionObserver(
			([entry]) => head.toggleAttribute("data-scrolled", !entry.isIntersecting),
			{ rootMargin: `-${head.offsetHeight}px 0px 0px 0px` }
		)
		observer.observe(heading)
		return () => {
			observer.disconnect()
			head.removeAttribute("data-scrolled")
		}
	}, [pathname])

	// live Roman section numeral in the running head (I, II, III...) as headings pass
	useEffect(() => {
		const head = document.querySelector<HTMLElement>(".running")
		const badge = document.querySelector<HTMLElement>(".running-section")
		if (!head || !badge) return
		const sections = [
			...document.querySelectorAll<HTMLElement>(".folio .prose > h2")
		]
		if (sections.length === 0) {
			badge.textContent = ""
			delete badge.dataset.active
			return
		}
		let raf = 0
		const update = () => {
			raf = 0
			const root = document.documentElement
			let current = -1
			if (innerHeight + scrollY >= root.scrollHeight - 4)
				current = sections.length - 1
			else {
				const cutoff = scrollspyLine()
				for (let i = 0; i < sections.length; i++) {
					if (sections[i].getBoundingClientRect().top <= cutoff) current = i
					else break
				}
			}
			if (current >= 0) {
				const numeral = toRoman(current + 1)
				if (badge.textContent !== numeral) badge.textContent = numeral
				badge.dataset.active = ""
			} else delete badge.dataset.active
		}
		const onScroll = () => {
			if (!raf) raf = requestAnimationFrame(update)
		}
		update()
		addEventListener("scroll", onScroll, { passive: true })
		addEventListener("resize", onScroll)
		addEventListener("hashchange", onScroll)
		void document.fonts.ready.then(onScroll)
		return () => {
			if (raf) cancelAnimationFrame(raf)
			removeEventListener("scroll", onScroll)
			removeEventListener("resize", onScroll)
			removeEventListener("hashchange", onScroll)
			badge.textContent = ""
			delete badge.dataset.active
		}
	}, [pathname])

	useEffect(() => {
		const folio = document.querySelector<HTMLElement>(".folio")
		if (!folio) return
		const style = getComputedStyle(folio)
		const serif = style.getPropertyValue("--font-newsreader")
		const serifItalic = style.getPropertyValue("--font-newsreader-italic")
		const root = document.documentElement
		if (serif) root.style.setProperty("--font-newsreader", serif)
		if (serifItalic)
			root.style.setProperty("--font-newsreader-italic", serifItalic)
		return () => {
			root.style.removeProperty("--font-newsreader")
			root.style.removeProperty("--font-newsreader-italic")
		}
	}, [])

	// clicking a heading anchor or keyword entry copies it and flashes a quiet glint
	useEffect(() => {
		const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()
		const flash = (el: HTMLElement, ms: number) => {
			el.dataset.copied = ""
			clearTimeout(timers.get(el))
			timers.set(
				el,
				setTimeout(() => {
					delete el.dataset.copied
				}, ms)
			)
		}
		const onClick = (e: MouseEvent) => {
			const target = e.target as Element | null
			const kwBtn = target?.closest<HTMLButtonElement>(".folio .kw-copy")
			if (kwBtn?.dataset.kw) {
				navigator.clipboard?.writeText(kwBtn.dataset.kw).catch(() => {})
				flash(kwBtn, 1400)
				return
			}
			const link = target?.closest<HTMLAnchorElement>(
				".folio .prose :is(h2, h3, h4, h5, h6) > a.anchor, .folio .prose .api-title > a"
			)
			if (!link) return
			const heading = link.parentElement
			if (!heading) return
			const url = new URL(link.getAttribute("href") ?? "", location.href)
			navigator.clipboard?.writeText(url.toString()).catch(() => {})
			flash(heading, 1500)
		}
		document.addEventListener("click", onClick)
		return () => document.removeEventListener("click", onClick)
	}, [])

	// keyboard navigation: [ / ] flip leaves, t switches ink & paper, ? opens Reader's Key
	useEffect(() => {
		const isEditable = (target: EventTarget | null) => {
			if (!(target instanceof HTMLElement)) return false
			return (
				target.isContentEditable ||
				target.matches("input, textarea, select, [role='textbox']")
			)
		}
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
			if (isEditable(e.target)) return
			if (e.key === "?") {
				const openDialog =
					document.querySelector<HTMLDialogElement>("dialog[open]")
				if (openDialog && !openDialog.classList.contains("readers-key")) return
				e.preventDefault()
				toggleShortcuts()
				return
			}
			if (
				document.querySelector("dialog[open]") ||
				document.documentElement.hasAttribute("data-drawer-open")
			)
				return
			if (e.key === "f" && !e.shiftKey) {
				const input =
					document.querySelector<HTMLInputElement>(".folio .ref-input")
				if (!input || !input.checkVisibility()) return
				e.preventDefault()
				input.scrollIntoView({ behavior: "smooth", block: "center" })
				input.focus({ preventScroll: true })
				input.select()
				return
			}
			if (e.key === "t" && !e.shiftKey) {
				const btn = [
					...document.querySelectorAll<HTMLButtonElement>(
						".folio .theme-toggle"
					)
				].find(el => el.checkVisibility())
				if (!btn) return
				e.preventDefault()
				btn.click()
				return
			}
			if (e.key !== "[" && e.key !== "]") return
			const selector = e.key === "[" ? ".folio a.pg.prev" : ".folio a.pg.next"
			const target = document.querySelector<HTMLAnchorElement>(selector)
			if (!target) return
			e.preventDefault()
			target.click()
		}
		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [])

	// whisper-quiet Twoslash discovery cue on the first Twoslash plate until hovered once
	useEffect(() => {
		const storageKey = "ark-twoslash-seen"
		try {
			if (sessionStorage.getItem(storageKey) === "1") return
		} catch {
			// ignore storage access errors
		}
		const plate = [
			...document.querySelectorAll<HTMLElement>(".folio .cb")
		].find(
			cb =>
				cb.querySelector(".twoslash-hover") && cb.querySelector(".cb-actions")
		)
		const actions = plate?.querySelector<HTMLElement>(".cb-actions")
		if (!actions) return
		const hint = document.createElement("span")
		hint.className = "cb-hint"
		hint.setAttribute("aria-hidden", "true")
		hint.textContent = "hover types"
		actions.prepend(hint)

		const dismiss = (e: Event) => {
			if (!(e.target instanceof Element)) return
			if (!e.target.closest(".twoslash-hover")) return
			hint.dataset.dismissed = ""
			try {
				sessionStorage.setItem(storageKey, "1")
			} catch {
				// ignore storage access errors
			}
			document.removeEventListener("pointerover", dismiss)
			document.removeEventListener("focusin", dismiss)
		}
		document.addEventListener("pointerover", dismiss)
		document.addEventListener("focusin", dismiss)
		return () => {
			hint.remove()
			document.removeEventListener("pointerover", dismiss)
			document.removeEventListener("focusin", dismiss)
		}
	}, [pathname])

	return <ShortcutsDialog />
}
