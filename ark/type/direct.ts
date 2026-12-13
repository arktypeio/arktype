import {
	addErrors,
	addMorphErrs,
	alikeIssue,
	appliesValues,
	ArkErrors,
	arrayIndexMatcher,
	arrayPathKeyOf,
	copyOf,
	defineProperty,
	describePredicate,
	discriminatesBooleans,
	failsInBranches,
	FirstIssues,
	hasOwn,
	holdsOnlyIndices,
	issueLineOf,
	labelsValues,
	listedIssue,
	matchesRepeated,
	messageOf,
	pipeApplied,
	pipeChecked,
	pipeTransformed,
	rejected,
	rejects,
	rejectsKeys,
	rewritesUnions,
	runtimeConfig,
	setOwnValue,
	silentCtx,
	stopsAtFirst,
	TransformErrors,
	transformedInApply,
	transformsBranches,
	transformsValid,
	traversesUnions,
	type ArkErrorCode,
	type SiteContext
} from "arktype/schema/runtime"
import { isValidDate, tryParseNumeric, type Fn } from "@ark/util"
import { describeValues, printValue, type Checker } from "./checkers.ts"
import { failsBranches, stops, unreadCallErrors } from "./runtime.ts"

export { hasOwn }

type DirectErrorApply = {
	(data: any, ctx: any, msg?: string): boolean
	/** 1 when eligible for direct prefix-string summary without allocating _p/_f */
	_x?: 1 | undefined
}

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
	/** an object check's ops, found by probing it once */
	_o?: ObjPlan | undefined
	/** wrapped inner object check for dSub */
	_sub?: DirectCheck | undefined
	/** element check for dArrL loops */
	_el?: DirectCheck | undefined
	/** 1=string, 2=number, 3=boolean, 4=Date, 5=strRange, 6=numRange for inline error checks */
	_k?: 1 | 2 | 3 | 4 | 5 | 6 | undefined
	/** [code, desc, basisDesc?] for single-check pure leaves so failed calls skip re-testing */
	_u?: readonly [ArkErrorCode, string, string?] | undefined
	/** upper bound for inline strRange/numRange checks */
	_hi?: number | undefined
	/** lower bound for inline strRange/numRange checks */
	_lo?: number | undefined
	/** 1 when wrapped by dClosed */
	_cl?: 1 | undefined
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
type InlineOpErr = (
	v: unknown,
	ctx: any,
	msg: string | undefined,
	isMissing: boolean,
	op: ObjOp
) => boolean

type ObjOp = readonly [
	key: string,
	target: DirectCheck | InlineOpErr,
	flags: number,
	...extra: any[]
]

type ObjPlan = ObjOp[] & { p?: 1; _d?: string[] }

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
	const n = tryParseNumeric(v)
	return n === n ? n : dDis
}

// constant array starting in PACKED_ELEMENTS so the first probe unshift
// never triggers an ElementsKind transition deopt on dS/dN/dB's pr.length check
const pr: ProbeState[] = /* @__PURE__ */ (() => {
	const a: ProbeState[] = [null as never]
	a.pop()
	return a
})()

export const dNO = (v: unknown): boolean =>
	!(v instanceof Object) &&
	(v === null || (typeof v !== "object" && typeof v !== "function"))

const isCtx = (c: unknown): c is any => !!(c as any)?._e

const isTok = (v: unknown): boolean =>
	pr.length > 0 &&
	(v === undefined ? pr[0][4].length > 0 : pr[0][2].has(v as symbol))

// the factories a module's validators call as it loads are parenthesized
// (kept by satisfies), which V8 compiles with the module rather than parsing
// twice: once with it and again at their first call (shop's cold start 0.1ms)
const un = ((f: any): DirectCheck => f._ ?? f.allows ?? f) satisfies Fn

const errCount = (ctx: any): number => ctx.errN ?? ctx._.length

// the path a ctx is at: issues' _p, or a Traversal's path (skipped in direct summary mode)
const pathOf = (ctx: any): PropertyKey[] =>
	ctx._p ?? (ctx._x === undefined ? ctx.path : undefined)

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

export const dF = (v: unknown, fn: DirectCheck, msg?: string): boolean =>
	pr.length > 0 && pr[0][3](v, fn, 0, msg)

const dFail = (
	v: unknown,
	fn: DirectCheck,
	c: any,
	code: ArkErrorCode,
	msg?: string,
	desc: string = fn.m ?? fn.d!
): boolean =>
	isCtx(c) ? !c._e(v, code, desc, msg) : pr.length > 0 && probe(v, fn, 0, c)

// immutable 1-element tuple so V8 keeps its call IC monomorphic; dF dispatches
// through pr[0][3] so TurboFan never inlines probe into hot validators
const coldF: readonly [typeof dF] = [dF]

const dPure = ((f: DirectCheck, m: string, d?: string): DirectCheck => (
	(f.m = m),
	(f.p = 1),
	d && (f.d = d),
	f
)) satisfies Fn

// registered by dDate so bundles without Date schemas tree-shake isValidDate
let checkDate: ((v: Date) => boolean) | undefined
const isK = (k: number, v: unknown, t?: DirectCheck): boolean =>
	k === 1 ? typeof v === "string"
	: k === 2 ? Number.isFinite(v)
	: k === 3 ? v === true || v === false
	: k === 4 ? v instanceof Date && checkDate!(v)
	: k === 5 ?
		typeof v === "string" && v.length <= t!._hi! && v.length >= t!._lo!
	:	typeof v === "number" && v <= t!._hi! && v >= t!._lo!

const primById: Record<string, DirectCheck> = {}

// a leaf: its hot path takes only data (and the message a linked call
// passes), so TurboFan inlines it whole, and failing calls never reach it
// with a ctx to widen its feedback. .e reports its failure into a ctx
const dLeaf = ((
	f: DirectCheck,
	code: ArkErrorCode,
	desc: string,
	k?: 1 | 2 | 3 | 4,
	idFn?: () => unknown,
	m: string = desc
): DirectCheck => {
	f.e = (v, c, msg) => (k ? isK(k, v) : f(v)) || !c._e(v, code, desc, msg)
	if (k) {
		f._k = k
		const id = idFn && /[\w$]+$/.exec("" + idFn)?.[0]
		if (id) primById[id] = f
	} else if (m === desc) f._u = [code, desc]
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

const primJson = ["null", '""', "0", "true"]
const primDesc = ["", "a string", "a number", "boolean", "a Date"]

const primCodeOf = (tag: number): ArkErrorCode =>
	tag === 3 ? "discriminant"
	: tag === 4 ? "proto"
	: "domain"

const tokRe = /[\w$.]+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[()[,=]/g
const primOf = (callee: string | undefined): DirectCheck | undefined => {
	if (!callee) return
	const name = callee.slice(callee.lastIndexOf(".") + 1)
	return (
		primById[name] ??
		(name.charCodeAt(0) === 95 ? primById[name.slice(1)] : undefined)
	)
}

// registered by dCallErrors / dAsEl so bundles without unread errors tree-shake prefix formatting
let dotKeyFn: ((k: string) => string) | undefined
let pushX: ((ctx: any, k: string, dot?: string) => void) | undefined

const initX = (): void => {
	if (dotKeyFn) return
	const dk = (k: string): string =>
		/^[$_a-z][\w$]*$/i.test(k) ? "." + k : `[${JSON.stringify(k)}]`
	let uKey = ""
	let uDotSeg = ""
	dotKeyFn = dk
	pushX = (ctx, k, dot) => {
		const prev: string = ctx._x
		const seg = dot ?? (k === uKey ? uDotSeg : ((uKey = k), (uDotSeg = dk(k))))
		ctx._x =
			prev ? prev + seg
			: seg.charCodeAt(0) === 46 ? k
			: seg
	}
}

const failUndec = (
	data: any,
	k: string,
	removed: string,
	ctx: any,
	path: PropertyKey[]
): boolean => {
	const prev = ctx._x
	if (prev === undefined) path.push(k)
	else pushX!(ctx, k)
	const stop = ctx._e(data[k], "undeclared", removed)
	if (prev === undefined) path.pop()
	else ctx._x = prev
	return !!stop
}

// single self-contained engine factory so runtimeCyclesOf sees zero top-level cycles
const engine = /* @__PURE__ */ (() => {
	// each fn's plan, with p set where every op is pure for a frozen fn, which
	// can't carry fn.p (what the error walk reads first)
	const plans = new WeakMap<DirectCheck, ObjPlan>()
	const isPure = (fn: DirectCheck): boolean => !!(fn.p || plans.get(fn)?.p)
	const planOf = (fn: DirectCheck): ObjPlan | undefined => {
		const raw = fn._sub ?? fn
		return !raw.e ? (raw._o ?? plans.get(raw)) : undefined
	}

	const isObj = (t: any): boolean => !t.e && !t.t && (t.m ?? t.d) === undefined

	const probed = new WeakMap<DirectCheck, ObjOp[]>()

	// fn's own ops, as a transform reads them, without what o finds of its
	// children. Tokenizes fn's source with one zero-capture RegExp (compiles in
	// <0.02ms vs ~0.4ms for per-check or multi-capture RegExps) to recognize
	// dS/dN/dB leaves without calling fn at all when every field is primitive;
	// otherwise probes fn with a plain JSON-parsed box (never a Proxy, which
	// poisons every d.k LoadIC in fn)
	const r = (fn: DirectCheck): ObjOp[] => {
		let out = probed.get(fn)
		if (out) return out
		const toks: string[] = ("" + fn).match(tokRe) ?? []
		let i =
			toks[0] === "(" ? 1
			: toks[0] === "function" ? toks.indexOf("(") + 1
			: 0
		const p = toks[i]
		const pDot = p ? `${p}.` : ""
		const slots: Record<string, number> = {}
		const held: Record<string, 1> = {}
		const pairs: string[] = []
		const unk: string[] = []
		let hr = ""
		let hk = ""
		let probeNeeded = !p
		out = []
		const add = (k: string, op: ObjOp | 0, put?: 1) => {
			if (hasOwn(slots, k)) return
			slots[k] = out!.push(op as never) - 1
			if (put) {
				pairs.push(`${JSON.stringify(k)}:${op ? primJson[op[2] >> 9] : "null"}`)
				if (!op) unk.push(k)
			}
		}
		if (p) {
			for (i++; i < toks.length; i++) {
				const t = toks[i]
				const prev = toks[i - 1]
				const next = toks[i + 1]
				if (t === "for" && next === "(") break
				if (
					t === "=" &&
					!hr &&
					next?.startsWith(pDot) &&
					next.indexOf(".", pDot.length) < 0
				) {
					hr = prev
					hk = next.slice(pDot.length)
					i++
					continue
				}
				const c = t.charCodeAt(0)
				if (c === 34 || c === 39) {
					const s: string = c === 34 ? JSON.parse(t) : t.slice(1, -1)
					if (next === "in" && toks[i + 2] === p) {
						held[s] = 1
						i += 2
						continue
					}
					probeNeeded = true
					if ((prev === "[" || prev === ",") && toks[i - 2] === p)
						add(s, 0, prev === "[" ? 1 : undefined)
					continue
				}
				if (t === "[" && prev === p) {
					probeNeeded = true
					continue
				}
				const isHoist = hr && t === hr
				if (!isHoist && !t.startsWith(pDot)) continue
				const raw = isHoist ? hk : t.slice(pDot.length)
				const dot = raw.indexOf(".")
				const k = dot < 0 ? raw : raw.slice(0, dot)
				const prim =
					dot < 0 && prev === "(" && next === ")" ?
						primOf(toks[i - 2])
					:	undefined
				add(k, prim ? [k, prim, 128 | (prim._k! << 9)] : 0, 1)
			}
		}
		if (probeNeeded || unk.length || !out.length) {
			const box: any = pairs.length ? JSON.parse(`{${pairs}}`) : {}
			for (const k of unk) box[k] = undefined
			const map = new Map<symbol, string>()
			const found: ObjOp[] = []
			const st: ProbeState = [box, found, map, probe, unk, 0]
			pr.unshift(st)
			try {
				fn(box)
				if (st[5] !== unk.length) {
					found.length = 0
					st[4] = []
					for (const k of unk) {
						const sym = Symbol()
						map.set(sym, k)
						box[k] = sym
					}
					fn(box)
				}
			} finally {
				pr.shift()
			}
			for (const op of found) {
				if (hasOwn(slots, op[0])) out[slots[op[0]]] = op
				else slots[op[0]] = out.push(op) - 1
			}
			out = out.filter(Boolean)
		}
		for (const op of out as any[])
			if (hasOwn(held, op[0]) && !(op[2] & 65)) op[2] |= 1
		probed.set(fn, out)
		return out
	}

	const o = (fn: DirectCheck): ObjPlan => {
		let out = fn._o ?? plans.get(fn)
		if (out) return out
		out = r(fn)
		const ext = Object.isExtensible(fn)
		if (ext) fn._o = out
		else plans.set(fn, out)
		const dots = dotKeyFn ? (out._d = [] as string[]) : undefined
		let pure = 1
		for (const op of out as any[]) {
			if (dots) dots.push(dotKeyFn!(op[0]))
			const f = op[2]
			if (f & 8 || (f & 16 && op[6])) pure = 0
			const t = f & 64 ? f & 48 && op[3] : op[1]
			if (!t) pure = 0
			else {
				const raw = t._sub ?? t
				let rp = isPure(raw)
				if (!rp && (isObj(raw) || raw._cl) && !raw._o && !plans.has(raw)) {
					o(raw)
					rp = isPure(raw)
				}
				if (!rp) pure = 0
				else {
					if (t._sub && Object.isExtensible(t)) t.p = 1
					if (!(f & 64) && !(appliesValues && t.t?.a) && !t._el)
						op[2] |= 128 | ((t._k ?? 0) << 9)
				}
			}
		}
		if (pure) {
			if (ext) fn.p = 1
			else out.p = 1
		}
		return out
	}

	const d = (
		fn: DirectCheck,
		data: unknown,
		ctx: any,
		msg?: string,
		br?: 1 | 2
	): boolean => {
		if (br && fn.t) {
			if (appliesValues && fn.t.a) {
				if (fn(data)) {
					const n = errCount(ctx)
					return !(fn.t.a(ctx, data) && isStop(ctx) && errCount(ctx) > n)
				}
			} else if (
				br === 1 &&
				(appliesValues && (fn as any).a ?
					!(ctx as any).chkOnly && (fn as any).a(data, ctx)
				:	fn(data))
			)
				return true
		}
		return (
			fn.e ? fn.e(data, ctx, msg)
			: (fn.m ?? fn.d) !== undefined ? fn(data, ctx, msg)
			: a(fn, data, ctx, msg)
		)
	}

	const failOp = (
		op: ObjOp,
		dot: string | undefined,
		data: any,
		v: unknown,
		miss: boolean,
		ktag: number,
		ctx: any,
		path: PropertyKey[]
	): boolean => {
		const k = op[0]
		const t: any = op[1]
		const f = op[2]
		const prev = ctx._x
		if (prev === undefined) path.push(k)
		else pushX!(ctx, k, dot)
		let ok: boolean
		if (f & 64) ok = t(miss ? data : v, ctx, undefined, miss, op)
		else if (miss)
			ok = !ctx._e(data, "required", t.m ?? t.d ?? "an object", op[3] ?? t.s)
		else {
			const m = f & 12 ? op[4] : op[3]
			let u: any
			if (ktag && ktag < 5) ok = !ctx._e(v, primCodeOf(ktag), primDesc[ktag], m)
			else if (f & 128 && (u = t._u)) {
				const dom = u[2] && typeof v !== "string"
				ok = !ctx._e(v, dom ? "domain" : u[0], dom ? u[2] : u[1], m)
			} else {
				const sub = !t.t && planOf(t)
				ok =
					sub ? !!ao(sub, v, ctx, m)
					: !t.t && t.e ? t.e(v, ctx, m)
					: d(t, v, ctx, m, 1)
			}
		}
		if (prev === undefined) path.pop()
		else ctx._x = prev
		return ok
	}

	const aoTail = (
		ops: ObjPlan,
		data: any,
		ctx: any,
		path: PropertyKey[],
		i: number,
		removed?: string
	): boolean | 2 => {
		const dots = ops._d
		for (const len = ops.length; i < len; i++) {
			const op = ops[i]
			const k = op[0]
			const t: any = op[1]
			const f = op[2]
			const v = data[k]
			const miss = v === undefined && !(k in data)
			const ktag = f >> 9
			if (miss) {
				if (f & 1) continue
			} else if (
				ktag ? isK(ktag, v, t)
				: f & 128 ? t(v)
				: !(f & 64) && isPure(t) && !(appliesValues && t.t?.a) && t(v)
			)
				continue
			if (!failOp(op, dots && dots[i], data, v, miss, ktag, ctx, path))
				return false
		}
		return rejectsKeys && removed ? 2 : true
	}

	const ao = (
		ops: ObjPlan,
		data: any,
		ctx: any,
		msg?: string,
		removed?: string
	): boolean | 2 => {
		if (!(data instanceof Object) && dNO(data))
			return !ctx._e(data, "domain", "an object", msg)
		const path = pathOf(ctx)
		const len = ops.length
		const dots = ops._d
		let i = 0
		// an array's for..in has no enum cache, and once one is walked here
		// data[k] below deopts on every plain object after it, ~300 times: a
		// call passing an array where an object belongs cost every later error
		// walk ~5x. Its keys are read by aoTail after, as a reordered object's
		if (!Array.isArray(data)) {
			for (const k in data) {
				if (i >= len) {
					if (rejectsKeys && removed) {
						if (hasOwn(data, k) && failUndec(data, k, removed, ctx, path))
							return false
						continue
					}
					break
				}
				const op = ops[i]
				if (k !== op[0]) break
				const idx = i++
				const t: any = op[1]
				const f = op[2]
				const ktag = f >> 9
				const v = data[k]
				if (
					ktag ? isK(ktag, v, t)
					: f & 128 ? t(v)
					: !(f & 64) && isPure(t) && !(appliesValues && t.t?.a) && t(v)
				)
					continue
				if (!failOp(op, dots && dots[idx], data, v, false, ktag, ctx, path))
					return false
			}
		}
		return i === len ? true : aoTail(ops, data, ctx, path, i, removed)
	}

	const a = (fn: DirectCheck, data: any, ctx: any, msg?: string): boolean =>
		!!ao(o(fn), data, ctx, msg)

	return { o, a, ao, d, p: isPure, g: planOf, r }
})()

// sub-object wrapper for object validators whose top-level creator hoists !dNO(data)
export const dSub = ((fn: DirectCheck): DirectCheck => {
	const s: DirectCheck = (d, m) =>
		dNO(d) ? pr.length > 0 && coldF[0](d, s, m) : fn(d)
	s.m = "an object"
	s.t = fn.t
	s._sub = fn
	s.e = (d, c, m) => {
		const ok = engine.d(fn, d, c, m)
		if (engine.p(fn)) s.p = 1
		return ok
	}
	return s
}) satisfies Fn

export const dClosed = ((
	fn: DirectCheck,
	desc: string | 1 = 1
): DirectCheck => {
	const removed = desc === 1 ? "removed" : desc
	let ops: ObjPlan | undefined
	let ks: Set<string> | undefined
	fn._cl = 1
	fn.e = (data, ctx, msg) => {
		const list = (ops ??= engine.o(fn))
		const res = engine.ao(list, data, ctx, msg, removed)
		if (res !== 2) return res
		const keys = (ks ??= new Set(list.map(op => op[0])))
		const path = pathOf(ctx)
		for (const k in data) {
			if (
				hasOwn(data, k) &&
				!keys.has(k) &&
				failUndec(data, k, removed, ctx, path)
			)
				return false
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
	Ctx: new () => any = ArkErrors as never
): unknown => {
	const errors = new Ctx()
	engine.d(check, data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return onFail ? onFail(errors) : errors
}

// a check calling no user code reports only into its errors, so its issues
// wait until they're read, as a speed build's do: a call leaving them unread
// walks nothing, and firstIssue walks only to the first
const errWraps = /* @__PURE__ */ new WeakMap<DirectCheck, DirectErrorApply>()
let lastErrCheck: DirectCheck | undefined
let lastErrWrap: DirectErrorApply | undefined

export const dCallErrors = (
	check: DirectCheck,
	data: unknown,
	pipedFromCtx?: any,
	callOnFail?: any,
	onFail?: ((errors: any) => unknown) | null,
	Ctx: new () => any = ArkErrors as never
): unknown => {
	// keep bytecode > V8's 460B inline limit so TurboFan never burns a hot
	// validator's inlining budget on the cold error path
	if (check === null) for (const [x, y] of check as any) return [x, y]
	if (check !== lastErrCheck) {
		lastErrCheck = check
		let w = errWraps.get(check)
		if (!w) {
			initX()
			if (check.e) {
				w = check.e
				if (check._cl) engine.o(check)
			} else if ((check.m ?? check.d) !== undefined)
				w = (d, ctx) => check(d, ctx)
			else {
				const ops = engine.o(check)
				w = (d, ctx) => !!engine.ao(ops, d, ctx)
			}
			if (engine.p(check)) w._x = 1
			errWraps.set(check, w)
		}
		lastErrWrap = w
	}
	return unreadCallErrors(
		lastErrWrap!,
		data,
		pipedFromCtx,
		callOnFail,
		onFail,
		Ctx as never
	)
}

export const dApply = (
	check: DirectCheck,
	data: unknown,
	onFail?: ((errors: any) => unknown) | null,
	Ctx: new () => any = ArkErrors as never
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
	) => any = ArkErrors as never
): unknown => {
	const ctx = new Ctx(data, runtimeConfig)
	engine.d(check, data, ctx)
	const errors = ctx instanceof ArkErrors ? ctx : ctx._errors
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
	const checker: Checker = (data, ctx) =>
		ctx ? engine.d(check, data, ctx) : check(data)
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
	let ops: ObjPlan | undefined
	const checker: Checker & { _s?: () => boolean } = (data, ctx) =>
		plainObj ?
			!!engine.ao((ops ??= engine.o(check)), data, ctx)
		:	engine.d(check, data, ctx)
	checker._s = () => (
		initX(),
		plainObj && (ops ??= engine.o(check)),
		engine.p(check)
	)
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

export const dS: DirectCheck = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (typeof v === "string") return true
		if (!pr.length) return false
		return coldF[0](v, dS, m)
	},
	"domain",
	"a string",
	1,
	() => dS
)

export const dN: DirectCheck = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (Number.isFinite(v)) return true
		if (!pr.length) return false
		return coldF[0](v, dN, m)
	},
	"domain",
	"a number",
	2,
	() => dN
)

export const dB: DirectCheck = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (v === true || v === false) return true
		if (v === undefined || typeof v === "symbol")
			return pr.length > 0 && coldF[0](v, dB, m)
		return false
	},
	"discriminant",
	"boolean",
	3,
	() => dB
)

export const dO: DirectCheck = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (!dNO(v)) return true
		if (!pr.length) return false
		return coldF[0](v, dO, m)
	},
	"domain",
	"an object"
)

export const dA: DirectCheck = /* @__PURE__ */ (() => {
	const f = dLeaf(
		(v, m) => {
			if (Array.isArray(v)) return true
			if (!pr.length) return false
			return coldF[0](v, f, m)
		},
		"proto",
		"an array"
	)
	f.d = "an array"
	return f
})()

export const dDate: DirectCheck = /* @__PURE__ */ (() => {
	checkDate = isValidDate
	const f: DirectCheck = (v, m) => {
		if (v instanceof Date && isValidDate(v)) return true
		if (!pr.length) return false
		return coldF[0](v, f, m)
	}
	return dLeaf(f, "proto", "a Date", 4)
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
	return dLeaf(f, code, description, undefined, undefined, missDesc)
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
	// bounds compared as numbers, never undefined, so each compare stays a float compare
	const hi = max ?? Infinity
	const lo = min ?? 0
	// a RegExp read as a function, so a check with a test calls one; apart
	// from a check without one, which keeps feedback of its own, where one
	// shared by both called a megamorphic test of either kind
	const isFn = typeof test === "function"
	const t = isFn ? test : test && ((s: string) => test.test(s))
	const f: DirectCheck =
		hi === Infinity && !lo && test && !isFn ?
			(v, m) =>
				typeof v === "string" ?
					test.test(v)
				:	pr.length > 0 && coldF[0](v, f, m)
		: t ?
			(v, m) =>
				typeof v === "string" ?
					v.length <= hi && v.length >= lo && !!t(v)
				:	pr.length > 0 && coldF[0](v, f, m)
		:	(v, m) =>
				typeof v === "string" ?
					v.length <= hi && v.length >= lo
				:	pr.length > 0 && coldF[0](v, f, m)
	const bDesc = basisDesc === 1 ? desc! : (basisDesc ?? "a string")
	let hiD: string | undefined
	let loD: string | undefined
	f.e = (v, c, m) => {
		if (typeof v !== "string") return !c._e(v, "domain", bDesc, m)
		let ok = true
		if (t && !t(v)) ok = !c._e(v, isPred ? "predicate" : "pattern", desc, m)
		if (ok && v.length > hi)
			ok = !c._e(v, "maxLength", (hiD ??= lenMax(hi, "character")), m)
		if (ok && v.length < lo)
			ok = !c._e(v, "minLength", (loD ??= lenMin(lo, "character")), m)
		return ok
	}
	if (!t && basisDesc === undefined) {
		f._k = 5
		f._hi = hi
		f._lo = lo
	} else if (hi === Infinity && !lo && test)
		f._u = [isPred ? "predicate" : "pattern", desc!, bDesc]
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
		if (!pr.length) return false
		return coldF[0](v, f, m)
	}
	f.e = (v, c, m) =>
		typeof v !== "string" ?
			!c._e(v, "domain", bDesc, m)
		:	!rejects(test, v) || !c._e(v, "pattern", desc, m)
	f._u = ["pattern", desc, bDesc]
	return dPure(f, missDesc === 1 ? desc : (missDesc ?? "a string"))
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
		if (!pr.length) return false
		return coldF[0](v, f, m)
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
	const f: DirectCheck = (v, m) => {
		if (typeof v === "number") return !(int && v % 1) && v <= hi && v >= lo
		if (!pr.length) return false
		return coldF[0](v, f, m)
	}
	let hiD: string | undefined
	let loD: string | undefined
	f.e = (v, c, m) => {
		if (!Number.isFinite(v)) return !c._e(v, "domain", "a number", m)
		let ok = true
		if (int && v % 1) ok = !c._e(v, "divisor", "an integer", m)
		if (ok && v > hi)
			ok = !c._e(v, "max", (hiD ??= hi ? `at most ${hi}` : "non-positive"), m)
		if (ok && v < lo)
			ok = !c._e(v, "min", (loD ??= lo ? `at least ${lo}` : "non-negative"), m)
		return ok
	}
	if (!int) {
		f._k = 6
		f._hi = hi
		f._lo = lo
	}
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
			return !(
				(flags & 1 && v % 1) ||
				(exMax ? v >= hi : v > hi) ||
				(exMin ? v <= lo : v < lo)
			)
		}
		if (!pr.length) return false
		return coldF[0](v, f, m)
	}
	const maxD = most !== undefined ? numBound(most, exMax, 0) : ""
	const minD = least !== undefined ? numBound(least, exMin, 1) : ""
	f.e = (v, c, m) => {
		if (!Number.isFinite(v)) return !c._e(v, "domain", "a number", m)
		let ok = true
		if (flags & 1 && v % 1) ok = !c._e(v, "divisor", "an integer", m)
		if (ok && (exMax ? v >= hi : v > hi)) ok = !c._e(v, "max", maxD, m)
		if (ok && (exMin ? v <= lo : v < lo)) ok = !c._e(v, "min", minD, m)
		return ok
	}
	return dPure(f, missDesc)
}) satisfies Fn

export const dU = ((
	value: unknown,
	description = printValue(value)
): DirectCheck => {
	const f: DirectCheck = (v, m) => {
		if (v === value) return true
		if (!pr.length) return false
		return coldF[0](v, f, m)
	}
	return dLeaf(f, "unit", description)
}) satisfies Fn

export const dUs = ((
	values: readonly unknown[],
	code: ArkErrorCode = "discriminant",
	description = describeValues(values)
): DirectCheck => {
	const [a, b] = values
	const f: DirectCheck =
		values.length === 2 ?
			(v, m) => {
				if (v === a || v === b) return true
				if (!pr.length) return false
				return coldF[0](v, f, m)
			}
		:	(v, m) => {
				if (values.includes(v)) return true
				if (!pr.length) return false
				return coldF[0](v, f, m)
			}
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

export const dOpt = (d: any, k: string, fn: DirectCheck, m?: string): boolean =>
	pr.length > 0 && probeK(d, k, fn, 1, m) ? true : !(k in d) || fn(d[k])

export const dDef = (
	d: any,
	k: string,
	fn: DirectCheck,
	def: unknown,
	msg?: string,
	defsUndef?: 1
): boolean =>
	pr.length > 0 && probeK(d, k, fn, 5 | (defsUndef ? 2 : 0), def, msg) ?
		true
	:	!(k in d) || fn(d[k])

export const dDefF = (
	d: any,
	k: string,
	fn: DirectCheck,
	write: DirectDefaultWrite,
	msg?: string,
	defsUndef?: 1
): boolean =>
	pr.length > 0 && probeK(d, k, fn, 9 | (defsUndef ? 2 : 0), write, msg) ?
		true
	:	!(k in d) || fn(d[k])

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

const arrCheck = (
	d: any,
	c: DirectCheck,
	ctx: any,
	max?: number,
	min?: number,
	msg?: string,
	key: unknown = c
): boolean => {
	const e: [ArkErrorCode, string] | 0 =
		!Array.isArray(d) ? ["proto", "an array"]
		: d.length > max! ? ["maxLength", lenMax(max!, "item")]
		: d.length < min! ? ["minLength", lenMin(min!, "item")]
		: 0
	if (e) return !!ctx && !ctx._e(d, e[0], e[1], msg)
	const len = d.length
	if (!ctx) {
		for (let i = 0; i < len; i++) if (!c(d[i])) return dAt(d, i, c)
		return true
	}
	const raw = c._sub ?? c
	const pure = !(appliesValues && c.t?.a) && engine.p(raw)
	const hit = pure && d === failArr && key === failKey
	let i = hit ? failIdx : 0
	failArr = failKey = undefined
	const path = pathOf(ctx)
	const nt = !c.t
	const ktag = nt ? raw._k : 0
	const co = nt && !raw.e ? (raw._o ?? engine.g(raw)) : undefined
	const ce = nt && !co && raw.e
	if (pure && !hit && !ktag) {
		for (; i < len; i++) if (!c(d[i])) break
		if (i === len) return true
	}
	const firstFail = i
	for (; i < len; i++) {
		const v = d[i]
		if (ktag ? isK(ktag, v, raw) : pure && len > 2 && i !== firstFail && c(v))
			continue
		const prev = ctx._x
		if (prev === undefined) path.push(i)
		else ctx._x = prev + `[${i}]`
		const ok =
			ktag && ktag < 5 ? !ctx._e(v, primCodeOf(ktag), primDesc[ktag])
			: co ? !!engine.ao(co, v, ctx)
			: ce ? ce(v, ctx)
			: engine.d(c, v, ctx, undefined, 1)
		if (prev === undefined) path.pop()
		else ctx._x = prev
		if (!ok) return false
	}
	return true
}

const arrOpErr: InlineOpErr = (v, ctx, msg, miss, op) =>
	miss ?
		!ctx._e(v, "required", "an array", msg)
	:	arrCheck(v, op[3], ctx, op[4], op[5], msg)

const coldAr: readonly [
	(v: any, el: DirectCheck, max?: number, min?: number) => boolean
] = [(v, el, max, min) => pr.length > 0 && probe(v, arrOpErr, 96, el, max, min)]

// unbounded nested array loop: kept tiny so TurboFan inlines every array field
export const dAr = (v: any, el: DirectCheck): boolean => {
	if (!Array.isArray(v)) return coldAr[0](v, el)
	for (let i = 0, n = v.length; i < n; i++) if (!el(v[i])) return false
	return true
}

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

export const dOptA = (
	d: any,
	k: string,
	el: DirectCheck,
	max?: number,
	min?: number
): boolean =>
	pr.length > 0 && probeK(d, k, arrOpErr, 97, el, max, min) ?
		true
	:	!(k in d) || arrCheck(d[k], el, undefined, max, min)

// zero-wrapper array loop attachment (returns loop itself)
export const dArrL = ((loop: DirectCheck, el: DirectCheck): DirectCheck => {
	const c = un(el)
	loop._el = c
	loop.e = (d, ctx, msg) => arrCheck(d, c, ctx, undefined, undefined, msg, c)
	loop.d = "an array"
	if (c.p) loop.p = 1
	return loop
}) satisfies Fn

export const dArr = ((
	el: DirectCheck,
	max?: number,
	min?: number
): DirectCheck => {
	const c = un(el)
	const f: DirectCheck = (d, m) => {
		if (!Array.isArray(d)) {
			if (!pr.length) return false
			return coldF[0](d, f, m)
		}
		const len = d.length
		if (len > max! || len < min!) return false
		for (let i = 0; i < len; i++) if (!c(d[i])) return false
		return true
	}
	f._el = c
	f.e = (d, ctx, msg) => arrCheck(d, c, ctx, max, min, msg)
	f.d = "an array"
	if (c.p) f.p = 1
	return f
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
): DirectCheck => attachArrFail(dArr(el, max, min), el, deletes)) satisfies Fn

export const dElsF = ((el: DirectCheck, deletes?: 1): DirectCheck =>
	attachArrFail(dEls(el), el, deletes)) satisfies Fn

export const dRec = ((val: DirectCheck): DirectCheck => {
	const c = un(val)
	const f: DirectCheck = (d, ctx, msg) => {
		const err = isCtx(ctx)
		if (dNO(d)) {
			return err ?
					!ctx._e(d, "domain", "an object", msg)
				:	pr.length > 0 && coldF[0](d, f, ctx)
		}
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
		if (dNO(d)) return dFail(d, f, c, "domain", msg)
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
	const bm = op[6] ?? msg
	if (b.t) {
		if (!b(v)) return engine.d(b, v, ctx, bm)
	} else {
		const n = errCount(ctx)
		if (!engine.d(b, v, ctx, bm)) return false
		if (errCount(ctx) > n) return true
	}
	return (
		!!op[4](v) ||
		!ctx._e(v, "predicate", "valid according to an anonymous predicate", op[5])
	)
}

export const dNa = (
	v: unknown,
	base: DirectCheck,
	passes: (data: any) => unknown,
	message: string,
	baseMsg?: string
): boolean =>
	isTok(v) ?
		probe(v, naMsgOp, 64, base, passes, message, baseMsg)
	:	base(v) && !!passes(v)

export const dOptNa = (
	d: any,
	k: string,
	base: DirectCheck,
	passes: (data: any) => unknown,
	message: string,
	baseMsg?: string
): boolean =>
	pr.length > 0 && probeK(d, k, naMsgOp, 65, base, passes, message, baseMsg) ?
		true
	:	!(k in d) || (base(d[k]) && !!passes(d[k]))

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
	baseMsg?: string
): boolean => {
	const before = errCount(ctx)
	if (base.t) {
		if (!base(v)) return engine.d(base, v, ctx, baseMsg ?? msg)
		return runPureNarrow(v, ctx, fn, msg, desc)
	}
	if (!engine.d(base, v, ctx, baseMsg ?? msg)) return false
	return errCount(ctx) > before || runPureNarrow(v, ctx, fn, msg, desc)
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
	baseMsg?: string
): boolean =>
	isTok(v) ? probe(v, naOpErr, 64, base, fn, desc, baseMsg) : base(v) && !!fn(v)

export const dOptNaP = (
	d: any,
	k: string,
	base: DirectCheck,
	fn: (data: any) => unknown,
	desc?: string,
	baseMsg?: string
): boolean =>
	pr.length > 0 && probeK(d, k, naOpErr, 65, base, fn, desc, baseMsg) ?
		true
	:	!(k in d) || (base(d[k]) && !!fn(d[k]))

export const dNaBy = (
	v: unknown,
	base: DirectCheck,
	readFn: () => (data: any) => unknown,
	desc?: string,
	baseMsg?: string
): boolean =>
	isTok(v) ?
		probe(v, naOpErr, 320, base, readFn, desc, baseMsg)
	:	base(v) && !!readFn()(v)

export const dOptNaBy = (
	d: any,
	k: string,
	base: DirectCheck,
	readFn: () => (data: any) => unknown,
	desc?: string,
	baseMsg?: string
): boolean =>
	pr.length > 0 && probeK(d, k, naOpErr, 321, base, readFn, desc, baseMsg) ?
		true
	:	!(k in d) || (base(d[k]) && !!readFn()(d[k]))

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
	const before = errCount(ctx)
	if (base.t) {
		if (!base(v)) return engine.d(base, v, ctx, op[5] ?? msg)
		return runRejectingNarrow(v, ctx, op[4], op[6], msg)
	}
	if (!engine.d(base, v, ctx, op[5] ?? msg)) return false
	return errCount(ctx) > before || runRejectingNarrow(v, ctx, op[4], op[6], msg)
}

export const dNaRej = (
	v: unknown,
	base: DirectCheck,
	readFn: () => (data: any, ctx: any) => unknown,
	baseMsg?: string,
	desc?: string
): boolean =>
	isTok(v) ?
		probe(v, naRejOpErr, 64, base, readFn, baseMsg, desc)
	:	base(v) && !!readFn()(v, { reject: () => false })

export const dOptNaRej = (
	d: any,
	k: string,
	base: DirectCheck,
	readFn: () => (data: any, ctx: any) => unknown,
	baseMsg?: string,
	desc?: string
): boolean =>
	pr.length > 0 && probeK(d, k, naRejOpErr, 65, base, readFn, baseMsg, desc) ?
		true
	:	!(k in d) || (base(d[k]) && !!readFn()(d[k], { reject: () => false }))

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
		if (!pr.length) return false
		return coldF[0](v, f, m)
	}
	f.e = (v, c, m) =>
		v === null ? true
		: (
			isObj ? dNO(v) : typeof v !== d
		) ?
			!c._e(v, "discriminant", f.d!, m)
		:	ch === 1 || engine.d(ch, v, c, m, 2)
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
	keys: string[] = Object.keys(cases)
): ((v: unknown) => DirectCheck | 1 | undefined) => {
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
	const [k0 = none, k1 = none, k2 = none, k3 = none]: unknown[] = keys
	const [b0, b1, b2, b3]: any[] = keys.map(k =>
		cases[k] === 1 ? dTrue : cases[k]
	)
	const hasMore = keys.length > 4
	const f: DirectCheck =
		discriminatesBooleans && areBooleans ?
			(d, m) => {
				let v
				return (
						d !== null &&
							d !== undefined &&
							((v = d[key]), d instanceof Object || Object(d) === d)
					) ?
						!!(v = pick(v)) && (v === 1 || v(d))
					:	pr.length > 0 && coldF[0](d, f, m)
			}
		:	(d, m) => {
				let v
				return (
					(
						d !== null &&
							d !== undefined &&
							((v = d[key]), d instanceof Object || Object(d) === d)
					) ?
						v === k0 ? b0(d)
						: v === k1 ? b1(d)
						: v === k2 ? b2(d)
						: v === k3 ? b3(d)
						: hasMore && !!(v = caseOf(v)) && (v === 1 || v(d))
					:	pr.length > 0 && coldF[0](d, f, m)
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
	if (transformsBranches) {
		const vs = Object.values(cases)
		if (vs.some(b => (b as any).t)) {
			f.t =
				failsInBranches && fails ?
					fails(data => pick(data[key])!, vs)
				:	data => (pick(data[key]) as DirectCheck).t?.(data) ?? data
		}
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
			(v, m) =>
				!pr.length ? a(v) || b(v)
				: isTok(v) ? probe(v, f, 0, m)
				: a(v) || b(v)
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
			const issues = new (stopsAtFirst ? ArkErrors : FirstIssues)()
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
					morphed instanceof ArkErrors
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
