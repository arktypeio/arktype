"use client"

import { unset } from "@ark/util"
import Editor, { loader, useMonaco } from "@monaco-editor/react"
import { type } from "arktype"
import type * as Monaco from "monaco-editor"
import { loadWASM } from "onigasm"
import { withBase } from "../../lib/basePath.ts"
import React, {
	useCallback,
	useEffect,
	useRef,
	useState,
	type RefObject
} from "react"
import { useTheme } from "../shell/ThemeToggle.tsx"
import { setupCompletionProvider } from "./completions.ts"
import { setupErrorLens } from "./errorLens.ts"
import { executeCode, type ExecutionResult } from "./execute.ts"
import { formatEditor } from "./format.ts"
import { editorThemes, setupTextmateGrammar } from "./highlights.ts"
import { setupHoverProvider } from "./hovers.ts"
import { ParseResult } from "./ParseResult.tsx"
import { RestoreDefault } from "./RestoreDefault.tsx"
import { ShareLink } from "./ShareLink.tsx"
import { TraverseResult } from "./TraverseResult.tsx"
import { getInitializedTypeScriptService } from "./tsserver.ts"
import {
	decodePlaygroundCode,
	defaultPlaygroundCode,
	editorFileUri,
	updatePlaygroundUrl
} from "./utils.ts"

// @monaco-editor/react loads Monaco from jsdelivr, by default at a version its
// loader pins; ask for the one whose types these files are checked against
// (next.config.ts reads it from the monaco-editor package). From Monaco 0.56,
// that takes @monaco-editor/loader 1.7, the first to read its AMD module
// as it's now shaped.
loader.config({
	paths: {
		vs: `https://cdn.jsdelivr.net/npm/monaco-editor@${process.env.MONACO_VERSION}/min/vs`
	}
})

let monacoInitialized = false
let tsLanguageServiceInstance: Monaco.typescript.TypeScriptWorker | null = null

const onigasmLoaded =
	globalThis.window &&
	loadWASM(withBase("/onigasm.wasm")).catch(e => {
		if (!String(e).includes("subsequent calls are not allowed")) throw e
	})

const setupMonaco = async (
	monaco: typeof Monaco,
	initialValue: string
): Promise<Monaco.typescript.TypeScriptWorker> => {
	if (!monacoInitialized) {
		await onigasmLoaded
		for (const [name, theme] of Object.entries(editorThemes))
			monaco.editor.defineTheme(name, theme)
		if (!tsLanguageServiceInstance) {
			const ts = await getInitializedTypeScriptService(
				monaco,
				editorFileUri,
				initialValue
			)
			setupHoverProvider(monaco, ts)
			setupCompletionProvider(monaco, ts)
			await setupTextmateGrammar(monaco)
			tsLanguageServiceInstance = ts
			monacoInitialized = true
		}
	}
	return tsLanguageServiceInstance!
}

const stripTypes = async (
	monaco: typeof Monaco
): Promise<string | undefined> => {
	try {
		// a worker client syncs the model as it's created, so a kept one would
		// emit the code as it was then
		const worker = await (
			await monaco.typescript.getTypeScriptWorker()
		)(monaco.Uri.parse(editorFileUri))
		const emitOutput = await worker.getEmitOutput(editorFileUri)
		if (emitOutput.outputFiles.length) return emitOutput.outputFiles[0].text
	} catch (e) {
		console.error("Error transforming .ts to .js:", e)
	}
}

type LoadingState = "unloaded" | "loading" | "loaded"

// below 900px the results stack under the editor
const resultsGrid =
	"grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,3fr)_minmax(0,2fr)] min-[900px]:grid-cols-[minmax(0,1fr)_min(600px,45%)] min-[900px]:grid-rows-1"

export interface PlaygroundProps {
	initialValue?: string
	style?: React.CSSProperties
	className?: string
	withResults?: boolean
}

export const Playground = ({
	initialValue,
	style,
	className,
	withResults
}: PlaygroundProps) => {
	let value: string

	if (initialValue) value = initialValue
	else if (globalThis.window?.location.search) {
		// decode initial contents from URL
		const params = new URLSearchParams(window.location.search)
		const encodedCode = params.get("code")
		if (encodedCode) value = decodePlaygroundCode(encodedCode)
	}

	value ??= defaultPlaygroundCode

	const [loadingState, setLoaded] = useState<LoadingState>(
		monacoInitialized ? "loaded" : "unloaded"
	)
	const [validationResult, setValidationResult] = useState<ExecutionResult>({
		parsed: type.unknown,
		traversed: unset
	})

	const monaco = useMonaco()
	const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
	const [currentCode, setCurrentCode] = useState<string>(value)

	// ts + monaco initialization
	useEffect(() => {
		if (monaco && monacoInitialized && tsLanguageServiceInstance) {
			setLoaded("loaded")
			return
		}
		if (monaco && loadingState !== "loaded") {
			if (loadingState === "unloaded") setLoaded("loading")
			else {
				setupMonaco(monaco, value)
					.then(() => setLoaded("loaded"))
					.catch(err => {
						console.error("Failed to setup Monaco:", err)
						setLoaded("unloaded")
					})
			}
		}
	}, [monaco, loadingState, initialValue])

	const validateNow = useCallback(
		async (code: string) => {
			if (!tsLanguageServiceInstance || !monaco) return

			setCurrentCode(code)
			const stripped = await stripTypes(monaco)

			if (!stripped) return

			setValidationResult({ ...executeCode(stripped), source: code })
		},
		[tsLanguageServiceInstance, monaco]
	)

	const shareCode = useCallback(() => {
		if (editorRef.current) {
			const code = editorRef.current.getValue()
			const url = updatePlaygroundUrl(code)
			return url
		}
		return ""
	}, [editorRef])

	// handle external changes to initialValue (e.g., URL change)
	useEffect(() => {
		if (editorRef.current) {
			const currentEditorValue = editorRef.current.getValue()
			if (value !== currentEditorValue) editorRef.current.setValue(value)
		}
		setCurrentCode(value)
		validateNow(value)
	}, [initialValue, validateNow])

	const restoreDefault = () => {
		editorRef.current?.setValue(defaultPlaygroundCode)
		updatePlaygroundUrl(defaultPlaygroundCode)
		validateNow(defaultPlaygroundCode)
	}

	return (
		<div
			className={`grid h-full w-full items-stretch gap-4 ${withResults ? resultsGrid : ""} ${className ?? ""}`}
			style={style}
		>
			{loadingState === "loaded" && monaco ?
				<>
					<PlaygroundEditor
						defaultValue={currentCode}
						validateNow={validateNow}
						editorRef={editorRef}
						restoreDefault={restoreDefault}
						shareCode={shareCode}
						withResults={withResults}
					/>
					{withResults && (
						<PlaygroundResults
							{...validationResult}
							restoreDefault={restoreDefault}
						/>
					)}
				</>
			:	<PlaygroundLoader />}
		</div>
	)
}

type PlaygroundEditorProps = {
	defaultValue: string
	editorRef: RefObject<Monaco.editor.IStandaloneCodeEditor | null>
	validateNow: (code: string) => void
	restoreDefault: () => void
	shareCode: () => string
	withResults: boolean | undefined
}

const PlaygroundEditor = React.memo(
	({
		defaultValue,
		editorRef,
		validateNow,
		restoreDefault,
		shareCode,
		withResults
	}: PlaygroundEditorProps) => {
		const theme = useTheme()
		const handleChange = useCallback(
			(code: string | undefined) => {
				if (code !== undefined) validateNow(code)
			},
			[validateNow]
		)

		const handleMount = useCallback(
			(
				editor: Monaco.editor.IStandaloneCodeEditor,
				monacoInstance: typeof Monaco
			) => {
				editorRef.current = editor
				if (tsLanguageServiceInstance)
					setupErrorLens(monacoInstance, editor, tsLanguageServiceInstance)

				// on-save (ctrl+s) formatting + validation, update URL
				editor.onKeyDown(e => {
					const monaco = (window as any).monaco
					if (!monaco) return
					if (e.keyCode === monaco.KeyCode.KeyS && (e.ctrlKey || e.metaKey)) {
						e.preventDefault()
						formatEditor(editor).then(formattedCode => {
							const codeToSave = formattedCode ?? editor.getValue()
							if (formattedCode) editor.setValue(formattedCode)
							validateNow(codeToSave)
							shareCode()
						})
					}
				})
			},
			[editorRef, shareCode, validateNow]
		)

		return (
			// add z-index to ensure hovers are displayed above navbar
			<div className="pg-editor-wrap">
				{withResults && (
					<div className="pg-panel-head pg-editor-head">
						<span className="pg-editor-file">main.ts</span>
						<div className="pg-editor-actions">
							<RestoreDefault variant="icon" onClick={restoreDefault} />
							<ShareLink onShare={shareCode} />
						</div>
					</div>
				)}
				<div className="pg-editor-body">
					<Editor
						width="100%"
						defaultLanguage="typescript"
						defaultValue={defaultValue}
						path={editorFileUri}
						theme={theme === "light" ? "arklight" : "arkdark"}
						options={{
							minimap: { enabled: false },
							scrollBeyondLastLine: false,
							overviewRulerBorder: false,
							hideCursorInOverviewRuler: true,
							quickSuggestions: { strings: "on" },
							quickSuggestionsDelay: 0,
							smoothScrolling: true,
							automaticLayout: true,
							cursorBlinking: "smooth",
							cursorSmoothCaretAnimation: "on",
							// next/font hashes the family name, so read it from the page
							fontFamily: `${getComputedStyle(document.documentElement).getPropertyValue("--font-cascadia")}, monospace`,
							padding: {
								top: 16
							}
						}}
						onMount={handleMount}
						onChange={handleChange}
					/>
				</div>
			</div>
		)
	}
)

interface PlaygroundResultsProps extends ExecutionResult {
	restoreDefault: () => void
}

const PlaygroundLoader = () => (
	<div className="pg-loading">
		<div className="pg-spinner" aria-hidden="true" />
		<p>Loading playground...</p>
	</div>
)

const PlaygroundResults = (result: PlaygroundResultsProps) => (
	<div className="flex flex-col h-full gap-4">
		<div className="flex-[2] min-h-0">
			<ParseResult {...result} source={result.source ?? ""} />
		</div>
		<div className="flex-[1] min-h-0">
			<TraverseResult {...result} />
		</div>
	</div>
)
