"use client"

import { XIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import { SectionMark } from "../icons/SectionMark.tsx"

export const shortcutsEvent = "ark:shortcuts"

export const toggleShortcuts = () => {
	window.dispatchEvent(new CustomEvent(shortcutsEvent))
}

/** subtle `?` keycap in the ledger footer to surface the Reader's Key */
export const ShortcutsTrigger = () => (
	<button
		type="button"
		className="ledger-key"
		aria-label="Keyboard shortcuts"
		title="Keyboard shortcuts (?)"
		onClick={toggleShortcuts}
	>
		?
	</button>
)

type ShortcutRow = {
	label: string
	keys: readonly string[]
	altMac?: readonly string[]
	altOther?: readonly string[]
}

const rows: readonly ShortcutRow[] = [
	{
		label: "Search the docs",
		keys: ["/"],
		altMac: ["⌘", "K"],
		altOther: ["Ctrl", "K"]
	},
	{ label: "Filter page (reference pages)", keys: ["f"] },
	{ label: "Previous leaf", keys: ["["] },
	{ label: "Next leaf", keys: ["]"] },
	{ label: "Switch ink & paper", keys: ["t"] },
	{ label: "Reader's key", keys: ["?"] },
	{ label: "Close overlay", keys: ["Esc"] }
]

/**
 * Monograph Reader's Key modal: toggled with `?` or the footer keycap,
 * styled in Folio's card-catalogue language.
 */
export const ShortcutsDialog = () => {
	const dialog = useRef<HTMLDialogElement>(null)

	useEffect(() => {
		const el = dialog.current
		if (!el) return
		const onToggle = () => {
			if (el.open) {
				el.close()
				return
			}
			// never stack over another open modal (e.g. SearchDialog)
			if (document.querySelector("dialog[open]")) return
			el.showModal()
			el.focus({ preventScroll: true })
		}
		window.addEventListener(shortcutsEvent, onToggle)
		return () => window.removeEventListener(shortcutsEvent, onToggle)
	}, [])

	return (
		<dialog
			ref={dialog}
			className="readers-key"
			tabIndex={-1}
			aria-labelledby="rk-title"
			onClick={e => {
				if (e.target === e.currentTarget) e.currentTarget.close()
			}}
		>
			<div className="rk-panel">
				<header className="rk-head">
					<span className="rk-seal" aria-hidden>
						<SectionMark section="(arktype)" />
					</span>
					<div className="rk-heading">
						<h2 id="rk-title">Reader&rsquo;s Key</h2>
						<p>Keyboard navigation for the monograph</p>
					</div>
					<button
						type="button"
						className="rk-close"
						aria-label="Close keyboard shortcuts"
						onClick={() => dialog.current?.close()}
					>
						<XIcon aria-hidden />
					</button>
				</header>
				<dl className="rk-list">
					{rows.map(row => (
						<div className="rk-row" key={row.label}>
							<dt>{row.label}</dt>
							<dd>
								{row.keys.map(k => (
									<kbd key={k}>{k}</kbd>
								))}
								{row.altMac && row.altOther && (
									<>
										<span className="rk-or">or</span>
										<span className="kbd-mac">
											{row.altMac.map(k => (
												<kbd key={k}>{k}</kbd>
											))}
										</span>
										<span className="kbd-other">
											{row.altOther.map(k => (
												<kbd key={k}>{k}</kbd>
											))}
										</span>
									</>
								)}
							</dd>
						</div>
					))}
				</dl>
				<footer className="rk-foot">
					<span>Click the Ark in the running head to hail the vessel.</span>
				</footer>
			</div>
		</dialog>
	)
}
