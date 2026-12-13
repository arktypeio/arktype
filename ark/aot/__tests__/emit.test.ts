import { attest, contextualize } from "@ark/attest"
import { fromHere } from "@ark/fs"
import {
	emitPrecompiled,
	writeEmittedVariantMessage,
	writeUnemittedMessage,
	writeVersionMismatchMessage
} from "@ark/aot/internal/emit.ts"
import { type } from "arktype"
import { arkUtilVersion, hashOf } from "arktype/util"
import { spawnSync } from "node:child_process"
import {
	existsSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync
} from "node:fs"
import { SourceMap, type SourceMapping } from "node:module"
import { join } from "node:path"
import { runCli, tempDir, tempPath, writeFixture } from "./utils.ts"

const emitted = fromHere("emitted")
const out = join(emitted, "out")
const tsc = fromHere(
	"..",
	"..",
	"..",
	"node_modules",
	"typescript",
	"bin",
	"tsc"
)

// as `tsc && ark emit` builds it, for a package of `type`
const build = (
	type: "module" | "commonjs",
	tsconfig: string,
	emittedTsconfig = tsconfig
) => {
	writeFileSync(join(emitted, "package.json"), JSON.stringify({ type }))
	// arktype resolves to its source here, which tsc would check and emit too
	spawnSync(process.execPath, [
		tsc,
		"-p",
		join(emitted, tsconfig),
		"--noCheck",
		"--noResolve"
	])
	const cli = runCli(emitted, "--emit", "--tsconfig", emittedTsconfig)
	const run = spawnSync(
		process.execPath,
		["--conditions", "ark-ts", join(out, "main.js")],
		{ encoding: "utf8" }
	)
	return { cli: cli.stdout + cli.stderr, run: run.stdout + run.stderr }
}

// the arktype entries each emitted module imports or requires
const arktypeImportsOf = () =>
	readdirSync(out)
		.filter(file => file.endsWith(".js"))
		.sort()
		.map(file => [
			file,
			[
				...new Set(
					[
						...readFileSync(join(out, file), "utf8").matchAll(
							/(?:from |import |require\()"(arktype[^"]*)"/g
						)
					].map(match => match[1])
				)
			]
		])

// the source line of the first emitted line holding `text`
const sourceLineOf = (text: string) => {
	const code = readFileSync(join(out, "main.js"), "utf8")
	const inline =
		/\/\/# sourceMappingURL=data:application\/json;base64,(.+)$/.exec(code)?.[1]
	const map = new SourceMap(
		JSON.parse(
			inline ?
				Buffer.from(inline, "base64").toString()
			:	readFileSync(join(out, "main.js.map"), "utf8")
		)
	)
	const line = code.split("\n").findIndex(line => line.includes(text))
	return (map.findEntry(line, 0) as SourceMapping).originalLine + 1
}

// the statements of an emitted module that throw where arktype/runtime lacks
// the version it was built for
const versionGuardsOf = (file: string) =>
	readFileSync(join(out, file), "utf8")
		.split("\n")
		.filter(line => /^if \(.*precompiledForArktype_/.test(line))
		.map(line =>
			line.replace(/precompiledForArktype_\w+/, "precompiledForArktype_*")
		)

contextualize(() => {
	afterEach(() => {
		rmSync(out, { recursive: true, force: true })
		rmSync(join(emitted, "package.json"), { force: true })
	})

	const attestBuilt = ({ cli, run }: ReturnType<typeof build>) => {
		attest(cli).equals("3 modules precompiled\n")
		attest(run).equals(
			'{"name":"Ada","age":36}\nage must be non-negative\nrole must be "admin"\n'
		)
		attest(arktypeImportsOf()).equals([
			["errors.js", ["arktype/runtime"]],
			["main.js", ["arktype/runtime"]],
			["print.js", []],
			["user.js", ["arktype/runtime"]]
		])
		attest(sourceLineOf("const Admin")).equals(5)
	}

	it("precompiles what tsc emits as ESM, leaving linking to check the runtime's version", () => {
		attestBuilt(build("module", "tsconfig.json"))
		attest(versionGuardsOf("user.js")).equals([])
	}).timeout(60000)

	it("precompiles what tsc emits as CommonJS, through references, guarding the runtime's version at load", () => {
		attestBuilt(
			build("commonjs", "tsconfig.inline.json", "tsconfig.solution.json")
		)
		attest(versionGuardsOf("user.js")).equals([
			"if (runtime_1.precompiledForArktype_* !== true)"
		])
	}).timeout(60000)

	it("fails CommonJS at load on an arktype/runtime of another version", () => {
		build("commonjs", "tsconfig.inline.json", "tsconfig.solution.json")
		const userPath = join(out, "user.js")
		const user = readFileSync(userPath, "utf8")
		// as a file built by another arktype looks beside this runtime
		writeFileSync(
			userPath,
			user.replace(/precompiledForArktype_\w+/g, "precompiledForArktype_0_0_0")
		)
		const run = spawnSync(
			process.execPath,
			["--conditions", "ark-ts", join(out, "main.js")],
			{ encoding: "utf8" }
		)
		attest(run.status).equals(1)
		attest(run.stderr.match(/^Error: .*$/m)?.[0]).equals(
			`Error: ${writeVersionMismatchMessage("precompiledForArktype_0_0_0")}`
		)
	}).timeout(60000)

	it("keys runtime: arktype precompiled units by arktype version, falling back to compiling when keys differ", () => {
		writeFileSync(
			join(emitted, "package.json"),
			JSON.stringify({ type: "module" })
		)
		spawnSync(process.execPath, [
			tsc,
			"-p",
			join(emitted, "tsconfig.json"),
			"--noCheck",
			"--noResolve"
		])
		const emittedResult = emitPrecompiled({
			cwd: emitted,
			tsconfig: "tsconfig.json",
			runtime: "arktype"
		})
		attest(emittedResult.errors).equals([])
		for (const [fileName, contents] of Object.entries(emittedResult.files))
			writeFileSync(fileName, contents)
		const userPath = join(out, "user.js")
		const user = readFileSync(userPath, "utf8")
		const keys = [...user.matchAll(/"([\da-z]{10,})":\s*\[\(/g)].map(
			match => match[1]
		)
		const stringHash = type("string").internal.hash
		const currentKey = hashOf(`${arkUtilVersion}\n${stringHash}\n0,\ntrue`)
		const otherVersionKey = hashOf(`0.0.0\n${stringHash}\n0,\ntrue`)
		attest(keys.includes(currentKey)).equals(true)
		attest(keys.includes(otherVersionKey)).equals(false)
		// tamper every registered unit's checker to always return true: under the
		// matching version keys the tampered unit binds, so age: -1 passes; under
		// keys from another version (rewritten), arktype misses the table and falls
		// back to compiling the real check, rejecting age: -1
		const tampered = user.replace(/data >= 0/g, "true")
		attest(tampered === user).equals(false)
		writeFileSync(userPath, tampered)
		const bound = spawnSync(
			process.execPath,
			["--conditions", "ark-ts", join(out, "main.js")],
			{ encoding: "utf8" }
		)
		attest(bound.status).equals(0)
		attest(bound.stdout).equals(
			'{"name":"Ada","age":36}\nrole must be "admin"\n'
		)
		const mismatched = keys.reduce(
			(code, key, i) =>
				code.replace(new RegExp(`"${key}"`, "g"), `"otherversionkey${i}"`),
			tampered
		)
		writeFileSync(userPath, mismatched)
		const fallback = spawnSync(
			process.execPath,
			["--conditions", "ark-ts", join(out, "main.js")],
			{ encoding: "utf8" }
		)
		attest(fallback.status).equals(0)
		attest(fallback.stdout).equals(
			'{"name":"Ada","age":36}\nage must be non-negative\nrole must be "admin"\n'
		)
	}).timeout(60000)

	it("writes nothing for a module it can't precompile", () => {
		const cli = runCli(
			emitted,
			"--emit",
			"--tsconfig",
			"tsconfig.rejected.json"
		)
		attest({ status: cli.status, stderr: cli.stderr }).snap({
			status: 1,
			stderr:
				'rejected/main.ts:5:20  `type` is used outside a precompiled site\n  Standalone builds do not ship arktype. Use it inside a precompiled definition, or build with runtime: "arktype".\n'
		})
		attest(existsSync(out)).equals(false)
	}).timeout(60000)

	it("leaves a dependency that opts in to Node, refusing a site reading its Type", () => {
		const dir = writeFixture(
			{
				"package.json": '{ "type": "module" }',
				"tsconfig.json": JSON.stringify({
					compilerOptions: {
						target: "ES2022",
						module: "NodeNext",
						skipLibCheck: true,
						rootDir: "src",
						outDir: "out"
					},
					include: ["src"]
				}),
				"node_modules/schemas/package.json": JSON.stringify({
					name: "schemas",
					type: "module",
					exports: "./index.js",
					ark: { aot: true }
				}),
				"node_modules/schemas/index.js":
					'import { type } from "arktype"\n\nexport const Length = type("string <= 50")\n',
				"src/main.ts":
					'import { type } from "arktype"\nimport { Length } from "schemas"\n\nconsole.log(type({ name: Length }))\n'
			},
			tempPath("emitDependency")
		)
		attest(emitPrecompiled({ cwd: dir }).errors).snap([
			"src/main.ts:4:13  type({ name: Length }) can't be precompiled yet\n  `Length` (src/main.ts:4:26) is not static, so the site holds it as a Standard Schema, which a standalone validator can't receive yet\n  `schemas` is a package ark emit leaves to Node, though it imports arktype\n  Bundle the program with arktype's plugin, which precompiles schemas with it where it opts in, or put // @ark-runtime on the line before this definition, so arktype defines it at runtime."
		])
	})

	it("refuses a runtime only a bundler can load", () => {
		attest(() => emitPrecompiled({ cwd: emitted, errors: "none" })).throws(
			writeEmittedVariantMessage("none")
		)
	})

	it("refuses errors set to be written for size, which it writes for speed unless set", () => {
		attest(() =>
			emitPrecompiled({ cwd: emitted, optimizeErrors: "size" })
		).throws(writeEmittedVariantMessage("lean"))
		const cli = runCli(emitted, "--emit", "--optimize-errors", "size")
		attest(cli.status).equals(1)
		attest(cli.stderr)
			.snap(`A build with optimizeErrors: "size" loads a copy of arktype/schema's runtime in place of the one arktype/runtime imports, which only a bundler or @ark/aot/node can do, so ark emit can't build with it. Leave optimizeErrors unset, or set it to "speed", to emit what optimize: "size" writes otherwise
`)
	}).timeout(60000)

	it("names the tsconfig to create where none is found", () => {
		const dir = tempDir()
		attest(() => emitPrecompiled({ cwd: dir })).throws(
			`No tsconfig.json is in ${dir} or a directory above it. Create ${join(dir, "tsconfig.json")}, as { "compilerOptions": { "rootDir": "src", "outDir": "dist" }, "include": ["src"] }, or name the one tsc builds with as --tsconfig, or as "tsconfig" in ark.json.`
		)
	})

	it("refuses a tsconfig that emits no JavaScript", () => {
		attest(() =>
			emitPrecompiled({ cwd: emitted, tsconfig: "tsconfig.noEmit.json" })
		).throws(writeUnemittedMessage(join(emitted, "tsconfig.noEmit.json")))
	})
})
