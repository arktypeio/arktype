import {
	filePath,
	positionToString,
	readFile,
	readJson,
	shell,
	writeFile,
	writeJson,
	type SourcePosition
} from "@ark/fs"
import { throwInternalError } from "arktype/util"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { basename, dirname, isAbsolute, join } from "node:path"
import { defaultFormatCmd, getConfig } from "../config.ts"
import { getSnapCallArgs as getSnapCallArgsTs7 } from "../ts7/snapshots.ts"
import { getFileKey, isTs7 } from "../utils.ts"
import {
	TsServer,
	getAbsolutePosition,
	nearestCallExpressionChild
} from "./ts.ts"
import { getCallExpressionsByName } from "./utils.ts"

export type SnapshotArgs = {
	position: SourcePosition
	serializedValue: unknown
	snapFunctionName?: string
	baselinePath?: string[]
}

export const resolveSnapshotPath = (
	testFile: string,
	customPath: string | undefined
): string => {
	if (customPath && isAbsolute(customPath)) return customPath

	return join(dirname(testFile), customPath ?? "assert.snapshots.json")
}

const readSnapshotFile = (path: string): Record<string, unknown> =>
	existsSync(path) ? readJson(path) : {}

export const getSnapshotByName = (
	file: string,
	name: string,
	customPath: string | undefined
): unknown => {
	const snapshotPath = resolveSnapshotPath(file, customPath)
	return (readSnapshotFile(snapshotPath)[basename(file)] as any)?.[name]
}

/**
 * Writes the update and position to cacheDir, which will eventually be read and copied to the source
 * file by a cleanup process after all tests have completed.
 */
export const queueSnapshotUpdate = (args: SnapshotArgs): void => {
	const config = getConfig()
	const path = config.assertionCachePath
	if (existsSync(path)) {
		const existing = readJson(path)
		writeJson(path, {
			...existing,
			updates:
				Array.isArray(existing.updates) ? [...existing.updates, args] : [args]
		})
	} else writeJson(path, { updates: [args] })
}

export type QueuedUpdate = {
	position: SourcePosition
	snapCallArgs: SnapCallArgs
	snapFunctionName: string
	newArgText: string
	baselinePath: string[] | undefined
}

export type ExternalSnapshotArgs = SnapshotArgs & {
	name: string
	customPath: string | undefined
}

export type SnapCallArgs = {
	pos: number
	end: number
	firstArgText: string | undefined
}

const getSnapCallArgs = (
	position: SourcePosition,
	functionName: string
): SnapCallArgs => {
	if (isTs7) return getSnapCallArgsTs7(position, functionName)

	const file = TsServer.instance.getSourceFileOrThrow(position.file)
	const startNode = nearestCallExpressionChild(
		file,
		getAbsolutePosition(file, position)
	)
	if (!getCallExpressionsByName(startNode, [functionName], true).length) {
		throwInternalError(
			`Unable to locate expected inline ${functionName} call from assertion at ${positionToString(
				position
			)}.`
		)
	}
	return {
		pos: startNode.arguments.pos,
		end: startNode.arguments.end,
		firstArgText: startNode.arguments[0]?.getText()
	}
}

export const updateExternalSnapshot = ({
	serializedValue: value,
	position,
	name,
	customPath
}: ExternalSnapshotArgs): void => {
	const snapshotPath = resolveSnapshotPath(position.file, customPath)
	const snapshotData = readSnapshotFile(snapshotPath)
	const fileKey = basename(position.file)
	snapshotData[fileKey] = {
		...(snapshotData[fileKey] as object),
		[name]: value
	}
	writeJson(snapshotPath, snapshotData)
}

let snapshotsWillBeWritten = false
export const writeSnapshotUpdatesOnExit = (): void => {
	if (snapshotsWillBeWritten) return

	// before TS 7's API stops its server on exit
	process.prependListener("exit", writeCachedInlineSnapshotUpdates)
	snapshotsWillBeWritten = true
}

const writeCachedInlineSnapshotUpdates = () => {
	const config = getConfig()

	let snapshotData: SnapshotArgs[] | undefined

	if (!existsSync(config.assertionCachePath)) return

	try {
		snapshotData = readJson(config.assertionCachePath).updates as never
	} catch {
		// If we can't read the snapshot, log an error and move onto the next update
		console.error(
			`Unable to read snapshot data from expected location ${config.assertionCachePath}.`
		)
	}
	if (snapshotData) {
		try {
			writeUpdates(
				snapshotData.map(snapshot => snapshotArgsToQueuedUpdate(snapshot))
			)
		} catch (error) {
			// If writeInlineSnapshotToFile throws an error, log it and move on to the next update
			console.error(String(error))
		}
	}
}

const snapshotArgsToQueuedUpdate = ({
	position,
	serializedValue,
	snapFunctionName = "snap",
	baselinePath
}: SnapshotArgs): QueuedUpdate => {
	const snapCallArgs = getSnapCallArgs(position, snapFunctionName)
	let newArgText =
		typeof serializedValue === "string" && serializedValue.includes("\n") ?
			"`" +
			serializedValue
				.replace(/\\/g, "\\\\")
				.replace(/`/g, "\\`")
				.replace(/\${/g, "\\${") +
			"`"
		:	JSON.stringify(serializedValue)

	newArgText = newArgText
		.replace(/"\$ark.bigint-(-?\d+)"/g, "$1n")
		.replace(/"\$ark.undefined"/g, "undefined")

	return {
		position,
		snapCallArgs,
		snapFunctionName,
		newArgText,
		baselinePath
	}
}

// Waiting until process exit to write snapshots avoids invalidating existing source positions
export const writeUpdates = (queuedUpdates: QueuedUpdate[]): void => {
	if (!queuedUpdates.length) return

	const updatesByFile: Record<string, QueuedUpdate[]> = {}
	for (const update of queuedUpdates) {
		updatesByFile[update.position.file] ??= []
		updatesByFile[update.position.file].push(update)
	}
	for (const k in updatesByFile) {
		writeFileUpdates(
			k,
			updatesByFile[k].sort((l, r) =>
				l.position.line > r.position.line ? 1
				: r.position.line > l.position.line ? -1
				: l.position.char - r.position.char
			)
		)
	}
	runFormatterIfAvailable(queuedUpdates)
}

// resolve prettier's JS CLI directly so formatting avoids npm exec .cmd shims on Windows
const resolvePrettierBin = (): string | undefined => {
	for (const from of [join(process.cwd(), "package.json"), import.meta.url]) {
		try {
			const pkgPath = createRequire(from).resolve("prettier/package.json")
			const pkg = readJson(pkgPath) as { bin?: string | Record<string, string> }
			const relBin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.prettier
			if (!relBin) continue
			const binPath = join(dirname(pkgPath), relBin)
			if (existsSync(binPath)) return binPath
		} catch {
			// try next resolution root
		}
	}
	return undefined
}

const runFormatterIfAvailable = (queuedUpdates: QueuedUpdate[]) => {
	const { formatCmd: formatter, shouldFormat } = getConfig()
	if (!shouldFormat) return

	try {
		const updatedPaths = [
			...new Set(queuedUpdates.map(update => filePath(update.position.file)))
		]
		if (formatter === defaultFormatCmd) {
			const prettierBin = resolvePrettierBin()
			if (prettierBin) {
				execFileSync(
					process.execPath,
					[prettierBin, "--write", ...updatedPaths],
					{ stdio: "inherit" }
				)
				return
			}
		}
		shell(`${formatter} ${updatedPaths.map(p => JSON.stringify(p)).join(" ")}`)
	} catch {
		// If formatter is unavailable or skipped, do nothing.
	}
}

const writeFileUpdates = (path: string, updates: QueuedUpdate[]) => {
	let fileText = readFile(path)
	let offSet = 0
	for (const update of updates) {
		const { pos, end } = update.snapCallArgs
		fileText =
			fileText.slice(0, pos + offSet) +
			update.newArgText +
			fileText.slice(end + offSet)
		offSet += update.newArgText.length - (end - pos)
		summarizeSnapUpdate(update)
	}
	writeFile(path, fileText)
}

const summarizeSnapUpdate = (update: QueuedUpdate) => {
	const previousValue = update.snapCallArgs.firstArgText
	let updateSummary = `${previousValue ? "🆙  Updated" : "📸  Established"} `
	updateSummary +=
		update.baselinePath ?
			`baseline '${update.baselinePath.join("/")}' `
		:	`snap at ${getFileKey(update.position.file)}:${update.position.line} `
	updateSummary +=
		previousValue ?
			`from ${previousValue} to `
		:	`${update.baselinePath ? "at" : "as"} `

	updateSummary += update.newArgText
	console.log(updateSummary)
}
