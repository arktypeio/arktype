import localFont from "next/font/local"

// Newsreader's latin subset from @fontsource-variable (SIL OFL 1.1, license
// beside the files). Declared here rather than in app/fonts.ts so only docs
// pages load it: the homepage and playground never set a serif.

/** the docs' display serif: chapter titles, section headings and pager titles */
export const newsreader = localFont({
	src: "../fonts/newsreader-latin-wght-normal.woff2",
	weight: "200 800",
	variable: "--font-newsreader",
	display: "swap",
	adjustFontFallback: "Times New Roman",
	fallback: ["Iowan Old Style", "Palatino Linotype", "Georgia", "serif"]
})

/** ledes, the running head and sub-headings; not preloaded, as it sets no title */
export const newsreaderItalic = localFont({
	src: "../fonts/newsreader-latin-wght-italic.woff2",
	weight: "200 800",
	style: "italic",
	variable: "--font-newsreader-italic",
	display: "swap",
	adjustFontFallback: "Times New Roman",
	preload: false
})
