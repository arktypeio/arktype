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
	findsOnRead,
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

// The lines the last summaries wrote, by index, each with what it was
// written from: its issue's keys, expected, code and message, and the summary
// before it. The paths a program's data fails at are few and fail again, so a
// line whose issue and lines before it are the last summary's is read whole,
// costing a comparison of each key and field where writing it costs a test
// and a concatenation of each key (the invalid Product's 16 lines, ~650ns a
// summary where this is ~170ns). Lines past the 64th are written whole, as a
// summary that long is rare and each slot written costs its line a copy of
// its path
type Written = [
	keys: readonly PropertyKey[],
	expected: string | undefined,
	code: string,
	message: string | undefined,
	before: string,
	through: string
]

// in place of issues.ts, written for size, whose tiers it's chosen from as issues.ts's are

interface ReadIssuesShape extends FailureContext {
	_: ArkIssue[]
	_p: PropertyKey[]
	failFast: true | undefined
	readonly count: number
	readonly issues: readonly WrittenIssue[]
}

type LeanIssuesClass = new (
	data?: unknown,
	config?: unknown,
	apply?: CompactApply
) => Issues

// What a bundle reading errors keeps is declared together, through messageOf
// (pathOf and written where paths hold indices): esbuild merges declarations
// it keeps into one var only where none it drops is between them

// a bundle whose paths are only joined has nothing to remember
const summaryOf: (issues: readonly ArkIssue[]) => string =
	reportsIndices || bracketsKeys ?
		issues => {
			let out = ""
			for (let i = 0; i < issues.length; i++) {
				const issue = issues[i]
				const { path, expected, code, message } = issue
				const w = written[i]
				const before = out
				let keys: readonly PropertyKey[]
				let j = path.length
				// the text before it and each field first, then the count of keys
				// and each key from the last, which most often differs: Product's 16
				// lines ~9.5ns each, where comparing each key with the undefined past
				// the last before the fields cost ~11.5ns
				let hit =
					// a union's line and a label's are written from more, so they're
					// neither read nor written here
					!(
						(listsUnions && issue._l !== undefined) ||
						(labelsValues && issue._n !== undefined)
					) &&
					// a summary so far is never undefined
					w?.[4] === out &&
					w[2] === code &&
					w[1] === expected &&
					w[3] === message &&
					(keys = w[0]).length === j
				// an index compared apart from a key, each site only ever seeing its
				// own kind: two keys compare as pointers, where comparing either kind
				// with the other is a call (a product's 16 lines 150 -> 129ns). The
				// two are written unlike each other, as a minifier folds a test
				// whose branches read alike
				for (let key; hit && j--;) {
					hit =
						typeof (key = path[j]) === "number" ?
							key === keys![j]
						:	keys![j] === key
				}
				if (hit) out = w![5]
				else {
					out += (i ? "\n" : "") + issueLineOf(issue)
					if (
						i < 64 &&
						!(
							(listsUnions && issue._l !== undefined) ||
							(labelsValues && issue._n !== undefined)
						)
					)
						written[i] = [path.slice(), expected, code, message, before, out]
				}
			}
			return out
		}
	: listsUnions || writesText || labelsValues ?
		issues => issues.map(issueLineOf).join("\n")
		// issueLineOf's plain line, written in place, as map and join allocate an
		// array for each summary and path (login's 204 -> 117ns, moltar's 142
		// -> 78ns). Each key is an identifier and each line ends in a default
		// message, so neither is empty and what's before each separator is empty
		// only where join writes none. `(path && path + ".")` as the line's
		// `(path && path + " ")`, which gzip finds again (login, moltar +9, +10
		// B where `(path && ".")` was +10, +11)
	:	issues => {
			let out = ""
			for (const issue of issues) {
				let path = ""
				for (const key of issue.path)
					path = (path && path + ".") + (key as string)
				out +=
					(out && "\n") +
					(path && path + " ") +
					(issue.message ?? messageOf(issue))
			}
			return out
		}

// an issue as JSON, without its data, as issues.ts's jsonIssueOf
const jsonIssueOf: (issue: ArkIssue) => IssueJson =
	listsUnions || traversesUnions ?
		issue => ({
			code: issue.code,
			path:
				bracketsKeys ?
					issue.path.map(k => (typeof k === "symbol" ? String(k) : k))
				:	(issue.path as (string | number)[]),
			...(issue.expected !== undefined && { expected: issue.expected }),
			message: issue.message ?? messageOf(issue),
			...(issue.errors?.length && { errors: issue.errors.map(jsonIssueOf) })
		})
	:	({ code, path, expected, message }) => ({
			code,
			path:
				bracketsKeys ?
					path.map(k => (typeof k === "symbol" ? String(k) : k))
				:	(path as (string | number)[]),
			...(expected !== undefined && { expected }),
			message: message!
		})

const issuesToJson: PropertyDescriptor & ThisType<readonly ArkIssue[]> = {
	value() {
		return this.map(jsonIssueOf)
	},
	writable: true,
	configurable: true
}

const serializableIssues = (issues: ArkIssue[]): readonly WrittenIssue[] => {
	for (const issue of issues) issue.message ??= messageOf(issue)
	return (issues as IssuesWithToJson).toJSON ?
			(issues as WrittenIssue[])
		:	(defineProperty(issues, "toJSON", issuesToJson) as WrittenIssue[])
}

export let definedIssues: LeanIssuesClass | undefined
let definedThrown: (new (errors: Issues) => ThrownIssues) | undefined

const thrownErrorClass = (): new (errors: Issues) => ThrownIssues =>
	(definedThrown ??= class TraversalError extends Error {
		declare readonly name: "TraversalError"
		declare arkErrors: Issues

		constructor(errors: Issues) {
			super(errors.summary)

			// assigned, as a field's initializer compiles where the class is defined
			this.name = "TraversalError"
			// defined, so it's neither enumerable nor writable
			defineProperty(this, "arkErrors", { value: errors })
		}
	})

// an issue's line of a summary, as issues.ts's issueLineOf
export const issueLineOf: (issue: ReadableIssue) => string =
	listsUnions || writesText || labelsValues ?
		issue => {
			if (listsUnions && (issue as ArkIssue)._l !== undefined)
				return (issue as ArkIssue)._l!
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
			return (path && path + " ") + (msg ?? messageOf(issue))
		}
	:	issue => {
			const path =
				reportsIndices || bracketsKeys ? pathOf(issue) : issue.path.join(".")
			return (path && path + " ") + (issue.message ?? messageOf(issue))
		}

// an undeclared key's site says what's expected, as issues.ts's messageOf
export const messageOf = ({
	code,
	expected
}: {
	readonly code?: ArkErrorCode | undefined
	readonly expected?: string | undefined
}): string =>
	expected !== undefined ?
		"must be " + expected + (code === "required" ? " (was missing)" : "")
	: code === "required" ? "is missing"
	: "is invalid"

// the path as issues.ts writes it
export const pathOf = (issue: {
	readonly path: readonly PropertyKey[]
}): string =>
	issue.path.reduce<string>(
		(out, k) =>
			reportsIndices && typeof k === "number" ? out + "[" + k + "]"
			: bracketsKeys && !isIdent(String(k)) ?
				out + `[${JSON.stringify(k) ?? String(k)}]`
			:	(out && out + ".") + String(k),
		""
	)

// the lines the last summaries wrote, as Written says
const written: Written[] = []

// whether a key matches /^[$_a-z][\w$]*$/i, read by char code, as a summary
// tests each key of each path, where the regex cost Product's ~18ns a key
const isIdent = (k: string): boolean => {
	let i = k.length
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
	// "" isn't one, as it holds no character
	return k > ""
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

let definedFirst: LeanIssuesClass | undefined

const baseIssuesClass = (): new () => ReadIssuesShape =>
	(findsOnRead ?
		class UnreadIssues implements FailureContext {
			declare _d: unknown
			declare _a: CompactApply | undefined
			declare _f: ArkIssue[] | undefined
			_p: PropertyKey[] = []
			declare failFast: true | undefined

			declare _j: unknown
			constructor(data?: unknown, at?: unknown, apply?: CompactApply) {
				this._d = data
				this._j = at
				this._a = apply
			}

			get _(): ArkIssue[] {
				let list = this._f
				if (!list) {
					this._f = list = []
					if (this._a && (this._a(this._d, this), !list.length))
						this._e(this._d, "predicate", "valid", "is invalid")
				}
				return list
			}

			get count(): number {
				return this._.length
			}

			get issues(): readonly WrittenIssue[] {
				return readsIssues ?
						serializableIssues(this._)
					:	(this._ as WrittenIssue[])
			}

			_e(
				data: unknown,
				code: ArkErrorCode,
				expected?: string,
				message?: string,
				text?: SiteContext["text"]
			): true | undefined {
				this._.push({
					code,
					path: this._p.slice(),
					data,
					expected,
					message
				})
				if (callsSiteText) text?.(this._[this._.length - 1])
				return stopsAtFirst || this.failFast
			}

			// A bundle whose paths hold an index or a key no identifier names
			// validates arrays or records, entering many keys of many objects
			// through this one _k: it reads the value first, as traversal.ts's
			// does, so whether data has the key is asked only where the value is
			// undefined, rather than at every required key by an `in` that's
			// megamorphic here (summaries: shop's -12..-18%, ata's -13..-22%,
			// sb's Product -5%). A bundle of a few objects, as a form is, enters
			// few keys, and keeps the 16 B minified the read costs. As each class
			// below enters a key
			_k(
				apply: CompactApply,
				data: unknown,
				key: PropertyKey,
				...missing: MissingText
			): boolean | undefined {
				this._p.push(key)
				// one binding, as a minifier keeps a let nothing reads (-2 B): where
				// paths hold indices or brackets, the value read first until whether
				// the key stops replaces it, which is why it's a var read in its own
				// initializer; elsewhere only whether it stops
				// eslint-disable-next-line no-var
				var stops: unknown =
					(
						(!(reportsIndices || bracketsKeys) ||
							(stops = (data as Keyed)[key]) === undefined) &&
						missing.length &&
						!(key in (data as object))
					) ?
						this._e(data, "required", ...missing)
					:	!apply(
							reportsIndices || bracketsKeys ? stops : (data as Keyed)[key],
							this
						)
				this._p.pop()
				return stops as boolean | undefined
			}
		}
	:	class ReadIssues implements FailureContext {
			/** @internal each issue in the order it was added */
			declare _: ArkIssue[]
			/** @internal the path a fused traversal is at */
			declare _p: PropertyKey[]
			/**
			 * @internal set by a build or firstIssue asking for only the first issue:
			 * FirstIssues' own field, read as missing on others, so a bundle without
			 * them ships none
			 */
			declare failFast: true | undefined

			constructor() {
				this._ = []
				this._p = []
			}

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
				return readsIssues ?
						serializableIssues(this._)
					:	(this._ as WrittenIssue[])
			}

			/** @internal takes neither a key nor a site, as issues.ts's */
			_e(
				data: unknown,
				code: ArkErrorCode,
				expected?: string,
				message?: string,
				text?: SiteContext["text"]
			): true | undefined {
				this._.push({
					code,
					path: this._p.slice(),
					data,
					expected,
					message
				})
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
				// one binding, as a minifier keeps a let nothing reads (-2 B): where
				// paths hold indices or brackets, the value read first until whether
				// the key stops replaces it, which is why it's a var read in its own
				// initializer; elsewhere only whether it stops
				// eslint-disable-next-line no-var
				var stops: unknown =
					(
						(!(reportsIndices || bracketsKeys) ||
							(stops = (data as Keyed)[key]) === undefined) &&
						missing.length &&
						!(key in (data as object))
					) ?
						this._e(data, "required", ...missing)
					:	!apply(
							reportsIndices || bracketsKeys ? stops : (data as Keyed)[key],
							this
						)
				this._p.pop()
				return stops as boolean | undefined
			}
		}) as never

// constructed lazily as a `function` so V8 preparses it on cold load without
// compiling the issues classes until failure
// eslint-disable-next-line prefer-arrow-functions/prefer-arrow-functions
export function issuesClass(): LeanIssuesClass {
	if (definedIssues) return definedIssues

	return (definedIssues = (
		readsErrors ?
			findsOnRead ?
				class UnreadArkErrors implements FailureContext {
					declare _d: unknown
					declare _a: CompactApply | undefined
					declare _f: ArkIssue[] | undefined
					_p: PropertyKey[] = []
					declare failFast: true | undefined

					declare _j: unknown
					constructor(data?: unknown, at?: unknown, apply?: CompactApply) {
						this._d = data
						this._j = at
						this._a = apply
					}

					get _(): ArkIssue[] {
						let list = this._f
						if (!list) {
							this._f = list = []
							if (this._a && (this._a(this._d, this), !list.length))
								this._e(this._d, "predicate", "valid", "is invalid")
						}
						return list
					}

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
						this._.push({
							code,
							path: this._p.slice(),
							data,
							expected,
							message
						})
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
						// one binding, as a minifier keeps a let nothing reads (-2 B): where
						// paths hold indices or brackets, the value read first until whether
						// the key stops replaces it, which is why it's a var read in its own
						// initializer; elsewhere only whether it stops
						// eslint-disable-next-line no-var
						var stops: unknown =
							(
								(!(reportsIndices || bracketsKeys) ||
									(stops = (data as Keyed)[key]) === undefined) &&
								missing.length &&
								!(key in (data as object))
							) ?
								this._e(data, "required", ...missing)
							:	!apply(
									reportsIndices || bracketsKeys ? stops : (data as Keyed)[key],
									this
								)
						this._p.pop()
						return stops as boolean | undefined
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
						return summaryOf(this._)
					}

					// as issues.ts's, an instance of TraversalError wherever it's kept
					throw(): never {
						if (namesTraversalError)
							throw new (thrownErrorClass())(this as never)
						if (
							!namesTraversalError &&
							mayDefineTraversalError &&
							definedThrown
						)
							throw new definedThrown(this as never)
						const thrown = Error(summaryOf(this._))
						thrown.name = "TraversalError"
						throw defineProperty(thrown, "arkErrors", { value: this })
					}

					toJSON(): readonly IssueJson[] {
						return serializableIssues(this._).map(jsonIssueOf)
					}

					toString(): string {
						return summaryOf(this._)
					}

					[Symbol.iterator](): IterableIterator<WrittenIssue> {
						return serializableIssues(this._).values()
					}
				}
			:	class ArkErrors implements FailureContext {
					declare _: ArkIssue[]
					declare _p: PropertyKey[]
					declare failFast: true | undefined

					constructor() {
						this._ = []
						this._p = []
					}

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
						this._.push({
							code,
							path: this._p.slice(),
							data,
							expected,
							message
						})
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
						// one binding, as a minifier keeps a let nothing reads (-2 B): where
						// paths hold indices or brackets, the value read first until whether
						// the key stops replaces it, which is why it's a var read in its own
						// initializer; elsewhere only whether it stops
						// eslint-disable-next-line no-var
						var stops: unknown =
							(
								(!(reportsIndices || bracketsKeys) ||
									(stops = (data as Keyed)[key]) === undefined) &&
								missing.length &&
								!(key in (data as object))
							) ?
								this._e(data, "required", ...missing)
							:	!apply(
									reportsIndices || bracketsKeys ? stops : (data as Keyed)[key],
									this
								)
						this._p.pop()
						return stops as boolean | undefined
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
						return summaryOf(this._)
					}

					// as issues.ts's, an instance of TraversalError wherever it's kept
					throw(): never {
						if (namesTraversalError)
							throw new (thrownErrorClass())(this as never)
						if (
							!namesTraversalError &&
							mayDefineTraversalError &&
							definedThrown
						)
							throw new definedThrown(this as never)
						const thrown = Error(summaryOf(this._))
						thrown.name = "TraversalError"
						throw defineProperty(thrown, "arkErrors", { value: this })
					}

					toJSON(): readonly IssueJson[] {
						return serializableIssues(this._).map(jsonIssueOf)
					}

					toString(): string {
						return summaryOf(this._)
					}

					[Symbol.iterator](): IterableIterator<WrittenIssue> {
						return serializableIssues(this._).values()
					}
				}
		: readsSummary ?
			class SummaryIssues extends baseIssuesClass() {
				get summary(): string {
					return summaryOf(this._)
				}
			}
		:	baseIssuesClass()) as never)
}

export const firstIssuesClass = (): LeanIssuesClass =>
	(definedFirst ??= class FirstIssues extends issuesClass() {
		override failFast = true as const
	} as never)

export const applyAtKey = (
	ctx: FailureContext,
	apply: CompactApply,
	data: unknown,
	key: PropertyKey,
	...missing: MissingText
): boolean | undefined => ctx._k(apply, data, key, ...missing)

// as issues.ts's failsKey, failsSite, failsKeySite and missingTextOf
export const failsKey = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	code: ArkErrorCode,
	expected?: string,
	missing?: string
): boolean | undefined =>
	ctx._k(
		(value, ctx) => !ctx._e(value, code, expected),
		data,
		key,
		missing ?? expected
	)

// as issues.ts's, which a speed build's Apply calls: _k reads the value again
export const failsKeyRead = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	value: unknown,
	code: ArkErrorCode,
	expected?: string,
	missing = expected
): boolean | undefined => failsKey(ctx, data, key, code, expected, missing)

// as issues.ts's, which a speed build's Apply calls where it's written in its
// parent's: the keys above the last are pushed, as a call into it would
export const failsKeyIn = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	value: unknown,
	rel: PropertyKey[],
	code: ArkErrorCode,
	expected?: string,
	missing = expected
): boolean | undefined => {
	const path = pathOfCtx(ctx)
	const above = rel.length - 1
	for (let i = 0; i < above; i++) path.push(rel[i])
	const stops = failsKey(ctx, data, key, code, expected, missing)
	for (let i = 0; i < above; i++) path.pop()
	return stops
}

export const failsAtIn = (
	ctx: FailureContext,
	data: unknown,
	rel: PropertyKey[],
	code: ArkErrorCode,
	expected?: string,
	message?: string,
	text?: SiteContext["text"]
): boolean | undefined => {
	const path = pathOfCtx(ctx)
	for (let i = 0; i < rel.length; i++) path.push(rel[i])
	const stops = ctx._e(data, code, expected, message, text)
	for (let i = 0; i < rel.length; i++) path.pop()
	return stops
}

const pathOfCtx = (ctx: FailureContext): PropertyKey[] =>
	(ctx as { _p?: PropertyKey[] })._p ?? (ctx as { path?: PropertyKey[] }).path!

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

const Issues: LeanIssuesClass = /* @__PURE__ */ issuesClass()

interface Issues extends ReadIssuesShape {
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

type IssuesWithToJson = ArkIssue[] & { toJSON?: () => readonly IssueJson[] }

const LazyFirstIssues: LeanIssuesClass = /* @__PURE__ */ firstIssuesClass()

export { LazyFirstIssues as FirstIssues }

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
	Ctx: LeanIssuesClass = issuesClass()
): unknown => {
	const errors = new Ctx()
	// as issuesOf, which a program of these never ships
	apply(data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return onFail ? onFail(errors) : errors
}

export const throwIssues = (apply: CompactApply, data: unknown): never => {
	const errors = new (issuesClass())()
	apply(data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return errors.throw()
}

// the errors hold no path to release
export const applyIssues = (
	apply: CompactApply,
	data: unknown,
	onFail: ((errors: Issues) => unknown) | null,
	Ctx: LeanIssuesClass = issuesClass()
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

let formatArkError: ((error: ReadableIssue) => string | undefined) | undefined

export const registerErrorLineFormatter = (
	formatter: (error: ReadableIssue) => string | undefined
): void => {
	formatArkError = formatter
}

// an issue's line of a summary, as issues.ts's lineOf
export const lineOf = (issue: ReadableIssue): string => {
	if (formatArkError) {
		const formatted = formatArkError(issue)
		if (formatted !== undefined) return formatted
	}
	return issueLineOf(issue)
}

interface ThrownIssues extends Error {
	readonly name: "TraversalError"
	arkErrors: Issues
}

const ThrownIssues: new (errors: Issues) => ThrownIssues =
	/* @__PURE__ */ (() =>
		(definedThrown ??= class TraversalError extends Error {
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
