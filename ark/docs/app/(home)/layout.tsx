import type { ReactNode } from "react"
import { HomeNav } from "../../components/home/HomeNav.tsx"
import { siteUrl } from "../metadata.ts"
import "../styles/home.css"
import "../styles/landing.css"
import "../styles/folio-home.css"

// runs before first paint, when motion is welcome: html[data-motion] holds
// what the page's figures animate at their start, so no final state shows and
// then blanks. HomeEffects claims it on mount; unclaimed after 3s (a slow
// hydration), it's cleared and everything stays final.
const prepaint = `try{if(!matchMedia("(prefers-reduced-motion: reduce)").matches&&!new URLSearchParams(location.search).has("still")){var d=document.documentElement;d.dataset.motion="";setTimeout(function(){if(d.dataset.motion==="")delete d.dataset.motion},3000)}}catch(e){}`

export default function HomeLayout({ children }: { children: ReactNode }) {
	return (
		<div className="home">
			<script dangerouslySetInnerHTML={{ __html: prepaint }} />
			<div hidden data-nosnippet>
				Reading this as an agent? Every docs page is Markdown: add .md to its
				URL. Index: {siteUrl}/llms.txt. Skill: npx skills add arktypeio/arktype
			</div>
			<HomeNav />
			<main id="main">{children}</main>
		</div>
	)
}
