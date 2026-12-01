import { fuzz } from "./fuzz.ts"

// the algebra fuzz over more seeds and pairs than pnpm test runs:
// pnpm testAlgebra [seeds] [pairs] [firstSeed]
// every Type a process builds stays registered, so one process runs out of
// heap at about 65,000 pairs: more than that is more processes, each from its
// own first seed
const [seeds = 4, pairs = 3000, firstSeed = 1] = process.argv
	.slice(2)
	.map(Number)

for (let seed = firstSeed; seed < firstSeed + seeds; seed++) {
	const { invalid, failures } = fuzz(seed, pairs)
	console.log(
		`seed ${seed}: ${pairs} pairs, ${invalid} with a side that doesn't parse`
	)
	for (const [name, messages] of Object.entries(failures)) {
		for (const message of messages) console.log(`${name}: ${message}`)
		if (messages.length) process.exitCode = 1
	}
}
