import Link from "next/link"
import { SectionMark } from "../components/icons/SectionMark.tsx"
import { NotFoundSearch } from "../components/shell/NotFoundSearch.tsx"
import { TopNav } from "../components/shell/TopNav.tsx"
import { withBase } from "../lib/basePath.ts"
import { newsreader, newsreaderItalic } from "./docs/fonts.ts"
import "./styles/folio.css"

export const metadata = { title: "Not found" }

export default function NotFound() {
	return (
		<>
			<TopNav />
			<main
				className={`not-found nf-folio ${newsreader.variable} ${newsreaderItalic.variable}`}
				id="main"
			>
				<span className="nf-seal" aria-hidden>
					<SectionMark section="(arktype)" />
				</span>
				<p className="nf-label">
					Folio 404 <span aria-hidden>—</span> Uncharted waters
				</p>
				<h1>This page doesn&rsquo;t exist.</h1>
				<p className="nf-lede">
					It may have moved when the docs were reorganized.
				</p>
				<span className="nf-rule" aria-hidden />
				<NotFoundSearch />
				<ul className="nf-links">
					<li>
						<Link href="/docs/intro/setup">Setup</Link>
					</li>
					<li>
						<Link href="/docs/intro/your-first-type">Your first type</Link>
					</li>
					<li>
						<Link href="/docs/cheat-sheet">Cheat sheet</Link>
					</li>
					<li>
						<Link href="/playground">Playground</Link>
					</li>
					<li>
						<a href={withBase("/llms.txt")}>llms.txt</a>
					</li>
				</ul>
			</main>
		</>
	)
}
