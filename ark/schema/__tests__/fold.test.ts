import { attest, contextualize } from "@ark/attest"
import {
	intrinsic,
	rootSchema,
	schemaScope,
	writeCyclicFoldMessage,
	type AliasNode,
	type BaseNode,
	type BaseRoot,
	type DeepNodeFoldHandlers,
	type Intersection,
	type KeyOrKeyNode,
	type nodeOfKind,
	type RootKind
} from "@ark/schema"

contextualize(() => {
	const compileSql = (root: BaseRoot): string =>
		root.fold({
			domain: ({ domain }) =>
				domain === "string" ? "TEXT"
				: domain === "number" ? "DOUBLE PRECISION"
				: domain === "bigint" ? "NUMERIC"
				: "JSONB",
			proto: ({ proto }) =>
				proto === Date ? "TIMESTAMPTZ"
				: proto === Uint8Array ? "BYTEA"
				: "JSONB",
			unit: ({ unit }) =>
				unit === null || unit === undefined ? "NULL"
				: typeof unit === "string" ? "TEXT"
				: typeof unit === "boolean" ? "BOOL"
				: typeof unit === "number" ?
					Number.isInteger(unit) ?
						"INT8"
					:	"DOUBLE PRECISION"
				: typeof unit === "bigint" ? "NUMERIC"
				: "JSONB",
			union: ({ branches }) => {
				if (!branches.length) return "NEVER"
				const nonNull = branches.filter(b => b !== "NULL")
				if (!nonNull.length) return "NULL"
				return nonNull.every(b => b === nonNull[0]) ? nonNull[0] : "JSONB"
			},
			intersection: (inner, ctx) => {
				attest<Intersection.Node>(ctx.node)
				if (ctx.node.isUnknown()) return "JSONB"
				if (
					ctx.node.inner.domain?.domain === "number" &&
					ctx.node.inner.divisor?.rule === 1
				)
					return "INT8"
				if (ctx.node.inner.proto?.proto === Array && inner.structure)
					return `${inner.structure}[]`
				return inner.structure ?? inner.domain ?? inner.proto ?? "JSONB"
			},
			structure: ({ required, optional, sequence }) => {
				if (sequence) return sequence
				const cols = [...(required ?? []), ...(optional ?? [])]
				return cols.length ? `ROW(${cols.join(", ")})` : "JSONB"
			},
			required: ({ key, value }) => `${String(key)} ${value} NOT NULL`,
			optional: ({ key, value }) => `${String(key)} ${value}`,
			sequence: ({ variadic }) => variadic ?? "JSONB",
			default: () => "JSONB"
		})

	it("compiles schemas directly to SQL strings with inferred out type", () => {
		const str = compileSql(rootSchema("string"))
		attest<string>(str).snap("TEXT")
		attest(compileSql(rootSchema({ domain: "number", divisor: 1 }))).snap(
			"INT8"
		)
		attest(compileSql(rootSchema(["string", { unit: null }]))).snap("TEXT")
		attest(compileSql(rootSchema([{ unit: "a" }, { unit: "b" }]))).snap("TEXT")
		attest(compileSql(rootSchema({ proto: Array, sequence: "string" }))).snap(
			"TEXT[]"
		)
		attest(
			compileSql(
				rootSchema({
					domain: "object",
					required: [{ key: "id", value: "string" }],
					optional: [{ key: "count", value: { domain: "number", divisor: 1 } }]
				})
			)
		).snap("ROW(id TEXT NOT NULL, count INT8)")
		attest(compileSql(intrinsic.unknown)).snap("JSONB")
		attest(compileSql(intrinsic.never)).snap("NEVER")
	})

	it("supports discriminated function mapper with automatic narrowing", () => {
		const kinds: string[] = []
		const count = rootSchema({
			domain: "object",
			required: [{ key: "a", value: "string" }]
		}).fold<number>(folded => {
			kinds.push(folded.kind)
			if (folded.kind === "intersection")
				return 1 + (folded.inner.domain ?? 0) + (folded.inner.structure ?? 0)
			if (folded.kind === "structure")
				return 1 + (folded.inner.required?.reduce((a, b) => a + b, 0) ?? 0)
			if (folded.kind === "required") return 1 + folded.inner.value
			return 1
		})
		attest<number>(count).snap(5)
		attest(kinds).snap([
			"domain",
			"domain",
			"required",
			"structure",
			"intersection"
		])
	})

	it("tracks path across props, index signatures, and sequences", () => {
		const paths: string[] = []
		rootSchema({
			domain: "object",
			required: [
				{
					key: "items",
					value: {
						proto: Array,
						sequence: {
							prefix: ["string"],
							defaultables: [["number", 0]]
						}
					}
				}
			],
			index: [{ signature: "symbol", value: intrinsic.boolean }]
		}).fold({
			domain: ({ domain }, ctx) => {
				paths.push(`${ctx.path.map(String).join(".")}:${domain}`)
				return domain
			},
			unit: ({ unit }, ctx) => {
				paths.push(`${ctx.path.map(String).join(".")}:${String(unit)}`)
				return String(unit)
			},
			sequence: ({ prefix, defaultables }) =>
				`[${[...(prefix ?? []), ...(defaultables?.map(([v, d]) => `${v}=${String(d)}`) ?? [])].join(",")}]`,
			default: () => ""
		})
		attest(paths).snap([
			":object",
			"items.Type</^(?:0|[1-9]\\d*)$/>:number",
			"items.Type</^(?:0|[1-9]\\d*)$/>:string",
			"Type<symbol>:symbol",
			"Type<symbol>:false",
			"Type<symbol>:true"
		])
	})

	it("handles aliases, throughAliases: false, and cyclic onCycle", () => {
		const $ = schemaScope({
			id: "string",
			user: {
				domain: "object",
				required: [{ key: "id", value: "$id" }]
			},
			node: {
				domain: "object",
				required: [{ key: "value", value: "string" }],
				optional: [{ key: "next", value: ["$node", { unit: null }] }]
			}
		})

		// non-cyclic alias unfolds transparently by default
		attest(compileSql($.resolveRoot("user"))).snap("ROW(id TEXT NOT NULL)")

		// throughAliases: false dispatches directly to alias handler
		const refs: string[] = []
		$.resolveRoot("node").fold(
			{
				alias: (_inner, ctx) => {
					attest<AliasNode>(ctx.node)
					refs.push(ctx.node.expression)
					return ctx.node.expression
				},
				default: () => ""
			},
			{ throughAliases: false }
		)
		attest(refs).snap(["$node | null"])

		// cyclic alias throws without onCycle (without double-unrolling)
		const nodeRoot = $.resolveRoot("node")
		attest(() => compileSql(nodeRoot)).throws(
			writeCyclicFoldMessage(nodeRoot.expression)
		)

		// cyclic alias uses onCycle cleanly (union-wrapped direct cycle)
		let cyclicVisits = 0
		const cyclicSql = nodeRoot.fold(
			{
				domain: ({ domain }) => (domain === "string" ? "TEXT" : "JSONB"),
				unit: ({ unit }) => (unit === null ? "NULL" : "JSONB"),
				union: ({ branches }) => branches.filter(b => b !== "NULL").join(" | "),
				intersection: inner => inner.structure ?? inner.domain ?? "JSONB",
				structure: ({ required, optional }) => {
					cyclicVisits++
					return `ROW(${[...(required ?? []), ...(optional ?? [])].join(", ")})`
				},
				required: ({ key, value }) => `${String(key)} ${value}`,
				optional: ({ key, value }) => `${String(key)}? ${value}`,
				default: () => "JSONB"
			},
			{
				onCycle: (node, ctx) => {
					attest<BaseNode>(node)
					attest<BaseNode>(ctx.node)
					return "SELF"
				}
			}
		)
		attest(cyclicSql).snap("ROW(value TEXT, next? SELF)")
		attest(cyclicVisits).snap(1)
	})

	it("memoizes shared DAG nodes when memoize: true and preserves undefined/null outputs", () => {
		const shared = rootSchema({ domain: "string", minLength: 1 })
		const root = rootSchema({
			domain: "object",
			required: [
				{ key: "a", value: shared },
				{ key: "b", value: shared }
			]
		})

		let unmemoized = 0
		root.fold({
			minLength: () => {
				unmemoized++
				return undefined
			},
			default: () => undefined
		})
		attest(unmemoized).snap(2)

		let memoized = 0
		const res = root.fold<undefined>(
			{
				minLength: () => {
					memoized++
					return undefined
				},
				default: () => undefined
			},
			{ memoize: true }
		)
		attest(memoized).snap(1)
		attest(res).snap(undefined)
	})

	it("supports before short-circuiting without descending into children", () => {
		let visitedChildren = 0
		const tagged = rootSchema({
			domain: "object",
			required: [{ key: "a", value: "string" }],
			meta: { description: "JSONB_TAG" }
		})

		const out = tagged.fold(
			{
				required: () => {
					visitedChildren++
					return "visited"
				},
				default: () => "default"
			},
			{
				before: (node, descend, ctx) => {
					attest(ctx.node).equals(node)
					if (node.meta.description === "JSONB_TAG") return "SHORT_CIRCUIT"
					const inner = descend()
					attest(ctx.node).equals(node)
					return inner
				}
			}
		)
		attest(out).snap("SHORT_CIRCUIT")
		attest(visitedChildren).snap(0)
	})

	it("folds morph pipelines respecting throughMorphs", () => {
		const parseNum = (s: string) => Number(s)
		const morphed = rootSchema({
			in: "string",
			morphs: [parseNum, rootSchema("number")]
		})

		const withPiped = morphed.fold({
			domain: ({ domain }) => domain,
			morph: ({ morphs }) =>
				morphs
					.map(step => (typeof step === "function" ? "fn" : step))
					.join(" -> "),
			default: () => ""
		})
		attest(withPiped).snap("string -> fn -> number")

		const withoutPiped = morphed.fold(
			{
				domain: ({ domain }) => domain,
				morph: ({ morphs }) =>
					morphs
						.map(step => (typeof step === "function" ? "fn" : step))
						.join(" -> "),
				default: () => ""
			},
			{ throughMorphs: false }
		)
		attest(withoutPiped).snap("string -> fn")
	})

	it("memoizes closed cyclic nodes without poisoning intermediate ancestor-dependent unions", () => {
		const $ = schemaScope({
			tree: {
				domain: "object",
				required: [{ key: "v", value: "string" }],
				optional: [{ key: "next", value: ["$tree", { unit: null }] }]
			},
			pair: {
				domain: "object",
				required: [
					{ key: "left", value: "$tree" },
					{ key: "right", value: "$tree" }
				]
			},
			pairWithNullable: {
				domain: "object",
				required: [
					{ key: "a", value: "$tree" },
					{ key: "b", value: ["$tree", { unit: null }] }
				]
			}
		})

		let treeStructs = 0
		const foldTree = (root: BaseRoot, memoize: boolean) =>
			root.fold(
				{
					domain: ({ domain }) => (domain === "string" ? "TEXT" : "JSONB"),
					unit: ({ unit }) => (unit === null ? "NULL" : "JSONB"),
					union: ({ branches }) => branches.join("|"),
					intersection: inner => inner.structure ?? inner.domain ?? "JSONB",
					structure: ({ required, optional }) => {
						const cols = [...(required ?? []), ...(optional ?? [])]
						if (cols[0]?.startsWith("v:")) treeStructs++
						return `{${cols.join(",")}}`
					},
					required: ({ key, value }) => `${String(key)}:${value}`,
					optional: ({ key, value }) => `${String(key)}?:${value}`,
					default: () => "JSONB"
				},
				{ memoize, onCycle: () => "SELF" }
			)

		// closed `tree` is memoized across both fields
		attest(foldTree($.resolveRoot("pair"), true)).snap(
			"{left:{v:TEXT,next?:SELF|NULL},right:{v:TEXT,next?:SELF|NULL}}"
		)
		attest(treeStructs).snap(1)

		// entering the cycle from `$tree | null` in `b` matches `memoize: false` bit-for-bit
		const pairWithNullable = $.resolveRoot("pairWithNullable")
		const unmemoized = foldTree(pairWithNullable, false)
		attest(foldTree(pairWithNullable, true)).equals(unmemoized)
	})

	it("handles direct alias cycles and mutually recursive cycles", () => {
		const $ = schemaScope({
			linked: {
				domain: "object",
				optional: [{ key: "next", value: "$linked" }]
			},
			even: {
				domain: "object",
				optional: [{ key: "odd", value: "$odd" }]
			},
			odd: {
				domain: "object",
				optional: [{ key: "even", value: "$even" }]
			}
		})

		let sawAliasCycle = false
		const linked = $.resolveRoot("linked").fold(
			{
				intersection: inner => inner.structure ?? "JSONB",
				structure: ({ optional }) => `{${(optional ?? []).join(",")}}`,
				optional: ({ key, value }) => `${String(key)}?:${value}`,
				default: () => "JSONB"
			},
			{
				onCycle: node => {
					sawAliasCycle = node.is("alias")
					return `REF(${node.expression})`
				}
			}
		)
		attest(sawAliasCycle).snap(true)
		attest(linked).snap("{next?:REF($linked)}")

		// mutual cycles produce identical output with memoize: true vs memoize: false
		const both = $.resolveRoot("even").and(
			rootSchema({
				domain: "object",
				required: [
					{ key: "e", value: $.resolveRoot("even") },
					{ key: "o", value: $.resolveRoot("odd") },
					{ key: "e2", value: $.resolveRoot("even") }
				]
			})
		)
		const mutualHandlers: DeepNodeFoldHandlers<string> = {
			intersection: inner => inner.structure ?? "JSONB",
			structure: ({ required, optional }) =>
				`{${[...(required ?? []), ...(optional ?? [])].join(",")}}`,
			required: ({ key, value }) => `${String(key)}:${value}`,
			optional: ({ key, value }) => `${String(key)}?:${value}`,
			default: () => "JSONB"
		}
		const mutualUnmemo = both.fold(mutualHandlers, {
			memoize: false,
			onCycle: node => `REF(${node.expression})`
		})
		const mutualMemo = both.fold(mutualHandlers, {
			memoize: true,
			onCycle: node => `REF(${node.expression})`
		})
		attest(mutualMemo).equals(mutualUnmemo)
	})

	it("supports ctx.fold for declaredOut, selective alias unfolding, and lazy cycle tracking", () => {
		const $ = schemaScope({
			cyclic: {
				domain: "object",
				required: [{ key: "v", value: "string" }],
				optional: [{ key: "next", value: "$cyclic" }]
			}
		})
		const cyclicRoot = $.resolveRoot("cyclic")

		// morph whose own head has no alias, but declaredOut is cyclic
		const parseCyclic = rootSchema({
			in: "string",
			morphs: [() => ({ v: "a" })],
			declaredOut: cyclicRoot
		})
		const outSql = parseCyclic.fold(
			{
				domain: ({ domain }) => (domain === "string" ? "TEXT" : "JSONB"),
				morph: ({ declaredOut }, ctx) => {
					attest<(node: BaseNode) => string>(ctx.fold)
					return declaredOut ? ctx.fold(declaredOut) : "JSONB"
				},
				intersection: inner => inner.structure ?? inner.domain ?? "JSONB",
				structure: ({ required, optional }) =>
					`{${[...(required ?? []), ...(optional ?? [])].join(",")}}`,
				required: ({ key, value }) => `${String(key)}:${value}`,
				optional: ({ key, value }) => `${String(key)}?:${value}`,
				default: () => "JSONB"
			},
			{ onCycle: () => "SELF", memoize: true }
		)
		attest(outSql).snap("{v:TEXT,next?:SELF}")

		// selective alias unfolding with throughAliases: false via ctx.fold(resolution)
		const unfolded = cyclicRoot.fold(
			{
				domain: ({ domain }) => (domain === "string" ? "TEXT" : "JSONB"),
				alias: (_inner, ctx) => ctx.fold(ctx.node.resolution),
				intersection: inner => inner.structure ?? inner.domain ?? "JSONB",
				structure: ({ required, optional }) =>
					`{${[...(required ?? []), ...(optional ?? [])].join(",")}}`,
				required: ({ key, value }) => `${String(key)}:${value}`,
				optional: ({ key, value }) => `${String(key)}?:${value}`,
				default: () => "JSONB"
			},
			{ throughAliases: false, onCycle: () => "SELF" }
		)
		attest(unfolded).snap("{v:TEXT,next?:SELF}")
	})

	it("preserves falsy outputs and folds all sequence slots and constraint nodes", () => {
		const falsySchema = rootSchema({
			domain: "object",
			required: [
				{ key: "n", value: { unit: null } },
				{ key: "z", value: "number" },
				{ key: "f", value: "string" }
			]
		})
		const falsyOut = falsySchema.fold<unknown>(
			{
				unit: () => null,
				domain: ({ domain }) =>
					domain === "number" ? 0
					: domain === "string" ? false
					: "",
				required: ({ key, value }) => [key, value],
				structure: ({ required }) =>
					Object.fromEntries((required ?? []) as [string, unknown][]),
				intersection: ({ structure }) => structure,
				default: () => ""
			},
			{ memoize: true }
		)
		attest(falsyOut).snap({ n: null, z: 0, f: false })

		const tuple = rootSchema({
			proto: Array,
			sequence: {
				prefix: ["string"],
				variadic: "number",
				postfix: ["bigint"]
			}
		})
		const tupleStr = tuple.fold({
			domain: ({ domain }) => domain,
			sequence: ({ prefix, variadic, postfix }) =>
				`[${[...(prefix ?? []), ...(variadic ? [`...${variadic}[]`] : []), ...(postfix ?? [])].join(", ")}]`,
			structure: ({ sequence }) => sequence ?? "{}",
			intersection: ({ structure }) => structure ?? "unknown",
			default: () => "?"
		})
		attest(tupleStr).snap("[string, ...number[], bigint]")

		// folding a constraint node directly pushes and pops its own path key
		const prop = falsySchema.assertIs("intersection").structure!.props[0]
		const propPath = prop.fold({
			domain: (_inner, ctx) => ctx.path.map(String).join("."),
			required: ({ value }) => value,
			default: () => ""
		})
		attest(propPath).snap("f")
	})

	it("restores ctx.node and ctx.path when before catches an error from descend", () => {
		const obj = rootSchema({
			domain: "object",
			required: [{ key: "bad", value: "string" }]
		})
		const observed: string[] = []
		const res = obj.fold(
			{
				domain: ({ domain }) => {
					if (domain === "string") throw new Error("boom")
					return domain
				},
				default: () => "ok"
			},
			{
				before: (node, descend, ctx) => {
					if (node.is("required")) {
						try {
							return descend()
						} catch {
							observed.push(
								`${ctx.node.kind}:${ctx.path.map(String).join(".")}`
							)
							return "recovered"
						}
					}
					return descend()
				}
			}
		)
		attest(res).snap("ok")
		attest(observed).snap(["required:bad"])
	})

	it("requires either all kinds or a default handler and preserves union FoldedInner in default", () => {
		const check = (h: DeepNodeFoldHandlers<string>) => h
		// @ts-expect-error incomplete handler map without default
		check({ domain: () => "ok" })

		// exhaustive handler map compiles without `default` and narrows every kind
		const exhaustive: DeepNodeFoldHandlers<string> = {
			alias: ({ reference }) => reference,
			domain: ({ domain }) => domain,
			unit: ({ unit }) => String(unit),
			proto: ({ proto }) => proto.name,
			union: ({ branches }) => branches.join(" | "),
			morph: ({ morphs }) =>
				morphs.map(m => (typeof m === "function" ? "fn" : m)).join(" -> "),
			intersection: inner => inner.structure ?? inner.domain ?? "unknown",
			sequence: ({ variadic }) => variadic ?? "[]",
			divisor: ({ rule }) => `%${rule}`,
			required: ({ key, value }) => `${String(key)}:${value}`,
			optional: ({ key, value }) => `${String(key)}?:${value}`,
			index: ({ signature, value }) => `[${signature}]:${value}`,
			pattern: ({ rule }) => `/${rule}/`,
			predicate: () => "pred",
			structure: ({ required }) => `{${(required ?? []).join(",")}}`,
			min: ({ rule }) => `>=${rule}`,
			max: ({ rule }) => `<=${rule}`,
			minLength: ({ rule }) => `len>=${rule}`,
			maxLength: ({ rule }) => `len<=${rule}`,
			exactLength: ({ rule }) => `len==${rule}`,
			before: ({ rule }) => `<=${rule.toISOString()}`,
			after: ({ rule }) => `>=${rule.toISOString()}`,
			notEqual: ({ rule }) => `!=${String(rule)}`,
			notEqualLength: ({ rule }) => `len!=${rule}`
		}
		attest(
			rootSchema({ domain: "string", minLength: 1 }).fold(exhaustive)
		).snap("string")

		// headless morph (no input schema) with piped root respects throughMorphs
		const headless = rootSchema({
			morphs: [(x: unknown) => String(x), rootSchema("string")]
		})
		attest(headless.fold(exhaustive)).snap("fn -> string")
		attest(headless.fold(exhaustive, { throughMorphs: false })).snap("fn")

		// cyclic piped morph terminates via onCycle when throughMorphs is true
		const $ = schemaScope({
			loop: {
				in: "string",
				morphs: [(s: string) => s, "$loop"]
			}
		})
		attest(
			$.resolveRoot("loop").fold(exhaustive, {
				onCycle: node => `REF(${node.expression})`
			})
		).snap("string -> fn -> REF($loop)")

		rootSchema("string").fold<string>({
			default: (inner, ctx) => {
				attest<readonly KeyOrKeyNode[]>(ctx.path)
				if ("domain" in inner) attest<string>(inner.domain)
				if ("key" in inner) attest<PropertyKey>(inner.key)
				return ctx.node.expression
			}
		})
	})

	it("supports narrowed kind-handler maps in transform with null return inference", () => {
		const obj = rootSchema({
			domain: "object",
			required: [{ key: "a", value: "string" }],
			optional: [{ key: "b", value: "number", default: 0 }]
		})

		// non-null handler map infers non-null return type
		const strict = obj.transform({
			structure: inner => ({ ...inner, undeclared: "reject" })
		})
		attest<nodeOfKind<RootKind>>(strict)
		attest(strict.json).snap({
			domain: "object",
			required: [{ key: "a", value: "string" }],
			optional: [{ key: "b", value: "number", default: 0 }],
			undeclared: "reject"
		})

		// null-returning handler map widens return type to include null
		const pruned = rootSchema(["string", { unit: null }]).transform({
			unit: () => null
		})
		attest<nodeOfKind<RootKind> | null>(pruned)
		attest(pruned?.expression).snap("string")
	})
})
