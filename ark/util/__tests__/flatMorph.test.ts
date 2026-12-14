import { attest, contextualize } from "@ark/attest"
import { flatMorph, hasOwn } from "@ark/util"

contextualize(() => {
	it("object", () => {
		const result = flatMorph({ a: true, b: false }, (k, v) =>
			k === "a" ?
				([
					[k, v],
					["c", "d"]
				] as const)
			:	(["e", "f"] as const)
		)
		attest<{
			a: true
			c: "d"
			e: "f"
		}>(result).equals({ a: true, c: "d", e: "f" })
	})

	it("filters empty result", () => {
		const result = flatMorph({ a: true, b: false }, (k, v) =>
			k === "a" ? ([k, v] as const) : []
		)
		attest<{
			a: true
		}>(result).equals({ a: true })
	})

	it("object with index", () => {
		// needs to be annotated for now due to a TS bug
		const result = flatMorph({ a: true, b: false }, (k, v, i: number) =>
			k === "a" ?
				([
					[k, v],
					["c", "d"]
				] as const)
			:	([`${i}`, "f"] as const)
		)

		attest<{
			[x: `${number}`]: "f"
			a: true
			c: "d"
		}>(result).equals({ a: true, c: "d", "1": "f" })
	})

	it("converts numeric keys to array", () => {
		const result = flatMorph({ a: true, b: false, c: 5 }, (k, v) =>
			k === "a" ? ([0, v] as const) : ([1, v] as const)
		)
		attest<[true, false | 5]>(result).equals([true, 5])
	})

	it("converts numeric key with index to array", () => {
		// index needs to be annotated for now due to a TS bug
		const result = flatMorph({ a: true, b: false, c: 5 }, (k, v, i: number) =>
			k === "a" ? ([0, v] as const) : ([i, v] as const)
		)
		attest<(boolean | 5)[]>(result).equals([true, false, 5])
	})

	it("maps from array using numeric keys", () => {
		const result = flatMorph([0, 1, 2, 3], (i, v) =>
			i === 0 ? ([i, 5] as const) : ([i, v] as const)
		)
		attest<[5, ...(1 | 2 | 3)[]]>(result).equals([5, 1, 2, 3])
	})

	it("maps from array to multiple numeric entries", () => {
		const result = flatMorph([5, 6], (i, v) => [
			[i * 2, v],
			[i * 2 + 1, v]
		])
		attest<(5 | 6)[]>(result).equals([5, 5, 6, 6])
	})

	it("maps from object to multiple numeric entries", () => {
		const result = flatMorph({ a: 5, b: 6 }, (_k, v, i: number) => [
			[8 - 2 * i, v],
			[-1 - i, v]
		])
		attest<(5 | 6)[]>(result).equals([6, 5, 5, 6])
	})

	it("maps mixed keys to an object", () => {
		const result = flatMorph([5, 6], (i, v) =>
			i === 0 ?
				([0, v] as const)
			:	([
					["value", v],
					[{ group: "values" }, v]
				] as const)
		)
		attest<{ 0: 5; value: 6; values: 6[] }>(result).equals({
			0: 5,
			value: 6,
			values: [6]
		})
	})

	it("maps from array to object", () => {
		const result = flatMorph(["a", "b", "c"], (i, v) => [v, i])
		attest<{
			a: 0 | 2 | 1
			b: 0 | 2 | 1
			c: 0 | 2 | 1
		}>(result).equals({ a: 0, b: 1, c: 2 })
	})

	it("filters array", () => {
		const result = flatMorph([1, 2, 3] as const, (i, v) =>
			v === 2 ? [] : [i, v]
		)
		attest<(1 | 3)[]>(result).equals([1, 3])
	})

	it("groupable", () => {
		const result = flatMorph({ a: true, b: false, c: 0, d: 1 }, (k, v) =>
			typeof v === "boolean" ?
				([{ group: "bools" }, v] as const)
			:	([{ group: "nums" }, v] as const)
		)

		attest<{
			bools: boolean[]
			nums: (0 | 1)[]
		}>(result).snap({ bools: [true, false], nums: [0, 1] })
	})

	it("handles __proto__ keys and Object.prototype group names safely", () => {
		const src = JSON.parse(
			'{"__proto__": {"isAdmin": true}, "a": 1}'
		) as Record<string, unknown>
		const mapped = flatMorph(src, (k, v) => [k, v]) as Record<string, unknown>
		attest(hasOwn(mapped, "__proto__")).equals(true)
		attest(mapped.isAdmin).equals(undefined)

		const grouped = flatMorph({ x: 1, y: 2 }, (_k, v) => [
			{ group: "toString" },
			v
		]) as Record<string, unknown>
		attest(hasOwn(grouped, "toString")).equals(true)
		attest(grouped["toString"] as unknown).equals([1, 2])
	})
})
