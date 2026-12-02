import { attest, contextualize } from "@ark/attest"
import {
	fromJsonSchema,
	lineOf,
	messageIn,
	scope,
	type,
	type ArkErrors,
	type Locale
} from "arktype"
import { keywordPhrases } from "arktype/internal/keywords/phrases.ts"
import { de } from "arktype/locales/de"
import { en } from "arktype/locales/en"
import { matrixOf } from "./matrix.ts"
import { withConfig } from "./withConfig.ts"

// lib targets ES2020, before ListFormat
const { ListFormat } = Intl as {} as {
	ListFormat: new (
		tag: string,
		options: { type: "conjunction" | "disjunction" }
	) => { format: (items: readonly string[]) => string }
}

contextualize(() => {
	it("is complete", () => {
		attest(Object.keys(de.keywordPhrases)).equals(
			Object.keys(en.keywordPhrases)
		)
		attest(Object.keys(de.nouns).sort()).equals(Object.keys(en.nouns).sort())
		attest(
			(): Locale.Complete => ({
				...de,
				// @ts-expect-error
				keywordPhrases: {}
			})
		).type.errors("is missing")
	})

	it("renders every code and variant", () => {
		attest(matrixOf(de)).snap({
			'string > 0 ← ""': "darf nicht leer sein",
			'string <= 0 ← "x"': "muss leer sein",
			'string == 0 ← "x"': "muss leer sein",
			"unknown[] <= 0 ← [0]": "muss leer sein",
			"unknown[] == 0 ← [0]": "muss leer sein",
			"number >= 0 ← -1": "darf nicht negativ sein",
			"number > 0 ← 0": "muss positiv sein",
			"number <= 0 ← 1": "darf nicht positiv sein",
			"number < 0 ← 0": "muss negativ sein",
			'string >= 1 ← ""': "darf nicht leer sein",
			"unknown[] >= 1 ← []": "darf nicht leer sein",
			"number % 1 ← 2.5": "muss eine ganze Zahl sein",
			'string > 1 ← "x"': "muss mindestens 2 Zeichen lang sein",
			'string <= 1 ← "xx"': "muss höchstens 1 Zeichen lang sein",
			'string == 1 ← "xx"': "muss genau 1 Zeichen lang sein",
			"unknown[] <= 1 ← [0,1]": "muss höchstens 1 Element enthalten",
			"unknown[] == 1 ← [0,1]": "muss genau 1 Element enthalten",
			"number >= 1 ← 0": "muss mindestens 1 sein",
			"number > 1 ← 1": "muss größer als 1 sein",
			"number <= 1 ← 2": "muss höchstens 1 sein",
			"number < 1 ← 1": "muss kleiner als 1 sein",
			'string >= 2 ← "x"': "muss mindestens 2 Zeichen lang sein",
			"unknown[] >= 2 ← [0]": "muss mindestens 2 Elemente enthalten",
			"number % 2 ← 3.5": "muss gerade sein",
			'string > 2 ← "xx"': "muss mindestens 3 Zeichen lang sein",
			'string <= 2 ← "xxx"': "muss höchstens 2 Zeichen lang sein",
			'string == 2 ← "xxx"': "muss genau 2 Zeichen lang sein",
			"unknown[] <= 2 ← [0,1,2]": "muss höchstens 2 Elemente enthalten",
			"unknown[] == 2 ← [0,1,2]": "muss genau 2 Elemente enthalten",
			"number % 5 ← 6.5": "muss ein Vielfaches von 5 sein",
			"number >= 1.5 ← 1.25": "muss mindestens 1,5 sein",
			"number < -1.5 ← -1.5": "muss kleiner als -1,5 sein",
			"number != 0 ← 0": "muss ungleich 0 sein",
			"number != 1.5 ← 1.5": "muss ungleich 1,5 sein",
			'string != 2 ← "xx"': "darf nicht 2 Zeichen lang sein",
			"unknown[] != 2 ← [0,1]": "darf nicht 2 Elemente enthalten",
			"unknown[] == 1 ← []": "muss genau 1 Element enthalten",
			"unknown[] >= 2 ← []": "muss mindestens 2 Elemente enthalten",
			"Date < 2000 ← 2001-01-01T00:00:00.000Z":
				"muss spätestens der 31. Dezember 1999, 23:59:59,999 UTC sein",
			"Date <= 2000 ← 2001-05-03T00:00:00.000Z":
				"muss spätestens der 1. Januar 2000 sein",
			"Date >= May 3 ← 2000-05-02T23:00:00.000Z":
				"muss frühestens der 3. Mai 2000 sein",
			"Date > May 3, 12:30 ← 1999-01-01T00:00:00.000Z":
				"muss frühestens der 3. Mai 2000, 12:30:00,001 UTC sein",
			"Date <= May 3, 12:30:05.123 ← 2000-12-31T09:05:00.000Z":
				"muss spätestens der 3. Mai 2000, 12:30:05,123 UTC sein",
			"Date != May 3 ← 2000-05-03T00:00:00.000Z":
				"muss ungleich dem 3. Mai 2000 sein",
			"May 3 ← 2000-05-04T00:00:00.000Z":
				"muss ein Wert gemäß der Beschreibung „2000-05-03“ sein",
			"enumerated Dates ← 2000-05-05T00:00:00.000Z":
				"muss der 3. Mai 2000 oder der 4. Mai 2000 sein",
			"narrowed Date ← 2000-05-03T00:00:00.000Z":
				"muss gemäß einem anonymen Prädikat gültig sein",
			"string ← 5": "muss eine Zeichenkette sein",
			'number ← "x"': "muss eine Zahl sein",
			"number ← NaN": "muss eine Zahl sein",
			"number ← Infinity": "muss eine Zahl sein",
			"bigint ← 1": "muss ein BigInt sein",
			"symbol ← 1": "muss ein Symbol sein",
			"object ← 1": "muss ein Objekt sein",
			"boolean ← 1": "muss ein Wahrheitswert sein",
			"null ← 1": "muss null sein",
			"undefined ← null": "muss undefined sein",
			"'a' ← \"b\"": 'muss "a" sein',
			"5 ← 4": "muss 5 sein",
			"1.5 ← 2.5": "muss 1,5 sein",
			"5n ← 4n": "muss 5n sein",
			"true ← false": "muss true sein",
			"unit object ← {}": "muss {} sein",
			"unit symbol ← 1": "muss Symbol(s) sein",
			"Date ← 1": "muss ein Date-Objekt sein",
			"Date ← Invalid Date": "muss ein Date-Objekt sein",
			"Date ← Object.create(Date.prototype)": "muss ein Date-Objekt sein",
			"Array ← {}": "muss ein Array sein",
			"Map ← []": "muss eine Map sein",
			"Set ← Map": "muss ein Set sein",
			'RegExp ← "a"': "muss ein RegExp-Objekt sein",
			"Error ← {}": "muss ein Error-Objekt sein",
			"Promise ← 1": "muss ein Promise sein",
			"Uint8Array ← []": "muss ein Uint8Array sein",
			"instanceOf ← 1970-01-01T00:00:00.000Z": "muss eine Instanz von Foo sein",
			'/^a.*$/ ← "b"': "muss dem Muster ^a.*$ entsprechen",
			'/a/i ← "b"': "muss dem Muster a entsprechen",
			"narrow named ← 3": "muss gemäß isEven gültig sein",
			"narrow anonymous ← 1": "muss gemäß einem anonymen Prädikat gültig sein",
			"narrow mustBe ← -1":
				"muss ein Wert gemäß der Beschreibung „positiv“ sein",
			'pipe.try anonymous ← "{"':
				"konnte nicht verarbeitet werden:\n    Error: kaputt",
			'pipe.try named ← "{"':
				"konnte von parse nicht verarbeitet werden:\n    Error: kaputt",
			"required string ← {}": "a fehlt (muss eine Zeichenkette sein)",
			"required boolean ← {}": "a fehlt (muss ein Wahrheitswert sein)",
			"required never ← {}": "a fehlt (muss never sein)",
			"required unknown ← {}": "a fehlt",
			"required unknown | string ← {}":
				"a fehlt (muss eine Zeichenkette oder ein beliebiger Wert sein)",
			"required string | number | Date ← {}":
				"a fehlt (muss eine Zahl, eine Zeichenkette oder ein Date-Objekt sein)",
			"required units ← {}": 'a fehlt (muss 1n; "x"; "y" oder 1,5 sein)',
			"required described unit ← {}":
				"a fehlt (muss ein Wert gemäß der Beschreibung „ein x“ sein)",
			"required instanceOf ← {}": "a fehlt (muss eine Instanz von Foo sein)",
			"required string.uuid | number ← {}":
				"a fehlt (muss eine Zahl oder eine Zeichenkette sein)",
			"required string.email | string.uuid ← {}":
				"a fehlt (muss eine Zeichenkette sein)",
			"required string.date.epoch.parse ← {}":
				"a fehlt (muss ein gültiger Unix-Zeitstempel als ganzzahlige Zeichenkette sein)",
			"required number.epoch ← {}": "a fehlt (muss eine Zahl sein)",
			'required, two at one path ← {"b":""}':
				"a fehlt (muss eine Zahl oder eine Zeichenkette sein)",
			"required in a union ← {}":
				"a fehlt (muss never sein) oder b fehlt (muss ein Wahrheitswert sein)",
			"required union in a union ← {}": "a fehlt (muss 1, 2 oder 3 sein)",
			'undeclared ← {"a":"","b":1}': "b ist nicht erlaubt",
			'undeclared in a union ← {"a":"","b":"y"}':
				"b muss eine Zahl oder entfernt sein",
			'discriminant ← {"kind":"triangle"}':
				'kind muss "circle" oder "square" sein',
			"discriminant absent ← {}":
				'kind fehlt (muss "circle" oder "square" sein)',
			'discriminant described ← {"kind":"triangle"}':
				"muss ein Wert gemäß der Beschreibung „eine Form“ sein",
			"discriminant described branches ← true":
				"muss ein Wert gemäß der Beschreibung „eine Anzahl“ oder eine Zeichenkette sein",
			'discriminant numbers ← {"k":3.5}': "k muss 1,5 oder 2,5 sein",
			'discriminant bigints ← {"k":"3n"}': "k muss 1n oder 2n sein",
			'discriminant units ← "d"': 'muss "a", "b" oder "c" sein',
			"discriminant domains ← true":
				"muss ein BigInt, eine Zahl, eine Zeichenkette oder ein Objekt sein",
			'discriminant in an outer union ← {"a":{"kind":"triangle"}}':
				'a muss eine Zeichenkette sein oder a.kind muss "circle" oder "square" sein',
			"discriminant unreadable ← 5": "muss ein Objekt sein",
			'discriminant beside a default ← {"id":5}':
				"id muss 0 oder 1 sein oder name fehlt (muss eine Zeichenkette sein)",
			'discriminant cases beside a default ← "d"':
				'muss "a", "b", "c" oder mindestens 6 Zeichen lang sein',
			"union of paths ← {}":
				"a fehlt (muss eine Zeichenkette sein) oder b fehlt (muss eine Zahl sein)",
			"union described ← {}":
				"muss ein Wert gemäß der Beschreibung „ein a oder b“ sein",
			"union boolean | null ← 1": "muss false, null oder true sein",
			'union of lengths ← "a"': "muss leer oder mindestens 3 Zeichen lang sein",
			"union of array lengths ← [0]":
				"muss ein leeres Array oder ein Array mit mindestens 3 Elementen sein",
			"union of signs ← -1": "muss kleiner als -10 oder mindestens 0 sein",
			"union of decimals ← 4": "muss 1,5; 2,5 oder 3,5 sein",
			'union with an authored branch ← "a"':
				"muss eine E-Mail-Adresse oder ein Wert gemäß der Beschreibung „ein Benutzername“ sein",
			'union with a narrow ← "ab"':
				"muss mindestens 5 Zeichen lang oder gemäß isUpper gültig sein",
			"union at an index ← [true]":
				"Wert an [0] muss eine Zahl oder eine Zeichenkette sein",
			"never ← 5": "muss never sein",
			'never at a path ← {"a":1}': "a muss never sein",
			"intersection ← 3": "muss gerade sein\nmuss größer als 10 sein",
			"intersection with an authored constraint ← 3":
				"muss gerade sein\nmuss ein Wert gemäß der Beschreibung „zweistellig“ sein",
			'path ← {"user":{"address":{"zip":5}}}':
				"user.address.zip muss eine Zeichenkette sein",
			'path at an index ← ["a",1]': "Wert an [1] muss eine Zeichenkette sein",
			'path through an index ← {"a":[1]}': "a[0] muss eine Zeichenkette sein",
			'path of a quoted key ← {"a b":1}':
				'Wert an ["a b"] muss eine Zeichenkette sein',
			"titled at the root ← 5": "muss eine Zeichenkette sein",
			'titled ← {"name":5}': "name („Name“) muss eine Zeichenkette sein",
			'titled length ← {"name":"a"}':
				"name („Name“) muss mindestens 3 Zeichen lang sein",
			"titled required ← {}":
				"name („Name“) fehlt (muss eine Zeichenkette sein)",
			'titled at an index ← ["a",1]':
				"Wert an [1] („Name“) muss eine Zeichenkette sein",
			'titled through an index ← {"list":[1]}':
				"list[0] („Name“) muss eine Zeichenkette sein",
			'titled, two constraints ← {"n":3}':
				"n („Anzahl“) muss gerade sein\nn („Anzahl“) muss größer als 10 sein",
			"titled, two constraints at an index ← [3]":
				"Wert an [0] („Anzahl“) muss gerade sein\nWert an [0] („Anzahl“) muss größer als 10 sein",
			'titled enum ← {"s":"c"}': 's („Name“) muss "a" oder "b" sein',
			'titled discriminated enum ← {"s":"d"}':
				's („Name“) muss "a", "b" oder "c" sein',
			'titled domains ← {"v":true}':
				"v („Name“) muss eine Zahl oder eine Zeichenkette sein",
			"titled union of paths ← {}":
				"a („Name“) fehlt (muss eine Zeichenkette sein) oder b („Alter“) fehlt (muss eine Zahl sein)",
			"described ← 5":
				"muss ein Wert gemäß der Beschreibung „ein Benutzername“ sein",
			"configured expected ← 5":
				"muss ein Wert gemäß der Beschreibung „ein Name“ sein",
			'described length ← "a"':
				"muss ein Wert gemäß der Beschreibung „ein Benutzername“ sein",
			"described array length ← [0]":
				"muss ein Wert gemäß der Beschreibung „ein Paar“ sein",
			'actual suppressed ← "ez"': "muss mindestens 8 Zeichen lang sein",
			'configured actual of an empty value ← ""':
				"darf nicht leer sein, ist aber zu kurz",
			"actual suppressed array ← [0]": "muss mindestens 2 Elemente enthalten",
			"configured writer reading the description ← 3":
				"muss more than 5 (!) sein",
			'Array.index ← "x"': "muss ein Array-Index sein",
			'number.epoch ← "x"': "muss ein Unix-Zeitstempel als Zahl sein",
			"object.json ← Map": "muss ein einfaches Objekt oder Array sein",
			"object.json.stringify ← [cyclic]":
				"muss ein JSON-serialisierbarer Wert sein",
			'string.alpha ← " x"': "muss rein alphabetisch sein",
			'string.alphanumeric ← " x"': "muss rein alphanumerisch sein",
			'string.base58 ← " x"': "muss Base58-kodiert sein",
			'string.base64 ← "x"': "muss Base64-kodiert sein",
			'string.base64.url ← "x"': "muss Base64url-kodiert sein",
			'string.capitalize.preformatted ← "x"': "muss großgeschrieben sein",
			'string.creditCard ← "x"': "muss eine Kreditkartennummer sein",
			'string.date ← "x"': "muss ein parsbares Datum sein",
			'string.date.iso ← "x"':
				"muss ein Datum oder Zeitpunkt nach ISO 8601 sein",
			'string.date.iso.date ← "x"': "muss ein Datum nach ISO 8601 sein",
			'string.date.parse ← "x"': "muss ein parsbares Datum sein",
			'string.digits ← "x"': "muss eine Ziffernfolge (0-9) sein",
			'string.email ← "x"': "muss eine E-Mail-Adresse sein",
			'string.hex ← "x"': "muss rein hexadezimal sein",
			'string.integer ← "x"':
				"muss eine wohlgeformte ganzzahlige Zeichenkette sein",
			'string.integer.parse ← "9007199254740993"':
				"muss eine ganze Zahl im Bereich Number.MIN_SAFE_INTEGER bis Number.MAX_SAFE_INTEGER sein",
			'string.ip ← "x"': "muss eine IP-Adresse sein",
			'string.ip.v4 ← "x"': "muss eine IPv4-Adresse sein",
			'string.ip.v6 ← "x"': "muss eine IPv6-Adresse sein",
			'string.json ← "x"': "muss eine JSON-Zeichenkette sein",
			'string.json.parse ← "x"': "muss eine JSON-Zeichenkette sein",
			'string.lower.preformatted ← "X"': "muss kleingeschrieben sein",
			'string.nonblank ← ""': "muss nicht leer und nicht nur Leerraum sein",
			'string.numeric ← "x"':
				"muss eine wohlgeformte numerische Zeichenkette sein",
			'string.numeric.parse ← "1e400"': "muss endlich sein",
			'string.regex ← "("': "muss ein Regex-Muster sein",
			'string.semver ← "x"':
				"muss eine semantische Version (siehe https://semver.org/) sein",
			'string.trim.preformatted ← " x"':
				"muss ohne Leerraum am Anfang und Ende sein",
			'string.upper.preformatted ← "x"':
				"muss durchgehend großgeschrieben sein",
			'string.url ← "x"': "muss eine URL sein",
			'string.url.http ← "x"': "muss eine HTTP- oder HTTPS-URL sein",
			'string.url.parse ← "x"': "muss eine URL sein",
			'string.uuid ← "x"': "muss eine UUID sein",
			'string.uuid.v1 ← "x"': "muss eine UUIDv1 sein",
			'string.uuid.v2 ← "x"': "muss eine UUIDv2 sein",
			'string.uuid.v3 ← "x"': "muss eine UUIDv3 sein",
			'string.uuid.v4 ← "x"': "muss eine UUIDv4 sein",
			'string.uuid.v5 ← "x"': "muss eine UUIDv5 sein",
			'string.uuid.v6 ← "x"': "muss eine UUIDv6 sein",
			'string.uuid.v7 ← "x"': "muss eine UUIDv7 sein",
			'string.uuid.v8 ← "x"': "muss eine UUIDv8 sein",
			'string.json.parse ← ""': "muss eine JSON-Zeichenkette sein",
			"number.epoch ← 1.5": "muss ein Unix-Zeitstempel als ganze Zahl sein",
			"number.epoch ← -900000000000000000000":
				"muss ein Unix-Zeitstempel ab -8640000000000000 sein"
		})
	})

	it("writes none of en's frames", () => {
		attest(
			Object.values(matrixOf(de)).filter(message =>
				/must be|\(was |missing|according to|value at/.test(message)
			)
		).equals([])
	})

	it("renders each keyword phrase an error carries", () => {
		const labels = Object.keys(matrixOf(de))
		attest(
			Object.keys(keywordPhrases).filter(
				alias => !labels.some(label => label.startsWith(`${alias} ←`))
			)
		).snap([
			"FormData.parsed",
			"string.date.epoch",
			"string.normalize.NFC.preformatted",
			"string.normalize.NFD.preformatted",
			"string.normalize.NFKC.preformatted",
			"string.normalize.NFKD.preformatted"
		])
	})

	it("lists as Intl.ListFormat does", () => {
		const or = new ListFormat("de", { type: "disjunction" })
		const and = new ListFormat("de", { type: "conjunction" })
		for (let n = 0; n <= 5; n++) {
			const items = ["a", "b", "c", "d", "e"].slice(0, n)
			attest(de.list(items, "or")).equals(or.format(items))
			attest(de.list(items, "and")).equals(and.format(items))
		}
	})

	it("pluralizes as Intl.PluralRules does", () => {
		const rules = new Intl.PluralRules("de")
		for (const n of [0, 1, 2, 21, 1.5])
			attest(de.plural(n)).equals(rules.select(n) as never)
	})

	it("formats numbers as Intl.NumberFormat does without grouping", () => {
		const format = new Intl.NumberFormat("de", {
			useGrouping: false,
			maximumFractionDigits: 20
		})
		for (const n of [0, 1, -1.5, 0.0001, 1234567.25, 9007199254740991])
			attest(de.number(n)).equals(format.format(n))
	})

	it("renders when configured", () => {
		withConfig({ locale: de }, () =>
			attest(scope({}).type({ name: "string" })({}).toString()).snap(
				"name fehlt (muss eine Zeichenkette sein)"
			)
		)
		withConfig({ locale: () => de }, () =>
			attest(type("string >= 3")("ab").toString()).snap(
				"muss mindestens 3 Zeichen lang sein"
			)
		)
	})

	// https://github.com/arktypeio/arktype/issues/1412
	it("writes constraints described alike once", () => {
		const Email = type("string.email > 0", "@", "Email is not valid")
		attest((Email("") as ArkErrors).summaryIn(de))
			.snap(`muss ein Wert gemäß der Beschreibung „Email is not valid“ sein
muss ein Wert gemäß der Beschreibung „Email is not valid“ sein`)
	})

	it("writes what a union is configured to expect after its path", () => {
		const Shape = type({ a: "string" })
			.or({ b: "number" })
			.configure({ expected: "eine Form" })
		const out = type({ shape: Shape })({ shape: {} })
		attest((out as ArkErrors).summaryIn(de)).snap(
			"shape muss ein Wert gemäß der Beschreibung „eine Form“ sein"
		)
	})

	it("writes a line's subject before its message, and a colon before a custom one", () => {
		const Email = type("string.email").configure({
			message: "Bitte eine gültige E-Mail-Adresse eingeben"
		})
		const T = type({
			name: "string",
			email: Email,
			emails: Email.array(),
			"a b": Email
		})
		const out = T({ name: 1, email: "x", emails: ["x"], "a b": "x" })
		attest((out as ArkErrors).summaryIn(de))
			.snap(`name muss eine Zeichenkette sein
email: Bitte eine gültige E-Mail-Adresse eingeben
emails[0]: Bitte eine gültige E-Mail-Adresse eingeben
Wert an ["a b"]: Bitte eine gültige E-Mail-Adresse eingeben`)
		// its message is the same at the root, where no line is written
		attest((Email("x") as ArkErrors).summaryIn(de)).snap(
			"Bitte eine gültige E-Mail-Adresse eingeben"
		)
	})

	it("writes a title as a line's subject, and a colon before a custom message", () => {
		const Email = type("string.email").configure({
			title: "E-Mail",
			message: "Bitte eine gültige E-Mail-Adresse eingeben"
		})
		const T = type({
			name: type("string").configure({ title: "Name" }),
			email: Email,
			emails: Email.array()
		})
		const out = T({ name: 1, email: "x", emails: ["x"] })
		attest((out as ArkErrors).summaryIn(de))
			.snap(`name („Name“) muss eine Zeichenkette sein
email („E-Mail“): Bitte eine gültige E-Mail-Adresse eingeben
emails[0] („E-Mail“): Bitte eine gültige E-Mail-Adresse eingeben`)
	})

	it("writes a label as its message's subject, in place of the key it names", () => {
		const Preis = type("number > 0").label("Stückpreis")
		const Order = type({
			billing: { unitPriceCents: Preis },
			prices: Preis.array(),
			// a title follows its path, a label replaces its key
			name: type("string").configure({
				title: "Name",
				label: "Vollständiger Name"
			})
		})
		const out = Order({
			billing: {},
			prices: [0],
			name: 1
		}) as ArkErrors
		attest(out.issues.map(e => messageIn(e, de))).snap([
			"Stückpreis fehlt (muss eine Zahl sein)",
			"Stückpreis muss positiv sein",
			"Vollständiger Name muss eine Zeichenkette sein"
		])
		attest(out.summaryIn(de))
			.snap(`billing: Stückpreis fehlt (muss eine Zahl sein)
prices[0]: Stückpreis muss positiv sein
Vollständiger Name muss eine Zeichenkette sein`)
	})

	it("lists a labeled branch's error by its label", () => {
		const T = type({ email: type("string").label("E-Mail") }).or({
			phone: "number"
		})
		attest((T({ email: 1, phone: "1" }) as ArkErrors).summaryIn(de)).snap(
			"E-Mail muss eine Zeichenkette sein oder phone muss eine Zahl sein"
		)
	})

	it("writes a custom message after a colon unless it begins as its own", () => {
		const T = type({
			a: type("string").configure({
				message: ctx => `muss ${ctx.expected} sein, bitte`
			}),
			b: type("string").configure({ message: "muss ausgefüllt sein" })
		})
		attest((T({ a: 1, b: 1 }) as ArkErrors).summaryIn(de))
			.snap(`a muss eine Zeichenkette sein, bitte
b: muss ausgefüllt sein`)
	})

	it("prints bigints through number and causes through verbatim", () => {
		const marked = {
			...de,
			number: n => `#${n}`,
			verbatim: text => `⟨${text}⟩`
		} satisfies Locale
		attest((type("1n")(2n) as ArkErrors).summaryIn(marked)).snap(
			"muss ⟨#1n⟩ sein"
		)
		const Parsed = type("string").pipe.try(() => {
			throw new Error("kaputt")
		})
		attest(Parsed("x").summaryIn(marked)).snap(`konnte nicht verarbeitet werden:
    ⟨Error: kaputt⟩`)
	})

	it("can be spread to change one sentence", () => {
		const deCompact = {
			...de,
			minLength: {
				...de.minLength,
				message: e => `ist zu kurz (mindestens ${e.rule})`
			}
		} satisfies Locale.Complete
		attest((type("string >= 3")("ab") as ArkErrors).summaryIn(deCompact)).snap(
			"ist zu kurz (mindestens 3)"
		)
		// a described node's text is cited by the shared message
		attest(
			(
				type("string >= 3").describe("ein Benutzername")("ab") as ArkErrors
			).summaryIn(deCompact)
		).snap("muss ein Wert gemäß der Beschreibung „ein Benutzername“ sein")
	})

	it("can be spread to write descriptions as German", () => {
		const deDescribed: Locale = { ...de, cite: text => text }
		attest(
			(
				type("string >= 3").describe("ein Benutzername")("ab") as ArkErrors
			).summaryIn(deDescribed)
		).snap("muss ein Benutzername sein")
		attest(
			(type({ a: type("'x'").describe("ein x") })({}) as ArkErrors).summaryIn(
				deDescribed
			)
		).snap("a fehlt (muss ein x sein)")
	})

	it("uses authored descriptions for missing required properties", () => {
		const T = type({
			a: type("string").describe("ein Benutzername"),
			b: type("string > 3").describe("ein Kürzel", "self"),
			c: type("unknown").describe("eine Nutzlast"),
			d: type("string").describe("ein Code").or("number"),
			e: type("string").describe("ein Benutzername").label("Benutzername")
		})
		attest((T({}) as ArkErrors).summaryIn(de)).snap(
			`a fehlt (muss ein Wert gemäß der Beschreibung „ein Benutzername“ sein)
b fehlt (muss ein Wert gemäß der Beschreibung „ein Kürzel“ sein)
c fehlt (muss ein Wert gemäß der Beschreibung „eine Nutzlast“ sein)
d fehlt (muss eine Zahl oder ein Wert gemäß der Beschreibung „ein Code“ sein)
Benutzername fehlt (muss ein Wert gemäß der Beschreibung „ein Benutzername“ sein)`
		)
		const deDescribed: Locale = { ...de, cite: text => text }
		attest((T({}) as ArkErrors).summaryIn(deDescribed)).snap(
			`a fehlt (muss ein Benutzername sein)
b fehlt (muss ein Kürzel sein)
c fehlt (muss eine Nutzlast sein)
d fehlt (muss eine Zahl oder ein Code sein)
Benutzername fehlt (muss ein Benutzername sein)`
		)

		// outer "self" description overrides a described basis
		const Outer = type("string")
			.describe("inner desc")
			.moreThanLength(3)
			.describe("outer desc", "self")
		attest((type({ a: Outer })({}) as ArkErrors).summaryIn(de)).snap(
			"a fehlt (muss ein Wert gemäß der Beschreibung „outer desc“ sein)"
		)

		// described recursive alias
		const Rec = scope({
			Node: { value: "string", next: ["Node", "@", "the next node"] }
		}).export()
		attest((Rec.Node({}) as ArkErrors).summaryIn(de)).snap(
			`value fehlt (muss eine Zeichenkette sein)
next fehlt (muss ein Wert gemäß der Beschreibung „the next node“ sein)`
		)

		// fromJsonSchema doc annotation piped through a morph stays structural
		const PipedJson = type({
			tax_exempt: fromJsonSchema({
				type: "string",
				enum: ["none", "exempt"],
				description: "Doc text."
			} as const).pipe(s => s)
		})
		attest((PipedJson({}) as ArkErrors).summary).snap(
			'tax_exempt must be "exempt" or "none" (was missing)'
		)
		attest((PipedJson({}) as ArkErrors).summaryIn(de)).snap(
			'tax_exempt fehlt (muss "exempt" oder "none" sein)'
		)

		// fromJsonSchema const/array and keyword/expected+description on unit/proto/boolean stay structural
		const NonAuthored = type({
			kind: fromJsonSchema({ const: "a", description: "Doc text." } as const),
			tags: fromJsonSchema({
				type: "array",
				description: "Doc text."
			} as const),
			kwDate: type("Date").configure({
				keyword: "custom.kw",
				description: "ein Zeitstempel"
			}),
			kwUnit: type("'x'").configure({
				keyword: "custom.kw",
				description: "der Marker x"
			}),
			bool: type("boolean").configure({
				expected: "a flag",
				description: "nur Doku"
			})
		})
		attest((NonAuthored({}) as ArkErrors).summaryIn(de)).snap(
			`kind fehlt (muss "a" sein)
tags fehlt (muss ein Array sein)
kwDate fehlt (muss ein Date-Objekt sein)
kwUnit fehlt (muss "x" sein)
bool fehlt (muss ein Wahrheitswert sein)`
		)
	})

	it("formats individual errors with lineOf in the active locale", () => {
		const T = type({
			name: type("string").configure({ title: "Name" }),
			price: type("number > 0").label("Stückpreis"),
			note: type("string").message("Pflichtfeld"),
			items: "number[]"
		})
		const input = { name: 1, price: 0, note: 1, items: ["x"] }
		withConfig({ locale: de }, () => {
			const out = T(input) as ArkErrors
			attest(out.issues.map(lineOf).join("\n")).equals(out.summary)
			attest(out.issues.map(lineOf)).snap([
				"name („Name“) muss eine Zeichenkette sein",
				"Stückpreis muss positiv sein",
				"note: Pflichtfeld",
				"items[0] muss eine Zahl sein"
			])
		})
		// also with a dynamic locale function, even if the selected locale changes later
		let active: Locale = de
		withConfig({ locale: () => active }, () => {
			const out = T(input) as ArkErrors
			const issues = out.issues
			const summary = out.summary
			active = en
			attest(issues.map(lineOf).join("\n")).equals(summary)
		})
	})

	it("describes an anonymous class naturally", () => {
		const Anon = (() => class {})()
		const T = type.instanceOf(Anon)
		attest((T({}) as ArkErrors).summaryIn(de)).snap(
			"muss eine Instanz einer anonymen Klasse sein"
		)
		attest((type({ a: T })({}) as ArkErrors).summaryIn(de)).snap(
			"a fehlt (muss eine Instanz einer anonymen Klasse sein)"
		)
	})

	it("respects custom bound units", () => {
		const sekunde = { singular: "Sekunde", plural: "Sekunden" } as const
		const byte = "Byte"
		const MoreThan5 = type.number.moreThan({ rule: 5, unit: sekunde })
		const AtLeast0 = type.number.atLeast({ rule: 0, unit: sekunde })
		const MoreThan0 = type.number.moreThan({ rule: 0, unit: sekunde })
		const AtMost1 = type.number.atMost({ rule: 1, unit: sekunde })
		const AtMost0 = type.number.atMost({ rule: 0, unit: sekunde })
		const LessThan0 = type.number.lessThan({ rule: 0, unit: sekunde })
		const Not5 = type.number
			.lessThan({ rule: 5, unit: sekunde })
			.or(type.number.moreThan({ rule: 5, unit: sekunde }))
		const Not1 = type.number
			.lessThan({ rule: 1, unit: sekunde })
			.or(type.number.moreThan({ rule: 1, unit: sekunde }))
		const Min3Bytes = type.string.atLeastLength({ rule: 3, unit: byte })
		const Min1Byte = type.string.atLeastLength({ rule: 1, unit: byte })
		const Max2Bytes = type.string.atMostLength({ rule: 2, unit: byte })
		const Max0Bytes = type.string.atMostLength({ rule: 0, unit: byte })
		const Exact0Bytes = type.string.exactlyLength({ rule: 0, unit: byte })
		const Exact1Byte = type.string.exactlyLength({ rule: 1, unit: byte })
		const Not2Bytes = type.string
			.lessThanLength({ rule: 2, unit: byte })
			.or(type.string.moreThanLength({ rule: 2, unit: byte }))
		const ArrMin2 = type("number[]").atLeastLength({
			rule: 2,
			unit: { singular: "Eintrag", plural: "Einträge" }
		})

		const errs = [
			MoreThan5(5),
			AtLeast0(-1),
			MoreThan0(0),
			AtMost1(2),
			AtMost0(1),
			LessThan0(0),
			Not5(5),
			Not1(1),
			Min3Bytes("ab"),
			Min1Byte(""),
			Max2Bytes("abc"),
			Max0Bytes("a"),
			Exact0Bytes("a"),
			Exact1Byte("ab"),
			Not2Bytes("ab"),
			ArrMin2([1])
		] as ArkErrors[]

		attest(errs.map(e => e.summaryIn(de))).snap([
			"muss größer als 5 Sekunden sein",
			"muss mindestens 0 Sekunden sein",
			"muss größer als 0 Sekunden sein",
			"muss höchstens 1 Sekunde sein",
			"muss höchstens 0 Sekunden sein",
			"muss kleiner als 0 Sekunden sein",
			"muss ungleich 5 Sekunden sein",
			"muss ungleich 1 Sekunde sein",
			"muss mindestens 3 Bytes lang sein",
			"muss mindestens 1 Byte lang sein",
			"muss höchstens 2 Bytes lang sein",
			"muss genau 0 Bytes lang sein",
			"muss genau 0 Bytes lang sein",
			"muss genau 1 Byte lang sein",
			"darf nicht 2 Bytes lang sein",
			"muss mindestens 2 Einträge lang sein"
		])

		const DescribedMin = type.number
			.atLeast({ rule: 5, unit: sekunde })
			.configure({
				description: "ein langer Timeout",
				message: ctx => `${ctx.actual} ist nicht ${ctx.expected}`
			})
		const DescribedMax = type.number
			.atMost({ rule: 5, unit: sekunde })
			.configure({
				description: "ein kurzer Timeout",
				message: ctx => `${ctx.actual} ist nicht ${ctx.expected}`
			})
		const DescribedNot1 = type.number
			.lessThan({ rule: 1, unit: sekunde })
			.or(type.number.moreThan({ rule: 1, unit: sekunde }))
			.configure({
				description: "nicht eine Sekunde",
				message: ctx => `${ctx.actual} ist nicht ${ctx.expected}`
			})
		attest((DescribedMin(1) as ArkErrors).summaryIn(de)).snap(
			"1 Sekunde ist nicht ein Wert gemäß der Beschreibung „ein langer Timeout“"
		)
		attest((DescribedMin(1.5) as ArkErrors).summaryIn(de)).snap(
			"1,5 Sekunden ist nicht ein Wert gemäß der Beschreibung „ein langer Timeout“"
		)
		attest((DescribedMax(10) as ArkErrors).summaryIn(de)).snap(
			"10 Sekunden ist nicht ein Wert gemäß der Beschreibung „ein kurzer Timeout“"
		)
		attest((DescribedNot1(1) as ArkErrors).summaryIn(de)).snap(
			"1 Sekunde ist nicht ein Wert gemäß der Beschreibung „nicht eine Sekunde“"
		)
	})
})
