import { attest, contextualize } from "@ark/attest"
import { $ark } from "@ark/schema"
import {
	writeAmbiguousPathMessage,
	writeDuplicateVertexMessage,
	writeEmptyGraphMessage,
	writeLiftEmptyGraphMessage,
	writeMissingInverseMessage,
	writePartialGraphVertexMessage,
	writeSelfEdgeMessage,
	writeUnknownVertexMessage,
	writeUnreachableVertexMessage
} from "@ark/schema/graph"
import { writeIndiscriminableMorphMessage } from "arksets/internal"
import { scope, type, type Type } from "arktype"
import { codec } from "arktype/codecs"
import { graph, project } from "arktype/graph"
import type { To } from "arktype/internal/attributes.ts"

contextualize(() => {
	const Timestamp = graph({
		iso: "string.date.iso",
		ms: "number.integer",
		date: "Date"
	})
		.edge("iso", "date", {
			to: s => new Date(s),
			from: d => d.toISOString()
		})
		.edge("ms", "date", {
			to: n => new Date(n),
			from: d => d.getTime()
		})

	it("vertices and direct edges", () => {
		attest<Type<string>>(Timestamp.at("iso"))
		attest<Type<number>>(Timestamp.at("ms"))
		attest<Type<Date>>(Timestamp.at("date"))
		attest<Type<string>>(Timestamp.vertices.iso)

		const IsoToDate = Timestamp.project("iso", "date")
		attest<Type<(In: string) => To<Date>>>(IsoToDate)
		attest(IsoToDate("1970-01-01T00:00:00.001Z")).equals(new Date(1))
		attest(IsoToDate("not-a-date").toString()).snap(
			"must be an ISO 8601 date or date-time"
		)

		const DateToIso = Timestamp.project("date", "iso")
		attest<Type<(In: Date) => To<string>>>(DateToIso)
		attest(DateToIso(new Date(1))).equals("1970-01-01T00:00:00.001Z")

		// identity projection (1-arg or same from/to) returns the plain vertex Type
		const DateOnly = Timestamp.project("date")
		attest<Type<Date>>(DateOnly)
		attest(DateOnly).is(Timestamp.at("date"))
		attest(Timestamp.project("date", "date")).is(Timestamp.at("date"))
	})

	it("multi-hop shortest path via BFS and automatic codec .encode", () => {
		const IsoToMs = Timestamp.project("iso", "ms")
		attest<Type<(In: string) => To<number>>>(IsoToMs)
		attest(IsoToMs("1970-01-01T00:00:00.005Z")).equals(5)
		attest(IsoToMs(5).toString()).snap("must be a string")

		const MsToIso = Timestamp.project("ms", "iso")
		attest<Type<(In: number) => To<string>>>(MsToIso)
		attest(MsToIso(5)).equals("1970-01-01T00:00:00.005Z")

		// reversible multi-hop path automatically supports .encode
		attest(IsoToMs.encode(5)).equals("1970-01-01T00:00:00.005Z")
		attest(IsoToMs.encode.inferIn).type.toString.snap("number")
		attest(IsoToMs.encode.infer).type.toString.snap("string")
	})

	it("one-way edges work forward and reject reverse projection and .encode", () => {
		const OneWay = graph({
			raw: "string",
			len: "number.integer"
		}).edge("raw", "len", s => s.length)

		const RawToLen = OneWay.project("raw", "len")
		attest(RawToLen("hello")).equals(5)
		attest(() => OneWay.project("len", "raw")).throws(
			writeUnreachableVertexMessage("len", "raw")
		)
		attest(() => RawToLen.encode).throws(
			writeMissingInverseMessage("(In: string) => To<number % 1>")
		)
	})

	it("direct edge overrides longer path and diamond ambiguity throws ParseError", () => {
		const Diamond = graph({
			a: "string",
			b: "number",
			c: "number",
			d: "boolean"
		})
			.edge("a", "b", s => s.length)
			.edge("a", "c", s => s.length * 2)
			.edge("b", "d", n => n > 0)
			.edge("c", "d", n => n > 10)

		attest(() => Diamond.project("a", "d")).throws(
			writeAmbiguousPathMessage("a", "d", ["a", "b", "d"], ["a", "c", "d"])
		)

		// adding a direct edge disambiguates with length 1 < 2
		const Resolved = Diamond.edge("a", "d", s => s === "yes")
		attest(Resolved.project("a", "d")("yes")).equals(true)
		attest(Resolved.project("a", "d")("no")).equals(false)
	})

	it("validates graph construction and vertex errors", () => {
		attest(() => graph({})).throws(writeEmptyGraphMessage())
		attest(() => Timestamp.at("nope" as never)).throws(
			writeUnknownVertexMessage("nope", ["iso", "ms", "date"])
		)
		attest(() => Timestamp.vertex("iso" as never, "string")).throws(
			writeDuplicateVertexMessage("iso")
		)
		attest(() =>
			Timestamp.edge("iso", "iso" as never, ((s: string) => s) as never)
		).throws(writeSelfEdgeMessage("iso"))
	})

	it("structural lifting inside type() for objects, optionals, arrays, tuples", () => {
		const Event = type({
			name: "string",
			at: Timestamp,
			"reminders?": Timestamp.array(),
			window: [Timestamp, Timestamp]
		})

		// unprojected .infer distills cleanly without internal symbols
		attest(Event.infer).type.toString.snap(`{
	name: string
	at: string | number | Date
	reminders?: (string | number | Date)[]
	window: [string | number | Date, string | number | Date]
}`)

		const IsoToDate = Event.project("iso", "date")
		attest<{
			name: string
			at: string
			reminders?: string[]
			window: [string, string]
		}>(IsoToDate.inferIn)
		attest<{
			name: string
			at: Date
			reminders?: Date[]
			window: [Date, Date]
		}>(IsoToDate.infer)

		const decoded = IsoToDate({
			name: "launch",
			at: "1970-01-01T00:00:00.001Z",
			reminders: ["1970-01-01T00:00:00.002Z"],
			window: ["1970-01-01T00:00:00.000Z", "1970-01-01T00:00:00.010Z"]
		})
		attest(decoded).equals({
			name: "launch",
			at: new Date(1),
			reminders: [new Date(2)],
			window: [new Date(0), new Date(10)]
		})

		// standalone project() helper matches .project()
		const IsoToMs = project(Event, "iso", "ms")
		attest(
			IsoToMs({
				name: "launch",
				at: "1970-01-01T00:00:00.001Z",
				window: ["1970-01-01T00:00:00.000Z", "1970-01-01T00:00:00.010Z"]
			})
		).equals({
			name: "launch",
			at: 1,
			window: [0, 10]
		})

		// single-vertex structural projection produces a plain ObjectType
		const DateEvent = Event.project("date")
		attest<{
			name: string
			at: Date
			reminders?: Date[]
			window: [Date, Date]
		}>(DateEvent.infer)
		attest(DateEvent.pick("at").infer).type.toString.snap("{ at: Date }")
		attest(
			DateEvent({
				name: "launch",
				at: new Date(1),
				window: [new Date(0), new Date(10)]
			})
		).equals({
			name: "launch",
			at: new Date(1),
			window: [new Date(0), new Date(10)]
		})
	})

	it("two distinct graphs with identical vertex types stay distinct inside one Type", () => {
		const Upper = graph({ wire: "string", app: "string" }).edge("wire", "app", {
			to: s => s.toUpperCase(),
			from: s => s.toLowerCase()
		})
		const Reverse = graph({ wire: "string", app: "string" }).edge(
			"wire",
			"app",
			{
				to: s => [...s].reverse().join(""),
				from: s => [...s].reverse().join("")
			}
		)

		const Pair = type({ a: Upper, b: Reverse })
		attest(Pair.project("wire", "app")({ a: "ab", b: "ab" })).equals({
			a: "AB",
			b: "ba"
		})
		attest(Pair.project("app", "wire")({ a: "AB", b: "ba" })).equals({
			a: "ab",
			b: "ab"
		})
	})

	it("chained independent graphs and partial vertex mismatch errors", () => {
		const Money = graph({
			cents: "number.integer",
			dollars: "string"
		}).edge("cents", "dollars", {
			to: c => `$${(c / 100).toFixed(2)}`,
			from: s => Math.round(Number(s.slice(1)) * 100)
		})

		const Order = type({
			at: Timestamp,
			total: Money
		})

		const Both = Order.project("iso", "date").project("cents", "dollars")
		attest<{ at: string; total: number }>(Both.inferIn)
		attest<{ at: Date; total: string }>(Both.infer)
		attest(Both({ at: "1970-01-01T00:00:00.005Z", total: 1250 })).equals({
			at: new Date(5),
			total: "$12.50"
		})

		// partial mismatch (iso exists on Timestamp, dollars does not) throws
		attest(() => Order.project("iso", "dollars")).throws(
			writePartialGraphVertexMessage("iso", "dollars", ["iso", "ms", "date"])
		)
	})

	it("entity-level lifting via graph.lift with extra vertices and fused multi-hop", () => {
		// #909 example: JSON string <-> parsed object <-> DB row with id
		const EventGraph = graph
			.lift({
				name: "string",
				at: Timestamp,
				"reminders?": Timestamp.array()
			})
			.vertex("json", "string.json")
			.edge("json", "iso", {
				to: (s, ctx) => {
					try {
						return JSON.parse(s)
					} catch {
						return ctx.error("valid JSON")
					}
				},
				from: obj => JSON.stringify(obj)
			})
			.vertex("db", g => g.at("ms").and({ id: "string" }))
			.edge("db", "ms", ({ id: _, ...rest }) => rest)

		// json -> iso -> date (entity edge piped into fused structural pass)
		const FromJson = EventGraph.project("json", "date")
		attest<
			Type<(In: string) => To<{ name: string; at: Date; reminders?: Date[] }>>
		>(FromJson)
		attest(
			FromJson('{"name":"launch","at":"1970-01-01T00:00:00.001Z"}')
		).equals({
			name: "launch",
			at: new Date(1)
		})

		// date -> iso -> json
		const ToJson = EventGraph.project("date", "json")
		attest(ToJson({ name: "launch", at: new Date(1) })).equals(
			'{"name":"launch","at":"1970-01-01T00:00:00.001Z"}'
		)

		// db -> ms -> date -> iso -> json (one-way db -> ms + fused ms -> iso + iso -> json)
		const DbToJson = EventGraph.project("db", "json")
		attest(DbToJson({ id: "evt_1", name: "launch", at: 1 })).equals(
			'{"name":"launch","at":"1970-01-01T00:00:00.001Z"}'
		)

		// ms -> db has no edge
		attest(() => EventGraph.project("ms", "db")).throws(
			writeUnreachableVertexMessage("ms", "db")
		)

		// plain type without graphs or morphs cannot be lifted
		attest(() => graph.lift({ name: "string" })).throws(
			writeLiftEmptyGraphMessage("{ name: string }")
		)
	})

	it("interoperates with codecs and parse keywords", () => {
		const EpochMs = codec("number.integer", "Date", {
			decode: n => new Date(n),
			encode: d => d.getTime()
		})

		// codec supports project("out", "in") === .encode and project("in") / project("out")
		attest(EpochMs.project("out", "in")(new Date(5))).equals(5)
		attest(EpochMs.project("in")(5)).equals(5)
		attest(EpochMs.project("out")(new Date(5))).equals(new Date(5))

		// graph.lift works directly on a codec/keyword Type
		const ParsedEvent = type({
			name: "string",
			at: "string.date.iso.parse"
		})
		const Lifted = graph
			.lift(ParsedEvent)
			.vertex("json", "string.json")
			.edge("json", "in", {
				to: s => JSON.parse(s),
				from: v => JSON.stringify(v)
			})

		attest(
			Lifted.project(
				"json",
				"out"
			)('{"name":"launch","at":"1970-01-01T00:00:00.001Z"}')
		).equals({ name: "launch", at: new Date(1) })
		attest(
			Lifted.project("out", "json")({ name: "launch", at: new Date(1) })
		).equals('{"name":"launch","at":"1970-01-01T00:00:00.001Z"}')
	})

	it("handles defaults during projection", () => {
		const Settings = type({
			name: "string = 'default'",
			at: Timestamp.default(0)
		})

		// 0 is valid for ms -> keeps default on ms -> date
		const MsToDate = Settings.project("ms", "date")
		attest<{ name?: string; at?: number }>(MsToDate.inferIn)
		attest<{ name: string; at: Date }>(MsToDate.infer)
		attest(MsToDate({})).equals({ name: "default", at: new Date(0) })

		// 0 is not valid for iso -> at becomes required, name keeps its default
		const IsoToDate = Settings.project("iso", "date")
		attest<{ name?: string; at: string }>(IsoToDate.inferIn)
		attest<{ name: string; at: Date }>(IsoToDate.infer)
		attest(IsoToDate({}).toString()).snap("at must be a string (was missing)")
		attest(IsoToDate({ at: "1970-01-01T00:00:00.005Z" })).equals({
			name: "default",
			at: new Date(5)
		})
	})

	it("handles unions (disjoint, plain-first overlap, ambiguous overlap)", () => {
		const Tagged = type({ kind: "'a'", at: Timestamp }).or({
			kind: "'b'",
			label: "string"
		})
		const IsoToDate = Tagged.project("iso", "date")
		attest(IsoToDate.internal.is("union") && IsoToDate.internal.ordered).equals(
			undefined
		)
		attest(IsoToDate({ kind: "a", at: "1970-01-01T00:00:00.001Z" })).equals({
			kind: "a",
			at: new Date(1)
		})
		attest(IsoToDate({ kind: "b", label: "hi" })).equals({
			kind: "b",
			label: "hi"
		})

		// plain branch overlapping projected branch is tried first
		const Nullable = Timestamp.or("null")
		attest(Nullable.project("iso", "date")(null)).equals(null)
		attest(Nullable.project("iso", "date")("1970-01-01T00:00:00.001Z")).equals(
			new Date(1)
		)

		// two distinct graphs with overlapping vertex domains are indeterminate
		const G1 = graph({ a: "string", b: "number" }).edge("a", "b", s => s.length)
		const G2 = graph({ a: "string", b: "boolean" }).edge(
			"a",
			"b",
			s => s.length > 0
		)
		attest(() => type({ tag: "'x'", v: G1 }).or({ tag: "'x'", v: G2 })).throws(
			writeIndiscriminableMorphMessage(
				'{ tag: "x", v: (In: number | string) => Out<number | string> }',
				'{ tag: "x", v: (In: string | false | true) => Out<string | false | true> }'
			)
		)

		// disjoint codec union whose reverse projection overlaps throws ParseError
		const Iso = type("string.date.iso.parse")
		const Ms = codec("number", "Date", {
			decode: n => new Date(n),
			encode: d => d.getTime()
		})
		attest(() => Iso.or(Ms).project("out", "in")).throws(
			writeIndiscriminableMorphMessage(
				Ms.encode.expression,
				Iso.encode.expression
			)
		)
	})

	it("handles cyclic scopes and labels", () => {
		const LabeledTs = Timestamp.label("When")
		const $ = scope({
			Node: { at: LabeledTs, "next?": "Node" }
		}).export()

		const IsoToMs = $.Node.project("iso", "ms")
		attest(
			IsoToMs({
				at: "1970-01-01T00:00:00.001Z",
				next: { at: "1970-01-01T00:00:00.002Z" }
			})
		).equals({ at: 1, next: { at: 2 } })
		attest(IsoToMs({ at: "bad" }).toString()).snap(
			"When must be an ISO 8601 date or date-time"
		)
	})

	it("projecting requires arktype/graph", () => {
		const installed = $ark.project!
		delete $ark.project
		try {
			attest(() => type({ name: "string" }).project("a", "b")).throws(
				'.project requires import "arktype/graph"'
			)
		} finally {
			$ark.project = installed
		}
	})

	it("catches invalid vertex names at compile time", () => {
		const Event = type({ at: Timestamp })
		// @ts-expect-error
		attest(() => Timestamp.at("unknown")).type.errors(
			'Argument of type \'"unknown"\' is not assignable to parameter of type \'"date" | "iso" | "ms"\''
		)
		// @ts-expect-error
		attest(() => Event.project("unknown", "date")).type.errors(
			'Argument of type \'"unknown"\' is not assignable to parameter of type \'"date" | "iso" | "ms"\''
		)
	})

	it("lifts multiple graphs over their common vertex subset and nests graphs inside graphs", () => {
		const Flag = graph({
			iso: "'on' | 'off'",
			ms: "1 | 0"
		}).edge("iso", "ms", {
			to: s => (s === "on" ? 1 : 0),
			from: n => (n === 1 ? "on" : "off")
		})

		// common vertex intersection of Timestamp (iso|ms|date) and Flag (iso|ms) is iso|ms
		const RecordGraph = graph.lift({
			at: Timestamp,
			flag: Flag
		})
		attest<Type<{ at: string; flag: "on" | "off" }>>(RecordGraph.at("iso"))
		attest<Type<{ at: number; flag: 1 | 0 }>>(RecordGraph.at("ms"))
		attest(
			RecordGraph.project(
				"iso",
				"ms"
			)({
				at: "1970-01-01T00:00:00.005Z",
				flag: "on"
			})
		).equals({ at: 5, flag: 1 })
		attest(RecordGraph.project("ms", "iso")({ at: 5, flag: 0 })).equals({
			at: "1970-01-01T00:00:00.005Z",
			flag: "off"
		})

		// lifted graph embeds recursively inside another Type
		const Batch = type({ items: RecordGraph.array() })
		attest(
			Batch.project(
				"iso",
				"ms"
			)({
				items: [{ at: "1970-01-01T00:00:00.001Z", flag: "off" }]
			})
		).equals({ items: [{ at: 1, flag: 0 }] })
	})

	it("validates edge outputs and propagates ctx.error failures", () => {
		const Natural = graph({
			text: "string.integer",
			big: "bigint"
		}).edge("text", "big", {
			to: s => BigInt(s),
			from: (n, ctx) => (n < 0n ? ctx.error("non-negative") : `${n}`)
		})
		const BadOut = graph({
			a: "number",
			b: "string"
		}).edge("a", "b", n => n as never)

		attest(
			type({ n: Natural }).project("big", "text")({ n: -1n }).toString()
		).snap("n must be non-negative")
		attest(BadOut.project("a", "b")(5).toString()).snap("must be a string")
	})

	it("isolates vertex names from Object.prototype and preserves Graph through meta methods", () => {
		attest(() => Timestamp.at("toString" as never)).throws(
			writeUnknownVertexMessage("toString", ["iso", "ms", "date"])
		)
		const WithProtoKey = graph({ toString: "string", n: "number" }).edge(
			"toString",
			"n",
			{ to: s => s.length, from: n => "x".repeat(n) }
		)
		attest(WithProtoKey.project("toString", "n")("abc")).equals(3)

		const Labeled = Timestamp.label("ts")
		attest<typeof Timestamp>(Labeled)
		attest(Labeled.at("iso")("1970-01-01T00:00:00.000Z")).equals(
			"1970-01-01T00:00:00.000Z"
		)
		attest(Labeled.vertices.ms(5)).equals(5)
		attest(
			Labeled.edge("iso", "ms", s => Date.parse(s)).project(
				"iso",
				"ms"
			)("1970-01-01T00:00:00.003Z")
		).equals(3)
	})

	it("handles mixed graphs and codecs in graph.lift, thunk defaults, and piped graph targets", () => {
		// disjoint Graph (iso|ms|date) + codec (in|out) cannot lift
		attest(() =>
			graph.lift({ count: "string.numeric.parse", at: Timestamp })
		).throws("no common graph representations found")

		// compatible Graph (in|date|out) + codec (in|out) lifts cleanly over { in, out }
		const InOutTs = graph({
			in: "string.date.iso",
			date: "Date",
			out: "number.integer"
		})
			.edge("in", "date", {
				to: s => new Date(s),
				from: d => d.toISOString()
			})
			.edge("date", "out", {
				to: d => d.getTime(),
				from: n => new Date(n)
			})
		const Mixed = graph
			.lift({ count: "string.numeric.parse", at: InOutTs })
			.vertex("json", "string.json")
			.edge("json", "in", {
				to: s => JSON.parse(s),
				from: v => JSON.stringify(v)
			})
		attest(
			Mixed.project(
				"json",
				"out"
			)('{"count":"42","at":"1970-01-01T00:00:00.001Z"}')
		).equals({ count: 42, at: 1 })
		attest(Mixed.project("out", "json")({ count: 42, at: 1 })).equals(
			'{"count":"42","at":"1970-01-01T00:00:00.001Z"}'
		)

		// thunk default matches type-level and runtime across projections
		const WithDateDefault = type({
			at: Timestamp.default(() => new Date(0))
		})
		const DateToIso = WithDateDefault.project("date", "iso")
		attest<{ at?: Date }>(DateToIso.inferIn)
		attest<{ at: string }>(DateToIso.infer)
		attest(DateToIso({})).equals({ at: "1970-01-01T00:00:00.000Z" })

		const IsoToDate = WithDateDefault.project("iso", "date")
		attest<{ at: string }>(IsoToDate.inferIn)
		attest(IsoToDate({}).toString()).snap("at must be a string (was missing)")

		// morph piping into a Type containing a Graph projects the piped target
		const FromJson = type("string")
			.pipe(s => JSON.parse(s))
			.to({ at: Timestamp })
		const JsonIsoToDate = FromJson.project("iso", "date")
		attest<string>(JsonIsoToDate.inferIn)
		attest<{ at: Date }>(JsonIsoToDate.infer)
		attest(JsonIsoToDate('{"at":"1970-01-01T00:00:00.005Z"}')).equals({
			at: new Date(5)
		})
	})

	it("avoids redundant intermediate validation on multi-hop projections", () => {
		let midChecks = 0
		const Mid = type("string").narrow(() => {
			midChecks++
			return true
		})
		const Chain = graph({ a: "string", b: Mid, c: "string" })
			.edge("a", "b", { to: s => `${s}b`, from: s => s.slice(0, -1) })
			.edge("b", "c", { to: s => `${s}c`, from: s => s.slice(0, -1) })

		const AToC = Chain.project("a", "c")
		attest(AToC("x")).equals("xbc")
		attest(midChecks).equals(1)

		midChecks = 0
		attest(AToC.encode("xbc")).equals("x")
		attest(midChecks).equals(1)
	})
})
