import {
	compileDomainOf,
	describeBranches,
	describeCases,
	isDecidedByAllows,
	precompileRootUnits,
	TraversalCompiler,
	type BaseNode,
	type BaseRoot,
	type DiscriminantCases,
	type FailsInOptions,
	type InvokeOptions,
	type NodeId,
	type nodeOfKind,
	type Predicate,
	type ReferenceOptions,
	type RootUnit,
	type StructureNode,
	type SwitchCase,
	type TraversalKind,
	type UnionNode
} from "@ark/schema"
import type { UnionSite } from "@ark/schema/internal"
import { throwInternalError } from "@ark/util"
import { failsAtPath, FirstIssues } from "../runtime.ts"
import { combines, isDirect, writeCombinator } from "./combinators.ts"
import { writeDirect } from "./direct.ts"
import {
	inlineMissingOf,
	isDescribed,
	isInlineSite,
	isKeyword,
	raisesNothing,
	issueContextOf,
	issueSite,
	issueSiteOf,
	missingDescriptionOf,
	unionKeySiteOf,
	withoutStrings,
	writeSiteOf,
	type IssueContext,
	type TextContext
} from "./sites.ts"
import { runtimeKeyOf } from "./values.ts"

// what each case of a switch over data's domain stands for
const domainChecks = new Map<string, string>([
	...["bigint", "boolean", "number", "string", "symbol", "undefined"].map(
		(domain): [string, string] => [
			`case "${domain}"`,
			`typeof data === "${domain}"`
		]
	),
	['case "null"', "data === null"],
	[
		'case "object"',
		'(typeof data === "object" ? data !== null : typeof data === "function")'
	]
])

// what an Apply written inside its parent's may read of ctx: a failure at
// relPath, the path a call it makes is at, and a call into an Allows or an
// Apply passed a value read below data, which follows what pushes its key
const inlinedCtxReads =
	/runtime\.fails(?:KeyIn|AtIn)\(ctx, |ctx\._p \?\? ctx\.path|\((?!data, )[\w$.[\]]+, ctx\)/g

// what an Apply reads of its ctx that pushes no key onto the path it's at:
// its failures, each copying the path with the keys below it
const pathlessCtxReads =
	/ctx\._e\(|runtime\.fails(?:Key|KeyRead|Val|KeyIn|AtIn)\(ctx, /g

// whether an Apply pushes no key onto the path it's at, so it's the same
// at each of its failures: one reading its ctx only as those do, calling no
// other Apply nor anything else passed its ctx (see pathFree)
export const pushesNoPath = (source: string): boolean =>
	!/\b_p\.|\bctx\b/.test(
		withoutStrings(source.slice(source.indexOf("{"))).replace(
			pathlessCtxReads,
			""
		)
	)

// a nested object, an array of them, or a constrained leaf, whose Apply a
// speed build writes inside its parent's: one checking its basis and what
// follows it, then its props or its elements, as compileDirectApply and a
// sequence write them
const inlinable = (node: BaseNode): boolean => {
	if (
		!node.is("intersection") ||
		node.hasMorph ||
		node.hasAlias ||
		node.tfs ||
		node.allowsCtx
	)
		return false
	const { basis, structure } = node
	if (!basis) return false
	// a leaf's one predicate, where it's a keyword's check that says nothing,
	// is passed only data (jsApplyExpression), so it's written inline too
	if (node.inner.predicate) {
		const predicates = node.inner.predicate
		return (
			!structure &&
			predicates.length === 1 &&
			predicates[0].says === undefined &&
			isKeyword(predicates[0].predicate) &&
			!node.preStruct.some(child => child.is("pattern"))
		)
	}
	// a constrained leaf, unless a pattern's, whose Allows remembers what it
	// rejected so its Apply needn't test it again
	if (!structure) return !node.preStruct.some(child => child.is("pattern"))
	if (structure.sharesTfs || structure.index) return false
	return basis.is("domain") ?
			basis.domain === "object" && !structure.sequence
		:	basis.is("proto") &&
				basis.proto === Array &&
				!!structure.sequence &&
				Object.keys(structure.inner).join() === "sequence"
}

// each site written from literals, by the call written for it: what builds
// it and the literals it's passed, which a failure passes its ctx in place
// of the site
const inlineSites = new Map<string, [writer: string, args: string]>()

const inlined = (written: string): string => {
	if (!inlineSites.has(written)) {
		const open = written.indexOf("(")
		inlineSites.set(written, [
			written.slice("runtime.".length, open),
			written.slice(open + 1, -1)
		])
	}
	return written
}

// a key failure's code as failsKeyIn is passed it: "required" where the key's
// missing, found at the site, where `in` sees one key and the few shapes that
// reach it. In failsKeyIn, which every site passes its own key, the same `in`
// is megamorphic: a stub cache lookup that walks the prototype for a missing
// key, ~5-10ns each (the invalid product's three missing image keys: resolved
// here, issues and errors product ran 5-6% faster). Only a value read as
// undefined is tested, so a present key costs one comparison
const presenceResolved = (
	keyed: string,
	read: string,
	data: string,
	key: string
): string => {
	const code = /^"(?:[^"\\]|\\.)*"/.exec(keyed)?.[0]
	return code === undefined || code === `"required"` ?
			keyed
		:	`${read} === undefined && !(${key} in ${data}) ? "required" : ${keyed}`
}

class StandaloneCompiler extends TraversalCompiler {
	override readonly reportsFirst: boolean = false
	// a validator's errors read the value they apply at a key: passed, it's
	// `, data.key` at every key of every validator a bundle holds
	override readonly readsApplied = true
	// named for its content as compiled, before the size forms that follow from it
	readonly naming: boolean = this.link.unit === undefined
	protected readonly forSize: boolean = false
	override get directKeyApply(): boolean {
		return !this.forSize && !this.shortest
	}
	override get checksKeysAllowsFirst(): boolean {
		return !this.forSize && !this.shortest
	}

	// A site written from literals fails as them: its code, what it expects
	// and its message, passed to the ctx where it fails, so a bundle holds no
	// function building a site and none is built at a failure. At a key, a
	// key's site is entered by the runtime's failsKey, which a bundler drops
	// from a program failing at none, where every bundle holds its errors' _e.
	// A site held as an object, as one whose text a function writes is, fails
	// through the runtime
	override failsSite(
		site: string,
		data: string,
		key?: string,
		value?: string
	): string {
		if (this.relPath.length) {
			const inlined = this.failsInlined(site, data, key, value)
			if (inlined !== undefined) return inlined
			this.inlineFails = true
		}
		if (key !== undefined) {
			const keyedMsg = this.keyMsgFailureOf(site)
			if (keyedMsg !== undefined)
				return `runtime.failsKeyMsg(ctx, ${data}, ${key}, ${keyedMsg})`
			const keyed = this.keyFailureOf(site)
			if (keyed !== undefined) {
				// a speed build passes the value its condition read, which
				// failsKey reads again by a key every site passes another of
				return value !== undefined && this.directKeyApply ?
						`runtime.failsKeyRead(ctx, ${data}, ${key}, ${value}, ${keyed})`
					:	`runtime.failsKey(ctx, ${data}, ${key}, ${keyed})`
			}
		}
		const failure = this.failureOf(site)
		if (failure === undefined) {
			return key === undefined ?
					`runtime.failsSite(ctx, ${site}, ${data})`
				:	`runtime.failsKeySite(ctx, ${site}, ${data}, ${key})`
		}
		// a context has nothing a missing key fails, so its key is only entered
		return key === undefined ?
				`ctx._e(${data}, ${failure})`
			:	`runtime.failsVal(ctx, ${data}, ${key}, ${failure})`
	}

	// A failure inside an Apply written in its parent's, at relPath below the
	// parent's data, its path written as a literal: building one costs what
	// copying the path a pushed key is at does, where pushing and popping each
	// key, as a call into the Apply would, and reading the path to copy it are
	// what an invalid moltar's issues costs most besides (~6ns of ~27). A site
	// held as an object, or a key's message, is written by the runtime from
	// the path its ctx is at, which the parent's call would have pushed: so its
	// Apply is called
	private failsInlined(
		site: string,
		data: string,
		key: string | undefined,
		value: string | undefined
	): string | undefined {
		const path = `[${[...this.relPath, ...(key === undefined ? [] : [key])].join(", ")}]`
		if (key !== undefined) {
			const keyed = this.keyFailureOf(site)
			if (keyed !== undefined) {
				const read = value ?? `${data}[${key}]`
				return `runtime.failsKeyIn(ctx, ${data}, ${key}, ${read}, ${path}, ${presenceResolved(keyed, read, data, key)})`
			}
		}
		const failure = this.failureOf(site)
		if (failure === undefined) return
		return `runtime.failsAtIn(ctx, ${key === undefined ? data : `${data}[${key}]`}, ${path}, ${failure})`
	}

	override failsMissing(key: string, value: string, expected: string): string {
		return this.relPath.length ?
				`runtime.failsKeyIn(ctx, data, ${key}, ${value}, [${[...this.relPath, key].join(", ")}], "required", ${expected})`
			:	super.failsMissing(key, value, expected)
	}

	// a nested object, or an array of them, as a speed build's Apply checks
	// one: its basis, then its props or its elements, with nothing calling
	// back into ctx. Its Apply's failures report at the key its parent reads
	// it at, so it's written there, a few deep: five keys, as an array of
	// objects in an array of objects is (product's ratings[i].images[j],
	// whose leaves were otherwise each called with five keys pushed and
	// popped around them: issues and errors product -9%)
	override inlinesApply(node: BaseNode): boolean {
		return (
			!this.forSize &&
			this.trav === "Apply" &&
			this.directKeyApply &&
			this.relPath.length < 5 &&
			inlinable(node)
		)
	}

	// each failure is one writing relPath, each call into another Apply one
	// passed what its parent pushed, and every return stops: else its Apply is
	// called, as it reads ctx's path or returns from where it's written
	override holdsInlined(source: string): boolean {
		const code = withoutStrings(source)
		return (
			!/\bctx\b/.test(code.replace(inlinedCtxReads, "")) &&
			!/\breturn (?!false\b)/.test(code) &&
			!/=>|\bfunction\b/.test(code)
		)
	}

	// what a ctx is passed after data for a site written from literals that's
	// a context: its code, what it expects and its message, and what notes on
	// its issue a message configured for its code
	protected failureOf(site: string): string | undefined {
		const inline = inlineSites.get(site)
		return (
			inline?.[0] === "siteOf" ? inline[1]
			: inline?.[0] === "codeSiteOf" ? `${inline[1]}, runtime.codedIssue`
			: undefined
		)
	}

	// what failsKey is passed after the key for a key's site written from
	// literals: its value's code and what it expects, then what the missing
	// key does where that's something else. A site of only what a missing key
	// expects is failed where data lacks the key, which failsKey fails as
	// required with what it's passed
	protected keyFailureOf(site: string): string | undefined {
		const inline = inlineSites.get(site)
		return (
			inline?.[0] === "keySiteOf" ? inline[1]
			: inline?.[0] === "requiredSiteOf" ? `"required", ${inline[1]}`
			: undefined
		)
	}

	protected keyMsgFailureOf(site: string): string | undefined {
		const inline = inlineSites.get(site)
		if (inline?.[0] === "keyMsgSiteOf") return inline[1]
		if (inline?.[0] === "requiredMsgSiteOf") {
			const match = /^(void 0|"(?:[^"\\]|\\.)*"), ([\s\S]*)$/.exec(inline[1])
			if (match) return `"required", ${match[1]}, void 0, ${match[2]}`
		}
		return undefined
	}

	// a validator's ctx enters a key by a name of its own
	override failsIn(args: string): string {
		return `ctx._k(${args})`
	}

	override failsEither(
		condition: string,
		site: string,
		otherwise: string,
		data: string,
		key: string
	): string {
		return `(${condition} ? ${this.failsSite(site, data, key)} : ${this.failsSite(otherwise, data, key)})`
	}

	// what a missing key says, as _k takes it after the key: what it expects
	// where its site is written from that alone
	override applied(key: string, value: string, missing?: string): string {
		if (missing === undefined) return key
		const inline = inlineSites.get(missing)
		return (
				inline?.[0] === "requiredSiteOf" || inline?.[0] === "requiredMsgSiteOf"
			) ?
				`${key}, ${inline[1]}`
			:	`${key}, ...runtime.missingTextOf(${missing}.m)`
	}

	unifies(node: BaseNode): boolean {
		return unifies(node) || (this.forSize && unifiesForSize(node))
	}

	// A speed build's object Apply applies a key's value by a runtime function
	// that names the key once, where the check it stands for names it at each
	// read: gzip writes a repeat of a key in fewer bytes than its text, but
	// not in none. Each runs only where data failed its Allows, and calls what
	// the check would. A key a keyword checks stays a condition, read by name,
	// which a function reading the key by its value would slow at every valid
	// key of invalid data. A size build writes its own forms
	override optionalKeyHolds(key: string, fails: string): string {
		if (!this.forSize) {
			const applied = appliedAt(fails, key)
			if (applied) {
				return applied[0] ?
						`!runtime.optKeyBy(ctx, ${applied[0]}, ${applied[1]}, data, ${key})`
					:	`!runtime.optKey(ctx, ${applied[1]}, data, ${key})`
			}
		}
		return super.optionalKeyHolds(key, fails)
	}

	override requiredKeyHolds(
		key: string,
		fails: string,
		missing: string
	): string {
		if (!this.forSize) {
			const applied = appliedAt(fails, key)
			if (applied) {
				const plainPrefix = `runtime.failsKey(ctx, data, ${key}, "required", `
				if (missing.startsWith(plainPrefix)) {
					const expected = missing.slice(plainPrefix.length, -1)
					if (/^"(?:[^"\\]|\\.)*"$/.test(expected)) {
						return applied[0] ?
								`!runtime.reqKeyBy(ctx, ${applied[0]}, ${applied[1]}, data, ${key}, ${expected})`
							:	`!ctx._k(${applied[1]}, data, ${key}, ${expected})`
					}
				}
				const msgPrefix = `runtime.failsKeyMsg(ctx, data, ${key}, "required", `
				if (missing.startsWith(msgPrefix)) {
					const rest = missing.slice(msgPrefix.length, -1)
					const msgMatch =
						/^("(?:[^"\\]|\\.)*"|void 0), void 0, ("(?:[^"\\]|\\.)*")$/.exec(
							rest
						)
					if (msgMatch) {
						const [, expected, message] = msgMatch
						return applied[0] ?
								`!runtime.reqKeyByM(ctx, ${applied[0]}, ${applied[1]}, data, ${key}, ${message}, ${expected})`
							:	`!ctx._k(${applied[1]}, data, ${key}, ${expected}, ${message})`
					}
				}
			}
		}
		return super.requiredKeyHolds(key, fails, missing)
	}

	// a switch over data's domain as its cases' checks: TurboFan lowers each to a
	// type test, where it compares the strings of a domain it can't fold. A size
	// build returns them as one expression; a speed build returns each case on
	// its own, where a flat function can write a function it calls in place
	override switch(
		on: string,
		cases: readonly SwitchCase[],
		otherwise: string
	): this {
		if (
			this.naming ||
			on !==
				compileDomainOf(
					"data",
					cases.map(([label]) => label)
				) ||
			cases.some(([label]) => !domainChecks.has(label))
		)
			return super.switch(on, cases, otherwise)
		const checked: [check: string, returned: string][] = []
		let matched: string[] = []
		for (const [i, [label, returned]] of cases.entries()) {
			matched.push(domainChecks.get(label)!)
			// a case returning what the next one does is checked with it
			if (cases[i + 1]?.[1] === returned) continue
			checked.push([matched.join(" || "), returned])
			matched = []
		}
		if (this.shortest) {
			return this.return(
				`${checked.map(([check, returned]) => `${check} ? ${returned} : `).join("")}${otherwise}`
			)
		}
		for (const [check, returned] of checked)
			this.if(check, () => this.return(returned))
		return this.return(otherwise)
	}

	// terser and swc inline a function called once as a closure per call, slowing its caller
	override inv(node: BaseNode, opts?: InvokeOptions): string {
		const call = super.inv(node, opts)
		return (
				this.shortest ||
					this.naming ||
					(opts?.kind ?? this.trav) === "Apply" ||
					!/^[\w$]+\(/.test(call)
			) ?
				call
			:	`/* @__NOINLINE__ */ ${call}`
	}

	// named for its unit, so units can share a scope
	override ref(value: object | symbol): string {
		const { unit } = this.link
		if (unit === undefined) return super.ref(value)
		let name = this.refs!.get(value)
		if (name === undefined)
			this.refs!.set(value, (name = refNameOf(unit, this.refs!.size)))
		return name
	}

	override site(node: BaseNode): string {
		return this.siteRef(issueSiteOf(node.failSite))
	}

	// a site of literals, or a key's, is built where it fails and stays a ref the unit keys
	siteRef(site: object): string {
		const ref = this.ref(site)
		if (isInlineSite(site)) return inlined(writeSiteOf(site, JSON.stringify))
		const { v: value } = site as { v?: IssueContext }
		const missing = missingDescriptionOf(site)
		if (missing !== undefined) {
			if (!value)
				return inlined(`runtime.requiredSiteOf(${JSON.stringify(missing)})`)
			return isInlineSite(value) && isDescribed(value) ?
					inlined(writeSiteOf(value, JSON.stringify, "keySiteOf", missing))
				:	ref
		}
		if (!this.forSize) {
			const inlineMissing = inlineMissingOf(site)
			if (inlineMissing) {
				if (!value) {
					const desc =
						inlineMissing.description === undefined ?
							"void 0"
						:	JSON.stringify(inlineMissing.description)
					return inlined(
						`runtime.requiredMsgSiteOf(${desc}, ${JSON.stringify(inlineMissing.message)})`
					)
				}
				if (
					inlineMissing.description !== undefined &&
					isInlineSite(value) &&
					value.c !== 2 &&
					value.label === undefined &&
					value.message === inlineMissing.message
				) {
					return inlined(
						writeSiteOf(
							value,
							JSON.stringify,
							"keyMsgSiteOf",
							inlineMissing.description
						)
					)
				}
			}
		}
		return ref
	}

	// a keyword check adds no issues itself, so its Apply needn't count them
	override addsNoIssues(predicate: Predicate): boolean {
		return raisesNothing(predicate)
	}

	override keywordChecks(predicate: Predicate): boolean {
		return isKeyword(predicate)
	}

	override applyPredicate(
		predicate: string,
		says: string | undefined,
		node: BaseNode
	): string | undefined {
		if (this.forSize || says !== undefined) return
		const failure = this.failureOf(this.site(node))
		if (failure === undefined) return
		return `runtime.applyPred(ctx, ${predicate}, data, ${failure})`
	}

	override requiredEnumHolds(prop: BaseNode, key: string): string | undefined {
		if (this.forSize) return
		const { value, errorCtx } = prop as nodeOfKind<"required">
		if (!onlyMisses(value)) return
		const values = stringEnumValuesOf(value)
		if (!values) return
		const site = issueSiteOf({
			v: discriminantTextOf(value),
			m: errorCtx
		} as never)
		const missing = missingDescriptionOf(site)
		if (missing === undefined || missing !== formatEnumValues(values)) return
		return `!runtime.enumKey(ctx, data, ${key}, ${values.map(v => JSON.stringify(v)).join(", ")})`
	}

	override enumApply(node: UnionNode): string | undefined {
		if (this.forSize) return
		const values = stringEnumValuesOf(node)
		if (!values) return
		return `!runtime.enumKey(ctx, data, void 0, ${values.map(v => JSON.stringify(v)).join(", ")})`
	}

	// a union no branch allows reports what each branch's first issue expected,
	// unless it can only be what its description lists
	override unionFails(node: UnionNode): string {
		if (expectsItsBases(node))
			return `!${this.failsSite(this.siteRef(issueSiteOf(basesSiteOf(node))), "data")}`
		return this.branchesFail(
			node,
			node.branches.map(branch => this.traversal(branch, "Apply"))
		)
	}

	private branchesFail(node: UnionNode, branches: string[]): string {
		return `!runtime.failsBranches(ctx, [${branches.join(", ")}], data${this.ownIssueOf(node)})`
	}

	override listedFails(node: UnionNode): string {
		return `!runtime.failsListed(ctx, errors, data${this.ownIssueOf(node)})`
	}

	private ownIssueOf(node: UnionNode): string {
		return `, ${listsBranches(node) ? listedIssueOf(node) : `runtime.ownIssue(${this.site(node)})`}`
	}

	// reported at the discriminant so branches don't rerun, unless data can't be read there
	override missFails(node: UnionNode): string {
		return node.missLists ?
				this.unionFails(node)
			:	this.ifReadable(node, this.missedFails(node))
	}

	private missedFails(node: UnionNode): string {
		const path = node.missPath
		const site = this.siteRef(issueSite(discriminantContextOf(node)))
		// a key below data is read as a key site reads it
		return (
			path.length > 1 ?
				`!${this.ref(failsAtPath)}(ctx, ${site}, data, [${path.map(k => this.serialize(k)).join(", ")}])`
			: path.length ?
				`!${this.failsSite(site, "data", this.serialize(path[0]))}`
			:	`!${this.failsSite(site, "data")}`
		)
	}

	private ifReadable(
		node: UnionNode,
		fails: string,
		unreadable = (fails: string) => fails
	): string {
		const [k, ...deeper] = node.discriminant!.path
		if (k === undefined) return fails
		const reads: string[] = []
		let parent = `data${this.prop(k)}`
		for (const key of deeper) {
			reads.push(compileRead(parent, key))
			parent += this.prop(key)
		}
		const readable =
			reads.length ?
				`${reads.join(" && ")} ? ${fails} : ${unreadable(this.unionFails(node))}`
			:	fails
		return `${compileRead("data", k)} ? ${readable} : ${unreadable(this.unreadableFails(node))}`
	}

	// data in no case is applied the default case, whose first issue is listed
	// beside the miss, unless the data can't be read there, where each branch is
	override defaultFails(node: UnionNode, caseNode: BaseRoot): string {
		const isDecided = isDecidedByKeywords(caseNode)
		const passes =
			isDecided ?
				(caseNode.jsCond?.(this, "data") ??
				this.inv(caseNode, { kind: "Allows" }))
			:	`(ctx.pushBr(), ${this.applyMember(caseNode)}, ctx.popBr().errN === 0)`
		if (node.missLists) return `${passes} || ${this.unionFails(node)}`
		const listed = this.branchesFail(node, [
			`(data, ctx) => ${this.missedFails(node)}`,
			isDecided ?
				this.traversal(caseNode, "Apply")
			:	`(data, ctx) => ${this.applyMember(caseNode)}`
		])
		return this.ifReadable(
			node,
			isDecided ? `${passes} || ${listed}` : listed,
			fails => `${passes} || ${fails}`
		)
	}

	// data its first key can't be read from fails each branch at its basis
	private unreadableFails(node: UnionNode): string {
		const [k] = node.discriminant!.path
		const bases = basesOf(node)
		return (
				bases?.nodes.every(basis =>
					typeof k === "number" ?
						basis.is("proto") && basis.proto === Array
					:	basis.domain === "object"
				)
			) ?
				`!${this.failsSite(this.siteRef(bases.site), "data")}`
			:	this.unionFails(node)
	}

	override undeclaredFails(node: StructureNode): string {
		// expected "removed", so it says "must be removed" as arktype does
		const site = issueSite(
			issueContextOf({
				code: "undeclared",
				description: "removed",
				meta: node.meta
			})
		)
		return this.failsSite(this.siteRef(site), "data", "k")
	}

	// a rejected union value reports the union's issue at its key, not its Apply
	override failingSiteOf(prop: BaseNode): string | undefined {
		const { value, errorCtx } = prop as nodeOfKind<"required">
		if (reportsItself(value) && expectsItsBases(value))
			return this.siteRef(unionKeySiteOf(basesSiteOf(value), errorCtx))
		// as does a union of units, like a boolean, which only misses
		if (onlyMisses(value)) {
			return this.siteRef(
				issueSiteOf({ v: discriminantTextOf(value), m: errorCtx } as never)
			)
		}
	}

	// unless its issue reads its branches'
	override failingApplyOf(value: BaseNode): string | undefined {
		if (reportsItself(value) && !expectsItsBases(value))
			return `(data, ctx) => ${this.unionFails(value)}`
	}
}

// a node whose predicates are all keywords, which add no issues, is decided by Allows
const isDecidedByKeywords = (node: BaseNode): boolean =>
	!node.hasMorph &&
	!node.hasAlias &&
	!node.allowsCtx &&
	Object.values(node.byId).every(
		reference => !reference.is("predicate") || isKeyword(reference.predicate)
	)

const discriminantTexts = new WeakMap<UnionNode, TextContext>()

// one for each union, as a site is found by its context
const discriminantTextOf = (node: UnionNode): TextContext => {
	let text = discriminantTexts.get(node)
	if (!text) {
		text = {
			code: "discriminant",
			description: node.discDesc,
			meta: node.discMeta
		}
		discriminantTexts.set(node, text)
	}
	return text
}

export const discriminantContextOf = (node: UnionNode): IssueContext =>
	issueContextOf(discriminantTextOf(node))

// a union told apart by its own value whose every case is a unit: its Apply
// reports only that no case matched, as one issue where it's read
const onlyMisses = (value: BaseNode): value is UnionNode =>
	value.is("union") &&
	!!value.discriminant &&
	value.discriminant.path.length === 0 &&
	!value.missLists &&
	!value.hasAlias &&
	Object.values(value.discriminant.cases).every(c => c === true)

const formatEnumValues = (values: readonly string[]): string =>
	`"${values.slice(0, -1).join('", "')}" or "${values[values.length - 1]}"`

// string-literal units of a union whose miss expects their formatted JSON list
const stringEnumValuesOf = (value: BaseNode): string[] | undefined => {
	if (!onlyMisses(value) || value.branches.length < 3) return
	const values: string[] = []
	for (const branch of value.branches) {
		if (
			!branch.is("unit") ||
			typeof branch.unit !== "string" ||
			!branch.unit ||
			/["\\\r\n]/.test(branch.unit)
		)
			return
		values.push(branch.unit)
	}
	const discContext = discriminantContextOf(value)
	if (
		!isInlineSite(discContext) ||
		!isDescribed(discContext) ||
		discContext.description !== formatEnumValues(values)
	)
		return
	return values
}

// arktype writes a union's text from its branches' first issues unless it's
// written its own
export const listsBranches = (node: UnionNode): boolean => {
	const { description, keyword } = node.meta
	const site = issueSiteOf(node.failSite) as IssueContext
	return (
		(description === undefined || keyword !== undefined) &&
		isDescribed(site) &&
		site.description === node.description
	)
}

// what lists a union's branches, as their issues can only read alike or may not.
// Each branch's own checks are its only failures, each described the same
export const listedIssueOf = (node: UnionNode): string => {
	const descriptions = new Set(
		node.branches.flatMap(branch =>
			branch.is("intersection") ?
				branch.children.map(child => {
					const site = issueSiteOf(child.failSite) as IssueContext
					return child.is("structure") || !child.jsCond || !isDescribed(site) ?
							undefined
						:	site.description
				})
			:	[undefined]
		)
	)
	return descriptions.size === 1 && !descriptions.has(undefined) ?
			"runtime.alikeIssue"
		:	"runtime.listedIssue"
}

// whether each branch fails only at its basis, as the union's description lists
const expectsItsBases = (node: UnionNode): boolean => {
	if (!listsBranches(node)) return false
	const expected: string[] = []
	for (const branch of node.branches) {
		if (!branch.is("domain") && !branch.is("proto") && !branch.is("unit"))
			return false
		const { v } = branch.failSite as { v: TextContext }
		expected.push(issueContextOf(v).description!)
	}
	return describeBranches(expected) === node.description
}

// the label each base's issue names its value by, if they agree, which
// arktype's union of them names its value by: see labelOf
const labelSharedBy = (bases: readonly IssueContext[]): string | undefined => {
	const label = bases[0]?.label
	return bases.every(base => base.label === label) ? label : undefined
}

// a union's site, naming its value by the label its bases share
type BasesSite = UnionSite & Pick<TextContext, "label">

const basesSites = new WeakMap<UnionNode, BasesSite>()

// the site of a union whose issue is written from what its bases are: its
// own, naming its value as its bases do
const basesSiteOf = (node: UnionNode): BasesSite => {
	let site = basesSites.get(node)
	if (!site) {
		const label = labelSharedBy(
			node.branches.map(branch =>
				issueContextOf((branch.failSite as { v: TextContext }).v)
			)
		)
		site = label === undefined ? node.failSite : { ...node.failSite, label }
		basesSites.set(node, site)
	}
	return site
}

const reportsItself = (value: BaseNode): value is UnionNode =>
	value.is("union") && !value.discriminant && !value.hasAlias

// as arktype reads a discriminant
const compileRead = (parent: string, k: PropertyKey): string =>
	typeof k === "number" ?
		`Array.isArray(${parent})`
	:	`Object(${parent}) === ${parent}`

export interface Bases {
	nodes: nodeOfKind<"domain" | "proto" | "unit">[]
	// what arktype's union of their errors expects
	site: object
}

const basesByUnion = new WeakMap<UnionNode, Bases | null>()

// data failing every branch's basis fails each there, so arktype describes the union by them
export const basesOf = (node: UnionNode): Bases | undefined => {
	let bases = basesByUnion.get(node)
	if (bases === undefined) basesByUnion.set(node, (bases = findBases(node)))
	return bases ?? undefined
}

const findBases = (node: UnionNode): Bases | null => {
	// a description written for it is its text
	if (node.meta.description !== undefined && node.meta.keyword === undefined)
		return null
	const nodes: nodeOfKind<"domain" | "proto" | "unit">[] = []
	const contexts: IssueContext[] = []
	const expected: string[] = []
	const addExpected = (description: string) => {
		if (!expected.includes(description)) expected.push(description)
	}
	// each case of a discriminant, as a locale writes its miss
	const addCases = ({ discriminantKind, cases }: DiscriminantCases) => {
		for (const c of cases)
			addExpected(describeCases({ discriminantKind, cases: [c] } as never))
	}
	// as arktype's union error lists them: a morph input union's own bases, or each case
	const collect = (
		branch: BaseRoot,
		{ describes }: { describes: boolean }
	): boolean => {
		const checked = branch.is("morph") ? branch.head : branch
		// a described morph's input fails as the morph, by its description
		if (
			branch.is("morph") &&
			branch.meta.description !== undefined &&
			branch.meta.keyword === undefined
		) {
			if (!checked || !collect(checked, { describes: false })) return false
			if (describes) addExpected(branch.meta.description)
			return true
		}
		if (checked?.is("union")) {
			const { discriminant } = checked
			const lists =
				!discriminant || discriminant.path.length !== 0 || checked.missLists
			if (
				!checked.branches.every(b =>
					collect(b, { describes: describes && lists })
				)
			)
				return false
			if (describes && !lists) addCases(checked.discCases)
			return true
		}
		const basis =
			checked?.is("intersection") ? checked.basis
			: checked?.is("domain") || checked?.is("proto") || checked?.is("unit") ?
				checked
			:	null
		if (!basis) return false
		const context = issueContextOf((basis.failSite as { v: TextContext }).v)
		// an expected written from data can't be known here
		if (context.written && context.written.keeps & 1) return false
		if (!nodes.includes(basis)) nodes.push(basis)
		contexts.push(context)
		if (describes) addExpected(context.description!)
		return true
	}
	// data in no case is applied the default case, whose failure arktype reports beside the misses
	const { discriminant } = node
	const defaultCase =
		discriminant && discriminant.path.length === 0 && !node.missLists ?
			discriminant.cases.default
		:	undefined
	if (defaultCase) {
		addCases(node.discCases)
		if (!collect(defaultCase as BaseRoot, { describes: true })) return null
	}
	for (const branch of node.branches)
		if (!collect(branch, { describes: !defaultCase })) return null
	const site: BasesSite = {
		meta: node.meta,
		description: describeBranches(expected)
	}
	const label = labelSharedBy(contexts)
	if (label !== undefined) site.label = label
	return { nodes, site: issueSiteOf(site) }
}

export const refNameOf = (unit: string, i: number): string => `${unit}R${i}`

class InPlaceCompiler extends StandaloneCompiler {
	override readonly inPlace = true
}

class FirstIssueCompiler extends StandaloneCompiler {
	override readonly reportsFirst = true
}

class InPlaceFirstIssueCompiler extends InPlaceCompiler {
	override readonly reportsFirst = true
}

const unifiedByNode = new WeakMap<BaseNode, boolean>()

// whether a node's Apply reads ctx only to report, so called without one it's its Allows
export const unifies = (node: BaseNode): boolean => {
	let unified = unifiedByNode.get(node)
	if (unified === undefined) {
		unified =
			!node.alters &&
			!node.hasAlias &&
			!node.allowsCtx &&
			!node.selectReferences(reportsApart).length
		unifiedByNode.set(node, unified)
	}
	return unified
}

const unifiedForSizeByNode = new WeakMap<BaseNode, boolean>()

// a node altering data only by its defaults, whose Transform a size build
// writes apart from its Apply: called without a ctx, the Apply is its Allows
export const unifiesForSize = (node: BaseNode): boolean => {
	let unified = unifiedForSizeByNode.get(node)
	if (unified === undefined) {
		unified =
			!node.hasMorph &&
			!node.hasAlias &&
			!node.allowsCtx &&
			!node.selectReferences(reportsApart).length
		unifiedForSizeByNode.set(node, unified)
	}
	return unified
}

// a reference whose Apply reports other than its Allows decides
const reportsApart = (reference: BaseNode): boolean =>
	reference.is("predicate") ? !raisesNothing(reference.predicate)
	: reference.is("union") ?
		!reference.discriminant && !isDecidedByAllows(reference)
	: reference.is("intersection") ?
		// Apply counts issues between its structure and predicates
		(reference.inner.predicate?.length ?? 0) + +!!reference.structure >= 2
	:	reference.is("morph")

// a detailed size build's traversals: a unifying node's Apply is its Allows,
// reporting only to a ctx
class UnifiedCompiler extends StandaloneCompiler {
	override refToId(id: NodeId, opts?: ReferenceOptions): string {
		const node = this.link.byId[id]
		return super.refToId(
			id,
			node && (opts?.kind ?? this.trav) === "Apply" && this.unifies(node) ?
				{ ...opts, kind: "Allows" }
			:	opts
		)
	}

	override needsCtxFor(
		node: BaseNode,
		kind: TraversalKind = this.trav
	): boolean {
		return (
			(kind !== "Allows" || !this.unifies(node)) &&
			super.needsCtxFor(node, kind)
		)
	}

	// reports where it fails by functions of its own
	override inlinesApply(): boolean {
		return false
	}

	// a key's union value whose site isn't inline is applied by its own traversal
	override failingSiteOf(prop: BaseNode): string | undefined {
		const site = super.failingSiteOf(prop)
		return site && this.keyFailureOf(site) !== undefined ? site : undefined
	}
	override failingApplyOf(): undefined {}
	override applyPredicate(): undefined {}
	override requiredEnumHolds(): undefined {}
	override enumApply(): undefined {}

	// read where it fails, as a site is, so a unit needn't receive it. Each
	// stops where it's passed no ctx, as failsAtKey does at a key
	override failsSite(site: string, data: string, key?: string): string {
		if (key === undefined) {
			const failure = this.failureOf(site)
			return failure === undefined ?
					`runtime.failsAt(ctx, ${site}, ${data})`
				:	`runtime.failsWith(ctx, ${data}, ${failure})`
		}
		const keyed = this.keyFailureOf(site)
		if (keyed !== undefined)
			return `runtime.failsKeyWith(ctx, ${data}, ${key}, ${keyed})`
		// a site of literals no missing key fails is entered at its key by
		// failsVal, passed what it's written from, where failsAtKey would
		// read the site an object siteOf builds
		const failure = this.fewestBytes ? this.failureOf(site) : undefined
		return failure === undefined ?
				`runtime.failsAtKey(ctx, ${site}, ${data}, ${key})`
			:	`(!ctx?._e || runtime.failsVal(ctx, ${data}, ${key}, ${failure}))`
	}

	override failsIn(args: string, opts?: FailsInOptions): string {
		if (opts?.checked) return `(!ctx?._e || ctx._k(${args}))`
		if (opts?.allows !== undefined && !this.readsByFailsIn(args, opts.allows))
			return `(ctx?._e ? ctx._k(${args}) : !${opts.allows})`
		return `runtime.failsIn(ctx, ${args})`
	}

	override passesIn(args: string, opts?: FailsInOptions): string {
		if (opts?.checked) return `(!!ctx?._e && !ctx._k(${args}))`
		if (opts?.allows !== undefined && !this.readsByFailsIn(args, opts.allows))
			return `(ctx?._e ? !ctx._k(${args}) : ${opts.allows})`
		return super.passesIn(args, opts)
	}

	// A size build checks a key's value its Allows decides first, then, where
	// that fails, applies the same function by _k: what failsIn does, as a
	// unified value's Allows is its Apply
	override keyFails(
		key: string,
		value: string,
		node: BaseNode
	): string | undefined {
		const fails = super.keyFails(key, value, node)
		if (!this.forSize || fails === undefined) return fails
		const checked = new RegExp(
			String.raw`^!([\w$.]+)\(${escapedForRegex(value)}\) && \(!ctx\?\._e \|\| ctx\._k\(\1, data, ${escapedForRegex(key)}\)\)$`
		).exec(fails)
		return checked ? `runtime.failsIn(ctx, ${checked[1]}, data, ${key})` : fails
	}

	// as failsIn, passed what a missing key expects, fails it as required
	override requiredKeyHolds(
		key: string,
		fails: string,
		missing: string
	): string {
		if (this.forSize) {
			const applied = new RegExp(
				String.raw`^runtime\.failsIn\(ctx, [\w$.]+, data, ${escapedForRegex(key)}\)$`
			).test(fails)
			const expected = new RegExp(
				String.raw`^runtime\.failsKeyWith\(ctx, data, ${escapedForRegex(key)}, "required", ("(?:[^"\\]|\\.)*")\)$`
			).exec(missing)?.[1]
			if (applied && expected !== undefined)
				return `!${fails.slice(0, -1)}, ${expected})`
		}
		return super.requiredKeyHolds(key, fails, missing)
	}

	// A size build applies a key's value by the runtime's failsIn where its
	// Allows is the function _k is passed, called on the value at that key:
	// the check names the function and the key once, where the condition
	// names each twice, ~25B minified a key. A speed build keeps the
	// condition, which calls the Allows with no call between
	private readsByFailsIn(args: string, allows: string): boolean {
		if (!this.forSize) return false
		const [, applied, key] = /^([\w$.]+), data, ([^,]+)/.exec(args) ?? []
		if (applied === undefined) return false
		const read = allows.slice(applied.length + 1, -1)
		return (
			allows.startsWith(`${applied}(`) &&
			(read === `data[${key}]` ||
				(read.startsWith("data.") && JSON.stringify(read.slice(5)) === key))
		)
	}
}

const guardedCtxK =
	/!!?ctx\?\._e && !ctx\._k\(|!ctx\?\._e \|\| ctx\._k\(|ctx\?\._e \? !?ctx\._k\(/g

// by the members a unit was written with, which passes reaching it share
const unifiedMembers = new WeakMap<RootUnit["members"], RootUnit["members"]>()

// a unified node's Apply, declared after its Allows, replaces it
const unifyMembers = (unit: RootUnit, forSize: boolean): void => {
	const written = unit.members
	let members = unifiedMembers.get(written)
	if (!members) {
		const sourcesByName = new Map(written)
		members = [...sourcesByName]
		for (const [i, node] of unit.declared.entries()) {
			const source = sourcesByName.get(unit.declaredTraversals[i][0])!
			if (
				(unifies(node) || (forSize && unifiesForSize(node))) &&
				/(?<![\w$.])ctx\./.test(withoutStrings(source).replace(guardedCtxK, ""))
			)
				throwInternalError(`Unified traversal reads ctx: ${source}`)
		}
		unifiedMembers.set(written, members)
	}
	unit.members = members
}

const issues = new FirstIssues()

// a read of data's key, as a compiler writes it
const keyRead = String.raw`data(?:\.[\w$]+|\[[^\]]+\])`

const escapedForRegex = (text: string) =>
	text.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")

// what applies a key's value where a key's check fails it: its Allows, where
// it's checked first, and its Apply
const appliedAt = (
	fails: string,
	key: string
): [allows: string | undefined, apply: string] | undefined => {
	const match = new RegExp(
		String.raw`^(?:!(?:/\* @__NOINLINE__ \*/ )?([\w$]+)\(${keyRead}, ctx\) && )?ctx\._k\(([\w$]+), data, ${escapedForRegex(key)}\)$`
	).exec(fails)
	return match ? [match[1], match[2]] : undefined
}

const unitsReportingIssues = new WeakSet<RootUnit>()

const ctxReads = /(?<![\w$.])ctx\.([\w$]+)/g

// a root reporting into ArkErrors reads only their members off ctx; others would throw
export const assertReportsIssues = (units: readonly RootUnit[]): void => {
	for (const unit of units) {
		if (unitsReportingIssues.has(unit)) continue
		for (const [name, source] of unit.members) {
			for (const [, member] of withoutStrings(
				source.replace(/ctx\._p \?\? ctx\.path/g, "ctx._p")
			).matchAll(ctxReads)) {
				if (member in issues) continue
				throwInternalError(`${name} reads ctx.${member}, which ArkErrors lack`)
			}
		}
		unitsReportingIssues.add(unit)
	}
}

class UnifiedFirstIssueCompiler extends UnifiedCompiler {
	override readonly reportsFirst = true
}

const sizeCompilers = new WeakSet<typeof StandaloneCompiler>()

// writes Allows' checks as the returns they stand for
const forSize = (compiler: typeof StandaloneCompiler) => {
	const sized = class extends compiler {
		override readonly forSize = true
		override readonly shortest: boolean = !this.naming
		// a literal of the values a copy holds is shorter than one of nulls
		override readonly copiesValues: boolean = this.shortest
		override readonly fewestBytes: boolean = this.shortest
	}
	sizeCompilers.add(sized)
	return sized
}

// a detailed size build writes each node it can as a checker, whose Apply is its Allows
class CombinatorCompiler extends forSize(UnifiedCompiler) {
	readonly shapes: boolean = false
	// a checker finds the runtime's object check by the condition a speed
	// build writes, and its compiled nodes keep their forms for V8
	override readonly fewestBytes = false

	override unifies(node: BaseNode): boolean {
		return (combines(node) && !node.allowsCtx) || unifies(node)
	}

	rawRefToId(id: NodeId, opts?: ReferenceOptions): string {
		return super.refToId(id, opts)
	}

	bridgeRefToId(id: NodeId, missDesc?: string): string {
		const target = this.link.byId[id]
		const raw = super.refToId(id, {
			kind: target?.allowsCtx ? "Apply" : "Allows"
		})
		const bridged = `${raw}Dir`
		if (!this.link.members.some(([name]) => name === bridged)) {
			this.link.members.push([
				bridged,
				`/* @__PURE__ */ runtime.dBridge(${raw}${missDesc !== undefined ? `, ${JSON.stringify(missDesc)}` : ""})`
			])
		}
		return bridged
	}

	override refToId(id: NodeId, opts?: ReferenceOptions): string {
		const target = this.link.byId[id]
		if (
			target &&
			isDirect(target) &&
			(opts?.kind ?? this.trav) !== "Transform"
		) {
			const raw = super.refToId(id, { ...opts, kind: "Allows" })
			const wrapped = `${raw}Chk`
			if (!this.link.members.some(([name]) => name === wrapped)) {
				this.link.members.push([
					wrapped,
					`/* @__PURE__ */ runtime.dAsChecker(${raw})`
				])
			}
			return wrapped
		}
		return super.refToId(id, opts)
	}

	override declareTraversals(node: BaseNode): string[] | undefined {
		if (isDirect(node)) {
			const source = writeDirect(this, node)
			if (source === undefined) return
			const allows = this.rawRefToId(node.id, { kind: "Allows" })
			this.link.members.push([allows, source])
			if (!node.tfs) return [allows, allows]
			const transform = this.rawRefToId(node.id, { kind: "Transform" })
			this.link.members.push([
				transform,
				`/* @__PURE__ */ runtime.transformOf(${allows})`
			])
			return [allows, allows, transform]
		}
		const source = writeCombinator(this, node)
		if (source === undefined) return
		const allows = this.rawRefToId(node.id, { kind: "Allows" })
		const apply =
			node.allowsCtx ? this.rawRefToId(node.id, { kind: "Apply" }) : allows
		this.link.members.push([apply, source])
		if (node.allowsCtx) {
			this.link.members.push([
				allows,
				`/* @__PURE__ */ runtime.allowsReadingCtx(${apply})`
			])
		}
		if (!node.tfs) return [allows, apply]
		const transform = this.rawRefToId(node.id, { kind: "Transform" })
		this.link.members.push([
			transform,
			`/* @__PURE__ */ runtime.transformOf(${apply})`
		])
		return [allows, apply, transform]
	}
}

// by variant: standalone, in place or unified, +3 for errors "first", +6 for size
const compilers: (typeof StandaloneCompiler)[] = [false, true].flatMap(
	shortest =>
		[
			StandaloneCompiler,
			InPlaceCompiler,
			UnifiedCompiler,
			FirstIssueCompiler,
			InPlaceFirstIssueCompiler,
			UnifiedFirstIssueCompiler
		].map(compiler =>
			shortest && compiler === UnifiedCompiler ? CombinatorCompiler
			: shortest ? forSize(compiler)
			: compiler
		)
)

// a detailed size build compiling each node, as one too small to amortize checkers is
export const compiledForSize: number =
	compilers.push(forSize(UnifiedCompiler)) - 1

// a size build writing checkers that writes common intersections as shapes
export const shapedForSize: number =
	compilers.push(
		class extends CombinatorCompiler {
			override readonly shapes: boolean = true
		}
	) - 1

// when a size build has >= 3 distinct unbounded array element checks, give
// each its own unit via dArrU so dAr doesn't turn polymorphic
export const arraysForSize: number =
	compilers.push(
		class extends CombinatorCompiler {
			readonly cachesUnboundedArrays = true
		}
	) - 1

// when a shapes build has >= 3 distinct unbounded array element checks, give
// each its own unit via dArrU so dAr doesn't turn polymorphic
export const shapedArraysForSize: number =
	compilers.push(
		class extends CombinatorCompiler {
			override readonly shapes: boolean = true
			readonly cachesUnboundedArrays = true
		}
	) - 1

// a speed build whose errors only an assert throws applies each key's value
// by its ctx's _k, as arktype does: the Error its errors build costs more
// than checking keys by their Allows first saves, and the forms that do
// are ~560B minified on valibot.dev's login form. Its in-place variant follows
const throwsOnly = (compiler: typeof StandaloneCompiler) =>
	class extends compiler {
		override get directKeyApply(): boolean {
			return false
		}
		override get checksKeysAllowsFirst(): boolean {
			return false
		}
	}

export const throwingOnly: number =
	compilers.push(throwsOnly(StandaloneCompiler), throwsOnly(InPlaceCompiler)) -
	2

// jsonInput variants follow in the same order, each trusting data to be plain
const jsonOffset = compilers.length

compilers.push(
	...compilers.map(
		compiler =>
			class extends compiler {
				override readonly jsonInput: boolean = true
			}
	)
)

export const jsonVariantOf = (variant: number): number => variant + jsonOffset

// the variant a jsonInput build's variant otherwise matches
const baseVariantOf = (variant: number) => variant % jsonOffset

type UnitKeyOf = typeof runtimeKeyOf

const unitsByKeyOf = new WeakMap<UnitKeyOf, WeakMap<BaseRoot, RootUnit[]>[]>()

// keyed by what names a value, as cells name their holes
const unitsByRootOf = (keyOf: UnitKeyOf) => {
	let units = unitsByKeyOf.get(keyOf)
	if (!units) {
		units = compilers.map(() => new WeakMap<BaseRoot, RootUnit[]>())
		unitsByKeyOf.set(keyOf, units)
	}
	return units
}

const variantsOfUnits = new WeakMap<RootUnit, number>()

export const rootUnitsOf = (
	root: BaseRoot,
	variant = 0,
	keyOf: UnitKeyOf = runtimeKeyOf
): RootUnit[] => {
	const cached = unitsByRootOf(keyOf)[variant]
	let units = cached.get(root)
	if (!units) {
		cached.set(
			root,
			(units = precompileRootUnits(root, {
				compiler: compilers[variant],
				keyOf
			}))
		)
		const base = baseVariantOf(variant)
		for (const unit of units) {
			variantsOfUnits.set(unit, variant)
			// the unified variants: each third below compiledForSize, then the
			// size builds' own
			if (
				base < compiledForSize ?
					base % 3 === 2
				:	base === compiledForSize ||
					base === shapedForSize ||
					base === arraysForSize ||
					base === shapedArraysForSize
			)
				unifyMembers(unit, sizeCompilers.has(compilers[base]))
		}
	}
	return units
}

export const isChecker = (root: BaseRoot, variant: number): boolean =>
	(compilers[baseVariantOf(variant)] === CombinatorCompiler ||
		baseVariantOf(variant) === shapedForSize ||
		baseVariantOf(variant) === arraysForSize ||
		baseVariantOf(variant) === shapedArraysForSize) &&
	combines(root)

export const isDirectChecker = (root: BaseRoot, variant: number): boolean =>
	isChecker(root, variant) && isDirect(root)

// a unit is compiled by the variant of the root it was reached from, which
// needn't be the one its own roots would pick
export const isCheckerIn = (unit: RootUnit, root: BaseRoot): boolean =>
	isChecker(root, variantsOfUnits.get(unit)!)

export const isDirectIn = (unit: RootUnit, root: BaseRoot): boolean =>
	isDirectChecker(root, variantsOfUnits.get(unit)!)

// a pass can reach content-equal roots, which share a name but not a unit
export const unitOf = (node: BaseNode, reader: RootUnit): RootUnit =>
	reader.unitsById[node.id]
