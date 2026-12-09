import {
	ASTRAL_CHAR_SET,
	BMP_MAX,
	EMPTY_CHAR_SET,
	HIGH_SURROGATE_CHAR_SET,
	LINE_TERM_CHAR_SET,
	LOW_SURROGATE_CHAR_SET,
	SURROGATE_CHAR_SET,
	WORD_CHAR_SET,
	WORD_IU_CHAR_SET,
	charSetContains,
	charSetKey,
	charSetSize,
	charSetsEqual,
	charSetsOverlap,
	collectPartitionPoints,
	complementCharSet,
	fullCharSet,
	intersectCharSets,
	subtractCharSets,
	unionCharSets,
	type CharSet
} from "./charSet.ts"
import {
	parseRegex,
	type AnchorKind,
	type ParsedRegexFlags,
	type RegexAst
} from "./parse.ts"

export const MAX_NFA_STATES = 4096
export const MAX_DFA_STATES = 2048
export const MAX_PRODUCT_STATES = 4096
const MAX_QUANTIFIER_EXPANSION = 512
const MAX_EXACT_LENGTH_DP = 512

export type DfaTransition = {
	readonly chars: CharSet
	readonly to: number
}

export type SymbolicDfa = {
	readonly unicode: boolean
	readonly maxChar: number
	readonly start: number
	readonly states: readonly (readonly DfaTransition[])[]
	readonly accept: readonly boolean[]
}

export type LengthBounds = {
	readonly min: number
	readonly max: number
}

type NfaCharEdge = { chars: CharSet; to: number }
type NfaAnchorEdge = { anchor: AnchorKind; to: number }

type Nfa = {
	start: number
	accept: number
	eps: number[][]
	chars: NfaCharEdge[][]
	anchors: NfaAnchorEdge[][]
}

type AstFeatures = {
	hasAnchor: boolean
	hasWordBoundary: boolean
	hasLookaround: boolean
}

const scanFeatures = (ast: RegexAst, out: AstFeatures): void => {
	switch (ast.kind) {
		case "empty":
		case "chars":
			return
		case "anchor":
			if (ast.anchor === "start" || ast.anchor === "end") out.hasAnchor = true
			else out.hasWordBoundary = true
			return
		case "lookaround":
			out.hasLookaround = true
			scanFeatures(ast.body, out)
			return
		case "quant":
			scanFeatures(ast.body, out)
			return
		case "seq":
			for (const item of ast.items) scanFeatures(item, out)
			return
		case "alt":
			for (const branch of ast.branches) scanFeatures(branch, out)
	}
}

const createNfa = (): Nfa => ({
	start: 0,
	accept: 0,
	eps: [],
	chars: [],
	anchors: []
})

const addNfaState = (nfa: Nfa): number | null => {
	const id = nfa.eps.length
	if (id >= MAX_NFA_STATES) return null
	nfa.eps.push([])
	nfa.chars.push([])
	nfa.anchors.push([])
	return id
}

type Fragment = { start: number; end: number }

const buildFragment = (nfa: Nfa, ast: RegexAst): Fragment | null => {
	switch (ast.kind) {
		case "empty": {
			const s = addNfaState(nfa)
			return s === null ? null : { start: s, end: s }
		}
		case "chars": {
			const start = addNfaState(nfa)
			const end = addNfaState(nfa)
			if (start === null || end === null) return null
			if (ast.set.length > 0) nfa.chars[start].push({ chars: ast.set, to: end })
			return { start, end }
		}
		case "anchor": {
			const start = addNfaState(nfa)
			const end = addNfaState(nfa)
			if (start === null || end === null) return null
			nfa.anchors[start].push({ anchor: ast.anchor, to: end })
			return { start, end }
		}
		case "lookaround":
			return null
		case "seq": {
			if (ast.items.length === 0) return buildFragment(nfa, { kind: "empty" })
			let cur = buildFragment(nfa, ast.items[0])
			if (!cur) return null
			for (let i = 1; i < ast.items.length; i++) {
				const next = buildFragment(nfa, ast.items[i])
				if (!next) return null
				nfa.eps[cur.end].push(next.start)
				cur = { start: cur.start, end: next.end }
			}
			return cur
		}
		case "alt": {
			const start = addNfaState(nfa)
			const end = addNfaState(nfa)
			if (start === null || end === null) return null
			for (const branch of ast.branches) {
				const frag = buildFragment(nfa, branch)
				if (!frag) return null
				nfa.eps[start].push(frag.start)
				nfa.eps[frag.end].push(end)
			}
			return { start, end }
		}
		case "quant": {
			const { body, min, max } = ast
			const copies = max === Number.POSITIVE_INFINITY ? min + 1 : max
			if (copies > MAX_QUANTIFIER_EXPANSION) return null

			let cur: Fragment | null = null
			// required repetitions: min copies
			for (let i = 0; i < min; i++) {
				const frag = buildFragment(nfa, body)
				if (!frag) return null
				if (!cur) cur = frag
				else {
					nfa.eps[cur.end].push(frag.start)
					cur = { start: cur.start, end: frag.end }
				}
			}

			if (max === Number.POSITIVE_INFINITY) {
				const loopStart = addNfaState(nfa)
				const loopEnd = addNfaState(nfa)
				const frag = buildFragment(nfa, body)
				if (loopStart === null || loopEnd === null || !frag) return null
				nfa.eps[loopStart].push(frag.start, loopEnd)
				nfa.eps[frag.end].push(frag.start, loopEnd)
				if (!cur) return { start: loopStart, end: loopEnd }
				nfa.eps[cur.end].push(loopStart)
				return { start: cur.start, end: loopEnd }
			}

			// optional repetitions: max - min copies
			const optCount = max - min
			if (optCount > 0) {
				const tailEnd = addNfaState(nfa)
				if (tailEnd === null) return null
				let optCur: Fragment | null = null
				for (let i = 0; i < optCount; i++) {
					const frag = buildFragment(nfa, body)
					if (!frag) return null
					if (!optCur) {
						const optStart = addNfaState(nfa)
						if (optStart === null) return null
						nfa.eps[optStart].push(frag.start, tailEnd)
						nfa.eps[frag.end].push(tailEnd)
						optCur = { start: optStart, end: frag.end }
					} else {
						nfa.eps[optCur.end].push(frag.start, tailEnd)
						nfa.eps[frag.end].push(tailEnd)
						optCur = { start: optCur.start, end: frag.end }
					}
				}
				if (!cur) return { start: optCur!.start, end: tailEnd }
				nfa.eps[cur.end].push(optCur!.start)
				return { start: cur.start, end: tailEnd }
			}

			return cur ?? buildFragment(nfa, { kind: "empty" })
		}
	}
}

// Lower start/end anchors (non-multiline) using 4 phases:
// 0 = START, 1 = MID, 2 = MID_END, 3 = START_END
const lowerStartEndAnchors = (src: Nfa): Nfa | null => {
	const count = src.eps.length
	if (count * 4 + 1 > MAX_NFA_STATES) return null
	const out = createNfa()
	const total = count * 4
	for (let i = 0; i <= total; i++) {
		out.eps.push([])
		out.chars.push([])
		out.anchors.push([])
	}
	const idOf = (q: number, phase: number) => q * 4 + phase
	out.start = idOf(src.start, 0)
	out.accept = total
	for (let p = 0; p < 4; p++) out.eps[idOf(src.accept, p)].push(out.accept)

	for (let q = 0; q < count; q++) {
		for (let p = 0; p < 4; p++) {
			const from = idOf(q, p)
			for (const to of src.eps[q]) out.eps[from].push(idOf(to, p))
			for (const edge of src.chars[q]) {
				if (p === 0 || p === 1)
					out.chars[from].push({ chars: edge.chars, to: idOf(edge.to, 1) })
			}
			for (const edge of src.anchors[q]) {
				if (edge.anchor === "start") {
					if (p === 0 || p === 3) out.eps[from].push(idOf(edge.to, p))
				} else if (edge.anchor === "end") {
					const nextP = p === 0 || p === 3 ? 3 : 2
					out.eps[from].push(idOf(edge.to, nextP))
				} else {
					out.anchors[from].push({ anchor: edge.anchor, to: idOf(edge.to, p) })
				}
			}
		}
	}
	return out
}

// Lower start/end anchors (multiline) using 4 phases:
// phase = (prevLineStart << 1) | reqLtOrEof
// initial: (1, 0) = 2
const lowerMultilineAnchors = (src: Nfa): Nfa | null => {
	const count = src.eps.length
	if (count * 4 + 1 > MAX_NFA_STATES) return null
	const out = createNfa()
	const total = count * 4
	for (let i = 0; i <= total; i++) {
		out.eps.push([])
		out.chars.push([])
		out.anchors.push([])
	}
	const idOf = (q: number, phase: number) => q * 4 + phase
	out.start = idOf(src.start, 2)
	out.accept = total
	for (let p = 0; p < 4; p++) out.eps[idOf(src.accept, p)].push(out.accept)

	for (let q = 0; q < count; q++) {
		for (let p = 0; p < 4; p++) {
			const prevLineStart = (p >> 1) & 1
			const reqLt = p & 1
			const from = idOf(q, p)
			for (const to of src.eps[q]) out.eps[from].push(idOf(to, p))
			for (const edge of src.chars[q]) {
				const lt = intersectCharSets(edge.chars, LINE_TERM_CHAR_SET)
				if (lt.length > 0)
					out.chars[from].push({ chars: lt, to: idOf(edge.to, 2) })
				if (reqLt === 0) {
					const nonLt = subtractCharSets(edge.chars, LINE_TERM_CHAR_SET)
					if (nonLt.length > 0)
						out.chars[from].push({ chars: nonLt, to: idOf(edge.to, 0) })
				}
			}
			for (const edge of src.anchors[q]) {
				if (edge.anchor === "start") {
					if (prevLineStart === 1) out.eps[from].push(idOf(edge.to, p))
				} else if (edge.anchor === "end") {
					out.eps[from].push(idOf(edge.to, p | 1))
				} else {
					out.anchors[from].push({ anchor: edge.anchor, to: idOf(edge.to, p) })
				}
			}
		}
	}
	return out
}

// Lower \b / \B word boundaries using 6 phases:
// phase = prevWord * 3 + nextReq (nextReq: 0 = ANY, 1 = WORD, 2 = NON_WORD)
// initial: (0, 0) = 0; accepting: nextReq !== 1 (EOF is non-word)
const lowerWordBoundaries = (src: Nfa, wordSet: CharSet): Nfa | null => {
	const count = src.eps.length
	if (count * 6 + 1 > MAX_NFA_STATES) return null
	const out = createNfa()
	const total = count * 6
	for (let i = 0; i <= total; i++) {
		out.eps.push([])
		out.chars.push([])
		out.anchors.push([])
	}
	const idOf = (q: number, phase: number) => q * 6 + phase
	out.start = idOf(src.start, 0)
	out.accept = total
	for (let prevWord = 0; prevWord <= 1; prevWord++) {
		// nextReq = 0 (ANY) or 2 (NON_WORD) can accept at EOF
		out.eps[idOf(src.accept, prevWord * 3 + 0)].push(out.accept)
		out.eps[idOf(src.accept, prevWord * 3 + 2)].push(out.accept)
	}

	for (let q = 0; q < count; q++) {
		for (let prevWord = 0; prevWord <= 1; prevWord++) {
			for (let nextReq = 0; nextReq < 3; nextReq++) {
				const p = prevWord * 3 + nextReq
				const from = idOf(q, p)
				for (const to of src.eps[q]) out.eps[from].push(idOf(to, p))
				for (const edge of src.chars[q]) {
					if (nextReq !== 2) {
						const w = intersectCharSets(edge.chars, wordSet)
						if (w.length > 0)
							out.chars[from].push({ chars: w, to: idOf(edge.to, 3) })
					}
					if (nextReq !== 1) {
						const nw = subtractCharSets(edge.chars, wordSet)
						if (nw.length > 0)
							out.chars[from].push({ chars: nw, to: idOf(edge.to, 0) })
					}
				}
				for (const edge of src.anchors[q]) {
					if (edge.anchor === "word" || edge.anchor === "nonWord") {
						const wantWord =
							edge.anchor === "word" ? prevWord === 0 : prevWord === 1
						const req = wantWord ? 1 : 2
						if (nextReq === 0 || nextReq === req)
							out.eps[from].push(idOf(edge.to, prevWord * 3 + req))
					}
				}
			}
		}
	}
	return out
}

const epsilonClosure = (nfa: Nfa, seeds: readonly number[]): number[] => {
	const visited = new Set<number>(seeds)
	const stack = [...seeds]
	while (stack.length > 0) {
		const q = stack.pop()!
		const targets = nfa.eps[q]
		for (let i = 0; i < targets.length; i++) {
			const next = targets[i]
			if (!visited.has(next)) {
				visited.add(next)
				stack.push(next)
			}
		}
	}
	const sorted = [...visited]
	sorted.sort((a, b) => a - b)
	return sorted
}

const determinizeNfa = (
	nfa: Nfa,
	unicode: boolean,
	maxChar: number,
	maxStates: number
): SymbolicDfa | null => {
	const startSet = epsilonClosure(nfa, [nfa.start])
	const stateIdByKey = new Map<string, number>()
	const stateSets: number[][] = [startSet]
	stateIdByKey.set(startSet.join(","), 0)

	const dfaStates: DfaTransition[][] = []
	const dfaAccept: boolean[] = []

	for (let id = 0; id < stateSets.length; id++) {
		const set = stateSets[id]
		let isAccept = false
		const edges: NfaCharEdge[] = []
		const charSets: CharSet[] = []
		for (let i = 0; i < set.length; i++) {
			const q = set[i]
			if (q === nfa.accept) isAccept = true
			const qEdges = nfa.chars[q]
			for (let j = 0; j < qEdges.length; j++) {
				edges.push(qEdges[j])
				charSets.push(qEdges[j].chars)
			}
		}
		dfaAccept.push(isAccept)

		if (edges.length === 0) {
			dfaStates.push([])
			continue
		}

		const pts = collectPartitionPoints(charSets)
		const rangesByTarget = new Map<number, number[]>()

		for (let p = 0; p < pts.length - 1; p++) {
			const lo = pts[p]
			const hi = pts[p + 1] - 1
			if (lo > hi) continue
			const targets: number[] = []
			for (let e = 0; e < edges.length; e++) {
				if (charSetContains(edges[e].chars, lo)) targets.push(edges[e].to)
			}
			if (targets.length === 0) continue
			const closure = epsilonClosure(nfa, targets)
			const key = closure.join(",")
			let targetId = stateIdByKey.get(key)
			if (targetId === undefined) {
				targetId = stateSets.length
				if (targetId >= maxStates) return null
				stateIdByKey.set(key, targetId)
				stateSets.push(closure)
			}
			let ranges = rangesByTarget.get(targetId)
			if (!ranges) {
				ranges = [lo, hi]
				rangesByTarget.set(targetId, ranges)
			} else if (ranges[ranges.length - 1] + 1 === lo) {
				ranges[ranges.length - 1] = hi
			} else {
				ranges.push(lo, hi)
			}
		}

		const transitions: DfaTransition[] = []
		for (const [to, chars] of rangesByTarget) transitions.push({ chars, to })
		transitions.sort((a, b) => a.chars[0] - b.chars[0])
		dfaStates.push(transitions)
	}

	return trimDfa({
		unicode,
		maxChar,
		start: 0,
		states: dfaStates,
		accept: dfaAccept
	})
}

export const emptyDfa = (unicode: boolean, maxChar: number): SymbolicDfa => ({
	unicode,
	maxChar,
	start: 0,
	states: [[]],
	accept: [false]
})

export const trimDfa = (dfa: SymbolicDfa): SymbolicDfa => {
	const n = dfa.states.length
	const reverse: number[][] = Array.from({ length: n }, () => [])
	for (let q = 0; q < n; q++) {
		for (const t of dfa.states[q]) reverse[t.to].push(q)
	}

	const live = new Uint8Array(n)
	const stack: number[] = []
	for (let q = 0; q < n; q++) {
		if (dfa.accept[q]) {
			live[q] = 1
			stack.push(q)
		}
	}
	while (stack.length > 0) {
		const q = stack.pop()!
		for (const prev of reverse[q]) {
			if (!live[prev]) {
				live[prev] = 1
				stack.push(prev)
			}
		}
	}

	if (!live[dfa.start]) return emptyDfa(dfa.unicode, dfa.maxChar)

	// also keep only states reachable from start
	const remap = new Int32Array(n).fill(-1)
	const order: number[] = [dfa.start]
	remap[dfa.start] = 0
	for (let i = 0; i < order.length; i++) {
		const q = order[i]
		for (const t of dfa.states[q]) {
			if (live[t.to] && remap[t.to] === -1) {
				remap[t.to] = order.length
				order.push(t.to)
			}
		}
	}

	const states: DfaTransition[][] = order.map(q =>
		dfa.states[q]
			.filter(t => remap[t.to] !== -1)
			.map(t => ({ chars: t.chars, to: remap[t.to] }))
	)
	const accept = order.map(q => dfa.accept[q])
	return {
		unicode: dfa.unicode,
		maxChar: dfa.maxChar,
		start: 0,
		states,
		accept
	}
}

export const minimizeDfa = (dfa: SymbolicDfa): SymbolicDfa => {
	const trimmed = trimDfa(dfa)
	const n = trimmed.states.length
	if (n <= 1) return trimmed

	let blockOf = new Int32Array(n)
	let blockCount = 0
	let hasAccept = false
	let hasReject = false
	for (let q = 0; q < n; q++) {
		if (trimmed.accept[q]) hasAccept = true
		else hasReject = true
	}
	if (hasAccept && hasReject) {
		for (let q = 0; q < n; q++) blockOf[q] = trimmed.accept[q] ? 1 : 0
		blockCount = 2
	} else {
		blockOf.fill(0)
		blockCount = 1
	}

	while (true) {
		const nextBlockOf = new Int32Array(n)
		const sigToBlock = new Map<string, number>()
		let nextCount = 0

		for (let q = 0; q < n; q++) {
			const mergedByBlock = new Map<number, CharSet>()
			for (const t of trimmed.states[q]) {
				const b = blockOf[t.to]
				const prev = mergedByBlock.get(b)
				mergedByBlock.set(b, prev ? unionCharSets(prev, t.chars) : t.chars)
			}
			const entries = [...mergedByBlock.entries()].sort((a, b) => a[0] - b[0])
			let sig = `${blockOf[q]}|`
			for (let i = 0; i < entries.length; i++) {
				sig += `${entries[i][0]}:${charSetKey(entries[i][1])};`
			}
			let id = sigToBlock.get(sig)
			if (id === undefined) {
				id = nextCount++
				sigToBlock.set(sig, id)
			}
			nextBlockOf[q] = id
		}

		if (nextCount === blockCount) break
		blockOf = nextBlockOf
		blockCount = nextCount
	}

	// rebuild canonical BFS-ordered minimized DFA
	const repOfBlock = new Int32Array(blockCount).fill(-1)
	for (let q = 0; q < n; q++) {
		if (repOfBlock[blockOf[q]] === -1) repOfBlock[blockOf[q]] = q
	}

	const states: DfaTransition[][] = []
	const accept: boolean[] = []
	for (let b = 0; b < blockCount; b++) {
		const rep = repOfBlock[b]
		accept.push(trimmed.accept[rep])
		const mergedByBlock = new Map<number, CharSet>()
		for (const t of trimmed.states[rep]) {
			const toBlock = blockOf[t.to]
			const prev = mergedByBlock.get(toBlock)
			mergedByBlock.set(toBlock, prev ? unionCharSets(prev, t.chars) : t.chars)
		}
		const transitions: DfaTransition[] = []
		for (const [to, chars] of mergedByBlock) transitions.push({ chars, to })
		transitions.sort((a, b) => a.chars[0] - b.chars[0])
		states.push(transitions)
	}

	return trimDfa({
		unicode: trimmed.unicode,
		maxChar: trimmed.maxChar,
		start: blockOf[trimmed.start],
		states,
		accept
	})
}

export const complementDfa = (dfa: SymbolicDfa): SymbolicDfa => {
	const n = dfa.states.length
	const full = fullCharSet(dfa.maxChar)
	let needsSink = false
	const sinkId = n

	const states: DfaTransition[][] = []
	const accept: boolean[] = []

	for (let q = 0; q < n; q++) {
		accept.push(!dfa.accept[q])
		let covered: CharSet = EMPTY_CHAR_SET
		const copy: DfaTransition[] = []
		for (const t of dfa.states[q]) {
			copy.push(t)
			covered = unionCharSets(covered, t.chars)
		}
		const missing = subtractCharSets(full, covered)
		if (missing.length > 0) {
			needsSink = true
			copy.push({ chars: missing, to: sinkId })
			copy.sort((a, b) => a.chars[0] - b.chars[0])
		}
		states.push(copy)
	}

	if (needsSink) {
		states.push([{ chars: full, to: sinkId }])
		accept.push(true)
	}

	return trimDfa({
		unicode: dfa.unicode,
		maxChar: dfa.maxChar,
		start: dfa.start,
		states,
		accept
	})
}

export const unionDfa = (
	a: SymbolicDfa,
	b: SymbolicDfa,
	maxStates: number = MAX_PRODUCT_STATES
): SymbolicDfa | null => {
	const keyOf = (qa: number, qb: number) => `${qa},${qb}`
	const pairs: [number, number][] = [[a.start, b.start]]
	const idByKey = new Map<string, number>([[keyOf(a.start, b.start), 0]])
	const states: DfaTransition[][] = []
	const accept: boolean[] = []

	for (let id = 0; id < pairs.length; id++) {
		const [qa, qb] = pairs[id]
		accept.push((qa !== -1 && a.accept[qa]) || (qb !== -1 && b.accept[qb]))
		const ta = qa === -1 ? [] : a.states[qa]
		const tb = qb === -1 ? [] : b.states[qb]
		const sets: CharSet[] = []
		for (const t of ta) sets.push(t.chars)
		for (const t of tb) sets.push(t.chars)
		if (sets.length === 0) {
			states.push([])
			continue
		}
		const pts = collectPartitionPoints(sets)
		const rangesByTarget = new Map<number, number[]>()
		for (let p = 0; p < pts.length - 1; p++) {
			const lo = pts[p]
			const hi = pts[p + 1] - 1
			if (lo > hi) continue
			const nextA = targetFor(ta, lo)
			const nextB = targetFor(tb, lo)
			if (nextA === -1 && nextB === -1) continue
			const k = keyOf(nextA, nextB)
			let tid = idByKey.get(k)
			if (tid === undefined) {
				tid = pairs.length
				if (tid >= maxStates) return null
				idByKey.set(k, tid)
				pairs.push([nextA, nextB])
			}
			appendRange(rangesByTarget, tid, lo, hi)
		}
		states.push(toSortedTransitions(rangesByTarget))
	}

	return trimDfa({
		unicode: a.unicode,
		maxChar: a.maxChar,
		start: 0,
		states,
		accept
	})
}

export const intersectDfa = (
	a: SymbolicDfa,
	b: SymbolicDfa,
	maxStates: number = MAX_PRODUCT_STATES
): SymbolicDfa | null => {
	const pairs: [number, number][] = [[a.start, b.start]]
	const idByKey = new Map<string, number>([[`${a.start},${b.start}`, 0]])
	const states: DfaTransition[][] = []
	const accept: boolean[] = []

	for (let id = 0; id < pairs.length; id++) {
		const [qa, qb] = pairs[id]
		accept.push(a.accept[qa] && b.accept[qb])
		const ta = a.states[qa]
		const tb = b.states[qb]
		if (ta.length === 0 || tb.length === 0) {
			states.push([])
			continue
		}
		const rangesByTarget = new Map<number, number[]>()
		for (let i = 0; i < ta.length; i++) {
			for (let j = 0; j < tb.length; j++) {
				const inter = intersectCharSets(ta[i].chars, tb[j].chars)
				if (inter.length === 0) continue
				const nextA = ta[i].to
				const nextB = tb[j].to
				const k = `${nextA},${nextB}`
				let tid = idByKey.get(k)
				if (tid === undefined) {
					tid = pairs.length
					if (tid >= maxStates) return null
					idByKey.set(k, tid)
					pairs.push([nextA, nextB])
				}
				for (let r = 0; r < inter.length; r += 2)
					appendRange(rangesByTarget, tid, inter[r], inter[r + 1])
			}
		}
		states.push(toSortedTransitions(rangesByTarget))
	}

	return trimDfa({
		unicode: a.unicode,
		maxChar: a.maxChar,
		start: 0,
		states,
		accept
	})
}

const targetFor = (
	transitions: readonly DfaTransition[],
	cp: number
): number => {
	for (let i = 0; i < transitions.length; i++) {
		if (charSetContains(transitions[i].chars, cp)) return transitions[i].to
	}
	return -1
}

const appendRange = (
	map: Map<number, number[]>,
	to: number,
	lo: number,
	hi: number
): void => {
	let ranges = map.get(to)
	if (!ranges) map.set(to, [lo, hi])
	else if (ranges[ranges.length - 1] + 1 === lo) ranges[ranges.length - 1] = hi
	else ranges.push(lo, hi)
}

const toSortedTransitions = (
	rangesByTarget: Map<number, number[]>
): DfaTransition[] => {
	const out: DfaTransition[] = []
	for (const [to, chars] of rangesByTarget) out.push({ chars, to })
	out.sort((a, b) => a.chars[0] - b.chars[0])
	return out
}

export const dfaTouchesSurrogates = (dfa: SymbolicDfa): boolean => {
	for (const ts of dfa.states) {
		for (const t of ts) {
			if (charSetsOverlap(t.chars, SURROGATE_CHAR_SET)) return true
		}
	}
	return false
}

export const dfaTouchesHighSurrogates = (dfa: SymbolicDfa): boolean => {
	for (const ts of dfa.states) {
		for (const t of ts) {
			if (charSetsOverlap(t.chars, HIGH_SURROGATE_CHAR_SET)) return true
		}
	}
	return false
}

export const dfaTouchesAstral = (dfa: SymbolicDfa): boolean => {
	for (const ts of dfa.states) {
		for (const t of ts) {
			if (charSetsOverlap(t.chars, ASTRAL_CHAR_SET)) return true
		}
	}
	return false
}

// checks whether a trimmed DFA accepts no realizable JS string
export const isEmptyDfa = (dfa: SymbolicDfa): boolean => {
	if (!dfa.accept.some(Boolean)) return true
	if (!dfa.unicode || !dfaTouchesSurrogates(dfa)) return false
	const lowered = lowerUnicodeToUtf16(dfa)
	return lowered ? !lowered.accept.some(Boolean) : false
}

// checks L(a) ⊆ L(b) directly on-the-fly for two DFAs in the same alphabet
// (all canonical DFAs live in UTF-16 [0, 0xffff]); returns undefined on budget bailout
export const isSubsetDfa = (
	a: SymbolicDfa,
	b: SymbolicDfa,
	maxStates: number = MAX_PRODUCT_STATES
): boolean | undefined => {
	const startKey = `${a.start},${b.start}`
	const visited = new Set<string>([startKey])
	const queue: [number, number][] = [[a.start, b.start]]

	for (let i = 0; i < queue.length; i++) {
		const [qa, qb] = queue[i]
		if (a.accept[qa] && (qb === -1 || !b.accept[qb])) return false

		const ta = a.states[qa]
		if (ta.length === 0) continue
		const tb = qb === -1 ? [] : b.states[qb]

		const sets: CharSet[] = []
		for (const t of ta) sets.push(t.chars)
		for (const t of tb) sets.push(t.chars)

		const pts = collectPartitionPoints(sets)
		for (let p = 0; p < pts.length - 1; p++) {
			const lo = pts[p]
			const hi = pts[p + 1] - 1
			if (lo > hi) continue
			const nextA = targetFor(ta, lo)
			if (nextA === -1) continue
			const nextB = qb === -1 ? -1 : targetFor(tb, lo)
			const key = `${nextA},${nextB}`
			if (!visited.has(key)) {
				if (visited.size >= maxStates) return undefined
				visited.add(key)
				queue.push([nextA, nextB])
			}
		}
	}
	return true
}

// lowers ANY u-mode DFA (including astral code points and lone surrogates) into
// an exact UTF-16 code-unit DFA over [0, 0xffff], so u and non-u patterns share
// one unified alphabet, length metric, and Myhill-Nerode canonical form
export const lowerUnicodeToUtf16 = (dfa: SymbolicDfa): SymbolicDfa | null => {
	if (!dfa.unicode) return dfa
	if (!dfaTouchesSurrogates(dfa) && !dfaTouchesAstral(dfa)) {
		return {
			unicode: false,
			maxChar: BMP_MAX,
			start: dfa.start,
			states: dfa.states,
			accept: dfa.accept
		}
	}

	const n = dfa.states.length
	const hasSurrogates = dfaTouchesSurrogates(dfa)
	// state 0..n-1: normal; state n..2n-1 (when hasSurrogates): just read lone high surrogate
	const baseStates = hasSurrogates ? n * 2 : n
	if (baseStates + 1 > MAX_NFA_STATES) return null

	const nfa = createNfa()
	for (let i = 0; i <= baseStates; i++) {
		if (addNfaState(nfa) === null) return null
	}
	nfa.start = dfa.start
	nfa.accept = baseStates

	const bmpAll = fullCharSet(BMP_MAX)

	for (let q = 0; q < n; q++) {
		if (dfa.accept[q]) {
			nfa.eps[q].push(nfa.accept)
			if (hasSurrogates) nfa.eps[n + q].push(nfa.accept)
		}
		for (const t of dfa.states[q]) {
			const bmpPart = intersectCharSets(t.chars, bmpAll)
			if (bmpPart.length > 0) {
				const highPart = intersectCharSets(bmpPart, HIGH_SURROGATE_CHAR_SET)
				const nonHighBmp = subtractCharSets(bmpPart, HIGH_SURROGATE_CHAR_SET)
				if (nonHighBmp.length > 0) {
					nfa.chars[q].push({ chars: nonHighBmp, to: t.to })
					if (hasSurrogates) {
						const nonLow = subtractCharSets(nonHighBmp, LOW_SURROGATE_CHAR_SET)
						if (nonLow.length > 0)
							nfa.chars[n + q].push({ chars: nonLow, to: t.to })
					}
				}
				if (highPart.length > 0) {
					nfa.chars[q].push({ chars: highPart, to: n + t.to })
					nfa.chars[n + q].push({ chars: highPart, to: n + t.to })
				}
			}
			const astralPart = intersectCharSets(t.chars, ASTRAL_CHAR_SET)
			for (let r = 0; r < astralPart.length; r += 2) {
				if (
					!addSurrogatePairRange(nfa, q, t.to, astralPart[r], astralPart[r + 1])
				)
					return null
				if (
					hasSurrogates &&
					!addSurrogatePairRange(
						nfa,
						n + q,
						t.to,
						astralPart[r],
						astralPart[r + 1]
					)
				)
					return null
			}
		}
	}
	const lowered = determinizeNfa(nfa, false, BMP_MAX, MAX_DFA_STATES)
	return lowered ? minimizeDfa(lowered) : null
}

const addSurrogatePairRange = (
	nfa: Nfa,
	from: number,
	to: number,
	loCp: number,
	hiCp: number
): boolean => {
	const loOffset = loCp - 0x10000
	const hiOffset = hiCp - 0x10000
	const h1 = 0xd800 + (loOffset >> 10)
	const l1 = 0xdc00 + (loOffset & 0x3ff)
	const h2 = 0xd800 + (hiOffset >> 10)
	const l2 = 0xdc00 + (hiOffset & 0x3ff)

	const link = (hLo: number, hHi: number, lLo: number, lHi: number) => {
		const mid = addNfaState(nfa)
		if (mid === null) return false
		nfa.chars[from].push({ chars: [hLo, hHi], to: mid })
		nfa.chars[mid].push({ chars: [lLo, lHi], to })
		return true
	}

	if (h1 === h2) return link(h1, h2, l1, l2)

	let midStart = h1
	let midEnd = h2
	if (l1 > 0xdc00) {
		if (!link(h1, h1, l1, 0xdfff)) return false
		midStart++
	}
	if (l2 < 0xdfff) {
		if (!link(h2, h2, 0xdc00, l2)) return false
		midEnd--
	}
	if (midStart <= midEnd) {
		if (!link(midStart, midEnd, 0xdc00, 0xdfff)) return false
	}
	return true
}

// returns the single string accepted by a trimmed non-empty UTF-16 DFA, or null
export const singleStringOf = (dfa: SymbolicDfa): string | null => {
	const units: number[] = []
	const visited = new Set<number>()
	let q = dfa.start
	while (true) {
		if (visited.has(q)) return null
		visited.add(q)
		const ts = dfa.states[q]
		if (dfa.accept[q]) {
			if (ts.length > 0) return null
			return dfa.unicode ?
					String.fromCodePoint(...units)
				:	String.fromCharCode(...units)
		}
		if (ts.length !== 1) return null
		const t = ts[0]
		if (charSetSize(t.chars) !== 1) return null
		units.push(t.chars[0])
		q = t.to
	}
}

export const lengthBoundsOf = (dfa: SymbolicDfa): LengthBounds | null => {
	const utf16 = dfa.unicode ? lowerUnicodeToUtf16(dfa) : dfa
	if (!utf16) return null
	const n = utf16.states.length
	if (!utf16.accept.some(Boolean)) return null

	// BFS shortest path (every transition in UTF-16 DFA is 1 code unit)
	const dist = new Int32Array(n).fill(0x7fffffff)
	dist[utf16.start] = 0
	const queue: number[] = [utf16.start]
	let min = Number.POSITIVE_INFINITY
	for (let i = 0; i < queue.length; i++) {
		const q = queue[i]
		const d = dist[q]
		if (utf16.accept[q]) {
			min = d
			break
		}
		for (const t of utf16.states[q]) {
			if (d + 1 < dist[t.to]) {
				dist[t.to] = d + 1
				queue.push(t.to)
			}
		}
	}
	if (!Number.isFinite(min)) return null

	// 3-color DFS for cycle detection & topological order
	const color = new Uint8Array(n)
	const postOrder: number[] = []
	let hasCycle = false

	const dfs = (u: number): void => {
		color[u] = 1
		for (const t of utf16.states[u]) {
			if (color[t.to] === 1) {
				hasCycle = true
				return
			}
			if (color[t.to] === 0) {
				dfs(t.to)
				if (hasCycle) return
			}
		}
		color[u] = 2
		postOrder.push(u)
	}
	dfs(utf16.start)
	if (hasCycle) return { min, max: Number.POSITIVE_INFINITY }

	const maxDist = new Int32Array(n).fill(-1)
	maxDist[utf16.start] = 0
	let max = 0
	for (let i = postOrder.length - 1; i >= 0; i--) {
		const q = postOrder[i]
		const d = maxDist[q]
		if (d < 0) continue
		if (utf16.accept[q] && d > max) max = d
		for (const t of utf16.states[q]) {
			if (d + 1 > maxDist[t.to]) maxDist[t.to] = d + 1
		}
	}
	return { min, max }
}

// checks whether a trimmed UTF-16 DFA accepts at least one string of exact length `target`
export const acceptsExactLength = (
	dfa: SymbolicDfa,
	bounds: LengthBounds,
	target: number
): boolean | undefined => {
	if (target < bounds.min || target > bounds.max) return false
	if (target === bounds.min || target === bounds.max) return true
	if (target > MAX_EXACT_LENGTH_DP) return undefined

	const utf16 = dfa.unicode ? lowerUnicodeToUtf16(dfa) : dfa
	if (!utf16) return undefined

	let current = new Set<number>([utf16.start])
	for (let len = 0; len < target; len++) {
		if (current.size === 0) return false
		const next = new Set<number>()
		for (const q of current) {
			for (const t of utf16.states[q]) next.add(t.to)
		}
		current = next
	}
	for (const q of current) {
		if (utf16.accept[q]) return true
	}
	return false
}

// compiles a lookaround-free AST (already wrapped for substring/anchor matching) to a DFA
const compilePlainAst = (
	ast: RegexAst,
	flags: ParsedRegexFlags,
	anchoredStart: boolean,
	anchoredEnd: boolean
): SymbolicDfa | null => {
	const full = fullCharSet(flags.maxChar)
	const starAny: RegexAst = {
		kind: "quant",
		body: { kind: "chars", set: full },
		min: 0,
		max: Number.POSITIVE_INFINITY
	}

	const features: AstFeatures = {
		hasAnchor: false,
		hasWordBoundary: false,
		hasLookaround: false
	}
	scanFeatures(ast, features)
	if (features.hasLookaround) return null

	// fast path: whole-string ^...$ with no internal anchors or word boundaries
	let body = ast
	let needAnchorPass = false
	if (!flags.multiline && !flags.sticky && !features.hasWordBoundary) {
		const items = body.kind === "seq" ? [...body.items] : [body]
		let startAnchored = anchoredStart
		let endAnchored = anchoredEnd
		const firstItem = items[0]
		if (
			!startAnchored &&
			firstItem?.kind === "anchor" &&
			firstItem.anchor === "start"
		) {
			items.shift()
			startAnchored = true
		}
		const lastItem = items[items.length - 1]
		if (
			!endAnchored &&
			lastItem?.kind === "anchor" &&
			lastItem.anchor === "end"
		) {
			items.pop()
			endAnchored = true
		}
		const stripped: RegexAst =
			items.length === 0 ? { kind: "empty" }
			: items.length === 1 ? items[0]
			: { kind: "seq", items }
		const innerFeatures: AstFeatures = {
			hasAnchor: false,
			hasWordBoundary: false,
			hasLookaround: false
		}
		scanFeatures(stripped, innerFeatures)
		if (!innerFeatures.hasAnchor) {
			const seq: RegexAst[] = []
			if (!startAnchored) seq.push(starAny)
			if (stripped.kind !== "empty") seq.push(stripped)
			if (!endAnchored) seq.push(starAny)
			body =
				seq.length === 0 ? { kind: "empty" }
				: seq.length === 1 ? seq[0]
				: { kind: "seq", items: seq }
		} else {
			needAnchorPass = true
		}
	} else {
		needAnchorPass = features.hasAnchor || flags.sticky
	}

	if (needAnchorPass || features.hasWordBoundary || flags.multiline) {
		const seq: RegexAst[] = []
		if (anchoredStart || flags.sticky)
			seq.push({ kind: "anchor", anchor: "start" })
		else seq.push(starAny)
		seq.push(ast)
		if (anchoredEnd) seq.push({ kind: "anchor", anchor: "end" })
		else seq.push(starAny)
		body = { kind: "seq", items: seq }
		if (anchoredStart || anchoredEnd) needAnchorPass = true
	}

	let nfa: Nfa | null = createNfa()
	const frag = buildFragment(nfa, body)
	if (!frag) return null
	nfa.start = frag.start
	nfa.accept = frag.end

	if (needAnchorPass) {
		nfa =
			flags.multiline ? lowerMultilineAnchors(nfa) : lowerStartEndAnchors(nfa)
		if (!nfa) return null
	}
	if (features.hasWordBoundary) {
		const wordSet =
			flags.unicode && flags.ignoreCase ? WORD_IU_CHAR_SET : WORD_CHAR_SET
		nfa = lowerWordBoundaries(nfa, wordSet)
		if (!nfa) return null
	}

	return determinizeNfa(nfa, flags.unicode, flags.maxChar, MAX_DFA_STATES)
}

// compiles a single sequence branch, supporting anchored leading lookaheads
// ^(?:(?=R)|(?!R))*Rest and trailing lookbehinds Rest(?:(?<=R)|(?<!R))*$
const compileBranch = (
	ast: RegexAst,
	flags: ParsedRegexFlags
): SymbolicDfa | null => {
	const features: AstFeatures = {
		hasAnchor: false,
		hasWordBoundary: false,
		hasLookaround: false
	}
	scanFeatures(ast, features)
	if (!features.hasLookaround) return compilePlainAst(ast, flags, false, false)
	if (flags.multiline) return null

	const items = ast.kind === "seq" ? [...ast.items] : [ast]
	const constraints: SymbolicDfa[] = []

	// extract leading anchored lookaheads: ^(?=R)(?!S)... or sticky (?=R)...
	let startIdx = 0
	const firstBranchItem = items[0]
	const startsWithStart =
		firstBranchItem?.kind === "anchor" && firstBranchItem.anchor === "start"
	const hasLeadingStart = flags.sticky || startsWithStart
	if (hasLeadingStart) {
		startIdx = startsWithStart ? 1 : 0
		while (startIdx < items.length) {
			const item = items[startIdx]
			if (item.kind !== "lookaround" || item.direction !== "ahead") break
			let laDfa = compileBranch(
				{
					kind: "seq",
					items: [{ kind: "anchor", anchor: "start" }, item.body]
				},
				{ ...flags, sticky: false }
			)
			if (!laDfa) return null
			if (item.negate) laDfa = complementDfa(laDfa)
			constraints.push(laDfa)
			startIdx++
		}
	}

	// extract trailing anchored lookbehinds: ...(?<=R)(?<!S)$
	let endIdx = items.length
	const lastBranchItem = endIdx > startIdx ? items[endIdx - 1] : undefined
	const hasTrailingEnd =
		lastBranchItem?.kind === "anchor" && lastBranchItem.anchor === "end"
	if (hasTrailingEnd) {
		endIdx--
		while (endIdx > startIdx) {
			const item = items[endIdx - 1]
			if (item.kind !== "lookaround" || item.direction !== "behind") break
			let lbDfa = compileBranch(
				{
					kind: "seq",
					items: [item.body, { kind: "anchor", anchor: "end" }]
				},
				{ ...flags, sticky: false }
			)
			if (!lbDfa) return null
			if (item.negate) lbDfa = complementDfa(lbDfa)
			constraints.push(lbDfa)
			endIdx--
		}
	}

	if (constraints.length === 0) return null

	const remaining: RegexAst[] = []
	if (hasLeadingStart && !flags.sticky)
		remaining.push({ kind: "anchor", anchor: "start" })
	for (let i = startIdx; i < endIdx; i++) remaining.push(items[i])
	if (hasTrailingEnd) remaining.push({ kind: "anchor", anchor: "end" })

	const restAst: RegexAst =
		remaining.length === 0 ? { kind: "empty" }
		: remaining.length === 1 ? remaining[0]
		: { kind: "seq", items: remaining }

	let result = compilePlainAst(restAst, flags, false, false)
	if (!result) return null
	for (const c of constraints) {
		result = intersectDfa(result, c, MAX_PRODUCT_STATES)
		if (!result) return null
	}
	return result
}

export const compileRegexToDfa = (
	source: string,
	flags?: string
): SymbolicDfa | null => {
	const parsed = parseRegex(source, flags)
	if (!parsed) return null

	const { ast, flags: f } = parsed
	const features: AstFeatures = {
		hasAnchor: false,
		hasWordBoundary: false,
		hasLookaround: false
	}
	scanFeatures(ast, features)

	let dfa: SymbolicDfa | null
	if (!features.hasLookaround) {
		dfa = compilePlainAst(ast, f, false, false)
	} else if (ast.kind === "alt") {
		let acc: SymbolicDfa | null = null
		for (const branch of ast.branches) {
			const branchDfa = compileBranch(branch, f)
			if (!branchDfa) return null
			acc = acc ? unionDfa(acc, branchDfa, MAX_PRODUCT_STATES) : branchDfa
			if (!acc) return null
		}
		dfa = acc
	} else {
		dfa = compileBranch(ast, f)
	}

	return dfa ? minimizeDfa(dfa) : null
}

// returns the unique Myhill-Nerode canonical minimal DFA in unified UTF-16
// code-unit space [0, 0xffff], so equivalent u and non-u regexes always produce
// the exact same canonical DFA and key
export const canonicalizeDfa = (dfa: SymbolicDfa): SymbolicDfa | null =>
	dfa.unicode ? lowerUnicodeToUtf16(dfa) : minimizeDfa(dfa)

const canonicalKeyCache = new WeakMap<SymbolicDfa, string>()

// deterministic serialization of a canonicalized minimal UTF-16 DFA; by
// Myhill-Nerode + sorted-transition BFS numbering, two reducible regexes accept
// the exact same set of JS strings iff their canonicalDfaKeys match
export const canonicalDfaKey = (dfa: SymbolicDfa): string => {
	let cached = canonicalKeyCache.get(dfa)
	if (cached !== undefined) return cached
	let out = ""
	for (let q = 0; q < dfa.states.length; q++) {
		out += dfa.accept[q] ? "1:" : "0:"
		const ts = dfa.states[q]
		for (let i = 0; i < ts.length; i++) {
			out += `${charSetKey(ts[i].chars)}>${ts[i].to},`
		}
		out += ";"
	}
	canonicalKeyCache.set(dfa, out)
	return out
}

export const isUniversalDfa = (dfa: SymbolicDfa): boolean => {
	const utf16 = canonicalizeDfa(dfa)
	if (!utf16) return false
	return (
		utf16.states.length === 1 &&
		utf16.accept[0] &&
		utf16.states[0].length === 1 &&
		utf16.states[0][0].to === 0 &&
		charSetsEqual(utf16.states[0][0].chars, fullCharSet(BMP_MAX))
	)
}

// tests whether a SymbolicDfa accepts a string (used in differential tests)
export const dfaAccepts = (dfa: SymbolicDfa, s: string): boolean => {
	let q = dfa.start
	if (dfa.unicode) {
		for (let i = 0; i < s.length;) {
			const cp = s.codePointAt(i)!
			i += cp > 0xffff ? 2 : 1
			q = targetFor(dfa.states[q], cp)
			if (q === -1) return false
		}
	} else {
		for (let i = 0; i < s.length; i++) {
			q = targetFor(dfa.states[q], s.charCodeAt(i))
			if (q === -1) return false
		}
	}
	return dfa.accept[q]
}

export const dfaEquals = (
	a: SymbolicDfa,
	b: SymbolicDfa
): boolean | undefined => {
	const sub1 = isSubsetDfa(a, b)
	if (sub1 !== true) return sub1
	return isSubsetDfa(b, a)
}

export const areCharSetsDisjoint = (a: CharSet, b: CharSet): boolean =>
	!charSetsOverlap(a, b)

export { charSetsEqual }
