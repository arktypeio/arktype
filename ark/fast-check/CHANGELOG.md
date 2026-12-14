# @ark/fast-check

## 0.0.24

- Stripped the global (`g`) flag and reset `lastIndex` for sticky (`y`) patterns on stateless regex filters during generation and shrinking, preventing stateful `lastIndex` drift across repeated `.test()` calls.

## 0.0.22

- Fixed soundness and recursion bugs in arbitrary generation: `unknown` predicates and JSON Schema `oneOf` handling, morph `declaredIn` and built-in parse keywords, empty-array additional properties, `±Infinity` and large divisors beyond `MAX_SAFE_INTEGER` (respecting `!=` exclusions), cyclic union/tuple/numeric-index recursion with memoized finite-member checks and infinite union branch pruning, basis-less structure/sequence intersections, optional `Object.prototype` keys, and array length + numeric index intersections.

### Type `arkToArbitrary`'s values as the Type's input

`arkToArbitrary(T)` returns an `fc.Arbitrary<typeof T.inferIn>`, where it returned `fc.Arbitrary<unknown>` to be cast.

### Generate `Map`, `RegExp`, `URL` and `Error`

`arkToArbitrary` now generates `Map`, whose keys and values can be any value, `RegExp`, `URL` and `Error`, where each threw that instances couldn't be generated.

### Install `@ark/fast-check`, not `@arktype/fast-check`

`@arktype/fast-check`, which published the same package, is no longer published.

### Take `arktype` as a peer dependency

`arktype` was a dependency at an exact version, so an app on any other version installed a second copy. It's now a peer dependency at the version released with it.

### Support fast-check 4

The peer range is now `3 || 4`. fast-check 4 generates invalid Dates by default, which arktype's `Date` rejects, so the `Date` arbitrary passes `noInvalidDate: true`.

### Generate arrays of an exact length

An exact length like `type("string[] == 2")` was ignored, so most generated arrays had the wrong length. It now bounds both ends.

### Generate declared keys alongside an index signature

An object with an index signature, like `type({ "[string]": "number", a: "number" })`, generated only the index signature's entries, so a required key like `a` was always missing. Declared keys are now generated too, each from its value intersected with the value of any index signature that matches it.

Thanks to @lprnmns for #1705.

### Generate cyclic index signatures, like `object.json`

A cyclic Type whose object has only an index signature, like `object.json` or `scope({ tree: { "[string]": "tree | number" } })`, threw fast-check's `Tie has not been initialized`. It now generates, and one with no other way out, like `scope({ node: { "[string]": "node" } })`, generates dictionaries that empty out as they nest rather than overflowing the stack.

### Keep a regex's flags when generating strings

A pattern's flags were dropped, so `type(/^\u{1F600}[a-z]$/u)` generated strings it rejects and a range that needs `u`, like `/^[😀-😂]$/u`, threw `Range out of order`. Flags now reach fast-check, except `i`, which it doesn't support and a matching string doesn't need. A sticky (`y`) or `v` pattern throws fast-check's error rather than generating strings the Type rejects (#1720).

Thanks to @RaphaelFakhri for #1721.

### Generate cycles through arrays and tuples

A cycle through an array or a tuple, like `scope({ tree: ["number", "tree[]"] })`, threw `Tie has not been initialized` as one through an index signature did. A required cycle with a way out, like `linked: { value: "number", next: "linked | null" }`, generates values that end, and `Infinitely deep cycles are not supported.` is thrown only for a cycle with no finite value.

### Omit every tuple element after an omitted optional one

A variadic element was still generated after an omitted optional one, so `[string, boolean?, ...number[]]` could generate `["a", 1]`, which it rejects.

### Generate only keys every matching index signature allows

An object with several index signatures, like `{ "[string]": "number", "[/^a/]": "0 < number < 10" }`, merged entries each generated for one signature, so a key another signature matched could hold a value that one rejects. Such a key is now kept only where every signature matching it allows its value.

### Generate what `number` and `!=` accept

`number` no longer generates `Infinity` or `-Infinity`, which arktype rejects unless `numberAllowsInfinity` is configured, and a Type constrained with `!=`, like `"0 <= number.integer <= 5 & number != 1"`, generates only values other than its limit.

### Name the class an arbitrary can't be generated for

A class with no builder, like `WeakMap` or `type.instanceOf(Foo)`, threw `buildProtoArbitrary[node.proto.name] is not a function`. It now throws `Foo instances can't be generated`.
