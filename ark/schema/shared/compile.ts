import {
	CastableBase,
	DynamicFunction,
	hasDomain,
	isDotAccessible,
	serializePrimitive,
	throwInternalError,
	type Fn
} from "@ark/util"
import type { ResolvedConfig } from "../config.ts"
import type { BaseNode } from "../node.ts"
import type { NodeId } from "../parse.ts"
import type { Predicate } from "../predicate.ts"
import type { IntersectionNode } from "../roots/intersection.ts"
import type { BaseRoot } from "../roots/root.ts"
import type { UnionNode } from "../roots/union.ts"
import type { StructureNode } from "../structure/structure.ts"
import { registerBuilderCompiler, type ErrorBuilder } from "./errors.ts"
import { registeredReference } from "./registry.ts"
import { mergeTransformed, TransformErrors } from "./transform.ts"
import {
	addMorphErrs,
	allowsInBranchBy,
	disallowed,
	enterApplied,
	exitApplied,
	rejected,
	rejects,
	transformedInApply,
	transformIfAllowed,
	transformResolution,
	transformsValid,
	type TraversalKind
} from "./traversal.ts"
import type { ArkEnv } from "./declare.ts"

// assigns a context's keys to the error it's given, which holds data and path
// already, in the order a literal of them would
const writeErrorBuilder = (context: object): string => {
	let body = "error.data = data\nerror.path = path\n"
	for (const k in context) {
		const key = JSON.stringify(k)
		body += `error[${key}] = context[${key}]\n`
	}
	// the text written when its errors are read has slots from the start
	for (const k of writtenSlots)
		if (!(k in context)) body += `error.${k} = undefined\n`
	return `${body}return error\n`
}

const writtenSlots = ["propString", "expected", "actual", "message"]

const buildersByShape = new Map<string, ErrorBuilder>()

registerBuilderCompiler(context => {
	let shape = ""
	for (const k in context) shape += `${k}\0`
	let build = buildersByShape.get(shape)
	if (!build) {
		build = tryJit(
			() =>
				new DynamicFunction<ErrorBuilder>(
					"context",
					"path",
					"data",
					"error",
					writeErrorBuilder(context)
				)
		)
		if (build) buildersByShape.set(shape, build)
	}
	return build
})

// a host can allow codegen as arktype loads and refuse it later, as workerd does in a request
let refusesJit = false

export const canJit = (config: ResolvedConfig): boolean =>
	!config.jitless && !refusesJit

export const tryJit = <result>(jit: () => result): result | undefined => {
	if (refusesJit) return
	try {
		return jit()
	} catch (e) {
		if (!(e instanceof EvalError)) throw e
		refusesJit = true
	}
}

export type CoercibleValue = string | number | boolean | null | undefined

export class CompiledFunction<
	compiledSignature = (...args: unknown[]) => unknown,
	args extends readonly string[] = readonly string[]
> extends CastableBase<{
	[k in args[number]]: k
}> {
	readonly argNames: args
	private readonly lines: string[] = []

	get body(): string {
		return this.lines.join("")
	}

	/** how many lines it holds, to cut back to */
	get mark(): number {
		return this.lines.length
	}

	/** what it wrote since mark */
	since(mark: number): string {
		return this.lines.slice(mark).join("")
	}

	/** removes what it wrote since mark */
	cut(mark: number): this {
		this.lines.length = mark
		return this
	}

	/** removes the line written at index */
	drop(index: number): this {
		this.lines.splice(index, 1)
		return this
	}

	/**
	 * drops the declaration of `_p` written at index, which reads the path
	 * its ctx is at, where nothing written since reads it: an Apply pushing
	 * no key onto it can be passed errors sharing an empty one (see pathFree)
	 */
	dropUnreadPath(index: number): this {
		return /\b_p\./.test(this.since(index + 1)) ? this : this.drop(index)
	}

	constructor(...args: args) {
		super()
		this.argNames = args
		for (const arg of args) {
			if (arg in this) {
				throw new Error(
					`Arg name '${arg}' would overwrite an existing property on FunctionBody`
				)
			}
			;(this as any)[arg] = arg
		}
	}

	indentation = 0
	indent(): this {
		this.indentation += 4
		return this
	}

	dedent(): this {
		this.indentation -= 4
		return this
	}

	prop(key: PropertyKey, optional = false): string {
		return compileLiteralPropAccess(key, optional)
	}

	index(key: string | number, optional = false): string {
		return indexPropAccess(`${key}`, optional)
	}

	line(statement: string): this {
		this.lines.push(`${" ".repeat(this.indentation)}${statement}\n`)
		return this
	}

	const(identifier: string, expression: CoercibleValue): this {
		this.line(`const ${identifier} = ${expression}`)
		return this
	}

	let(identifier: string, expression: CoercibleValue): this {
		return this.line(`let ${identifier} = ${expression}`)
	}

	set(identifier: string, expression: CoercibleValue): this {
		return this.line(`${identifier} = ${expression}`)
	}

	if(condition: string, then: (self: this) => this): this {
		return this.block(`if (${condition})`, then)
	}

	elseIf(condition: string, then: (self: this) => this): this {
		return this.block(`else if (${condition})`, then)
	}

	else(then: (self: this) => this): this {
		return this.block("else", then)
	}

	/** Current index is "i" */
	for(
		until: string,
		body: (self: this) => this,
		initialValue: CoercibleValue = 0
	): this {
		return this.loop(`for (let i = ${initialValue}; ${until}; i++)`, body)
	}

	/** Current key is "k" */
	forIn(object: string, body: (self: this) => this): this {
		return this.loop(`for (const k in ${object})`, body)
	}

	loopDepth = 0
	// whether a key's value Allows decides is checked by its Allows before
	// it's applied outside a loop too, as a speed build's are: Apply then
	// enters only the keys whose values fail, as a failing call's mostly don't
	get checksKeysAllowsFirst(): boolean {
		return false
	}
	loop(prefix: string, body: (self: this) => this): this {
		this.loopDepth++
		this.block(prefix, body)
		this.loopDepth--
		return this
	}

	block(prefix: string, contents: (self: this) => this, suffix = ""): this {
		this.line(`${prefix} {`)
		this.indent()
		contents(this)
		this.dedent()
		return this.line(`}${suffix}`)
	}

	return(expression: CoercibleValue = ""): this {
		return this.line(`return ${expression}`)
	}

	write(name = "anonymous", indent: number = 0): string {
		return `${name}(${this.argNames.join(", ")}) { ${
			indent ?
				this.body
					.split("\n")
					.map(l => " ".repeat(indent) + `${l}`)
					.join("\n")
			:	this.body
		} }`
	}

	compile(): compiledSignature {
		return new DynamicFunction(...this.argNames, this.body) as never
	}
}

export const compileSerializedValue = (value: unknown): string =>
	hasDomain(value, "object") || typeof value === "symbol" ?
		registeredReference(value)
	:	serializePrimitive(value as never)

export const compileLiteralPropAccess = (
	key: PropertyKey,
	optional = false
): string => {
	if (typeof key === "string" && isDotAccessible(key))
		return `${optional ? "?" : ""}.${key}`

	return indexPropAccess(serializeLiteralKey(key), optional)
}

export const serializeLiteralKey = (key: PropertyKey): string =>
	typeof key === "symbol" ? registeredReference(key) : JSON.stringify(key)

export const indexPropAccess = (key: string, optional = false): string =>
	`${optional ? "?." : ""}[${key}]`

export interface InvokeOptions extends ReferenceOptions {
	arg?: string
}

export interface CheckOptions extends InvokeOptions {
	breaks?: boolean
}

export interface ReferenceOptions {
	kind?: TraversalKind
	bind?: string
}

export interface TransformKeyOptions {
	/** the expression of the key a transformed value is written to */
	keyExpr?: string
	/** the expression of its path's key, if not keyExpr: an array's index's number */
	pathKeyExpr?: string
	condition?: string
	/** the expression of whether data holds the key as its own enumerable one, which a step of an index signature needs */
	ownKey?: string
	onChange?: () => unknown
}

export type SwitchCase = readonly [label: string, returned: string]

export interface TransformStep {
	node: BaseNode
	signature?: BaseNode
	/** the value of an index signature, which is checked of the keys data lists as its own */
	indexed?: true
}

export const expectedOf = <description extends string | undefined>(
	meta: ArkEnv.meta,
	description: description
): string | description =>
	typeof meta.expected === "string" ? meta.expected : description

export declare namespace NodeCompiler {
	export interface Context {
		kind: TraversalKind
		needsCtx?: boolean
		refs?: Refs
	}

	export type Refs = Map<object | symbol, string>
}

// how many times each node root reaches is another's child: one reached more
// than once is called where it's reached, rather than written inside each
// Apply reaching it, as writing it at each would multiply its code (a type
// reused at four keys of each level of another would be 4^n copies of it n
// levels down)
const referenceCounts = new WeakMap<BaseNode, Record<string, number>>()

const referenceCountsOf = (root: BaseNode): Record<string, number> => {
	let counts = referenceCounts.get(root)
	if (!counts) {
		counts = Object.create(null) as Record<string, number>
		const byId = root.byId
		for (const id in byId) {
			for (const child of byId[id].children)
				counts[child.id] = (counts[child.id] ?? 0) + 1
		}
		referenceCounts.set(root, counts)
	}
	return counts
}

export abstract class NodeCompiler extends CompiledFunction<
	Fn,
	["data", "ctx"]
> {
	trav: TraversalKind
	/** whether the traversal it compiles takes `ctx` */
	needsCtx: boolean
	readonly refs: NodeCompiler.Refs | undefined
	declare readonly inPlace?: boolean
	declare readonly reportsFirst?: boolean
	// whether a build writes for size, so Allows returns where it fails
	declare readonly shortest?: boolean
	// whether it writes a check in its fewest bytes over the form a speed
	// build or a checkers build reads, as a compiled size build does: the
	// object domain as `Object(data) === data` in each traversal, reading no
	// key of data first, and a key's failure as its literals
	declare readonly fewestBytes?: boolean
	// V8 boxes a field first written a fraction, so a copy filling nulls holds
	// data's numbers as they are
	declare readonly copiesValues?: boolean
	// trusted to hold only own, enumerable keys, as JSON.parse's output does
	declare readonly jsonInput?: boolean
	// whether the ctx it reports to reads the value it applies at a key, as a
	// standalone validator's errors do
	declare readonly readsApplied?: boolean
	/** whether the transform it compiles checks for errors a transformed child added */
	checksErrs = false
	/**
	 * the keys the data of an Apply written inside its parent's is at, below
	 * the data of the function it's written in, as expressions: empty outside
	 * one. A failure inside writes them as its path's literal, where a call
	 * would push each onto its ctx's path and copy it
	 */
	relPath: string[] = []
	// the label of each Apply written inside its parent's, which it returns by leaving
	private readonly inlineLabels: string[] = []
	private inlineCount = 0
	/** the node whose traversal this writes, where units write it */
	root: BaseNode | undefined
	/** set where an Apply written inside its parent's wrote a failure it can't write at relPath */
	inlineFails = false

	constructor(ctx: NodeCompiler.Context) {
		super("data", "ctx")
		this.trav = ctx.kind
		this.needsCtx = ctx.needsCtx ?? true
		this.refs = ctx.refs
	}

	// an Apply written inside its parent's returns by leaving its block,
	// unless it stops, which its parent does too
	override return(expression: CoercibleValue = ""): this {
		const label = this.inlineLabels[this.inlineLabels.length - 1]
		if (label === undefined) return super.return(expression)
		if (expression === true || expression === "true")
			return this.line(`break ${label}`)
		if (expression === false || expression === "false")
			return this.line("return false")
		return this.line(`if (!(${expression})) return false`).line(
			`break ${label}`
		)
	}

	// whether node's Apply is written inside the Apply it's a value of, as a
	// speed build writes a nested object's
	inlinesApply?(node: BaseNode): boolean
	// whether what an Apply written inside its parent's wrote reports each
	// failure at relPath
	holdsInlined?(source: string): boolean

	/**
	 * writes node's Apply of `value`, at `key` below data, inside the Apply
	 * being written, where its compiler writes it there: returns whether it
	 * did. Its data is a const of the block it's written in, so the Apply's
	 * own reads of data read it
	 */
	inlineApply(node: BaseNode, value: string, key: string): boolean {
		if (
			!this.inlinesApply?.(node) ||
			!this.root ||
			referenceCountsOf(this.root)[node.id] !== 1
		)
			return false
		const mark = this.mark
		const n = ++this.inlineCount
		const priorFails = this.inlineFails
		this.inlineFails = false
		// a key read by a loop's variable is held, so a loop inside can't shadow it
		const literalKey = /^(?:"(?:[^"\\]|\\.)*"|\d+)$/.test(key)
		if (!literalKey) this.const(`_k${n}`, key)
		this.const(`_d${n}`, value)
		this.relPath.push(literalKey ? key : `_k${n}`)
		this.inlineLabels.push(`_l${n}`)
		this.block(`_l${n}:`, () => {
			this.const("data", `_d${n}`)
			node.compile(this)
			return this
		})
		this.inlineLabels.pop()
		this.relPath.pop()
		const holds =
			!this.inlineFails && (this.holdsInlined?.(this.since(mark)) ?? false)
		this.inlineFails = priorFails
		if (!holds) this.cut(mark)
		return holds
	}

	/** what pushes key, below relPath, onto the path its ctx is at */
	pushPath(key: string): string {
		return `_p.push(${[...this.relPath, key].join(", ")})`
	}

	/** what pops what pushPath pushed */
	popPath(): string {
		return Array.from(
			{ length: this.relPath.length + 1 },
			() => "_p.pop()"
		).join("; ")
	}

	/** fails a required key data lacks, read as `value` */
	failsMissing(key: string, value: string, expected: string): string {
		return `runtime.failsKeyRead(ctx, data, ${key}, ${value}, "required", ${expected})`
	}

	// written by standalone builds, whose issues hold no node contexts
	unionFails?(node: UnionNode): string
	// what fails with the first issues in `errors` of branches no Allows decided
	listedFails?(node: UnionNode): string
	missFails?(node: UnionNode): string
	defaultFails?(node: UnionNode, caseNode: BaseRoot): string
	undeclaredFails?(node: StructureNode): string
	// the site a required key whose value's condition failed is reported at
	failingSiteOf?(prop: BaseNode): string | undefined
	// what a key's value whose condition failed is applied by, if not its Apply
	failingApplyOf?(value: BaseNode): string | undefined
	addsNoIssues?(predicate: Predicate): boolean
	// whether predicate is a keyword's check, which reads only data and holds
	// no state, so it answers the same when called again as errors are read
	keywordChecks?(predicate: Predicate): boolean
	applyPredicate?(
		predicate: string,
		says: string | undefined,
		node: BaseNode
	): string | undefined
	requiredEnumHolds?(prop: BaseNode, key: string): string | undefined
	enumApply?(node: UnionNode): string | undefined

	// returns the call of a function its unit declares for a rare path
	abstract outline(
		name: string,
		args: readonly string[],
		body: (js: NodeCompiler) => unknown
	): this

	/** an expression calling node's traversal, or a referenced one's by id */
	inv(node: BaseNode | NodeId, opts?: InvokeOptions): string {
		const arg = opts?.arg ?? this.data
		if (typeof node === "string")
			return `${this.refToId(node, opts)}(${arg}, ${this.ctx})`
		const kind = opts?.kind ?? this.trav
		if (this.trav === "Transform" && kind === "Allows" && node.allowsCtx)
			return this.allows(node, arg)
		const reference = this.refToId(node.id, opts)
		if (kind === "Transform" && node.tfsById)
			return `${this.ref(transformResolution)}(${this.ctx}, "${this.nameOf(node.id)}", ${arg}, ${reference})`
		return this.needsCtxFor(node, kind) ?
				`${reference}(${arg}, ${this.ctx})`
			:	`${reference}(${arg})`
	}

	// Allows adds no errors to ctx, so a predicate reading it runs in a branch
	allows(node: BaseNode, arg: string = this.data): string {
		if (!node.allowsCtx) return this.inv(node, { arg, kind: "Allows" })
		return node.checksCtx ?
				`${this.ref(allowsInBranchBy)}(${this.ctx}, ${this.refToId(node.id, { kind: "Allows" })}, ${arg})`
			:	`${this.ref(node)}.allows(${arg})`
	}

	applyMember(node: BaseNode, member: BaseNode = node): string {
		return member.hasAlias ? this.resolution(node, member.id) : this.inv(node)
	}

	// a cycle member is entered as a resolution, so it is applied once
	resolution(node: BaseNode, id: NodeId, arg: string = this.data): string {
		const apply = this.traversal(node, "Apply")
		return `${this.ref(enterApplied)}(ctx, "${this.nameOf(id)}", ${arg}) ?? ${this.ref(exitApplied)}(ctx, ${apply}(${arg}, ctx))`
	}

	refToId(id: NodeId, opts?: ReferenceOptions): string {
		const invokedKind = opts?.kind ?? this.trav
		const base = `${this.nameOf(id)}${invokedKind}`
		return opts?.bind ? `${base}.bind(${opts?.bind})` : base
	}

	get directKeyApply(): boolean {
		return false
	}
	// overridden to rename nodes in emitted code
	nameOf(id: NodeId): string {
		return id
	}

	override prop(key: PropertyKey, optional = false): string {
		return typeof key === "symbol" ?
				indexPropAccess(this.ref(key), optional)
			:	super.prop(key, optional)
	}

	serialize(value: unknown): string {
		return hasDomain(value, "object") || typeof value === "symbol" ?
				this.ref(value)
			:	serializePrimitive(value as never)
	}

	/** validates that a numeric literal interpolated into generated JS is a number */
	num(n: number): string {
		if (typeof n !== "number")
			throwInternalError(`Expected a numeric literal (was ${typeof n})`)
		return `${n}`
	}

	ref(value: object | symbol): string {
		if (!this.refs) return registeredReference(value)
		let name = this.refs.get(value)
		if (name === undefined) this.refs.set(value, (name = `r${this.refs.size}`))
		return name
	}

	site(node: BaseNode): string {
		return this.ref(node.failSite)
	}

	error(node: BaseNode, key?: string, data = "data", value?: string): string {
		return this.failsSite(this.site(node), data, key, value)
	}

	// a call failing a site, at a key of data where it's passed one, which
	// arktype's traversal enters in its _at. A validator's errors take neither
	// a site nor a key, so its compilers write the call another way, and may
	// pass the key's value as the expression its caller read it by
	failsSite(site: string, data: string, key?: string, _value?: string): string {
		return `ctx._at(${site}, ${data}${key === undefined ? "" : `, ${key}`})`
	}

	// a call failing one of two sites at a key of data: the first where a
	// condition holds
	failsEither(
		condition: string,
		site: string,
		otherwise: string,
		data: string,
		key: string
	): string {
		return this.failsSite(`${condition} ? ${site} : ${otherwise}`, data, key)
	}

	// a call applying data's value at a key, by SiteFailureContext's short name
	failsIn(args: string, _opts?: FailsInOptions): string {
		return `ctx._in(${args})`
	}

	// negated failsIn when directly checking whether a required key holds
	passesIn(args: string, opts?: FailsInOptions): string {
		return `!${this.failsIn(args, opts)}`
	}

	// what _in takes after data: the key, the site it's missing at and its
	// value. Read where it's compiled, a value's key is a constant, where ctx
	// reads data by whatever key any site passes, which V8 can only look up
	applied(key: string, value: string, missing?: string): string {
		return (
			this.shortest || this.readsApplied ?
				missing === undefined ?
					key
				:	`${key}, ${missing}`
			:	`${key}, ${missing ?? "void 0"}, ${value}`
		)
	}

	// an optional key's value an Apply fails where data holds it
	optionalKeyHolds(key: string, fails: string): string {
		return `!(${key} in data) || !(${fails})`
	}

	// a required key's value an Apply fails, or its missing key
	requiredKeyHolds(key: string, fails: string, missing: string): string {
		return `${key} in data ? !(${fails}) : !${missing}`
	}

	// a case returning what the next one does falls through to it
	switch(on: string, cases: readonly SwitchCase[], otherwise: string): this {
		return this.block(`switch(${on})`, () => {
			for (const [i, [label, returned]] of cases.entries()) {
				const next = cases[i + 1]
				const fallsThrough =
					label !== "default" &&
					next?.[0] !== "default" &&
					next?.[1] === returned
				this.line(fallsThrough ? `${label}:` : `${label}: return ${returned}`)
			}
			return this
		}).return(otherwise)
	}

	needsCtxFor(node: BaseNode, kind = this.trav): boolean {
		return (
			this.trav === "Apply" ||
			(kind === "Transform" ? node.tfCtx : node.allowsCtx)
		)
	}

	// rejects data Allows can't read an object's first key from
	rejectNullish(node: BaseNode): this {
		return this.block("switch (data)", () =>
			this.line(`case null: case undefined: return ${this.rejection(node)}`)
		)
	}

	// a transforming object's Allows rejects through disallowed; a build for size returns false
	rejection(node: BaseNode): string {
		return this.trav === "Allows" && !this.shortest && node.tfs ?
				`${this.ref(disallowed)}()`
			:	"false"
	}

	initErrCount(): this {
		return this.const("errN", "ctx.errN")
	}

	travKey(keyExpr: string, accessExpression: string, node: BaseNode): this {
		const fails = this.keyFails(keyExpr, accessExpression, node)
		if (fails !== undefined) return this.if(fails, () => this.return(false))
		if (this.trav === "Apply")
			return this.applyKey(keyExpr, accessExpression, node)
		// read once, so the string remembered is the one its pattern rejected
		if (this.loopDepth > 0 && isRefinedPattern(node)) {
			const allows = this.traversal(node, "Allows")
			return this.const("value", accessExpression).if(`!${allows}(value)`, () =>
				this.return(`${this.ref(rejected)}(${allows}, value)`)
			)
		}
		// a value whose predicates read ctx is checked at its key's path
		this.line(`${this.ctx}.path.push(${keyExpr})`)
		this.check(node, { arg: accessExpression })
		return this.line(`${this.ctx}.path.pop()`)
	}

	keyFails(key: string, value: string, node: BaseNode): string | undefined {
		if (this.trav !== "Apply") {
			const condition = node.jsCond?.(this, value)
			if (condition !== undefined) return `!(${condition})`
			if (
				(this.loopDepth > 0 && isRefinedPattern(node)) ||
				(node.allowsCtx && node.checksCtx)
			)
				return
			return `!${this.inv(node, { arg: value })}`
		}
		if (node.hasMorph || node.hasAlias) return
		// a value whose predicates read ctx is checked at its key's path
		if (node.tfs && node.allowsCtx && node.checksCtx) return
		// transforming values are checked by Allows first
		const checksAllowsFirst =
			node.tfs ||
			((this.loopDepth > 0 ||
				(this.checksKeysAllowsFirst && !node.is("union")) ||
				(node.is("union") && !node.discriminant)) &&
				isDecidedByAllows(node))
		const condition =
			node.is("union") && !checksAllowsFirst ?
				undefined
			:	node.jsCond?.(this, value)
		if (condition !== undefined && !node.is("union"))
			return `!(${condition}) && ${this.error(node, key)}`
		const allows =
			!checksAllowsFirst ? ""
			: isRefinedPattern(node) ?
				`${this.ref(rejects)}(${this.traversal(node, "Allows")}, ${value}) && `
			: condition === undefined ? `!${this.allows(node, value)} && `
			: `!(${condition}) && `
		// a refined basis Allows rejected failed its basis or its refinement
		if (checksAllowsFirst && isRefinedBasis(node))
			return `${allows}${this.failsEither(node.basis!.jsCond(this, value), this.site(node.preStruct[0]), this.site(node.basis!), "data", key)}`
		return `${allows}${this.failsIn(
			`${this.traversal(node, "Apply")}, ${this.data}, ${this.applied(key, value)}`,
			{
				checked: !!checksAllowsFirst,
				allows:
					checksAllowsFirst || node.allowsCtx ?
						undefined
					:	this.allows(node, value)
			}
		)}`
	}

	// a cyclic value is applied inline
	private applyKey(key: string, value: string, node: BaseNode): this {
		const apply =
			node.entersAlias && node.hasAlias ?
				`(${this.resolution(node, node.id, value)})`
			:	this.inv(node, { arg: value })
		const fails = () => this.line("ctx.path.pop()").return(false)
		this.line(`ctx.path.push(${key})`)
		// only transforming a value Apply finds valid finds its morphs' errors
		if (!node.hasAlias) {
			this.if(
				`${this.ref(transformsValid)}(ctx) && ${this.allows(node, value)}`,
				() =>
					this.line(
						`${this.ref(transformedInApply)}(ctx, ${this.inv(node, { arg: value, kind: "Transform" })})`
					)
			).elseIf(`!${apply}`, fails)
		} else {
			this.if(
				node.tfs ?
					`!(${this.ref(transformIfAllowed)}(ctx, ${this.ref(node)}, ${value}) || ${apply})`
				:	`!${apply}`,
				fails
			)
		}
		return this.line("ctx.path.pop()")
	}

	initTf(transformedChildren: readonly BaseNode[]): this {
		this.checksErrs = transformedChildren.some(
			child => child.hasMorph || child.tfCtx
		)
		if (!this.checksErrs) return this
		return this.needsCtx ? this.initErrCount() : this.line("let failed")
	}

	tfKey(
		name: string,
		input: string,
		steps: readonly TransformStep[],
		opts?: TransformKeyOptions
	): this {
		const nodes = steps.map(step => step.node)
		const keyExpr = opts?.keyExpr
		const pathKeyExpr = opts?.pathKeyExpr ?? keyExpr
		const assign = (assignee: string, node: BaseNode, arg: string) => {
			const pushesKey = pathKeyExpr !== undefined && node.tfCtx
			if (pushesKey) this.line(`${this.ctx}.path.push(${pathKeyExpr})`)
			// a step rejecting an earlier step's output transforms the input instead
			const transformed =
				arg === input ?
					this.inv(node, { arg })
				:	`${arg} === ${input} || ${this.ref(node)}.allows(${arg}) ? ${this.inv(node, { arg })} : ${this.ref(mergeTransformed)}(${input}, ${arg}, ${this.inv(node, { arg: input })})`
			this.line(`${assignee} = ${transformed}`)
			return pushesKey ? this.line(`${this.ctx}.path.pop()`) : this
		}
		const isTransformErrors = () =>
			`typeof ${name} === "function" && ${name} instanceof ${this.ref(TransformErrors)}`
		const assignSteps = () => {
			const errN = `${name}ErrorCount`
			if (nodes.slice(0, -1).some(node => node.tfCtx))
				this.const(errN, `${this.ctx}.errN`)
			for (let i = 0; i < steps.length; i++) {
				const { node, signature, indexed } = steps[i]
				const previous = nodes.slice(0, i)
				const conditions = indexed && opts?.ownKey ? [opts.ownKey] : []
				if (signature) {
					conditions.push(
						this.inv(signature, { arg: keyExpr!, kind: "Allows" })
					)
				}
				if (previous.some(returnsTransformErrors))
					conditions.push(`!(${isTransformErrors()})`)
				if (previous.some(node => node.tfCtx))
					conditions.push(`${this.ctx}.errN === ${errN}`)
				const assignStep = () => assign(name, node, i === 0 ? input : name)
				if (conditions.length) this.if(conditions.join(" && "), assignStep)
				else assignStep()
			}
			return this
		}
		if (
			steps.length === 1 &&
			!steps[0].signature &&
			!(steps[0].indexed && opts?.ownKey) &&
			!opts?.condition
		)
			assign(`const ${name}`, steps[0].node, input)
		else {
			this.let(name, input)
			if (opts?.condition) this.if(opts.condition, assignSteps)
			else assignSteps()
		}
		const onChange = (): this => {
			opts?.onChange?.()
			return this
		}
		const checksErrors = nodes.some(returnsTransformErrors)
		if (!checksErrors && !opts?.onChange) return this
		return this.if(this.cmpTfd(steps, name, "!==", input), () => {
			if (!checksErrors) return onChange()
			this.if(isTransformErrors(), () => this.addMorphErrs(name, pathKeyExpr))
			return opts?.onChange ? this.else(onChange) : this
		})
	}

	addMorphErrs(errors: string, keyExpr?: string): this {
		const key = keyExpr === undefined ? "" : `, ${keyExpr}`
		return this.line(
			this.needsCtx ?
				`${this.ref(addMorphErrs)}(${this.ctx}, ${errors}${key})`
			:	`failed = ${errors}.addTo(failed${key})`
		)
	}

	cmpTfd(
		steps: readonly TransformStep[],
		transformed: string,
		operator: "===" | "!==",
		input: string
	): string {
		const canChangeSignOfZero = steps.some(
			({ node }) =>
				node.isRoot() && node.branches.some(n => !n.is("intersection"))
		)
		return canChangeSignOfZero ?
				`${operator === "===" ? "" : "!"}Object.is(${transformed}, ${input})`
			:	`${transformed} ${operator} ${input}`
	}

	retIfFailed(): this {
		if (!this.checksErrs) return this
		return this.needsCtx ?
				this.if("ctx.errN > errN", () => this.return("data"))
			:	this.if("failed", () => this.return("failed"))
	}

	condition(node: BaseNode): string {
		return node.jsCond?.(this, this.data) ?? this.inv(node)
	}

	check(node: BaseNode, opts?: CheckOptions): this {
		const arg = opts?.arg ?? this.data
		const condition =
			opts?.kind || (this.trav === "Apply" && node.is("union")) ?
				undefined
			:	node.jsCond?.(this, arg)
		const fail = () => (opts?.breaks ? this.line("break") : this.return(false))
		if (condition === undefined)
			return this.if(`!${this.inv(node, opts)}`, fail)
		const negated = notJsCond(node, arg, condition)
		return this.if(
			this.trav === "Allows" ?
				negated
			:	`${negated} && ${this.error(node, undefined, arg)}`,
			fail
		)
	}

	checkLeaf(node: BaseNode): this {
		const condition = node.jsCond!(this, this.data)!
		return this.return(
			this.trav === "Allows" ?
				condition
			:	`${condition} || !${this.error(node)}`
		)
	}

	// a traversal passed as a value rather than called
	traversal(node: BaseNode, kind: TraversalKind): string {
		return this.refToId(node.id, { kind })
	}
}

export type FailsInOptions = {
	allows?: string | undefined
	checked?: boolean | undefined
}

const invertedLengthOps = {
	">=": "<",
	">": "<=",
	"<=": ">",
	"<": ">="
} as const

// lengthBoundable values are strings or arrays, whose `.length` is never NaN
export const notJsCond = (
	node: BaseNode,
	arg: string,
	condition: string
): string => {
	if (node.is("minLength") || node.is("maxLength"))
		return `${arg}.length ${invertedLengthOps[node.comparator]} ${node.numRule}`
	return `!(${condition})`
}

export const returnsTransformErrors = (node: BaseNode): boolean =>
	node.hasMorph && !node.tfCtx

const isPredicate = (node: BaseNode): boolean => node.is("predicate")

export const isDecidedByAllows = (node: BaseNode): boolean =>
	!node.hasMorph &&
	!node.allowsCtx &&
	!node.selectReferences(isPredicate).length

export const isRefinedBasis = (node: BaseNode): node is IntersectionNode =>
	node.is("intersection") &&
	node.basis !== null &&
	node.children.length === 2 &&
	node.preStruct.length === 1

// a pattern's verdict never changes, so Apply reuses Allows'
export const isRefinedPattern = (node: BaseNode): node is IntersectionNode =>
	isRefinedBasis(node) && node.preStruct[0].is("pattern")

// V8 folds this once a read of data's key has checked its map
export const objectCondition =
	"(data instanceof Object || Object(data) === data)"

/** whether `node.jsCond` evaluates its argument expression at most once */
export const isSingleReadCond = (node: BaseNode): boolean =>
	node.is("domain") ?
		node.domain !== "object" &&
		!(
			node.domain === "number" &&
			(node.numberAllowsNaN || node.numberAllowsInfinity)
		)
	: node.is("unit") ? !Number.isNaN(node.unit) && !(node.unit instanceof Date)
	: node.is("proto") ? node.proto !== Date
	: node.is("union") ?
		node.isBoolean && node.branches[0].is("unit") && node.branches[1].is("unit")
	: node.is("predicate") ? !node.allowsCtx && node.says === undefined
	: !node.is("intersection") && !node.is("pattern") && node.jsCond !== undefined
