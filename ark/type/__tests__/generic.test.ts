import { attest, contextualize } from "@ark/attest"
import {
	intrinsic,
	registeredReference,
	writeIndivisibleMessage,
	writeUnboundableMessage,
	writeUnresolvableMessage,
	writeUnsatisfiedParameterConstraintMessage
} from "@ark/schema"
import { Hkt, writeUnclosedGroupMessage } from "@ark/util"
import {
	generic,
	scope,
	type,
	type Default,
	type Generic,
	type GenericAst,
	type Out,
	type Scope,
	type To
} from "arktype"
import { emptyGenericParameterMessage } from "arktype/internal/generic.ts"
import { writeParameterizedGenericKeyMessage } from "arktype/internal/scope.ts"
import { writeInvalidGenericArgCountMessage } from "arktype/internal/parser/shift/operand/genericArgs.ts"
import { writeInvalidDivisorMessage } from "arktype/internal/parser/shift/operator/divisor.ts"
import { writeUnexpectedCharacterMessage } from "arktype/internal/parser/shift/operator/operator.ts"

contextualize(() => {
	describe("standalone", () => {
		it("unary", () => {
			const boxOf = type("<t>", { box: "t" })

			const SchrodingersBox = boxOf({ cat: { isAlive: "boolean" } })

			const Expected = type({
				box: {
					cat: { isAlive: "boolean" }
				}
			})

			attest<typeof Expected.t>(SchrodingersBox.t)
			attest(SchrodingersBox.json).equals(Expected.json)
		})

		it("body completions", () => {
			// @ts-expect-error
			attest(() => type("<foobar>", { a: "foob", b: "bool" })).completions({
				foob: ["foobar"],
				bool: ["boolean"]
			})
		})

		it("args completions", () => {
			const g = type("<t>", { box: "t" })
			// @ts-expect-error
			attest(() => g({ box: "numb" })).completions({ numb: ["number"] })
		})

		it("binary", () => {
			const either = type("<first, second>", "first|second")
			const SchrodingersBox = either(
				{ cat: { isAlive: "true" } },
				{ cat: { isAlive: "false" } }
			)

			const Expected = type(
				{
					cat: {
						isAlive: "true"
					}
				},
				"|",
				{
					cat: {
						isAlive: "false"
					}
				}
			)

			attest<typeof Expected.t>(SchrodingersBox.t)
			// ideally, this would be reduced to { cat: { isAlive: boolean } }:
			// https://github.com/arktypeio/arktype/issues/751
			attest(SchrodingersBox.json).equals(Expected.json)
		})

		it("referenced from other scope", () => {
			const types = scope({
				arrayOf: type("<t>", "t[]")
			}).export()

			const StringArray = types.arrayOf("string")
			const Expected = type("string[]")

			attest<typeof Expected.t>(StringArray.t)
			attest(StringArray.json).equals(Expected.json)
		})

		it("parameter named for a keyword", () => {
			const boxOf = type("<string>", {
				whole: "string",
				array: "string[]",
				expression: "string | 2"
			})

			const T = boxOf("1")

			attest<{ whole: 1; array: 1[]; expression: 1 | 2 }>(T.t)
			attest(T.expression).snap("{ array: 1[], expression: 1 | 2, whole: 1 }")
		})

		it("parameter named for a private alias", () => {
			const types = scope({
				"#t": "1",
				"box<t>": { whole: "t", array: "t[]" },
				a: "box<'q'>",
				// outside the generic, t is the alias
				b: "t[]"
			}).export()

			attest<{ whole: "q"; array: "q"[] }>(types.a.t)
			attest(types.a.expression).snap('{ array: "q"[], whole: "q" }')
			attest<1[]>(types.b.t)
			attest(types.b.expression).snap("1[]")
		})

		it("parameter named for a public generic", () => {
			// as any public alias is, the generic is found first where its name is
			// all of a definition or of an array's element, and is missing its args
			attest(() =>
				scope({
					"t<x>": ["x"],
					// @ts-expect-error
					"box<t>": { whole: "t" }
				}).export()
			).throwsAndHasTypeError(
				writeInvalidGenericArgCountMessage("t", ["x"], [])
			)

			attest(() =>
				scope({
					"t<x>": ["x"],
					// @ts-expect-error
					"box<t>": { array: "t[]" }
				}).export()
			).throws(writeInvalidGenericArgCountMessage("t", ["x"], []))

			const $ = scope({ "t<x>": ["x"] })
			// @ts-expect-error
			attest(() => $.type("<t>", { whole: "t" })).throwsAndHasTypeError(
				writeInvalidGenericArgCountMessage("t", ["x"], [])
			)

			// in an expression, it's the parameter
			const types = scope({
				"t<x>": ["x"],
				"box<t>": { expression: "t | 2" },
				a: "box<'q'>"
			}).export()

			attest<{ expression: "q" | 2 }>(types.a.t)
			attest(types.a.expression).snap('{ expression: "q" | 2 }')
		})

		it("this not resolvable in generic def", () => {
			attest(() =>
				type("<t>", {
					// @ts-expect-error
					box: "t | this"
				})
			).throwsAndHasTypeError(writeUnresolvableMessage("this"))
		})

		it("this in arg", () => {
			const boxOf = type("<t>", {
				box: "t"
			})

			const T = boxOf({
				a: "string | this"
			})

			attest(T.t).type.toString.snap(`{ box: { a: string | cyclic } }`)
			attest(T.expression).snap("{ box: { a: type1oo3nyz1cuj1cd | string } }")
		})

		it("too few args", () => {
			const pair = type("<t, u>", ["t", "u"])
			// @ts-expect-error
			attest(() => pair("string"))
				.throws(
					writeInvalidGenericArgCountMessage("generic", ["t", "u"], ["string"])
				)
				.type.errors("Expected 2 arguments, but got 1")
		})

		it("too many args", () => {
			const pair = type("<t, u>", ["t", "u"])
			// @ts-expect-error
			attest(() => pair("string", "boolean", "number"))
				.throws(
					writeInvalidGenericArgCountMessage(
						"generic",
						["t", "u"],
						["string", "boolean", "number"]
					)
				)
				.type.errors("Expected 2 arguments, but got 3")
			// @ts-expect-error
			attest(() => type.keywords.Record("string", "number", "boolean")).throws(
				writeInvalidGenericArgCountMessage(
					"Record",
					["K", "V"],
					["string", "number", "boolean"]
				)
			)
		})
	})

	describe("constraints", () => {
		const testNonEmpty = (
			nonEmpty: Generic<[["arr", unknown[]]], "arr > 0", {}>
		) => {
			const T = nonEmpty("number[]")
			const Expected = type("number[] > 0")

			attest<typeof Expected.t>(T.t)
			attest(T.expression).equals(Expected.expression)
		}

		it("can apply constraints to parameters", () => {
			const nonEmpty = type("<arr extends unknown[]>", "arr > 0")
			testNonEmpty(nonEmpty)
		})

		it("can apply constraints with whitespace", () => {
			const nonEmpty = type("<   arr     extends    unknown  []>", "arr > 0")
			testNonEmpty(nonEmpty)
		})

		it("constrained constraint", () => {
			const positiveToInteger = type("<n extends number > 0>", "n % 1")

			const T = positiveToInteger("number > 0")
			const Expected = type("number.integer > 0")

			attest<typeof Expected.t>(T.t)
			attest(T.expression).equals(Expected.expression)
			attest(() => positiveToInteger("number")).throws(
				writeUnsatisfiedParameterConstraintMessage("n", "number > 0", "number")
			)
		})

		it("defaulted property constraint accepts matching defaulted argument", () => {
			const Boxed = generic(["t", { a: "string = 'x'" }])({ v: "t" })
			const T = Boxed({ a: "string = 'x'" })

			attest<{ v: { a: Default<string, "x"> } }>(T.t)
			attest(T({ v: {} })).snap({ v: { a: "x" } })

			// mirrors runtime withoutDefaults: optional property satisfies defaulted constraint
			const WithDefault = generic(["t", { a: "string = 'hi'", b: "number" }])({
				payload: "t"
			})
			const OptArg = WithDefault({ "a?": "'ok'", b: "1" })
			attest<{ payload: { a?: "ok"; b: 1 } }>(OptArg.t)
			attest(OptArg({ payload: { b: 1 } })).equals({ payload: { b: 1 } })
			attest(OptArg({ payload: { a: "ok", b: 1 } })).equals({
				payload: { a: "ok", b: 1 }
			})

			// incompatible optional property type is still rejected
			// @ts-expect-error
			attest(() => WithDefault({ "a?": "number", b: "1" }))
				.throws(
					writeUnsatisfiedParameterConstraintMessage(
						"t",
						'{ b: number, a: string = "hi" }',
						"{ b: 1, a?: number }"
					)
				)
				.type.errors("Invalid argument for t")

			// defaulted tuple constraint accepts matching optional tuple argument
			const TupleDefault = generic(["t", ["string = 'hi'", "number?"]])({
				v: "t"
			})
			const OptTuple = TupleDefault(["'ok'?"])
			attest<{ v: ["ok"?] }>(OptTuple.t)
			attest(OptTuple({ v: [] })).equals({ v: [] })
		})

		it("morph constraint rejects non-morph arguments and accepts narrowed same morph", () => {
			const Trimmed = generic(["t", "string.trim"])({ v: "t" })
			// @ts-expect-error
			attest(() => Trimmed("'hi'"))
				.throws(
					writeUnsatisfiedParameterConstraintMessage(
						"t",
						type("string.trim").expression,
						'"hi"'
					)
				)
				.type.errors("Invalid argument for t")

			const Same = Trimmed("string.trim")
			attest(Same({ v: "  hi  " })).equals({ v: "hi" })

			const Narrowed = Trimmed(type("string.trim").and("'  hi  '"))
			attest(Narrowed({ v: "  hi  " })).equals({ v: "hi" })

			const NestedTrimmed = generic(["t", { a: "string.trim" }])({ v: "t" })
			// @ts-expect-error
			attest(() => NestedTrimmed({ a: "'hi'" }))
				.throws(
					writeUnsatisfiedParameterConstraintMessage(
						"t",
						type({ a: "string.trim" }).expression,
						'{ a: "hi" }'
					)
				)
				.type.errors("Invalid argument for t")

			const NestedSame = NestedTrimmed({ a: "string.trim" })
			attest(NestedSame({ v: { a: "  hi  " } })).equals({ v: { a: "hi" } })
		})

		it("a morph or any isn't taken for what TypeScript infers it as", () => {
			// TypeScript would take a morph for a function, so for an object
			attest(() =>
				scope({
					"Box<t extends object>": { v: "t" },
					// @ts-expect-error
					Parsed: "Box<string.numeric.parse>"
				}).export()
			)
				.throws("t must be assignable to object (was (In: ")
				.type.errors(
					writeUnsatisfiedParameterConstraintMessage(
						"t",
						"object",
						"string.numeric.parse"
					)
				)
			// a morph whose input is an object still is one
			const ToKeys = type("object").pipe(o => Object.keys(o))
			const types = scope({
				"Box<t extends object>": { v: "t" },
				ToKeys,
				Boxed: "Box<ToKeys>"
			}).export()
			attest<{ v: (In: object) => Out<string[]> }>(types.Boxed.t)
			attest(types.Boxed({ v: { a: 1 } })).snap({ v: ["a"] })
			// any is unknown at runtime
			// @ts-expect-error
			attest(() => type("Record<unknown.any, string>"))
				.throws(
					writeUnsatisfiedParameterConstraintMessage(
						"K",
						"string | symbol",
						"unknown"
					)
				)
				.type.errors(
					writeUnsatisfiedParameterConstraintMessage(
						"K",
						"string | symbol",
						"unknown.any"
					)
				)
			// as when the generic is called
			const Boxed = generic(["t", "object"])({ v: "t" })
			// @ts-expect-error
			attest(() => Boxed("string.numeric.parse"))
				.throws("t must be assignable to object (was (In: ")
				.type.errors(`ErrorType<["Invalid argument for t", expected: object]>`)
			// @ts-expect-error
			attest(() => Boxed("unknown.any"))
				.throws(
					writeUnsatisfiedParameterConstraintMessage("t", "object", "unknown")
				)
				.type.errors(`ErrorType<["Invalid argument for t", expected: object]>`)
			// a morph satisfies a constraint that is that morph
			const ParsedBox = generic(["t", "string.numeric.parse"])({ v: "t" })
			attest<{ v: (In: string) => To<number> }>(
				ParsedBox("string.numeric.parse").t
			)
			attest<{ v: (In: string) => To<number> }>(
				scope({
					"Box<t extends string.numeric.parse>": { v: "t" },
					Parsed: "Box<string.numeric.parse>"
				}).export().Parsed.t
			)
		})

		it("unsatisfied parameter string", () => {
			const $ = scope({
				"entry<k extends Key, v>": ["k", "v"],
				foobar: "entry<'foo', 'bar'>"
			})

			attest<true, (typeof $)["t"]["entry"] extends GenericAst ? true : false>()

			const types = $.export()

			const Expected = type(["'foo'", "'bar'"])

			attest<typeof Expected.t>(types.foobar.t)
			attest(types.foobar.expression).equals(Expected.expression)

			// @ts-expect-error
			attest(() => $.type("entry<0, 1>")).throwsAndHasTypeError(
				writeUnsatisfiedParameterConstraintMessage("k", "string | symbol", "0")
			)
		})

		it("can parse constraint including alias from current scope", () => {
			const $ = scope({
				"entry<k extends key, v>": ["k", "v"],
				key: "string | symbol"
			})

			const types = $.export()

			const Ok = types.entry("string", "number")

			attest<[string, number]>(Ok.t)
			attest(Ok.expression).snap("[string, number]")
			// @ts-expect-error
			attest(() => types.entry("boolean", "number"))
				.throws(
					writeUnsatisfiedParameterConstraintMessage(
						"k",
						"string | symbol",
						"boolean"
					)
				)
				.type.errors(
					`ErrorType<["Invalid argument for k", expected: string | symbol]>`
				)
		})

		it("errors on unsatisfied constraints from current scope", () => {
			attest(() =>
				scope({
					"entry<k extends specialKey, v>": ["k", "v"],
					specialKey: "string | symbol",
					goodEntry: "entry<'foo', 1>",
					// @ts-expect-error
					badEntry: "entry<1, 0>"
				}).export()
			).throws(
				writeUnsatisfiedParameterConstraintMessage("k", "string | symbol", "1")
			)
		})

		it("errors on each export after a generic's constraint fails its body", () => {
			const $ = scope({
				// @ts-expect-error
				"f<t extends string>": "t % 2",
				g: "f<'a'>"
			})
			const message = writeIndivisibleMessage(intrinsic.string)
			attest(() => $.export()).throws(message)
			attest(() => $.export()).throws(message)
			attest(() => $.type("g")).throws(message)
		})

		it("rejects an arg each time its constraint is checked once its cycle resolves", () => {
			const $ = scope({
				linked: { "next?": { value: "string" } },
				node: { value: "number", "next?": "node" },
				"box<t extends linked>": { boxed: "t" }
			})
			const message = writeUnsatisfiedParameterConstraintMessage(
				"t",
				"{ next?: { value: string } }",
				"{ value: number, next?: $node }"
			)
			// @ts-expect-error
			attest(() => $.type("box<node>")).throws(message)
			// @ts-expect-error
			attest(() => $.type("box<node>")).throws(message)
			// @ts-expect-error
			attest(() => $.type({ nested: "box<node>" })).throws(message)
		})

		it("rejects an arg whose constraint check another error discarded", () => {
			const $ = scope({
				linked: { "next?": { value: "string" } },
				node: { value: "number", "next?": "node" },
				"box<t extends linked>": { boxed: "t" }
			})
			attest(() =>
				// @ts-expect-error
				$.type({ a: "box<node>", b: ["null", "&", "string"] })
			).throws.snap(
				"ParseError: Intersection of null and string results in an unsatisfiable type"
			)
			// @ts-expect-error
			attest(() => $.type("box<node>")).throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"{ next?: { value: string } }",
					"{ value: number, next?: $node }"
				)
			)
		})

		it("rejects an arg after the export that first checked it failed", () => {
			const $ = scope({
				linked: { item: { value: "string" } },
				"box<t extends linked>": { boxed: "t" },
				// @ts-expect-error
				outer: { box: "box<arg>", "self?": "outer" },
				arg: { item: "later" },
				later: { value: "number", "outer?": "outer" }
			})
			attest(() => $.export()).throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"{ item: { value: string } }",
					"$arg"
				)
			)
			// @ts-expect-error
			attest(() => $.type("box<arg>")).throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"{ item: { value: string } }",
					"{ item: $later }"
				)
			)
		})

		it("rejects an alias referencing an instantiation its export rejected", () => {
			const $ = scope({
				linked: { item: { value: "string" } },
				"box<t extends linked>": { boxed: "t" },
				// @ts-expect-error
				outer: { box: "box<arg>", "self?": "outer" },
				arg: { item: "later" },
				later: { value: "number", "outer?": "outer" }
			})
			attest(() => $.export()).throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"{ item: { value: string } }",
					"$arg"
				)
			)
			attest(() => $.type("outer")).throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"{ item: { value: string } }",
					"{ item: $later }"
				)
			)
		})

		it("errors on each export after an arg resolved by a cycle fails its constraint", () => {
			const $ = scope({
				"box<t extends string>": { boxed: "t" },
				// @ts-expect-error
				outer: { box: "box<later>", "self?": "outer" },
				later: { value: "number", "outer?": "outer" }
			})
			attest(() => $.export()).throws(
				writeUnsatisfiedParameterConstraintMessage("t", "string", "$later")
			)
			// later has resolved by the time it's checked again
			attest(() => $.export()).throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"string",
					"{ value: number, outer?: $outer }"
				)
			)
		})

		it("errors on each instantiation after an arg resolved by a cycle fails its constraint", () => {
			const $ = scope({
				linked: { "next?": { value: "string" } },
				node: { value: "number", "next?": "node" },
				"box<t extends linked>": { boxed: "t" }
			})
			const { box, node } = $.export()
			const message = writeUnsatisfiedParameterConstraintMessage(
				"t",
				"{ next?: { value: string } }",
				"{ value: number, next?: $node }"
			)
			// node is still an alias where this is parsed, so it's checked once it resolves
			// @ts-expect-error
			attest(() => $.type("box<node>")).throws(message)
			// the instantiation was cached by then, and is checked again each time
			// @ts-expect-error
			attest(() => box(node)).throws(message)
			// @ts-expect-error
			attest(() => box(node)).throws(message)
		})

		it("errors wherever an alias whose arg failed its constraint is reached again", () => {
			const $ = scope({
				linked: { item: { value: "string" } },
				"box<t extends linked>": { boxed: "t" },
				outer: { f: "foo & object", "self?": "outer" },
				// @ts-expect-error
				foo: "box<arg> | string",
				arg: { item: "later" },
				later: { value: "number", "outer?": "outer" },
				fine: { a: "string" }
			})
			const message = writeUnsatisfiedParameterConstraintMessage(
				"t",
				"{ item: { value: string } }",
				"$arg"
			)
			attest(() => $.export()).throws(message)
			// foo had resolved to its instantiation before its arg was checked
			attest(() => $.type("outer")).throws(message)
			attest(() => $.type({ nested: "foo" })).throws(message)
			// an alias that doesn't reach it is unaffected
			attest($.type("fine").expression).snap("{ a: string }")
			attest($.type("linked").expression).snap("{ item: { value: string } }")
		})

		const boxedBy = (...values: string[]) =>
			scope({
				linked: { item: { value: "string" } },
				"box<t extends linked>": { boxed: "t" },
				...Object.fromEntries(
					values.flatMap((value, i) => [
						[
							`holder${i}`,
							{ y: `box<arg${i}> | string`, "self?": `holder${i}` }
						],
						[`arg${i}`, { item: `later${i}` }],
						[`later${i}`, { value, "arg?": `arg${i}` }]
					])
				)
			} as never) as Scope<any>

		const unboxable = (i: number) =>
			writeUnsatisfiedParameterConstraintMessage(
				"t",
				"{ item: { value: string } }",
				`{ item: $later${i} }`
			)

		it("checks an alias again whose arg was left unchecked by its definition throwing", () => {
			const $ = boxedBy("number", "string")
			const unsatisfiable = (held: string) =>
				({ held, fail: ["null", "&", "string"] }) as never
			// each holder resolved before the definition naming it threw, which
			// discarded the check of its arg
			attest(() => $.type(unsatisfiable("holder0"))).throws(
				"Intersection of null and string"
			)
			attest(() => $.type("holder0")).throws(unboxable(0))
			attest(() => $.type(unsatisfiable("holder1"))).throws(
				"Intersection of null and string"
			)
			const Held = $.type("holder1")
			attest(Held({ y: { boxed: { item: { value: 5 } } } }).toString()).snap(
				"y.boxed.item.value must be a string"
			)
		})

		it("checks an alias again whose arg was left unchecked by another's failing", () => {
			const $ = boxedBy("number", "string", "boolean")
			attest(() => $.type({ a: "holder0", b: "holder1", c: "holder2" })).throws(
				unboxable(0)
			)
			attest(() => $.type("holder0")).throws(unboxable(0))
			// neither passed by default nor failed by the first's error
			attest($.type("holder1").expression).snap(
				"{ y: string | { boxed: { item: $later1 } }, self?: $holder1 }"
			)
			attest(() => $.type("holder2")).throws(unboxable(2))
		})

		it("checks an alias again whose arg was left unchecked by an export throwing", () => {
			const $ = scope({
				linked: { item: { value: "string" } },
				"box<t extends linked>": { boxed: "t" },
				first: { held: "holder", missing: "nope" },
				holder: { y: "box<arg> | string", "self?": "holder" },
				arg: { item: "later" },
				later: { value: "number", "arg?": "arg" }
			} as never) as Scope<any>
			attest(() => $.export()).throws(writeUnresolvableMessage("nope"))
			// nor is its check left to fail whatever resolves next
			attest(scope({ a: { "next?": "a" } }).export().a.expression).snap(
				"{ next?: $a }"
			)
			attest(() => $.type("holder")).throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"{ item: { value: string } }",
					"{ item: $later }"
				)
			)
		})

		it("checks an alias again that read an instantiation another had left unchecked", () => {
			const $ = boxedBy("number")
			// the definition's own box<arg0> queues the check, and holder0 reads
			// what it instantiated before either is discarded
			attest(() =>
				$.type({
					first: { y: "box<arg0> | string" },
					held: "holder0",
					fail: ["null", "&", "string"]
				} as never)
			).throws("Intersection of null and string")
			attest(() => $.export()).throws(unboxable(0))
			attest(() => $.type("holder0")).throws(unboxable(0))
		})

		it("checks an alias again that another scope read lazily and left unchecked", () => {
			// as the keywords' modules are exported
			const lazy = boxedBy("number", "string").internal.exportLazily() as any
			const $ = scope(
				{ unsatisfiable: ["0", "&", "1"] } as never,
				{
					ambient: lazy
				} as never
			) as Scope<any>
			for (const held of ["holder0", "holder1"]) {
				attest(() => $.type({ held, fail: "unsatisfiable" })).throws(
					"Intersection of 0 and 1"
				)
			}
			// neither the module nor the scope that read it keeps what was unchecked
			attest(() => lazy.holder0).throws(unboxable(0))
			attest(() => $.type({ held: "holder0" })).throws(unboxable(0))
			attest($.type({ held: "holder1" }).expression).snap(
				"{ held: { y: string | { boxed: { item: $later1 } }, self?: $holder1 } }"
			)
			attest(lazy.holder1.expression).snap(
				"{ y: string | { boxed: { item: $later1 } }, self?: $holder1 }"
			)
		})

		it("constraint parse error", () => {
			attest(() => {
				// @ts-expect-error
				type("<n extends nummer>", "n > 0")
			}).throwsAndHasTypeError(writeUnresolvableMessage("nummer"))
		})

		it("constraint semantic parse error", () => {
			attest(() => {
				// @ts-expect-error
				type("<boo extends boolean > 0>", "boo")
			}).throwsAndHasTypeError(writeUnboundableMessage("boolean"))
		})

		it("default constraint is unknown", () => {
			// @ts-expect-error
			attest(() => type("<arr>", "arr > 0")).throwsAndHasTypeError(
				writeUnboundableMessage("unknown")
			)
		})

		// https://github.com/arktypeio/arktype/issues/1343
		it("an alias references a generic written where it's defined", () => {
			const types = scope({
				box: generic("t")({ box: "t" }),
				boxed: "box<'x'>"
			}).export()

			attest<{ box: "x" }>(types.boxed.t)
			attest(types.boxed.expression).snap('{ box: "x" }')
		})

		it("generic definition at a parameterized scope key", () => {
			attest(() =>
				scope({
					// @ts-expect-error
					"Box<s extends string>": generic(["s", "string"])({ box: "s" })
				})
			).throwsAndHasTypeError(writeParameterizedGenericKeyMessage("Box"))
		})
	})

	contextualize.each(
		"scoped",
		() => {
			const $ = scope({
				"box<t,u>": {
					box: "t|u"
				},
				bitBox: "box<0,1>"
			})

			return { $, types: $.export() }
		},
		it => {
			it("referenced in scope", ({ types }) => {
				const Expected = type({ box: "0|1" })

				attest(types.bitBox.json).equals(Expected.json)
				attest<typeof Expected.t>(types.bitBox.t)
			})

			it("nested", ({ $ }) => {
				const T = $.type("box<0|1, box<'one', 'zero'>>")

				const Expected = type({ box: ["0|1", "|", { box: "'one'|'zero'" }] })

				attest<typeof Expected.t>(T.t)
				attest(T.json).equals(Expected.json)
			})

			it("in expression", ({ $ }) => {
				const T = $.type("string | box<0, 1> | boolean")

				const Expected = type("string|boolean", "|", { box: "0|1" })

				attest<typeof Expected.t>(T.t)
				attest(T.json).equals(Expected.json)
			})

			it("right bounds", ({ $ }) => {
				// should be able to differentiate between > that is part of a right
				// bound and > that closes a generic instantiation
				const T = $.type("box<number>5, string>=7>")

				const Expected = type({
					box: "number>5|string>=7"
				})

				attest<typeof Expected.t>(T.t)
				attest(T.json).equals(Expected.json)
			})

			it("unclosed instantiation", ({ $ }) => {
				// @ts-expect-error
				attest(() => $.type("box<0,  1")).throwsAndHasTypeError(
					writeUnclosedGroupMessage(">")
				)
			})

			it("extra >", ({ $ }) => {
				attest(() =>
					// @ts-expect-error
					$.type("box<0,  1>>")
				).throwsAndHasTypeError(writeUnexpectedCharacterMessage(">"))
			})

			it("extra ,", ({ $ }) => {
				attest(() =>
					// @ts-expect-error
					$.type("box<0,  1>,")
				).throwsAndHasTypeError(writeUnexpectedCharacterMessage(","))
				// @ts-expect-error
				attest(() => $.type("number,")).throwsAndHasTypeError(
					writeUnexpectedCharacterMessage(",")
				)
				// @ts-expect-error
				attest(() => $.type({ a: "string | number ," })).throwsAndHasTypeError(
					writeUnexpectedCharacterMessage(",")
				)
			})

			it("too few args", ({ $ }) => {
				attest(() =>
					// @ts-expect-error
					$.type("box<0,box<2 | 3>>")
				).throwsAndHasTypeError(
					writeInvalidGenericArgCountMessage("box", ["t", "u"], ["2 | 3"])
				)
			})

			it("too many args", ({ $ }) => {
				attest(() =>
					// @ts-expect-error
					$.type("box<0, box<1, 2, 3>>")
				).throwsAndHasTypeError(
					writeInvalidGenericArgCountMessage("box", ["t", "u"], ["1", "2", "3"])
				)
			})

			it("syntactic error in arg", ({ $ }) => {
				attest(() =>
					// @ts-expect-error
					$.type("box<1, number%0>")
				).throwsAndHasTypeError(writeInvalidDivisorMessage(0))
			})

			it("semantic error in arg", ({ $ }) => {
				attest(() =>
					// @ts-expect-error
					$.type("box<1,string%2>")
				).throwsAndHasTypeError(writeIndivisibleMessage(intrinsic.string))
			})

			it("parameter supercedes alias with same name", () => {
				const types = scope({
					"box<Foo>": {
						box: "Foo|Bar"
					},
					Foo: "'foo'",
					Bar: "'bar'"
				}).export()

				const T = types.box("'baz'")

				const Expected = type({ box: "'bar' | 'baz'" })

				attest<typeof Expected.t>(T.t)
				attest(T.json).equals(Expected.json)
			})

			it("declaration and instantiation leading and trailing whitespace", () => {
				const types = scope({
					"box< a , b >": {
						box: " a | b "
					},
					actual: "  box  < 'foo'  ,   'bar'  > "
				}).export()

				const Expected = type({
					box: "'foo' | 'bar'"
				})

				attest<typeof Expected.t>(types.actual.t)
				attest(Expected.json).equals(types.actual.json)
			})

			it("allows external scope reference to be resolved", () => {
				const types = scope({
					external: "'external'",
					"orExternal<t>": "t|external"
				}).export()

				const b = scope({
					orExternal: types.orExternal,
					internal: "orExternal<'internal'>"
				}).export()

				const Expected = type("'internal' | 'external'")

				attest<typeof Expected.t>(b.internal.t)
				attest(b.internal.json).equals(Expected.json)
			})

			it("external generic cyclic argument depth", () => {
				const lib = scope({ "box<t>": { value: "t" } }).export()
				const types = scope({
					box: lib.box,
					node: { n: "number", "kids?": "box<node>" }
				}).export()
				type Node = { n: number; kids?: { value: Node } }

				const data: typeof types.node.infer = {
					n: 1,
					kids: { value: { n: 2, kids: { value: { n: 3 } } } }
				}

				attest<Node>(types.node.infer)
				attest(types.node(data)).equals(data)
			})

			it("empty string in declaration", () => {
				attest(() =>
					scope({
						// @ts-expect-error
						"box<t,,u>": "string"
					}).export()
				).throwsAndHasTypeError(emptyGenericParameterMessage)
			})
		}
	)

	// https://github.com/arktypeio/arktype/issues/1437
	it("private alias exported twice", () => {
		const $scope1 = scope({
			"#private": "string",
			"generic<t>": "private"
		})
		const $scope2 = scope({ ...$scope1.export() })
		const $scope3 = scope({ ...$scope2.export() })
		const Thing3 = $scope3.type("generic<string>")

		attest(Thing3.t).type.toString.snap("string")
		attest(Thing3("hello")).equals("hello")
	})

	it("args completions from type", () => {
		const g = type("<t>", { box: "t" })

		attest(() =>
			g({
				// @ts-expect-error
				Foo: "numb",
				// @ts-expect-error
				Bar: "big"
			})
		).completions({
			numb: ["number"],
			big: ["bigint"]
		})
	})

	contextualize.each(
		"standalone",
		() =>
			generic([
				"t",
				{
					foo: "number"
				}
			])({ boxOf: "t" }),
		it => {
			it("valid", g => {
				const T = g({
					foo: "number"
				})

				const Expected = type({
					boxOf: {
						foo: "number"
					}
				})

				attest<typeof Expected.t>(T.t)
				attest(T.expression).equals(Expected.expression)
			})

			it("invalid", g => {
				attest(() =>
					// @ts-expect-error
					g({
						foo: "string"
					})
				)
					.throws(
						writeUnsatisfiedParameterConstraintMessage(
							"t",
							"{ foo: number }",
							"{ foo: string }"
						)
					)
					.type.errors(
						`ErrorType<["Invalid argument for t", expected: { foo: number; }]>`
					)
			})

			it("completions in instantiation", g => {
				// @ts-expect-error
				attest(() => g({ foo: "numb" })).completions({
					numb: ["number"]
				})
			})

			it("completions in contraint", () => {
				attest(() =>
					generic([
						"t",
						{
							// @ts-expect-error
							foo: "numb"
						}
					])
				).completions({
					numb: ["number"]
				})
			})

			it("is available on type", () => {
				const nonEmpty = type.generic(["s", "string"])("s > 0")

				const Expected = type("string.alpha > 0")
				const actual = nonEmpty("string.alpha")
				attest<typeof Expected>(actual)
				attest(actual.expression).equals(Expected.expression)
			})
		}
	)

	describe("hkt", () => {
		it("can infer a generic from an hkt", () => {
			class MyExternalClass<T> {
				data: T

				constructor(data: T) {
					this.data = data
				}
			}

			const validateExternalGeneric = generic("T")(
				args =>
					type("instanceof", MyExternalClass).and({
						data: args.T
					}),
				class extends Hkt {
					declare body: MyExternalClass<this[0]>
				}
			)

			const T = validateExternalGeneric({
				name: "string",
				age: "number"
			})

			attest<
				MyExternalClass<{
					name: string
					age: number
				}>
			>(T.t)

			attest(T.json).snap({
				required: [
					{
						key: "data",
						value: {
							required: [
								{ key: "age", value: "number" },
								{ key: "name", value: "string" }
							],
							domain: "object"
						}
					}
				],
				proto: registeredReference(MyExternalClass)
			})

			// @ts-expect-error
			attest(() => validateExternalGeneric({ numb: "numb" })).completions({
				numb: ["number"]
			})
		})

		it("can infer constrained parameters", () => {
			const validateExternalGeneric = generic(
				["S", "string"],
				["N", { value: "number" }]
			)(
				args => [args.S.atLeastLength(1), args.N],
				class extends Hkt<[string, { value: number }]> {
					declare body: [this[0], this[1]]
				}
			)

			const T = validateExternalGeneric("string", { value: "1" })

			attest<
				[
					string,
					{
						value: 1
					}
				]
			>(T.t)

			attest(T.expression).snap("[string >= 1, { value: 1 }]")

			// @ts-expect-error
			attest(() => validateExternalGeneric("string", { value: "string" }))
				.throws(
					writeUnsatisfiedParameterConstraintMessage(
						"N",
						"{ value: number }",
						"{ value: string }"
					)
				)
				.type.errors(
					`ErrorType<["Invalid argument for N", expected: { value: number; }]>`
				)

			attest(() =>
				// @ts-expect-error
				validateExternalGeneric("strin", { numb: "number" })
			).completions({
				strin: ["string"]
			})

			attest(() =>
				// @ts-expect-error
				validateExternalGeneric("string", { numb: "numb" })
			).completions({
				numb: ["number"]
			})
		})

		describe("recursive", () => {
			interface Tree<t> {
				value: t
				children?: Tree<t>[]
			}

			class TreeHkt extends Hkt<[unknown]> {
				declare body: Tree<this[0]>
			}

			const treeIn = ($: Scope<{}>) => {
				// its body is first called as it's defined, before it can reference itself
				const self: { tree?: (t: type.Any) => type.Any } = {}
				const tree = $.generic("t")(
					args =>
						$.type.raw({
							value: args.t,
							"children?": self.tree?.(args.t).array() ?? "unknown[]"
						}),
					TreeHkt
				)
				self.tree = tree as never
				return tree
			}

			it("instantiates itself with its own args from a function body", () => {
				const T = treeIn(scope({}))("string")
				attest<Tree<string>>(T.t)
				attest(T.expression).snap(
					"{ value: string, children?: generic<string>[] }"
				)
				const cyclic: Tree<string> = { value: "a" }
				cyclic.children = [{ value: "b", children: [cyclic] }]
				attest(T(cyclic)).equals(cyclic)
				attest(
					T({
						value: "a",
						children: [{ value: "b", children: [{ value: 0 }] }]
					}).toString()
				).snap("children[0].children[0].value must be a string")
			})

			it("jitless", () => {
				const T = treeIn(scope({}, { jitless: true }))("string")
				const cyclic: Tree<string> = { value: "a" }
				cyclic.children = [{ value: "b", children: [cyclic] }]
				attest(T(cyclic)).equals(cyclic)
				attest(
					T({
						value: "a",
						children: [{ value: "b", children: [{ value: 0 }] }]
					}).toString()
				).snap("children[0].children[0].value must be a string")
			})
		})

		it("is bound once to a scope that references it", () => {
			const instantiated: string[] = []
			const list = generic("t")(
				args => {
					instantiated.push(args.t.expression)
					return args.t.array()
				},
				class extends Hkt<[unknown]> {
					declare body: this[0][]
				}
			)
			const types = scope({ list, strings: "list<string>" }).export()
			attest<string[]>(types.strings.t)
			// once with its constraints as it's defined, and again as it's bound
			attest(instantiated).snap(["unknown", "unknown", "string"])
		})

		it("describes a generic by its class", () => {
			const List = generic(["t", "string"])(
				args => args.t.array(),
				class ListOf extends Hkt {
					declare body: this[0][]
				}
			)
			attest(List.internal.description).snap("a generic type for ListOf")
		})
	})

	// https://github.com/arktypeio/arktype/issues/1082
	describe("cyclic", () => {
		it("self-reference", () => {
			const types = scope({
				"alternate<a, b>": {
					// ensures old generic params aren't intersected with
					// updated values (would be never)
					swap: "alternate<b, a>",
					order: ["a", "b"]
				},
				reference: "alternate<0, 1>"
			}).export()
			attest<[0, 1], typeof types.reference.infer.swap.swap.order>()
			attest<[1, 0], typeof types.reference.infer.swap.swap.swap.order>()
			const fromCall = types.alternate("'off'", "'on'")

			attest<["off", "on"], typeof fromCall.infer.swap.swap.order>()
			attest<["on", "off"], typeof fromCall.infer.swap.swap.swap.order>()
		})
		it("self-reference no params", () => {
			attest(() =>
				scope({
					"nest<t>": {
						// @ts-expect-error
						nest: "nest"
					}
				}).export()
			)
		})
	})

	it("assignability rules", () => {
		// like Type methods, generic invocation needs to return:
		//  	r extends infer _ ? _ : never
		// or similar to avoid breaking assignability

		it("unary", () => {
			const unary = type("<t>", "t")

			unary("0") satisfies type<0>
			// @ts-expect-error
			attest(() => unary("0") satisfies type<null>).type.errors(
				"not assignable to type 'null'"
			)
		})

		it("binary", () => {
			const binary = type("<t, u>", "t | u")

			binary("0", "1") satisfies type<0 | 1>
			// @ts-expect-error
			attest(() => binary("0", "1") satisfies type<string>).type.errors(
				"not assignable to type 'string'"
			)
		})

		it("ternary", () => {
			const ternary = type("<t, u, v>", "t | u | v")

			ternary("0", "1", "2") satisfies type<0 | 1 | 2>
			// @ts-expect-error
			attest(() => ternary("0", "1", "2") satisfies type<0>).type.errors(
				"not assignable to type '0'"
			)
		})

		it("quaternary", () => {
			const quaternary = type("<t, u, v, w>", "t | u | v | w")

			quaternary("0", "1", "2", "3") satisfies type<0 | 1 | 2 | 3>

			attest(
				// @ts-expect-error
				() => quaternary("0", "1", "2", "3") satisfies type<string>
			).type.errors("not assignable to type 'string'")
		})

		it("quinary", () => {
			const quinary = type("<t, u, v, w, x>", "t | u | v | w | x")

			quinary("0", "1", "2", "3", "4") satisfies type<0 | 1 | 2 | 3 | 4>

			attest(
				// @ts-expect-error
				() => quinary("0", "1", "2", "3", "4") satisfies type<null>
			).type.errors("not assignable to type 'null'")
		})

		it("senary", () => {
			const senary = type("<t, u, v, w, x, y>", "t | u | v | w | x | y")

			senary("0", "1", "2", "3", "4", "5") satisfies type<0 | 1 | 2 | 3 | 4 | 5>

			attest(
				// @ts-expect-error
				() => senary("0", "1", "2", "3", "4", "5") satisfies type<boolean>
			).type.errors("not assignable to type 'boolean'")
		})
	})

	describe("external", () => {
		it("docs def", () => {
			const createBox = <const def>(
				of: type.validate<def>
			): type.instantiate<{ of: def }> =>
				type.raw({
					box: of
				}) as never

			const BoxType = createBox("string")

			// @ts-expect-error
			attest(() => createBox("str")).completions({
				str: ["string"]
			})

			attest<{ of: string }>(BoxType.t)
		})
	})

	it("checks generic constraints against a morph's input side", () => {
		const Bounded = generic(["t", "string"])({ v: "t" })
		const Parsed = Bounded("string.numeric.parse")
		attest<{ v: string }>(Parsed.inferIn)
		attest<{ v: number }>(Parsed.infer)
		attest(Parsed({ v: "5" })).equals({ v: 5 })

		const NumToStr = type("number").pipe(n => String(n))
		// @ts-expect-error
		attest(() => Bounded(NumToStr))
			.throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"string",
					NumToStr.expression
				)
			)
			.type.errors('ErrorType<["Invalid argument for t", expected: string]>')

		const $ = scope({
			"bounded<t extends string>": { v: "t" },
			parsed: "bounded<string.numeric.parse>"
		}).export()
		attest<{ v: string }>($.parsed.inferIn)
		attest<{ v: number }>($.parsed.infer)
		attest($.parsed({ v: "5" })).equals({ v: 5 })

		// morphs whose input is not an object/Function must not satisfy object/Function constraints
		const GObj = generic(["t", "object"])({ v: "t" })
		// @ts-expect-error
		attest(() => GObj("string.numeric.parse"))
			.throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"object",
					type("string.numeric.parse").expression
				)
			)
			.type.errors('ErrorType<["Invalid argument for t", expected: object]>')

		const GFn = generic(["t", "Function"])({ v: "t" })
		// @ts-expect-error
		attest(() => GFn("string.numeric.parse"))
			.throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"Function",
					type("string.numeric.parse").expression
				)
			)
			.type.errors('ErrorType<["Invalid argument for t", expected: Function]>')

		const GNested = generic(["t", { a: "object" }])({ v: "t" })
		// @ts-expect-error
		attest(() => GNested({ a: "string.numeric.parse" }))
			.throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"{ a: object }",
					type({ a: "string.numeric.parse" }).expression
				)
			)
			.type.errors(
				'ErrorType<["Invalid argument for t", expected: { a: object; }]>'
			)

		attest(() =>
			scope({
				"gObj<t extends object>": { v: "t" },
				// @ts-expect-error
				badObj: "gObj<string.numeric.parse>"
			}).export()
		)
			.throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"object",
					type("string.numeric.parse").expression
				)
			)
			.type.errors(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"object",
					"string.numeric.parse"
				)
			)

		// morph whose output is an object but input is string must still be rejected
		const StrToObj = type("string")
			.pipe(s => ({ s }))
			.to({ s: "string" })
		// @ts-expect-error
		attest(() => GObj(StrToObj))
			.throws(
				writeUnsatisfiedParameterConstraintMessage(
					"t",
					"object",
					StrToObj.expression
				)
			)
			.type.errors('ErrorType<["Invalid argument for t", expected: object]>')

		// nested, array, and union Brand constraints
		const GNestedBrand = generic(["t", { id: "string#Id" }])({ v: "t" })
		const NestedBranded = GNestedBrand({ id: "string#Id" })
		attest<{ v: { id: string } }>(NestedBranded.inferIn)
		// @ts-expect-error
		attest(() => GNestedBrand({ id: "string" })).type.errors(
			"Invalid argument for t"
		)

		const GArrayBrand = generic(["t", "string#Id[]"])({ v: "t" })
		const ArrayBranded = GArrayBrand("string#Id[]")
		attest<{ v: string[] }>(ArrayBranded.inferIn)
		// @ts-expect-error
		attest(() => GArrayBrand("string[]")).type.errors("Invalid argument for t")

		const GUnionBrand = generic(["t", "string#Id | number"])({ v: "t" })
		const UnionBranded = GUnionBrand("string#Id")
		attest<{ v: string }>(UnionBranded.inferIn)
		// @ts-expect-error
		attest(() => GUnionBrand("string")).type.errors("Invalid argument for t")

		// morph whose input is unbranded must not satisfy a branded constraint
		const GBrand = generic(["t", "string#Id"])({ v: "t" })
		const BrandedDirect = GBrand("string#Id")
		attest<{ v: string }>(BrandedDirect.inferIn)
		const strToId = type("string")
			.pipe(s => s)
			.to("string#Id")
		// @ts-expect-error
		attest(() => GBrand(strToId)).type.errors("Invalid argument for t")
		// @ts-expect-error
		attest(() => GNestedBrand({ id: strToId })).type.errors(
			"Invalid argument for t"
		)
		const GEmail = generic(["t", "string.email#Email"])({ v: "t" })
		const strToEmail = type("string")
			.pipe(s => s)
			.to("string.email#Email")
		// @ts-expect-error
		attest(() => GEmail(strToEmail))
			.throws("t must be assignable to")
			.type.errors("Invalid argument for t")

		// cyclic object constraint reports invalid argument without TS2589
		const cyclicScope = scope({
			Node: { value: "string", "next?": "Node" },
			"wrap<t extends Node>": { node: "t" }
		})
		const validCyclic = cyclicScope.type("wrap<Node>")
		attest(validCyclic({ node: { value: "a" } })).equals({
			node: { value: "a" }
		})
		// @ts-expect-error
		attest(() => cyclicScope.type("wrap<number>"))
			.throws("t must be assignable to")
			.type.errors("t must be assignable to")

		// readonly defaulted tuple constraint preserves readonly
		const GReadonlyTuple = generic(["t", type(["string = 'x'"]).readonly()])({
			v: "t"
		})
		const OptReadonlyTuple = GReadonlyTuple(type(["string?"]).readonly())
		attest<{ v: readonly [string?] }>(OptReadonlyTuple.t)
		attest(OptReadonlyTuple({ v: [] })).equals({ v: [] })

		// frozen generic supports lazy getters like .id/.json and instantiation
		const FrozenG = Object.freeze(generic("t")({ v: "t" }))
		attest(FrozenG.internal.id).equals(FrozenG.internal.id)
		attest(FrozenG.json).equals(generic("t")({ v: "t" }).json)
		attest(FrozenG("string")({ v: "ok" })).equals({ v: "ok" })
	})
})
