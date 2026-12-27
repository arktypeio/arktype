import { attest, contextualize } from "@ark/attest"
import {
	isRawBufferError,
	parseCode,
	SourceModule
} from "@ark/aot/internal/module.ts"
import { fromHere } from "@ark/fs"
import { buildSync } from "esbuild"
import { spawnSync } from "node:child_process"
import { rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { rawTransferSupported } from "oxc-parser"
import { tempPath } from "./utils.ts"

const importing = (count: number) =>
	Array.from(
		{ length: count },
		(_, i) => `import { unit${i} as $ark_unit${i} } from "~arktype/units"\n`
	).join("")

// what a tree holds but its parents, which point back up it
const shapeOf = (node: unknown) =>
	JSON.parse(JSON.stringify(node, (k, v) => (k === "parent" ? undefined : v)))

contextualize(() => {
	// oxc's raw transfer ends the process on such a module, so it's read as JSON:
	// were it not, this run would end here
	it("reads a module of more import declarations than raw transfer survives", () => {
		const count = 6000
		const { program, parseErrors, scopes } = new SourceModule(
			"/main.ts",
			`${importing(count)}export const first = $ark_unit0\n`,
			"main.ts"
		)
		attest(parseErrors.length).equals(0)
		attest(program.body.length).equals(count + 1)
		attest(Object.keys(scopes.root.bindings).length).equals(count + 1)
		attest(scopes.root.bindings.$ark_unit5999.kind).equals("import")
		// and as the tree raw transfer reads of a module it does survive
		const few = new SourceModule("/main.ts", importing(2), "main.ts")
		attest(shapeOf(program.body[1])).equals(shapeOf(few.program.body[1]))
	})
	it("reads a // @ark-runtime marker past the reason after it", () => {
		const module = new SourceModule(
			"/main.ts",
			`import { type } from "arktype"

// @ark-runtime its shape is loaded
export const Shaped = type({ a: "string" })
// @ark-runtimes
export const Other = type({ b: "string" })
`,
			"main.ts"
		)
		// a misspelled marker is no marker
		attest(module.islands.map(island => module.textOf(island))).equals([
			'export const Shaped = type({ a: "string" })'
		])
	})
	it("classifies raw transfer buffer allocation errors", () => {
		attest(
			isRawBufferError(new RangeError("Array buffer allocation failed"))
		).equals(true)
		attest(
			isRawBufferError(new Error("Failed to allocate raw transfer buffer"))
		).equals(true)
		attest(
			isRawBufferError(new Error("Failed to create raw transfer buffer"))
		).equals(true)
		attest(
			isRawBufferError(new Error("Failed to convert JavaScript value"))
		).equals(false)
		attest(isRawBufferError(new Error("Source text is too long"))).equals(false)
		attest(isRawBufferError("Failed to allocate raw transfer buffer")).equals(
			false
		)
		attest(isRawBufferError(null)).equals(false)
	})
	it("rethrows non-allocation errors from parseCode without disabling raw transfer", () => {
		attest(() =>
			parseCode("/bad.ts", "export const x = 1\n", { lang: 123 as never })
		).throws(/Failed to convert/)
		if (process.platform !== "win32" && rawTransferSupported()) {
			attest(() =>
				parseCode("/probe.ts", "export const x = 1\n", {
					get _probe() {
						throw new Error("boom")
					}
				} as never)
			).throws("boom")
			let hits = 0
			const ok = parseCode("/ok.ts", "export const x = 1\n", {
				lang: "ts",
				get _probe() {
					hits++
					return undefined
				}
			} as never)
			attest(ok.errors).equals([])
			attest(ok.program.body.length).equals(1)
			attest(hits).equals(1)
		}
	})
	it("parses on main thread and workers under a tight address-space limit", function () {
		if (process.platform !== "linux" || !rawTransferSupported()) this.skip()
		const dir = tempPath("rawTransferFallback")
		const moduleFile = join(dir, "module.mjs")
		const workerFile = join(dir, "worker.mjs")
		const runnerFile = join(dir, "runner.mjs")
		try {
			// bundle to plain ESM so Node's built-in type stripper does not
			// reserve its own multi-GiB WASM guard region under RLIMIT_AS
			buildSync({
				entryPoints: [fromHere("..", "module.ts")],
				bundle: true,
				format: "esm",
				platform: "node",
				packages: "external",
				outfile: moduleFile
			})
			writeFileSync(
				workerFile,
				`import { parentPort } from "node:worker_threads"
import { parseCode, SourceModule } from "./module.mjs"

const warnings = []
process.on("warning", w => warnings.push(\`\${w.code ?? w.name}: \${w.message}\`))

const first = new SourceModule("/worker.ts", "export const c = 3\\n", "worker.ts")
const second = parseCode("/worker2.ts", "export const d = 4\\n", { lang: "ts" })

parentPort.postMessage({
	firstOk: first.parseErrors.length === 0 && first.program.body.length === 1,
	secondOk: second.errors.length === 0 && second.program.body.length === 1,
	warnings
})
`
			)
			writeFileSync(
				runnerFile,
				`import { Worker } from "node:worker_threads"
import { parseCode, SourceModule } from "./module.mjs"

const warnings = []
process.on("warning", w => warnings.push(\`\${w.code ?? w.name}: \${w.message}\`))

const first = new SourceModule("/main.ts", "export const a = 1\\n", "main.ts")
const second = parseCode("/second.ts", "export const b = 2\\n", { lang: "ts" })

const worker = await new Promise((resolve, reject) => {
	const child = new Worker(new URL("./worker.mjs", import.meta.url))
	child.once("message", resolve)
	child.once("error", reject)
	child.once("exit", code => {
		if (code !== 0) reject(new Error(\`worker exited with \${code}\`))
	})
})

console.log(
	JSON.stringify({
		firstOk: first.parseErrors.length === 0 && first.program.body.length === 1,
		secondOk: second.errors.length === 0 && second.program.body.length === 1,
		warnings,
		worker
	})
)
`
			)
			const env = { ...process.env }
			delete env.NODE_OPTIONS
			const { status, signal, stdout, stderr } = spawnSync(
				"sh",
				[
					"-c",
					'if ! ulimit -v 6291456 2>/dev/null; then exit 77; fi; exec "$1" "$2"',
					"sh",
					process.execPath,
					runnerFile
				],
				{
					cwd: fromHere(),
					env,
					encoding: "utf8"
				}
			)
			if (status === 77) this.skip()
			attest({ status, signal, stderr }).equals({
				status: 0,
				signal: null,
				stderr: ""
			})
			attest(JSON.parse(stdout.trim())).equals({
				firstOk: true,
				secondOk: true,
				warnings: [],
				worker: {
					firstOk: true,
					secondOk: true,
					warnings: []
				}
			})
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})
})
