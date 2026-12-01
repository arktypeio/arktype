import { attest, contextualize } from "@ark/attest"
import { $ark, writeMissingImportMessage } from "@ark/schema"
import { scope, type } from "arktype"
import "arktype/mutatesInput"

contextualize(() => {
	const guarded = scope({}, { mutatesInput: true })
	const always = scope({}, { mutatesInput: "always" })

	it("writes what it transforms into a valid input, which it returns", () => {
		const User = guarded.type({
			name: "string.trim",
			tags: "string.trim[]",
			role: "string = 'user'"
		})
		const tags = [" b "]
		const input = { name: " a ", tags }
		const out = User(input)
		attest(out as object).is(input)
		attest(input as object).snap({ name: "a", tags: ["b"], role: "user" })
		attest(input.tags).is(tags)
	})

	it("writes into an object an invalid input holds that it finds valid", () => {
		const T = guarded.type({
			inner: { n: "string.numeric.parse" },
			m: "number"
		})
		const input = { inner: { n: "1" }, m: "2" }
		attest(T(input).toString()).snap("m must be a number")
		attest(input as object).snap({ inner: { n: 1 }, m: "2" })
	})

	it("writes into a valid object beside an index signature's invalid key, compiled or not", () => {
		for (const jitless of [false, true]) {
			const T = scope({}, { mutatesInput: true, jitless }).type({
				inner: { n: "string.numeric.parse" },
				"[string]": "object"
			})
			// its first data is checked before it compiles
			for (let call = 0; call < 3; call++) {
				const input = { inner: { n: "1" }, m: "2" }
				attest(T(input).toString()).equals("m must be an object")
				attest(input as object).equals({ inner: { n: 1 }, m: "2" })
			}
		}
	})

	it("writes into a frozen Type's valid object beside an invalid key, compiled or not", () => {
		const $ = scope({}, { mutatesInput: true })
		const Inner = Object.freeze($.type({ n: "string.numeric.parse" }))
		const T = $.type({ inner: Inner, "[string]": "object" })
		for (let call = 0; call < 3; call++) {
			const input = { inner: { n: "1" }, m: "2" }
			attest(T(input).toString()).equals("m must be an object")
			attest(input as object).equals({ inner: { n: 1 }, m: "2" })
		}
	})

	it("writes into a valid object an invalid one beside an index signature holds, compiled or not", () => {
		for (const mutatesInput of ["always", true] as const) {
			for (const jitless of [false, true]) {
				const T = scope({}, { mutatesInput, jitless }).type({
					inner: { deep: { n: "string.numeric.parse" }, bad: "object" },
					"[string]": "object"
				})
				// its first call isn't compiled
				for (let call = 0; call < 3; call++) {
					const input = { inner: { deep: { n: "1" }, bad: "x" }, m: "2" }
					attest(T(input).toString()).equals(
						"inner.bad must be an object\nm must be an object"
					)
					attest(input as object).equals({
						inner: { deep: { n: 1 }, bad: "x" },
						m: "2"
					})
				}
			}
		}
	})

	it("copies where a place could read what another wrote", () => {
		const T = guarded.type({
			a: { n: "string.numeric.parse" },
			b: { n: "string" }
		})
		const shared = { n: "1" }
		attest(T({ a: shared, b: shared })).snap({ a: { n: 1 }, b: { n: "1" } })
		attest(shared).snap({ n: "1" })
	})

	it("copies where a place could read the output another wrote", () => {
		const T = guarded.type({
			a: { n: "string.numeric.parse" },
			b: { n: "number" }
		})
		const shared = { n: "1" }
		attest(T({ a: shared, b: shared }).toString()).snap("b.n must be a number")
		attest(shared).snap({ n: "1" })
	})

	it("copies where a length bound could read the elements another place adds", () => {
		const T = guarded.type({
			a: ["string", ["string", "=", "d"]],
			b: "unknown[] <= 1"
		})
		const shared = ["x"]
		attest(T({ a: shared, b: shared })).snap({ a: ["x", "d"], b: ["x"] })
		attest(shared).snap(["x"])
	})

	it("copies where a morph is passed ctx", () => {
		const T = guarded.type({
			a: "string.trim",
			b: ["string", "=>", (s, ctx) => s + (ctx.root as { a: string }).a]
		})
		attest(T({ a: " x ", b: "y" })).snap({ a: "x", b: "y x " })
	})

	it("writes where only a keyword's morph is passed ctx", () => {
		const T = guarded.type({ a: "string.trim", n: "string.integer.parse" })
		const input = { a: " x ", n: "1" }
		attest(T(input) as object).is(input)
		attest(input as object).snap({ a: "x", n: 1 })
	})

	it("copies the elements it transforms, which could be one object", () => {
		const Items = guarded.type({ n: "string.numeric.parse" }).array()
		const item = { n: "1" }
		attest(Items([item, item])).snap([{ n: 1 }, { n: 1 }])
		attest(item).snap({ n: "1" })
	})

	it("writes defaults into elements that could be one object", () => {
		const Items = guarded
			.type({ id: "number", active: "boolean = false" })
			.array()
		const item = { id: 1 }
		const input = [item, item]
		attest(Items(input) as object).is(input)
		attest(input as object).snap([
			{ id: 1, active: false },
			{ id: 1, active: false }
		])
	})

	it("writes an undeclared key through a cyclic input", () => {
		const T = guarded.type({
			n: "number",
			nested: { num: "string.numeric.parse" }
		})
		const input: Record<string, unknown> = { n: 1, num: "5" }
		input.nested = input
		attest(T(input) as object).is(input)
		attest(input.num).equals(5)
	})

	it("copies a Type piped after a function", () => {
		const held = { n: "1" }
		const T = guarded
			.type("string")
			.pipe(() => held)
			.to({ n: "string.numeric.parse" })
		attest(T("x")).snap({ n: 1 })
		attest(held).snap({ n: "1" })
	})

	it("writes every transform into its input under always", () => {
		const Items = always.type({ n: "string.numeric.parse" }).array()
		const input = [{ n: "1" }, { n: "2" }]
		attest(Items(input) as object).is(input)
		attest(input as object).snap([{ n: 1 }, { n: 2 }])
	})

	it("writes in place from its first call, though a Type it holds is compiled", () => {
		const Inner = type({ n: "string.numeric.parse" })
		Inner({ n: "1" })
		Inner({ n: "2" })
		const T = always.type({ inner: Inner })
		const inner = { n: "3" }
		attest(T.assert({ inner }).inner as object).is(inner)
		attest(inner as object).snap({ n: 3 })
	})

	it("writes in place from its first call, though another union compiled its case", () => {
		const First = always.type({ kind: "'a'", v: "string.json.parse" }).or({
			kind: "'b'",
			v: "boolean"
		})
		First({ kind: "a", v: "1" })
		First({ kind: "a", v: "2" })
		// a case is its branch without the key that chose it, so First's a is T's c
		const T = always.type({ kind: "'c'", v: "string.json.parse" }).or({
			kind: "'d'",
			v: "number"
		})
		const input = { kind: "c", v: "3" }
		attest(T(input) as object).is(input)
		attest(input as object).snap({ kind: "c", v: 3 })
	})

	it("writes in place from its first call through a case that is itself a union", () => {
		for (const mutatesInput of ["always", true] as const) {
			for (const jitless of [false, true]) {
				const $ = scope({}, { mutatesInput, jitless })
				const First = $.type({ kind: "'a'", v: "string.json.parse" }).or({
					kind: "'b'",
					v: "boolean"
				})
				First({ kind: "a", v: "1" })
				First({ kind: "a", v: "2" })
				// T's case for c is a union discriminated by sub, whose case for x
				// is First's for a
				const T = $.type({ kind: "'c'", sub: "'x'", v: "string.json.parse" })
					.or({ kind: "'c'", sub: "'y'", v: "number" })
					.or({ kind: "'d'", v: "boolean" })
				// its first call isn't compiled
				for (let call = 0; call < 3; call++) {
					const input = { kind: "c", sub: "x", v: "3" }
					attest(T(input) as object).is(input)
					attest(input as object).equals({ kind: "c", sub: "x", v: 3 })
				}
			}
		}
	})

	it("pipes through a Type another root compiled in place", () => {
		const Parsed = always.type({ n: "string.numeric.parse" })
		const Piped = Parsed.pipe(o => o)
		Piped({ n: "1" })
		Piped({ n: "2" })
		// Parsed is reached only through the pipeline, so its in-place
		// traversals are read from Piped's unit rather than compiled again
		const T = always.type([["object", "|>", Parsed], "=>", o => o])
		const input = { n: "3" }
		attest(T(input) as object).is(input)
		attest(input as object).snap({ n: 3 })
		attest(T("x").toString()).snap("must be an object")
	})

	it("checks its first data before it has compiled code, as a Type copying does", () => {
		const Item = always.type({ id: "string.numeric.parse" })
		const Pair = always.type({ kind: "'pair'", items: [Item, Item] })
		const Event = Pair.or({ kind: "'item'", item: Item })
		// a precompiled unit binds as a Type is created
		const units = () => [Event, Pair, Item].map(T => T.internal.unitFn)
		const created = units()
		const items = [{ id: "1" }, { id: "2" }]
		attest(Event({ kind: "pair", items }) as object).snap({
			kind: "pair",
			items: [{ id: 1 }, { id: 2 }]
		})
		attest(units()).equals(created)
		const item = { id: "3" }
		Event({ kind: "item", item })
		attest(item as object).snap({ id: 3 })
		attest(typeof Event.internal.unitFn).equals("function")
	})

	it("compiles no Type it reads uncompiled", () => {
		const Item = always.type({ kind: "'a'", n: "string.numeric.parse" })
		Item({ kind: "a", n: "0" })
		const { unitFn } = Item.internal
		const List = always.type([Item, "|", { kind: "'b'" }]).array()
		const input = [
			{ kind: "a", n: "1" },
			{ kind: "a", n: "2" }
		]
		attest(List(input) as object).is(input)
		attest(input as object).snap([
			{ kind: "a", n: 1 },
			{ kind: "a", n: 2 }
		])
		attest(Item.internal.unitFn).equals(unitFn)
	})

	it("binds compiled code to a Type a morph calls", () => {
		const Held = always.type({ x: { count: "string.numeric.parse" } })
		Held({ x: { count: "0" } })
		const T = always.type({
			a: ["string", "=>", s => (Held({ x: { count: s } }), s)],
			b: { count: "string.numeric.parse" }
		})
		const b = { count: "1" }
		attest(T.assert({ a: "2", b }).b as object).is(b)
		attest(b as object).snap({ count: 1 })
		attest(typeof Held.internal.unitFn).equals("function")
	})

	it("finds each issue of an input it rejects, as copying does", () => {
		const T = always
			.type({ v: "number" })
			.pipe(o => o)
			.array()
		attest(T([{ v: "x" }, { v: 1 }, { v: "y" }]).toString())
			.snap(`[0].v must be a number
[2].v must be a number`)
	})

	it("copies an object it deletes undeclared keys from", () => {
		const T = always.type({
			"+": "delete",
			name: "string.trim",
			inner: { v: "string.trim" }
		})
		const inner = { v: " v " }
		const input = { name: " a ", inner, extra: 1 }
		const out = T.assert(input)
		attest(out).snap({ name: "a", inner: { v: "v" } })
		attest(out.inner).is(inner)
		attest(input).snap({ name: " a ", inner: { v: "v" }, extra: 1 })
	})

	it("copies a shared array it strips", () => {
		const Stripped = guarded
			.type(["string.numeric.parse"])
			.and({ "+": "delete", length: "number" })
		const T = guarded.type({ a: Stripped, b: "string[]" })
		const shared = Object.assign(["1"], { extra: 1 })
		attest(T({ a: shared, b: shared })).snap({ a: [1], b: ["1"] })
		attest(shared).snap(["1"])
	})

	it("copies a key two constraints transform", () => {
		const T = always.type({
			a: { b: "string = 'x'" },
			"[string]": { "c?": "string.trim" }
		})
		const input = { a: { c: " c " } }
		attest(T(input) as object).snap({ a: { c: "c", b: "x" } })
		attest(input).snap({ a: { c: " c " } })
	})

	it("copies data each branch of a union allowing it transforms", () => {
		const T = always
			.type({ "+": "ignore", v: { "+": "delete", "x?": "1" } })
			.or({ "+": "ignore", v: { "+": "delete", "y?": "2" }, "k?": "1" })
		const input = { v: { x: 1, y: 2, z: 3 }, w: 1 }
		attest(T(input) as object).snap({ v: { x: 1, y: 2 }, w: 1 })
		attest(input).snap({ v: { x: 1, y: 2, z: 3 }, w: 1 })
	})

	it("unwraps frozen deferred recursive Types in mutatesInput scopes", () => {
		const FrozenNode = Object.freeze(type({ label: "string", "next?": "this" }))
		const Wrapped = guarded.type({ node: FrozenNode })
		const input = { node: { label: "a", next: { label: "b" } } }
		attest(Wrapped(input)).equals(input)
		attest(Wrapped({ node: { label: 1 } }).toString()).snap(
			"node.label must be a string"
		)
	})

	it("writes through a Type that's frozen", () => {
		// compiled through allows, so its first call compiles what it writes with
		const Frozen = guarded.type({
			name: "string.trim",
			role: "string = 'user'"
		})
		for (let i = 0; i < 3; i++) Frozen.allows({ name: "a" })
		Object.freeze(Frozen)
		const input = { name: " a " }
		attest(Frozen(input) as object).is(input)
		attest(input as object).snap({ name: "a", role: "user" })
		// and piped to, where a morph reads its traversals from it
		const Piped = always.type("unknown").pipe(data => data, Frozen)
		for (let i = 0; i < 3; i++) {
			const piped = { name: " b " }
			attest(Piped(piped) as object).is(piped)
			attest(piped as object).equals({ name: "b", role: "user" })
			attest(Piped({ name: 1 }).toString()).equals("name must be a string")
		}
	})

	it("leaves a jitless writer unbound when a compiling scope holds it", () => {
		const Inner = scope({}, { jitless: true, mutatesInput: true }).type({
			n: "string.numeric.parse"
		})
		const Outer = type({ inner: Inner })
		for (let i = 0; i < 3; i++) Outer({ inner: { n: "1" } })
		const input = { n: "2" }
		attest(Inner(input) as object).is(input)
		attest(input as object).snap({ n: 2 })
		attest(Inner.internal.unitFn).is(undefined)

		const InnerCyclic = scope({}, { jitless: true, mutatesInput: true }).type({
			n: "string.numeric.parse"
		})
		scope({ node: { inner: InnerCyclic, "next?": "node" } }).export()
		const cyclicInput = { n: "3" }
		attest(InnerCyclic(cyclicInput) as object).is(cyclicInput)
		attest(cyclicInput as object).snap({ n: 3 })
		attest(InnerCyclic.internal.unitFn).is(undefined)
	})

	it("copies where a notEqualLength bound, contextual narrow, or repeated thunk default could observe writes", () => {
		const WithNeq = guarded.type({
			a: ["string", ["number", "=", 1]],
			b: guarded.type("unknown[]").internal.constrain("notEqualLength", 2)
		})
		const sharedArr = ["x"]
		attest(WithNeq({ a: sharedArr, b: sharedArr })).snap({
			a: ["x", 1],
			b: ["x"]
		})
		attest(sharedArr).snap(["x"])

		const WithCtxNarrow = guarded.type({
			a: "string.numeric.parse",
			b: guarded
				.type("string.numeric.parse")
				.to(
					guarded
						.type("number")
						.narrow(
							(_v, ctx) => typeof (ctx.root as { a: unknown }).a === "string"
						)
				)
		})
		attest(WithCtxNarrow({ a: "42", b: "10" })).snap({ a: 42, b: 10 })

		const Items = guarded.type({ id: "number", tags: "string[] = []" }).array()
		const sharedObj = { id: 1 }
		const out = Items([sharedObj, sharedObj]) as {
			id: number
			tags: string[]
		}[]
		attest(out[0].tags !== out[1].tags).is(true)
	})

	it("transforms sequence elements alongside undeclared delete and transformed prop", () => {
		for (const jitless of [false, true]) {
			const s = scope({}, { mutatesInput: true, jitless })
			const T = s
				.type("string.numeric.parse[]")
				.and({ "+": "delete", tag: "string.trim" })
			for (const tag of [" hi ", "hi"]) {
				for (let i = 0; i < 3; i++) {
					const a = Object.assign(["1"], { tag, extra: 99 })
					const out = T.assert(a)
					attest((out as unknown) === a).is(false)
					attest(a[0]).equals("1")
					attest(a.tag).equals(tag)
					attest(a.extra).equals(99)
					attest(out[0]).equals(1)
					attest(out.tag).equals("hi")
					attest("extra" in out).equals(false)
				}
			}
		}
	})

	it("keeps mutating in place across calls when frozen before first compilation", () => {
		const guarded = scope({}, { mutatesInput: true })
		const T = Object.freeze(guarded.type({ n: "string.numeric.parse" }))
		for (let i = 0; i < 3; i++) {
			const input: Record<string, unknown> = { n: "7" }
			const out = T(input)
			attest(out === input).is(true)
			attest(input.n).equals(7)
		}
	})

	it("keeps compiled code on shared children when held by a jitless mutating scope", () => {
		const guarded = scope({}, { mutatesInput: true })
		const Inner = guarded.type({ m: "string.numeric.parse" })
		Inner({ m: "1" })
		Inner({ m: "2" })
		attest(typeof Inner.internal.unitFn).equals("function")
		const JitlessOuter = scope({}, { mutatesInput: true, jitless: true }).type({
			inner: Inner
		})
		JitlessOuter({ inner: { m: "3" } })
		attest(typeof Inner.internal.unitFn).equals("function")
	})

	it("throws without arktype/mutatesInput", () => {
		const installed = $ark.inPlace!
		delete $ark.inPlace
		try {
			attest(() => scope({}, { mutatesInput: true }).type("string")).throws(
				writeMissingImportMessage("mutatesInput", "true")
			)
		} finally {
			$ark.inPlace = installed
		}
	})
})
