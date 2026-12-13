import {
	functionNameOf,
	hasDomain,
	isArray,
	isThunk,
	noSuggest,
	objectKindOf,
	throwError,
	type array
} from "@ark/util"
import type { ResolvedConfig } from "../config.ts"
import type { BaseNode } from "../node.ts"
import type { Predicate } from "../predicate.ts"
import type { Morph } from "../roots/morph.ts"
import type {
	ArkError,
	ArkErrorCode,
	ArkErrorInput,
	ArkErrors,
	NodeErrorContextInput,
	RejectInput
} from "./errors.ts"
import {
	ArkErrors as BaseArkErrors,
	issueAt,
	labeledIssue,
	mergeIssues,
	messageOf,
	notedAs,
	pathOf,
	type ArkIssue,
	type CompactApply,
	type FailureContext,
	type FailureSite,
	type SiteContext,
	type UnionSite
} from "./issues.ts"
import {
	callsSiteText,
	findsOnRead,
	labelsValues,
	listsUnions
} from "./issueFeatures.ts"
import type { StandardSchemaV1 } from "./standardSchema.ts"
import { setOwnValue, TransformErrors } from "./transform.ts"
import { inProgress, removedProblemMessage } from "./utils.ts"
import type { ArkEnv } from "./declare.ts"

export type FailHandler = (errors: never) => unknown

export type BranchTraversal = {
	error: ArkIssue | undefined
	/** the errors the branch has added */
	errN: number
}

// what a traversal in no branch holds: every one's, so never written to
const noBranches: BranchTraversal[] = []

export class InternalTraversal implements FailureContext {
	/**
	 * #### the path being validated or morphed
	 *
	 * ✅ array indices represented as numbers
	 * ⚠️ mutated during traversal - use `path.slice(0)` to snapshot
	 * 🔗 use {@link propString} for a stringified version
	 */
	declare path: PropertyKey[]

	declare _errors: BaseArkErrors | undefined

	/**
	 * #### the original value being traversed
	 */
	declare root: unknown

	/**
	 * #### configuration for this traversal
	 *
	 * ✅ options can affect traversal results and error messages
	 * ✅ defaults < global config < scope config
	 * ✅ does not include options configured on individual types
	 */
	declare config: ResolvedConfig

	declare branches: BranchTraversal[]
	/** what it tracks of the cyclic nodes Apply enters, once it enters one */
	declare res: Resolutions | undefined
	/** what it tracks of the cyclic nodes Allows enters, kept separate from Apply's */
	declare allowRes: Resolutions | undefined
	/** whether data a root allowed within the bounds is a tree, so each path is transformed */
	declare isTree: boolean
	/** each cyclic node's transformed data, keyed by the input it transformed */
	declare tfdById: { [id in string]?: Map<unknown, unknown> } | undefined

	/**
	 * the data the innermost running morph received, which `data` reads
	 * from, since root is the input
	 */
	declare recv: unknown
	/** how deep in the root's path the data a morph received is */
	declare recvAt: number
	/** whether a piped node is only checked, to be transformed once Apply finds it valid */
	declare chkOnly: boolean
	/**
	 * the error count a running morph started from, since it fails by
	 * returning any error ctx.error adds after
	 */
	declare retFrom: number | undefined
	/**
	 * the label of the value a running narrow is about, which an error it
	 * raises names it by. Set only by a labeled narrow, so a traversal of
	 * none assigns it
	 */
	declare lbl?: string | undefined
	// a valid input's transforms write into it
	declare inPlace?: true

	/**
	 * #### the context this validation was called with
	 *
	 * ✅ the same object at every path, for predicates and morphs to read
	 * ✅ `undefined` when a call passes none
	 * ✅ typed as declared on `ArkEnv`: `interface ArkEnv { context(): {...} }`
	 */
	declare context: ArkEnv.context | undefined

	constructor(root: unknown, config: ResolvedConfig) {
		this.context = callContext
		if (onContextRead)
			Object.defineProperty(this, "context", { get: onContextRead })
		this.path = []
		this._errors = undefined
		this.root = root
		this.config = config
		this.branches = noBranches
		this.res = undefined
		this.allowRes = undefined
		this.isTree = true
		this.tfdById = undefined
		this.recv = root
		this.recvAt = 0
		this.chkOnly = false
		this.retFrom = undefined
	}

	/**
	 * #### whether {@link currentBranch} (or the traversal root, outside a union) has one or more errors
	 */
	hasError(): boolean {
		return this.errN !== 0
	}

	get currentBranch(): BranchTraversal | undefined {
		return this.branches.length === 0 ?
				undefined
			:	this.branches[this.branches.length - 1]
	}

	/** its result: the data, or its errors passed to `onFail` if it has any */
	fin(onFail?: FailHandler | null): unknown {
		if (this.hasError())
			return onFail ? onFail(this._errors as never) : this._errors

		return this.root
	}

	/** how many errors the current union branch has, or the traversal has outside a union */
	get errN(): number {
		const branches = this.branches
		return branches.length === 0 ?
				(this._errors?.count ?? 0)
			:	branches[branches.length - 1].errN
	}

	get failFast(): boolean {
		return this.branches.length !== 0
	}

	/** starts counting a union branch's errors */
	pushBr(): void {
		const branch: BranchTraversal = { error: undefined, errN: 0 }
		// its first is all most unions nest, and a push onto [] makes room for
		// 17. Once popped, the array still has room for the next
		if (this.branches === noBranches) this.branches = [branch]
		else this.branches.push(branch)
	}

	/** stops counting the innermost union branch's errors, returning it */
	popBr(): BranchTraversal | undefined {
		return this.branches.pop()
	}

	/**
	 * @internal
	 * Convenience for casting from InternalTraversal to Traversal
	 * for cases where the extra methods on the external type are expected, e.g.
	 * a morph or predicate.
	 */
	get external(): Traversal {
		return this as never
	}

	/**
	 * an error from a node's context and the data it rejected
	 *
	 * @internal a node's error, which arktype's traversal writes from its
	 * context, and this one, checking Allows for arktype, adds as an issue
	 */
	nodeError<input extends NodeErrorContextInput>(
		input: input,
		data: unknown
	): ArkError<input["code"]>
	nodeError(input: NodeErrorContextInput, data: unknown): ArkError {
		return this.addError({
			code: input.code,
			path: this.path.slice(),
			data,
			expected: input.description
		}) as never
	}

	/** @internal a validator's failure, as its errors take one */
	_e(
		data: unknown,
		code: ArkErrorCode,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): boolean {
		const issue: ArkIssue = {
			code,
			path: this.path.slice(),
			data,
			expected,
			message
		}
		if (callsSiteText) text?.(issue)
		this.addError(issue)
		return this.failFast
	}

	/** @internal a validator's key, as its errors enter one */
	_k(
		apply: CompactApply,
		data: unknown,
		key: PropertyKey,
		expected?: string,
		message?: string,
		text?: SiteContext["text"]
	): boolean | undefined {
		this.path.push(key)
		// read first, as only a value that's undefined can be a missing key's,
		// and whether a key any site passes is in data is a call
		const value = (data as Record<PropertyKey, unknown>)[key]
		const stops =
			(
				value === undefined &&
				arguments.length > 3 &&
				!(key in (data as object))
			) ?
				this._e(data, "required", expected, message, text)
			:	!apply(value, this)
		this.path.pop()
		return stops
	}

	/** @internal */
	failsUnion(
		branches: readonly CompactApply[],
		site: UnionSite,
		data: unknown
	): boolean {
		// a standalone union's site is a context like any other
		this.addError(issueAt(this.path, site as FailureSite, data, undefined))
		return this.failFast
	}

	/** @internal */
	addError<error extends ArkIssue>(error: error): error {
		if (this.currentBranch) this.failBranch(error)
		else {
			const errors = errorsOf(this)
			// errors a build wrote to find their issues once read hold no field
			// to assign: theirs is a getter's
			if (findsOnRead || errors._.length) errors._.push(error)
			else errors._ = [error]
		}
		return error
	}

	/**
	 * @internal adds the errors of a validator called with this traversal,
	 * returning its own
	 */
	piped(errors: BaseArkErrors): BaseArkErrors {
		const target = errorsOf(this)
		if (target._merge) target._merge(errors, this.path)
		else {
			for (const issue of errors._) {
				target._.push(
					listsUnions && issue._m ?
						issue._m(this.path)
						// its message, which names no path, is as a callback read it
					:	notedAs(issue, { ...issue, path: [...this.path, ...issue.path] })
				)
			}
		}
		return target
	}

	/** @internal */
	createErrors(): BaseArkErrors {
		return new BaseArkErrors()
	}

	failBranch(error: ArkIssue): void {
		const branch = this.currentBranch!
		branch.error = error
		branch.errN++
	}
}

export class Traversal extends InternalTraversal {
	/**
	 * #### {@link ArkErrors} that will be part of this traversal's finalized result
	 *
	 * ✅ will always be empty for a valid traversal
	 */
	get errors(): ArkErrors {
		return errorsOf(this) as never
	}

	/**
	 * #### the data being validated or morphed
	 *
	 * ✅ the value at {@link path}, as transformed by any morphs that have already run
	 */
	get data(): unknown {
		let result: any = this.recv
		for (let i = this.recvAt; i < this.path.length; i++)
			result = result?.[this.path[i]]

		return result
	}

	/**
	 * #### a string representing {@link path}
	 *
	 * @propString
	 */
	get propString(): string {
		// as an issue's path is written, by what a build keeps to write one: a
		// callback holding this is what has a build bracket keys and indices
		return pathOf(this)
	}

	/**
	 * #### add an {@link ArkError} and return `false`
	 *
	 * ✅ useful for predicates like `.narrow`
	 * ✅ `{ message: "Enter a valid email" }` is the whole sentence an issue says
	 * 🔗 to say what the value must be, as `must be even`, pass `"even"` to {@link mustBe}
	 */
	reject(input: RejectInput): false {
		this.raise(input)
		return false
	}

	/**
	 * #### add an {@link ArkError} from a description and return `false`
	 *
	 * ✅ useful for predicates like `.narrow`
	 * 🔗 equivalent to {@link reject}({ expected })
	 */
	mustBe(expected: string): false {
		this.raise(expected)
		return false
	}

	/**
	 * #### add and return an {@link ArkError}
	 *
	 * ✅ useful for morphs like `.pipe`
	 * ⚠️ a string is what the value must be: `error("valid JSON")` reads `must be valid JSON`, so pass a sentence as `{ message }`
	 */
	error<input extends ArkErrorInput>(
		input: input
	): ArkError<
		input extends { code: ArkErrorCode } ? input["code"] : "predicate"
	>
	error(input: ArkErrorInput): ArkError {
		this.retFrom ??= errorsOf(this).count
		return this.raise(input)
	}

	protected raise(input: ArkErrorInput): ArkError {
		throwOnProblem(input)
		const supplied: SuppliedIssue =
			typeof input === "object" ? (input as never) : { expected: input }
		const code = supplied.code ?? "predicate"
		const issue: ArkIssue = {
			code,
			path: [
				...(supplied.prefixPath ?? []),
				...(supplied.path ?? this.path),
				...(supplied.relativePath ?? [])
			],
			data: "data" in supplied ? supplied.data : this.data,
			// a keyword raises its errors with the description of what it checks
			// a code of its own is written without what its rule describes
			expected:
				supplied.expected ??
				supplied.description ??
				(code === "predicate" || supplied.morph ?
					describePredicate(supplied)
				:	"valid")
		}
		// a message supplied is a sentence of its own, set apart from its path,
		// unless it begins as what's written from what's expected would or is
		// arktype's own invalidInput ({ expected: "valid", message: "is invalid" })
		if (supplied.message !== undefined) issue.message = supplied.message
		// a pipe.try morph writes what it threw beside what it expected
		else if (supplied.cause !== undefined && supplied.morph) {
			try {
				issue.message = `must be ${issue.expected} (${String(supplied.cause)})`
			} catch {
				// a cause String can't write, like a null-prototype object, is left out
			}
		}
		// what the value was is written only where it's supplied
		else if (supplied.actual)
			issue.message = `must be ${issue.expected} (was ${supplied.actual})`
		// as arktype labels its error in en, the only locale a standalone
		// validator, whose traversal this is, writes
		if (labelsValues && raisesLabeled(this, supplied)) {
			issue.message = `${this.lbl} ${issue.message ?? messageOf(issue)}`
			labeledIssue(issue, this.lbl)
		}
		return this.addError(issue) as never
	}
}

/**
 * @internal whether an error a narrow raises is what arktype writes of the
 * value it narrows, which it names by the label of the narrow running: one
 * saying what the value must be, not a message of its own or an error about
 * another path
 */
export const raisesLabeled = (
	ctx: InternalTraversal,
	supplied: SuppliedIssue
): ctx is InternalTraversal & { lbl: string } =>
	ctx.lbl !== undefined &&
	(supplied.code ?? "predicate") === "predicate" &&
	supplied.message === undefined &&
	supplied.path === undefined &&
	supplied.relativePath === undefined &&
	supplied.prefixPath === undefined

/**
 * @internal what the error a keyword raises says in place of the keyword's
 * own text, where its node is configured with a message or described again
 */
export type Says = {
	message?: string
	description?: string
	// described again, it's no longer its keyword's, whose phrase a locale writes
	meta?: {}
}

/**
 * @internal the keywords' narrows and morphs that raise the error their node
 * would add, to hold what threw as its cause or to return what they parsed.
 * raise builds that error from what it's passed, so the node calling one
 * passes it what {@link saysOf} reads of its meta as a third argument. No
 * callback of a program's is passed anything of the node it's on
 */
export const raisesAsNode: WeakSet<Function> = /* @__PURE__ */ new WeakSet()

/**
 * @internal what a node's meta has the error its keyword raises say: the
 * message it's configured with, and what it's described as once that's no
 * longer the keyword's phrase. Each a string, as compiled code writes them
 * where it calls the keyword
 */
export const saysOf = (
	meta: ArkEnv.meta,
	callback: object
): Says | undefined => {
	if (!raisesAsNode.has(callback as never)) return
	const says =
		typeof meta.message === "string" ? { message: meta.message } : undefined
	return meta.keyword === undefined && meta.description !== undefined ?
			{ ...says, description: meta.description, meta: {} }
		:	says
}

export class FirstIssueTraversal extends Traversal {
	override get failFast(): boolean {
		return true
	}

	override fin(onFail?: FailHandler | null): unknown {
		this._errors?._.splice(1)
		return super.fin(onFail)
	}
}

// what raise reads of what ctx.reject() or ctx.error() is passed. A build
// refuses a callback passing another key, which arktype's error would keep and
// this one drops, so @ark/aot's list of them is checked against this
/** @internal */
export type SuppliedIssue = {
	code?: ArkErrorCode
	path?: array<PropertyKey>
	relativePath?: array<PropertyKey>
	prefixPath?: array<PropertyKey>
	data?: unknown
	expected?: string
	description?: string
	actual?: string
	message?: string
	morph?: Morph
	cause?: unknown
	predicate?: Predicate
}

// 2.x's slot, which a cast or JavaScript still passes, throws in arktype and
// in a precompiled validator alike rather than raising a predicate's error
export const throwOnProblem = (input: ArkErrorInput): void => {
	if (typeof input === "object" && "problem" in input)
		throwError(removedProblemMessage)
}

export const errorsOf = (ctx: InternalTraversal): BaseArkErrors =>
	(ctx._errors ??= ctx.createErrors())

export const applyRejected = (
	node: BaseNode,
	data: unknown,
	config: ResolvedConfig,
	onFail: FailHandler | null,
	ctor: typeof InternalTraversal
): unknown => {
	const ctx = new ctor(data, config)
	node.tApply(data, ctx)
	return ctx.fin(onFail)
}

const receive = (ctx: InternalTraversal, data: unknown): void => {
	ctx.recv = data
	ctx.recvAt = ctx.path.length
}

export const describePredicate = (ctx: {
	predicate?: Predicate
	morph?: Morph
}): string => {
	const fn = ctx.predicate ?? ctx.morph
	return `valid according to ${(fn && functionNameOf(fn)) || "an anonymous predicate"}`
}

export const tryMorph =
	(morph: Morph): Morph =>
	(In, ctx) => {
		try {
			return morph(In, ctx)
		} catch (cause) {
			return ctx.error({ code: "predicate", morph, cause })
		}
	}

export const execMorph =
	(regex: RegExp): Morph =>
	(s: string) =>
		regex.exec(s)

export const callMorph = (
	ctx: InternalTraversal,
	morph: Morph,
	data: unknown,
	label?: string
): unknown => {
	const { recv, recvAt, lbl } = ctx
	receive(ctx, data)
	ctx.retFrom = undefined
	if (label !== undefined) ctx.lbl = label
	let result: unknown
	try {
		result = morph(data as never, ctx as never)
	} finally {
		ctx.recv = recv
		ctx.recvAt = recvAt
		if (label !== undefined) ctx.lbl = lbl
	}
	return ctx.retFrom === undefined ? result : returned(ctx, result)
}

// a morph returning errors ctx.error added fails with them
const returned = (ctx: InternalTraversal, result: unknown): unknown =>
	(
		typeof result === "object" &&
		ctx._errors!._.includes(result as never, ctx.retFrom)
	) ?
		ctx._errors
	:	result

export const transform = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown
): unknown =>
	node.tfsById ?
		transformResolution(ctx, node.id, data, node.tTransform!, node)
	:	transformAcyclic(ctx, node, data)

const transformAcyclic = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown
): unknown => transformed(ctx, node.tTransform!(data, ctx), data)

export const transformed = (
	ctx: InternalTraversal,
	result: unknown,
	data: unknown
): unknown => {
	if (!(result instanceof TransformErrors)) return result
	addMorphErrs(ctx, result)
	return data
}

export const pipeOf = (node: BaseNode): TraversePipe =>
	node.hasAlias ? pipe : pipeAcyclicOf(node)

// apart from pipeOf, so pipe needn't read what reads it: a minifier counting
// references, as SWC does through a file holding a direct eval, keeps two
// declarations reading each other, and with them all a cyclic node reaches
const pipeAcyclicOf = (node: BaseNode): TraversePipe =>
	node.tfs ? pipeTransformed
	: node.allowsCtx || node.reportsPred ? pipeChecked
	: pipeApplied

export type TraversePipe = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown
) => unknown

export const pipeChecked: TraversePipe = (ctx, node, data) =>
	allowsPiped(ctx, node, data) ? data : errorsOf(ctx)

// a node reading no pipe state is applied as is
export const pipeApplied: TraversePipe = (ctx, node, data) => {
	if (node.allows(data)) return data
	node.tApply(data, ctx)
	return errorsOf(ctx)
}

export const pipeTransformed: TraversePipe = (ctx, node, data) =>
	allowsPiped(ctx, node, data) ?
		transformPiped(ctx, node, data, transformAcyclic)
	:	errorsOf(ctx)

export const pipe: TraversePipe = (ctx, node, data) => {
	if (!node.hasAlias) return pipeAcyclicOf(node)(ctx, node, data)
	if (!node.allows(data)) {
		applyPipedResolution(ctx, node, data)
		return errorsOf(ctx)
	}
	if (!node.tfs) return data
	// a morph's output can share objects an earlier pass cached
	const { tfdById, isTree } = ctx
	ctx.tfdById = undefined
	ctx.isTree = true
	const result = transformPiped(ctx, node, data, transform)
	ctx.tfdById = tfdById
	ctx.isTree = isTree
	return result
}

const allowsPiped = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown
): boolean => {
	// Allows would detach a contextual node's predicates from this path
	if (node.allowsCtx || node.reportsPred) return applyPiped(ctx, node, data)
	if (node.allows(data)) return true
	applyPiped(ctx, node, data)
	return false
}

const transformPiped = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown,
	transformNode: typeof transform
): unknown => {
	const { recv, recvAt } = ctx
	const errN = ctx.errN
	const result = transformNode(ctx, node, data)
	ctx.recv = recv
	ctx.recvAt = recvAt
	return ctx.errN > errN ? errorsOf(ctx) : result
}

const applyPiped = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown
): boolean => {
	const errN = ctx.errN
	const { recv, recvAt, chkOnly } = ctx
	receive(ctx, data)
	ctx.chkOnly = true
	node.tApply(data, ctx)
	ctx.chkOnly = chkOnly
	ctx.recv = recv
	ctx.recvAt = recvAt
	return ctx.errN === errN
}

// a morph's output is new data, tracked from the cyclic node's root
const applyPipedResolution = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown
): void => {
	const { recv, recvAt, chkOnly } = ctx
	receive(ctx, data)
	ctx.chkOnly = true
	const piped = traversalOf(ctx, data)
	piped.chkOnly = true
	const { _errors } = applyCyclic(node, data, piped)
	if (_errors) addErrors(ctx, _errors)
	ctx.chkOnly = chkOnly
	ctx.recv = recv
	ctx.recvAt = recvAt
}

export const transformsValid = (ctx: InternalTraversal): boolean =>
	ctx.branches.length === 0 && !ctx.chkOnly

export const transformedInApply = (
	ctx: InternalTraversal,
	result: unknown
): void => {
	if (result instanceof TransformErrors) addMorphErrs(ctx, result)
}

export const transformIfAllowed = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown
): boolean => {
	if (!transformsValid(ctx)) return false
	if (node.hasAlias) {
		const untracked = allowsAcyclic(node, data)
		if (!(untracked ?? allowsInTraversal(node, data, traversalOf(ctx, data))))
			return false
		// as at a root, allowed data is a tree
		ctx.isTree = untracked === undefined
		ctx.tfdById = undefined
	} else if (!allowsInBranch(ctx, node, data)) return false
	transformedInApply(ctx, transform(ctx, node, data))
	return true
}

// a predicate reading ctx sees this path; an error it adds fails the branch
export const allowsInBranch = (
	ctx: InternalTraversal,
	node: BaseNode,
	data: unknown
): boolean =>
	node.checksCtx ?
		allowsInBranchBy(ctx, node.tAllows, data, node)
	:	node.allows(data)

// what a callback that only returns its reports is passed where they go unread
export const silentCtx = {
	mustBe: (): false => false,
	reject: (): false => false,
	get context(): ArkEnv.context | undefined {
		return onContextRead ? onContextRead() : callContext
	}
}

/**
 * the context of the validation in progress. Validation is synchronous, so
 * one slot holds it, and every traversal the call creates reads it there:
 * a root's, a union branch's or a cyclic continuation's, compiled or not
 */
let callContext: ArkEnv.context | undefined

/** runs a validation, whose traversals each read `context` */
export const inContext = <result>(
	context: ArkEnv.context | undefined,
	run: () => result
): result => {
	const outer = callContext
	callContext = context
	try {
		return run()
	} finally {
		callContext = outer
	}
}

// what reading ctx.context does where no call can pass one, as a Type checks
// a literal while it's defined
let onContextRead: (() => never) | undefined

/** runs `run`, where each read of a traversal's context calls `onRead` */
export const readingContextWith = <result>(
	onRead: () => never,
	run: () => result
): result => {
	const outer = onContextRead
	onContextRead = onRead
	try {
		return run()
	} finally {
		onContextRead = outer
	}
}

/** what `withContext` binds: a Type, or the validator a build precompiled from one */
export interface ContextualTarget {
	(data: unknown): unknown
	assert(data: unknown): unknown
	allows(data: unknown): boolean
	"~standard": StandardSchemaV1.Props
}

/**
 * a Type's validation, each run in `context`. As small as it is to create,
 * so a form can bind what it has saved on each render to a Type that's
 * defined, and precompiled, once
 */
export const withContextOf = (
	t: ContextualTarget,
	context: ArkEnv.context
): ContextualTarget => {
	const standard = t["~standard"]
	const bound = Object.assign(
		(data: unknown) => inContext(context, () => t(data)),
		{
			assert: (data: unknown) => inContext(context, () => t.assert(data)),
			allows: (data: unknown) => inContext(context, () => t.allows(data))
		}
	)
	if (standard) {
		// as the Type's, with its vendor's own members like _c, but validating in context
		Object.defineProperty(bound, "~standard", {
			value: Object.defineProperties(
				{},
				{
					...Object.getOwnPropertyDescriptors(standard),
					validate: {
						value: (value: unknown, options?: StandardSchemaV1.Options) =>
							inContext(context, () => standard.validate(value, options)),
						enumerable: true
					}
				}
			),
			enumerable: true
		})
	}
	return bound as never
}

// takes Allows, since a precompiled validator has no node
export const allowsInBranchBy = (
	ctx: InternalTraversal,
	allows: TraverseAllows,
	data: unknown,
	node?: BaseNode
): boolean => {
	const pathLength = ctx.path.length
	const outerAllowRes = ctx.allowRes
	ctx.pushBr()
	try {
		const allowed = allows.call(node, data, ctx)
		return ctx.currentBranch!.errN === 0 && allowed
	} finally {
		ctx.popBr()
		// compiled Allows returns false without popping the keys it pushed. Set
		// only then, as an array's length is set by a call
		if (ctx.path.length !== pathLength) ctx.path.length = pathLength
		if (!outerAllowRes) ctx.allowRes = undefined
	}
}

// a call V8 can't inline until data fails, so a guarded transform compiles with its checks
export const disallowed = (): false => false

// the last string a loop's Allows rejected, so Apply needn't rematch it
let rejectedBy: unknown
let rejectedValue: unknown

export const rejected = (
	allows: (data: unknown) => boolean,
	value: unknown
): false => {
	if (typeof value === "string") {
		rejectedBy = allows
		rejectedValue = value
	}
	return false
}

export const rejects = (
	allows: (data: unknown) => boolean,
	value: unknown
): boolean => {
	if (value !== rejectedValue || allows !== rejectedBy) return !allows(value)
	rejectedBy = rejectedValue = undefined
	return true
}

// sticky matching only pays off on longer strings
const minStickyLength = 16
// charCodeAt loop beats Irregexp call overhead on short ASCII-range strings
const maxShortAsciiLength = 12
// SWAR Int32Array scan beats Irregexp sticky unrolling past ~256 chars
const minSwarLength = 256
// 4 bytes below buffer size (16384) so written === len implies read === len
const swarChunkBytes = 16380
const swarWasmChunkBytes = 65532
// 0x80808080 | 0 written as a literal so esbuild tree-shakes it when SWAR is unused
const swarSignMask = -2139062144

// 326-byte WebAssembly SIMD128 ASCII range scanner:
// (memory (export "m") 1)
// (func (export "f") (param $len i32) (param $lo i32) (param $span i32) (result i32))
// returns 1 iff every byte in m[0..len-1] satisfies (byte - lo) u<= span,
// using 128-byte unrolled aligned v128 i8x16.sub + i8x16.gt_u loops with early exit
const swarWasmBytes = /* @__PURE__ */ new Uint8Array([
	0, 97, 115, 109, 1, 0, 0, 0, 1, 8, 1, 96, 3, 127, 127, 127, 1, 127, 3, 2, 1,
	0, 5, 3, 1, 0, 1, 7, 9, 2, 1, 109, 2, 0, 1, 102, 0, 0, 10, 157, 2, 1, 154, 2,
	2, 2, 127, 2, 123, 32, 1, 253, 15, 33, 5, 32, 2, 253, 15, 33, 6, 32, 0, 65,
	128, 1, 79, 4, 64, 32, 0, 65, 255, 0, 107, 33, 4, 3, 64, 32, 3, 253, 0, 4, 0,
	32, 5, 253, 113, 32, 6, 253, 40, 32, 3, 253, 0, 4, 16, 32, 5, 253, 113, 32, 6,
	253, 40, 253, 80, 32, 3, 253, 0, 4, 32, 32, 5, 253, 113, 32, 6, 253, 40, 32,
	3, 253, 0, 4, 48, 32, 5, 253, 113, 32, 6, 253, 40, 253, 80, 253, 80, 32, 3,
	253, 0, 4, 64, 32, 5, 253, 113, 32, 6, 253, 40, 32, 3, 253, 0, 4, 80, 32, 5,
	253, 113, 32, 6, 253, 40, 253, 80, 32, 3, 253, 0, 4, 96, 32, 5, 253, 113, 32,
	6, 253, 40, 32, 3, 253, 0, 4, 112, 32, 5, 253, 113, 32, 6, 253, 40, 253, 80,
	253, 80, 253, 80, 253, 83, 4, 64, 65, 0, 15, 11, 32, 3, 65, 128, 1, 106, 34,
	3, 32, 4, 73, 13, 0, 11, 11, 32, 3, 65, 16, 106, 32, 0, 77, 4, 64, 32, 0, 65,
	15, 107, 33, 4, 3, 64, 32, 3, 253, 0, 4, 0, 32, 5, 253, 113, 32, 6, 253, 40,
	253, 83, 4, 64, 65, 0, 15, 11, 32, 3, 65, 16, 106, 34, 3, 32, 4, 73, 13, 0,
	11, 11, 32, 3, 32, 0, 73, 4, 64, 3, 64, 32, 3, 45, 0, 0, 32, 1, 107, 32, 2,
	75, 4, 64, 65, 0, 15, 11, 32, 3, 65, 1, 106, 34, 3, 32, 0, 73, 13, 0, 11, 11,
	65, 1, 11
])

type SwarWasmExports = {
	m: { buffer: ArrayBufferLike }
	f: (len: number, lo: number, span: number) => number
}

type SwarWebAssembly = {
	Module: new (bytes: Uint8Array) => object
	Instance: new (mod: object) => { exports: SwarWasmExports }
}

type RepeatedPlan = {
	sticky: RegExp
	min: number
	lo: number
	hi: number
	loM: number
	hiM: number
}

type SwarChunkScanner = (
	s: string,
	len: number,
	lo: number,
	hi: number,
	loM: number,
	hiM: number
) => boolean

const repeatedPlans = /* @__PURE__ */ new WeakMap<RegExp, RepeatedPlan>()

// returns [lo, hi] when atom matches a single contiguous ASCII range [0..127]
const asciiRangeOf = (
	atom: string,
	pattern: RegExp
): [number, number] | undefined => {
	if (pattern.ignoreCase) return
	if (atom === "\\d") return [48, 57]
	if (atom.length === 1) {
		if (atom === ".") return
		const c = atom.charCodeAt(0)
		return c < 128 ? [c, c] : undefined
	}
	if (!atom.startsWith("[") || !atom.endsWith("]") || atom[1] === "^") return
	for (let i = 1; i < atom.length - 1; i++) {
		const c = atom.charCodeAt(i)
		if (c >= 128) return
		if (c === 92) {
			const next = atom[++i]
			if (next !== "\\" && next !== "-" && next !== "]" && next !== "d") return
		}
	}
	const single = new RegExp(`^${atom}$`, pattern.flags)
	let lo = -1
	let hi = -1
	for (let c = 0; c < 128; c++) {
		if (single.test(String.fromCharCode(c))) {
			if (lo === -1) lo = c
			else if (hi !== c - 1) return
			hi = c
		}
	}
	return lo !== -1 ? [lo, hi] : undefined
}

const makeRepeatedPlan = (pattern: RegExp): RepeatedPlan => {
	const body = pattern.source.slice(1, -1)
	const flags = `${pattern.flags}y`
	let atom: string
	let min: number
	if (body.endsWith("*")) {
		atom = body.slice(0, -1)
		min = 0
	} else if (body.endsWith("+")) {
		atom = body.slice(0, -1)
		min = 1
	} else {
		const brace = body.lastIndexOf("{")
		atom = body.slice(0, brace)
		min = +body.slice(brace + 1, -2)
	}
	// unrolling lets V8 Irregexp check bounds once per 16-64 chars instead of
	// every char; fall back when min > minStickyLength, u-flag needs code-point
	// count > 1, or atom is large
	const sticky =
		min > minStickyLength || (pattern.unicode && min > 1) || atom.length > 32 ?
			new RegExp(body, flags)
		:	new RegExp(`(?:${atom.repeat(16)})*${atom}*`, flags)
	const range =
		typeof TextEncoder === "function" ? asciiRangeOf(atom, pattern) : undefined
	const lo = range ? range[0] : -1
	const hi = range ? range[1] : -1
	return {
		sticky,
		min,
		lo,
		hi,
		loM: lo >= 0 ? (lo * 0x01010101) | 0 : 0,
		hiM: hi >= 0 ? ((127 - hi) * 0x01010101) | 0 : 0
	}
}

let swarScan: SwarChunkScanner | undefined

const initSwarScan = (): SwarChunkScanner => {
	const te = new TextEncoder()
	const swarGlobal: { WebAssembly?: SwarWebAssembly } = globalThis as never
	const wasm = swarGlobal.WebAssembly
	if (wasm) {
		try {
			const exports = new wasm.Instance(new wasm.Module(swarWasmBytes)).exports
			const mem = new Uint8Array(exports.m.buffer)
			const scanWasm = exports.f
			const scanWasmChunk = (
				s: string,
				len: number,
				lo: number,
				span: number
			): boolean =>
				// with len <= 65532 and 65536-byte memory, written === len proves read === len and ASCII-only
				te.encodeInto(s, mem).written === len && scanWasm(len, lo, span) === 1
			return (swarScan = (s, len, lo, hi) => {
				const span = hi - lo
				if (len <= swarWasmChunkBytes) return scanWasmChunk(s, len, lo, span)
				for (let off = 0; off < len; off += swarWasmChunkBytes) {
					const chunk = s.slice(off, off + swarWasmChunkBytes)
					if (!scanWasmChunk(chunk, chunk.length, lo, span)) return false
				}
				return true
			})
		} catch {
			// fall back to JS Int32Array SWAR under --jitless or strict CSP
		}
	}
	const buf = new Uint8Array(16384)
	const a = new Int32Array(buf.buffer)
	const scanSwarChunk: SwarChunkScanner = (s, len, lo, hi, loM, hiM) => {
		// with len <= 16380 and 16384-byte buf, written === len proves read === len and ASCII-only
		if (te.encodeInto(s, buf).written !== len) return false
		const n32 = len >> 2
		const end = n32 - 7
		let i = 0
		for (; i < end; i += 8) {
			const w0 = a[i]
			const w1 = a[i + 1]
			const w2 = a[i + 2]
			const w3 = a[i + 3]
			const w4 = a[i + 4]
			const w5 = a[i + 5]
			const w6 = a[i + 6]
			const w7 = a[i + 7]
			const b0 = (w0 - loM) | (w0 + hiM) | ((w1 - loM) | (w1 + hiM))
			const b1 = (w2 - loM) | (w2 + hiM) | ((w3 - loM) | (w3 + hiM))
			const b2 = (w4 - loM) | (w4 + hiM) | ((w5 - loM) | (w5 + hiM))
			const b3 = (w6 - loM) | (w6 + hiM) | ((w7 - loM) | (w7 + hiM))
			if ((b0 | b1 | (b2 | b3)) & swarSignMask) return false
		}
		for (; i < n32; i++) {
			const w = a[i]
			if (((w - loM) | (w + hiM)) & swarSignMask) return false
		}
		for (let j = n32 << 2; j < len; j++) {
			const c = buf[j]
			if (c < lo || c > hi) return false
		}
		return true
	}
	return (swarScan = (s, len, lo, hi, loM, hiM) => {
		if (len <= swarChunkBytes) return scanSwarChunk(s, len, lo, hi, loM, hiM)
		for (let off = 0; off < len; off += swarChunkBytes) {
			const chunk = s.slice(off, off + swarChunkBytes)
			if (!scanSwarChunk(chunk, chunk.length, lo, hi, loM, hiM)) return false
		}
		return true
	})
}

const matchesAsciiRangeSwar = (
	data: string,
	len: number,
	plan: RepeatedPlan
): boolean => {
	const { lo, hi, loM, hiM } = plan
	const c0 = data.charCodeAt(0)
	if (c0 < lo || c0 > hi) return false
	return (swarScan ?? initSwarScan())(data, len, lo, hi, loM, hiM)
}

let lastRepeatedPat: RegExp | undefined
let lastRepeatedPlan: RepeatedPlan | undefined

export const matchesRepeated = (pattern: RegExp, data: string): boolean => {
	const len = data.length
	let plan: RepeatedPlan | undefined
	if (pattern === lastRepeatedPat) plan = lastRepeatedPlan
	else {
		plan = repeatedPlans.get(pattern)
		if (!plan) {
			plan = makeRepeatedPlan(pattern)
			repeatedPlans.set(pattern, plan)
		}
		lastRepeatedPat = pattern
		lastRepeatedPlan = plan
	}
	if (plan!.lo >= 0) {
		if (len < maxShortAsciiLength) {
			if (len < plan!.min) return false
			const { lo, hi } = plan!
			for (let i = 0; i < len; i++) {
				const c = data.charCodeAt(i)
				if (c < lo || c > hi) return false
			}
			return true
		}
		if (len >= minSwarLength)
			return len >= plan!.min && matchesAsciiRangeSwar(data, len, plan!)
	}
	if (len < minStickyLength) return pattern.test(data)
	const sticky = plan!.sticky
	sticky.lastIndex = 0
	return sticky.test(data) && sticky.lastIndex === len
}

// a morph that returns ctx.errors has already added them
export const addErrors = (
	ctx: InternalTraversal,
	errors: BaseArkErrors
): void => {
	if (errors === ctx._errors) return
	const target = errorsOf(ctx)
	if (target._merge) target._merge(errors, ctx.path)
	else mergeIssues(target, errors, ctx.path)
}

export const addMorphErrs = (
	ctx: InternalTraversal,
	errors: TransformErrors,
	key?: PropertyKey
): void => {
	const { path, recv, recvAt } = ctx
	for (const { reversedPath, result, data } of errors.entries) {
		ctx.path = [...path]
		if (key !== undefined) ctx.path.push(key)
		for (let i = reversedPath.length - 1; i >= 0; i--)
			ctx.path.push(reversedPath[i])
		receive(ctx, data)
		addErrors(ctx, result)
	}
	ctx.path = path
	ctx.recv = recv
	ctx.recvAt = recvAt
}

export const transformResolution = (
	ctx: InternalTraversal,
	id: string,
	data: unknown,
	transform: TraverseTransform,
	node?: BaseNode
): unknown => {
	if (!ctx.isTree || !hasDomain(data, "object"))
		return transformed(ctx, transform.call(node, data, ctx), data)
	const transformedByData = ((ctx.tfdById ??= {})[id] ??= new Map())
	if (transformedByData.has(data)) {
		const result = transformedByData.get(data)
		if (result !== transforming) return result
		// a cycle reached data, so its output will fill this placeholder
		const placeholder = isArray(data) ? [] : {}
		transformedByData.set(data, placeholder)
		return placeholder
	}
	transformedByData.set(data, transforming)
	const result = transformed(ctx, transform.call(node, data, ctx), data)
	const placeholder = transformedByData.get(data)
	if (placeholder === transforming || !canFill(placeholder, result)) {
		transformedByData.set(data, result)
		// a later step may pass this output back
		if (hasDomain(result, "object")) transformedByData.set(result, result)
		return result
	}
	Object.defineProperties(
		placeholder as object,
		Object.getOwnPropertyDescriptors(result)
	)
	transformedByData.set(placeholder, placeholder)
	return Object.setPrototypeOf(placeholder, Object.getPrototypeOf(result))
}

class Resolutions {
	seen: { [id in string]?: Map<unknown, ResolutionState> } = {}
	// untracked until data is deep or broad enough to be cyclic
	tracked = true
	// reused by depth, so entering doesn't allocate
	frames: ResolvingFrame[] | undefined = undefined
	depth = 0
	/** how many nodes were entered while untracked, bounded so a cycle can't run forever */
	visits = 0
	/** whether a failure was recorded, so untracked lookups still find it */
	hasFailed = false
	/** how many resolutions were entered, numbering each */
	nEntered = 0
	assumedFrom = Number.POSITIVE_INFINITY
	assumed: unknown[] | undefined = undefined
	/** the first reported invalid resolution reached */
	invalid: InvalidResolution | undefined = undefined
}

const resolutionsOf = (ctx: InternalTraversal): Resolutions =>
	(ctx.res ??= new Resolutions())

const allowResolutionsOf = (ctx: InternalTraversal): Resolutions =>
	(ctx.allowRes ??= new Resolutions())

// undefined once entered, else whether data is known or assumed valid
export const enterResolution = (
	ctx: InternalTraversal,
	id: string,
	data: unknown
): boolean | undefined =>
	enterResolutionIn(allowResolutionsOf(ctx), ctx, id, data)

const enterResolutionIn = (
	res: Resolutions,
	ctx: InternalTraversal,
	id: string,
	data: unknown
): boolean | undefined => {
	// untracked, every state is a failure, so none is looked up
	const states = res.tracked || res.hasFailed ? res.seen[id] : undefined
	const state = states?.get(data)
	if (state !== undefined) {
		if (typeof state === "number") {
			if (state < res.assumedFrom) res.assumedFrom = state
			return true
		}
		if (typeof state === "boolean") return state
		if (ctx.currentBranch) {
			ctx.failBranch(state.error)
			return false
		}
		if (state.reported) {
			res.invalid ??= state
			return false
		}
		// its errors were discarded with a branch, so it's traversed again
	}
	if (
		!res.tracked &&
		(res.depth >= maxAliasDepth || ++res.visits > maxAliasVisits)
	)
		throw untrackedBound
	const frame = ((res.frames ??= [])[res.depth++] ??= {
		id,
		data,
		entered: 0,
		errN: 0,
		outerInvalid: undefined,
		assumedOuter: 0,
		assumedLength: 0
	})
	frame.id = id
	frame.data = data
	frame.errN = ctx.errN
	if (!res.tracked) return
	;(states ?? (res.seen[id] = new Map())).set(data, ++res.nEntered)
	frame.entered = res.nEntered
	frame.outerInvalid = res.invalid
	res.invalid = undefined
	frame.assumedOuter = res.assumedFrom
	frame.assumedLength = (res.assumed ??= []).length
	res.assumedFrom = Number.POSITIVE_INFINITY
	return
}

export const exitResolution = (
	ctx: InternalTraversal,
	allowed?: boolean
): boolean => exitResolutionIn(ctx.allowRes!, ctx, allowed)

const exitResolutionIn = (
	res: Resolutions,
	ctx: InternalTraversal,
	allowed?: boolean
): boolean => {
	const frame = res.frames![--res.depth]
	if (!res.tracked) return allowed ?? exitUntracked(res, ctx, frame)
	const invalid = res.invalid
	res.invalid = frame.outerInvalid
	const valid = (allowed ?? invalid === undefined) && ctx.errN === frame.errN
	const data = frame.data
	const states = res.seen[frame.id]!
	// a primitive has no identity, so each place reports its own errors
	if (typeof data === "object" ? data === null : typeof data !== "function") {
		res.assumedFrom = frame.assumedOuter
		states.delete(data)
		return valid
	}
	const state: ResolutionState =
		valid || allowed === false ? valid : invalidResolution(ctx, invalid?.error)
	const assumedFrom = res.assumedFrom
	res.assumedFrom = frame.assumedOuter
	const assumed = res.assumed!
	if (valid && assumedFrom < frame.entered) {
		assumed.push(states, data)
		if (assumedFrom < res.assumedFrom) res.assumedFrom = assumedFrom
		return true
	}
	// settle each result that assumed this one. Most data has none, and an
	// array's length is set by a call even where it's the length it has
	if (assumed.length !== frame.assumedLength) {
		for (let i = frame.assumedLength; i < assumed.length; i += 2) {
			const assumedStates = assumed[i] as Map<unknown, ResolutionState>
			if (valid) assumedStates.set(assumed[i + 1], true)
			else assumedStates.delete(assumed[i + 1])
		}
		assumed.length = frame.assumedLength
	}
	states.set(data, state)
	if (typeof state === "object" && state.reported) res.invalid ??= state
	return valid
}

// a failed object is recorded so it isn't reported twice
const exitUntracked = (
	res: Resolutions,
	ctx: InternalTraversal,
	frame: ResolvingFrame
): boolean => {
	if (ctx.errN === frame.errN) return true
	if (!hasDomain(frame.data, "object")) return false
	;(res.seen[frame.id] ??= new Map()).set(frame.data, invalidResolution(ctx))
	res.hasFailed = true
	return false
}

const invalidResolution = (
	ctx: InternalTraversal,
	error = ctx.currentBranch?.error ?? lastOf(ctx._errors!._i ?? ctx._errors!._)
): InvalidResolution => ({
	error,
	reported: !ctx.currentBranch
})

// of ctx's class, so callbacks see the same API
const traversalOf = <ctx extends InternalTraversal>(
	ctx: ctx,
	data: unknown
): ctx =>
	new (ctx.constructor as new (root: unknown, config: ResolvedConfig) => ctx)(
		data,
		ctx.config
	)

const lastOf = <t>(array: readonly t[]): t => array[array.length - 1]

const transforming = /* @__PURE__ */ noSuggest("transforming")

export const maxAliasDepth = 64

export const maxAliasVisits = 1000

let continuation: InternalTraversal | undefined
let continuationConfig: ResolvedConfig

export { inProgress }

// shared by every root's Allows, which passes an alias depth in place of ctx
export const aliasVisits = {
	count: 0,
	tracked: false,
	cfg: undefined as ResolvedConfig | undefined,
	clear: (): void => {
		aliasVisits.tracked = false
		continuation = undefined
	},
	// data past the depth bound may be cyclic, so every path past it continues one tracked traversal
	exceed: (data: unknown): InternalTraversal | false => {
		// a path past the bound costs the visits it took to reach it
		aliasVisits.count += maxAliasDepth
		if (aliasVisits.count > maxAliasVisits) {
			aliasVisits.count = Number.POSITIVE_INFINITY
			return false
		}
		aliasVisits.tracked = true
		return (continuation ??= new InternalTraversal(
			data,
			continuationConfig ?? aliasVisits.cfg!
		))
	}
}

const untrackedBound = /* @__PURE__ */ noSuggest("untrackedBound")

// once tracked, a cyclic root is entered as its own resolution
export const applyCyclic = <ctx extends InternalTraversal>(
	node: BaseNode,
	data: unknown,
	ctx: ctx
): ctx => {
	// a rerun would transform each value Apply found valid again
	if (node.tfs) {
		applyResolution(node.trackedId, node, data, ctx)
		return ctx
	}
	resolutionsOf(ctx).tracked = false
	try {
		// data reaching its root again is cyclic, exceeding the untracked bounds
		node.tApply(data, ctx)
	} catch (e) {
		if (e !== untrackedBound) throw e
		ctx = traversalOf(ctx, data)
		applyResolution(node.trackedId, node, data, ctx)
	}
	return ctx
}

export const applyResolution = (
	id: string,
	node: BaseNode,
	data: unknown,
	ctx: InternalTraversal
): void => {
	const res = resolutionsOf(ctx)
	if (enterResolutionIn(res, ctx, id, data) !== undefined) return
	node.tApply(data, ctx)
	exitResolutionIn(res, ctx)
}

// undefined once entered, else whether traversal continues
export const enterApplied = (
	ctx: InternalTraversal,
	id: string,
	data: unknown
): boolean | undefined => {
	const entered = enterResolutionIn(resolutionsOf(ctx), ctx, id, data)
	return entered === undefined ? undefined : entered || !ctx.failFast
}

export const exitApplied = (
	ctx: InternalTraversal,
	continues: boolean
): boolean => {
	exitResolutionIn(ctx.res!, ctx)
	return continues
}

export const applyMember = (
	node: BaseNode,
	data: unknown,
	ctx: InternalTraversal,
	member: BaseNode = node
): void =>
	member.hasAlias ?
		applyResolution(member.id, node, data, ctx)
	:	node.tApply(data, ctx)

export const applyValue = (
	node: BaseNode,
	data: unknown,
	ctx: InternalTraversal,
	tfs = true
): void => {
	if (
		node.tfs &&
		(tfs && (node.hasMorph || node.hasAlias) ?
			transformIfAllowed(ctx, node, data)
		:	allowsInBranch(ctx, node, data))
	)
		return
	if (node.entersAlias) applyResolution(node.id, node, data, ctx)
	else node.tApply(data, ctx)
}

/**
 * `node` as code compiled to write in place reaches it: with the traversals
 * that write, which a node keeps apart from its own, which copy
 */
export const inPlaceShapeOf = (node: BaseNode): BaseNode => {
	const { applyInPlace, transformInPlace } = node.c
	if (!applyInPlace && !transformInPlace) return node
	// defined, as a frozen node's own traversals can't be assigned over
	const shape: BaseNode = Object.create(node)
	if (applyInPlace)
		Object.defineProperty(shape, "tApply", { value: applyInPlace })
	if (transformInPlace)
		Object.defineProperty(shape, "tTransform", { value: transformInPlace })
	return shape
}

// past the visit bound data may be cyclic, which only a tracked traversal can tell
export const allowsUntracked = (
	node: BaseNode,
	data: unknown
): boolean | undefined => {
	if (inProgress.definitions || inProgress.resolutions || node.checksCtx) return
	const outerVisits = aliasVisits.count
	const outerContinuation = continuation
	const outerConfig = continuationConfig
	aliasVisits.count = 0
	continuation = undefined
	continuationConfig = node.$.cfg
	inProgress.cyclic++
	try {
		const allowed = node.tAllows(data as never, 0)
		return aliasVisits.count > maxAliasVisits ? undefined : allowed
	} finally {
		inProgress.cyclic--
		aliasVisits.count = outerVisits
		continuation = outerContinuation
		continuationConfig = outerConfig
	}
}

// a transform relies on data being acyclic, which past the depth bound it isn't
// shown to be. As allowsUntracked, in one function: a cyclic root's Apply
// inlines it, and a call and a try fewer leave TurboFan's budget to its callers
export const allowsAcyclic = (
	node: BaseNode,
	data: unknown
): boolean | undefined => {
	if (inProgress.definitions || inProgress.resolutions || node.checksCtx) return
	const outerTracked = aliasVisits.tracked
	const outerVisits = aliasVisits.count
	const outerContinuation = continuation
	const outerConfig = continuationConfig
	aliasVisits.tracked = false
	aliasVisits.count = 0
	continuation = undefined
	continuationConfig = node.$.cfg
	inProgress.cyclic++
	try {
		const allowed = node.tAllows(data as never, 0)
		return aliasVisits.count > maxAliasVisits || aliasVisits.tracked ?
				undefined
			:	allowed
	} finally {
		inProgress.cyclic--
		aliasVisits.tracked ||= outerTracked
		aliasVisits.count = outerVisits
		continuation = outerContinuation
		continuationConfig = outerConfig
	}
}

export const allowsInContext = (
	node: BaseNode,
	data: unknown,
	config: ResolvedConfig,
	ctor: typeof Traversal = Traversal
): boolean => allowsInTraversal(node, data, new ctor(data, config))

// a contextual predicate can add an error and still return true
const allowsInTraversal = (
	node: BaseNode,
	data: unknown,
	ctx: InternalTraversal
): boolean => node.tAllows(data as never, ctx) && !ctx.hasError()

// entered while in progress, then whether it is valid, or why Apply found it invalid
type ResolutionState = number | boolean | InvalidResolution

interface InvalidResolution {
	error: ArkIssue
	reported: boolean
}

interface ResolvingFrame {
	id: string
	data: unknown
	entered: number
	errN: number
	/** the invalid resolution reached before entering this frame */
	outerInvalid: InvalidResolution | undefined
	assumedOuter: number
	assumedLength: number
}

// a builtin like Date keeps its state in internal slots a placeholder can't take
const canFill = (placeholder: unknown, result: unknown): result is object =>
	typeof result === "object" &&
	result !== null &&
	(isArray(placeholder) ? isArray(result) : objectKindOf(result) === undefined)

export const travKey = <result>(
	key: PropertyKey,
	fn: () => result,
	// ctx will be undefined if this node isn't context-dependent, or an alias depth
	ctx: InternalTraversal | AliasDepth | undefined
): result => {
	if (!ctx || typeof ctx === "number") return fn()

	ctx.path.push(key)
	const result = fn()
	ctx.path.pop()
	return result
}

// a node, or the validator a standalone build created from it
interface DefaultedValue {
	(data: unknown, pipedFromCtx: Traversal): unknown
	traverse: (data: unknown) => unknown
}

export type DefaultedNode = Pick<
	BaseNode,
	"alters" | "hasAlias" | "allowsCtx" | "ctxMorph" | "tfs"
>

export const computeDefaultValueMorph = (
	key: PropertyKey,
	value: DefaultedValue,
	defaultInput: unknown,
	// a standalone build passes its node's flags
	node: DefaultedNode = value as never,
	// passed by standalone builds as decided at creation
	isThunkInput = isThunk(defaultInput)
): Morph<any> => {
	const thunk = isThunkInput ? (defaultInput as () => unknown) : undefined
	const write = (data: Record<PropertyKey, unknown>, v: unknown) => {
		setOwnValue(data, key, v)
		return data
	}
	if (!thunk && !node.alters && !node.hasAlias)
		return data => write(data, defaultInput)
	if (!node.allowsCtx && !node.ctxMorph) {
		return data => {
			const input = thunk ? thunk() : defaultInput
			const output = value.traverse(input)
			if (output instanceof BaseArkErrors)
				return new TransformErrors(output, input).addTo(undefined, key)
			return write(data, output)
		}
	}
	let transformingDefault = false
	return (data, ctx) => {
		// transforming a default through a cyclic value can reach this morph again
		if (transformingDefault) return data
		if (!thunk && !node.tfs) return write(data, defaultInput)
		transformingDefault = true
		try {
			write(
				data,
				travKey(key, () => value(thunk ? thunk() : defaultInput, ctx), ctx)
			)
		} finally {
			transformingDefault = false
		}
		return data
	}
}

export type TraversalMethodsByKind<input = unknown> = {
	Allows: TraverseAllows<input>
	Apply: TraverseApply<input>
	Transform: TraverseTransform<input>
}

export type TraversalKind = keyof TraversalMethodsByKind & {}

export type AliasDepth = number

export type TraverseAllows<data = unknown> = (
	data: data,
	ctx: InternalTraversal | AliasDepth
) => boolean

export type TraverseApply<data = unknown> = (
	data: data,
	ctx: InternalTraversal
) => void

export type TraverseTransform<data = unknown> = (
	data: data,
	ctx: InternalTraversal
) => unknown
