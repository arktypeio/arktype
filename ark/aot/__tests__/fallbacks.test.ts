import { attest, contextualize } from "@ark/attest"
import {
	unionJsonSchemaWritersKey,
	writeDefaultJsonSchema,
	writeNullableJsonSchema,
	writeUnionJsonSchema,
	type BaseRoot,
	type ToJsonSchema
} from "arktype/schema"
import { type, type Type } from "arktype"
import {
	traceFallbacks,
	writeReplay
} from "arktype/internal/standalone/fallbacks.ts"
import {
	bakeInto,
	bakedJsonSchema,
	bakedJsonSchemaOptionsMessage,
	createValidatorWith,
	replayedJsonSchema,
	throwJsonSchemaError
} from "arktype/runtime"
import { precompile } from "./utils.ts"

// each level reuses the last twice, doubling the fallback's calls and the
// objects each call would record the state of
const traced = (levels: number) => {
	let t: Type<any> = type("string.trim")
	for (let i = 0; i < levels; i++) t = type({ a: t, b: t })
	const root = t.internal as BaseRoot
	return traceFallbacks(root, (fallback, writers) =>
		root.toJsonSchema({
			fallback,
			[unionJsonSchemaWritersKey]: writers
		} as never)
	)
}

// what a fallback holding each ctx it's passed reads at each call, then the result
const readsOf = (run: (fallback: (ctx: object) => object) => unknown) => {
	const held: object[] = []
	const reads: string[] = []
	const written = run(ctx => {
		held.push(ctx)
		reads.push(JSON.stringify(held))
		return { call: held.length }
	})
	return [...reads, JSON.stringify(written)]
}

contextualize(() => {
	it("traces a Type reusing another", () => {
		attest(traced(3)?.steps.length).equals(8)
	})

	it("refuses one reusing another too deep to read at each call", () => {
		attest(traced(12)).equals(undefined)
	}).timeout(60_000)

	it("replays what a writer changes after a call could read it", () => {
		const writeSchema = (fallback: (ctx: object) => object) => {
			const changing: Record<string, unknown> = { type: "object" }
			const unchanged = { type: "string" }
			const first = fallback({ code: "predicate", base: changing, unchanged })
			changing.late = "set"
			const second = fallback({ code: "predicate", base: changing })
			delete changing.late
			changing.result = first
			const third = fallback({ code: "predicate", base: changing, unchanged })
			changing.type = "array"
			return { changing, unchanged, second, third }
		}
		const trace = traceFallbacks(
			type("string").internal as BaseRoot,
			writeSchema as never
		)!
		const replay = writeReplay(
			trace,
			value => JSON.stringify(value),
			() => undefined,
			text => text
		)!
		const replayed = new Function(`return ${replay}`)() as (
			fallBack: (code: string, ctx: object) => object
		) => unknown
		attest(readsOf(fallback => replayed((_, ctx) => fallback(ctx)))).equals(
			readsOf(writeSchema)
		)
	})

	// the branch a predicate's fallback writes is only known as it's called,
	// so the replay writes the union again, discriminant and all
	it("replays a discriminated union whose branch is a fallback's", () => {
		const root = type({ kind: "'a'" })
			.narrow(() => true)
			.or({ kind: "'b'" }).internal as BaseRoot
		const write = (fallback: object, writers?: object) =>
			root.toJsonSchema({
				target: "openapi-3.0",
				fallback,
				...(writers && { [unionJsonSchemaWritersKey]: writers })
			} as never)
		const trace = traceFallbacks(root, write)!
		attest(
			trace.steps.map(step => ("write" in step ? step.write : null))
		).equals([null, "union"])
		const replay = writeReplay(
			trace,
			value => JSON.stringify(value),
			() => undefined,
			text => text
		)!
		const replayed = new Function("runtime", `return ${replay}`)({
			writeUnionJsonSchema,
			writeNullableJsonSchema
		}) as (fallBack: (code: string, ctx: object) => object) => unknown
		const predicate = (ctx: ToJsonSchema.PredicateContext) => ({
			...ctx.base,
			"x-checked": true
		})
		const replayedSchema = replayed((_, ctx) => predicate(ctx as never))
		attest(replayedSchema).equals(write({ predicate }))
		attest(replayedSchema).snap({
			oneOf: [
				{
					type: "object",
					properties: { kind: { type: "string", enum: ["a"] } },
					required: ["kind"],
					"x-checked": true
				},
				{
					type: "object",
					properties: { kind: { type: "string", enum: ["b"] } },
					required: ["kind"]
				}
			],
			discriminator: { propertyName: "kind" }
		})
	})

	it("leaves baseless length bounds unbaked instead of crashing replay tracing", () => {
		attest(() => type.schema({ notEqualLength: 1 }).toJsonSchema()).throws(
			"Unexpected JSON Schema input for notEqualLength: {}"
		)
		const { modules } = precompile(
			`import { type } from "arktype"
export const BareMin = type.schema({ minLength: 3 })
export const BareNotEq = type.schema({ notEqualLength: 1 })`,
			{},
			{ members: { toJsonSchema: true } }
		)
		const unbaked = [
			...Object.values(modules)
				.join("\n")
				.matchAll(/runtime\.throwUnbaked\((".*?[^\\]")\)/g)
		].map(([, reason]) => JSON.parse(reason))
		attest(
			unbaked.some(r =>
				r.includes("Unexpected JSON Schema input for minLength")
			)
		).equals(true)
		attest(
			unbaked.some(r =>
				r.includes("Unexpected JSON Schema input for notEqualLength")
			)
		).equals(true)
	})

	it("traces openapi-3.0 arrayPrefix fallback without reading items on the fallback result", () => {
		const T = type(["string", ["string", "=", "x"]])
		const root = T.internal as BaseRoot
		const trace = traceFallbacks(root, (fallback, writers) =>
			root.toJsonSchema({
				target: "openapi-3.0",
				fallback,
				[unionJsonSchemaWritersKey]: writers
			} as never)
		)
		attest(trace !== undefined).equals(true)
	})

	// whether a default beside a fallback's result is wrapped is the result's
	// to decide, so the replay asks again where arktype's own write would read it
	it("replays a default beside a fallback's $ref as arktype writes it", () => {
		const epoch = new Date(0)
		const handlers: Record<string, (ctx: { base: object }) => unknown> = {
			date: () => ({ $ref: "#/components/schemas/Date" }),
			defaultValue: () => "1970-01-01T00:00:00.000Z"
		}
		const written = (
			root: BaseRoot,
			target: ToJsonSchema.Target,
			by: typeof handlers = handlers
		) => {
			const direct = root.toJsonSchema({
				target,
				fallback: { ...by, default: (ctx: { base: object }) => ctx.base }
			} as never)
			const trace = traceFallbacks(root, (fallback, writers) =>
				root.toJsonSchema({
					target,
					fallback,
					[unionJsonSchemaWritersKey]: writers
				} as never)
			)!
			const replay = writeReplay(
				trace,
				value => JSON.stringify(value),
				() => undefined,
				text => text
			)!
			const replayed = new Function("runtime", `return ${replay}`)({
				writeUnionJsonSchema,
				writeNullableJsonSchema,
				writeDefaultJsonSchema
			}) as (
				fallBack: (code: string, ctx: { base: object }) => unknown
			) => unknown
			attest(
				replayed((code, ctx) => (by[code] ? by[code](ctx) : ctx.base))
			).equals(direct)
			return direct
		}
		const prop = type({ at: type("Date").default(() => epoch) })
			.internal as BaseRoot
		attest(written(prop, "openapi-3.0")).snap({
			type: "object",
			properties: {
				at: {
					allOf: [{ $ref: "#/components/schemas/Date" }],
					default: "1970-01-01T00:00:00.000Z"
				}
			}
		})
		attest(written(prop, "draft-07")).snap({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "object",
			properties: {
				at: {
					allOf: [{ $ref: "#/components/schemas/Date" }],
					default: "1970-01-01T00:00:00.000Z"
				}
			}
		})
		// draft-2020-12 reads a $ref's siblings
		attest(written(prop, "draft-2020-12")).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: {
				at: {
					$ref: "#/components/schemas/Date",
					default: "1970-01-01T00:00:00.000Z"
				}
			}
		})
		const element = type(["string", [type("Date"), "=", () => epoch]])
			.internal as BaseRoot
		attest(written(element, "draft-07")).snap({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "array",
			minItems: 1,
			items: [
				{ type: "string" },
				{
					allOf: [{ $ref: "#/components/schemas/Date" }],
					default: "1970-01-01T00:00:00.000Z"
				}
			],
			additionalItems: false
		})
		// a result that's no reference holds its default itself
		attest(
			written(prop, "openapi-3.0", {
				...handlers,
				date: () => ({ type: "string", format: "date-time" })
			})
		).snap({
			type: "object",
			properties: {
				at: {
					type: "string",
					format: "date-time",
					default: "1970-01-01T00:00:00.000Z"
				}
			}
		})
		// and a reference whose default has no JSON value isn't wrapped
		attest(
			written(prop, "openapi-3.0", {
				...handlers,
				defaultValue: () => undefined
			})
		).snap({
			type: "object",
			properties: { at: { $ref: "#/components/schemas/Date" } }
		})
	})

	it("handles undefined target and dialect options in bakedJsonSchema and replayedJsonSchema like arktype", () => {
		const def = () => ({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "string" as const
		})
		const draft07 = () => ({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "string" as const
		})
		const baked = bakedJsonSchema(def, [def, draft07, 0])
		const bakedIgnoringFallback = bakedJsonSchema(def, [def, draft07, 0], 1)
		const replayed = replayedJsonSchema(
			def,
			[def, draft07, 0],
			[
				0,
				fallBack => ({
					$schema: "http://json-schema.org/draft-07/schema#",
					...(fallBack("date", { code: "date", base: {} }) as object)
				}),
				0,
				fallBack => ({
					$schema: "https://json-schema.org/draft/2020-12/schema",
					...(fallBack("date", { code: "date", base: {} }) as object)
				})
			]
		)

		attest(baked({ target: undefined })).equals(def())
		attest(baked({ target: "draft-07", dialect: undefined })).equals(draft07())
		attest(baked({ fallback: undefined })).equals(def())
		attest(() => baked({ dialect: undefined })).throws(
			bakedJsonSchemaOptionsMessage
		)
		attest(() => baked({ target: undefined, dialect: undefined })).throws(
			bakedJsonSchemaOptionsMessage
		)
		attest(
			bakedIgnoringFallback({
				target: undefined,
				fallback: () => ({})
			})
		).equals(def())

		attest(replayed({ target: undefined })).equals(def())
		attest(replayed({ target: "draft-07", dialect: undefined })).equals(
			draft07()
		)
		attest(
			replayed({
				target: undefined,
				fallback: () => ({ type: "string", format: "date-time" })
			})
		).equals({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "string",
			format: "date-time"
		})
		attest(
			replayed({
				target: "draft-07",
				dialect: undefined,
				fallback: () => ({ type: "string", format: "date-time" })
			})
		).equals({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "string",
			format: "date-time"
		})
		attest(() => replayed({ dialect: undefined })).throws(
			bakedJsonSchemaOptionsMessage
		)
	})

	it("bakeInto only falls back to prior toJsonSchema on bakedJsonSchemaOptionsMessage", () => {
		const def = () => ({ type: "string" as const })
		const draft07 = () => ({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "string" as const
		})
		const validatorProto = Object.getPrototypeOf(
			createValidatorWith(
				(() => (d: unknown) => d) as never,
				[() => true, () => true] as never,
				""
			)
		)
		const makeValidator = (): {
			toJsonSchema: (opts?: Record<string, unknown>) => unknown
		} => Object.setPrototypeOf(() => {}, validatorProto)

		// falls back to prior when newer bake lacks a target
		const v1 = makeValidator()
		bakeInto(v1, { toJsonSchema: bakedJsonSchema(def, [0, draft07, 0]) })
		bakeInto(v1, { toJsonSchema: bakedJsonSchema(def, [def, 0, 0]) })
		attest(v1.toJsonSchema({ target: "draft-07" })).equals(draft07())

		// does not re-run user fallback or call prior when user fallback throws
		const v2 = makeValidator()
		let priorCalls = 0
		let fallbackCalls = 0
		bakeInto(v2, {
			toJsonSchema: (() => {
				priorCalls++
				return def()
			}) as never
		})
		bakeInto(v2, {
			toJsonSchema: replayedJsonSchema(
				def,
				[def, 0, 0],
				[
					0,
					0,
					0,
					fallBack => fallBack("date", { code: "date", base: {} }) as never
				]
			)
		})
		attest(() =>
			v2.toJsonSchema({
				fallback: () => {
					fallbackCalls++
					throw new Error("user fallback boom")
				}
			})
		).throws("user fallback boom")
		attest([fallbackCalls, priorCalls]).equals([1, 0])

		// does not swallow ToJsonSchemaError or fall back to prior
		const v3 = makeValidator()
		let v3PriorCalls = 0
		bakeInto(v3, {
			toJsonSchema: (() => {
				v3PriorCalls++
				return def()
			}) as never
		})
		bakeInto(v3, {
			toJsonSchema: bakedJsonSchema(
				() =>
					throwJsonSchemaError("date", "date unsupported", { code: "date" }),
				[0, 0, 0]
			)
		})
		attest(() => v3.toJsonSchema()).throws("date unsupported")
		attest(v3PriorCalls).equals(0)
	})
})
