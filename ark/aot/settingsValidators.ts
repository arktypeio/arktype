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
var swarSignMask = 2155905152 | 0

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
var pr = /* @__PURE__ */ (() => {
	const a = [null]
	a.pop()
	return a
})()
var dNO = v =>
	!(v instanceof Object) &&
	(v === null || (typeof v !== "object" && typeof v !== "function"))
var isCtx = c => !!c?._e
var isTok = v =>
	pr.length > 0 && (v === void 0 ? pr[0][4].length > 0 : pr[0][2].has(v))
var un = f => f._ ?? f.allows ?? f
var errCount = ctx => ctx.errN ?? ctx._.length
var pathOf2 = ctx => ctx._p ?? ctx.path
var isStop = ctx => !!(stopsAtFirst || ctx.failFast)
var probe = (v, target, flags = 0, ...extra) => {
	const s = pr[0]
	const k = v === void 0 ? s[4][s[5]++] : s[2].get(v)
	return k !== void 0 && !!s[1].push([k, target, flags, ...extra])
}
var probeK = (d, k, target, flags, ...extra) =>
	d === pr[0][0] && !!pr[0][1].push([k, target, flags, ...extra])
var dF = (v, fn, msg) => pr.length > 0 && pr[0][3](v, fn, 0, msg)
var coldF = [dF]
var dPure = (f, m, d) => ((f.m = m), (f.p = 1), d && (f.d = d), f)
var checkDate
var isK = (k, v, t) =>
	k === 1 ? typeof v === "string"
	: k === 2 ? Number.isFinite(v)
	: k === 3 ? v === true || v === false
	: k === 4 ? v instanceof Date && checkDate(v)
	: k === 5 ? typeof v === "string" && v.length <= t._hi && v.length >= t._lo
	: typeof v === "number" && v <= t._hi && v >= t._lo
var primById = {}
var dLeaf = (f, code, desc, k, idFn, m = desc) => {
	f.e = (v, c, msg) => (k ? isK(k, v) : f(v)) || !c._e(v, code, desc, msg)
	if (k) {
		f._k = k
		const id = idFn && /[\w$]+$/.exec("" + idFn)?.[0]
		if (id) primById[id] = f
	} else if (m === desc) f._u = [code, desc]
	return dPure(f, m)
}
var lenMax = (n, u) => `at most ${n} ${u}${n === 1 ? "" : "s"}`
var lenMin = (n, u) => (n === 1 ? "non-empty" : `at least ${n} ${u}s`)
var primJson = ["null", '""', "0", "true"]
var primDesc = ["", "a string", "a number", "boolean", "a Date"]
var primCodeOf = tag =>
	tag === 3 ? "discriminant"
	: tag === 4 ? "proto"
	: "domain"
var tokRe = /[\w$.]+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[()[,=]/g
var primOf = callee => {
	if (!callee) return
	const name = callee.slice(callee.lastIndexOf(".") + 1)
	return (
		primById[name] ??
		(name.charCodeAt(0) === 95 ? primById[name.slice(1)] : void 0)
	)
}
var engine = /* @__PURE__ */ (() => {
	const plans = /* @__PURE__ */ new WeakMap()
	const isPure = fn => !!(fn.p || plans.get(fn)?.p)
	const planOf = fn => {
		const raw = fn._sub ?? fn
		return !raw.e ? (raw._o ?? plans.get(raw)) : void 0
	}
	const isObj = t => !t.e && !t.t && (t.m ?? t.d) === void 0
	const probed = /* @__PURE__ */ new WeakMap()
	const r = fn => {
		let out = probed.get(fn)
		if (out) return out
		const toks = ("" + fn).match(tokRe) ?? []
		let i =
			toks[0] === "(" ? 1
			: toks[0] === "function" ? toks.indexOf("(") + 1
			: 0
		const p = toks[i]
		const pDot = p ? `${p}.` : ""
		const slots = {}
		const held = {}
		const pairs = []
		const unk = []
		let hr = ""
		let hk = ""
		let probeNeeded = !p
		out = []
		const add = (k, op, put) => {
			if (hasOwn(slots, k)) return
			slots[k] = out.push(op) - 1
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
					const s = c === 34 ? JSON.parse(t) : t.slice(1, -1)
					if (next === "in" && toks[i + 2] === p) {
						held[s] = 1
						i += 2
						continue
					}
					probeNeeded = true
					if ((prev === "[" || prev === ",") && toks[i - 2] === p)
						add(s, 0, prev === "[" ? 1 : void 0)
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
					dot < 0 && prev === "(" && next === ")" ? primOf(toks[i - 2]) : void 0
				add(k, prim ? [k, prim, 128 | (prim._k << 9)] : 0, 1)
			}
		}
		if (probeNeeded || unk.length || !out.length) {
			const box = pairs.length ? JSON.parse(`{${pairs}}`) : {}
			for (const k of unk) box[k] = void 0
			const map = /* @__PURE__ */ new Map()
			const found = []
			const st = [box, found, map, probe, unk, 0]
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
		for (const op of out) if (hasOwn(held, op[0]) && !(op[2] & 65)) op[2] |= 1
		probed.set(fn, out)
		return out
	}
	const o = fn => {
		let out = fn._o ?? plans.get(fn)
		if (out) return out
		out = r(fn)
		const ext = Object.isExtensible(fn)
		if (ext) fn._o = out
		else plans.set(fn, out)
		let pure = 1
		for (const op of out) {
			const f = op[2]
			if (f & 8) pure = 0
			const t = f & 64 ? f & 48 && op[3] : op[1]
			if (!t) pure = 0
			else {
				const raw = t._sub ?? t
				let rp = isPure(raw)
				if (!rp && isObj(raw) && !raw._o && !plans.has(raw)) {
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
	const failOp = (op, k, data, v, miss, ktag, ctx, path) => {
		const t = op[1]
		const f = op[2]
		path.push(k)
		let ok
		if (f & 64) ok = t(miss ? data : v, ctx, void 0, miss, op)
		else if (miss || (ktag && ktag < 5) || (f & 128 && t._u)) {
			const u = !miss && !ktag ? t._u : void 0
			const dom = u?.[2] && typeof v !== "string"
			ok = !ctx._e(
				miss ? data : v,
				miss ? "required"
				: ktag ? primCodeOf(ktag)
				: dom ? "domain"
				: u[0],
				miss ? (t.m ?? t.d ?? "an object")
				: ktag ? primDesc[ktag]
				: dom ? u[2]
				: u[1],
				miss ? (op[3] ?? t.s)
				: f & 12 ? op[4]
				: op[3]
			)
		} else {
			const m = f & 12 ? op[4] : op[3]
			const sub = !t.t ? planOf(t) : void 0
			ok =
				sub ? !!ao(sub, v, ctx, m)
				: !t.t && t.e ? t.e(v, ctx, m)
				: d(t, v, ctx, m, 1)
		}
		path.pop()
		return ok
	}
	const aoTail = (ops, data, ctx, path, i, removed) => {
		for (const len = ops.length; i < len; i++) {
			const op = ops[i]
			const k = op[0]
			const t = op[1]
			const f = op[2]
			const v = data[k]
			const miss = v === void 0 && !(k in data)
			const ktag = f >> 9
			if (miss) {
				if (f & 1) continue
			} else if (
				ktag ? isK(ktag, v, t)
				: f & 128 ? t(v)
				: !(f & 64) && isPure(t) && !(appliesValues && t.t?.a) && t(v)
			)
				continue
			if (!failOp(op, k, data, v, miss, ktag, ctx, path)) return false
		}
		return rejectsKeys && removed ? 2 : true
	}
	const ao = (ops, data, ctx, msg, removed) => {
		if (!(data instanceof Object) && dNO(data))
			return !ctx._e(data, "domain", "an object", msg)
		const path = pathOf2(ctx)
		const len = ops.length
		let i = 0
		if (!Array.isArray(data)) {
			for (const k in data) {
				if (i >= len) {
					if (!rejectsKeys || !removed) break
					if (!hasOwn(data, k)) continue
					path.push(k)
					const stop = ctx._e(data[k], "undeclared", removed)
					path.pop()
					if (stop) return false
					continue
				}
				const op = ops[i]
				if (k !== op[0]) break
				i++
				const t = op[1]
				const f = op[2]
				const ktag = f >> 9
				const v = data[k]
				if (
					ktag ? isK(ktag, v, t)
					: f & 128 ? t(v)
					: !(f & 64) && isPure(t) && !(appliesValues && t.t?.a) && t(v)
				)
					continue
				if (!failOp(op, k, data, v, false, ktag, ctx, path)) return false
			}
		}
		return i === len ? true : aoTail(ops, data, ctx, path, i, removed)
	}
	const a = (fn, data, ctx, msg) => !!ao(o(fn), data, ctx, msg)
	return { o, a, ao, d, p: isPure, g: planOf, r }
})()
var dClosed = (fn, desc = 1) => {
	const removed = desc === 1 ? "removed" : desc
	let ops
	let ks
	fn.e = (data, ctx, msg) => {
		const list = (ops ??= engine.o(fn))
		const res = engine.ao(list, data, ctx, msg, removed)
		if (res !== 2) return res
		const keys = (ks ??= new Set(list.map(op => op[0])))
		const path = pathOf2(ctx)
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
		if (!pr.length) return false
		return coldF[0](v, dS, m)
	},
	"domain",
	"a string",
	1,
	() => dS
)
var dB = /* @__PURE__ */ dLeaf(
	(v, m) => {
		if (v === true || v === false) return true
		if (v === void 0 || typeof v === "symbol")
			return pr.length > 0 && coldF[0](v, dB, m)
		return false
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
	const hi = max ?? Infinity
	const lo = min ?? 0
	const isFn = typeof test === "function"
	const t = isFn ? test : test && (s => test.test(s))
	const f =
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
	const bDesc = basisDesc === 1 ? desc : (basisDesc ?? "a string")
	let hiD
	let loD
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
	if (!t && basisDesc === void 0) {
		f._k = 5
		f._hi = hi
		f._lo = lo
	} else if (hi === Infinity && !lo && test)
		f._u = [isPred ? "predicate" : "pattern", desc, bDesc]
	return dPure(f, missDesc === 1 ? desc : (missDesc ?? "a string"))
}
var dSR = dStr
var dU = (value, description = printValue(value)) => {
	const f = (v, m) => {
		if (v === value) return true
		if (!pr.length) return false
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
				if (!pr.length) return false
				return coldF[0](v, f, m)
			}
		:	(v, m) => {
				if (values.includes(v)) return true
				if (!pr.length) return false
				return coldF[0](v, f, m)
			}
	return dLeaf(f, code, description)
}
var dOpt = (d, k, fn, m) =>
	pr.length > 0 && probeK(d, k, fn, 1, m) ? true : !(k in d) || fn(d[k])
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
	const raw = c._sub ?? c
	const pure = !(appliesValues && c.t?.a) && engine.p(raw)
	const hit = pure && d === failArr && key === failKey
	let i = hit ? failIdx : 0
	failArr = failKey = void 0
	const path = pathOf2(ctx)
	const nt = !c.t
	const ktag = nt ? raw._k : 0
	const co = nt && !raw.e ? engine.g(raw) : void 0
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
		path.push(i)
		const ok =
			ktag && ktag < 5 ? !ctx._e(v, primCodeOf(ktag), primDesc[ktag])
			: co ? !!engine.ao(co, v, ctx)
			: ce ? ce(v, ctx)
			: engine.d(c, v, ctx, void 0, 1)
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
	pr.length > 0 && probeK(d, k, arrOpErr, 97, el, max, min) ?
		true
	:	!(k in d) || arrCheck(d[k], el, void 0, max, min)
var dRec = val => {
	const c = un(val)
	const f = (d, ctx, msg) => {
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
var intersection1eshgd9058bhfj = /* @__PURE__ */ ((_dNO, _dF, _dOpt, _dB) => {
	const intersection1eshgd9058bhfjAllows = /* @__PURE__ */ dClosed(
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
	return [intersection1eshgd9058bhfjAllows]
})(dNO, dF, dOpt, dB)
var unionis1fix0xqqvx0 = [/* @__PURE__ */ dUs(["all", "first", "none"])]
var union1cwjybh0b65bdp = [/* @__PURE__ */ dUs(["always", false, true])]
var unionb8h75q1rtflk7 = [/* @__PURE__ */ dUs(["size", "speed"])]
var intersection8tsutd103ezwp = /* @__PURE__ */ ((
	[unionb8h75q1rtflk7Allows],
	_dNO,
	_dF,
	_dOpt
) => {
	const intersection1pynut417gz9ghAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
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
	const intersection8tsutd103ezwpAllows = /* @__PURE__ */ dRec(
		intersection1pynut417gz9ghAllows
	)
	return [intersection8tsutd103ezwpAllows]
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
var intersectionyjk2kx1d169p2 = /* @__PURE__ */ ((
	[union1bo9lkn01dlyk9Allows],
	[unit1fq849x03fp17uAllows],
	[union1b507ay1r7vryqAllows],
	[intersection1eshgd9058bhfjAllows],
	[unionis1fix0xqqvx0Allows],
	[union1cwjybh0b65bdpAllows],
	[unionb8h75q1rtflk7Allows],
	[intersection8tsutd103ezwpAllows],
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
	const intersectionyjk2kx1d169p2Allows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!(
				_dOpt(d, "preset", union1bo9lkn01dlyk9Allows) &&
				_dOpt(d, "runtime", unit1fq849x03fp17uAllows) &&
				_dOpt(d, "config", union1b507ay1r7vryqAllows) &&
				_dOpt(d, "members", intersection1eshgd9058bhfjAllows) &&
				_dOpt(d, "errors", unionis1fix0xqqvx0Allows) &&
				_dOpt(d, "mutatesInput", union1cwjybh0b65bdpAllows) &&
				_dOpt(d, "optimize", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "optimizeErrors", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "strategies", intersection8tsutd103ezwpAllows) &&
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
	return [intersectionyjk2kx1d169p2Allows]
})(
	union1bo9lkn01dlyk9,
	unit1fq849x03fp17u,
	union1b507ay1r7vryq,
	intersection1eshgd9058bhfj,
	unionis1fix0xqqvx0,
	union1cwjybh0b65bdp,
	unionb8h75q1rtflk7,
	intersection8tsutd103ezwp,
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
var intersection1qcez9r1dhipjo = /* @__PURE__ */ ((
	[union1bo9lkn01dlyk9Allows],
	[unit1fq849x03fp17uAllows],
	[union1b507ay1r7vryqAllows],
	[intersection1eshgd9058bhfjAllows],
	[unionis1fix0xqqvx0Allows],
	[union1cwjybh0b65bdpAllows],
	[unionb8h75q1rtflk7Allows],
	[intersection8tsutd103ezwpAllows],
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
	const intersection1qcez9r1dhipjoAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!(
				_dOpt(d, "preset", union1bo9lkn01dlyk9Allows) &&
				_dOpt(d, "runtime", unit1fq849x03fp17uAllows) &&
				_dOpt(d, "config", union1b507ay1r7vryqAllows) &&
				_dOpt(d, "members", intersection1eshgd9058bhfjAllows) &&
				_dOpt(d, "errors", unionis1fix0xqqvx0Allows) &&
				_dOpt(d, "mutatesInput", union1cwjybh0b65bdpAllows) &&
				_dOpt(d, "optimize", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "optimizeErrors", unionb8h75q1rtflk7Allows) &&
				_dOpt(d, "strategies", intersection8tsutd103ezwpAllows) &&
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
	return [intersection1qcez9r1dhipjoAllows]
})(
	union1bo9lkn01dlyk9,
	unit1fq849x03fp17u,
	union1b507ay1r7vryq,
	intersection1eshgd9058bhfj,
	unionis1fix0xqqvx0,
	union1cwjybh0b65bdp,
	unionb8h75q1rtflk7,
	intersection8tsutd103ezwp,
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
var intersection16vh4z70btijqa = /* @__PURE__ */ ((
	[intersection1qcez9r1dhipjoAllows],
	_dNO,
	_dF,
	_dOpt,
	_dS
) => {
	const intersection16vh4z70btijqaAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!(
				_dOpt(d, "$schema", _dS) &&
				_dOpt(d, "precompile", intersection1qcez9r1dhipjoAllows)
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
	return [intersection16vh4z70btijqaAllows]
})(intersection1qcez9r1dhipjo, dNO, dF, dOpt, dS)
var intersection1n4et5y1wlli6g = /* @__PURE__ */ ((
	[intersection1qcez9r1dhipjoAllows],
	_dNO,
	_dF,
	_dOpt
) => {
	const unit4zvsui0k8q6ceAllows = /* @__PURE__ */ dU(true)
	const intersection1n4et5y1wlli6gAllows = /* @__PURE__ */ dClosed(
		function _$d(d) {
			if (_dNO(d)) return _dF(d, _$d)
			if (!(
				_dOpt(d, "precompile", intersection1qcez9r1dhipjoAllows) &&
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
	return [intersection1n4et5y1wlli6gAllows]
})(intersection1qcez9r1dhipjo, dNO, dF, dOpt)
var created0
var created1
var created2
var get0 = () => {
	return created0 === void 0 ?
			(created0 = (() => {
				const validator0 = interned("1yiippn1xobcax", () =>
					create15r7lpw136bc2a(intersectionyjk2kx1d169p2, "18dcf491")
				)
				return validator0
			})())
		:	created0
}
var get1 = () => {
	return created1 === void 0 ?
			(created1 = (() => {
				const validator0 = interned("4nnywh168vr24", () =>
					create15r7lpw136bc2a(intersection16vh4z70btijqa, "hz4kc60k")
				)
				return validator0
			})())
		:	created1
}
var get2 = () => {
	return created2 === void 0 ?
			(created2 = (() => {
				const validator0 = interned("12plp9i04rr6my", () =>
					create15r7lpw136bc2a(intersection1n4et5y1wlli6g, "q1fvx50f")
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
