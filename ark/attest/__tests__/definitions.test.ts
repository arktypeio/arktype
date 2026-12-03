import { attest, contextualize } from "@ark/attest"
import { hasDomain } from "arktype/util"
import assert from "node:assert"

type Business = {
	id: string
	name: string
}

type Order = {
	id: string
	business: Business
}

type Query<t> = {
	[k in keyof t]?: t[k] extends object ? Query<t[k]> | true : true
}

type BrokenQuery<t> = Record<keyof t, true>

const query = <t>(_spec: Query<t>): t => ({}) as never
const broken = <t>(_spec: BrokenQuery<t>): void => {}
const withOrder = (_fn: (order: Order) => void): void => {}

const order: Order = {
	id: "ord_1",
	business: { id: "biz_1", name: "Acme" }
}

contextualize(() => {
	it("property access and identifier", () => {
		attest(order.business.name).definitions("Business.name")
		attest(order).definitions("order")
		attest(() => order.business.name).definitions("Business.name")
		attest(42).definitions(null)
	})

	it("direct object literal keys", () => {
		attest({ id: true, name: true } as Query<Business>).definitions({
			id: "Business.id",
			name: "Business.name"
		})
	})

	it("marked nested homomorphic query blocks", () => {
		attest(() =>
			query<Order>({
				/*^*/ id: true,
				/*^*/ business: { /*^*/ name: true }
			})
		).definitions({
			id: "Order.id",
			business: "Order.business",
			name: "Business.name"
		})
	})

	it("named markers disambiguate repeated keys", () => {
		attest(() =>
			query<Order>({
				/*^orderId*/ id: true,
				business: { /*^businessId*/ id: true }
			})
		).definitions({
			orderId: "Order.id",
			businessId: "Business.id"
		})
	})

	it("non-homomorphic Record yields null instead of source property", () => {
		attest(() => broken<Order>({ /*^*/ id: true, business: true })).definitions(
			{
				id: null
			}
		)
	})

	it("shorthand property assignment", () => {
		const id = "ord_1"
		attest(() => {
			type Lookup = { [k in keyof Order]?: Order[k] }
			const lookup = (_spec: Lookup) => {}
			lookup({ /*^*/ id })
		}).definitions({
			id: ["Order.id", "id"]
		})
	})

	it("destructured callback parameters", () => {
		attest(() =>
			withOrder(({ /*^*/ business: { /*^*/ name } }) => {
				void name
			})
		).definitions({
			business: "Order.business",
			name: "Business.name"
		})
	})

	it(".type.definitions and unwrap", () => {
		attest(order.id).type.definitions("Order.id")
		const unwrapped = attest(() =>
			query<Order>({ /*^*/ id: true })
		).type.definitions.unwrap()
		attest(unwrapped).equals({ id: "Order.id" })
	})

	it("external file definition", () => {
		attest(hasDomain).definitions("../../util/domain.ts#hasDomain")
	})

	it("duplicate unnamed marker error", () => {
		assert.throws(
			() =>
				attest(() =>
					query<Order>({
						/*^*/ id: true,
						business: { /*^*/ id: true }
					})
				).definitions({}),
			Error,
			"multiple definition markers"
		)
	})
})
