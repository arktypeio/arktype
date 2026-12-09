import { intrinsic, type BaseRoot, type Morph } from "@ark/schema"
import type { Thunk } from "@ark/util"
import {
	capitalizeString,
	keepFormatted,
	lowercaseString,
	normalizationsByForm,
	parseBoolean,
	parseDate,
	parseEpoch,
	parseInteger,
	parseIsoDate,
	parseJson,
	parseNumeric,
	parseUrl,
	stringifyJson,
	trimString,
	uppercaseString,
	writeEpoch,
	writeIsoDate,
	writeUrl
} from "./keywords/functions.ts"
import {
	normalizedForms,
	preformattedCapitalize,
	preformattedLower,
	preformattedNodes,
	preformattedTrim,
	preformattedUpper,
	safeInteger,
	urlProto
} from "./keywords/string.ts"

let registered = false

export const registerKeywordInverses = (
	inverses: WeakMap<Morph, Morph>,
	inverseIns: WeakMap<Morph, Thunk<BaseRoot>>
): void => {
	if (registered) return
	registered = true
	const register = (
		morph: Morph,
		inverse: Morph,
		inverseIn: Thunk<BaseRoot>
	): void => {
		inverses.set(morph, inverse)
		inverseIns.set(morph, inverseIn)
	}
	// keyed by the keywords' morphs, so reading them creates no Type
	register(parseBoolean, String, () => intrinsic.boolean)
	register(parseDate, writeIsoDate, () => intrinsic.Date)
	register(parseIsoDate, writeIsoDate, () => intrinsic.Date)
	register(parseEpoch, writeEpoch, () => intrinsic.Date)
	register(parseInteger, String, safeInteger)
	register(parseNumeric, String, () => intrinsic.number)
	register(parseJson, stringifyJson, () => intrinsic.jsonData)
	register(stringifyJson, parseJson, () => intrinsic.string)
	register(parseUrl, writeUrl, urlProto)
	register(trimString, keepFormatted, preformattedTrim)
	register(lowercaseString, keepFormatted, preformattedLower)
	register(uppercaseString, keepFormatted, preformattedUpper)
	register(capitalizeString, keepFormatted, preformattedCapitalize)
	for (const form of normalizedForms) {
		register(
			normalizationsByForm[form].morphs,
			keepFormatted,
			preformattedNodes[form]
		)
	}
}
