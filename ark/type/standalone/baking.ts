import {
	hasArkKind,
	type BaseRoot,
	type BaseScope,
	type ErrorDetail,
	type GenericRoot,
	type MutatesInput
} from "@ark/schema"
import { arkKindOf } from "@ark/util"
import type { TypedFn } from "../fn.ts"
import type { Generic } from "../generic.ts"
import type { type } from "../keywords/keywords.ts"
import type { Module } from "../module.ts"
import type { HoleKind, IntrospectionMember } from "../runtime.ts"
import type { Scope } from "../scope.ts"
import { combines } from "./combinators.ts"
import type { SharedModule } from "./modules.ts"
import { defaultBakedLimit, type HoleCells } from "./values.ts"

export type ExportedValue = type.Any | Module | Scope<any> | Generic | TypedFn

export type Foldable = BaseRoot | ExportedValue | BaseScope | GenericRoot

export type StandaloneExport =
	| ExportedValue
	| StandaloneFactory
	| StandaloneIntrospection
	| StandaloneBake

export const introspectionMembers = [
	"expression",
	"description",
	"json",
	"toJSON",
	"toJsonSchema",
	"~standard.jsonSchema"
] as const

export type FoldedMember = Exclude<IntrospectionMember, "~standard.jsonSchema">

export const defaultMembers = [
	"assert",
	"meta",
	"~standard",
	"methods",
	"withContext"
] as const

export type ValidatorMember =
	| (typeof defaultMembers)[number]
	| IntrospectionMember

export type ValidatorMembers = { [member in ValidatorMember]?: boolean }

export interface StandaloneIntrospection {
	member: FoldedMember
	type: BaseRoot
	data: unknown
	params: FactoryParam[]
	defaultChecks?: readonly DefaultCheck[]
	thrown?: unknown
}

// a function baking members into the validator of a Type another module
// creates, or into each of a module namespace's, by export name
export interface StandaloneBake extends BakedMembers {
	bakes: BaseRoot | BakedNamespace
}

// e.g. { User: T, inner: { Admin: T2 } } for a module exporting `* as inner`
export interface BakedNamespace {
	[name: string]: BaseRoot | BakedNamespace
}

export const bakedRootsOf = (bakes: BaseRoot | BakedNamespace): BaseRoot[] =>
	hasArkKind(bakes, "root") ?
		[bakes]
	:	Object.values(bakes).flatMap(value => bakedRootsOf(value))

export interface StandaloneFactory {
	type: ExportedValue
	params: FactoryParam[]
	internedBy?: number | undefined
	defaultChecks?: readonly DefaultCheck[]
}

export type FactoryParam = HoleParam | InputParam | HelperParam | ProgressParam

export type DefaultCheck = [
	node: BaseRoot,
	value: unknown,
	key: PropertyKey | null
]

export interface HoleParam {
	kind: HoleKind
	label: string
	value: unknown
	// created by the site's module, so no mock can replace it
	isOwn?: boolean
}

export interface InputParam {
	kind: "input"
	label: string
	reads: [path: PropertyKey[], value: unknown][]
	// where a cycle can run the site before what it reads
	mayBeUnset?: boolean
	// read off a holder code the build can't see may write, so even a build
	// checking nothing at creation checks each Type read off it
	isWritable?: boolean
}

export interface HelperParam {
	kind: "helper"
	label: string
	file: string
	name: string
}

export interface ProgressParam {
	kind: "progress"
	label: string
	at: number
}

export type Configured = ConfiguredModule | false | undefined

export type Checks = "types" | "helpers" | "none"

export type Optimization = "speed" | "size"

export interface ConfiguredModule {
	fingerprint: string
	path: string
	config: string
}

export interface StandaloneOptions {
	configured?: Configured
	members?: ValidatorMembers | undefined
	// runs arktype's writers, refusing code that reads mutable state
	bake?: (<t>(write: () => t) => t) | undefined
	errors?: ErrorDetail | undefined
	freeze?: boolean | undefined
	lazy?: boolean | undefined
	// "none" trusts received Types to be the ones built
	checks?: Checks | undefined
	// where checks is "none", whether validators still hold their ids, for
	// a factory to check a Type it reads off a holder
	holdsIds?: boolean | undefined
	mutatesInput?: MutatesInput | undefined
	optimize?: Optimization | undefined
	// names what a build writes unlike the rest of its validators, as those it
	// optimizes otherwise: a unit's name is its content's, however it's written,
	// so the modules they share are written apart under it
	strategy?: string | undefined
	// trust data to hold only own, enumerable keys, as JSON.parse's output does
	jsonInput?: boolean | undefined
	// declare functions, so an import cycle can call them early
	hoisted?: boolean | undefined
	// export as values what a site would call a function only to read
	values?: boolean | undefined
	// exports a site reads as its module loads, which a lazy build creates in place
	readOnLoad?: readonly string[] | undefined
	// create a validator's traversals at its first call, not as its module loads
	defers?: boolean | undefined
	// false where a detailed size build compiles nodes rather than writing checkers
	combines?: boolean | undefined
	// where a size build writes checkers, write common intersections as one call each
	shapes?: boolean | undefined
	// false where nothing calls a validator, so each failure's errors are read
	called?: boolean | undefined
	// false where a failing call's errors find their issues as it returns, as a
	// build writing its errors for size does: they otherwise find them once
	// read, so a call no one reads the errors of costs little more than its check
	defersIssues?: boolean | undefined
	// true where every validator in the bundle stops at its first issue, so
	// ArkErrors itself stops on the first failure without subclassing FirstIssues
	stopsAtFirst?: boolean | undefined
	/** @internal the chars a site's baked introspection may total */
	bakedLimit?: number | undefined
	// false where nothing reads a validator's .allows
	readsAllows?: boolean | undefined
	// true where validators expose their raw check on ._ for cross-schema calls
	exposesCheck?: boolean | undefined
	// false where no call passes a second argument, a traversal to pipe into
	piped?: boolean | undefined
	// false where no read hands code the errors a call returns, as an assert
	// only throws its own: a speed build then applies keys as arktype does
	readsCallErrors?: boolean | undefined
	// holes a build reading the whole program found take one value
	cells?: HoleCells | undefined
	// what each shared unit was written as, kept across a build's artifacts
	sharedWrites?: SharedWrites | undefined
	// introspection members an export bakes besides those members sets, as
	// code the build read reads them off it
	baked?: Record<string, BakedMembers> | undefined
	// the roots a program read whole creates alike in modules apart, by what names
	// each; without it, any module may hold another's equal
	interned?: ReadonlyMap<unknown, string> | undefined
	// what names a Scope in every module reading it, if anything does
	scopeNameOf?: ((scope: BaseScope) => string | undefined) | undefined
	// true where the bundle is an ES module, which is strict throughout
	esm?: boolean | undefined
}

export interface BakedMembers {
	members: readonly IntrospectionMember[]
	// true where the build lost track of what reads it, so may read any
	lost: boolean
}

// the modules writing a shared unit adds, in order, which are the same for
// every artifact writing it with the same options
export type SharedWrite = [specifier: string, module: SharedModule][]

// by the options a unit's write reads, then by its name
export type SharedWrites = Map<string, Map<string, SharedWrite>>

export interface ValidatorReads {
	called: boolean
	readsAllows: boolean
	exposesCheck?: boolean | undefined
	piped: boolean
}

export const wholeReads: ValidatorReads = {
	called: true,
	readsAllows: true,
	piped: true
}

export interface Baking extends ValidatorReads {
	members: ReadonlySet<ValidatorMember>
	bakedByRoot: ReadonlyMap<unknown, BakedMembers>
	write: <t>(write: () => t) => t
	firstIssue: boolean
	detailsErrors: boolean
	freezes: boolean
	readsConfig: boolean
	createsLazily: boolean
	// whether a validator compiles as its module loads
	compilesValidators: boolean
	checksTypes: boolean
	holdsIds: boolean
	mutatesInput: MutatesInput | undefined
	jsonInput: boolean
	hoisted: boolean
	shortest: boolean
	// whether the bundle is an ES module, so code it writes is strict as written
	esm: boolean
	// "" unless the build writes other validators otherwise
	strategy: string
	// whether a validator's traversals are created at its first call
	defers: boolean
	flattens: boolean
	combines: boolean
	shapes: boolean
	// the hashes of roots a build writing checkers compiles anyway
	compiledInputs: ReadonlySet<string>
	// errors find their issues once read, for a call that may never read them
	defersIssues: boolean
	// some read hands code the errors a call returns, not only an assert's
	readsCallErrors: boolean
	// every validator in the bundle stops at its first issue via issueFeatures.stopsAtFirst
	stopsAtFirst: boolean
	bakedLimit: number
	issues: IssueFeatures
	sharedWrites: SharedWrites
	cells: HoleCells | undefined
	interned: ReadonlyMap<unknown, string> | undefined
	scopeNameOf: ((scope: BaseScope) => string | undefined) | undefined
}

export const writeFunction = (
	baking: Baking,
	name: string,
	params: string,
	body: string,
	isCalledOnLoad = true
): string =>
	baking.hoisted ? `function ${name}(${params}) {\n${body}\n}`
	: baking.defers && !isCalledOnLoad ?
		`const ${name} = function (${params}) {\n${body}\n}`
	: baking.shortest || !isCalledOnLoad ?
		`const ${name} = (${params}) => {\n${body}\n}`
	:	`const ${name} = ((${params}) => {\n${body}\n})`

// a validator's only attribute is its meta, which its creator is passed bare
export const holdsOnlyMeta = (members: ReadonlySet<ValidatorMember>): boolean =>
	members.has("meta") &&
	!introspectionMembers.some(member => members.has(member))

export const isCreatedByRuntime = (
	members: ReadonlySet<ValidatorMember>,
	baking: Baking
): boolean =>
	// an undetailed build's own create is smaller where it has few validators
	baking.detailsErrors &&
	baking.freezes &&
	baking.readsConfig &&
	baking.holdsIds &&
	defaultMembers.every(member => members.has(member))

// V8 compiles `=== undefined` to one comparison, where `??=` and `== null` test the map
export const writeLazyRead = (name: string, initial: string): string =>
	`(${name} === undefined ? (${name} = ${initial}) : ${name})`

// whether a module declares an object for each table its factories intern
// in, which the runtime keys the table by, rather than a variable the first
// call sets: what a build written for size reads, unless an import cycle can
// call a factory before its module ran
export const internsByHolder = (baking: Baking): boolean =>
	baking.shortest && !baking.hoisted

export const writeValue = (
	hoisted: boolean,
	name: string,
	expression: string,
	// reads only names and literals, so a bundler drops it with no call around it
	isPure?: boolean
): string =>
	hoisted ?
		`var ${name}Value\nfunction ${name}() {\n\treturn ${writeLazyRead(`${name}Value`, expression)}\n}`
	: isPure ? `const ${name} = /* @__PURE__ */ ${expression}`
	: `const ${name} = /* @__PURE__ */ (() => ${expression})()`

// errors "none"'s root issue, found once read where it defers issues
export const invalidErrorsOf = (defersIssues: boolean): string =>
	defersIssues ?
		"const errors = new runtime.InvalidErrors(data)"
	:	`const errors = new runtime.ArkErrors()
	errors._ = [{ code: "predicate", path: [], data }]`

export const appliedSignature = "(data, onFail) => "

// errors "none" failures as [params, body]
export const failureSources = {
	invalid: [
		"data, onFail",
		(created: string) => `\t${created}
	return onFail ? onFail(errors) : errors`
	],
	invalidCall: [
		"data, piped, callOnFail, onFail",
		(created: string) => `\t${created}
	if (piped) return runtime.pipedIntoUndetailed(piped, errors)
	if (callOnFail !== undefined) onFail = callOnFail
	return onFail ? onFail(errors) : errors`
	],
	applyInvalid: [
		"data, ctx",
		`\tctx.addError({ code: "predicate", path: ctx.path.slice(), data })`
	],
	applyBy: [
		"allows",
		`\treturn (data, ctx) => {
		const depth = ctx.path.length
		if (allows(data, ctx)) return
		ctx.path.length = depth
		ctx.addError({ code: "predicate", path: ctx.path.slice(), data })
	}`
	]
} as const

/** what the issues of a program's validators may hold */
export interface IssueFeatures {
	reportsIndices: boolean
	bracketsKeys: boolean
	writesText: boolean
	callsSiteText: boolean
	listsUnions: boolean
	rewritesUnions: boolean
	traversesUnions: boolean
	appliesValues: boolean
	transformsBranches: boolean
	failsInBranches: boolean
	discriminatesBooleans: boolean
	labelsValues: boolean
	joinsKept: boolean
	reportsUndeclared: boolean
	marksFailedItems: boolean
	testsKeysIn: boolean
	readsContext: boolean
	readsIssues: boolean
	readsSummary: boolean
	readsErrors: boolean
	readsCallErrors: boolean
	holdsExpression: boolean
	namesTraversalError: boolean
	mayDefineTraversalError: boolean
	findsOnRead: boolean
	stopsAtFirst: boolean
}

export const noIssueFeatures: IssueFeatures = {
	reportsIndices: false,
	bracketsKeys: false,
	writesText: false,
	callsSiteText: false,
	listsUnions: false,
	rewritesUnions: false,
	traversesUnions: false,
	appliesValues: false,
	transformsBranches: false,
	failsInBranches: false,
	discriminatesBooleans: false,
	labelsValues: false,
	joinsKept: false,
	reportsUndeclared: false,
	marksFailedItems: false,
	testsKeysIn: false,
	readsContext: false,
	readsIssues: false,
	readsSummary: false,
	readsErrors: false,
	readsCallErrors: false,
	holdsExpression: false,
	namesTraversalError: false,
	mayDefineTraversalError: false,
	findsOnRead: false,
	stopsAtFirst: false
}

export interface StandaloneModules {
	code: string
	modules: Record<string, string>
	// [shared function's export name, this factory's index]
	folds: Record<string, [name: string, index: number]>
	// exports that check on creation, so a bundler must keep them
	checking: string[]
	// exports a site reads rather than calls
	values: string[]
	// exports a site creates in place, as a call of names the code exports
	calls: Record<string, string[]>
	issues: IssueFeatures
}

// an input alike to an exported Type but not that node is compiled too, by hash
const compiledInputsOf = (
	exports: Record<string, StandaloneExport>
): Set<string> => {
	const inputs = new Set<string>()
	for (const value of Object.values(exports)) {
		// as unknown: narrowing to BaseRoot is too deep for TypeScript
		const type: unknown =
			arkKindOf(value) !== undefined ? value
			: "member" in value || "bakes" in value ? undefined
			: (value as StandaloneFactory).type
		if (hasArkKind(type, "root") && type._in !== type && !combines(type))
			inputs.add(type._in.hash)
	}
	return inputs
}

const bakedByRootOf = (
	exports: Record<string, StandaloneExport>,
	baked: Record<string, BakedMembers> = {}
): Map<unknown, BakedMembers> => {
	const result = new Map<unknown, BakedMembers>()
	const add = (value: unknown, members: BakedMembers) => {
		if (hasArkKind(value, "module"))
			for (const entry of Object.values(value)) add(entry, members)
		if (!hasArkKind(value, "root")) return
		const prior = result.get(value)
		result.set(
			value,
			prior ?
				{
					members: [...prior.members, ...members.members],
					lost: prior.lost || members.lost
				}
			:	members
		)
	}
	for (const value of Object.values(exports)) {
		if (arkKindOf(value) !== undefined || !("bakes" in value)) continue
		// what it bakes is its own, so a validator of the same Type stays as written
		for (const root of bakedRootsOf(value.bakes))
			add(root, { members: [], lost: value.lost })
	}
	for (const name in baked) {
		const value = exports[name]
		// as unknown: narrowing to BaseRoot is too deep for TypeScript
		const exported: unknown = value
		add(
			arkKindOf(exported) !== undefined ? exported
			: value && "type" in value ? value.type
			: undefined,
			baked[name]
		)
	}
	return result
}

// what a build writes, decided by its options
export const bakingOf = (
	exports: Record<string, StandaloneExport>,
	opts: StandaloneOptions,
	isModular: boolean
): Baking => {
	const members = opts.members ?? {}
	return {
		members: new Set([
			...defaultMembers.filter(member => members[member] !== false),
			...introspectionMembers.filter(member => members[member])
		]),
		bakedByRoot: bakedByRootOf(exports, opts.baked),
		write: opts.bake ?? (write => write()),
		firstIssue: opts.errors === "first",
		detailsErrors: opts.errors !== "none",
		freezes: opts.freeze !== false,
		readsConfig: opts.configured !== false,
		createsLazily: opts.lazy !== false || opts.hoisted === true,
		compilesValidators: Object.keys(exports).length === 1,
		checksTypes: opts.checks !== "none",
		holdsIds: opts.checks !== "none" || opts.holdsIds === true,
		mutatesInput: opts.mutatesInput,
		jsonInput: opts.jsonInput === true,
		hoisted: opts.hoisted === true,
		shortest: opts.optimize === "size",
		esm: opts.esm === true,
		strategy: opts.strategy ?? "",
		defers:
			opts.defers === true && opts.lazy !== false && opts.optimize !== "size",
		flattens: opts.optimize === "size" && opts.hoisted !== true && isModular,
		combines: opts.combines !== false,
		shapes: opts.shapes === true,
		compiledInputs:
			opts.optimize === "size" ? compiledInputsOf(exports) : new Set(),
		defersIssues: opts.defersIssues !== false && opts.called !== false,
		stopsAtFirst: opts.stopsAtFirst === true && opts.errors === "first",
		bakedLimit: opts.bakedLimit ?? defaultBakedLimit,
		called: opts.called !== false,
		readsAllows: opts.readsAllows !== false,
		exposesCheck: opts.exposesCheck === true,
		piped: opts.piped !== false,
		readsCallErrors: opts.readsCallErrors !== false,
		issues: { ...noIssueFeatures },
		sharedWrites: opts.sharedWrites ?? new Map(),
		cells: opts.cells,
		interned: opts.interned,
		scopeNameOf: opts.scopeNameOf
	}
}

export const writeFixConfig = (configured: Configured): string =>
	configured === false ? ""
	: configured ?
		`runtime.fixConfigured(${JSON.stringify(configured.fingerprint)}, ${JSON.stringify(configured.path)}, ${JSON.stringify(configured.config)})`
	:	"runtime.fixConfig()"
