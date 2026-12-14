import { attest, contextualize } from "@ark/attest"
import { precompile } from "@ark/aot/unplugin"
import { build, type Format } from "esbuild"
import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { tempPath, writeFixture } from "./utils.ts"

// a traversal writing its data is strict, which an ES module is as written
// and a bundle of another format isn't

const conditions = ["ark-ts", "production"]

const root = writeFixture(
	{
		"main.ts": `import { type } from "arktype"

// defaults, which a traversal writing its data adds
const Order = type({
	id: "string",
	status: "string = 'pending'",
	items: type({ sku: "string", qty: "number = 1" }).array()
})
console.log(JSON.stringify(Order({ id: "a", items: [{ sku: "x" }] })))
`
	},
	tempPath("strictMode")
)

const bundled = async (format: Format): Promise<string> => {
	const { outputFiles } = await build({
		entryPoints: [join(root, "main.ts")],
		bundle: true,
		write: false,
		format,
		platform: "node",
		conditions,
		logLevel: "silent",
		plugins: [precompile.esbuild({ cwd: root, conditions, preset: "smallest" })]
	})
	return outputFiles[0].text
}

// each function holding a directive of its own, a traversal by its kind
const strictFunctionsIn = (js: string) =>
	[...js.matchAll(/var (\w+) = [^\n]*\n\s*"use strict"/g)].map(([, name]) =>
		name.endsWith("Transform") ? "Transform" : name
	)

const run = (js: string, format: Format) =>
	spawnSync(
		process.execPath,
		[`--input-type=${format === "esm" ? "module" : "commonjs"}`],
		{ input: js, encoding: "utf8" }
	).stdout

contextualize(function (this: Mocha.Suite) {
	this.timeout(600_000)

	let esm: string
	let cjs: string

	before(async () => {
		esm = await bundled("esm")
		cjs = await bundled("cjs")
	})

	it("writes no directive into an ES module, where a CommonJS bundle's traversals have one", () => {
		// the runtime's own is in both, as it can't know the bundle's format
		attest(strictFunctionsIn(esm)).equals(["setOwnValue"])
		attest(strictFunctionsIn(cjs)).equals([
			"setOwnValue",
			"Transform",
			"Transform",
			"Transform"
		])
	})

	it("writes what it did in either format", () => {
		const expected = `{"id":"a","items":[{"sku":"x","qty":1}],"status":"pending"}\n`
		attest(run(esm, "esm")).equals(expected)
		attest(run(cjs, "cjs")).equals(expected)
	})
})
