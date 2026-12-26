import { throwError } from "./util.ts"
import { totalmem } from "node:os"
import { extname } from "node:path"
import { getHeapStatistics } from "node:v8"
import {
	MessageChannel,
	receiveMessageOnPort,
	Worker,
	workerData,
	type MessagePort,
	type ResourceLimits
} from "node:worker_threads"
import type {
	PrecompileAnswer,
	PrecompileRequest,
	PrecompilerWorkerData
} from "./driver.ts"
import { checkArktypeVersion } from "./version.ts"

export const isPrecompilerWorker = !!(
	workerData as PrecompilerWorkerData | null
)?.precompilerOptions

// a worker runs the driver, since a module a CommonJS config requires can't await it
const driverUrl = new URL(
	`./driver${extname(import.meta.url)}`,
	import.meta.url
)

// only the flags that resolve and read modules: a preload like the config
// module would run before the build configures arktype
const driverFlag =
	/^(?:--conditions|-C|--preserve-symlinks|--experimental-strip-types|--no-experimental-strip-types|--experimental-transform-types)(?:=|$)/
const driverFlagWithValue = /^(?:--conditions|-C)$/

const driverExecArgv = process.execArgv.filter(
	(arg, i, args) =>
		driverFlag.test(arg) || driverFlagWithValue.test(args[i - 1] ?? "")
)

// e.g. ["./setup.ts"] for NODE_OPTIONS="--import ./setup.ts"
const nodeOptionPreloads = (): string[] =>
	[
		...(process.env.NODE_OPTIONS ?? "").matchAll(
			/(?:^|\s)(?:--import|--require|-r)(?:=|\s+)(\S+)/g
		)
	].map(match => match[1])

export const writeStoppedMessage = (
	stopped: string,
	fails: "throws" | "exits"
): string => {
	const preloads = nodeOptionPreloads()
	return `@ark/aot's precompiler ${stopped} before it answered, as it does where a module the process preloads ${fails} in a worker thread${preloads.length ? `, like ${preloads.join(" or ")}, which NODE_OPTIONS loads` : ""}. Pass it to node as a flag instead, as \`node --import ${preloads[0] ?? "./setup.ts"}\`, which keeps it out of the precompiler's thread, or return from it early where \`isMainThread\` from node:worker_threads is false. To see its error and stack, run \`node -e 'new (require("node:worker_threads").Worker)(new URL("data:text/javascript,"))'\` with the same NODE_OPTIONS.`
}

// the heap limit --max-old-space-size sets for every isolate of the process,
// in MB, which overrides the precompiler's own
const oldSpaceFlagMb = (): number | undefined => {
	const flags = [...process.execArgv, process.env.NODE_OPTIONS ?? ""].join(" ")
	let last: number | undefined
	for (const [, mb] of flags.matchAll(
		/--max[-_]old[-_]space[-_]size(?:=|\s+)(\d+)/g
	))
		last = Number(mb)
	return last
}

// what the precompiler's thread may hold, in MB. A production build's scan
// holds each module of the program it reads, its tree and scopes about 50
// times its source, so V8's default of about 4 GB, sized for a page's
// scripts, is a few dozen MB of source. Its thread takes half the memory the
// process can use where that's more, which leaves the bundler the rest
export const precompilerHeapLimitMb = (): number => {
	const flagged = oldSpaceFlagMb()
	if (flagged !== undefined) return flagged
	const constrained = process.constrainedMemory?.() || Infinity
	const usable = Math.min(totalmem(), constrained)
	return Math.max(
		Math.floor(getHeapStatistics().heap_size_limit / 2 ** 20),
		Math.floor(usable / 2 / 2 ** 20)
	)
}

// Bun and Deno take no limit for a worker's heap
const resourceLimitsOf = (): ResourceLimits | undefined =>
	"bun" in process.versions || "deno" in process.versions ?
		undefined
	:	{ maxOldGenerationSizeMb: precompilerHeapLimitMb() }

export const writeOutOfMemoryMessage = (limitMb: number): string =>
	`@ark/aot's precompiler ran out of memory at its heap limit of ${limitMb} MB, as it holds each module it reads, about 50 times its source. Give it more with NODE_OPTIONS=--max-old-space-size=${limitMb * 2}.`

const outOfMemoryCode = "ERR_WORKER_OUT_OF_MEMORY"

// a failure of the precompiler's thread that outOfMemoryErrorOf wrote
export const isOutOfMemory = (e: unknown): e is OutOfMemoryError =>
	(e as Partial<OutOfMemoryError> | null)?.code === outOfMemoryCode &&
	typeof (e as OutOfMemoryError).limitMb === "number"

export interface OutOfMemoryError extends Error {
	code: typeof outOfMemoryCode
	limitMb: number
}

// Node's error says only that the thread's heap was full, and a bundler
// printing it as a build error, without its stack, prints nothing
const outOfMemoryErrorOf = (e: unknown, limitMb: number): unknown =>
	(e as { code?: unknown } | null)?.code === outOfMemoryCode ?
		Object.assign(new Error(writeOutOfMemoryMessage(limitMb)), {
			code: outOfMemoryCode,
			limitMb
		})
	:	e

const waiting = 0
const answered = 1
const stopped = 2

// a host blocked on an answer can't hear the driver's thread stop, so this thread wakes it
const watcher = `
const { lifeline, state } = require("node:worker_threads").workerData
lifeline.on("message", () => {})
lifeline.on("close", () => {
	Atomics.store(state, 0, ${stopped})
	Atomics.notify(state, 0)
})
`

interface SyncWorker {
	port: MessagePort
	state: Int32Array
}

// isolates arktype's modules and globals from the program's
export const createSyncPrecompiler = (
	data: Omit<PrecompilerWorkerData, "port" | "answered" | "lifeline">
): ((...request: PrecompileRequest) => unknown) => {
	checkArktypeVersion()
	let worker: SyncWorker | undefined
	const start = (): SyncWorker => {
		const { port1, port2 } = new MessageChannel()
		const lifeline = new MessageChannel()
		const state = new Int32Array(new SharedArrayBuffer(4))
		new Worker(driverUrl, {
			workerData: {
				...data,
				port: port2,
				answered: state,
				lifeline: lifeline.port2
			} satisfies PrecompilerWorkerData,
			transferList: [port2, lifeline.port2],
			execArgv: driverExecArgv,
			resourceLimits: resourceLimitsOf()
		})
			// its error arrives only once the host is unblocked, after the stop was thrown
			.on("error", error => process.emitWarning(error))
			.unref()
		new Worker(watcher, {
			eval: true,
			execArgv: [],
			workerData: { lifeline: lifeline.port1, state },
			transferList: [lifeline.port1]
		}).unref()
		return { port: port1, state }
	}
	return (...request) => {
		// a driver that stopped between requests is started again
		if (
			!worker ||
			Atomics.compareExchange(worker.state, 0, answered, waiting) === stopped
		) {
			worker?.port.close()
			// one that never started stored nothing
			if (request[0] === "close" || request[0] === "ended") {
				worker = undefined
				return
			}
			worker = start()
		}
		const { port, state } = worker
		port.postMessage(request)
		// a wake-up is only a hint: the driver stores its answer and notifies in
		// two steps, so a notify late from the previous request can wake this
		// wait before this request's answer. Wait until the state changes.
		while (Atomics.load(state, 0) === waiting) Atomics.wait(state, 0, waiting)
		const answer = receiveMessageOnPort(port)?.message as
			| PrecompileAnswer
			| undefined
		if (!answer || request[0] === "close") {
			port.close()
			worker = undefined
		}
		if (!answer) throwError(writeStoppedMessage("stopped", "throws"))
		if ("error" in answer) throw answer.error
		return answer.result
	}
}

// what a bundler resolves a specifier to, as an alias only its config names
export type BundlerResolve = (
	specifier: string,
	importer: string
) => Promise<string | undefined>

interface PendingRequest {
	index: number
	settle: (answer: PrecompileAnswer) => void
	resolve: BundlerResolve | undefined
}

// a question names its request and is numbered, as the thread drops an answer
// it stopped waiting for
const resolvingChannelOf = (
	pending: PendingRequest[]
):
	| { resolver: MessagePort; resolved: Int32Array; close: () => void }
	| undefined => {
	if ("bun" in process.versions) return
	const { port1, port2 } = new MessageChannel()
	const resolved = new Int32Array(new SharedArrayBuffer(4))
	port1.on(
		"message",
		async ([question, index, specifier, importer]: [
			number,
			number,
			string,
			string
		]) => {
			const resolve = pending.find(entry => entry.index === index)?.resolve
			// null where the request can't ask, so the driver can ask again
			const path =
				resolve ?
					await resolve(specifier, importer).catch(() => undefined)
				:	null
			port1.postMessage([question, path])
			// counts the answers, so one arriving as the thread waits wakes it
			Atomics.add(resolved, 0, 1)
			Atomics.notify(resolved, 0)
		}
	)
	port1.unref()
	return { resolver: port2, resolved, close: () => port1.close() }
}

interface AsyncWorker {
	worker: Worker
	pending: PendingRequest[]
	sent: number
}

export const createAsyncPrecompiler = (
	data: Omit<
		PrecompilerWorkerData,
		"port" | "answered" | "lifeline" | "resolver" | "resolved"
	>
): ((
	request: PrecompileRequest,
	resolve?: BundlerResolve
) => Promise<unknown>) => {
	checkArktypeVersion()
	let current: AsyncWorker | undefined
	return (request, resolve) => {
		if (!current) {
			// one that never started stored nothing
			if (request[0] === "close" || request[0] === "ended")
				return Promise.resolve()
			const pending: PendingRequest[] = []
			const channel = resolvingChannelOf(pending)
			let worker: Worker
			try {
				worker = new Worker(driverUrl, {
					workerData: {
						...data,
						...(channel && {
							resolver: channel.resolver,
							resolved: channel.resolved
						})
					} satisfies PrecompilerWorkerData,
					transferList: channel ? [channel.resolver] : [],
					execArgv: driverExecArgv,
					resourceLimits: resourceLimitsOf()
				})
			} catch (e) {
				channel?.close()
				throw e
			}
			const active: AsyncWorker = { worker, pending, sent: 0 }
			// it keeps the host's process alive only while a request is pending
			worker.on("message", (answer: PrecompileAnswer) => {
				pending.shift()!.settle(answer)
				if (!pending.length) worker.unref()
			})
			// a stopped worker fails what it was asked, and the next request restarts it
			let error: unknown
			worker.on(
				"error",
				e => (error = outOfMemoryErrorOf(e, precompilerHeapLimitMb()))
			)
			worker.on("exit", code => {
				channel?.close()
				if (current === active) current = undefined
				error ??= new Error(
					writeStoppedMessage(`exited with code ${code}`, "exits")
				)
				for (const { settle } of pending.splice(0)) settle({ error })
			})
			current = active
		}
		const active = current
		// detach before posting close so any request sent before exit starts a fresh worker
		if (request[0] === "close") current = undefined
		active.worker.ref()
		active.worker.postMessage(request)
		return new Promise((settled, failed) =>
			active.pending.push({
				index: active.sent++,
				settle: answer =>
					"error" in answer ? failed(answer.error) : settled(answer.result),
				resolve
			})
		)
	}
}
