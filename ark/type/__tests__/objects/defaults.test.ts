import { attest, contextualize } from "@ark/attest"
import {
	registeredReference,
	writeNonPrimitiveNonFunctionDefaultValueMessage
} from "@ark/schema"
import {
	deepClone,
	writeInvalidDateMessage,
	writeMalformedNumericLiteralMessage
} from "@ark/util"
import { scope, type } from "arktype"
import type { Default, Out, To } from "arktype/internal/attributes.ts"
import { shallowDefaultableMessage } from "arktype/internal/parser/ast/validate.ts"
import { invalidDefaultableKeyKindMessage } from "arktype/internal/parser/property.ts"
import { writeNonLiteralDefaultMessage } from "arktype/internal/parser/shift/operator/default.ts"
import { writeUnexpectedCharacterMessage } from "arktype/internal/parser/shift/operator/operator.ts"

contextualize(() => {
	describe("parsing and traversal", () => {
		it("base", () => {
			const fnDefaultTo5 = () => 5 as const
			const O = type({
				a: "string",
				foo: "number = 5",
				bar: ["number", "=", 5],
				baz: ["number", "=", fnDefaultTo5]
			})

			attest(O.t).type.toString.snap(`{
	a: string
	foo: Default<number, 5>
	bar: Default<number, 5>
	baz: Default<number, 5>
}`)
			attest<{
				a: string
				foo?: number
				bar?: number
				baz?: number
			}>(O.inferIn)
			attest<{ a: string; foo: number; bar: number; baz: number }>(O.infer)

			attest(O.json).snap({
				required: [{ key: "a", value: "string" }],
				optional: [
					{ default: 5, key: "bar", value: "number" },
					{
						default: registeredReference(fnDefaultTo5),
						key: "baz",
						value: "number"
					},
					{ default: 5, key: "foo", value: "number" }
				],
				domain: "object"
			})

			attest(O({ a: "", foo: 4, bar: 4, baz: 4 })).equals({
				a: "",
				foo: 4,
				bar: 4,
				baz: 4
			})
			attest(O({ a: "" })).equals({ a: "", foo: 5, bar: 5, baz: 5 })
			attest(O({ bar: 4 }).toString()).snap("a must be a string (was missing)")
			attest(O({ a: "", bar: "" }).toString()).snap("bar must be a number")
		})

		// https://github.com/arktypeio/arktype/issues/1335
		it("jitless", () => {
			const types = type.module(
				{
					foo: {
						test: "string = 'test'"
					}
				},
				{ jitless: true }
			)

			attest(types.foo({})).equals({ test: "test" })
			attest(types.foo({ test: "provided" })).equals({ test: "provided" })
		})

		it("-0", () => {
			const T = type({
				negativeZero: ["number", "=", -0]
			})
			attest(Object.is(T.assert({}).negativeZero, -0)).equals(true)
		})

		it("unions are defaultable", () => {
			const O = type({
				boo: "boolean = false"
			})
			// this should not distribute to Default<true, true> | Default<false, true>
			attest(O).type.toString.snap("Type<{ boo: Default<boolean, false> }, {}>")
			attest(O.json).snap({
				optional: [
					{
						default: false,
						key: "boo",
						value: [{ unit: false }, { unit: true }]
					}
				],
				domain: "object"
			})

			attest(O({})).snap({ boo: false })
			attest(O({ boo: true })).snap({ boo: true })
			attest(O({ boo: 5 }).toString()).snap("boo must be boolean")
		})

		it("validated default in scope", () => {
			const types = scope({
				specialNumber: "number",
				stringDefault: { foo: "string", bar: "specialNumber = 5" },
				tupleDefault: { foo: "string", bar: ["specialNumber", "=", 5] }
			}).export()

			attest<{
				foo: string
				bar: Default<number, 5>
			}>(types.stringDefault.t)

			attest<typeof types.stringDefault.t>(types.tupleDefault.t)

			attest(types.stringDefault.json).snap({
				required: [{ key: "foo", value: "string" }],
				optional: [
					{
						default: 5,
						key: "bar",
						value: "number"
					}
				],
				domain: "object"
			})

			attest(types.tupleDefault.json).equals(types.stringDefault.json)
		})

		it("no shallow default in tuple expression", () => {
			attest(() =>
				// @ts-expect-error
				type(["string = 'foo'", "|", "number"])
			).throwsAndHasTypeError(shallowDefaultableMessage)

			attest(() =>
				// @ts-expect-error
				type(["string", "|", ["number", "=", 5]])
			).throwsAndHasTypeError(shallowDefaultableMessage)
		})

		it("no shallow default in scope", () => {
			// @ts-expect-error
			attest(() => type.module({ foo: "string = ''" })).throwsAndHasTypeError(
				shallowDefaultableMessage
			)

			attest(() =>
				// @ts-expect-error
				type.module({ foo: ["string", "=", ""] })
			).throwsAndHasTypeError(shallowDefaultableMessage)
		})

		it("chained", () => {
			const DefaultedString = type("string").default("")
			attest(DefaultedString).type.toString.snap('[Type<string, {}>, "=", ""]')

			const O = type({ a: DefaultedString })
			attest(O.t).type.toString.snap('{ a: Default<string, ""> }')
			attest<{ a?: string }>(O.inferIn)
			attest<{ a: string }>(O.infer)
			attest(O.json).snap({
				optional: [
					{
						default: "",
						key: "a",
						value: "string"
					}
				],
				domain: "object"
			})
		})

		it("unassignable default tuple", () => {
			attest(() =>
				// @ts-expect-error
				type({ foo: "string", bar: ["number", "=", "5"] })
			)
				.throws.snap("ParseError: Default for bar must be a number")
				.type.errors(
					"Type 'string' is not assignable to type 'defaultFor<number>'."
				)
		})

		it("unassignable default thunk tuple", () => {
			attest(
				type({
					foo: [
						{ foo: "true" },
						"=",
						() => ({
							// @ts-expect-error
							foo: false
						})
					]
				})({}).toString()
			)
				.snap("foo.foo must be true")
				.type.errors.snap("Type 'false' is not assignable to type 'true'.")
		})

		it("unassignable default string", () => {
			// @ts-expect-error
			attest(() => type({ foo: "number = true" }))
				.throws.snap("ParseError: Default for foo must be a number")
				.type.errors("Default value true must be assignable to number")
		})

		it("unassignable default ignores onFail", () => {
			for (const onFail of [(errors: type.errors) => errors.throw(), () => 5]) {
				attest(() =>
					// @ts-expect-error
					scope({}, { onFail }).type({ a: ["number", "=", "5"] })
				).throws.snap("ParseError: Default for a must be a number")
			}
		})

		it("morphed", () => {
			// https://discord.com/channels/957797212103016458/1280932672029593811/1283368602355109920
			const ProcessForm = type({
				bool_value: type("string")
					.pipe(v => (v === "on" ? true : false))
					.default("off")
			})

			attest<{
				bool_value: (In: Default<string, "off">) => Out<boolean>
			}>(ProcessForm.t)

			attest<{
				// key should still be distilled as optional even inside a morph
				bool_value?: string
			}>(ProcessForm.inferIn)
			attest<{
				bool_value: boolean
			}>(ProcessForm.infer)

			const out = ProcessForm({})

			attest(out).snap({ bool_value: false })

			attest(ProcessForm({ bool_value: "on" })).snap({ bool_value: true })

			attest(ProcessForm({ bool_value: true }).toString()).snap(
				"bool_value must be a string"
			)
		})

		it("primitive morph runs when applied", () => {
			let callCount = 0

			const toggle = (b: boolean) => {
				callCount++
				return !b
			}

			const toggleRef = registeredReference(toggle)

			const T = type({
				blep: type("boolean").pipe(toggle).default(false)
			})

			attest(T.t).type.toString.snap(`{
	blep: (In: Default<boolean, false>) => Out<boolean>
}`)

			attest(T.json).snap({
				optional: [
					{
						default: false,
						key: "blep",
						value: {
							morphs: [[{ unit: false }, { unit: true }], toggleRef]
						}
					}
				],
				domain: "object"
			})

			attest(callCount).equals(0)

			const out = T({})

			attest(out).snap({ blep: true })
			attest(callCount).equals(1)

			T({})
			attest(callCount).equals(2)
		})

		it("default preserved on pipe to node", () => {
			let callCount = 0

			const toggle = (b: boolean) => {
				callCount++
				return !b
			}

			const toggleRef = registeredReference(toggle)

			const T = type({
				blep: type("boolean").pipe(toggle).to("boolean").default(false)
			})

			attest(T.t).type.toString.snap(`{
	blep: (In: Default<boolean, false>) => To<boolean>
}`)

			attest(T.json).snap({
				optional: [
					{
						default: false,
						key: "blep",
						value: {
							morphs: [
								[{ unit: false }, { unit: true }],
								toggleRef,
								[{ unit: false }, { unit: true }]
							]
						}
					}
				],
				domain: "object"
			})

			attest(callCount).equals(0)

			const out = T({})

			attest(out).snap({ blep: true })
			attest(callCount).equals(1)

			T({})
			attest(callCount).equals(2)
		})

		it("primitive morph output is not shared", () => {
			let calls = 0
			const T = type({
				at: [type("number").pipe(n => n || ++calls), "=", 0]
			})
			attest(T({})).equals({ at: 1 })
			attest(T({})).equals({ at: 2 })
			attest(T({ at: 0 })).equals({ at: 3 })
		})

		it("narrowed default is checked when defined", () => {
			const isEven = (n: number) => n % 2 === 0
			attest(() =>
				type({ n: [type("number").narrow(isEven), "=", 3] })
			).throws.snap(
				"ParseError: Default for n must be valid according to isEven"
			)
		})

		it("primitive morphed to object not premorphed", () => {
			const T = type({
				foo: type("string")
					.pipe(s => ({ nest: s }))
					.default("foo")
			})
			attest<{
				foo: (In: Default<string, "foo">) => Out<{
					nest: string
				}>
			}>(T.t)

			const out = T.assert({})

			attest(out).snap({ foo: { nest: "foo" } })

			const originalOut = deepClone(out)

			out.foo.nest = "baz"

			attest(T({})).equals(originalOut)
		})
	})

	it("replaces an explicit undefined without exactOptionalPropertyTypes", () => {
		const $ = scope({}, { exactOptionalPropertyTypes: false })
		const T = $.type({ a: "number = 5", b: "string = 'x'" })
		attest<{ a: number; b: string }>(T.infer)
		attest(T({ a: undefined, b: undefined })).equals({ a: 5, b: "x" })
		attest(T({ a: 1 })).equals({ a: 1, b: "x" })
		const Deleted = $.type({ a: ["number", "=", () => 5], "+": "delete" })
		attest(Deleted({ a: undefined, z: 1 })).equals({ a: 5 })
	})

	it("doesn't transform an undefined its default replaces", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { exactOptionalPropertyTypes: false, jitless })
			const inputs: unknown[] = []
			const Length = type("string | undefined").pipe(s => {
				inputs.push(s)
				return s?.length ?? -1
			})
			const T = $.type({ a: [Length, "=", "xx"] })
			attest(T({ a: undefined })).equals({ a: 2 })
			attest(inputs).equals(["xx"])
			inputs.length = 0
			// an index signature's transform is skipped with it
			const Indexed = $.type({
				a: [Length, "=", "xx"],
				"[string]": ["unknown", "=>", v => v]
			})
			attest(Indexed({ a: undefined, b: 1 })).equals({ a: 2, b: 1 })
			attest(inputs).equals(["xx"])
		}
	})

	it("replaces an undefined element of a tuple deleting undeclared keys", () => {
		for (const jitless of [false, true]) {
			const T = scope({}, { exactOptionalPropertyTypes: false, jitless })
				.type(["string", "number = 1", "boolean = true"])
				.onUndeclaredKey("delete")
			// its first call isn't compiled
			for (let call = 0; call < 2; call++) {
				attest(T(["a", undefined])).equals(["a", 1, true])
				attest(T(["a", 2, undefined])).equals(["a", 2, true])
				attest(T(["a", undefined, false])).equals(["a", 1, false])
				const held: [string, number, boolean] = ["a", 2, false]
				attest(T(held)).is(held)
			}
		}
	})

	describe("string parsing", () => {
		it("number", () => {
			const T = type({ key: "number = 42" })
			const Expected = type({ key: ["number", "=", 42] })

			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)
		})

		it("bigint", () => {
			const T = type({ key: "bigint = 100n" })
			const Expected = type({ key: ["bigint", "=", 100n] })

			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)
		})

		it("string", () => {
			const T = type({ key: 'string = "default value"' })
			const Expected = type({ key: ["string", "=", "default value"] })

			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)
		})

		it("any whitespace around the value", () => {
			const T = type({ key: "string =  \t''  " })
			const Expected = type({ key: ["string", "=", ""] })

			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)
		})

		it("Date", () => {
			const T = type({ key: 'Date = d"1993-05-21"' })

			const out = T.assert({})

			attest(out.key.toISOString()).snap("1993-05-21T00:00:00.000Z")

			// we can't check expected here since the Date instance will not
			// have a narrowed literal type
			attest<{
				key: Default<Date, Date>
			}>(T.t)
		})

		it("Date is immutable", () => {
			const T = type({ date: 'Date = d"1993-05-21"' })
			const v1 = T.assert({})
			const time = v1.date.getTime()
			v1.date.setMilliseconds(123)
			const v2 = T.assert({})
			attest(v2.date.getTime()).equals(time)
		})

		it("true", () => {
			const T = type({ key: "boolean = true" })
			const Expected = type({ key: ["boolean", "=", true] })

			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)
		})

		it("false", () => {
			const T = type({ key: "boolean = false" })
			const Expected = type({ key: ["boolean", "=", false] })

			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)
		})

		it("null", () => {
			// ideally we could infer a better type here,
			// but attaching attributes to null or undefined
			// is not possible with the current design
			const T = type({ key: "object | null = null" })
			const Expected = type({ key: ["object | null", "=", null] })

			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)
		})

		it("undefined", () => {
			const T = type({ key: "unknown = undefined" })
			const Expected = type({ key: ["unknown", "=", undefined] })

			attest(T({})).snap({ key: undefined })

			attest<typeof Expected>(T)
			attest(T.json).equals(Expected.json)
		})

		it("incorrect default type", () => {
			// @ts-expect-error
			attest(() => type({ foo: "string", bar: "number = true" }))
				.throws.snap("ParseError: Default for bar must be a number")
				.type.errors("Default value true must be assignable to number")
		})

		it("incorrect default type for a branded or piped base", () => {
			// @ts-expect-error
			attest(() => type({ foo: "string#id = 5" }))
				.throws.snap("ParseError: Default for foo must be a string")
				.type.errors("Default value 5 must be assignable to string#id")
			// @ts-expect-error
			attest(() => type({ foo: "string.trim |> string.lower = 5" }))
				.throws.snap("ParseError: Default for foo must be a string")
				.type.errors(
					"Default value 5 must be assignable to string.trim |> string.lower"
				)
		})

		it("non-literal", () => {
			attest(() =>
				// @ts-expect-error
				type({ foo: "string", bar: "unknown = number" })
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("number"))
		})

		it("number literal TypeScript can't narrow", () => {
			// @ts-expect-error
			attest(() => type({ foo: "number = 1.50" })).throwsAndHasTypeError(
				writeMalformedNumericLiteralMessage("1.50", "number")
			)
			// malformed before it's unassignable, as parsing reads it first
			// @ts-expect-error
			attest(() => type({ foo: "string = 0x10" })).throwsAndHasTypeError(
				writeMalformedNumericLiteralMessage("0x10", "number")
			)
			attest(() =>
				// @ts-expect-error
				type({ foo: "number = 9007199254740993" })
			).throwsAndHasTypeError(
				writeMalformedNumericLiteralMessage("9007199254740993", "number")
			)
			// @ts-expect-error
			attest(() => type({ foo: "bigint = 0x10n" })).throwsAndHasTypeError(
				writeMalformedNumericLiteralMessage("0x10n", "bigint")
			)
		})

		it("operand that sets no root", () => {
			// @ts-expect-error
			attest(() => type({ foo: "number = (1)" })).throwsAndHasTypeError(
				"Default value '(1)' must be a literal value"
			)
			// @ts-expect-error
			attest(() => type({ foo: "string = keyof a" })).throwsAndHasTypeError(
				"Default value 'keyof a' must be a literal value"
			)
		})

		it("validated default in scope", () => {
			const $ = scope({
				specialNumber: "number",
				obj: { foo: "string", bar: "specialNumber = 5" }
			})

			$.export()

			attest($.json).snap({
				specialNumber: {
					domain: "number"
				},
				obj: {
					required: [{ key: "foo", value: "string" }],
					optional: [
						{
							default: 5,
							key: "bar",
							value: "number"
						}
					],
					domain: "object"
				}
			})
		})

		// https://github.com/arktypeio/arktype/issues/1510
		it("default of an alias configured in scope", () => {
			const $ = scope({
				version: type.string.describe("a version"),
				tag: type.string.configure({ description: "a tag" }, "self"),
				release: { version: "version = 'v0'", tag: "tag = 'latest'" }
			}).export()

			attest($.release.t).type.toString.snap(`{
	version: Default<string, "v0">
	tag: Default<string, "latest">
}`)
			attest($.release({})).equals({ version: "v0", tag: "latest" })
		})

		it("optional with default", () => {
			attest(() =>
				// @ts-expect-error
				type({ foo: "string", "bar?": "number = 5" })
			).throwsAndHasTypeError(invalidDefaultableKeyKindMessage)

			attest(() =>
				// @ts-expect-error
				type({ foo: "string", "bar?": ["number", "=", 5] })
			).throwsAndHasTypeError(invalidDefaultableKeyKindMessage)
		})

		it("index with default", () => {
			attest(() =>
				// @ts-expect-error
				type({ foo: "string", "[string]": "number = 5" })
			).throwsAndHasTypeError(invalidDefaultableKeyKindMessage)

			attest(() =>
				// @ts-expect-error
				type({ foo: "string", "[string]": ["number", "=", 5] })
			).throwsAndHasTypeError(invalidDefaultableKeyKindMessage)
		})

		it("shallow default", () => {
			// @ts-expect-error
			attest(() => type("string='foo'")).throwsAndHasTypeError(
				shallowDefaultableMessage
			)

			// @ts-expect-error
			attest(() => type(["string", "=", "foo"])).throwsAndHasTypeError(
				shallowDefaultableMessage
			)
		})

		it("defaultable input extracted as optional", () => {
			const T = type({ foo: "number = 0" })
			attest<{ foo?: number }>(T.in.t)
			attest<{ foo?: number }>(T.inferIn)

			attest(T.in.expression).snap("{ foo?: number }")
		})

		it("shared defaultable input optional", () => {
			const A = type({ foo: "number = 0" })
			const B = type({ foo: "number = 0", bar: "string" })

			attest(A.in.expression).snap("{ foo?: number }")
			attest(B.in.expression).snap("{ bar: string, foo?: number }")
			attest(B.in({ bar: "" })).equals({ bar: "" })
		})

		it("defaultable output extracted as required", () => {
			const T = type({ foo: "number = 0" })
			attest<{ foo: number }>(T.out.t)
			attest<{ foo: number }>(T.inferOut)

			attest(T.out.expression).snap("{ foo: number }")
		})

		// https://github.com/arktypeio/arktype/issues/1507
		it("fails on expression value", () => {
			attest(() =>
				type({
					// @ts-expect-error
					test: "'y' | 'n' = 'n' |> 'y'"
				})
			)
				.throws(writeUnexpectedCharacterMessage("|"))
				.type.errors(writeNonLiteralDefaultMessage("'n' |> 'y'"))
		})

		it("empty array default via string syntax", () => {
			const O = type({ values: "string[] = []" })

			attest(O.t).type.toString.snap("{ values: Default<string[], []> }")
			attest<{ values?: string[] }>(O.inferIn)
			attest<{ values: string[] }>(O.infer)

			attest(O({})).equals({ values: [] })
			attest(O({ values: ["1", "2", "3"] })).equals({
				values: ["1", "2", "3"]
			})
		})

		it("empty array default returns a fresh array each call", () => {
			const O = type({ values: "string[] = []" })
			const a = O.assert({})
			const b = O.assert({})
			attest(a.values !== b.values) // different references
			attest(a.values).equals([])
		})

		it("empty array default equivalent to tuple thunk", () => {
			const viaString = type({ values: "string[] = []" })
			const viaTuple = type({ values: ["string[]", "=", () => []] })
			// the default is a distinct thunk per instance, so strip it before
			// comparing the two schemas
			const stripDefault = (json: typeof viaString.json) => {
				const clone = JSON.parse(JSON.stringify(json)) as {
					optional?: Record<string, unknown>[]
				}
				for (const prop of clone.optional ?? []) delete prop.default
				return clone
			}
			attest(stripDefault(viaString.json)).equals(stripDefault(viaTuple.json))
			attest(viaString.assert({}).values).equals([])
			attest(viaTuple.assert({}).values).equals([])
		})

		it("empty array default rejects trailing junk", () => {
			// runtime rejects the leftover `x`; type-level parseDefault reports
			// `[]x` as a non-literal default (mirrors "'n' = 'n' |> 'y'")
			attest(() =>
				type({
					// @ts-expect-error
					values: "string[] = []x"
				})
			)
				.throws(writeUnexpectedCharacterMessage("x"))
				.type.errors(writeNonLiteralDefaultMessage("[]x"))
		})

		it("empty array default rejects non-array base", () => {
			// [] is assignable only to array/tuple input types
			// @ts-expect-error
			attest(() => type({ foo: "number = []" }))
				.throws.snap("ParseError: Default for foo must be a number")
				.type.errors("Default value [] must be assignable to number")
		})

		it("unit-literal array defaults via string syntax", () => {
			const SingleQuoted = type({ hosts: "string[] = ['localhost']" })
			attest(SingleQuoted.t).type.toString.snap(
				'{ hosts: Default<string[], ["localhost"]> }'
			)
			attest<{ hosts?: string[] }>(SingleQuoted.inferIn)
			attest<{ hosts: string[] }>(SingleQuoted.infer)
			attest(SingleQuoted({})).equals({ hosts: ["localhost"] })
			attest(SingleQuoted({ hosts: ["a"] })).equals({ hosts: ["a"] })

			const DoubleQuoted = type({ hosts: 'string[] = ["a", "b"]' })
			attest(DoubleQuoted.t).type.toString.snap(
				'{ hosts: Default<string[], ["a", "b"]> }'
			)
			attest(DoubleQuoted({})).equals({ hosts: ["a", "b"] })

			const Ports = type({ ports: "number[] = [3000, 8080]" })
			attest(Ports.t).type.toString.snap(
				"{ ports: Default<number[], [3000, 8080]> }"
			)
			attest(Ports({})).equals({ ports: [3000, 8080] })

			const Nums = type({ nums: "number[] = [-1, 0, 3.14]" })
			attest(Nums.t).type.toString.snap(
				"{ nums: Default<number[], [-1, 0, 3.14]> }"
			)
			attest(Nums({})).equals({ nums: [-1, 0, 3.14] })

			const Bigints = type({ bigs: "bigint[] = [-5n, 0n]" })
			attest(Bigints.t).type.toString.snap(
				"{ bigs: Default<bigint[], [-5n, 0n]> }"
			)
			attest(Bigints({})).equals({ bigs: [-5n, 0n] })

			const Flags = type({ flags: "boolean[] = [true, false]" })
			attest(Flags.t).type.toString.snap(
				"{ flags: Default<boolean[], [true, false]> }"
			)
			attest(Flags({})).equals({ flags: [true, false] })

			const Mixed = type({
				items:
					"(string | number | null | undefined | bigint)[] = ['a', 1, null, undefined, 2n]"
			})
			attest(Mixed.t).type.toString.snap(`{
	items: Default<
		(string | number | bigint | null | undefined)[],
		["a", 1, null, undefined, 2n]
	>
}`)
			attest(Mixed({})).equals({ items: ["a", 1, null, undefined, 2n] })

			const Spaced = type({
				a: "string[] = [ 'a' , 'b' ]",
				b: "string[] = [ ]"
			})
			attest(Spaced.t).type.toString.snap(`{
	a: Default<string[], ["a", "b"]>
	b: Default<string[], []>
}`)
			attest(Spaced({})).equals({ a: ["a", "b"], b: [] })

			const SpecialChars = type({
				items: "string[] = ['a, b', 'c]d', 'it\\'s', \"x\\\"y\"]"
			})
			attest(SpecialChars.t).type.toString.snap(`{
	items: Default<string[], ["a, b", "c]d", "it's", 'x"y']>
}`)
			attest(SpecialChars({})).equals({
				items: ["a, b", "c]d", "it's", 'x"y']
			})

			attest(SingleQuoted.toJsonSchema()).snap({
				$schema: "https://json-schema.org/draft/2020-12/schema",
				type: "object",
				properties: {
					hosts: {
						type: "array",
						items: { type: "string" },
						default: ["localhost"]
					}
				}
			})
		})

		it("unit-literal array default returns a fresh copy each call", () => {
			const O = type({ hosts: "string[] = ['localhost']" })
			const a = O.assert({})
			a.hosts.push("mutated")
			const b = O.assert({})
			attest(a.hosts !== b.hosts).equals(true)
			attest(b.hosts).equals(["localhost"])
		})

		it("unit-literal Date array default returns fresh array and Dates each call", () => {
			const O = type({ dates: "Date[] = [d'2025-01-01']" })
			attest(O.t).type.toString.snap("{ dates: Default<Date[], [Date]> }")
			const a = O.assert({})
			const b = O.assert({})
			attest(a.dates !== b.dates).equals(true)
			attest(a.dates[0] !== b.dates[0]).equals(true)
			attest(a.dates[0].toISOString()).equals("2025-01-01T00:00:00.000Z")
		})

		it("unit-literal array default in tuple", () => {
			const T = type(["string", "string[] = ['localhost']"])
			attest(T(["ok"])).equals(["ok", ["localhost"]])
		})

		it("unit-literal array default validates against base Type at definition time", () => {
			attest(() =>
				type({
					// @ts-expect-error
					nums: "number[] = ['a']"
				})
			)
				.throws.snap("ParseError: Default for nums[0] must be a number")
				.type.errors("Default value ['a'] must be assignable to number[]")

			attest(() =>
				type({
					items: "string[] >= 2 = ['onlyOne']"
				})
			).throws.snap("ParseError: Default for items must be at least 2 items")

			attest(() =>
				type({
					// @ts-expect-error
					name: "string = ['a']"
				})
			)
				.throws.snap("ParseError: Default for name must be a string")
				.type.errors("Default value ['a'] must be assignable to string")
		})

		it("unit-literal array default rejects invalid syntax and non-unit elements", () => {
			attest(() =>
				type({
					// @ts-expect-error
					a: "string[] = ['a',]"
				})
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("['a',]"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "string[] = [,]"
				})
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("[,]"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "string[] = ['a' 'b']"
				})
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("['a' 'b']"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "string[] = [string]"
				})
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("[string]"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "string[] = ['a', foo]"
				})
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("['a', foo]"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "unknown[] = [[]]"
				})
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("[[]]"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "string[] = ['a'"
				})
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("['a'"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "number[] = [01]"
				})
			)
				.throws.snap(
					"ParseError: '01' was parsed as a number but could not be narrowed to a literal value. Avoid unnecessary leading or trailing zeros and other abnormal notation"
				)
				.type.errors(writeNonLiteralDefaultMessage("[01]"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "number[] = [-0]"
				})
			)
				.throws.snap(
					"ParseError: '-0' was parsed as a number but could not be narrowed to a literal value. Avoid unnecessary leading or trailing zeros and other abnormal notation"
				)
				.type.errors(writeNonLiteralDefaultMessage("[-0]"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "string[] = ['a',,'b']"
				})
			).throwsAndHasTypeError(writeNonLiteralDefaultMessage("['a',,'b']"))

			attest(() =>
				type({
					// @ts-expect-error
					a: "string[] = ['a']x"
				})
			)
				.throws(writeUnexpectedCharacterMessage("x"))
				.type.errors(writeNonLiteralDefaultMessage("['a']x"))
		})

		it("empty object default via string syntax", () => {
			const O = type({ meta: "object = {}" })

			attest(O.t).type.toString.snap("{ meta: Default<object, {}> }")
			attest<{ meta?: object }>(O.inferIn)
			attest<{ meta: object }>(O.infer)

			attest(O({})).equals({ meta: {} })
			attest(O({ meta: { a: 1 } })).equals({ meta: { a: 1 } })
		})

		it("empty object default returns a fresh object each call", () => {
			const O = type({ meta: "object = {}" })
			const a = O.assert({})
			const b = O.assert({})
			attest(a.meta !== b.meta) // different references
			attest(a.meta).equals({})
		})

		it("empty object default equivalent to tuple thunk", () => {
			const viaString = type({ meta: "object = {}" })
			const viaTuple = type({ meta: ["object", "=", () => ({})] })
			// the default thunks are distinct functions, so strip them before
			// comparing the two schemas
			const stripDefault = (json: typeof viaString.json) => {
				const clone = JSON.parse(JSON.stringify(json)) as {
					optional?: Record<string, unknown>[]
				}
				for (const prop of clone.optional ?? []) delete prop.default
				return clone
			}
			attest(stripDefault(viaString.json)).equals(stripDefault(viaTuple.json))
			attest(viaString.assert({}).meta).equals({})
			attest(viaTuple.assert({}).meta).equals({})
		})

		it("empty object default satisfies a narrower object base", () => {
			const O = type({ meta: "Record<string, string> = {}" })

			attest(O({})).equals({ meta: {} })
			attest(O({ meta: { a: "a" } })).equals({ meta: { a: "a" } })
		})

		it("empty object default rejects trailing junk", () => {
			attest(() =>
				type({
					// @ts-expect-error
					meta: "object = {}x"
				})
			)
				.throws(writeUnexpectedCharacterMessage("x"))
				.type.errors(writeNonLiteralDefaultMessage("{}x"))
		})

		it("empty object default rejects non-object base", () => {
			// {} is assignable only to object input types
			// @ts-expect-error
			attest(() => type({ foo: "number = {}" }))
				.throws.snap("ParseError: Default for foo must be a number")
				.type.errors("Default value {} must be assignable to number")
		})

		it("empty object default rejects array base", () => {
			// @ts-expect-error
			attest(() => type({ foo: "string[] = {}" }))
				.throws.snap("ParseError: Default for foo must be an array")
				.type.errors("Default value {} must be assignable to string[]")
		})
	})

	describe("works properly with types", () => {
		it("allows primitives and factories for anys", () => {
			const fn = () => {}
			const T = type({
				foo1: ["unknown", "=", true],
				bar1: ["unknown", "=", () => [true]],
				baz1: ["unknown", "=", () => fn],
				foo2: ["unknown.any", "=", true],
				bar2: ["unknown.any", "=", () => [true]],
				baz2: ["unknown.any", "=", () => fn]
			})
			const out = T.assert({})
			attest(out).snap({
				foo1: true,
				bar1: [true],
				baz1: fn,
				foo2: true,
				bar2: [true],
				baz2: fn
			})
		})
		it("disallows plain objects for anys", () => {
			attest(() => {
				// @ts-expect-error
				type({ foo: ["unknown", "=", { foo: "bar" }] })
			})
				.throws(writeNonPrimitiveNonFunctionDefaultValueMessage("foo"))
				.type.errors("'foo' does not exist in type '() => unknown'.")

			attest(() => {
				// @ts-expect-error
				type({ foo: ["unknown.any", "=", { foo: "bar" }] })
			})
				.throws(writeNonPrimitiveNonFunctionDefaultValueMessage("foo"))
				.type.errors("'foo' does not exist in type '() => any'.")
		})

		it("allows string subtyping", () => {
			type({
				foo: [/^foo/ as type.cast<`foo${string}`>, "=", "foobar"],
				bar: [/bar$/ as type.cast<`${string}bar`>, "=", () => "foobar" as const]
			})
		})

		describe("bad values", () => {
			it("primitive", () => {
				attest(
					// @ts-expect-error
					() => type({ foo: ["number", "=", true] })
				)
					.throws.snap("ParseError: Default for foo must be a number")
					.type.errors.snap(
						"Type 'boolean' is not assignable to type 'defaultFor<number>'."
					)
			})

			it("array", () => {
				attest(
					// @ts-expect-error
					() => type({ foo: ["number[]", "=", true] })
				)
					.throws.snap("ParseError: Default for foo must be an array")
					.type.errors.snap(
						"Type 'boolean' is not assignable to type '() => number[]'."
					)
			})

			it("object", () => {
				attest(
					// @ts-expect-error
					() => type({ foo: [{ bar: "false" }, "=", true] })
				)
					.throws.snap("ParseError: Default for foo must be an object")
					.type.errors.snap(
						"Type 'boolean' is not assignable to type '() => { bar: false; }'."
					)
			})

			it("union", () => {
				attest(
					// @ts-expect-error
					() => type({ foo: [["number[]", "|", "string"], "=", true] })
				)
					.throws.snap(
						"ParseError: Default for foo must be a string or an array"
					)
					.type.errors.snap(
						"Type 'boolean' is not assignable to type 'defaultFor<string | number[]>'."
					)
			})

			it("union with default", () => {
				// should not cause "instantiation is excessively deep"
				attest(
					// @ts-expect-error
					() => type("number[]", "|", "string").default(true)
				)
					.throws.snap("ParseError: Default must be a string or an array")
					.type.errors.snap(
						"Argument of type 'boolean' is not assignable to parameter of type 'defaultFor<string | number[]>'."
					)
			})

			it("union with default function", () => {
				// should not cause "instantiation is excessively deep"
				attest(
					// @ts-expect-error
					() => type("number[]", "|", "string").default(() => true)
				).type.errors(
					"Type 'boolean' is not assignable to type 'string | number[]'."
				)
				const T = type({
					foo: type("number[]", "|", "string").default((() => true) as never)
				})
				attest(T({}).toString()).snap("foo must be a string or an array")
			})
		})

		describe("morph input errors", () => {
			it("string", () => {
				// @ts-expect-error
				attest(() => type({ foo: ["string.numeric.parse = true"] }))
					.throws("must be a string")
					.type.errors(
						"Default value true must be assignable to string.numeric.parse"
					)
			})

			it("tuple", () => {
				// @ts-expect-error
				attest(() => type({ foo: ["string.numeric.parse", "=", true] }))
					.throws("must be a string")
					.type.errors(
						"Type 'boolean' is not assignable to type 'defaultFor<string>'."
					)
			})

			it("function", () => {
				attest(
					// @ts-expect-error
					type({ foo: ["string.numeric.parse", "=", () => true] })(
						{}
					).toString()
				)
					.snap("foo must be a string")
					.type.errors("Type 'boolean' is not assignable to type 'string'.")
			})

			it("reference tuple", () => {
				const Numtos = type("number").pipe(s => `${s}`)
				// @ts-expect-error
				attest(() => type({ foo: [Numtos, "=", true] }))
					.throws("must be a number")
					.type.errors(
						"Type 'boolean' is not assignable to type 'defaultFor<number>'."
					)
			})

			it("reference function", () => {
				const Numtos = type("number").pipe(s => `${s}`)
				// @ts-expect-error
				attest(type({ foo: [Numtos, "=", () => true] })({}).toString())
					.snap("foo must be a number")
					.type.errors("Type 'boolean' is not assignable to type 'number'.")
			})

			it("described by its output", () => {
				const Flag = type("'true' | 'false'")
					.pipe(s => s === "true")
					.describe("boolean")
				// @ts-expect-error
				attest(() => type({ flag: [Flag, "=", false] })).throws.snap(
					'ParseError: Default for flag must be "false" or "true"'
				)
			})

			it("input described", () => {
				const Flag = type("'true' | 'false'")
					.describe("a flag")
					.pipe(s => s === "true")
				// @ts-expect-error
				attest(() => type({ flag: [Flag, "=", false] })).throws.snap(
					"ParseError: Default for flag must be a flag"
				)
			})
		})

		it("morphed inputs", () => {
			const Numtos = type("number").pipe(s => `${s}`)
			const F = type({
				foo1: "string.numeric.parse = '123'",
				foo2: ["string.numeric.parse", "=", "123"],
				foo3: ["string.numeric.parse", "=", () => "123"],
				bar1: [Numtos, "=", 123],
				bar2: [Numtos, "=", () => 123],
				baz1: type(Numtos).default(123)
			})
			attest(F.assert({})).snap({
				foo1: 123,
				foo2: 123,
				foo3: 123,
				bar1: "123",
				bar2: "123",
				baz1: "123"
			})
		})

		it("pipes from undefined or not present", () => {
			const defaultDate = new Date("2020-01-01")

			const ParsedDate = type("string | undefined").pipe(
				(input: string | undefined) => (input ? new Date(input) : defaultDate)
			)

			const SearchSchema = type({
				week: ParsedDate.default(defaultDate.toISOString())
			})

			attest(SearchSchema({ week: "2023-01-01" })).snap({
				week: "2023-01-01T00:00:00.000Z"
			})

			attest(SearchSchema({ week: undefined })).snap({
				week: "2020-01-01T00:00:00.000Z"
			})

			attest(SearchSchema({})).snap({ week: "2020-01-01T00:00:00.000Z" })
		})
	})

	describe("intersection", () => {
		it("two optionals, one default", () => {
			const L = type({ bar: ["number", "=", 5] })
			const R = type({ "bar?": "5" })

			const T = L.and(R)
			attest(T.json).snap({
				optional: [{ default: 5, key: "bar", value: { unit: 5 } }],
				domain: "object"
			})
		})

		it("same default", () => {
			const L = type({ bar: ["number", "=", 5] })
			const R = type({ bar: ["5", "=", 5] })

			const T = L.and(R)
			attest(T.json).snap({
				optional: [{ default: 5, key: "bar", value: { unit: 5 } }],
				domain: "object"
			})
		})

		it("removed when intersected with required", () => {
			const L = type({ bar: ["number", "=", 5] })
			const R = type({ bar: "number" })

			const T = L.and(R)
			attest(T.json).snap({
				required: [{ key: "bar", value: "number" }],
				domain: "object"
			})
		})

		it("errors on multiple defaults", () => {
			const L = type({ bar: ["number", "=", 5] })
			const R = type({ bar: ["number", "=", 6] })
			attest(() => L.and(R)).throws.snap(
				"ParseError: Invalid intersection of default values 5 & 6"
			)
		})
	})

	describe("functions", () => {
		it("works in tuple", () => {
			const T = type({ foo: ["string", "=", () => "bar" as const] })

			attest(T.t).type.toString.snap('{ foo: Default<string, "bar"> }')
			attest(T.assert({ foo: "bar" })).snap({ foo: "bar" })
		})

		it("checks the returned value", () => {
			// @ts-expect-error
			attest(type({ foo: ["number", "=", () => "bar"] })({}).toString())
				.snap("foo must be a number")
				.type.errors("Type 'string' is not assignable to type 'number'.")

			// @ts-expect-error
			attest(type({ foo: ["number[]", "=", () => "bar"] })({}).toString())
				.snap("foo must be an array")
				.type.errors.snap("Type 'string' is not assignable to type 'number[]'.")

			attest(
				// @ts-expect-error
				type({ foo: [{ a: "number" }, "=", () => ({ a: "bar" })] })(
					{}
				).toString()
			)
				.snap("foo.a must be a number")
				.type.errors.snap("Type 'string' is not assignable to type 'number'.")
		})

		it("checks only string syntax defaults when defined", () => {
			let calls = 0
			type({
				a: [
					"number",
					"=",
					// @ts-expect-error
					() => {
						calls++
						return []
					}
				]
			})
			attest(calls).equals(0)
			// @ts-expect-error
			attest(() => type({ a: "number = []" })).throws.snap(
				"ParseError: Default for a must be a number"
			)
		})

		it("validates each result of the factory", () => {
			const $ = scope({})
			let calls = 0
			const factory = () => (calls++ ? "x" : 1) as never
			const T = $.type({ a: ["number", "=", factory] })
			attest(T({})).equals({ a: 1 })
			attest(T({}).toString()).snap("a must be a number")

			const Deleting = $.type({ "+": "delete", a: ["number", "=", factory] })
			attest(Deleting({ b: 1 }).toString()).snap("a must be a number")

			const Tuple = $.type([["number", "=", factory]])
			attest(Tuple([]).toString()).snap("[0] must be a number")
		})

		it("morphs the returned value", () => {
			const T = type({ foo: ["string.numeric.parse", "=", () => "123"] })

			attest<{
				foo: (In: Default<string, string>) => To<number>
			}>(T.t)
			attest(T.assert({})).snap({ foo: 123 })
		})

		it("only allows argless functions for factories", () => {
			attest(() => {
				// @ts-expect-error
				type({ bar: ["Function", "=", class {}] })
			}).type.errors(
				"Type 'typeof (Anonymous class)' is not assignable to type '() => Function'"
			)
			const T = type({ bar: ["Function", "=", class {}] } as never)
			attest(() => T({})).throws.snap(
				"TypeError: Class constructors cannot be invoked without 'new'"
			)
			attest(() => {
				// @ts-expect-error
				type({ bar: ["number", "=", (a: number) => a] })
			}).type.errors(
				"Type '(a: number) => number' is not assignable to type 'defaultFor<number>'"
			)
		})

		it("default factory may return different values", () => {
			let i = 0
			const T = type({ bar: type("number[]").default(() => [++i]) })
			attest(T.assert({}).bar).snap([1])
			attest(T.assert({}).bar).snap([2])
		})

		it("default function factory", () => {
			let i = 0
			const T = type({
				bar: type("Function").default(() => {
					const j = ++i
					return () => j
				})
			})

			attest<{
				bar: Default<Function, () => number>
			}>(T.t)
			attest(T.assert({}).bar()).snap(1)
			attest(T.assert({}).bar()).snap(2)
		})

		it("allows union factory", () => {
			let i = 0
			const T = type({
				foo: [["number", "|", "number[]"], "=", () => (i % 2 ? ++i : [++i])]
			})
			attest(T.assert({})).snap({ foo: [1] })
			attest(T.assert({})).snap({ foo: 2 })
		})

		it("default array", () => {
			const T = type({
				foo: type("number[]").default(() => [1]),
				bar: type("number[]")
					.pipe(v => v.map(e => e.toString()))
					.default(() => [1])
			})
			const v1 = T.assert({})
			const v2 = T.assert({})
			attest(v1).snap({ foo: [1], bar: ["1"] })
			attest(v1.foo !== v2.foo)
		})

		it("default array is checked", () => {
			const T = type({
				// @ts-expect-error
				bar: type("number[]").default(() => ["a"]),
				baz: type("number[]")
					.pipe(v => v.map(e => e.toString()))
					// @ts-expect-error
					.default(() => ["a"])
			})
			attest(T({}).toString()).snap(`bar[0] must be a number
baz[0] must be a number`)
		})

		it("default object", () => {
			const T = type({
				foo: type({ "foo?": "string" }).default(() => ({})),
				bar: type({ "foo?": "string" }).default(() => ({ foo: "foostr" })),
				baz: type({ foo: "string = 'foostr'" }).default(() => ({}))
			})

			const v1 = T.assert({}),
				v2 = T.assert({})

			attest(v1).snap({
				foo: {},
				bar: { foo: "foostr" },
				baz: { foo: "foostr" }
			})
			attest(v1.foo !== v2.foo)
		})

		it("default object is checked", () => {
			attest(() => {
				// @ts-expect-error
				type({ foo: type({ foo: "string" }).default({}) })
			}).throws(writeNonPrimitiveNonFunctionDefaultValueMessage(null))

			const T = type({
				// @ts-expect-error
				bar: type({ foo: "number" }).default(() => ({ foo: "foostr" }))
			})
			attest(T({}).toString()).snap("bar.foo must be a number")
		})
	})

	it("extracted from cyclic type", () => {
		const T = type({
			defaulted: "number = 0",
			"nested?": "this"
		})

		const t = T.assert({})

		attest(t).equals({ defaulted: 0 })

		attest<number>(t.defaulted)
		attest<number | undefined>(t.nested?.defaulted)
	})

	it("rejects invalid date literal inside array default at runtime", () => {
		attest(() => type({ dates: "Date[] = [d'not-a-date']" })).throws(
			writeInvalidDateMessage("not-a-date")
		)
	})

	it("a default isn't checked against what no data reaches with it", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			// no data holds both a `c` of 1 and one of "a"
			const L = $.type({ c: "1", b: "false = false" })
			const R = $.type({ c: "'a' = 'a'", "b?": "0" })
			// whichever is intersected first, though only R's keys meet `b` before `c`
			attest(L.or("0").and(R.or("0")).expression).equals("0")
			attest(R.or("0").and(L.or("0")).expression).equals("0")
			attest(() => L.and(R)).throws(
				'ParseError: Intersection at c of 1 and "a" results in an unsatisfiable type'
			)
			attest(() => R.and(L)).throws(
				'ParseError: Intersection at c of "a" and 1 results in an unsatisfiable type'
			)
			// nor are two defaults that differ
			const One = $.type({ z: "1", b: "number = 1" })
			const Two = $.type({ "z?": "2", b: "number = 2" })
			attest(One.or("0").and(Two.or("0")).expression).equals("0")
			attest(Two.or("0").and(One.or("0")).expression).equals("0")

			// data without `c` reaches both of these, so `b` can't default
			const Open = $.type({ "c?": "1", b: "false = false" })
			attest(() => Open.or("0").and($.type({ "c?": "'a'", "b?": "0" }))).throws(
				"ParseError: Default for b must be never"
			)
		}
	})

	it("an index signature checks the default of a key it matches", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			// as it checks a value the data holds at the key
			attest(() =>
				$.type({ "[string]": "number > 0", count: "number = 0" })
			).throws("ParseError: Default for count must be positive")
			attest(() =>
				$.type({ count: "number = 0" }).and({ "[string]": "number > 0" })
			).throws("ParseError: Default for count must be positive")
			// with no value both allow, the key allows nothing
			attest(() =>
				$.type({ "[string]": "string", count: "number = 0" })
			).throws("ParseError: Default for count must be never")
			attest(() =>
				$.type({ "[string]": "string" }).and({ count: "number = 0" })
			).throws("ParseError: Default for count must be never")
			// what a morph of the signature's is given
			attest(() =>
				$.type({
					"[string]": "string.numeric.parse",
					count: "string = 'five'"
				})
			).throws(
				"ParseError: Default for count must be a well-formed numeric string"
			)

			// one its signatures allow, or whose key they don't match, is kept
			const T = $.type({
				"[string]": "number >= 0",
				"[/^x/]": "string",
				"[symbol]": "string",
				count: "number = 0"
			})
			attest(T({})).equals({ count: 0 })
			attest(T({ count: -1 }).toString()).equals("count must be non-negative")
			// as is a key without one, which then allows nothing
			attest(
				$.type({ "[string]": "string", "count?": "number" }).expression
			).equals("{ [string]: string, count?: never }")
		}
	})

	it("a default a cyclic value rejects is rejected each time it's defined", () => {
		const $ = scope({ node: { "next?": "node" } })
		// checked once node resolves, which is after its prop is created
		const define = () =>
			$.type({
				// @ts-expect-error
				a: ["node", "=", 0]
			})
		attest(define).throws("Default for a must be an object")
		attest(define).throws("Default for a must be an object")
		// @ts-expect-error
		attest(() => $.type({ a: "node = 0" })).throws(
			"Default for a must be an object"
		)

		// index signature with cyclic target must also reject on both 1st and 2nd call
		const defineIndexed = () =>
			$.type({
				"[string]": "node",
				a: "unknown = 0"
			})
		attest(defineIndexed).throws("Default for a must be an object")
		attest(defineIndexed).throws("Default for a must be an object")

		// @ts-expect-error
		const defineElement = () => $.type([["node", "=", 0]])
		attest(defineElement).throws("Default must be an object")
		attest(defineElement).throws("Default must be an object")
	})

	it("a default is checked where the definition it was first in threw before it was", () => {
		const $ = scope({ node: { "next?": "node" } })
		attest(() =>
			$.type({
				// @ts-expect-error
				a: ["node", "=", 0],
				b: ["null", "&", "string"]
			})
		).throws("Intersection of null and string results in an unsatisfiable type")
		attest(() =>
			$.type({
				// @ts-expect-error
				a: ["node", "=", 0]
			})
		).throws("Default for a must be an object")
	})

	it("a default a cyclic value rejects is rejected each time it's intersected with it", () => {
		const $ = scope({ node: { "next?": "node" } })
		// the intersection is cached before node resolves, which is when its
		// default is checked
		const define = () =>
			$.type([{ "a?": "node | number" }, "&", { a: ["unknown", "=", "x"] }])
		attest(define).throws("Default for a must be a number or an object")
		attest(define).throws("Default for a must be a number or an object")

		// or where the definition it was first in threw before it was checked
		const nested = [
			{ "b?": "node | string" },
			"&",
			{ b: ["unknown", "=", 0] }
		] as const
		attest(() => $.type({ nested, c: ["null", "&", "string"] })).throws(
			"Intersection of null and string results in an unsatisfiable type"
		)
		attest(() => $.type(nested)).throws(
			"Default for b must be a string or an object"
		)

		// one it allows is the same Type each time
		const T = $.type([
			{ "a?": "node | number" },
			"&",
			{ a: ["unknown", "=", 0] }
		])
		attest(T({})).equals({ a: 0 })
		attest(
			$.type([
				{ "a?": "node | number" },
				"&",
				{ a: ["unknown", "=", 0] }
			]).equals(T)
		).equals(true)
	})

	it("a default a cyclic value allows is defined again as the same Type", () => {
		const $ = scope({ node: { "next?": "node" } })
		const T = $.type({ a: ["node | number", "=", 0] })
		attest(T.expression).snap("{ a: number | { next?: $node } = 0 }")
		attest(T({})).equals({ a: 0 })
		attest($.type({ a: ["node | number", "=", 0] }).equals(T)).equals(true)
	})
})
