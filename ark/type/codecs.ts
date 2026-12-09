import type { ArkError, ArkErrors, Morph } from "@ark/schema"
// installs encoding, which .encode requires
import { BaseGraph, inverseIns, inverses } from "@ark/schema/codecs"
import type { noInfer } from "@ark/util"
import type { distill, inferPipe, Out } from "./attributes.ts"
import { registerKeywordInverses } from "./keywordInverses.ts"
import { type } from "./keywords/keywords.ts"
import type { inferDefinition } from "./parser/definition.ts"
import type { instantiateType } from "./variants/instantiate.ts"

registerKeywordInverses(inverses, inverseIns)

export type CodecParser = <
	const i,
	const o,
	r = instantiateType<
		inferPipe<
			(
				In: distill.In<inferDefinition<i>>
			) => Out<distill.In<inferDefinition<o>>>,
			inferDefinition<o>
		>,
		{}
	>
>(
	i: type.validate<i>,
	o: type.validate<o>,
	options: noInfer<
		{
			decode: Morph<
				distill.Out<inferDefinition<i>>,
				distill.In<inferDefinition<o>> | ArkError | ArkErrors
			>
			encode: Morph<
				distill.In<inferDefinition<o>>,
				distill.Out<inferDefinition<i>> | ArkError | ArkErrors
			>
		},
		i | o
	>
) => r extends infer _ ? _ : never

/**
 * Create a {@link Type} from a morph and its inverse (a 2-vertex representation graph)
 * @example
 * const EpochMs = codec("number.integer", "Date", {
 *     decode: n => new Date(n),
 *     encode: d => d.getTime()
 * })
 * // Date
 * const date = EpochMs(0)
 * // 0
 * const ms = EpochMs.encode(date)
 */
export const codec: CodecParser = (i, o, { decode, encode }) => {
	const In = type(i as never).internal
	const Out = type(o as never).internal
	return new BaseGraph({ in: In, out: Out }, new Map(), In.$)
		.edge("in", "out", decode as never, encode as never)
		.project("in", "out") as never
}
