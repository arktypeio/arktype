"use client"

import { SearchIcon, XIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

const cleanHeadingText = (el: Element) =>
	[...el.childNodes]
		.filter(
			node => !(node instanceof Element && node.classList.contains("anchor"))
		)
		.map(node => node.textContent ?? "")
		.join("")
		.trim()

const setHidden = (el: Element | null | undefined, hidden: boolean) => {
	if (!el) return
	if (hidden) el.setAttribute("data-ref-hidden", "")
	else el.removeAttribute("data-ref-hidden")
}

type KeywordRowEntry = {
	el: HTMLTableRowElement
	text: string
}

type KeywordGroupEntry = {
	name: string
	heading: HTMLElement | null
	wrapper: HTMLElement
	rows: KeywordRowEntry[]
}

type KeywordDomIndex = {
	introNodes: Element[]
	groups: KeywordGroupEntry[]
	total: number
}

const buildKeywordIndex = (prose: Element): KeywordDomIndex => {
	const introNodes: Element[] = []
	const allHeading = prose.querySelector("#all-keywords")
	if (allHeading) {
		for (const child of prose.children) {
			if (child.tagName === "H3") break
			introNodes.push(child)
		}
	}

	const groups: KeywordGroupEntry[] = []
	let total = 0
	for (const table of prose.querySelectorAll<HTMLTableElement>(
		"table.keyword-table[data-kw-group]"
	)) {
		const name = table.dataset.kwGroup ?? ""
		const wrapper = table.closest<HTMLElement>(".table-scroll")
		if (!name || !wrapper) continue
		const prev = wrapper.previousElementSibling
		const heading =
			prev instanceof HTMLElement && prev.tagName === "H3" ? prev : null
		const rows = [
			...table.querySelectorAll<HTMLTableRowElement>("tbody tr")
		].map(tr => ({
			el: tr,
			text: (tr.textContent ?? "").toLowerCase()
		}))
		total += rows.length
		groups.push({ name, heading, wrapper, rows })
	}

	return { introNodes, groups, total }
}

/**
 * Monograph Keyword Explorer for /docs/keywords: instant multi-token search,
 * domain quick-filter tabs, live count, and automatic hiding of empty groups.
 */
export const KeywordExplorer = () => {
	const rootRef = useRef<HTMLDivElement>(null)
	const inputRef = useRef<HTMLInputElement>(null)
	const indexRef = useRef<KeywordDomIndex | null>(null)
	const [query, setQuery] = useState("")
	const [group, setGroup] = useState("all")
	const [groups, setGroups] = useState<string[]>([])
	const [counts, setCounts] = useState({ visible: 0, total: 0 })

	useEffect(() => {
		const prose = rootRef.current
			?.closest(".docs-article")
			?.querySelector(".prose")
		if (!prose) return
		const idx = buildKeywordIndex(prose)
		indexRef.current = idx
		setGroups(idx.groups.map(g => g.name))
		setCounts({ visible: idx.total, total: idx.total })
		return () => {
			for (const node of idx.introNodes) setHidden(node, false)
			for (const g of idx.groups) {
				setHidden(g.heading, false)
				setHidden(g.wrapper, false)
				for (const r of g.rows) setHidden(r.el, false)
			}
		}
	}, [])

	useEffect(() => {
		const idx = indexRef.current
		if (!idx) return
		const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
		const isFiltering = tokens.length > 0 || group !== "all"

		for (const node of idx.introNodes) setHidden(node, isFiltering)

		let visible = 0
		for (const g of idx.groups) {
			const groupAllowed = group === "all" || g.name === group
			let groupVisible = 0
			for (const row of g.rows) {
				const match =
					groupAllowed &&
					(tokens.length === 0 || tokens.every(t => row.text.includes(t)))
				setHidden(row.el, !match)
				if (match) groupVisible += 1
			}
			setHidden(g.wrapper, groupVisible === 0)
			setHidden(g.heading, groupVisible === 0)
			visible += groupVisible
		}
		setCounts({ visible, total: idx.total })
	}, [query, group])

	const isFiltering = query.trim().length > 0 || group !== "all"

	const reset = () => {
		setQuery("")
		setGroup("all")
		inputRef.current?.focus()
	}

	return (
		<div
			ref={rootRef}
			className="ref-index"
			role="search"
			aria-label="Filter built-in keywords"
		>
			<div className="ref-bar">
				<SearchIcon className="ref-icon" aria-hidden />
				<input
					ref={inputRef}
					type="search"
					className="ref-input"
					value={query}
					onChange={e => setQuery(e.target.value)}
					onKeyDown={e => {
						if (e.key !== "Escape") return
						if (query) {
							e.preventDefault()
							setQuery("")
						} else if (group !== "all") {
							e.preventDefault()
							setGroup("all")
						}
					}}
					placeholder="Filter keywords… e.g. email, parse, uuid"
					aria-label="Filter keywords"
					spellCheck={false}
					autoComplete="off"
				/>
				{query && (
					<button
						type="button"
						className="ref-clear"
						aria-label="Clear keyword filter"
						title="Clear filter (Esc)"
						onClick={() => {
							setQuery("")
							inputRef.current?.focus()
						}}
					>
						<XIcon aria-hidden />
					</button>
				)}
				{counts.total > 0 && (
					<span
						className="ref-count"
						data-filtered={isFiltering || undefined}
						role="status"
						aria-live="polite"
					>
						{isFiltering ?
							`${counts.visible} of ${counts.total} entries`
						:	`${counts.total} entries`}
					</span>
				)}
			</div>

			{groups.length > 0 && (
				<div className="ref-tabs" role="tablist" aria-label="Keyword domains">
					<button
						type="button"
						role="tab"
						className="ref-tab"
						aria-selected={group === "all"}
						onClick={() => setGroup("all")}
					>
						All
					</button>
					{groups.map(name => (
						<button
							key={name}
							type="button"
							role="tab"
							className="ref-tab"
							aria-selected={group === name}
							onClick={() => setGroup(name)}
						>
							{name}
						</button>
					))}
				</div>
			)}

			{isFiltering && counts.visible === 0 && (
				<div className="ref-empty" role="status">
					<p>
						No keywords matching {query.trim() ? `“${query.trim()}”` : group}.
					</p>
					<button type="button" className="ref-reset" onClick={reset}>
						Reset filter
					</button>
				</div>
			)}
		</div>
	)
}

type ApiRowItem = {
	kind: "row"
	el: HTMLElement
	text: string
}

type ApiMembersBlock = {
	kind: "members"
	wrapper: HTMLElement
	rows: ApiRowItem[]
}

type ApiTableBlock = {
	kind: "table"
	wrapper: HTMLElement
	rows: ApiRowItem[]
}

type ApiSubSectionItem = {
	kind: "sub"
	els: Element[]
	text: string
}

type ApiSectionBlock = ApiMembersBlock | ApiTableBlock | ApiSubSectionItem

type ApiSectionEntry = {
	id: string
	title: string
	heading: HTMLElement
	introEls: Element[]
	blocks: ApiSectionBlock[]
}

type ApiDomIndex = {
	introNodes: Element[]
	sections: ApiSectionEntry[]
	details: HTMLDetailsElement[]
	total: number
}

const buildApiIndex = (prose: Element): ApiDomIndex => {
	const introNodes: Element[] = []
	const sections: ApiSectionEntry[] = []
	const children = [...prose.children]
	let i = 0
	while (i < children.length && children[i].tagName !== "H2") {
		introNodes.push(children[i])
		i++
	}

	let total = 0
	while (i < children.length) {
		const heading = children[i] as HTMLElement
		const title = cleanHeadingText(heading)
		const id = heading.id || title.toLowerCase()
		i++

		const introEls: Element[] = []
		const blocks: ApiSectionBlock[] = []

		while (i < children.length && children[i].tagName !== "H2") {
			const el = children[i]
			if (el instanceof HTMLElement && el.classList.contains("api-members")) {
				const rows: ApiRowItem[] = [
					...el.querySelectorAll<HTMLElement>(":scope > .api-row")
				].map(row => ({
					kind: "row",
					el: row,
					text: (row.textContent ?? "").toLowerCase()
				}))
				total += rows.length
				blocks.push({ kind: "members", wrapper: el, rows })
				i++
			} else if (
				el instanceof HTMLElement &&
				el.classList.contains("table-scroll")
			) {
				const rows: ApiRowItem[] = [
					...el.querySelectorAll<HTMLElement>("tbody tr")
				].map(tr => ({
					kind: "row",
					el: tr,
					text: (tr.textContent ?? "").toLowerCase()
				}))
				total += rows.length
				blocks.push({ kind: "table", wrapper: el, rows })
				i++
			} else if (el.tagName === "H3") {
				const subEls: Element[] = [el]
				i++
				while (
					i < children.length &&
					children[i].tagName !== "H2" &&
					children[i].tagName !== "H3" &&
					!children[i].classList.contains("api-members")
				) {
					subEls.push(children[i])
					i++
				}
				const text = subEls
					.map(node => node.textContent ?? "")
					.join(" ")
					.toLowerCase()
				total += 1
				blocks.push({ kind: "sub", els: subEls, text })
			} else {
				introEls.push(el)
				i++
			}
		}

		sections.push({ id, title, heading, introEls, blocks })
	}

	const details = [
		...prose.querySelectorAll<HTMLDetailsElement>("details.api-ex")
	]
	return { introNodes, sections, details, total }
}

/**
 * Monograph Reference Index Bar for /docs/type-api: live member filter,
 * category quick-filter strip, and expand/collapse all examples toggle.
 */
export const TypeApiExplorer = () => {
	const rootRef = useRef<HTMLDivElement>(null)
	const inputRef = useRef<HTMLInputElement>(null)
	const indexRef = useRef<ApiDomIndex | null>(null)
	const [query, setQuery] = useState("")
	const [category, setCategory] = useState("all")
	const [categories, setCategories] = useState<{ id: string; title: string }[]>(
		[]
	)
	const [expanded, setExpanded] = useState(false)
	const [hasExamples, setHasExamples] = useState(false)
	const [counts, setCounts] = useState({ visible: 0, total: 0 })

	useEffect(() => {
		const prose = rootRef.current
			?.closest(".docs-article")
			?.querySelector(".prose")
		if (!prose) return
		const idx = buildApiIndex(prose)
		indexRef.current = idx
		setCategories(idx.sections.map(s => ({ id: s.id, title: s.title })))
		setHasExamples(idx.details.length > 0)
		setCounts({ visible: idx.total, total: idx.total })
		return () => {
			for (const node of idx.introNodes) setHidden(node, false)
			for (const s of idx.sections) {
				setHidden(s.heading, false)
				for (const node of s.introEls) setHidden(node, false)
				for (const block of s.blocks) {
					if (block.kind === "sub")
						for (const node of block.els) setHidden(node, false)
					else {
						setHidden(block.wrapper, false)
						for (const row of block.rows) setHidden(row.el, false)
					}
				}
			}
		}
	}, [])

	useEffect(() => {
		const idx = indexRef.current
		if (!idx) return
		const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
		const hasQuery = tokens.length > 0
		const isFiltering = hasQuery || category !== "all"

		for (const node of idx.introNodes) setHidden(node, isFiltering)

		let visible = 0
		for (const s of idx.sections) {
			const categoryAllowed = category === "all" || s.id === category
			let sectionVisible = 0

			for (const block of s.blocks) {
				if (block.kind === "sub") {
					const match =
						categoryAllowed &&
						(!hasQuery || tokens.every(t => block.text.includes(t)))
					for (const node of block.els) setHidden(node, !match)
					if (match) sectionVisible += 1
				} else {
					let blockVisible = 0
					for (const row of block.rows) {
						const match =
							categoryAllowed &&
							(!hasQuery || tokens.every(t => row.text.includes(t)))
						setHidden(row.el, !match)
						if (match) blockVisible += 1
					}
					setHidden(block.wrapper, blockVisible === 0)
					sectionVisible += blockVisible
				}
			}

			setHidden(s.heading, sectionVisible === 0)
			for (const node of s.introEls)
				setHidden(node, !categoryAllowed || hasQuery)
			visible += sectionVisible
		}

		if (expanded) {
			for (const d of idx.details)
				if (!d.closest("[data-ref-hidden]")) d.open = true
		}

		setCounts({ visible, total: idx.total })
	}, [query, category, expanded])

	const toggleExamples = () => {
		const idx = indexRef.current
		const next = !expanded
		setExpanded(next)
		if (!idx) return
		for (const d of idx.details) {
			if (next) {
				if (!d.closest("[data-ref-hidden]")) d.open = true
			} else d.open = false
		}
	}

	const isFiltering = query.trim().length > 0 || category !== "all"

	const reset = () => {
		setQuery("")
		setCategory("all")
		inputRef.current?.focus()
	}

	return (
		<div
			ref={rootRef}
			className="ref-index"
			role="search"
			aria-label="Filter Type API members"
		>
			<div className="ref-bar">
				<SearchIcon className="ref-icon" aria-hidden />
				<input
					ref={inputRef}
					type="search"
					className="ref-input"
					value={query}
					onChange={e => setQuery(e.target.value)}
					onKeyDown={e => {
						if (e.key !== "Escape") return
						if (query) {
							e.preventDefault()
							setQuery("")
						} else if (category !== "all") {
							e.preventDefault()
							setCategory("all")
						}
					}}
					placeholder="Filter Type API… e.g. assert, json, narrow, pipe"
					aria-label="Filter Type API members"
					spellCheck={false}
					autoComplete="off"
				/>
				{query && (
					<button
						type="button"
						className="ref-clear"
						aria-label="Clear Type API filter"
						title="Clear filter (Esc)"
						onClick={() => {
							setQuery("")
							inputRef.current?.focus()
						}}
					>
						<XIcon aria-hidden />
					</button>
				)}
				{counts.total > 0 && (
					<span
						className="ref-count"
						data-filtered={isFiltering || undefined}
						role="status"
						aria-live="polite"
					>
						{isFiltering ?
							`${counts.visible} of ${counts.total} members`
						:	`${counts.total} members`}
					</span>
				)}
				{hasExamples && (
					<button
						type="button"
						className="ref-toggle"
						aria-pressed={expanded}
						onClick={toggleExamples}
					>
						<span className="ref-toggle-glyph" aria-hidden>
							{expanded ? "–" : "+"}
						</span>
						{expanded ? "Collapse examples" : "Expand examples"}
					</button>
				)}
			</div>

			{categories.length > 0 && (
				<div
					className="ref-tabs"
					role="tablist"
					aria-label="Type API categories"
				>
					<button
						type="button"
						role="tab"
						className="ref-tab"
						aria-selected={category === "all"}
						onClick={() => setCategory("all")}
					>
						All
					</button>
					{categories.map(cat => (
						<button
							key={cat.id}
							type="button"
							role="tab"
							className="ref-tab"
							aria-selected={category === cat.id}
							onClick={() => setCategory(cat.id)}
						>
							{cat.title}
						</button>
					))}
				</div>
			)}

			{isFiltering && counts.visible === 0 && (
				<div className="ref-empty" role="status">
					<p>
						No Type API members matching{" "}
						{query.trim() ? `“${query.trim()}”` : category}.
					</p>
					<button type="button" className="ref-reset" onClick={reset}>
						Reset filter
					</button>
				</div>
			)}
		</div>
	)
}

type LibraryDef = {
	id: string
	label: string
	headingIds: readonly string[]
}

const migrationLibraries: readonly LibraryDef[] = [
	{ id: "zod", label: "Zod", headingIds: ["zod-side-by-side", "zod"] },
	{ id: "valibot", label: "Valibot", headingIds: ["valibot"] },
	{ id: "typebox", label: "TypeBox", headingIds: ["typebox"] },
	{ id: "yup", label: "Yup", headingIds: ["yup"] },
	{ id: "joi", label: "Joi", headingIds: ["joi"] },
	{
		id: "effect-schema",
		label: "Effect Schema",
		headingIds: ["effect-schema"]
	},
	{
		id: "json-schema",
		label: "JSON Schema",
		headingIds: ["json-schema-and-ajv"]
	}
]

const libraryByHeadingId = new Map<string, string>(
	migrationLibraries.flatMap(lib => lib.headingIds.map(hid => [hid, lib.id]))
)

type MigrationTableEntry = {
	heading: HTMLElement | null
	wrapper: HTMLElement
	rows: { el: HTMLTableRowElement; text: string }[]
}

type MigrationSectionEntry = {
	id: string
	library: string | undefined
	heading: HTMLElement
	otherEls: Element[]
	tables: MigrationTableEntry[]
}

type MigrationDomIndex = {
	introNodes: Element[]
	sections: MigrationSectionEntry[]
	libraries: { id: string; label: string }[]
	total: number
}

const buildMigrationIndex = (prose: Element): MigrationDomIndex => {
	const introNodes: Element[] = []
	const sections: MigrationSectionEntry[] = []
	const children = [...prose.children]
	let i = 0
	while (i < children.length && children[i].tagName !== "H2") {
		introNodes.push(children[i])
		i++
	}

	let total = 0
	const foundLibs = new Set<string>()

	while (i < children.length) {
		const heading = children[i] as HTMLElement
		const id = heading.id || cleanHeadingText(heading).toLowerCase()
		const library = libraryByHeadingId.get(id)
		if (library) foundLibs.add(library)
		i++

		const otherEls: Element[] = []
		const tables: MigrationTableEntry[] = []
		let pendingSub: HTMLElement | null = null

		while (i < children.length && children[i].tagName !== "H2") {
			const el = children[i]
			if (library && el.tagName === "H3" && el instanceof HTMLElement) {
				if (pendingSub) otherEls.push(pendingSub)
				pendingSub = el
				i++
				continue
			}

			if (
				library &&
				el instanceof HTMLElement &&
				el.classList.contains("table-scroll")
			) {
				const table = el.querySelector<HTMLTableElement>("table")
				const headers =
					table ?
						[...table.querySelectorAll("thead th")].map(th =>
							(th.textContent ?? "").trim()
						)
					:	[]
				if (table && headers.length >= 2 && headers.at(-1) === "ArkType") {
					table.setAttribute("data-mig-table", String(headers.length))
					const subText = pendingSub ? cleanHeadingText(pendingSub) : ""
					const prefix = `${library} ${subText}`.toLowerCase()
					const rows = [
						...table.querySelectorAll<HTMLTableRowElement>("tbody tr")
					].map(tr => ({
						el: tr,
						text: `${prefix} ${(tr.textContent ?? "").toLowerCase()}`
					}))
					total += rows.length
					tables.push({ heading: pendingSub, wrapper: el, rows })
					pendingSub = null
					i++
					continue
				}
			}

			if (pendingSub) {
				otherEls.push(pendingSub)
				pendingSub = null
			}
			otherEls.push(el)
			i++
		}

		if (pendingSub) otherEls.push(pendingSub)
		sections.push({ id, library, heading, otherEls, tables })
	}

	const libraries = migrationLibraries
		.filter(lib => foundLibs.has(lib.id))
		.map(({ id, label }) => ({ id, label }))

	return { introNodes, sections, libraries, total }
}

/**
 * Monograph Migration Concordance for /docs/migrating: instant conversion
 * filter and library scope tabs across Zod, Valibot, TypeBox, Yup, Joi,
 * Effect Schema and JSON Schema.
 */
export const MigratingExplorer = () => {
	const rootRef = useRef<HTMLDivElement>(null)
	const inputRef = useRef<HTMLInputElement>(null)
	const indexRef = useRef<MigrationDomIndex | null>(null)
	const [query, setQuery] = useState("")
	const [library, setLibrary] = useState("all")
	const [libraries, setLibraries] = useState<{ id: string; label: string }[]>(
		[]
	)
	const [counts, setCounts] = useState({ visible: 0, total: 0 })
	const [copiedAnnouncement, setCopiedAnnouncement] = useState("")

	useEffect(() => {
		const prose = rootRef.current
			?.closest(".docs-article")
			?.querySelector(".prose")
		if (!prose) return
		const idx = buildMigrationIndex(prose)
		indexRef.current = idx
		setLibraries(idx.libraries)
		setCounts({ visible: idx.total, total: idx.total })

		const copyTargets: HTMLElement[] = []
		for (const el of prose.querySelectorAll<HTMLElement>(
			"table[data-mig-table] tbody td:last-child code"
		)) {
			if (el.closest("a")) continue
			const text = el.textContent?.trim()
			if (!text) continue
			el.setAttribute("data-mig-copy", "")
			el.setAttribute("role", "button")
			el.tabIndex = 0
			el.title = "Click to copy"
			el.setAttribute("aria-label", `Copy ${text}`)
			copyTargets.push(el)
		}

		const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
		const badges = new Map<HTMLElement, HTMLSpanElement>()

		const clearCopied = (el: HTMLElement) => {
			const prev = timers.get(el)
			if (prev) {
				clearTimeout(prev)
				timers.delete(el)
			}
			el.removeAttribute("data-copied")
			const badge = badges.get(el)
			if (badge) {
				badge.remove()
				badges.delete(el)
			}
		}

		const triggerCopy = (el: HTMLElement) => {
			const text = el.textContent?.trim()
			if (!text) return
			navigator.clipboard?.writeText(text).catch(() => {})
			clearCopied(el)
			el.setAttribute("data-copied", "")
			const badge = document.createElement("span")
			badge.className = "mig-copied"
			badge.setAttribute("aria-hidden", "true")
			badge.textContent = "◆ copied"
			el.insertAdjacentElement("afterend", badge)
			badges.set(el, badge)
			setCopiedAnnouncement(`Copied ${text}`)
			timers.set(
				el,
				setTimeout(() => {
					clearCopied(el)
				}, 1400)
			)
		}

		const onClick = (e: Event) => {
			const target =
				e.target instanceof Element ?
					e.target.closest<HTMLElement>("code[data-mig-copy]")
				:	null
			if (!target) return
			triggerCopy(target)
		}

		const onKeyDown = (e: Event) => {
			if (!(e instanceof KeyboardEvent)) return
			if (e.key !== "Enter" && e.key !== " ") return
			const target =
				e.target instanceof Element ?
					e.target.closest<HTMLElement>("code[data-mig-copy]")
				:	null
			if (!target) return
			e.preventDefault()
			triggerCopy(target)
		}

		prose.addEventListener("click", onClick)
		prose.addEventListener("keydown", onKeyDown)

		return () => {
			prose.removeEventListener("click", onClick)
			prose.removeEventListener("keydown", onKeyDown)
			for (const el of copyTargets) {
				clearCopied(el)
				el.removeAttribute("data-mig-copy")
				el.removeAttribute("role")
				el.removeAttribute("tabindex")
				el.removeAttribute("title")
				el.removeAttribute("aria-label")
			}
			for (const node of idx.introNodes) setHidden(node, false)
			for (const s of idx.sections) {
				setHidden(s.heading, false)
				for (const node of s.otherEls) setHidden(node, false)
				for (const t of s.tables) {
					setHidden(t.heading, false)
					setHidden(t.wrapper, false)
					for (const row of t.rows) setHidden(row.el, false)
				}
			}
		}
	}, [])

	useEffect(() => {
		const idx = indexRef.current
		if (!idx) return
		const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
		const hasQuery = tokens.length > 0
		const isFiltering = hasQuery || library !== "all"

		for (const node of idx.introNodes) setHidden(node, isFiltering)

		let visible = 0
		for (const s of idx.sections) {
			if (!isFiltering) {
				setHidden(s.heading, false)
				for (const node of s.otherEls) setHidden(node, false)
				for (const t of s.tables) {
					setHidden(t.heading, false)
					setHidden(t.wrapper, false)
					for (const row of t.rows) setHidden(row.el, false)
					visible += t.rows.length
				}
				continue
			}

			const libMatch =
				s.library !== undefined && (library === "all" || s.library === library)
			if (!libMatch) {
				setHidden(s.heading, true)
				for (const node of s.otherEls) setHidden(node, true)
				for (const t of s.tables) {
					setHidden(t.heading, true)
					setHidden(t.wrapper, true)
				}
				continue
			}

			if (!hasQuery) {
				setHidden(s.heading, false)
				for (const node of s.otherEls) setHidden(node, false)
				for (const t of s.tables) {
					setHidden(t.heading, false)
					setHidden(t.wrapper, false)
					for (const row of t.rows) setHidden(row.el, false)
					visible += t.rows.length
				}
				continue
			}

			let sectionVisible = 0
			for (const t of s.tables) {
				let tableVisible = 0
				for (const row of t.rows) {
					const match = tokens.every(tok => row.text.includes(tok))
					setHidden(row.el, !match)
					if (match) tableVisible += 1
				}
				setHidden(t.wrapper, tableVisible === 0)
				setHidden(t.heading, tableVisible === 0)
				sectionVisible += tableVisible
			}

			setHidden(s.heading, sectionVisible === 0)
			for (const node of s.otherEls) setHidden(node, true)
			visible += sectionVisible
		}

		setCounts({ visible, total: idx.total })
	}, [query, library])

	const isFiltering = query.trim().length > 0 || library !== "all"

	const reset = () => {
		setQuery("")
		setLibrary("all")
		inputRef.current?.focus()
	}

	return (
		<div
			ref={rootRef}
			className="ref-index"
			role="search"
			aria-label="Filter migration conversions"
		>
			<div className="ref-bar">
				<SearchIcon className="ref-icon" aria-hidden />
				<input
					ref={inputRef}
					type="search"
					className="ref-input"
					value={query}
					onChange={e => setQuery(e.target.value)}
					onKeyDown={e => {
						if (e.key !== "Escape") return
						if (query) {
							e.preventDefault()
							setQuery("")
						} else if (library !== "all") {
							e.preventDefault()
							setLibrary("all")
						}
					}}
					placeholder="Search conversions… e.g. coerce, refine, union"
					aria-label="Search library conversions"
					spellCheck={false}
					autoComplete="off"
				/>
				{query && (
					<button
						type="button"
						className="ref-clear"
						aria-label="Clear conversion search"
						title="Clear search (Esc)"
						onClick={() => {
							setQuery("")
							inputRef.current?.focus()
						}}
					>
						<XIcon aria-hidden />
					</button>
				)}
				{counts.total > 0 && (
					<span
						className="ref-count"
						data-filtered={isFiltering || undefined}
						role="status"
						aria-live="polite"
					>
						{isFiltering ?
							`${counts.visible} of ${counts.total} conversions`
						:	`${counts.total} conversions`}
					</span>
				)}
			</div>

			{libraries.length > 0 && (
				<div className="ref-tabs" role="tablist" aria-label="Source libraries">
					<button
						type="button"
						role="tab"
						className="ref-tab"
						aria-selected={library === "all"}
						onClick={() => setLibrary("all")}
					>
						All
					</button>
					{libraries.map(lib => (
						<button
							key={lib.id}
							type="button"
							role="tab"
							className="ref-tab"
							aria-selected={library === lib.id}
							onClick={() => setLibrary(lib.id)}
						>
							{lib.label}
						</button>
					))}
				</div>
			)}

			{isFiltering && counts.visible === 0 && (
				<div className="ref-empty" role="status">
					<p>
						No conversions matching{" "}
						{query.trim() ? `“${query.trim()}”` : library}.
					</p>
					<button type="button" className="ref-reset" onClick={reset}>
						Reset filter
					</button>
				</div>
			)}

			<span role="status" className="visually-hidden">
				{copiedAnnouncement}
			</span>
		</div>
	)
}

type CheatSheetSection = {
	id: string
	title: string
	els: Element[]
	text: string
}

type CheatSheetDomIndex = {
	introNodes: Element[]
	sections: CheatSheetSection[]
}

const buildCheatSheetIndex = (prose: Element): CheatSheetDomIndex => {
	const introNodes: Element[] = []
	const sections: CheatSheetSection[] = []
	const children = [...prose.children]
	let i = 0
	while (i < children.length && children[i].tagName !== "H2") {
		introNodes.push(children[i])
		i++
	}

	while (i < children.length) {
		const heading = children[i] as HTMLElement
		const title = cleanHeadingText(heading)
		const id = heading.id || title.toLowerCase()
		const els: Element[] = [heading]
		i++
		while (i < children.length && children[i].tagName !== "H2") {
			els.push(children[i])
			i++
		}
		const text = els
			.map(node => node.textContent ?? "")
			.join(" ")
			.toLowerCase()
		sections.push({ id, title, els, text })
	}

	return { introNodes, sections }
}

/**
 * Monograph Field Guide filter for /docs/cheat-sheet: instant pattern search
 * and scrollable section tabs across every H2 reference block.
 */
export const CheatSheetExplorer = () => {
	const rootRef = useRef<HTMLDivElement>(null)
	const inputRef = useRef<HTMLInputElement>(null)
	const indexRef = useRef<CheatSheetDomIndex | null>(null)
	const [query, setQuery] = useState("")
	const [section, setSection] = useState("all")
	const [sections, setSections] = useState<{ id: string; title: string }[]>([])
	const [counts, setCounts] = useState({ visible: 0, total: 0 })

	useEffect(() => {
		const prose = rootRef.current
			?.closest(".docs-article")
			?.querySelector(".prose")
		if (!prose) return
		const idx = buildCheatSheetIndex(prose)
		indexRef.current = idx
		setSections(idx.sections.map(s => ({ id: s.id, title: s.title })))
		setCounts({ visible: idx.sections.length, total: idx.sections.length })
		return () => {
			for (const node of idx.introNodes) setHidden(node, false)
			for (const s of idx.sections)
				for (const node of s.els) setHidden(node, false)
		}
	}, [])

	useEffect(() => {
		const idx = indexRef.current
		if (!idx) return
		const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
		const hasQuery = tokens.length > 0
		const isFiltering = hasQuery || section !== "all"

		for (const node of idx.introNodes) setHidden(node, isFiltering)

		let visible = 0
		for (const s of idx.sections) {
			const match =
				(section === "all" || s.id === section) &&
				(!hasQuery || tokens.every(tok => s.text.includes(tok)))
			for (const node of s.els) setHidden(node, !match)
			if (match) visible += 1
		}
		setCounts({ visible, total: idx.sections.length })
	}, [query, section])

	const isFiltering = query.trim().length > 0 || section !== "all"

	const reset = () => {
		setQuery("")
		setSection("all")
		inputRef.current?.focus()
	}

	return (
		<div
			ref={rootRef}
			className="ref-index"
			role="search"
			aria-label="Filter cheat sheet patterns"
		>
			<div className="ref-bar">
				<SearchIcon className="ref-icon" aria-hidden />
				<input
					ref={inputRef}
					type="search"
					className="ref-input"
					value={query}
					onChange={e => setQuery(e.target.value)}
					onKeyDown={e => {
						if (e.key !== "Escape") return
						if (query) {
							e.preventDefault()
							setQuery("")
						} else if (section !== "all") {
							e.preventDefault()
							setSection("all")
						}
					}}
					placeholder="Filter patterns… e.g. optional, morph, tuple, scope"
					aria-label="Filter cheat sheet patterns"
					spellCheck={false}
					autoComplete="off"
				/>
				{query && (
					<button
						type="button"
						className="ref-clear"
						aria-label="Clear pattern filter"
						title="Clear filter (Esc)"
						onClick={() => {
							setQuery("")
							inputRef.current?.focus()
						}}
					>
						<XIcon aria-hidden />
					</button>
				)}
				{counts.total > 0 && (
					<span
						className="ref-count"
						data-filtered={isFiltering || undefined}
						role="status"
						aria-live="polite"
					>
						{isFiltering ?
							`${counts.visible} of ${counts.total} sections`
						:	`${counts.total} sections`}
					</span>
				)}
			</div>

			{sections.length > 0 && (
				<div
					className="ref-tabs ref-tabs-scroll"
					role="tablist"
					aria-label="Cheat sheet sections"
				>
					<button
						type="button"
						role="tab"
						className="ref-tab"
						aria-selected={section === "all"}
						onClick={() => setSection("all")}
					>
						All
					</button>
					{sections.map(s => (
						<button
							key={s.id}
							type="button"
							role="tab"
							className="ref-tab"
							aria-selected={section === s.id}
							onClick={() => setSection(s.id)}
						>
							{s.title}
						</button>
					))}
				</div>
			)}

			{isFiltering && counts.visible === 0 && (
				<div className="ref-empty" role="status">
					<p>
						No sections matching {query.trim() ? `“${query.trim()}”` : section}.
					</p>
					<button type="button" className="ref-reset" onClick={reset}>
						Reset filter
					</button>
				</div>
			)}
		</div>
	)
}
