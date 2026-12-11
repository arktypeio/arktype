/* eslint-disable */
// @ts-nocheck
// written by __tests__/writeSettings.ts from __tests__/settingsSchema.ts
// ark/util/domain.ts
var hasDomain = (data, kind) => domainOf(data) === kind
var domainOf = data => {
	const builtinType = typeof data
	return (
		builtinType === "object" ?
			data === null ?
				"null"
			:	"object"
		: builtinType === "function" ? "object"
		: builtinType
	)
}

// ark/util/records.ts
var hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
var defineProperty = /* @__PURE__ */ (() => Object.defineProperty)()
var defineValue = (o, k, value) =>
	defineProperty(o, k, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	})

// ark/schema/shared/issueFeatures.ts
var reportsIndices = true
var bracketsKeys = true
var writesText = true
var callsSiteText = true
var listsUnions = true
var traversesUnions = true
var appliesValues = true
var transformsBranches = true
var failsInBranches = true
var labelsValues = true
var readsContext = true
var readsIssues = true
var readsSummary = true
var readsErrors = true
var namesTraversalError = true
var mayDefineTraversalError = true
var findsOnRead = false
var stopsAtFirst = false

// ark/schema/shared/issues.ts
var copyPath = p =>
	p.length === 0 ? []
	: p.length === 1 ? [p[0]]
	: p.slice()
var addIssue = (list, path, data, code, expected, message, text, stop) => {
	const issue = { code, path, data, expected, message }
	list.push(issue)
	if (callsSiteText) text?.(issue)
	return stopsAtFirst || (stop ? true : void 0)
}
var segOf = (k, dot) =>
	!reportsIndices && !bracketsKeys ?
		dot ? "." + k
		:	k
	: typeof k === "string" ?
		bracketsKeys && !identifierMatcher.test(k) ? `[${JSON.stringify(k)}]`
		: dot ? "." + k
		: k
	: reportsIndices && typeof k === "number" ? `[${k}]`
	: `[${String(k)}]`
var summaryOf = issues => {
	let out = ""
	for (let idx = 0; idx < issues.length; idx++) {
		if (idx) out += "\n"
		const issue = issues[idx]
		if ((listsUnions && issue._l !== void 0) || issue.message !== void 0) {
			out += issueLineOf(issue)
			continue
		}
		const p = issue.path
		if (p.length) {
			out += segOf(p[0], false)
			for (let i = 1; i < p.length; i++) out += segOf(p[i], true)
			out += " " + messageOf(issue)
		} else out += messageOf(issue)
	}
	return out
}
var stopKey = Symbol.for("ark.s")
var ReadIssues = class {
	// assigned, as a target lowering class fields defines each with a helper
	constructor() {
		this._ = []
		this._p = []
		this[stopKey] = 0
	}
	get failFast() {
		return this[stopKey] ? true : void 0
	}
	/**
	 * The number of issues.
	 */
	get count() {
		return this._.length
	}
	/**
	 * Each issue, its message written when they are first read.
	 */
	get issues() {
		return readsIssues ? serializableIssues(this._) : this._
	}
	/**
	 * @internal fails data at the path it's at. Every bundle holds this, so it
	 * takes neither a key nor a site: a validator whose code fails nothing at
	 * a key would hold what enters one for nothing, which failsKey does
	 * through _k, and a site is a function building it in every bundle
	 */
	_e(data, code, expected, message, text) {
		return addIssue(
			this._,
			copyPath(this._p),
			data,
			code,
			expected,
			message,
			text,
			this[stopKey]
		)
	}
	/** @internal */
	_k(apply, data, key, expected, message, text) {
		this._p.push(key)
		const value = data[key]
		const stops2 =
			value === void 0 && arguments.length > 3 && !(key in data) ?
				this._e(data, "required", expected, message, text)
			:	!apply(value, this)
		this._p.pop()
		return stops2
	}
}
var UnreadIssues = class {
	constructor(data, config, apply) {
		this._p = []
		this._a = apply
		this._d = data
		this._f = void 0
		this[stopKey] = 0
	}
	/** @internal each issue in the order it was added, found when first read */
	get _() {
		if (!this._f) {
			this._f = []
			if (this._a && (this._a(this._d, this), !this._f.length))
				this._e(this._d, "predicate", "valid", "is invalid")
		}
		return this._f
	}
	get failFast() {
		return this[stopKey] ? true : void 0
	}
	get count() {
		return this._.length
	}
	get issues() {
		return readsIssues ? serializableIssues(this._) : this._
	}
	_e(data, code, expected, message, text) {
		return addIssue(
			this._f ?? (this._f = []),
			copyPath(this._p),
			data,
			code,
			expected,
			message,
			text,
			this[stopKey]
		)
	}
	_k(apply, data, key, expected, message, text) {
		this._p.push(key)
		const value = data[key]
		const stops2 =
			value === void 0 && arguments.length > 3 && !(key in data) ?
				this._e(data, "required", expected, message, text)
			:	!apply(value, this)
		this._p.pop()
		return stops2
	}
}
var Issues =
	readsErrors ?
		findsOnRead ?
			// named apart, as one bundle may hold both and a name is one class's
			class UnreadArkIssues {
				constructor(data, config, apply) {
					this._p = []
					this._a = apply
					this._d = data
					this._f = void 0
					this[stopKey] = 0
				}
				get _() {
					if (!this._f) {
						this._f = []
						if (this._a && (this._a(this._d, this), !this._f.length))
							this._e(this._d, "predicate", "valid", "is invalid")
					}
					return this._f
				}
				get failFast() {
					return this[stopKey] ? true : void 0
				}
				get count() {
					return this._.length
				}
				get issues() {
					return serializableIssues(this._)
				}
				_e(data, code, expected, message, text) {
					return addIssue(
						this._f ?? (this._f = []),
						copyPath(this._p),
						data,
						code,
						expected,
						message,
						text,
						this[stopKey]
					)
				}
				_k(apply, data, key, expected, message, text) {
					this._p.push(key)
					const value = data[key]
					const stops2 =
						value === void 0 && arguments.length > 3 && !(key in data) ?
							this._e(data, "required", expected, message, text)
						:	!apply(value, this)
					this._p.pop()
					return stops2
				}
				get summary() {
					return summaryOf(this._)
				}
				summaryIn(locale) {
					if (locale !== void 0) {
						throw Error(
							typeof locale !== "object" || !locale || Array.isArray(locale) ?
								"Expected a Locale object"
							:	'import "arktype/i18n" to write errors in locales other than en'
						)
					}
					return this.summary
				}
				throw() {
					if (namesTraversalError) throw new ThrownIssues(this)
					if (mayDefineTraversalError && definedThrown)
						throw new definedThrown(this)
					const thrown = Error(this.summary)
					thrown.name = "TraversalError"
					throw defineProperty(thrown, "arkErrors", { value: this })
				}
				toJSON() {
					return this.issues.map(jsonIssueOf)
				}
				[Symbol.iterator]() {
					return this.issues[Symbol.iterator]()
				}
				toString() {
					return this.summary
				}
			}
		:	class ArkIssues {
				constructor() {
					this._ = []
					this._p = []
					this[stopKey] = 0
				}
				get failFast() {
					return this[stopKey] ? true : void 0
				}
				get count() {
					return this._.length
				}
				get issues() {
					return serializableIssues(this._)
				}
				_e(data, code, expected, message, text) {
					return addIssue(
						this._,
						copyPath(this._p),
						data,
						code,
						expected,
						message,
						text,
						this[stopKey]
					)
				}
				_k(apply, data, key, expected, message, text) {
					this._p.push(key)
					const value = data[key]
					const stops2 =
						value === void 0 && arguments.length > 3 && !(key in data) ?
							this._e(data, "required", expected, message, text)
						:	!apply(value, this)
					this._p.pop()
					return stops2
				}
				get summary() {
					return summaryOf(this._)
				}
				summaryIn(locale) {
					if (locale !== void 0) {
						throw Error(
							typeof locale !== "object" || !locale || Array.isArray(locale) ?
								"Expected a Locale object"
							:	'import "arktype/i18n" to write errors in locales other than en'
						)
					}
					return this.summary
				}
				// constructed by TraversalError wherever its bundle keeps the
				// class: otherwise an Error with the same name, message and
				// errors, and no class in its bundle. Its name is assigned and
				// its errors defined as the class's are, in statements, which
				// gzip to less than one expression building it and which a build
				// writing the flag as a literal folds as well
				throw() {
					if (namesTraversalError) throw new ThrownIssues(this)
					if (mayDefineTraversalError && definedThrown)
						throw new definedThrown(this)
					const thrown = Error(this.summary)
					thrown.name = "TraversalError"
					throw defineProperty(thrown, "arkErrors", { value: this })
				}
				toJSON() {
					return this.issues.map(jsonIssueOf)
				}
				[Symbol.iterator]() {
					return this.issues[Symbol.iterator]()
				}
				toString() {
					return this.summary
				}
			}
	: readsSummary ?
		class extends (findsOnRead ? UnreadIssues : ReadIssues) {
			get summary() {
				return summaryOf(this._)
			}
		}
	: findsOnRead ? UnreadIssues
	: ReadIssues
var jsonIssueOf = issue => ({
	code: issue.code,
	path:
		bracketsKeys ?
			issue.path.map(k => (typeof k === "symbol" ? String(k) : k))
		:	issue.path,
	...(issue.expected !== void 0 && { expected: issue.expected }),
	message: issue.message ?? messageOf(issue),
	...((listsUnions || traversesUnions) && issue.errors?.length ?
		{ errors: issue.errors.map(jsonIssueOf) }
	:	{})
})
var issuesToJson = {
	value() {
		return this.map(jsonIssueOf)
	},
	writable: true,
	configurable: true
}
var serializableIssues = issues => {
	for (const issue of issues) issue.message ??= messageOf(issue)
	return issues.toJSON ? issues : defineProperty(issues, "toJSON", issuesToJson)
}
var pathOf = issue => {
	const p = issue.path
	if (!p.length) return ""
	let path = segOf(p[0], false)
	for (let i = 1; i < p.length; i++) path += segOf(p[i], true)
	return path
}
var identifierMatcher = /^[$_a-z][\w$]*$/i
var isLabeledIssue = (issue, message, defaultMessage) => {
	if (issue._n !== void 0) return true
	const meta = issue.code === "required" ? issue.valueMeta : issue.meta
	if (
		typeof meta?.label === "string" &&
		meta.message === void 0 &&
		message.startsWith(meta.label + " ")
	)
		return true
	return (
		!("data" in issue) &&
		(issue.expected !== void 0 || issue.code === "required") &&
		message.length > defaultMessage.length + 1 &&
		(message.endsWith(" " + defaultMessage) ||
			message.includes(" " + defaultMessage + " "))
	)
}
var issueLineOf = issue => {
	if (listsUnions && issue._l !== void 0) return issue._l
	const path =
		reportsIndices || bracketsKeys ? pathOf(issue) : issue.path.join(".")
	const msg = issue.message
	if ((writesText || labelsValues) && msg !== void 0) {
		const defaultMessage = messageOf(issue)
		if (labelsValues && isLabeledIssue(issue, msg, defaultMessage))
			return labeledPathOf(issue) + msg
		if (
			writesText &&
			path &&
			!(msg === "is invalid" && issue.expected === "valid") &&
			!msg.startsWith(defaultMessage)
		)
			return path + ": " + msg
	}
	const message = msg ?? messageOf(issue)
	return path ? path + " " + message : message
}
var messageOf = issue =>
	issue.expected !== void 0 ?
		issue.code === "required" ?
			`must be ${issue.expected} (was missing)`
		:	`must be ${issue.expected}`
	: issue.code === "required" ? "is missing"
	: "is invalid"
var definedThrown
var ThrownIssues = /* @__PURE__ */ (() =>
	(definedThrown = class TraversalError extends Error {
		constructor(errors) {
			super(errors.summary)
			this.name = "TraversalError"
			defineProperty(this, "arkErrors", { value: errors })
		}
	}))()
var labeledPathOf = issue => {
	const { path } = issue
	const prefix = pathOf(
		typeof path[path.length - 1] === "string" ?
			{ path: path.slice(0, -1) }
		:	issue
	)
	return prefix && prefix + ": "
}

// ark/schema/shared/transform.ts
var setOwnValue = (out, k, value) => {
	"use strict"
	if (k in out && !hasOwn(out, k)) defineValue(out, k, value)
	else out[k] = value
}

// ark/schema/shared/traversal.ts
var callContext
var inContext = (context, run) => {
	const outer = callContext
	callContext = context
	try {
		return run()
	} finally {
		callContext = outer
	}
}
var withContextOf = (t, context) => {
	const standard = t["~standard"]
	const bound = Object.assign(data => inContext(context, () => t(data)), {
		assert: data => inContext(context, () => t.assert(data)),
		allows: data => inContext(context, () => t.allows(data))
	})
	if (standard) {
		Object.defineProperty(bound, "~standard", {
			value: Object.defineProperties(
				{},
				{
					...Object.getOwnPropertyDescriptors(standard),
					validate: {
						value: (value, options) =>
							inContext(context, () => standard.validate(value, options)),
						enumerable: true
					}
				}
			),
			enumerable: true
		})
	}
	return bound
}

// ark/schema/structure/shared.ts
var arrayPathKeyOf = k =>
	typeof k === "string" && `${k >>> 0}` === k && +k < 4294967295 ? +k : k

// ark/type/checkers.ts
var printValue = value =>
	typeof value === "string" ? JSON.stringify(value) : `${value}`
var listed = printed => {
	const last = printed.pop()
	return printed.length ? `${printed.join(", ")} or ${last}` : last
}
var describeValues = values => listed(values.map(printValue))

// ark/type/direct.ts
var pr = []
var probing = false
var dNO = v =>
	!(v instanceof Object) &&
	(v === null || (typeof v !== "object" && typeof v !== "function"))
var isCtx = c => !!c?._e
var isTok = v => probing && pr[0][2].has(v)
var un = f => f._ ?? f.allows ?? f
var errCount = ctx => ctx.errN ?? ctx._.length
var pathOf2 = ctx => ctx._p ?? ctx.path
var isStop = ctx => !!(stopsAtFirst || ctx.failFast)
var probe = (v, target, flags = 0, ...extra) => {
	const s = pr[0]
	const k = s[2].get(v)
	return k !== void 0 && !!s[1].push([k, target, flags, ...extra])
}
var probeK = (d, k, target, flags, ...extra) =>
	d === pr[0][0] && !!pr[0][1].push([k, target, flags, ...extra])
var dF = (v, fn, msg) => probing && pr[0][3](v, fn, 0, msg)
var dFail = (v, fn, c, code, msg, desc = fn.m ?? fn.d) =>
	isCtx(c) ? !c._e(v, code, desc, msg) : probing && probe(v, fn, 0, c)
var coldF = [dF]
var dCF = coldF
var dPure = (f, m, d) => ((f.m = m), (f.p = 1), d && (f.d = d), f)
var primById = {}
var isK = (k, v) =>
	k === 1 ? typeof v === "string"
	: k === 2 ? Number.isFinite(v)
	: typeof v === "boolean"
var dLeaf = (f, code, desc, k, idFn, m = desc) => {
	f.e = (v, c, msg) => (k ? isK(k, v) : f(v)) || !c._e(v, code, desc, msg)
	if (k) {
		f._k = k
		const id = idFn && /[\w$]+$/.exec("" + idFn)?.[0]
		if (id) primById[id] = f
	}
	return dPure(f, m)
}
var lenMax = (n, u) => `at most ${n} ${u}${n === 1 ? "" : "s"}`
var lenMin = (n, u) => (n === 1 ? "non-empty" : `at least ${n} ${u}s`)
var primJson = ["null", '""', "0", "true"]
var engine = /* @__PURE__ */ (() => {
	const plans = /* @__PURE__ */ new WeakMap()
	const isPure = fn => !!(fn.p || plans.get(fn)?.p)
	const o = fn => {
		let out = fn._o ?? plans.get(fn)
		if (out) return out
		const src = "" + fn
		const p = /^(?:function[^(]*\(|[\s(]*)([\w$]+)/.exec(src)?.[1]
		const pe = p === "$" ? "\\$" : p
		const pairs = []
		const map = /* @__PURE__ */ new Map()
		const slots = {}
		out = []
		if (pe) {
			for (const m of src.matchAll(
				new RegExp(
					`(?:([\\w$.]+)\\(\\s*)?(?<![\\w$.])${pe}\\.([\\w$]+)(\\s*\\))?|,\\s*["']([\\w$]+)["']\\s*,`,
					"g"
				)
			)) {
				const k = m[2] ?? m[4]
				if (hasOwn(slots, k)) continue
				const prim =
					m[1] && m[3] ?
						(primById[m[1]] ?? primById[m[1].replace(/^(?:_|runtime\.)/, "")])
					:	void 0
				slots[k] = out.length
				if (prim) {
					pairs.push(`${JSON.stringify(k)}:${primJson[prim._k]}`)
					out.push([k, prim, 128])
				} else {
					out.push(0)
					if (m[2]) {
						pairs.push(`${JSON.stringify(k)}:null`)
						map.set(Symbol(), k)
					}
				}
			}
		}
		if (!pe || map.size || !out.length || /[,[]/.test(src.split(/[:;]/)[1])) {
			const box = pairs.length ? JSON.parse(`{${pairs}}`) : {}
			for (const [sym, k] of map) setOwnValue(box, k, sym)
			const found = []
			pr.unshift([box, found, map, probe])
			probing = true
			try {
				fn(box)
			} finally {
				pr.shift()
				probing = pr.length > 0
			}
			for (const op of found) {
				if (hasOwn(slots, op[0])) out[slots[op[0]]] = op
				else out.push(op)
			}
		}
		out = out.filter(Boolean)
		if (pe) {
			for (const m of src.matchAll(
				new RegExp(`!\\(\\s*["']([\\w$]+)["']\\s*in\\s+${pe}\\s*\\)`, "g")
			)) {
				for (const op of out) if (op[0] === m[1] && !(op[2] & 65)) op[2] |= 1
			}
		}
		let pure = 1
		for (const op of out) {
			const t = op[1]
			if (op[2] & 8) pure = 0
			if (op[2] & 64) {
				if (!(op[2] & 48 && isPure(op[3]))) pure = 0
			} else if (!isPure(t)) pure = 0
			else if (!(appliesValues && t.t?.a) && !t._el) op[2] |= 128
		}
		if (Object.isExtensible(fn)) {
			fn._o = out
			if (pure) fn.p = 1
		} else {
			plans.set(fn, out)
			if (pure) out.p = 1
		}
		return out
	}
	const d = (fn, data, ctx, msg, br) => {
		if (br && fn.t) {
			if (appliesValues && fn.t.a) {
				if (fn(data)) {
					const n = errCount(ctx)
					return !(fn.t.a(ctx, data) && isStop(ctx) && errCount(ctx) > n)
				}
			} else if (
				br === 1 &&
				(appliesValues && fn.a ? !ctx.chkOnly && fn.a(data, ctx) : fn(data))
			)
				return true
		}
		return (
			fn.e ? fn.e(data, ctx, msg)
			: (fn.m ?? fn.d) !== void 0 ? fn(data, ctx, msg)
			: a(fn, data, ctx, msg)
		)
	}
	const ao = (ops, data, ctx, msg) => {
		if (dNO(data)) return !ctx._e(data, "domain", "an object", msg)
		const path = pathOf2(ctx)
		for (let i = 0; i < ops.length; i++) {
			const op = ops[i]
			const k = op[0]
			const t = op[1]
			const f = op[2]
			const v = data[k]
			const miss = v === void 0 && !(k in data)
			const ktag = !miss && f & 128 ? t._k : 0
			if (miss) {
				if (f & 1) continue
			} else if (
				ktag ? isK(ktag, v)
				: f & 128 ? t(v)
				: !(f & 64) && isPure(t) && !(appliesValues && t.t?.a) && t(v)
			)
				continue
			path.push(k)
			const m = f & 12 ? op[4] : op[3]
			const ok =
				f & 64 ? t(miss ? data : v, ctx, void 0, miss, op)
				: miss ?
					!ctx._e(data, "required", t.m ?? t.d ?? "an object", op[3] ?? t.s)
				: t.e && !t.t ? t.e(v, ctx, m)
				: d(t, v, ctx, m, 1)
			path.pop()
			if (!ok) return false
		}
		return true
	}
	const a = (fn, data, ctx, msg) => ao(o(fn), data, ctx, msg)
	return { o, a, ao, d, p: isPure }
})()
var dClosed = (fn, desc = 1) => {
	const removed = desc === 1 ? "removed" : desc
	let ops
	fn.e = (data, ctx, msg) => {
		const list = (ops ??= engine.o(fn))
		if (!engine.ao(list, data, ctx, msg)) return false
		const path = pathOf2(ctx)
		for (const k in data) {
			if (!hasOwn(data, k) || list.some(op => op[0] === k)) continue
			path.push(k)
			const stop = ctx._e(data[k], "undeclared", removed)
			path.pop()
			if (stop) return false
		}
		return true
	}
	return fn
}
var dErrors = (check, data, onFail, Ctx = Issues) => {
	const errors = new Ctx()
	engine.d(check, data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return onFail ? onFail(errors) : errors
}
var dS = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (typeof v === "string") return true
		if (!probing) return false
		return coldF[0](v, dS, m)
	},
	"domain",
	"a string",
	1,
	() => dS
)
var dB = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (typeof v === "boolean") return true
		if (!probing) return false
		return coldF[0](v, dB, m)
	},
	"discriminant",
	"boolean",
	3,
	() => dB
)
var dCheck = (code, description, test, missDesc) => {
	const f = (v, m) => (isTok(v) ? probe(v, f, 0, m) : !!test(v))
	return dLeaf(f, code, description, void 0, void 0, missDesc)
}
var dGt = (r, d = r === 0 ? "positive" : `more than ${r}`) =>
	dCheck("min", d, v => v > r)
var dMinL = (r, d = r === 1 ? "non-empty" : `at least ${r} characters`) =>
	dCheck("minLength", d, v => v.length >= r)
var dDiv = (r, d = r === 2 ? "even" : `a multiple of ${r}`) =>
	dCheck("divisor", d, v => v % r === 0)
var dStr = (max, min, test, description, basisDesc, missDesc, isPred) => {
	const desc = description ?? (test && `matched by ${test.source}`)
	const bDesc = basisDesc === 1 ? desc : (basisDesc ?? "a string")
	const hi = max ?? Infinity
	const lo = min ?? 0
	const t = typeof test === "function" ? test : test && (s => test.test(s))
	const f =
		t ?
			(v, m) => {
				if (typeof v === "string")
					return v.length <= hi && v.length >= lo && !!t(v)
				if (!probing) return false
				return coldF[0](v, f, m)
			}
		:	(v, m) => {
				if (typeof v === "string") return v.length <= hi && v.length >= lo
				if (!probing) return false
				return coldF[0](v, f, m)
			}
	f.e = (v, c, m) => {
		if (typeof v !== "string") return !c._e(v, "domain", bDesc, m)
		let ok = true
		if (t && !t(v)) ok = !c._e(v, isPred ? "predicate" : "pattern", desc, m)
		if (ok && v.length > hi)
			ok = !c._e(v, "maxLength", lenMax(max, "character"), m)
		if (ok && v.length < lo)
			ok = !c._e(v, "minLength", lenMin(min, "character"), m)
		return ok
	}
	return dPure(f, missDesc === 1 ? desc : (missDesc ?? "a string"))
}
var dSR = dStr
var dU = (value, description = printValue(value)) => {
	const f = (v, m) => {
		if (v === value) return true
		if (!probing) return false
		return coldF[0](v, f, m)
	}
	return dLeaf(f, "unit", description)
}
var dUs = (
	values,
	code = "discriminant",
	description = describeValues(values)
) => {
	const [a, b] = values
	const f =
		values.length === 2 ?
			(v, m) => {
				if (v === a || v === b) return true
				if (!probing) return false
				return coldF[0](v, f, m)
			}
		:	(v, m) => {
				if (values.includes(v)) return true
				if (!probing) return false
				return coldF[0](v, f, m)
			}
	return dLeaf(f, code, description)
}
var dOpt = (d, k, fn, m) =>
	probing && probeK(d, k, fn, 1, m) ? true : !(k in d) || fn(d[k])
var failArr
var failKey
var failIdx = 0
var dAt = (d, i, key) => {
	failArr = d
	failKey = key
	failIdx = i
	return false
}
var arrCheck = (d, c, ctx, max, min, msg, key = c) => {
	const e =
		!Array.isArray(d) ? ["proto", "an array"]
		: d.length > max ? ["maxLength", lenMax(max, "item")]
		: d.length < min ? ["minLength", lenMin(min, "item")]
		: 0
	if (e) return !!ctx && !ctx._e(d, e[0], e[1], msg)
	const len = d.length
	if (!ctx) {
		for (let i2 = 0; i2 < len; i2++) if (!c(d[i2])) return dAt(d, i2, c)
		return true
	}
	const pure = !(appliesValues && c.t?.a) && engine.p(c)
	const hit = pure && d === failArr && key === failKey
	let i = hit ? failIdx : 0
	const start = i
	failArr = failKey = void 0
	const path = pathOf2(ctx)
	const ktag = !c.t ? c._k : 0
	for (; i < len; i++) {
		const v = d[i]
		if (ktag ? isK(ktag, v) : pure && !(hit && i === start) && c(v)) continue
		path.push(i)
		const ok = c.e && !c.t ? c.e(v, ctx) : engine.d(c, v, ctx, void 0, 1)
		path.pop()
		if (!ok) return false
	}
	return true
}
var arrOpErr = (v, ctx, msg, miss, op) =>
	miss ?
		!ctx._e(v, "required", "an array", msg)
	:	arrCheck(v, op[3], ctx, op[4], op[5], msg)
var dOptA = (d, k, el, max, min) =>
	probing && probeK(d, k, arrOpErr, 97, el, max, min) ? true : (
		!(k in d) || arrCheck(d[k], el, void 0, max, min)
	)
var dRec = val => {
	const c = un(val)
	const f = (d, ctx, msg) => {
		if (dNO(d)) return dFail(d, f, ctx, "domain", msg)
		const err = isCtx(ctx)
		const isArr = err && Array.isArray(d)
		for (const k of Object.keys(d)) {
			if (
				err ?
					ctx._k(
						v => engine.d(c, v, ctx, void 0, 1),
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
}
var dInt = (basis, refinements, within, predicates, missDesc) => {
	const run = (list, v, c, msg) => {
		const n = errCount(c)
		for (const ch of list) if (!engine.d(ch, v, c, msg)) return -1
		return errCount(c) - n
	}
	const f = (v, c, msg) => {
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
		let r
		if (basis && (r = run([basis], v, c, msg))) return r > 0
		if (refinements.length && (r = run(refinements, v, c, msg))) return r > 0
		if (within) {
			if (predicates?.length && within.t) {
				if (!within(v)) return engine.d(within, v, c, msg)
			} else if ((r = run([within], v, c, msg))) return r > 0
		}
		if (predicates) {
			for (const p of predicates) if ((r = run([p], v, c, msg))) return r > 0
		}
		return true
	}
	if (within && within.t) f.t = within.t
	if (basis && basis.d) f.d = basis.d
	f.m = missDesc ?? (basis ? (basis.m ?? basis.d ?? "an object") : "present")
	return f
}
var dDescribeDomains = cases => {
	const parts = Object.keys(cases).map(domain => {
		const branch = cases[domain]
		return (
			branch !== 1 && branch.d !== void 0 ? branch.d
			: domain === "undefined" || domain === "null" ? domain
			: `${domain === "object" ? "an" : "a"} ${domain}`
		)
	})
	return parts.length > 1 ?
			`${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`
		:	(parts[0] ?? "")
}
var unwrapCases = cases => {
	for (const k in cases) cases[k] = un(cases[k])
}
var dDom = (cases, description, fails) => {
	unwrapCases(cases)
	const desc = description ?? dDescribeDomains(cases)
	const caseOf = data =>
		cases[
			data === null ? "null"
			: typeof data === "function" ? "object"
			: typeof data
		]
	const f = (v, c, msg) => {
		if (!isCtx(c)) {
			if (isTok(v)) return probe(v, f, 0, c)
			const branch2 = caseOf(v)
			return branch2 ? branch2 === 1 || branch2(v) : false
		}
		const branch = caseOf(v)
		return !branch ?
				!c._e(v, "discriminant", desc, msg)
			:	branch === 1 || engine.d(branch, v, c, msg, 2)
	}
	if (transformsBranches) {
		const vals = Object.values(cases)
		if (vals.some(b => b.t)) {
			f.t =
				failsInBranches && fails ?
					fails(caseOf, vals)
				:	data => caseOf(data).t?.(data) ?? data
		}
	}
	f.d = desc
	return f
}

// ark/type/runtime.ts
var freeze = /* @__PURE__ */ (() => Object.freeze)()
var withContextOf2 = (validator, context) =>
	readsContext ? withContextOf(validator, context) : validator
var stopKey2 = Symbol.for("ark.s")
var checkedDefaultOf = ([id, holes]) => {
	let table = checkedDefaults.next(id)
	for (const hole of holes) table = table.next(hole)
	return table
}
var holesByValue = /* @__PURE__ */ new WeakMap()
var holdHoles = (value, id, holes = []) => {
	holesByValue.set(value, [id, freeze(holes)])
	return value
}
var InternTable = class _InternTable {
	value = void 0
	tablesByObject = /* @__PURE__ */ new WeakMap()
	// a symbol is a WeakMap key only in engines since ES2023
	tablesByValue = /* @__PURE__ */ new Map()
	next(hole) {
		const tables =
			hasDomain(hole, "object") ? this.tablesByObject : this.tablesByValue
		let next = tables.get(hole)
		if (!next) tables.set(hole, (next = new _InternTable()))
		return next
	}
}
var tablesByKey = /* @__PURE__ */ new Map()
var internedTable = key => {
	let table = tablesByKey.get(key)
	if (!table) tablesByKey.set(key, (table = new InternTable()))
	return table
}
var checkedDefaults = /* @__PURE__ */ new InternTable()
var intern = (table, holes, create, defaults = []) => {
	for (const hole of holes) table = table.next(hole)
	if (
		table.value !== void 0 &&
		defaults.some(key => !checkedDefaultOf(key).value)
	)
		create()
	return (table.value ??= create())
}
var interned = (key, create, ...args) =>
	intern(internedTable(key), [], () => create(...args))

// <stdin>
var union1bo9lkn01dlyk9 = [/* @__PURE__ */ dUs(["introspectable", "smallest"])]
var unit1fq849x03fp17u = [/* @__PURE__ */ dU("arktype")]
var union1b507ay1r7vryq = /* @__PURE__ */ (() => {
	const intersectioni4t34k0lj1lojAllows = /* @__PURE__ */ dInt(
		/* @__PURE__ */ dCheck(
			"domain",
			"a module path or false",
			data => typeof data === "string"
		),
		[/* @__PURE__ */ dMinL(1, "a module path or false")],
		0,
		void 0,
		"a string"
	)
	const unit1pwkhc202xqzn7Allows = /* @__PURE__ */ dU(
		false,
		"a module path or false"
	)
	const union1b507ay1r7vryqAllows = /* @__PURE__ */ dDom(
		{
			string: intersectioni4t34k0lj1lojAllows,
			boolean: unit1pwkhc202xqzn7Allows
		},
		"a module path or false"
	)
	return [union1b507ay1r7vryqAllows]
})()
var intersectiondwv81p03dt2n0 = /* @__PURE__ */ ((_dNO, _dCF, _dOpt, _dB) => {
	const intersectiondwv81p03dt2n0Allows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dCF[0](d, _$d)
			if (!(
				_dOpt(d, "assert", _dB) &&
				_dOpt(d, "meta", _dB) &&
				_dOpt(d, "~standard", _dB) &&
				_dOpt(d, "methods", _dB) &&
				_dOpt(d, "withContext", _dB) &&
				_dOpt(d, "expression", _dB) &&
				_dOpt(d, "description", _dB) &&
				_dOpt(d, "json", _dB) &&
				_dOpt(d, "toJSON", _dB) &&
				_dOpt(d, "toJsonSchema", _dB) &&
				_dOpt(d, "~standard.jsonSchema", _dB)
			))
				return false
			for (const k in d) {
				if (!Object.prototype.hasOwnProperty.call(d, k)) continue
				switch (k) {
					case "assert":
					case "meta":
					case "~standard":
					case "methods":
					case "withContext":
					case "expression":
					case "description":
					case "json":
					case "toJSON":
					case "toJsonSchema":
					case "~standard.jsonSchema":
						continue
				}
				return false
			}
			return true
		}
	)
	return [intersectiondwv81p03dt2n0Allows]
})(dNO, dCF, dOpt, dB)
var unionis1fix0xqqvx0 = [/* @__PURE__ */ dUs(["all", "first", "none"])]
var union1cwjybh0b65bdp = [/* @__PURE__ */ dUs(["always", false, true])]
var unionb8h75q1rtflk7 = [/* @__PURE__ */ dUs(["size", "speed"])]
var intersection101dboa05hq46u = /* @__PURE__ */ ((
	[unionb8h75q1rtflk7Allows],
	_dNO,
	_dCF,
	_dOpt
) => {
	const intersection1uvqei51xg6qspAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dCF[0](d, _$d)
			if (!_dOpt(d, "optimize", unionb8h75q1rtflk7Allows)) return false
			for (const k in d) {
				if (!Object.prototype.hasOwnProperty.call(d, k)) continue
				switch (k) {
					case "optimize":
						continue
				}
				return false
			}
			return true
		}
	)
	const intersection101dboa05hq46uAllows = /* @__PURE__ */ dRec(
		intersection1uvqei51xg6qspAllows
	)
	return [intersection101dboa05hq46uAllows]
})(unionb8h75q1rtflk7, dNO, dCF, dOpt)
var intersectionelgucs0wiu7ed = /* @__PURE__ */ (() => {
	const intersection1in9ssw0kzyfm7Allows = /* @__PURE__ */ dSR(void 0, 1)
	const intersectionelgucs0wiu7edAllows = /* @__PURE__ */ dRec(
		intersection1in9ssw0kzyfm7Allows
	)
	return [intersectionelgucs0wiu7edAllows]
})()
var intersectionoxrsvd11oeyj8 = [
	/* @__PURE__ */ dInt(
		/* @__PURE__ */ dCheck(
			"domain",
			"the characters a site's baked introspection may total",
			data => Number.isFinite(data)
		),
		[
			/* @__PURE__ */ dDiv(
				1,
				"the characters a site's baked introspection may total"
			),
			/* @__PURE__ */ dGt(
				0,
				"the characters a site's baked introspection may total"
			)
		],
		0,
		void 0,
		"a number"
	)
]
var unionxpylfe0yu5fmg = [/* @__PURE__ */ dUs(["helpers", "none", "types"])]
var intersectionjd279v0silg2m = [
	/* @__PURE__ */ dInt(
		/* @__PURE__ */ dCheck(
			"domain",
			"a path",
			data => typeof data === "string"
		),
		[/* @__PURE__ */ dMinL(1, "a path")],
		0,
		void 0,
		"a string"
	)
]
var unionlye5i7004wy9a = [/* @__PURE__ */ dUs(["tsgo", "tsjs", "tsrs"])]
var intersectionfll4no1jjnvxo = /* @__PURE__ */ (() => {
	const union1yp1ao40a0rp23Allows = /* @__PURE__ */ dUs(["aot", "arktype"])
	const intersectionfll4no1jjnvxoAllows = /* @__PURE__ */ dRec(
		union1yp1ao40a0rp23Allows
	)
	return [intersectionfll4no1jjnvxoAllows]
})()
var intersection1h6sf631qzejgz = /* @__PURE__ */ ((
	[union1bo9lkn01dlyk9Allows],
	[unit1fq849x03fp17uAllows],
	[union1b507ay1r7vryqAllows],
	[intersectiondwv81p03dt2n0Allows],
	[unionis1fix0xqqvx0Allows],
	[union1cwjybh0b65bdpAllows],
	[unionb8h75q1rtflk7Allows],
	[intersection101dboa05hq46uAllows],
	[intersectionelgucs0wiu7edAllows],
	[intersectionoxrsvd11oeyj8Allows],
	[unionxpylfe0yu5fmgAllows],
	[intersectionjd279v0silg2mAllows],
	[unionlye5i7004wy9aAllows],
	[intersectionfll4no1jjnvxoAllows],
	_dNO,
	_dCF,
	_dOpt,
	_dB,
	_dOptA,
	_dS
) => {
	const unionvjz4oo181flpwAllows = /* @__PURE__ */ dUs(["large", false, true])
	const intersection1h6sf631qzejgzAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dCF[0](d, _$d)
			if (!(
				_dOpt(d, "preset", union1bo9lkn01dlyk9Allows) &&
				_dOpt(d, "runtime", unit1fq849x03fp17uAllows) &&
				_dOpt(d, "config", union1b507ay1r7vryqAllows) &&
				_dOpt(d, "members", intersectiondwv81p03dt2n0Allows) &&
				_dOpt(d, "errors", unionis1fix0xqqvx0Allows) &&
				_dOpt(d, "mutatesInput", union1cwjybh0b65bdpAllows) &&
				_dOpt(d, "optimize", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "optimizeErrors", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "strategies", intersection101dboa05hq46uAllows) &&
				_dOpt(d, "schemas", intersectionelgucs0wiu7edAllows) &&
				_dOpt(d, "jsonInput", _dB) &&
				_dOpt(d, "bakedLimit", intersectionoxrsvd11oeyj8Allows) &&
				_dOpt(d, "freeze", _dB) &&
				_dOpt(d, "lazy", _dB) &&
				_dOpt(d, "creationChecks", unionxpylfe0yu5fmgAllows) &&
				_dOpt(d, "shadow", _dB) &&
				_dOpt(d, "prune", _dB) &&
				_dOpt(d, "allowUnsafe", _dB) &&
				_dOpt(d, "droppedNarrow", _dB) &&
				_dOptA(d, "conditions", _dS) &&
				_dOpt(d, "tsconfig", intersectionjd279v0silg2mAllows) &&
				_dOpt(d, "checker", unionlye5i7004wy9aAllows) &&
				_dOpt(d, "dependencies", intersectionfll4no1jjnvxoAllows) &&
				_dOpt(d, "cwd", intersectionjd279v0silg2mAllows) &&
				_dOpt(d, "inline", _dB) &&
				_dOpt(d, "declare", _dB) &&
				_dOpt(d, "defers", unionvjz4oo181flpwAllows)
			))
				return false
			for (const k in d) {
				if (!Object.prototype.hasOwnProperty.call(d, k)) continue
				switch (k) {
					case "preset":
					case "runtime":
					case "config":
					case "members":
					case "errors":
					case "mutatesInput":
					case "optimize":
					case "optimizeErrors":
					case "strategies":
					case "schemas":
					case "jsonInput":
					case "bakedLimit":
					case "freeze":
					case "lazy":
					case "creationChecks":
					case "shadow":
					case "prune":
					case "allowUnsafe":
					case "droppedNarrow":
					case "conditions":
					case "tsconfig":
					case "checker":
					case "dependencies":
					case "cwd":
					case "inline":
					case "declare":
					case "defers":
						continue
				}
				return false
			}
			return true
		}
	)
	return [intersection1h6sf631qzejgzAllows]
})(
	union1bo9lkn01dlyk9,
	unit1fq849x03fp17u,
	union1b507ay1r7vryq,
	intersectiondwv81p03dt2n0,
	unionis1fix0xqqvx0,
	union1cwjybh0b65bdp,
	unionb8h75q1rtflk7,
	intersection101dboa05hq46u,
	intersectionelgucs0wiu7ed,
	intersectionoxrsvd11oeyj8,
	unionxpylfe0yu5fmg,
	intersectionjd279v0silg2m,
	unionlye5i7004wy9a,
	intersectionfll4no1jjnvxo,
	dNO,
	dCF,
	dOpt,
	dB,
	dOptA,
	dS
)
var create15r7lpw136bc2a = ([allows], id, holes = []) => {
	const validator = (data, pipedFromCtx, onFail) =>
		allows(data) ? data : (
			dErrors(
				allows,
				data,
				pipedFromCtx ? errors => pipedFromCtx.piped(errors) : onFail
			)
		)
	validator.allows = freeze(allows)
	validator.withContext = freeze(context => withContextOf2(validator, context))
	return holdHoles(freeze(validator), id, holes)
}
var intersection1r2g6sh1jydn99 = /* @__PURE__ */ ((
	[union1bo9lkn01dlyk9Allows],
	[unit1fq849x03fp17uAllows],
	[union1b507ay1r7vryqAllows],
	[intersectiondwv81p03dt2n0Allows],
	[unionis1fix0xqqvx0Allows],
	[union1cwjybh0b65bdpAllows],
	[unionb8h75q1rtflk7Allows],
	[intersection101dboa05hq46uAllows],
	[intersectionelgucs0wiu7edAllows],
	[intersectionoxrsvd11oeyj8Allows],
	[unionxpylfe0yu5fmgAllows],
	[intersectionjd279v0silg2mAllows],
	[unionlye5i7004wy9aAllows],
	[intersectionfll4no1jjnvxoAllows],
	_dNO,
	_dCF,
	_dOpt,
	_dB,
	_dOptA,
	_dS
) => {
	const intersection1r2g6sh1jydn99Allows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dCF[0](d, _$d)
			if (!(
				_dOpt(d, "preset", union1bo9lkn01dlyk9Allows) &&
				_dOpt(d, "runtime", unit1fq849x03fp17uAllows) &&
				_dOpt(d, "config", union1b507ay1r7vryqAllows) &&
				_dOpt(d, "members", intersectiondwv81p03dt2n0Allows) &&
				_dOpt(d, "errors", unionis1fix0xqqvx0Allows) &&
				_dOpt(d, "mutatesInput", union1cwjybh0b65bdpAllows) &&
				_dOpt(d, "optimize", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "optimizeErrors", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "strategies", intersection101dboa05hq46uAllows) &&
				_dOpt(d, "schemas", intersectionelgucs0wiu7edAllows) &&
				_dOpt(d, "jsonInput", _dB) &&
				_dOpt(d, "bakedLimit", intersectionoxrsvd11oeyj8Allows) &&
				_dOpt(d, "freeze", _dB) &&
				_dOpt(d, "lazy", _dB) &&
				_dOpt(d, "creationChecks", unionxpylfe0yu5fmgAllows) &&
				_dOpt(d, "shadow", _dB) &&
				_dOpt(d, "prune", _dB) &&
				_dOpt(d, "allowUnsafe", _dB) &&
				_dOpt(d, "droppedNarrow", _dB) &&
				_dOptA(d, "conditions", _dS) &&
				_dOpt(d, "tsconfig", intersectionjd279v0silg2mAllows) &&
				_dOpt(d, "checker", unionlye5i7004wy9aAllows) &&
				_dOpt(d, "dependencies", intersectionfll4no1jjnvxoAllows)
			))
				return false
			for (const k in d) {
				if (!Object.prototype.hasOwnProperty.call(d, k)) continue
				switch (k) {
					case "preset":
					case "runtime":
					case "config":
					case "members":
					case "errors":
					case "mutatesInput":
					case "optimize":
					case "optimizeErrors":
					case "strategies":
					case "schemas":
					case "jsonInput":
					case "bakedLimit":
					case "freeze":
					case "lazy":
					case "creationChecks":
					case "shadow":
					case "prune":
					case "allowUnsafe":
					case "droppedNarrow":
					case "conditions":
					case "tsconfig":
					case "checker":
					case "dependencies":
						continue
				}
				return false
			}
			return true
		}
	)
	return [intersection1r2g6sh1jydn99Allows]
})(
	union1bo9lkn01dlyk9,
	unit1fq849x03fp17u,
	union1b507ay1r7vryq,
	intersectiondwv81p03dt2n0,
	unionis1fix0xqqvx0,
	union1cwjybh0b65bdp,
	unionb8h75q1rtflk7,
	intersection101dboa05hq46u,
	intersectionelgucs0wiu7ed,
	intersectionoxrsvd11oeyj8,
	unionxpylfe0yu5fmg,
	intersectionjd279v0silg2m,
	unionlye5i7004wy9a,
	intersectionfll4no1jjnvxo,
	dNO,
	dCF,
	dOpt,
	dB,
	dOptA,
	dS
)
var intersection1ilennw11enh2g = /* @__PURE__ */ ((
	[intersection1r2g6sh1jydn99Allows],
	_dNO,
	_dCF,
	_dOpt,
	_dS
) => {
	const intersection1ilennw11enh2gAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dCF[0](d, _$d)
			if (!(
				_dOpt(d, "$schema", _dS) &&
				_dOpt(d, "precompile", intersection1r2g6sh1jydn99Allows)
			))
				return false
			for (const k in d) {
				if (!Object.prototype.hasOwnProperty.call(d, k)) continue
				switch (k) {
					case "$schema":
					case "precompile":
						continue
				}
				return false
			}
			return true
		}
	)
	return [intersection1ilennw11enh2gAllows]
})(intersection1r2g6sh1jydn99, dNO, dCF, dOpt, dS)
var intersection1nm0g181m1tm1r = /* @__PURE__ */ ((
	[intersection1r2g6sh1jydn99Allows],
	_dNO,
	_dCF,
	_dOpt
) => {
	const unit4zvsui0k8q6ceAllows = /* @__PURE__ */ dU(true)
	const intersection1nm0g181m1tm1rAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dCF[0](d, _$d)
			if (!(
				_dOpt(d, "precompile", intersection1r2g6sh1jydn99Allows) &&
				_dOpt(d, "aot", unit4zvsui0k8q6ceAllows)
			))
				return false
			for (const k in d) {
				if (!Object.prototype.hasOwnProperty.call(d, k)) continue
				switch (k) {
					case "precompile":
					case "aot":
						continue
				}
				return false
			}
			return true
		}
	)
	return [intersection1nm0g181m1tm1rAllows]
})(intersection1r2g6sh1jydn99, dNO, dCF, dOpt)
var created0
var created1
var created2
var get0 = () => {
	return created0 === void 0 ?
			(created0 = (() => {
				const validator0 = interned("1mio4w41fw436c", () =>
					create15r7lpw136bc2a(intersection1h6sf631qzejgz, "awz78g12")
				)
				return validator0
			})())
		:	created0
}
var get1 = () => {
	return created1 === void 0 ?
			(created1 = (() => {
				const validator0 = interned("1m9odeo1eagqvq", () =>
					create15r7lpw136bc2a(intersection1ilennw11enh2g, "1e44k7s0")
				)
				return validator0
			})())
		:	created1
}
var get2 = () => {
	return created2 === void 0 ?
			(created2 = (() => {
				const validator0 = interned("ou46gu0p9314i", () =>
					create15r7lpw136bc2a(intersection1nm0g181m1tm1r, "1gucyse0")
				)
				return validator0
			})())
		:	created2
}
export { get1 as ArkJson, get2 as PackageArk, get0 as PrecompileOptions }

export const cliOptions = {
	allowUnsafe: { type: "boolean", values: "true|false" },
	bakedLimit: { type: "number", values: "number" },
	checker: { type: "string", values: "tsgo|tsjs|tsrs" },
	conditions: { type: "array", values: "a,b" },
	config: { type: "string", values: "path|false" },
	creationChecks: { type: "string", values: "helpers|none|types" },
	cwd: { type: "string", values: "path" },
	declare: { type: "boolean", values: "true|false" },
	defers: { type: "string", values: "large|true|false" },
	dependencies: { type: "object", values: "json" },
	droppedNarrow: { type: "boolean", values: "true|false" },
	errors: { type: "string", values: "all|first|none" },
	freeze: { type: "boolean", values: "true|false" },
	inline: { type: "boolean", values: "true|false" },
	jsonInput: { type: "boolean", values: "true|false" },
	lazy: { type: "boolean", values: "true|false" },
	members: { type: "object", values: "json" },
	mutatesInput: { type: "string", values: "always|true|false" },
	optimize: { type: "string", values: "size|speed" },
	optimizeErrors: { type: "string", values: "size|speed" },
	preset: { type: "string", values: "introspectable|smallest" },
	prune: { type: "boolean", values: "true|false" },
	runtime: { type: "string", values: "arktype" },
	schemas: { type: "object", values: "json" },
	shadow: { type: "boolean", values: "true|false" },
	strategies: { type: "object", values: "json" },
	tsconfig: { type: "string", values: "path" }
}

// what ark.json's precompile takes, as the ESLint rule's options
export const precompileJsonSchema = {
	type: "object",
	properties: {
		allowUnsafe: {
			type: "boolean",
			description:
				"Report unsafe build patterns (like ParseErrors or late configure() imports) as warnings instead of failing the build"
		},
		bakedLimit: {
			type: "integer",
			description:
				"Maximum total characters of baked introspection metadata allowed per precompiled site (default 1 MB)",
			exclusiveMinimum: 0
		},
		checker: {
			type: "string",
			enum: ["tsgo", "tsjs", "tsrs"],
			description:
				"TypeScript checker used by `ark declare`: 'tsjs' (TS 5.5-6), 'tsgo' (TS 7 native), or 'tsrs'"
		},
		conditions: {
			type: "array",
			description:
				"Package export conditions used when resolving imports during precompilation",
			items: { type: "string" }
		},
		config: {
			anyOf: [
				{ type: "string", minLength: 1 },
				{ type: "boolean", const: false }
			],
			description:
				"Path to the module that calls configure(), or false to forbid configure() calls"
		},
		creationChecks: {
			type: "string",
			enum: ["helpers", "none", "types"],
			description:
				"Runtime checks emitted when validators are created: 'types' (default), 'helpers' (tests), or 'none' (production)"
		},
		dependencies: {
			type: "object",
			description:
				"How to handle dependencies that import arktype without opting in: 'aot' to precompile or 'arktype' to run on arktype",
			additionalProperties: { type: "string", enum: ["aot", "arktype"] }
		},
		droppedNarrow: {
			type: "boolean",
			description:
				"Warn when structural operations ('...', .merge(), .pick(), .omit(), .partial(), .required(), .map()) drop a root .narrow() predicate (default true)"
		},
		errors: {
			type: "string",
			enum: ["all", "first", "none"],
			description:
				"Error reporting mode for standalone validators: 'all' (default), 'first', or 'none'"
		},
		freeze: {
			type: "boolean",
			description:
				"Freeze precompiled validators and their members (default true in development, false in production)"
		},
		jsonInput: {
			type: "boolean",
			description:
				"Trust objects validated with rejected undeclared keys to be plain JSON-like objects so key counts can be used"
		},
		lazy: {
			type: "boolean",
			description:
				"Create validators lazily on first read instead of eagerly at module load (default true, false under 'smallest')"
		},
		members: {
			type: "object",
			properties: {
				assert: {
					type: "boolean",
					description: "Keep .assert() on standalone validators (default true)"
				},
				description: {
					type: "boolean",
					description:
						"Bake .description onto standalone validators (auto-detected when unset)"
				},
				expression: {
					type: "boolean",
					description:
						"Bake .expression onto standalone validators (auto-detected when unset)"
				},
				json: {
					type: "boolean",
					description:
						"Bake .json onto standalone validators (auto-detected when unset)"
				},
				meta: {
					type: "boolean",
					description: "Keep .meta on standalone validators (default true)"
				},
				methods: {
					type: "boolean",
					description:
						"Keep .traverse(), .from(), and .toString() on standalone validators (default true)"
				},
				toJSON: {
					type: "boolean",
					description:
						"Bake .toJSON() onto standalone validators (auto-detected when unset)"
				},
				toJsonSchema: {
					type: "boolean",
					description:
						"Bake .toJsonSchema() onto standalone validators (auto-detected when unset)"
				},
				withContext: {
					type: "boolean",
					description:
						"Keep .withContext() on standalone validators (default true)"
				},
				"~standard": {
					type: "boolean",
					description:
						"Keep the Standard Schema '~standard' property on standalone validators (default true)"
				},
				"~standard.jsonSchema": {
					type: "boolean",
					description:
						"Bake Standard JSON Schema support onto '~standard.jsonSchema' (auto-detected when unset)"
				}
			},
			description:
				"Control which properties and introspection helpers are kept on standalone validators",
			additionalProperties: false
		},
		mutatesInput: {
			anyOf: [{ type: "string", const: "always" }, { type: "boolean" }],
			description:
				"Allow morphs and defaults to mutate input in place: false (default), true, or 'always'"
		},
		optimize: {
			type: "string",
			enum: ["size", "speed"],
			description:
				"Optimize generated validators for 'speed' (default, compiled per Type) or 'size' (shared runtime checkers)"
		},
		optimizeErrors: {
			type: "string",
			enum: ["size", "speed"],
			description:
				"Optimize generated error paths for 'speed' or 'size' (defaults to optimize)"
		},
		preset: {
			type: "string",
			enum: ["introspectable", "smallest"],
			description:
				"Named preset of defaults: 'smallest' minimizes bundle size, 'introspectable' keeps all introspection members"
		},
		prune: {
			type: "boolean",
			description:
				"Prune unused validator members in production bundles (default true where supported)"
		},
		runtime: {
			type: "string",
			const: "arktype",
			description:
				"Set to 'arktype' to ship arktype's runtime parser alongside precompiled validators"
		},
		schemas: {
			type: "object",
			description:
				"Map module paths, globs, or 'path#Declaration' keys to a strategy name ('fastest', 'smallest', or custom)",
			additionalProperties: { type: "string", minLength: 1 }
		},
		shadow: {
			type: "boolean",
			description:
				"Run both precompiled validators and dynamic arktype in tests and fail wherever they disagree"
		},
		strategies: {
			type: "object",
			description:
				"Define named optimization strategies referenced by 'schemas' or '// @ark-strategy' comments",
			additionalProperties: {
				type: "object",
				properties: {
					optimize: {
						type: "string",
						enum: ["size", "speed"],
						description:
							"Optimize validators using this strategy for 'speed' or 'size'"
					}
				},
				description: "Named optimization strategy options",
				additionalProperties: false
			}
		},
		tsconfig: {
			type: "string",
			description:
				"Path to the tsconfig.json whose paths and program settings the build uses",
			minLength: 1
		}
	},
	description: "@ark/aot precompiler options",
	additionalProperties: false
}
