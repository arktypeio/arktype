import {
	hasArkKind,
	madeMorphs,
	missingValueDescriptionOf,
	type BaseNode,
	type BaseRoot,
	type IntersectionNode,
	type MorphNode,
	type nodeOfKind,
	type Optional,
	type Prop,
	type StructureNode,
	type UnionNode
} from "@ark/schema"
import {
	isDotAccessible,
	numericStringMatcher,
	returnsReports,
	testsOrRejects
} from "@ark/util"
import * as runtime from "../runtimeExports.ts"
import {
	arrayLengthDescriptionOf,
	checkerDescriptionOf,
	checkOf,
	discriminatedOf,
	discriminantSiteOf,
	domainCasesOf,
	failsUndefined,
	isDirect,
	isLiteralDefault,
	isNamedByItsFunction,
	isObjectCheck,
	missingOf,
	predicateSiteOf,
	reachRootsOf,
	removedSiteOf,
	ruleFactories,
	rulesOf,
	saidByNode,
	unionSiteOf,
	unitListOf,
	unitSiteOf,
	unlessDerived,
	unnarrowedOf,
	writeAccess,
	writeCall,
	writeKey,
	writeLiteral,
	writeObject,
	writeRules,
	type CombinatorCompiler
} from "./combinators.ts"
import { listedIssueOf, listsBranches } from "./compilers.ts"
import { isKeyword, raisesNothing } from "./sites.ts"

export interface DirectCompiler extends CombinatorCompiler {
	bridgeRefToId(id: string, missDesc?: string): string
	readonly cachesUnboundedArrays?: boolean
}

const constantDirectChecks: Record<string, keyof typeof runtime> = {
	'typeof data === "string"': "dS",
	"Number.isFinite(data)": "dN",
	'data !== null && (typeof data === "object" || typeof data === "function")':
		"dO",
	"Array.isArray(data)": "dA"
}

const directRuleFactories = {
	min: "dMin",
	max: "dMax",
	minLength: "dMinL",
	maxLength: "dMaxL",
	exactLength: "dEqL",
	divisor: "dDiv"
} as const satisfies Record<
	(typeof ruleFactories)[number],
	keyof typeof runtime
>

// zero-allocation runtime constant for a node, if one exists
const constantDirectOf = (
	js: DirectCompiler,
	node: BaseNode
): string | undefined => {
	if (node.is("domain") || node.is("proto")) {
		const site = checkOf(node)
		if (!site || site.message !== undefined) return
		if (
			node.is("proto") &&
			node.proto === Date &&
			!node.dateAllowsInvalid &&
			site.code === "proto" &&
			site.description === "a Date"
		)
			return "runtime.dDate"
		const condition = node.jsCond?.(js, "data")
		const constant = condition ? constantDirectChecks[condition] : undefined
		if (!constant) return
		const expected =
			constant === "dS" ? "a string"
			: constant === "dN" ? "a number"
			: constant === "dO" ? "an object"
			: "an array"
		const code = constant === "dA" ? "proto" : "domain"
		if (site.code === code && site.description === expected)
			return `runtime.${constant}`
		return
	}
	if (node.is("union")) {
		const units = unitListOf(node)
		if (
			units &&
			units.site.code === "discriminant" &&
			units.site.description === "boolean" &&
			units.values.length === 2 &&
			units.values.every(value => typeof value === "boolean")
		)
			return "runtime.dB"
	}
	if (node.is("divisor")) {
		const site = checkOf(node)
		if (
			site &&
			site.message === undefined &&
			node.inner.rule === 1 &&
			site.description === "an integer"
		)
			return "runtime.dIntCheck"
	}
}

interface NumericRange {
	least: number | undefined
	most: number | undefined
	flags: number
}

const numericRangeOf = (node: IntersectionNode): NumericRange | undefined => {
	if (
		!node.basis ||
		node.structure ||
		node.inner.predicate ||
		!node.preStruct.length ||
		!isPlainNumberBasis(node.basis)
	)
		return
	let least: number | undefined
	let most: number | undefined
	let flags = 0
	let hasDiv = false
	for (const child of node.preStruct) {
		const site = checkOf(child)
		if (!site || site.message !== undefined) return
		const { rule, exclusive } = child.inner as {
			rule?: unknown
			exclusive?: true
		}
		if (typeof rule !== "number") return
		if (child.is("divisor")) {
			if (hasDiv || rule !== 1 || site.description !== "an integer") return
			hasDiv = true
			flags |= 1
		} else if (child.is("min")) {
			const expected =
				exclusive ?
					rule === 0 ?
						"positive"
					:	`more than ${rule}`
				: rule === 0 ? "non-negative"
				: `at least ${rule}`
			if (least !== undefined || site.description !== expected) return
			least = rule
			if (exclusive) flags |= 2
		} else if (child.is("max")) {
			const expected =
				exclusive ?
					rule === 0 ?
						"negative"
					:	`less than ${rule}`
				: rule === 0 ? "non-positive"
				: `at most ${rule}`
			if (most !== undefined || site.description !== expected) return
			most = rule
			if (exclusive) flags |= 4
		} else return
	}
	return { least, most, flags }
}

// what a node's DirectCheck reports as expected when its required key is missing
const directMissDescOf = (node: BaseNode): string | undefined => {
	if (!isDirect(node)) return checkerDescriptionOf(node)
	const said = saidByNode.get(node)
	if (said) return directMissDescOf(said.plain)
	if (node.is("domain") || node.is("proto")) return checkOf(node)!.description
	if (node.is("unit")) return unitSiteOf(node)!.description
	if (node.is("morph"))
		return node.head ? directMissDescOf(node.head) : "present"
	if (node.is("intersection")) {
		if (node.basis) {
			const sr = stringRangePatternOf(node)
			if (sr && !sr[1]) return "a string"
			if (isArrayShape(node)) return "an array"
			if (
				!node.preStruct.length &&
				!node.inner.predicate?.length &&
				node.structure &&
				(node.structure.props.length ||
					node.structure.index ||
					!node.structure.sequence) &&
				isObjectCheck(node.basis)
			)
				return "an object"
			return node.brief
		}
		if (node.structure) return "an object"
		const predicate = node.inner.predicate?.[0]
		return predicate && !node.preStruct.length ?
				predicateSiteOf(predicate)!.description
			:	"present"
	}
	if (node.is("union")) {
		const units = unitListOf(node)
		if (units) return units.site.description
		if (domainCasesOf(node)) return discriminantSiteOf(node)!.description
		const discriminated = discriminatedOf(node)
		if (discriminated) return discriminated.missed.description
		return missingValueDescriptionOf(node)
	}
}

const isStringBasis = (node: BaseNode): boolean => {
	const site = checkOf(node)
	return (
		!!site &&
		node.is("domain") &&
		node.domain === "string" &&
		site.message === undefined &&
		site.code === "domain"
	)
}

const isPlainStringBasis = (node: BaseNode): boolean =>
	isStringBasis(node) && checkOf(node)!.description === "a string"

const isPlainNumberBasis = (node: BaseNode): boolean => {
	const site = checkOf(node)
	return (
		!!site &&
		node.is("domain") &&
		node.domain === "number" &&
		!node.numberAllowsNaN &&
		!node.numberAllowsInfinity &&
		site.message === undefined &&
		site.code === "domain" &&
		site.description === "a number"
	)
}

const isPlainArrayBasis = (node: BaseNode): boolean => {
	const site = checkOf(node)
	return (
		!!site &&
		node.is("proto") &&
		node.proto === Array &&
		site.message === undefined &&
		site.code === "proto" &&
		site.description === "an array"
	)
}

const stringRangePatternOf = (
	node: IntersectionNode
):
	| readonly [
			rules: (number | undefined)[],
			pat: nodeOfKind<"pattern"> | undefined
	  ]
	| undefined => {
	if (
		!node.basis ||
		node.structure ||
		node.inner.predicate ||
		!isPlainStringBasis(node.basis)
	)
		return
	let pat: nodeOfKind<"pattern"> | undefined
	const lengthNodes: BaseNode[] = []
	for (const child of node.preStruct) {
		if (child.is("pattern")) {
			if (pat) return
			const site = checkOf(child)
			if (!site || site.message !== undefined || site.code !== "pattern") return
			pat = child
		} else lengthNodes.push(child)
	}
	if (!lengthNodes.length) return
	const rules = rulesOf(lengthNodes, ["maxLength", "minLength"])
	return rules ? [rules, pat] : undefined
}

const isArrayShape = (node: IntersectionNode): boolean =>
	!!node.basis &&
	!node.inner.predicate &&
	isPlainArrayBasis(node.basis) &&
	!!node.structure?.sequence?.variadic &&
	!!rulesOf(
		node.preStruct,
		["maxLength", "minLength"],
		arrayLengthDescriptionOf
	)

const singlePatternOf = (
	node: IntersectionNode
): nodeOfKind<"pattern"> | undefined => {
	if (
		!node.basis ||
		node.structure ||
		node.inner.predicate ||
		!isStringBasis(node.basis) ||
		node.preStruct.length !== 1 ||
		!node.preStruct[0].is("pattern")
	)
		return
	const pat = node.preStruct[0]
	const site = checkOf(pat)
	return site && site.message === undefined && site.code === "pattern" ?
			pat
		:	undefined
}

const singleStringPredOf = (
	node: IntersectionNode
): nodeOfKind<"predicate"> | undefined => {
	if (
		!node.basis ||
		node.structure ||
		node.preStruct.length ||
		!isStringBasis(node.basis) ||
		node.inner.predicate?.length !== 1
	)
		return
	const pred = node.inner.predicate[0]
	if (!isKeyword(pred.predicate)) return
	const site = predicateSiteOf(pred)
	return site && site.message === undefined ? pred : undefined
}

const stringPatternPredOf = (
	node: IntersectionNode
): readonly [nodeOfKind<"pattern">, nodeOfKind<"predicate">] | undefined => {
	if (
		!node.basis ||
		node.structure ||
		!isPlainStringBasis(node.basis) ||
		node.preStruct.length !== 1 ||
		!node.preStruct[0].is("pattern") ||
		node.inner.predicate?.length !== 1
	)
		return
	const pat = node.preStruct[0]
	const pred = node.inner.predicate[0]
	if (!isKeyword(pred.predicate)) return
	const patSite = checkOf(pat)
	const predSite = predicateSiteOf(pred)
	return (
			patSite &&
				patSite.message === undefined &&
				patSite.code === "pattern" &&
				predSite &&
				predSite.message === undefined
		) ?
			[pat, pred]
		:	undefined
}

// single-step stateless 1-arg keyword morph (e.g. string.numeric.parse -> parseNumeric)
export const isPureKeywordMorph = (node: BaseNode): boolean => {
	if (!isDirect(node) || !node.is("morph") || node.head?.tfs) return false
	const steps = node.travMorphs.slice(node.head ? 1 : 0)
	if (steps.length !== 1) return false
	const step = steps[0]
	return (
		!hasArkKind(step, "root") &&
		!madeMorphs.has(step as never) &&
		isKeyword(step)
	)
}

export const isNumericParseMorph = (node: BaseNode): boolean => {
	if (!node.is("morph") || !node.head || node.head.tfs) return false
	const steps = node.travMorphs.slice(1)
	if (steps.length !== 1 || steps[0] !== runtime.parseNumeric) return false
	const head = node.head
	return !!(
		head.is("intersection") &&
		!head.structure &&
		head.basis?.is("domain") &&
		head.basis.domain === "string" &&
		head.preStruct.length === 1 &&
		head.preStruct[0].is("pattern") &&
		head.preStruct[0].instance.source === numericStringMatcher.source &&
		head.inner.predicate?.length === 1 &&
		head.inner.predicate[0].predicate === runtime.parsesFinite
	)
}

// a fused write checks again what Allows checked, so a narrow it reached would
// run twice where arktype runs it once
const isNarrow = (node: BaseNode): boolean =>
	node.is("predicate") && !isKeyword(node.predicate)

const runsNarrow = (node: BaseNode): boolean =>
	node.selectReferences(isNarrow).length !== 0

const canFuseDelStructure = (structure: StructureNode): boolean =>
	structure.handlesUndeclared === "delete" &&
	!structure.index &&
	!structure.sequence &&
	directTransformFlags(structure) === 0 &&
	structure.inOrder.every(prop => {
		const k = prop.key
		if (typeof k !== "string" || k in Object.prototype) return false
		if (prop.is("optional") && prop.hasDef() && !isLiteralDefault(prop))
			return false
		if (!prop.value.tfs && runsNarrow(prop.value)) return false
		return !prop.value.tfs || hasDirectFused(prop.value)
	})

export const hasDirectFused = (node: BaseNode): boolean => {
	if (!isDirect(node) || !node.tfs || directTransformFlags(node) !== 0)
		return false
	if (saidByNode.has(node)) return false
	if (isNumericParseMorph(node)) return true
	if (node.is("intersection")) {
		if (isArrayShape(node)) {
			const rules = rulesOf(
				node.preStruct,
				["maxLength", "minLength"],
				arrayLengthDescriptionOf
			)!
			if (rules[0] !== undefined || rules[1] !== undefined) return false
			const el = node.structure!.sequence!.variadic!
			const deletes = node.structure!.handlesUndeclared === "delete"
			return el.tfs ? hasDirectFused(el) : deletes && !runsNarrow(el)
		}
		if (
			node.structure &&
			!node.preStruct.length &&
			!node.inner.predicate?.length &&
			(!node.basis ||
				((node.structure.props.length ||
					node.structure.index ||
					!node.structure.sequence) &&
					isObjectCheck(node.basis)))
		)
			return canFuseDelStructure(node.structure)
	}
	return false
}

// bit 1: t.m (morph or non-literal default), bit 2: t.c (reads ctx)
export const directTransformFlags = (node: BaseNode): number => {
	if (!node.tfs) return 0
	if (node.hasAlias) return (node.hasMorph ? 1 : 0) | 2
	if (node.is("morph")) {
		if (isPureKeywordMorph(node)) return 0
		const steps = node.travMorphs.slice(node.head ? 1 : 0)
		const headFlags = node.head ? directTransformFlags(node.head) : 0
		return (
			1 |
			(headFlags & 2) |
			(steps.some(step => hasArkKind(step, "root")) ? 2 : 0)
		)
	}
	if (node.is("structure")) {
		let flags = 0
		if (node.sequence?.variadic)
			flags |= directTransformFlags(node.sequence.variadic)
		for (const prop of node.props) {
			flags |= directTransformFlags(prop.value)
			if (prop.is("optional") && prop.hasDef() && !isLiteralDefault(prop)) {
				flags |= 1
				if (prop.defMorph!.length === 2) flags |= 2
			}
		}
		return flags
	}
	if (node.is("intersection"))
		return node.structure ? directTransformFlags(node.structure) : 0
	if (node.is("union")) {
		let flags = 0
		for (const branch of node.branches) flags |= directTransformFlags(branch)
		return flags
	}
	return 0
}

// reference usable inside hot object/array bodies (never allocates a closure per call)
const readDirectHot = (js: DirectCompiler, node: BaseRoot): string => {
	const constant = constantDirectOf(js, node)
	if (constant) return constant
	if (isDirect(node)) return js.rawRefToId(node.id, { kind: "Allows" })
	return js.bridgeRefToId(node.id, checkerDescriptionOf(node))
}

// reference usable at module-load time (factory arguments like dArr / dNu / dDom)
const readDirectInit = (js: DirectCompiler, node: BaseRoot): string => {
	const constant = constantDirectOf(js, node)
	if (constant) return constant
	if (isDirect(node)) return js.rawRefToId(node.id, { kind: "Allows" })
	return js.bridgeRefToId(node.id, checkerDescriptionOf(node))
}

const writeDirectCheck = (js: DirectCompiler, node: BaseNode): string => {
	const { message } = checkOf(node)!
	const check = writeDescribedDirectCheck(js, node)
	return message === undefined ? check : (
			writeCall("dSay", check, JSON.stringify(message))
		)
}

const writeDescribedDirectCheck = (
	js: DirectCompiler,
	node: BaseNode
): string => {
	const constant = constantDirectOf(js, node)
	if (constant) return constant
	const site = checkOf(node)!
	const condition = node.jsCond!(js, "data")!
	const kind = ruleFactories.find(k => node.is(k))
	const { rule, exclusive } = node.inner as { rule?: unknown; exclusive?: true }
	if (kind && typeof rule === "number") {
		const factory =
			exclusive ?
				kind === "min" ?
					"dGt"
				:	"dLt"
			:	directRuleFactories[kind]
		const defaultDesc =
			kind === "min" ?
				exclusive ?
					rule === 0 ?
						"positive"
					:	`more than ${rule}`
				: rule === 0 ? "non-negative"
				: `at least ${rule}`
			: kind === "max" ?
				exclusive ?
					rule === 0 ?
						"negative"
					:	`less than ${rule}`
				: rule === 0 ? "non-positive"
				: `at most ${rule}`
			: kind === "minLength" ?
				rule === 1 ?
					"non-empty"
				:	`at least ${rule} characters`
			: kind === "maxLength" ?
				`at most ${rule} character${rule === 1 ? "" : "s"}`
			: kind === "exactLength" ?
				rule === 0 ?
					"empty"
				:	`exactly ${rule} character${rule === 1 ? "" : "s"}`
			: rule === 2 ? "even"
			: `a multiple of ${rule}`
		return writeCall(factory, `${rule}`, unlessDerived(defaultDesc, site))
	}
	if (node.is("pattern")) {
		if (js.shortest && node.shortestTest) {
			return writeCall(
				"dCheck",
				JSON.stringify(site.code),
				JSON.stringify(site.description),
				js.ref(node.shortestTest)
			)
		}
		const instance = js.ref(node.instance)
		if (condition === `${instance}.test(data)`) {
			return writeCall(
				"dPt",
				instance,
				unlessDerived(`matched by ${node.instance.source}`, site)
			)
		}
	}
	return writeCall(
		"dCheck",
		JSON.stringify(site.code),
		JSON.stringify(site.description),
		`data => ${condition}`
	)
}

interface InlineNarrow {
	base: BaseRoot
	baseMsg: string | undefined
	pred: nodeOfKind<"predicate">
	isRejecting: boolean
	nullable?: true
}

const nullableNarrowBaseByNode = new WeakMap<BaseRoot, BaseRoot>()

// single non-keyword pure/rejecting narrow on an unnarrowed base (or nullable union of one)
const inlineNarrowOf = (node: BaseRoot): InlineNarrow | undefined => {
	if (!isDirect(node) || saidByNode.has(node)) return
	if (node.is("union")) {
		if (node.tfs) return
		const domains = domainCasesOf(node)
		if (!domains) return
		const entries = Object.entries(domains)
		if (
			entries.length !== 2 ||
			!entries.some(
				([d, b]) =>
					d === "null" && (b === true || (b.is("unit") && b.unit === null))
			)
		)
			return
		const [domain, other] = entries.find(([d]) => d !== "null")!
		if (domain === "symbol" || other === true) return
		const inner = inlineNarrowOf(other)
		if (!inner || inner.baseMsg !== undefined || inner.nullable) return
		let nullableBase = nullableNarrowBaseByNode.get(node)
		if (!nullableBase) {
			nullableBase = node.$.node("union", {
				branches: [inner.base, node.$.node("unit", { unit: null })]
			})
			nullableNarrowBaseByNode.set(node, nullableBase)
		}
		if (
			!nullableBase.is("union") ||
			!isDirect(nullableBase) ||
			discriminantSiteOf(nullableBase)?.description !==
				discriminantSiteOf(node)?.description
		)
			return
		return { ...inner, base: nullableBase, nullable: true }
	}
	if (!node.is("intersection") || node.inner.predicate?.length !== 1) return
	const pred = node.inner.predicate[0]
	if (isKeyword(pred.predicate) || predicateSiteOf(pred)!.message !== undefined)
		return
	const isRejecting = testsOrRejects.has(pred.predicate)
	if (!isRejecting && !raisesNothing(pred.predicate)) return
	const unnarrowed = unnarrowedOf(node)
	if (!unnarrowed || !isDirect(unnarrowed)) return
	const said = saidByNode.get(unnarrowed)
	return {
		base: said ? said.plain : unnarrowed,
		baseMsg: said?.message,
		pred,
		isRejecting
	}
}

const writeInlineNarrowCall = (
	js: DirectCompiler,
	read: string,
	{ base, baseMsg, pred, isRejecting, nullable }: InlineNarrow
): string => {
	reachRootsOf(js, base)
	const baseRef = readDirectHot(js, base)
	const fn = js.ref(pred.predicate)
	const baseMsgArg =
		nullable ? "1"
		: baseMsg !== undefined ? JSON.stringify(baseMsg)
		: undefined
	if (isRejecting) {
		return baseMsgArg !== undefined ?
				`runtime.dNaRej(${read}, ${baseRef}, () => ${fn}, ${baseMsgArg})`
			:	`runtime.dNaRej(${read}, ${baseRef}, () => ${fn})`
	}
	const desc =
		isNamedByItsFunction(pred) ? undefined : (
			JSON.stringify(predicateSiteOf(pred)!.description)
		)
	return `runtime.dNaBy(${formatInlineArgs(
		read,
		baseRef,
		`() => ${fn}`,
		desc,
		baseMsgArg
	)})`
}

const writeInlineOptNarrowCall = (
	js: DirectCompiler,
	keyLit: string,
	{ base, baseMsg, pred, isRejecting, nullable }: InlineNarrow
): string => {
	reachRootsOf(js, base)
	const baseRef = readDirectHot(js, base)
	const fn = js.ref(pred.predicate)
	const baseMsgArg =
		nullable ? "1"
		: baseMsg !== undefined ? JSON.stringify(baseMsg)
		: undefined
	if (isRejecting) {
		return baseMsgArg !== undefined ?
				`runtime.dOptNaRej(d, ${keyLit}, ${baseRef}, () => ${fn}, ${baseMsgArg})`
			:	`runtime.dOptNaRej(d, ${keyLit}, ${baseRef}, () => ${fn})`
	}
	const desc =
		isNamedByItsFunction(pred) ? undefined : (
			JSON.stringify(predicateSiteOf(pred)!.description)
		)
	return `runtime.dOptNaBy(${formatInlineArgs(
		"d",
		keyLit,
		baseRef,
		`() => ${fn}`,
		desc,
		baseMsgArg
	)})`
}

const writeNarrowFactory = (
	js: DirectCompiler,
	{ base, baseMsg, pred, isRejecting }: InlineNarrow
): string => {
	reachRootsOf(js, base)
	const baseRef = readDirectInit(js, base)
	const fn = js.ref(pred.predicate)
	if (isRejecting) {
		return writeCall(
			"dNaRejF",
			baseRef,
			`() => ${fn}`,
			baseMsg !== undefined ? JSON.stringify(baseMsg) : undefined
		)
	}
	const desc =
		isNamedByItsFunction(pred) ? undefined : (
			JSON.stringify(predicateSiteOf(pred)!.description)
		)
	return writeCall(
		"dNaF",
		baseRef,
		`() => ${fn}`,
		desc,
		baseMsg !== undefined ? JSON.stringify(baseMsg) : undefined
	)
}

interface InlineArray {
	element: BaseRoot
	rules: (string | undefined)[]
}

// nested array shape callable directly via dAr/dOptA without allocating a dArr unit
const inlineArrayOf = (
	node: BaseRoot,
	allowTransform: boolean
): InlineArray | undefined => {
	if (
		!isDirect(node) ||
		saidByNode.has(node) ||
		!node.is("intersection") ||
		!isArrayShape(node) ||
		node.structure!.handlesUndeclared
	)
		return
	const element = node.structure!.sequence!.variadic!
	if (!allowTransform && element.tfs) return
	if (allowTransform && directTransformFlags(element) !== 0) return
	const rules = rulesOf(
		node.preStruct,
		["maxLength", "minLength"],
		arrayLengthDescriptionOf
	)!
	return { element, rules: writeRules(rules) }
}

// whether direct roots use >= 3 distinct unbounded non-transform element checks,
// where sharing one dAr call turns polymorphic across array fields
export const hasPolymorphicUnboundedArrays = (
	roots: readonly BaseRoot[]
): boolean => {
	const elementIds = new Set<string>()
	for (const root of roots) {
		if (!isDirect(root)) continue
		for (const node of root.selectReferences(ref => ref.is("required"))) {
			const prop = node as Prop.Node
			const arr = inlineArrayOf(prop.value, false)
			if (!arr || arr.rules.some(r => r !== undefined)) continue
			elementIds.add(arr.element.id)
			if (elementIds.size >= 3) return true
		}
	}
	return false
}

const formatInlineArgs = (...args: (string | undefined)[]): string => {
	while (args.length && args[args.length - 1] === undefined) args.pop()
	return args.map(arg => arg ?? "void 0").join(", ")
}

const writeDirectProp = (
	js: DirectCompiler,
	prop: Prop.Node,
	recordable: boolean,
	deletes: boolean
): string => {
	const key = prop.key as string
	const keyLit = JSON.stringify(key)
	const read = `d${writeAccess(key)}`
	if (prop.is("optional")) {
		if (recordable && prop.hasDef()) {
			const valRef = readDirectHot(js, prop.value)
			const undefArg = prop.defaultsUndefined ? "1" : undefined
			if (isLiteralDefault(prop))
				return `runtime.dDef(${formatInlineArgs("d", keyLit, valRef, writeLiteral(js, prop.default), undefined, undefArg)})`

			return `runtime.dDefF(${formatInlineArgs("d", keyLit, valRef, writeDefaultWrite(js, prop), undefined, undefArg)})`
		}
		if (!deletes) {
			const narrow =
				!(recordable && prop.value.tfs) && inlineNarrowOf(prop.value)
			if (narrow) return writeInlineOptNarrowCall(js, keyLit, narrow)
			const arr = inlineArrayOf(prop.value, recordable)
			if (arr) {
				reachRootsOf(js, arr.element)
				const elRef = readDirectHot(js, arr.element)
				return `runtime.dOptA(${formatInlineArgs("d", keyLit, elRef, ...arr.rules)})`
			}
		}
		// inline where a delete's transform writes the object anew: the probe
		// reads the key as optional from !("k" in d), and the check is the
		// value's own call, which TurboFan inlines where dOpt's call it reads
		// at every key stays megamorphic (parse defaults 27ns, 9ns inlined)
		if (deletes && read.startsWith("d.") && failsUndefined(prop.value))
			return `(!(${keyLit} in d) || ${readDirectHot(js, prop.value)}(${read}))`
		return `runtime.dOpt(d, ${keyLit}, ${readDirectHot(js, prop.value)})`
	}
	const missing = missingOf(prop)!
	const missArgs = [
		JSON.stringify(missing.description),
		missing.message !== undefined ? JSON.stringify(missing.message) : undefined,
		missing.message !== undefined && missing.c !== 1 ?
			"runtime.codedIssue"
		:	undefined
	]
	if (!failsUndefined(prop.value) || !read.startsWith("d.")) {
		const isDomainUnion =
			isDirect(prop.value) &&
			prop.value.is("union") &&
			!!domainCasesOf(prop.value) &&
			directMissDescOf(prop.value) === missing.description
		if (isDomainUnion) missArgs[0] = readDirectHot(js, prop.value)
		while (missArgs.length && missArgs[missArgs.length - 1] === undefined)
			missArgs.pop()
		return `runtime.dHas(d, ${keyLit}, ${readDirectHot(js, prop.value)}, ${missArgs.join(", ")})`
	}
	const heldDesc = directMissDescOf(prop.value)
	const said = isDirect(prop.value) ? saidByNode.get(prop.value) : undefined
	const narrow =
		!(recordable && prop.value.tfs) ? inlineNarrowOf(prop.value) : undefined
	const matchesMiss =
		missing.message === undefined ?
			!said && heldDesc === missing.description
		:	missing.c === 1 &&
			heldDesc === missing.description &&
			!!said &&
			said.message === missing.message
	if (matchesMiss) {
		if (narrow) return writeInlineNarrowCall(js, read, narrow)
		if (!said && !deletes) {
			const arr = inlineArrayOf(prop.value, recordable)
			if (
				arr &&
				(!js.cachesUnboundedArrays ||
					arr.rules.some(r => r !== undefined) ||
					arr.element.tfs)
			) {
				reachRootsOf(js, arr.element)
				const elRef = readDirectHot(js, arr.element)
				return arr.rules.some(r => r !== undefined) ?
						`runtime.dArB(${formatInlineArgs(read, elRef, ...arr.rules)})`
					:	`runtime.dAr(${read}, ${elRef})`
			}
		}
		return `${readDirectHot(js, prop.value)}(${read})`
	}
	const reqArgs = [read, readDirectHot(js, prop.value), ...missArgs]
	while (reqArgs.length && reqArgs[reqArgs.length - 1] === undefined)
		reqArgs.pop()
	return `runtime.dReq(${reqArgs.join(", ")})`
}

const writeDirectHolds = (prop: Prop.Node): string =>
	prop.is("optional") && prop.defaultsUndefined ?
		`d${writeAccess(prop.key as string)} !== void 0`
	:	`${JSON.stringify(prop.key)} in d`

const writeDirectHeld = (
	js: DirectCompiler,
	prop: Prop.Node,
	failing: boolean
): string => {
	const read = `d${writeAccess(prop.key as string)}`
	if (!prop.value.tfs) return read
	const ref = readDirectHot(js, prop.value)
	return failing ?
			`v.transformed(${ref}.t, ${read}, ${JSON.stringify(prop.key)})`
		:	`${ref}.t(${read})`
}

const writeFusedCheck = (
	js: DirectCompiler,
	node: BaseRoot,
	v: string
): string => {
	const ref = readDirectHot(js, node)
	return (
		ref === "runtime.dS" ? `typeof ${v} !== "string"`
		: ref === "runtime.dN" ? `!Number.isFinite(${v})`
		: ref === "runtime.dB" ? `(${v} !== true && ${v} !== false)`
		: `!${ref}(${v})`
	)
}

const isDirectChildStripArr = (node: BaseRoot): boolean =>
	node.is("intersection") &&
	isArrayShape(node) &&
	node.structure!.handlesUndeclared === "delete" &&
	!node.structure!.props.length &&
	!node.structure!.index &&
	!node.structure!.sequence!.prefix &&
	!node.structure!.sequence!.optionals &&
	!node.structure!.sequence!.defaultables &&
	!node.structure!.sequence!.variadic!.tfs &&
	failsUndefined(node.structure!.sequence!.variadic!)

const writeFusedPropRead = (
	js: DirectCompiler,
	val: BaseRoot,
	read: string,
	target: string,
	declareConst: boolean,
	fusedChildOf: (value: BaseRoot) => string
): string => {
	const prefix = declareConst ? "const " : ""
	if (isNumericParseMorph(val))
		return `${prefix}${target} = runtime.tryParseNumericOrUndef(${read}); if (${target} === void 0) return runtime.dDis;`
	if (val.tfs) {
		if (isDirectChildStripArr(val)) {
			const ref = readDirectHot(js, val)
			const tmp = `_${target.replace(/\W/g, "")}`
			return `const ${tmp} = ${read}; if (!Array.isArray(${tmp}) || (${tmp}.length, Object.getPrototypeOf(${tmp}) !== Array.prototype) || !${ref}(${tmp})) return runtime.dDis; ${prefix}${target} = Array.prototype.slice.call(${tmp});`
		}
		return `${prefix}${target} = ${fusedChildOf(val)}(${read}); if (${target} === runtime.dDis) return runtime.dDis;`
	}
	return `${prefix}${target} = ${read}; if (${writeFusedCheck(js, val, target)}) return runtime.dDis;`
}

const writeDirectDelFused = (
	js: DirectCompiler,
	structure: StructureNode
): string => {
	const props = structure.inOrder
	const p0 = props[0]
	const hoist0 =
		!!p0 && !p0.is("optional") && writeAccess(p0.key as string).startsWith(".")
	const stmts: string[] = [
		"switch (d) { case null: case undefined: return runtime.dDis; }",
		hoist0 ?
			`const _r0 = d${writeAccess(p0.key as string)}; if (Object.getPrototypeOf(d) !== Object.prototype) return runtime.dDis;`
		:	"if (Object.getPrototypeOf(d) !== Object.prototype) return runtime.dDis;"
	]
	const literal: string[] = []
	const writes: string[] = []
	let lastNonOptIdx = -1
	for (let i = 0; i < props.length; i++) {
		const prop = props[i]
		if (!prop.is("optional") || prop.hasDef()) lastNonOptIdx = i
	}
	let optSplitIdx = -1
	let optBeforeLast = 0
	for (let i = 0; i < lastNonOptIdx; i++) {
		const prop = props[i]
		if (prop.is("optional") && !prop.hasDef()) {
			optBeforeLast++
			if (optSplitIdx === -1) optSplitIdx = i
		}
	}
	const childFns = new Map<string, string>()
	const fusedChildOf = (value: BaseRoot): string => {
		const ref = readDirectHot(js, value)
		let name = childFns.get(ref)
		if (!name) childFns.set(ref, (name = `_f${childFns.size}`))
		return name
	}
	const wrapChildFns = (fn: string): string =>
		childFns.size ?
			`((${[...childFns.values()].join(", ")}) => ${fn})(${[...childFns.keys()].map(r => `${r}.f`).join(", ")})`
		:	fn
	const canSplitSingleOpt =
		optBeforeLast === 1 &&
		props.every(p => writeAccess(p.key as string) === `.${p.key as string}`)
	if (canSplitSingleOpt) {
		const preLit: string[] = []
		const postLit: string[] = []
		const tailWrites: string[] = []
		let optProp!: Prop.Node
		let optIdx = -1
		for (let i = 0; i < props.length; i++) {
			const prop = props[i]
			const key = prop.key as string
			const v = `v${i}`
			const read = i === 0 && hoist0 ? "_r0" : `d.${key}`
			if (i === optSplitIdx) {
				optProp = prop
				optIdx = i
				continue
			}
			if (i > lastNonOptIdx) {
				const holds = writeDirectHolds(prop)
				if (isDirectChildStripArr(prop.value)) {
					tailWrites.push(
						`if (${holds}) { ${writeFusedPropRead(js, prop.value, read, `r.${key}`, false, fusedChildOf)} }`
					)
				} else {
					tailWrites.push(
						`if (${holds}) { ${writeFusedPropRead(js, prop.value, read, v, true, fusedChildOf)} r.${key} = ${v}; }`
					)
				}
				continue
			}
			if (!prop.is("optional")) {
				if (!failsUndefined(prop.value))
					stmts.push(`if (!(${JSON.stringify(key)} in d)) return runtime.dDis;`)
				stmts.push(
					writeFusedPropRead(js, prop.value, read, v, true, fusedChildOf)
				)
			} else {
				const holds = writeDirectHolds(prop)
				const defLit = writeLiteral(js, prop.default)
				stmts.push(`let ${v} = ${defLit};`)
				stmts.push(
					`if (${holds}) { ${writeFusedPropRead(js, prop.value, read, v, false, fusedChildOf)} }`
				)
			}
			if (i < optSplitIdx) preLit.push(`${key}: ${v}`)
			else postLit.push(`${key}: ${v}`)
		}
		const optKey = optProp.key as string
		const optHolds = writeDirectHolds(optProp)
		const optV = `v${optIdx}`
		const optCheck = writeFusedPropRead(
			js,
			optProp.value,
			`d.${optKey}`,
			optV,
			true,
			fusedChildOf
		)
		const withOpt = [...preLit, `${optKey}: ${optV}`, ...postLit].join(", ")
		const withoutOpt = [...preLit, ...postLit].join(", ")
		const finish =
			tailWrites.length ?
				`let r; if (${optHolds}) { ${optCheck} r = { ${withOpt} }; } else { r = { ${withoutOpt} }; } ${tailWrites.join(" ")} return r;`
			:	`if (${optHolds}) { ${optCheck} return { ${withOpt} }; } return { ${withoutOpt} };`
		return wrapChildFns(`d => { ${stmts.join(" ")} ${finish} }`)
	}
	let hasOptNoDef = false
	for (let i = 0; i < props.length; i++) {
		const prop = props[i]
		const key = prop.key as string
		const access = writeAccess(key)
		const dot = access === `.${key}`
		const v = `v${i}`
		const read = i === 0 && hoist0 ? "_r0" : `d${access}`
		if (!prop.is("optional")) {
			if (!failsUndefined(prop.value))
				stmts.push(`if (!(${JSON.stringify(key)} in d)) return runtime.dDis;`)
			stmts.push(
				writeFusedPropRead(js, prop.value, read, v, true, fusedChildOf)
			)
			if (!hasOptNoDef && !writes.length && dot) literal.push(`${key}: ${v}`)
			else writes.push(`r${access} = ${v};`)
		} else if (prop.hasDef()) {
			const holds = writeDirectHolds(prop)
			const defLit = writeLiteral(js, prop.default)
			stmts.push(`let ${v} = ${defLit};`)
			stmts.push(
				`if (${holds}) { ${writeFusedPropRead(js, prop.value, read, v, false, fusedChildOf)} }`
			)
			if (!hasOptNoDef && !writes.length && dot) literal.push(`${key}: ${v}`)
			else writes.push(`r${access} = ${v};`)
		} else {
			hasOptNoDef = true
			const holds = writeDirectHolds(prop)
			if (isDirectChildStripArr(prop.value)) {
				writes.push(
					`if (${holds}) { ${writeFusedPropRead(js, prop.value, read, `r${access}`, false, fusedChildOf)} }`
				)
			} else {
				writes.push(
					`if (${holds}) { ${writeFusedPropRead(js, prop.value, read, v, true, fusedChildOf)} r${access} = ${v}; }`
				)
			}
		}
	}
	return wrapChildFns(
		!writes.length ?
			`d => { ${stmts.join(" ")} return { ${literal.join(", ")} }; }`
		:	`d => { ${stmts.join(" ")} const r = { ${literal.join(", ")} }; ${writes.join(" ")} return r; }`
	)
}

const writeDirectDelFn = (
	js: DirectCompiler,
	structure: StructureNode,
	failing: boolean,
	nonPlain?: string
): string => {
	const literal: string[] = []
	const writes: string[] = []
	const defaults: string[] = []
	for (const prop of structure.inOrder) {
		const key = prop.key as string
		const access = writeAccess(key)
		const held = writeDirectHeld(js, prop, failing)
		if (!prop.is("optional")) {
			if (writes.length || access !== `.${key}`)
				writes.push(`r${access} = ${held};`)
			else literal.push(`${key}: ${held}`)
			continue
		}
		const holds = writeDirectHolds(prop)
		if (!prop.hasDef()) writes.push(`if (${holds}) r${access} = ${held};`)
		else if (isLiteralDefault(prop)) {
			const defExpr = `${holds} ? ${held} : ${writeLiteral(js, prop.default)}`
			if (!writes.length && access === `.${key}`)
				literal.push(`${key}: ${defExpr}`)
			else writes.push(`r${access} = ${defExpr};`)
		} else {
			writes.push(`r${access} = ${holds} ? ${held} : void 0;`)
			defaults.push(
				`if (!(${holds})) v.defaulted(${writeDefaultWrite(js, prop)}, r);`
			)
		}
	}
	const touchProp = structure.inOrder.find(
		prop => !prop.is("optional") && !prop.value.tfs
	)
	const touch =
		touchProp ? `d${writeAccess(touchProp.key as string)}` : undefined
	if (!writes.length && !defaults.length) {
		return (
			failing ? `(d, v) => ({ ${literal.join(", ")} })`
			: nonPlain ?
				`d => ${touch ? `(${touch}, Object.getPrototypeOf(d) === Object.prototype)` : "Object.getPrototypeOf(d) === Object.prototype"} ? { ${literal.join(", ")} } : ${nonPlain}`
			:	`d => ({ ${literal.join(", ")} })`
		)
	}
	const sig = failing ? "(d, v)" : "d"
	const guard =
		nonPlain ?
			`${touch ? `${touch}; ` : ""}if (Object.getPrototypeOf(d) !== Object.prototype) return ${nonPlain}; `
		:	""
	return `${sig} => { ${guard}const r = { ${literal.join(", ")} }; ${writes.join(" ")} ${defaults.length ? `if (!v.failed()) { ${defaults.join(" ")} }` : ""} return r; }`
}

const writeDefaultWrite = (js: DirectCompiler, prop: Optional.Node): string => {
	const defMorph = prop.defMorph!
	return defMorph.length === 2 ?
			`(d, c) => ${js.ref(defMorph)}(d, c)`
		:	`d => ${js.ref(defMorph)}(d)`
}

// unified spec bitmask for dDel/dDelFail non-plain fallback:
// [key, flags, child_or_0, defVal_or_writeFn]
const writeNonPlainSpec = (
	js: DirectCompiler,
	structure: StructureNode
): [spec: string, held: string[], writes: string[]] => {
	const entries: string[] = []
	const held: string[] = []
	const writes: string[] = []
	for (const prop of structure.inOrder) {
		const k = JSON.stringify(prop.key)
		const hasTf = !!prop.value.tfs
		const isOpt = prop.is("optional")
		const hasDef = isOpt && prop.hasDef()
		if (!hasTf && !hasDef) continue
		const ref = hasTf ? readDirectHot(js, prop.value) : "0"
		if (hasTf) held.push(ref)
		let flags = (hasTf ? 1 : 0) | (isOpt && prop.defaultsUndefined ? 2 : 0)
		let defExpr: string | undefined
		if (hasDef) {
			if (isLiteralDefault(prop)) {
				flags |= 4
				defExpr = writeLiteral(js, prop.default)
			} else {
				flags |= 8
				defExpr = writeDefaultWrite(js, prop)
				writes.push(defExpr)
			}
		}
		entries.push(
			defExpr !== undefined ?
				`[${k}, ${flags}, ${ref}, ${defExpr}]`
			:	`[${k}, ${flags}, ${ref}]`
		)
	}
	return [`[${entries.join(", ")}]`, held, writes]
}

// a discriminated case's prop checks alone, which dObjK calls only on an
// object, so the case needn't check it is one again. Its own function also
// keeps its checks' feedback apart from other reads of its node, e.g. where
// it is a union's branch too (parse discriminated 4.2 -> 2.8ns). A direct union
// can hold a branch that is not direct, e.g. one with a required key labeled or
// described so props must report it missing, which readDirectInit compiles
const leanCaseOf = (
	js: DirectCompiler,
	branch: BaseRoot
): string | undefined => {
	if (
		!branch.is("intersection") ||
		!isDirect(branch) ||
		branch.tfs ||
		saidByNode.has(branch) ||
		(branch.inner.domain && branch.inner.domain.domain !== "object") ||
		Object.keys(branch.inner).some(k => k !== "domain" && k !== "structure")
	)
		return
	const { structure } = branch
	if (
		!structure ||
		structure.index ||
		structure.sequence ||
		structure.handlesUndeclared
	)
		return
	const checks = structure.inOrder.map(prop =>
		writeDirectProp(js, prop, false, false)
	)
	return checks.length ? `d => ${checks.join(" && ")}` : "1"
}

const writeIsDeclared = (keys: readonly string[]): string =>
	keys.length ?
		`k => { switch (k) { ${keys.map(k => `case ${JSON.stringify(k)}:`).join(" ")} return 1 } }`
	:	"() => 0"

const writeDirectStructure = (
	js: DirectCompiler,
	structure: StructureNode
): string => {
	if (structure.sequence) {
		const element = structure.sequence.variadic!
		const elRef = readDirectHot(js, element)
		const deletes = structure.handlesUndeclared === "delete"
		if (!element.tfs && !deletes) return writeCall("dEls", elRef)
		if (!directTransformFlags(element) && !deletes)
			return writeCall("dElsT", elRef)
		return writeCall("dElsF", elRef, deletes ? "1" : undefined)
	}
	const deletes = structure.handlesUndeclared === "delete"
	const recordable = !structure.index && structure.tfs && !deletes
	const keys = structure.inOrder.map(prop => prop.key as string)
	const propChecks = structure.inOrder.map(prop =>
		writeDirectProp(js, prop, recordable, deletes)
	)
	if (structure.index) {
		const [{ signature, value }] = structure.index
		if (
			structure.index.length === 1 &&
			!propChecks.length &&
			!structure.handlesUndeclared &&
			signature.is("domain") &&
			signature.domain === "string"
		)
			return writeCall("dRec", readDirectInit(js, value))
		const body =
			propChecks.length ? `d => ${propChecks.join(" && ")}` : undefined
		return writeCall(
			"dIdx",
			`[${structure.index.map(({ signature, value }) => `[${readDirectInit(js, signature)}, ${readDirectInit(js, value)}]`).join(", ")}]`,
			body,
			keys.length && structure.handlesUndeclared ?
				writeIsDeclared(keys)
			:	undefined,
			structure.handlesUndeclared ?
				JSON.stringify(removedSiteOf(structure)!.description)
			:	undefined
		)
	}
	const removed =
		structure.handlesUndeclared && !deletes ?
			removedSiteOf(structure)!
		:	undefined
	const closedArg =
		removed && removed.description !== "removed" ?
			JSON.stringify(removed.description)
		:	undefined
	// hoist the first required dot-accessible property read before `instanceof Object`
	// so V8 folds `instanceof Object` with CheckMaps(d) while still reading the key once
	let hoistKey: string | undefined
	let checks = propChecks
	if (propChecks.length) {
		const first = structure.inOrder[0]
		if (
			first.is("required") &&
			typeof first.key === "string" &&
			isDotAccessible(first.key) &&
			!propChecks[0].includes(" in d") &&
			!propChecks[0].startsWith("runtime.dReq(")
		) {
			const dot = `d.${first.key}`
			const idx = propChecks[0].indexOf(dot)
			if (
				idx !== -1 &&
				propChecks[0].lastIndexOf(dot) === idx &&
				(idx === 0 || !/[\w$.]/.test(propChecks[0][idx - 1])) &&
				!/[\w$]/.test(propChecks[0][idx + dot.length] ?? "")
			) {
				hoistKey = first.key
				checks = [
					propChecks[0].slice(0, idx) +
						"_$r" +
						propChecks[0].slice(idx + dot.length),
					...propChecks.slice(1)
				]
			}
		}
	}
	const raw =
		removed ?
			keys.length ?
				hoistKey ?
					`function _$d(d) { let _$r; if (d == null || (_$r = d.${hoistKey}, !(d instanceof Object || Object(d) === d))) return runtime.dF(d, _$d); if (!(${checks.join(" && ")})) return false; for (const k in d) { switch (k) { ${keys.map(k => `case ${JSON.stringify(k)}:`).join(" ")} continue } if (Object.prototype.hasOwnProperty.call(d, k)) return false } return true }`
				:	`function _$d(d) { if (runtime.dNO(d)) return runtime.dF(d, _$d); if (!(${propChecks.join(" && ")})) return false; for (const k in d) { switch (k) { ${keys.map(k => `case ${JSON.stringify(k)}:`).join(" ")} continue } if (Object.prototype.hasOwnProperty.call(d, k)) return false } return true }`
			:	`function _$d(d) { if (runtime.dNO(d)) return runtime.dF(d, _$d); for (const k in d) if (runtime.hasOwn(d, k)) return false; return true }`
		: propChecks.length ?
			hoistKey ?
				`function _$d(d) { let _$r; return d != null && (_$r = d.${hoistKey}, d instanceof Object || Object(d) === d) ? ${checks.join(" && ")} : runtime.dF(d, _$d) }`
			:	`function _$d(d) { return runtime.dNO(d) ? runtime.dF(d, _$d) : ${propChecks.join(" && ")} }`
		:	undefined
	if (!structure.tfs && !deletes) {
		return removed ?
				writeCall("dClosed", raw!, closedArg)
			:	(raw ?? "runtime.dO")
	}

	const check =
		removed ?
			writeCall("dClosed", raw!, closedArg)
		:	(raw ??
			"function _$d(d) { return runtime.dNO(d) ? runtime.dF(d, _$d) : true }")
	const flags = directTransformFlags(structure)
	const failing = flags !== 0
	if (recordable) {
		if (!failing) return writeCall("dT", check)
		return writeCall("dTF", check, `${flags}`)
	}
	const keysList = `[${keys.map(k => JSON.stringify(k)).join(", ")}]`
	const [spec, held, writes] = writeNonPlainSpec(js, structure)
	if (failing) {
		const writeFn = writeDirectDelFn(js, structure, true)
		return writeCall(
			"dDelFail",
			check,
			writeFn,
			keysList,
			spec,
			`[${held.join(", ")}]`,
			writes.length ? `[${writes.join(", ")}]` : undefined
		)
	}
	if (canFuseDelStructure(structure)) {
		return writeCall(
			"dDel",
			check,
			writeDirectDelFused(js, structure),
			keysList,
			spec
		)
	}
	const writeFn = writeDirectDelFn(
		js,
		structure,
		false,
		`runtime.dDelNP(d, ${keysList}, ${spec})`
	)
	return writeCall("dDel", check, writeFn)
}

const writeDirectPredicate = (
	js: DirectCompiler,
	node: nodeOfKind<"predicate">
): string => {
	const fn = js.ref(node.predicate)
	const site = predicateSiteOf(node)!
	const check =
		isKeyword(node.predicate) ?
			writeCall("dCheck", '"predicate"', JSON.stringify(site.description), fn)
		:	writeCall(
				testsOrRejects.has(node.predicate) ? "dPredDyn"
				: returnsReports.has(node.predicate) ? "dPredCtx"
				: raisesNothing(node.predicate) ? "dPredBy"
				: "dPredInCtx",
				`() => ${fn}`,
				isNamedByItsFunction(node) ? undefined : (
					JSON.stringify(site.description)
				)
			)
	return site.message === undefined ?
			check
		:	writeCall("dSay", check, JSON.stringify(site.message))
}

const writeDirectMorph = (js: DirectCompiler, node: MorphNode): string => {
	const steps = node.travMorphs.slice(node.head ? 1 : 0)
	if (isPureKeywordMorph(node)) {
		return writeCall(
			"dMorph",
			node.head ? readDirectInit(js, node.head) : "0",
			js.ref(steps[0]),
			isNumericParseMorph(node) ? "runtime.dNumParse" : undefined
		)
	}
	return writeCall(
		"dMorph",
		node.head ? readDirectInit(js, node.head) : "0",
		`[${steps
			.map(step => {
				if (!hasArkKind(step, "root")) {
					return isKeyword(step) ?
							js.ref(step)
						:	`data => ${js.ref(step)}(data)`
				}
				js.link.byId[step.id] ??= step
				return isDirect(step) ?
						writeCall(
							"dPiped",
							readDirectInit(js, step),
							step.reportsPred ? "1" : undefined
						)
					:	writeCall(
							"piped",
							js.rawRefToId(step.id, {
								kind: step.allowsCtx ? "Apply" : "Allows"
							}),
							step.reportsPred ? "1" : undefined
						)
			})
			.join(", ")}]`
	)
}

const writeDirectShape = (
	js: DirectCompiler,
	node: IntersectionNode
): string | undefined => {
	if (!node.basis) return
	const stringPred = singleStringPredOf(node)
	if (stringPred) {
		const basisSite = checkOf(node.basis)!
		const predSite = predicateSiteOf(stringPred)!
		const basisArg =
			basisSite.description === "a string" ? undefined
			: basisSite.description === predSite.description ? "1"
			: JSON.stringify(basisSite.description)
		const missArg =
			node.brief === "a string" ? undefined
			: node.brief === predSite.description ? "1"
			: JSON.stringify(node.brief)
		return writeCall(
			"dSPt",
			js.ref(stringPred.predicate),
			JSON.stringify(predSite.description),
			basisArg ?? "void 0",
			missArg ?? "void 0",
			"1"
		)
	}
	const stringPatPred = stringPatternPredOf(node)
	if (stringPatPred) {
		const [pat, pred] = stringPatPred
		const instance = js.ref(js.shortest ? pat.smallTested : pat.instance)
		if (pat.jsCond!(js, "data") === `${instance}.test(data)`) {
			const patSite = checkOf(pat)!
			const predSite = predicateSiteOf(pred)!
			const missArg =
				node.brief === "a string" ? undefined : JSON.stringify(node.brief)
			return writeCall(
				"dSPtP",
				instance,
				JSON.stringify(patSite.description),
				js.ref(pred.predicate),
				JSON.stringify(predSite.description),
				missArg
			)
		}
	}
	if (node.inner.predicate) return
	const strRange = stringRangePatternOf(node)
	if (strRange) {
		const [rules, pat] = strRange
		if (!pat) return writeCall("dSR", ...writeRules(rules))
		if (node.brief === "a string") {
			const patSite = checkOf(pat)!
			const re = js.shortest ? pat.smallTested : pat.instance
			const instance = js.ref(re)
			if (pat.jsCond!(js, "data") === `${instance}.test(data)`) {
				const defDesc = `matched by ${re.source}`
				return writeCall(
					"dSR",
					rules[0] !== undefined ? `${rules[0]}` : "void 0",
					rules[1] !== undefined ? `${rules[1]}` : "void 0",
					instance,
					patSite.description === defDesc ?
						undefined
					:	JSON.stringify(patSite.description)
				)
			}
		}
	}
	const numRange = numericRangeOf(node)
	if (numRange) {
		const { least, most, flags } = numRange
		const missDesc =
			node.brief === "a number" ? undefined : JSON.stringify(node.brief)
		return writeCall(
			flags & 6 ? "dNRX" : "dNR",
			least !== undefined ? `${least}` : undefined,
			most !== undefined ? `${most}` : undefined,
			flags || missDesc ? `${flags}` : undefined,
			missDesc
		)
	}
	const pat = singlePatternOf(node)
	if (pat) {
		const basisSite = checkOf(node.basis)!
		const patSite = checkOf(pat)!
		const basisArg =
			basisSite.description === "a string" ? undefined
			: basisSite.description === patSite.description ? "1"
			: JSON.stringify(basisSite.description)
		const missArg =
			node.brief === "a string" ? undefined
			: node.brief === patSite.description ? "1"
			: JSON.stringify(node.brief)
		if (js.shortest && pat.shortestTest) {
			return writeCall(
				"dSPt",
				js.ref(pat.shortestTest),
				JSON.stringify(patSite.description),
				basisArg ?? (missArg ? "void 0" : undefined),
				missArg
			)
		}
		const re = js.shortest ? pat.smallTested : pat.instance
		const instance = js.ref(re)
		if (
			pat.isRepeated ||
			pat.jsCond!(js, "data") === `${instance}.test(data)`
		) {
			const defDesc = `matched by ${re.source}`
			return writeCall(
				pat.isRepeated ? "dRep" : "dSPt",
				instance,
				patSite.description === defDesc ?
					basisArg || missArg ?
						"void 0"
					:	undefined
				:	JSON.stringify(patSite.description),
				basisArg ?? (missArg ? "void 0" : undefined),
				missArg
			)
		}
	}
	if (isArrayShape(node)) {
		const element = node.structure!.sequence!.variadic!
		const rules = rulesOf(
			node.preStruct,
			["maxLength", "minLength"],
			arrayLengthDescriptionOf
		)!
		const elRef = readDirectHot(js, element)
		const deletes = node.structure!.handlesUndeclared === "delete"
		if (rules[0] === undefined && rules[1] === undefined) {
			if (js.cachesUnboundedArrays && !element.tfs && !deletes)
				return writeCall("dArrU", elRef)
			const loop = `function _$d(d) { if (!Array.isArray(d)) return runtime.dF(d, _$d); for (let i = 0, len = d.length; i < len; i++) if (!${elRef}(d[i])) return runtime.dAt(d, i, ${elRef}); return true }`
			if (!element.tfs && !deletes) return writeCall("dArrL", loop, elRef)
			const fusedArr =
				element.tfs && hasDirectFused(element) ?
					`(ef => d => { if (!Array.isArray(d)) return runtime.dDis; const len = d.length; if (!len) return ${deletes ? "runtime.holdsOnlyIndices(d) ? d : runtime.dDis" : "d"}; const out = ${deletes && failsUndefined(element) ? "new Array(len)" : "Array.prototype.slice.call(d)"}; for (let i = 0; i < len; i++) { const v = ef(d[i]); if (v === runtime.dDis) return runtime.dDis; out[i] = v; } return out; })(${elRef}.f)`
				:	undefined
			if (!directTransformFlags(element) && !deletes)
				return writeCall("dArrLT", loop, elRef, fusedArr)
			return writeCall(
				"dArrLF",
				loop,
				elRef,
				deletes ? "1"
				: fusedArr ? "void 0"
				: undefined,
				fusedArr
			)
		}
		if (!element.tfs && !deletes)
			return writeCall("dArr", elRef, ...writeRules(rules))
		if (!directTransformFlags(element) && !deletes)
			return writeCall("dArrT", elRef, ...writeRules(rules))
		return writeCall(
			"dArrF",
			elRef,
			...writeRules(rules),
			deletes ? "1" : undefined
		)
	}
}

const writeDirectIntersection = (
	js: DirectCompiler,
	node: IntersectionNode
): string => {
	const shape = writeDirectShape(js, node)
	if (shape) return shape
	const narrow = inlineNarrowOf(node)
	if (narrow) return writeNarrowFactory(js, narrow)
	const predicates = node.inner.predicate?.map(pred =>
		writeDirectPredicate(js, pred)
	)
	const refinements = node.preStruct.map(child => writeDirectCheck(js, child))
	const structure = node.structure && writeDirectStructure(js, node.structure)
	if (
		structure &&
		!refinements.length &&
		!predicates?.length &&
		(!node.basis ||
			((node.structure!.props.length ||
				node.structure!.index ||
				!node.structure!.sequence) &&
				isObjectCheck(node.basis)))
	)
		return structure
	const basis = node.basis ? writeDirectCheck(js, node.basis) : "0"
	const missDesc =
		node.basis && node.brief !== checkOf(node.basis)!.description ?
			JSON.stringify(node.brief)
		:	undefined
	return writeCall(
		"dInt",
		basis,
		`[${refinements.join(", ")}]`,
		structure ?? (predicates?.length || missDesc ? "0" : undefined),
		predicates?.length ? `[${predicates.join(", ")}]` : undefined,
		missDesc
	)
}

const writeDirectUnion = (js: DirectCompiler, node: UnionNode): string => {
	const fails =
		node.tfs && directTransformFlags(node) !== 0 ? "runtime.dFailBr" : undefined
	const units = unitListOf(node)
	if (units) {
		if (
			units.site.code === "discriminant" &&
			units.site.description === "boolean" &&
			units.values.length === 2 &&
			units.values.every(value => typeof value === "boolean")
		)
			return "runtime.dB"
		return writeCall(
			"dUs",
			`[${units.values.map(value => writeLiteral(js, value)).join(", ")}]`,
			units.site.code === "discriminant" ? undefined : '"union"',
			unlessDerived(runtime.describeValues(units.values), units.site)
		)
	}
	const domains = domainCasesOf(node)
	if (domains) {
		const isArrayDirectBranch = (branch: BaseRoot | true): boolean => {
			if (branch === true || !isDirect(branch)) return false
			const plain = saidByNode.get(branch)?.plain ?? branch
			return (
				isPlainArrayBasis(plain) ||
				(plain.is("intersection") &&
					!!plain.basis &&
					isPlainArrayBasis(plain.basis))
			)
		}
		const entries = Object.entries(domains)
		const cases = entries.map(([domain, branch]): [string, string] => [
			domain,
			(
				branch === true ||
				(branch.is("unit") && (domain === "null" || domain === "undefined"))
			) ?
				"1"
			:	readDirectInit(js, branch)
		])
		const { description } = discriminantSiteOf(node)!
		const [domain, checker] = cases.find(([k]) => k !== "null")!
		if (
			!fails &&
			domain !== "symbol" &&
			cases.length === 2 &&
			cases.some(([k, branch]) => k === "null" && branch === "1")
		) {
			const otherBranch = entries.find(([k]) => k !== "null")![1]
			const defaultDesc =
				isArrayDirectBranch(otherBranch) ? "an array or null" : (
					runtime.nullableDescriptionOf(domain)
				)
			const simplified =
				(
					checker === "runtime.dS" ||
					checker === "runtime.dB" ||
					checker === "runtime.dO"
				) ?
					"1"
				:	checker
			const domainArg =
				domain === "string" && description === defaultDesc ?
					undefined
				:	JSON.stringify(domain)
			return writeCall(
				"dNu",
				simplified,
				domainArg,
				description === defaultDesc ? undefined : JSON.stringify(description)
			)
		}
		const derivedParts = entries.map(([d, branch]) =>
			isArrayDirectBranch(branch) ? "an array"
			: d === "undefined" || d === "null" ? d
			: `${d === "object" ? "an" : "a"} ${d}`
		)
		const derivedDesc =
			derivedParts.length > 1 ?
				`${derivedParts.slice(0, -1).join(", ")} or ${derivedParts[derivedParts.length - 1]}`
			:	(derivedParts[0] ?? "")
		return writeCall(
			"dDom",
			writeObject(cases.map(([domain, branch]) => `${domain}: ${branch}`)),
			description === derivedDesc ? undefined : JSON.stringify(description),
			fails
		)
	}
	const discriminated = discriminatedOf(node)
	if (discriminated) {
		const { key, otherwise, site, missed, areBooleans } = discriminated
		const keys = Object.keys(discriminated.cases)
		const missedArg =
			missed.code === "union" && missed.description === "an object" ?
				undefined
			:	JSON.stringify(missed.description)
		const parsedKeys = areBooleans ? keys.map(k => k === "true") : keys
		const descArg = unlessDerived(runtime.describeValues(parsedKeys), site)
		const entries = keys.map(k => {
			const branch = discriminated.cases[k]
			const ref =
				branch === true ? "1" : (
					(!otherwise && leanCaseOf(js, branch)) || readDirectInit(js, branch)
				)
			return `${writeKey(k)}: ${ref}`
		})
		return otherwise ?
				writeCall(
					"dObjKOr",
					readDirectInit(js, otherwise),
					JSON.stringify(key),
					writeObject(entries),
					JSON.stringify(site.description),
					missedArg,
					fails
				)
			:	writeCall(
					"dObjK",
					JSON.stringify(key),
					writeObject(entries),
					descArg,
					missedArg,
					discriminated.isOwn ? "1" : undefined,
					fails,
					areBooleans ? "1" : undefined
				)
	}
	const branches = `[${node.branches.map(branch => readDirectInit(js, branch)).join(", ")}]`
	const issueOf = listsBranches(node) ? listedIssueOf(node) : undefined
	// branches failing alike that transform nothing and say no message of
	// their own, which dAlike reports
	if (
		issueOf === "runtime.alikeIssue" &&
		!fails &&
		!node.tfs &&
		!node.branches.some(branch => saidByNode.has(branch))
	) {
		return writeCall(
			"dAlike",
			branches,
			JSON.stringify(missingValueDescriptionOf(node))
		)
	}
	return writeCall(
		"dUnion",
		branches,
		JSON.stringify(missingValueDescriptionOf(node)),
		issueOf !== undefined ? issueOf : (
			`runtime.ownIssue(runtime.siteOf("union", ${JSON.stringify(unionSiteOf(node)!.description)}))`
		),
		fails
	)
}

/** a node's Direct allows-convention check, if it is direct */
export const writeDirect = (
	js: DirectCompiler,
	node: BaseNode
): string | undefined => {
	if (!isDirect(node)) return
	const said = saidByNode.get(node)
	if (said) {
		reachRootsOf(js, said.plain)
		return writeCall(
			"dSay",
			readDirectInit(js, said.plain),
			JSON.stringify(said.message)
		)
	}
	if (node.is("domain") || node.is("proto")) return writeDirectCheck(js, node)
	if (node.is("unit")) {
		return writeCall(
			"dU",
			writeLiteral(js, node.unit),
			unlessDerived(runtime.describeValues([node.unit]), unitSiteOf(node)!)
		)
	}
	if (node.is("morph")) return writeDirectMorph(js, node)
	if (node.is("intersection")) return writeDirectIntersection(js, node)
	if (node.is("union")) return writeDirectUnion(js, node)
}
