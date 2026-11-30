import { writeFileSync } from "node:fs"

// what one process of pnpm testTraversal runs: seeded Types under one config,
// each called on seeded data and asked whether it allows it. What it's told
// is written to <out>, a line for each Type and each datum, for the runs of
// other configs to be compared with, and what one run can tell is wrong on
// its own is printed:
// node --conditions ark-ts run.ts <seed> <types> <mode> <first> <out> [type:datum]
// mode is jit or jitless, then any of +eopt +delete +inplace +nan, and first
// chooses the datum a Type is called on before it has compiled
const [seedArg, countArg, mode = "jit", firstArg = "0", outPath, onlyArg] =
	process.argv.slice(2)
const seed = Number(seedArg)
const count = Number(countArg)
const firstDatum = Number(firstArg)
const [onlyType, onlyDatum] = onlyArg?.split(":").map(Number) ?? []

// a config is read as arktype is first imported
const { configure } = await import("arktype/config")
const flags = mode.split("+")
const inPlace = flags.includes("inplace")
if (inPlace) await import("arktype/mutatesInput")
configure({
	...(flags.includes("jitless") ? { jitless: true } : {}),
	...(inPlace ? { mutatesInput: true } : {}),
	...(flags.includes("eopt") ? { exactOptionalPropertyTypes: false } : {}),
	...(flags.includes("delete") ? { onUndeclaredKey: "delete" } : {}),
	...(flags.includes("nan") ?
		{ numberAllowsNaN: true, dateAllowsInvalid: true }
	:	{})
})
const { type, scope } = await import("arktype")

let state = 0

// mulberry32, so a seed gives the same Types and data in every process
const random = (n: number): number => {
	state = (state + 0x6d2b79f5) | 0
	let t = Math.imul(state ^ (state >>> 15), 1 | state)
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
	return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n) | 0
}
const pick = <t>(items: readonly t[]): t => items[random(items.length)]
const chance = (percent: number): boolean => random(100) < percent
const times = <t>(n: number, create: () => t): t[] =>
	Array.from({ length: n }, () => create())

// a definition as it's generated: written as source to report, and built
type G =
	| { k: "s"; def: string }
	| {
			k: "obj"
			props: [string, G][]
			undeclared?: string
			index?: [string, G]
	  }
	| { k: "tup"; items: G[] }
	| { k: "opt"; of: G }
	| { k: "dflt"; of: G; value: unknown }
	| { k: "bin"; op: "|" | "&"; l: G; r: G }
	| { k: "arr"; of: G }
	| { k: "chain"; on: G; steps: [string, ...unknown[]][] }
	| { k: "scope"; defs: [string, G][]; root: string }

const D = (n: number) => new Date(n)

// morphs and predicates by the name a reported Type gives them
const fns: Record<string, (x: any, ctx: any) => unknown> = {
	str: x => typeof x,
	wrap: x => [x],
	len: x => x?.length ?? -1,
	id: x => x,
	keys: x => (typeof x === "object" && x !== null ? Object.keys(x) : x),
	rej: (x, ctx) => ctx.reject("never"),
	rejNum: (x, ctx) => (typeof x === "number" ? ctx.error("not a number") : x),
	obj: x => ({ v: x }),
	undef: () => undefined
}
const preds: Record<string, (x: any, ctx: any) => boolean> = {
	truthy: x => !!x,
	never: () => false,
	always: () => true,
	ctxp: (x, ctx) => (x ? true : ctx.mustBe("truthy")),
	small: x => typeof x !== "object" || x === null || Object.keys(x).length < 3
}

// each with data it allows and data it just misses
const leaves: [string, unknown[]][] = [
	["string", ["", "a", "abc", " x "]],
	["number", [0, 1, -1.5, 2, 5]],
	["boolean", [true, false]],
	["null", [null]],
	["undefined", [undefined]],
	["unknown", [0, "a", null, {}]],
	["bigint", [1n]],
	["object", [{}, [], { a: 1 }]],
	["Date", [D(0), D(1e12)]],
	["number.integer", [1, 1.5]],
	["number > 0", [1, 0]],
	["0 <= number < 5", [0, 5, 4]],
	["number % 2", [2, 3]],
	["string > 1", ["ab", "a"]],
	["string <= 2", ["ab", "abc"]],
	["/^a/", ["a", "b"]],
	["string.numeric", ["1", "a"]],
	["string.numeric.parse", ["1", "1.5", "a"]],
	["string.integer.parse", ["2", "2.5"]],
	["string.trim", [" a ", "a"]],
	["string.lower", ["A"]],
	["string.date.parse", ["2020-01-01", "x"]],
	["string.date.iso.date", ["2020-01-01", "2020-01-01T00:00:00Z"]],
	["string.boolean", ["true", "x"]],
	["string.boolean.parse", ["true", "false", "x"]],
	["string.json.parse", ['{"a":1}', "[1]", "x"]],
	["'a'", ["a"]],
	["'b'", ["b"]],
	["0", [0]],
	["1", [1]],
	["true", [true]],
	["false", [false]],
	["string[]", [[], ["a"], [1]]],
	["number[] >= 1", [[1], []]],
	["(string | number)[]", [["a", 1]]],
	["string | number", ["a", 1]],
	["'a' | 'b'", ["a", "b"]],
	["boolean | null", [true, null]],
	["string.numeric.parse | number", ["1", 1]],
	["string.trim | null", [" a", null]],
	["Record<string, number>", [{}, { x: 1 }, { x: "a" }]],
	["string.numeric.parse[]", [["1", "2"], ["a"]]],
	["number | string.numeric.parse | boolean", [1, "2", true]],
	["string.trim.preformatted", ["a", " a"]],
	["string.date.iso.parse", ["2020-01-01T00:00:00.000Z"]]
]
const leafWitnesses = new Map(leaves)

const defaults: [string, unknown[]][] = [
	["number = 0", [1, "a"]],
	["string = 'x'", ["a", 1]],
	["boolean = false", [true]],
	["string[] = []", [["a"], [1]]],
	["number[] = [1, 2]", [[3], ["a"]]],
	["string[] = ['a']", [["b"]]],
	["string.numeric.parse = '5'", ["1", "a"]],
	["string.trim = ' y '", [" a "]],
	["(number | string)[] = [1, 'a']", [[2]]],
	["Date[] = [d'2025-01-01']", [[D(5)]]],
	["'a' | 'b' = 'a'", ["b", "c"]],
	["number.integer = 1", [2, 2.5]]
]
for (const entry of defaults) leafWitnesses.set(entry[0], entry[1])

const keys = ["a", "b", "c", "kind"]
const undeclareds = ["delete", "reject", "ignore"]

const leaf = (): G => ({ k: "s", def: pick(leaves)[0] })

const propValue = (depth: number, aliases: string[]): G => {
	if (aliases.length && chance(30)) {
		const alias = pick(aliases)
		return {
			k: "s",
			def: pick([alias, `${alias}[]`, `${alias} | null`, `${alias} | string`])
		}
	}
	if (depth < 2 && chance(25)) return gen(depth + 1, aliases)
	return leaf()
}

const genObject = (depth: number, aliases: string[], kind?: string): G => {
	const props: [string, G][] = []
	const used = new Set<string>()
	if (kind) {
		props.push([chance(10) ? "kind?" : "kind", { k: "s", def: kind }])
		used.add("kind")
	}
	for (let i = random(4) + (kind ? 0 : 1); i > 0; i--) {
		const key = pick(keys)
		if (used.has(key)) continue
		used.add(key)
		const roll = random(100)
		if (roll < 28) props.push([`${key}?`, propValue(depth, aliases)])
		else if (roll < 44) props.push([key, { k: "s", def: pick(defaults)[0] }])
		else if (roll < 48)
			props.push([key, { k: "opt", of: propValue(depth, aliases) }])
		else if (roll < 52) {
			props.push([
				key,
				{
					k: "dflt",
					of: { k: "s", def: "number | string" },
					value: pick([0, "d"])
				}
			])
		} else props.push([key, propValue(depth, aliases)])
	}
	const result: G = { k: "obj", props }
	if (chance(55)) result.undeclared = pick(undeclareds)
	if (chance(12)) result.index = [pick(["[string]", "[/^x/]"]), leaf()]
	return result
}

const genTuple = (depth: number, aliases: string[]): G => {
	const items: G[] = times(random(3), () => propValue(depth, aliases))
	const roll = random(100)
	if (roll < 25)
		items.push(...times(1 + random(2), (): G => ({ k: "opt", of: leaf() })))
	else if (roll < 45) {
		items.push(
			...times(1 + random(2), (): G => ({ k: "s", def: pick(defaults)[0] }))
		)
	}
	if (chance(45)) {
		items.push({ k: "s", def: "..." }, { k: "arr", of: leaf() })
		if (roll >= 45 && chance(40)) items.push(leaf())
	}
	return { k: "tup", items }
}

const genUnion = (depth: number, aliases: string[]): G => {
	const roll = random(100)
	const branches: G[] =
		roll < 35 ?
			["'a'", "'b'", "0"]
				.slice(0, 2 + random(2))
				.map(kind => genObject(depth + 1, aliases, kind))
		: roll < 80 ? times(2 + random(2), () => genObject(depth + 1, aliases))
		: times(2 + random(2), () => (depth < 1 ? gen(depth + 1, aliases) : leaf()))
	return branches.reduce((l, r) => ({ k: "bin", op: "|", l, r }))
}

const objectSteps = (
	depth: number,
	aliases: string[],
	keys: string[]
): [string, ...unknown[]] =>
	pick<() => [string, ...unknown[]]>([
		() => ["partial"],
		() => ["partial", pick(keys)],
		() => ["partial", pick(keys), pick(keys)],
		() => ["required"],
		() => ["required", pick(keys)],
		() => ["pick", pick(keys)],
		() => ["pick", pick(keys), pick(keys)],
		() => ["omit", pick(keys)],
		() => ["onUndeclaredKey", pick(undeclareds)],
		() => ["onDeepUndeclaredKey", pick(undeclareds)],
		() => ["merge", genObject(depth + 1, aliases)],
		() => ["and", genObject(depth + 1, aliases)],
		() => ["or", genObject(depth + 1, aliases)],
		() => ["get", pick(keys)],
		() => ["keyof"],
		() => ["map", "$mapId"],
		() => ["map", "$mapOpt"]
	])()

const anySteps = (depth: number, aliases: string[]): [string, ...unknown[]] =>
	pick<() => [string, ...unknown[]]>([
		() => ["array"],
		() => ["pipe", `$fn:${pick(Object.keys(fns))}`],
		() => ["to", leaf()],
		() => ["to", genObject(depth + 1, aliases)],
		() => ["narrow", `$pred:${pick(Object.keys(preds))}`],
		() => ["filter", `$pred:${pick(Object.keys(preds))}`],
		() => ["or", gen(depth + 1, aliases)],
		() => ["and", gen(depth + 1, aliases)],
		() => ["brand", "x"],
		() => ["describe", "described"],
		() => ["readonly"],
		() => ["in"],
		() => ["out"],
		() => ["exclude", leaf()],
		() => ["extract", leaf()]
	])()

const genChain = (depth: number, aliases: string[]): G => {
	const objectBase = chance(70)
	const on =
		objectBase ?
			chance(70) ? genObject(depth + 1, aliases)
			:	genUnion(depth + 1, aliases)
		:	gen(depth + 1, aliases)
	const onKeys =
		on.k === "obj" && on.props.length ?
			on.props.map(([k]) => k.replace(/\?$/, ""))
		:	keys
	const steps = times(1 + random(3), () =>
		objectBase && chance(70) ?
			objectSteps(depth, aliases, chance(92) ? onKeys : keys)
		:	anySteps(depth, aliases)
	)
	return { k: "chain", on, steps }
}

const gen = (depth: number, aliases: string[]): G => {
	if (depth >= 3) return leaf()
	const roll = random(100)
	return (
		roll < 30 ? genObject(depth, aliases)
		: roll < 50 ? genUnion(depth, aliases)
		: roll < 72 ? genChain(depth, aliases)
		: roll < 82 ? genTuple(depth, aliases)
		: roll < 88 ? { k: "arr", of: gen(depth + 1, aliases) }
		: roll < 93 ?
			{
				k: "bin",
				op: "&",
				l: genObject(depth + 1, aliases),
				r: genObject(depth + 1, aliases)
			}
		:	leaf()
	)
}

const genScope = (): G => {
	const aliases = ["n1", "n2"]
	return {
		k: "scope",
		defs: aliases.map(alias => [
			alias,
			chance(75) ? genObject(1, aliases)
			: chance(50) ? genUnion(1, aliases)
			: genChain(1, aliases)
		]),
		root: "n1"
	}
}

const genRoot = (): G => (chance(12) ? genScope() : gen(0, []))

const mapFns: Record<string, (prop: any) => unknown> = {
	$mapId: prop => prop,
	$mapOpt: prop => ({ ...prop, kind: "optional", default: undefined })
}

const argOf = (arg: unknown, t: any): unknown =>
	typeof arg === "string" && arg.startsWith("$fn:") ? fns[arg.slice(4)]
	: typeof arg === "string" && arg.startsWith("$pred:") ? preds[arg.slice(6)]
	: typeof arg === "string" && arg.startsWith("$map") ? mapFns[arg]
	: typeof arg === "object" && arg !== null && "k" in arg ? toDef(arg as G, t)
	: arg

const toDef = (g: G, t: any): unknown => {
	switch (g.k) {
		case "s":
			return g.def
		case "obj": {
			const o: Record<string, unknown> = {}
			for (const [k, v] of g.props) o[k] = toDef(v, t)
			if (g.index) o[g.index[0]] = toDef(g.index[1], t)
			if (g.undeclared) o["+"] = g.undeclared
			return o
		}
		case "tup":
			return g.items.map(item => toDef(item, t))
		case "opt":
			return [toDef(g.of, t), "?"]
		case "dflt":
			return [toDef(g.of, t), "=", g.value]
		case "bin":
			return [toDef(g.l, t), g.op, toDef(g.r, t)]
		case "arr":
			return [toDef(g.of, t), "[]"]
		case "chain": {
			let result = t.raw(toDef(g.on, t))
			for (const [method, ...args] of g.steps) {
				const next =
					method === "in" || method === "out" ?
						result[method]
					:	result[method](...args.map(arg => argOf(arg, t)))
				result = next
			}
			return result
		}
		case "scope": {
			// an alias is a definition, so one that's a chain is what it chains
			const $ = scope(
				Object.fromEntries(
					g.defs.map(([alias, def]) => [
						alias,
						def.k === "chain" ? toDef(def.on, type) : toDef(def, type)
					])
				) as never
			)
			return ($ as any).type(g.root)
		}
	}
}

// the definition as it's reported
const code = (g: G): string => {
	switch (g.k) {
		case "s":
			return JSON.stringify(g.def)
		case "obj":
			return `{ ${[
				...g.props.map(([k, v]) => `${JSON.stringify(k)}: ${code(v)}`),
				...(g.index ?
					[`${JSON.stringify(g.index[0])}: ${code(g.index[1])}`]
				:	[]),
				...(g.undeclared ? [`"+": ${JSON.stringify(g.undeclared)}`] : [])
			].join(", ")} }`
		case "tup":
			return `[${g.items.map(code).join(", ")}]`
		case "opt":
			return `[${code(g.of)}, "?"]`
		case "dflt":
			return `[${code(g.of)}, "=", ${JSON.stringify(g.value)}]`
		case "bin":
			return `[${code(g.l)}, "${g.op}", ${code(g.r)}]`
		case "arr":
			return `[${code(g.of)}, "[]"]`
		case "chain":
			return `type.raw(${code(g.on)})${g.steps
				.map(([method, ...args]) =>
					method === "in" || method === "out" ?
						`.${method}`
					:	`.${method}(${args
							.map(arg =>
								typeof arg === "object" && arg !== null && "k" in arg ?
									code(arg as G)
								: typeof arg === "string" && arg.startsWith("$") ? arg
								: JSON.stringify(arg)
							)
							.join(", ")})`
				)
				.join("")}`
		case "scope":
			return `scope({ ${g.defs
				.map(
					([alias, def]) =>
						`${alias}: ${code(def.k === "chain" ? def.on : def)}`
				)
				.join(", ")} }).type("${g.root}")`
	}
}

const primitives: unknown[] = [
	0,
	1,
	"a",
	"",
	"1",
	" a ",
	true,
	null,
	undefined,
	"true",
	"2020-01-01"
]

// data a definition likely allows, so what it transforms is reached
const witness = (g: G, env: Map<string, G>, depth: number): unknown => {
	if (chance(6)) return pick(primitives)
	switch (g.k) {
		case "s": {
			const known = leafWitnesses.get(g.def)
			if (known) return pick(known)
			const alias = g.def.match(/^n[12]/)?.[0]
			if (alias) {
				if (depth > 3) return chance(50) ? null : {}
				const value = witness(env.get(alias)!, env, depth + 1)
				return (
					g.def.endsWith("[]") ? times(random(3), () => value)
					: g.def.includes("|") && chance(30) ?
						g.def.includes("null") ?
							null
						:	"s"
					:	value
				)
			}
			return pick(primitives)
		}
		case "obj": {
			const result: Record<string, unknown> = {}
			for (const [k, v] of g.props) {
				const optional =
					k.endsWith("?") ||
					v.k === "opt" ||
					v.k === "dflt" ||
					(v.k === "s" && leafWitnesses.has(v.def) && v.def.includes(" = "))
				if (optional && chance(45)) continue
				result[k.replace(/\?$/, "")] =
					chance(88) ? witness(v, env, depth + 1) : pick(primitives)
			}
			if (g.index) {
				for (let i = random(3); i > 0; i--)
					result[pick(["x1", "xa", "z"])] = witness(g.index[1], env, depth + 1)
			}
			if (chance(35)) result[pick(["z", "x1", ...keys])] = pick(primitives)
			return result
		}
		case "tup": {
			const result: unknown[] = []
			for (let i = 0; i < g.items.length; i++) {
				const item = g.items[i]
				if (item.k === "s" && item.def === "...") {
					const element = g.items[++i]
					for (let n = random(3); n > 0; n--)
						result.push(witness((element as { of: G }).of, env, depth + 1))
					continue
				}
				const optional =
					item.k === "opt" || (item.k === "s" && item.def.includes(" = "))
				if (optional && chance(40)) break
				result.push(witness(item, env, depth + 1))
			}
			if (chance(10)) result.push(pick(primitives))
			return result
		}
		case "opt":
		case "dflt":
			return witness(g.of, env, depth)
		case "bin":
			return g.op === "|" ?
					witness(chance(50) ? g.l : g.r, env, depth)
				:	merge(witness(g.l, env, depth), witness(g.r, env, depth))
		case "arr":
			return times(random(3), () => witness(g.of, env, depth + 1))
		case "chain": {
			let value = witness(g.on, env, depth)
			for (const [method, ...args] of g.steps) {
				if (method === "array") value = times(random(3), () => value)
				else if ((method === "and" || method === "merge") && chance(80))
					value = merge(value, witness(args[0] as G, env, depth))
				else if (method === "or" && chance(50))
					value = witness(args[0] as G, env, depth)
				else if (method === "get" && typeof value === "object" && value)
					value = (value as any)[args[0] as string]
				else if (method === "keyof") value = pick(keys)
			}
			return value
		}
		case "scope": {
			const scopeEnv = new Map(
				g.defs.map(([alias, def]) => [alias, def.k === "chain" ? def.on : def])
			)
			return witness(scopeEnv.get(g.root)!, scopeEnv, depth)
		}
	}
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" &&
	value !== null &&
	!Array.isArray(value) &&
	!(value instanceof Date)

const merge = (l: unknown, r: unknown): unknown => {
	if (!isRecord(l) || !isRecord(r)) return chance(50) ? l : r
	const result: Record<string, unknown> = { ...l }
	for (const k in r) result[k] = k in result ? merge(result[k], r[k]) : r[k]
	return result
}

// what two runs must agree on of a value: its keys in their order, its
// prototype, an array's holes, which keys are accessors or hidden and whether
// it's frozen
const ser = (value: unknown, seen: unknown[] = []): string => {
	if (value === undefined) return "undefined"
	if (value === null) return "null"
	if (typeof value === "number")
		return Object.is(value, -0) ? "-0" : String(value)
	if (typeof value === "bigint") return `${value}n`
	if (typeof value === "string") return JSON.stringify(value)
	if (typeof value === "symbol") return value.toString()
	if (typeof value === "function") return `fn ${value.name}`
	if (typeof value !== "object") return String(value)
	if (seen.includes(value)) return `<cycle ${seen.indexOf(value)}>`
	const nextSeen = [...seen, value]
	const proto = Object.getPrototypeOf(value)
	if (value instanceof Date) return `Date(${value.getTime()})`
	const tag =
		((
			Object.isFrozen(value) &&
			Reflect.ownKeys(value).length > +Array.isArray(value)
		) ?
			"frozen "
		:	"") +
		(proto === Object.prototype || proto === Array.prototype ? ""
		: proto === null ? "Null"
		: proto.constructor === Object ? `<${ser(proto, nextSeen)}>`
		: (proto.constructor?.name ?? "?"))
	const hidden = Reflect.ownKeys(value)
		.filter(
			k =>
				!(Array.isArray(value) && k === "length") &&
				!Object.getOwnPropertyDescriptor(value, k)!.enumerable
		)
		.map(k => `hidden ${String(k)}`)
	const ownKeys = Reflect.ownKeys(value).filter(
		k =>
			!(Array.isArray(value) && k === "length") &&
			Object.getOwnPropertyDescriptor(value, k)!.enumerable
	)
	const mark = (k: string | symbol) =>
		(Object.getOwnPropertyDescriptor(value, k)!.get ? "get " : "") + String(k)
	if (Array.isArray(value)) {
		const elements: string[] = []
		for (let i = 0; i < value.length; i++)
			elements.push(i in value ? ser(value[i], nextSeen) : "<hole>")
		const extra = ownKeys.filter(k => typeof k === "symbol" || !/^\d+$/.test(k))
		return `${tag}[${elements.join(",")}${extra.length + hidden.length ? `;${[...extra.map(k => `${mark(k)}:${ser((value as any)[k], nextSeen)}`), ...hidden].join(",")}` : ""}]`
	}
	return `${tag}{${[...ownKeys.map(k => `${mark(k)}:${ser((value as any)[k], nextSeen)}`), ...hidden].join(",")}}`
}

// data held another way, made anew for each call since a call can write it
class Variant {
	kind: string
	base: unknown
	constructor(kind: string, base: unknown) {
		this.kind = kind
		this.base = base
	}
}
class Box {}
const sym = Symbol("sym")
const variantKinds = [
	"frozen",
	"nullproto",
	"inherited",
	"class",
	"getter",
	"nonenum",
	"symbol",
	"sparse",
	"arrprop",
	"sealed",
	"protoKey",
	"cyclic",
	"cyclicDeep"
]
// not a Date: a builtin is written in place, which one that's frozen refuses
const deepFreeze = (value: unknown): unknown => {
	if (typeof value === "object" && value !== null && !(value instanceof Date)) {
		for (const k of Reflect.ownKeys(value)) deepFreeze((value as any)[k])
		Object.freeze(value)
	}
	return value
}
const clone = (value: unknown): unknown => {
	if (value instanceof Variant) {
		const base = clone(value.base) as any
		if (typeof base !== "object" || base === null || base instanceof Date)
			return base
		const first = Object.keys(base)[0]
		switch (value.kind) {
			case "frozen":
				return deepFreeze(base)
			case "sealed":
				return Object.seal(base)
			case "nullproto":
				return Array.isArray(base) ? base : (
						Object.assign(Object.create(null), base)
					)
			case "inherited": {
				if (Array.isArray(base) || first === undefined) return base
				const proto = { [first]: base[first] }
				delete base[first]
				return Object.assign(Object.create(proto), base)
			}
			case "class":
				return Array.isArray(base) ? base : Object.assign(new Box(), base)
			case "getter": {
				if (first === undefined) return base
				const v = base[first]
				Object.defineProperty(base, first, {
					get: () => v,
					enumerable: true,
					configurable: true
				})
				return base
			}
			case "nonenum":
				if (first === undefined) return base
				Object.defineProperty(base, first, { enumerable: false })
				return base
			case "symbol":
				base[sym] = 1
				return base
			case "cyclic":
			case "cyclicDeep": {
				// the first value an object could be is itself or its holder
				const close = (o: any, root: any, depth: number): boolean => {
					for (const k of Object.keys(o)) {
						const v = o[k]
						if (typeof v !== "object" || v === null || v instanceof Date)
							continue
						if (
							value.kind === "cyclicDeep" &&
							depth < 2 &&
							close(v, root, depth + 1)
						)
							return true
						o[k] = Array.isArray(v) ? [root] : root
						return true
					}
					return false
				}
				if (!close(base, base, 0) && !Array.isArray(base)) base.a = base
				return base
			}
			case "sparse":
				if (Array.isArray(base) && base.length) delete base[0]
				return base
			case "arrprop":
				if (Array.isArray(base)) (base as any).a = 1
				else base[0] = "zero"
				return base
			case "protoKey":
				if (Array.isArray(base)) return base
				Object.defineProperty(base, "__proto__", {
					value: { a: 1 },
					enumerable: true,
					writable: true,
					configurable: true
				})
				return base
		}
		return base
	}
	if (value instanceof Date) return new Date(value.getTime())
	if (Array.isArray(value)) return value.map(clone)
	if (isRecord(value)) {
		const result: Record<string, unknown> = {}
		for (const k of Object.keys(value)) result[k] = clone(value[k])
		return result
	}
	return value
}

// what ~standard.validate gives of data a Type rejects
const issues = Symbol("issues")

const fixedPool: unknown[] = [
	...primitives,
	{},
	[],
	{ a: 1 },
	{ kind: "a" },
	{ a: "a", b: "b", c: "c", kind: "a", z: 1 },
	[1, "a"],
	D(0),
	Object.create(null),
	1n
]

const problems: string[] = []
const lines: string[] = []

const oneLine = (s: string) => s.replace(/\n/g, "\\n")

const resultOf = (run: () => unknown): string => {
	try {
		const out = run()
		return oneLine(
			out instanceof type.errors ? `ERR ${out.summary}` : `OK ${ser(out)}`
		)
	} catch (e) {
		return oneLine(
			`THROW ${(e as Error)?.constructor?.name}: ${String((e as Error)?.message).slice(0, 300)}`
		)
	}
}

// what writing into data that can't be written throws, which is its caller's
// to avoid
const refusedWrite =
	/^THROW TypeError: Cannot (add|assign|set|delete|define|redefine)/

let unparsed = 0
let checked = 0

for (let ti = 0; ti < count; ti++) {
	// each Type's randomness is its own, so one can be generated alone
	state = seed * 1000003 + ti * 7919
	const g = genRoot()
	const inputs: unknown[] = fixedPool.map(clone)
	const env = new Map<string, G>()
	for (let i = 0; i < 36; i++) inputs.push(witness(g, env, 0))
	for (let i = 0; i < 26; i++) {
		inputs.push(
			new Variant(
				variantKinds[i % variantKinds.length],
				inputs[fixedPool.length + i]
			)
		)
	}
	if (onlyType !== undefined && ti !== onlyType) continue
	const source = code(g)
	const show = (ii: number) => {
		const input = inputs[ii]
		return `${input instanceof Variant ? `${input.kind} ` : ""}${ser(clone(input))}`
	}
	if (onlyType !== undefined) {
		console.log(`\tType: ${source}\n\tdata: ${show(onlyDatum)}`)
		break
	}
	let T: any
	try {
		T = type.raw(toDef(g, type) as never)
		// a deferred Type throws at its first read
		void T.expression
	} catch (e) {
		unparsed++
		const name = (e as Error)?.constructor?.name
		lines.push(
			oneLine(
				`${ti}\tBUILD ${name}: ${String((e as Error).message).slice(0, 200)}`
			)
		)
		if (name !== "ParseError") {
			problems.push(
				`Type ${ti} threw as it was defined: ${(e as Error).stack}\n\tType: ${source}`
			)
		}
		continue
	}
	lines.push(oneLine(`${ti}\tEXPR ${T.expression}`))
	const reported = new Set<string>()
	const report = (ii: number, kind: string, what: string) => {
		// once for each kind of thing a Type gets wrong
		if (reported.has(kind)) return
		reported.add(kind)
		problems.push(
			`Type ${ti} datum ${ii}: ${what}\n\tType: ${source}\n\tdata: ${show(ii)}`
		)
	}
	const n = inputs.length
	const first: string[] = []
	const start = (firstDatum * 7 + ti) % n
	for (let step = 0; step < n; step++) {
		const ii = (start + step) % n
		const data = clone(inputs[ii])
		const before = ser(data)
		// an odd run asks whether a Type allows data before it's called
		const coldAllows =
			firstDatum % 2 === 1 && step === 0 ?
				resultOf(() => T.allows(data))
			:	undefined
		first[ii] = resultOf(() => T(data))
		if (!inPlace && ser(data) !== before)
			report(ii, "mutated", `its data was written to: ${ser(data)}`)
		if (coldAllows !== undefined) {
			const allows = resultOf(() => T.allows(clone(inputs[ii])))
			// allows is of what a morph declares it takes, so it can be true of
			// data a call rejects, which compiled code discriminating by a
			// morph's input isn't
			if (
				allows !== coldAllows &&
				!(coldAllows === "OK true" && first[ii].startsWith("ERR"))
			) {
				report(
					ii,
					"coldAllows",
					`allows was ${coldAllows} before it compiled and ${allows} after`
				)
			}
		}
	}
	for (let ii = 0; ii < n; ii++) {
		checked++
		lines.push(`${ti}\t${ii}\t${first[ii]}`)
		const again = resultOf(() => T(clone(inputs[ii])))
		if (again !== first[ii]) {
			report(
				ii,
				"again",
				`its first pass gave ${first[ii]}\n\tand the next ${again}`
			)
		}
		if (
			first[ii].startsWith("THROW") &&
			!(inPlace && refusedWrite.test(first[ii]))
		)
			report(ii, "threw", `its call threw: ${first[ii]}`)
		const allows = resultOf(() => T.allows(clone(inputs[ii])))
		if (allows !== "OK true" && allows !== "OK false")
			report(ii, "allows", `allows gave ${allows}`)
		if (allows === "OK false" && first[ii].startsWith("OK")) {
			report(
				ii,
				"disallowed",
				`it doesn't allow data its call gave ${first[ii]} for`
			)
		}
		const standard = resultOf(() => {
			const result = T["~standard"].validate(clone(inputs[ii]))
			return result.issues ? issues : result.value
		})
		if (
			standard === `OK ${ser(issues)}` ?
				!first[ii].startsWith("ERR")
			:	standard !== first[ii]
		) {
			report(
				ii,
				"standard",
				`its call gave ${first[ii]}\n\tand ~standard.validate ${standard}`
			)
		}
	}
}

if (onlyType === undefined) {
	writeFileSync(outPath, lines.join("\n"))
	console.log(JSON.stringify({ unparsed, checked, problems }))
}
