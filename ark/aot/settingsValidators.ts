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
var reportsUndeclared = true
var marksFailedItems = true
var testsKeysIn = true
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
	readsCallErrors !== true ? p.slice()
	: p.length === 0 ? []
	: p.length === 1 ? [p[0]]
	: p.length === 2 ? [p[0], p[1]]
	: p.length === 3 ? [p[0], p[1], p[2]]
	: p.slice()
var emptyList = () => new Array()
var noPath = /* @__PURE__ */ emptyList()
var addIssue = (list, path, data, code, expected, message, text, stop) => {
	const issue = { code, path, data, expected, message }
	list.push(issue)
	if (callsSiteText === true) text?.(issue)
	return stopsAtFirst === true || (stop ? true : void 0)
}
var dotCache = /* @__PURE__ */ new Map()
var indexSegs = []
var segOf = (k, dot) => {
	if (reportsIndices && typeof k === "number")
		return k >= 0 && k < 64 ? (indexSegs[k] ??= `[${k}]`) : `[${k}]`
	if (typeof k === "string") {
		if (bracketsKeys) {
			let s = dotCache.get(k)
			if (s === void 0) {
				s = identifierMatcher.test(k) ? "." + k : `[${JSON.stringify(k)}]`
				if (dotCache.size < 256) dotCache.set(k, s)
			}
			return (
				dot ? s
				: s.charCodeAt(0) === 46 ? k
				: s
			)
		}
		return dot ? "." + k : k
	}
	return bracketsKeys ? `[${String(k)}]` : (dot ? "." : "") + String(k)
}
var tails = /* @__PURE__ */ new Map()
var missingTails = /* @__PURE__ */ new Map()
var tailOf = issue => {
	const expected = issue.expected
	if (expected === void 0) return " " + messageOf(issue)
	const cache = issue.code === "required" ? missingTails : tails
	let tail = cache.get(expected)
	if (tail === void 0) {
		tail = " " + messageOf(issue)
		if (cache.size < 256) cache.set(expected, tail)
	}
	return tail
}
var pathNode = s => ({
	s,
	i: void 0,
	k: void 0,
	c: void 0,
	e: void 0,
	r: false,
	l: "",
	n: ""
})
var rootPath = /* @__PURE__ */ pathNode("")
var pathNodes = 0
var addPathNode = (node, k, top) => {
	if (pathNodes >= 256) return
	let child
	if (typeof k === "string") {
		if (node.k && node.k.length >= 32) return
		child = pathNode(top ? segOf(k, false) : node.s + segOf(k, true))
		if (node.k) {
			node.k.push(k)
			node.c.push(child)
		} else {
			node.k = [k]
			node.c = [child]
		}
	} else if (typeof k === "number" && k >= 0 && k < 64 && k % 1 === 0) {
		child = pathNode(top ? segOf(k, false) : node.s + segOf(k, true))
		;(node.i ??= [])[k] = child
	} else return
	pathNodes++
	return child
}
var pathNodeOf = p => {
	let node = rootPath
	for (let j = 0; j < p.length; j++) {
		const k = p[j]
		let child
		if (typeof k === "string") {
			const keys = node.k
			if (keys !== void 0) {
				const n = keys.length
				let i = 0
				while (i < n && keys[i] !== k) i++
				if (i < n) child = node.c[i]
			}
		} else if (typeof k === "number" && node.i !== void 0 && k < node.i.length)
			child = node.i[k]
		if (!child && !(child = addPathNode(node, k, j === 0))) return
		node = child
	}
	return node
}
var summaryLines = []
var unkeptLine = {
	k: [],
	e: void 0,
	c: "predicate",
	m: void 0,
	b: void 0,
	t: ""
}
var linesOf =
	!readsCallErrors ?
		issues => issues.map(issueLineOf).join("\n")
	:	issues => {
			let out = ""
			let prev
			for (let idx = 0; idx < issues.length; idx++) {
				const issue = issues[idx]
				const p = issue.path
				const last = summaryLines[idx]
				if (
					last !== void 0 &&
					last.b === prev &&
					last.e === issue.expected &&
					last.c === issue.code &&
					(last.m === void 0 ?
						issue.message === void 0
					:	last.m === issue.message) &&
					last.k.length === p.length &&
					(listsUnions !== true || issue._l === void 0) &&
					(labelsValues !== true || issue._n === void 0)
				) {
					const k = last.k
					let j = 0
					for (; j < p.length; j++) {
						const key = p[j]
						if (typeof key === "number" ? key !== k[j] : k[j] !== key) break
					}
					if (j === p.length) {
						out = last.t
						prev = last
						continue
					}
				}
				if (
					(listsUnions === true && issue._l !== void 0) ||
					issue.message !== void 0
				) {
					if (idx) out += "\n"
					out += issueLineOf(issue)
				} else if (p.length) {
					const node = pathNodeOf(p)
					if (node) {
						const missing = issue.code === "required"
						if (
							node.e === void 0 ||
							node.e !== issue.expected ||
							node.r !== missing
						) {
							node.e = issue.expected
							node.r = missing
							node.l = node.s + tailOf(issue)
							node.n = "\n" + node.l
						}
						out += idx ? node.n : node.l
					} else {
						if (idx) out += "\n"
						out += segOf(p[0], false)
						for (let i = 1; i < p.length; i++) out += segOf(p[i], true)
						out += tailOf(issue)
					}
				} else {
					if (idx) out += "\n"
					out += messageOf(issue)
				}
				if (
					idx < 64 &&
					prev !== unkeptLine &&
					(listsUnions !== true || issue._l === void 0) &&
					(labelsValues !== true || issue._n === void 0)
				) {
					summaryLines[idx] = prev = {
						k: copyPath(p),
						e: issue.expected,
						c: issue.code,
						m: issue.message,
						b: prev,
						t: out
					}
				} else prev = unkeptLine
			}
			return out
		}
var onlyLineOf = issue => {
	const last = summaryLines[0]
	if (
		last === void 0 ||
		last.e !== issue.expected ||
		last.c !== issue.code ||
		last.m !== void 0 ||
		issue.message !== void 0 ||
		(listsUnions === true && issue._l !== void 0) ||
		(labelsValues === true && issue._n !== void 0)
	)
		return
	const p = issue.path
	const k = last.k
	if (k.length !== p.length) return
	for (let j = 0; j < p.length; j++) {
		const key = p[j]
		if (typeof key === "number" ? key !== k[j] : k[j] !== key) return
	}
	return last.t
}
var summaryOf = issues =>
	(readsCallErrors === true && issues.length === 1 && onlyLineOf(issues[0])) ||
	linesOf(issues)
var stopKey = Symbol.for("ark.s")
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
	constructor(data, at, apply) {
		this._p = at < 0 ? noPath : emptyList()
		this._a = apply
		this._d = data
		this._f = void 0
		this._j = at
		this[stopKey] = 0
	}
	/**
	 * @internal each issue in the order it was added, found when first read.
	 * Small enough that V8 inlines it where each failure adds its issue, rather
	 * than calling it (~2ns of each issue an Apply adds)
	 */
	get _() {
		return this._f ?? this._r()
	}
	/** @internal finds its issues, as when they're first read */
	_r() {
		const found = (this._f = emptyList())
		if (this._a && (this._a(this._d, this), !found.length))
			this._e(this._d, "predicate", "valid", "is invalid")
		return found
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
			this._f ?? (this._f = emptyList()),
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
var seeded = Ctx => {
	if (findsOnRead && readsCallErrors) {
		const seed = new Ctx(0, 0, () => true)
		seed._d = seed._j = void 0
		seed._f = []
		seed._p = []
		seed[stopKey] = 1
		const issue = {
			code: "domain",
			path: [],
			data: 0,
			expected: "",
			message: void 0
		}
		issue.data = issue.message = ""
		seed._1 = issue
	}
	return Ctx
}
var Issues = /* @__PURE__ */ seeded(
	readsErrors ?
		findsOnRead ?
			// named apart, as one bundle may hold both and a name is one class's
			class UnreadArkIssues {
				constructor(data, at, apply) {
					this._p = at < 0 ? noPath : emptyList()
					this._a = apply
					this._d = data
					this._f = void 0
					this._j = at
					this[stopKey] = 0
				}
				get _() {
					return this._f ?? this._r()
				}
				_r() {
					const found = (this._f = emptyList())
					if (this._a && (this._a(this._d, this), !found.length))
						this._e(this._d, "predicate", "valid", "is invalid")
					return found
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
						this._f ?? (this._f = emptyList()),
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
)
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
var issuesClass = () => Issues
var pathOf = issue => {
	const p = issue.path
	if (!p.length) return ""
	const node = pathNodeOf(p)
	if (node) return node.s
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
var leafV
var leafF
var leafM
var leaves = []
var isFinite = /* @__PURE__ */ (() => Number.isFinite)()
var dNO = v => !(v instanceof Object) && Object(v) !== v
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
var dFail = (v, fn, c, msg) =>
	isCtx(c) ? !c._e(v, "domain", "an object", msg) : dF(v, fn, c)
var dPure = (f, m) => ((f.m = m), (f.p = 1), f)
var isK = (k, v, t) =>
	k === 1 ? typeof v === "string"
	: k === 2 ? isFinite(v)
	: k === 3 ? v === true || v === false
	: k === 4 ? t(v)
	: k === 5 ? typeof v === "string" && v.length <= t._hi && v.length >= t._lo
	: typeof v === "number" && v <= t._hi && v >= t._lo
var dLeaf = (f, code, desc, k, m = desc) => {
	f.e = (v, c, msg) => f(v) || !c._e(v, code, desc, msg)
	if (k) {
		leaves[(f._k = k)] = f
		f._v = [, "", 0, true][k]
	}
	return dPure(f, m)
}
var lenMax = (n, u) => `at most ${n} ${u}${n === 1 ? "" : "s"}`
var lenMin = (n, u) => (n === 1 ? "non-empty" : `at least ${n} ${u}s`)
var primDesc = ["", "a string", "a number", "boolean"]
var readHeld
var readsOf = src => {
	const reads = []
	if (testsKeysIn) readHeld = void 0
	const p = /^(?:function[^(]*\()?\(?\s*([\w$]+)/.exec(src)?.[1]
	if (!p) return reads
	const re =
		testsKeysIn ?
			/([\w$]+)(?:\.([\w$]+)|\[("(?:\\.|[^"])*"|\d+)])|("(?:\\.|[^"])*")( *in\b)?/g
		:	/([\w$]+)(?:\.([\w$]+)|\[("(?:\\.|[^"])*"|\d+)])|"(?:\\.|[^"])*"/g
	for (let m; (m = re.exec(src));) {
		if (m[1] === p) reads.push(m[2] ?? JSON.parse(m[3]) + "")
		if (testsKeysIn && m[5])
			(readHeld ??= /* @__PURE__ */ new Set()).add(JSON.parse(m[4]))
	}
	return reads
}
var engine = /* @__PURE__ */ (() => {
	const plans = /* @__PURE__ */ new WeakMap()
	const isPure = fn => !!(fn.p || plans.get(fn)?.p)
	const isObj = t => !t.e && !t.t && (t.m ?? t.d) === void 0
	const r = fn => {
		if (fn._pre) return fn._pre()
		let map
		const found = []
		const reads = readsOf("" + fn)
		const box = JSON.parse(`{${reads.map(k => JSON.stringify(k) + ':""')}}`)
		const st = [box, found, map, probe, reads, 0]
		pr.unshift(st)
		try {
			for (let syms; ; syms = 1) {
				if (syms) map = st[2] = /* @__PURE__ */ new Map()
				let v
				for (const k of reads) box[k] = syms && (map.set((v = Symbol()), k), v)
				found.length = 0
				for (;;) {
					st[4] = reads.filter(k => box[k] === void 0)
					st[5] = 0
					leafF = box
					fn(box)
					leafF = leaves[leafF] ?? leafF
					if (leafF === box || !dF(leafV, leafF, leafM)) break
					box[found[found.length - 1][0]] = leafF._v
				}
				if (syms || st[5] === st[4].length) break
			}
		} finally {
			pr.shift()
		}
		const slots = {}
		const out = []
		for (const op of found) {
			const k = op[0]
			if (testsKeysIn && readHeld?.has(k) && !(op[2] & 17)) op[2] |= 1
			if (hasOwn(slots, k)) out[slots[k]] = op
			else slots[k] = out.push(op) - 1
		}
		for (const k in slots) if (hasOwn(slots, k)) out[slots[k]][0] = k
		return out
	}
	const pureOf = t => {
		const c = t._s ?? t
		if (!isPure(c) && isObj(c)) o(c)
		return isPure(c)
	}
	const o = fn => {
		let out = fn._o ?? plans.get(fn)
		if (out) return out
		const open = Object.isExtensible(fn)
		out = []
		if (open) fn._o = out
		else plans.set(fn, out)
		out.p = 0
		let pure = 1
		for (const op of r(fn)) {
			const [, t, f, ch] = op
			if (f & 8) pure = 0
			if (f & 64) {
				if (!(f & 48) || !pureOf(ch)) pure = 0
			} else if (!pureOf(t)) pure = 0
			else if (!t._el && !(appliesValues && t.t?.a)) {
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
	var d = (fn, data, ctx, msg, br) => {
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
		return (
			fn.e ? fn.e(data, ctx, msg)
			: (fn.m ?? fn.d) !== void 0 ? fn(data, ctx, msg)
			: a(fn, data, ctx, msg)
		)
	}
	const failOp = (op, k, v, ktag, ctx, path) => {
		const t = op[1]
		const f = op[2]
		path.push(k)
		const m = f & 12 ? op[4] : op[3]
		const ok =
			f & 64 ? t(v, ctx, void 0, false, op)
			: f & 4096 ? !!ao(op[5], v, ctx, m)
			: ktag && ktag < 4 ?
				!ctx._e(v, ktag === 3 ? "discriminant" : "domain", primDesc[ktag], m)
			: op[5] ? op[5](v, ctx, m)
			: d(t, v, ctx, m, 1)
		path.pop()
		return ok
	}
	var ao = (ops, data, ctx, msg, removed) => {
		if (dNO(data)) return !ctx._e(data, "domain", "an object", msg)
		const path = pathOf2(ctx)
		const len = ops.length
		let i = 0
		if (!Array.isArray(data)) {
			for (const k in data) {
				if (i >= len) {
					if (!reportsUndeclared || !removed) break
					if (!hasOwn(data, k)) continue
					path.push(k)
					const stop = ctx._e(data[k], "undeclared", removed)
					path.pop()
					if (stop) return false
					continue
				}
				if (k !== ops[i]) break
				const f = ops[i + 1]
				const t = ops[i + 2]
				i += 4
				const ktag = f >> 9
				const v = data[k]
				if (ktag) {
					if (isK(ktag, v, t)) continue
				} else if (i < len && f & 128 && t(v) === true) continue
				if (!failOp(ops[i - 1], k, v, ktag, ctx, path)) return false
			}
		}
		if (i === len) return true
		for (; i < len; i += 4) {
			const k = ops[i]
			const f = ops[i + 1]
			const t = ops[i + 2]
			const v = data[k]
			const ktag = f >> 9
			if (v === void 0 && !(k in data)) {
				if (f & 1) continue
				const op = ops[i + 3]
				path.push(k)
				const ok =
					f & 64 ?
						t(data, ctx, void 0, true, op)
					:	!ctx._e(data, "required", t.m ?? t.d ?? "an object", op[3] ?? t.s)
				path.pop()
				if (!ok) return false
				continue
			}
			if (ktag) {
				if (isK(ktag, v, t)) continue
			} else if (f & 128 && t(v) === true) continue
			if (!failOp(ops[i + 3], k, v, ktag, ctx, path)) return false
		}
		return reportsUndeclared && removed ? 2 : true
	}
	const a = (fn, data, ctx, msg) => !!ao(o(fn), data, ctx, msg)
	return { o, a, ao, d, p: pureOf, r }
})()
var dClosed = (fn, desc = 1) => {
	const removed = desc === 1 ? "removed" : desc
	let ops
	let ks
	fn.e = (data, ctx, msg) => {
		const list = (ops ??= engine.o(fn))
		const res = engine.ao(list, data, ctx, msg, removed)
		if (res !== 2) return res
		const keys = (ks ??= new Set(list))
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
var dErrors = (check, data, onFail, Ctx = issuesClass()) => {
	if (findsOnRead)
		data = new Ctx(data, void 0, (d, ctx) => engine.d(check, d, ctx))
	else {
		const errors = new Ctx()
		engine.d(check, data, errors)
		if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
		data = errors
	}
	return onFail ? onFail(data) : data
}
var dS = /* @__PURE__ */ dLeaf(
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
var dB = /* @__PURE__ */ dLeaf(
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
var dCheck = (code, description, test, missDesc) => {
	const f = (v, m) => (isTok(v) ? probe(v, f, 0, m) : !!test(v))
	return dLeaf(f, code, description, void 0, missDesc)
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
	const hiD = lenMax(hi, "character")
	const isFn = typeof test === "function"
	const noLen = (max ?? min) === void 0
	const t =
		isFn ? test
		: !noLen && test ? s => test.test(s)
		: void 0
	const f =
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
	return dPure(f, missDesc === 1 ? desc : (missDesc ?? "a string"))
}
var dSR = dStr
var dU = (value, description = printValue(value)) =>
	dUs([value], "unit", description)
var dUs = (
	values,
	code = "discriminant",
	description = describeValues(values)
) => {
	const a = values.length ? values[0] : pr
	const b = values.length > 1 ? values[1] : a
	const f =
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
}
var dOpt = (d, k, fn, m) => {
	const c = un(fn)
	return (pr.length > 0 && probeK(d, k, c, 1, m)) || !(k in d) || c(d[k])
}
var failArr
var failKey
var failIdx = 0
var elementFactsOf = c =>
	c.t ?
		[!(appliesValues && c.t.a) && engine.p(c)]
	:	[engine.p(c), c._k, c.e, c._o, c.m]
var arrCheck = (d, c, ctx, max, min, msg, facts = elementFactsOf(c)) => {
	if (!Array.isArray(d)) return !ctx._e(d, "proto", "an array", msg)
	const len = d.length
	if (len > max) return !ctx._e(d, "maxLength", lenMax(max, "item"), msg)
	if (len < min) return !ctx._e(d, "minLength", lenMin(min, "item"), msg)
	const pure = facts[0]
	const ktag = facts[1]
	let i = 0
	if (marksFailedItems) {
		if (pure && d === failArr && c === failKey) i = failIdx
		failArr = failKey = void 0
	}
	const path = pathOf2(ctx)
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
			: engine.d(c, v, ctx, void 0, 1)
		path.pop()
		if (!ok) return false
	}
	return true
}
var arrOpErr = (v, ctx, msg, miss, op) =>
	miss ?
		!ctx._e(v, "required", "an array", msg)
	:	arrCheck(v, op[3], ctx, op[4], op[5], msg, (op[6] ??= elementFactsOf(op[3])))
var coldAr = [
	(v, el, max, min) => pr.length > 0 && probe(v, arrOpErr, 96, el, max, min)
]
var dArB = (v, el, max, min) => {
	if (!Array.isArray(v)) return coldAr[0](v, el, max, min)
	const len = v.length
	if (len > max || len < min) return false
	for (let i = 0; i < len; i++) if (!el(v[i])) return false
	return true
}
var dOptA = (d, k, el, max, min) => {
	const c = un(el)
	return pr.length > 0 && probeK(d, k, arrOpErr, 97, c, max, min) ?
			true
		:	!(k in d) || dArB(d[k], c, max, min)
}
var dRec = val => {
	const c = un(val)
	const f = (d, ctx, msg) => {
		if (dNO(d)) return dFail(d, f, ctx, msg)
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
var intersectiongqk63p0smtqg6 = /* @__PURE__ */ (() => {
	const _dNO = dNO,
		_dF = dF,
		_dOpt = dOpt,
		_dB = dB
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
})()
var unionis1fix0xqqvx0 = [/* @__PURE__ */ dUs(["all", "first", "none"])]
var union1cwjybh0b65bdp = [/* @__PURE__ */ dUs(["always", false, true])]
var unionb8h75q1rtflk7 = [/* @__PURE__ */ dUs(["size", "speed"])]
var intersectionxvr4ag1qzk1pp = /* @__PURE__ */ (() => {
	const [unionb8h75q1rtflk7Allows] = unionb8h75q1rtflk7,
		_dNO = dNO,
		_dF = dF,
		_dOpt = dOpt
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
})()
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
var intersection1chfq8d0pvinwt = /* @__PURE__ */ (() => {
	const [union10qh8hv0vthz77Allows] = union10qh8hv0vthz77,
		[unit1fq849x03fp17uAllows] = unit1fq849x03fp17u,
		[union1b507ay1r7vryqAllows] = union1b507ay1r7vryq,
		[intersectiongqk63p0smtqg6Allows] = intersectiongqk63p0smtqg6,
		[unionis1fix0xqqvx0Allows] = unionis1fix0xqqvx0,
		[union1cwjybh0b65bdpAllows] = union1cwjybh0b65bdp,
		[unionb8h75q1rtflk7Allows] = unionb8h75q1rtflk7,
		[intersectionxvr4ag1qzk1ppAllows] = intersectionxvr4ag1qzk1pp,
		[intersectionelgucs0wiu7edAllows] = intersectionelgucs0wiu7ed,
		[intersectionoxrsvd11oeyj8Allows] = intersectionoxrsvd11oeyj8,
		[unionxpylfe0yu5fmgAllows] = unionxpylfe0yu5fmg,
		[intersectionjd279v0silg2mAllows] = intersectionjd279v0silg2m,
		[unionlye5i7004wy9aAllows] = unionlye5i7004wy9a,
		[intersectionfll4no1jjnvxoAllows] = intersectionfll4no1jjnvxo,
		_dNO = dNO,
		_dF = dF,
		_dOpt = dOpt,
		_dB = dB,
		_dOptA = dOptA,
		_dS = dS
	const unionvjz4oo181flpwAllows = /* @__PURE__ */ dUs(["large", false, true])
	const intersection1chfq8d0pvinwtAllows = /* @__PURE__ */ dClosed(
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
				_dOpt(d, "defers", unionvjz4oo181flpwAllows) &&
				_dOpt(d, "esm", _dB)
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
					case "esm":
						continue
				}
				if (Object.prototype.hasOwnProperty.call(d, k)) return false
			}
			return true
		}
	)
	return [intersection1chfq8d0pvinwtAllows]
})()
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
var intersectiong54i0p10hmq0x = /* @__PURE__ */ (() => {
	const [union10qh8hv0vthz77Allows] = union10qh8hv0vthz77,
		[unit1fq849x03fp17uAllows] = unit1fq849x03fp17u,
		[union1b507ay1r7vryqAllows] = union1b507ay1r7vryq,
		[intersectiongqk63p0smtqg6Allows] = intersectiongqk63p0smtqg6,
		[unionis1fix0xqqvx0Allows] = unionis1fix0xqqvx0,
		[union1cwjybh0b65bdpAllows] = union1cwjybh0b65bdp,
		[unionb8h75q1rtflk7Allows] = unionb8h75q1rtflk7,
		[intersectionxvr4ag1qzk1ppAllows] = intersectionxvr4ag1qzk1pp,
		[intersectionelgucs0wiu7edAllows] = intersectionelgucs0wiu7ed,
		[intersectionoxrsvd11oeyj8Allows] = intersectionoxrsvd11oeyj8,
		[unionxpylfe0yu5fmgAllows] = unionxpylfe0yu5fmg,
		[intersectionjd279v0silg2mAllows] = intersectionjd279v0silg2m,
		[unionlye5i7004wy9aAllows] = unionlye5i7004wy9a,
		[intersectionfll4no1jjnvxoAllows] = intersectionfll4no1jjnvxo,
		_dNO = dNO,
		_dF = dF,
		_dOpt = dOpt,
		_dB = dB,
		_dOptA = dOptA,
		_dS = dS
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
})()
var intersection1diz4sx1qz8n5g = /* @__PURE__ */ (() => {
	const [intersectiong54i0p10hmq0xAllows] = intersectiong54i0p10hmq0x,
		_dNO = dNO,
		_dF = dF,
		_dOpt = dOpt,
		_dS = dS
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
})()
var intersection167o7hi0utieig = /* @__PURE__ */ (() => {
	const [intersectiong54i0p10hmq0xAllows] = intersectiong54i0p10hmq0x,
		_dNO = dNO,
		_dF = dF,
		_dOpt = dOpt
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
})()
var created0
var created1
var created2
var get0 = () => {
	return created0 === void 0 ?
			(created0 = (() => {
				const validator0 = interned("17o996p0zoq51e", () =>
					create15r7lpw136bc2a(intersection1chfq8d0pvinwt, "1ysnopd1")
				)
				return validator0
			})())
		:	created0
}
var get1 = () => {
	return created1 === void 0 ?
			(created1 = (() => {
				const validator0 = interned("m324u31jyarp5", () =>
					create15r7lpw136bc2a(intersection1diz4sx1qz8n5g, "plecg413")
				)
				return validator0
			})())
		:	created1
}
var get2 = () => {
	return created2 === void 0 ?
			(created2 = (() => {
				const validator0 = interned("17vvnnm0eopvn6", () =>
					create15r7lpw136bc2a(intersection167o7hi0utieig, "1rbqgzq1")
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
	esm: { type: "boolean", values: "true|false" },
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
