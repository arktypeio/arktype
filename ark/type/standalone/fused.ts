import {
	hasArkKind,
	madeMorphs,
	type BaseNode,
	type BaseRoot,
	type IntersectionNode,
	type StructureNode
} from "@ark/schema"
import { isDotAccessible } from "@ark/util"
import {
	failsUndefined,
	isLiteralDefault,
	isObjectCheck,
	writeAccess
} from "./combinators.ts"
import { isNumericParseMorph } from "./direct.ts"
import { isKeyword, raisesNothing } from "./sites.ts"
import { runtimePathsByValue } from "./values.ts"

const isFailingMorphNode = (node: BaseNode): boolean => {
	if (node.is("optional") && node.hasDef()) return !isLiteralDefault(node)
	if (node.is("sequence") && node.defaultables?.length) return true
	if (!node.is("morph")) return false
	if (node.head?.tfs) return true
	const steps = node.travMorphs.slice(node.head ? 1 : 0)
	if (steps.length !== 1) return true
	const step = steps[0]
	return (
		hasArkKind(step, "root") ||
		madeMorphs.has(step as never) ||
		!isKeyword(step) ||
		!node.contextFree[node.head ? 1 : 0]
	)
}

// true when any morph or default in root can fail after Allows passes (or reads ctx / recurses)
export const reachesFailingMorph = (root: BaseRoot): boolean => {
	if (!root.hasMorph) return false
	if (root.hasAlias) return true
	return (
		isFailingMorphNode(root) ||
		root.selectReferences(isFailingMorphNode).length > 0
	)
}

const serializePrimitiveLit = (v: unknown): string | undefined => {
	if (v === undefined) return "void 0"
	if (v === null || typeof v === "boolean" || typeof v === "string")
		return JSON.stringify(v)
	if (typeof v === "number") {
		if (Number.isNaN(v)) return undefined
		return Object.is(v, -0) ? "-0" : `${v}`
	}
	if (typeof v === "bigint") return `${v}n`
	return undefined
}

const isVariadicArrayNode = (node: IntersectionNode): boolean =>
	!!node.basis?.is("proto") &&
	node.basis.proto === Array &&
	!!node.structure?.sequence?.variadic &&
	!node.structure.props.length &&
	!node.structure.index &&
	!node.structure.sequence.prefix &&
	!node.structure.sequence.optionals &&
	!node.structure.sequence.defaultables &&
	!node.inner.predicate?.length &&
	node.preStruct.every(c => c.is("minLength") || c.is("maxLength"))

const runtimeExprFor = (value: unknown): string | undefined =>
	runtimePathsByValue.get(value)

const inlineCondOf = (
	node: BaseRoot,
	v: string,
	allowMultiRead = false
): string | undefined => {
	if (node.tfs || node.hasAlias) return undefined
	if (node.is("domain")) {
		const d = node.domain
		if (d === "string") return `typeof ${v} === "string"`
		if (d === "number") return `Number.isFinite(${v})`
		if (d === "bigint") return `typeof ${v} === "bigint"`
		if (d === "symbol") return `typeof ${v} === "symbol"`
		if (d === "object")
			return `${v} !== null && (typeof ${v} === "object" || typeof ${v} === "function")`
		return undefined
	}
	if (node.is("proto")) {
		if (node.proto === Array) return `Array.isArray(${v})`
		if (node.proto === Date)
			return `${v} instanceof Date && runtime.isValidDate(${v})`
		return undefined
	}
	if (node.is("unit")) {
		if (typeof node.unit === "number" && Object.is(node.unit, -0))
			return undefined
		const lit = serializePrimitiveLit(node.unit)
		return lit !== undefined ? `${v} === ${lit}` : undefined
	}
	if (node.is("union")) {
		if (
			node.branches.length === 2 &&
			node.branches.every(b => b.is("unit") && typeof b.unit === "boolean")
		) {
			return allowMultiRead ?
					`(${v} === true || ${v} === false)`
				:	`typeof ${v} === "boolean"`
		}
		const parts: string[] = []
		for (const branch of node.branches) {
			const c = inlineCondOf(branch, v, allowMultiRead)
			if (!c) return undefined
			parts.push(c)
		}
		return `(${parts.join(" || ")})`
	}
	if (node.is("intersection")) {
		if (node.structure) return undefined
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
				:	inlineCondOf(node.basis, v, allowMultiRead)
			if (!bc) return undefined
			parts.push(bc)
		}
		for (const child of node.preStruct) {
			if (child.is("min")) {
				const { rule, exclusive } = child.inner as {
					rule: number
					exclusive?: true
				}
				parts.push(`${v} ${exclusive ? ">" : ">="} ${rule}`)
			} else if (child.is("max")) {
				const { rule, exclusive } = child.inner as {
					rule: number
					exclusive?: true
				}
				parts.push(`${v} ${exclusive ? "<" : "<="} ${rule}`)
			} else if (child.is("minLength")) {
				const { rule, exclusive } = child.inner as {
					rule: number
					exclusive?: true
				}
				parts.push(`${v}.length ${exclusive ? ">" : ">="} ${rule}`)
			} else if (child.is("maxLength")) {
				const { rule, exclusive } = child.inner as {
					rule: number
					exclusive?: true
				}
				parts.push(`${v}.length ${exclusive ? "<" : "<="} ${rule}`)
			} else if (child.is("exactLength")) {
				const { rule } = child.inner as { rule: number }
				parts.push(`${v}.length === ${rule}`)
			} else if (child.is("divisor")) {
				const { rule } = child.inner as { rule: number }
				parts.push(`${v} % ${rule} === 0`)
			} else if (child.is("pattern")) {
				const re = child.instance
				if (re.global || re.sticky) return undefined
				parts.push(`${re.toString()}.test(${v})`)
			} else return undefined
		}
		if (node.inner.predicate) {
			for (const pred of node.inner.predicate) {
				if (!isKeyword(pred.predicate) || !raisesNothing(pred.predicate))
					return undefined
				const ref = runtimeExprFor(pred.predicate)
				if (!ref) return undefined
				parts.push(`${ref}(${v})`)
			}
		}
		return parts.length ? `(${parts.join(" && ")})` : "true"
	}
	return undefined
}

type FusedBuilder = {
	fns: string[]
	byNode: Map<BaseRoot, string>
	byCopyNode: Map<BaseRoot, string>
}

type InlinedFlatObj = {
	stmts: string
	lit?: string | undefined
}

// inline a simple flat fused object (required or defaulted-literal props only,
// dot-accessible keys, no nested arrays/objects) directly into a parent or loop
// to avoid a function call and dDis sentinel check per element/nested object
const tryInlineFusedFlatObj = (
	node: BaseRoot,
	srcExpr: string,
	prefix: string,
	outExpr?: string
): InlinedFlatObj | undefined => {
	if (
		!node.tfs ||
		node.hasAlias ||
		!node.is("intersection") ||
		!node.structure ||
		node.preStruct.length ||
		node.inner.predicate?.length ||
		(node.basis && !isObjectCheck(node.basis))
	)
		return undefined
	const s = node.structure
	if (s.handlesUndeclared !== "delete" || s.index || s.sequence)
		return undefined
	const props = s.inOrder
	if (props.length > 8) return undefined
	let singleNumMorphIdx = -1
	if (outExpr) {
		for (let i = 0; i < props.length; i++) {
			const p = props[i]
			if (!p.is("optional") && isNumericParseMorph(p.value)) {
				if (singleNumMorphIdx !== -1) {
					singleNumMorphIdx = -1
					break
				}
				singleNumMorphIdx = i
			}
		}
	}
	const dVar = `${prefix}d`
	const p0 = props[0]
	const hoist0 =
		!!p0 &&
		!p0.is("optional") &&
		typeof p0.key === "string" &&
		isDotAccessible(p0.key)
	const stmts: string[] = [
		`const ${dVar} = ${srcExpr}; switch (${dVar}) { case null: case undefined: return runtime.dDis; }`,
		hoist0 ?
			`const ${prefix}r0 = ${dVar}.${p0.key as string}; if (Object.getPrototypeOf(${dVar}) !== Object.prototype) return runtime.dDis;`
		:	`if (Object.getPrototypeOf(${dVar}) !== Object.prototype) return runtime.dDis;`
	]
	const fields: string[] = []
	let numMorphSrc = ""
	for (let i = 0; i < props.length; i++) {
		const prop = props[i]
		const key = prop.key
		if (
			typeof key !== "string" ||
			key in Object.prototype ||
			!isDotAccessible(key)
		)
			return undefined
		const v = i === 0 && hoist0 ? `${prefix}r0` : `${prefix}${i}`
		const read = i === 0 && hoist0 ? `${prefix}r0` : `${dVar}.${key}`
		if (!prop.is("optional")) {
			if (!failsUndefined(prop.value)) {
				stmts.push(
					`if (!(${JSON.stringify(key)} in ${dVar})) return runtime.dDis;`
				)
			}
			if (isNumericParseMorph(prop.value)) {
				if (i === singleNumMorphIdx) {
					numMorphSrc = i === 0 && hoist0 ? `${prefix}r0` : `${prefix}${i}s`
					if (!(i === 0 && hoist0))
						stmts.push(`const ${numMorphSrc} = ${read};`)
					stmts.push(
						`if (typeof ${numMorphSrc} !== "string") return runtime.dDis;`
					)
					fields.push(`${key}: __NUM__`)
				} else {
					const mv = `${prefix}${i}`
					stmts.push(
						`const ${mv} = runtime.tryParseNumericOrUndef(${read}); if (${mv} === void 0) return runtime.dDis;`
					)
					fields.push(`${key}: ${mv}`)
				}
			} else if (prop.value.tfs) return undefined
			else {
				const cond = inlineCondOf(prop.value, v, true)
				if (!cond) return undefined
				if (i === 0 && hoist0)
					stmts.push(`if (!(${cond})) return runtime.dDis;`)
				else {
					stmts.push(
						`const ${v} = ${read}; if (!(${cond})) return runtime.dDis;`
					)
				}
				fields.push(`${key}: ${v}`)
			}
		} else if (prop.hasDef()) {
			if (!isLiteralDefault(prop)) return undefined
			const defLit = serializePrimitiveLit(prop.default)
			if (defLit === undefined) return undefined
			const holds =
				prop.defaultsUndefined ?
					`${read} !== void 0`
				:	`${JSON.stringify(key)} in ${dVar}`
			stmts.push(`let ${v} = ${defLit};`)
			if (isNumericParseMorph(prop.value)) {
				stmts.push(
					`if (${holds}) { ${v} = runtime.tryParseNumericOrUndef(${read}); if (${v} === void 0) return runtime.dDis; }`
				)
			} else if (prop.value.tfs) return undefined
			else {
				const cond = inlineCondOf(prop.value, v, true)
				if (!cond) return undefined
				stmts.push(
					`if (${holds}) { ${v} = ${read}; if (!(${cond})) return runtime.dDis; }`
				)
			}
			fields.push(`${key}: ${v}`)
		} else return undefined
	}
	if (singleNumMorphIdx !== -1 && outExpr) {
		// Separated 1..9-digit Smi fast path keeps the constructed object's numeric
		// field in Smi representation instead of widening to Double/Tagged via
		// tryParseNumericOrUndef's number | undefined return type.
		const litWith = (expr: string) =>
			`{ ${fields.join(", ").replace("__NUM__", expr)} }`
		const pfx = `${prefix}${singleNumMorphIdx}`
		const s = numMorphSrc
		const mv = pfx
		stmts.push(
			`const ${pfx}l = ${s}.length;`,
			`if (${pfx}l > 0 && ${pfx}l <= 9) {`,
			`const ${pfx}c0 = ${s}.charCodeAt(0) - 48;`,
			`if (${pfx}l === 1) { if (${pfx}c0 >>> 0 < 10) { ${outExpr} = ${litWith(`${pfx}c0`)}; continue; } }`,
			`else if ((${pfx}c0 - 1) >>> 0 < 9) {`,
			`const ${pfx}c1 = ${s}.charCodeAt(1) - 48;`,
			`if (${pfx}c1 >>> 0 < 10) {`,
			`let ${pfx}n = ${pfx}c0 * 10 + ${pfx}c1;`,
			`if (${pfx}l === 2) { ${outExpr} = ${litWith(`${pfx}n`)}; continue; }`,
			`let ${pfx}j = 2;`,
			`for (; ${pfx}j < ${pfx}l; ${pfx}j++) { const ${pfx}c = ${s}.charCodeAt(${pfx}j) - 48; if (${pfx}c >>> 0 > 9) break; ${pfx}n = ${pfx}n * 10 + ${pfx}c; }`,
			`if (${pfx}j === ${pfx}l) { ${outExpr} = ${litWith(`${pfx}n`)}; continue; }`,
			`}`,
			`}`,
			`}`,
			`const ${mv} = runtime.tryParseNumericOrUndef(${s}); if (${mv} === void 0) return runtime.dDis;`,
			`${outExpr} = ${litWith(mv)};`
		)
		return { stmts: stmts.join(" ") }
	}
	return { stmts: stmts.join(" "), lit: `{ ${fields.join(", ")} }` }
}

const alwaysCopiesEl = (el: BaseRoot): boolean =>
	el.is("intersection") &&
	!!el.structure &&
	el.structure.handlesUndeclared === "delete" &&
	!el.structure.index &&
	!el.structure.sequence

const emitFusedNode = (
	node: BaseRoot,
	b: FusedBuilder,
	inCopy = false
): string | undefined => {
	const cache = inCopy ? b.byCopyNode : b.byNode
	const existing = cache.get(node)
	if (existing) return existing
	if (!node.tfs || node.hasAlias) return undefined
	if (isNumericParseMorph(node)) return "runtime.dNumParse"
	if (!node.is("intersection")) return undefined
	if (isVariadicArrayNode(node)) {
		const el = node.structure!.sequence!.variadic!
		const deletes = node.structure!.handlesUndeclared === "delete"
		const copyArr = inCopy && deletes && failsUndefined(el)
		const ctorGuard = copyArr && el.tfs && alwaysCopiesEl(el)
		const rejects: string[] =
			ctorGuard ? ["d.constructor !== Array"]
			: copyArr ? ["Object.getPrototypeOf(d) !== Array.prototype"]
			: []
		for (const c of node.preStruct) {
			const { rule, exclusive } = c.inner as { rule: number; exclusive?: true }
			if (c.is("minLength"))
				rejects.push(`len ${exclusive ? "<=" : "<"} ${rule}`)
			else if (c.is("maxLength"))
				rejects.push(`len ${exclusive ? ">=" : ">"} ${rule}`)
		}
		const guard = `if (!Array.isArray(d)) return runtime.dDis; const len = d.length;${rejects.length ? ` if (${rejects.join(" || ")}) return runtime.dDis;` : ""}`
		let body: string
		if (el.tfs) {
			const emptyRet =
				ctorGuard ?
					"Object.getPrototypeOf(d) === Array.prototype ? [] : runtime.dDis"
				: copyArr ? "[]"
				: deletes ? "runtime.holdsOnlyIndices(d) ? d : runtime.dDis"
				: "d"
			const alloc =
				deletes && failsUndefined(el) ? "new Array(len)" : (
					"Array.prototype.slice.call(d)"
				)
			const inlined = tryInlineFusedFlatObj(el, "d[i]", "e", "out[i]")
			if (inlined) {
				const loopBody =
					inlined.lit ?
						`${inlined.stmts} out[i] = ${inlined.lit};`
					:	inlined.stmts
				body = `d => { ${guard} if (!len) return ${emptyRet}; const out = ${alloc}; for (let i = 0; i < len; i++) { ${loopBody} } return out; }`
			} else {
				const elFn = emitFusedNode(el, b, inCopy || deletes)
				if (!elFn) return undefined
				body = `d => { ${guard} if (!len) return ${emptyRet}; const out = ${alloc}; for (let i = 0; i < len; i++) { const v = ${elFn}(d[i]); if (v === runtime.dDis) return runtime.dDis; out[i] = v; } return out; }`
			}
		} else {
			if (!deletes) return undefined
			const elCond = inlineCondOf(el, "e", true)
			if (!elCond) return undefined
			body =
				copyArr ?
					`d => { ${guard} if (!len) return []; const out = new Array(len); for (let i = 0; i < len; i++) { const e = d[i]; if (!(${elCond})) return runtime.dDis; out[i] = e; } return out; }`
				:	`d => { ${guard} if (!runtime.holdsOnlyIndices(d)) return runtime.dDis; for (let i = 0; i < len; i++) { const e = d[i]; if (!(${elCond})) return runtime.dDis; } return d; }`
		}
		const name = `f${b.fns.length}`
		b.fns.push(`const ${name} = ${body}`)
		cache.set(node, name)
		return name
	}
	if (
		!node.structure ||
		node.preStruct.length ||
		node.inner.predicate?.length ||
		(node.basis && !isObjectCheck(node.basis))
	)
		return undefined
	return emitFusedDelStructure(node, node.structure, b, cache)
}

const emitFusedDelStructure = (
	node: BaseRoot,
	structure: StructureNode,
	b: FusedBuilder,
	cache: Map<BaseRoot, string>
): string | undefined => {
	if (
		structure.handlesUndeclared !== "delete" ||
		structure.index ||
		structure.sequence
	)
		return undefined
	const props = structure.inOrder
	const p0 = props[0]
	const hoist0 =
		!!p0 &&
		!p0.is("optional") &&
		typeof p0.key === "string" &&
		isDotAccessible(p0.key)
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
	const canSplitSingleOpt =
		optBeforeLast === 1 &&
		props.every(
			p =>
				typeof p.key === "string" &&
				!(p.key in Object.prototype) &&
				writeAccess(p.key) === `.${p.key}`
		)
	if (canSplitSingleOpt) {
		const preLit: string[] = []
		const postLit: string[] = []
		const tailWrites: string[] = []
		let optProp!: (typeof props)[number]
		for (let i = 0; i < props.length; i++) {
			const prop = props[i]
			const key = prop.key as string
			const v = `v${i}`
			const read = i === 0 && hoist0 ? "_r0" : `d.${key}`
			if (i === optSplitIdx) {
				optProp = prop
				continue
			}
			const holds =
				prop.is("optional") && prop.defaultsUndefined ?
					`${read} !== void 0`
				:	`${JSON.stringify(key)} in d`
			if (i > lastNonOptIdx) {
				if (isNumericParseMorph(prop.value)) {
					tailWrites.push(
						`if (${holds}) { const ${v} = runtime.tryParseNumericOrUndef(${read}); if (${v} === void 0) return runtime.dDis; r.${key} = ${v}; }`
					)
				} else if (prop.value.tfs) {
					const childFn = emitFusedNode(prop.value, b, true)
					if (!childFn) return undefined
					tailWrites.push(
						`if (${holds}) { const ${v} = ${childFn}(${read}); if (${v} === runtime.dDis) return runtime.dDis; r.${key} = ${v}; }`
					)
				} else {
					const cond = inlineCondOf(prop.value, v, true)
					if (!cond) return undefined
					tailWrites.push(
						`if (${holds}) { const ${v} = ${read}; if (!(${cond})) return runtime.dDis; r.${key} = ${v}; }`
					)
				}
				continue
			}
			if (!prop.is("optional")) {
				if (!failsUndefined(prop.value))
					stmts.push(`if (!(${JSON.stringify(key)} in d)) return runtime.dDis;`)
				if (isNumericParseMorph(prop.value)) {
					stmts.push(
						`const ${v} = runtime.tryParseNumericOrUndef(${read}); if (${v} === void 0) return runtime.dDis;`
					)
				} else if (prop.value.tfs) {
					const childFn = emitFusedNode(prop.value, b, true)
					if (!childFn) return undefined
					stmts.push(
						`const ${v} = ${childFn}(${read}); if (${v} === runtime.dDis) return runtime.dDis;`
					)
				} else {
					const cond = inlineCondOf(prop.value, v, true)
					if (!cond) return undefined
					stmts.push(
						`const ${v} = ${read}; if (!(${cond})) return runtime.dDis;`
					)
				}
			} else {
				if (!isLiteralDefault(prop)) return undefined
				const defLit = serializePrimitiveLit(prop.default)
				if (defLit === undefined) return undefined
				stmts.push(`let ${v} = ${defLit};`)
				if (isNumericParseMorph(prop.value)) {
					stmts.push(
						`if (${holds}) { ${v} = runtime.tryParseNumericOrUndef(${read}); if (${v} === void 0) return runtime.dDis; }`
					)
				} else if (prop.value.tfs) {
					const childFn = emitFusedNode(prop.value, b, true)
					if (!childFn) return undefined
					stmts.push(
						`if (${holds}) { ${v} = ${childFn}(${read}); if (${v} === runtime.dDis) return runtime.dDis; }`
					)
				} else {
					const cond = inlineCondOf(prop.value, v, true)
					if (!cond) return undefined
					stmts.push(
						`if (${holds}) { ${v} = ${read}; if (!(${cond})) return runtime.dDis; }`
					)
				}
			}
			if (i < optSplitIdx) preLit.push(`${key}: ${v}`)
			else postLit.push(`${key}: ${v}`)
		}
		const optKey = optProp.key as string
		const optRead = `d.${optKey}`
		const optHolds =
			optProp.is("optional") && optProp.defaultsUndefined ?
				`${optRead} !== void 0`
			:	`${JSON.stringify(optKey)} in d`
		const optV = `v${optSplitIdx}`
		let optCheck: string
		if (isNumericParseMorph(optProp.value))
			optCheck = `const ${optV} = runtime.tryParseNumericOrUndef(${optRead}); if (${optV} === void 0) return runtime.dDis;`
		else if (optProp.value.tfs) {
			const childFn = emitFusedNode(optProp.value, b, true)
			if (!childFn) return undefined
			optCheck = `const ${optV} = ${childFn}(${optRead}); if (${optV} === runtime.dDis) return runtime.dDis;`
		} else {
			const cond = inlineCondOf(optProp.value, optV, true)
			if (!cond) return undefined
			optCheck = `const ${optV} = ${optRead}; if (!(${cond})) return runtime.dDis;`
		}
		const withOpt = [...preLit, `${optKey}: ${optV}`, ...postLit].join(", ")
		const withoutOpt = [...preLit, ...postLit].join(", ")
		const finish =
			tailWrites.length ?
				`let r; if (${optHolds}) { ${optCheck} r = { ${withOpt} }; } else { r = { ${withoutOpt} }; } ${tailWrites.join(" ")} return r;`
			:	`if (${optHolds}) { ${optCheck} return { ${withOpt} }; } return { ${withoutOpt} };`
		const body = `d => { ${stmts.join(" ")} ${finish} }`
		const name = `f${b.fns.length}`
		b.fns.push(`const ${name} = ${body}`)
		cache.set(node, name)
		return name
	}
	let hasOptNoDef = false
	for (let i = 0; i < props.length; i++) {
		const prop = props[i]
		const key = prop.key
		if (typeof key !== "string" || key in Object.prototype) return undefined
		const access = writeAccess(key)
		const dot = access === `.${key}`
		const v =
			i === 0 && hoist0 && !isNumericParseMorph(prop.value) && !prop.value.tfs ?
				"_r0"
			:	`v${i}`
		const read = i === 0 && hoist0 ? "_r0" : `d${access}`
		const holds =
			prop.is("optional") && prop.defaultsUndefined ?
				`${read} !== void 0`
			:	`${JSON.stringify(key)} in d`
		if (!prop.is("optional")) {
			if (!failsUndefined(prop.value))
				stmts.push(`if (!(${JSON.stringify(key)} in d)) return runtime.dDis;`)
			if (isNumericParseMorph(prop.value)) {
				stmts.push(
					`const ${v} = runtime.tryParseNumericOrUndef(${read}); if (${v} === void 0) return runtime.dDis;`
				)
			} else if (prop.value.tfs) {
				const inlined =
					props.length <= 12 ?
						tryInlineFusedFlatObj(prop.value, read, `n${i}_`)
					:	undefined
				if (inlined) stmts.push(`${inlined.stmts} const ${v} = ${inlined.lit};`)
				else {
					const childFn = emitFusedNode(prop.value, b, true)
					if (!childFn) return undefined
					stmts.push(
						`const ${v} = ${childFn}(${read}); if (${v} === runtime.dDis) return runtime.dDis;`
					)
				}
			} else {
				const cond = inlineCondOf(prop.value, v, true)
				if (!cond) return undefined
				if (i === 0 && hoist0)
					stmts.push(`if (!(${cond})) return runtime.dDis;`)
				else {
					stmts.push(
						`const ${v} = ${read}; if (!(${cond})) return runtime.dDis;`
					)
				}
			}
			if (!hasOptNoDef && !writes.length && dot) literal.push(`${key}: ${v}`)
			else writes.push(`r${access} = ${v};`)
		} else if (prop.hasDef()) {
			if (!isLiteralDefault(prop)) return undefined
			const defLit = serializePrimitiveLit(prop.default)
			if (defLit === undefined) return undefined
			stmts.push(`let ${v} = ${defLit};`)
			if (isNumericParseMorph(prop.value)) {
				stmts.push(
					`if (${holds}) { ${v} = runtime.tryParseNumericOrUndef(${read}); if (${v} === void 0) return runtime.dDis; }`
				)
			} else if (prop.value.tfs) {
				const childFn = emitFusedNode(prop.value, b, true)
				if (!childFn) return undefined
				stmts.push(
					`if (${holds}) { ${v} = ${childFn}(${read}); if (${v} === runtime.dDis) return runtime.dDis; }`
				)
			} else {
				const cond = inlineCondOf(prop.value, v, true)
				if (!cond) return undefined
				stmts.push(
					`if (${holds}) { ${v} = ${read}; if (!(${cond})) return runtime.dDis; }`
				)
			}
			if (!hasOptNoDef && !writes.length && dot) literal.push(`${key}: ${v}`)
			else writes.push(`r${access} = ${v};`)
		} else {
			hasOptNoDef = true
			if (isNumericParseMorph(prop.value)) {
				writes.push(
					`if (${holds}) { const ${v} = runtime.tryParseNumericOrUndef(${read}); if (${v} === void 0) return runtime.dDis; r${access} = ${v}; }`
				)
			} else if (prop.value.tfs) {
				const childFn = emitFusedNode(prop.value, b, true)
				if (!childFn) return undefined
				writes.push(
					`if (${holds}) { const ${v} = ${childFn}(${read}); if (${v} === runtime.dDis) return runtime.dDis; r${access} = ${v}; }`
				)
			} else {
				const cond = inlineCondOf(prop.value, v, true)
				if (!cond) return undefined
				writes.push(
					`if (${holds}) { const ${v} = ${read}; if (!(${cond})) return runtime.dDis; r${access} = ${v}; }`
				)
			}
		}
	}
	let build: string
	if (!writes.length && literal.length) {
		// V8 boxes a field first written a double (e.g. Number.MAX_VALUE), so
		// prefilling nulls keeps fields Tagged and copies existing HeapNumbers
		const pairs = literal.map(entry => {
			const colon = entry.indexOf(": ")
			return [entry.slice(0, colon), entry.slice(colon + 2)] as const
		})
		build = `const r = { ${pairs.map(([k]) => `${k}: null`).join(", ")} }; ${pairs.map(([k, v]) => `r.${k} = ${v};`).join(" ")} return r;`
	} else {
		build =
			!writes.length ?
				`return { ${literal.join(", ")} };`
			:	`const r = { ${literal.join(", ")} }; ${writes.join(" ")} return r;`
	}
	const body = `d => { ${stmts.join(" ")} ${build} }`
	const name = `f${b.fns.length}`
	b.fns.push(`const ${name} = ${body}`)
	cache.set(node, name)
	return name
}

/**
 * unrolled-leaf fast validator for pure self-recursive tree schemas of the form
 * `{ ...inlineProps, children: Self[] }` (no transforms, no undeclared handling,
 * no ctx predicates). Returns false on cycles/DAGs > 1000 visits or depth >= 64
 * so the caller falls back to the full tracked cyclic validator.
 */
export const selfTreeFastPathOf = (root: BaseRoot): string | undefined => {
	const target = root.is("alias") ? root.resolution : root
	if (
		!target.is("intersection") ||
		target.tfs ||
		target.preStruct.length ||
		target.inner.predicate?.length ||
		!target.basis ||
		!isObjectCheck(target.basis) ||
		!target.structure
	)
		return undefined
	const s = target.structure
	if (s.index || s.sequence || s.handlesUndeclared || !s.inOrder.length)
		return undefined
	let selfArrKey: string | undefined
	const scalarChecks: string[] = []
	let touchKey: string | undefined
	for (const prop of s.inOrder) {
		if (prop.is("optional")) return undefined
		const key = prop.key
		if (typeof key !== "string" || !isDotAccessible(key)) return undefined
		const v = prop.value
		if (
			v.is("intersection") &&
			v.basis?.is("proto") &&
			v.basis.proto === Array &&
			!v.preStruct.length &&
			!v.inner.predicate?.length &&
			v.structure &&
			!v.structure.props.length &&
			!v.structure.index &&
			!v.structure.handlesUndeclared &&
			v.structure.sequence?.variadic &&
			!v.structure.sequence.prefix &&
			!v.structure.sequence.optionals &&
			!v.structure.sequence.defaultables &&
			v.structure.sequence.variadic.is("alias") &&
			v.structure.sequence.variadic.resolution === target
		) {
			if (selfArrKey !== undefined) return undefined
			selfArrKey = key
			continue
		}
		if (!failsUndefined(v)) return undefined
		const cond = inlineCondOf(v, `c.${key}`)
		if (!cond) return undefined
		touchKey ??= key
		scalarChecks.push(`(${cond})`)
	}
	if (!selfArrKey) return undefined
	const touch = touchKey ?? selfArrKey
	const checkX = (v: string) =>
		scalarChecks.length ?
			`((${v} instanceof Object || Object(${v}) === ${v}) && ${scalarChecks.map(c => c.replace(/\bc\./g, `${v}.`)).join(" && ")})`
		:	`(${v} instanceof Object || Object(${v}) === ${v})`
	return `(() => { const walk = (ch, depth, left) => { const len = ch.length; left -= len; if (depth >= 64 || left < 0) return -1; for (let i = 0; i < len; i++) { const c = ch[i]; if (c == null) return -1; c.${touch}; if (!${checkX("c")}) return -1; const g = c.${selfArrKey}; if (!Array.isArray(g)) return -1; const glen = g.length; if (glen > 0) { left -= glen; if (depth >= 63 || left < 0) return -1; for (let j = 0; j < glen; j++) { const c2 = g[j]; if (c2 == null) return -1; c2.${touch}; if (!${checkX("c2")}) return -1; const g2 = c2.${selfArrKey}; if (!Array.isArray(g2)) return -1; if (g2.length > 0 && (left = walk(g2, depth + 2, left)) < 0) return -1; } } } return left; }; return c => { if (c == null) return false; c.${touch}; if (!${checkX("c")}) return false; const ch = c.${selfArrKey}; if (!Array.isArray(ch)) return false; const len = ch.length; if (len === 0) return true; let left = 1000 - len; if (left < 0) return false; for (let i = 0; i < len; i++) { const x = ch[i]; if (x == null) return false; x.${touch}; if (!${checkX("x")}) return false; const g = x.${selfArrKey}; if (!Array.isArray(g)) return false; if (g.length > 0 && (left = walk(g, 1, left)) < 0) return false; } return true; }; })()`
}

/** single-pass validate + transform function expression for pure transforming roots in speed builds */
export const writeDefaultFused = (root: BaseRoot): string | undefined => {
	const b: FusedBuilder = { fns: [], byNode: new Map(), byCopyNode: new Map() }
	const entry = emitFusedNode(root, b)
	if (!entry) return undefined
	if (!b.fns.length) return entry
	const body = b.fns.join("\n")
	const lifted = new Set<string>()
	for (const [, name] of body.matchAll(/\bruntime\.([A-Za-z_$][\w$]*)\b/g))
		lifted.add(name)
	if (!lifted.size && b.fns.length === 1)
		return b.fns[0].slice(`const ${entry} = `.length)
	const locals = [...lifted].map(name => `const _${name} = runtime.${name}`)
	const rewritten = body.replace(
		/\bruntime\.([A-Za-z_$][\w$]*)\b/g,
		(_, name: string) => `_${name}`
	)
	return `(() => {\n${[...locals, rewritten].join("\n")}\nreturn ${entry}\n})()`
}
