import { attest, contextualize } from "@ark/attest"
import { registeredReference } from "@ark/schema"
import { scope, type, type ArkConfig } from "arktype"
import { discriminantJsonOf } from "arksets/internal"

contextualize(() => {
	it("2 literal branches", () => {
		// should not use a switch with <=2 branches to avoid needless convolution
		const T = type("'a'|'b'")
		attest(T.json).snap([{ unit: "a" }, { unit: "b" }])
		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: [],
			cases: { '"a"': true, '"b"': true }
		})
		attest(T.allows("a")).equals(true)
		attest(T.allows("b")).equals(true)
		attest(T.allows("c")).equals(false)
	})

	it(">2 literal branches", () => {
		const T = type("'a'|'b'|'c'")
		attest(T.json).snap([{ unit: "a" }, { unit: "b" }, { unit: "c" }])
		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: [],
			cases: { '"a"': true, '"b"': true, '"c"': true }
		})
		attest(T.allows("a")).equals(true)
		attest(T.allows("b")).equals(true)
		attest(T.allows("c")).equals(true)
		attest(T.allows("d")).equals(false)
	})

	it(">2 domain branches", () => {
		const T = type("string|bigint|number")
		attest(T.json).snap(["bigint", "number", "string"])
		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "domain",
			path: [],
			cases: {
				'"bigint"': true,
				'"number"': { domain: "number" },
				'"string"': true
			}
		})
		attest(T.allows("foo")).equals(true)
		attest(T.allows(5n)).equals(true)
		attest(T.allows(5)).equals(true)
		attest(T.allows(Number.NaN)).equals(false)
		attest(T.allows(true)).equals(false)
	})

	it("literals can be included in domain branches", () => {
		const T = type("string|bigint|true")
		attest(T.json).snap(["bigint", "string", { unit: true }])
		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "domain",
			path: [],
			cases: { '"bigint"': true, '"string"': true, '"boolean"': { unit: true } }
		})
		attest(T.allows("foo")).equals(true)
		attest(T.allows(5n)).equals(true)
		attest(T.allows(true)).equals(true)
		attest(T.allows(5)).equals(false)
	})

	const getPlaces = () =>
		scope({
			rainForest: {
				climate: "'wet'",
				color: "'green'",
				isRainForest: "true"
			},
			desert: { climate: "'dry'", color: "'brown'", isDesert: "true" },
			sky: { climate: "'dry'", color: "'blue'", isSky: "true" },
			ocean: { climate: "'wet'", color: "'blue'", isOcean: "true" }
		})

	it("nested", () => {
		const $ = getPlaces()
		const climate = $.type("ocean | sky | rainForest | desert")

		const missingLabel = climate({
			climate: "wet",
			color: "blue"
		})

		attest(missingLabel.toString()).snap("isOcean must be true (was missing)")

		const twoMissingKeys = climate({
			color: "blue"
		})

		attest(twoMissingKeys.toString()).snap('climate must be "dry" or "wet"')

		attest(discriminantJsonOf(climate.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["color"],
			cases: {
				'"blue"': {
					kind: "unit",
					path: ["climate"],
					cases: {
						'"dry"': { required: [{ key: "isSky", value: { unit: true } }] },
						'"wet"': { required: [{ key: "isOcean", value: { unit: true } }] }
					}
				},
				'"brown"': {
					required: [
						{ key: "climate", value: { unit: "dry" } },
						{ key: "isDesert", value: { unit: true } }
					]
				},
				'"green"': {
					required: [
						{ key: "climate", value: { unit: "wet" } },
						{ key: "isRainForest", value: { unit: true } }
					]
				}
			}
		})
	})

	// https://github.com/arktypeio/arktype/issues/963
	it("described union discriminated by its value", () => {
		const Primitive = type("string | number").describe("a primitive")
		attest(Primitive({}).toString()).snap("must be a primitive")
		const Letter = type("'a' | 'b' | 'c'").describe("a letter")
		attest(Letter("d").toString()).snap("must be a letter")
	})

	it("described branches discriminated by their value", () => {
		const T = type("string < 2")
			.describe("short")
			.or(type("number").describe("a count"))
		attest(T({}).toString()).snap("must be a count or short")
	})

	it("described union discriminated at a key", () => {
		const Shape = type({ kind: "'circle'", r: "number" })
			.or({ kind: "'square'", s: "number" })
			.describe("a shape")
		attest(Shape({ kind: "triangle" }).toString()).snap("must be a shape")
		attest(type({ shape: Shape })({ shape: {} }).toString()).snap(
			"shape must be a shape"
		)
	})

	it("described union reaching a default case", () => {
		const Event = type({ id: "0", k1: "number" })
			.or({ id: "1", k2: "number" })
			.or({ name: "string" })
			.describe("an event")
		attest(Event({}).toString()).snap("must be an event")
		attest(Event(5).toString()).snap("must be an event")
	})

	it("described branches discriminated at a key", () => {
		const Shape = type({ kind: "'circle'", r: "number" })
			.describe("a circle")
			.or(type({ kind: "'square'", s: "number" }).describe("a square"))
		attest(Shape({ kind: "triangle" }).toString()).snap(
			'kind must be "circle" or "square"'
		)
	})

	it("prefers a key every branch holds to one with more cases", () => {
		const T = type({ kind: "'a'", channel: "'open' | 'closed'", x: "string" })
			.or({ kind: "'b'", channel: "'read' | 'write'", y: "number" })
			.or({ kind: "'c'", z: "boolean" })
		attest(T.internal.assertIs("union").discriminant?.path).snap(["kind"])
		attest(T({ kind: "c", z: 1 }).toString()).snap("z must be boolean")
	})

	it("cases include units no pair of branches was told apart by", () => {
		// each pair with the third branch differs first at g, so only the
		// branches themselves hold its id
		const T = type({ g: "'x'", id: "1", a: "string" })
			.or({ g: "'x'", id: "2", b: "string" })
			.or({ g: "'y'", id: "4", d: "string" })
			.or({ e: "string" })
		attest(Object.keys(T.internal.assertIs("union").discriminant!.cases)).snap([
			"1",
			"2",
			"4",
			"default"
		])
		attest(T({ g: "y", id: 4 }).toString()).snap(
			"d must be a string or e must be a string"
		)
		attest(T({ id: 5 }).toString()).snap(
			"id must be 1, 2 or 4 or e must be a string"
		)
	})

	it("cases include domains no pair of branches was told apart by", () => {
		const T = type({ g: "'x'", v: "string", a: "string" })
			.or({ g: "'x'", v: "number", b: "string" })
			.or({ g: "'y'", v: "boolean", d: "string" })
			.or({ e: "string" })
		attest(T({ g: "y", v: true }).toString()).snap(
			"d must be a string or e must be a string"
		)
	})

	it("indiscriminable", () => {
		const T = getPlaces().type([
			"ocean",
			"|",
			{
				climate: "'wet'",
				color: "'blue'",
				indistinguishableFrom: "ocean"
			}
		])

		attest(discriminantJsonOf(T.internal.assertIs("union"))).equals(null)
	})

	it("discriminate optional key", () => {
		const T = type({
			direction: "'forward' | 'backward'",
			"operator?": "'by'"
		}).or({
			duration: "'s' | 'min' | 'h'",
			operator: "'to'"
		})

		attest(discriminantJsonOf(T.internal.assertIs("union"))).equals(null)
	})

	it("overlapping default case", () => {
		const T = getPlaces().type([
			"ocean|rainForest",
			"|",
			{ temperature: "'hot'" }
		])

		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["color"],
			cases: {
				'"blue"': [
					{
						required: [
							{ key: "climate", value: { unit: "wet" } },
							{ key: "isOcean", value: { unit: true } }
						]
					},
					{ required: [{ key: "temperature", value: { unit: "hot" } }] }
				],
				'"green"': [
					{
						required: [
							{ key: "climate", value: { unit: "wet" } },
							{ key: "isRainForest", value: { unit: true } }
						]
					},
					{ required: [{ key: "temperature", value: { unit: "hot" } }] }
				],
				default: {
					required: [{ key: "temperature", value: { unit: "hot" } }],
					domain: "object"
				}
			}
		})
	})

	it("discriminable default", () => {
		const T = getPlaces().type([
			{ temperature: "'cold'" },
			"|",
			["ocean|rainForest", "|", { temperature: "'hot'" }]
		])

		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["color"],
			cases: {
				'"blue"': [
					{
						required: [
							{ key: "climate", value: { unit: "wet" } },
							{ key: "isOcean", value: { unit: true } }
						]
					},
					{
						required: [
							{ key: "temperature", value: [{ unit: "cold" }, { unit: "hot" }] }
						]
					}
				],
				'"green"': [
					{
						required: [
							{ key: "climate", value: { unit: "wet" } },
							{ key: "isRainForest", value: { unit: true } }
						]
					},
					{
						required: [
							{ key: "temperature", value: [{ unit: "cold" }, { unit: "hot" }] }
						]
					}
				],
				default: {
					required: [
						{ key: "temperature", value: [{ unit: "cold" }, { unit: "hot" }] }
					],
					domain: "object"
				}
			}
		})
	})

	it("won't discriminate between possibly empty arrays", () => {
		const T = type("string[]|boolean[]")
		attest(discriminantJsonOf(T.internal.assertIs("union"))).equals(null)
	})

	it("won't discriminate at an index a variadic element shifts", () => {
		// null is at [0] only in [null]
		const Postfixed = type(["...", "number[]", "false"]).or([
			"...",
			"string[]",
			"null"
		])
		attest(discriminantJsonOf(Postfixed.internal.assertIs("union"))).equals(
			null
		)
		// null is at [1] only in [string, null]
		const Prefixed = type(["...", "string[]", "null"]).or([
			"number",
			"...",
			"false[]"
		])
		attest(discriminantJsonOf(Prefixed.internal.assertIs("union"))).equals(null)
	})

	it("discriminant path including symbol", () => {
		const s = Symbol("lobmyS")
		const sRef = registeredReference(s)
		const T = type({ [s]: "0", "a?": "string" }).or({ [s]: "1" })
		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: [sRef],
			cases: {
				"0": { optional: [{ key: "a", value: "string" }] },
				"1": true
			}
		})

		attest(T.allows({ [s]: 0 })).equals(true)
		attest(T.allows({ [s]: -1 })).equals(false)

		attest(T({ [s]: 1 })).equals({ [s]: 1 })
		attest(T({ [s]: 2 }).toString()).snap("[Symbol(lobmyS)] must be 0 or 1")
	})

	// https://github.com/arktypeio/arktype/issues/1100
	it("discriminated null + object", () => {
		const Company = type({
			id: "number"
		}).or("string | null")

		attest(Company(null)).equals(null)
		attest(Company({ id: 1 })).equals({ id: 1 })
		attest(Company("foo")).equals("foo")
		attest(Company(5)?.toString()).snap("must be a string, an object or null")
	})

	it("differing inner discriminated paths", () => {
		const Discriminated = type(
			{
				innerA: {
					id: "1"
				}
			},
			"|",
			{
				innerB: {
					id: "1"
				}
			}
		)
			.or({ innerA: { id: "2" } })
			.or({ innerB: { id: "2" } })

		const Union = Discriminated.internal.assertIs("union")

		attest(discriminantJsonOf(Union)).snap(null)

		attest(Union({ innerA: { id: 1 } })).equals({ innerA: { id: 1 } })
		attest(Union({ innerB: { id: 1 } })).equals({ innerB: { id: 1 } })
		attest(Union({ innerA: { id: 2 } })).equals({ innerA: { id: 2 } })
		attest(Union({ innerB: { id: 2 } })).equals({ innerB: { id: 2 } })

		attest(Union({})?.toString()).snap(
			"innerA must be an object or innerB must be an object"
		)
	})

	it("allows strict discriminated keys", () => {
		const AorB = type({
			type: "'A'",
			"a?": "string"
		})
			.or({
				type: "'B'"
			})
			.onUndeclaredKey("reject")

		attest(discriminantJsonOf(AorB.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["type"],
			cases: {
				'"A"': {
					undeclared: "reject",
					required: [{ key: "type", value: {} }],
					optional: [{ key: "a", value: "string" }]
				},
				'"B"': { undeclared: "reject", required: [{ key: "type", value: {} }] }
			}
		})

		attest(AorB({ type: "A" })).equals({ type: "A" })
	})

	it("can discriminated objects with disjoint strict keys", () => {
		const AorB = type({
			"+": "reject",
			something: "'A'"
		}).or({
			"+": "reject",
			something: "'B'",
			somethingelse: "number"
		})

		attest(discriminantJsonOf(AorB.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["something"],
			cases: {
				'"A"': {
					undeclared: "reject",
					required: [{ key: "something", value: {} }]
				},
				'"B"': {
					undeclared: "reject",
					required: [
						{ key: "something", value: {} },
						{ key: "somethingelse", value: "number" }
					]
				}
			}
		})

		attest(AorB({ something: "A" })).snap({ something: "A" })
	})

	it("includes non-disjoint branches in corresponding cases", () => {
		const T = type({
			id: "0",
			k1: "number"
		})
			.or({ id: "1", k2: "number" })
			.or({
				name: "string"
			})

		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["id"],
			cases: {
				"0": [
					{ required: [{ key: "k1", value: "number" }] },
					{ required: [{ key: "name", value: "string" }] }
				],
				"1": [
					{ required: [{ key: "k2", value: "number" }] },
					{ required: [{ key: "name", value: "string" }] }
				],
				default: {
					required: [{ key: "name", value: "string" }],
					domain: "object"
				}
			}
		})

		// should hit the case discriminated for id: 1,
		// but still resolve correctly via the { name: string } branch
		attest(T({ name: "foo", id: 1 })).unknown.snap({ name: "foo", id: 1 })
	})

	it("correctly dsicriminated onDeclaredKey: reject in the above scenario", () => {
		const T = type({
			id: "0",
			k1: "number"
		})
			.or({ id: "1", k2: "number" })
			.or({
				"+": "reject",
				name: "string"
			})

		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["id"],
			cases: {
				"0": { required: [{ key: "k1", value: "number" }] },
				"1": { required: [{ key: "k2", value: "number" }] },
				default: {
					undeclared: "reject",
					required: [{ key: "name", value: "string" }],
					domain: "object"
				}
			}
		})

		// now that we are rejecting undeclared keys, all branches fail
		attest(T({ name: "foo", id: 1 }).toString()).snap(
			"k2 must be a number (was missing)"
		)
	})

	it("discriminate array and tuple", () => {
		const T = type("null[] | false").or([type.undefined])

		const selected = T.select({
			kind: "union",
			method: "assertFind"
		})

		attest(discriminantJsonOf(selected)).snap({
			kind: "domain",
			path: [],
			cases: {
				'"object"': [
					{
						sequence: { prefix: [{ unit: "undefined" }] },
						proto: "Array",
						exactLength: 1
					},
					{ sequence: { unit: null }, proto: "Array" }
				],
				'"boolean"': { unit: false }
			}
		})
	})

	it("discriminate bounded array and tuple", () => {
		const T = type("3 <= null[] <= 10 | false").or([type.undefined])

		const selected = T.select({
			kind: "union",
			method: "assertFind"
		})

		attest(discriminantJsonOf(selected)).snap({
			kind: "domain",
			path: [],
			cases: {
				'"object"': [
					{
						sequence: { prefix: [{ unit: "undefined" }] },
						proto: "Array",
						exactLength: 1
					},
					{
						sequence: { unit: null },
						proto: "Array",
						maxLength: 10,
						minLength: 3
					}
				],
				'"boolean"': { unit: false }
			}
		})
	})

	it("tuple element case includes overlapping tuples", () => {
		const $ = scope({})
		const T = $.type(["'x'", "string"])
			.or(["unknown", "undefined"])
			.or(["1", "object"])

		attest(T.allows(["x", undefined])).equals(true)
		attest(T(["x", undefined])).equals(["x", undefined])
	})

	it("keeps a union at the discriminant path of an overlapping branch", () => {
		const $ = scope({})
		const T = $.type({ a: "string | number", b: "1 | 2" })
			.or({ a: "1", b: "string" })
			.or({ a: "string", b: "string" })

		attest(T.allows({ a: "x", b: 1 })).equals(true)
		attest(T({ a: "x", b: 1 })).equals({ a: "x", b: 1 })
	})

	it("describes an object case only arrays reach as an array", () => {
		attest(type("string | string[]")(5).toString()).snap(
			"must be a string or an array"
		)
		attest(type("string | string[] | Date")(5).toString()).snap(
			"must be a string or an object"
		)
		attest(type({ a: "string | number[]" })({ a: true }).toString()).snap(
			"a must be a string or an array"
		)
	})

	// https://github.com/arktypeio/arktype/issues/1435
	it("splits a literal union at the discriminant into cases", () => {
		const T = type.or(
			{ type: "'a'", val1: "number" },
			{ type: "'b'", val2: "number" },
			{ type: "'c' | 'd'", val3: "number" }
		)
		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["type"],
			cases: {
				'"c"': {
					required: [
						{ key: "type", value: [{ unit: "c" }, { unit: "d" }] },
						{ key: "val3", value: "number" }
					]
				},
				'"d"': {
					required: [
						{ key: "type", value: [{ unit: "c" }, { unit: "d" }] },
						{ key: "val3", value: "number" }
					]
				},
				'"a"': { required: [{ key: "val1", value: "number" }] },
				'"b"': { required: [{ key: "val2", value: "number" }] }
			}
		})
		attest(T({ type: "e" }).toString()).snap(
			'type must be "c", "d", "a" or "b"'
		)
		attest(T({ type: "d" }).toString()).snap(
			"val3 must be a number (was missing)"
		)
		attest(T({ type: "d", val3: 1 })).equals({ type: "d", val3: 1 })
	})

	// https://github.com/arktypeio/arktype/issues/1491
	it("splits literal unions on either side into cases", () => {
		const T = type({ tag: "'a'", a: "number" }).or({
			tag: "'b' | 'c'",
			bc: "string"
		})
		attest(T({}).toString()).snap('tag must be "a", "b" or "c"')
		attest(T({ tag: "c" }).toString()).snap("bc must be a string (was missing)")
	})

	it("a unit in two branches' literal unions is a case of both", () => {
		const T = type.or(
			{ k: "'a' | 'b'", n: "number" },
			{ k: "'c'" },
			{ k: "'b' | 'd'", n: "string" }
		)
		attest(discriminantJsonOf(T.internal.assertIs("union"))).snap({
			kind: "unit",
			path: ["k"],
			cases: {
				'"a"': {
					required: [
						{ key: "k", value: [{ unit: "a" }, { unit: "b" }] },
						{ key: "n", value: "number" }
					]
				},
				'"b"': {
					kind: "domain",
					path: ["n"],
					cases: {
						'"number"': {
							required: [
								{ key: "k", value: [{ unit: "a" }, { unit: "b" }] },
								{ key: "n", value: "number" }
							]
						},
						'"string"': {
							required: [{ key: "k", value: [{ unit: "b" }, { unit: "d" }] }]
						}
					}
				},
				'"c"': true,
				'"d"': {
					required: [
						{ key: "k", value: [{ unit: "b" }, { unit: "d" }] },
						{ key: "n", value: "string" }
					]
				}
			}
		})
		attest(T({ k: "b", n: 1 })).equals({ k: "b", n: 1 })
		attest(T({ k: "b", n: "x" })).equals({ k: "b", n: "x" })
		attest(T({ k: "b" }).toString()).snap("n must be a number or a string")
	})

	it("dimscrinate literal undefined value", () => {
		const T = type(["number[]", "|", ["undefined"]])

		attest(T.assert([])).equals([])
	})

	// https://github.com/arktypeio/arktype/issues/1547
	it("discriminates cyclic union on nested path", () => {
		const s = scope({
			AChild: { type: "'AChild'", children: "(AParent)[] > 0" },
			AParent: { type: "'AParent'", children: "(AChild)[] > 0" },
			BChild: { type: "'BChild'", children: "unknown[]" },
			BParent: {
				type: "'BParent'",
				layout: "number[]",
				children: "(BChild)[] > 0"
			}
		})

		const Thing = s.type("AParent | BParent")

		attest(discriminantJsonOf(Thing.internal.assertIs("union"))).equals({
			kind: "unit",
			path: ["type"],
			cases: {
				'"BParent"': {
					required: [
						{
							key: "children",
							value: {
								sequence: {
									required: [
										{ key: "children", value: "Array" },
										{ key: "type", value: { unit: "BChild" } }
									],
									domain: "object"
								},
								proto: "Array",
								minLength: 1
							}
						},
						{ key: "layout", value: { sequence: "number", proto: "Array" } }
					]
				},
				'"AParent"': {
					required: [
						{
							key: "children",
							value: {
								sequence: `$ark.${s.export().AChild.internal.id}`,
								proto: "Array",
								minLength: 1
							}
						}
					]
				}
			}
		})

		attest(
			Thing({
				type: "BParent",
				layout: "",
				children: [{ type: "BChild", children: [] }]
			}).toString()
		).snap("layout must be an array")
	})

	it("discriminates neither a date nor NaN", () => {
		const $ = scope({})
		const T = $.type({ a: $.enumerated(new Date(0), Number.NaN, 1, 2) })
		const epoch = { a: new Date(0) }

		attest(T(epoch)).equals(epoch)
		attest(T({ a: Number.NaN })).equals({ a: Number.NaN })
		attest(T({ a: new Date(0).toISOString() }).toString()).snap(
			"a must be January 1, 1970, NaN, 1 or 2"
		)
		attest($.type.enumerated(Number.NaN, "a", true)("c").toString()).snap(
			'must be NaN, "a" or true'
		)
	})

	it("case relates a unit to an object whose basis was pruned", () => {
		const $ = scope({})
		const T = $.type({ a: "string" })
			.or({ a: "1 | object", b: "1" })
			.or({ a: { c: "number" }, b: "2" })

		attest(T.allows({ a: 1, b: 1 })).equals(true)
		attest(T.allows({ a: { c: 0 }, b: 2 })).equals(true)
		attest(T.allows({ a: { c: 0 }, b: 3 })).equals(false)
		// a refinement whose basis was pruned
		const U = $.type({ a: "string > 1", b: "1" })
			.or({ a: "number" })
			.or({ a: "null | 'x'", b: "2" })
		attest(U.allows({ a: "xy", b: 1 })).equals(true)
		attest(U.allows({ a: "x", b: 2 })).equals(true)
		attest(U.allows({ a: "y", b: 2 })).equals(false)
	})

	it("prunes a morph's input, not what it pipes to", () => {
		const T = type(["null", "|>", { a: ["string", "=>", s => s.length] }]).or(
			"object"
		)
		attest(T(null)?.toString()).snap("must be an object")
		// the head pruned entirely, the case's input is unknown
		const Keyed = type([
			{ k: "'a'" },
			"|>",
			{ k: ["string", "=>", s => s.length], z: "number" }
		]).or({ k: "'b'" })
		attest(Keyed({ k: "a", z: 1 })).equals({ k: 1, z: 1 })
		attest(Keyed({ k: "a" })?.toString()).snap(
			"z must be a number (was missing)"
		)
	})

	it("number case includes NaN and Infinity", () => {
		const $ = scope({})
		const T = $.type({ a: "number.NaN | number.Infinity | 'x'" })
			.or({ a: "object" })
			.or({ a: "3" })

		attest(T.allows({ a: Number.NaN })).equals(true)
		attest(T.allows({ a: Number.POSITIVE_INFINITY })).equals(true)
		attest(T.allows({ a: 4 })).equals(false)
	})

	it("tuple element case includes a string at a key", () => {
		const $ = scope({})
		const T = $.type({ a: ["'a'"] })
			.or({ a: ["'b'"] })
			.or({ a: "string | null" })
		const U = $.type({ a: ["'a'"] })
			.or({ a: ["'b'"] })
			.or({ "a?": "string" })

		attest(T.allows({ a: "a" })).equals(true)
		attest(T.allows({ a: ["c"] })).equals(false)
		attest(U.allows({ a: "a" })).equals(true)
		attest(U.allows({ a: ["c"] })).equals(false)
	})

	it("keeps a branch reachable through an index of an object that isn't an array", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type(["0", "string"])
				.or(["1", "number"])
				.or("TypedArray.Uint8")
			const bytes = new Uint8Array([0, 5])
			// uncompiled, then compiled
			for (let pass = 0; pass < 2; pass++) {
				attest(T.allows(bytes)).equals(true)
				attest(T(bytes)).unknown.equals(bytes)
				attest(T.allows([0, "a"])).equals(true)
				attest(T.allows([0, 5])).equals(false)
			}
		}

		// an array whose element can't be the case's is still excluded from it
		const Arrays = type(["0", "string"]).or(["1", "number"]).or("boolean[]")
		attest(Arrays([0, 5]).toString()).snap("[1] must be a string")
	})

	it("doesn't discriminate undefined at a path", () => {
		const $ = scope({})
		const T = $.type({ kind: "'c'", v: "undefined" }).or({
			kind: "'c'",
			v: "2"
		})

		attest(T({ kind: "c", v: undefined })).equals({ kind: "c", v: undefined })
		attest(T({ kind: "c" }).toString()).snap(
			"v must be undefined or 2 (was missing)"
		)
		attest(T(0).toString()).snap("must be an object")
	})

	// https://github.com/arktypeio/arktype/issues/1724
	it("undefined at a path beside another discriminant", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type({ k: "1", a: "2" }).or({ k: "3", a: "undefined" })

			for (const data of [0, "s", null, undefined])
				attest(T.allows(data)).equals(false)
			attest(T(0).toString()).snap("must be an object")
			attest(T({ k: 3 }).toString()).snap("a must be undefined or k must be 1")
			attest(T({ k: 3, a: undefined })).equals({ k: 3, a: undefined })

			const Domain = $.type({ k: "1", a: "string" })
				.or({ k: "2", a: "undefined" })
				.or({ k: "3", a: "number" })

			attest(Domain.allows(0)).equals(false)
			attest(Domain.allows({ k: 2 })).equals(false)
			attest(Domain.allows({ k: 2, a: undefined })).equals(true)

			const Deep = $.type({ k: "1", a: { b: "2" } }).or({
				k: "3",
				a: { b: "undefined" }
			})

			attest(Deep.allows({ k: 3, a: 0 })).equals(false)
			attest(Deep.allows({ k: 3, a: {} })).equals(false)
			attest(Deep.allows({ k: 3, a: { b: undefined } })).equals(true)
		}
	})

	// https://github.com/arktypeio/arktype/issues/1724
	it("undefined case on a nested path keeps the object checks", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type({ k: "1", a: "2" }).or({ k: "3", a: "undefined" })

			for (const data of [0, "s", null, undefined])
				attest(T.allows(data)).equals(false)
			attest(T(0).toString()).snap("must be an object")
			attest(T.allows({ k: 3 })).equals(false)
			attest(T.allows({ k: 3, a: undefined })).equals(true)
			attest(T.allows({ k: 1, a: 2 })).equals(true)
		}
	})

	it("undefined case as the only discriminant on a nested path", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type({ a: "2" }).or({ a: "undefined" })

			attest(T(0).toString()).snap("must be an object")
			attest(T({}).toString()).snap("a must be undefined or 2 (was missing)")
			attest(T({ a: undefined })).equals({ a: undefined })

			const Deep = $.type({ a: { b: "2" } }).or({ a: { b: "undefined" } })

			attest(Deep.allows({})).equals(false)
			attest(Deep.allows({ a: 0 })).equals(false)
			attest(Deep({ a: {} }).toString()).snap(
				"a.b must be undefined or 2 (was missing)"
			)
			attest(Deep({ a: { b: undefined } })).equals({ a: { b: undefined } })
		}
	})

	it("undefined domain case keeps the other branches' checks", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type({ a: "string", b: "1" })
				.or({ a: "undefined" })
				.or({ a: "number", b: "2" })

			attest(T(0).toString()).snap("must be an object")
			attest(T({}).toString()).snap("a must be a number, a string or undefined")
			attest(T({ a: undefined })).equals({ a: undefined })
			attest(T({ a: "x", b: 2 }).toString()).snap("b must be 1")
			attest(T({ a: 5, b: 2 })).equals({ a: 5, b: 2 })
		}
	})

	it("primitive with discriminant key", () => {
		const $ = scope({})
		const T = $.type({ length: "3", x: "string" }).or({
			length: "4",
			y: "number"
		})

		attest(T({ length: 3, x: "" })).equals({ length: 3, x: "" })
		attest(T("abc").toString()).snap("must be an object")
	})

	it("object and symbol cases", () => {
		const o = {}
		const sym = Symbol("sym")
		const $ = scope({})
		const T = $.type({ a: $.enumerated(o, sym, 1) })

		attest(T({ a: o })).equals({ a: o })
		attest(T({ a: {} }).toString()).snap("a must be 1, {} or Symbol(sym)")
	})

	it("rejected prop reads", () => {
		// its own scope, so each Type is first called here in any history
		const $ = scope({})
		const reads = (T: type.Any) => {
			let count = 0
			const v = Object.defineProperty({}, "a", {
				get: () => {
					count++
					return 5
				},
				enumerable: true
			})
			attest(T({ v }).toString()).equals("v.a must be a string")
			return count
		}
		const A = $.type({ a: "string" })
		const unioned = reads($.type({ v: A.or("null") }))
		// compiled, A alone reads `a` once more, before checking v holds an object
		attest(reads($.type({ v: A })) - unioned).satisfies("0 | 1")
	})

	it("no discriminant from index signature", () => {
		const T = type({ a: "'x'", "[string]": "'x'" }).or({
			kind: "'a'",
			a: "string"
		})

		attest(T.allows({ a: "x" })).equals(true)
		attest(T({ a: "x" })).equals({ a: "x" })
		attest(T({ kind: "b", a: "y" }).toString()).snap(
			'kind must be "a" or a must be "x"'
		)
	})

	describe("data no case identifies", () => {
		const $ = scope({})
		const Shape = $.type({ kind: "'circle'", r: "number" }).or({
			kind: "'square'",
			side: "number"
		})

		it("can't hold the discriminant", () => {
			attest(Shape(5).toString()).snap("must be an object")
			attest(Shape(null).toString()).snap("must be an object")
			const error = (Shape(5) as type.errors).issues[0]
			attest(error.code).equals("union")
		})

		it("lacks the discriminant's parent", () => {
			const T = $.type({ v: { kind: "'a'", x: "string" } }).or({
				v: { kind: "'b'", y: "number" },
				w: "string"
			})
			attest(T({}).toString()).snap("v must be an object")
			attest(T({ v: 5 }).toString()).snap("v must be an object")
			// a parent that is an object still misses at the key
			attest(T({ v: {} }).toString()).snap('v.kind must be "a" or "b"')
		})

		it("isn't an array at an element discriminant", () => {
			const T = $.type(["'a'", "string"]).or(["'b'", "number"])
			attest(T({}).toString()).snap("must be an array")
			attest(T([]).toString()).snap('[0] must be "a" or "b"')
		})

		it("reaches a default case", () => {
			const Event = $.type({ id: "0", k1: "number" })
				.or({ id: "1", k2: "number" })
				.or({ name: "string" })
			attest(Event({}).toString()).snap(
				"id must be 0 or 1 or name must be a string"
			)
			attest(Event({ id: 5 }).toString()).snap(
				"id must be 0 or 1 or name must be a string"
			)
			// a case still reports only the branches it allows
			attest(Event({ id: 0 }).toString()).snap(
				"k1 must be a number or name must be a string"
			)
			const error = (Event({ id: 5 }) as type.errors).issues[0]
			attest(
				error.code === "union" && error.errors.map(e => [e.code, e.path])
			).snap([
				["discriminant", ["id"]],
				["required", ["name"]]
			])
		})

		it("reaches a default case at its own value", () => {
			const T = $.type("'a' | 'b' | 'c'").or("string > 5")
			attest(T("d").toString()).snap(
				'must be "a", "b", "c" or at least 6 characters'
			)
		})

		it("reaches a default case of another basis", () => {
			const T = $.type("Date").or({ a: "1" }).or({ a: "2" })
			attest(T({ a: 3 }).toString()).snap("a must be 1 or 2 or must be a Date")
			attest(T(5).toString()).snap("must be an object or a Date")
		})

		it("in a cyclic union", () => {
			const T = scope({
				Field: { type: "'field'", value: "string >= 1" },
				Group: { type: "'group'", parts: "Part[]" },
				Part: "Field | Group"
			}).type({ parts: "Part[]" })
			attest(T({ parts: [5] }).toString()).snap("parts[0] must be an object")
		})
	})

	describe("misses", () => {
		it("have their own code and the discriminant's value", () => {
			const $ = scope({})
			const T = $.type({ k: "1.5", a: "string" }).or({
				k: "2.5",
				b: "number"
			})
			const errors = T({ k: 3.5 }) as type.errors
			attest(errors.summary).snap("k must be 1.5 or 2.5")
			// its JSON leaves out the value, which the error holds
			attest(errors.issues[0].data).equals(3.5)
			attest(errors.toJSON()[0]).snap({
				code: "discriminant",
				path: ["k"],
				expected: "1.5 or 2.5",
				message: "must be 1.5 or 2.5"
			})
		})

		it("domain cases", () => {
			const $ = scope({})
			const T = $.type("string | number | bigint").or({ a: "1" })
			const errors = T(Symbol("domainCase")) as type.errors
			attest(errors.summary).snap(
				"must be a bigint, a number, a string or an object"
			)
			const error = errors.issues[0]
			if (error.code !== "discriminant") throw new Error()
			attest(error.discriminantKind).equals("domain")
			attest(error.cases).equals(["bigint", "number", "string", "object"])
			attest((T(true) as type.errors).summary).snap(
				"must be a bigint, a number, a string or an object"
			)
		})

		it("unit cases are the units themselves", () => {
			const o = {}
			const sym = Symbol("unitCase")
			const $ = scope({})
			const T = $.type.enumerated(
				o,
				sym,
				"a",
				1,
				2n,
				-Infinity,
				true,
				null,
				undefined
			)
			const errors = T("z") as type.errors
			attest(errors.summary).snap(
				'must be 1, {}, Symbol(unitCase), -Infinity, 2n, "a", undefined, null or true'
			)
			const error = errors.issues[0]
			if (error.code !== "discriminant") throw new Error()
			attest(error.cases).equals([
				1,
				o,
				sym,
				-Infinity,
				2n,
				"a",
				undefined,
				null,
				true
			])
			attest(error.cases[1]).is(o)
		})

		it("an absent key", () => {
			const $ = scope({})
			const T = $.type({ k: "'a'", x: "string" }).or({
				k: "'b'",
				y: "number"
			})
			const absent = (data: unknown) => {
				const error = (T(data) as type.errors).issues[0]
				if (error.code !== "discriminant") throw new Error()
				return [error.absent, error.message]
			}
			attest(absent({})).snap([true, 'must be "a" or "b"'])
			attest(absent({ k: undefined })).snap([false, 'must be "a" or "b"'])
			// each has its own key so they aren't merged into one v
			const Nested = $.type({ v: { k: "'a'", x: "string" }, "a?": "1" })
				.or({ v: { k: "'b'", y: "number" }, "b?": "1" })
				.or({ v: { k: "'c'" }, "c?": "1" })
			const nestedAbsent = (data: unknown) => {
				const error = (Nested(data) as type.errors).issues[0]
				return error.code === "discriminant" && error.absent
			}
			attest(nestedAbsent({ v: {} })).equals(true)
			attest(nestedAbsent({ v: { k: "d" } })).equals(false)
			attest(nestedAbsent({ v: { k: undefined } })).equals(false)
		})

		it("keep their path when merged", () => {
			const $ = scope({})
			const Disc = $.type({ k: "'a'", x: "string" }).or({
				k: "'b'",
				y: "number"
			})
			const T = $.type({ v: $.type("object").pipe(o => Disc(o)) })
			const errors = T({ v: { k: "c" } }) as type.errors
			attest(errors.summary).snap('v.k must be "a" or "b"')
			attest(errors.issues[0].propString).equals("v.k")
		})

		it("serialize with bigint cases", () => {
			const T = type({ k: "1n", a: "string" }).or({ k: "2n", b: "number" })
			attest(JSON.parse(JSON.stringify(T({ k: "x" })))[0].message).snap(
				"must be 1n or 2n"
			)
		})

		it("in an outer union, print the value at their path", () => {
			const $ = scope({})
			const Disc = $.type({ k: "'a'", x: "string" }).or({
				k: "'b'",
				y: "number"
			})
			const T = $.type({ v: Disc }).or({
				v: { k: "string >= 5" },
				"w?": "string"
			})
			attest(T({ v: { k: "c" } }).toString()).snap(
				'v.k must be "a", "b" or at least 5 characters'
			)
		})

		it("configured text", () => {
			const define = (config: ArkConfig) =>
				scope({}, config)
					.type({ kind: "'a'", x: "string" })
					.or({ kind: "'b'", y: "number" })
			const Configured = define({
				discriminant: {
					message: ctx => `Pick one of ${ctx.cases.length}`
				}
			})
			attest(Configured({ kind: "c" }).toString()).snap("kind: Pick one of 2")
		})
	})

	it("jitless describes cases as compiled", () => {
		const $ = scope({})
		const StringOrFile = $.type("string | File")
		attest(StringOrFile(5).toString()).snap("must be a string or an object")
		attest(StringOrFile({}).toString()).snap("must be a File instance")
		attest($.type("'b' | 1 | 'a'")(2).toString()).snap('must be 1, "a" or "b"')
		const Tagged = $.type({ kind: "'a'", a: "string" }).or({
			kind: "'b'",
			b: "number"
		})
		attest(Tagged({ kind: "a", a: 5 }).toString()).snap("a must be a string")
	})

	// https://github.com/arktypeio/arktype/issues/961
	it("jitless reports every error of the matching case", () => {
		const T = scope({}, { jitless: true })
			.type({ kind: "'a'", x: "string" })
			.or({ kind: "'b'", nested: { "+": "reject", y: "number" } })
			.or({ kind: "'c'", z: "boolean" })

		attest(T.precompilation).equals(undefined)
		attest(T({ kind: "b", nested: { y: "s", z: 1 } }).toString())
			.snap(`nested.y must be a number
nested.z must be removed`)
		attest(T({ kind: "q" }).toString()).snap('kind must be "a", "b" or "c"')
	})

	it("describes a unit case once", () => {
		let calls = 0
		const unit = {
			toJSON: () => {
				calls++
				return { tag: "u" }
			}
		}
		const $ = scope({})
		const T = $.type({ k: $.type.unit(unit) }).or({ k: "'b'", v: "number" })
		attest(T({ k: "c" }).toString()).snap(
			'k must be {"toJSON":"Function(toJSON)"} or "b"'
		)
		const callsOnFirstMiss = calls
		T({ k: "c" })
		attest(calls).equals(callsOnFirstMiss)
	})

	it('does not confuse literal "null" or "undefined" with null or undefined in 2-branch unions', () => {
		const J = type("string.json.parse").to("'null' | 'number'")
		// exercise uncompiled first call and compiled JIT path
		for (let i = 0; i < 3; i++) {
			attest(J("null").toString()).snap('must be "null" or "number"')
			attest(J("123").toString()).snap('must be "null" or "number"')
			attest(J('"null"')).equals("null")
			attest(J('"number"')).equals("number")
		}

		const Obj = type({ a: "'null' | 'number'", b: "string" })
		for (let i = 0; i < 3; i++) {
			attest(Obj({ a: 123, b: 456 }).toString()).snap(
				'a must be "null" or "number"\nb must be a string'
			)
			attest(Obj({ a: null, b: 456 }).toString()).snap(
				'a must be "null" or "number"\nb must be a string'
			)
		}

		const Discriminated = type({ kind: "'null'" }).or({
			kind: "'foo'",
			x: "number"
		})
		const Piped = type("unknown").pipe(x => x, Discriminated)
		for (let i = 0; i < 3; i++) {
			attest(Discriminated({ kind: "foo", x: "bad" }).toString()).snap(
				"x must be a number"
			)
			attest(Discriminated({ kind: null }).toString()).snap(
				'kind must be "foo" or "null"'
			)
			attest(Piped({ kind: null }).toString()).snap(
				'kind must be "foo" or "null"'
			)
		}

		const UndefDiscriminated = type({ kind: "'undefined'" }).or({
			kind: "'string'",
			x: type("number").narrow((n, ctx) => n > 0 || ctx.mustBe("positive"))
		})
		for (let i = 0; i < 3; i++) {
			attest(UndefDiscriminated({ kind: undefined }).toString()).snap(
				'kind must be "undefined" or "string"'
			)
			attest(UndefDiscriminated({ kind: "undefined" })).equals({
				kind: "undefined"
			})
		}
	})

	it("does not drop a branch via derived empty-array length disjoint", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type("string[] == 1 | number[] <= 2 | d'2020-01-01'")
			const expected: [unknown, boolean][] = [
				[[1, 2], true],
				[[1], true],
				[["a"], true],
				[[], true],
				[new Date("2020-01-01"), true],
				[["a", "b"], false],
				[[1, 2, 3], false],
				["nope", false]
			]
			// verify both cold (call 1) and warm (post-JIT call 2)
			for (let pass = 0; pass < 2; pass++) {
				for (const [input, allowed] of expected) {
					attest(T.allows(input)).equals(allowed)
					attest(!(T(input) instanceof type.errors)).equals(allowed)
				}
			}
		}

		const Wrapped = type({
			tags: "string[] == 1 | number[] <= 2 | d'2020-01-01'"
		})
		attest(Wrapped.allows({ tags: [1, 2] })).equals(true)
		attest(Wrapped.allows({ tags: [1, 2] })).equals(true)
		attest(Wrapped.allows({ tags: ["a", "b"] })).equals(false)

		// distinct declared exact lengths still discriminate on length
		const Exact = type("string[] == 1 | number[] == 2 | d'2020-01-01'")
		attest(Exact.internal.assertIs("union").discriminant?.path).equals([
			"length"
		])
		attest(Exact.allows(["a"])).equals(true)
		attest(Exact.allows([1, 2])).equals(true)
		attest(Exact.allows(new Date("2020-01-01"))).equals(true)
		attest(Exact.allows([1])).equals(false)
		attest(Exact.allows([])).equals(false)
	})

	it("keeps index-signature and reject branches reachable across length switches", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const Rec = $.type([
				[["string"], "|", ["number", "number"]],
				"|",
				"Record<string, string>"
			])
			for (let pass = 0; pass < 2; pass++) {
				attest(Rec.allows(["a", "b"])).equals(true)
				attest(Rec(["a", "b"])).unknown.equals(["a", "b"])
				attest(Rec.allows(["a"])).equals(true)
				attest(Rec.allows([1, 2])).equals(true)
				attest(Rec.allows({ a: "x" })).equals(true)
				attest(Rec.allows([1, "a"])).equals(false)
				attest(Rec.allows({ length: 2, a: "x" })).equals(false)
			}

			const Reject = $.type([
				"unknown[] == 1 | number[] == 0",
				"|",
				{ "+": "reject" }
			])
			const fn0 = () => 1
			const fn1 = (x: unknown) => x
			for (let pass = 0; pass < 2; pass++) {
				attest(Reject.allows(fn0)).equals(true)
				attest(Reject.allows(fn1)).equals(true)
				attest(Reject.allows([])).equals(true)
				attest(Reject.allows([1])).equals(true)
				attest(Reject.allows({})).equals(true)
				attest(Reject.allows([1, 2])).equals(false)
				attest(Reject.allows({ length: 1 })).equals(false)
			}

			// built-in non-enumerable Function.name with "+": "reject"
			const ByName = $.type({ name: "'foo'", x: "string" })
				.or({ name: "'bar'", y: "number" })
				.or({ "+": "reject" })
			const foo = function foo() {}
			for (let pass = 0; pass < 2; pass++) {
				attest(ByName.allows(foo)).equals(true)
				attest(ByName.allows({ name: "foo" })).equals(false)
			}

			// nested Record inside tuple element and outer Record
			const TupleRec = $.type([["string"]])
				.or([["number", "number"]])
				.or(["Record<string, string>"])
			const NestedRec = $.type({ a: ["string"] })
				.or({ a: ["number", "number"] })
				.or("Record<string, Record<string, string>>")
			for (let pass = 0; pass < 2; pass++) {
				attest(TupleRec.allows([["a", "b"]])).equals(true)
				attest(TupleRec.allows([[1, "a"]])).equals(false)
				attest(NestedRec.allows({ a: ["a", "b"] })).equals(true)
				attest(NestedRec.allows({ a: [1, "a"] })).equals(false)
			}
		}

		// a declared optional prop still checks via `in`, so it excludes arrays/functions
		const DeclaredOpt = type(["string"])
			.or(["number", "number"])
			.or({ "length?": "string" })
		attest(DeclaredOpt.allows(["a", "b"])).equals(false)
		attest(DeclaredOpt.allows(["a", "b"])).equals(false)
	})

	it("discriminates a Record union with a morph branch without spurious overlap", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const U = $.type("Record<string, string>")
				.or({ kind: "1", v: "string.trim" })
				.or({ kind: "2" })
			// call 1 and post-JIT calls must both succeed without ParseError
			for (let i = 0; i < 3; i++) {
				attest(U({ kind: 1, v: " x " })).equals({ kind: 1, v: "x" })
				attest(U({ kind: 2 })).equals({ kind: 2 })
				attest(U({ a: "ok" })).equals({ a: "ok" })
			}

			const T = $.type("Record<string, string>")
				.or({ k: "1", j: "'a'" })
				.or({ k: "2", j: "'a'" })
				.or({ k: "'b'|'c'" })
			attest(T({ k: 1, j: "b" }).toString()).snap('j must be "a"')
			attest(T.allows({ k: 1, j: "a", x: 1, y: 2, z: 3 })).equals(true)
		}
	})

	// https://github.com/arktypeio/arktype/issues/1778
	it("maintains JIT/jitless parity on +: reject and index signatures for inherited and non-enumerable keys", () => {
		class WithSizeGetter {
			get size() {
				return 0
			}
		}
		const nonEnumSize = Object.defineProperty({}, "size", {
			value: 0,
			enumerable: false
		})
		const protoSize = Object.create({ size: 0 })
		const protoTag = Object.create({ tag: "a" })

		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const U = $.type({ size: "0", x: "string" })
				.or({ size: "1" })
				.or({ "+": "reject" })
			const inputs: [unknown, boolean][] = [
				[new Map(), true],
				[new Set(), true],
				[new WithSizeGetter(), true],
				[nonEnumSize, true],
				[protoSize, true],
				[{ size: 0, x: "ok" }, true],
				[{ size: 1 }, true],
				[{}, true],
				[{ size: 0 }, false],
				[{ size: 2 }, false]
			]
			// verify cold (call 1) and warm (post-JIT call 2+)
			for (let pass = 0; pass < 3; pass++) {
				for (const [input, expected] of inputs) {
					attest(U.allows(input)).equals(expected)
					attest(!(U(input) instanceof type.errors)).equals(expected)
				}
			}

			// transforming branch + "+": "reject"
			const Tf = $.type({ size: "0", x: "string.trim" })
				.or({ size: "1" })
				.or({ "+": "reject" })
			for (let pass = 0; pass < 3; pass++) {
				const m = new Map()
				attest(Tf(m)).is(m)
				attest(Tf({ size: 0, x: " hi " })).equals({ size: 0, x: "hi" })
				attest(Tf({ size: 0 }) instanceof type.errors).equals(true)
			}

			// index signature branch with inherited discriminant key
			const Idx = $.type({ tag: "'a'", x: "string" })
				.or({ tag: "'b'" })
				.or("Record<string, number>")
			for (let pass = 0; pass < 3; pass++) {
				attest(Idx.allows(protoTag)).equals(true)
				attest(!(Idx(protoTag) instanceof type.errors)).equals(true)
				attest(Idx.allows({ tag: "a" })).equals(false)
				attest(Idx.allows({ tag: "a", x: "ok" })).equals(true)
			}

			// nested path with "+": "reject"
			const Nested = $.type({ a: { size: "0", x: "string" } })
				.or({ a: { size: "1" } })
				.or({ a: { "+": "reject" } })
			for (let pass = 0; pass < 3; pass++) {
				attest(Nested.allows({ a: new Map() })).equals(true)
				attest(Nested.allows({ a: { size: 0 } })).equals(false)
				attest(Nested.allows({ a: { size: 0, x: "ok" } })).equals(true)
			}
		}
	})

	it("discriminates large covering unions via the fast path", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const branches = Array.from({ length: 24 }, (_, i) =>
				$.type({ kind: `'v${i}'`, payload: i % 2 === 0 ? "string" : "number" })
			)
			const Large = branches
				.slice(1)
				.reduce<type.Any>((acc, b) => acc.or(b), branches[0])
			const largeDisc =
				Large.internal.is("union") ? Large.internal.discriminant : null
			attest(largeDisc?.kind).equals("unit")
			attest(largeDisc?.path).equals(["kind"])
			for (let pass = 0; pass < 3; pass++) {
				attest(Large.allows({ kind: "v0", payload: "ok" })).equals(true)
				attest(Large.allows({ kind: "v23", payload: 42 })).equals(true)
				attest(Large.allows({ kind: "v23", payload: "bad" })).equals(false)
				attest(Large.allows({ kind: "v99", payload: 0 })).equals(false)
			}

			// mixed depth-0 covering domain union (objects + primitives)
			const Mixed = Large.or("string").or("null")
			const mixedDisc =
				Mixed.internal.is("union") ? Mixed.internal.discriminant : null
			attest(mixedDisc?.kind).equals("domain")
			attest(mixedDisc?.path).equals([])
			for (let pass = 0; pass < 3; pass++) {
				attest(Mixed.allows("hi")).equals(true)
				attest(Mixed.allows(null)).equals(true)
				attest(Mixed.allows({ kind: "v2", payload: "ok" })).equals(true)
				attest(Mixed.allows(123)).equals(false)
			}
		}
	})

	it("keeps basis beside predicates when pruning discriminants", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type({
				a: $.type("string").narrow(s => s.length > 1),
				b: "1"
			})
				.or({ a: "number" })
				.or({ a: "null | 'x'", b: "1" })

			for (let pass = 0; pass < 3; pass++) {
				attest(T.allows({ a: "xy", b: 1 })).equals(true)
				attest(T.allows({ a: "x", b: 1 })).equals(true)
				attest(T.allows({ a: null, b: 1 })).equals(true)
				attest(T.allows({ a: 42 })).equals(true)
				attest(T.allows({ a: "y", b: 1 })).equals(false)
				attest(T.allows({ a: "xy", b: 2 })).equals(false)
				attest(T.allows({ a: true, b: 1 })).equals(false)
			}

			const Obj = $.type({ a: "'foo'" })
				.narrow(o => o.a.length === 3)
				.or({ a: "'bar'" })
				.or($.type("null").or({ a: "'foo'", b: "1" }))

			for (let pass = 0; pass < 3; pass++) {
				attest(Obj.allows({ a: "foo" })).equals(true)
				attest(Obj.allows({ a: "bar" })).equals(true)
				attest(Obj.allows(null)).equals(true)
				attest(Obj.allows({ a: "baz" })).equals(false)
				attest(Obj.allows(42)).equals(false)
			}
		}
	})

	it("doesn't prune a key whose name begins the discriminant's", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type({ data: "object", dataType: "'x'" }).or({
				data: "object",
				dataType: "'y'",
				y: "number"
			})
			// uncompiled, then compiled
			for (let pass = 0; pass < 2; pass++) {
				attest(T.allows({ data: 5, dataType: "x" })).equals(false)
				attest(T.allows({ data: {}, dataType: "x" })).equals(true)
			}
			attest(T({ data: 5, dataType: "x" }).toString()).snap(
				"data must be an object"
			)

			const Structured = $.type({ data: { a: "string" }, dataType: "'x'" }).or({
				data: { a: "string" },
				dataType: "'y'",
				y: "number"
			})
			for (let pass = 0; pass < 2; pass++)
				attest(Structured.allows({ data: null, dataType: "x" })).equals(false)
			attest(Structured({ data: 5, dataType: "x" }).toString()).snap(
				"data must be an object"
			)
		}
	})

	it("case relates a unit to a narrowed type by the basis it keeps", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const T = $.type("'a' | null")
				.pipe(v => v)
				.or("string.url")
				.or("number")
			// discriminated uncompiled by data no branch allows, then compiled
			for (let pass = 0; pass < 2; pass++) {
				attest(T(undefined)?.toString()).snap(
					'must be a number, a string, "a" or null'
				)
				attest(T("b")?.toString()).snap('must be a URL string, "a" or null')
				attest(T(null)).equals(null)
				attest(T("a")).equals("a")
				attest(T("https://arktype.io")).equals("https://arktype.io")
			}

			// a predicate that would allow the unit doesn't overlap its branch
			const NotA = $.type("'a' | null")
				.pipe(v => v)
				.or($.type("string").narrow(s => s !== "a"))
				.or("number")
			attest(NotA(undefined)?.toString()).snap(
				'must be a number, a string, "a" or null'
			)
			attest(NotA("b")).equals("b")

			// an object's predicate above the discriminant
			const Above = $.type({
				o: $.type({ k: "'a'" }).narrow(o => o.k.length === 1),
				"a?": "1"
			})
				.or({ o: { k: "'b'" }, "b?": "1" })
				.or({ o: $.type({ k: "'a'", x: "1" }).or("null"), "c?": "1" })
			for (let pass = 0; pass < 2; pass++) {
				attest(Above(0).toString()).snap("must be an object")
				attest(Above.allows({ o: null })).equals(true)
				attest(Above.allows({ o: { k: "a" } })).equals(true)
				attest(Above.allows({ o: { k: "c" } })).equals(false)
			}
		}

		const isLong = (s: string) => s.length > 1
		const Narrowed = type("string").narrow(isLong).or("symbol")
		attest(discriminantJsonOf(Narrowed.internal.assertIs("union"))).equals({
			kind: "domain",
			path: [],
			cases: {
				'"string"': {
					domain: "string",
					predicate: [registeredReference(isLong)]
				},
				'"symbol"': true
			}
		})
		// a length implies the basis pruned from it
		const Bounded = type("string > 1").or("symbol")
		attest(discriminantJsonOf(Bounded.internal.assertIs("union"))).snap({
			kind: "domain",
			path: [],
			cases: { '"string"': { minLength: 2 }, '"symbol"': true }
		})
	})

	it("a case's branch isn't found to overlap a morph's input of another domain", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			// an object's case holds the morph for its Date, whose input also
			// allows a number, which an object pruned of its basis still isn't
			const T = $.type("string")
				.or({ c: "0" })
				.or($.type("number | d'2000-01-01'").pipe(v => [v]))
			// nor is it a number in a range
			const Ranged = $.type("string")
				.or({ c: "0" })
				.or($.type("number > 0 | d'2000-01-01'").pipe(v => [v]))
			for (let i = 0; i < 3; i++) {
				attest(T({ c: 0 })).equals({ c: 0 })
				attest(T(1)).equals([1])
				attest(T("a")).equals("a")
				attest(T({ c: 1 }).toString()).equals(
					"c must be 0 or must be 2000-01-01"
				)
				attest(Ranged({ c: 0 })).equals({ c: 0 })
				attest(Ranged(1)).equals([1])
				attest(Ranged(0).toString()).equals(
					"must be a string, an object or positive"
				)
			}
			attest(T.allows(new Date("2000-01-01"))).equals(true)
			attest(T.allows(new Date(0))).equals(false)
		}
	})

	it("a morph whose input reaches another branch's case is still indeterminate", () => {
		attest(() =>
			type("string")
				.or({ c: "0" })
				.or(type("number | Date").pipe(v => [v]))
		).throws
			.snap(`ParseError: An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: { c: 0 }
Right: (In: number | Date) => Out<unknown>
Make their inputs disjoint (e.g. with a discriminant key or narrower morph input), or pipe the union of their inputs to a single morph.`)
	})

	it("isolates contextual case errors before falling back on ownEnumerableDefault in allows and apply", () => {
		for (const jitless of [false, true]) {
			const $ = scope({}, { jitless })
			const a = $.type({
				kind: "'a'",
				x: $.type("number").narrow((n, ctx) => n > 0 || ctx.mustBe("positive"))
			})
			const b = $.type({ kind: "'b'", y: "string" })
			const fb = $.type({ "+": "reject", x: "number", z: "string = 'ok'" })
			const u = a.or(b).or(fb)
			const data = Object.assign(Object.create({ kind: "a" }), { x: -1 })
			for (let i = 0; i < 3; i++) {
				attest(u.allows(data)).equals(true)
				attest(u(data)).equals({ x: -1, z: "ok" })
			}
		}
	})

	it("compiles a cyclic case beside a default rejecting its discriminant key", () => {
		for (const jitless of [false, true]) {
			const U = scope(
				{
					node: { a: "number", "next?": "node" },
					text: { a: "string" },
					other: { "+": "reject", c: "string" },
					u: "node | text | other"
				},
				{ jitless }
			).type("u")
			// its first call isn't compiled
			for (let i = 0; i < 2; i++) {
				attest(U({ a: 1, next: { a: 2 } })).equals({ a: 1, next: { a: 2 } })
				attest(U({ c: "x" })).equals({ c: "x" })
				attest(U({ a: 1, next: { a: "2" } }).toString()).snap(
					"next.a must be a number"
				)
				attest(U.allows({ a: 1, next: 5 })).equals(false)
			}
		}
	})
})
