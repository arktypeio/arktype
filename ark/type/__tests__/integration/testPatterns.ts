// imported BEFORE arktype to verify load-order independence
import "arktype/patterns"

import { $ark } from "@ark/schema"
import { type } from "arktype"
import { deepStrictEqual, strictEqual, throws } from "node:assert/strict"
import { cases } from "./util.ts"

cases({
	installed: () => {
		strictEqual(typeof $ark.patterns?.intersectPatterns, "function")
	},
	subsumption: () => {
		strictEqual(type(/^[a-z]{3}$/).extends(/^[a-z]+$/), true)
		strictEqual(type("string.uuid.v4").extends("string.uuid"), true)
		strictEqual(type("string.uuid").extends("string == 36"), true)
	},
	merged: () => {
		deepStrictEqual(type(/^[a-z]+$/).and(/^.{3,5}$/).json, {
			domain: "string",
			pattern: ["^[a-z]{3,5}$"]
		})
		deepStrictEqual(type("string.digits & string.alpha").json, { unit: "" })
	},
	disjoint: () => {
		throws(() => type(/^[a-z]+$/).and(/^[0-9]+$/), /unsatisfiable/)
	}
})
