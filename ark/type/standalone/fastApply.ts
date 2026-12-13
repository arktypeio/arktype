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

export type DirectFirstApply = {
	build: (unconfigured: boolean) => { defs: string; apply: string }
}

export interface FastApply {
	collect: string
	summarize: string
	startIdx: boolean
	stepCheck?: string | undefined
	directFirst?: DirectFirstApply | undefined
	undeclaredPrefixes?: string | undefined
	usesUndeclared?: boolean | undefined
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
	if (pre.dynInitExpr !== undefined)
		return `{ if (!${pre.dynVar}) ${pre.dynVar} = ${pre.dynInitExpr}; s = s ? s + ${pre.dynVar} + ${JSON.stringify(tail)} : ${pre.dynVar}.slice(1) + ${JSON.stringify(tail)} }`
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
		const isDefaultRem = uMsg === "must be removed"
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
						isDefaultRem ?
							`return ${JSON.stringify(pre.staticTail)} + runtime.uDotRem(${kVar})`
						:	`return ${JSON.stringify(pre.staticTail)} + runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`
					: isDefaultRem ? `return runtime.uHeadRem(${kVar})`
					: `return runtime.uHead(${kVar}) + ${JSON.stringify(uTail)}`
				: isDefaultRem ?
					`return ${dynPrefixExpr(pre)} + ${staticTailPlus}runtime.uDotRem(${kVar})`
				:	`return ${dynPrefixExpr(pre)} + ${staticTailPlus}runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`
		} else if (pre.dynVar === undefined) {
			uSummarize =
				pre.staticTail ?
					isDefaultRem ?
						`s = (s ? s + ${JSON.stringify("\n" + pre.staticTail)} : ${JSON.stringify(pre.staticTail)}) + runtime.uDotRem(${kVar})`
					:	`s = (s ? s + ${JSON.stringify("\n" + pre.staticTail)} : ${JSON.stringify(pre.staticTail)}) + runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`
				: isDefaultRem ?
					`s = s ? s + runtime.uNlRem(${kVar}) : runtime.uHeadRem(${kVar})`
				:	`s = (s ? s + "\\n" : "") + runtime.uHead(${kVar}) + ${JSON.stringify(uTail)}`
		} else {
			const ensureDyn =
				pre.dynInitExpr !== undefined ?
					`if (!${pre.dynVar}) ${pre.dynVar} = ${pre.dynInitExpr}; `
				:	""
			uSummarize = `{ ${ensureDyn}s = (s ? s + ${pre.dynVar} : ${pre.dynVar}.slice(1)) + ${staticTailPlus}${isDefaultRem ? `runtime.uDotRem(${kVar})` : `runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`} }`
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

type StepProp = StructureNode["props"][number]

type StepLeafProp = {
	kind: "leaf"
	prop: StepProp
	key: string
	ckCond: string
}

type StepChildProp = {
	kind: "child"
	prop: StepProp
	key: string
	missingDesc: string | undefined
	child: StepObj
}

type StepItem = StepLeafProp | StepChildProp

type StepObj = {
	id: number
	depth: number
	parent: StepObj | undefined
	key: string | undefined
	optional: boolean
	missingDesc: string | undefined
	node: IntersectionNode
	structure: StructureNode
	basisSite: IssueContext | undefined
	undeclaredSite: IssueContext | undefined
	path: readonly PathSeg[]
	pre: SummaryPrefix
	items: StepItem[]
	firstStep: number
	lastStep: number
	undeclaredStep: number
	singleStep: number
	varName: string
	ckName: string
}

type StepBuildCtx = {
	firstIssue: boolean
	nextObjId: number
	leafCount: number
}

type StepEntry =
	| {
			kind: "props"
			stepId: number
			obj: StepObj
			isFirstRun: boolean
			leaves: StepLeafProp[]
	  }
	| {
			kind: "undeclared"
			stepId: number
			singleStepId: number
			obj: StepObj
	  }

// check condition for _ck using fast boolean comparison matching compiled Allows
const stepCheckLeafCond = (node: BaseRoot, acc: string): string | undefined => {
	if (
		node.is("union") &&
		node.branches.length === 2 &&
		node.branches.every(b => b.is("unit") && typeof b.unit === "boolean")
	)
		return `((_v = ${acc}) === true || _v === false)`
	return cheapAllowsCond(node, acc, false)
}

const tryBuildStepObj = (
	node: BaseRoot,
	parent: StepObj | undefined,
	key: string | undefined,
	optional: boolean,
	missingDesc: string | undefined,
	path: readonly PathSeg[],
	pre: SummaryPrefix,
	depth: number,
	ctx: StepBuildCtx
): StepObj | undefined => {
	if (depth > 4 || ctx.nextObjId >= 6) return undefined
	if (
		!node.is("intersection") ||
		!node.structure ||
		node.preStruct.length ||
		node.inner.predicate?.length ||
		node.tfs ||
		node.hasAlias ||
		node.allowsCtx ||
		!hasNoCustomMeta(node)
	)
		return undefined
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

	const id = ctx.nextObjId++
	const obj: StepObj = {
		id,
		depth,
		parent,
		key,
		optional,
		missingDesc,
		node,
		structure: s,
		basisSite,
		undeclaredSite,
		path,
		pre,
		items: [],
		firstStep: 0,
		lastStep: 0,
		undeclaredStep: 0,
		singleStep: 0,
		varName: id === 0 ? "d" : `_o${id}`,
		ckName: `_ck${id}`
	}

	const props = ctx.firstIssue ? s.allowsProps : s.inOrder
	for (const prop of props) {
		if (typeof prop.key !== "string" || !hasNoCustomMeta(prop)) return undefined
		const pKey = prop.key
		const pPath: PathSeg[] = [...path, { kind: "lit", key: pKey }]
		const pPre = appendKeyPrefix(pre, pKey)
		const pMissingDesc =
			prop.is("optional") ? undefined : (
				missingDescriptionOf(issueSiteOf(prop.failSite))
			)
		if (!prop.is("optional") && pMissingDesc === undefined) return undefined

		// try nested step object first
		const nested = tryBuildStepObj(
			prop.value,
			obj,
			pKey,
			prop.is("optional"),
			pMissingDesc,
			pPath,
			pPre,
			depth + 1,
			ctx
		)
		if (nested) {
			obj.items.push({
				kind: "child",
				prop,
				key: pKey,
				missingDesc: pMissingDesc,
				child: nested
			})
			continue
		}

		// otherwise must be a cheap inline leaf
		if (++ctx.leafCount > 24) return undefined
		const acc = `d${writeAccess(pKey)}`
		const rawCond = stepCheckLeafCond(prop.value, acc)
		if (!rawCond) return undefined
		const keyLit = JSON.stringify(pKey)
		const ckCond =
			prop.is("optional") ?
				`((${acc} === void 0 && !(${keyLit} in d)) || (${rawCond}))`
			: failsUndefined(prop.value) && !(pKey in Object.prototype) ? rawCond
			: `(${keyLit} in d && (${rawCond}))`
		obj.items.push({ kind: "leaf", prop, key: pKey, ckCond })
	}

	return obj
}

const emitStepLeafProp = (
	item: StepLeafProp,
	objVar: string,
	path: readonly PathSeg[],
	pre: SummaryPrefix,
	state: EmitState
): DualCode | undefined => {
	const { prop, key } = item
	const keyLit = JSON.stringify(key)
	const propPath: PathSeg[] = [...path, { kind: "lit", key }]
	const propPre = appendKeyPrefix(pre, key)
	const valVar = `_v${state.varId++}`
	const readStmt = `const ${valVar} = ${objVar}${writeAccess(key)}`
	const propFastGuard =
		!prop.is("optional") && failsUndefined(prop.value) ?
			cheapAllowsCond(prop.value, valVar, false)
		:	undefined

	if (prop.is("optional")) {
		const valBody = emitNode(
			prop.value,
			valVar,
			propPath,
			propPre,
			state,
			objVar === "d" ? 1 : 2
		)
		if (!valBody) return undefined
		return {
			collect: `${readStmt}; if (${valVar} !== void 0 || ${keyLit} in ${objVar}) { ${valBody.collect} }`,
			summarize: `${readStmt}; if (${valVar} !== void 0 || ${keyLit} in ${objVar}) { ${valBody.summarize} }`
		}
	}

	const missingDesc = missingDescriptionOf(issueSiteOf(prop.failSite))
	if (missingDesc === undefined) return undefined
	const missingLeaf = emitLeafPair(
		propPath,
		propPre,
		objVar,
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
		objVar === "d" ? 1 : 2,
		undefined,
		!!propFastGuard
	)
	if (!valBody) return undefined
	if (propFastGuard) {
		const simpleLeaf = singleLeafSiteOf(prop.value)
		if (simpleLeaf) {
			const missMsg = messageOf({ code: "required", expected: missingDesc })
			const valMsg = messageOf({
				code: simpleLeaf.code,
				expected: simpleLeaf.description
			})
			const pathLit = pathLiteral(propPath)
			const missExp = JSON.stringify(missingDesc)
			const valExp =
				simpleLeaf.description === undefined ?
					"void 0"
				:	JSON.stringify(simpleLeaf.description)
			const cStmt = `${readStmt}; if (!(${propFastGuard})) { const _e = ${valVar} === void 0 && !(${keyLit} in ${objVar}) ? { code: "required", path: ${pathLit}, data: ${objVar}, expected: ${missExp}, message: ${JSON.stringify(missMsg)} } : { code: ${JSON.stringify(simpleLeaf.code)}, path: ${pathLit}, data: ${valVar}, expected: ${valExp}, message: ${JSON.stringify(valMsg)} }; if (!list) return _e; list.push(_e) }`
			const missLine =
				propPre.staticTail ? `${propPre.staticTail} ${missMsg}` : missMsg
			const valLine =
				propPre.staticTail ? `${propPre.staticTail} ${valMsg}` : valMsg
			const sStmt =
				state.firstIssue ?
					`${readStmt}; if (!(${propFastGuard})) return ${valVar} === void 0 && !(${keyLit} in ${objVar}) ? ${JSON.stringify(missLine)} : ${JSON.stringify(valLine)}`
				:	`${readStmt}; if (!(${propFastGuard})) { const _m = ${valVar} === void 0 && !(${keyLit} in ${objVar}) ? ${JSON.stringify(missLine)} : ${JSON.stringify(valLine)}; s = s ? s + "\\n" + _m : _m }`
			return { collect: cStmt, summarize: sStmt }
		}
		return {
			collect: `${readStmt}; if (!(${propFastGuard})) { if (${valVar} === void 0 && !(${keyLit} in ${objVar})) ${missingLeaf.collect} else { ${valBody.collect} } }`,
			summarize: `${readStmt}; if (!(${propFastGuard})) { if (${valVar} === void 0 && !(${keyLit} in ${objVar})) ${missingLeaf.summarize} else { ${valBody.summarize} } }`
		}
	}
	return {
		collect: `${readStmt}; if (${valVar} === void 0 && !(${keyLit} in ${objVar})) ${missingLeaf.collect} else { ${valBody.collect} }`,
		summarize: `${readStmt}; if (${valVar} === void 0 && !(${keyLit} in ${objVar})) ${missingLeaf.summarize} else { ${valBody.summarize} }`
	}
}

const emitUndeclaredCode = (
	obj: StepObj,
	objVar: string,
	kVar: string,
	firstIssue: boolean
): DualCode => {
	const s = obj.structure
	const uExpected = obj.undeclaredSite?.description ?? "removed"
	const uMsg = messageOf({ code: "undeclared", expected: uExpected })
	const isDefaultRem = uMsg === "must be removed"
	const uTail = ` ${uMsg}`
	const declaredCases = s.props
		.filter(p => typeof p.key === "string")
		.map(p => `case ${JSON.stringify(p.key)}:`)
		.join(" ")
	const skipDeclared =
		declaredCases ? `switch (${kVar}) { ${declaredCases} continue }` : ""
	const uPath: PathSeg[] = [...obj.path, { kind: "idx", varName: kVar }]
	const uCollect = `{ const _e = { code: "undeclared", path: ${pathLiteral(uPath)}, data: ${objVar}[${kVar}], expected: ${JSON.stringify(uExpected)}, message: ${JSON.stringify(uMsg)} }; if (!list) return _e; list.push(_e) }`
	const tail = obj.pre.staticTail
	let uSummarize: string
	if (firstIssue) {
		uSummarize =
			tail ?
				isDefaultRem ?
					`return ${JSON.stringify(tail)} + runtime.uDotRem(${kVar})`
				:	`return ${JSON.stringify(tail)} + runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`
			: isDefaultRem ? `return runtime.uHeadRem(${kVar})`
			: `return runtime.uHead(${kVar}) + ${JSON.stringify(uTail)}`
	} else {
		uSummarize =
			tail ?
				isDefaultRem ?
					`s = (s ? s + ${JSON.stringify("\n" + tail)} : ${JSON.stringify(tail)}) + runtime.uDotRem(${kVar})`
				:	`s = (s ? s + ${JSON.stringify("\n" + tail)} : ${JSON.stringify(tail)}) + runtime.uDot(${kVar}) + ${JSON.stringify(uTail)}`
			: isDefaultRem ?
				`s = s ? s + runtime.uNlRem(${kVar}) : runtime.uHeadRem(${kVar})`
			:	`s = (s ? s + "\\n" : "") + runtime.uHead(${kVar}) + ${JSON.stringify(uTail)}`
	}
	return {
		collect: `for (const ${kVar} in ${objVar}) { ${skipDeclared} if (!Object.prototype.hasOwnProperty.call(${objVar}, ${kVar})) continue; ${uCollect} }`,
		summarize: `for (const ${kVar} in ${objVar}) { ${skipDeclared} if (!Object.prototype.hasOwnProperty.call(${objVar}, ${kVar})) continue; ${uSummarize} }`
	}
}

const chainAccessOf = (obj: StepObj): string => {
	const segs: string[] = []
	for (let cur: StepObj | undefined = obj; cur?.parent; cur = cur.parent)
		segs.push(writeAccess(cur.key!))
	segs.reverse()
	return segs.length ? `d${segs.join("")}` : "d"
}

const writeStepObjectFastApply = (
	root: BaseRoot,
	firstIssue: boolean,
	allowDirectFirst = false
): FastApply | undefined => {
	const buildCtx: StepBuildCtx = { firstIssue, nextObjId: 0, leafCount: 0 }
	const rootObj = tryBuildStepObj(
		root,
		undefined,
		undefined,
		false,
		undefined,
		[],
		{ dynVar: undefined, staticTail: "" },
		0,
		buildCtx
	)
	if (!rootObj) return undefined

	// Assign contiguous step IDs in exact traversal order
	const steps: StepEntry[] = []
	const objs: StepObj[] = []
	const undeclaredSteps: Extract<StepEntry, { kind: "undeclared" }>[] = []

	const assignSteps = (obj: StepObj): void => {
		objs.push(obj)
		let run: StepLeafProp[] = []
		let firstRun = true
		const flushRun = (): void => {
			const stepId = steps.length + 1
			if (firstRun) obj.firstStep = stepId
			steps.push({
				kind: "props",
				stepId,
				obj,
				isFirstRun: firstRun,
				leaves: run
			})
			run = []
			firstRun = false
		}
		for (const item of obj.items) {
			if (item.kind === "leaf") run.push(item)
			else {
				if (firstRun || run.length) flushRun()
				assignSteps(item.child)
			}
		}
		if (firstRun || run.length) flushRun()
		if (obj.structure.undeclared === "reject") {
			const stepId = steps.length + 1
			obj.undeclaredStep = stepId
			const entry: Extract<StepEntry, { kind: "undeclared" }> = {
				kind: "undeclared",
				stepId,
				singleStepId: 0,
				obj
			}
			steps.push(entry)
			undeclaredSteps.push(entry)
		}
		obj.lastStep = steps.length
	}
	assignSteps(rootObj)

	// Only worthwhile when there are at least 2 steps (nested object or strict undeclared)
	if (steps.length < 2) return undefined

	// For a non-strict multi-step object whose final step is a props run with >= 2
	// leaves, split off the final leaf as its own terminal step so failing on the
	// last property skips all earlier checks in that object (0 extra ops on valid!)
	const tailStep = steps[steps.length - 1]
	if (
		!undeclaredSteps.length &&
		tailStep.kind === "props" &&
		tailStep.leaves.length >= 2
	) {
		const lastLeaf = tailStep.leaves.pop()!
		const termId = steps.length + 1
		steps.push({
			kind: "props",
			stepId: termId,
			obj: tailStep.obj,
			isFirstRun: false,
			leaves: [lastLeaf]
		})
		for (let cur: StepObj | undefined = tailStep.obj; cur; cur = cur.parent)
			cur.lastStep = termId
	}

	// If the final step is a single simple leaf on an already-validated object,
	// at most one issue can ever follow it: return its negative stepId so
	// FastUnread.get _() builds [one] directly without emptyList()/push().
	const finalStep = steps[steps.length - 1]
	const termSingleLeaf =
		(
			!undeclaredSteps.length &&
			finalStep.kind === "props" &&
			!finalStep.isFirstRun &&
			finalStep.leaves.length === 1 &&
			finalStep.obj.depth <= 1 &&
			!finalStep.leaves[0].prop.is("optional") &&
			failsUndefined(finalStep.leaves[0].prop.value) &&
			singleLeafSiteOf(finalStep.leaves[0].prop.value)
		) ?
			finalStep
		:	undefined

	// Assign contiguous single-undeclared-key step IDs right after normal steps
	let nextSingle = steps.length + 1
	for (const u of undeclaredSteps) {
		u.singleStepId = nextSingle++
		u.obj.singleStep = u.singleStepId
	}

	// Build step checker functions bottom-up (each object is its own small function for TurboFan inlining)
	const ckFns: string[] = []
	const emitCk = (obj: StepObj): void => {
		for (const item of obj.items) if (item.kind === "child") emitCk(item.child)
		let uFnName: string | undefined
		let inlineUndeclared: string | undefined
		if (obj.undeclaredStep) {
			const declaredCases = obj.structure.props
				.filter(p => typeof p.key === "string")
				.map(p => `case ${JSON.stringify(p.key)}:`)
				.join(" ")
			const skipDeclared =
				declaredCases ? `switch (_k) { ${declaredCases} continue }` : ""
			const isTerminalUndeclared =
				firstIssue || obj.undeclaredStep === steps.length
			const retSingle = isTerminalUndeclared ? -obj.singleStep : obj.singleStep
			const uExpected = obj.undeclaredSite?.description ?? "removed"
			const uMsg = messageOf({ code: "undeclared", expected: uExpected })
			const isDefaultRem = uExpected === "removed" && uMsg === "must be removed"
			const keyVar = firstIssue ? "_k" : "_uk"
			const setCall =
				isDefaultRem ?
					`runtime.setFastUndeclared(${keyVar}, d)`
				:	`runtime.setFastUndeclared(${keyVar})`
			if (firstIssue)
				inlineUndeclared = `for (const _k in d) { ${skipDeclared} if (Object.prototype.hasOwnProperty.call(d, _k)) { ${setCall}; return ${retSingle} } }\nreturn 0`
			else {
				uFnName = `_u${obj.id}`
				ckFns.push(
					`const ${uFnName} = d => {\nlet _uk; for (const _k in d) { ${skipDeclared} if (Object.prototype.hasOwnProperty.call(d, _k)) { if (_uk !== void 0) return ${obj.undeclaredStep}; _uk = _k } } if (_uk !== void 0) { ${setCall}; return ${retSingle} }\nreturn 0\n}`
				)
			}
		}
		const lines: string[] = [
			`switch (d) { case null: case undefined: return ${obj.firstStep} }`
		]
		// Map-check hoist on first required string prop in declared order
		const firstReq = obj.structure.inOrder.find(
			p => !p.is("optional") && typeof p.key === "string"
		)
		if (firstReq && typeof firstReq.key === "string")
			lines.push(`d${writeAccess(firstReq.key)}`)
		const needsVarV = obj.items.some(
			item => item.kind === "leaf" && item.ckCond.includes("_v = ")
		)
		if (needsVarV) lines.push("var _v")

		// Collect step IDs for each prop run of obj in order
		const objPropSteps = steps.filter(
			(e): e is Extract<StepEntry, { kind: "props" }> =>
				e.kind === "props" && e.obj === obj
		)
		let propStepIdx = 0
		let itemIdx = 0
		// Emit first run (with object check matching compiled Allows for V8 map-check elimination)
		const firstRunStep = objPropSteps[propStepIdx++]
		const firstConds: string[] = [fastObjectCondition("d")]
		for (const leaf of firstRunStep.leaves) firstConds.push(leaf.ckCond)
		lines.push(`if (!(${firstConds.join(" && ")})) return ${obj.firstStep}`)
		itemIdx += firstRunStep.leaves.length

		// Emit remaining child calls and interleaved leaf runs
		while (itemIdx < obj.items.length) {
			const item = obj.items[itemIdx]
			if (item.kind === "child") {
				const acc = `d${writeAccess(item.key)}`
				const childCk = item.child.ckName
				if (item.prop.is("optional")) {
					const keyLit = JSON.stringify(item.key)
					lines.push(
						`{ const _c = ${acc}; if (_c !== void 0 || ${keyLit} in d) { const _s = ${childCk}(_c); if (_s !== 0) return _s } }`
					)
				} else {
					lines.push(
						`{ const _s = ${childCk}(${acc}); if (_s !== 0) return _s }`
					)
				}
				itemIdx++
			} else {
				const runStep = objPropSteps[propStepIdx++]
				const runConds = runStep.leaves.map(l => l.ckCond)
				const retId =
					termSingleLeaf && runStep.stepId === termSingleLeaf.stepId ?
						-runStep.stepId
					:	runStep.stepId
				lines.push(`if (!(${runConds.join(" && ")})) return ${retId}`)
				itemIdx += runStep.leaves.length
			}
		}

		if (inlineUndeclared) lines.push(inlineUndeclared)
		else if (uFnName) lines.push(`return ${uFnName}(d)`)
		else lines.push("return 0")
		ckFns.push(`const ${obj.ckName} = d => {\n${lines.join("\n")}\n}`)
	}
	emitCk(rootObj)
	const rawStepCheck = `(() => {\n${ckFns.join("\n")}\nreturn ${rootObj.ckName}\n})()`

	// Emit full step-switched collect and summarize walkers
	const state: EmitState = {
		firstIssue,
		varId: 0,
		leafCount: 0,
		maxLeaves: 36,
		maxDepth: 8
	}

	// Pre-load nested objects that span multiple steps when jumping into their interior
	const nestedObjVars = new Set<StepObj>()
	const objDecls: string[] = []
	for (const obj of objs) {
		if (obj.depth > 0 && obj.lastStep > obj.firstStep) {
			nestedObjVars.add(obj)
			const parentVar = obj.parent!.varName
			const parentGuard = parentVar === "d" ? "" : ` && ${parentVar} !== void 0`
			objDecls.push(
				`let ${obj.varName} = _st > ${obj.firstStep} && _st <= ${obj.lastStep}${parentGuard} ? ${parentVar}${writeAccess(obj.key!)} : void 0`
			)
		}
	}

	const cCases: string[] = []
	const sCases: string[] = []

	const cCaseBodies: string[] = []
	const sCaseBodies: string[] = []

	for (const step of steps) {
		const { obj } = step
		const caseHeader =
			step.stepId === 1 ? `case 0:\ncase 1:` : `case ${step.stepId}:`
		if (step.kind === "props") {
			const targetVar =
				step.isFirstRun && obj.depth > 0 && !nestedObjVars.has(obj) ?
					`_x${obj.id}`
				:	obj.varName
			const cLeafStmts: string[] = []
			const sLeafStmts: string[] = []
			for (const leaf of step.leaves) {
				const emitted = emitStepLeafProp(
					leaf,
					targetVar,
					obj.path,
					obj.pre,
					state
				)
				if (!emitted) return undefined
				cLeafStmts.push(emitted.collect)
				sLeafStmts.push(emitted.summarize)
			}
			const cLeaves = cLeafStmts.join("\n")
			const sLeaves = sLeafStmts.join("\n")

			if (step.isFirstRun && obj.depth === 0) {
				const basisLeaf =
					obj.basisSite ?
						emitLeafPair(
							obj.path,
							obj.pre,
							"d",
							obj.basisSite.code,
							obj.basisSite.description,
							firstIssue
						)
					:	undefined
				const cHead =
					basisLeaf ?
						`if (!${fastObjectCondition("d")}) { ${basisLeaf.collect}; return }`
					:	""
				const sHead =
					basisLeaf ?
						firstIssue ?
							`if (!${fastObjectCondition("d")}) ${basisLeaf.summarize}`
						:	`if (!${fastObjectCondition("d")}) { ${basisLeaf.summarize}; return s }`
					:	""
				const cBody = `{\n${cHead}\n${cLeaves}\n}`
				const sBody = `{\n${sHead}\n${sLeaves}\n}`
				cCaseBodies.push(cBody)
				sCaseBodies.push(sBody)
				cCases.push(`${caseHeader} ${cBody}`)
				sCases.push(`${caseHeader} ${sBody}`)
			} else if (step.isFirstRun) {
				const parentVar = obj.parent!.varName
				const keyLit = JSON.stringify(obj.key!)
				const xVar = `_x${obj.id}`
				const assignVar =
					nestedObjVars.has(obj) ? `${obj.varName} = ${xVar}; ` : ""
				const basisLeaf =
					obj.basisSite ?
						emitLeafPair(
							obj.path,
							obj.pre,
							xVar,
							obj.basisSite.code,
							obj.basisSite.description,
							firstIssue
						)
					:	undefined
				const wrapParent = (inner: string) =>
					parentVar === "d" ?
						`{ ${inner} }`
					:	`if (${parentVar} !== void 0) { ${inner} }`
				if (obj.optional) {
					const cInner =
						basisLeaf ?
							`const ${xVar} = ${parentVar}${writeAccess(obj.key!)}; if (${xVar} !== void 0 || ${keyLit} in ${parentVar}) { if (!${fastObjectCondition(xVar)}) ${basisLeaf.collect} else { ${assignVar}${cLeaves} } }`
						:	`const ${xVar} = ${parentVar}${writeAccess(obj.key!)}; if (${xVar} !== void 0 || ${keyLit} in ${parentVar}) { ${assignVar}${cLeaves} }`
					const sInner =
						basisLeaf ?
							`const ${xVar} = ${parentVar}${writeAccess(obj.key!)}; if (${xVar} !== void 0 || ${keyLit} in ${parentVar}) { if (!${fastObjectCondition(xVar)}) ${basisLeaf.summarize} else { ${assignVar}${sLeaves} } }`
						:	`const ${xVar} = ${parentVar}${writeAccess(obj.key!)}; if (${xVar} !== void 0 || ${keyLit} in ${parentVar}) { ${assignVar}${sLeaves} }`
					const cBody = wrapParent(cInner)
					const sBody = wrapParent(sInner)
					cCaseBodies.push(cBody)
					sCaseBodies.push(sBody)
					cCases.push(`${caseHeader} ${cBody}`)
					sCases.push(`${caseHeader} ${sBody}`)
				} else {
					const missingLeaf = emitLeafPair(
						obj.path,
						obj.pre,
						parentVar,
						"required",
						obj.missingDesc,
						firstIssue
					)
					const cInner =
						basisLeaf ?
							`const ${xVar} = ${parentVar}${writeAccess(obj.key!)}; if (!${fastObjectCondition(xVar)}) { if (${xVar} === void 0 && !(${keyLit} in ${parentVar})) ${missingLeaf.collect} else ${basisLeaf.collect} } else { ${assignVar}${cLeaves} }`
						:	`const ${xVar} = ${parentVar}${writeAccess(obj.key!)}; if (${xVar} === void 0 && !(${keyLit} in ${parentVar})) ${missingLeaf.collect} else { ${assignVar}${cLeaves} }`
					const sInner =
						basisLeaf ?
							`const ${xVar} = ${parentVar}${writeAccess(obj.key!)}; if (!${fastObjectCondition(xVar)}) { if (${xVar} === void 0 && !(${keyLit} in ${parentVar})) ${missingLeaf.summarize} else ${basisLeaf.summarize} } else { ${assignVar}${sLeaves} }`
						:	`const ${xVar} = ${parentVar}${writeAccess(obj.key!)}; if (${xVar} === void 0 && !(${keyLit} in ${parentVar})) ${missingLeaf.summarize} else { ${assignVar}${sLeaves} }`
					const cBody = wrapParent(cInner)
					const sBody = wrapParent(sInner)
					cCaseBodies.push(cBody)
					sCaseBodies.push(sBody)
					cCases.push(`${caseHeader} ${cBody}`)
					sCases.push(`${caseHeader} ${sBody}`)
				}
			} else {
				const guard = obj.depth === 0 ? "" : `if (${obj.varName} !== void 0) `
				const cBody = `${guard}{\n${cLeaves}\n}`
				const sBody = `${guard}{\n${sLeaves}\n}`
				cCaseBodies.push(cBody)
				sCaseBodies.push(sBody)
				cCases.push(`${caseHeader} ${cBody}`)
				sCases.push(`${caseHeader} ${sBody}`)
			}
		} else {
			const kVar = `_k${state.varId++}`
			const uCode = emitUndeclaredCode(obj, obj.varName, kVar, firstIssue)
			const guard = obj.depth === 0 ? "" : `if (${obj.varName} !== void 0) `
			const cBody = `${guard}{\n${uCode.collect}\n}`
			const sBody = `${guard}{\n${uCode.summarize}\n}`
			cCaseBodies.push(cBody)
			sCaseBodies.push(sBody)
			cCases.push(`${caseHeader} ${cBody}`)
			sCases.push(`${caseHeader} ${sBody}`)
		}
	}

	const declPrefix = objDecls.length ? `${objDecls.join("\n")}\n` : ""
	const sumHeader = firstIssue ? "" : 'let s = ""\n'
	const sumFooter = firstIssue ? 'return ""' : "return s"
	const rawFullCollect = `(d, list, _st) => {\n${declPrefix}switch (_st) {\n${cCases.join("\n")}\n}\n}`
	const rawFullSummarize = `(d, stop, _st) => {\n${sumHeader}${declPrefix}switch (_st) {\n${sCases.join("\n")}\n}\n${sumFooter}\n}`

	let rawCollect = rawFullCollect
	let rawSummarize = rawFullSummarize

	// Hot/cold split when strict single-undeclared-key steps exist so the small
	// outer dispatcher inlines into firstIssue and FastUnread.get _ / summary
	let undeclaredPrefixes: string | undefined
	if (undeclaredSteps.length) {
		const cHotBranches: string[] = []
		const sHotBranches: string[] = []
		const lastStep = steps[steps.length - 1]
		let hasDefaultRem = false
		const maxSingle = Math.max(...undeclaredSteps.map(u => u.singleStepId))
		const prefixSlots: string[] = Array.from(
			{ length: maxSingle + 1 },
			() => "void 0"
		)
		for (const u of undeclaredSteps) {
			const { obj } = u
			const uExpected = obj.undeclaredSite?.description ?? "removed"
			const uMsg = messageOf({ code: "undeclared", expected: uExpected })
			const isDefaultRem = uExpected === "removed" && uMsg === "must be removed"
			const isDefaultMsg = uMsg === "must be removed"
			const uTail = ` ${uMsg}`
			const chain = chainAccessOf(obj)
			const uPath: PathSeg[] = [...obj.path, { kind: "idx", varName: "_uk" }]
			if (isDefaultRem) {
				hasDefaultRem = true
				const keys = obj.path.map(seg => (seg.kind === "lit" ? seg.key : ""))
				if (keys.length === 1)
					prefixSlots[u.singleStepId] = JSON.stringify(keys[0])
				else if (keys.length > 1)
					prefixSlots[u.singleStepId] = JSON.stringify(keys)
			}
			const nextStep = u.stepId + 1
			const hasNext = !firstIssue && nextStep <= steps.length
			const nextIsRootUndeclared =
				hasNext &&
				nextStep === steps.length &&
				lastStep.kind === "undeclared" &&
				lastStep.obj.depth === 0

			let cAfter = "return"
			let cNullBody = ""
			let sAfter = firstIssue ? 'return ""' : "return s"
			if (hasNext) {
				if (nextIsRootUndeclared) {
					const tailU = emitUndeclaredCode(lastStep.obj, "d", "_rk", firstIssue)
					const tailCollectList = tailU.collect.replace(
						/\{ const _e = (\{[^}]+\}); if \(!list\) return _e; list\.push\(_e\) \}/g,
						"list.push($1)"
					)
					cAfter = `${tailCollectList}\nreturn`
					const rootDeclaredCases = lastStep.obj.structure.props
						.filter(p => typeof p.key === "string")
						.map(p => `case ${JSON.stringify(p.key)}:`)
						.join(" ")
					const rootSkip =
						rootDeclaredCases ?
							`switch (_rk) { ${rootDeclaredCases} continue }`
						:	""
					const rootExpected =
						lastStep.obj.undeclaredSite?.description ?? "removed"
					const rootMsg = messageOf({
						code: "undeclared",
						expected: rootExpected
					})
					const rootIsDefaultMsg = rootMsg === "must be removed"
					const rootTail = ` ${rootMsg}`
					cNullBody = `let _e1, _l; for (const _rk in d) { ${rootSkip} if (!Object.prototype.hasOwnProperty.call(d, _rk)) continue; const _re = { code: "undeclared", path: [_rk], data: d[_rk], expected: ${JSON.stringify(rootExpected)}, message: ${JSON.stringify(rootMsg)} }; if (_e1 === void 0) _e1 = _re; else { if (_l === void 0) _l = [_e, _e1]; _l.push(_re) } } return _l !== void 0 ? _l : _e1 !== void 0 ? [_e, _e1] : [_e]`
					const sAppend =
						rootIsDefaultMsg ?
							`s += runtime.uNlRem(_rk)`
						:	`s += "\\n" + runtime.uHead(_rk) + ${JSON.stringify(rootTail)}`
					sAfter =
						firstIssue ?
							`${tailU.summarize}\nreturn ""`
						:	`for (const _rk in d) { ${rootSkip} if (!Object.prototype.hasOwnProperty.call(d, _rk)) continue; ${sAppend} }\nreturn s`
				} else {
					cAfter = `return _fcFull(d, list, ${nextStep})`
					cNullBody = `const _l = [_e]; _fcFull(d, _l, ${nextStep}); return _l`
					sAfter =
						firstIssue ?
							`return _fzFull(d, stop, ${nextStep})`
						:	`const _t = _fzFull(d, stop, ${nextStep}); return _t ? (s ? s + "\\n" + _t : _t) : s`
				}
			}

			const matchStepId = hasNext ? u.singleStepId : -u.singleStepId
			const valExpr = isDefaultRem ? "_o[_uk]" : `${chain}[_uk]`
			// Default-removal single undeclared steps always pass _o !== undefined,
			// so FastUnread.get _() / firstIssue handle terminal (!hasNext) directly
			// via undeclaredIssueOf, and non-terminal (hasNext) always passes list=null.
			if (!isDefaultRem) {
				cHotBranches.push(
					`if (_st === ${matchStepId}) {\nconst _e = { code: "undeclared", path: ${pathLiteral(uPath)}, data: ${valExpr}, expected: ${JSON.stringify(uExpected)}, message: ${JSON.stringify(uMsg)} }\nif (list === void 0) return _e\n${cNullBody ? `if (list === null) { ${cNullBody} }\n` : ""}list.push(_e)\n${cAfter}\n}`
				)
			} else if (hasNext) {
				cHotBranches.push(
					`if (_st === ${matchStepId}) {\nconst _e = { code: "undeclared", path: ${pathLiteral(uPath)}, data: _o[_uk], expected: "removed", message: "must be removed" }\n${cNullBody}\n}`
				)
			}
			const tail = obj.pre.staticTail
			const sLine =
				tail ?
					isDefaultMsg ? `${JSON.stringify(tail)} + runtime.uDotRem(_uk)`
					:	`${JSON.stringify(tail)} + runtime.uDot(_uk) + ${JSON.stringify(uTail)}`
				: isDefaultMsg ? `runtime.uHeadRem(_uk)`
				: `runtime.uHead(_uk) + ${JSON.stringify(uTail)}`
			if (firstIssue || !hasNext)
				sHotBranches.push(`if (_st === ${matchStepId}) return ${sLine}`)
			else {
				sHotBranches.push(
					`if (_st === ${matchStepId}) {\nlet s = ${sLine}\n${sAfter}\n}`
				)
			}
		}
		if (hasDefaultRem) undeclaredPrefixes = `[${prefixSlots.join(", ")}]`
		if (cHotBranches.length)
			rawCollect = `(() => {\nconst _fcFull = ${rawFullCollect}\nreturn (d, list, _st, _uk, _o) => {\n${cHotBranches.join("\n")}\nreturn _fcFull(d, list, _st)\n}\n})()`
		rawSummarize = `(() => {\nconst _fzFull = ${rawFullSummarize}\nreturn (d, stop, _st, _uk) => {\n${sHotBranches.join("\n")}\nreturn _fzFull(d, stop, _st)\n}\n})()`
	} else if (termSingleLeaf) {
		const lastObj = termSingleLeaf.obj
		const leaf = termSingleLeaf.leaves[0]
		const prop = leaf.prop
		const keyLit = JSON.stringify(leaf.key)
		const propPath: PathSeg[] = [
			...lastObj.path,
			{ kind: "lit", key: leaf.key }
		]
		const propPre = appendKeyPrefix(lastObj.pre, leaf.key)
		const simpleLeaf = singleLeafSiteOf(prop.value)!
		const missingDesc = missingDescriptionOf(issueSiteOf(prop.failSite))!
		const missMsg = messageOf({ code: "required", expected: missingDesc })
		const valMsg = messageOf({
			code: simpleLeaf.code,
			expected: simpleLeaf.description
		})
		const pathLit = pathLiteral(propPath)
		const missExp = JSON.stringify(missingDesc)
		const valExp =
			simpleLeaf.description === undefined ?
				"void 0"
			:	JSON.stringify(simpleLeaf.description)
		const missLine =
			propPre.staticTail ? `${propPre.staticTail} ${missMsg}` : missMsg
		const valLine =
			propPre.staticTail ? `${propPre.staticTail} ${valMsg}` : valMsg
		const propFastGuard = cheapAllowsCond(prop.value, "_v", false)!
		const chain = chainAccessOf(lastObj)
		const objInit =
			lastObj.depth === 0 ? "" : `const ${lastObj.varName} = ${chain}\n`
		const guard =
			lastObj.depth === 0 ? "" : `if (${lastObj.varName} !== void 0) `
		const cBody = `${guard}{\nconst _v = ${lastObj.varName}${writeAccess(leaf.key)}\nif (!(${propFastGuard})) return _v === void 0 && !(${keyLit} in ${lastObj.varName}) ? { code: "required", path: ${pathLit}, data: ${lastObj.varName}, expected: ${missExp}, message: ${JSON.stringify(missMsg)} } : { code: ${JSON.stringify(simpleLeaf.code)}, path: ${pathLit}, data: _v, expected: ${valExp}, message: ${JSON.stringify(valMsg)} }\n}`
		const sBody = `${guard}{\nconst _v = ${lastObj.varName}${writeAccess(leaf.key)}\nif (!(${propFastGuard})) return _v === void 0 && !(${keyLit} in ${lastObj.varName}) ? ${JSON.stringify(missLine)} : ${JSON.stringify(valLine)}\n}\nreturn ""`
		rawCollect = `(() => {\nconst _fcFull = ${rawFullCollect}\nconst _fcLast = d => {\n${objInit}${cBody}\n}\nreturn (d, list, _st) => _st === -${termSingleLeaf.stepId} ? _fcLast(d) : _fcFull(d, list, _st)\n})()`
		rawSummarize = `(() => {\nconst _fzFull = ${rawFullSummarize}\nconst _fzLast = d => {\n${objInit}${sBody}\n}\nreturn (d, stop, _st) => _st === -${termSingleLeaf.stepId} ? _fzLast(d) : _fzFull(d, stop, _st)\n})()`
	} else {
		// Split last terminal leaf step into its own tiny function so TurboFan
		// inlines it into FastUnread.get _() / firstIssue / summary
		const lastStep = steps[steps.length - 1]
		if (
			lastStep.kind === "props" &&
			lastStep.leaves.length === 1 &&
			lastStep.obj.depth <= 1
		) {
			const lastIdx = steps.length - 1
			const lastObj = lastStep.obj
			const chain = chainAccessOf(lastObj)
			const objInit =
				lastObj.depth === 0 ? "" : `const ${lastObj.varName} = ${chain}\n`
			rawCollect = `(() => {\nconst _fcFull = ${rawFullCollect}\nconst _fcLast = (d, list) => {\n${objInit}${cCaseBodies[lastIdx]}\n}\nreturn (d, list, _st) => _st === ${lastStep.stepId} ? _fcLast(d, list) : _fcFull(d, list, _st)\n})()`
			rawSummarize = `(() => {\nconst _fzFull = ${rawFullSummarize}\nconst _fzLast = (d, stop) => {\n${sumHeader}${objInit}${sCaseBodies[lastIdx]}\n${sumFooter}\n}\nreturn (d, stop, _st) => _st === ${lastStep.stepId} ? _fzLast(d, stop) : _fzFull(d, stop, _st)\n})()`
		}
	}

	const lifted = new Set<string>()
	const runtimeRe = /\bruntime\.([A-Za-z_$][\w$]*)\b/g

	// For errors: "first" strict objects whose undeclared steps use the default
	// message, inline the root check directly into the validator function and
	// pass literal paths into unreadFastFirstUndeclaredAt — eliminating the _ck0
	// wrapper layer, module-global fastKey/fastOwner slots, and walkers.p lookup.
	const canDirectFirst =
		allowDirectFirst &&
		firstIssue &&
		undeclaredSteps.length > 0 &&
		undeclaredSteps.every(u => {
			const expected = u.obj.undeclaredSite?.description ?? "removed"
			return (
				expected === "removed" &&
				messageOf({ code: "undeclared", expected }) === "must be removed"
			)
		})

	let rawDirectChildDefs = ""
	let rawDirectHelpersUnconf = ""
	let rawDirectHelpersConf = ""
	let rawDirectRootUnconf = ""
	let rawDirectRootConf = ""
	if (canDirectFirst) {
		const childDefs: string[] = []
		let usesRootStep = false
		let usesRootChild = false
		let usesRootUndeclared = false
		const buildDirectObj = (
			obj: StepObj,
			isRoot: boolean,
			unconfigured: boolean
		): string => {
			if (!isRoot) {
				for (const item of obj.items) {
					if (item.kind === "child")
						buildDirectObj(item.child, false, unconfigured)
				}
			}
			const failStep = (st: number): string => {
				if (isRoot) {
					usesRootStep = true
					return `_f1(d, ${st}, args)`
				}
				return `runtime.unreadFastFirstAt(_fw, _root, ${st})`
			}
			const finish = (v: string): string =>
				unconfigured ?
					`args.length ? _fc(${v}, args) : ${v}`
				:	`_fc(${v}, args)`
			const lines: string[] = [
				`switch (d) { case null: case undefined: return ${failStep(obj.firstStep)} }`
			]
			const firstReq = obj.structure.inOrder.find(
				p => !p.is("optional") && typeof p.key === "string"
			)
			if (firstReq && typeof firstReq.key === "string")
				lines.push(`d${writeAccess(firstReq.key)}`)
			const needsVarV = obj.items.some(
				item => item.kind === "leaf" && item.ckCond.includes("_v = ")
			)
			if (needsVarV) lines.push("var _v")
			const objPropSteps = steps.filter(
				(e): e is Extract<StepEntry, { kind: "props" }> =>
					e.kind === "props" && e.obj === obj
			)
			let propStepIdx = 0
			let itemIdx = 0
			const firstRunStep = objPropSteps[propStepIdx++]
			const firstConds: string[] = [fastObjectCondition("d")]
			for (const leaf of firstRunStep.leaves) firstConds.push(leaf.ckCond)
			lines.push(
				`if (!(${firstConds.join(" && ")})) return ${failStep(obj.firstStep)}`
			)
			itemIdx += firstRunStep.leaves.length
			while (itemIdx < obj.items.length) {
				const item = obj.items[itemIdx]
				if (item.kind === "child") {
					if (isRoot) usesRootChild = true
					const acc = `d${writeAccess(item.key)}`
					const childCk = item.child.ckName
					const rootArg = isRoot ? "d" : "_root"
					const onChildFail = isRoot ? finish("_r") : "_r"
					if (item.prop.is("optional")) {
						const keyLit = JSON.stringify(item.key)
						lines.push(
							`{ const _c = ${acc}; if (_c !== void 0 || ${keyLit} in d) { const _r = ${childCk}(_c, ${rootArg}); if (_r !== void 0) return ${onChildFail} } }`
						)
					} else {
						lines.push(
							`{ const _r = ${childCk}(${acc}, ${rootArg}); if (_r !== void 0) return ${onChildFail} }`
						)
					}
					itemIdx++
				} else {
					const runStep = objPropSteps[propStepIdx++]
					const runConds = runStep.leaves.map(l => l.ckCond)
					const retId =
						termSingleLeaf && runStep.stepId === termSingleLeaf.stepId ?
							-runStep.stepId
						:	runStep.stepId
					lines.push(
						`if (!(${runConds.join(" && ")})) return ${failStep(retId)}`
					)
					itemIdx += runStep.leaves.length
				}
			}
			if (obj.undeclaredStep !== undefined && obj.singleStep !== undefined) {
				const declaredCases = obj.structure.props
					.filter(p => typeof p.key === "string")
					.map(p => `case ${JSON.stringify(p.key)}:`)
					.join(" ")
				const skipDeclared =
					declaredCases ? `switch (_k) { ${declaredCases} continue }` : ""
				const uPathLit = pathLiteral([
					...obj.path,
					{ kind: "idx", varName: "_k" }
				])
				if (isRoot) {
					usesRootUndeclared = true
					lines.push(
						`for (const _k in d) { ${skipDeclared} if (Object.prototype.hasOwnProperty.call(d, _k)) return _fu(d, -${obj.singleStep}, ${uPathLit}, _k, args) }`
					)
				} else {
					lines.push(
						`for (const _k in d) { ${skipDeclared} if (Object.prototype.hasOwnProperty.call(d, _k)) return runtime.unreadFastFirstUndeclaredAt(_fw, _root, -${obj.singleStep}, ${uPathLit}, _k, d) }`
					)
				}
			}
			if (isRoot) {
				lines.push("return d")
				return `(d, ...args) => {\n${lines.join("\n")}\n}`
			}
			childDefs.push(`${obj.ckName} = (d, _root) => {\n${lines.join("\n")}\n}`)
			return ""
		}
		for (const item of rootObj.items)
			if (item.kind === "child") buildDirectObj(item.child, false, true)
		rawDirectChildDefs = childDefs.join(", ")
		rawDirectRootUnconf = buildDirectObj(rootObj, true, true)
		rawDirectRootConf = buildDirectObj(rootObj, true, false)
		const buildHelpers = (unconfigured: boolean): string => {
			const parts: string[] = []
			const failArg = unconfigured ? "" : ", onFail"
			if (usesRootStep) {
				parts.push(
					`_f1 = (d, st, a) => runtime.unreadFastFirst(_fw, d, st, a[0], a[1]${failArg})`
				)
			}
			if (usesRootChild) {
				parts.push(
					`_fc = (r, a) => runtime.finishFast(r, a[0], a[1]${failArg})`
				)
			}
			if (usesRootUndeclared) {
				parts.push(
					unconfigured ?
						`_fu = (d, st, p, k, a) => { const r = runtime.unreadFastFirstUndeclaredAt(_fw, d, st, p, k, d); return a.length ? runtime.finishFast(r, a[0], a[1]) : r }`
					:	`_fu = (d, st, p, k, a) => runtime.finishFast(runtime.unreadFastFirstUndeclaredAt(_fw, d, st, p, k, d), a[0], a[1], onFail)`
				)
			}
			return parts.join(", ")
		}
		rawDirectHelpersUnconf = buildHelpers(true)
		rawDirectHelpersConf = buildHelpers(false)
	}

	if (canDirectFirst) {
		for (const src of [
			rawDirectChildDefs,
			rawDirectHelpersUnconf,
			rawDirectHelpersConf,
			rawDirectRootUnconf,
			rawDirectRootConf
		])
			for (const [, name] of src.matchAll(runtimeRe)) lifted.add(name)
	} else
		for (const [, name] of rawStepCheck.matchAll(runtimeRe)) lifted.add(name)
	for (const [, name] of rawCollect.matchAll(runtimeRe)) lifted.add(name)
	for (const [, name] of rawSummarize.matchAll(runtimeRe)) lifted.add(name)
	const locals = [...lifted]
		.map(name => `_r_${name} = runtime.${name}`)
		.join(", ")
	const lift = (src: string) =>
		lifted.size ?
			src.replace(runtimeRe, (_, name: string) => `_r_${name}`)
		:	src

	const directFirst: DirectFirstApply | undefined =
		canDirectFirst ?
			{
				build: unconfigured => {
					const helpers = lift(
						unconfigured ? rawDirectHelpersUnconf : rawDirectHelpersConf
					)
					const children = lift(rawDirectChildDefs)
					return {
						defs: [children, helpers].filter(Boolean).join(", "),
						apply: lift(unconfigured ? rawDirectRootUnconf : rawDirectRootConf)
					}
				}
			}
		:	undefined

	return {
		stepCheck: canDirectFirst ? undefined : lift(rawStepCheck),
		directFirst,
		collect: lift(rawCollect),
		summarize: lift(rawSummarize),
		undeclaredPrefixes: canDirectFirst ? undefined : undeclaredPrefixes,
		usesUndeclared: undeclaredSteps.length > 0,
		startIdx: false,
		locals
	}
}

export const writeFastApply = (
	root: BaseRoot,
	firstIssue: boolean,
	allowsElName?: string,
	allowStepCheck = true,
	allowDirectFirst = false
): FastApply | undefined => {
	if (
		root.tfs ||
		root.hasAlias ||
		root.allowsCtx ||
		isRefinedPattern(root) ||
		!hasDefaultErrorConfig(root)
	)
		return undefined

	if (!allowsElName && allowStepCheck) {
		const stepFast = writeStepObjectFastApply(
			root,
			firstIssue,
			allowDirectFirst
		)
		if (stepFast) return stepFast
	}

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
