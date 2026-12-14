import { defineProperty, pathAt, type array } from "@ark/util"
import type { ArkErrorCode } from "./errors.ts"
// Where a failure or a summary reads one of these, it compares it with true
// rather than testing it for truth: unbundled, each is a module binding V8
// reads without knowing its type, so a test for truth compiles to a check of
// every falsy value in turn (~16 instructions), and a failure returning one
// is tested so again by the Apply calling it. A bundle writes each as a
// literal, which the comparison folds into
import {
	bracketsKeys,
	callsSiteText,
	findsOnRead,
	labelsValues,
	listsUnions,
	mayDefineTraversalError,
	namesTraversalError,
	readsCallErrors,
	readsErrors,
	readsIssues,
	readsSummary,
	reportsIndices,
	stopsAtFirst,
	traversesUnions,
	writesText
} from "./issueFeatures.ts"
import type { StandardSchemaV1 } from "./standardSchema.ts"

/**
 * A failed check of a standalone validator: its code, the path and data it
 * failed at, and what its node describes.
 */
export interface ArkIssue {
	code: ArkErrorCode
	path: PropertyKey[]
	data: unknown
	expected: string | undefined
	/** what failed, without the path it failed at, which a summary writes */
	message?: string | undefined
	/** a union's: each branch's first issue */
	errors?: readonly ArkIssue[]
	/** @internal a union's line of a summary, naming its errors' paths whole */
	readonly _l?: string | undefined
	/** @internal 2 where its message is one configured for its code: see codedIssue */
	readonly _c?: 2 | undefined
	/** @internal the label its message names its value by: see labeledIssue */
	readonly _n?: string | undefined
	/** @internal a union's, its text written again at a path before its own */
	_m?(prefix: array<PropertyKey>): ArkIssue
}

type WrittenIssue = ArkIssue & { message: string }

/** what a site reports: its code and description */
export interface SiteContext {
	code: ArkErrorCode
	description?: string | undefined
	/**
	 * the message configured for the site, which names no path. A summary sets
	 * it apart from its path with a colon unless it begins as what's written
	 * from what the site expects would: see isCustomIssue
	 */
	x?: string | undefined
	/**
	 * writes other text configured for the site onto its issue, or notes that
	 * its message is its code's, as codedIssue does
	 */
	text?: ((issue: ArkIssue) => unknown) | undefined
}

/**
 * a check's site: its node's context, or a key's. Every site is written into
 * the bundle and a minifier keeps property names, so a key's are short
 */
export interface FailureSite extends Partial<SiteContext> {
	/** the context its value fails with */
	v?: SiteContext
	/** the context the missing key fails with */
	m?: SiteContext
	/**
	 * @internal the functions arktype's own traversal builds v's and m's errors
	 * with, kept on the site once found. A standalone validator has none
	 */
	vb?: ((...args: never[]) => unknown) | undefined
	mb?: ((...args: never[]) => unknown) | undefined
}

export interface UnionSite {
	meta?: object
	description: string
}

// returns false only once traversal stops
export type CompactApply = (
	data: unknown,
	ctx: FailureContext,
	message?: string
) => boolean

/**
 * what a missing key fails with, after its code, which is always required's:
 * what it expects, the message configured for it, and what writes other text
 * onto its issue. Passed to _k after the key, each as _e takes it
 */
export type MissingText = [
	expected?: string | undefined,
	message?: string | undefined,
	text?: SiteContext["text"]
]

/**
 * where a validator's compact Apply reports failures; each returns whether to
 * stop. A minifier keeps property names, and compiled code calls these at
 * each failure, so they're named short. _e fails data at the path the context
 * is at, with a code, what's expected and the message configured, each a
 * literal where it fails: a site there is three strings, where an object
 * holding them is a call to build it at every failure and the function it
 * calls in every bundle. _k applies data's value at a key, failing the key
 * as required where it's missing and passed what a missing key says, even
 * only `undefined`: an optional key is passed nothing
 */
export interface FailureContext {
	_e(
		data: unknown,
		code: ArkErrorCode,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): boolean | undefined
	_k(
		apply: CompactApply,
		data: unknown,
		key: PropertyKey,
		...missing: MissingText
	): boolean | undefined
}

// a path's copy, written as a literal to the depth most paths are: copying
// one by slice or by spread is several times what building it is (~20ns).
// Errors only an assert throws copy by slice, as their Error costs more
const copyPath = (p: readonly PropertyKey[]): PropertyKey[] =>
	readsCallErrors !== true ? p.slice()
	: p.length === 0 ? []
	: p.length === 1 ? [p[0]]
	: p.length === 2 ? [p[0], p[1]]
	: p.length === 3 ? [p[0], p[1], p[2]]
	: p.slice()

const copyPathWith = (
	p: readonly PropertyKey[],
	k: PropertyKey
): PropertyKey[] =>
	readsCallErrors !== true ? [...p, k]
	: p.length === 0 ? [k]
	: p.length === 1 ? [p[0], k]
	: p.length === 2 ? [p[0], p[1], k]
	: p.length === 3 ? [p[0], p[1], p[2], k]
	: p.length === 4 ? [p[0], p[1], p[2], p[3], k]
	: [...p, k]

// An empty list of issues or a path. The Array constructor builds one with
// room for a few elements, where a first push onto [] grows its backing store
// to 17 (~5ns of each list a failing call fills), and its site, once one has
// held an issue or a key, builds them to hold either, as the runtime's does
const emptyList = <t>(): t[] => new Array<t>()

// the path errors share whose issues are found by an Apply pushing no key onto
// it (at -1, the runtime's pathFree), so it needn't be built for each
const noPath: PropertyKey[] = /* @__PURE__ */ emptyList()

const addIssue = (
	list: ArkIssue[],
	path: PropertyKey[],
	data: unknown,
	code: ArkErrorCode,
	expected?: string,
	message?: string,
	text?: SiteContext["text"],
	stop?: number
): true | undefined => {
	const issue: ArkIssue = { code, path, data, expected, message }
	list.push(issue)
	if (callsSiteText === true) text?.(issue)
	return stopsAtFirst === true || (stop ? true : undefined)
}

/**
 * where arktype's own compiled code reports failures: _at fails a site, whose
 * contexts its traversal builds errors from, at a key where it's passed one,
 * and _in applies data's value at a key, passed the site a missing key fails
 * and the value too, read where its key is a constant. Named apart from a
 * validator's, so a traversal can take both
 */
export interface SiteFailureContext {
	_at(site: FailureSite, data: unknown, key?: PropertyKey): boolean | undefined
	_in(
		apply: CompactApply,
		data: unknown,
		key: PropertyKey,
		missing?: FailureSite,
		value?: unknown
	): boolean | undefined
}

const dotCache = /* @__PURE__ */ new Map<string, string>()

// an index's segment, written once: writing a number is most of what a
// segment costs, and most indices are small
const indexSegs: string[] = []

const segOf = (k: PropertyKey, dot: boolean): string => {
	if (reportsIndices && typeof k === "number")
		return k >= 0 && k < 64 ? (indexSegs[k] ??= `[${k}]`) : `[${k}]`
	if (typeof k === "string") {
		if (bracketsKeys) {
			let s = dotCache.get(k)
			if (s === undefined) {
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

// what a line writes after its path where nothing configured its message,
// by what's expected: one of few for each, so written once
const tails = /* @__PURE__ */ new Map<string, string>()
const missingTails = /* @__PURE__ */ new Map<string, string>()

const tailOf = (issue: ArkIssue): string => {
	const expected = issue.expected
	if (expected === undefined) return " " + messageOf(issue)
	const cache = issue.code === "required" ? missingTails : tails
	let tail = cache.get(expected)
	if (tail === undefined) {
		tail = " " + messageOf(issue)
		if (cache.size < 256) cache.set(expected, tail)
	}
	return tail
}

// A path a summary has written, by its keys from the root: the paths a
// program's data fails at are few and fail again, so each is written once and
// a line at it is read rather than joined from its keys again. Reading a key's
// child costs a comparison or an element where joining its segment costs a
// Map lookup and a concatenation, and a line read whole costs none of the
// concatenations its path and its tail do (on the invalid product's 16 lines,
// ~390ns a summary where this is ~200ns)
interface PathNode {
	// the path through it, as a summary writes it
	s: string
	// its children at small indices, by index
	i: (PathNode | undefined)[] | undefined
	// its children's string keys, and the child at each, compared in turn: a
	// path's keys are a schema's, few at each, and comparing each is less than
	// a Map finding one
	k: string[] | undefined
	c: PathNode[] | undefined
	// what the last issue at it expected, whether it was missing, its line and
	// its line after a newline
	e: string | undefined
	r: boolean
	l: string
	n: string
}

const pathNode = (s: string): PathNode => ({
	s,
	i: undefined,
	k: undefined,
	c: undefined,
	e: undefined,
	r: false,
	l: "",
	n: ""
})

const rootPath: PathNode = /* @__PURE__ */ pathNode("")

// as dotCache, bounded: a program failing at more paths writes the rest whole
let pathNodes = 0

// the child at k it adds, or undefined where it holds as many as it may
const addPathNode = (
	node: PathNode,
	k: PropertyKey,
	top: boolean
): PathNode | undefined => {
	if (pathNodes >= 256) return
	let child: PathNode
	if (typeof k === "string") {
		if (node.k && node.k.length >= 32) return
		child = pathNode(top ? segOf(k, false) : node.s + segOf(k, true))
		if (node.k) {
			node.k.push(k)
			node.c!.push(child)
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

const pathNodeOf = (p: readonly PropertyKey[]): PathNode | undefined => {
	let node = rootPath
	for (let j = 0; j < p.length; j++) {
		const k = p[j]
		let child: PathNode | undefined
		if (typeof k === "string") {
			const keys = node.k
			if (keys !== undefined) {
				const n = keys.length
				let i = 0
				while (i < n && keys[i] !== k) i++
				if (i < n) child = node.c![i]
			}
		} else if (
			typeof k === "number" &&
			node.i !== undefined &&
			k < node.i.length
		)
			child = node.i[k]
		if (!child && !(child = addPathNode(node, k, j === 0))) return
		node = child
	}
	return node
}

// A line the last summary wrote at its index, with what it was written from:
// its issue's keys, expected, code and message, and the line before it.
// Data fails at the same paths in the same order again, so a line whose issue
// and the line before it are the last's is read with the summary through it,
// costing a comparison of each key and field, where reading the line from
// the path tree searches each key's siblings and concatenates it (on the
// invalid product's 16 lines, ~300ns a summary where this is ~150ns). A
// union's line and a label's are written from more, so neither is kept, nor
// any past the 64th, which few summaries reach
interface SummaryLine {
	k: PropertyKey[]
	e: string | undefined
	c: ArkErrorCode
	m: string | undefined
	// The line before it as it was written, and the summary through it. A
	// line is new each time it's written, so one whose line before it is the
	// one this summary read or wrote at the index before follows the summary
	// so far, as comparing the summary before it would tell, but comparing
	// two objects rather than two strings: past the first line, a summary is
	// a string it concatenated, which only a call compares (~1ns of each line)
	b: SummaryLine | undefined
	t: string
}

const summaryLines: (SummaryLine | undefined)[] = []

// what a summary has read or written once it writes a line it doesn't keep:
// the summary through it isn't one a kept line could say it follows, so none
// after it is kept or read, and no kept line follows this
const unkeptLine: SummaryLine = {
	k: [],
	e: undefined,
	c: "predicate",
	m: undefined,
	b: undefined,
	t: ""
}

// written from the cached path tree when errors a call returns are read; an
// assert's are joined, as their Error costs more than either. Chosen as an
// expression, which a bundler folds, so a bundle of the join drops the caches
const linesOf: (issues: readonly ArkIssue[]) => string =
	!readsCallErrors ?
		issues => issues.map(issueLineOf).join("\n")
	:	issues => {
			let out = ""
			// the line read or written at the index before
			let prev: SummaryLine | undefined
			for (let idx = 0; idx < issues.length; idx++) {
				const issue = issues[idx]
				const p = issue.path
				const last = summaryLines[idx]
				// most issues have no message, so a line's is compared with
				// undefined first: comparing two that may be either is a call
				if (
					last !== undefined &&
					last.b === prev &&
					last.e === issue.expected &&
					last.c === issue.code &&
					(last.m === undefined ?
						issue.message === undefined
					:	last.m === issue.message) &&
					last.k.length === p.length &&
					(listsUnions !== true || issue._l === undefined) &&
					(labelsValues !== true || issue._n === undefined)
				) {
					const k = last.k
					let j = 0
					// an index compared apart from a key, each only ever with its
					// own kind: two keys compare as pointers, where comparing
					// either kind with the other is a call (on the invalid
					// product's 16 lines, ~120ns a summary where this is ~85ns)
					for (; j < p.length; j++) {
						const key = p[j]
						// operands reversed in one arm so esbuild doesn't fold the two sites into one
						if (typeof key === "number" ? key !== k[j] : k[j] !== key) break
					}
					if (j === p.length) {
						out = last.t
						prev = last
						continue
					}
				}
				if (
					(listsUnions === true && issue._l !== undefined) ||
					issue.message !== undefined
				) {
					if (idx) out += "\n"
					out += issueLineOf(issue)
				} else if (p.length) {
					const node = pathNodeOf(p)
					if (node) {
						const missing = issue.code === "required"
						if (
							node.e === undefined ||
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
					(listsUnions !== true || issue._l === undefined) &&
					(labelsValues !== true || issue._n === undefined)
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

// The summary of errors holding one issue, as most failing calls' do, where
// it's the issue the line kept first was written from: that line, read
// without entering linesOf, whose loop and the state it carries between
// lines are most of what reading one line costs. Small enough that V8
// inlines it where a summary is read (errors moltar's ~7ns summary ~5.5ns).
// A line with a message, a union's or a label's is left to linesOf
const onlyLineOf = (issue: ArkIssue): string | undefined => {
	const last = summaryLines[0]
	if (
		last === undefined ||
		last.e !== issue.expected ||
		last.c !== issue.code ||
		last.m !== undefined ||
		issue.message !== undefined ||
		(listsUnions === true && issue._l !== undefined) ||
		(labelsValues === true && issue._n !== undefined)
	)
		return
	const p = issue.path
	const k = last.k
	if (k.length !== p.length) return
	for (let j = 0; j < p.length; j++) {
		const key = p[j]
		// operands reversed in one arm so esbuild doesn't fold the two sites into one
		if (typeof key === "number" ? key !== k[j] : k[j] !== key) return
	}
	return last.t
}

const summaryOf = (issues: readonly ArkIssue[]): string =>
	(readsCallErrors === true && issues.length === 1 && onlyLineOf(issues[0])) ||
	linesOf(issues)

/** @internal symbol key for first-only stop flag, kept off own string keys */
const stopKey: unique symbol = Symbol.for("ark.s") as never

// what a program's code reads of its errors, as no bundler drops a class's members
class ReadIssues implements StandardSchemaV1.FailureResult, FailureContext {
	/** @internal each issue in the order it was added */
	declare _: ArkIssue[]
	/** @internal the path a fused traversal is at */
	declare _p: PropertyKey[]
	/** @internal 1 when stopping on the first failure */
	declare [stopKey]: number

	// assigned, as a target lowering class fields defines each with a helper
	constructor() {
		this._ = emptyList()
		this._p = emptyList()
		this[stopKey] = 0
	}

	get failFast(): true | undefined {
		return this[stopKey] ? true : undefined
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
		return readsIssues ? serializableIssues(this._) : (this._ as WrittenIssue[])
	}

	/**
	 * @internal fails data at the path it's at. Every bundle holds this, so it
	 * takes neither a key nor a site: a validator whose code fails nothing at
	 * a key would hold what enters one for nothing, which failsKey does
	 * through _k, and a site is a function building it in every bundle
	 */
	_e(
		data: unknown,
		code: ArkErrorCode,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): true | undefined {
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
	_k(
		apply: CompactApply,
		data: unknown,
		key: PropertyKey,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): boolean | undefined {
		this._p.push(key)
		// a missing key fails with the object missing it. Its value is read
		// first, as only a value that's undefined can be a missing key's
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

// As ReadIssues, in a build whose failing calls may return errors nobody
// reads (findsOnRead). Passed what finds their issues, after the data and the
// config a traversal is built with, they find them when first read, so a
// call that leaves them unread costs what building them does. For that their
// issues are a getter over a field, written into the class, with each member
// again: a class beside the errors' with the getter, its prototype set to
// theirs, is 98 bytes of a bundle gzipped where this is 27, and a getter
// defined on each errors object takes longer than finding its issues does.
// Errors built with nothing to find them, as a traversal's are, hold none
// until one is added
class UnreadIssues implements StandardSchemaV1.FailureResult, FailureContext {
	declare _p: PropertyKey[]
	/** @internal what finds its issues */
	declare _a: CompactApply | undefined
	/** @internal the data they're found in */
	declare _d: unknown
	/** @internal its issues, once found or added to */
	declare _f: ArkIssue[] | undefined
	/**
	 * @internal where a failing array's elements start failing, which what
	 * finds them reads, passed in the config's place
	 */
	declare _j: unknown
	/** @internal 1 when stopping on the first failure */
	declare [stopKey]: number

	constructor(data?: unknown, at?: unknown, apply?: CompactApply) {
		// at -1, the runtime's pathFree, is the only at below 0: an index isn't,
		// and at is undefined where it's neither. Compared with < rather than
		// ===, which V8 compiles to a call where at is both a Smi and undefined,
		// as it is once a program's errors are of more than one validator
		this._p = (at as number) < 0 ? noPath : emptyList()
		this._a = apply
		this._d = data
		this._f = undefined
		this._j = at
		this[stopKey] = 0
	}

	/**
	 * @internal each issue in the order it was added, found when first read.
	 * Small enough that V8 inlines it where each failure adds its issue, rather
	 * than calling it (~2ns of each issue an Apply adds)
	 */
	get _(): ArkIssue[] {
		return this._f ?? this._r()
	}

	/** @internal finds its issues, as when they're first read */
	_r(): ArkIssue[] {
		const found = (this._f = emptyList())
		// data a write or a getter has made valid since fails as a whole
		if (this._a && (this._a(this._d, this), !found.length))
			this._e(this._d, "predicate", "valid", "is invalid")
		return found
	}

	get failFast(): true | undefined {
		return this[stopKey] ? true : undefined
	}

	get count(): number {
		return this._.length
	}

	get issues(): readonly WrittenIssue[] {
		return readsIssues ? serializableIssues(this._) : (this._ as WrittenIssue[])
	}

	_e(
		data: unknown,
		code: ArkErrorCode,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): true | undefined {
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

	_k(
		apply: CompactApply,
		data: unknown,
		key: PropertyKey,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): boolean | undefined {
		this._p.push(key)
		// read first, as only a value that's undefined can be a missing key's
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

type ContextPath = {
	_p?: PropertyKey[]
	path?: PropertyKey[]
}

/**
 * @internal fails a key of data: where it's missing, as required with what
 * a missing key expects, which is what its value does unless passed, or its
 * value, with a code and what's expected. Pushes and pops the context's path
 * directly so failing a key allocates no closure and enters no _k frame
 */
export const failsKey = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	code: ArkErrorCode,
	expected?: string,
	missing = expected
): boolean | undefined => {
	const value = (data as Keyed)[key]
	const isMissing = value === undefined && !(key in (data as object))
	const p = (ctx as Issues)._p
	// compared with undefined rather than tested for truth, which on a field
	// V8 hasn't typed tests each falsy value in turn
	if (p !== undefined) {
		;(ctx as Issues)._.push({
			code: isMissing ? "required" : code,
			path: copyPathWith(p, key),
			data: isMissing ? data : value,
			expected: isMissing ? missing : expected,
			message: undefined
		})
		return (
			stopsAtFirst === true || ((ctx as Issues)[stopKey] ? true : undefined)
		)
	}
	const path = (ctx as ContextPath).path!
	path.push(key)
	const stops =
		isMissing ?
			ctx._e(data, "required", missing)
		:	ctx._e(value, code, expected)
	path.pop()
	return stops
}

// Each of failsKeyRead, failsKeyIn, failsAtIn and failsVal adds its issue
// itself only to errors at the root, which is where a speed build's errors
// find theirs, and calls out of line for the rest: a missing key, text to
// write, a traversal's path, or errors a key below the root. V8 inlines each
// into every Apply calling it, so an Apply holds only the path its failures
// take, and the rest is one call: a failing call's issues cost 1-2% fewer
// instructions (issues product -1.6%, first product -2.2%)

/**
 * @internal as failsKey, passed the key's value as its caller read it: read
 * here, by a key each caller passes another of, it's a megamorphic load, and
 * where it's undefined an `in` too (~4ns of each a failing key's issue costs).
 * A required site is one whose caller found its key missing
 */
export const failsKeyRead = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	value: unknown,
	code: ArkErrorCode,
	expected?: string,
	missing?: string
): boolean | undefined => {
	const p = (ctx as Issues)._p
	if (value === undefined || p === undefined || p.length !== 0)
		return failsKeyReadAt(ctx, data, key, value, code, expected, missing)
	;(ctx as Issues)._.push({
		code,
		path: [key],
		data: value,
		expected,
		message: undefined
	})
	return stopsAtFirst === true || ((ctx as Issues)[stopKey] ? true : undefined)
}

// failsKeyRead's failure below the root or in a traversal
const failsKeyReadAt = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	value: unknown,
	code: ArkErrorCode,
	expected: string | undefined,
	missing = expected
): boolean | undefined => {
	const isMissing =
		value === undefined && (code === "required" || !(key in (data as object)))
	const p = (ctx as Issues)._p
	if (p !== undefined) {
		;(ctx as Issues)._.push({
			code: isMissing ? "required" : code,
			path: copyPathWith(p, key),
			data: isMissing ? data : value,
			expected: isMissing ? missing : expected,
			message: undefined
		})
		return (
			stopsAtFirst === true || ((ctx as Issues)[stopKey] ? true : undefined)
		)
	}
	const path = (ctx as ContextPath).path!
	path.push(key)
	const stops =
		isMissing ?
			ctx._e(data, "required", missing)
		:	ctx._e(value, code, expected)
	path.pop()
	return stops
}

/**
 * @internal as failsKeyRead, at rel below the path its ctx is at, which ends
 * with the key: a speed build writes a nested object's Apply inside its
 * parent's, where each failure's path is a literal of the keys below its
 * data. Its ctx's path is pushed for a traversal, which writes its own
 */
export const failsKeyIn = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	value: unknown,
	rel: PropertyKey[],
	code: ArkErrorCode,
	expected?: string,
	missing?: string
): boolean | undefined => {
	const p = (ctx as Issues)._p
	if (value === undefined || p === undefined || p.length !== 0)
		return failsKeyInAt(ctx, data, key, value, rel, code, expected, missing)
	;(ctx as Issues)._.push({
		code,
		path: rel,
		data: value,
		expected,
		message: undefined
	})
	return stopsAtFirst === true || ((ctx as Issues)[stopKey] ? true : undefined)
}

// failsKeyIn's failure below the root or in a traversal
const failsKeyInAt = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey,
	value: unknown,
	rel: PropertyKey[],
	code: ArkErrorCode,
	expected: string | undefined,
	missing = expected
): boolean | undefined => {
	const p = (ctx as Issues)._p
	if (p !== undefined) {
		const isMissing =
			value === undefined && (code === "required" || !(key in (data as object)))
		;(ctx as Issues)._.push({
			code: isMissing ? "required" : code,
			path: p.length === 0 ? rel : [...p, ...rel],
			data: isMissing ? data : value,
			expected: isMissing ? missing : expected,
			message: undefined
		})
		return (
			stopsAtFirst === true || ((ctx as Issues)[stopKey] ? true : undefined)
		)
	}
	const path = (ctx as ContextPath).path!
	const above = rel.length - 1
	for (let i = 0; i < above; i++) path.push(rel[i])
	const stops = failsKeyReadAt(ctx, data, key, value, code, expected, missing)
	for (let i = 0; i < above; i++) path.pop()
	return stops
}

/** @internal as a ctx's _e, at rel below the path it's at: see failsKeyIn */
export const failsAtIn = (
	ctx: FailureContext,
	data: unknown,
	rel: PropertyKey[],
	code: ArkErrorCode,
	expected?: string,
	message?: string,
	text?: SiteContext["text"]
): boolean | undefined => {
	const p = (ctx as Issues)._p
	if (p === undefined || p.length !== 0 || text !== undefined)
		return failsAtInAt(ctx, data, rel, code, expected, message, text)
	;(ctx as Issues)._.push({ code, path: rel, data, expected, message })
	return stopsAtFirst === true || ((ctx as Issues)[stopKey] ? true : undefined)
}

// failsAtIn's failure below the root, writing text, or in a traversal
const failsAtInAt = (
	ctx: FailureContext,
	data: unknown,
	rel: PropertyKey[],
	code: ArkErrorCode,
	expected: string | undefined,
	message: string | undefined,
	text: SiteContext["text"]
): boolean | undefined => {
	const p = (ctx as Issues)._p
	if (p !== undefined) {
		return addIssue(
			(ctx as Issues)._,
			p.length === 0 ? rel : [...p, ...rel],
			data,
			code,
			expected,
			message,
			text,
			(ctx as Issues)[stopKey]
		)
	}
	const path = (ctx as ContextPath).path!
	for (let i = 0; i < rel.length; i++) path.push(rel[i])
	const stops = ctx._e(data, code, expected, message, text)
	for (let i = 0; i < rel.length; i++) path.pop()
	return stops
}

/**
 * @internal fails a key's value directly at its path without checking for a
 * missing key, used for contexts that have no missing-key text (array items,
 * index values, optional keys, undeclared keys)
 */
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
	const p = (ctx as Issues)._p
	if (p === undefined || p.length !== 0 || text !== undefined)
		return failsValAt(ctx, key, value, code, expected, message, text)
	;(ctx as Issues)._.push({ code, path: [key], data: value, expected, message })
	return stopsAtFirst === true || ((ctx as Issues)[stopKey] ? true : undefined)
}

// failsVal's failure below the root, writing text, or in a traversal
const failsValAt = (
	ctx: FailureContext,
	key: PropertyKey,
	value: unknown,
	code: ArkErrorCode,
	expected: string | undefined,
	message: string | undefined,
	text: SiteContext["text"]
): boolean | undefined => {
	const p = (ctx as Issues)._p
	if (p !== undefined) {
		return addIssue(
			(ctx as Issues)._,
			copyPathWith(p, key),
			value,
			code,
			expected,
			message,
			text,
			(ctx as Issues)[stopKey]
		)
	}
	const path = (ctx as ContextPath).path!
	path.push(key)
	const stops = ctx._e(value, code, expected, message, text)
	path.pop()
	return stops
}

/**
 * @internal fails a context: a site held as an object, as one whose text a
 * function writes is, or a checker, which is its own
 */
export const failsSite = (
	ctx: FailureContext,
	context: SiteContext,
	data: unknown
): boolean | undefined =>
	ctx._e(data, context.code, context.description, context.x, context.text)

/**
 * @internal as failsKey, of a site held as an object: the missing key, where
 * the site holds what one fails, or the key's value, with the site's context
 * for it or the site itself where it's a context
 */
export const failsKeySite = (
	ctx: FailureContext,
	site: FailureSite,
	data: unknown,
	key: PropertyKey
): boolean | undefined => {
	const path = (ctx as ContextPath)._p ?? (ctx as ContextPath).path!
	path.push(key)
	const value = (data as Keyed)[key]
	const stops =
		value === undefined && site.m && !(key in (data as object)) ?
			failsSite(ctx, site.m, data)
		:	failsSite(ctx, (site.v ?? site) as SiteContext, value)
	path.pop()
	return stops
}

/** @internal what _k is passed of a missing key's context, or nothing */
export const missingTextOf = (missing: SiteContext | undefined): MissingText =>
	missing ? [missing.description, missing.x, missing.text] : []

// each a class only where a build's flag leaves it, as a bundler keeps a class
// that extends another, and all it reads, but drops one in a branch it folds.
// the fields of errors that find their issues once read, as their class and
// the runtime's firstIssue write them
interface UnreadFields {
	_d: unknown
	_j: unknown
	_f: ArkIssue[] | undefined
	_p: PropertyKey[]
	_1: ArkIssue | undefined
	[stopKey]: number
}

// Errors a build writes to find their issues once read (findsOnRead) are
// passed to firstIssue by a program reading only its first, which stops them
// at it (their stop flag), adds it to them (as _1) and writes its message.
// Each written first mid-run deoptimizes every Apply and failure that read
// the field before (its constness or type changes), and the added _1 every
// getter of the errors (their shape, left unstable). So each field is written
// here once, as arktype's runtime does for the errors it builds to wait
// (unreadClassOf), and only where a program reads the errors its calls return.
// Called via @__PURE__ so bundles importing only TransformErrors drop Issues
const seeded = (Ctx: IssuesClass): IssuesClass => {
	if (findsOnRead && readsCallErrors) {
		const seed = new Ctx(0, 0, () => true) as Issues & UnreadFields
		// data and at, each a Smi or not: at is undefined where an Apply's errors
		// start at no element, but a Smi where they do or it pushes no key
		seed._d = seed._j = undefined
		seed._f = []
		seed._p = []
		seed[stopKey] = 1
		const issue: ArkIssue = {
			code: "domain",
			path: [],
			data: 0,
			expected: "",
			message: undefined
		}
		issue.data = issue.message = ""
		seed._1 = issue
	}
	return Ctx
}

// Errors read whole, as most programs read theirs, are one class extending
// none, which is about 25 bytes of a bundle less than one that does: so it
// writes ReadIssues's members again, each as that one's is, and a build that
// reads errors whole drops ReadIssues. Each is written once more for errors
// that find their issues once read, as UnreadIssues is and why
const Issues: IssuesClass = /* @__PURE__ */ seeded(
	(readsErrors ?
		findsOnRead ?
			// named apart, as one bundle may hold both and a name is one class's
			class UnreadArkIssues
				implements StandardSchemaV1.FailureResult, FailureContext
			{
				declare _p: PropertyKey[]
				declare _a: CompactApply | undefined
				declare _d: unknown
				declare _f: ArkIssue[] | undefined
				declare _j: unknown
				declare [stopKey]: number

				constructor(data?: unknown, at?: unknown, apply?: CompactApply) {
					this._p = (at as number) < 0 ? noPath : emptyList()
					this._a = apply
					this._d = data
					this._f = undefined
					this._j = at
					this[stopKey] = 0
				}

				get _(): ArkIssue[] {
					return this._f ?? this._r()
				}

				_r(): ArkIssue[] {
					const found = (this._f = emptyList())
					if (this._a && (this._a(this._d, this), !found.length))
						this._e(this._d, "predicate", "valid", "is invalid")
					return found
				}

				get failFast(): true | undefined {
					return this[stopKey] ? true : undefined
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

				_k(
					apply: CompactApply,
					data: unknown,
					key: PropertyKey,
					expected?: string,
					message?: string,
					text?: SiteContext["text"]
				): boolean | undefined {
					this._p.push(key)
					// read first, as only a value that's undefined can be a missing key's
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

				[Symbol.iterator](): IterableIterator<WrittenIssue> {
					return this.issues[Symbol.iterator]()
				}

				toString(): string {
					return this.summary
				}
			}
		:	class ArkIssues implements StandardSchemaV1.FailureResult, FailureContext {
				declare _: ArkIssue[]
				declare _p: PropertyKey[]
				declare [stopKey]: number

				constructor() {
					this._ = emptyList()
					this._p = emptyList()
					this[stopKey] = 0
				}

				get failFast(): true | undefined {
					return this[stopKey] ? true : undefined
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

				_k(
					apply: CompactApply,
					data: unknown,
					key: PropertyKey,
					expected?: string,
					message?: string,
					text?: SiteContext["text"]
				): boolean | undefined {
					this._p.push(key)
					// read first, as only a value that's undefined can be a missing key's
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

				// constructed by TraversalError wherever its bundle keeps the
				// class: otherwise an Error with the same name, message and
				// errors, and no class in its bundle. Its name is assigned and
				// its errors defined as the class's are, in statements, which
				// gzip to less than one expression building it and which a build
				// writing the flag as a literal folds as well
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

				[Symbol.iterator](): IterableIterator<WrittenIssue> {
					return this.issues[Symbol.iterator]()
				}

				toString(): string {
					return this.summary
				}
			}
	: readsSummary ?
		class extends ((findsOnRead ? UnreadIssues : (
			ReadIssues
		)) as typeof ReadIssues) {
			get summary(): string {
				return summaryOf(this._)
			}
		}
	: findsOnRead ? UnreadIssues
	: ReadIssues) as never
)

/**
 * @internal an errors class: built with nothing, or as a traversal is, with
 * data and a config, and, where its build has it find its issues once read
 * (findsOnRead), with what finds them
 */
export type IssuesClass<errors extends Issues = Issues> = new (
	data?: unknown,
	config?: unknown,
	apply?: CompactApply
) => errors

/**
 * The errors returned by a Type on invalid input.
 */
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
	/**
	 * Each issue's JSON: what it says and where, without its data.
	 */
	toJSON(): readonly unknown[]
	toString(): string
	/**
	 * Each issue, as `issues` holds them.
	 */
	[Symbol.iterator](): IterableIterator<this["issues"][number]>
	/** @internal arktype's errors, which copy their contexts when merged */
	_merge?(merged: Issues, prefix: array<PropertyKey>): void
	/** @internal arktype's errors, grouped by path */
	readonly _i?: ArkIssue[]
}

/** an issue's JSON, as a standalone validator's errors write it */
export interface IssueJson {
	code: ArkErrorCode
	path: (string | number)[]
	expected?: string
	message: string
	errors?: IssueJson[]
}

// an issue as JSON: what it says and where. Never its data, which may be
// private, as a password is, or a bigint or circular, which JSON.stringify
// throws on. A symbol key is written as String writes it, as a path's is.
// Not exported, as issuesNone.ts and issuesLean.ts stand in for this module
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

// non-enumerable on an errors' issues array so JSON.stringify(result.issues)
// and JSON.stringify(errors.issues) serialize each issue without data, actual,
// or non-JSON fields, while keeping issues a plain array of objects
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

declare namespace Issues {
	export type Handler<returns = unknown> = (errors: Issues) => returns
}

// named apart from arktype's subclass, which keeps the name ArkErrors
export { Issues as ArkErrors }

export const definedIssues: IssuesClass<Issues> = Issues

export const issuesClass = (): IssuesClass<Issues> => Issues

export const firstIssuesClass = (): IssuesClass<Issues> => FirstIssues

export class FirstIssues extends Issues {
	constructor() {
		super()
		this[stopKey] = 1
	}
}

export const applyAtKey = (
	ctx: FailureContext,
	apply: CompactApply,
	data: unknown,
	key: PropertyKey,
	...missing: MissingText
): boolean | undefined => ctx._k(apply, data, key, ...missing)

export const applyIssues = (
	apply: CompactApply,
	data: unknown,
	onFail: Issues.Handler | null,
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

// for callers reading every failure's issues as it returns, like assert
export const foundErrors = (
	apply: CompactApply,
	data: unknown,
	onFail: Issues.Handler | null,
	Ctx: new () => Issues = Issues
): unknown => {
	const errors = new Ctx()
	// as issuesOf, which a program of these never ships
	apply(data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return onFail ? onFail(errors) : errors
}

type Keyed = Record<PropertyKey, unknown>

export const issueAt = (
	path: PropertyKey[],
	site: FailureSite,
	data: unknown,
	key: PropertyKey | undefined
): ArkIssue => {
	let context = site.v ?? (site as SiteContext)
	if (key !== undefined) {
		if (site.m && !(key in (data as object))) context = site.m
		else data = (data as Keyed)[key]
	}
	const issue: ArkIssue = {
		code: context.code,
		path: pathAt(path, key),
		data,
		expected: context.description,
		message: context.x
	}
	if (callsSiteText) context.text?.(issue)
	return issue
}

export const throwOnDefault: Issues.Handler = errors => errors.throw()

// a merged issue's message, which names no path, is as it was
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

/**
 * @internal whether an issue's message is a sentence configured or supplied
 * for it, which a summary sets apart from its path with a colon, rather than
 * what's written from what it expected, which follows its path. An issue holds
 * nothing saying which: a message is a sentence of its own unless it begins as
 * the one written from what the issue expects would, so one configured as that
 * text, or as it with more after it, like what the value was, reads on from
 * its path as that would. A union listing its errors wrote its own line
 */
export const isCustomIssue = (issue: ArkIssue): boolean =>
	(
		(listsUnions && issue._l !== undefined) ||
		(labelsValues && issue._n !== undefined)
	) ?
		false
	:	writesText &&
		issue.message !== undefined &&
		!issue.message.startsWith(messageOf(issue))

/**
 * @internal notes that an issue's message is one configured for its code, as
 * `configure({ required: { message } })` does for every missing key. A union
 * says the message its branches' errors share where each was configured for
 * its error's Type or supplied where it was raised, and lists errors saying a
 * code's, which the text alone doesn't tell from those. Defined on the issue
 * so it isn't enumerable, as only what its readers see is. A site whose
 * message is its code's passes this as its `text`, so only a program that
 * configures one holds it
 */
export const codedIssue = <issue extends ArkIssue>(issue: issue): issue =>
	defineProperty(issue, "_c", { value: 2 })

/**
 * @internal a copy of an issue, noted as it was. A union reads a code's note,
 * only of a message that was written, and a summary a label's
 */
export const notedAs = (issue: ArkIssue, copy: ArkIssue): ArkIssue =>
	labelsValues && issue._n !== undefined ? labeledIssue(copy, issue._n)
	: listsUnions && writesText && issue._c ? codedIssue(copy)
	: copy

/** @internal an issue at another path, saying what it did */
export const movedIssue = (issue: ArkIssue, path: PropertyKey[]): ArkIssue =>
	notedAs(issue, {
		code: issue.code,
		path,
		data: issue.data,
		expected: issue.expected,
		message: issue.message
	})

/**
 * @internal the path as arktype's stringifyPath writes it: a key that isn't
 * an identifier is bracketed and quoted, as an index or a symbol (which has no
 * JSON) is bracketed
 */
export const pathOf = (issue: {
	readonly path: readonly PropertyKey[]
}): string => {
	const p = issue.path
	if (!p.length) return ""
	const node = pathNodeOf(p)
	if (node) return node.s
	let path = segOf(p[0], false)
	for (let i = 1; i < p.length; i++) path += segOf(p[i], true)
	return path
}

// one RegExp, as a literal in the loop creates one for each key
const identifierMatcher = /^[$_a-z][\w$]*$/i

/** an issue `lineOf` can format: an `ArkError`, standalone `ArkIssue`, or `PathedIssue` */
export interface ReadableIssue {
	readonly path: readonly PropertyKey[]
	readonly message?: string | undefined
	readonly code?: ArkErrorCode | undefined
	readonly expected?: string | undefined
}

let formatArkError: ((error: ReadableIssue) => string | undefined) | undefined

/** @internal registered by errors.ts so arktype and arktype/runtime share one lineOf */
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
	// a JSON-round-tripped ArkError loses its non-enumerable _n note, keeping
	// either meta/valueMeta.label (JSON.stringify(error)) or `<label> <default>`
	// (ArkErrors.toJSON())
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

/** @internal formats a standalone issue as its line in `errors.summary` */
export const issueLineOf = (issue: ReadableIssue): string => {
	if (listsUnions && (issue as ArkIssue)._l !== undefined)
		return (issue as ArkIssue)._l!
	// every key of a build holding neither an index nor a key to bracket is an
	// identifier, so its path is its keys joined, and it holds no pathOf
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

/**
 * Formats an error as its line in `errors.summary`, e.g.
 * `name must be a string` or `name: Enter a name`.
 */
export const lineOf = (issue: ReadableIssue): string => {
	if (formatArkError) {
		const formatted = formatArkError(issue)
		if (formatted !== undefined) return formatted
	}
	return issueLineOf(issue)
}

// what an issue says where no message is configured for it, naming no path.
// An undeclared key's site says what's expected. Only a missing key's says
// what the value was, since writing any other value would ship a printer
export const messageOf = (issue: {
	readonly code?: ArkErrorCode | undefined
	readonly expected?: string | undefined
}): string =>
	issue.expected !== undefined ?
		issue.code === "required" ?
			`must be ${issue.expected} (was missing)`
		:	`must be ${issue.expected}`
	: issue.code === "required" ? "is missing"
	: "is invalid"

interface ThrownIssues extends Error {
	readonly name: "TraversalError"
	arkErrors: Issues
}

// the class, once its module defines it. A build reading where a program
// names it (namesTraversalError) constructs it, but a module the build
// doesn't read, like a dependency, may import it too: so it's defined as its
// module loads, and assigned here as it is, which a bundler drops with the
// class where nothing imports it. What's thrown is then an instance of the
// class wherever it can be named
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

export const throwIssues = (apply: CompactApply, data: unknown): never => {
	const errors = new Issues()
	apply(data, errors)
	if (!errors._.length) errors._e(data, "predicate", "valid", "is invalid")
	return errors.throw()
}

// declared last, so a build labeling nothing drops them without splitting the
// declarations around them in two, which costs it bytes

/**
 * @internal notes that an issue's message names its value by a label, as
 * `.label("Unit price")` writes `Unit price must be positive`: what its Type
 * expects, said of the label rather than after its path. A summary writes it
 * after the path it failed at without the key the label names, and a union
 * lists it under its label. Defined on the issue so it isn't enumerable, as
 * codedIssue's note is, and configurable, as a union whose errors share a
 * sentence says that in place of its own labeled message
 */
export const labeledIssue = <issue extends ArkIssue>(
	issue: issue,
	label: string
): issue => defineProperty(issue, "_n", { value: label, configurable: true })

/**
 * @internal the path a labeled issue's line writes before its message, then a
 * colon: its own, without the key its label names in its place. An index
 * names no value, so it's kept, as in `prices[0]: Price must be positive`
 */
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
