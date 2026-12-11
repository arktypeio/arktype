import { defineProperty, type array } from "@ark/util"
import type { ArkErrorCode } from "./errors.ts"
import type {
	ArkIssue,
	CompactApply,
	FailureContext,
	FailureSite,
	IssueJson,
	MissingText,
	ReadableIssue,
	SiteContext
} from "./issues.ts"
import {
	bracketsKeys,
	callsSiteText,
	labelsValues,
	listsUnions,
	mayDefineTraversalError,
	namesTraversalError,
	readsErrors,
	readsIssues,
	readsSummary,
	reportsIndices,
	stopsAtFirst,
	traversesUnions,
	writesText
} from "./issueFeatures.ts"

type WrittenIssue = ArkIssue & { message: string }

type Keyed = Record<PropertyKey, unknown>

type ContextPath = {
	_p?: PropertyKey[]
	path?: PropertyKey[]
}

const idxStr = /* @__PURE__ */ Array.from({ length: 64 }, (_, i) => `[${i}]`)
const firstIdentMap = /* @__PURE__ */ new Map<string, string>()
const dotIdentMap = /* @__PURE__ */ new Map<string, string>()
const expMsgCache = /* @__PURE__ */ new Map<string, string>()
const expMissCache = /* @__PURE__ */ new Map<string, string>()
const msgCache = /* @__PURE__ */ new Map<string, string>()
const msgMissCache = /* @__PURE__ */ new Map<string, string>()

const firstKeyOf = (k: string): string => {
	if (!bracketsKeys) return k
	let v = firstIdentMap.get(k)
	if (v === undefined) {
		v = identMatcher.test(k) ? k : `[${JSON.stringify(k)}]`
		if (firstIdentMap.size < 4096) firstIdentMap.set(k, v)
	}
	return v
}

const dotKeyOf = (k: string): string => {
	if (!bracketsKeys) return "." + k
	let v = dotIdentMap.get(k)
	if (v === undefined) {
		v = identMatcher.test(k) ? "." + k : `[${JSON.stringify(k)}]`
		if (dotIdentMap.size < 4096) dotIdentMap.set(k, v)
	}
	return v
}

const expSuffixOf = (exp: string, req: boolean): string => {
	const m = req ? expMissCache : expMsgCache
	let v = m.get(exp)
	if (v === undefined) {
		v = req ? ` must be ${exp} (was missing)` : ` must be ${exp}`
		if (m.size < 2048) m.set(exp, v)
	}
	return v
}

const summaryOf = (issues: readonly ArkIssue[]): string => {
	let out = ""
	for (let idx = 0; idx < issues.length; idx++) {
		if (idx) out += "\n"
		const issue = issues[idx]
		if (
			(listsUnions && issue._l !== undefined) ||
			issue.message !== undefined
		) {
			out += issueLineOf(issue)
			continue
		}
		const p = issue.path
		const plen = p.length
		if (plen) {
			const k0 = p[0]
			out +=
				typeof k0 === "string" ? firstKeyOf(k0)
				: reportsIndices && typeof k0 === "number" ? (idxStr[k0] ?? `[${k0}]`)
				: `[${String(k0)}]`
			for (let i = 1; i < plen; i++) {
				const k = p[i]
				out +=
					typeof k === "string" ? dotKeyOf(k)
					: reportsIndices && typeof k === "number" ? (idxStr[k] ?? `[${k}]`)
					: `[${String(k)}]`
			}
			const exp = issue.expected
			out +=
				exp !== undefined ? expSuffixOf(exp, issue.code === "required")
				: issue.code === "required" ? " is missing"
				: " is invalid"
		} else out += messageOf(issue)
	}
	return out
}

// in place of issues.ts, written for size, whose tiers it's chosen from as issues.ts's are
const copyPath = (p: readonly PropertyKey[]): PropertyKey[] => {
	const n = p.length
	return n === 0 ? []
		: n === 1 ? [p[0]]
		: n === 2 ? [p[0], p[1]]
		: n === 3 ? [p[0], p[1], p[2]]
		: n === 4 ? [p[0], p[1], p[2], p[3]]
		: p.slice()
}

const copyPathWith = (
	p: readonly PropertyKey[],
	k: PropertyKey
): PropertyKey[] => {
	const n = p.length
	return n === 0 ? [k]
		: n === 1 ? [p[0], k]
		: n === 2 ? [p[0], p[1], k]
		: n === 3 ? [p[0], p[1], p[2], k]
		: n === 4 ? [p[0], p[1], p[2], p[3], k]
		: [...p, k]
}

const pushVal = (
	ctx: ReadIssues,
	value: unknown,
	key: PropertyKey,
	code: ArkErrorCode,
	expected?: string,
	message?: string,
	text?: SiteContext["text"]
): true | undefined => {
	const issue: ArkIssue = {
		code,
		path: copyPathWith(ctx._p, key),
		data: value,
		expected,
		message
	}
	ctx._.push(issue)
	if (callsSiteText) text?.(issue)
	return stopsAtFirst || undefined
}

class ReadIssues implements FailureContext {
	/** @internal each issue in the order it was added */
	_: ArkIssue[] = []
	/** @internal the path a fused traversal is at */
	_p: PropertyKey[] = []

	/**
	 * The number of issues.
	 */
	get count(): number {
		return this._.length
	}

	/**
	 * Each issue, its message written when they are first read.
	 */
	get issues(): readonly WrittenIssue[] {
		return readsIssues ? serializableIssues(this._) : (this._ as WrittenIssue[])
	}

	/** @internal takes neither a key nor a site, as issues.ts's */
	_e(
		data: unknown,
		code: ArkErrorCode,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): true | undefined {
		const issue: ArkIssue = {
			code,
			path: copyPath(this._p),
			data,
			expected,
			message
		}
		this._.push(issue)
		if (callsSiteText) text?.(issue)
		// only errors stopping at the first issue stop at this one
		return stopsAtFirst || undefined
	}

	/** @internal */
	_ev(
		value: unknown,
		key: PropertyKey,
		code: ArkErrorCode,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): true | undefined {
		return pushVal(this, value, key, code, expected, message, text)
	}

	/** @internal */
	_k(
		apply: CompactApply,
		data: unknown,
		key: PropertyKey,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): boolean | undefined {
		this._p.push(key)
		const value = (data as Keyed)[key]
		const stops =
			(
				value === undefined &&
				arguments.length > 3 &&
				!(key in (data as object))
			) ?
				this._e(data, "required", expected, message, text)
			:	!apply(value, this)
		this._p.pop()
		return stops
	}
}

// as issues.ts's failsKey, failsSite, failsKeySite and missingTextOf
export const failsKey = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	code: ArkErrorCode,
	expected?: string,
	missing = expected
): boolean | undefined => {
	if (ctx._ek) return ctx._ek(data, key, code, expected, missing)
	const path = (ctx as ContextPath)._p ?? (ctx as ContextPath).path!
	path.push(key)
	const value = (data as Keyed)[key]
	const stops =
		value === undefined && !(key in (data as object)) ?
			ctx._e(data, "required", missing)
		:	ctx._e(value, code, expected)
	path.pop()
	return stops
}

export const failsVal = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	code: ArkErrorCode,
	expected?: string,
	message?: string,
	text?: SiteContext["text"]
): boolean | undefined => {
	const value = (data as Keyed)[key]
	if (ctx._ev) return ctx._ev(value, key, code, expected, message, text)
	const path = (ctx as ContextPath)._p ?? (ctx as ContextPath).path!
	path.push(key)
	const stops = ctx._e(value, code, expected, message, text)
	path.pop()
	return stops
}

export const failsSite = (
	ctx: FailureContext,
	context: SiteContext,
	data: unknown
): boolean | undefined =>
	ctx._e(data, context.code, context.description, context.x, context.text)

export const failsKeySite = (
	ctx: FailureContext,
	site: FailureSite,
	data: unknown,
	key: PropertyKey
): boolean | undefined =>
	ctx._k(
		(value, ctx) => !failsSite(ctx, (site.v ?? site) as SiteContext, value),
		data,
		key,
		...missingTextOf(site.m)
	)

export const missingTextOf = (missing: SiteContext | undefined): MissingText =>
	missing ? [missing.description, missing.x, missing.text] : []

// one class where errors are read, as they read the summary too, and as
// issues.ts's one extending none, with ReadIssues's members written again
const Issues: new () => Issues = (
	readsErrors ?
		class ArkErrors implements FailureContext {
			_: ArkIssue[] = []
			_p: PropertyKey[] = []

			get count(): number {
				return this._.length
			}

			get issues(): readonly WrittenIssue[] {
				return serializableIssues(this._)
			}

			_e(
				data: unknown,
				code: ArkErrorCode,
				expected?: string,
				message?: string,
				text?: SiteContext["text"]
			): true | undefined {
				const issue: ArkIssue = {
					code,
					path: copyPath(this._p),
					data,
					expected,
					message
				}
				this._.push(issue)
				if (callsSiteText) text?.(issue)
				return stopsAtFirst || undefined
			}

			_ev(
				value: unknown,
				key: PropertyKey,
				code: ArkErrorCode,
				expected?: string,
				message?: string,
				text?: SiteContext["text"]
			): true | undefined {
				return pushVal(this, value, key, code, expected, message, text)
			}

			_k(
				apply: CompactApply,
				data: unknown,
				key: PropertyKey,
				expected?: string,
				message?: string,
				text?: SiteContext["text"]
			): boolean | undefined {
				this._p.push(key)
				const value = (data as Keyed)[key]
				const stops =
					(
						value === undefined &&
						arguments.length > 3 &&
						!(key in (data as object))
					) ?
						this._e(data, "required", expected, message, text)
					:	!apply(value, this)
				this._p.pop()
				return stops
			}

			get summary(): string {
				return summaryOf(this._)
			}

			summaryIn(locale?: unknown): string {
				if (locale !== undefined) {
					throw Error(
						typeof locale !== "object" || !locale || Array.isArray(locale) ?
							"Expected a Locale object"
						:	'import "arktype/i18n" to write errors in locales other than en'
					)
				}
				return this.summary
			}

			// as issues.ts's, an instance of TraversalError wherever it's kept
			throw(): never {
				if (namesTraversalError) throw new ThrownIssues(this as never)
				if (mayDefineTraversalError && definedThrown)
					throw new definedThrown(this as never)
				const thrown = Error(this.summary)
				thrown.name = "TraversalError"
				throw defineProperty(thrown, "arkErrors", { value: this })
			}

			toJSON(): readonly IssueJson[] {
				return this.issues.map(jsonIssueOf)
			}

			toString(): string {
				return this.summary
			}

			[Symbol.iterator](): IterableIterator<WrittenIssue> {
				return this.issues[Symbol.iterator]()
			}
		}
	: readsSummary ?
		class extends ReadIssues {
			get summary(): string {
				return summaryOf(this._)
			}
		}
	:	ReadIssues) as never

interface Issues extends ReadIssues {
	/**
	 * A human-readable summary of all errors.
	 */
	readonly summary: string
	/**
	 * The summary in `locale`, or as configured without one.
	 */
	summaryIn(locale?: unknown): string
	/**
	 * Throw a TraversalError based on these errors.
	 */
	throw(): never
	toJSON(): readonly unknown[]
	toString(): string
	[Symbol.iterator](): IterableIterator<this["issues"][number]>
	/** @internal set by a build asking for only the first issue */
	failFast?: true
	/** @internal arktype's errors, which copy their contexts when merged */
	_merge?(merged: Issues, prefix: array<PropertyKey>): void
}

export { Issues as ArkErrors }

// an issue as JSON, without its data, as issues.ts's jsonIssueOf
const jsonIssueOf = (issue: ArkIssue): IssueJson => ({
	code: issue.code,
	path:
		bracketsKeys ?
			issue.path.map(k => (typeof k === "symbol" ? String(k) : k))
		:	(issue.path as (string | number)[]),
	...(issue.expected !== undefined && { expected: issue.expected }),
	message: issue.message ?? messageOf(issue),
	...((listsUnions || traversesUnions) && issue.errors?.length ?
		{ errors: issue.errors.map(jsonIssueOf) }
	:	{})
})

const issuesToJson: PropertyDescriptor & ThisType<readonly ArkIssue[]> = {
	value() {
		return this.map(jsonIssueOf)
	},
	writable: true,
	configurable: true
}

type IssuesWithToJson = ArkIssue[] & { toJSON?: () => readonly IssueJson[] }

const serializableIssues = (issues: ArkIssue[]): readonly WrittenIssue[] => {
	for (const issue of issues) issue.message ??= messageOf(issue)
	return (issues as IssuesWithToJson).toJSON ?
			(issues as WrittenIssue[])
		:	(defineProperty(issues, "toJSON", issuesToJson) as WrittenIssue[])
}

export class FirstIssues extends Issues {
	override get failFast(): true {
		return true
	}

	override _e(
		data: unknown,
		code: ArkErrorCode,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): true {
		const issue: ArkIssue = {
			code,
			path: copyPath(this._p),
			data,
			expected,
			message
		}
		this._.push(issue)
		if (callsSiteText) text?.(issue)
		return true
	}

	override _ev(
		value: unknown,
		key: PropertyKey,
		code: ArkErrorCode,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): true {
		pushVal(this, value, key, code, expected, message, text)
		return true
	}
}

export const issueAt = (
	path: PropertyKey[],
	site: FailureSite,
	data: unknown,
	key: PropertyKey | undefined
): ArkIssue => {
	let context = site.v ?? (site as SiteContext)
	if (key !== undefined) {
		path.push(key)
		if (site.m && !(key in (data as object))) context = site.m
		else data = (data as Keyed)[key]
	}
	const issue: ArkIssue = {
		code: context.code,
		path: path.slice(),
		data,
		expected: context.description,
		message: context.x
	}
	if (callsSiteText) context.text?.(issue)
	if (key !== undefined) path.pop()
	return issue
}

export const issuesOf = (
	apply: CompactApply,
	data: unknown,
	errors: Issues
): ArkIssue[] => {
	apply(data, errors)
	// data a write or a getter has made valid since fails as a whole
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return errors._
}

export const foundErrors = (
	apply: CompactApply,
	data: unknown,
	onFail: ((errors: Issues) => unknown) | null,
	Ctx: new () => Issues = Issues
): unknown => {
	const errors = new Ctx()
	// as issuesOf, which a program of these never ships
	apply(data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return onFail ? onFail(errors) : errors
}

export const throwIssues = (apply: CompactApply, data: unknown): never => {
	const errors = new Issues()
	apply(data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return errors.throw()
}

// the errors hold no path to release
export const applyIssues = (
	apply: CompactApply,
	data: unknown,
	onFail: ((errors: Issues) => unknown) | null,
	Ctx: new () => Issues = Issues
): unknown => {
	const errors = new Ctx()
	apply(data, errors)
	return (
		!errors.count ? data
		: onFail ? onFail(errors)
		: errors
	)
}

export const throwOnDefault = (errors: Issues): never => errors.throw()

export const mergeIssues = (
	errors: Issues,
	merged: Issues,
	prefix: array<PropertyKey>
): void => {
	for (const issue of merged.issues) {
		errors._.push(
			listsUnions && issue._m ?
				issue._m(prefix)
			:	movedIssue(issue, [...prefix, ...issue.path])
		)
	}
}

// whether an issue's message is a sentence of its own, as issues.ts's isCustomIssue
export const isCustomIssue = (issue: ArkIssue): boolean =>
	(
		(listsUnions && issue._l !== undefined) ||
		(labelsValues && issue._n !== undefined)
	) ?
		false
	:	writesText &&
		issue.message !== undefined &&
		!issue.message.startsWith(messageOf(issue))

// as issues.ts's codedIssue, labeledIssue, notedAs and movedIssue
export const codedIssue = <issue extends ArkIssue>(issue: issue): issue =>
	defineProperty(issue, "_c", { value: 2 })

export const notedAs = (issue: ArkIssue, copy: ArkIssue): ArkIssue =>
	labelsValues && issue._n !== undefined ? labeledIssue(copy, issue._n)
	: listsUnions && writesText && issue._c ? codedIssue(copy)
	: copy

export const movedIssue = (issue: ArkIssue, path: PropertyKey[]): ArkIssue =>
	notedAs(issue, {
		code: issue.code,
		path,
		data: issue.data,
		expected: issue.expected,
		message: issue.message
	})

const identMatcher = /^[$_a-z][\w$]*$/i

// the path as issues.ts writes it
export const pathOf = (issue: {
	readonly path: readonly PropertyKey[]
}): string => {
	const p = issue.path
	const len = p.length
	if (len === 0) return ""
	let path = ""
	for (let i = 0; i < len; i++) {
		const k = p[i]
		if (reportsIndices && typeof k === "number") path += idxStr[k] ?? `[${k}]`
		else if (typeof k === "string") {
			if (bracketsKeys && !identMatcher.test(k)) path += `[${JSON.stringify(k)}]`
			else path = path ? `${path}.${k}` : k
		} else path += `[${String(k)}]`
	}
	return path
}

let formatArkError: ((error: ReadableIssue) => string | undefined) | undefined

export const registerErrorLineFormatter = (
	formatter: (error: ReadableIssue) => string | undefined
): void => {
	formatArkError = formatter
}

const isLabeledIssue = (
	issue: ReadableIssue,
	message: string,
	defaultMessage: string
): boolean => {
	if ((issue as ArkIssue)._n !== undefined) return true
	const meta =
		issue.code === "required" ?
			(issue as { valueMeta?: { label?: unknown; message?: unknown } })
				.valueMeta
		:	(issue as { meta?: { label?: unknown; message?: unknown } }).meta
	if (
		typeof meta?.label === "string" &&
		meta.message === undefined &&
		message.startsWith(meta.label + " ")
	)
		return true
	return (
		!("data" in issue) &&
		(issue.expected !== undefined || issue.code === "required") &&
		message.length > defaultMessage.length + 1 &&
		(message.endsWith(" " + defaultMessage) ||
			message.includes(" " + defaultMessage + " "))
	)
}

// an issue's line of a summary, as issues.ts's issueLineOf
export const issueLineOf = (issue: ReadableIssue): string => {
	if (listsUnions && (issue as ArkIssue)._l !== undefined)
		return (issue as ArkIssue)._l!
	// as issues.ts's, joined where every key is an identifier
	const path =
		reportsIndices || bracketsKeys ? pathOf(issue) : issue.path.join(".")
	const msg = issue.message
	if ((writesText || labelsValues) && msg !== undefined) {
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

// an issue's line of a summary, as issues.ts's lineOf
export const lineOf = (issue: ReadableIssue): string => {
	if (formatArkError) {
		const formatted = formatArkError(issue)
		if (formatted !== undefined) return formatted
	}
	return issueLineOf(issue)
}

// an undeclared key's site says what's expected, as issues.ts's messageOf
export const messageOf = (issue: {
	readonly code?: ArkErrorCode | undefined
	readonly expected?: string | undefined
}): string => {
	const exp = issue.expected
	if (exp === undefined)
		return issue.code === "required" ? "is missing" : "is invalid"
	const req = issue.code === "required"
	const m = req ? msgMissCache : msgCache
	let v = m.get(exp)
	if (v === undefined) {
		v = req ? `must be ${exp} (was missing)` : `must be ${exp}`
		if (m.size < 2048) m.set(exp, v)
	}
	return v
}

interface ThrownIssues extends Error {
	readonly name: "TraversalError"
	arkErrors: Issues
}

// defined as its module loads, and dropped where nothing imports it, as
// issues.ts's
let definedThrown: (new (errors: Issues) => ThrownIssues) | undefined

const ThrownIssues: new (errors: Issues) => ThrownIssues =
	/* @__PURE__ */ (() =>
		(definedThrown = class TraversalError extends Error {
			declare readonly name: "TraversalError"
			declare arkErrors: Issues

			constructor(errors: Issues) {
				super(errors.summary)

				// assigned, as a field's initializer compiles where the class is defined
				this.name = "TraversalError"
				// defined, so it's neither enumerable nor writable
				defineProperty(this, "arkErrors", { value: errors })
			}
		}))()

export { ThrownIssues as TraversalError }

// declared last, so a build labeling nothing drops them without splitting the
// declarations around them in two, which costs it bytes

export const labeledIssue = <issue extends ArkIssue>(
	issue: issue,
	label: string
): issue => defineProperty(issue, "_n", { value: label, configurable: true })

// as issues.ts's labeledPathOf
export const labeledPathOf = (issue: {
	readonly path: readonly PropertyKey[]
}): string => {
	const { path } = issue
	const prefix = pathOf(
		typeof path[path.length - 1] === "string" ?
			{ path: path.slice(0, -1) }
		:	issue
	)
	return prefix && prefix + ": "
}
