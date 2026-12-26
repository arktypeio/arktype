"use client"

import { useEffect, useRef, useState } from "react"
import { BoatIcon } from "../icons/boat.tsx"

/** seconds the boat takes to cross, as in boat-float */
const crossing = 150

type ShipLogEntry = {
	stat: string
	note: string
}

const shipLog: readonly ShipLogEntry[] = [
	{ stat: "1:1", note: "TypeScript's syntax, set adrift at runtime" },
	{ stat: "0 deps", note: "runs in every JavaScript runtime" },
	{ stat: "Standard Schema", note: "drop-in everywhere" },
	{ stat: "0 eval", note: "set theory at build time" },
	{ stat: "live", note: "try any snippet in the playground" }
]

export type BoatLaneProps = {
	className?: string | undefined
	/** enables the quiet click ripple and ship's log slip in Folio */
	interactive?: boolean | undefined
}

/**
 * The boat drifting along the bottom edge of the lane. Its place in the
 * crossing comes from the clock, so a new page doesn't send it back to the
 * start. It fades in once placed and only moves while on screen.
 */
export const BoatLane = ({ className, interactive }: BoatLaneProps) => {
	const ref = useRef<HTMLDivElement>(null)
	const [pulse, setPulse] = useState(0)
	const [entry, setEntry] = useState<ShipLogEntry | undefined>()
	const [reversed, setReversed] = useState(false)
	const logIndex = useRef(0)
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

	useEffect(() => {
		const lane = ref.current!
		lane.style.setProperty("--boat-at", `${-((Date.now() / 1000) % crossing)}s`)
		const observer = new IntersectionObserver(([item]) => {
			if (item.isIntersecting) lane.dataset.on = ""
			else delete lane.dataset.on
		})
		observer.observe(lane)
		return () => {
			observer.disconnect()
			clearTimeout(timer.current)
		}
	}, [])

	const hail = () => {
		const next = shipLog[logIndex.current % shipLog.length]
		logIndex.current += 1
		setPulse(p => p + 1)
		setEntry(next)
		// every third click calmly tacks the vessel's heading
		if (logIndex.current % 3 === 0) setReversed(r => !r)
		clearTimeout(timer.current)
		timer.current = setTimeout(() => setEntry(undefined), 3200)
	}

	return (
		<div
			ref={ref}
			className={className ? `boat-lane ${className}` : "boat-lane"}
			data-interactive={interactive || undefined}
			data-tacked={reversed || undefined}
			aria-hidden={!interactive || undefined}
		>
			{interactive ?
				<button
					type="button"
					className="boat boat-trigger"
					aria-label="Hail the Ark — cycle ship's log"
					title="Click to hail the Ark"
					onClick={hail}
				>
					<BoatIcon />
					{pulse > 0 && (
						<>
							<span key={`r-${pulse}`} className="boat-ripple" aria-hidden />
							<span key={`w-${pulse}`} className="boat-wake" aria-hidden />
						</>
					)}
				</button>
			:	<span className="boat">
					<BoatIcon />
				</span>
			}
			{interactive && (
				<span
					className="boat-whisper"
					data-visible={entry ? "" : undefined}
					role="status"
					aria-live="polite"
				>
					{entry && (
						<span className="boat-log-slip">
							<span className="boat-log-stat">{entry.stat}</span>
							<span className="boat-log-sep" aria-hidden>
								·
							</span>
							<span className="boat-log-note">{entry.note}</span>
						</span>
					)}
				</span>
			)}
		</div>
	)
}
