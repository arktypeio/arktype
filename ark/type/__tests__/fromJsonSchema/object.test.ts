import { attest, contextualize } from "@ark/attest"
import { fromJsonSchema } from "arktype"

contextualize(() => {
	it("lists properties in output as the schema does", () => {
		const T = fromJsonSchema({
			type: "object",
			properties: { b: { type: "string" }, a: { type: "string" } },
			required: ["a"]
		}).onUndeclaredKey("delete")
		attest(Object.keys(T({ a: "a", b: "b", c: "c" }))).snap(["b", "a"])
	})

	it("properties & required", () => {
		attest(
			fromJsonSchema({
				type: "object",
				properties: { foo: { type: "string" }, bar: { type: "number" } },
				required: ["foo"]
			}).expression
		).snap("{ foo: string, bar?: number } & isNonArray")
		attest(
			fromJsonSchema({
				type: "object",
				properties: { foo: { type: "string" } },
				// @ts-expect-error
				required: ["bar"]
			}).expression
		).snap("{ bar: unknown, foo?: string } & isNonArray")
		attest(() =>
			fromJsonSchema({
				type: "object",
				properties: { foo: { type: "string" } },
				required: ["foo", "foo"]
			})
		).throws.snap(
			'ParseError: #/required must be an array of unique strings (was ["foo","foo"])'
		)
	})

	it("patternProperties", () => {
		const T = fromJsonSchema({
			type: "object",
			patternProperties: { "^[a-z]+$": { type: "string" } }
		})
		attest(T.expression).snap("{ [/^[a-z]+$/]: string } & isNonArray")
		// keys matching no pattern are allowed, since additionalProperties is unset
		attest(T.allows({ "123": 1 })).equals(true)
	})

	it("minProperties of 1 message", () => {
		const T = fromJsonSchema({ type: "object", minProperties: 1 })
		attest(() => T.assert({})).throws.snap(
			"TraversalError: must be an object with at least 1 property"
		)
	})

	it("required key declared by another branch", () => {
		const T = fromJsonSchema({
			type: "object",
			allOf: [
				{ properties: { foo: { type: "string" } } },
				{ required: ["foo"] }
			]
		})
		attest(T.infer).type.toString.snap("{ foo: string }")
		attest(T.expression).snap("{ foo: string } & isNonArray")
	})

	it("a key Object.prototype has is a property only if it's own", () => {
		const Optional = fromJsonSchema({
			type: "object",
			properties: { toString: { type: "string" } }
		})
		attest(Optional.expression).snap("{ [/^toString$/]: string } & isNonArray")
		attest(Optional.allows({})).equals(true)
		attest(Optional.allows({ toString: "a" })).equals(true)
		attest(Optional.allows({ toString: 1 })).equals(false)

		const Required = fromJsonSchema({
			type: "object",
			properties: { constructor: {} },
			required: ["constructor"]
		})
		attest(Required.allows({})).equals(false)
		attest(Required.allows({ constructor: 1 })).equals(true)
		attest(() => Required.assert({})).throws.snap(
			"TraversalError: must be an object with its own constructor"
		)

		// declared, so additionalProperties doesn't apply to it
		const Closed = fromJsonSchema(
			JSON.parse(
				'{ "properties": { "__proto__": { "type": "number" } }, "additionalProperties": false }'
			)
		)
		attest(Closed.allows(JSON.parse('{ "__proto__": 1 }'))).equals(true)
		attest(Closed.allows(JSON.parse('{ "__proto__": "a" }'))).equals(false)
		attest(Closed.allows({ a: 1 })).equals(false)
	})

	it("required keys of untyped branches", () => {
		const T = fromJsonSchema({
			type: "object",
			anyOf: [{ required: ["foo"] }, { required: ["bar"] }]
		})
		attest(T.infer).type.toString.snap("{ bar: unknown } | { foo: unknown }")
		attest(T.expression).snap(
			"{ bar: unknown } & isNonArray | { foo: unknown } & isNonArray"
		)
		attest(T.allows([])).equals(false)
	})

	it("rejects functions and round-trips through toJsonSchema", () => {
		const T = fromJsonSchema({ type: "object" })
		for (let pass = 0; pass < 2; pass++) {
			attest(T.allows({})).equals(true)
			attest(T.allows(Object.create(null))).equals(true)
			attest(T.allows([])).equals(false)
			attest(T.allows(() => {})).equals(false)
			attest(T.allows(function fn() {})).equals(false)
			attest(T.allows(class C {})).equals(false)
		}
		attest(() => T.assert(() => {})).throws.snap(
			"TraversalError: must be not an array or function"
		)
		attest(T.toJsonSchema()).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: {}
		})

		const WithProp = fromJsonSchema({
			type: "object",
			properties: { a: { type: "string" } },
			required: ["a"]
		})
		attest(WithProp.allows(Object.assign(() => {}, { a: "x" }))).equals(false)

		const ConstObj = fromJsonSchema({ const: { a: 1 } })
		attest(ConstObj.allows(Object.assign(() => {}, { a: 1 }))).equals(false)
	})

	it("round-trips Object.prototype keys in const, enum and required through toJsonSchema", () => {
		const CtorConst = fromJsonSchema({ const: { constructor: 1 } })
		const written = CtorConst.toJsonSchema()
		attest(written).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: { constructor: { type: "number", const: 1 } },
			required: ["constructor"],
			additionalProperties: false
		})
		const RoundTripped = fromJsonSchema(written)
		attest(RoundTripped.equals(CtorConst)).equals(true)
		attest(RoundTripped.allows({})).equals(false)
		attest(RoundTripped.allows({ constructor: 1 })).equals(true)
		attest(RoundTripped.allows({ constructor: Object })).equals(false)
		attest(RoundTripped.allows({ constructor: 1, extra: 2 })).equals(false)

		const oasWritten = CtorConst.toJsonSchema({ target: "openapi-3.0" })
		attest(oasWritten).snap({
			type: "object",
			properties: { constructor: { type: "number", enum: [1] } },
			required: ["constructor"],
			additionalProperties: false
		})
		attest(fromJsonSchema(oasWritten).equals(CtorConst)).equals(true)

		const EnumProto = fromJsonSchema({
			enum: [{ constructor: 1 }, { toString: "x" }]
		})
		const enumWritten = EnumProto.toJsonSchema()
		attest(fromJsonSchema(enumWritten).equals(EnumProto)).equals(true)

		const protoPayload = JSON.parse('{"__proto__":{"a":1}}')
		const ProtoConst = fromJsonSchema({ const: protoPayload })
		const protoWritten = ProtoConst.toJsonSchema()
		const ProtoRoundTripped = fromJsonSchema(protoWritten)
		attest(ProtoRoundTripped.toJsonSchema()).equals(protoWritten)
		attest(ProtoConst.extends(ProtoRoundTripped)).equals(true)
		attest(ProtoRoundTripped.allows(protoPayload)).equals(true)
		attest(ProtoRoundTripped.allows({})).equals(false)
		attest(
			ProtoConst.allows(
				Object.defineProperty({}, "__proto__", {
					value: Object.create({ a: 1 }),
					enumerable: true
				})
			)
		).equals(false)
	})

	it("enforces own keys in const objects and round-trips through toJsonSchema", () => {
		const ConstObj = fromJsonSchema({ const: { a: 1, b: { c: 2 } } })
		for (let pass = 0; pass < 3; pass++) {
			attest(ConstObj.allows({ a: 1, b: { c: 2 } })).equals(true)
			attest(
				ConstObj.allows(
					Object.assign(Object.create(null), {
						a: 1,
						b: Object.assign(Object.create(null), { c: 2 })
					})
				)
			).equals(true)
			attest(
				ConstObj.allows(
					Object.assign(Object.create({ a: 1 }), { a: 1, b: { c: 2 } })
				)
			).equals(true)
			attest(ConstObj.allows(Object.create({ a: 1, b: { c: 2 } }))).equals(
				false
			)
			attest(
				ConstObj.allows(Object.assign(Object.create({ b: { c: 2 } }), { a: 1 }))
			).equals(false)
			attest(ConstObj.allows({ a: 1, b: Object.create({ c: 2 }) })).equals(
				false
			)
		}
		attest(ConstObj.toJsonSchema()).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: {
				a: { type: "number", const: 1 },
				b: {
					type: "object",
					properties: { c: { type: "number", const: 2 } },
					required: ["c"],
					additionalProperties: false
				}
			},
			required: ["a", "b"],
			additionalProperties: false
		})
	})

	it("scales for an enum of objects that differ in a nested value", function () {
		// 0.6s as it is, and 10.5s on a CI runner where each root is bound to
		// units precompiled for others (pnpm testCache), past mocha's default
		this?.timeout?.(30_000)
		// each pair is told apart at the nested unit it first differs at rather
		// than intersected, which took 2000 values 19s
		const NestedEnum = fromJsonSchema({
			enum: Array.from({ length: 2000 }, (_, i) => ({
				kind: "ref",
				meta: { ref: { id: i } }
			}))
		})
		// and since that's all they differ in, they union to one branch
		attest(NestedEnum.internal.branches.length).equals(1)
		for (let pass = 0; pass < 3; pass++) {
			attest(
				NestedEnum.allows({ kind: "ref", meta: { ref: { id: 1999 } } })
			).equals(true)
			attest(
				NestedEnum.allows({ kind: "ref", meta: { ref: { id: 2000 } } })
			).equals(false)
			attest(
				NestedEnum.allows({ kind: "ref", meta: { ref: { id: 0, extra: 0 } } })
			).equals(false)
		}
	})

	it("scales linearly for large object enums", () => {
		const LargeEnum = fromJsonSchema({
			enum: Array.from({ length: 1000 }, (_, i) => ({
				id: i,
				name: `item${i}`
			}))
		})
		for (let pass = 0; pass < 3; pass++) {
			attest(LargeEnum.allows({ id: 0, name: "item0" })).equals(true)
			attest(LargeEnum.allows({ id: 999, name: "item999" })).equals(true)
			attest(LargeEnum.allows({ id: 0, name: "item1" })).equals(false)
			attest(LargeEnum.allows({ id: 1000, name: "item1000" })).equals(false)
			attest(LargeEnum.allows(Object.create({ id: 0, name: "item0" }))).equals(
				false
			)
		}
		const enumDisc =
			LargeEnum.internal.is("union") ? LargeEnum.internal.discriminant : null
		attest(enumDisc?.kind).equals("unit")
		attest(enumDisc?.path).equals(["id"])

		// objects differing in a single property collapse in one pass
		const SinglePropEnum = fromJsonSchema({
			enum: Array.from({ length: 1000 }, (_, i) => ({ id: i, tag: "same" }))
		})
		attest(SinglePropEnum.internal.branches.length).equals(1)
		for (let pass = 0; pass < 3; pass++) {
			attest(SinglePropEnum.allows({ id: 0, tag: "same" })).equals(true)
			attest(SinglePropEnum.allows({ id: 999, tag: "same" })).equals(true)
			attest(SinglePropEnum.allows({ id: 1000, tag: "same" })).equals(false)
			attest(
				SinglePropEnum.allows(Object.create({ id: 0, tag: "same" }))
			).equals(false)
		}

		// distinct-key closed objects split by key-set and skip quadratic discrimination
		const DistinctKeysEnum = fromJsonSchema({
			enum: Array.from({ length: 1000 }, (_, i) => ({ [`k${i}`]: i }))
		})
		attest(DistinctKeysEnum.internal.branches.length).equals(1000)
		attest(DistinctKeysEnum.allows({ k0: 0 })).equals(true)
		attest(DistinctKeysEnum.allows({ k999: 999 })).equals(true)
		attest(DistinctKeysEnum.allows({ k0: 1 })).equals(false)
		attest(DistinctKeysEnum.allows(Object.create({ k0: 0 }))).equals(false)

		// multi-field Cartesian object enums merge non-overlapping groups in one pass
		const CartesianEnum = fromJsonSchema({
			enum: Array.from({ length: 1000 }, (_, i) => ({
				kind: "x",
				a: i % 25,
				b: Math.floor(i / 25)
			}))
		})
		attest(CartesianEnum.internal.branches.length).equals(1)
		attest(CartesianEnum.allows({ kind: "x", a: 24, b: 39 })).equals(true)
		attest(CartesianEnum.allows({ kind: "x", a: 25, b: 0 })).equals(false)
		attest(
			CartesianEnum.allows(Object.create({ kind: "x", a: 0, b: 0 }))
		).equals(false)
	})

	it("ignores removed draft-07 dependencies under explicit draft 2020-12", () => {
		const Draft2020 = fromJsonSchema({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			dependencies: { a: ["b"], c: { required: ["d"] } },
			dependentRequired: { x: ["y"] }
		})
		attest(Draft2020.allows({ a: 1 })).equals(true)
		attest(Draft2020.allows({ c: 1 })).equals(true)
		attest(Draft2020.allows({ x: 1 })).equals(false)
		attest(Draft2020.allows({ x: 1, y: 2 })).equals(true)

		// non-object dependencies is treated as an unknown annotation in 2020-12
		attest(
			fromJsonSchema({
				$schema: "https://json-schema.org/draft/2020-12/schema",
				type: "object",
				dependencies: "annotation"
			}).allows({ a: 1 })
		).equals(true)

		// draft-07 and unversioned schemas still enforce dependencies
		const Draft07 = fromJsonSchema({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "object",
			dependencies: { a: ["b"] }
		})
		attest(Draft07.allows({ a: 1 })).equals(false)
		attest(Draft07.allows({ a: 1, b: 2 })).equals(true)

		const Unversioned = fromJsonSchema({
			type: "object",
			dependencies: { a: ["b"] }
		})
		attest(Unversioned.allows({ a: 1 })).equals(false)
		attest(Unversioned.allows({ a: 1, b: 2 })).equals(true)
	})
})
