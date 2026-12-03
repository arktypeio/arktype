# @ark/attest

NOTE: This changelog is incomplete, but will include notable attest-specific changes (many updates consist almost entirely of bumped `arktype` versions for assertions).

## 0.59.3

- Added `.definitions` / `.type.definitions` assertions for testing Go-to-Definition on direct expressions, object literals, and inline `/*^*/` / `/*^label*/` markers across `tsc`, `tsgo`, and `tsrs`.

## 0.59.0

- Fixed CLI `trace` and assertion edge cases (including Windows path handling, non-TTY stdout guards in `ProgressDisplay`, and empty/prose JSDoc strings in `formatTypeString`) and exported `AttestFn` / `Bench` / `BenchFn` types (#1777, #1782).

Runtime benches now run in a loop compiled for each bench, after a warmup of 500ms (or `until.ms` if shorter), with as many calls per sample as fit in about 0.2ms. Their times don't compare with earlier versions', so re-record stored runtime baselines.

- Return the result a bench computes, so V8 can't drop its work as unused. attest warns when a bench returns `undefined`.
- `until.count` and `until.ms` bound the samples taken after the warmup. They counted sets of 1000 calls and time from the bench's start.
- A bench that returns a Promise is awaited whether or not it is an `async` function.
- Sample times are sorted numerically. They were sorted as strings, which misordered times like 9.5 and 10.2 and skewed `.median`.
- Instantiation counts include evaluating the type a bench (or a test with `attest.instantiations`) returns as fully as displaying it would. TypeScript defers members of types like mapped types until something reads them, so a result that was never used went partly uncounted. Benches whose results were already fully evaluated measure the same; re-record the rest.
- `benchErrorOnThresholdExceeded: "types"` fails a `.types()` bench that exceeds its baseline, and `"runtime"` no longer does. Only `attest.instantiations` counted as a type bench, so `.types()` regressions were reported without failing.
- An option set with its own `ATTEST_` environment variable overrides the config `setup()` passes to child processes on every platform. On Windows, which sorts the environment, the inherited config overwrote it.
- A failing `.equals` or `.is` prints values that aren't plain data, like a Type or an object holding one, with `printable`. Types and schema nodes print as their expressions, and other class instances inside a plain object or array print as their constructor's name. node:assert's diff walked their entire graphs and could run out of memory instead of failing ([#1287](https://github.com/arktypeio/arktype/issues/1287)). Plain data, including Maps, Sets, Dates and RegExps of it, keeps node:assert's diff.
- `.snap.toFile` creates its snapshot file if it doesn't exist. It threw ENOENT unless the file was already there.
- `.completions()` under TypeScript 7 includes completions of strings containing punctuation, like a JSON Schema `$ref` path. TypeScript 7 gives each a filter text of only its last word, which didn't match the prefix, so they were dropped and `.completions()` returned `{}`.
- `getChecker()` returns the checker attest analyzes with, so a test can branch on output that differs between them.
- `attest trace` and `attest stats` check projects with `composite: true`. They passed tsc `--incremental false`, which such a project rejects (TS6379), so since TypeScript 5.6 they skipped type checking and reported 0 instantiations ([#1306](https://github.com/arktypeio/arktype/issues/1306)).
- `@arktype/attest`, which published the same package, is no longer published. Install `@ark/attest`.
- `arktype` is a peer dependency at the version released with `@ark/attest`, where it was a dependency, so install the two together.

## 0.58.0

### Support tsrs

Attest now supports [tsrs](https://github.com/oxc-project/tsrs), a Rust port of TypeScript 7 that serves the same API as tsgo. Install it alongside `@ark/attest` and TypeScript 7, and attest uses it automatically on the platforms tsrs ships a binary for.

### Add `checker`

`checker` selects the type checker attest analyzes with: `"tsjs"` (TypeScript's JS API, for TypeScript 6 and earlier), `"tsgo"` (TypeScript 7's native compiler) or `"tsrs"`. By default, attest uses tsrs if it's installed alongside TypeScript 7, otherwise the checker matching your TypeScript version. Setting a checker that doesn't match the installed TypeScript throws.

```sh
mocha --checker tsgo
```

Instantiation counts recorded with tsgo may differ slightly under tsrs, so set `checker: "tsgo"` to keep using tsgo with existing baselines.

## 0.57.1

### Support TypeScript 7.1 beta

TypeScript 7.1 moved its native API from `typescript/unstable/*` to `typescript/*`, starting with `7.1.0-dev.20261009.1`. Attest now imports the new paths, so it works with `typescript@7.1.0-beta` and later rather than failing with `Package subpath './unstable/ast' is not defined by "exports"`. 7.1 nightlies from before `20261009` are no longer supported.

### Add `onlyNamedTestFiles`

With `onlyNamedTestFiles`, attest only analyzes the `*.test.*` files named on the command line rather than every file in your project, so type checking a single file takes seconds instead of minutes. Pair it with a runner invocation that only runs those files, like mocha's `--no-package`. Otherwise, the tests from files that weren't analyzed fail with "Found no assertion data".

```sh
mocha --onlyNamedTestFiles --no-package ./src/__tests__/user.test.ts
```

## 0.57.0

### Breaking changes

- Removed the `tsVersions` config option. Attest now analyzes your project with whichever `typescript` it resolves (normally your own install, since it's a peer dependency) and writes a single `.attest/assertions.json`. To test multiple versions, run your suite once per version, e.g. via a CI matrix.
- Removed `getPrimaryTsVersionUnderTest`. Read `ts.version` from your own `typescript` import instead.
- Renamed `getTypeAssertionsAtPosition` to `getTypeAssertionAtPosition` and `getBenchAssertionsAtPosition` to `getBenchAssertionAtPosition`, which return a single assertion rather than one per TypeScript version.

### TypeScript 7 support

TypeScript 7.1+ is supported through its native API, selected automatically when it's the installed version. TypeScript 7.0.x throws an error asking you to upgrade. Type assertions, completions, JSDoc, snapshots, benches and the CLI work as before, with these differences:

- Instantiation counts are measured by running `tsc` per bench and can be lower than with TypeScript 5/6, so bench baselines should be re-recorded after switching.
- Type strings, union ordering and error elaboration can differ, so snapshots may need updating.
- Benches write temporary copies beside their source files while measuring, so they need a writable source directory.

https://github.com/arktypeio/arktype/pull/1680

## 0.51.0

Fix some tsconfig path resolution (thanks @LukeAbby🎉)

https://github.com/arktypeio/arktype/pull/1522

## 0.47.0

Add a `failOnMissingSnapshots` config option. Defaults to `true` if `CI` is set in your environment, `false` otherwise.

## 0.46.0

Fix an issue causing some bench files to not be parsed correctly, leading to errors and 0 instantiation counts.

## 0.44.3

Decouple attest trace/stats from pnpm

## 0.44.0

Support assertions for JSDoc contents associated with an `attest`ed value

```ts
const T = type({
	/** FOO */
	foo: "string"
})

const out = T.assert({ foo: "foo" })

// match or snapshot expected jsdoc associated with the value passed to attest
attest(out.foo).jsdoc.snap("FOO")
```

## 0.41.0

### Bail early for obviously incorrect `equals` comparisons

This is the short-term solution to #1287, where some comparisons with Node's `deepStrictEqual` and object with recursive properties like Type resulted in OOM crashes.

We will eventually add new string-diffing logic, but for now we just make some shallow comparisons between constructors and types to avoid common problematic comparisons, e.g. between Type instances:

```ts
// previously resulted in OOM exception, now shallowly fails with simple error
attest(type.string).equals(type.boolean)
```

## 0.11.0

- Fix a bug causing certain serialized types with backticks and template literals to be incorrectly formatted on inline snapshot

- Add a `typeToStringFormat` option for configuring how prettier stringifies types. Also added more documentation for other pre-existing options.

- Allow regex/partial match for `toString` assertions:

```ts
// ok
attest({ ark: "type" }).type.toString(/^{.*}$/)

// AssertionError: Actual string 'string[]' did not match regex '^{.*}$'
attest(["ark", "type"]).type.toString(/^{.*}$/)
```

- Allow assertions on arbitrary `arktype` Type instance using `satisfies`:

```ts
// ok
attest({ ark: "type" }).type.toString.satisfies(/^{.*}$/)

// AssertionError: ark must be a number (was string)
attest({ ark: "type" }).satisfies({ ark: "number" })
```

## 0.10.0

Format serialized types using `prettier`.

This makes long serialized types much more readable:

```ts
// old
attest({
	ark: "type",
	type: "script",
	vali: "dator",
	opti: "mized",
	from: "editor",
	to: "runtime"
}).type.toString.snap(
	`{ 	ark: string; type: string; vali: string; opti: string; from: string; to: string; }`
)

// new
attest({
	ark: "type",
	type: "script",
	vali: "dator",
	opti: "mized",
	from: "editor",
	to: "runtime"
}).type.toString.snap(`{
	ark: string
	type: string
	vali: string
	opti: string
	from: string
	to: string
}`)
```

Be aware, this is likely means you will need to regenerate existing type snaps to avoid failing due to formatting inconsistencies.

You should be able to update all your snapshots by running your tests with the `--updateSnapshots` flag or setting `ATTEST_updateSnapshots=1` in your environment.

If you have any non-snap `type.toString` assertions, you will need to update them manually. You may want to convert them temporarily to snaps so you can easily see the correct value.

## 0.9.4

Improve benchmark source extraction, add notes on baseline expressions

## 0.9.2

Fix a bug preventing consecutive benchmark runs from populating snapshots inline

## 0.8.2

### Patch Changes

- [#1028](https://github.com/arktypeio/arktype/pull/1028) [`5fe79c6`](https://github.com/arktypeio/arktype/commit/5fe79c6c8db94f20c997c7a8960edb9d69468b69) Thanks [@ssalbdivad](https://github.com/ssalbdivad)! - Bump version

- Updated dependencies [[`5fe79c6`](https://github.com/arktypeio/arktype/commit/5fe79c6c8db94f20c997c7a8960edb9d69468b69)]:
  - @ark/util@0.0.51
  - arktype@2.0.0-dev.26

## 0.8.1

### Patch Changes

- [#1024](https://github.com/arktypeio/arktype/pull/1024) [`5284b60`](https://github.com/arktypeio/arktype/commit/5284b6054209ffa38f02ae010c3e9ab3dff93653) Thanks [@ssalbdivad](https://github.com/ssalbdivad)! - ### Add .satisfies as an attest assertion to compare the value to an ArkType definition.

  ```ts
  attest({ foo: "bar" }).satisfies({ foo: "string" })

  // Error: foo must be a number (was string)
  attest({ foo: "bar" }).satisfies({ foo: "number" })
  ```

- Updated dependencies [[`1bf2066`](https://github.com/arktypeio/arktype/commit/1bf2066800ce65edc918a24c251ce20f1ccf29f4)]:
  - @ark/util@0.0.50
  - arktype@2.0.0-dev.25

## 0.8.0

### Minor Changes

- [#1011](https://github.com/arktypeio/arktype/pull/1011) [`2be4f5b`](https://github.com/arktypeio/arktype/commit/2be4f5b391d57ad47dc6f4c0e4c9d31ae6b550c5) Thanks [@ssalbdivad](https://github.com/ssalbdivad)! - ### Throw by default when attest.instantiations() exceeds the specified benchPercentThreshold

  Tests like this will now correctly throw inline instead of return a non-zero exit code:

  ```ts
  it("can snap instantiations", () => {
  	type Z = makeComplexType<"asbsdfsaodisfhsda">
  	// will throw here as the actual number of instantiations is more
  	// than 20% higher than the snapshotted value
  	attest.instantiations([1, "instantiations"])
  })
  ```

  ### Snapshotted completions will now be alphabetized

  This will help improve stability, especially for large completion lists like this one which we updated more times than we'd care to admit 😅

  ```ts
  attest(() => type([""])).completions({
  	"": [
  		"...",
  		"===",
  		"Array",
  		"Date",
  		"Error",
  		"Function",
  		"Map",
  		"Promise",
  		"Record",
  		"RegExp",
  		"Set",
  		"WeakMap",
  		"WeakSet",
  		"alpha",
  		"alphanumeric",
  		"any",
  		"bigint",
  		"boolean",
  		"creditCard",
  		"digits",
  		"email",
  		"false",
  		"format",
  		"instanceof",
  		"integer",
  		"ip",
  		"keyof",
  		"lowercase",
  		"never",
  		"null",
  		"number",
  		"object",
  		"parse",
  		"semver",
  		"string",
  		"symbol",
  		"this",
  		"true",
  		"undefined",
  		"unknown",
  		"uppercase",
  		"url",
  		"uuid",
  		"void"
  	]
  })
  ```

### Patch Changes

- Updated dependencies [[`2be4f5b`](https://github.com/arktypeio/arktype/commit/2be4f5b391d57ad47dc6f4c0e4c9d31ae6b550c5)]:
  - @ark/util@0.0.49
  - arktype@2.0.0-dev.24

## 0.7.10

### Patch Changes

- Updated dependencies [[`232fc42`](https://github.com/arktypeio/arktype/commit/232fc42af18e8412d0095293926077a9c50abdc6)]:
  - @ark/util@0.0.48
  - arktype@2.0.0-dev.20

## 0.7.9

### Patch Changes

- Updated dependencies [[`317f012`](https://github.com/arktypeio/arktype/commit/317f0122b1f2c0ba6e1de872f210490af75761af)]:
  - @ark/util@0.0.47
  - arktype@2.0.0-dev.19

## 0.7.8

### Patch Changes

- Updated dependencies [[`ebe3408`](https://github.com/arktypeio/arktype/commit/ebe3408e2310bc8f69eacd29e0d51c99c24d9471)]:
  - @ark/util@0.0.46
  - arktype@2.0.0-dev.17

## 0.7.7

### Patch Changes

- Updated dependencies [[`79c2b27`](https://github.com/arktypeio/arktype/commit/79c2b276c3645ea51e7bae8fe4463f2f39ddabc8)]:
  - @ark/util@0.0.45
  - arktype@2.0.0-dev.15

## 0.7.6

### Patch Changes

- [`8cd0807`](https://github.com/arktypeio/arktype/commit/8cd080783fdbd8eefea54d5c04d99cd88b36c0eb) - Initial changeset

- Updated dependencies [[`8cd0807`](https://github.com/arktypeio/arktype/commit/8cd080783fdbd8eefea54d5c04d99cd88b36c0eb)]:
  - @ark/fs@0.0.20
  - @ark/util@0.0.44
  - arktype@2.0.0-dev.14
