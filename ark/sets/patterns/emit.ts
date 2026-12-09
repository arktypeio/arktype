import {
	DIGIT_CHAR_SET,
	LINE_TERM_CHAR_SET,
	SPACE_CHAR_SET,
	WORD_CHAR_SET,
	charSetsEqual,
	complementCharSet,
	fullCharSet,
	subtractCharSets,
	unionCharSets,
	type CharSet
} from "./charSet.ts"
import type { SymbolicDfa } from "./automaton.ts"

const MAX_EMIT_STATES = 64

type Expr =
	| { kind: "eps" }
	| { kind: "chars"; set: CharSet }
	| { kind: "seq"; items: Expr[] }
	| { kind: "alt"; branches: Expr[] }
	| { kind: "quant"; body: Expr; min: number; max: number }

const epsExpr: Expr = { kind: "eps" }

const exprEquals = (a: Expr, b: Expr): boolean => {
	if (a === b) return true
	if (a.kind !== b.kind) return false
	switch (a.kind) {
		case "eps":
			return true
		case "chars":
			return charSetsEqual(a.set, (b as typeof a).set)
		case "quant": {
			const qb = b as typeof a
			return a.min === qb.min && a.max === qb.max && exprEquals(a.body, qb.body)
		}
		case "seq": {
			const sb = b as typeof a
			if (a.items.length !== sb.items.length) return false
			for (let i = 0; i < a.items.length; i++) {
				if (!exprEquals(a.items[i], sb.items[i])) return false
			}
			return true
		}
		case "alt": {
			const ab = b as typeof a
			if (a.branches.length !== ab.branches.length) return false
			for (let i = 0; i < a.branches.length; i++) {
				if (!exprEquals(a.branches[i], ab.branches[i])) return false
			}
			return true
		}
	}
}

const estimateExprSize = (e: Expr): number => {
	switch (e.kind) {
		case "eps":
			return 0
		case "chars":
			return e.set.length <= 2 ? 2 : Math.min(e.set.length * 3, 24)
		case "quant":
			return estimateExprSize(e.body) + 4
		case "seq": {
			let sum = 0
			for (const item of e.items) sum += estimateExprSize(item)
			return sum
		}
		case "alt": {
			let sum = 3
			for (const b of e.branches) sum += estimateExprSize(b) + 1
			return sum
		}
	}
}

const unpackQuant = (e: Expr): { body: Expr; min: number; max: number } =>
	e.kind === "quant" ? e : { body: e, min: 1, max: 1 }

const makeQuant = (body: Expr, min: number, max: number): Expr => {
	if (body.kind === "eps" || (min === 0 && max === 0)) return epsExpr
	if (min === 1 && max === 1) return body
	if (body.kind === "quant") {
		if (min === 0 && max === Number.POSITIVE_INFINITY) {
			if (body.min <= 1) return { kind: "quant", body: body.body, min: 0, max }
		} else if (min === 0 && max === 1) {
			if (body.min <= 1)
				return { kind: "quant", body: body.body, min: 0, max: body.max }
		}
	}
	// (A* B)+ === (A | B)* B for any character sets A, B
	if (
		min === 1 &&
		max === Number.POSITIVE_INFINITY &&
		body.kind === "seq" &&
		body.items.length === 2 &&
		body.items[0].kind === "quant" &&
		body.items[0].min === 0 &&
		body.items[0].max === Number.POSITIVE_INFINITY &&
		body.items[0].body.kind === "chars" &&
		body.items[1].kind === "chars"
	) {
		const merged: Expr = {
			kind: "chars",
			set: unionCharSets(body.items[0].body.set, body.items[1].set)
		}
		return makeSeq(makeStar(merged), body.items[1])
	}
	return { kind: "quant", body, min, max }
}

const makeSeq = (a: Expr, b: Expr): Expr => {
	if (a.kind === "eps") return b
	if (b.kind === "eps") return a
	const items: Expr[] = []
	const push = (item: Expr) => {
		if (item.kind === "eps") return
		if (item.kind === "seq") {
			for (const sub of item.items) push(sub)
			return
		}
		if (items.length > 0) {
			const prev = items[items.length - 1]
			const pq = unpackQuant(prev)
			const iq = unpackQuant(item)
			if (exprEquals(pq.body, iq.body)) {
				const min = pq.min + iq.min
				const max =
					(
						pq.max === Number.POSITIVE_INFINITY ||
						iq.max === Number.POSITIVE_INFINITY
					) ?
						Number.POSITIVE_INFINITY
					:	pq.max + iq.max
				items[items.length - 1] = makeQuant(pq.body, min, max)
				return
			}
			// collapse trailing X + X* -> X+ when X is a multi-item seq
			if (
				item.kind === "quant" &&
				item.body.kind === "seq" &&
				items.length >= item.body.items.length
			) {
				const sub = item.body.items
				const offset = items.length - sub.length
				let matches = true
				for (let k = 0; k < sub.length; k++) {
					if (!exprEquals(items[offset + k], sub[k])) {
						matches = false
						break
					}
				}
				if (matches) {
					items.length = offset
					const min = item.min + 1
					const max =
						item.max === Number.POSITIVE_INFINITY ?
							Number.POSITIVE_INFINITY
						:	item.max + 1
					push(makeQuant(item.body, min, max))
					return
				}
			}
		}
		items.push(item)
	}
	push(a)
	push(b)
	return (
		items.length === 0 ? epsExpr
		: items.length === 1 ? items[0]
		: { kind: "seq", items }
	)
}

const makeAlt = (a: Expr | undefined, b: Expr): Expr => {
	if (!a) return b
	let hasEps = false
	let mergedChars: CharSet | undefined
	const others: Expr[] = []

	const add = (branch: Expr) => {
		if (branch.kind === "alt") {
			for (const sub of branch.branches) add(sub)
			return
		}
		if (branch.kind === "eps") {
			hasEps = true
			return
		}
		if (branch.kind === "chars") {
			mergedChars =
				mergedChars ? unionCharSets(mergedChars, branch.set) : branch.set
			return
		}
		for (const existing of others) {
			if (exprEquals(existing, branch)) return
		}
		others.push(branch)
	}
	add(a)
	add(b)

	const branches: Expr[] = []
	if (mergedChars) branches.push({ kind: "chars", set: mergedChars })
	for (const o of others) branches.push(o)

	if (branches.length === 0) return epsExpr
	// factor common trailing atom across branches (e.g. b | [^b]+b -> [^b]*b)
	if (branches.length >= 2) {
		const splitTail = (e: Expr): [Expr, Expr] =>
			e.kind === "seq" && e.items.length >= 2 ?
				[
					e.items.length === 2 ?
						e.items[0]
					:	{ kind: "seq", items: e.items.slice(0, -1) },
					e.items[e.items.length - 1]
				]
			:	[epsExpr, e]
		const [firstHead, commonTail] = splitTail(branches[0])
		let allShareTail = true
		const heads: Expr[] = [firstHead]
		for (let i = 1; i < branches.length; i++) {
			const [head, tail] = splitTail(branches[i])
			if (!exprEquals(tail, commonTail)) {
				allShareTail = false
				break
			}
			heads.push(head)
		}
		if (allShareTail) {
			let headAlt: Expr | undefined
			for (const h of heads) headAlt = makeAlt(headAlt, h)
			const factored = makeSeq(headAlt!, commonTail)
			return hasEps ? makeQuant(factored, 0, 1) : factored
		}
	}
	const nonEps: Expr =
		branches.length === 1 ? branches[0] : { kind: "alt", branches }
	return hasEps ? makeQuant(nonEps, 0, 1) : nonEps
}

const makeStar = (e: Expr): Expr => makeQuant(e, 0, Number.POSITIVE_INFINITY)

const escapeCommon = (cp: number, inClass: boolean): string => {
	switch (cp) {
		case 0x09:
			return "\\t"
		case 0x0a:
			return "\\n"
		case 0x0b:
			return "\\v"
		case 0x0c:
			return "\\f"
		case 0x0d:
			return "\\r"
	}
	if (cp >= 0x20 && cp <= 0x7e) {
		const ch = String.fromCharCode(cp)
		if (inClass) {
			return (
					ch === "\\" || ch === "]" || ch === "-" || ch === "^" || ch === "/"
				) ?
					`\\${ch}`
				:	ch
		}
		return "^$\\.*+?()[]{}|/".includes(ch) ? `\\${ch}` : ch
	}
	if (cp <= 0xff) return `\\x${cp.toString(16).padStart(2, "0")}`
	if (cp <= 0xffff) return `\\u${cp.toString(16).padStart(4, "0")}`
	return `\\u{${cp.toString(16)}}`
}

const formatRangesBody = (set: CharSet): string => {
	let plain = ""
	for (let i = 0; i < set.length; i += 2) {
		const lo = set[i]
		const hi = set[i + 1]
		if (lo === hi) plain += escapeCommon(lo, true)
		else if (lo + 1 === hi)
			plain += escapeCommon(lo, true) + escapeCommon(hi, true)
		else plain += `${escapeCommon(lo, true)}-${escapeCommon(hi, true)}`
	}
	if (subtractCharSets(WORD_CHAR_SET, set).length === 0) {
		const rest = subtractCharSets(set, WORD_CHAR_SET)
		const withW = `\\w${formatRangesPlain(rest)}`
		if (withW.length < plain.length) return withW
	} else if (subtractCharSets(DIGIT_CHAR_SET, set).length === 0) {
		const rest = subtractCharSets(set, DIGIT_CHAR_SET)
		const withD = `\\d${formatRangesPlain(rest)}`
		if (withD.length < plain.length) return withD
	}
	return plain
}

const formatRangesPlain = (set: CharSet): string => {
	let out = ""
	for (let i = 0; i < set.length; i += 2) {
		const lo = set[i]
		const hi = set[i + 1]
		if (lo === hi) out += escapeCommon(lo, true)
		else if (lo + 1 === hi)
			out += escapeCommon(lo, true) + escapeCommon(hi, true)
		else out += `${escapeCommon(lo, true)}-${escapeCommon(hi, true)}`
	}
	return out
}

const formatCharSet = (set: CharSet, maxChar: number): string => {
	const full = fullCharSet(maxChar)
	if (charSetsEqual(set, full)) return "[\\s\\S]"
	if (charSetsEqual(set, complementCharSet(LINE_TERM_CHAR_SET, maxChar)))
		return "."
	if (charSetsEqual(set, DIGIT_CHAR_SET)) return "\\d"
	if (charSetsEqual(set, complementCharSet(DIGIT_CHAR_SET, maxChar)))
		return "\\D"
	if (charSetsEqual(set, WORD_CHAR_SET)) return "\\w"
	if (charSetsEqual(set, complementCharSet(WORD_CHAR_SET, maxChar)))
		return "\\W"
	if (charSetsEqual(set, SPACE_CHAR_SET)) return "\\s"
	if (charSetsEqual(set, complementCharSet(SPACE_CHAR_SET, maxChar)))
		return "\\S"
	if (set.length === 2 && set[0] === set[1]) return escapeCommon(set[0], false)

	const positive = `[${formatRangesBody(set)}]`
	const comp = complementCharSet(set, maxChar)
	if (comp.length > 0 && comp.length <= set.length) {
		const negative = `[^${formatRangesBody(comp)}]`
		if (negative.length < positive.length) return negative
	}
	return positive
}

const formatExpr = (e: Expr, maxChar: number, parentPrec: number): string => {
	// precedence: alt = 1, seq = 2, quant = 3, atom = 4
	switch (e.kind) {
		case "eps":
			return ""
		case "chars":
			return formatCharSet(e.set, maxChar)
		case "alt": {
			const inner = e.branches.map(b => formatExpr(b, maxChar, 1)).join("|")
			return parentPrec > 1 ? `(?:${inner})` : inner
		}
		case "seq": {
			const inner = e.items.map(item => formatExpr(item, maxChar, 2)).join("")
			return parentPrec > 2 ? `(?:${inner})` : inner
		}
		case "quant": {
			const bodyStr = formatExpr(e.body, maxChar, 4)
			if (
				e.min === e.max &&
				(e.min === 2 || e.min === 3) &&
				bodyStr.length === 1
			) {
				const repeated = bodyStr.repeat(e.min)
				return parentPrec > 2 ? `(?:${repeated})` : repeated
			}
			const suffix =
				e.min === 0 && e.max === 1 ? "?"
				: e.min === 0 && e.max === Number.POSITIVE_INFINITY ? "*"
				: e.min === 1 && e.max === Number.POSITIVE_INFINITY ? "+"
				: e.min === e.max ? `{${e.min}}`
				: e.max === Number.POSITIVE_INFINITY ? `{${e.min},}`
				: `{${e.min},${e.max}}`
			const combined = `${bodyStr}${suffix}`
			return parentPrec > 3 ? `(?:${combined})` : combined
		}
	}
}

const isFullStar = (e: Expr, maxChar: number): boolean =>
	e.kind === "quant" &&
	e.min === 0 &&
	e.max === Number.POSITIVE_INFINITY &&
	e.body.kind === "chars" &&
	charSetsEqual(e.body.set, fullCharSet(maxChar))

const exprNeedsUnicodeFlag = (e: Expr, maxChar: number): boolean => {
	switch (e.kind) {
		case "eps":
			return false
		case "chars": {
			const s = e.set
			if (s.length === 0) return false
			if (s[s.length - 1] > 0xffff) return true
			for (let i = 0; i < s.length; i += 2) {
				if (s[i] <= 0xdfff && s[i + 1] >= 0xd800) return true
			}
			return false
		}
		case "quant":
			return exprNeedsUnicodeFlag(e.body, maxChar)
		case "seq":
			return e.items.some(item => exprNeedsUnicodeFlag(item, maxChar))
		case "alt":
			return e.branches.some(b => exprNeedsUnicodeFlag(b, maxChar))
	}
}

const formatTopLevel = (
	body: Expr,
	maxChar: number,
	unicode: boolean
): EmittedRegex => {
	let anchorStart = true
	let anchorEnd = true
	let core: Expr = body

	if (body.kind === "seq" && body.items.length >= 2) {
		const items = [...body.items]
		// A* · B · Σ* where A ∪ B = Σ is equivalent to unanchored B (e.g. \s*\S[\s\S]* -> \S)
		if (
			items.length === 3 &&
			isFullStar(items[2], maxChar) &&
			items[0].kind === "quant" &&
			items[0].min === 0 &&
			items[0].max === Number.POSITIVE_INFINITY &&
			items[0].body.kind === "chars" &&
			items[1].kind === "chars" &&
			charSetsEqual(
				unionCharSets(items[0].body.set, items[1].set),
				fullCharSet(maxChar)
			)
		) {
			core = items[1]
			anchorStart = false
			anchorEnd = false
		} else {
			if (items.length >= 2 && isFullStar(items[items.length - 1], maxChar)) {
				items.pop()
				anchorEnd = false
			}
			if (items.length >= 2 && isFullStar(items[0], maxChar)) {
				items.shift()
				anchorStart = false
			}
			core = items.length === 1 ? items[0] : { kind: "seq", items }
		}
	}

	const needsWrap = (anchorStart || anchorEnd) && core.kind === "alt"
	const inner =
		core.kind === "eps" ? ""
		: needsWrap ? `(?:${formatExpr(core, maxChar, 1)})`
		: formatExpr(core, maxChar, anchorStart || anchorEnd ? 2 : 1)
	const rule = `${anchorStart ? "^" : ""}${inner}${anchorEnd ? "$" : ""}`
	const needsU = unicode && exprNeedsUnicodeFlag(core, maxChar)
	return needsU ? { rule, flags: "u" } : { rule }
}

export type EmittedRegex = {
	readonly rule: string
	readonly flags?: string
}

export const emitDfaRegex = (
	dfa: SymbolicDfa,
	maxLength: number
): EmittedRegex | null => {
	const n = dfa.states.length
	if (n === 0 || n > MAX_EMIT_STATES) return null
	if (!dfa.accept.some(Boolean)) return null

	const START = n
	const END = n + 1
	const edges: Map<number, Expr>[] = Array.from(
		{ length: n + 2 },
		() => new Map<number, Expr>()
	)
	const incoming: Set<number>[] = Array.from(
		{ length: n + 2 },
		() => new Set<number>()
	)

	const setEdge = (from: number, to: number, expr: Expr) => {
		const merged = makeAlt(edges[from].get(to), expr)
		edges[from].set(to, merged)
		incoming[to].add(from)
	}

	const deleteEdge = (from: number, to: number) => {
		edges[from].delete(to)
		incoming[to].delete(from)
	}

	setEdge(START, dfa.start, epsExpr)
	for (let q = 0; q < n; q++) {
		if (dfa.accept[q]) setEdge(q, END, epsExpr)
		for (const t of dfa.states[q]) {
			setEdge(q, t.to, { kind: "chars", set: t.chars })
		}
	}

	const alive = new Set<number>()
	for (let q = 0; q < n; q++) alive.add(q)

	const sizeBudget = Math.max(maxLength * 2, 128)

	while (alive.size > 0) {
		// choose state with lowest elimination cost
		let best = -1
		let bestScore = Number.POSITIVE_INFINITY
		for (const q of alive) {
			const hasLoop = edges[q].has(q)
			const inDeg = incoming[q].size - (hasLoop ? 1 : 0)
			const outDeg = edges[q].size - (hasLoop ? 1 : 0)
			const score = inDeg * outDeg * (hasLoop ? 3 : 1) + (hasLoop ? 2 : 0)
			if (score < bestScore) {
				bestScore = score
				best = q
			}
		}
		alive.delete(best)

		const loop = edges[best].get(best)
		const loopStar = loop ? makeStar(loop) : undefined
		if (loop) deleteEdge(best, best)

		const preds = [...incoming[best]]
		const succs = [...edges[best].keys()]

		for (const p of preds) {
			const inExpr = edges[p].get(best)!
			for (const s of succs) {
				const outExpr = edges[best].get(s)!
				const mid = loopStar ? makeSeq(loopStar, outExpr) : outExpr
				const via = makeSeq(inExpr, mid)
				const merged = makeAlt(edges[p].get(s), via)
				if (estimateExprSize(merged) > sizeBudget) return null
				edges[p].set(s, merged)
				incoming[s].add(p)
			}
		}

		for (const p of preds) deleteEdge(p, best)
		for (const s of succs) deleteEdge(best, s)
	}

	const body = edges[START].get(END)
	if (!body) return null
	const emitted = formatTopLevel(body, dfa.maxChar, dfa.unicode)
	if (emitted.rule.length > maxLength) return null
	return emitted
}
