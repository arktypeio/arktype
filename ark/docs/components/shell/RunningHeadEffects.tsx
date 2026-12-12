"use client"

import { usePathname } from "next/navigation"
import { useEffect } from "react"

/**
 * Marks the running head once the chapter's own heading has scrolled under
 * it, which is when the head starts naming the chapter.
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

	return null
}
