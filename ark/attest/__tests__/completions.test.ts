import { attest, contextualize } from "@ark/attest"
import { hasDomain, type domainDescriptions } from "arktype/util"
import assert from "node:assert"

type Obj = {
	prop1: string
	prop2: string
	extra: unknown
}
const obj: Obj = { prop1: "", prop2: "", extra: "" }

type Ark = {
	ark: "type"
}

type Ref = {
	$ref: "#/a" | "#/b"
}

type Arks = {
	ark: "string" | "semver" | "symbol"
}

type Tables = {
	person: { id: number; first_name: string }
	pet: { id: number; owner_id: number }
}

declare function join<table extends keyof Tables>(
	table: table,
	cb: (j: { ref(column: keyof Tables[table]): void }) => void
): void

contextualize(() => {
	it("quote types", () => {
		// @ts-expect-error
		attest({ ark: "" } as Ark).completions({ "": ["type"] })
		// prettier-ignore
		// @ts-expect-error
		attest({ ark: "t" } as Ark).completions({ t: ["type"] })
		//@ts-expect-error
		attest({ ark: "ty" } as Ark).completions({ ty: ["type"] })
	})

	it("punctuation", () => {
		// @ts-expect-error
		attest({ $ref: "#/" } as Ref).completions({ "#/": ["#/a", "#/b"] })
	})

	it(".type.completions", () => {
		//@ts-expect-error
		attest({ ark: "s" } as Arks).type.completions({
			s: ["semver", "string", "symbol"]
		})
	})

	it("keys", () => {
		//@ts-expect-error
		attest({ "": "data" } as Obj).completions({
			"": ["extra", "prop1", "prop2"]
		})
	})

	it("index access", () => {
		//@ts-expect-error
		attest(() => obj["p"]).type.completions({
			p: ["prop1", "prop2"]
		})
	})

	it("infers callback completions from an earlier string argument", () => {
		// @ts-expect-error
		attest(() => join("pet", j => j.ref(""))).completions({
			"": ["id", "owner_id"]
		})
	})

	it("duplicate string error", () => {
		assert.throws(
			() => attest({ "": "" }).type.completions({}),
			Error,
			"multiple completion candidates"
		)
	})

	it("empty", () => {
		attest("").completions({})
	})

	it("external package", () => {
		hasDomain({}, "object")
		// @ts-expect-error
		attest(() => hasDomain({}, "b")).completions({ b: ["bigint", "boolean"] })
	})

	it("type-level", () => {
		// @ts-expect-error
		attest((): domainDescriptions["b"] => {}).completions({
			b: ["bigint", "boolean"]
		})
	})
})
