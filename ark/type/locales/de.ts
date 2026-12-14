import {
	actualAtPathOf,
	authoredDescriptionOf,
	describeCause,
	describeMissing,
	groupByPath,
	isCustomBoundUnit,
	labelOf,
	printedActualOf,
	writeKeywordExpected,
	type BoundUnit
} from "@ark/schema/i18n"
import {
	domainOf,
	getBuiltinNameOfConstructor,
	isValidDate,
	timeOf,
	listPattern,
	objectKindOrDomainOf,
	printable,
	type ListType
} from "@ark/util"
import type { Locale } from "../locale.ts"

const listSeparatedBy = (middle: string) =>
	listPattern(
		{ two: " oder ", middle, end: " oder " },
		{ two: " und ", middle, end: " und " }
	)

const commaList = /* @__PURE__ */ listSeparatedBy(", ")

const semicolonList = /* @__PURE__ */ listSeparatedBy("; ")

// items with commas of their own, like 1,5, are separated by semicolons
const list = (items: readonly string[], type: ListType): string =>
	(items.some(item => item.includes(",")) ? semicolonList : commaList)(
		items,
		type
	)

const months = [
	"Januar",
	"Februar",
	"März",
	"April",
	"Mai",
	"Juni",
	"Juli",
	"August",
	"September",
	"Oktober",
	"November",
	"Dezember"
]

const number = (n: number | bigint): string => `${n}`.replace(".", ",")

const pad = (n: number, width: number) => `${n}`.padStart(width, "0")

// in UTC, omitting the time at midnight
const date = (d: Date): string => {
	const year = d.getUTCFullYear()
	const month = d.getUTCMonth()
	const day = d.getUTCDate()
	const hours = d.getUTCHours()
	const minutes = d.getUTCMinutes()
	const seconds = d.getUTCSeconds()
	const milliseconds = d.getUTCMilliseconds()
	if (!hours && !minutes && !seconds && !milliseconds)
		return `${day}. ${months[month]} ${year}`
	let time = `${pad(hours, 2)}:${pad(minutes, 2)}`
	if (seconds || milliseconds) time += `:${pad(seconds, 2)}`
	if (milliseconds) time += `,${pad(milliseconds, 3)}`
	return `${day}. ${months[month]} ${year}, ${time} UTC`
}

// a date is a nominative with its article
const theDate = (date: Date, locale: Locale.Info) => `der ${locale.date(date)}`

// Dates and numbers in the locale's form, other values as code. A bigint
// keeps its suffix, so it isn't read as the number it equals
const print = (value: unknown, locale: Locale.Info): string =>
	value instanceof Date && isValidDate(value) ?
		theDate(value, locale)
	:	locale.verbatim(
			typeof value === "number" ? locale.number(value)
			: typeof value === "bigint" ? `${locale.number(value)}n`
			: printable(value)
		)

// "" is leer, as a length of 0 is
const printUnit = (value: unknown, locale: Locale.Info): string =>
	value === "" ? "leer" : print(value, locale)

// errors print an object by its kind, so its contents never reach a message
const printKind = (data: unknown, locale: Locale.Resolved): string =>
	typeof data === "function" ? locale.nouns.Function
	: typeof data !== "object" || data === null ? print(data, locale)
	: locale.nouns[Array.isArray(data) ? "Array" : "object"]

// an error's actual describes its data, so a message says what the value was
// only where an actual is configured or supplied, as en's do
const was = (e: { readonly actual: string }) => {
	const actual = printedActualOf(e)
	return actual && `, ist aber ${actual}`
}

const mustBe = (expected: string, e: { readonly actual: string }) =>
	`muss ${expected} sein${was(e)}`

// what a missing key or discriminant was
const absent = "nicht vorhanden"

const count = (n: number, locale: Locale.Info, unit?: BoundUnit) =>
	unit ?
		`${locale.number(n)} ${locale.plural(n) === "one" ? unit.singular : unit.plural}`
	:	locale.number(n)

// dative after "mit", accusative after "enthält"
const elements = (n: number, locale: Locale.Info, dative?: true) =>
	count(n, locale, {
		singular: "Element",
		plural: dative ? "Elementen" : "Elemente"
	})

type LengthTarget = {
	readonly data: string | readonly unknown[]
	readonly unit?: BoundUnit
}

const hasLengthUnit = (e: LengthTarget) =>
	isCustomBoundUnit(e.unit) || typeof e.data === "string"

const length = (n: number, e: LengthTarget, locale: Locale.Info, bound = "") =>
	isCustomBoundUnit(e.unit) ? `${bound}${count(n, locale, e.unit)} lang`
	: typeof e.data === "string" ? `${bound}${locale.number(n)} Zeichen lang`
	: `ein Array mit ${bound}${elements(n, locale, true)}`

type LengthCode = "minLength" | "maxLength" | "exactLength"

const lengthBounds = {
	minLength: "mindestens",
	maxLength: "höchstens",
	exactLength: "genau"
} as const

// only a maxLength or exactLength can have a rule of 0
const lengthExpected: Locale.ExpectedWriter<LengthCode> = (e, locale) =>
	e.rule === 0 && !isCustomBoundUnit(e.unit) ?
		typeof e.data === "string" ?
			"leer"
		:	"ein leeres Array"
	:	length(e.rule, e, locale, `${lengthBounds[e.code]} `)

// an empty value is described by expected text alone if it is too short
const lengthActual: Locale.ActualWriter<LengthCode> = (data, e, locale) =>
	!data.length && e.code === "minLength" ? ""
	: data.length || isCustomBoundUnit(e.unit) ? length(data.length, e, locale)
	: "leer"

// a value that must be nonempty is negated, and a nonempty array is counted by what it contains
const lengthMessage: Locale.MessageWriter<LengthCode> = (e, locale) => {
	const custom = isCustomBoundUnit(e.unit)
	if (!custom && e.code === "minLength" && e.rule === 1)
		return `darf nicht leer sein${was(e)}`
	if (custom || typeof e.data === "string")
		return mustBe(lengthExpected(e, locale), e)
	const rule =
		e.rule === 0 ?
			"muss leer sein"
		:	`muss ${lengthBounds[e.code]} ${elements(e.rule, locale)} enthalten`
	return `${rule}${was(e)}`
}

const lengthWriters = {
	expected: lengthExpected,
	actual: lengthActual,
	message: lengthMessage
}

// a path like [0] or ["a b"] needs a noun to be a subject. A title follows
// its path rather than replacing it, since values titled alike, like each
// address's „Name“, are told apart by their paths
const subjectOf = (
	propString: string,
	label: string | undefined,
	locale: Locale.Info
) => {
	const path =
		propString[0] === "[" ?
			`Wert an ${locale.verbatim(propString)}`
		:	locale.verbatim(propString)
	return label === undefined ? path : `${path} („${locale.verbatim(label)}“)`
}

const bound: Locale.ExpectedWriter<"min" | "max"> = (e, locale) =>
	e.rule === 0 && e.exclusive && !e.unit ?
		e.code === "min" ?
			"positiv"
		:	"negativ"
	:	`${
			e.code === "min" ?
				e.exclusive ?
					"größer als"
				:	"mindestens"
			: e.exclusive ? "kleiner als"
			: "höchstens"
		} ${count(e.rule, locale, e.unit)}`

// "muss nicht" means "need not", so an inclusive bound of 0 is negated by "darf"
const boundMessage: Locale.MessageWriter<"min" | "max"> = (e, locale) =>
	e.rule === 0 && !e.exclusive && !e.unit ?
		`darf nicht ${e.code === "min" ? "negativ" : "positiv"} sein${was(e)}`
	:	mustBe(bound(e, locale), e)

const boundValue = (
	value: number | Date,
	e: { readonly code: string; readonly unit?: BoundUnit },
	locale: Locale.Info
): string =>
	typeof value === "number" && e.unit ?
		count(value, locale, e.unit)
	:	print(value, locale)

const boundWriters = {
	expected: bound,
	actual: boundValue,
	message: boundMessage
}

const dateWriters = (relation: string) => {
	const expected: Locale.ExpectedWriter<"before" | "after"> = (e, locale) =>
		`${relation} ${theDate(e.rule, locale)}`
	return {
		expected,
		actual: boundValue,
		message: (e, locale) => mustBe(expected(e, locale), e)
	} satisfies Locale.CodeWriters<"before" | "after">
}

const divisorOf = (rule: number, locale: Locale.Info) =>
	rule === 1 ? "eine ganze Zahl"
	: rule === 2 ? "gerade"
	: `ein Vielfaches von ${locale.number(rule)}`

const predicateOf: Locale.ExpectedWriter<"predicate"> = (e, locale) => {
	const name = (e.predicate ?? e.morph)?.name
	return `gemäß ${name ? locale.verbatim(name) : "einem anonymen Prädikat"} gültig`
}

// false and true are named as one, as a union of them is
const casesOf: Locale.ExpectedWriter<"discriminant"> = (e, locale) =>
	e.discriminantKind === "domain" ?
		locale.list(
			e.cases.map(domain => locale.nouns[domain]),
			"or"
		)
	: e.cases.length === 2 && e.cases.every(value => typeof value === "boolean") ?
		locale.nouns.boolean
	:	locale.list(
			e.cases.map(value => printUnit(value, locale)),
			"or"
		)

const describeProto = (proto: Function, locale: Locale.Resolved) => {
	const builtinName = getBuiltinNameOfConstructor(proto)
	return (
		builtinName ? locale.nouns[builtinName]
		: proto.name ? `eine Instanz von ${locale.verbatim(proto.name)}`
		: "eine Instanz einer anonymen Klasse"
	)
}

// what was thrown is English text, shown as written
const causeOf = (cause: unknown, locale: Locale.Info) =>
	locale.verbatim(describeCause(cause))

const epoch = "ein gültiger Unix-Zeitstempel als ganze Zahl"

const keywordPhrases = {
	"Array.index": "ein Array-Index",
	"FormData.parsed": "ein Objekt mit geparsten Formulardaten",
	"number.epoch": {
		noun: epoch,
		expected: (e, locale) =>
			e.code === "domain" ? "ein Unix-Zeitstempel als Zahl"
			: e.code === "divisor" ? "ein Unix-Zeitstempel als ganze Zahl"
			: e.code === "min" ? `ein Unix-Zeitstempel ab ${locale.number(e.rule)}`
			: e.code === "max" ? `ein Unix-Zeitstempel bis ${locale.number(e.rule)}`
			: epoch
	},
	"object.json": "ein einfaches Objekt oder Array",
	"object.json.stringify": "ein JSON-serialisierbarer Wert",
	"string.alpha": "rein alphabetisch",
	"string.alphanumeric": "rein alphanumerisch",
	"string.base58": "Base58-kodiert",
	"string.base64": "Base64-kodiert",
	"string.base64.url": "Base64url-kodiert",
	"string.capitalize.preformatted": "großgeschrieben",
	"string.creditCard": "eine Kreditkartennummer",
	"string.date": "ein parsbares Datum",
	"string.date.epoch":
		"ein gültiger Unix-Zeitstempel als ganzzahlige Zeichenkette",
	"string.date.iso": "ein Datum oder Zeitpunkt nach ISO 8601",
	"string.date.iso.date": "ein Datum nach ISO 8601",
	"string.date.parse": "ein parsbares Datum",
	"string.digits": "eine Ziffernfolge (0-9)",
	"string.email": "eine E-Mail-Adresse",
	"string.hex": "rein hexadezimal",
	"string.integer": "eine wohlgeformte ganzzahlige Zeichenkette",
	"string.integer.parse":
		"eine ganze Zahl im Bereich Number.MIN_SAFE_INTEGER bis Number.MAX_SAFE_INTEGER",
	"string.ip": "eine IP-Adresse",
	"string.ip.v4": "eine IPv4-Adresse",
	"string.ip.v6": "eine IPv6-Adresse",
	"string.json": "eine JSON-Zeichenkette",
	"string.json.parse": {
		noun: "eine JSON-Zeichenkette",
		actual: (data, e, locale) => (data === "" ? "leer" : print(data, locale))
	},
	"string.lower.preformatted": "kleingeschrieben",
	"string.normalize.NFC.preformatted": "NFC-normalisiert",
	"string.normalize.NFD.preformatted": "NFD-normalisiert",
	"string.normalize.NFKC.preformatted": "NFKC-normalisiert",
	"string.normalize.NFKD.preformatted": "NFKD-normalisiert",
	"string.nonblank": "nicht leer und nicht nur Leerraum",
	"string.numeric": "eine wohlgeformte numerische Zeichenkette",
	"string.numeric.parse": "endlich",
	"string.regex": "ein Regex-Muster",
	"string.semver": "eine semantische Version (siehe https://semver.org/)",
	"string.trim.preformatted": "ohne Leerraum am Anfang und Ende",
	"string.upper.preformatted": "durchgehend großgeschrieben",
	"string.url": "eine URL",
	"string.url.http": "eine HTTP- oder HTTPS-URL",
	"string.url.parse": "eine URL",
	"string.uuid": "eine UUID",
	"string.uuid.v1": "eine UUIDv1",
	"string.uuid.v2": "eine UUIDv2",
	"string.uuid.v3": "eine UUIDv3",
	"string.uuid.v4": "eine UUIDv4",
	"string.uuid.v5": "eine UUIDv5",
	"string.uuid.v6": "eine UUIDv6",
	"string.uuid.v7": "eine UUIDv7",
	"string.uuid.v8": "eine UUIDv8"
} satisfies Locale.Complete["keywordPhrases"]

export const de: Locale.Complete = {
	tag: "de",
	list,
	plural: n => (n === 1 ? "one" : "other"),
	number,
	date,
	verbatim: text => text,
	cite: text => `ein Wert gemäß der Beschreibung „${text}“`,
	// a domain is named by its noun whatever its meta, as en names it
	basis: (basis, locale) => {
		if (basis.code === "domain") return locale.nouns[basis.domain]
		if (basis.code === "morph") {
			return (
				writeKeywordExpected(basis, locale) ??
				locale.cite(basis.meta.description!)
			)
		}
		const authored = authoredDescriptionOf(basis.meta)
		if (authored !== undefined) return locale.cite(authored)
		return basis.code === "unit" ?
				printUnit(basis.unit, locale)
			:	describeProto(basis.proto, locale)
	},
	nouns: {
		bigint: "ein BigInt",
		boolean: "ein Wahrheitswert",
		null: "null",
		number: "eine Zahl",
		object: "ein Objekt",
		string: "eine Zeichenkette",
		symbol: "ein Symbol",
		undefined: "undefined",
		Array: "ein Array",
		Function: "eine Funktion",
		Date: "ein Date-Objekt",
		RegExp: "ein RegExp-Objekt",
		Error: "ein Error-Objekt",
		Map: "eine Map",
		Set: "ein Set",
		String: "ein String-Objekt",
		Number: "ein Number-Objekt",
		Boolean: "ein Boolean-Objekt",
		Promise: "ein Promise",
		WeakMap: "eine WeakMap",
		WeakSet: "ein WeakSet",
		ArrayBuffer: "eine ArrayBuffer-Instanz",
		Blob: "eine Blob-Instanz",
		File: "eine File-Instanz",
		FormData: "eine FormData-Instanz",
		Headers: "eine Headers-Instanz",
		Request: "eine Request-Instanz",
		Response: "eine Response-Instanz",
		URL: "eine URL-Instanz",
		Int8Array: "ein Int8Array",
		Uint8Array: "ein Uint8Array",
		Uint8ClampedArray: "ein Uint8ClampedArray",
		Int16Array: "ein Int16Array",
		Uint16Array: "ein Uint16Array",
		Int32Array: "ein Int32Array",
		Uint32Array: "ein Uint32Array",
		Float32Array: "ein Float32Array",
		Float64Array: "ein Float64Array",
		BigInt64Array: "ein BigInt64Array",
		BigUint64Array: "ein BigUint64Array",
		unknown: "ein beliebiger Wert",
		never: "never"
	},
	keywordPhrases,
	actual: (data, e, locale) => printKind(data, locale),
	message: e => mustBe(e.expected, e),
	line: (e, locale) =>
		`${subjectOf(e.propString, labelOf(e), locale)}${e.custom ? ":" : ""} ${e.message}`,
	domain: {
		expected: (e, locale) => locale.nouns[e.domain],
		actual: (data, e, locale) =>
			typeof data === "number" && !Number.isFinite(data) ?
				`${data}`
			:	locale.nouns[domainOf(data)],
		message: (e, locale) => mustBe(locale.nouns[e.domain], e)
	},
	unit: {
		expected: (e, locale) => printUnit(e.unit, locale),
		actual: (data, e, locale) =>
			data instanceof Date && isValidDate(data) ?
				theDate(data, locale)
			:	printKind(data, locale),
		message: (e, locale) => {
			const unit = printUnit(e.unit, locale)
			return unit === printedActualOf(e) ?
					`muss referenzgleich mit ${unit} sein (wird zum selben Wert serialisiert)`
				:	mustBe(unit, e)
		}
	},
	proto: {
		expected: (e, locale) => describeProto(e.proto, locale),
		actual: (data, e, locale) =>
			!(data instanceof Date) || isValidDate(data) ?
				locale.nouns[objectKindOrDomainOf(data)]
			: timeOf(data) === undefined ? locale.nouns.object
			: "ein ungültiges Date-Objekt",
		message: (e, locale) => mustBe(describeProto(e.proto, locale), e)
	},
	union: {
		expected: (e, locale) => {
			const groups = groupByPath(e, locale)
			if (groups.length === 0) return locale.nouns.never
			return locale.list(
				groups.map(group => {
					// a labeled value is its label, after the path before its key
					const subject =
						group.named !== undefined ?
							`${group.namedAfter}${locale.verbatim(group.named)} `
						:	group.propString &&
							`${subjectOf(group.propString, group.label, locale)} `
					const expected = locale.list(group.expected, "or")
					// a missing key reads as its own error does
					if (group.actual === absent)
						return `${subject}fehlt (muss ${expected} sein)`
					// what the value was, if each error at the path would say so
					const actual =
						(
							group.actual !== undefined &&
							e.errors.every(
								error =>
									error.propString !== group.propString ||
									printedActualOf(error) === group.actual
							)
						) ?
							group.actual
						:	""
					// beside other paths, a comma would blur where each one's text ends
					return `${subject}muss ${expected} sein${
						actual &&
						(groups.length === 1 ? `, ist aber ${actual}` : ` (ist ${actual})`)
					}`
				}),
				"or"
			)
		},
		actual: (data, e, locale) => actualAtPathOf(e) ?? printKind(data, locale),
		message: e => (e.errors.length ? e.expected : mustBe(e.expected, e))
	},
	min: boundWriters,
	max: boundWriters,
	minLength: lengthWriters,
	maxLength: lengthWriters,
	exactLength: lengthWriters,
	divisor: {
		expected: (e, locale) => divisorOf(e.rule, locale),
		message: (e, locale) => mustBe(divisorOf(e.rule, locale), e)
	},
	pattern: {
		expected: (e, locale) => `passend zum Muster ${locale.verbatim(e.rule)}`,
		message: (e, locale) =>
			`muss dem Muster ${locale.verbatim(e.rule)} entsprechen${was(e)}`
	},
	before: dateWriters("spätestens"),
	after: dateWriters("frühestens"),
	notEqual: {
		// "ungleich" takes a dative
		expected: (e, locale) =>
			`ungleich ${boundValue(e.rule, e, locale).replace(/^der /, "dem ")}`,
		actual: boundValue,
		message: e => mustBe(e.expected, e)
	},
	notEqualLength: {
		expected: (e, locale) =>
			hasLengthUnit(e) ?
				`nicht ${length(e.rule, e, locale)}`
			:	`kein Array mit ${elements(e.rule, locale, true)}`,
		actual: (data, e, locale) => length(data.length, e, locale),
		// "muss nicht" means "need not"
		message: (e, locale) =>
			`darf nicht ${
				hasLengthUnit(e) ?
					`${length(e.rule, e, locale)} sein`
				:	`${elements(e.rule, locale)} enthalten`
			}${was(e)}`
	},
	predicate: {
		expected: predicateOf,
		actual: (data, e, locale) =>
			e.morph ?
				`wegen eines Fehlers abgebrochen:\n    ${causeOf(e.cause, locale)}`
			:	printKind(data, locale),
		message: (e, locale) => {
			if (!e.morph) return mustBe(predicateOf(e, locale), e)
			const name = e.morph.name && `von ${locale.verbatim(e.morph.name)} `
			return `konnte ${name}nicht verarbeitet werden:\n    ${causeOf(e.cause, locale)}`
		}
	},
	required: {
		expected: (e, locale) => describeMissing(e.missing, locale),
		actual: absent,
		message: (e, locale) =>
			(
				e.missing.code === "intersection" &&
				authoredDescriptionOf(e.missing.meta) === undefined
			) ?
				"fehlt"
			:	`fehlt (muss ${describeMissing(e.missing, locale)} sein)`
	},
	undeclared: {
		expected: "entfernt",
		actual: "",
		message: "ist nicht erlaubt"
	},
	discriminant: {
		expected: casesOf,
		actual: (data, e, locale) =>
			e.absent ? absent
			: e.discriminantKind === "domain" ? locale.nouns[domainOf(data)]
			: printKind(data, locale),
		message: (e, locale) =>
			e.absent ?
				`fehlt (muss ${casesOf(e, locale)} sein)`
			:	mustBe(casesOf(e, locale), e)
	}
}
