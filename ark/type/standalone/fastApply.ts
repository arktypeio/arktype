import {
	$ark,
	isRefinedPattern,
	type ArkErrorCode,
	type BaseNode,
	type BaseRoot,
	type IntersectionNode,
	type StructureNode,
	type UnionNode
} from "@ark/schema"
import { errorWritersByCode, messageOf } from "@ark/schema/internal"
import {
	discriminantSiteOf,
	failsUndefined,
	isObjectCheck,
	plainContextOf,
	predicateSiteOf,
	removedSiteOf,
	unitSiteOf,
	writeAccess
} from "./combinators.ts"
import {
	isKeyword,
	issueSiteOf,
	missingDescriptionOf,
	raisesNothing,
	type IssueContext
} from "./sites.ts"
import { runtimePathsByValue } from "./values.ts"

export interface FastApply {
	collect: string
	summarize: string
	startIdx: boolean
	locals: string
}

type PathSeg = { kind: "lit"; key: string } | { kind: "idx"; varName: string }

type SummaryPrefix = {
	dynVar: string | undefined
	dynInit?: string | undefined
	dynInitExpr?: string | undefined
	staticTail: string
}

const dynPrefixExpr = (pre: SummaryPrefix): string => pre.dynInit ?? pre.dynVar!

type EmitState = {
	firstIssue: boolean
	varId: number
	leafCount: number
	maxLeaves: number
	maxDepth: number
}

const fastIdentifierMatcher = /^[$_a-z][\w$]*$/i
const fastObjectCondition = (v: string) =>
	`(${v} instanceof Object || Object(${v}) === ${v})`

const hasDefaultErrorConfig = (root: BaseRoot): boolean => {
	for (const cfg of [root.$.cfg, $ark.cfg]) {
		if (!cfg) continue
		if (cfg.locale !== $ark.defaultConfig.locale) return false
		let code: ArkErrorCode
		for (code in errorWritersByCode) {
			for (const k of ["expected", "actual", "message"] as const)
				if (cfg[code][k] !== $ark.defaultConfig[code][k]) return false
		}
	}
	return true
}

const hasNoCustomMeta = (node: BaseNode): boolean => {
	const { meta } = node
	return (
		meta.message === undefined &&
		meta.expected === undefined &&
		meta.actual === undefined &&
		meta.label === undefined
	)
}

const plainNodeSiteOf = (node: BaseNode): IssueContext | undefined =>
	plainContextOf(issueSiteOf(node.failSite))

const fastPrimitiveLit = (v: unknown): string | undefined => {
	if (v === undefined) return "void 0"
	if (v === null || typeof v === "boolean" || typeof v === "string")
		return JSON.stringify(v)
	if (typeof v === "number") {
		if (Number.isNaN(v) || Object.is(v, -0)) return undefined
		return `${v}`
	}
	if (typeof v === "bigint") return `${v}n`
	return undefined
}

const isFastVariadicArray = (node: IntersectionNode): boolean =>
	!!node.basis?.is("proto") &&
	node.basis.proto === Array &&
	!!node.structure?.sequence?.variadic &&
	!node.structure.props.length &&
	!node.structure.index &&
	!node.structure.undeclared &&
	!node.structure.sequence.prefix &&
	!node.structure.sequence.optionals &&
	!node.structure.sequence.defaultables &&
	!node.structure.sequence.postfix &&
	!node.inner.predicate?.length &&
	node.preStruct.every(
		c => c.is("minLength") || c.is("maxLength") || c.is("exactLength")
	)

const onlyMissesUnion = (node: UnionNode): boolean =>
	!!node.discriminant &&
	node.discriminant.path.length === 0 &&
	!node.missLists &&
	!node.hasAlias &&
	Object.values(node.discriminant.cases).every(c => c === true)

const summaryKeySeg = (key: string, hasPrefix: boolean): string =>
	fastIdentifierMatcher.test(key) ?
		hasPrefix ? `.${key}`
		:	key
	:	`[${JSON.stringify(key)}]`

const appendKeyPrefix = (pre: SummaryPrefix, key: string): SummaryPrefix => ({
	dynVar: pre.dynVar,
	dynInit: pre.dynInit,
	dynInitExpr: pre.dynInitExpr,
	staticTail:
		pre.staticTail +
		summaryKeySeg(key, pre.dynVar !== undefined || pre.staticTail.length > 0)
})

const pathLiteral = (path: readonly PathSeg[]): string =>
	`[${path.map(seg => (seg.kind === "lit" ? JSON.stringify(seg.key) : seg.varName)).join(", ")}]`

const emitCollectLeaf = (
	path: readonly PathSeg[],
	dataExpr: string,
	code: ArkErrorCode,
	expected: string | undefined
): string => {
	const msg = messageOf({ code, expected })
	const expExpr = expected === undefined ? "void 0" : JSON.stringify(expected)
	return `{ const _e = { code: ${JSON.stringify(code)}, path: ${pathLiteral(path)}, data: ${dataExpr}, expected: ${expExpr}, message: ${JSON.stringify(msg)} }; if (!list) return _e; list.push(_e) }`
}

const emitSummarizeLeaf = (
	pre: SummaryPrefix,
	code: ArkErrorCode,
	expected: string | undefined,
	firstIssue: boolean
): string => {
	const msg = messageOf({ code, expected })
	if (pre.dynVar === undefined) {
		const line = pre.staticTail ? `${pre.staticTail} ${msg}` : msg
		return firstIssue ?
				`{ return ${JSON.stringify(line)} }`
			:	`{ s = s ? s + ${JSON.stringify("\n" + line)} : ${JSON.stringify(line)} }`
	}
	const tail = `${pre.staticTail} ${msg}`
	if (firstIssue)
		return `{ return ${dynPrefixExpr(pre)} + ${JSON.stringify(tail)} }`
	if (pre.dynInitExpr !== undefined) {
		return `{ if (!${pre.dynVar}) ${pre.dynVar} = ${pre.dynInitExpr}; s = s ? s + ${pre.dynVar} + ${JSON.stringify(tail)} : ${pre.dynVar}.slice(1) + ${JSON.stringify(tail)} }`
	}
	return `{ s = s ? s + ${pre.dynVar} + ${JSON.stringify(tail)} : ${pre.dynVar}.slice(1) + ${JSON.stringify(tail)} }`
}

type DualCode = {
	collect: string
	summarize: string
}

const emitLeafPair = (
	path: readonly PathSeg[],
	pre: SummaryPrefix,
	dataExpr: string,
	code: ArkErrorCode,
	expected: string | undefined,
	firstIssue: boolean
): DualCode => ({
	collect: emitCollectLeaf(path, dataExpr, code, expected),
	summarize: emitSummarizeLeaf(pre, code, expected, firstIssue)
})

// pure inline boolean expression for leaf / simple-object fast-guards (never calls
// expensive predicates or regexes twice when used around an array element)
const cheapAllowsCond = (
	node: BaseRoot,
	v: string,
	allowObjects: boolean,
	firstIssue = false
): string | undefined => {
	if (node.tfs || node.hasAlias || node.allowsCtx) return undefined
	if (node.is("domain")) {
		const d = node.domain
		if (d === "string") return `typeof ${v} === "string"`
		if (d === "number") return `Number.isFinite(${v})`
		if (d === "bigint") return `typeof ${v} === "bigint"`
		if (d === "symbol") return `typeof ${v} === "symbol"`
		if (d === "object") return fastObjectCondition(v)
		return undefined
	}
	if (node.is("proto")) {
		if (node.proto === Array) return `Array.isArray(${v})`
		if (node.proto === Date)
			return `${v} instanceof Date && runtime.isValidDate(${v})`
		return undefined
	}
	if (node.is("unit")) {
		const lit = fastPrimitiveLit(node.unit)
		return lit !== undefined ? `${v} === ${lit}` : undefined
	}
	if (node.is("union")) {
		if (
			node.branches.length === 2 &&
			node.branches.every(b => b.is("unit") && typeof b.unit === "boolean")
		)
			return `typeof ${v} === "boolean"`
		if (onlyMissesUnion(node)) {
			const parts: string[] = []
			for (const b of node.branches) {
				if (!b.is("unit")) return undefined
				const lit = fastPrimitiveLit(b.unit)
				if (lit === undefined) return undefined
				parts.push(`${v} === ${lit}`)
			}
			return `(${parts.join(" || ")})`
		}
		return undefined
	}
	if (node.is("intersection")) {
		if (node.inner.predicate?.length) return undefined
		if (node.structure) {
			if (!allowObjects) return undefined
			const s = node.structure
			if (
				node.preStruct.length ||
				(node.basis && !isObjectCheck(node.basis)) ||
				s.index ||
				s.sequence ||
				s.undeclared ||
				s.protoProps.length ||
				s.props.length > 6
			)
				return undefined
			const parts = [fastObjectCondition(v)]
			for (const prop of firstIssue ? s.allowsProps : s.inOrder) {
				if (typeof prop.key !== "string") return undefined
				const acc = `${v}${writeAccess(prop.key)}`
				const pc = cheapAllowsCond(prop.value, acc, false)
				if (!pc) return undefined
				if (prop.is("optional")) {
					parts.push(
						`((${acc} === void 0 && !(${JSON.stringify(prop.key)} in ${v})) || (${pc}))`
					)
				} else if (failsUndefined(prop.value)) parts.push(`(${pc})`)
				else parts.push(`(${JSON.stringify(prop.key)} in ${v} && (${pc}))`)
			}
			return `(${parts.join(" && ")})`
		}
		const parts: string[] = []
		if (node.basis) {
			const bc =
				(
					node.basis.is("domain") &&
					node.basis.domain === "number" &&
					node.inner.min &&
					node.inner.max
				) ?
					`typeof ${v} === "number"`
				:	cheapAllowsCond(node.basis, v, false)
			if (!bc) return undefined
			parts.push(bc)
		}
		for (const c of node.preStruct) {
			if (c.is("min")) {
				const { rule, exclusive } = c.inner as {
					rule: unknown
					exclusive?: true
				}
				if (typeof rule !== "number") return undefined
				parts.push(`${v} ${exclusive ? ">" : ">="} ${rule}`)
			} else if (c.is("max")) {
				const { rule, exclusive } = c.inner as {
					rule: unknown
					exclusive?: true
				}
				if (typeof rule !== "number") return undefined
				parts.push(`${v} ${exclusive ? "<" : "<="} ${rule}`)
			} else if (c.is("minLength")) {
				const { rule, exclusive } = c.inner as {
					rule: number
					exclusive?: true
				}
				parts.push(`${v}.length ${exclusive ? ">" : ">="} ${rule}`)
			} else if (c.is("maxLength")) {
				const { rule, exclusive } = c.inner as {
					rule: number
					exclusive?: true
				}
				parts.push(`${v}.length ${exclusive ? "<" : "<="} ${rule}`)
			} else if (c.is("exactLength")) {
				const { rule } = c.inner as { rule: number }
				parts.push(`${v}.length === ${rule}`)
			} else if (c.is("divisor")) {
				const { rule } = c.inner as { rule: number }
				parts.push(`${v} % ${rule} === 0`)
			} else return undefined
		}
		return parts.length ? `(${parts.join(" && ")})` : undefined
	}
	return undefined
}

const preStructCond = (c: BaseNode, v: string): string | undefined => {
	if (c.is("min")) {
		const { rule, exclusive } = c.inner as { rule: unknown; exclusive?: true }
		if (typeof rule !== "number") return undefined
		return `${v} ${exclusive ? ">" : ">="} ${rule}`
	}
	if (c.is("max")) {
		const { rule, exclusive } = c.inner as { rule: unknown; exclusive?: true }
		if (typeof rule !== "number") return undefined
		return `${v} ${exclusive ? "<" : "<="} ${rule}`
	}
	if (c.is("minLength")) {
		const { rule, exclusive } = c.inner as { rule: number; exclusive?: true }
		return `${v}.length ${exclusive ? ">" : ">="} ${rule}`
	}
	if (c.is("maxLength")) {
		const { rule, exclusive } = c.inner as { rule: number; exclusive?: true }
		return `${v}.length ${exclusive ? "<" : "<="} ${rule}`
	}
	if (c.is("exactLength")) {
		const { rule } = c.inner as { rule: number }
		return `${v}.length === ${rule}`
	}
	if (c.is("divisor")) {
		const { rule } = c.inner as { rule: number }
		return `${v} % ${rule} === 0`
	}
	if (c.is("pattern")) {
		const re = c.instance
		if (re.global || re.sticky) return undefined
		return `${re.toString()}.test(${v})`
	}
	return undefined
}

type MissingGuard = {
	parentVar: string
	keyLit: string
	leaf: DualCode
}

// emits statements that append issues / summary lines when `v` fails `node`
const emitNode = (
	node: BaseRoot,
	v: string,
	path: readonly PathSeg[],
	pre: SummaryPrefix,
	state: EmitState,
	depth: number,
	startVar?: string,
	skipOuterGuard?: boolean,
	allowsElName?: string,
	missingGuard?: MissingGuard
): DualCode | undefined => {
	if (depth > state.maxDepth) return undefined
	if (node.tfs || node.hasAlias || node.allowsCtx || isRefinedPattern(node))
		return undefined
	if (!hasNoCustomMeta(node)) return undefined

	const fi = state.firstIssue

	// domain leaf
	if (node.is("domain")) {
		const cond = cheapAllowsCond(node, v, false)
		const site = plainNodeSiteOf(node)
		if (!cond || !site) return undefined
		if (++state.leafCount > state.maxLeaves) return undefined
		const leaf = emitLeafPair(path, pre, v, site.code, site.description, fi)
		return {
			collect: `if (!(${cond})) ${leaf.collect}`,
			summarize: `if (!(${cond})) ${leaf.summarize}`
		}
	}

	// proto leaf (Date, Array)
	if (node.is("proto")) {
		const cond = cheapAllowsCond(node, v, false)
		const site = plainNodeSiteOf(node)
		if (!cond || !site) return undefined
		if (++state.leafCount > state.maxLeaves) return undefined
		const leaf = emitLeafPair(path, pre, v, site.code, site.description, fi)
		return {
			collect: `if (!(${cond})) ${leaf.collect}`,
			summarize: `if (!(${cond})) ${leaf.summarize}`
		}
	}

	// unit leaf
	if (node.is("unit")) {
		const lit = fastPrimitiveLit(node.unit)
		const site = unitSiteOf(node)
		if (lit === undefined || !site) return undefined
		if (++state.leafCount > state.maxLeaves) return undefined
		const leaf = emitLeafPair(path, pre, v, site.code, site.description, fi)
		return {
			collect: `if (${v} !== ${lit}) ${leaf.collect}`,
			summarize: `if (${v} !== ${lit}) ${leaf.summarize}`
		}
	}

	// union: unit-only (boolean, literal enum) OR 2-branch nullable/optionalized domain
	if (node.is("union")) {
		if (node.meta.description !== undefined && node.meta.keyword === undefined)
			return undefined
		if (onlyMissesUnion(node)) {
			const cond = cheapAllowsCond(node, v, false)
			const site = discriminantSiteOf(node)
			if (!cond || !site) return undefined
			if (++state.leafCount > state.maxLeaves) return undefined
			const leaf = emitLeafPair(path, pre, v, site.code, site.description, fi)
			return {
				collect: `if (!(${cond})) ${leaf.collect}`,
				summarize: `if (!(${cond})) ${leaf.summarize}`
			}
		}
		if (
			node.branches.length === 2 &&
			node.discriminant?.kind === "domain" &&
			node.discriminant.path.length === 0 &&
			!node.missLists
		) {
			const discSite = discriminantSiteOf(node)
			if (!discSite) return undefined
			const nullIdx = node.branches.findIndex(
				b => b.is("unit") && (b.unit === null || b.unit === undefined)
			)
			if (nullIdx === -1) return undefined
			const nullBranch = node.branches[nullIdx]
			if (!nullBranch.is("unit")) return undefined
			const nullLit = nullBranch.unit === null ? "null" : "void 0"
			const other = node.branches[1 - nullIdx]
			const basis = other.is("intersection") ? other.basis : other
			if (!basis?.is("domain") || basis.domain === "object") return undefined
			const inner = emitNode(
				other,
				v,
				path,
				pre,
				state,
				depth + 1,
				undefined,
				true
			)
			if (!inner) return undefined
			const miss = emitLeafPair(
				path,
				pre,
				v,
				discSite.code,
				discSite.description,
				fi
			)
			return {
				collect: `if (${v} !== ${nullLit}) { if (typeof ${v} === ${JSON.stringify(basis.domain)}) { ${inner.collect} } else ${miss.collect} }`,
				summarize: `if (${v} !== ${nullLit}) { if (typeof ${v} === ${JSON.stringify(basis.domain)}) { ${inner.summarize} } else ${miss.summarize} }`
			}
		}
		return undefined
	}

	// intersection: variadic array, plain object structure, or constrained primitive
	if (node.is("intersection")) {
		if (node.inner.predicate && node.structure) return undefined

		// variadic array
		if (isFastVariadicArray(node)) {
			const basisSite = plainNodeSiteOf(node.basis!)
			if (!basisSite) return undefined
			const elNode = node.structure!.sequence!.variadic!
			const preChecks: { cond: string; site: IssueContext }[] = []
			for (const c of node.preStruct) {
				const cond = preStructCond(c, v)
				const site = plainNodeSiteOf(c)
				if (!cond || !site) return undefined
				preChecks.push({ cond, site })
			}
			const idxVar = `_i${state.varId++}`
			const elVar = `_e${state.varId++}`
			const preVar = `_p${state.varId++}`
			const elPath: PathSeg[] = [...path, { kind: "idx", varName: idxVar }]
			// in all-errors mode, bake leading "\n" into the outermost dynamic prefix
			// so appending a line after the first allocates 2 ConsStrings instead of 3
			const nlPrefix = fi ? "" : "\n"
			const preVarInit =
				pre.dynVar === undefined ?
					pre.staticTail || nlPrefix ?
						`${JSON.stringify(nlPrefix + pre.staticTail)} + runtime.iSeg(${idxVar})`
					:	`runtime.iSeg(${idxVar})`
				: pre.staticTail ?
					`${dynPrefixExpr(pre)} + ${JSON.stringify(pre.staticTail)} + runtime.iSeg(${idxVar})`
				:	`${dynPrefixExpr(pre)} + runtime.iSeg(${idxVar})`

			// if caller supplied a precompiled allowsElement (root array) or element has a
			// cheap inline allows condition, guard the loop body so valid elements skip error work;
			// otherwise initialize `preVar` lazily on the first error in the element
			const elGuard =
				allowsElName ?
					`${allowsElName}(${elVar})`
				:	cheapAllowsCond(elNode, elVar, true, fi)
			const elPre: SummaryPrefix =
				elGuard ?
					{ dynVar: preVar, staticTail: "" }
				:	{
						dynVar: preVar,
						dynInit: `(${preVar} || (${preVar} = ${preVarInit}))`,
						dynInitExpr: preVarInit,
						staticTail: ""
					}
			const refinedPatternEl =
				!!allowsElName && isRefinedPattern(elNode) && hasNoCustomMeta(elNode)
			let elBody: DualCode | undefined
			if (refinedPatternEl) {
				const elBasis = elNode.basis!
				const pat = elNode.preStruct[0]
				const elBasisCond = cheapAllowsCond(elBasis, elVar, false)
				const elBasisSite = plainNodeSiteOf(elBasis)
				const patSite = plainNodeSiteOf(pat)
				if (
					elBasisCond &&
					elBasisSite &&
					patSite &&
					hasNoCustomMeta(elBasis) &&
					hasNoCustomMeta(pat) &&
					++state.leafCount <= state.maxLeaves
				) {
					const elBasisLeaf = emitLeafPair(
						elPath,
						elPre,
						elVar,
						elBasisSite.code,
						elBasisSite.description,
						fi
					)
					const patLeaf = emitLeafPair(
						elPath,
						elPre,
						elVar,
						patSite.code,
						patSite.description,
						fi
					)
					elBody = {
						collect: `if (!(${elBasisCond})) ${elBasisLeaf.collect} else ${patLeaf.collect}`,
						summarize: `if (!(${elBasisCond})) ${elBasisLeaf.summarize} else ${patLeaf.summarize}`
					}
				}
			} else {
				elBody = emitNode(
					elNode,
					elVar,
					elPath,
					elPre,
					state,
					depth + 1,
					undefined,
					!!elGuard
				)
			}
			if (!elBody) return undefined

			const basisLeaf = emitLeafPair(
				path,
				pre,
				v,
				basisSite.code,
				basisSite.description,
				fi
			)
			const basisFailCollect =
				missingGuard ?
					`{ if (${v} === void 0 && !(${missingGuard.keyLit} in ${missingGuard.parentVar})) ${missingGuard.leaf.collect} else ${basisLeaf.collect} }`
				:	basisLeaf.collect
			const basisFailSummarize =
				missingGuard ?
					`{ if (${v} === void 0 && !(${missingGuard.keyLit} in ${missingGuard.parentVar})) ${missingGuard.leaf.summarize} else ${basisLeaf.summarize} }`
				:	basisLeaf.summarize
			const initIdx = startVar ?? "0"
			const peelStart = !!(startVar && allowsElName && state.leafCount <= 12)
			const startCollectBody =
				refinedPatternEl ?
					`if (runtime.rejects(${allowsElName}, ${elVar})) { ${elBody.collect} }`
				:	elBody.collect
			const startSummarizeBody =
				refinedPatternEl ?
					`if (runtime.rejects(${allowsElName}, ${elVar})) { const ${preVar} = ${preVarInit}; ${elBody.summarize} }`
				:	`const ${preVar} = ${preVarInit}; ${elBody.summarize}`
			const guardCond =
				elGuard ?
					startVar && !peelStart ?
						`(${idxVar} === ${startVar} || !(${elGuard}))`
					:	`!(${elGuard})`
				:	undefined
			const collectLoop =
				peelStart ?
					`if (${startVar} < ${v}.length) { { const ${idxVar} = ${startVar}; const ${elVar} = ${v}[${idxVar}]; ${startCollectBody} } for (let ${idxVar} = ${startVar} + 1; ${idxVar} < ${v}.length; ${idxVar}++) { const ${elVar} = ${v}[${idxVar}]; if (!(${elGuard})) { ${elBody.collect} } } }`
				: guardCond ?
					`for (let ${idxVar} = ${initIdx}; ${idxVar} < ${v}.length; ${idxVar}++) { const ${elVar} = ${v}[${idxVar}]; if (${guardCond}) { ${elBody.collect} } }`
				:	`for (let ${idxVar} = ${initIdx}; ${idxVar} < ${v}.length; ${idxVar}++) { const ${elVar} = ${v}[${idxVar}]; ${elBody.collect} }`
			const summarizeLoop =
				peelStart ?
					`if (${startVar} < ${v}.length) { { const ${idxVar} = ${startVar}; const ${elVar} = ${v}[${idxVar}]; ${startSummarizeBody} } for (let ${idxVar} = ${startVar} + 1; ${idxVar} < ${v}.length; ${idxVar}++) { const ${elVar} = ${v}[${idxVar}]; if (!(${elGuard})) { const ${preVar} = ${preVarInit}; ${elBody.summarize} } } }`
				: guardCond ?
					`for (let ${idxVar} = ${initIdx}; ${idxVar} < ${v}.length; ${idxVar}++) { const ${elVar} = ${v}[${idxVar}]; if (${guardCond}) { const ${preVar} = ${preVarInit}; ${elBody.summarize} } }`
				:	`for (let ${idxVar} = ${initIdx}; ${idxVar} < ${v}.length; ${idxVar}++) { const ${elVar} = ${v}[${idxVar}]; let ${preVar} = ""; ${elBody.summarize} }`

			if (!preChecks.length) {
				return {
					collect: `if (!Array.isArray(${v})) ${basisFailCollect} else { ${collectLoop} }`,
					summarize: `if (!Array.isArray(${v})) ${basisFailSummarize} else { ${summarizeLoop} }`
				}
			}
			const badVar = `_b${state.varId++}`
			const preCollect: string[] = []
			const preSummarize: string[] = []
			for (const pc of preChecks) {
				const leaf = emitLeafPair(
					path,
					pre,
					v,
					pc.site.code,
					pc.site.description,
					fi
				)
				preCollect.push(`if (!(${pc.cond})) { ${badVar} = 1; ${leaf.collect} }`)
				preSummarize.push(
					`if (!(${pc.cond})) { ${badVar} = 1; ${leaf.summarize} }`
				)
			}
			return {
				collect: `if (!Array.isArray(${v})) ${basisFailCollect} else { let ${badVar} = 0; ${preCollect.join(" ")}; if (!${badVar}) { ${collectLoop} } }`,
				summarize: `if (!Array.isArray(${v})) ${basisFailSummarize} else { let ${badVar} = 0; ${preSummarize.join(" ")}; if (!${badVar}) { ${summarizeLoop} } }`
			}
		}

		// object structure
		if (node.structure) {
			if (node.preStruct.length) return undefined
			if (node.basis && !isObjectCheck(node.basis)) return undefined
			const s = node.structure
			if (
				s.index ||
				s.sequence ||
				s.protoProps.length ||
				(s.undeclared && s.undeclared !== "reject" && s.undeclared !== "ignore")
			)
				return undefined
			const basisSite = node.basis ? plainNodeSiteOf(node.basis) : undefined
			if (node.basis && !basisSite) return undefined
			const undeclaredSite =
				s.undeclared === "reject" ? removedSiteOf(s) : undefined
			if (s.undeclared === "reject" && !undeclaredSite) return undefined

			const body = emitStructure(
				s,
				v,
				path,
				pre,
				state,
				depth + 1,
				undeclaredSite
			)
			if (!body) return undefined
			if (!basisSite) return body
			const basisLeaf = emitLeafPair(
				path,
				pre,
				v,
				basisSite.code,
				basisSite.description,
				fi
			)
			const basisFailCollect =
				missingGuard ?
					`{ if (${v} === void 0 && !(${missingGuard.keyLit} in ${missingGuard.parentVar})) ${missingGuard.leaf.collect} else ${basisLeaf.collect} }`
				:	basisLeaf.collect
			const basisFailSummarize =
				missingGuard ?
					`{ if (${v} === void 0 && !(${missingGuard.keyLit} in ${missingGuard.parentVar})) ${missingGuard.leaf.summarize} else ${basisLeaf.summarize} }`
				:	basisLeaf.summarize
			return {
				collect: `if (!${fastObjectCondition(v)}) ${basisFailCollect} else { ${body.collect} }`,
				summarize: `if (!${fastObjectCondition(v)}) ${basisFailSummarize} else { ${body.summarize} }`
			}
		}

		// constrained primitive (basis + preStruct + optional keyword predicates)
		const basisSite = node.basis ? plainNodeSiteOf(node.basis) : undefined
		if (node.basis && !basisSite) return undefined
		const basisCond =
			node.basis ? cheapAllowsCond(node.basis, v, false) : undefined
		if (node.basis && !basisCond) return undefined

		const preChecks: { cond: string; site: IssueContext }[] = []
		for (const c of node.preStruct) {
			const cond = preStructCond(c, v)
			const site = plainNodeSiteOf(c)
			if (!cond || !site) return undefined
			preChecks.push({ cond, site })
		}

		const predChecks: { expr: string; site: IssueContext }[] = []
		if (node.inner.predicate) {
			for (const p of node.inner.predicate) {
				if (!isKeyword(p.predicate) || !raisesNothing(p.predicate))
					return undefined
				const ref = runtimePathsByValue.get(p.predicate)
				const site = predicateSiteOf(p)
				if (!ref || !site) return undefined
				predChecks.push({ expr: `${ref}(${v})`, site })
			}
		}
		if (!basisCond && !preChecks.length && !predChecks.length) return undefined
		if (++state.leafCount > state.maxLeaves) return undefined

		// fast path: single predicate after basis (e.g. string.url) — check predicate once!
		if (basisCond && !preChecks.length && predChecks.length === 1) {
			const basisLeaf = emitLeafPair(
				path,
				pre,
				v,
				basisSite!.code,
				basisSite!.description,
				fi
			)
			const predLeaf = emitLeafPair(
				path,
				pre,
				v,
				predChecks[0].site.code,
				predChecks[0].site.description,
				fi
			)
			return {
				collect: `if (!(${basisCond} && ${predChecks[0].expr})) { if (!(${basisCond})) ${basisLeaf.collect} else ${predLeaf.collect} }`,
				summarize: `if (!(${basisCond} && ${predChecks[0].expr})) { if (!(${basisCond})) ${basisLeaf.summarize} else ${predLeaf.summarize} }`
			}
		}

		// fast path: single preStruct after basis (e.g. string.minLength(1) or pattern) — check once!
		if (basisCond && preChecks.length === 1 && !predChecks.length) {
			const basisLeaf = emitLeafPair(
				path,
				pre,
				v,
				basisSite!.code,
				basisSite!.description,
				fi
			)
			const cLeaf = emitLeafPair(
				path,
				pre,
				v,
				preChecks[0].site.code,
				preChecks[0].site.description,
				fi
			)
			return {
				collect: `if (!(${basisCond} && (${preChecks[0].cond}))) { if (!(${basisCond})) ${basisLeaf.collect} else ${cLeaf.collect} }`,
				summarize: `if (!(${basisCond} && (${preChecks[0].cond}))) { if (!(${basisCond})) ${basisLeaf.summarize} else ${cLeaf.summarize} }`
			}
		}

		// general constrained primitive (e.g. 1 <= string <= 100, 1 <= number <= 10000)
		// outer fast guard avoids entering failure branches when valid
		const fastGuard =
			!skipOuterGuard && !predChecks.length ?
				cheapAllowsCond(node, v, false)
			:	undefined
		const buildInner = (): DualCode => {
			const cParts: string[] = []
			const sParts: string[] = []
			if (preChecks.length && predChecks.length) {
				const badVar = `_b${state.varId++}`
				cParts.push(`let ${badVar} = 0`)
				sParts.push(`let ${badVar} = 0`)
				for (const pc of preChecks) {
					const leaf = emitLeafPair(
						path,
						pre,
						v,
						pc.site.code,
						pc.site.description,
						fi
					)
					cParts.push(`if (!(${pc.cond})) { ${badVar} = 1; ${leaf.collect} }`)
					sParts.push(`if (!(${pc.cond})) { ${badVar} = 1; ${leaf.summarize} }`)
				}
				const predChain = buildPredChain(predChecks, path, pre, v, fi)
				cParts.push(`if (!${badVar}) { ${predChain.collect} }`)
				sParts.push(`if (!${badVar}) { ${predChain.summarize} }`)
			} else if (preChecks.length) {
				for (const pc of preChecks) {
					const leaf = emitLeafPair(
						path,
						pre,
						v,
						pc.site.code,
						pc.site.description,
						fi
					)
					cParts.push(`if (!(${pc.cond})) ${leaf.collect}`)
					sParts.push(`if (!(${pc.cond})) ${leaf.summarize}`)
				}
			} else if (predChecks.length) {
				const predChain = buildPredChain(predChecks, path, pre, v, fi)
				cParts.push(predChain.collect)
				sParts.push(predChain.summarize)
			}
			return { collect: cParts.join("; "), summarize: sParts.join("; ") }
		}
		const inner = buildInner()
		if (basisCond) {
			const basisLeaf = emitLeafPair(
				path,
				pre,
				v,
				basisSite!.code,
				basisSite!.description,
				fi
			)
			const bodyCollect = `if (!(${basisCond})) ${basisLeaf.collect} else { ${inner.collect} }`
			const bodySummarize = `if (!(${basisCond})) ${basisLeaf.summarize} else { ${inner.summarize} }`
			return fastGuard ?
					{
						collect: `if (!(${fastGuard})) { ${bodyCollect} }`,
						summarize: `if (!(${fastGuard})) { ${bodySummarize} }`
					}
				:	{ collect: bodyCollect, summarize: bodySummarize }
		}
		return fastGuard ?
				{
					collect: `if (!(${fastGuard})) { ${inner.collect} }`,
					summarize: `if (!(${fastGuard})) { ${inner.summarize} }`
				}
			:	inner
	}

	return undefined
}

const buildPredChain = (
	preds: readonly { expr: string; site: IssueContext }[],
	path: readonly PathSeg[],
	pre: SummaryPrefix,
	v: string,
	firstIssue: boolean
): DualCode => {
	// predicates run in order and the first failing predicate stops the chain
	let collect = ""
	let summarize = ""
	for (let i = preds.length - 1; i >= 0; i--) {
		const { expr, site } = preds[i]
		const leaf = emitLeafPair(
			path,
			pre,
			v,
			site.code,
			site.description,
			firstIssue
		)
		collect =
			collect ?
				`if (!${expr}) ${leaf.collect} else { ${collect} }`
			:	`if (!${expr}) ${leaf.collect}`
		summarize =
			summarize ?
				`if (!${expr}) ${leaf.summarize} else { ${summarize} }`
			:	`if (!${expr}) ${leaf.summarize}`
	}
	return { collect, summarize }
}

const emitStructure = (
	s: StructureNode,
	d: string,
	path: readonly PathSeg[],
	pre: SummaryPrefix,
	state: EmitState,
	depth: number,
	undeclaredSite?: IssueContext
): DualCode | undefined => {
	const props = state.firstIssue ? s.allowsProps : s.inOrder
	const cStmts: string[] = []
	const sStmts: string[] = []

	for (const prop of props) {
		if (typeof prop.key !== "string" || !hasNoCustomMeta(prop)) return undefined
		const key = prop.key
		const keyLit = JSON.stringify(key)
		const propPath: PathSeg[] = [...path, { kind: "lit", key }]
		const propPre = appendKeyPrefix(pre, key)
		const valVar = `_v${state.varId++}`
		const readStmt = `const ${valVar} = ${d}${writeAccess(key)}`

		const propFastGuard =
			!prop.is("optional") && failsUndefined(prop.value) ?
				cheapAllowsCond(prop.value, valVar, false)
			:	undefined
		const basisFoldsMissing =
			!prop.is("optional") &&
			!propFastGuard &&
			prop.value.is("intersection") &&
			(isFastVariadicArray(prop.value) ||
				(!!prop.value.structure &&
					!!prop.value.basis &&
					isObjectCheck(prop.value.basis)))

		if (prop.is("optional")) {
			const valBody = emitNode(
				prop.value,
				valVar,
				propPath,
				propPre,
				state,
				depth
			)
			if (!valBody) return undefined
			cStmts.push(
				`${readStmt}; if (${valVar} !== void 0 || ${keyLit} in ${d}) { ${valBody.collect} }`
			)
			sStmts.push(
				`${readStmt}; if (${valVar} !== void 0 || ${keyLit} in ${d}) { ${valBody.summarize} }`
			)
		} else {
			const missingDesc = missingDescriptionOf(issueSiteOf(prop.failSite))
			if (missingDesc === undefined) return undefined
			const missingLeaf = emitLeafPair(
				propPath,
				propPre,
				d,
				"required",
				missingDesc,
				state.firstIssue
			)
			const valBody = emitNode(
				prop.value,
				valVar,
				propPath,
				propPre,
				state,
				depth,
				undefined,
				!!propFastGuard,
				undefined,
				basisFoldsMissing ?
					{ parentVar: d, keyLit, leaf: missingLeaf }
				:	undefined
			)
			if (!valBody) return undefined
			if (basisFoldsMissing) {
				cStmts.push(`${readStmt}; ${valBody.collect}`)
				sStmts.push(`${readStmt}; ${valBody.summarize}`)
			} else if (propFastGuard) {
				// for single-leaf props (domain, proto, unit, onlyMisses union), valBody is
				// already a single `if (!cond)` which we know is false inside `if (!propFastGuard)`!
				const simpleLeaf = singleLeafSiteOf(prop.value)
				if (simpleLeaf) {
					const valLeaf = emitLeafPair(
						propPath,
						propPre,
						valVar,
						simpleLeaf.code,
						simpleLeaf.description,
						state.firstIssue
					)
					cStmts.push(
						`${readStmt}; if (!(${propFastGuard})) { if (${valVar} === void 0 && !(${keyLit} in ${d})) ${missingLeaf.collect} else ${valLeaf.collect} }`
					)
					sStmts.push(
						`${readStmt}; if (!(${propFastGuard})) { if (${valVar} === void 0 && !(${keyLit} in ${d})) ${missingLeaf.summarize} else ${valLeaf.summarize} }`
					)
				} else {
					cStmts.push(
						`${readStmt}; if (!(${propFastGuard})) { if (${valVar} === void 0 && !(${keyLit} in ${d})) ${missingLeaf.collect} else { ${valBody.collect} } }`
					)
					sStmts.push(
						`${readStmt}; if (!(${propFastGuard})) { if (${valVar} === void 0 && !(${keyLit} in ${d})) ${missingLeaf.summarize} else { ${valBody.summarize} } }`
					)
				}
			} else {
				cStmts.push(
					`${readStmt}; if (${valVar} === void 0 && !(${keyLit} in ${d})) ${missingLeaf.collect} else { ${valBody.collect} }`
				)
				sStmts.push(
					`${readStmt}; if (${valVar} === void 0 && !(${keyLit} in ${d})) ${missingLeaf.summarize} else { ${valBody.summarize} }`
				)
			}
		}
	}

	if (s.undeclared === "reject") {
		const uExpected = undeclaredSite?.description ?? "removed"
		const uMsg = messageOf({ code: "undeclared", expected: uExpected })
		const uTail = ` ${uMsg}`
		const kVar = `_k${state.varId++}`
		const declaredCases = s.props
			.filter(p => typeof p.key === "string")
			.map(p => `case ${JSON.stringify(p.key)}:`)
			.join(" ")
		const skipDeclared =
			declaredCases ? `switch (${kVar}) { ${declaredCases} continue }` : ""
		const uPath: PathSeg[] = [...path, { kind: "idx", varName: kVar }]
		const uCollect = `{ const _e = { code: "undeclared", path: ${pathLiteral(uPath)}, data: ${d}[${kVar}], expected: ${JSON.stringify(uExpected)}, message: ${JSON.stringify(uMsg)} }; if (!list) return _e; list.push(_e) }`
		const staticTailPlus =
			pre.staticTail ? `${JSON.stringify(pre.staticTail)} + ` : ""
		let uSummarize: string
		if (state.firstIssue) {
			uSummarize =
				pre.dynVar === undefined ?
					pre.staticTail ?
						`return ${JSON.stringify(pre.staticTail)} + runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`
					:	`return runtime.uHead(${kVar}) + ${JSON.stringify(uTail)}`
				:	`return ${dynPrefixExpr(pre)} + ${staticTailPlus}runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`
		} else if (pre.dynVar === undefined) {
			uSummarize =
				pre.staticTail ?
					`s = (s ? s + ${JSON.stringify("\n" + pre.staticTail)} : ${JSON.stringify(pre.staticTail)}) + runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`
				:	`s = (s ? s + "\\n" : "") + runtime.uHead(${kVar}) + ${JSON.stringify(uTail)}`
		} else {
			const ensureDyn =
				pre.dynInitExpr !== undefined ?
					`if (!${pre.dynVar}) ${pre.dynVar} = ${pre.dynInitExpr}; `
				:	""
			uSummarize = `{ ${ensureDyn}s = (s ? s + ${pre.dynVar} : ${pre.dynVar}.slice(1)) + ${staticTailPlus}runtime.uDot(${kVar}) + ${JSON.stringify(uTail)} }`
		}
		cStmts.push(
			`for (const ${kVar} in ${d}) { ${skipDeclared} if (!Object.prototype.hasOwnProperty.call(${d}, ${kVar})) continue; ${uCollect} }`
		)
		sStmts.push(
			`for (const ${kVar} in ${d}) { ${skipDeclared} if (!Object.prototype.hasOwnProperty.call(${d}, ${kVar})) continue; ${uSummarize} }`
		)
	}

	return {
		collect: cStmts.join("\n"),
		summarize: sStmts.join("\n")
	}
}

const singleLeafSiteOf = (node: BaseRoot): IssueContext | undefined => {
	if (node.is("domain") || node.is("proto")) return plainNodeSiteOf(node)
	if (node.is("unit")) return unitSiteOf(node)
	if (node.is("union") && onlyMissesUnion(node)) return discriminantSiteOf(node)
	return undefined
}

export const writeFastApply = (
	root: BaseRoot,
	firstIssue: boolean,
	allowsElName?: string
): FastApply | undefined => {
	if (
		root.tfs ||
		root.hasAlias ||
		root.allowsCtx ||
		isRefinedPattern(root) ||
		!hasDefaultErrorConfig(root)
	)
		return undefined

	const isRootArray =
		root.is("intersection") &&
		isFastVariadicArray(root) &&
		!root.preStruct.length
	const state: EmitState = {
		firstIssue,
		varId: 0,
		leafCount: 0,
		maxLeaves: 36,
		maxDepth: 8
	}
	const body = emitNode(
		root,
		"d",
		[],
		{ dynVar: undefined, staticTail: "" },
		state,
		0,
		isRootArray ? "_start" : undefined,
		undefined,
		isRootArray ? allowsElName : undefined
	)
	if (!body) return undefined

	const lifted = new Set<string>()
	const runtimeRe = /\bruntime\.([A-Za-z_$][\w$]*)\b/g
	for (const [, name] of body.collect.matchAll(runtimeRe)) lifted.add(name)
	for (const [, name] of body.summarize.matchAll(runtimeRe)) lifted.add(name)
	const locals = [...lifted]
		.map(name => `_r_${name} = runtime.${name}`)
		.join(", ")
	const collectBody =
		lifted.size ?
			body.collect.replace(runtimeRe, (_, name: string) => `_r_${name}`)
		:	body.collect
	const summarizeBody =
		lifted.size ?
			body.summarize.replace(runtimeRe, (_, name: string) => `_r_${name}`)
		:	body.summarize

	const sumHeader = firstIssue ? "" : 'let s = ""\n'
	const sumFooter = firstIssue ? 'return ""' : "return s"
	if (isRootArray) {
		return {
			collect: `(d, list, _start) => {\n${collectBody}\n}`,
			summarize: `(d, stop, _start) => {\n${sumHeader}${summarizeBody}\n${sumFooter}\n}`,
			startIdx: true,
			locals
		}
	}
	return {
		collect: `(d, list) => {\n${collectBody}\n}`,
		summarize: `(d, stop) => {\n${sumHeader}${summarizeBody}\n${sumFooter}\n}`,
		startIdx: false,
		locals
	}
}
