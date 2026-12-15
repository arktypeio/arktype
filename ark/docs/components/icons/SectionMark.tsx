export type SectionMarkProps = {
	section: string
	className?: string | undefined
}

/**
 * Fine-line geometric colophon mark unique to each volume of the docs.
 * Drawn on a 20×20 grid at 1.2px stroke so every section reads like its own
 * volume in a collector's boxed set.
 */
export const SectionMark = ({ section, className }: SectionMarkProps) => (
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.2"
		strokeLinecap="round"
		strokeLinejoin="round"
		className={className ? `section-mark ${className}` : "section-mark"}
		aria-hidden
	>
		{glyphOf(section)}
	</svg>
)

const glyphOf = (section: string) => {
	switch (section) {
		case "precompile":
			// faceted prism diamond
			return (
				<>
					<path d="M10 2.2 17.2 10 10 17.8 2.8 10Z" />
					<path d="M10 2.2 13.2 10 10 17.8 6.8 10Z" />
					<path d="M2.8 10h14.4" strokeOpacity="0.65" />
				</>
			)
		case "regex":
			// braided pattern weave between parallel delimiter rules
			return (
				<>
					<path d="M3 4.2h14M3 15.8h14" strokeOpacity="0.45" />
					<path d="M2.5 10c2.2-4.2 5.3-4.2 7.5 0s5.3 4.2 7.5 0" />
					<path d="M2.5 10c2.2 4.2 5.3 4.2 7.5 0s5.3-4.2 7.5 0" />
					<circle cx="10" cy="10" r="1.15" fill="currentColor" stroke="none" />
				</>
			)
		case "attest":
			// precision balance beam
			return (
				<>
					<path d="M10 3v14M6.5 17h7" />
					<path d="M3.5 6.5h13" />
					<path d="M5 6.5 2.8 11.6h4.4L5 6.5Z" />
					<path d="M15 6.5 12.8 11.6h4.4L15 6.5Z" />
					<circle cx="10" cy="6.5" r="1.15" fill="currentColor" stroke="none" />
				</>
			)
		case "json-schema":
			// octagonal lattice
			return (
				<>
					<path d="M7 2.5h6l4.5 4.5v6L13 17.5H7L2.5 13V7Z" />
					<path d="M10 2.5 17.5 10 10 17.5 2.5 10Z" strokeOpacity="0.6" />
					<circle cx="10" cy="10" r="1.6" />
				</>
			)
		case "internals":
			// drafting sextant arc
			return (
				<>
					<path d="M10 3.2 4 15a13.5 13.5 0 0 0 12 0Z" />
					<path d="M10 3.2 11.8 16.4" />
					<path d="M6.6 10.6h6.8" strokeOpacity="0.55" />
					<circle cx="10" cy="3.2" r="1.15" fill="currentColor" stroke="none" />
				</>
			)
		case "blog":
			// fountain-nib & voyage folio rule
			return (
				<>
					<path d="M10 2.4 15.2 10.2 12.7 15.2H7.3L4.8 10.2Z" />
					<path d="M10 2.4v6.6" />
					<circle cx="10" cy="10.2" r="1.15" />
					<path d="M4.5 17.6h11" strokeOpacity="0.7" />
				</>
			)
		default:
			// (arktype): maritime astrolabe & ark hull
			return (
				<>
					<circle cx="10" cy="8.6" r="5" />
					<path d="M10 2v1.6M10 13.6v1.4M3.4 8.6H5M15 8.6h1.6" />
					<path d="M10 6 11.5 8.6 10 11.2 8.5 8.6Z" />
					<path d="M3.4 14.4c2 2.4 4.3 3.4 6.6 3.4s4.6-1 6.6-3.4" />
				</>
			)
	}
}
