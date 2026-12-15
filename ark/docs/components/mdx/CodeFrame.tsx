import { cx } from "class-variance-authority"
import type { ComponentProps, ReactNode } from "react"
import { CopyButton } from "./CopyButton.tsx"
import { PlaygroundButton } from "./PlaygroundButton.tsx"

export type CodeFrameProps = {
	title?: string | undefined
	lang?: string | undefined
	className?: string | undefined
	children: ReactNode
}

const langLabels: Record<string, string> = {
	ts: "ts",
	tsx: "tsx",
	typescript: "ts",
	js: "js",
	jsx: "jsx",
	json: "json",
	bash: "sh",
	sh: "sh",
	shell: "sh",
	zsh: "sh",
	css: "css",
	html: "html",
	md: "md",
	mdx: "mdx",
	yaml: "yaml",
	toml: "toml",
	text: "text",
	txt: "text"
}

const formatLang = (lang?: string): string | undefined => {
	if (!lang) return undefined
	const lower = lang.toLowerCase()
	return langLabels[lower] ?? lower
}

/**
 * The frame around a code block, styled in Folio as a fine-press specimen
 * plate. Carries its caption (filename or engraved language mark) on the left
 * and its plate actions (Try in Playground + Copy) on the right.
 */
export const CodeFrame = ({
	title,
	lang,
	className,
	children
}: CodeFrameProps) => {
	const langLabel = formatLang(lang)
	const hasHead = Boolean(title || langLabel)
	return (
		<figure
			className={cx("cb", !title && langLabel && "cb-plate", className)}
			data-lang={lang}
		>
			{hasHead ?
				<div className="cb-head">
					{title ?
						<span className="cb-title">
							{title}
							{langLabel && !title.endsWith(`.${langLabel}`) && (
								<span className="cb-title-lang">{langLabel}</span>
							)}
						</span>
					:	<span className="cb-lang">{langLabel}</span>}
					<div className="cb-actions">
						<PlaygroundButton />
						<CopyButton />
					</div>
				</div>
			:	<CopyButton />}
			{children}
		</figure>
	)
}

export type PreProps = ComponentProps<"pre"> & {
	"data-title"?: string
	"data-lang"?: string
	/** the highlighted tokens as HTML, from lib/content/highlight.ts */
	tokens?: string
}

/** a highlighted `pre`: its tokens are HTML, not children */
export const TokensPre = ({ tokens, ...props }: PreProps) => (
	<pre {...props} dangerouslySetInnerHTML={{ __html: tokens ?? "" }} />
)

/**
 * MDX's `pre`, already highlighted by lib/content/highlight.ts. Only code
 * blocks get a frame; a `pre` written in MDX has no data-lang.
 */
export const Pre = ({
	"data-title": title,
	"data-lang": lang,
	...props
}: PreProps) =>
	lang ?
		<CodeFrame title={title} lang={lang}>
			<TokensPre data-lang={lang} {...props} />
		</CodeFrame>
	:	<pre {...props} />
