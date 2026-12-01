import { fromHere } from "@ark/fs"
import { execFile } from "node:child_process"
import { mkdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// seeded Types called on seeded data in a process for each way of checking
// it, which must agree on what each call gives:
// pnpm testTraversal [seeds] [types] [firstSeed] [jobs]
const [seeds = 2, types = 500, firstSeed = 1, jobs = 6] = process.argv
	.slice(2)
	.map(Number)

// each group's runs must give the same result for every Type and datum. A
// Type checks its first data before it compiles, so the runs of a group
// that compile start each Type on a different datum
const groups: string[][] = [
	["jit:0", "jit:1", "jit:2", "jitless:0"],
	["jit+eopt:0", "jitless+eopt:1"],
	["jit+delete:0", "jitless+delete:1"],
	["jit+inplace:0", "jitless+inplace:1"],
	["jit+nan:0", "jitless+nan:1"]
]

const dir = join(tmpdir(), "arktypeTraversalFuzz")
const runPath = fromHere("run.ts")

interface Ran {
	unparsed: number
	checked: number
	problems: string[]
	lines: string[]
}

const run = (seed: number, name: string, only?: string): Promise<string> =>
	new Promise((resolve, reject) => {
		const [mode, first] = name.split(":")
		execFile(
			process.execPath,
			[
				"--conditions",
				"ark-ts",
				runPath,
				`${seed}`,
				`${types}`,
				mode,
				first,
				join(dir, `${seed}-${name}`),
				...(only ? [only] : [])
			],
			{ maxBuffer: 2 ** 28 },
			(error, stdout, stderr) =>
				error ?
					reject(new Error(`${name} of seed ${seed}: ${stderr}`))
				:	resolve(stdout)
		)
	})

const ranOf = async (seed: number, name: string): Promise<Ran> => {
	const { unparsed, checked, problems } = JSON.parse(await run(seed, name))
	const lines = readFileSync(join(dir, `${seed}-${name}`), "utf8").split("\n")
	return { unparsed, checked, problems, lines }
}

const maxShown = 10

for (let seed = firstSeed; seed < firstSeed + seeds; seed++) {
	mkdirSync(dir, { recursive: true })
	const names = groups.flat()
	const ran: Record<string, Ran> = {}
	const queue = [...names]
	await Promise.all(
		Array.from({ length: jobs }, async () => {
			for (let name = queue.shift(); name; name = queue.shift())
				ran[name] = await ranOf(seed, name)
		})
	)
	const failures: string[] = []
	let comparisons = 0
	for (const name of names) {
		comparisons += ran[name].checked
		for (const problem of ran[name].problems)
			failures.push(`${name} of seed ${seed}, ${problem}`)
	}
	for (const [base, ...others] of groups) {
		for (const other of others) {
			comparisons += ran[base].lines.length
			// a Type is told apart once
			const differing = new Set<string>()
			for (let i = 0; i < ran[base].lines.length; i++) {
				if (ran[base].lines[i] === ran[other].lines[i]) continue
				const [ti, ii, result] = ran[base].lines[i].split("\t")
				if (differing.has(ti)) continue
				differing.add(ti)
				const told = ran[other].lines[i]?.split("\t")
				// a line of two fields is a Type's expression or why it didn't parse
				const at = result === undefined ? `${ti}:0` : `${ti}:${ii}`
				failures.push(
					`seed ${seed} Type ${ti}${result === undefined ? "" : ` datum ${ii}`} differs:\n\t${base}: ${result ?? ii}\n\t${other}: ${told?.[2] ?? told?.[1]}\n${(await run(seed, base, at)).trimEnd()}`
				)
			}
		}
	}
	rmSync(dir, { recursive: true, force: true })
	const { unparsed } = ran[names[0]]
	console.log(
		`seed ${seed}: ${types} Types (${unparsed} that don't parse) in ${names.length} processes, ${comparisons} comparisons, ${failures.length} differing`
	)
	for (const failure of failures.slice(0, maxShown)) console.log(failure)
	if (failures.length > maxShown)
		console.log(`...and ${failures.length - maxShown} more`)
	if (failures.length) process.exitCode = 1
}
