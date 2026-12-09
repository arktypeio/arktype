import { bench } from "@ark/attest"
import { type } from "arktype"
import { codec } from "arktype/codecs"
import { graph } from "arktype/graph"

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

const EpochMs = codec("number.integer", "Date", {
	decode: n => new Date(n),
	encode: d => d.getTime()
})

const Event = type({
	name: "string",
	at: Timestamp,
	"reminders?": Timestamp.array()
})

const EventGraph = graph
	.lift(Event)
	.vertex("json", "string.json")
	.edge("json", "iso", {
		to: s => JSON.parse(s),
		from: v => JSON.stringify(v)
	})
	.vertex("db", g => g.at("ms").and({ id: "string" }))
	.edge("db", "ms", ({ id: _, ...rest }) => rest)

const isoToDate = Timestamp.project("iso", "date")
const isoToMs = Timestamp.project("iso", "ms")
const eventIsoToMs = Event.project("iso", "ms")
const liftedIsoToMs = EventGraph.project("iso", "ms")
const dbToJson = EventGraph.project("db", "json")
const epochEncode = EpochMs.encode

const isoInput = "1970-01-01T00:00:00.005Z"
const dateInput = new Date(5)
const eventIsoInput = {
	name: "launch",
	at: isoInput,
	reminders: [isoInput]
}
const dbInput = {
	id: "evt_1",
	name: "launch",
	at: 5,
	reminders: [5]
}

bench("graph 1-hop (iso -> date)", () => isoToDate(isoInput)).median([
	137.45,
	"ns"
])

bench("graph 2-hop (iso -> date -> ms)", () => isoToMs(isoInput)).median([
	204.76,
	"ns"
])

bench("structurally lifted (Event iso -> ms)", () =>
	eventIsoToMs(eventIsoInput)).median([753.66, "ns"])

bench("graph.lift fused (EventGraph iso -> ms)", () =>
	liftedIsoToMs(eventIsoInput)).median([692.38, "ns"])

bench("graph.lift 4-hop (EventGraph db -> json)", () =>
	dbToJson(dbInput)).median([2.43, "us"])

bench("codec decode (EpochMs)", () => EpochMs(5)).median([49.06, "ns"])

bench("codec encode (EpochMs.encode)", () => epochEncode(dateInput)).median([
	11.98,
	"ns"
])
