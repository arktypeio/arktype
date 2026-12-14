import { attest, contextualize } from "@ark/attest"
import {
	$ark,
	isNode,
	precompileRootUnits,
	registeredReference,
	rootSchema,
	schemaScope,
	writePrecompiledUnits,
	type BaseScope,
	type Traversal,
	type UnionNode
} from "@ark/schema"
import {
	flatMorph,
	isPlainObjectOrArray,
	isValidDate,
	liftArray,
	returnsReports
} from "@ark/util"
import { keywords, scope, type } from "arktype"
import * as keywordFunctions from "arktype/internal/keywords/functions.ts"
import "arktype/mutatesInput"
import {
	precompileStandalone,
	runtimeKeyOf
} from "arktype/internal/standalone.ts"
import {
	assertMatchesCorpus,
	corpus,
	isPrecompiled,
	observe,
	precompileUnits
} from "./integration/precompiled.ts"

const eachType = (
	value: any,
	visit: (t: any, path: string) => void,
	path = "keywords"
): void => {
	if (typeof value === "function" && value.internal?.references)
		visit(value, path)
	else if (typeof value === "object" && value !== null)
		for (const k in value) eachType(value[k], visit, `${path}.${k}`)
}

contextualize(() => {
	const isEven = (n: number) => n % 2 === 0

	const named = <f extends Function>(name: string, f: f): f =>
		Object.defineProperty(f, "name", { value: name })

	const define = () =>
		scope({
			user: { name: "string", age: "number.integer >= 0" },
			tree: { value: "number", "children?": "tree[]" },
			a: { n: "string.numeric.parse", "b?": "b" },
			b: { "a?": "a" }
		}).export()

	const emit = () => {
		const types = define()
		// a Scope's Types share its predicate, so export only user and tree
		const even = type(["number", ":", isEven])
		const roots = [...Object.values(types), even].map(t => t.internal)
		return {
			names: precompileRootUnits(types.user.internal)[0].names,
			units: writePrecompiledUnits(roots),
			artifact: precompileStandalone({ user: types.user, tree: types.tree })
				.code
		}
	}

	it("names a unit by its content", () => {
		const first = emit()
		for (let i = 0; i < 40; i++) type({ [`k${i}`]: `number > ${i}` })
		type("number").narrow(named("isEven", n => n % 2 === 1))
		scope({ user: "string", tree: { "next?": "tree" } }).export()
		const second = emit()
		attest(Object.keys(second.names)[0] === Object.keys(first.names)[0]).equals(
			false
		)
		attest(Object.values(second.names)).equals(Object.values(first.names))
		attest(second.units).equals(first.units)
		attest(second.artifact).equals(first.artifact)
	})

	it("names a node the same whichever roots reach it", () => {
		const Email = type("string.email")
		const After = type("Date > d'2000-01-01'")
		// names as a build would, via runtimeKeyOf
		const namesOf = (...types: type.Any[]) =>
			Object.assign(
				{},
				...types.map(
					t => precompileRootUnits(t.internal, { keyOf: runtimeKeyOf })[0].names
				)
			)
		const alone = { ...namesOf(Email), ...namesOf(After) }
		const reached = namesOf(
			type({ id: "string.uuid", at: "Date > d'1999-01-01'" }),
			Email,
			After
		)
		attest(flatMorph(alone, id => [id, reached[id]])).equals(alone)
	})

	it("names a cyclic unit the same after validating deep data", () => {
		const { tree } = scope({
			tree: { value: "number", "children?": "tree[]" }
		}).export()
		const artifact = precompileStandalone({ tree }).code
		let data: unknown = { value: 0 }
		for (let i = 0; i < 100; i++) data = { value: i, children: [data] }
		tree(data)
		attest(precompileStandalone({ tree }).code).equals(artifact)
	})

	it("writes a cyclic node an alias resolves to as one equal to it that none does", () => {
		const nodesOf = (t: type.Any): Record<string, string> =>
			Object.fromEntries(
				[
					...precompileStandalone({ T: t }).code.matchAll(
						/^const (\w+)Node = .*\n(?:\t.*\n)*}\)\)\(\)$/gm
					)
				].map(([declaration, name]) => [name, declaration])
			)
		// the case a union reads the keyword's root as is equal to it without
		// being the node its aliases resolve to, and both are named, so
		// written, as one unit
		const resolved = nodesOf(type("object.json"))
		const equal = nodesOf(type("object.json").or("ArrayBuffer").or("string"))
		attest(Object.keys(resolved).length).equals(1)
		attest(flatMorph(resolved, name => [name, equal[name]])).equals(resolved)
		// what tells them apart is read only by a transform, which still holds it
		const { Tree } = scope({
			Tree: { name: "string.trim", "next?": "Tree" }
		}).export()
		attest(
			precompileStandalone({ Tree }).code.includes("tfsById: true")
		).equals(true)
	})

	it("writes a global pattern the same after it matches", () => {
		const T = type({ s: /a/g })
		const write = () => [
			writePrecompiledUnits([T.internal]),
			precompileStandalone({ T }).code
		]
		const written = write()
		attest(T({ s: "xa" })).equals({ s: "xa" })
		attest(write()).equals(written)
	})

	it("writes and binds a precompiled unit for an undiscriminated union sharing emptyMeta", async () => {
		const define = () => {
			const A = scope({})
				.type({ a: "string.date", c: "string" })
				.or({ b: "boolean", c: "string" })
			const B = A.configure({})
			return [A, B] as const
		}
		const [A, B] = define()
		const written = writePrecompiledUnits([A.internal])
		attest(written).equals(writePrecompiledUnits([B.internal]))
		attest(
			Object.values(written).some(unit => unit.includes("$.emptyMeta"))
		).equals(true)
		const units = await precompileUnits([A, B])
		const [boundA, boundB] = define()
		attest(isPrecompiled(units, boundA.internal)).equals(true)
		attest(isPrecompiled(units, boundB.internal)).equals(true)
		attest(boundA({ c: 1 }).toString()).snap(
			"a must be a string or b must be boolean"
		)
		attest(boundB({ c: 1 }).toString()).equals(A({ c: 1 }).toString())
	})

	it("writes a switch over data's domain as its cases' checks", () => {
		const { code } = precompileStandalone({
			T: type("string[] | number | undefined")
		})
		attest(code.includes(`"null" : "object"`)).equals(false)
		attest(
			code.includes(
				`if ((typeof data === "object" ? data !== null : typeof data === "function"))`
			)
		).equals(true)
	})

	it("reports a key holding a union of units at the key, not through the union's Apply", () => {
		const { code } = precompileStandalone({
			T: type({ flag: "boolean", kind: "'a' | 'b'", "maybe?": "boolean" })
		})
		attest(
			code.includes(
				`typeof data.flag === "boolean" || !runtime.failsKeyRead(ctx, data, "flag", data.flag, "discriminant", "boolean")`
			)
		).equals(true)
		attest(
			code.includes(
				`!runtime.failsKeyRead(ctx, data, "kind", data.kind, "discriminant", "\\"a\\" or \\"b\\"")`
			)
		).equals(true)
		// an optional key's is applied directly without megamorphic ctx._k
		attest(code.match(/ctx\._k\(/g)).equals(null)
		attest(code.includes(`_p.push("maybe")`)).equals(true)
	})

	it("transforms an array whose items alone transform as its items", () => {
		const Items = type({ a: "number = 0" }).array()
		const { code } = precompileStandalone({ Items })
		attest(code.includes("transformedSequence")).equals(false)
	})

	it("passes symbols and object units to compiled code", () => {
		const key = Symbol("precompiledKey")
		const Inner = type({ a: "string" })
		const T = type({
			[key]: "'a'",
			unit: type.enumerated(key, Inner),
			defaulted: ["symbol", "=", key]
		}).or({ [key]: "'b'", n: "number" })
		attest(T.precompilation!.includes("$ark")).equals(false)
		attest(T({ [key]: "a", unit: Inner })).equals({
			[key]: "a",
			unit: Inner,
			defaulted: key
		})
		attest(T({ [key]: "c" }).toString()).snap(
			'[Symbol(precompiledKey)] must be "b" or "a"'
		)
		attest(T({ [key]: "b", n: "x" }).toString()).snap("n must be a number")
	})

	it("exports every keyword's predicates and morphs", () => {
		const exported = new Set<unknown>([
			liftArray,
			isPlainObjectOrArray,
			...Object.values(keywordFunctions),
			...Object.values(keywordFunctions.normalizationsByForm).flatMap(
				normalization => [normalization.predicate, normalization.morphs]
			)
		])
		const unexported: string[] = []
		eachType(keywords, (t, path) => {
			for (const node of t.internal.references) {
				const fns =
					node.is("morph") ? node.morphs
					: node.is("predicate") ? [node.predicate]
					: []
				for (const fn of fns)
					if (!isNode(fn) && !exported.has(fn)) unexported.push(path)
			}
		})
		attest(unexported).equals([])
	})

	it("names each scope holding a keyword's nodes apart from the others", () => {
		const scopes = new Set<BaseScope>()
		const collect = (t: any) => {
			for (const node of [t.internal, ...t.internal.references])
				scopes.add(node.$)
		}
		eachType(keywords, collect)
		eachType($ark.kw, collect)
		const names = [...scopes].map($ => $.isBuiltin && $.name)
		attest(names.sort()).snap([
			"ark",
			"intrinsic",
			"intrinsic.json",
			"intrinsic.roots",
			"schema",
			"string.integer",
			"string.ip",
			"string.uuid"
		])
	})

	it("binds a precompiled unit with the JIT's results", async () => {
		const jit = corpus.map(([def]) => scope({}).type(def as never))
		assertMatchesCorpus(await precompileUnits(jit), jit)
	})

	it("reads descriptions from the nodes it binds", async () => {
		const def = { precompiledDescribed: "string" } as const
		const config = { domain: { description: () => "a custom domain" } }
		const Jit = scope({}, config).type(def)
		const units = await precompileUnits([scope({}).type(def)])
		const T = scope({}, config).type(def)
		attest(isPrecompiled(units, T.internal)).equals(true)
		attest(T({ precompiledDescribed: 5 }).toString()).snap(
			"precompiledDescribed must be a custom domain"
		)
		attest(observe(T, 5)).equals(observe(Jit, 5))
	})

	it("misses a changed definition", async () => {
		const units = await precompileUnits([
			scope({}).type({ "precompiledOptional?": "string" })
		])
		const Changed = scope({}).type({ "precompiledOptional?": "number" })
		const Undefinable = scope({}, { exactOptionalPropertyTypes: false }).type({
			"precompiledOptional?": "string"
		})
		attest(isPrecompiled(units, Changed.internal)).equals(false)
		attest(Changed({ precompiledOptional: "x" }).toString()).snap(
			"precompiledOptional must be a number"
		)
		attest(isPrecompiled(units, Undefinable.internal)).equals(false)
		attest(Undefinable.allows({ precompiledOptional: undefined })).equals(true)
	})

	it("misses a definition declaring its keys in another order", async () => {
		const def = {
			precompiledB: "string",
			precompiledA: "string",
			"+": "delete"
		} as const
		const units = await precompileUnits([scope({}).type(def)])
		const Same = scope({}).type(def)
		const Reordered = scope({}).type({
			precompiledA: "string",
			precompiledB: "string",
			"+": "delete"
		})
		const data = { precompiledA: "a", precompiledB: "b" }
		attest(isPrecompiled(units, Same.internal)).equals(true)
		attest(Object.keys(Same(data))).snap(["precompiledB", "precompiledA"])
		attest(isPrecompiled(units, Reordered.internal)).equals(false)
		attest(Object.keys(Reordered(data))).snap(["precompiledA", "precompiledB"])
	})

	it("binds a unit for a function registered under a counted name", async () => {
		const units = await precompileUnits([
			type("number").narrow(named("isSignedPrecompiled", n => n > 0))
		])
		const isNegative = named("isSignedPrecompiled", (n: number) => n < 0)
		const T = type("number").narrow(isNegative)
		attest(registeredReference(isNegative)).satisfies(
			/^\$ark\.isSignedPrecompiled\$\d+$/
		)
		attest(isPrecompiled(units, T.internal)).equals(true)
		attest(T(-1)).equals(-1)
		attest(T(1).toString()).snap(
			"must be valid according to isSignedPrecompiled"
		)
	})

	it("misses a unit for a key that reads like another registered name", async () => {
		// only the count differs, which the key drops from a registered name
		const units = await precompileUnits([type({ '"$ark.is$1': "string" })])
		const T = type({ '"$ark.is$2': "string" })
		attest(isPrecompiled(units, T.internal)).equals(false)
		attest(T.allows({ '"$ark.is$2': "" })).equals(true)
		attest(T.allows({ '"$ark.is$1': "" })).equals(false)
	})

	it("binds a unit for a function a minifier renamed, unless its arity changed", async () => {
		const units = await precompileUnits([
			type("number").narrow(named("isPositivePrecompiled", n => n > 0))
		])
		const T = type("number").narrow(named("a", (n: number) => n > 0))
		const Contextual = type("number").narrow(
			named("a", (n: number, ctx) => n > 0 || ctx.mustBe("positive"))
		)
		attest(isPrecompiled(units, T.internal)).equals(true)
		attest(T(-1).toString()).snap("must be valid according to a")
		attest(isPrecompiled(units, Contextual.internal)).equals(false)
		attest(Contextual(-1).toString()).snap("must be positive")
	})

	it("misses a unit for a narrow reading ctx where a build proved it only returns its reports", async () => {
		const units = await precompileUnits([
			type("number").narrow(
				named(
					"isPositiveReporting",
					(n: number, ctx) => n > 0 || ctx.mustBe("positive")
				)
			)
		])
		const isPositive = named(
			"a",
			(n: number, ctx: Traversal) => n > 0 || ctx.mustBe("positive")
		)
		// as a standalone build records it, so its node allows without a ctx
		returnsReports.add(isPositive)
		const T = type("number").narrow(isPositive)
		attest(isPrecompiled(units, T.internal)).equals(false)
		attest([T.allows(-1), T.allows(-1), T.allows(1)]).equals([
			false,
			false,
			true
		])
		attest(T(-1).toString()).snap("must be positive")
	})

	it("keys a unit without reading the arity of a function arktype doesn't call", async () => {
		await precompileUnits([type({ unrelated: "string" })])
		const count = function (_: unknown) {
			return arguments.length
		}
		type("===", count)
		Object.defineProperty(count, "length", { value: 2 })
		attest(type(["unknown", "=>", count])(0)).equals(2)
	})

	it("binds a unit for a tuple default a minifier renamed", async () => {
		const units = await precompileUnits([
			type(["string", ["number[]", "=", named("emptyPrecompiled", () => [])]])
		])
		const T = type(["string", ["number[]", "=", named("e", () => [])]])
		attest(isPrecompiled(units, T.internal)).equals(true)
		attest(T(["a"])).equals(["a", []])
	})

	it("binds a unit for an array that holds itself", async () => {
		const a: unknown[] = []
		a.push(a)
		const units = await precompileUnits([scope({}).type({ k: ["===", a] })])
		const T = scope({}).type({ k: ["===", a] })
		attest(isPrecompiled(units, T.internal)).equals(true)
		attest(T.allows({ k: a })).equals(true)
	})

	it("keys a unit without naming the functions in its value", async () => {
		await precompileUnits([type({ k: type.unit({}) })])
		const last = registeredReference(named("isInUnitPrecompiled", () => true))
		type({ k: type.unit([named("isInUnitPrecompiled", () => true)]) })
		const T = type("string").narrow(
			named("isInUnitPrecompiled", (s: string) => s.length > 1)
		)
		// the name after the last one registered
		const next = last.replace(
			/(?:\$(\d+))?$/,
			(_, n) => `$${Number(n ?? 0) + 1}`
		)
		attest(T.json).equals({ domain: "string", predicate: [next] })
	})

	it("misses a unit holding one of arktype's own functions for any other", async () => {
		const units = await precompileUnits([type("Date").narrow(isValidDate)])
		const T = type("Date").narrow((d: Date) => d.getUTCFullYear() > 2000)
		attest(isPrecompiled(units, T.internal)).equals(false)
		attest(T(new Date("1990-01-01T00:00:00.000Z")).toString()).snap(
			"must be valid according to an anonymous predicate"
		)
	})

	it("misses a unit whose functions are shared differently", async () => {
		const isShared = named("isSharedPrecompiled", (n: number) => n > 0)
		const units = await precompileUnits([
			type({ a: ["number", ":", isShared], b: ["number", ":", isShared] })
		])
		const T = type({
			a: ["number", ":", named("isSharedPrecompiled", (n: number) => n > 0)],
			b: ["number", ":", named("isSharedPrecompiled", (n: number) => n < 0)]
		})
		attest(isPrecompiled(units, T.internal)).equals(false)
		attest(T({ a: 1, b: -1 })).equals({ a: 1, b: -1 })
	})

	it("misses a root whose JSON leaves out a child", async () => {
		const units = await precompileUnits([rootSchema({ required: [] }) as never])
		const T = schemaScope({}).parse({})
		attest(isPrecompiled(units, T)).equals(false)
		attest(T.allows(1)).equals(true)
	})

	it("misses a cyclic type", async () => {
		const def = { precompiledValue: "string", "next?": "this" } as const
		const units = await precompileUnits([scope({}).type(def)])
		attest(units).equals({})
		const T = scope({}).type(def)
		attest(
			T({ precompiledValue: "a", next: { precompiledValue: 1 } }).toString()
		).snap("next.precompiledValue must be a string")
	})

	it("misses a type piping through a cyclic type", async () => {
		const piped = () =>
			scope({})
				.type("string.json.parse")
				.pipe(
					scope({ pipedCycle: { a: "string", "b?": "pipedCycle" } }).export()
						.pipedCycle,
					o => o
				)
		const units = await precompileUnits([piped()])
		attest(units).equals({})
		attest(piped()('{ "a": "x", "b": { "a": 1 } }').toString()).snap(
			"b.a must be a string"
		)
	})

	it("leaves a jitless Type writing in place unbound, as it does one holding it", async () => {
		const define = (config: { jitless?: true; mutatesInput?: true }) => {
			const $ = scope({}, config)
			const Inner = $.type({ n: "string.numeric.parse" })
			// held at two keys, so it copies what Inner alone writes in place
			const Outer = $.type({ a: Inner, b: Inner })
			// deletes undeclared keys, so it copies and holds nothing that writes
			const Copied = $.type({ "+": "delete", s: "string.trim" })
			return { Inner, Outer, Copied }
		}
		const jit = define({})
		const units = await precompileUnits([jit.Outer, jit.Copied])
		const { Inner, Outer, Copied } = define({
			jitless: true,
			mutatesInput: true
		})
		// Outer's unit calls Inner's, so binding it would bind Inner to a copy
		attest([
			isPrecompiled(units, Inner.internal),
			isPrecompiled(units, Outer.internal),
			isPrecompiled(units, Copied.internal)
		]).equals([false, false, true])
		const input = { n: "1" }
		attest(Inner(input) as object).is(input)
		attest(input as object).equals({ n: 1 })
		const shared = { n: "2" }
		const held = { a: shared, b: shared }
		attest(Outer(held)).equals({ a: { n: 2 }, b: { n: 2 } })
		attest(held as object).equals({ a: { n: "2" }, b: { n: "2" } })
		const copied = { s: " a ", extra: 1 }
		attest(Copied(copied)).equals({ s: "a" })
		attest(copied as object).equals({ s: " a ", extra: 1 })
	})

	it("a definition resolving aliases leaves a union's cases until it's used", () => {
		const { Tree } = scope({ Tree: { id: "string", "next?": "Tree" } }).export()
		const T = type({ kind: "'a'", tree: Tree }).or({
			kind: "'b'",
			size: "number"
		})
		const union = T.internal as UnionNode
		attest(union.caseNodes.length).equals(0)
		attest(T({ kind: "c" }).toString()).snap('kind must be "a" or "b"')
		attest(union.caseNodes.length).equals(2)
	})
})
