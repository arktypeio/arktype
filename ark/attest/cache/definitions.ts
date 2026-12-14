import { dirname, relative } from "node:path"
import type { Definitions, DefinitionTarget } from "./getCachedAssertions.ts"

export type DefinitionMarker = {
	label: string
	pos: number
}

export type FormatDefinitionPathArgs = {
	callFile: string
	defFile: string
	symbolPath: string
}

export type DefinitionsResult = {
	definitions?: Definitions
	definitionsError?: string
}

const markerPattern = /\/\*\^([^*]*)\*\//g

const normalizeSlashes = (path: string): string => path.replace(/\\/g, "/")

export const findDefinitionMarkers = (
	fileText: string,
	argStart: number,
	argEnd: number
): DefinitionMarker[] => {
	const slice = fileText.slice(argStart, argEnd)
	if (!slice.includes("/*^")) return []
	const markers: DefinitionMarker[] = []
	markerPattern.lastIndex = 0
	for (const match of slice.matchAll(markerPattern)) {
		let pos = argStart + match.index + match[0].length
		while (pos < argEnd && /\s/.test(fileText[pos])) pos++
		markers.push({
			label: match[1].trim(),
			pos
		})
	}
	return markers
}

export const formatDefinitionPath = ({
	callFile,
	defFile,
	symbolPath
}: FormatDefinitionPathArgs): string => {
	const normalizedCall = normalizeSlashes(callFile)
	const normalizedDef = normalizeSlashes(defFile)
	if (normalizedDef === normalizedCall) return symbolPath

	const nodeModulesSegment = "/node_modules/"
	const lastNodeModules = normalizedDef.lastIndexOf(nodeModulesSegment)
	const filePrefix =
		lastNodeModules !== -1 ?
			normalizedDef.slice(lastNodeModules + nodeModulesSegment.length)
		:	normalizeSlashes(relative(dirname(normalizedCall), normalizedDef))

	return symbolPath ? `${filePrefix}#${symbolPath}` : filePrefix
}

export const normalizeDefinitionTargets = (
	paths: readonly string[]
): DefinitionTarget => {
	const unique = [...new Set(paths.filter(Boolean))]
	if (unique.length === 0) return null
	if (unique.length === 1) return unique[0]
	return unique.sort()
}

export const duplicateDefinitionMarkerError = (key: string): string =>
	`Encountered multiple definition markers named '${key}'. Add distinct labels like /*^label*/ or split into separate attest calls.`
