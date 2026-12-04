export { cleanup, setup, teardown, writeAssertionData } from "./fixtures.ts"
// ensure fixtures are exported before config so additional settings can load
export { caller, type CallerOfOptions } from "@ark/fs"
export { attest, type AttestFn } from "./assert/attest.ts"
export { bench, type Bench, type BenchFn } from "./bench/bench.ts"
export {
	getBenchAssertionAtPosition,
	getTypeAssertionAtPosition,
	type ArgAssertionData,
	type Completions,
	type Definitions,
	type DefinitionTarget,
	type LinePositionRange,
	type TypeAssertionData,
	type TypeRelationship
} from "./cache/getCachedAssertions.ts"
export {
	getDefaultAttestConfig,
	type AttestConfig,
	type Checker
} from "./config.ts"
export { getChecker } from "./checker.ts"
export { contextualize } from "./utils.ts"
