import { attest, contextualize } from "@ark/attest"
import type { ToJsonSchema } from "@ark/schema"
import { fromJsonSchema, keywords, Module, scope, Type, type } from "arktype"
import type { JSONSchema7 } from "json-schema"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

// a keyword's pattern is its source, so only its presence is asserted
const elidePatterns = (schema: object): object =>
	JSON.parse(JSON.stringify(schema, (k, v) => (k === "pattern" ? "…" : v)))

contextualize(() => {
	describe("targets", () => {
		it("generates draft-2020-12 schema by default", () => {
			const T = type({ foo: "string" })
			const schema = T.toJsonSchema()
			attest(schema).snap({
				$schema: "https://json-schema.org/draft/2020-12/schema",
				type: "object",
				properties: { foo: { type: "string" } },
				required: ["foo"]
			})
		})

		it("draft-07 uses items array for tuples", () => {
			const T = type(["string", "number"])
			const schema = T.toJsonSchema({ target: "draft-07" })
			attest(schema).snap({
				$schema: "http://json-schema.org/draft-07/schema#",
				type: "array",
				items: [{ type: "string" }, { type: "number" }],
				additionalItems: false,
				minItems: 2
			})
		})

		it("draft-07 uses definitions for references", () => {
			const types = type.module({
				user: {
					name: "string",
					friend: "user?"
				}
			})
			attest(types.user.toJsonSchema({ target: "draft-07" })).snap({
				$schema: "http://json-schema.org/draft-07/schema#",
				$ref: "#/definitions/user",
				definitions: {
					user: {
						type: "object",
						properties: {
							name: { type: "string" },
							friend: { $ref: "#/definitions/user" }
						},
						required: ["name"]
					}
				}
			})
		})
	})

	const referencedDefs = (schema: object) =>
		[...new Set(JSON.stringify(schema).match(/(?<="#\/\$defs\/)[^"]+/g))].sort()

	// https://github.com/arktypeio/arktype/issues/1546
	it("discriminated union in a recursive scope", () => {
		const s = scope({
			TypeA: { kind: "'a'", value: "number" },
			TypeB: { kind: "'b'", value: "number" },
			Union: "TypeA | TypeB",
			Node: { source: "SearchNode", data: "Union" },
			SearchNode: "Node"
		})
		const out = s.type("SearchNode").toJsonSchema()

		attest(referencedDefs(out)).equals(Object.keys(out.$defs!).sort())

		const recursive = scope({
			Node: { value: "string", "children?": "Node[]" }
		}).export().Node
		const union2 = type.or(
			type({ kind: "'a'", value: "string" }),
			type({ kind: "'b'", value: "number" })
		)
		const withUnion = type({ recursive, union: union2 }).toJsonSchema()

		attest(referencedDefs(withUnion)).equals(
			Object.keys(withUnion.$defs!).sort()
		)
	})

	// https://github.com/arktypeio/arktype/issues/1511
	it("refs in a partially overlapping discriminated union", () => {
		const T = type.or(
			{ a: type.enumerated("a", "b", "c"), b: "1" },
			{ a: type.enumerated("a", "e", "f"), b: "2" }
		)
		const out = T.toJsonSchema({ useRefs: true })

		attest(referencedDefs(out)).equals(Object.keys(out.$defs!).sort())
	})

	it("error names where its node is", () => {
		attest(() =>
			type({ user: { tags: ["string", "...", "Date[]"] } }).toJsonSchema()
		).throws('Can\'t convert "date" at user.tags[number] to JSON Schema.')
		attest(() =>
			type({ "[string]": { "weird key": "Date" } }).toJsonSchema()
		).throws('Can\'t convert "date" at [string]["weird key"] to JSON Schema.')
	})

	it("constrained index key with undeclared keys rejected", () => {
		const T = type({ ab: "number", "[string <= 3]": "number", "+": "reject" })
		attest(T.toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: { ab: { type: "number" } },
			required: ["ab"],
			propertyNames: { type: "string", maxLength: 3 },
			additionalProperties: { type: "number" }
		})
	})

	it("constrained index key with a declared value it narrows", () => {
		// additionalProperties skips ab, which must be a number all the same
		const T = type({
			ab: "number | string",
			"[string <= 3]": "number",
			"+": "reject"
		})
		attest(T.toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: {
				ab: { anyOf: [{ type: "number" }, { type: "string" }] }
			},
			required: ["ab"],
			propertyNames: { type: "string", maxLength: 3 },
			patternProperties: { "": { type: "number" } }
		})
	})

	it("string index with declared values it allows", () => {
		const T = type({ a: "number % 2", "b?": "1", "[string]": "number" })
		attest(T.toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: {
				a: { type: "integer", multipleOf: 2 },
				b: { type: "number", const: 1 }
			},
			required: ["a"],
			additionalProperties: { type: "number" }
		})
	})

	it("string index with a declared value it narrows", () => {
		// additionalProperties would skip a, which must be a number all the same
		const T = type({ a: "number | string", "[string]": "number" })
		attest(T.toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: { a: { anyOf: [{ type: "number" }, { type: "string" }] } },
			required: ["a"],
			patternProperties: { "": { type: "number" } }
		})
	})

	it("promoted Object.prototype key alongside string and constrained indexes", () => {
		// OpenAPI 3.0 must not leak patternProperties when [string] narrows a promoted proto key
		const T = type({ "[string]": "'a'", "[/^toString$/]": "string" })
		attest(() => T.toJsonSchema({ target: "openapi-3.0" })).throws
			.snap(`ToJsonSchemaError: Can't convert "indexKey" to JSON Schema. Configure fallback.indexKey to write it:
{
    code: "indexKey",
    base: {
        type: "object",
        properties: {
            toString: {
                type: "string"
            }
        }
    },
    key: {
        type: "string"
    },
    value: {
        type: "string",
        enum: [
            "a"
        ]
    }
}`)
		attest(T.toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: { toString: { type: "string" } },
			patternProperties: { "": { type: "string", const: "a" } }
		})
		// compatible string index promotes cleanly to additionalProperties even in OpenAPI 3.0
		const Compatible = type({ "[string]": "string", "[/^toString$/]": "'a'" })
		attest(Compatible.toJsonSchema({ target: "openapi-3.0" })).snap({
			type: "object",
			properties: { toString: { type: "string", enum: ["a"] } },
			additionalProperties: { type: "string" }
		})

		// proto key "toString" does not match string >= 20
		const DisjointKey = type({
			"[/^toString$/]": "number",
			"[string >= 20]": "string",
			"+": "reject"
		})
		attest(DisjointKey.allows({ toString: 1 })).equals(true)
		attest(() => DisjointKey.toJsonSchema()).throws(
			'ToJsonSchemaError: Can\'t convert "indexKey" to JSON Schema'
		)

		// proto key matches string >= 1, so index value must also apply to it
		const NarrowedProto = type({
			"[/^toString$/]": "number",
			"[string >= 1]": "string",
			"+": "reject"
		})
		attest(NarrowedProto.allows({ toString: 1 })).equals(false)
		attest(NarrowedProto.toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: { toString: { type: "number" } },
			propertyNames: { type: "string", minLength: 1 },
			patternProperties: { "": { type: "string" } }
		})
		const RoundTripped = fromJsonSchema(NarrowedProto.toJsonSchema())
		attest(RoundTripped.allows({ toString: 1 })).equals(false)
		attest(RoundTripped.allows({ a: "x" })).equals(true)
		attest(RoundTripped.allows({ "": "x" })).equals(false)
	})

	// https://github.com/arktypeio/arktype/issues/1612
	it("refs to a structure in a union", () => {
		const Thing = type({ a: "string" }).or("null")
		const out = Thing.toJsonSchema({ useRefs: true })

		attest(referencedDefs(out)).equals(Object.keys(out.$defs!).sort())
	})

	it("names defs independently of earlier types", () => {
		const toUserSchema = () =>
			scope({ user: { name: "string", "friends?": "user[]" } })
				.export()
				.user.toJsonSchema({ dialect: null })

		const first = toUserSchema()
		type({ name: "string", "friends?": "string[]" })

		attest(toUserSchema()).equals(first)
		attest(first).snap({
			$ref: "#/$defs/user",
			$defs: {
				user: {
					type: "object",
					properties: {
						name: { type: "string" },
						friends: { type: "array", items: { $ref: "#/$defs/user" } }
					},
					required: ["name"]
				}
			}
		})
	})

	describe("$defs", () => {
		const { user } = scope({
			user: { name: "string", "friends?": "user[]" }
		}).export()

		it("a cyclic alias is named by its alias", () => {
			attest(type({ owner: user }).toJsonSchema({ dialect: null })).snap({
				type: "object",
				properties: { owner: { $ref: "#/$defs/user" } },
				required: ["owner"],
				$defs: {
					user: {
						type: "object",
						properties: {
							name: { type: "string" },
							friends: { type: "array", items: { $ref: "#/$defs/user" } }
						},
						required: ["name"]
					}
				}
			})
		})

		it("an acyclic alias is inlined", () => {
			const { team } = scope({
				user: { name: "string" },
				team: { lead: "user", members: "user[]" }
			}).export()
			attest(team.toJsonSchema({ dialect: null })).snap({
				type: "object",
				properties: {
					lead: {
						type: "object",
						properties: { name: { type: "string" } },
						required: ["name"]
					},
					members: {
						type: "array",
						items: {
							type: "object",
							properties: { name: { type: "string" } },
							required: ["name"]
						}
					}
				},
				required: ["lead", "members"]
			})
		})

		it("an intersection with an alias is inlined", () => {
			attest(user.and({ age: "number" }).toJsonSchema({ dialect: null })).snap({
				type: "object",
				properties: {
					age: { type: "number" },
					name: { type: "string" },
					friends: { type: "array", items: { $ref: "#/$defs/user" } }
				},
				required: ["age", "name"],
				$defs: {
					user: {
						type: "object",
						properties: {
							name: { type: "string" },
							friends: { type: "array", items: { $ref: "#/$defs/user" } }
						},
						required: ["name"]
					}
				}
			})
		})

		it("a name another alias has is numbered", () => {
			const other = scope({ user: { id: "number", "next?": "user" } }).export()
			attest(
				type({ a: user, b: other.user }).toJsonSchema({ dialect: null })
			).snap({
				type: "object",
				properties: {
					a: { $ref: "#/$defs/user" },
					b: { $ref: "#/$defs/user2" }
				},
				required: ["a", "b"],
				$defs: {
					user: {
						type: "object",
						properties: {
							name: { type: "string" },
							friends: { type: "array", items: { $ref: "#/$defs/user" } }
						},
						required: ["name"]
					},
					user2: {
						type: "object",
						properties: {
							id: { type: "number" },
							next: { $ref: "#/$defs/user2" }
						},
						required: ["id"]
					}
				}
			})
		})

		it("generic instantiations", () => {
			const { root } = scope({
				"box<t>": { value: "t", "next?": "box<t>" },
				root: { s: "box<string>", n: "box<number>" }
			}).export()
			attest(root.toJsonSchema({ dialect: null })).snap({
				type: "object",
				properties: { n: { $ref: "#/$defs/box" }, s: { $ref: "#/$defs/box2" } },
				required: ["n", "s"],
				$defs: {
					box: {
						type: "object",
						properties: {
							value: { type: "number" },
							next: { $ref: "#/$defs/box" }
						},
						required: ["value"]
					},
					box2: {
						type: "object",
						properties: {
							value: { type: "string" },
							next: { $ref: "#/$defs/box2" }
						},
						required: ["value"]
					}
				}
			})
		})

		it("a cycle with no alias", () => {
			attest(type({ "self?": "this" }).toJsonSchema({ dialect: null })).snap({
				$ref: "#/$defs/type",
				$defs: {
					type: {
						type: "object",
						properties: { self: { $ref: "#/$defs/type" } }
					}
				}
			})
		})

		it("input and output", () => {
			const { node } = scope({
				node: {
					size: type("string").pipe(s => s.length, type("number")),
					"next?": "node"
				}
			}).export()
			const expected = node["~standard"].jsonSchema.input({
				target: "draft-2020-12"
			})
			attest(expected).snap({
				$schema: "https://json-schema.org/draft/2020-12/schema",
				$ref: "#/$defs/node",
				$defs: {
					node: {
						type: "object",
						properties: {
							size: { type: "string" },
							next: { $ref: "#/$defs/node" }
						},
						required: ["size"]
					}
				}
			})
			attest(node.in.toJsonSchema()).equals(expected)
			attest(node.out.toJsonSchema()).snap({
				$schema: "https://json-schema.org/draft/2020-12/schema",
				$ref: "#/$defs/node",
				$defs: {
					node: {
						type: "object",
						properties: {
							size: { type: "number" },
							next: { $ref: "#/$defs/node" }
						},
						required: ["size"]
					}
				}
			})
		})
	})

	describe("aliasDefs", () => {
		const types = scope({
			Id: "string",
			Address: { street: "string" },
			"#Secret": { key: "string" },
			User: {
				id: "Id",
				home: "Address",
				"work?": "Address | null",
				secret: "Secret",
				"friends?": "User[]"
			},
			Order: { buyer: "User", shipTo: "Address" }
		}).export()

		it("names each alias, nested and beside a cyclic one", () => {
			attest(types.Order.toJsonSchema({ aliasDefs: true, dialect: null })).snap(
				{
					$ref: "#/$defs/Order",
					$defs: {
						Order: {
							type: "object",
							properties: {
								buyer: { $ref: "#/$defs/User" },
								shipTo: { $ref: "#/$defs/Address" }
							},
							required: ["buyer", "shipTo"]
						},
						User: {
							type: "object",
							properties: {
								home: { $ref: "#/$defs/Address" },
								id: { type: "string" },
								secret: {
									type: "object",
									properties: { key: { type: "string" } },
									required: ["key"]
								},
								friends: { type: "array", items: { $ref: "#/$defs/User" } },
								work: { anyOf: [{ $ref: "#/$defs/Address" }, { type: "null" }] }
							},
							required: ["home", "id", "secret"]
						},
						Address: {
							type: "object",
							properties: { street: { type: "string" } },
							required: ["street"]
						}
					}
				}
			)
		})

		it("names only those listed", () => {
			attest(
				types.Order.toJsonSchema({
					aliasDefs: ["Address", "#Secret"],
					dialect: null
				})
			).snap({
				type: "object",
				properties: {
					buyer: { $ref: "#/$defs/User" },
					shipTo: { $ref: "#/$defs/Address" }
				},
				required: ["buyer", "shipTo"],
				$defs: {
					Address: {
						type: "object",
						properties: { street: { type: "string" } },
						required: ["street"]
					},
					Secret: {
						type: "object",
						properties: { key: { type: "string" } },
						required: ["key"]
					},
					User: {
						type: "object",
						properties: {
							home: { $ref: "#/$defs/Address" },
							id: { type: "string" },
							secret: { $ref: "#/$defs/Secret" },
							friends: { type: "array", items: { $ref: "#/$defs/User" } },
							work: { anyOf: [{ $ref: "#/$defs/Address" }, { type: "null" }] }
						},
						required: ["home", "id", "secret"]
					}
				}
			})
		})

		it("an unresolvable name throws", () => {
			attest(() =>
				types.Order.toJsonSchema({ aliasDefs: ["Adress"] })
			).throws.snap("ParseError: 'Adress' is unresolvable")
		})

		it("an alias's Type used in another scope", () => {
			attest(
				type({ to: types.Address, "cc?": types.Address.array() }).toJsonSchema({
					aliasDefs: true,
					dialect: null
				})
			).snap({
				type: "object",
				properties: {
					to: { $ref: "#/$defs/Address" },
					cc: { type: "array", items: { $ref: "#/$defs/Address" } }
				},
				required: ["to"],
				$defs: {
					Address: {
						type: "object",
						properties: { street: { type: "string" } },
						required: ["street"]
					}
				}
			})
		})

		it("a keyword isn't named unless listed", () => {
			const T = type({ email: "string.email" })
			attest(
				elidePatterns(T.toJsonSchema({ aliasDefs: true, dialect: null }))
			).snap({
				type: "object",
				properties: {
					email: { type: "string", pattern: "…", format: "email" }
				},
				required: ["email"]
			})
			attest(
				elidePatterns(
					T.toJsonSchema({ aliasDefs: ["string.email"], dialect: null })
				)
			).snap({
				type: "object",
				properties: { email: { $ref: "#/$defs/email" } },
				required: ["email"],
				$defs: { email: { type: "string", pattern: "…", format: "email" } }
			})
		})

		it("aliases that resolve to the same thing share the first's name", () => {
			const { Person } = scope({
				Street: "string > 0",
				Name: "string > 0",
				Person: { street: "Street", name: "Name" }
			}).export()
			attest(Person.toJsonSchema({ aliasDefs: true, dialect: null })).snap({
				$ref: "#/$defs/Person",
				$defs: {
					Person: {
						type: "object",
						properties: {
							name: { $ref: "#/$defs/Street" },
							street: { $ref: "#/$defs/Street" }
						},
						required: ["name", "street"]
					},
					Street: { type: "string", minLength: 1 }
				}
			})
		})

		it("a submodule's aliases by their own names", () => {
			const { Shipment } = scope({
				Geo: type.module({ root: { lat: "number" }, Zip: { code: "string" } }),
				Shipment: { at: "Geo", zip: "Geo.Zip" }
			}).export()
			attest(Shipment.toJsonSchema({ aliasDefs: true, dialect: null })).snap({
				$ref: "#/$defs/Shipment",
				$defs: {
					Shipment: {
						type: "object",
						properties: {
							at: { $ref: "#/$defs/Geo" },
							zip: { $ref: "#/$defs/Zip" }
						},
						required: ["at", "zip"]
					},
					Geo: {
						type: "object",
						properties: { lat: { type: "number" } },
						required: ["lat"]
					},
					Zip: {
						type: "object",
						properties: { code: { type: "string" } },
						required: ["code"]
					}
				}
			})
			attest(
				Shipment.toJsonSchema({ aliasDefs: ["Geo.Zip"], dialect: null })
			).snap({
				type: "object",
				properties: {
					at: {
						type: "object",
						properties: { lat: { type: "number" } },
						required: ["lat"]
					},
					zip: { $ref: "#/$defs/Zip" }
				},
				required: ["at", "zip"],
				$defs: {
					Zip: {
						type: "object",
						properties: { code: { type: "string" } },
						required: ["code"]
					}
				}
			})
		})

		it("input and output", () => {
			const { Holder } = scope({
				Size: { size: type("string").pipe(s => s.length, type("number")) },
				Holder: { a: "Size", b: "Size[]" }
			}).export()
			const libraryOptions = { aliasDefs: true }
			attest(
				Holder["~standard"].jsonSchema.input({
					target: "draft-2020-12",
					libraryOptions
				})
			).snap({
				$schema: "https://json-schema.org/draft/2020-12/schema",
				$ref: "#/$defs/Holder",
				$defs: {
					Holder: {
						type: "object",
						properties: {
							a: { $ref: "#/$defs/Size" },
							b: { type: "array", items: { $ref: "#/$defs/Size" } }
						},
						required: ["a", "b"]
					},
					Size: {
						type: "object",
						properties: { size: { type: "string" } },
						required: ["size"]
					}
				}
			})
			attest(
				Holder.out.toJsonSchema({ ...libraryOptions, dialect: null })
			).snap({
				$ref: "#/$defs/Holder",
				$defs: {
					Holder: {
						type: "object",
						properties: {
							a: { $ref: "#/$defs/Size" },
							b: { type: "array", items: { $ref: "#/$defs/Size" } }
						},
						required: ["a", "b"]
					},
					Size: {
						type: "object",
						properties: { size: { type: "number" } },
						required: ["size"]
					}
				}
			})
		})

		it("configured on a scope", () => {
			const { B } = scope(
				{ A: { a: "string" }, B: { a: "A" } },
				{ toJsonSchema: { aliasDefs: true } }
			).export()
			attest(B.toJsonSchema({ dialect: null })).snap({
				$ref: "#/$defs/B",
				$defs: {
					B: {
						type: "object",
						properties: { a: { $ref: "#/$defs/A" } },
						required: ["a"]
					},
					A: {
						type: "object",
						properties: { a: { type: "string" } },
						required: ["a"]
					}
				}
			})
			attest(B.toJsonSchema({ dialect: null, aliasDefs: false })).snap({
				type: "object",
				properties: {
					a: {
						type: "object",
						properties: { a: { type: "string" } },
						required: ["a"]
					}
				},
				required: ["a"]
			})
		})
	})

	it("an optional key's undefined is its absence", () => {
		const T = type({ "a?": "string | undefined", "b?": "undefined" })
		attest(T.toJsonSchema()).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: { a: { type: "string" }, b: { not: {} } }
		})
		attest(T["~standard"].jsonSchema.input({ target: "draft-2020-12" })).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: { a: { type: "string" }, b: { not: {} } }
		})
		attest(() => type({ a: "string | undefined" }).toJsonSchema()).throws(
			'Can\'t convert "unit" at a to JSON Schema'
		)
	})

	// an empty enum is invalid OpenAPI 3.0, and OpenAI rejects it
	it("never is not {}", () => {
		attest(type("never").toJsonSchema({ dialect: null })).snap({ not: {} })
		attest(type("never").toJsonSchema({ target: "openapi-3.0" })).snap({
			not: {}
		})
	})

	it("an input of null | undefined is null", () => {
		attest(
			type("null | undefined")["~standard"].jsonSchema.input({
				target: "draft-2020-12",
				libraryOptions: { dialect: null }
			})
		).snap({ type: "null" })
	})

	// https://github.com/arktypeio/arktype/issues/1462
	it("an input schema drops undefined, which JSON can't send", () => {
		const T = type({
			a: "string | undefined",
			b: "(number | undefined)[]",
			c: "boolean | null | undefined"
		})
		attest(T["~standard"].jsonSchema.input({ target: "draft-2020-12" })).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: {
				a: { type: "string" },
				b: { type: "array", items: { type: "number" } },
				c: { anyOf: [{ type: "boolean" }, { type: "null" }] }
			},
			required: ["a", "b", "c"]
		})
		// serialized output can drop a's and c's keys, so only b stays required,
		// while array elements keep {} so [1, undefined] and [1, null] stay valid
		const out = T["~standard"].jsonSchema.output({ target: "draft-2020-12" })
		attest(out).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: {
				a: { type: "string" },
				b: { type: "array", items: { anyOf: [{ type: "number" }, {}] } },
				c: { anyOf: [{ type: "boolean" }, { type: "null" }] }
			},
			required: ["b"]
		})
		const parsedOut = fromJsonSchema(out)
		attest(parsedOut.allows({ b: [1, undefined] })).equals(true)
		attest(parsedOut.allows({ b: [1, null] })).equals(true)
		attest(parsedOut.allows({ a: "x", b: [1, 2], c: true })).equals(true)
		attest(parsedOut.allows({ a: 123, b: [1] })).equals(false)
	})

	it("fits JSONSchema7 and Record<string, unknown> without a cast", () => {
		const schema = type({ a: "string[]", "b?": "1 | 2" }).toJsonSchema({
			target: "draft-07"
		})
		const draft07: JSONSchema7 = schema
		const record: Record<string, unknown> = schema
		attest(draft07).equals(record)
		attest(schema.properties).snap({
			a: { type: "array", items: { type: "string" } },
			b: { type: "number", enum: [1, 2] }
		})
	})

	it("writes a __proto__ key as a property", () => {
		const schema = type({
			["__proto__"]: "string",
			"a?": "number"
		}).toJsonSchema({ dialect: null })
		attest(Object.getPrototypeOf(schema.properties)).equals(Object.prototype)
		attest(JSON.stringify(schema)).snap(
			'{"type":"object","properties":{"__proto__":{"type":"string"},"a":{"type":"number"}},"required":["__proto__"]}'
		)
	})

	it("leaves out the words configured for errors", () => {
		const t = type({
			email: type("string >= 1").configure({
				message: "Enter an email",
				title: "Email"
			}),
			age: type("number").configure({ expected: "an age", actual: "" })
		})
		attest(t.toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: {
				age: { type: "number" },
				email: { type: "string", title: "Email", minLength: 1 }
			},
			required: ["age", "email"]
		})
	})

	it("an empty object has empty properties", () => {
		attest(type({}).toJsonSchema({ target: "openapi-3.0" })).snap({
			type: "object",
			properties: {}
		})
		attest(type({ "+": "reject" }).toJsonSchema()).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: {},
			additionalProperties: false
		})
		attest(type({ "[string]": "number" }).toJsonSchema()).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			additionalProperties: { type: "number" }
		})
	})

	// a strict validator like Ajv's rejects a keyword it doesn't know
	it("writes only meta JSON Schema has a keyword for, or an x- extension", () => {
		// as a key added to ArkEnv.meta is
		const added: object = { secretIngredient: "miso", "x-internal": true }
		const T = type("string").configure({
			alias: "Id",
			deprecated: false,
			readOnly: true,
			$comment: "internal",
			...added
		})
		attest(T.toJsonSchema({ dialect: null })).snap({
			type: "string",
			deprecated: false,
			readOnly: true,
			$comment: "internal",
			"x-internal": true
		})
		attest(
			type("string")
				.configure({ onFail: null } as never)
				.toJsonSchema({
					dialect: null
				})
		).snap({ type: "string" })
	})

	it("a default has no base, so a universal fallback omits it", () => {
		const T = type({ n: ["bigint", "=", 5n] })
		// returning the property's own schema would make it contain itself
		attest(T.toJsonSchema({ dialect: null, fallback: ctx => ctx.base })).snap({
			type: "object",
			properties: { n: {} }
		})
		attest(
			T.toJsonSchema({
				dialect: null,
				fallback: {
					domain: ctx => ({ ...ctx.base, type: "string" }),
					defaultValue: ctx => `${ctx.value as bigint}`
				}
			})
		).snap({
			type: "object",
			properties: { n: { type: "string", default: "5" } }
		})
	})

	it("omits function meta", () => {
		const T = type("string").configure({ message: () => "a letter" })
		attest(T.toJsonSchema({ dialect: null })).snap({ type: "string" })
	})

	describe("discriminated unions", () => {
		const T = type({ kind: "'a'", a: "string" }).or({
			kind: "'b'",
			b: "number"
		})
		const branches = [
			{
				type: "object",
				properties: {
					a: { type: "string" },
					kind: { type: "string", const: "a" }
				},
				required: ["a", "kind"]
			},
			{
				type: "object",
				properties: {
					b: { type: "number" },
					kind: { type: "string", const: "b" }
				},
				required: ["b", "kind"]
			}
		]

		// discriminator isn't JSON Schema, and Ajv rejects it by default
		it("is oneOf without discriminator unless configured", () => {
			attest(T.toJsonSchema({ dialect: null })).equals({ oneOf: branches })
			attest(T.toJsonSchema({ target: "draft-07", dialect: null })).equals({
				oneOf: branches
			})
			attest(T.toJsonSchema({ dialect: null, discriminator: true })).equals({
				oneOf: branches,
				discriminator: { propertyName: "kind" }
			})
		})

		it("a morph's input", () => {
			const Morphed = type({ kind: "'a'", a: "string" })
				.pipe(o => o)
				.or({ kind: "'b'", b: "number" })
			attest(
				Object.keys(
					Morphed["~standard"].jsonSchema.input({ target: "draft-2020-12" })
				)
			).equals(["$schema", "oneOf"])
		})

		it("is anyOf where a value doesn't pick one branch", () => {
			const keysOf = (t: type.Any) =>
				Object.keys(t.toJsonSchema({ dialect: null, discriminator: true }))
			// a value two branches share
			attest(
				keysOf(
					type({ kind: "'a'", x: "string" })
						.or({ kind: "'a'", y: "number" })
						.or({ kind: "'b'" })
				)
			).equals(["anyOf"])
			// a branch that doesn't require the key
			attest(
				keysOf(
					type({ kind: "'a'", x: "string" }).or({ "kind?": "'b'", y: "1" })
				)
			).equals(["anyOf"])
			// values that aren't strings
			attest(
				keysOf(type({ kind: "1", x: "string" }).or({ kind: "2", y: "number" }))
			).equals(["anyOf"])
			// a key every object inherits
			attest(keysOf(type({ constructor: "'a'" }).or({ kind: "'b'" }))).equals([
				"anyOf"
			])
			// a branch that isn't an object
			attest(keysOf(type({ kind: "'a'", x: "string" }).or("string"))).equals([
				"anyOf"
			])
		})
	})

	// https://github.com/arktypeio/arktype/issues/1470
	it("configured union of literals as enum", () => {
		const Provider = type("'sqlite' | 'postgresql'").configure({
			title: "Provider"
		})
		attest(Provider.toJsonSchema({ dialect: null })).snap({
			type: "string",
			enum: ["postgresql", "sqlite"],
			title: "Provider"
		})

		const Letter = type("'a' | 'b'").describe("a letter")
		attest(Letter.toJsonSchema({ dialect: null })).snap({
			type: "string",
			enum: ["a", "b"],
			description: "a letter"
		})

		const Described = type("'a'").describe("first").or("'b'").configure({
			title: "Letter"
		})
		attest(Described.toJsonSchema({ dialect: null })).snap({
			anyOf: [
				{ type: "string", const: "a", description: "first" },
				{ type: "string", const: "b" }
			],
			title: "Letter"
		})
	})

	// https://github.com/arktypeio/arktype/issues/1571
	it("jsonSchema meta replaces what a node's constraints imply", () => {
		const Even = type("number")
			.narrow(n => n % 2 === 0)
			.configure({
				description: "even",
				jsonSchema: { type: "integer", multipleOf: 2 }
			})
		attest(type({ n: Even }).toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: {
				n: { description: "even", type: "integer", multipleOf: 2 }
			},
			required: ["n"]
		})
	})

	// https://github.com/arktypeio/arktype/issues/1469
	it("jsonSchema meta replaces a regex's pattern", () => {
		const T = type("/^a/").configure({
			jsonSchema: { type: "string", pattern: "^b" }
		})
		attest(T.toJsonSchema({ dialect: null })).snap({
			type: "string",
			pattern: "^b"
		})
		// configures JSON Schema only, so validation still uses the regex
		attest(T.allows("a")).equals(true)
		attest(T.allows("b")).equals(false)
	})

	it("jsonSchema meta isn't configured on references", () => {
		const T = type("string | number").configure({
			jsonSchema: { type: ["string", "number"] }
		})
		attest(T.exclude("number").toJsonSchema({ dialect: null })).snap({
			type: "string"
		})
	})

	// https://github.com/arktypeio/arktype/issues/1475
	it("keywords checked by a predicate", () => {
		const T = type({
			url: "string.url < 100",
			"pattern?": "string.regex",
			"json?": "string.json"
		})
		attest(T.toJsonSchema({ dialect: null })).snap({
			type: "object",
			properties: {
				url: { type: "string", maxLength: 99, format: "uri" },
				pattern: { type: "string", format: "regex" },
				json: {
					type: "string",
					contentMediaType: "application/json",
					description: "a JSON string"
				}
			},
			required: ["url"]
		})
	})

	it("keywords checked by a pattern", () => {
		const T = type({
			email: "string.email < 255",
			iso: "string.date.iso",
			base64: "string.base64",
			base64url: "string.base64.url"
		})
		attest(elidePatterns(T.toJsonSchema({ dialect: null }))).snap({
			type: "object",
			properties: {
				base64: { type: "string", pattern: "…", contentEncoding: "base64" },
				base64url: {
					type: "string",
					pattern: "…",
					contentEncoding: "base64url"
				},
				email: {
					type: "string",
					pattern: "…",
					format: "email",
					maxLength: 254
				},
				iso: {
					type: "string",
					pattern: "…",
					format: "date-time"
				}
			},
			required: ["base64", "base64url", "email", "iso"]
		})
	})

	// RE2, which structured outputs like OpenAI's read patterns with, has neither
	it("keyword patterns have no lookaround or backreference", () => {
		const patterns: string[] = []
		const collect = (schema: unknown): void => {
			if (typeof schema !== "object" || schema === null) return
			for (const [k, v] of Object.entries(schema)) {
				if (k === "pattern") patterns.push(v)
				else collect(v)
			}
		}
		const walk = (module: object): void => {
			for (const t of Object.values(module)) {
				if (t instanceof Type)
					collect(t.in.toJsonSchema({ fallback: ctx => ctx.base }))
				else if (t instanceof Module) walk(t)
			}
		}
		walk(keywords)
		// so a walk that reached no keyword can't pass
		attest(patterns.length > 30).equals(true)
		attest(patterns.filter(p => /\(\?<?[!=]|\\[1-9]|\\k</.test(p))).equals([])
	})

	it("a negative divisor's multipleOf is positive", () => {
		attest(type("number % -2").toJsonSchema({ dialect: null })).snap({
			type: "integer",
			multipleOf: 2
		})
	})

	it("a Date's bounds are written by one call", () => {
		const calls: ToJsonSchema.DateContext[] = []
		const T = type("d'2000-01-01' < Date < d'2020-01-01'").and(
			type("Date != d'2010-01-01'")
		)
		const schema = T.toJsonSchema({
			dialect: null,
			fallback: { date: ctx => (calls.push(ctx), { type: "string" }) }
		})
		attest(schema).snap({ type: "string" })
		attest(calls).equals([
			{
				code: "date",
				base: {},
				before: new Date("2019-12-31T23:59:59.999Z"),
				after: new Date("2000-01-01T00:00:00.001Z"),
				notEqual: [new Date("2010-01-01T00:00:00.000Z")]
			}
		])
	})

	it("keyword formats for draft-07", () => {
		attest(
			elidePatterns(
				type("string.date | string.base64.url").toJsonSchema({
					target: "draft-07"
				})
			)
		).snap({
			$schema: "http://json-schema.org/draft-07/schema#",
			anyOf: [
				{ type: "string", pattern: "…", contentEncoding: "base64url" },
				{ type: "string", format: "date-time" }
			]
		})
	})

	it("converts object.json for round-tripping and rejects derived intersections", () => {
		const Json = type("object.json")
		const rt = fromJsonSchema(Json.toJsonSchema())
		attest(rt.allows({})).equals(true)
		attest(rt.allows({ a: [1, true, null, "x"] })).equals(true)
		attest(rt.allows([])).equals(true)
		attest(rt.allows([1, { b: 2 }])).equals(true)
		attest(rt.allows("str")).equals(false)
		attest(rt.allows(42)).equals(false)
		attest(rt.allows(true)).equals(false)
		attest(rt.allows(null)).equals(false)

		const Derived = Json.and({ "[string]": "number | string" })
		attest(Derived.allows([1])).equals(true)
		attest(() => Derived.toJsonSchema()).throws(
			'Can\'t convert "predicate" to JSON Schema'
		)
	})

	it("omits trivial ±Infinity bounds and writes unsatisfiable ones as never", () => {
		attest(
			type("number")
				.atLeast(Number.NEGATIVE_INFINITY)
				.atMost(Number.POSITIVE_INFINITY)
				.toJsonSchema({ dialect: null })
		).snap({ type: "number" })
		attest(
			type("number")
				.moreThan(Number.NEGATIVE_INFINITY)
				.lessThan(10)
				.toJsonSchema({ dialect: null })
		).snap({ type: "number", exclusiveMaximum: 10 })
		attest(
			type("number")
				.atLeast(Number.POSITIVE_INFINITY)
				.toJsonSchema({ dialect: null })
		).snap({ not: {} })
		attest(
			type("number")
				.atMost(Number.NEGATIVE_INFINITY)
				.toJsonSchema({ dialect: null })
		).snap({ not: {} })
		attest(
			type
				.schema({ domain: "number", notEqual: Number.POSITIVE_INFINITY })
				.toJsonSchema({ dialect: null })
		).snap({ type: "number" })
	})

	it("converts optional and defaultable tuple elements without crashing on undefined", () => {
		attest(type(["string", "number?"]).toJsonSchema({ dialect: null })).snap({
			type: "array",
			prefixItems: [{ type: "string" }, { type: "number" }],
			minItems: 1,
			items: false
		})
		attest(
			type(["string", ["number", "=", 0]]).toJsonSchema({ dialect: null })
		).snap({
			type: "array",
			prefixItems: [{ type: "string" }, { type: "number", default: 0 }],
			minItems: 1,
			items: false
		})
	})

	it("resolves intersection basis directly when aliasDefs names a basis alias", () => {
		const $1 = scope({ AnyObj: "object", Box: { name: "string" } })
		attest(
			$1.export().Box.toJsonSchema({ aliasDefs: ["AnyObj"], dialect: null })
		).snap({
			type: "object",
			properties: { name: { type: "string" } },
			required: ["name"]
		})

		const $2 = scope({
			Name: "string",
			User: { name: "Name", id: "string >= 1" }
		})
		attest(
			$2.export().User.toJsonSchema({ aliasDefs: ["Name"], dialect: null })
		).snap({
			type: "object",
			properties: {
				name: { $ref: "#/$defs/Name" },
				id: { type: "string", minLength: 1 }
			},
			required: ["id", "name"],
			$defs: { Name: { type: "string" } }
		})

		const $3 = scope({ Num: "number", Pos: "number > 0" })
		attest(
			$3.export().Pos.toJsonSchema({ aliasDefs: ["Num"], target: "draft-07" })
		).snap({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "number",
			exclusiveMinimum: 0
		})
	})

	it("routes non-finite number units and defaults through fallbacks even when configured", () => {
		const program = `
import { configure } from "arktype/config"
configure({ numberAllowsNaN: true, numberAllowsInfinity: true })
const { type } = await import("arktype")
const results = []
for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
	for (const fn of [
		() => type.unit(bad).toJsonSchema(),
		() => type({ n: type("number").default(bad) }).toJsonSchema(),
		() => type("unknown").configure({ default: [bad] }).toJsonSchema()
	]) {
		try {
			fn()
			results.push("allowed")
		} catch (e) {
			results.push(e instanceof Error && e.message.startsWith("Can't convert") ? "rejected" : String(e))
		}
	}
}
console.log(JSON.stringify(results))
`
		const result = spawnSync(
			process.execPath,
			["--conditions", "ark-ts", "--input-type=module", "-e", program],
			{ cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8" }
		)
		attest(result.status).equals(0)
		attest(JSON.parse(result.stdout)).equals(Array(9).fill("rejected"))
	})

	it("keeps items on openapi-3.0 postfix-only tuples and wraps $ref defaults in allOf for draft-07 and openapi-3.0", () => {
		const Postfix = type(["...", "number[]", "boolean"])
		attest(
			Postfix["~standard"].jsonSchema.input({ target: "openapi-3.0" })
		).snap({
			type: "array",
			items: {},
			minItems: 1
		})

		const { Doc, Tup } = scope({
			Item: { a: "string" },
			Doc: { item: ["Item", "=", () => ({ a: "x" })] },
			Tup: [["Item", "=", () => ({ a: "x" })]]
		}).export()

		attest(Doc.toJsonSchema({ target: "draft-07", aliasDefs: ["Item"] })).snap({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "object",
			properties: {
				item: {
					allOf: [{ $ref: "#/definitions/Item" }],
					default: { a: "x" }
				}
			},
			definitions: {
				Item: {
					type: "object",
					properties: { a: { type: "string" } },
					required: ["a"]
				}
			}
		})

		attest(
			Doc["~standard"].jsonSchema.input({
				target: "openapi-3.0",
				libraryOptions: { aliasDefs: ["Item"] }
			})
		).snap({
			type: "object",
			properties: {
				item: {
					allOf: [{ $ref: "#/definitions/Item" }],
					default: { a: "x" }
				}
			},
			definitions: {
				Item: {
					type: "object",
					properties: { a: { type: "string" } },
					required: ["a"]
				}
			}
		})

		attest(Tup.toJsonSchema({ target: "draft-07", aliasDefs: ["Item"] })).snap({
			$schema: "http://json-schema.org/draft-07/schema#",
			type: "array",
			items: [
				{
					allOf: [{ $ref: "#/definitions/Item" }],
					default: { a: "x" }
				}
			],
			additionalItems: false,
			definitions: {
				Item: {
					type: "object",
					properties: { a: { type: "string" } },
					required: ["a"]
				}
			}
		})

		// draft-2020-12 permits sibling keywords beside $ref
		attest(Doc.toJsonSchema({ aliasDefs: ["Item"] })).snap({
			$schema: "https://json-schema.org/draft/2020-12/schema",
			type: "object",
			properties: {
				item: {
					$ref: "#/$defs/Item",
					default: { a: "x" }
				}
			},
			$defs: {
				Item: {
					type: "object",
					properties: { a: { type: "string" } },
					required: ["a"]
				}
			}
		})

		// fallback-returned $ref with a default is also wrapped in allOf for openapi-3.0
		const At = type({ at: type("Date").default(() => new Date(0)) })
		attest(
			At.toJsonSchema({
				target: "openapi-3.0",
				fallback: {
					date: () => ({ $ref: "#/components/schemas/Date" }) as never,
					defaultValue: () => "1970-01-01T00:00:00.000Z",
					default: ctx => ctx.base
				}
			})
		).snap({
			type: "object",
			properties: {
				at: {
					allOf: [{ $ref: "#/components/schemas/Date" }],
					default: "1970-01-01T00:00:00.000Z"
				}
			}
		})
	})
})
