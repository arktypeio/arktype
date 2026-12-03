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
var defineValue = (o, k, value) =>
	Object.defineProperty(o, k, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	})

// ark/util/objectKinds.ts
var isArray = /* @__PURE__ */ (() => Array.isArray)()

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
var joinsKept = true
var readsContext = true
var readsIssues = true
var readsSummary = true
var readsErrors = true
var namesTraversalError = true
var mayDefineTraversalError = true
var findsOnRead = false
var stopsAtFirst = false

// ark/schema/shared/issues.ts
var ReadIssues = class {
	// assigned, as a target lowering class fields defines each with a helper
	constructor() {
		this._ = []
		this._p = []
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
		this._.push({ code, path: this._p.slice(), data, expected, message })
		if (callsSiteText) text?.(this._[this._.length - 1])
		return stopsAtFirst || void 0
	}
	/** @internal */
	_k(apply, data, key, ...missing) {
		this._p.push(key)
		const stops2 =
			missing.length && !(key in data) ?
				this._e(data, "required", ...missing)
			:	!apply(data[key], this)
		this._p.pop()
		return stops2
	}
}
var UnreadIssues = class {
	constructor(data, config, apply) {
		this._p = []
		this._a = apply
		this._d = data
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
	get count() {
		return this._.length
	}
	get issues() {
		return readsIssues ? serializableIssues(this._) : this._
	}
	_e(data, code, expected, message, text) {
		this._.push({ code, path: this._p.slice(), data, expected, message })
		if (callsSiteText) text?.(this._[this._.length - 1])
		return stopsAtFirst || void 0
	}
	_k(apply, data, key, ...missing) {
		this._p.push(key)
		const stops2 =
			missing.length && !(key in data) ?
				this._e(data, "required", ...missing)
			:	!apply(data[key], this)
		this._p.pop()
		return stops2
	}
}
var failsSite = (ctx, context, data) =>
	ctx._e(data, context.code, context.description, context.x, context.text)
var failsKeySite = (ctx, site, data, key) =>
	ctx._k(
		(value, ctx2) => !failsSite(ctx2, site.v ?? site, value),
		data,
		key,
		...missingTextOf(site.m)
	)
var missingTextOf = missing =>
	missing ? [missing.description, missing.x, missing.text] : []
var Issues =
	readsErrors ?
		findsOnRead ?
			// named apart, as one bundle may hold both and a name is one class's
			class UnreadArkIssues {
				constructor(data, config, apply) {
					this._p = []
					this._a = apply
					this._d = data
				}
				get _() {
					if (!this._f) {
						this._f = []
						if (this._a && (this._a(this._d, this), !this._f.length))
							this._e(this._d, "predicate", "valid", "is invalid")
					}
					return this._f
				}
				get count() {
					return this._.length
				}
				get issues() {
					return serializableIssues(this._)
				}
				_e(data, code, expected, message, text) {
					this._.push({ code, path: this._p.slice(), data, expected, message })
					if (callsSiteText) text?.(this._[this._.length - 1])
					return stopsAtFirst || void 0
				}
				_k(apply, data, key, ...missing) {
					this._p.push(key)
					const stops2 =
						missing.length && !(key in data) ?
							this._e(data, "required", ...missing)
						:	!apply(data[key], this)
					this._p.pop()
					return stops2
				}
				get summary() {
					let summary = ""
					for (const issue of this._)
						summary += (summary && "\n") + issueLineOf(issue)
					return summary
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
					throw Object.defineProperty(thrown, "arkErrors", { value: this })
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
				}
				get count() {
					return this._.length
				}
				get issues() {
					return serializableIssues(this._)
				}
				_e(data, code, expected, message, text) {
					this._.push({ code, path: this._p.slice(), data, expected, message })
					if (callsSiteText) text?.(this._[this._.length - 1])
					return stopsAtFirst || void 0
				}
				_k(apply, data, key, ...missing) {
					this._p.push(key)
					const stops2 =
						missing.length && !(key in data) ?
							this._e(data, "required", ...missing)
						:	!apply(data[key], this)
					this._p.pop()
					return stops2
				}
				get summary() {
					let summary = ""
					for (const issue of this._)
						summary += (summary && "\n") + issueLineOf(issue)
					return summary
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
					throw Object.defineProperty(thrown, "arkErrors", { value: this })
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
				let summary = ""
				for (const issue of this._)
					summary += (summary && "\n") + issueLineOf(issue)
				return summary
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
	return issues.toJSON ? issues : (
			Object.defineProperty(issues, "toJSON", issuesToJson)
		)
}
var foundErrors = (apply, data, onFail, Ctx = Issues) => {
	const errors = new Ctx()
	apply(data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return onFail ? onFail(errors) : errors
}
var mergeIssues = (errors, merged, prefix) => {
	for (const issue of merged.issues) {
		errors._.push(
			listsUnions && issue._m ?
				issue._m(prefix)
			:	movedIssue(issue, [...prefix, ...issue.path])
		)
	}
}
var codedIssue = issue => Object.defineProperty(issue, "_c", { value: 2 })
var notedAs = (issue, copy) =>
	labelsValues && issue._n !== void 0 ? labeledIssue(copy, issue._n)
	: listsUnions && writesText && issue._c ? codedIssue(copy)
	: copy
var movedIssue = (issue, path) =>
	notedAs(issue, {
		code: issue.code,
		path,
		data: issue.data,
		expected: issue.expected,
		message: issue.message
	})
var pathOf = issue => {
	let path = ""
	for (const k of issue.path) {
		path +=
			reportsIndices && typeof k === "number" ? `[${k}]`
			: bracketsKeys && !/^[$_a-z][\w$]*$/i.test(String(k)) ?
				`[${JSON.stringify(k) ?? String(k)}]`
			:	(path && ".") + String(k)
	}
	return path
}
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
	const defaultMessage = writesText || labelsValues ? messageOf(issue) : void 0
	const message =
		issue.message ??
		(writesText || labelsValues ? defaultMessage : messageOf(issue))
	const path =
		reportsIndices || bracketsKeys ? pathOf(issue) : issue.path.join(".")
	return (
		listsUnions && issue._l !== void 0 ? issue._l
		: labelsValues && isLabeledIssue(issue, message, defaultMessage) ?
			labeledPathOf(issue) + message
		: path ?
			path +
			((
				writesText &&
				!(message === "is invalid" && issue.expected === "valid") &&
				!message.startsWith(defaultMessage)
			) ?
				": "
			:	" ") +
			message
		:	message
	)
}
var messageOf = issue =>
	issue.expected !== void 0 ?
		"must be " +
		issue.expected +
		(issue.code === "required" ? " (was missing)" : "")
	: issue.code === "required" ? "is missing"
	: "is invalid"
var definedThrown
var ThrownIssues = /* @__PURE__ */ (() =>
	(definedThrown = class TraversalError extends Error {
		constructor(errors) {
			super(errors.summary)
			this.name = "TraversalError"
			Object.defineProperty(this, "arkErrors", { value: errors })
		}
	}))()
var labeledIssue = (issue, label) =>
	Object.defineProperty(issue, "_n", { value: label, configurable: true })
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
var TransformErrors = class _TransformErrors {
	// a function, so a check can rule out other values by typeof
	constructor(result, data) {
		const errors = Object.setPrototypeOf(() => {}, _TransformErrors.prototype)
		errors.entries = [{ reversedPath: [], result, data }]
		return errors
	}
	addTo(gathered, key) {
		if (key !== void 0)
			for (const entry of this.entries) entry.reversedPath.push(key)
		if (!gathered) return this
		gathered.entries.push(...this.entries)
		return gathered
	}
}
var copiedInPlace
var deletableKeysOf = data => [
	...Object.keys(data),
	...Object.getOwnPropertySymbols(data)
]
var copyOf = data => {
	if (isArray(data)) {
		const copy = Array.prototype.slice.call(data)
		const keys = Object.keys(data)
		return (
				keys.length !== copy.length ||
					keys[copy.length - 1] !== `${copy.length - 1}` ||
					Object.getOwnPropertySymbols(data).length
			) ?
				Object.defineProperties(
					copy,
					Object.getOwnPropertyDescriptors({ ...data })
				)
			:	copy
	}
	const prototype = Object.getPrototypeOf(data)
	if (prototype === Object.prototype) return { ...data }
	if (joinsKept && copiedInPlace?.has(data)) return data
	if (Object.prototype.toString.call(data) === "[object Object]")
		return Object.setPrototypeOf({ ...data }, prototype)
	if (joinsKept && copiedInPlace) {
		const copy = /* @__PURE__ */ Object.create(null)
		for (const k of deletableKeysOf(data)) copy[k] = data[k]
		copiedInPlace.set(copy, data)
		return copy
	}
	return data
}
var setOwnValue = (out, k, value) => {
	"use strict"
	if (k in out && !hasOwn(out, k)) defineValue(out, k, value)
	else out[k] = value
}

// ark/schema/shared/traversal.ts
var errorsOf = ctx => (ctx._errors ??= ctx.createErrors())
var receive = (ctx, data) => {
	ctx.recv = data
	ctx.recvAt = ctx.path.length
}
var transformsValid = ctx => ctx.branches.length === 0 && !ctx.chkOnly
var transformedInApply = (ctx, result) => {
	if (result instanceof TransformErrors) addMorphErrs(ctx, result)
}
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
	return Object.assign(data => inContext(context, () => t(data)), {
		assert: data => inContext(context, () => t.assert(data)),
		allows: data => inContext(context, () => t.allows(data)),
		// as the Type's, with its vendor's own members like _c, but validating in context
		"~standard": Object.defineProperties(
			{},
			{
				...Object.getOwnPropertyDescriptors(standard),
				validate: {
					value: (value, options) =>
						inContext(context, () => standard.validate(value, options)),
					enumerable: true
				}
			}
		)
	})
}
var addErrors = (ctx, errors) => {
	if (errors === ctx._errors) return
	const target = errorsOf(ctx)
	if (target._merge) target._merge(errors, ctx.path)
	else mergeIssues(target, errors, ctx.path)
}
var addMorphErrs = (ctx, errors, key) => {
	const { path, recv, recvAt } = ctx
	for (const { reversedPath, result, data } of errors.entries) {
		ctx.path = [...path]
		if (key !== void 0) ctx.path.push(key)
		for (let i = reversedPath.length - 1; i >= 0; i--)
			ctx.path.push(reversedPath[i])
		receive(ctx, data)
		addErrors(ctx, result)
	}
	ctx.path = path
	ctx.recv = recv
	ctx.recvAt = recvAt
}

// ark/schema/structure/shared.ts
var arrayIndexSource = `^(?:0|[1-9]\\d*)$`
var arrayIndexMatcher = /* @__PURE__ */ new RegExp(arrayIndexSource)
var maxArrayLength = 4294967295
var arrayPathKeyOf = k =>
	typeof k === "string" && arrayIndexMatcher.test(k) && +k < maxArrayLength ?
		+k
	:	k

// ark/type/checkers.ts
var transformedBy = ({ t }, data, ctx) =>
	!t ? data
	: t.c ? t(data, ctx)
	: t(data)
var holdingMorphs = (t, held) => {
	for (const checker of held) {
		t.e ??= checker.t?.e
		t.c ??= checker.t?.c
	}
	return t
}
var check = (code, description, test) => {
	const checker = (data, ctx) => test(data) || !failsAt(ctx, checker, data)
	checker.code = code
	checker.description = description
	checker.test = test
	return checker
}
var wrapping = (checker, also) =>
	Object.assign((data, ctx) => checker(data, ctx), checker, also)
var stringCheck = /* @__PURE__ */ check(
	"domain",
	"a string",
	data => typeof data === "string"
)
var numberCheck = /* @__PURE__ */ check("domain", "a number", data =>
	Number.isFinite(data)
)
var objectCheck = /* @__PURE__ */ check(
	"domain",
	"an object",
	data => data instanceof Object || Object(data) === data
)
var arrayCheck = /* @__PURE__ */ check("proto", "an array", data =>
	Array.isArray(data)
)
var moreThan = (
	rule,
	description = rule === 0 ? "positive" : `more than ${rule}`
) => check("min", description, data => data > rule)
var minLength = (
	rule,
	description = rule === 1 ? "non-empty" : `at least ${rule} characters`
) => check("minLength", description, data => data.length >= rule)
var divisor = (
	rule,
	description = rule === 2 ? "even" : `a multiple of ${rule}`
) => check("divisor", description, data => data % rule === 0)
var printValue = value =>
	typeof value === "string" ? JSON.stringify(value) : `${value}`
var listed = printed => {
	const last = printed.pop()
	return printed.length ? `${printed.join(", ")} or ${last}` : last
}
var describeValues = values => listed(values.map(printValue))
var unit = (value, description = printValue(value)) =>
	check("unit", description, data => data === value)
var booleanChecker = /* @__PURE__ */ check(
	"discriminant",
	"boolean",
	data => typeof data === "boolean"
)
var intersection = (
	basis,
	refinements,
	within,
	brief = basis ? basis.description : "present"
) => {
	const checker = (data, ctx) => {
		if (basis && !basis.test(data)) return !failsAt(ctx, basis, data)
		let passed = true
		for (const refinement of refinements) {
			if (!refinement.test(data)) {
				if (failsAt(ctx, refinement, data)) return false
				passed = false
			}
		}
		return !passed || !within || within(data, ctx)
	}
	checker.description = brief
	checker.t = within?.t
	return checker
}
var optional = (checker, ...value) => wrapping(checker, { o: 1, d: value })
var failsValue = (ctx, checker, data, k, value) =>
	ctx?._e ?
		appliesValues && checker.e ? checker.e(ctx, checker, value, k)
		: appliesValues && checker.t?.e ? checker.t.e(ctx, checker, value, k)
		: (!checker.t ||
				!(appliesValues && checker.a ?
					// as arktype, a value reading its ctx is applied once where
					// one only checks, as Allows does
					!ctx.chkOnly && checker.a(value, ctx, k)
				:	checker(value))) &&
			ctx._k(checker, data, k)
	:	!checker(value)
var props = declared => {
	const checker = (data, ctx) => {
		if (!objectCheck.test(data)) return !failsAt(ctx, objectCheck, data)
		for (const k in declared) {
			const prop = declared[k]
			const value = data[k]
			if (
				value === void 0 && !(k in data) ?
					// entered by the ctx, which fails a key missing from data as
					// required with what it's passed: what its checker holds for
					// it, the description it expects, the message it says and
					// what notes one that's its code's
					!prop.o &&
					(!ctx?._e ||
						ctx._k(prop, data, k, prop.description, prop.x, prop.text))
				:	failsValue(ctx, prop, data, k, value)
			)
				return false
		}
		return true
	}
	checker.description = objectCheck.description
	return checker
}
var closedProps = (declared, description = "removed") => {
	const removed = siteOf("undeclared", description)
	const walks = props(declared)
	const checker = (data, ctx) => {
		if (!objectCheck.test(data)) return !failsAt(ctx, objectCheck, data)
		if (!walks(data, ctx)) return false
		for (const k in data) {
			if (
				!hasOwn(declared, k) &&
				hasOwn(data, k) &&
				failsAtKey(ctx, removed, data, k)
			)
				return false
		}
		return true
	}
	checker.description = objectCheck.description
	return checker
}
var recordOf = value => {
	const checker = (data, ctx) => {
		if (!objectCheck.test(data)) return !failsAt(ctx, objectCheck, data)
		const isArray2 = Array.isArray(data)
		for (const k of Object.keys(data)) {
			const pathKey = isArray2 ? arrayPathKeyOf(k) : k
			if (failsValue(ctx, value, data, pathKey, data[k])) return false
		}
		return true
	}
	checker.description = objectCheck.description
	return checker
}
var holdsValue = (checker, data, k) =>
	checker.u ? data[k] !== void 0 : k in data
var keepDeclared = (declared, data, out) => {
	if (out !== data) {
		for (const k in declared)
			if (!hasOwn(out, k) && hasOwn(data, k)) setOwnValue(out, k, data[k])
	}
	return out
}
var writtenProps = (declared, changing, data) => {
	let out = data
	for (const k in changing) {
		const prop = changing[k]
		const holds = k in data
		const defaulted = prop.d
		const value = holds ? prop.t?.(data[k]) : defaulted?.[0]
		if (holds ? value !== void 0 && value !== data[k] : defaulted?.length) {
			if (out === data) out = copyOf(data)
			setOwnValue(out, k, value)
		}
	}
	return keepDeclared(declared, data, out)
}
var isDefaulted = ({ d, w }) => !!(w || d?.length)
var changingIn = declared => {
	const changing = {}
	for (const k in declared) {
		const { t, d, w } = declared[k]
		if (t || w || d?.length) changing[k] = declared[k]
	}
	return changing
}
var writtenValues = (declared, changing, data, values) => {
	let out = data
	let defaults = false
	for (const k in changing) {
		const checker = changing[k]
		if (!holdsValue(checker, data, k)) {
			defaults ||= isDefaulted(checker)
			continue
		}
		if (!checker.t) continue
		const value = values.transformed(checker.t, data[k], k)
		if (Object.is(value, data[k])) continue
		if (out === data) out = copyOf(data)
		setOwnValue(out, k, value)
	}
	if (defaults && !values.failed()) {
		for (const k in changing) {
			const checker = changing[k]
			if (holdsValue(checker, data, k) || !isDefaulted(checker)) continue
			if (out === data) out = copyOf(data)
			if (checker.w) values.defaulted(checker.w, out)
			else setOwnValue(out, k, checker.d[0])
		}
	}
	return keepDeclared(declared, data, out)
}
var deletes = (declared, data, out) => {
	for (const k of [
		...Object.keys(data),
		...Object.getOwnPropertySymbols(data)
	]) {
		if (hasOwn(declared, k)) continue
		if (out === data) out = copyOf(data)
		delete out[k]
	}
	return keepDeclared(declared, data, out)
}
var sitedKeeps = (declared, checkers, write, fallback) => (data, values) => {
	if (Object.getPrototypeOf(data) !== Object.prototype)
		return fallback(data, values)
	const out = write(data, checkers, values, copyOf)
	return keepDeclared(declared, data, out)
}
var sitedProps = (allows, declared, write, walks = props(declared)) => {
	const checkers = Object.values(declared)
	const checker = (data, ctx) =>
		!objectCheck.test(data) ? !failsAt(ctx, objectCheck, data)
		: ctx?._e ? walks(data, ctx)
		: allows(data, checkers)
	checker.description = objectCheck.description
	if (write) {
		const changing = changingIn(declared)
		const written = sitedKeeps(declared, checkers, write, data =>
			writtenProps(declared, changing, data)
		)
		checker.t = data => written(data)
	}
	return checker
}
var sited = (allows, declared, write, writes, removed, withCtx) => {
	const checker = sitedProps(
		allows,
		declared,
		0,
		removed ? closedProps(declared, removed) : void 0
	)
	if (!write) return checker
	const checkers = Object.values(declared)
	const changing = changingIn(declared)
	const fallback = (data, values) =>
		values ?
			writtenValues(declared, changing, data, values)
		:	writtenProps(declared, changing, data)
	const keeps = sitedKeeps(declared, checkers, write, fallback)
	const written = (data, values) =>
		writes < 3 ? keeps(data, values)
		: Object.getPrototypeOf(data) === Object.prototype ?
			write(data, checkers, values, copyOf)
		:	deletes(declared, data, fallback(data, values))
	checker.t =
		writes % 2 ?
			data => written(data)
		:	readingValues(
				(data, ctx) => {
					const values = writtenFor(ctx)
					try {
						return values.resolved(data, written(data, values))
					} finally {
						freed(values)
					}
				},
				checkers,
				withCtx
			)
	return checker
}
var elementsOf = element => (data, ctx) => {
	for (let i = 0; i < data.length; i++)
		if (failsValue(ctx, element, data, i, data[i])) return false
	return true
}
var Written = class {
	constructor(ctx) {
		this.ctx = ctx
		this.issues = ctx?.errN
		this.gathered = void 0
	}
	gather(errors, k) {
		if (this.ctx) addMorphErrs(this.ctx, errors, k)
		else this.gathered = errors.addTo(this.gathered, k)
	}
	failed() {
		return this.gathered ?? this.ctx?.errN > this.issues
	}
	// what a t returns of out where a value failed: with no ctx, what failed
	resolved(data, out) {
		return this.gathered ?? (this.ctx?.errN > this.issues ? data : out)
	}
	transformed(t, value, k) {
		let result
		if (t.c) {
			this.ctx.path.push(k)
			result = t(value, this.ctx)
			this.ctx.path.pop()
		} else result = t(value)
		if (result === value || !(result instanceof TransformErrors)) return result
		this.gather(result, k)
		return value
	}
	defaulted(write, out) {
		const written = write(out, this.ctx)
		if (written !== out) this.gather(written)
	}
}
var writtenAtDepth = []
var depth = 0
var writtenFor = ctx => {
	if (ctx) return new Written(ctx)
	const values = (writtenAtDepth[depth] ??= new Written())
	depth++
	return values
}
var freed = values => {
	if (values.ctx) return
	depth--
	values.gathered = void 0
}
var readingValues = (t, held, withCtx) => {
	if (withCtx || held.some(({ w }) => w?.length === 2)) t.c = 1
	if (held.some(({ w }) => w)) t.e = applyMorphAt
	return holdingMorphs(t, held)
}
var applyMorphAt = (ctx, checker, value, k) => {
	ctx.path.push(k)
	const passes =
		(
			transformsValid(ctx) &&
			(checker.a ? checker.a(value, ctx) : checker(value))
		) ?
			(transformedInApply(ctx, transformedBy(checker, value, ctx)), true)
		:	checker(value, ctx)
	ctx.path.pop()
	return !passes
}
var units = (
	values,
	code = "discriminant",
	description = describeValues(values)
) => check(code, description, data => values.includes(data))
var describeDomains = cases =>
	listed(
		Object.keys(cases).map(domain => {
			const branch = cases[domain]
			return (
				branch !== 1 ? `${branch.description}`
				: domain === "undefined" || domain === "null" ? domain
				: `${domain === "object" ? "an" : "a"} ${domain}`
			)
		})
	)
var domains = (cases, description = describeDomains(cases), fails) => {
	const site = { code: "discriminant", description }
	const caseOf = data =>
		cases[
			data === null ? "null"
			: typeof data === "function" ? "object"
			: typeof data
		]
	const checker = (data, ctx) => {
		const branch = caseOf(data)
		return branch ?
				branch === 1 || branch(data, ctx)
			:	!failsAt(ctx, site, data)
	}
	checker.description = description
	if (transformsBranches && Object.values(cases).some(branch => branch.t)) {
		checker.t =
			failsInBranches && fails ?
				fails(caseOf, Object.values(cases))
			:	data => caseOf(data).t?.(data) ?? data
	}
	return checker
}

// ark/type/runtime.ts
var freeze = /* @__PURE__ */ (() => Object.freeze)()
var withContextOf2 = (validator, context) =>
	readsContext ? withContextOf(validator, context) : validator
var siteOf = (code, description, message) => ({ code, description, x: message })
var failsAt = (ctx, site, data) => !ctx?._e || failsSite(ctx, site, data)
var failsAtKey = (ctx, site, data, key) =>
	!ctx?._e || failsKeySite(ctx, site, data, key)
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
var intersectionj0sv370oqte88 = [
	/* @__PURE__ */ sited(
		(data, checkers) => {
			if (
				("assert" in data && !booleanChecker(data.assert)) ||
				("meta" in data && !booleanChecker(data.meta)) ||
				("~standard" in data && !booleanChecker(data["~standard"])) ||
				("methods" in data && !booleanChecker(data.methods)) ||
				("withContext" in data && !booleanChecker(data.withContext)) ||
				("expression" in data && !booleanChecker(data.expression)) ||
				("description" in data && !booleanChecker(data.description)) ||
				("json" in data && !booleanChecker(data.json)) ||
				("toJSON" in data && !booleanChecker(data.toJSON)) ||
				("toJsonSchema" in data && !booleanChecker(data.toJsonSchema)) ||
				("~standard.jsonSchema" in data &&
					!booleanChecker(data["~standard.jsonSchema"]))
			)
				return false
			for (const k in data)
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
						break
					default:
						if (Object.prototype.hasOwnProperty.call(data, k)) return false
				}
			return true
		},
		{
			assert: /* @__PURE__ */ optional(booleanChecker),
			meta: /* @__PURE__ */ optional(booleanChecker),
			"~standard": /* @__PURE__ */ optional(booleanChecker),
			methods: /* @__PURE__ */ optional(booleanChecker),
			withContext: /* @__PURE__ */ optional(booleanChecker),
			expression: /* @__PURE__ */ optional(booleanChecker),
			description: /* @__PURE__ */ optional(booleanChecker),
			json: /* @__PURE__ */ optional(booleanChecker),
			toJSON: /* @__PURE__ */ optional(booleanChecker),
			toJsonSchema: /* @__PURE__ */ optional(booleanChecker),
			"~standard.jsonSchema": /* @__PURE__ */ optional(booleanChecker)
		},
		0,
		0,
		"removed"
	)
]
var intersectionielnw11y5lwhc = /* @__PURE__ */ (([
	intersectionj0sv370oqte88Allows
]) => {
	const intersectionielnw11y5lwhcAllows = /* @__PURE__ */ sited(
		(data, checkers) => {
			if (
				("preset" in data && !checkers[0](data.preset)) ||
				("runtime" in data && !checkers[1](data.runtime)) ||
				("config" in data && !checkers[2](data.config)) ||
				("members" in data && !checkers[3](data.members)) ||
				("errors" in data && !checkers[4](data.errors)) ||
				("mutatesInput" in data && !checkers[5](data.mutatesInput)) ||
				("optimize" in data && !checkers[6](data.optimize)) ||
				("optimizeErrors" in data && !checkers[6](data.optimizeErrors)) ||
				("strategies" in data && !checkers[8](data.strategies)) ||
				("schemas" in data && !checkers[9](data.schemas)) ||
				("jsonInput" in data && !booleanChecker(data.jsonInput)) ||
				("bakedLimit" in data && !checkers[11](data.bakedLimit)) ||
				("freeze" in data && !booleanChecker(data.freeze)) ||
				("lazy" in data && !booleanChecker(data.lazy)) ||
				("creationChecks" in data && !checkers[14](data.creationChecks)) ||
				("shadow" in data && !booleanChecker(data.shadow)) ||
				("prune" in data && !booleanChecker(data.prune)) ||
				("allowUnsafe" in data && !booleanChecker(data.allowUnsafe)) ||
				("droppedNarrow" in data && !booleanChecker(data.droppedNarrow)) ||
				("conditions" in data && !checkers[19](data.conditions)) ||
				("tsconfig" in data && !checkers[20](data.tsconfig)) ||
				("checker" in data && !checkers[21](data.checker)) ||
				("dependencies" in data && !checkers[22](data.dependencies)) ||
				("cwd" in data && !checkers[20](data.cwd)) ||
				("inline" in data && !booleanChecker(data.inline)) ||
				("declare" in data && !booleanChecker(data.declare)) ||
				("defers" in data && !checkers[26](data.defers))
			)
				return false
			for (const k in data)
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
						break
					default:
						if (Object.prototype.hasOwnProperty.call(data, k)) return false
				}
			return true
		},
		{
			preset: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["introspectable", "smallest"])
			),
			runtime: /* @__PURE__ */ optional(/* @__PURE__ */ unit("arktype")),
			config: /* @__PURE__ */ optional(
				/* @__PURE__ */ domains(
					{
						string: /* @__PURE__ */ intersection(
							/* @__PURE__ */ check(
								"domain",
								"a module path or false",
								stringCheck.test
							),
							[/* @__PURE__ */ minLength(1, "a module path or false")],
							void 0,
							"a string"
						),
						boolean: /* @__PURE__ */ unit(false, "a module path or false")
					},
					"a module path or false"
				)
			),
			members: /* @__PURE__ */ optional(intersectionj0sv370oqte88Allows),
			errors: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["all", "first", "none"])
			),
			mutatesInput: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["always", false, true])
			),
			optimize: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["size", "speed"])
			),
			optimizeErrors: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["size", "speed"])
			),
			strategies: /* @__PURE__ */ optional(
				/* @__PURE__ */ recordOf(
					/* @__PURE__ */ closedProps({
						optimize: /* @__PURE__ */ optional(
							/* @__PURE__ */ units(["size", "speed"])
						)
					})
				)
			),
			schemas: /* @__PURE__ */ optional(
				/* @__PURE__ */ recordOf(
					/* @__PURE__ */ intersection(stringCheck, [
						/* @__PURE__ */ minLength(1)
					])
				)
			),
			jsonInput: /* @__PURE__ */ optional(booleanChecker),
			bakedLimit: /* @__PURE__ */ optional(
				/* @__PURE__ */ intersection(
					/* @__PURE__ */ check(
						"domain",
						"the characters a site's baked introspection may total",
						numberCheck.test
					),
					[
						/* @__PURE__ */ divisor(
							1,
							"the characters a site's baked introspection may total"
						),
						/* @__PURE__ */ moreThan(
							0,
							"the characters a site's baked introspection may total"
						)
					],
					void 0,
					"a number"
				)
			),
			freeze: /* @__PURE__ */ optional(booleanChecker),
			lazy: /* @__PURE__ */ optional(booleanChecker),
			creationChecks: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["helpers", "none", "types"])
			),
			shadow: /* @__PURE__ */ optional(booleanChecker),
			prune: /* @__PURE__ */ optional(booleanChecker),
			allowUnsafe: /* @__PURE__ */ optional(booleanChecker),
			droppedNarrow: /* @__PURE__ */ optional(booleanChecker),
			conditions: /* @__PURE__ */ optional(
				/* @__PURE__ */ intersection(
					arrayCheck,
					[],
					/* @__PURE__ */ elementsOf(stringCheck)
				)
			),
			tsconfig: /* @__PURE__ */ optional(
				/* @__PURE__ */ intersection(
					/* @__PURE__ */ check("domain", "a path", stringCheck.test),
					[/* @__PURE__ */ minLength(1, "a path")],
					void 0,
					"a string"
				)
			),
			checker: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["tsgo", "tsjs", "tsrs"])
			),
			dependencies: /* @__PURE__ */ optional(
				/* @__PURE__ */ recordOf(/* @__PURE__ */ units(["aot", "arktype"]))
			),
			cwd: /* @__PURE__ */ optional(
				/* @__PURE__ */ intersection(
					/* @__PURE__ */ check("domain", "a path", stringCheck.test),
					[/* @__PURE__ */ minLength(1, "a path")],
					void 0,
					"a string"
				)
			),
			inline: /* @__PURE__ */ optional(booleanChecker),
			declare: /* @__PURE__ */ optional(booleanChecker),
			defers: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["large", false, true])
			)
		},
		0,
		0,
		"removed"
	)
	return [intersectionielnw11y5lwhcAllows]
})(intersectionj0sv370oqte88)
var create1q5hta0h0lh5t = ([allows], id, holes = []) => {
	const validator = (data, pipedFromCtx, onFail) =>
		allows(data) ?
			(allows.t?.(data) ?? data)
		:	foundErrors(
				allows,
				data,
				pipedFromCtx ? errors => pipedFromCtx.piped(errors) : onFail
			)
	validator.allows = freeze(allows)
	validator.withContext = freeze(context => withContextOf2(validator, context))
	return holdHoles(freeze(validator), id, holes)
}
var intersection1wq6sd31bdhaey = /* @__PURE__ */ (([
	intersectionj0sv370oqte88Allows
]) => {
	const intersection1wq6sd31bdhaeyAllows = /* @__PURE__ */ sited(
		(data, checkers) => {
			if (
				("preset" in data && !checkers[0](data.preset)) ||
				("runtime" in data && !checkers[1](data.runtime)) ||
				("config" in data && !checkers[2](data.config)) ||
				("members" in data && !checkers[3](data.members)) ||
				("errors" in data && !checkers[4](data.errors)) ||
				("mutatesInput" in data && !checkers[5](data.mutatesInput)) ||
				("optimize" in data && !checkers[6](data.optimize)) ||
				("optimizeErrors" in data && !checkers[6](data.optimizeErrors)) ||
				("strategies" in data && !checkers[8](data.strategies)) ||
				("schemas" in data && !checkers[9](data.schemas)) ||
				("jsonInput" in data && !booleanChecker(data.jsonInput)) ||
				("bakedLimit" in data && !checkers[11](data.bakedLimit)) ||
				("freeze" in data && !booleanChecker(data.freeze)) ||
				("lazy" in data && !booleanChecker(data.lazy)) ||
				("creationChecks" in data && !checkers[14](data.creationChecks)) ||
				("shadow" in data && !booleanChecker(data.shadow)) ||
				("prune" in data && !booleanChecker(data.prune)) ||
				("allowUnsafe" in data && !booleanChecker(data.allowUnsafe)) ||
				("droppedNarrow" in data && !booleanChecker(data.droppedNarrow)) ||
				("conditions" in data && !checkers[19](data.conditions)) ||
				("tsconfig" in data && !checkers[20](data.tsconfig)) ||
				("checker" in data && !checkers[21](data.checker)) ||
				("dependencies" in data && !checkers[22](data.dependencies))
			)
				return false
			for (const k in data)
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
						break
					default:
						if (Object.prototype.hasOwnProperty.call(data, k)) return false
				}
			return true
		},
		{
			preset: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["introspectable", "smallest"])
			),
			runtime: /* @__PURE__ */ optional(/* @__PURE__ */ unit("arktype")),
			config: /* @__PURE__ */ optional(
				/* @__PURE__ */ domains(
					{
						string: /* @__PURE__ */ intersection(
							/* @__PURE__ */ check(
								"domain",
								"a module path or false",
								stringCheck.test
							),
							[/* @__PURE__ */ minLength(1, "a module path or false")],
							void 0,
							"a string"
						),
						boolean: /* @__PURE__ */ unit(false, "a module path or false")
					},
					"a module path or false"
				)
			),
			members: /* @__PURE__ */ optional(intersectionj0sv370oqte88Allows),
			errors: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["all", "first", "none"])
			),
			mutatesInput: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["always", false, true])
			),
			optimize: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["size", "speed"])
			),
			optimizeErrors: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["size", "speed"])
			),
			strategies: /* @__PURE__ */ optional(
				/* @__PURE__ */ recordOf(
					/* @__PURE__ */ closedProps({
						optimize: /* @__PURE__ */ optional(
							/* @__PURE__ */ units(["size", "speed"])
						)
					})
				)
			),
			schemas: /* @__PURE__ */ optional(
				/* @__PURE__ */ recordOf(
					/* @__PURE__ */ intersection(stringCheck, [
						/* @__PURE__ */ minLength(1)
					])
				)
			),
			jsonInput: /* @__PURE__ */ optional(booleanChecker),
			bakedLimit: /* @__PURE__ */ optional(
				/* @__PURE__ */ intersection(
					/* @__PURE__ */ check(
						"domain",
						"the characters a site's baked introspection may total",
						numberCheck.test
					),
					[
						/* @__PURE__ */ divisor(
							1,
							"the characters a site's baked introspection may total"
						),
						/* @__PURE__ */ moreThan(
							0,
							"the characters a site's baked introspection may total"
						)
					],
					void 0,
					"a number"
				)
			),
			freeze: /* @__PURE__ */ optional(booleanChecker),
			lazy: /* @__PURE__ */ optional(booleanChecker),
			creationChecks: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["helpers", "none", "types"])
			),
			shadow: /* @__PURE__ */ optional(booleanChecker),
			prune: /* @__PURE__ */ optional(booleanChecker),
			allowUnsafe: /* @__PURE__ */ optional(booleanChecker),
			droppedNarrow: /* @__PURE__ */ optional(booleanChecker),
			conditions: /* @__PURE__ */ optional(
				/* @__PURE__ */ intersection(
					arrayCheck,
					[],
					/* @__PURE__ */ elementsOf(stringCheck)
				)
			),
			tsconfig: /* @__PURE__ */ optional(
				/* @__PURE__ */ intersection(
					/* @__PURE__ */ check("domain", "a path", stringCheck.test),
					[/* @__PURE__ */ minLength(1, "a path")],
					void 0,
					"a string"
				)
			),
			checker: /* @__PURE__ */ optional(
				/* @__PURE__ */ units(["tsgo", "tsjs", "tsrs"])
			),
			dependencies: /* @__PURE__ */ optional(
				/* @__PURE__ */ recordOf(/* @__PURE__ */ units(["aot", "arktype"]))
			)
		},
		0,
		0,
		"removed"
	)
	return [intersection1wq6sd31bdhaeyAllows]
})(intersectionj0sv370oqte88)
var intersection128xenx0krshz5 = /* @__PURE__ */ (([
	intersection1wq6sd31bdhaeyAllows
]) => {
	const intersection128xenx0krshz5Allows = /* @__PURE__ */ closedProps({
		$schema: /* @__PURE__ */ optional(stringCheck),
		precompile: /* @__PURE__ */ optional(intersection1wq6sd31bdhaeyAllows)
	})
	return [intersection128xenx0krshz5Allows]
})(intersection1wq6sd31bdhaey)
var intersection1w95fmx179ztfg = /* @__PURE__ */ (([
	intersection1wq6sd31bdhaeyAllows
]) => {
	const intersection1w95fmx179ztfgAllows = /* @__PURE__ */ closedProps({
		precompile: /* @__PURE__ */ optional(intersection1wq6sd31bdhaeyAllows),
		aot: /* @__PURE__ */ optional(/* @__PURE__ */ unit(true))
	})
	return [intersection1w95fmx179ztfgAllows]
})(intersection1wq6sd31bdhaey)
var created0
var created1
var created2
var get0 = () => {
	return created0 === void 0 ?
			(created0 = (() => {
				const validator0 = interned("7znfwj0oli572", () =>
					create1q5hta0h0lh5t(intersectionielnw11y5lwhc, "12wu7wd0")
				)
				return validator0
			})())
		:	created0
}
var get1 = () => {
	return created1 === void 0 ?
			(created1 = (() => {
				const validator0 = interned("1il4diq04vpcb0", () =>
					create1q5hta0h0lh5t(intersection128xenx0krshz5, "ixdf2s01")
				)
				return validator0
			})())
		:	created1
}
var get2 = () => {
	return created2 === void 0 ?
			(created2 = (() => {
				const validator0 = interned("1rcn1600dd67q5", () =>
					create1q5hta0h0lh5t(intersection1w95fmx179ztfg, "1b6rquc1")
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
