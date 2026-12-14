import {
	addErrors,
	addMorphErrs,
	alikeIssue,
	appliesValues,
	arrayIndexMatcher,
	arrayPathKeyOf,
	copyOf,
	definedIssues,
	defineProperty,
	describePredicate,
	discriminatesBooleans,
	failsInBranches,
	findsOnRead,
	firstIssuesClass,
	hasOwn,
	holdsOnlyIndices,
	issueLineOf,
	issuesClass,
	labelsValues,
	listedIssue,
	marksFailedItems,
	matchesRepeated,
	messageOf,
	pipeApplied,
	pipeChecked,
	pipeTransformed,
	rejected,
	rejects,
	reportsUndeclared,
	rewritesUnions,
	runtimeConfig,
	setOwnValue,
	silentCtx,
	stopsAtFirst,
	testsKeysIn,
	TransformErrors,
	transformedInApply,
	transformsBranches,
	transformsValid,
	traversesUnions,
	type ArkErrorCode,
	type ArkErrors,
	type SiteContext
} from "arktype/schema/runtime"
import { isValidDate, tryParseNumericOrUndef, type Fn } from "@ark/util"
import { describeValues, printValue, type Checker } from "./checkers.ts"
import { failsBranches, stops, unreadOf } from "./runtime.ts"

export { hasOwn }

type DirectErrorApply = (data: any, ctx: any, msg?: string) => boolean

/** a Direct allows-convention check; c is either a failure ctx (error mode) or msg (allows/probe mode) */
export interface DirectCheck {
	(data: any, ctxOrMsg?: any, msg?: string): boolean
	/** explicit error-reporting apply (used by dArrL, dClosed) */
	e?: DirectErrorApply | undefined
	/** transform for data that passed validation (defaults, delete, morph) */
	t?: DirectTransform | undefined
	/** fused single-pass validate + transform returning transformed value or dDis */
	f?: ((data: any) => unknown) | undefined
	/** domain-union description where it differs from its domain's default (e.g. "an array") */
	d?: string | undefined
	/** required-missing description (presence also marks non-object DirectChecks) */
	m?: string | undefined
	/** configured message carried by dSay for missing required keys */
	s?: string | undefined
	/** 1 when pure (no narrows/side effects) so error walk skips valid values */
	p?: 1 | undefined
	/** the object check a dSub wraps */
	_s?: DirectCheck | undefined
	/** an object check's plan, found by probing it once */
	_o?: Plan | undefined
	/** element check for dArrL loops */
	_el?: DirectCheck | undefined
	/** 1=string, 2=number, 3=boolean, 4=Date, 5=strRange, 6=numRange for inline error checks */
	_k?: 1 | 2 | 3 | 4 | 5 | 6 | undefined
	/** upper bound for inline strRange/numRange checks */
	_hi?: number | undefined
	/** lower bound for inline strRange/numRange checks */
	_lo?: number | undefined
	/** a value the leaf passes, which r gives the key it failed on to run past it */
	_v?: unknown
	/** leading property prefix thunk factored by dPre */
	_pre?: (() => ObjOp[]) | undefined
}

type DirectDefaultWrite = (data: any, ctx?: any) => unknown

export interface DirectTransform {
	(data: any, ctx?: any): unknown
	/** where it reports to a ctx, rather than returning what fails */
	c?: 1 | undefined
	/** marks a morph or failing-default transform so parents apply it on error paths */
	m?: 1 | undefined
	/** runs this morph transform on a valid child during an error traversal */
	a?: ((ctx: any, data: unknown) => boolean) | undefined
}

type DirectWrittenValues = {
	transformed(t: DirectTransform, value: unknown, k: PropertyKey): unknown
	failed(): unknown
	defaulted(write: DirectDefaultWrite, out: any): void
}

type DirectSpecEntry = readonly [
	key: string,
	kind: number,
	first?: any,
	second?: any
]

type DirectMorphStep = {
	(data: any, ctx?: any): unknown
	p?: 1
}

type DirectFailWrite = (
	d: any,
	values: DirectWrittenValues,
	copy: typeof copyOf
) => any

type DirectIndexSignature = readonly [key: DirectCheck, value: DirectCheck]

// flags in ObjOp:
// 1: optional (skip when !(k in data))
// 2: defaultsUndefined
// 4: literal default (op[3] = default value, op[4] = optional msg)
// 8: write default fn (op[3] = DirectDefaultWrite, op[4] = optional msg)
// 16: inline dReq/dHas op whose op[3] is a child DirectCheck (may have .t)
// 32: inline dAr/dOptA op whose op[3] is an element DirectCheck (may have .t)
// 64: inline op whose op[1] is InlineOpErr(v, ctx, msg, isMissing, op)
// 128: pure, so a valid value passes op[1](v) and is never walked
// 512-3584: op[1]'s _k, a leaf ao checks inline (isK)
// 4096: op[1] is a plain object's check, whose failures ao walks into
type InlineOpErr = (
	v: unknown,
	ctx: any,
	msg: string | undefined,
	isMissing: boolean,
	op: ObjOp
) => boolean

// an array op's extra holds its element check's facts, written at its first walk
type ObjOp = [
	key: string,
	target: DirectCheck | InlineOpErr,
	flags: number,
	...extra: any[]
]

// an object check's ops as ao walks them: each op's key, flags and target, then
// the op, in one array. Keyed through ops one array each, a key ao read cost
// it five dependent loads before the compare (errors moltar -6%, first moltar
// strict -9%). p is set where every op is pure, for a frozen fn
type Plan = unknown[] & { p?: 0 | 1 }

type ProbeState = [
	box: any,
	ops: ObjOp[],
	map: Map<symbol, string>,
	record: typeof probe,
	unk: string[],
	idx: number
]

// sentinel returned by fused single-pass validate+transform on invalid or non-plain input
export const dDis: unique symbol = /* @__PURE__ */ Symbol()

export const dNumParse = (v: unknown): unknown => {
	const n = tryParseNumericOrUndef(v)
	return n !== undefined ? n : dDis
}

// constant array starting in PACKED_ELEMENTS so the first probe unshift
// never triggers an ElementsKind transition deopt on a leaf's pr.length check
const pr: ProbeState[] = /* @__PURE__ */ (() => {
	const a: ProbeState[] = [null as never]
	a.pop()
	return a
})()

// what a leaf last failed on, the leaf (dS, dN and dB their _k, see dS), and
// the message it was passed, which r reads after each run. vars, since a
// let's every write from a leaf checks it first for the TDZ, which doubled
// their bytecode
// eslint-disable-next-line no-var
var leafV: unknown, leafF: DirectCheck | number, leafM: string | undefined

// dS, dN and dB by their _k, each set as it's created, so r names them
// without holding them in a bundle that has none
const leaves: DirectCheck[] = []

// read from a context slot, which keeps dN at 27 bytes of bytecode where
// loading Number first made it 32, past the 30 V8 inlines a function at
// whatever its caller's budget. Called, as a bundle can't drop an unused
// property read
const isFinite = /* @__PURE__ */ (() => Number.isFinite)()

export const dNO = (v: unknown): boolean =>
	!(v instanceof Object) && Object(v) !== v

const isCtx = (c: unknown): c is any => !!(c as any)?._e

const isTok = (v: unknown): boolean =>
	pr.length > 0 &&
	(v === undefined ? pr[0][4].length > 0 : pr[0][2].has(v as symbol))

// the factories a module's validators call as it loads are parenthesized
// (kept by satisfies), which V8 compiles with the module rather than parsing
// twice: once with it and again at their first call (shop's cold start 0.1ms)
const un = ((f: any): DirectCheck => f._ ?? f.allows ?? f) satisfies Fn

const errCount = (ctx: any): number => ctx.errN ?? ctx._.length

// the path a ctx is at: issues' _p, or a Traversal's path
const pathOf = (ctx: any): PropertyKey[] => ctx._p ?? ctx.path

const isStop = (ctx: any): boolean => !!(stopsAtFirst || ctx.failFast)

const probe = (
	v: unknown,
	target: DirectCheck | InlineOpErr,
	flags = 0,
	...extra: any[]
): boolean => {
	const s = pr[0]
	const k = v === undefined ? s[4][s[5]++] : s[2].get(v as symbol)
	return k !== undefined && !!s[1].push([k, target, flags, ...extra])
}

const probeK = (
	d: unknown,
	k: string,
	target: DirectCheck | InlineOpErr,
	flags: number,
	...extra: any[]
): boolean => d === pr[0][0] && !!pr[0][1].push([k, target, flags, ...extra])

// a leaf with no value r can give it (a pattern's, an exclusive range's)
// calls dF where it fails, after reading pr itself, as a call there each
// failing call reached cost parse constraints 5% and allows moltar invalid 7%
export const dF = (v: unknown, fn: DirectCheck, msg?: string): boolean =>
	pr.length > 0 && pr[0][3](v, fn, 0, msg)

const dFail = (v: unknown, fn: DirectCheck, c: any, msg?: string): boolean =>
	isCtx(c) ? !c._e(v, "domain", "an object", msg) : dF(v, fn, c)

const dPure = ((f: DirectCheck, m: string): DirectCheck => (
	(f.m = m),
	(f.p = 1),
	f
)) satisfies Fn

// a leaf's check by its _k, t the leaf itself. A Date is checked by calling
// dDate, so a bundle without one leaves out isValidDate
const isK = (k: number, v: unknown, t?: DirectCheck): boolean =>
	k === 1 ? typeof v === "string"
	: k === 2 ? isFinite(v)
	: k === 3 ? v === true || v === false
	: k === 4 ? t!(v)
	: k === 5 ?
		typeof v === "string" && v.length <= t!._hi! && v.length >= t!._lo!
	:	typeof v === "number" && v <= t!._hi! && v >= t!._lo!

// a leaf: its hot path takes only data (and the message a linked call
// passes), so TurboFan inlines it whole, and failing calls never reach it
// with a ctx to widen its feedback. .e reports its failure into a ctx
const dLeaf = ((
	f: DirectCheck,
	code: ArkErrorCode,
	desc: string,
	k?: 1 | 2 | 3 | 4,
	m: string = desc
): DirectCheck => {
	f.e = (v, c, msg) => f(v) || !c._e(v, code, desc, msg)
	if (k) {
		leaves[(f._k = k)] = f
		// what dS, dN and dB pass. _k starts at 1, so index 0 is a hole, where
		// a 0 cost saas 2 bytes gzipped
		// eslint-disable-next-line no-sparse-arrays
		f._v = [, "", 0, true][k]
	}
	return dPure(f, m)
}) satisfies Fn

const lenMax = ((n: number, u: string): string =>
	`at most ${n} ${u}${n === 1 ? "" : "s"}`) satisfies Fn

const lenMin = ((n: number, u: string): string =>
	n === 1 ? "non-empty" : `at least ${n} ${u}s`) satisfies Fn

const withCtxMsg = <t>(ctx: any, msg: string | undefined, fn: () => t): t => {
	if (msg === undefined) return fn()
	const prev = ctx._e
	ctx._e = (d: unknown, code: unknown, exp: unknown) =>
		prev.call(ctx, d, code, exp, msg)
	try {
		return fn()
	} finally {
		ctx._e = prev
	}
}

const primDesc = ["", "a string", "a number", "boolean"]

let readHeld: Set<string> | undefined

// the keys src, a check's source, reads from its first parameter (p.k,
// p["k"] or p[0]), in the order it reads them, setting readHeld to those
// tested with `in`. The parameter is an arrow's or a function's first, where a
// link adds _o after it and stripping TS types leaves spaces around it. One
// RegExp for every check, as compiling RegExps for each cost shop's first
// parse ~0.4ms. Its strings are matched whole, so no key's text is read as a
// read, and where no check tests a key with `in` (testsKeysIn), a bundle
// ships neither readHeld nor the `in` after them (sizeScale -47..-49 B gz)
const readsOf = (src: string): string[] => {
	const reads: string[] = []
	if (testsKeysIn) readHeld = undefined
	const p = /^(?:function[^(]*\()?\(?\s*([\w$]+)/.exec(src)?.[1]
	if (!p) return reads
	const re =
		testsKeysIn ?
			/([\w$]+)(?:\.([\w$]+)|\[("(?:\\.|[^"])*"|\d+)])|("(?:\\.|[^"])*")( *in\b)?/g
		:	/([\w$]+)(?:\.([\w$]+)|\[("(?:\\.|[^"])*"|\d+)])|"(?:\\.|[^"])*"/g
	for (let m: RegExpExecArray | null; (m = re.exec(src));) {
		if (m[1] === p) reads.push(m[2] ?? JSON.parse(m[3]) + "")
		if (testsKeysIn && m[5]) (readHeld ??= new Set()).add(JSON.parse(m[4]))
	}
	return reads
}

// single self-contained engine factory so runtimeCyclesOf sees zero top-level cycles
const engine = /* @__PURE__ */ (() => {
	// each fn's plan, with p set where every op is pure for a frozen fn, which
	// can't carry fn.p (what the error walk reads first)
	const plans = new WeakMap<DirectCheck, Plan>()
	// a dSub's purity is read via pureOf(t) after unwrapping t._s
	const isPure = (fn: DirectCheck): boolean => !!(fn.p || plans.get(fn)?.p)

	const isObj = (t: any): boolean => !t.e && !t.t && (t.m ?? t.d) === undefined

	// fn's own ops, as a transform reads them, without what o finds of its
	// children (shop's first parse found every object it holds). It probes
	// fn with a box holding the keys fn's source reads from its parameter:
	// undefined, each key taken in the order the source reads it by the
	// check that fails on it, or where a check passes undefined, a symbol per
	// key, mapped back to it. A Proxy's reads would find the keys without the
	// source, but every load site of fn that sees one compiles to a generic
	// load for good: parse moltar 4 -> 25ns once a call had failed. The box
	// is parsed from JSON, as an object with too many keys written to it
	// would be a dictionary, which TurboFan reads as generically. Parsed with
	// data's keys, it takes data's maps, so it parses with strings, which
	// each run overwrites: a 0 where data holds a string, boolean or object
	// widened that field to tagged for data too, slowing every check reading
	// it once any error had been walked (allows moltar 3.10 -> 3.27ns).
	// Number fields widen regardless, as runs write undefined to them.
	// Unheld: o holds what it finds, as does each transform reading them, so
	// a check is probed again only where both read it
	const r = (fn: DirectCheck): ObjOp[] => {
		if (fn._pre) return fn._pre()
		let map: Map<symbol, string> | undefined
		const found: ObjOp[] = []
		// keys fn checks with in, which it reads only where they are present,
		// held in readHeld until below, as fn's runs read no check's source
		const reads = readsOf("" + fn)
		const box = JSON.parse(`{${reads.map(k => JSON.stringify(k) + ':""')}}`)
		const st: ProbeState = [box, found, map as never, probe, reads, 0]
		pr.unshift(st)
		try {
			for (let syms: 1 | undefined; ; syms = 1) {
				if (syms) map = st[2] = new Map()
				// Pass 1 fills with undefined (no Map/Symbols); Pass 2 runs only when
				// a check passes undefined and needs Symbol probes
				let v: any
				for (const k of reads) box[k] = syms && (map!.set((v = Symbol()), k), v)
				found.length = 0
				// a leaf stops fn where it fails, writing what it failed on
				// rather than calling probe (see dS), so each takes a run of its
				// own, after which its _v passes it. Each run finds again what the
				// runs before it found, which takes the place it was first found
				// in below
				for (;;) {
					// the reads holding undefined, each taken by a check failing on it
					st[4] = reads.filter(k => box[k] === undefined)
					st[5] = 0
					// none failed, as no leaf is the box
					leafF = box
					fn(box)
					// dS, dN and dB by their _k; another leaf, read as its source,
					// is no index
					leafF = leaves[leafF as number] ?? leafF
					// through dF, as object checks call it where data isn't an
					// object, and where only they had, it stayed cold, called out
					// of line from every check it was in (parse moltar 3.3 -> 4.2ns)
					if (leafF === box || !dF(leafV, leafF, leafM)) break
					box[found[found.length - 1][0]] = leafF._v
				}
				if (syms || st[5] === st[4].length) break
			}
		} finally {
			pr.shift()
		}
		const slots: Record<string, number> = {}
		const out: ObjOp[] = []
		for (const op of found) {
			const k = op[0]
			if (testsKeysIn && readHeld?.has(k) && !(op[2] & 17)) (op as any)[2] |= 1
			if (hasOwn(slots, k)) out[slots[k]] = op
			else slots[k] = out.push(op) - 1
		}
		// each keyed by the string for..in reads, which is internalized, so ao
		// tells a data key from its op's by reference: one read from fn's
		// source is a copy, compared character by character
		for (const k in slots) if (hasOwn(slots, k)) (out[slots[k]] as any)[0] = k
		return out
	}

	// whether t is pure, finding an object's ops first, and a dSub's purity
	// as its object's. Found at its first walk instead, after fn's purity
	// had been, fn stayed impure for good, each walk checking its valid
	// children again
	const pureOf = (t: any): boolean => {
		const c = t._s ?? t
		// o returns ops it's found already
		if (!isPure(c) && isObj(c)) o(c)
		return isPure(c)
	}

	const o = (fn: DirectCheck): Plan => {
		let out = fn._o ?? plans.get(fn)
		if (out) return out
		// a frozen fn's plan and purity are held apart from it
		const open = Object.isExtensible(fn)
		out = []
		if (open) fn._o = out
		else plans.set(fn, out)
		out.p = 0
		let pure = 1
		for (const op of r(fn) as any[]) {
			const [, t, f, ch] = op
			if (f & 8) pure = 0
			if (f & 64) {
				if (!(f & 48) || !pureOf(ch)) pure = 0
			} else if (!pureOf(t)) pure = 0
			else if (!t._el && !(appliesValues && t.t?.a)) {
				// what failOp reads of t is held after any op's extra (at most a
				// default and its message), each read of t megamorphic as every
				// check is a function of its own shape: a plain object's ops, or
				// where it has no transform, its e. op[4] is written first, as
				// op[5] past a four-item op left it holey, and each error walk
				// after 2-5% slower for its polymorphic loads
				op[4] = op[4]
				op[5] =
					t.t ? 0
					: isObj(t) ? o(t)
					: t.e
				op[2] |= 128 | ((t._k ?? 0) << 9) | (+isObj(t) << 12)
			}
			out.push(op[0], op[2], t, op)
		}
		if (pure) (open ? fn : out).p = 1
		return out
	}

	// declared with var before failOp so closures inside failOp emit no TDZ
	// ThrowReferenceErrorIfHole checks, shrinking failOp's bytecode for inlining
	// eslint-disable-next-line no-var
	var d = (
		fn: DirectCheck,
		data: unknown,
		ctx: any,
		msg?: string,
		br?: 1 | 2
	): boolean => {
		if (appliesValues && br && fn.t?.a) {
			if (fn(data)) {
				const n = errCount(ctx)
				return !(fn.t.a(ctx, data) && isStop(ctx) && errCount(ctx) > n)
			}
		} else if (
			br === 1 &&
			fn.t &&
			(appliesValues && (fn as any).a ?
				!(ctx as any).chkOnly && (fn as any).a(data, ctx)
			:	fn(data))
		)
			return true
		return (
			fn.e ? fn.e(data, ctx, msg)
			: (fn.m ?? fn.d) !== undefined ? fn(data, ctx, msg)
			: a(fn, data, ctx, msg)
		)
	}

	const failOp = (
		op: ObjOp,
		k: string,
		v: unknown,
		ktag: number,
		ctx: any,
		path: PropertyKey[]
	): boolean => {
		const t: any = op[1]
		const f = op[2]
		path.push(k)
		const m = f & 12 ? op[4] : op[3]
		const ok =
			f & 64 ? t(v, ctx, undefined, false, op)
				// op[5] caches nested plans or leaf error handlers discovered by o(),
				// avoiding megamorphic property reads on t
			: f & 4096 ? !!ao(op[5], v, ctx, m)
			: ktag && ktag < 4 ?
				!ctx._e(v, ktag === 3 ? "discriminant" : "domain", primDesc[ktag], m)
			: op[5] ? op[5](v, ctx, m)
			: d(t, v, ctx, m, 1)
		path.pop()
		return ok
	}

	// eslint-disable-next-line no-var
	var ao = (
		ops: Plan,
		data: any,
		ctx: any,
		msg?: string,
		removed?: string
	): boolean | 2 => {
		if (dNO(data)) return !ctx._e(data, "domain", "an object", msg)
		const path = pathOf(ctx)
		const len = ops.length
		let i = 0
		// an array's for..in has no enum cache, and once one is walked here
		// data[k] below deopts on every plain object after it, ~300 times: a
		// call passing an array where an object belongs cost every later error
		// walk ~5x. Its keys are read by the loop after, as a reordered object's
		if (!Array.isArray(data)) {
			for (const k in data) {
				if (i >= len) {
					// only dClosed passes removed, which a bundle rejecting no
					// undeclared key ships without this walk (sizeScale -51..-55 B gz)
					if (!reportsUndeclared || !removed) break
					if (!hasOwn(data, k)) continue
					path.push(k)
					const stop = ctx._e(data[k], "undeclared", removed)
					path.pop()
					if (stop) return false
					continue
				}
				if (k !== ops[i]) break
				const f = ops[i + 1] as number
				const t: any = ops[i + 2]
				i += 4
				const ktag = f >> 9
				const v = data[k]
				// the last op is walked into without its check: data reaching
				// it in order failed its own check, most often at its last key
				// (a nested object's, whose check would run twice)
				if (ktag) {
					if (isK(ktag, v, t)) continue
				} else if (i < len && f & 128 && t(v) === true) continue
				if (!failOp(ops[i - 1] as ObjOp, k, v, ktag, ctx, path)) return false
			}
		}
		if (i === len) return true
		for (; i < len; i += 4) {
			const k = ops[i] as string
			const f = ops[i + 1] as number
			const t: any = ops[i + 2]
			const v = data[k]
			const ktag = f >> 9
			if (v === undefined && !(k in data)) {
				if (f & 1) continue
				const op = ops[i + 3] as ObjOp
				path.push(k)
				const ok =
					f & 64 ?
						t(data, ctx, undefined, true, op)
					:	!ctx._e(data, "required", t.m ?? t.d ?? "an object", op[3] ?? t.s)
				path.pop()
				if (!ok) return false
				continue
			}
			if (ktag) {
				if (isK(ktag, v, t)) continue
			} else if (f & 128 && t(v) === true) continue
			if (!failOp(ops[i + 3] as ObjOp, k, v, ktag, ctx, path)) return false
		}
		return reportsUndeclared && removed ? 2 : true
	}

	const a = (fn: DirectCheck, data: any, ctx: any, msg?: string): boolean =>
		!!ao(o(fn), data, ctx, msg)

	return { o, a, ao, d, p: pureOf, r }
})()

// sub-object wrapper for object validators whose top-level creator hoists !dNO(data)
export const dSub = ((fn: DirectCheck): DirectCheck => {
	const s: DirectCheck = (d, c, m) => (dNO(d) ? dFail(d, s, c, m) : fn(d))
	s.m = "an object"
	s.t = fn.t
	s._s = fn
	s.e = (d, c, m) => engine.d(fn, d, c, m)
	return s
}) satisfies Fn

// factors a common leading required property check out of object validator bodies
export const dPre = ((
	key: string,
	head: DirectCheck,
	rest: DirectCheck
): DirectCheck => {
	const c = un(head)
	const f: DirectCheck = d => c(d[key]) && rest(d)
	f._pre = () => [[key, c, 0], ...engine.r(rest)]
	return f
}) satisfies Fn

export const dClosed = ((
	fn: DirectCheck,
	desc: string | 1 = 1
): DirectCheck => {
	const removed = desc === 1 ? "removed" : desc
	let ops: Plan | undefined
	let ks: Set<unknown> | undefined
	fn.e = (data, ctx, msg) => {
		const list = (ops ??= engine.o(fn))
		const res = engine.ao(list, data, ctx, msg, removed)
		if (res !== 2) return res
		// its keys, and what else its plan holds, which no key equals
		const keys = (ks ??= new Set(list))
		const path = pathOf(ctx)
		for (const k in data) {
			if (!hasOwn(data, k) || keys.has(k)) continue
			path.push(k)
			const stop = ctx._e(data[k], "undeclared", removed)
			path.pop()
			if (stop) return false
		}
		return true
	}
	return fn
}) satisfies Fn

// entry points: validator error path, dApply, dAsChecker, dSubOf

export const dErrors = (
	check: DirectCheck,
	data: unknown,
	onFail?: ((errors: any) => unknown) | null,
	Ctx: new (
		data?: unknown,
		at?: unknown,
		apply?: (d: unknown, ctx: any) => boolean
	) => any = issuesClass() as never
): unknown => {
	// defer traversal when errors' class reads its issues lazily so callers that
	// discard returned errors skip walking the input; keep the direct-only
	// eager path when findsOnRead is false so smaller bundles drop the closure.
	// The errors take data's place, as a block declaring them is one a
	// minifier keeps inside the function's own braces
	if (findsOnRead)
		data = new Ctx(data, undefined, (d, ctx) => engine.d(check, d, ctx))
	else {
		const errors = new Ctx()
		engine.d(check, data, errors)
		if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
		data = errors
	}
	return onFail ? onFail(data) : data
}

// a check calling no user code reports only into its errors, so its issues
// wait until they're read, as a speed build's do: a call leaving them unread
// walks nothing, and firstIssue walks only to the first
const errWraps = /* @__PURE__ */ new WeakMap<
	DirectCheck,
	(d: unknown, ctx: any) => boolean
>()
let lastErrCheck: DirectCheck | undefined
let lastErrWrap: ((d: unknown, ctx: any) => boolean) | undefined
// the class of the errors a failing call passing none builds: held, rather
// than found again by two calls at each failure (~1-2% of a failing call)
let unreadIssues: (new (...args: any[]) => any) | undefined

const wrapErr = (fn: DirectCheck): ((d: unknown, ctx: any) => boolean) => {
	// eslint-disable-next-line no-var
	var ops: any = 0
	return (d, ctx) => !!engine.ao(ops || (ops = engine.o(fn)), d, ctx)
}

const errWrapOf = (check: DirectCheck): ((d: unknown, ctx: any) => boolean) => {
	let w = errWraps.get(check)
	if (!w) {
		if (check.e) w = check.e
		else if ((check.m ?? check.d) !== undefined) w = (d, ctx) => check(d, ctx)
		else w = wrapErr(check)
		errWraps.set(check, w)
	}
	return w
}

export const dCallErrors = (
	check: DirectCheck,
	data: unknown,
	pipedFromCtx?: any,
	callOnFail?: any,
	onFail?: ((errors: any) => unknown) | null,
	Ctx?: new () => any
): unknown => {
	// keep bytecode > V8's 460B inline limit so TurboFan never burns a hot
	// validator's inlining budget on the cold error path
	if (check === null) for (const [x, y] of check as any) return [x, y]
	if (check !== lastErrCheck) {
		lastErrCheck = check
		lastErrWrap = errWrapOf(check)
	}
	// built here rather than by unreadCallErrors, a call fewer for each
	// failing call
	const errors = new (
		findsOnRead ? (Ctx ?? issuesClass())
		: Ctx ? unreadOf(Ctx as never)
		: (unreadIssues ??= unreadOf(issuesClass())))(data, 0, lastErrWrap)
	if (pipedFromCtx) return pipedFromCtx.piped(errors)
	if (callOnFail !== undefined) onFail = callOnFail
	return onFail ? onFail(errors) : errors
}

export const dApply = (
	check: DirectCheck,
	data: unknown,
	onFail?: ((errors: any) => unknown) | null,
	Ctx: new () => any = issuesClass() as never
): unknown => {
	const errors = new Ctx()
	engine.d(check, data, errors)
	return (
		errors._.length ?
			onFail ? onFail(errors)
			:	errors
		: check.t ? check.t(data)
		: data
	)
}

export const dCallApply = (
	check: DirectCheck,
	data: unknown,
	pipedFromCtx?: any,
	callOnFail?: any,
	onFail?: ((errors: any) => unknown) | null,
	Ctx: new (
		data: unknown,
		config: typeof runtimeConfig
	) => any = issuesClass() as never
): unknown => {
	const ctx = new Ctx(data, runtimeConfig)
	engine.d(check, data, ctx)
	const errors =
		definedIssues && ctx instanceof definedIssues ? ctx : ctx._errors
	if (!errors?.count) return check.t ? check.t(data) : data
	if (pipedFromCtx) return pipedFromCtx.piped(errors)
	if (callOnFail !== undefined) onFail = callOnFail
	return onFail ? onFail(errors) : errors
}

export const dThrow = (check: DirectCheck, data: unknown): never =>
	(dErrors(check, data) as ArkErrors).throw()

type DirectHolder = { _: DirectCheck }

export const dSubOf = (validator: DirectHolder): DirectCheck => validator._

export const dAsChecker = ((
	check: DirectCheck,
	description?: string
): Checker => {
	// a plain object's check is walked as it is, rather than after reading
	// that it has no e, m or d at each call (megamorphic reads, as each check
	// is a function of its own shape)
	let w: ((d: unknown, ctx: any) => boolean) | undefined
	const checker: Checker =
		!check.e && !check.t && (check.m ?? check.d) === undefined ?
			((w = wrapErr(check)), (data, ctx) => (ctx ? w!(data, ctx) : check(data)))
		:	(data, ctx) => (ctx ? engine.d(check, data, ctx) : check(data))
	if (check.t) {
		checker.t = check.t
		if (check.t.a) {
			const applyM = check.t.a
			checker.t.e = (ctx, _, value, k) => {
				ctx.path.push(k)
				const passes =
					(check(value) && applyM(ctx, value)) || engine.d(check, value, ctx)
				ctx.path.pop()
				return !passes
			}
		}
	}
	if (description !== undefined) checker.description = description
	return checker
}) satisfies Fn

export const dAsEl = ((check: DirectCheck): Checker => {
	const plainObj = !check.e && !check.t && (check.m ?? check.d) === undefined
	const w = plainObj ? wrapErr(check) : undefined
	const checker: Checker & { _s?: () => boolean } = (data, ctx) =>
		plainObj ? w!(data, ctx) : engine.d(check, data, ctx)
	checker._s = () => (plainObj && engine.o(check), engine.p(check))
	return checker
}) satisfies Fn

export const dCheckerNode = ((check: DirectCheck, reportsPred?: true) =>
	Object.freeze({
		tfs: true,
		reportsPred,
		tApply: dAsChecker(check),
		tTransform: check.t,
		allows: check
	})) satisfies Fn

export const dBridge = ((
	checker: Checker,
	missDesc = checker.description
): DirectCheck => {
	const f: DirectCheck = (v, c, m) =>
		isCtx(c) ? withCtxMsg(c, m, () => checker(v, c))
		: isTok(v) ? probe(v, f, 0, c)
		: checker(v)
	f.m = missDesc ?? "present"
	f.t = checker.t as DirectTransform | undefined
	if (checker.a) (f as any).a = checker.a
	return f
}) satisfies Fn

export const dSay = ((check: DirectCheck, msg: string): DirectCheck => {
	const ch = un(check)
	const f: DirectCheck = (v, c, m) =>
		isCtx(c) ? engine.d(ch, v, c, m ?? msg)
		: isTok(v) ? probe(v, f, 0, c)
		: ch(v)
	f.t = ch.t
	f.m = ch.m ?? ch.d ?? "an object"
	f.s = msg
	f.d = ch.d
	f.p = ch.p
	if (ch._el) f._el = ch._el
	return f
}) satisfies Fn

// leaf primitive checks (each keeps its own function identity so TurboFan inlines monomorphically)
// Failing, a leaf writes what it failed on for r rather than calling probe:
// once a call in its failing branch has run, TurboFan compiles it into every
// check the leaf is inlined in, and a call in a loop body (an array's element
// check) slows the whole loop (parse items 145 -> 270ns after any probe),
// as did the one each of product's string, range and union leaves had (parse
// product 151 -> 136ns without). Each writes whether or not a probe runs, so
// the vars hold the last failure: dS, dN and dB 22-27 bytes of bytecode,
// under the 30 V8 inlines a function at whatever its caller's budget. Reading
// pr first, with writes to lets that each check the TDZ, made them 51-61,
// which spent moltar's check its callers' budget, leaving parse moltar a call
// to it (4.7 -> 3.5ns). Each returns true from an if, where returning its
// test's result (`test || ...`) cost allows moltar 30%, and these three write
// their _k, as writing themselves cost allows moltar invalid 9%

export const dS: DirectCheck = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (typeof v === "string") return true
		leafV = v
		leafF = 1
		leafM = m
		return false
	},
	"domain",
	"a string",
	1
)

export const dN: DirectCheck = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (isFinite(v)) return true
		leafV = v
		leafF = 2
		leafM = m
		return false
	},
	"domain",
	"a number",
	2
)

export const dB: DirectCheck = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (v === true || v === false) return true
		leafV = v
		leafF = 3
		leafM = m
		return false
	},
	"discriminant",
	"boolean",
	3
)

export const dO: DirectCheck = /* @__PURE__ */ (() => {
	const f = dLeaf(
		(v, m) => {
			if (!dNO(v)) return true
			leafV = v
			leafF = f
			leafM = m
			return false
		},
		"domain",
		"an object"
	)
	f._v = {}
	return f
})()

export const dA: DirectCheck = /* @__PURE__ */ (() => {
	const f = dLeaf(
		(v, m) => {
			if (Array.isArray(v)) return true
			leafV = v
			leafF = f
			leafM = m
			return false
		},
		"proto",
		"an array"
	)
	f.d = "an array"
	f._v = []
	return f
})()

export const dDate: DirectCheck = /* @__PURE__ */ (() => {
	const f: DirectCheck = (v, m) => {
		if (v instanceof Date && isValidDate(v)) return true
		leafV = v
		leafF = f
		leafM = m
		return false
	}
	dLeaf(f, "proto", "a Date", 4)
	f._v = new Date(0)
	return f
})()

// a probe's token is a symbol, which % throws on
export const dIntCheck: DirectCheck = /* @__PURE__ */ dLeaf(
	(v, m) => (isTok(v) ? probe(v, dIntCheck, 0, m) : (v as number) % 1 === 0),
	"divisor",
	"an integer"
)

// refinement checks

export const dCheck = ((
	code: ArkErrorCode,
	description: string,
	test: (data: any) => boolean,
	missDesc?: string
): DirectCheck => {
	const f: DirectCheck = (v, m) => (isTok(v) ? probe(v, f, 0, m) : !!test(v))
	return dLeaf(f, code, description, undefined, missDesc)
}) satisfies Fn

export const dMin = ((
	r: number,
	d = r === 0 ? "non-negative" : `at least ${r}`
): DirectCheck => dCheck("min", d, v => v >= r)) satisfies Fn

export const dGt = ((
	r: number,
	d = r === 0 ? "positive" : `more than ${r}`
): DirectCheck => dCheck("min", d, v => v > r)) satisfies Fn

export const dMax = ((
	r: number,
	d = r === 0 ? "non-positive" : `at most ${r}`
): DirectCheck => dCheck("max", d, v => v <= r)) satisfies Fn

export const dLt = ((
	r: number,
	d = r === 0 ? "negative" : `less than ${r}`
): DirectCheck => dCheck("max", d, v => v < r)) satisfies Fn

export const dMinL = ((
	r: number,
	d = r === 1 ? "non-empty" : `at least ${r} characters`
): DirectCheck => dCheck("minLength", d, v => v.length >= r)) satisfies Fn

export const dMaxL = ((
	r: number,
	d = `at most ${r} character${r === 1 ? "" : "s"}`
): DirectCheck => dCheck("maxLength", d, v => v.length <= r)) satisfies Fn

export const dEqL = ((
	r: number,
	d = r === 0 ? "empty" : `exactly ${r} character${r === 1 ? "" : "s"}`
): DirectCheck => dCheck("exactLength", d, v => v.length === r)) satisfies Fn

export const dDiv = ((
	r: number,
	d = r === 2 ? "even" : `a multiple of ${r}`
): DirectCheck => dCheck("divisor", d, v => v % r === 0)) satisfies Fn

export const dPt = ((re: RegExp, d = `matched by ${re.source}`): DirectCheck =>
	dCheck("pattern", d, v => re.test(v))) satisfies Fn

const dStr = ((
	max?: number,
	min?: number,
	test?: RegExp | ((s: string) => boolean),
	description?: string,
	basisDesc?: string | 1,
	missDesc?: string | 1,
	isPred?: 1
): DirectCheck => {
	const desc = description ?? (test && `matched by ${(test as RegExp).source}`)
	const bDesc = basisDesc === 1 ? desc! : (basisDesc ?? "a string")
	// bounds compared as numbers, never undefined, so each compare stays a float compare
	const hi = max ?? Infinity
	const lo = min ?? 0
	// the max's description, written once rather than at each failure,
	// where it was a new string each issue, compared by its characters where
	// a summary reads it. A min's is mostly "non-empty", a constant
	const hiD = lenMax(hi, "character")
	// a RegExp read as a function, so a check with a test calls one; apart
	// from a check without one, which keeps feedback of its own, where one
	// shared by both called a megamorphic test of either kind
	const isFn = typeof test === "function"
	const noLen = (max ?? min) === undefined
	const t =
		isFn ? test
		: !noLen && test ? (s: string) => test.test(s)
		: undefined
	const f: DirectCheck =
		noLen && test && !isFn ?
			(v, m) =>
				typeof v === "string" ? test.test(v) : pr.length > 0 && dF(v, f, m)
		: t ?
			(v, m) =>
				typeof v === "string" ?
					v.length <= hi && v.length >= lo && !!t(v)
				:	pr.length > 0 && dF(v, f, m)
		:	(v, m) =>
				typeof v === "string" ?
					v.length <= hi && v.length >= lo
				:	((leafV = v), (leafF = f), (leafM = m), false)
	// each failure reported until one stops the walk, as one && chain rather
	// than an ok each test reassigns: the same tests in the same order
	f.e = (v, c, m) =>
		typeof v !== "string" ?
			!c._e(v, "domain", bDesc, m)
		:	!(
				test &&
				!(isFn ? test(v) : test.test(v)) &&
				c._e(v, isPred ? "predicate" : "pattern", desc, m)
			) &&
			!(v.length > hi && c._e(v, "maxLength", hiD, m)) &&
			!(v.length < lo && c._e(v, "minLength", lenMin(lo, "character"), m))
	if (!test) {
		f._k = 5
		f._hi = hi
		f._lo = lo
		f._v = "x".repeat(lo)
	}
	return dPure(f, missDesc === 1 ? desc! : (missDesc ?? "a string"))
}) satisfies Fn

export const dSPt = ((
	test: RegExp | ((s: string) => boolean),
	description?: string,
	basisDesc?: string | 1,
	missDesc?: string | 1,
	isPred?: 1
): DirectCheck =>
	dStr(
		undefined,
		undefined,
		test,
		description,
		basisDesc,
		missDesc,
		isPred
	)) satisfies Fn

// repeated-atom pattern: caches the last rejected string so an array's error pass needn't rescan it
export const dRep = ((
	re: RegExp,
	description?: string,
	basisDesc?: string | 1,
	missDesc?: string | 1
): DirectCheck => {
	const desc = description ?? `matched by ${re.source}`
	const bDesc = basisDesc === 1 ? desc : (basisDesc ?? "a string")
	const test = (s: unknown) =>
		(s as string).length > 64 ?
			matchesRepeated(re, s as string)
		:	re.test(s as string)
	const f: DirectCheck = (v, m) => {
		if (typeof v === "string") {
			return (
				(v.length > 64 ? matchesRepeated(re, v) : re.test(v)) ||
				rejected(test, v)
			)
		}
		return pr.length > 0 && dF(v, f, m)
	}
	f.e = (v, c, m) =>
		typeof v !== "string" ?
			!c._e(v, "domain", bDesc, m)
		:	!rejects(test, v) || !c._e(v, "pattern", desc, m)
	f.m = missDesc === 1 ? desc : (missDesc ?? "a string")
	return f
}) satisfies Fn

// flat string + pattern + keyword predicate (e.g. string.numeric)
export const dSPtP = ((
	re: RegExp,
	patDesc: string,
	pred: (s: string) => boolean,
	predDesc: string,
	missDesc = "a string"
): DirectCheck => {
	const f: DirectCheck = (v, m) => {
		if (typeof v === "string") return re.test(v) && !!pred(v)
		return pr.length > 0 && dF(v, f, m)
	}
	f.e = (v, c, m) => {
		const e: [ArkErrorCode, string] | 0 =
			typeof v !== "string" ? ["domain", "a string"]
			: !re.test(v) ? ["pattern", patDesc]
			: !pred(v) ? ["predicate", predDesc]
			: 0
		return !e || !c._e(v, e[0], e[1], m)
	}
	return dPure(f, missDesc)
}) satisfies Fn

// dStr itself, whose leading parameters are these, rather than a wrapper every app ships
export const dSR: (
	max?: number,
	min?: number,
	re?: RegExp,
	patDesc?: string
) => DirectCheck = dStr

const MAX = 1.7976931348623157e308

// inclusive numeric range (optional integer bit), tree-shaking exclusive bound strings
export const dNR = ((
	least?: number,
	most?: number,
	int?: 1,
	missDesc = "a number"
): DirectCheck => {
	// ±MAX bounds automatically reject ±Infinity and NaN with typeof === "number"
	const lo = least ?? -MAX
	const hi = most ?? MAX
	// each bound's description, written once as dStr's max's is. An unset
	// bound's is never read, as no finite number passes ±MAX, so it's
	// written from what's passed rather than by formatting MAX
	const hiD = most ? `at most ${most}` : "non-positive"
	const loD = least ? `at least ${least}` : "non-negative"
	const f: DirectCheck = (v, m) =>
		typeof v === "number" ?
			!(int && v % 1) && v <= hi && v >= lo
		:	((leafV = v), (leafF = f), (leafM = m), false)
	f.e = (v, c, m) =>
		!isFinite(v) ?
			!c._e(v, "domain", "a number", m)
		:	!(int && v % 1 && c._e(v, "divisor", "an integer", m)) &&
			!(v > hi && c._e(v, "max", hiD, m)) &&
			!(v < lo && c._e(v, "min", loD, m))
	if (!int) {
		f._k = 6
		f._hi = hi
		f._lo = lo
	}
	// assigned after _k/_hi/_lo so dNR and dStr (!test) share one hidden class
	// for monomorphic t._hi / t._lo loads in isK; the least that passes
	f._v = int ? Math.ceil(lo) : lo
	return dPure(f, missDesc)
}) satisfies Fn

const numBound = (n: number, ex: number, lo: 0 | 1) =>
	n ?
		`${
			lo ?
				ex ? "more than"
				:	"at least"
			: ex ? "less than"
			: "at most"
		} ${n}`
	: lo ?
		ex ? "positive"
		:	"non-negative"
	: ex ? "negative"
	: "non-positive"

// flags: 1 = integer, 2 = exclusive min, 4 = exclusive max
export const dNRX = ((
	least?: number,
	most?: number,
	flags = 0,
	missDesc = "a number"
): DirectCheck => {
	const exMin = flags & 2
	const exMax = flags & 4
	const lo = least ?? (exMin ? -Infinity : -MAX)
	const hi = most ?? (exMax ? Infinity : MAX)
	const f: DirectCheck = (v, m) => {
		if (typeof v === "number") {
			return (
				(exMax ? v < hi : v <= hi) &&
				(exMin ? v > lo : v >= lo) &&
				(!(flags & 1) || !(v % 1))
			)
		}
		return pr.length > 0 && dF(v, f, m)
	}
	f.e = (v, c, m) =>
		!isFinite(v) ?
			!c._e(v, "domain", "a number", m)
		:	!(flags & 1 && v % 1 && c._e(v, "divisor", "an integer", m)) &&
			!(
				(exMax ? v >= hi : v > hi) && c._e(v, "max", numBound(hi, exMax, 0), m)
			) &&
			!((exMin ? v <= lo : v < lo) && c._e(v, "min", numBound(lo, exMin, 1), m))
	return dPure(f, missDesc)
}) satisfies Fn

// one value, checked by dUs, which shop and saas hold anyway
export const dU = ((
	value: unknown,
	description = printValue(value)
): DirectCheck => dUs([value], "unit", description)) satisfies Fn

export const dUs = ((
	values: readonly unknown[],
	code: ArkErrorCode = "discriminant",
	description = describeValues(values)
): DirectCheck => {
	// one value is a and b, and never is pr, which no data is, and which r
	// gives the key it fails on; avoid destructuring defaults so [undefined]
	// doesn't fall back to pr
	const a = values.length ? values[0] : pr
	const b = values.length > 1 ? values[1] : a
	const f: DirectCheck =
		values.length < 3 ?
			(v, m) => {
				if (v === a || v === b) return true
				leafV = v
				leafF = f
				leafM = m
				return false
			}
		:	(v, m) => {
				if (values.includes(v)) return true
				leafV = v
				leafF = f
				leafM = m
				return false
			}
	f._v = a
	return dLeaf(f, code, description)
}) satisfies Fn

// structural and property helpers

const reqOpErr: InlineOpErr = (v, ctx, _msg, miss, op) => {
	const fn = op[3] as DirectCheck
	if (miss) {
		const d = op[4]
		return !ctx._e(
			v,
			"required",
			typeof d === "function" ? (d.d ?? d.m ?? "an object") : d,
			op[5],
			op[6]
		)
	}
	return engine.d(fn, v, ctx, undefined, 1)
}

export const dReq = (
	v: unknown,
	fn: DirectCheck,
	desc?: string,
	msg?: string,
	text?: SiteContext["text"]
): boolean => (isTok(v) ? probe(v, reqOpErr, 80, fn, desc, msg, text) : fn(v))

export const dHas = (
	d: any,
	k: string,
	fn: DirectCheck,
	desc?: string | DirectCheck,
	msg?: string,
	text?: SiteContext["text"]
): boolean =>
	pr.length > 0 && probeK(d, k, reqOpErr, 80, fn, desc, msg, text) ?
		true
	:	k in d && fn(d[k])

export const dOpt = (
	d: any,
	k: string,
	fn: DirectCheck,
	m?: string
): boolean => {
	const c = un(fn)
	return (pr.length > 0 && probeK(d, k, c, 1, m)) || !(k in d) || c(d[k])
}

export const dOptV = dOpt

// defsUndef is 1 or undefined, which << reads as 0
export const dDef = (
	d: any,
	k: string,
	fn: DirectCheck,
	def: unknown,
	msg?: string,
	defsUndef?: 1
): boolean => {
	const c = un(fn)
	return (
		(pr.length > 0 &&
			probeK(d, k, c, 5 | ((defsUndef as number) << 1), def, msg)) ||
		!(k in d) ||
		c(d[k])
	)
}

export const dDefF = (
	d: any,
	k: string,
	fn: DirectCheck,
	write: DirectDefaultWrite,
	msg?: string,
	defsUndef?: 1
): boolean => {
	const c = un(fn)
	return (
			pr.length > 0 &&
				probeK(d, k, c, 9 | ((defsUndef as number) << 1), write, msg)
		) ?
			true
		:	!(k in d) || c(d[k])
}

// array checks

// the array whose item check, keyed by the element check that ran it (or its
// validator), last failed, and at which index: an error walk of that array by
// that key starts there, as each item before it passed
let failArr: unknown,
	failKey: unknown,
	failIdx = 0

export const dAt = (d: unknown, i: number, key: unknown): false => {
	failArr = d
	failKey = key
	failIdx = i
	return false
}

// what arrCheck reads of an element check c: whether it's pure, and its _k,
// e, ops and m where it has no transform. Each read is megamorphic, as every
// check is a function of its own shape, so an array op holds them once its
// object's ops are found, where reading them at each walk cost an invalid
// Product's ~15ns an array
type ElementFacts = [
	pure: boolean,
	ktag?: number | undefined,
	ce?: DirectErrorApply | undefined,
	co?: Plan | undefined,
	cm?: string | undefined
]

const elementFactsOf = (c: DirectCheck): ElementFacts =>
	c.t ?
		[!(appliesValues && c.t.a) && engine.p(c)]
	:	[engine.p(c), c._k, c.e, c._o, c.m]

// an array's error walk, its items checked by c. dAt keys the item it last
// saw fail by the check passed it, each array loop passing its own c, so a
// walk by that c starts at the item instead of checking those before again
const arrCheck = (
	d: any,
	c: DirectCheck,
	ctx: any,
	max?: number,
	min?: number,
	msg?: string,
	facts: ElementFacts = elementFactsOf(c)
): boolean => {
	// a return each, rather than one through a tuple: longer, but gzip finds
	// `return !ctx._e(d, "` again where a tuple's text is its own (sizeScale
	// -19 B gzipped)
	if (!Array.isArray(d)) return !ctx._e(d, "proto", "an array", msg)
	const len = d.length
	if (len > max!) return !ctx._e(d, "maxLength", lenMax(max!, "item"), msg)
	if (len < min!) return !ctx._e(d, "minLength", lenMin(min!, "item"), msg)
	const pure = facts[0]
	const ktag = facts[1]
	let i = 0
	// a bundle no loop of which marks its failed item ships none of this
	// (sizeScale -36..-40 B gz). A walk starting at a marked item 0 checks
	// it again below, as one starting at none does, and it fails there
	if (marksFailedItems) {
		if (pure && d === failArr && c === failKey) i = failIdx
		failArr = failKey = undefined
	}
	const path = pathOf(ctx)
	if (pure && !i && !ktag) {
		for (; i < len; i++) if (!c(d[i])) break
		if (i === len) return true
	}
	const firstFail = i
	for (; i < len; i++) {
		const v = d[i]
		if (ktag ? isK(ktag, v, c) : pure && len > 2 && i !== firstFail && c(v))
			continue
		path.push(i)
		const ok =
			ktag && ktag < 4 ?
				!ctx._e(v, ktag === 3 ? "discriminant" : "domain", facts[4])
			: facts[2] ? facts[2](v, ctx)
			: facts[3] ? !!engine.ao(facts[3], v, ctx)
			: engine.d(c, v, ctx, undefined, 1)
		path.pop()
		if (!ok) return false
	}
	return true
}

const arrOpErr: InlineOpErr = (v, ctx, msg, miss, op) =>
	miss ?
		!ctx._e(v, "required", "an array", msg)
	:	arrCheck(v, op[3], ctx, op[4], op[5], msg, (op[6] ??= elementFactsOf(op[3])))

const coldAr: readonly [
	(v: any, el: DirectCheck, max?: number, min?: number) => boolean
] = [(v, el, max, min) => pr.length > 0 && probe(v, arrOpErr, 96, el, max, min)]

// unbounded nested array loop: kept tiny so TurboFan inlines every array field
export const dAr = (v: any, el: DirectCheck): boolean => {
	if (!Array.isArray(v)) return coldAr[0](v, el)
	for (let i = 0; i < v.length; i++) if (!el(v[i])) return false
	return true
}

export const dArV = (v: any, el: DirectCheck): boolean => dAr(v, un(el))

// bounded nested array loop (max/min length)
export const dArB = (
	v: any,
	el: DirectCheck,
	max?: number,
	min?: number
): boolean => {
	if (!Array.isArray(v)) return coldAr[0](v, el, max, min)
	const len = v.length
	if (len > max! || len < min!) return false
	for (let i = 0; i < len; i++) if (!el(v[i])) return false
	return true
}

export const dArK = (
	d: any,
	k: string,
	el: DirectCheck,
	max?: number,
	min?: number
): boolean => {
	const c = un(el)
	return pr.length > 0 && probeK(d, k, arrOpErr, 96, c, max, min) ?
			true
		:	dArB(d[k], c, max, min)
}

export const dOptA = (
	d: any,
	k: string,
	el: DirectCheck,
	max?: number,
	min?: number
): boolean => {
	const c = un(el)
	return pr.length > 0 && probeK(d, k, arrOpErr, 97, c, max, min) ?
			true
		:	!(k in d) || dArB(d[k], c, max, min)
}

// zero-wrapper array loop attachment (returns loop itself)
export const dArrL = ((
	loop: DirectCheck,
	el: DirectCheck,
	max?: number,
	min?: number
): DirectCheck => {
	const c = un(el)
	let facts: ElementFacts | undefined
	loop._el = c
	loop.e = (d, ctx, msg) =>
		arrCheck(d, c, ctx, max, min, msg, (facts ??= elementFactsOf(c)))
	loop.d = "an array"
	if (c.p) loop.p = 1
	return loop
}) satisfies Fn

// unbounded array check with per-type closure feedback (shared cold error path via dArrL)
export const dArrU = ((el: DirectCheck): DirectCheck => {
	const c = un(el)
	const f: DirectCheck = d => {
		if (!Array.isArray(d)) return coldAr[0](d, c)
		for (let i = 0; i < d.length; i++) if (!c(d[i])) return false
		return true
	}
	return dArrL(f, c)
}) satisfies Fn

export const dArr = ((
	el: DirectCheck,
	max?: number,
	min?: number
): DirectCheck => {
	const c = un(el)
	const f: DirectCheck = d => {
		if (!Array.isArray(d)) return coldAr[0](d, c, max, min)
		const len = d.length
		if (len > max! || len < min!) return false
		for (let i = 0; i < len; i++) if (!c(d[i])) return false
		return true
	}
	return dArrL(f, c, max, min)
}) satisfies Fn

export const dEls = ((el: DirectCheck): DirectCheck => {
	const c = un(el)
	const f: DirectCheck = (d, ctx, msg) => {
		if (isCtx(ctx)) return arrCheck(d, c, ctx, undefined, undefined, msg)
		if (isTok(d)) return probe(d, f, 0, ctx)
		for (let i = 0; i < d.length; i++) if (!c(d[i])) return false
		return true
	}
	f.d = "an array"
	return f
}) satisfies Fn

const arrTransform = (data: any, et: DirectTransform): any => {
	let out = data
	for (let i = 0; i < data.length; i++) {
		const v = et(data[i])
		if (v === data[i]) continue
		if (out === data) out = copyOf(data)
		out[i] = v
	}
	return out
}

const dStripArr = (data: any): any => {
	if (holdsOnlyIndices(data)) return data
	let out: any = data
	for (const k of [
		...Object.keys(data),
		...Object.getOwnPropertySymbols(data)
	]) {
		if (typeof k === "string" && arrayIndexMatcher.test(k) && +k < 4294967295)
			continue
		if (out === data) out = copyOf(data)
		delete out[k]
	}
	return out
}

// a copy to write elements into: slice copies only indices, so a copy that
// deletes undeclared keys needs no pass over them
const arrCopy = (data: any, deletes?: number): any =>
	deletes ? Array.prototype.slice.call(data) : copyOf(data)

const arrDelTransform = (
	data: any,
	et: DirectTransform,
	deletes?: number
): any => {
	const len = data.length
	let out = data
	for (let i = 0; i < len; i++) {
		const cur = data[i]
		const value = et(cur)
		if (value === cur) continue
		if (out === data) out = arrCopy(data, deletes)
		out[i] = value
	}
	return deletes && out === data ? dStripArr(data) : out
}

export const dArrLT = ((
	loop: DirectCheck,
	el: DirectCheck,
	fused?: (d: any) => unknown
): DirectCheck => {
	const c = un(el)
	dArrL(loop, c)
	if (c.t) {
		loop.t = data => arrTransform(data, c.t!)
		if (fused) loop.f = fused
	}
	return loop
}) satisfies Fn

export const dArrT = ((
	el: DirectCheck,
	max?: number,
	min?: number
): DirectCheck => {
	const c = un(el)
	const check = dArr(c, max, min)
	if (c.t) check.t = data => arrTransform(data, c.t!)
	return check
}) satisfies Fn

export const dElsT = ((el: DirectCheck): DirectCheck => {
	const c = un(el)
	const check = dEls(c)
	if (c.t) check.t = data => arrTransform(data, c.t!)
	return check
}) satisfies Fn

const dTransformedBy = (
	t: DirectTransform | undefined,
	data: unknown,
	ctx: unknown
) =>
	!t ? data
	: t.c ? t(data, ctx)
	: t(data)

const setMorphApply = (t: DirectTransform): DirectTransform => {
	t.m = 1
	t.a = (ctx, data) =>
		transformsValid(ctx) &&
		(transformedInApply(ctx, dTransformedBy(t, data, ctx)), true)
	return t
}

const dHoldingMorphs = (
	t: DirectTransform,
	held: readonly (DirectCheck | 1 | undefined)[]
): DirectTransform => {
	for (let i = 0; i < held.length; i++) {
		const h = held[i]
		if (typeof h === "function" && h.t) {
			t.c ??= h.t.c
			if (h.t.m) setMorphApply(t)
		}
	}
	return t
}

const attachArrFail = (
	check: DirectCheck,
	el: DirectCheck,
	deletes?: number
): DirectCheck => {
	el = un(el)
	const et = el.t
	if (et) {
		if (et.m) {
			const t: DirectTransform =
				!et.c ?
					(data, ctx) => {
						const len = data.length
						if (!len) return deletes ? dStripArr(data) : data
						let out = data
						let gathered: TransformErrors | undefined
						for (let i = 0; i < len; i++) {
							const cur = data[i]
							const val = et(cur)
							if (
								val !== cur &&
								typeof val === "function" &&
								val instanceof TransformErrors
							) {
								if (ctx) addMorphErrs(ctx, val, i)
								else gathered = val.addTo(gathered, i)
								continue
							}
							if (Object.is(val, cur)) continue
							if (out === data) out = arrCopy(data, deletes)
							out[i] = val
						}
						if (gathered) return gathered
						return deletes && out === data ? dStripArr(data) : out
					}
				:	(data, ctx) => {
						if (!data.length) return deletes ? dStripArr(data) : data
						const values = new DirectWritten(ctx)
						let out = data
						for (let i = 0; i < data.length; i++) {
							const value = values.transformed(et, data[i], i)
							if (Object.is(value, data[i])) continue
							if (out === data) out = arrCopy(data, deletes)
							out[i] = value
						}
						return values.resolved(
							data,
							deletes && out === data ? dStripArr(data) : out
						)
					}
			dHoldingMorphs(t, [el])
			check.t = t
		} else check.t = data => arrDelTransform(data, et, deletes)
	} else if (deletes) check.t = dStripArr
	return check
}

export const dArrLF = ((
	loop: DirectCheck,
	el: DirectCheck,
	deletes?: 1,
	fused?: (d: any) => unknown
): DirectCheck => {
	const c = un(el)
	attachArrFail(dArrL(loop, c), c, deletes)
	if (fused) loop.f = fused
	else if (deletes && !c.t)
		loop.f = d => (loop(d) && holdsOnlyIndices(d) ? d : dDis)
	return loop
}) satisfies Fn

export const dArrF = ((
	el: DirectCheck,
	max?: number,
	min?: number,
	deletes?: 1
): DirectCheck => {
	const c = un(el)
	const check = dArr(c, max, min)
	const f: DirectCheck = (d, m) =>
		!Array.isArray(d) ? pr.length > 0 && dF(d, f, m) : check(d)
	return attachArrFail(dArrL(f, c, max, min), c, deletes)
}) satisfies Fn

export const dElsF = ((el: DirectCheck, deletes?: 1): DirectCheck =>
	attachArrFail(dEls(el), el, deletes)) satisfies Fn

export const dRec = ((val: DirectCheck): DirectCheck => {
	const c = un(val)
	const f: DirectCheck = (d, ctx, msg) => {
		if (dNO(d)) return dFail(d, f, ctx, msg)
		const err = isCtx(ctx)
		const isArr = err && Array.isArray(d)
		for (const k of Object.keys(d)) {
			if (
				err ?
					ctx._k(
						(v: any) => engine.d(c, v, ctx, undefined, 1),
						d,
						isArr ? arrayPathKeyOf(k) : k
					)
				:	!c(d[k])
			)
				return false
		}
		return true
	}
	f.m = "an object"
	if (c.p) f.p = 1
	return f
}) satisfies Fn

export const dIdx = ((
	signatures: readonly DirectIndexSignature[],
	body?: DirectCheck,
	isDeclared?: (k: string) => unknown,
	removed?: string
): DirectCheck => {
	const f: DirectCheck = (d, c, msg) => {
		if (dNO(d)) return dFail(d, f, c, msg)
		const err = isCtx(c)
		if (body && !(err ? engine.d(body, d, c) : body(d))) return false
		const keys: PropertyKey[] = [
			...Object.keys(d),
			...Object.getOwnPropertySymbols(d)
		]
		const isArr = err && Array.isArray(d)
		for (let i = 0; i < keys.length; i++) {
			const k = keys[i]
			const pk = isArr ? arrayPathKeyOf(k) : k
			for (let j = 0; j < signatures.length; j++) {
				const [key, val] = signatures[j]
				if (!key(k)) continue
				if (!err) {
					if (!val(d[k])) return false
				} else if (c._k((v: any) => engine.d(val, v, c, undefined, 1), d, pk))
					return false
			}
			if (
				removed !== undefined &&
				typeof k === "string" &&
				!(isDeclared && isDeclared(k)) &&
				!signatures.some(([key]) => key(k))
			) {
				if (!err || c._k((v: any) => !c._e(v, "undeclared", removed), d, k))
					return false
			}
		}
		return true
	}
	f.m = "an object"
	return f
}) satisfies Fn

// narrows and staged intersections

// static-message narrow helper (no describePredicate dependency so forms/narrows tree-shake it)
const naMsgOp: InlineOpErr = (v, ctx, msg, miss, op) => {
	const b = op[3] as DirectCheck
	if (miss) return !ctx._e(v, "required", b.m ?? b.d ?? "an object", msg)
	const nu = op[6] === 1
	const bm = nu ? msg : (op[6] ?? msg)
	if (b.t) {
		if (!b(v)) return engine.d(b, v, ctx, bm)
	} else {
		const n = errCount(ctx)
		if (!engine.d(b, v, ctx, bm)) return false
		if (errCount(ctx) > n) return true
	}
	return (
		(nu && v === null) ||
		!!op[4](v) ||
		!ctx._e(v, "predicate", "valid according to an anonymous predicate", op[5])
	)
}

export const dNa = (
	v: unknown,
	base: DirectCheck,
	passes: (data: any) => unknown,
	message: string,
	baseMsg?: string | 1
): boolean =>
	isTok(v) ?
		probe(v, naMsgOp, 64, base, passes, message, baseMsg)
	:	base(v) && ((baseMsg === 1 && v === null) || !!passes(v))

export const dNaK = (
	d: any,
	k: string,
	base: DirectCheck,
	passes: (data: any) => unknown,
	message: string,
	baseMsg?: string | 1
): boolean => {
	if (
		pr.length > 0 &&
		probeK(d, k, naMsgOp, 64, base, passes, message, baseMsg)
	)
		return true
	const v = d[k]
	return base(v) && ((baseMsg === 1 && v === null) || !!passes(v))
}

export const dOptNa = (
	d: any,
	k: string,
	base: DirectCheck,
	passes: (data: any) => unknown,
	message: string,
	baseMsg?: string | 1
): boolean =>
	pr.length > 0 && probeK(d, k, naMsgOp, 65, base, passes, message, baseMsg) ?
		true
	:	!(k in d) || dNaK(d, k, base, passes, message, baseMsg)

export const dNaFR = ((
	base: DirectCheck,
	passes: (data: any) => unknown,
	message: string,
	baseMsg?: string
): DirectCheck => {
	const b = un(base)
	const f: DirectCheck = (v, c, msg) =>
		isCtx(c) ?
			naMsgOp(v, c, msg, false, [0, 0, 0, b, passes, message, baseMsg] as never)
		: isTok(v) ? probe(v, f, 0, c)
		: b(v) && !!passes(v)
	f.m = b.m ?? b.d ?? "an object"
	f.t = b.t
	return f
}) satisfies Fn

const runPureNarrow = (
	raw: unknown,
	ctx: any,
	fn: (data: any) => unknown,
	msg?: string,
	desc?: string
): boolean =>
	fn(raw) ? true
	: msg !== undefined ?
		!ctx._e(raw, "predicate", "valid according to an anonymous predicate", msg)
	:	!ctx._e(
			raw,
			"predicate",
			desc ?? describePredicate({ predicate: fn as never })
		)

const naErr = (
	v: unknown,
	ctx: any,
	msg: string | undefined,
	base: DirectCheck,
	fn: (data: any) => unknown,
	desc?: string,
	baseMsg?: string | 1
): boolean => {
	const nu = baseMsg === 1
	const bm = nu ? msg : (baseMsg ?? msg)
	const before = errCount(ctx)
	if (base.t) {
		if (!base(v)) return engine.d(base, v, ctx, bm)
		return (nu && v === null) || runPureNarrow(v, ctx, fn, msg, desc)
	}
	if (!engine.d(base, v, ctx, bm)) return false
	return (
		errCount(ctx) > before ||
		(nu && v === null) ||
		runPureNarrow(v, ctx, fn, msg, desc)
	)
}

const naOpErr: InlineOpErr = (v, ctx, msg, miss, op) => {
	const base = op[3] as DirectCheck
	if (miss) return !ctx._e(v, "required", base.m ?? base.d ?? "an object", msg)
	const fn = op[2] & 256 ? (op[4] as () => (d: any) => unknown)() : op[4]
	return naErr(v, ctx, msg, base, fn, op[5], op[6])
}

export const dNaP = (
	v: unknown,
	base: DirectCheck,
	fn: (data: any) => unknown,
	desc?: string,
	baseMsg?: string | 1
): boolean =>
	isTok(v) ?
		probe(v, naOpErr, 64, base, fn, desc, baseMsg)
	:	base(v) && ((baseMsg === 1 && v === null) || !!fn(v))

export const dOptNaP = (
	d: any,
	k: string,
	base: DirectCheck,
	fn: (data: any) => unknown,
	desc?: string,
	baseMsg?: string | 1
): boolean =>
	pr.length > 0 && probeK(d, k, naOpErr, 65, base, fn, desc, baseMsg) ?
		true
	:	!(k in d) || (base(d[k]) && ((baseMsg === 1 && d[k] === null) || !!fn(d[k])))

export const dNaBy = (
	v: unknown,
	base: DirectCheck,
	readFn: () => (data: any) => unknown,
	desc?: string,
	baseMsg?: string | 1
): boolean =>
	isTok(v) ?
		probe(v, naOpErr, 320, base, readFn, desc, baseMsg)
	:	base(v) && ((baseMsg === 1 && v === null) || !!readFn()(v))

export const dOptNaBy = (
	d: any,
	k: string,
	base: DirectCheck,
	readFn: () => (data: any) => unknown,
	desc?: string,
	baseMsg?: string | 1
): boolean =>
	pr.length > 0 && probeK(d, k, naOpErr, 321, base, readFn, desc, baseMsg) ?
		true
	:	!(k in d) ||
		(base(d[k]) && ((baseMsg === 1 && d[k] === null) || !!readFn()(d[k])))

export const dNaFP = ((
	base: DirectCheck,
	fn: (data: any) => unknown,
	desc?: string,
	baseMsg?: string
): DirectCheck => {
	const b = un(base)
	const f: DirectCheck = (v, c, msg) =>
		isCtx(c) ? naErr(v, c, msg, b, fn, desc, baseMsg)
		: isTok(v) ? probe(v, f, 0, c)
		: b(v) && !!fn(v)
	f.m = b.m ?? b.d ?? "an object"
	f.t = b.t
	return f
}) satisfies Fn

export const dNaF = ((
	base: DirectCheck,
	readFn: () => (data: any) => unknown,
	desc?: string,
	baseMsg?: string
): DirectCheck => {
	const b = un(base)
	const f: DirectCheck = (v, c, msg) =>
		isCtx(c) ? naErr(v, c, msg, b, readFn(), desc, baseMsg)
		: isTok(v) ? probe(v, f, 0, c)
		: b(v) && !!readFn()(v)
	f.m = b.m ?? b.d ?? "an object"
	f.t = b.t
	return f
}) satisfies Fn

const runRejectingNarrow = (
	raw: unknown,
	ctx: any,
	readFn: () => (data: any, ctx: any) => unknown,
	desc?: string,
	msg?: string
): boolean => {
	let rejectedMsg: string | undefined
	let didReject = false
	const ok = readFn()(raw, {
		reject: (input: { message: string }) => {
			rejectedMsg = input.message
			didReject = true
			return false
		}
	})
	if (ok) return true
	const message = didReject ? rejectedMsg : msg
	return message !== undefined ?
			!ctx._e(
				raw,
				"predicate",
				"valid according to an anonymous predicate",
				message
			)
		:	!ctx._e(
				raw,
				"predicate",
				desc ?? describePredicate({ predicate: readFn() as never })
			)
}

const naRejOpErr: InlineOpErr = (v, ctx, msg, miss, op) => {
	const base = op[3] as DirectCheck
	if (miss) return !ctx._e(v, "required", base.m ?? base.d ?? "an object", msg)
	const nu = op[5] === 1
	const bm = nu ? msg : (op[5] ?? msg)
	const before = errCount(ctx)
	if (base.t) {
		if (!base(v)) return engine.d(base, v, ctx, bm)
		return (nu && v === null) || runRejectingNarrow(v, ctx, op[4], op[6], msg)
	}
	if (!engine.d(base, v, ctx, bm)) return false
	return (
		errCount(ctx) > before ||
		(nu && v === null) ||
		runRejectingNarrow(v, ctx, op[4], op[6], msg)
	)
}

export const dNaRej = (
	v: unknown,
	base: DirectCheck,
	readFn: () => (data: any, ctx: any) => unknown,
	baseMsg?: string | 1,
	desc?: string
): boolean =>
	isTok(v) ?
		probe(v, naRejOpErr, 64, base, readFn, baseMsg, desc)
	:	base(v) &&
		((baseMsg === 1 && v === null) || !!readFn()(v, { reject: () => false }))

export const dOptNaRej = (
	d: any,
	k: string,
	base: DirectCheck,
	readFn: () => (data: any, ctx: any) => unknown,
	baseMsg?: string | 1,
	desc?: string
): boolean =>
	pr.length > 0 && probeK(d, k, naRejOpErr, 65, base, readFn, baseMsg, desc) ?
		true
	:	!(k in d) ||
		(base(d[k]) &&
			((baseMsg === 1 && d[k] === null) ||
				!!readFn()(d[k], { reject: () => false })))

export const dNaRejF = ((
	base: DirectCheck,
	readFn: () => (data: any, ctx: any) => unknown,
	baseMsg?: string,
	desc?: string
): DirectCheck => {
	const b = un(base)
	const f: DirectCheck = (v, c, msg) =>
		isCtx(c) ?
			naRejOpErr(v, c, msg, false, [0, 0, 0, b, readFn, baseMsg, desc] as never)
		: isTok(v) ? probe(v, f, 0, c)
		: b(v) && !!readFn()(v, { reject: () => false })
	f.m = b.m ?? b.d ?? "an object"
	f.t = b.t
	return f
}) satisfies Fn

export const dPred = ((
	fn: (data: any) => unknown,
	description = "valid according to an anonymous predicate"
): DirectCheck => {
	const f: DirectCheck = (v, c, msg) =>
		isCtx(c) ? runPureNarrow(v, c, fn, msg, description)
		: isTok(v) ? probe(v, f, 0, c)
		: !!fn(v)
	f.m = description
	return f
}) satisfies Fn

export const dPredBy = ((
	read: () => (data: any) => unknown,
	description?: string
): DirectCheck => {
	const f: DirectCheck = (v, c, msg) =>
		isCtx(c) ? runPureNarrow(v, c, read(), msg, description)
		: isTok(v) ? probe(v, f, 0, c)
		: !!read()(v)
	f.m = description ?? "present"
	return f
}) satisfies Fn

export const dPredRej = ((
	passes: (data: any) => unknown,
	message: string
): DirectCheck => {
	const f: DirectCheck = (v, c, msg) =>
		isCtx(c) ?
			!!passes(v) ||
			!c._e(
				v,
				"predicate",
				"valid according to an anonymous predicate",
				msg ?? message
			)
		: isTok(v) ? probe(v, f, 0, c)
		: !!passes(v)
	f.m = "valid according to an anonymous predicate"
	return f
}) satisfies Fn

export const dPredDyn = ((
	read: () => (data: any, ctx: any) => unknown,
	description?: string
): DirectCheck => {
	const f: DirectCheck = (v, c, msg) =>
		isCtx(c) ? runRejectingNarrow(v, c, read, description, msg)
		: isTok(v) ? probe(v, f, 0, c)
		: !!read()(v, { reject: () => false })
	f.m = description ?? "present"
	return f
}) satisfies Fn

const runCtxNarrow = (
	raw: unknown,
	ctx: any,
	read: () => (data: any, ctx: any) => unknown,
	description?: string
): boolean => {
	const errN = ctx.errN
	const ok = read()(raw, ctx)
	if (!ok && ctx.errN === errN) {
		return !ctx._e(
			raw,
			"predicate",
			description ?? describePredicate({ predicate: read() as never })
		)
	}
	return !(isStop(ctx) && ctx.errN > errN)
}

export const dPredCtx = ((
	read: () => (data: any, ctx: any) => unknown,
	description?: string
): DirectCheck => {
	const f: DirectCheck = (v, c) =>
		isCtx(c) ?
			c._e === stops ?
				!!read()(v, silentCtx)
			:	runCtxNarrow(v, c, read, description)
		: isTok(v) ? probe(v, f, 0, c)
		: !!read()(v, silentCtx)
	f.m = description ?? "present"
	return f
}) satisfies Fn

export const dPredInCtx = ((
	read: () => (data: any, ctx: any) => unknown,
	description?: string
): DirectCheck => {
	const f: DirectCheck = (v, c) =>
		isCtx(c) ? runCtxNarrow(v, c, read, description)
		: isTok(v) ? probe(v, f, 0, c)
		: !!read()(v, undefined)
	f.m = description ?? "present"
	return f
}) satisfies Fn

export const dInt = ((
	basis: DirectCheck | 0,
	refinements: readonly DirectCheck[],
	within?: DirectCheck | 0,
	predicates?: readonly DirectCheck[],
	missDesc?: string
): DirectCheck => {
	const run = (
		list: readonly DirectCheck[],
		v: unknown,
		c: any,
		msg?: string
	) => {
		const n = errCount(c)
		for (const ch of list) if (!engine.d(ch, v, c, msg)) return -1
		return errCount(c) - n
	}
	const f: DirectCheck = (v, c, msg) => {
		if (!isCtx(c)) {
			if (isTok(v)) return probe(v, f, 0, c)
			if (basis && !basis(v)) return false
			for (let i = 0; i < refinements.length; i++)
				if (!refinements[i](v)) return false
			if (within && !within(v)) return false
			if (predicates) {
				for (let i = 0; i < predicates.length; i++)
					if (!predicates[i](v)) return false
			}
			return true
		}
		let r: number
		if (basis && (r = run([basis], v, c, msg))) return r > 0
		if (refinements.length && (r = run(refinements, v, c, msg))) return r > 0
		if (within) {
			if (predicates?.length && within.t) {
				if (!within(v)) return engine.d(within, v, c, msg)
			} else if ((r = run([within], v, c, msg))) return r > 0
		}
		if (predicates)
			for (const p of predicates) if ((r = run([p], v, c, msg))) return r > 0

		return true
	}
	if (within && within.t) f.t = within.t
	if (basis && basis.d) f.d = basis.d
	f.m = missDesc ?? (basis ? (basis.m ?? basis.d ?? "an object") : "present")
	return f
}) satisfies Fn

// unions: nullable, domain, discriminated, undiscriminated

export const dFailBr = ((
	branchOf: (data: any) => DirectCheck | 1,
	branches: readonly (DirectCheck | 1)[]
): DirectTransform =>
	dHoldingMorphs(
		(data, ctx) => dTransformedBy((branchOf(data) as DirectCheck).t, data, ctx),
		branches
	)) satisfies Fn

type DirectFailBranches = typeof dFailBr

const dDescribeDomains = (cases: Record<string, DirectCheck | 1>): string => {
	const parts = Object.keys(cases).map(domain => {
		const branch = cases[domain]
		return (
			branch !== 1 && branch.d !== undefined ? branch.d
			: domain === "undefined" || domain === "null" ? domain
			: `${domain === "object" ? "an" : "a"} ${domain}`
		)
	})
	return parts.length > 1 ?
			`${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`
		:	(parts[0] ?? "")
}

export const dNu = ((
	check: DirectCheck | 1,
	d = "string",
	desc?: string
): DirectCheck => {
	const ch = check === 1 ? 1 : un(check)
	const isObj = d === "object"
	const f: DirectCheck = (v, m) => {
		if (v === null) return true
		if (isObj ? !dNO(v) : typeof v === d) return ch === 1 || ch(v)
		leafV = v
		leafF = f
		leafM = m
		return false
	}
	f._v = null
	f.e = (v, c, m) =>
		v === null ||
		((
			isObj ? dNO(v) : typeof v !== d
		) ?
			!c._e(v, "discriminant", f.d!, m)
		:	ch === 1 || engine.d(ch, v, c, m, 2))
	if (transformsBranches && ch !== 1 && ch.t) {
		const t = ch.t
		f.t = (x, ctx) =>
			x === null ? x
			: failsInBranches && t.c ? t(x, ctx)
			: t(x)
		if (failsInBranches) {
			f.t.c = t.c
			f.t.m = t.m
			if (t.a) f.t.a = (ctx, x) => x !== null && t.a!(ctx, x)
		}
	}
	f.d =
		desc ?? `${ch !== 1 && ch.d ? ch.d : `${isObj ? "an" : "a"} ${d}`} or null`
	if (ch === 1 || ch.p) f.p = 1
	return f
}) satisfies Fn

const unwrapCases = ((cases: Record<string, DirectCheck | 1>): void => {
	for (const k in cases) cases[k] = un(cases[k])
}) satisfies Fn

// the case a string discriminant picks, compared with each key rather than
// read from cases, so no key of Object.prototype is a case, and cases stays
// an object in fast mode, which setPrototypeOf(cases, null) made a dictionary
// read at every call (parse discriminated 15.5ns, 7.4ns compared)
const stringCaseOf = ((
	cases: Record<string, DirectCheck | 1>,
	keys: readonly string[] = Object.keys(cases)
): ((v: unknown) => DirectCheck | 1 | undefined) => {
	// unwrapped as they're read, so a bundle whose only cases are these ships
	// no unwrapCases. keys are cases' own, all of which unwrapCases unwraps
	const branches = keys.map(k => (cases[k] = un(cases[k])))
	return v => {
		for (let i = 0; i < keys.length; i++) if (keys[i] === v) return branches[i]
	}
}) satisfies Fn

export const dDom = ((
	cases: Record<string, DirectCheck | 1>,
	description?: string,
	fails?: DirectFailBranches
): DirectCheck => {
	unwrapCases(cases)
	const desc = description ?? dDescribeDomains(cases)
	const caseOf = (data: unknown) =>
		cases[
			data === null ? "null"
			: typeof data === "function" ? "object"
			: typeof data
		]
	const f: DirectCheck = (v, c, msg) => {
		if (!isCtx(c)) {
			if (isTok(v)) return probe(v, f, 0, c)
			const branch = caseOf(v)
			return branch ? branch === 1 || branch(v) : false
		}
		const branch = caseOf(v)
		return !branch ?
				!c._e(v, "discriminant", desc, msg)
			:	branch === 1 || engine.d(branch, v, c, msg, 2)
	}
	if (transformsBranches) {
		const vals = Object.values(cases)
		if (vals.some(b => (b as any).t)) {
			f.t =
				failsInBranches && fails ?
					fails(caseOf as never, vals)
				:	data => (caseOf(data) as DirectCheck).t?.(data) ?? data
		}
	}
	f.d = desc
	return f
}) satisfies Fn

const runCase = (b: DirectCheck | 1 | undefined, d: unknown): boolean =>
	!!b && (b === 1 || b(d))

const dTrue = (): true => true

export const dObjK = ((
	key: string,
	cases: Record<string, DirectCheck | 1>,
	description?: string,
	missedDesc = "an object",
	isOwn?: 1,
	fails?: DirectFailBranches,
	areBooleans?: 1
): DirectCheck => {
	const keys = Object.keys(cases)
	const caseOf = stringCaseOf(cases, keys)
	const pick =
		discriminatesBooleans && areBooleans ?
			(v: unknown) =>
				v === true ? cases.true
				: v === false ? cases.false
				: undefined
		:	caseOf
	// the first four cases each compared and called at a site of their own,
	// whose feedback is that case alone, so TurboFan inlines it there, where
	// one site calling every case was megamorphic (parse discriminated
	// 53 -> 28ns per four). An absent case's key is {}, which no value equals
	const none = {}
	const ks: unknown[] = [...keys, none, none, none]
	const [k0, k1, k2, k3] = ks
	const [b0, b1, b2, b3]: any[] = ks.map(k =>
		cases[k as string] === 1 ? dTrue : cases[k as string]
	)
	const hasMore = keys.length > 4
	const f: DirectCheck =
		discriminatesBooleans && areBooleans ?
			(d, m) => {
				let v
				if (
					// one test of both, where === null || === undefined cost parse
					// discriminated 7%
					// eslint-disable-next-line eqeqeq
					d == null ||
					((v = d[key]), !(d instanceof Object) && Object(d) !== d)
				)
					return pr.length > 0 && dF(d, f, m)
				const b =
					v === true ? cases.true
					: v === false ? cases.false
					: undefined
				return !!b && (b === 1 || b(d))
			}
		:	(d, m) => {
				let v
				if (
					// eslint-disable-next-line eqeqeq
					d == null ||
					((v = d[key]), !(d instanceof Object) && Object(d) !== d)
				)
					return pr.length > 0 && dF(d, f, m)
				return (
					v === k0 ? b0(d)
					: v === k1 ? b1(d)
					: v === k2 ? b2(d)
					: v === k3 ? b3(d)
					: hasMore && runCase(caseOf(v), d)
				)
			}
	f.e = (d, c, msg) => {
		if (dNO(d)) return !c._e(d, "union", missedDesc, msg)
		const b = pick(d[key])
		if (!b) {
			const err = (v: unknown) =>
				!c._e(
					v,
					"discriminant",
					description ??
						describeValues(
							discriminatesBooleans && areBooleans ?
								keys.map(k => k === "true")
							:	keys
						),
					msg
				)
			return isOwn ? err(d) : !c._k(err, d, key)
		}
		return b === 1 || engine.d(b, d, c, msg, 2)
	}
	f.m = missedDesc
	if (transformsBranches && keys.some(k => (cases[k] as any).t)) {
		f.t =
			failsInBranches && fails ?
				fails(data => pick(data[key])!, Object.values(cases))
			:	data => (pick(data[key]) as DirectCheck).t?.(data) ?? data
	}
	return f
}) satisfies Fn

export const dObjKOr = ((
	otherwise: DirectCheck,
	key: string,
	cases: Record<string, DirectCheck | 1>,
	description: string,
	missedDesc = "an object",
	fails?: DirectFailBranches
): DirectCheck => {
	const other = un(otherwise)
	const pick = stringCaseOf(cases)
	const otherChecker: Checker = (data, ctx) =>
		ctx ? engine.d(other, data, ctx) : other(data)
	const missChecker: Checker = (data, ctx: any) =>
		!ctx._k((v: unknown) => !ctx._e(v, "discriminant", description), data, key)
	const f: DirectCheck = (d, c, msg) => {
		if (!isCtx(c)) {
			if (isTok(d)) return probe(d, f, 0, c)
			if (dNO(d)) return other(d)
			const b = pick(d[key])
			return b === undefined ? other(d) : b === 1 || b(d)
		}
		if (dNO(d)) return other(d) || !c._e(d, "union", missedDesc, msg)
		const b = pick(d[key])
		if (b === undefined) {
			if (other(d))
				return !appliesValues || !other.t?.a || engine.d(other, d, c, msg, 2)

			return !withCtxMsg(c, msg, () =>
				failsBranches(c, [missChecker, otherChecker], d, listedIssue)
			)
		}
		return b === 1 || engine.d(b, d, c, msg, 2)
	}
	f.m = missedDesc
	if (transformsBranches) {
		const allBranches = [...Object.values(cases), other]
		if (allBranches.some(b => (b as any).t)) {
			f.t =
				failsInBranches && fails ?
					fails(data => pick(data[key]) ?? other, allBranches)
				:	data => ((pick(data[key]) ?? other) as DirectCheck).t?.(data) ?? data
		}
	}
	return f
}) satisfies Fn

export const dUnion = ((
	branches: readonly DirectCheck[],
	description: string,
	issueOf: Parameters<typeof failsBranches>[3],
	fails?: DirectFailBranches
): DirectCheck => {
	const bs = branches.map(un)
	const [a, b] = bs
	let checkers: Checker[] | undefined
	const f: DirectCheck =
		bs.length === 2 ?
			(v, m) => (isTok(v) ? probe(v, f, 0, m) : a(v) || b(v))
		:	(v, m) => {
				if (pr.length && isTok(v)) return probe(v, f, 0, m)
				for (let i = 0; i < bs.length; i++) if (bs[i](v)) return true
				return false
			}
	f.e = (v, c, msg) => {
		for (let i = 0; i < bs.length; i++) {
			if (bs[i](v)) {
				if (appliesValues && f.t?.a) {
					const n = errCount(c)
					return !(f.t.a(c, v) && isStop(c) && errCount(c) > n)
				}
				return true
			}
		}
		checkers ??= bs.map(
			b => (data, ctx) => (ctx ? engine.d(b, data, ctx) : b(data))
		)
		return !withCtxMsg(c, msg, () => failsBranches(c, checkers!, v, issueOf))
	}
	f.m = description
	if (transformsBranches && bs.some(b => b.t)) {
		f.t =
			failsInBranches && fails ?
				fails(data => bs.find(b => b(data))!, bs)
			:	data => bs.find(b => b(data))!.t?.(data) ?? data
	}
	return f
}) satisfies Fn

// a union's issue as alikeIssue writes it of branches failing alike at its
// path: by their basis, holding no errors, else by the first one's message,
// with each line of a summary theirs (_l) and moved as theirs are (_m)
const alikeOf = (
	path: PropertyKey[],
	data: unknown,
	errors: any[],
	expected: string,
	message = expected
): any => {
	const issue = { code: "union", path, data, errors, expected, message }
	if (errors.length) {
		defineProperty(issue, "_l", { value: issueLineOf(errors[0]) })
		if (rewritesUnions) {
			defineProperty(issue, "_m", {
				value(this: typeof issue, prefix: PropertyKey[]) {
					return alikeOf(
						[...prefix, ...this.path],
						this.data,
						this.errors.map(e => ({ ...e, path: [...prefix, ...e.path] })),
						this.expected,
						this.message
					)
				}
			})
		}
	}
	return issue
}

// a union whose branches can only fail alike, as string.ip's formats do
// (alikeIssue), none saying a message of its own: reported as failsBranches
// and alikeIssue report it where no Traversal reads its issue and nothing is
// labeled, so an app with one ships neither those nor dUnion
export const dAlike = ((
	branches: readonly DirectCheck[],
	description: string
): DirectCheck => {
	if (traversesUnions || labelsValues)
		return dUnion(branches, description, alikeIssue)
	const bs = branches.map(un)
	const f: DirectCheck = (v, c) => {
		if (!isCtx(c) && isTok(v)) return probe(v, f, 0, c)
		for (let i = 0; i < bs.length; i++) if (bs[i](v)) return true
		if (!isCtx(c)) return false
		// each branch's first issue, none where a write or a getter has made
		// data valid since
		const firsts = bs.map(b => {
			const issues = new (stopsAtFirst ? issuesClass() : firstIssuesClass())()
			issues._p = c._p.slice()
			engine.d(b, v, issues)
			return issues._[0]
		})
		if (!firsts.every(Boolean)) return true
		for (const first of firsts) first.message ??= messageOf(first)
		const [{ expected, message }] = firsts
		c._.push(
			firsts.every(first => /^(?:domain|proto|unit)$/.test(first.code)) ?
				alikeOf(c._p.slice(), v, [], expected!, message)
			:	alikeOf(c._p.slice(), v, firsts, message!)
		)
		return !isStop(c)
	}
	f.m = description
	return f
}) satisfies Fn

// transforms: record-once keep, delete, morphs

class DirectWritten implements DirectWrittenValues {
	declare gathered: TransformErrors | undefined
	declare ctx: any
	declare issues: number | undefined

	constructor(ctx?: any) {
		this.ctx = ctx
		this.issues = ctx?.errN
		this.gathered = undefined
	}

	gather(errors: TransformErrors, k?: PropertyKey) {
		if (this.ctx) addMorphErrs(this.ctx, errors, k)
		else this.gathered = errors.addTo(this.gathered, k)
	}

	failed() {
		return this.gathered ?? this.ctx?.errN > this.issues!
	}

	resolved(data: unknown, out: unknown) {
		return this.gathered ?? (this.ctx?.errN > this.issues! ? data : out)
	}

	transformed(t: DirectTransform, value: unknown, k: PropertyKey) {
		let result
		if (t.c) {
			this.ctx.path.push(k)
			result = t(value, this.ctx)
			this.ctx.path.pop()
		} else result = t(value)
		if (
			result === value ||
			typeof result !== "function" ||
			!(result instanceof TransformErrors)
		)
			return result
		this.gather(result, k)
		return value
	}

	defaulted(write: DirectDefaultWrite, out: any) {
		const written = write(out, this.ctx)
		if (written !== out) this.gather(written as TransformErrors)
	}
}

const dKeepDeclared = (keys: readonly string[], data: any, out: any): any => {
	for (let i = 0; i < keys.length; i++) {
		const k = keys[i]
		if (!hasOwn(out, k) && hasOwn(data, k)) setOwnValue(out, k, data[k])
	}
	return out
}

const dDeletes = (keys: readonly string[], data: any, out: any): any => {
	const declared = new Set<PropertyKey>(keys)
	for (const k of [
		...Object.keys(data),
		...Object.getOwnPropertySymbols(data)
	]) {
		if (declared.has(k)) continue
		if (out === data) out = copyOf(data)
		delete out[k]
	}
	return out === data ? data : dKeepDeclared(keys, data, out)
}

const runKeepOps = (ops: readonly ObjOp[], data: any): any => {
	let out = data
	for (const [k, t, f, a] of ops) {
		let value: any
		if (!(f & 2 ? data[k] !== undefined : k in data)) {
			if (!(f & 4)) continue
			value = a
		} else {
			const ct =
				f & 48 ? a.t
				: !(f & 64) && t ? (t as DirectCheck).t
				: undefined
			if (!ct) continue
			const cur = data[k]
			value = f & 32 ? arrTransform(cur, ct) : ct(cur)
			if (value === cur) continue
		}
		if (out === data) out = copyOf(data)
		setOwnValue(out, k, value)
	}
	if (out !== data) {
		for (const [k] of ops)
			if (!hasOwn(out, k) && hasOwn(data, k)) setOwnValue(out, k, data[k])
	}
	return out
}

const runKeepSpec = (
	keys: readonly string[],
	spec: readonly DirectSpecEntry[],
	data: any
): any => {
	let out = data
	for (let i = 0; i < spec.length; i++) {
		const [k, kind, ch, def] = spec[i]
		let value: any
		if (!(kind & 2 ? data[k] !== undefined : k in data)) {
			if (!(kind & 4)) continue
			value = def
		} else {
			if (!(kind & 1)) continue
			const cur = data[k]
			value = ch.t!(cur)
			if (value === cur) continue
		}
		if (out === data) out = copyOf(data)
		setOwnValue(out, k, value)
	}
	return out === data ? data : dKeepDeclared(keys, data, out)
}

const runFailOps = (
	ops: readonly ObjOp[],
	data: any,
	values: DirectWrittenValues
): any => {
	let out = data
	let defaults = false
	for (let i = 0; i < ops.length; i++) {
		const [k, t, f, a] = ops[i]
		if (!(f & 2 ? data[k] !== undefined : k in data)) {
			defaults ||= !!(f & 12)
			continue
		}
		const ct =
			f & 48 ? a.t
			: !(f & 64) && t ? (t as DirectCheck).t
			: undefined
		if (!ct) continue
		const cur = data[k]
		const value =
			f & 32 ? arrTransform(cur, ct) : values.transformed(ct, cur, k)
		if (Object.is(value, cur)) continue
		if (out === data) out = copyOf(data)
		setOwnValue(out, k, value)
	}
	if (defaults && !values.failed()) {
		for (let i = 0; i < ops.length; i++) {
			const [k, , f, a] = ops[i]
			if ((f & 2 ? data[k] !== undefined : k in data) || !(f & 12)) continue
			if (out === data) out = copyOf(data)
			if (f & 8) values.defaulted(a, out)
			else setOwnValue(out, k, a)
		}
	}
	if (out !== data) {
		for (let i = 0; i < ops.length; i++) {
			const k = ops[i][0]
			if (!hasOwn(out, k) && hasOwn(data, k)) setOwnValue(out, k, data[k])
		}
	}
	return out
}

const runFailSpec = (
	keys: readonly string[],
	spec: readonly DirectSpecEntry[],
	data: any,
	values: DirectWrittenValues
): any => {
	let out = data
	let defaults = false
	for (let i = 0; i < spec.length; i++) {
		const [k, kind, ch] = spec[i]
		if (!(kind & 2 ? data[k] !== undefined : k in data)) {
			defaults ||= !!(kind & 12)
			continue
		}
		if (!(kind & 1) || !ch.t) continue
		const cur = data[k]
		const value = values.transformed(ch.t, cur, k)
		if (Object.is(value, cur)) continue
		if (out === data) out = copyOf(data)
		setOwnValue(out, k, value)
	}
	if (defaults && !values.failed()) {
		for (let i = 0; i < spec.length; i++) {
			const [k, kind, , def] = spec[i]
			if ((kind & 2 ? data[k] !== undefined : k in data) || !(kind & 12))
				continue
			if (out === data) out = copyOf(data)
			if (kind & 8) values.defaulted(def, out)
			else setOwnValue(out, k, def)
		}
	}
	return out === data ? data : dKeepDeclared(keys, data, out)
}

export const dT = ((check: DirectCheck): DirectCheck => {
	let ops: readonly ObjOp[] | undefined
	check.t = data => runKeepOps((ops ??= engine.r(check)), data)
	return check
}) satisfies Fn

// flags: 1 = t.m (morph or failing default), 2 = t.c (reads ctx)
export const dTF = ((check: DirectCheck, flags = 0): DirectCheck => {
	let ops: readonly ObjOp[] | undefined
	const t: DirectTransform = (data, ctx) => {
		const values = new DirectWritten(ctx)
		return values.resolved(
			data,
			runFailOps((ops ??= engine.r(check)), data, values)
		)
	}
	if (flags & 2) t.c = 1
	if (flags & 1) setMorphApply(t)
	check.t = t
	return check
}) satisfies Fn

export const dDelNP = (
	data: any,
	keys: readonly string[],
	spec: readonly DirectSpecEntry[]
): any => dDeletes(keys, data, runKeepSpec(keys, spec, data))

export const dDel = ((
	check: DirectCheck,
	t: DirectTransform,
	keys?: readonly string[],
	spec?: readonly DirectSpecEntry[]
): DirectCheck => {
	if (keys) {
		check.f = t
		check.t = d => {
			const r = t(d)
			return r !== dDis ? r : dDelNP(d, keys, spec!)
		}
	} else check.t = t
	return check
}) satisfies Fn

export const dDelFail = ((
	check: DirectCheck,
	write: DirectFailWrite,
	keys: readonly string[],
	spec: readonly DirectSpecEntry[],
	held: readonly (DirectCheck | undefined)[],
	writes?: readonly DirectDefaultWrite[]
): DirectCheck => {
	const t: DirectTransform = (data, ctx) => {
		const values = new DirectWritten(ctx)
		const out =
			Object.getPrototypeOf(data) === Object.prototype ?
				write(data, values, copyOf)
			:	dDeletes(keys, data, runFailSpec(keys, spec, data, values))
		return values.resolved(data, out)
	}
	if (writes?.some(w => w.length === 2)) t.c = 1
	if (writes?.length) setMorphApply(t)
	dHoldingMorphs(t, held)
	check.t = t
	return check
}) satisfies Fn

export const dPiped = ((check: DirectCheck, reports?: 1): DirectMorphStep => {
	const checker = dAsChecker(check)
	const node = {
		allows: check,
		allowsCtx: !!reports,
		tApply: checker,
		tTransform: (data: unknown, ctx: unknown) =>
			dTransformedBy(check.t, data, ctx)
	} as never
	const pipe =
		check.t ? pipeTransformed
		: reports ? pipeChecked
		: pipeApplied
	const step: DirectMorphStep = (data, ctx) => pipe(ctx, node, data)
	step.p = 1
	return step
}) satisfies Fn

export const dMorph = ((
	head: DirectCheck | 0,
	steps: DirectTransform | readonly DirectMorphStep[],
	fused?: (data: any) => unknown
): DirectCheck => {
	// pure single-step stateless keyword morph (e.g. string.numeric.parse -> parseNumeric)
	if (typeof steps === "function") {
		const f: DirectCheck =
			head ?
				(v, m) => (isTok(v) ? probe(v, f, 0, m) : head(v))
			:	(v, m) => (isTok(v) ? probe(v, f, 0, m) : true)
		f.e = head ? (v, c, msg) => engine.d(head, v, c, msg) : () => true
		f.m = head ? (head.m ?? head.d ?? "an object") : "present"
		f.t = steps
		if (fused) f.f = fused
		return f
	}
	const headT = head ? head.t : undefined
	const headReadsCtx = headT?.c
	const pipes = steps.map(step => step.p)
	const t: DirectTransform = (data, ctx) => {
		let result = data
		if (headT) {
			const issues = ctx?.errN
			result = headReadsCtx ? headT(data, ctx) : headT(data)
			if (typeof result === "function" && result instanceof TransformErrors) {
				if (!ctx) return result
				addMorphErrs(ctx, result)
				return data
			}
			if (ctx?.errN > issues) return data
		}
		for (let i = 0; i < steps.length; i++) {
			const step = steps[i]
			const morphed: any = step(result, ctx)
			if (
				pipes[i] ?
					ctx._errors !== undefined && morphed === ctx._errors
				:	typeof morphed === "object" &&
					morphed !== null &&
					definedIssues &&
					morphed instanceof definedIssues
			) {
				if (!ctx) return new TransformErrors(morphed, result)
				addErrors(ctx, morphed)
				return data
			}
			result = morphed
		}
		return result
	}
	setMorphApply(t)
	if (pipes.includes(1) || headReadsCtx) t.c = 1
	const f: DirectCheck = (v, c, msg) =>
		!isCtx(c) ?
			isTok(v) ? probe(v, f, 0, c)
			:	!head || head(v)
		:	!head || engine.d(head, v, c, msg)
	f.m = head ? (head.m ?? head.d ?? "an object") : "present"
	f.t = t
	return f
}) satisfies Fn
