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
var rejectsKeys = true
var readsContext = true
var readsIssues = true
var readsSummary = true
var readsErrors = true
var readsCallErrors = true
var namesTraversalError = true
var mayDefineTraversalError = true
var findsOnRead = false
var stopsAtFirst = false

// ark/schema/shared/issues.ts
var copyPath = p =>
	!readsCallErrors ? p.slice()
	: p.length === 0 ? []
	: p.length === 1 ? [p[0]]
	: p.length === 2 ? [p[0], p[1]]
	: p.length === 3 ? [p[0], p[1], p[2]]
	: p.length === 4 ? [p[0], p[1], p[2], p[3]]
	: p.length === 5 ? [p[0], p[1], p[2], p[3], p[4]]
	: p.slice()
var addIssue = /* @__PURE__ */ (() => {
	const fn = (list, path, data, code, expected, message, text, stop) => {
		const issue = { code, path, data, expected, message }
		list.push(issue)
		if (callsSiteText) text?.(issue)
		return stopsAtFirst || (stop ? true : void 0)
	}
	const seed = []
	fn(seed, [], 0, "domain", "", void 0)
	fn(seed, [], "", "domain", void 0, "")
	seed[0].message = ""
	return fn
})()
var dotCache = /* @__PURE__ */ new Map()
var headCache = /* @__PURE__ */ new Map()
var nlHeadCache = /* @__PURE__ */ new Map()
var indexSegs = []
var cacheKeySegs = k => {
	const ok = identifierMatcher.test(k)
	const head = ok ? k : `[${JSON.stringify(k)}]`
	const dotted = ok ? "." + k : head
	if (dotCache.size < 256) {
		dotCache.set(k, dotted)
		headCache.set(k, head)
		nlHeadCache.set(k, "\n" + head)
	}
}
var headSegOf = k => {
	if (typeof k === "string") {
		if (bracketsKeys) {
			let s = headCache.get(k)
			if (s === void 0) {
				cacheKeySegs(k)
				s =
					headCache.get(k) ??
					(identifierMatcher.test(k) ? k : `[${JSON.stringify(k)}]`)
			}
			return s
		}
		return k
	}
	if (reportsIndices && typeof k === "number")
		return k >= 0 && k < 64 ? (indexSegs[k] ??= `[${k}]`) : `[${k}]`
	return bracketsKeys ? `[${String(k)}]` : String(k)
}
var nlHeadSegOf = k => {
	if (typeof k === "string") {
		if (bracketsKeys) {
			let s = nlHeadCache.get(k)
			if (s === void 0) {
				cacheKeySegs(k)
				s =
					nlHeadCache.get(k) ??
					"\n" + (identifierMatcher.test(k) ? k : `[${JSON.stringify(k)}]`)
			}
			return s
		}
		return "\n" + k
	}
	if (reportsIndices && typeof k === "number")
		return "\n" + (k >= 0 && k < 64 ? (indexSegs[k] ??= `[${k}]`) : `[${k}]`)
	return bracketsKeys ?
			`
[${String(k)}]`
		:	"\n" + String(k)
}
var dotSegOf = k => {
	if (typeof k === "string") {
		if (bracketsKeys) {
			let s = dotCache.get(k)
			if (s === void 0) {
				cacheKeySegs(k)
				s =
					dotCache.get(k) ??
					(identifierMatcher.test(k) ? "." + k : `[${JSON.stringify(k)}]`)
			}
			return s
		}
		return "." + k
	}
	if (reportsIndices && typeof k === "number")
		return k >= 0 && k < 64 ? (indexSegs[k] ??= `[${k}]`) : `[${k}]`
	return bracketsKeys ? `[${String(k)}]` : "." + String(k)
}
var segOf = (k, dot) => (dot ? dotSegOf(k) : headSegOf(k))
var missingTails = /* @__PURE__ */ new Map()
var tailOf = issue => {
	const expected = issue.expected
	if (expected === void 0)
		return issue.code === "required" ? " is missing" : " is invalid"
	if (issue.code !== "required") return " must be " + expected
	let tail = missingTails.get(expected)
	if (tail === void 0) {
		tail = ` must be ${expected} (was missing)`
		if (missingTails.size < 256) missingTails.set(expected, tail)
	}
	return tail
}
var multiSummaryOf = issues => {
	let out = ""
	let prevPath
	let prevParentLen = 0
	let prevPrefixNl = ""
	for (let idx = 0; idx < issues.length; idx++) {
		const issue = issues[idx]
		if ((listsUnions && issue._l !== void 0) || issue.message !== void 0) {
			out += (idx ? "\n" : "") + issueLineOf(issue)
			continue
		}
		const p = issue.path
		const len = p.length
		if (len === 0) out += idx ? "\n" + messageOf(issue) : messageOf(issue)
		else if (len === 1)
			out += (idx ? nlHeadSegOf(p[0]) : headSegOf(p[0])) + tailOf(issue)
		else {
			const parentLen = len - 1
			let same = parentLen === prevParentLen
			if (same) {
				for (let i = parentLen - 1; i >= 0; i--) {
					if (prevPath[i] !== p[i]) {
						same = false
						break
					}
				}
			}
			if (!same) {
				let pre = idx ? nlHeadSegOf(p[0]) : headSegOf(p[0])
				for (let i = 1; i < parentLen; i++) pre += dotSegOf(p[i])
				prevPath = p
				prevParentLen = parentLen
				if (idx) {
					prevPrefixNl = pre
					out += pre + dotSegOf(p[parentLen]) + tailOf(issue)
				} else {
					out = pre + dotSegOf(p[parentLen]) + tailOf(issue)
					prevPrefixNl = "\n" + pre
				}
			} else out += prevPrefixNl + dotSegOf(p[parentLen]) + tailOf(issue)
		}
	}
	return out
}
var summaryOf =
	!readsCallErrors ?
		issues => issues.map(issueLineOf).join("\n")
	:	issues => {
			if (issues.length === 1) {
				const issue = issues[0]
				if ((listsUnions && issue._l !== void 0) || issue.message !== void 0)
					return issueLineOf(issue)
				const p = issue.path
				const len = p.length
				if (len === 0) return messageOf(issue)
				if (len === 1) return headSegOf(p[0]) + tailOf(issue)
				if (len === 2) return headSegOf(p[0]) + dotSegOf(p[1]) + tailOf(issue)
				let out = headSegOf(p[0])
				for (let i = 1; i < len; i++) out += dotSegOf(p[i])
				return out + tailOf(issue)
			}
			return multiSummaryOf(issues)
		}
var stopKey = Symbol.for("ark.s")
var emptyList = /* @__PURE__ */ (() => {
	const fn = () => new Array()
	fn().push("")
	return fn
})()
var ReadIssues = class {
	// assigned, as a target lowering class fields defines each with a helper
	constructor() {
		this._ = emptyList()
		this._p = emptyList()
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
					this._ = emptyList()
					this._p = emptyList()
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
var pr
var dNO = v => (typeof v !== "object" ? typeof v !== "function" : v === null)
var isCtx = c => !!c?._e
var isTok = v => !!pr && typeof v === "symbol" && v in pr[2]
var un = f => f._ ?? f.allows ?? f
var errCount = ctx =>
	readsContext || appliesValues ? (ctx.errN ?? ctx._.length) : ctx._.length
var pathOf2 = ctx =>
	ctx._p ?? (readsContext || appliesValues ? ctx.path : void 0)
var isStop = ctx => !!(stopsAtFirst || ctx.failFast)
var probe = (v, target, flags = 0, ...extra) => {
	const s = pr
	const k = typeof v === "symbol" ? s[2][v] : void 0
	return k !== void 0 && !!s[1].push([k, target, flags, ...extra])
}
var probeK = (d, k, target, flags, ...extra) =>
	d === pr[0] && !!pr[1].push([k, target, flags, ...extra])
var dF = (v, fn, msg) => !!pr && pr[3](v, fn, 0, msg)
var coldF = [dF]
var dPure = (f, m, d) => ((f.m = m), (f.p = 1), d && (f.d = d), f)
var missOf = c => c.m ?? c.d ?? "an object"
var primVal = [0, "", 0, true]
var primDesc = ["", "a string", "a number", "boolean"]
var primCodeOf = tag => (tag === 3 ? "discriminant" : "domain")
var isK = (k, v, t) =>
	k === 1 ? typeof v === "string"
	: k === 2 ? Number.isFinite(v)
	: k === 3 ? v === true || v === false
	: k === 4 ? typeof v === "string" && v.length <= t._hi && v.length >= t._lo
	: typeof v === "number" && v <= t._hi && v >= t._lo
var primById = {}
var dLeaf = (f, codeOrK, desc, m) => {
	let code
	if (typeof codeOrK === "number") {
		f._k = codeOrK
		code = primCodeOf(codeOrK)
		desc = primDesc[codeOrK]
		const id = /,\s*([\w$]+),/.exec("" + f)?.[1]
		if (id) primById[id] = primById["_" + id] = f
	} else {
		code = codeOrK
		f._u = [code, desc]
	}
	f.e = (v, c, msg) => f(v) || !c._e(v, code, desc, msg)
	return dPure(f, m ?? desc)
}
var lenMax = (n, u) => `at most ${n} ${u}${n === 1 ? "" : "s"}`
var lenMin = (n, u) => (n === 1 ? "non-empty" : `at least ${n} ${u}s`)
var tokRe = /[\w$.]+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[()[,=]/g
var failUndec = (data, k, removed, ctx, path) => {
	path.push(k)
	const stop = ctx._e(data[k], "undeclared", removed)
	path.pop()
	return !!stop
}
var engine = /* @__PURE__ */ (() => {
	const plans = /* @__PURE__ */ new WeakMap()
	const getPlan = fn => fn._o ?? plans.get(fn)
	const setPlan = (fn, out) => {
		if (Object.isExtensible(fn)) fn._o = out
		else plans.set(fn, out)
		return out
	}
	const isPure = fn => !!(fn.p || getPlan(fn)?.p)
	const r = fn => {
		let out = getPlan(fn)
		if (out) return out
		if (fn._pre) return setPlan(fn, fn._pre())
		const toks = ("" + fn).match(tokRe) ?? []
		let i = toks[0] === "function" ? toks.indexOf("(") + 1 : +(toks[0] === "(")
		const p = toks[i]
		const pDot = p ? `${p}.` : ""
		const cr = Object.create
		const slots = cr(null)
		const held = cr(null)
		const box = {}
		const map = {}
		let hr = ""
		let hk = ""
		let probeNeeded = !p
		out = []
		const add = (k, prim, put) => {
			if (k in slots) return
			slots[k] = out.push(prim ? [k, prim, 0] : 0) - 1
			if (prim || put) {
				const v = prim ? primVal[prim._k] : Symbol()
				if (!prim) {
					map[v] = k
					probeNeeded = true
				}
				setOwnValue(box, k, v)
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
				const c = t[0]
				if (c === '"' || c === "'") {
					const s = c === '"' ? JSON.parse(t) : t.slice(1, -1)
					if (next === "in" && toks[i + 2] === p) {
						held[s] = 1
						i += 2
						continue
					}
					probeNeeded = true
					if ((prev === "[" || prev === ",") && toks[i - 2] === p)
						add(s, void 0, prev === "[" ? 1 : void 0)
					continue
				}
				const raw =
					hr && t === hr ? hk
					: t.startsWith(pDot) ? t.slice(pDot.length)
					: ""
				if (!raw) continue
				const [k] = raw.split(".")
				const callee = k === raw && prev === "(" && next === ")" && toks[i - 2]
				add(k, callee ? primById[callee.split(".").pop()] : void 0, 1)
			}
		}
		if (probeNeeded || !out.length) {
			const found = []
			const prev = pr
			pr = [box, found, map, probe]
			try {
				fn(box)
			} finally {
				pr = prev
			}
			for (const op of found) out[(slots[op[0]] ??= out.length)] = op
			out = out.filter(Boolean)
		}
		for (const op of out) if (op[0] in held && !(op[2] & 65)) op[2] |= 1
		return setPlan(fn, out)
	}
	const o = fn => {
		const out = r(fn)
		if (out._o) return out
		out._o = 1
		let pure = 1
		for (const op of out) {
			const f = op[2]
			if (f & 8 || (f & 16 && op[6])) pure = 0
			const t = f & 64 ? f & 48 && op[3] : op[1]
			if (!t) pure = 0
			else {
				const raw = t._sub ?? t
				let rp = isPure(raw)
				if (
					!rp &&
					((!raw.e && !raw.t && (raw.m ?? raw.d) === void 0) || raw._cl)
				)
					rp = !!o(raw).p
				if (!rp) pure = 0
				else if (!(f & 64) && !(appliesValues && t.t?.a) && !t._el)
					op[2] |= 128 | ((t._k ?? 0) << 9)
			}
		}
		if (pure) out.p = 1
		return out
	}
	const d = (fn, data, ctx, msg, br) => {
		if (appliesValues && br && fn.t?.a) {
			if (fn(data)) {
				const n = errCount(ctx)
				return !(fn.t.a(ctx, data) && isStop(ctx) && errCount(ctx) > n)
			}
		} else if (
			br === 1 &&
			fn.t &&
			(appliesValues && fn.a ? !ctx.chkOnly && fn.a(data, ctx) : fn(data))
		)
			return true
		fn = fn._sub ?? fn
		return (
			fn.e ? fn.e(data, ctx, msg)
			: (fn.m ?? fn.d) !== void 0 ? fn(data, ctx, msg)
			: !!ao(o(fn), data, ctx, msg)
		)
	}
	const failVal = (t, v, ktag, pure, ctx, m) => {
		let u
		if (ktag && ktag < 4) return !ctx._e(v, primCodeOf(ktag), primDesc[ktag], m)
		const raw = t._sub ?? t
		if (ktag) return raw.e(v, ctx, m)
		if (pure && (u = raw._u)) {
			const dom = u[2] && typeof v !== "string"
			return !ctx._e(v, dom ? "domain" : u[0], dom ? u[2] : u[1], m)
		}
		if (!t.t) {
			if (raw.e) return raw.e(v, ctx, m)
			if (raw._o) return !!ao(raw._o, v, ctx, m)
		}
		return d(t, v, ctx, m, 1)
	}
	const failOp = (op, data, v, miss, ctx, path) => {
		const k = op[0]
		const t = op[1]
		const f = op[2]
		path.push(k)
		const ok =
			f & 64 ? t(miss ? data : v, ctx, void 0, miss, op)
			: miss ? !ctx._e(data, "required", missOf(t), op[3] ?? t.s)
			: failVal(t, v, f >> 9, f & 128, ctx, f & 12 ? op[4] : op[3])
		path.pop()
		return ok
	}
	const ao = (ops, data, ctx, msg, removed) => {
		if (dNO(data)) return !ctx._e(data, "domain", "an object", msg)
		const path = pathOf2(ctx)
		const len = ops.length
		let i = 0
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
				i++
				const t = op[1]
				const f = op[2]
				const ktag = f >> 9
				const v = data[k]
				if (ktag ? isK(ktag, v, t) : f & 128 && t(v)) continue
				if (!failOp(op, data, v, false, ctx, path)) return false
			}
		}
		if (i === len) return true
		for (; i < len; i++) {
			const op = ops[i]
			const k = op[0]
			const t = op[1]
			const f = op[2]
			const v = data[k]
			const miss = v === void 0 && !(k in data)
			const ktag = f >> 9
			if (miss) {
				if (f & 1) continue
			} else if (ktag ? isK(ktag, v, t) : f & 128 && t(v)) continue
			if (!failOp(op, data, v, miss, ctx, path)) return false
		}
		return rejectsKeys && removed ? 2 : true
	}
	return { o, ao, d, f: failVal, p: isPure, r }
})()
var dClosed = (fn, desc = 1) => {
	const removed = desc === 1 ? "removed" : desc
	let ops
	let ks
	fn._cl = 1
	fn.e = (data, ctx, msg) => {
		const list = (ops ??= engine.o(fn))
		const res = engine.ao(list, data, ctx, msg, removed)
		if (res !== 2) return res
		const keys = (ks ??= new Set(list.map(op => op[0])))
		const path = pathOf2(ctx)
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
}
var dErrors = (check, data, onFail, Ctx = Issues) => {
	const errors = new Ctx()
	engine.d(check, data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return onFail ? onFail(errors) : errors
}
var dS = /* @__PURE__ */ dLeaf(
	(v, m) => typeof v === "string" || (!!pr && coldF[0](v, dS, m)),
	1
)
var dB = /* @__PURE__ */ dLeaf(
	(v, m) => v === true || v === false || (!!pr && coldF[0](v, dB, m)),
	3
)
var dCheck = (code, description, test, missDesc) => {
	const f = (v, m) => (isTok(v) ? probe(v, f, 0, m) : !!test(v))
	return dLeaf(f, code, description, missDesc)
}
var dGt = (r, d = r === 0 ? "positive" : `more than ${r}`) =>
	dCheck("min", d, v => v > r)
var dMinL = (r, d = r === 1 ? "non-empty" : `at least ${r} characters`) =>
	dCheck("minLength", d, v => v.length >= r)
var dDiv = (r, d = r === 2 ? "even" : `a multiple of ${r}`) =>
	dCheck("divisor", d, v => v % r === 0)
var dStr = (max, min, test, description, basisDesc, missDesc, isPred) => {
	const desc = description ?? (test && `matched by ${test.source}`)
	const hi = max ?? Infinity
	const lo = min ?? 0
	const run = test && (typeof test === "function" ? test : s => test.test(s))
	const unb = run && max === void 0 && min === void 0
	const f =
		!run ?
			(v, m) =>
				typeof v === "string" ?
					v.length <= hi && v.length >= lo
				:	!!pr && coldF[0](v, f, m)
		:	(v, m) =>
				typeof v === "string" ?
					v.length <= hi && v.length >= lo && !!run(v)
				:	!!pr && coldF[0](v, f, m)
	const strDesc = x => (x === 1 ? desc : (x ?? "a string"))
	const bDesc = strDesc(basisDesc)
	const code = isPred ? "predicate" : "pattern"
	f.e = (v, c, m) =>
		typeof v !== "string" ?
			!c._e(v, "domain", bDesc, m)
		:	(!run || !!run(v) || !c._e(v, code, desc, m)) &&
			(v.length <= hi || !c._e(v, "maxLength", lenMax(hi, "character"), m)) &&
			(v.length >= lo || !c._e(v, "minLength", lenMin(lo, "character"), m))
	if (!run && basisDesc === void 0) {
		f._k = 4
		f._hi = hi
		f._lo = lo
	} else if (unb) f._u = [code, desc, bDesc]
	return dPure(f, strDesc(missDesc))
}
var dSR = dStr
var dU = (value, description = printValue(value)) => {
	const f = (v, m) => v === value || (!!pr && coldF[0](v, f, m))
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
			(v, m) => v === a || v === b || (!!pr && coldF[0](v, f, m))
		:	(v, m) => values.includes(v) || (!!pr && coldF[0](v, f, m))
	return dLeaf(f, code, description)
}
var dOpt = (d, k, fn, m) => {
	const c = un(fn)
	return pr && probeK(d, k, c, 1, m) ? true : !(k in d) || c(d[k])
}
var arrCheck = (d, c, ctx, max, min, msg, start = -1) => {
	const e =
		!Array.isArray(d) ? ["proto", "an array"]
		: d.length > max ? ["maxLength", lenMax(max, "item")]
		: d.length < min ? ["minLength", lenMin(min, "item")]
		: 0
	if (e) return !ctx._e(d, e[0], e[1], msg)
	const len = d.length
	const raw = c._sub ?? c
	const pure = !(appliesValues && c.t?.a) && engine.p(raw)
	const path = pathOf2(ctx)
	const ktag = !c.t ? (raw._k ?? 0) : 0
	const subOps = !c.t && !raw.e ? raw._o : void 0
	for (let i = pure && start >= 0 ? start : 0; i < len; i++) {
		const v = d[i]
		if (ktag ? isK(ktag, v, raw) : pure && i !== start && c(v)) continue
		path.push(i)
		const ok =
			subOps ? !!engine.ao(subOps, v, ctx) : engine.f(c, v, ktag, pure, ctx)
		path.pop()
		if (!ok) return false
	}
	return true
}
var arrOpErr = (v, ctx, msg, miss, op) =>
	miss ?
		!ctx._e(v, "required", "an array", msg)
	:	arrCheck(v, op[3], ctx, op[4], op[5], msg)
var arrLoop = (v, el, max, min) => {
	if (!Array.isArray(v) || v.length > max || v.length < min) return false
	for (let i = 0, n = v.length; i < n; i++) if (!el(v[i])) return false
	return true
}
var dOptA = (d, k, el, max, min) => {
	const c = un(el)
	return pr && probeK(d, k, arrOpErr, 97, c, max, min) ? true : (
			!(k in d) || arrLoop(d[k], c, max, min)
		)
}
var dRec = val => {
	const c = un(val)
	const f = (d, m) =>
		dNO(d) ? !!pr && coldF[0](d, f, m) : Object.keys(d).every(k => c(d[k]))
	f.e = (d, ctx, msg) => {
		if (dNO(d)) return !ctx._e(d, "domain", "an object", msg)
		const isArr = Array.isArray(d)
		const path = pathOf2(ctx)
		for (const k of Object.keys(d)) {
			path.push(isArr ? arrayPathKeyOf(k) : k)
			const ok = engine.d(c, d[k], ctx, void 0, 1)
			path.pop()
			if (!ok) return false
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
var union10qh8hv0vthz77 = [
	/* @__PURE__ */ dUs(["fastest", "introspectable", "smallest"])
]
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
var intersectiongqk63p0smtqg6 = /* @__PURE__ */ ((_dNO, _dF, _dOpt, _dB) => {
	const intersectiongqk63p0smtqg6Allows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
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
				if (Object.prototype.hasOwnProperty.call(d, k)) return false
			}
			return true
		}
	)
	return [intersectiongqk63p0smtqg6Allows]
})(dNO, dF, dOpt, dB)
var unionis1fix0xqqvx0 = [/* @__PURE__ */ dUs(["all", "first", "none"])]
var union1cwjybh0b65bdp = [/* @__PURE__ */ dUs(["always", false, true])]
var unionb8h75q1rtflk7 = [/* @__PURE__ */ dUs(["size", "speed"])]
var intersectionxvr4ag1qzk1pp = /* @__PURE__ */ ((
	[unionb8h75q1rtflk7Allows],
	_dNO,
	_dF,
	_dOpt
) => {
	const intersectionaxb2xf02mmnyxAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!_dOpt(d, "optimize", unionb8h75q1rtflk7Allows)) return false
			for (const k in d) {
				switch (k) {
					case "optimize":
						continue
				}
				if (Object.prototype.hasOwnProperty.call(d, k)) return false
			}
			return true
		}
	)
	const intersectionxvr4ag1qzk1ppAllows = /* @__PURE__ */ dRec(
		intersectionaxb2xf02mmnyxAllows
	)
	return [intersectionxvr4ag1qzk1ppAllows]
})(unionb8h75q1rtflk7, dNO, dF, dOpt)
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
var intersectiond8f3to1ghxojd = /* @__PURE__ */ ((
	[union10qh8hv0vthz77Allows],
	[unit1fq849x03fp17uAllows],
	[union1b507ay1r7vryqAllows],
	[intersectiongqk63p0smtqg6Allows],
	[unionis1fix0xqqvx0Allows],
	[union1cwjybh0b65bdpAllows],
	[unionb8h75q1rtflk7Allows],
	[intersectionxvr4ag1qzk1ppAllows],
	[intersectionelgucs0wiu7edAllows],
	[intersectionoxrsvd11oeyj8Allows],
	[unionxpylfe0yu5fmgAllows],
	[intersectionjd279v0silg2mAllows],
	[unionlye5i7004wy9aAllows],
	[intersectionfll4no1jjnvxoAllows],
	_dNO,
	_dF,
	_dOpt,
	_dB,
	_dOptA,
	_dS
) => {
	const unionvjz4oo181flpwAllows = /* @__PURE__ */ dUs(["large", false, true])
	const intersectiond8f3to1ghxojdAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!(
				_dOpt(d, "preset", union10qh8hv0vthz77Allows) &&
				_dOpt(d, "runtime", unit1fq849x03fp17uAllows) &&
				_dOpt(d, "config", union1b507ay1r7vryqAllows) &&
				_dOpt(d, "members", intersectiongqk63p0smtqg6Allows) &&
				_dOpt(d, "errors", unionis1fix0xqqvx0Allows) &&
				_dOpt(d, "mutatesInput", union1cwjybh0b65bdpAllows) &&
				_dOpt(d, "optimize", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "optimizeErrors", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "strategies", intersectionxvr4ag1qzk1ppAllows) &&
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
				if (Object.prototype.hasOwnProperty.call(d, k)) return false
			}
			return true
		}
	)
	return [intersectiond8f3to1ghxojdAllows]
})(
	union10qh8hv0vthz77,
	unit1fq849x03fp17u,
	union1b507ay1r7vryq,
	intersectiongqk63p0smtqg6,
	unionis1fix0xqqvx0,
	union1cwjybh0b65bdp,
	unionb8h75q1rtflk7,
	intersectionxvr4ag1qzk1pp,
	intersectionelgucs0wiu7ed,
	intersectionoxrsvd11oeyj8,
	unionxpylfe0yu5fmg,
	intersectionjd279v0silg2m,
	unionlye5i7004wy9a,
	intersectionfll4no1jjnvxo,
	dNO,
	dF,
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
var intersectiong54i0p10hmq0x = /* @__PURE__ */ ((
	[union10qh8hv0vthz77Allows],
	[unit1fq849x03fp17uAllows],
	[union1b507ay1r7vryqAllows],
	[intersectiongqk63p0smtqg6Allows],
	[unionis1fix0xqqvx0Allows],
	[union1cwjybh0b65bdpAllows],
	[unionb8h75q1rtflk7Allows],
	[intersectionxvr4ag1qzk1ppAllows],
	[intersectionelgucs0wiu7edAllows],
	[intersectionoxrsvd11oeyj8Allows],
	[unionxpylfe0yu5fmgAllows],
	[intersectionjd279v0silg2mAllows],
	[unionlye5i7004wy9aAllows],
	[intersectionfll4no1jjnvxoAllows],
	_dNO,
	_dF,
	_dOpt,
	_dB,
	_dOptA,
	_dS
) => {
	const intersectiong54i0p10hmq0xAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!(
				_dOpt(d, "preset", union10qh8hv0vthz77Allows) &&
				_dOpt(d, "runtime", unit1fq849x03fp17uAllows) &&
				_dOpt(d, "config", union1b507ay1r7vryqAllows) &&
				_dOpt(d, "members", intersectiongqk63p0smtqg6Allows) &&
				_dOpt(d, "errors", unionis1fix0xqqvx0Allows) &&
				_dOpt(d, "mutatesInput", union1cwjybh0b65bdpAllows) &&
				_dOpt(d, "optimize", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "optimizeErrors", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "strategies", intersectionxvr4ag1qzk1ppAllows) &&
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
				if (Object.prototype.hasOwnProperty.call(d, k)) return false
			}
			return true
		}
	)
	return [intersectiong54i0p10hmq0xAllows]
})(
	union10qh8hv0vthz77,
	unit1fq849x03fp17u,
	union1b507ay1r7vryq,
	intersectiongqk63p0smtqg6,
	unionis1fix0xqqvx0,
	union1cwjybh0b65bdp,
	unionb8h75q1rtflk7,
	intersectionxvr4ag1qzk1pp,
	intersectionelgucs0wiu7ed,
	intersectionoxrsvd11oeyj8,
	unionxpylfe0yu5fmg,
	intersectionjd279v0silg2m,
	unionlye5i7004wy9a,
	intersectionfll4no1jjnvxo,
	dNO,
	dF,
	dOpt,
	dB,
	dOptA,
	dS
)
var intersection1diz4sx1qz8n5g = /* @__PURE__ */ ((
	[intersectiong54i0p10hmq0xAllows],
	_dNO,
	_dF,
	_dOpt,
	_dS
) => {
	const intersection1diz4sx1qz8n5gAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!(
				_dOpt(d, "$schema", _dS) &&
				_dOpt(d, "precompile", intersectiong54i0p10hmq0xAllows)
			))
				return false
			for (const k in d) {
				switch (k) {
					case "$schema":
					case "precompile":
						continue
				}
				if (Object.prototype.hasOwnProperty.call(d, k)) return false
			}
			return true
		}
	)
	return [intersection1diz4sx1qz8n5gAllows]
})(intersectiong54i0p10hmq0x, dNO, dF, dOpt, dS)
var intersection167o7hi0utieig = /* @__PURE__ */ ((
	[intersectiong54i0p10hmq0xAllows],
	_dNO,
	_dF,
	_dOpt
) => {
	const unit4zvsui0k8q6ceAllows = /* @__PURE__ */ dU(true)
	const intersection167o7hi0utieigAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!(
				_dOpt(d, "precompile", intersectiong54i0p10hmq0xAllows) &&
				_dOpt(d, "aot", unit4zvsui0k8q6ceAllows)
			))
				return false
			for (const k in d) {
				switch (k) {
					case "precompile":
					case "aot":
						continue
				}
				if (Object.prototype.hasOwnProperty.call(d, k)) return false
			}
			return true
		}
	)
	return [intersection167o7hi0utieigAllows]
})(intersectiong54i0p10hmq0x, dNO, dF, dOpt)
var created0
var created1
var created2
var get0 = () => {
	return created0 === void 0 ?
			(created0 = (() => {
				const validator0 = interned("sdtswb1lun54p", () =>
					create15r7lpw136bc2a(intersectiond8f3to1ghxojd, "xk5i5k09")
				)
				return validator0
			})())
		:	created0
}
var get1 = () => {
	return created1 === void 0 ?
			(created1 = (() => {
				const validator0 = interned("946y9h113q447", () =>
					create15r7lpw136bc2a(intersection1diz4sx1qz8n5g, "ies2s002")
				)
				return validator0
			})())
		:	created1
}
var get2 = () => {
	return created2 === void 0 ?
			(created2 = (() => {
				const validator0 = interned("19jpmql1ws0ac7", () =>
					create15r7lpw136bc2a(intersection167o7hi0utieig, "19saua41")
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
	preset: { type: "string", values: "fastest|introspectable|smallest" },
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
				"Create validators lazily on first read instead of eagerly at module load (default false, true under optimize: 'speed')"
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
				"Optimize generated validators for 'size' (default, shared runtime checkers) or 'speed' (compiled per Type)"
		},
		optimizeErrors: {
			type: "string",
			enum: ["size", "speed"],
			description:
				"Optimize generated error paths for 'speed' or 'size' (defaults to optimize)"
		},
		preset: {
			type: "string",
			enum: ["fastest", "introspectable", "smallest"],
			description:
				"Named preset of defaults: 'fastest' compiles each validator for speed, created at its first call; 'smallest' is the default, sizes validators down and creates each as its module loads; 'introspectable' keeps all introspection members"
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
