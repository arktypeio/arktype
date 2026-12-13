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

// a walk adds issues in order, so each path is written from the last's, in
// arrays young as this summary is, as each holds the strings it writes. A
// bundle whose paths are only joined has nothing to remember, and joins
const summaryOf = (issues: readonly ArkIssue[]): string => {
	if (!(reportsIndices || bracketsKeys))
		return issues.map(issueLineOf).join("\n")
	let out = ""
	let last: readonly PropertyKey[] | undefined
	for (let idx = 0; idx < issues.length; idx++) {
		const issue = issues[idx]
		const path = issue.path
		const len = path.length
		if (
			!len ||
			issue.message !== undefined ||
			(listsUnions && issue._l !== undefined)
		) {
			out += (idx ? "\n" : "") + issueLineOf(issue)
			continue
		}
		let p = idx ? "\n" : ""
		let i = 0
		if (last) {
			const n = len < last.length ? len : last.length
			while (i < n && path[i] === last[i]) i++
			if (i) p = memoOut[i - 1]
		}
		last = path
		for (; i < len; i++) {
			p += segOf(path[i], i > 0)
			if (i + 1 < len) memoOut[i] = idx ? p : "\n" + p
		}
		out += p + " " + messageOf(issue)
	}
	return out
}

// in place of issues.ts, written for size, whose tiers it's chosen from as issues.ts's are

class ReadIssues implements FailureContext {
	/** @internal each issue in the order it was added */
	_: ArkIssue[] = []
	/** @internal the path a fused traversal is at */
	_p: PropertyKey[] = []
	/**
	 * @internal set by a build or firstIssue asking for only the first issue:
	 * FirstIssues' own field, read as missing on others, so a bundle without
	 * them ships none
	 */
	declare failFast: true | undefined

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
		this._.push({ code, path: this._p.slice(), data, expected, message })
		if (callsSiteText) text?.(this._[this._.length - 1])
		// only errors stopping at the first issue stop at this one
		return stopsAtFirst || this.failFast
	}

	/** @internal */
	_k(
		apply: CompactApply,
		data: unknown,
		key: PropertyKey,
		...missing: MissingText
	): boolean | undefined {
		this._p.push(key)
		const stops =
			missing.length && !(key in (data as object)) ?
				this._e(data, "required", ...missing)
			:	!apply((data as Keyed)[key], this)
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
): boolean | undefined =>
	ctx._k((value, ctx) => !ctx._e(value, code, expected), data, key, missing)

export const failsVal = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	code: ArkErrorCode,
	expected?: string,
	message?: string,
	text?: SiteContext["text"]
): boolean | undefined =>
	ctx._k(
		(value, ctx) => !ctx._e(value, code, expected, message, text),
		data,
		key
	)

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
			declare failFast: true | undefined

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
				this._.push({ code, path: this._p.slice(), data, expected, message })
				if (callsSiteText) text?.(this._[this._.length - 1])
				return stopsAtFirst || this.failFast
			}

			_k(
				apply: CompactApply,
				data: unknown,
				key: PropertyKey,
				...missing: MissingText
			): boolean | undefined {
				this._p.push(key)
				const stops =
					missing.length && !(key in (data as object)) ?
						this._e(data, "required", ...missing)
					:	!apply((data as Keyed)[key], this)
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
	override failFast = true as const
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

// whether a key matches /^[$_a-z][\w$]*$/i, read by char code, as a summary
// tests each key of each path, where the regex cost Product's ~18ns a key
const isIdent = (k: string): boolean => {
	let i = k.length
	if (!i) return false
	while (i--) {
		const c = k.charCodeAt(i)
		const l = c | 32
		if (!(
			(l > 96 && l < 123) ||
			c === 36 ||
			c === 95 ||
			(i && c > 47 && c < 58)
		))
			return false
	}
	return true
}

const memoOut: string[] = []
const segCache = /* @__PURE__ */ new Map<PropertyKey, string>()

const segOf = (k: PropertyKey, dot: boolean): string => {
	if (reportsIndices && typeof k === "number") return "[" + k + "]"
	if (bracketsKeys) {
		let s = segCache.get(k)
		if (s === undefined) {
			const ks = String(k)
			s = isIdent(ks) ? "." + ks : `[${JSON.stringify(k) ?? ks}]`
			if (segCache.size < 256) segCache.set(k, s)
		}
		return dot || s.charCodeAt(0) === 91 ? s : (k as string)
	}
	return dot ? "." + String(k) : String(k)
}

export const pathOf = (issue: {
	readonly path: readonly PropertyKey[]
}): string => {
	const { path } = issue
	let out = ""
	for (let i = 0; i < path.length; i++) out += segOf(path[i], i > 0)
	return out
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
}): string =>
	issue.expected !== undefined ?
		"must be " +
		issue.expected +
		(issue.code === "required" ? " (was missing)" : "")
	: issue.code === "required" ? "is missing"
	: "is invalid"

interface ThrownIssues extends Error {
	readonly name: "TraversalError"
	arkErrors: Issues
}

// defined as its module loads, and dropped where nothing imports it, as
// issues.ts's
let definedThrown: (new (errors: Issues) => ThrownIssues) | undefined

const ThrownIssues: new (errors: Issues) => ThrownIssues =
	/* @__PURE__ */ (() => {
		const C = class TraversalError extends Error {
			declare readonly name: "TraversalError"
			declare arkErrors: Issues

			constructor(errors: Issues) {
				super(errors.summary)

				// assigned, as a field's initializer compiles where the class is defined
				this.name = "TraversalError"
				// defined, so it's neither enumerable nor writable
				defineProperty(this, "arkErrors", { value: errors })
			}
		}
		if (mayDefineTraversalError && !namesTraversalError) definedThrown = C
		return C
	})()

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
