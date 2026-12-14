import type {
	ArkEnv,
	JsonSchema,
	RootApply,
	StandardJSONSchemaV1,
	StandardSchemaV1,
	ToJsonSchema
} from "@ark/schema"

import {
	allowsInBranchBy,
	applyRejected,
	ArkErrors,
	codedIssue,
	defineProperty,
	defineValue,
	definedIssues,
	describeActual,
	enInfo,
	errorsOf,
	failsKey,
	failsKeySite,
	failsSite,
	findsOnRead,
	firstIssuesClass,
	holdsExpression,
	inContext,
	isCustomIssue,
	issueAt,
	issuesClass,
	labeledIssue,
	labelsValues,
	mergeIssues,
	messageOf,
	readsContext,
	runtimeConfig,
	setPrototypeOf,
	sharedMessageOf,
	stopsAtFirst,
	supportedJsonSchemaTargets,
	throwOnDefault,
	ToJsonSchemaError,
	traversesUnions,
	validateStandardJsonSchemaTarget,
	writeFromPath,
	writeListed,
	withContextOf as schemaWithContextOf,
	type ArkError,
	type ArkErrorCode,
	type ArkErrorInput,
	type ArkIssue,
	type CompactApply,
	type ContextualTarget,
	type UnionIssueOf,
	type FailHandler,
	type FailureContext,
	type FailureSite,
	type InternalTraversal,
	type IssuesClass,
	type MissingText,
	type SiteContext,
	type Traversal
} from "arktype/schema/runtime"
import {
	dateGetTime,
	getBuiltinNameOfConstructor,
	hasDomain,
	printable,
	prototypeOf,
	stringifyPath,
	throwError,
	throwParseError,
	type Fn,
	type inferred,
	type JsonStructure
} from "@ark/util"
import type { regex as arkregex } from "arkregex"
import { InternalTypedFn } from "./fn.ts"
import type { introspectionMembers } from "./standalone.ts"
import type { ArrayType } from "./variants/array.ts"
import type { DateType } from "./variants/date.ts"
import type { NumberType } from "./variants/number.ts"
import type { ObjectType } from "./variants/object.ts"
import type { StringType } from "./variants/string.ts"

// a bundle with code splitting drops a star export from another package

export {
	addErrors,
	addMorphErrs,
	aliasVisits,
	allowsAcyclic,
	allowsInBranch,
	allowsInBranchBy,
	allowsInContext,
	allowsUntracked,
	appliesValues,
	applyAtKey,
	applyCyclic,
	applyIssues,
	applyRejected,
	ArkErrors,
	arrayIndexMatcher,
	arrayPathKeyOf,
	byAncestorPath,
	byPath,
	callMorph,
	codedIssue,
	computeDefaultValueMorph,
	configure,
	configuredFallbackOf,
	configuredWriterOf,
	copyDeclared,
	copyOf,
	alikeIssue,
	describeCollapsibleDate,
	describePredicate,
	disallowed,
	discriminatesBooleans,
	enInfo,
	enterApplied,
	enterResolution,
	execMorph,
	exitResolution,
	exitApplied,
	failsInBranches,
	failsAtIn,
	failsKey,
	failsKeyIn,
	failsKeyRead,
	failsKeySite,
	failsSite,
	failsVal,
	FirstIssues,
	FirstIssueTraversal,
	fixConfig,
	flatByPath,
	inProgress,
	flatMessagesByPath,
	foundErrors,
	fixConfigured,
	holdsOnlyIndices,
	keepOwn,
	InternalTraversal,
	lineOf,
	listedIssue,
	matchesRepeated,
	mergeTransformed,
	missingTextOf,
	pipe,
	pipeApplied,
	pipeChecked,
	pipeTransformed,
	printKind,
	rejected,
	rejects,
	runtimeConfig,
	runtimeScope,
	setOwnValue,
	silentCtx,
	throwIssues,
	throwOnDefault,
	TransformErrors,
	ToJsonSchemaError,
	transformed,
	transformedInApply,
	transformIfAllowed,
	transformKept,
	transformResolution,
	transformsBranches,
	transformsValid,
	Traversal,
	TraversalError,
	tryMorph,
	writeDomainActual,
	writeLengthActual,
	writeMessage,
	writeNotEqualActual,
	writeProtoActual,
	writeRangeActual,
	writeDefaultJsonSchema,
	writeNullableJsonSchema,
	writeUnionJsonSchema,
	writeUnitActual,
	writeUnitMessage,
	type ArkError,
	type ReadableIssue
} from "arktype/schema/runtime"
export {
	baseNameOf,
	functionNameOf,
	hasOwnKeys,
	isEmail,
	isIpv4,
	isIpv4Compact,
	isIpv6,
	isIpv6Compact,
	isIso8601,
	isIso8601Compact,
	isIso8601Date,
	isNonArray,
	isNumericString,
	isPlainObjectOrArray,
	isUuid,
	isUuidCompact,
	isValidDate,
	isWellFormedInteger,
	jsTypeOfDescriptions,
	liftArray,
	ParseError,
	printable,
	throwParseError,
	timeOf,
	tryParseNumeric,
	tryParseNumericOrUndef
} from "@ark/util"
const createRegex = (src: string, flags?: string) => new RegExp(src, flags)

// arkregex's regex, for a read a build can't write as new RegExp, like
// `[regex]`; written here, as importing arkregex would leave a build that
// externalizes dependencies, like Nitro's, loading one the app can't resolve
export const regex: typeof arkregex = /* @__PURE__ */ Object.assign(
	createRegex,
	{
		as: createRegex
	}
) as never
export * from "./checkers.ts"
export * from "./direct.ts"
export * from "./keywords/functions.ts"

export interface ValidatorAttributes {
	meta: ArkEnv.meta
	expression?: string
	description?: string
	json?: JsonStructure
	toJSON?: () => JsonStructure
	toJsonSchema?: () => JsonSchema
	"~standard"?: Pick<StandardJSONSchemaV1.Props, "jsonSchema">
}

export type IntrospectionMember = (typeof introspectionMembers)[number]

// each precompiled module imports it, so another version's runtime fails to link
export const precompiledForArktype_3_0_7 = true

// captured at load so a program can't replace them; each alone to tree-shake
export const assign = /* @__PURE__ */ (() => Object.assign)()
export const is = /* @__PURE__ */ (() => Object.is)()
export const freeze = /* @__PURE__ */ (() => Object.freeze)()
const isPrototypeOf = /* @__PURE__ */ (() => Object.prototype.isPrototypeOf)()
export { setPrototypeOf }

/**
 * #### a Type precompiled to validate without arktype, frozen with what it holds
 */
export interface Validator {
	(
		data: unknown,
		pipedFromCtx?: Traversal,
		onFail?: ArkErrors.Handler | null
	): unknown
	meta: ArkEnv.meta
	allows: (data: unknown) => boolean
	assert: (data: unknown, pipedFromCtx?: Traversal) => unknown
	"~standard": StandardSchemaV1.Props
	withContext: (context: ArkEnv.context) => ContextualTarget
	// a member the build bakes is the validator's own. One it doesn't reads
	// undefined, and under the "development" condition throws with the fix
	expression: string
	description: string
	json: JsonStructure
	toJSON: () => JsonStructure
	toJsonSchema: () => JsonSchema
	traverse(
		data: unknown,
		pipedFromCtx?: Traversal
	): ArkErrors | {} | null | undefined
	from(input: unknown): unknown
	toString(): string
}

// What a size build keeps of the runtime is declared together, from
// validatorMethods through validatorPrototype: esbuild merges declarations it
// keeps into one var only where none it drops is between them

export const validatorMethods: object = {
	traverse(
		this: Validator,
		data: unknown,
		pipedFromCtx?: Traversal
	): ArkErrors | {} | null | undefined {
		return this(data, pipedFromCtx, null) as never
	},

	from(this: Validator, input: unknown): unknown {
		return this.assert(input)
	},

	// a build without the expression member has none to print, and one whose
	// validators all lack it ships no read of it
	toString(this: Validator): string {
		return holdsExpression && this.expression !== undefined ?
				`Type<${this.expression}>`
			:	"Type"
	}
} satisfies object & ThisType<Validator>

// A Standard Schema consumer shows each issue beside its path, which its
// message doesn't name, so each is its error's own. The failure's own message
// is the errors' summary, written once a consumer reads it. Each `ArkErrors`
// implementation attaches a data-free non-enumerable `toJSON` to `out.issues`,
// so JSON.stringify on the failure serializes `{ issues, message }` without
// leaking input data or needing a separate failure `toJSON` descriptor.
export const standardResultOf = (
	out: unknown
): StandardSchemaV1.Result<unknown> =>
	definedIssues && out instanceof definedIssues ?
		{
			issues: out.issues,
			get message() {
				return (out as ArkErrors).summary
			}
		}
	:	{ value: out }

// as failsAt below, of a site written from literals, passed as a ctx takes them:
// each by name, as _e takes them, where gathering them to spread them again
// builds an array at each failure. Its parameters read as _e's, which a
// gzip of the bundle finds again (login, moltar and shop -3, -2 and -6 B)
export const failsWith = ((
	ctx: FailureContext | undefined,
	data: unknown,
	code: ArkErrorCode,
	expected?: string,
	message?: string,
	text?: SiteContext["text"]
): boolean | undefined =>
	!ctx?._e || ctx._e(data, code, expected, message, text)) satisfies Fn

// An Apply reporting into ArkErrors calls no user code, so its issues can wait
// until they're read: errors are built with what finds them, in the place a
// traversal takes after its data and config. A build that holds such a call
// writes its errors' class to find them (findsOnRead), so they're that class
// and the bundle holds nothing more for them to wait with
export const unreadErrors = (
	apply: CompactApply,
	data: unknown,
	onFail: ArkErrors.Handler | null,
	Ctx: IssuesClass = issuesClass()
): unknown => {
	data = new (findsOnRead ? Ctx : unreadOf(Ctx))(data, 0, apply)
	return onFail ? onFail(data as never) : data
}

export const unfrozenMeta: ArkEnv.meta = {}

// as failsKey, stopping where it's passed no ctx
export const failsKeyWith = (
	ctx: FailureContext | undefined,
	data: unknown,
	key: PropertyKey,
	code: ArkErrorCode,
	expected?: string,
	missing?: string
): boolean | undefined =>
	!ctx?._e ||
	ctx._k(
		(value, ctx) => !ctx._e(value, code, expected),
		data,
		key,
		missing ?? expected
	)

// inherited by unfrozen standalone validators with all standard callable members,
// caching own `assert` and `~standard` on first read so module load creates none
export const validatorPrototype: object = {
	traverse(
		this: Validator,
		data: unknown,
		pipedFromCtx?: Traversal
	): ArkErrors | {} | null | undefined {
		return this(data, pipedFromCtx, null) as never
	},

	from(this: Validator, input: unknown): unknown {
		return this.assert(input)
	},

	toString(this: Validator): string {
		return holdsExpression && this.expression !== undefined ?
				`Type<${this.expression}>`
			:	"Type"
	},

	get assert(): Validator["assert"] {
		return defineValue(
			this,
			"assert",
			(data: unknown, pipedFromCtx?: Traversal) =>
				this(data, pipedFromCtx, errors => errors.throw())
		)
	},

	get "~standard"(): StandardSchemaV1.Props {
		return defineValue(this, "~standard", {
			vendor: "arktype",
			version: 1,
			validate: (readsContext ?
				(input: unknown, options?: StandardSchemaV1.Options) => {
					const context = options?.libraryOptions?.context
					const out =
						context !== undefined ?
							inContext(context as never, () => this(input, undefined, null))
						:	this(input, undefined, null)
					return definedIssues && out instanceof definedIssues ?
							{
								issues: out.issues,
								get message() {
									return (out as ArkErrors).summary
								}
							}
						:	{ value: out }
				}
			:	(input: unknown) => {
					const out = this(input, undefined, null)
					return definedIssues && out instanceof definedIssues ?
							{
								issues: out.issues,
								get message() {
									return (out as ArkErrors).summary
								}
							}
						:	{ value: out }
				}) as StandardSchemaV1.Props["validate"]
		})
	},

	withContext(this: Validator): ContextualTarget {
		return this as never
	}
} satisfies object & ThisType<Validator>

export const Validator: {
	readonly prototype: Validator
} = /* @__PURE__ */ (() => ({ prototype: validatorMethods }))() as never

// inherits validatorPrototype when a bundle reads context so non-context
// builds can drop withContextOf even before minification
export const contextualValidatorPrototype: object = /* @__PURE__ */ (() =>
	setPrototypeOf(
		{
			withContext(this: Validator, context: ArkEnv.context): ContextualTarget {
				return withContextOf(this, context)
			}
		} satisfies object & ThisType<Validator>,
		validatorPrototype
	))()

const getOwnPropertyDescriptors = /* @__PURE__ */ (() =>
	Object.getOwnPropertyDescriptors)()

// as its own, where the class has only a getter
export const own = <t extends object>(validator: t, attributes: object): t =>
	Object.defineProperties(validator, getOwnPropertyDescriptors(attributes))

// what a module reads of a validator it imports, which a build reading one
// module at a time bakes there, as the validator's own module can't see it
export const bakeInto = <t>(
	validator: t,
	{ "~standard": standard, ...attributes }: Omit<ValidatorAttributes, "meta">
): t => {
	// a Type arktype created, as where a site is left to it, has each member
	if (isValidator(validator) && Object.isExtensible(validator)) {
		const prior: BakedJsonSchema | undefined = Reflect.getOwnPropertyDescriptor(
			validator,
			"toJsonSchema"
		)?.value
		const baked = attributes.toJsonSchema as BakedJsonSchema | undefined
		// another module's bake may answer a target this one doesn't, and
		// writes what this one does as it would
		if (prior && baked) {
			attributes.toJsonSchema = freeze((opts?: JsonSchemaOptions) => {
				try {
					return baked(opts)
				} catch (e) {
					if (e instanceof Error && e.message === bakedJsonSchemaOptionsMessage)
						return prior(opts)
					throw e
				}
			})
		}
		// another module's bake of any other member is what this one's would
		// be, and code may already hold it
		for (const member in attributes) {
			if (
				member !== "toJsonSchema" &&
				Reflect.getOwnPropertyDescriptor(validator, member)
			)
				delete attributes[member as keyof typeof attributes]
		}
		own(validator, attributes)
		if (
			standard &&
			!Reflect.getOwnPropertyDescriptor(validator["~standard"], "jsonSchema")
				?.value
		)
			own(validator["~standard"], standard)
	}
	return validator
}

// a validator bound to `context`, or itself when no callback in the bundle reads context
export const withContextOf = (
	validator: ContextualTarget,
	context: ArkEnv.context
): ContextualTarget =>
	readsContext ? schemaWithContextOf(validator, context) : validator

// a validation Standard Schema asked for, in the context its options pass.
// Inlines standardResultOf so bundles with ~standard ship one helper instead of two
export const standardValidated = (
	validator: Validator,
	input: unknown,
	options: StandardSchemaV1.Options | undefined
): StandardSchemaV1.Result<unknown> => {
	const context = readsContext ? options?.libraryOptions?.context : undefined
	// Standard Schema returns its issues, so a configured onFail isn't called.
	// Every validator with a ~standard takes a third argument, and one whose
	// build configures no onFail ignores it
	const out =
		readsContext && context !== undefined ?
			inContext(context as never, () => validator(input, undefined, null))
		:	validator(input, undefined, null)
	return definedIssues && out instanceof definedIssues ?
			{
				issues: out.issues,
				get message() {
					return (out as ArkErrors).summary
				}
			}
		:	{ value: out }
}

// shorter at each site than a literal
export const siteOf = (
	code: ArkErrorCode,
	description?: string,
	message?: string
): SiteContext => ({ code, description, x: message })

// a key's site where its value isn't a basis, expecting the value's brief where missing
export const requiredSiteOf = (description?: string): FailureSite => ({
	m: { code: "required", description }
})

// a key's site, expecting what its basis does unless the basis is described apart
export const keySiteOf = (
	code: ArkErrorCode,
	description?: string,
	missing = description
): FailureSite => ({
	v: siteOf(code, description),
	m: { code: "required", description: missing }
})

const standardOf = (
	validator: Validator,
	attributes: ValidatorAttributes
): StandardSchemaV1.Props =>
	freeze({
		vendor: "arktype",
		version: 1,
		validate: freeze((input: unknown, options?: StandardSchemaV1.Options) =>
			standardValidated(validator, input, options)
		),
		...attributes["~standard"]
	})

// parenthesized (kept by `satisfies`) to compile as the module loads
export const createValidator = ((
	rootApply: RootApply,
	allows: (data: unknown) => boolean,
	attributes: ValidatorAttributes,
	id: string,
	holes?: readonly unknown[]
): Validator =>
	createValidatorWith(
		(_, configuredOnFail) =>
			((
				data: unknown,
				pipedFromCtx?: Traversal,
				onFail: FailHandler | null = configuredOnFail
			) =>
				pipedFromCtx ?
					rootApply(data, pipedInto(pipedFromCtx))
				:	rootApply(data, onFail)) satisfies Fn,
		[allows],
		id,
		attributes,
		holes
	)) satisfies Fn

// make returns the validator itself, so each site calls it directly
export const createValidatorWith = ((
	make: (parts: readonly Fn[], onFail: FailHandler | null) => Fn,
	parts: readonly Fn[],
	id: string,
	attributes: ValidatorAttributes = { meta: emptyMeta },
	holes?: readonly unknown[]
): Validator => {
	const validator: Validator = setPrototypeOf(
		// a meta's onFail (e.g. a matcher's) overrides the configured one
		make(parts, attributes.meta.onFail ?? runtimeConfig.onFail),
		freeze(validatorMethods)
	)
	// an own arrow function, since it is often detached, e.g. when passing to tRPC
	validator.assert = freeze((data: unknown, pipedFromCtx?: Traversal) =>
		validator(data, pipedFromCtx, throwOnDefault)
	)
	own(validator, attributes)
	validator.allows = freeze(parts[0] as never)
	validator["~standard"] = standardOf(validator, attributes)
	validator.withContext = freeze((context: ArkEnv.context) =>
		withContextOf(validator, context)
	)
	return holdHoles(freeze(validator), id, holes)
}) satisfies Fn

// a validator called with a traversal adds its errors there
export const pipedInto =
	(ctx: Traversal): FailHandler =>
	errors =>
		ctx.piped(errors)

export const pipedIntoUndetailed = (
	pipedFromCtx: Traversal,
	out: unknown
): unknown => {
	if (!(definedIssues && out instanceof definedIssues)) return out
	const errors = errorsOf(pipedFromCtx)
	if (errors._merge) errors._merge(out, pipedFromCtx.path)
	else {
		for (const issue of out._)
			errors._.push({ ...issue, path: [...pipedFromCtx.path, ...issue.path] })
	}
	return errors
}

export const applyRejectedCall = (
	node: any,
	data: unknown,
	pipedFromCtx: Traversal | undefined,
	callOnFail: FailHandler | null | undefined,
	onFail: FailHandler | null,
	Ctx: new (data: unknown, config: typeof runtimeConfig) => InternalTraversal
): unknown =>
	applyRejected(
		node,
		data,
		runtimeConfig,
		pipedFromCtx ? pipedInto(pipedFromCtx)
		: callOnFail !== undefined ? callOnFail
		: onFail,
		Ctx
	)

// a non-compact root apply's validator, declaring only data
export const callingRootApply = ((
	[, rootApply]: readonly Fn[],
	configuredOnFail: FailHandler | null
): Fn =>
	((
		data: unknown,
		pipedFromCtx: Traversal | undefined = undefined,
		onFail: FailHandler | null = configuredOnFail
	) =>
		pipedFromCtx ?
			rootApply(data, pipedInto(pipedFromCtx))
		:	rootApply(data, onFail)) satisfies Fn) satisfies Fn

// a validator's Allows and root apply as load returns them, created at their
// first call, for one no creator reads as variables
export const deferred = (load: () => readonly Fn[]): readonly Fn[] => {
	let parts: readonly Fn[] | undefined
	const partAt =
		(i: number): Fn =>
		(data: unknown, arg: unknown) =>
			(parts ??= load())[i](data, arg)
	return [partAt(0), partAt(1)]
}

// what the validators of one creation share, created once
export const once = <t>(load: () => t): (() => t) => {
	let loaded: t | undefined
	return () => (loaded ??= load())
}

// callingRootApply creating its parts at its first call
export const callingDeferredRootApply = ((
	parts: Fn[],
	configuredOnFail: FailHandler | null
): Fn => {
	const bind = () => ([allows, rootApply] = parts[1]() as unknown as Fn[])
	// eslint-disable-next-line no-var
	var allows: Fn = (data: unknown) => (bind(), allows(data))
	// eslint-disable-next-line no-var
	var rootApply: Fn = (data: unknown, onFail: unknown) => (
		bind(),
		rootApply(data, onFail)
	)
	parts[0] = (data: unknown) => allows(data)
	return ((
		data: unknown,
		pipedFromCtx: Traversal | undefined = undefined,
		onFail: FailHandler | null = configuredOnFail
	) =>
		pipedFromCtx ?
			rootApply(data, pipedInto(pipedFromCtx))
		:	rootApply(data, onFail)) satisfies Fn
}) satisfies Fn

type ValidatorParts = [
	rootApply: RootApply,
	allows: (data: unknown) => boolean,
	attributes: ValidatorAttributes,
	id: string
]

const copiesByParts = /* @__PURE__ */ new WeakMap<ValidatorParts, InternTable>()

// a folded factory's validator, interned by the holes received
export const rekeyed = (
	parts: ValidatorParts,
	holes: readonly unknown[]
): Validator => {
	let copies = copiesByParts.get(parts)
	if (!copies) copiesByParts.set(parts, (copies = new InternTable()))
	return intern(copies, holes, () => createValidator(...parts, holes))
}

type TypeOnlyMember =
	| typeof inferred
	| "t"
	| "infer"
	| "inferIn"
	| "inferOut"
	| "inferIntrospectableOut"
	| "Symbol"

// what a Type has that a validator lacks, so reading it reads undefined
export type UnavailableMember = Exclude<
	keyof (ArrayType & DateType & NumberType & ObjectType & StringType),
	keyof Validator | keyof Function | TypeOnlyMember | IntrospectionMember
>

// calls the handler a call's fallback has for a code, else the configured one
type FallBack = (code: string, ctx: object, configured?: Fn) => unknown

interface JsonSchemaOptions {
	target?: unknown
	dialect?: unknown
	fallback?: unknown
}

// returns the target index (-1 if unsupported) or undefined for the default
// target; throws on any option a baked schema can't answer
const bakedTargetOf = (
	opts: JsonSchemaOptions | undefined,
	allowsFallback: boolean
): number | undefined => {
	let target: number | undefined
	let hasUndefinedDialect = false
	for (const k in opts) {
		const value = opts[k as keyof JsonSchemaOptions]
		if (k === "target") {
			if (value !== undefined)
				target = supportedJsonSchemaTargets.indexOf(value as never)
		} else if (k === "dialect") {
			if (value === undefined) hasUndefinedDialect = true
			else throwError(bakedJsonSchemaOptionsMessage)
		} else if (k === "fallback") {
			if (!allowsFallback && value !== undefined && value !== null)
				throwError(bakedJsonSchemaOptionsMessage)
		} else throwError(bakedJsonSchemaOptionsMessage)
	}
	// arktype resolves target to dialect only when target is defined;
	// `{ dialect: undefined }` alone clears the configured dialect
	if (hasUndefinedDialect && target === undefined)
		throwError(bakedJsonSchemaOptionsMessage)
	return target
}

// a target's is 0 where the validator doesn't bake its schema
export const bakedJsonSchema = (
	write: () => JsonSchema,
	byTarget: readonly ((() => JsonSchema) | 0)[],
	// no fallback wrote it, so a call's changes nothing
	ignoresFallback?: 1
): ((opts?: JsonSchemaOptions) => JsonSchema) =>
	freeze((opts?: JsonSchemaOptions) => {
		const target = bakedTargetOf(opts, !!ignoresFallback)
		const written = target === undefined ? write : byTarget[target]
		return written ? written() : throwError(bakedJsonSchemaOptionsMessage)
	})

// a baked schema written again with the fallback a call passes, as the build
// recorded arktype writing it; a target's replay is 0 where it has none
export const replayedJsonSchema = (
	write: () => JsonSchema,
	byTarget: readonly ((() => JsonSchema) | 0)[],
	// each target's, then the default's
	replays: readonly (((fallBack: FallBack) => JsonSchema) | 0)[]
): ((opts?: JsonSchemaOptions) => JsonSchema) =>
	freeze((opts?: JsonSchemaOptions) => {
		const target = bakedTargetOf(opts, true)
		const fallback = opts?.fallback
		// a nullish fallback names no handler
		if (fallback === undefined || fallback === null) {
			const written = target === undefined ? write : byTarget[target]
			return written ? written() : throwError(bakedJsonSchemaOptionsMessage)
		}
		const replay = replays[target ?? byTarget.length]
		return replay ?
				replay(fallingBackTo(fallback))
			:	throwError(bakedJsonSchemaOptionsMessage)
	})

// arktype calls a function for every code, else an object's handler for the
// code or its default, else the configured one
const fallingBackTo = (fallback: unknown): FallBack => {
	const byCode = (
		typeof fallback === "function" ?
			{ default: fallback }
		:	fallback) as Record<string, Fn | undefined>
	return (code, ctx, configured) => {
		const handler = byCode[code] ?? byCode.default ?? configured
		return handler ? handler(ctx) : throwError(bakedJsonSchemaOptionsMessage)
	}
}

type BakedJsonSchema = ReturnType<typeof bakedJsonSchema>

type JsonSchemaWritersByTarget = readonly (() => JsonSchema)[]

export const bakedStandardJsonSchema = (
	input: JsonSchemaWritersByTarget,
	output: JsonSchemaWritersByTarget
): StandardJSONSchemaV1.Converter =>
	freeze({
		input: freeze((opts: StandardJSONSchemaV1.Options) =>
			writeStandardJsonSchema(input, opts)
		),
		output: freeze((opts: StandardJSONSchemaV1.Options) =>
			writeStandardJsonSchema(output, opts)
		)
	})

const writeStandardJsonSchema = (
	writers: JsonSchemaWritersByTarget,
	opts: StandardJSONSchemaV1.Options
) => {
	const i = supportedJsonSchemaTargets.indexOf(
		validateStandardJsonSchemaTarget(opts.target)
	)
	if (opts.libraryOptions && Object.keys(opts.libraryOptions).length)
		throwError(bakedJsonSchemaOptionsMessage)
	return writers[i]() as Record<string, unknown>
}

// @ark/schema's ToJsonSchema.Error, so instanceof holds as it does for arktype's
export const throwJsonSchemaError = (
	code: ToJsonSchema.Code,
	message: string,
	context: object
): never => {
	throw new ToJsonSchemaError(code, context as never, "", message)
}

// arktype's error where no handler writes a code, the first line of whose
// message is fixed at build and the rest its context, as arktype prints it
export const fallbackThrower =
	(code: ToJsonSchema.Code, header: string) =>
	(ctx: object): never =>
		throwJsonSchemaError(
			code,
			header + printable(ctx, { quoteKeys: false, indent: 4 }),
			ctx
		)

export const throwUnbaked = (reason: string): never =>
	throwError(writeUnbakedMessage(reason))

// arktype's own wrapper, named as arktype names it
export const typedFn = (
	raw: Fn,
	params: Validator,
	returns: Validator
): InternalTypedFn =>
	freeze(new InternalTypedFn(raw, params as never, returns as never))

// only type.errors exists without the parser
export const type: { errors: typeof ArkErrors } = /* @__PURE__ */ freeze({
	errors: ArkErrors
})

// string.url's predicate in a size build, without isParsableUrl's fast path
export const canParseUrl = ((s: string): boolean =>
	URL.canParse(s)) satisfies Fn

// a site whose message is configured for its code rather than its Type, which
// its issue notes, as a union lists errors saying one where it would say a
// message each error's Type shares
export const codeSiteOf = (
	code: ArkErrorCode,
	description: string | undefined,
	message: string
): SiteContext => ({
	code,
	description,
	x: message,
	text: codedIssue
})

type Writer = string | Fn | undefined

// written once first read; keeps is 1 if the issue takes expected, 4 if its
// actual describes its data, which a default message leaves out, 2 if its
// message is configured for its code and 8 if its default message names its
// value by the label its meta holds
const writeIssue = (
	issue: ArkIssue,
	context: Record<string, unknown>,
	[expected, actual, message]: readonly Writer[],
	keeps: number
): void => {
	const text: Record<string, unknown> = {
		expected: issue.expected,
		// one supplied where it's raised, which is its own
		message: context.message
	}
	if (keeps & 2 && text.message === undefined) codedIssue(issue)
	// a missing key's label is its value's. Each read of the flag is its
	// statement's own, so a build labeling nothing folds both
	if (labelsValues && keeps & 8) {
		labeledIssue(
			issue,
			(
				(issue.code === "required" ? context.valueMeta : context.meta) as {
					label: string
				}
			).label
		)
	}
	const writeText = () => {
		const error: Record<string, unknown> = {
			data: issue.data,
			path: issue.path,
			...context,
			propString: stringifyPath(issue.path)
		}
		const write = (writer: Writer, ...args: unknown[]): unknown =>
			typeof writer === "function" ? writer(...args, enInfo) : writer
		error.expected = context.expected ?? write(expected, error) ?? text.expected
		if (context.actual !== undefined) error.actual = context.actual
		else {
			if (keeps & 4) describeActual(error)
			error.actual = write(actual, issue.data, error)
		}
		if (keeps & 1) text.expected = error.expected
		text.message ??=
			labelsValues && keeps & 8 ?
				`${issue._n} ${write(message, error)}`
			:	write(message, error)
		for (const k in text) {
			defineProperty(issue, k, {
				value: text[k],
				writable: true,
				enumerable: true,
				configurable: true
			})
		}
	}
	for (const k in text) {
		defineProperty(issue, k, {
			get: () => (writeText(), issue[k as never]),
			enumerable: true,
			configurable: true
		})
	}
}

// a site whose text a function writes
export const writtenSiteOf = (
	code: ArkErrorCode,
	description: string | undefined,
	context: Record<string, unknown>,
	writers: readonly Writer[],
	keeps = 0
): SiteContext => ({
	code,
	description,
	text: issue => writeIssue(issue, context, writers, keeps)
})

// a traversal writing the text configure() sets for a code a callback raises
export const raisingTraversalOf = (
	Base: typeof Traversal,
	writtenByCode: Record<string, [writers: readonly Writer[], keeps: number]>
): typeof Traversal =>
	class extends Base {
		protected override raise(input: ArkErrorInput): ArkError {
			const issue = super.raise(input)
			const written = writtenByCode[issue.code]
			if (written) {
				const context = { ...(input as object), path: issue.path }
				writeIssue(issue, context, ...written)
			}
			return issue
		}
	}

// a site held as an object, as a checker is its own, fails where it's passed
// a ctx; passed none (or filter's index), it stops at its first failure
export const failsAt = (
	ctx: FailureContext | undefined,
	site: FailureSite,
	data: unknown
): boolean | undefined => !ctx?._e || failsSite(ctx, site as SiteContext, data)

// as failsAt, at a key of data: the missing key or its value
export const failsAtKey = (
	ctx: FailureContext | undefined,
	site: FailureSite,
	data: unknown,
	key: PropertyKey
): boolean | undefined => !ctx?._e || failsKeySite(ctx, site, data, key)

// a discriminant deeper than one key misses below data, entering each key but the last
export const failsAtPath = (
	ctx: FailureContext | undefined,
	site: FailureSite,
	data: unknown,
	[k, ...deeper]: PropertyKey[]
): boolean | undefined =>
	!ctx?._e ||
	(deeper.length ?
		ctx._k((value, ctx) => !failsAtPath(ctx, site, value, deeper), data, k)
	:	failsKeySite(ctx, site, data, k))

// passed what a missing key says after the key, as a ctx's _k is
export const failsIn = ((
	ctx: FailureContext | undefined,
	apply: CompactApply,
	data: unknown,
	key: PropertyKey,
	...missing: MissingText
): boolean | undefined =>
	ctx?._e ?
		ctx._k(apply, data, key, ...missing)
	:	!(apply as Fn)((data as Record<PropertyKey, unknown>)[key])) satisfies Fn

// A key's check an object's Apply writes as a call, which names the key once
// where the check it stands for names it at each read. Each returns whether
// its failure stops the Apply, as _k does, so the Apply writes `!` before it

// applies an optional key's value where data holds it
export const optKey = ((
	ctx: FailureContext,
	apply: CompactApply,
	data: object,
	key: PropertyKey
): boolean | undefined => key in data && ctx._k(apply, data, key)) satisfies Fn

// as optKey, applying a value its Allows rejected
export const optKeyBy = ((
	ctx: FailureContext,
	allows: Fn,
	apply: CompactApply,
	data: object,
	key: PropertyKey
): boolean | undefined =>
	key in data &&
	!allows(data[key as never], ctx) &&
	ctx._k(apply, data, key)) satisfies Fn

// as optKeyBy, for a required key, which fails as missing what it expects
export const reqKeyBy = ((
	ctx: FailureContext,
	allows: Fn,
	apply: CompactApply,
	data: object,
	key: PropertyKey,
	expected: string
): boolean | undefined =>
	key in data ?
		!allows(data[key as never], ctx) && ctx._k(apply, data, key)
	:	failsKey(ctx, data, key, "required", expected)) satisfies Fn

type ContextPath = {
	_p?: PropertyKey[]
	path?: PropertyKey[]
}

// custom-message keyed failure helpers, tree-shaken when a bundle has none
export const failsKeyMsg = (
	ctx: FailureContext,
	data: object,
	key: PropertyKey,
	code: ArkErrorCode,
	expected: string | undefined,
	missing: string | undefined,
	message: string
): boolean | undefined => {
	const path = (ctx as ContextPath)._p ?? (ctx as ContextPath).path!
	path.push(key)
	const value = data[key as never]
	const stops =
		value === undefined && !(key in data) ?
			ctx._e(data, "required", missing ?? expected, message)
		:	ctx._e(value, code, expected, message)
	path.pop()
	return stops
}

const applyKeyMsg = (
	ctx: FailureContext,
	apply: CompactApply,
	data: object,
	key: PropertyKey,
	message: string
): boolean | undefined => {
	const path = (ctx as ContextPath)._p ?? (ctx as ContextPath).path!
	path.push(key)
	const stops = !apply(data[key as never], ctx, message)
	path.pop()
	return stops
}

export const optKeyM = ((
	ctx: FailureContext,
	apply: CompactApply,
	data: object,
	key: PropertyKey,
	message: string
): boolean | undefined =>
	key in data && applyKeyMsg(ctx, apply, data, key, message)) satisfies Fn

export const optKeyByM = ((
	ctx: FailureContext,
	allows: Fn,
	apply: CompactApply,
	data: object,
	key: PropertyKey,
	message: string
): boolean | undefined =>
	key in data &&
	!allows(data[key as never], ctx) &&
	applyKeyMsg(ctx, apply, data, key, message)) satisfies Fn

export const reqKeyM = ((
	ctx: FailureContext,
	apply: CompactApply,
	data: object,
	key: PropertyKey,
	message: string,
	expected?: string
): boolean | undefined => {
	const path = (ctx as ContextPath)._p ?? (ctx as ContextPath).path!
	path.push(key)
	const value = data[key as never]
	const stops =
		value === undefined && !(key in data) ?
			ctx._e(data, "required", expected, message)
		:	!apply(value, ctx, message)
	path.pop()
	return stops
}) satisfies Fn

export const reqKeyByM = ((
	ctx: FailureContext,
	allows: Fn,
	apply: CompactApply,
	data: object,
	key: PropertyKey,
	message: string,
	expected?: string
): boolean | undefined =>
	key in data ?
		!allows(data[key as never], ctx) &&
		applyKeyMsg(ctx, apply, data, key, message)
	:	failsKeyMsg(
			ctx,
			data,
			key,
			"required",
			expected,
			undefined,
			message
		)) satisfies Fn

// checks a string-literal enum on the cold error path (at `key` of `data`, or
// `data` itself when `key` is undefined), naming the key and each literal once
// and formatting the expected list only on failure
export const enumKey = (
	ctx: FailureContext,
	data: unknown,
	key: PropertyKey | undefined,
	...values: string[]
): boolean | undefined => {
	const value =
		key === undefined ? data : (data as Record<PropertyKey, unknown>)[key]
	if (values.includes(value as string)) return false
	const expected = `"${values.slice(0, -1).join('", "')}" or "${values[values.length - 1]}"`
	return key === undefined ?
			ctx._e(data, "discriminant", expected)
		:	failsKey(ctx, data, key, "discriminant", expected)
}

// applies a narrow predicate that may report issues on ctx itself, adding the
// default predicate issue only if it returned falsy without reporting one
export const applyPred = (
	ctx: InternalTraversal,
	predicate: (data: unknown, ctx: InternalTraversal) => unknown,
	data: unknown,
	code: ArkErrorCode,
	expected?: string,
	message?: string,
	text?: SiteContext["text"]
): boolean => {
	const errN = ctx.errN
	if (!predicate(data, ctx) && ctx.errN === errN)
		return !ctx._e(data, code, expected, message, text)
	return !ctx.failFast || ctx.errN === errN
}

// a union's issue where it's written its own text, expecting what its branches
// did unless that's what's written
export const ownIssue =
	(site: FailureSite): UnionIssueOf =>
	(path, data, errors) => {
		const issue = issueAt(path, site, data, undefined)
		// writes each error's message, as arktype's union does
		const listed = writeListed(errors)
		// its errors' paths written from its own, as arktype's union expects
		issue.expected ??=
			path.length ? writeFromPath(path, errors, writeListed) : listed
		// a message its errors share is its own, as arktype's union's is, unless
		// one is configured for it
		const shared = isCustomIssue(issue) ? undefined : sharedMessageOf(errors)
		if (shared !== undefined) {
			issue.message = shared
			// which names no label of its own
			if (labelsValues) delete (issue as { _n?: string })._n
		}
		issue.errors = errors
		return issue
	}

// adds a union's issue of what each branch reported first, each one that's a
// union of its own being what it lists
export const failsListed = (
	ctx: any,
	firsts: readonly ArkIssue[],
	data: unknown,
	issueOf: UnionIssueOf
): boolean | undefined => {
	const path = traversesUnions ? (ctx._p ?? ctx.path) : ctx._p
	// a shared object reports one issue to each branch reaching it, listed once;
	// a union listing none, like one of bases, is its own
	const errors = [
		...new Set(
			firsts.flatMap(first => (first.errors?.length ? first.errors : first))
		)
	]
	const issue = issueOf(path, data, errors)
	if (traversesUnions && !ctx._p) ctx.addError(issue)
	else ctx._.push(issue)
	return stopsAtFirst || ctx.failFast
}

// what a ctx's _e and failsUnion are while an Allows reading its ctx asks it:
// a failure stops there, adding no issue
export const stops = (): true => true

// whether a union fails, by the first issue of each branch; none where one that
// a write or a getter has made valid since passes
export const failsBranches = (
	ctx: any,
	branches: readonly CompactApply[],
	data: unknown,
	issueOf: UnionIssueOf
): boolean | undefined => {
	if (!ctx?._e) return true
	// a branch that fails adds no issue to a ctx that's only asked, so none
	// would be read as passing: each is asked as arktype's union asks it
	if (traversesUnions && ctx._e === stops) {
		return !branches.some(branch =>
			allowsInBranchBy(ctx, branch as never, data)
		)
	}
	const firsts: ArkIssue[] = []
	for (const branch of branches) {
		let first: ArkIssue | undefined
		if (traversesUnions && !ctx._p) {
			ctx.pushBr()
			branch(data, ctx)
			first = ctx.popBr().error
		} else {
			const issues = new (stopsAtFirst ? issuesClass() : firstIssuesClass())()
			issues._p = ctx._p.slice()
			branch(data, issues)
			first = issues._[0]
		}
		if (!first) return
		firsts.push(first)
	}
	return failsListed(ctx, firsts, data, issueOf)
}

// compact roots report into ArkErrors, loading no Traversal
export const applyErrors = (
	apply: CompactApply,
	data: unknown,
	config: unknown,
	onFail: ArkErrors.Handler | null,
	Ctx: new (data: unknown, config: unknown) => ArkErrors | InternalTraversal
): unknown => {
	const ctx = new Ctx(data, config)
	apply(data, ctx)
	const errors =
		definedIssues && ctx instanceof definedIssues ?
			ctx
		:	(ctx as InternalTraversal)._errors
	return (
		!errors?.count ? data
		: onFail ? onFail(errors)
		: errors
	)
}

export const applyNodeErrors = (
	node: { tApply: CompactApply },
	data: unknown,
	config: unknown,
	onFail: ArkErrors.Handler | null,
	Ctx: new (data: unknown, config: unknown) => ArkErrors | InternalTraversal
): unknown => applyErrors(node.tApply, data, config, onFail, Ctx)

// a root array's Apply from i, the first element `allows` rejected
const elementsFrom =
	(
		allows: (data: unknown) => boolean,
		apply: CompactApply,
		i: number,
		data: readonly unknown[]
	): CompactApply =>
	(_, ctx) =>
		elementIssues(allows, apply, i, data, ctx)

const elementIssues = (
	allows: (data: unknown) => boolean,
	apply: CompactApply,
	i: number,
	data: readonly unknown[],
	ctx: FailureContext
): boolean => {
	const path =
		(ctx as { _p?: PropertyKey[]; path?: PropertyKey[] })._p ??
		(ctx as { _p?: PropertyKey[]; path?: PropertyKey[] }).path!
	path.push(i)
	const firstOk = apply(data[i], ctx)
	path.pop()
	if (!firstOk) return false
	for (let len = data.length, j = i + 1; j < len; j++) {
		const v = data[j]
		if (!allows(v)) {
			path.push(j)
			const ok = apply(v, ctx)
			path.pop()
			if (!ok) return false
		}
	}
	return true
}

export const applyElements = (
	allows: (data: unknown) => boolean,
	apply: CompactApply,
	i: number,
	data: readonly unknown[],
	pipedFromCtx: Traversal | undefined,
	callOnFail: FailHandler | null | undefined,
	onFail: ArkErrors.Handler | null,
	Ctx: new (data: unknown, config: unknown) => ArkErrors | InternalTraversal
): unknown =>
	applyCallErrors(
		elementsFrom(allows, apply, i, data),
		data,
		pipedFromCtx,
		callOnFail,
		onFail,
		Ctx
	)

export const applyCallErrors = (
	apply: CompactApply,
	data: unknown,
	pipedFromCtx: Traversal | undefined,
	callOnFail: FailHandler | null | undefined,
	onFail: ArkErrors.Handler | null,
	Ctx: new (data: unknown, config: unknown) => ArkErrors | InternalTraversal
): unknown => {
	const ctx = new Ctx(data, runtimeConfig)
	apply(data, ctx)
	const errors =
		definedIssues && ctx instanceof definedIssues ?
			ctx
		:	(ctx as InternalTraversal)._errors
	if (!errors?.count) return data
	if (pipedFromCtx) return pipedFromCtx.piped(errors as never)
	if (callOnFail !== undefined) onFail = callOnFail as never
	return onFail ? onFail(errors) : errors
}

const stopKey: unique symbol = /* @__PURE__ */ Symbol.for("ark.s") as never

// An empty list for issues or a path. The Array constructor builds one with
// room for a few elements, where a first push onto [] grows its backing
// store, and its site, trained where errors are first built to hold anything,
// builds it so, where one built for numbers changes its kind at its first key
// or issue. Each is about 8ns, nearly half of finding Moltar's one issue
const emptyList = <t>(): t[] => new Array<t>()

// call 8+ times so V8 crosses lazy feedback allocation and transitions the
// AllocationSite to PACKED_ELEMENTS before any validator runs
const noPath = /* @__PURE__ */ (() => {
	for (let i = 8; i--;) emptyList<unknown>().push("")
	return emptyList<PropertyKey>()
})()

// Errors of a class no build wrote to find its issues once read, as an
// unbundled runtime's or another build's: a class beside it that does, its
// prototype the errors', built with what finds them as the class itself is
// where a build wrote it to
const unreadClassOf = (Ctx: IssuesClass): IssuesClass => {
	// whether errors of Ctx stop at their first issue, as FirstIssues do
	const probe = new Ctx() as ArkErrors & UnreadFields
	const stopsFirst = probe[stopKey] || probe.failFast ? 1 : 0
	// its own context, as errors a build writes to wait are: finding its
	// issues into errors of Ctx would build those and their arrays too
	class Unread {
		// named as the fields of errors written to wait are
		declare _a: CompactApply
		declare _d: unknown
		declare _f: ArkIssue[] | undefined
		declare _p: PropertyKey[] | null | undefined
		declare _1: WrittenIssue | undefined
		declare _j: number | undefined
		declare [stopKey]: number

		// the path starts null rather than undefined: a speed build builds
		// these where its validator fails (unreadFailOf), which V8 inlines
		// into the loop calling it, and storing nothing but undefined there
		// kept the undefined that loop compares data with in a register across
		// it, swapping registers each pass (parse moltar strict +3 instructions
		// a call). One null is enough, and the path's is read only with ?? or
		// for truth: _f or _1 null cost firstIssue, comparing each with both,
		// up to ~33 instructions of an invalid moltar's in a size build
		constructor(data: unknown, at: number | undefined, apply: CompactApply) {
			this._a = apply
			this._d = data
			this._f = undefined
			this._p = null
			this._1 = undefined
			this._j = at
			this[stopKey] = stopsFirst
		}

		// small enough that V8 inlines it where each failure adds its issue,
		// rather than calling it (~2ns of each issue an Apply adds)
		get _(): ArkIssue[] {
			return this._f ?? this._r()
		}

		// finds its issues, as when they're first read
		_r(): ArkIssue[] {
			const found = (this._f = emptyList<ArkIssue>())
			this._p = atPathFree(this._j) ? noPath : emptyList<PropertyKey>()
			this._a(this._d, this as never)
			// data a write or a getter has made valid since fails as a whole
			if (!found.length) this._e(this._d, "predicate", "valid", "is invalid")
			return found
		}

		// read by errors stopping where they're told to, of any class
		get failFast(): true | undefined {
			return this[stopKey] ? true : undefined
		}

		// as every class's _e (issues.ts's and issuesLean.ts's alike), its
		// path copied in a literal where it's short: slice is a call building
		// its copy apart from the issue, ~5ns of each issue an error walk adds
		// (issues moltar -5%, its strict -10%, first product -9%). Up to five
		// keys, as product's lines are three to five deep (an image's url is
		// [i, "images", j, "url"]): issues product -8%, errors product -9%,
		// where copying only one or two left them a slice each. The larger
		// body costs first product's one-key issue ~5%; a helper copying the
		// longer paths out of line didn't win it back and lost most of
		// product's gain. Written here, as only errors found once read are of
		// this class, so no bundle carries it
		_e(
			data: unknown,
			code: ArkErrorCode,
			expected?: string,
			message?: string,
			text?: SiteContext["text"]
		): boolean {
			const p = this._p!
			const n = p.length
			const issue: ArkIssue = {
				code,
				path:
					n === 1 ? [p[0]]
					: n === 2 ? [p[0], p[1]]
					: n === 3 ? [p[0], p[1], p[2]]
					: n === 4 ? [p[0], p[1], p[2], p[3]]
					: n === 5 ? [p[0], p[1], p[2], p[3], p[4]]
					: p.slice(),
				data,
				expected,
				message
			}
			this._f!.push(issue)
			text?.(issue)
			return stopsAtFirst === true || this[stopKey] !== 0
		}
	}
	// a Ctx, built without the fields its constructor sets
	setPrototypeOf(Unread.prototype, Ctx.prototype)
	// keeps the prototype's own constructor, still not enumerable
	Unread.prototype.constructor = Ctx
	// prime mutable nullable fields on Unread and ArkIssue maps once so later
	// writes never invalidate dependent TurboFan code mid-run
	const seed = new Unread(0, 0, () => true)
	// data and at, each a Smi or not: at is undefined where an Apply's errors
	// start at no element, but a Smi where they start at an array's or pass
	// no key (pathFree)
	seed._d = seed._j = undefined
	seed._f = emptyList()
	seed._p = emptyList()
	// firstIssue stops the errors it reads at their first issue, then writes
	// that issue's message: each a field first written there otherwise, which
	// deoptimizes every Apply and failure reading it at a program's first call
	// to firstIssue (first product 27 -> 31-35ns where an Apply re-tiers)
	seed[stopKey] = 1
	const issue: ArkIssue = {
		code: "domain",
		path: [],
		data: 0,
		expected: "",
		message: undefined
	}
	issue.data = issue.message = ""
	seed._1 = issue as never
	return Unread as never
}

let unreadArkErrors: IssuesClass | undefined

const unreadClasses = /* @__PURE__ */ new Map<IssuesClass, IssuesClass>()

// A class's, defined at its first failure, as defining it at load costs
// startup. ArkErrors' is held in a variable of its own: nearly every failing
// call asks for it, and looking it up in the Map was nearly half of what a
// call that leaves its errors unread costs (on schemabenchmarks.dev's invalid
// product, 255 instructions a call where this is 139)
export const unreadOf = (Ctx: IssuesClass): IssuesClass => {
	if (Ctx === issuesClass()) return (unreadArkErrors ??= unreadClassOf(Ctx))
	let unread = unreadClasses.get(Ctx)
	if (!unread) unreadClasses.set(Ctx, (unread = unreadClassOf(Ctx)))
	return unread
}

// at is where a failing array's elements start failing: what finds their
// issues reads it from the errors (as _j), so it's one function per validator
// rather than a closure over it built at every failing call (~10ns of one).
// Left undefined where it's not passed: a default costs every other failing
// call ~0.5ns. pathFree where apply pushes no key onto the path, so the
// errors needn't build one to find its issues.
// Ctx is left undefined by a validator reporting into the configured errors,
// whose unread class is read where unreadOf keeps it: calling issuesClass()
// for the default and again in unreadOf to compare was ~40 of the ~670
// instructions finding an invalid moltar's issue costs (issues moltar -5.5%,
// first product -4.6% in instructions)
export const unreadCallErrors = (
	apply: CompactApply,
	data: unknown,
	pipedFromCtx?: Traversal | undefined,
	callOnFail?: FailHandler | null | undefined,
	onFail?: ArkErrors.Handler | null,
	Ctx?: IssuesClass,
	at?: number
): unknown => {
	// keep bytecode > V8's 460B inline limit so TurboFan never burns a hot
	// validator's inlining budget on the cold error path
	if (apply === null) for (const [x, y, z] of apply as any) return [x, y, z]
	const errors = new (
		findsOnRead ? (Ctx ?? issuesClass())
		: Ctx === undefined ? (unreadArkErrors ?? unreadOf(issuesClass()))
		: unreadOf(Ctx))(data, at, apply)
	// an unread class's constructor sets at, where one a build wrote to find
	// its issues may not take it, as lean's
	if (findsOnRead && at !== undefined)
		(errors as ArkErrors & UnreadFields)._j = at
	if (pipedFromCtx) return pipedFromCtx.piped(errors as never)
	if (callOnFail !== undefined) onFail = callOnFail as never
	return onFail ? onFail(errors) : errors
}

/**
 * @internal unreadCallErrors' `at` for an Apply pushing no key onto the
 * path, as a speed build's writing each nested object's inside it doesn't:
 * then errors finding its issues share one empty path (noPath), where
 * building one for each is ~8% of finding an invalid moltar's
 */
export const pathFree = -1

// whether errors' at (their _j) is pathFree, the only at below 0: an index
// isn't, and at is undefined where it's neither. Compared with < rather than
// ===, which V8 compiles to a call where at is both a Smi and undefined, as
// it is once a program's errors are of more than one validator (~1.5ns of
// each failing call whose errors are read: invalid moltar's)
const atPathFree = (at: number | undefined): boolean => (at as number) < 0

/**
 * @internal what a speed build's validator calls where its data fails, at
 * where its errors' issues start (as unreadCallErrors')
 */
export type UnreadFail = (
	at: number | undefined,
	data: unknown,
	pipedFromCtx?: Traversal,
	callOnFail?: FailHandler | null
) => unknown

// as unreadCallErrors, which sets at where a build writes the errors' class,
// whose lean form doesn't take it
const withAt = (errors: ArkErrors, at: number | undefined): ArkErrors => {
	if (at !== undefined) (errors as ArkErrors & UnreadFields)._j = at
	return errors
}

// A speed build's validator's failure, made with the validator: it builds
// the validator's errors itself, as unreadCallErrors would, where that is a
// call from every failing call taking seven arguments and testing each
// before it builds them (~120 of the ~260 instructions a failing call left
// unread cost, and ~19% of issues moltar's). The validator passes what it
// was called with after its data by spreading it, so V8, inlining the
// validator where it's called with its data alone, passes this nothing and
// drops the branch for the rest. Testing their count in the validator
// instead left a call in that branch it never took, so with nothing
// recorded for it V8 deoptimizes there, which keeps it from peeling the
// loop around the validator (parse moltar +8%). What the build or the
// configured onFail decides is decided here, once: testing either in the
// failure V8 inlines cost each failing call ~2%. The validator passes at
// first: a root array's validator passes the element its elements fail
// from, any other the same at each call (pathFree where its apply pushes no
// key onto the path, else undefined), which V8 folds where it inlines it.
// One factory rather than one for each: a second export shifted esbuild's
// renaming of a bundle enough to cost a size build, which builds none of
// these, 2B gzip. Errors the configured onFail handles, or of a call
// passing a traversal or a handler (a null one handles nothing, there as
// here), take unreadCallErrors as before
export const unreadFailOf = (
	apply: CompactApply,
	onFail: ArkErrors.Handler | null
): UnreadFail => {
	const callErrors: UnreadFail = (at, data, pipedFromCtx, callOnFail) =>
		unreadCallErrors(
			apply,
			data,
			pipedFromCtx,
			callOnFail,
			onFail,
			undefined,
			at
		)
	if (onFail) return callErrors
	const Unread = findsOnRead ? issuesClass() : unreadOf(issuesClass())
	return findsOnRead ?
			(at, data, pipedFromCtx, callOnFail) =>
				!pipedFromCtx && !callOnFail ?
					withAt(new Unread(data, at, apply), at)
				:	callErrors(at, data, pipedFromCtx, callOnFail)
		:	(at, data, pipedFromCtx, callOnFail) =>
				!pipedFromCtx && !callOnFail ?
					new Unread(data, at, apply)
				:	callErrors(at, data, pipedFromCtx, callOnFail)
}

type FastCollect = (
	data: unknown,
	list: ArkIssue[] | null | undefined,
	startIdx: number,
	key?: string,
	owner?: Record<string, unknown>
) => WrittenIssue | ArkIssue[] | undefined

type FastSummarize = (
	data: unknown,
	stop: number,
	startIdx: number,
	key?: string
) => string

type FastUndeclaredPrefix = string | readonly string[] | undefined

type FastWalkers = {
	c: FastCollect
	z: FastSummarize
	p: readonly FastUndeclaredPrefix[] | undefined
}

type FastUnreadClass = new (
	data: unknown,
	walkers: FastWalkers,
	startIdx: number,
	key?: string,
	owner?: Record<string, unknown>,
	one?: WrittenIssue
) => ArkErrors

let fastKey: string | undefined
let fastOwner: Record<string, unknown> | undefined

export const setFastUndeclared = (
	k: string,
	owner?: Record<string, unknown>
): void => {
	fastKey = k
	fastOwner = owner
}

const isFastIdent = (k: string): boolean => {
	const len = k.length
	if (!len) return false
	let c = k.charCodeAt(0)
	if (!((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 36))
		return false
	for (let i = 1; i < len; i++) {
		c = k.charCodeAt(i)
		if (!(
			(c >= 97 && c <= 122) ||
			(c >= 65 && c <= 90) ||
			(c >= 48 && c <= 57) ||
			c === 95 ||
			c === 36
		))
			return false
	}
	return true
}

// 2-entry cache for dynamic undeclared key formatting (object keys are internalized)
let uK0 = ""
let uH0 = ""
let uD0 = ""
let uHR0 = ""
let uDR0 = ""
let uNR0 = ""
let uK1 = ""
let uH1 = ""
let uD1 = ""
let uHR1 = ""
let uDR1 = ""
let uNR1 = ""

const cacheUKey = (k: string): void => {
	uK1 = uK0
	uH1 = uH0
	uD1 = uD0
	uHR1 = uHR0
	uDR1 = uDR0
	uNR1 = uNR0
	uK0 = k
	if (isFastIdent(k)) {
		uH0 = k
		uD0 = "." + k
	} else uH0 = uD0 = `[${JSON.stringify(k)}]`
	uHR0 = uH0 + " must be removed"
	uDR0 = uD0 + " must be removed"
	uNR0 = "\n" + uHR0
}

export const uHead = (k: string): string => {
	if (k === uK0) return uH0
	if (k === uK1) return uH1
	cacheUKey(k)
	return uH0
}

export const uDot = (k: string): string => {
	if (k === uK0) return uD0
	if (k === uK1) return uD1
	cacheUKey(k)
	return uD0
}

export const uHeadRem = (k: string): string => {
	if (k === uK0) return uHR0
	if (k === uK1) return uHR1
	cacheUKey(k)
	return uHR0
}

export const uDotRem = (k: string): string => {
	if (k === uK0) return uDR0
	if (k === uK1) return uDR1
	cacheUKey(k)
	return uDR0
}

export const uNlRem = (k: string): string => {
	if (k === uK0) return uNR0
	if (k === uK1) return uNR1
	cacheUKey(k)
	return uNR0
}

const fastIdxSegs: readonly string[] = /* @__PURE__ */ Array.from(
	{ length: 64 },
	(_, i) => `[${i}]`
)

export const iSeg = (i: number): string =>
	i >= 0 && i < 64 ? fastIdxSegs[i] : `[${i}]`

const invalidFallback = (data: unknown): WrittenIssue => ({
	code: "predicate",
	path: [],
	data,
	expected: "valid",
	message: "is invalid"
})

const undeclaredPathSlow = (p: FastUndeclaredPrefix, k: string): string[] =>
	p ? (p as readonly string[]).concat(k) : [k]

const undeclaredIssueOf = (
	o: Record<string, unknown>,
	k: string,
	prefixes: readonly FastUndeclaredPrefix[],
	idx: number
): WrittenIssue => {
	const p = prefixes[idx < 0 ? -idx : idx]
	return {
		code: "undeclared",
		path: typeof p === "string" ? [p, k] : undeclaredPathSlow(p, k),
		data: o[k],
		expected: "removed",
		message: "must be removed"
	}
}

const fastUnreadClassOf = (Ctx: IssuesClass): FastUnreadClass => {
	const stop = stopsAtFirst || Ctx === firstIssuesClass() ? 1 : 0
	let superSummary: (() => string) | undefined
	for (
		let proto: object | null = Ctx.prototype;
		proto && !superSummary;
		proto = prototypeOf(proto)
	) {
		superSummary = Reflect.getOwnPropertyDescriptor(proto, "summary")?.get as
			| (() => string)
			| undefined
	}
	class FastUnread {
		declare _d: unknown
		declare _w: FastWalkers
		declare _i: number
		declare _k: string | undefined
		declare _o: Record<string, unknown> | undefined
		declare _f: ArkIssue[] | undefined
		declare _1: WrittenIssue | undefined
		declare _s: string | undefined

		constructor(
			data: unknown,
			walkers: FastWalkers,
			startIdx: number,
			key?: string,
			owner?: Record<string, unknown>,
			one?: WrittenIssue
		) {
			this._d = data
			this._w = walkers
			this._i = startIdx
			this._k = key
			this._o = owner
			this._f = undefined
			this._1 = one
			this._s = undefined
		}

		get _(): ArkIssue[] {
			if (!this._f) {
				if (stop || this._i < 0) {
					const one =
						this._1 ??
						(this._o !== undefined ?
							undeclaredIssueOf(this._o, this._k!, this._w.p!, this._i)
						:	(this._w.c(this._d, undefined, this._i, this._k) as
								| WrittenIssue
								| undefined))
					this._f = [one ?? invalidFallback(this._d)]
				} else if (this._o !== undefined) {
					this._f = this._w.c(
						this._d,
						null,
						this._i,
						this._k,
						this._o
					) as ArkIssue[]
				} else {
					const list = emptyList<ArkIssue>()
					this._w.c(this._d, list, this._i, this._k, this._o)
					if (!list.length) list.push(invalidFallback(this._d))
					this._f = list
				}
			}
			return this._f
		}

		get count(): number {
			return this._.length
		}

		get summary(): string {
			if (this._s !== undefined) return this._s
			if (this._f && superSummary) return (this._s = superSummary.call(this))
			const s = this._w.z(this._d, stop, this._i, this._k)
			return (this._s = s || "is invalid")
		}

		get failFast(): true | undefined {
			return stop ? true : undefined
		}
	}
	setPrototypeOf(FastUnread.prototype, Ctx.prototype)
	FastUnread.prototype.constructor = Ctx
	// prime mutable fields and feedback vectors so later mode writes never deopt
	emptyList<unknown>().push("")
	const noopWalkers: FastWalkers = {
		c: () => undefined,
		z: () => "",
		p: undefined
	}
	const seedObj: Record<string, unknown> = {}
	for (let i = 0; i < 16; i++) {
		const seed = new FastUnread(
			0,
			noopWalkers,
			0,
			undefined,
			undefined,
			undefined
		)
		seed._k = ""
		seed._o = seedObj
		seed._f = emptyList<ArkIssue>()
		seed._1 = invalidFallback(0)
		seed._s = ""
	}
	return FastUnread as never
}

let fastUnreadArkErrors: FastUnreadClass | undefined
let fastUnreadFirstIssues: FastUnreadClass | undefined
const fastUnreadClasses = /* @__PURE__ */ new Map<
	IssuesClass,
	FastUnreadClass
>()

const fastUnreadOf = (Ctx: IssuesClass): FastUnreadClass => {
	if (Ctx === issuesClass())
		return (fastUnreadArkErrors ??= fastUnreadClassOf(Ctx))
	if (Ctx === firstIssuesClass())
		return (fastUnreadFirstIssues ??= fastUnreadClassOf(Ctx))
	let cls = fastUnreadClasses.get(Ctx)
	if (!cls) fastUnreadClasses.set(Ctx, (cls = fastUnreadClassOf(Ctx)))
	return cls
}

export const unreadFastErrors = (
	collect: FastCollect,
	summarize: FastSummarize,
	data: unknown,
	onFail: ArkErrors.Handler | null,
	Ctx: IssuesClass = issuesClass()
): unknown => {
	const Cls =
		Ctx === issuesClass() && fastUnreadArkErrors ?
			fastUnreadArkErrors
		:	fastUnreadOf(Ctx)
	const errors = new Cls(data, { c: collect, z: summarize, p: undefined }, 0)
	return onFail ? onFail(errors) : errors
}

const FastArkErrors: FastUnreadClass = /* @__PURE__ */ (() =>
	fastUnreadOf(issuesClass()))()

const FastFirstIssues: FastUnreadClass = /* @__PURE__ */ (() =>
	fastUnreadOf(firstIssuesClass()))()

const finishFastCall = (
	errors: ArkErrors,
	pipedFromCtx: Traversal | undefined,
	callOnFail: FailHandler | null | undefined,
	onFail: ArkErrors.Handler | null | undefined
): unknown => {
	if (pipedFromCtx) return pipedFromCtx.piped(errors as never)
	if (callOnFail !== undefined) onFail = callOnFail as never
	return onFail ? onFail(errors) : errors
}

export const unreadFastCall = (
	walkers: FastWalkers,
	data: unknown,
	startIdx: number,
	pipedFromCtx?: Traversal | undefined,
	callOnFail?: FailHandler | null | undefined,
	onFail?: ArkErrors.Handler | null
): unknown => {
	const errors = new FastArkErrors(
		data,
		walkers,
		startIdx,
		undefined,
		undefined,
		undefined
	)
	return pipedFromCtx || callOnFail || onFail ?
			finishFastCall(errors, pipedFromCtx, callOnFail, onFail)
		:	errors
}

export const unreadFastUndeclared = (
	walkers: FastWalkers,
	data: unknown,
	startIdx: number,
	pipedFromCtx?: Traversal | undefined,
	callOnFail?: FailHandler | null | undefined,
	onFail?: ArkErrors.Handler | null
): unknown => {
	const errors = new FastArkErrors(
		data,
		walkers,
		startIdx,
		fastKey,
		fastOwner,
		undefined
	)
	fastKey = fastOwner = undefined
	return pipedFromCtx || callOnFail || onFail ?
			finishFastCall(errors, pipedFromCtx, callOnFail, onFail)
		:	errors
}

export const unreadFastFirst = (
	walkers: FastWalkers,
	data: unknown,
	startIdx: number,
	pipedFromCtx?: Traversal | undefined,
	callOnFail?: FailHandler | null | undefined,
	onFail?: ArkErrors.Handler | null
): unknown => {
	const errors = new FastFirstIssues(
		data,
		walkers,
		startIdx,
		undefined,
		undefined,
		undefined
	)
	return pipedFromCtx || callOnFail || onFail ?
			finishFastCall(errors, pipedFromCtx, callOnFail, onFail)
		:	errors
}

export const finishFast = (
	errors: ArkErrors,
	pipedFromCtx: Traversal | undefined,
	callOnFail: FailHandler | null | undefined,
	onFail?: ArkErrors.Handler | null
): unknown =>
	pipedFromCtx || callOnFail || onFail ?
		finishFastCall(errors, pipedFromCtx, callOnFail, onFail)
	:	errors

export const unreadFastFirstAt = (
	walkers: FastWalkers,
	data: unknown,
	startIdx: number
): ArkErrors =>
	new FastFirstIssues(data, walkers, startIdx, undefined, undefined, undefined)

export const unreadFastFirstUndeclaredAt = (
	walkers: FastWalkers,
	data: unknown,
	startIdx: number,
	path: string[],
	key: string,
	owner: Record<string, unknown>
): ArkErrors =>
	new FastFirstIssues(data, walkers, startIdx, key, owner, {
		code: "undeclared",
		path,
		data: owner[key],
		expected: "removed",
		message: "must be removed"
	})

export const unreadFastFirstUndeclared = (
	walkers: FastWalkers,
	data: unknown,
	startIdx: number,
	pipedFromCtx?: Traversal | undefined,
	callOnFail?: FailHandler | null | undefined,
	onFail?: ArkErrors.Handler | null
): unknown => {
	const k = fastKey
	const o = fastOwner
	fastKey = fastOwner = undefined
	let one: WrittenIssue | undefined
	if (o !== undefined) {
		const p = walkers.p![startIdx < 0 ? -startIdx : startIdx]
		one = {
			code: "undeclared",
			path: typeof p === "string" ? [p, k!] : undeclaredPathSlow(p, k!),
			data: o[k!],
			expected: "removed",
			message: "must be removed"
		}
	}
	const errors = new FastFirstIssues(data, walkers, startIdx, k, o, one)
	return pipedFromCtx || callOnFail || onFail ?
			finishFastCall(errors, pipedFromCtx, callOnFail, onFail)
		:	errors
}

export const unreadFastCallErrors = (
	walkers: FastWalkers,
	data: unknown,
	startIdx: number,
	pipedFromCtx?: Traversal | undefined,
	callOnFail?: FailHandler | null | undefined,
	onFail?: ArkErrors.Handler | null,
	Ctx?: IssuesClass
): unknown => {
	const errors =
		Ctx === undefined || Ctx === issuesClass() ?
			new FastArkErrors(data, walkers, startIdx, fastKey, fastOwner, undefined)
		:	new (fastUnreadOf(Ctx))(
				data,
				walkers,
				startIdx,
				fastKey,
				fastOwner,
				undefined
			)
	fastKey = fastOwner = undefined
	return pipedFromCtx || callOnFail || onFail ?
			finishFastCall(errors, pipedFromCtx, callOnFail, onFail)
		:	errors
}

export const emptyMeta: ArkEnv.meta = /* @__PURE__ */ freeze({})

interface UnreadFields {
	_a?: CompactApply
	_d: unknown
	_j?: number
	_w?: FastWalkers
	_i?: number
	_k?: string | undefined
	_o?: Record<string, unknown> | undefined
	_f?: ArkIssue[] | undefined
	_p?: PropertyKey[] | null
	failFast?: true | undefined
	[stopKey]?: number
	// the first issue, found alone
	_1?: WrittenIssue
}

type WrittenIssue = ArkErrors["issues"][number]

// the message firstIssue last wrote, by what its issue expected and its code:
// the same site fails again, so it's read rather than concatenated again
let firstExpected: string | undefined
let firstCode = ""
let firstMessage = ""

const firstIssueUnread = (errors: ArkErrors): WrittenIssue => {
	const unread = errors as ArkErrors & UnreadFields
	const unreadFast = unread as { failFast?: true | undefined }
	// compared with undefined rather than tested for truth, which on a field
	// V8 hasn't typed tests each falsy value in turn
	if (unread._1 !== undefined) return unread._1
	if (unread._a === undefined || unread._f !== undefined)
		return errors.issues[0]
	// the errors find their first issue themselves, then forget it, so their
	// issues are found whole if read, and what finds them sees one class
	const stopsBefore = unread[stopKey]
	unread._f = emptyList<ArkIssue>()
	unread._p = atPathFree(unread._j) ? noPath : emptyList<PropertyKey>()
	if (stopsBefore !== undefined) unread[stopKey] = 1
	else unreadFast.failFast = true
	unread._a(unread._d, unread as never)
	const issue: ArkIssue = unread._f[0] ?? {
		code: "predicate",
		path: [],
		data: unread._d,
		expected: "valid",
		message: "is invalid"
	}
	unread._f = undefined
	if (stopsBefore !== undefined) unread[stopKey] = stopsBefore
	else unreadFast.failFast = undefined
	if (issue.message === undefined) {
		if (issue.expected !== firstExpected || issue.code !== firstCode) {
			firstExpected = issue.expected
			firstCode = issue.code
			firstMessage = messageOf(issue)
		}
		issue.message = firstMessage
	}
	return (unread._1 = issue as WrittenIssue)
}

const firstIssueMiss = (errors: ArkErrors): WrittenIssue => {
	const u = errors as ArkErrors & UnreadFields
	if (!u._w) return firstIssueUnread(errors)
	if (u._f) return u._f[0] as WrittenIssue
	if (u._o !== undefined)
		return (u._1 = undeclaredIssueOf(u._o, u._k!, u._w.p!, u._i!))
	return (u._1 =
		(u._w.c(u._d, undefined, u._i!, u._k) as WrittenIssue | undefined) ??
		invalidFallback(u._d))
}

/**
 * The first of `errors.issues`. Errors finding their issues once read find
 * only it, walking their data until it fails.
 */
export const firstIssue = (errors: ArkErrors): WrittenIssue =>
	(errors as ArkErrors & UnreadFields)._1 ?? firstIssueMiss(errors)

// errors "none"'s failure, its one issue built once read
export const InvalidErrors: new (data: unknown) => ArkErrors =
	/* @__PURE__ */ (() => {
		class Invalid {
			declare _d: unknown
			declare _f?: ArkIssue[]

			constructor(data: unknown) {
				this._d = data
			}

			get _(): ArkIssue[] {
				return (this._f ??= [
					{
						code: "predicate",
						path: [],
						data: this._d,
						expected: "valid",
						message: "is invalid"
					}
				])
			}
		}
		const base = issuesClass()
		setPrototypeOf(Invalid.prototype, base.prototype)
		// keeps the prototype's own constructor, still not enumerable
		Invalid.prototype.constructor = base
		return Invalid as never
	})()

// a root array's Apply from the first element `allows` rejected, which it
// reads from the errors it finds issues into (as _j): one per Apply, rather
// than a closure over that element and its array built at each failing call,
// which left what finds its issues calling a new function each time
// (issues items -10%, errors items -8%)
const elementsAt =
	(allows: (data: unknown) => boolean, apply: CompactApply): CompactApply =>
	(data, ctx) =>
		elementIssues(
			allows,
			apply,
			(ctx as FailureContext & UnreadFields)._j!,
			data as readonly unknown[],
			ctx
		)

type ElementsApply = [
	allows: (data: unknown) => boolean,
	elements: CompactApply
]

const elementsApplies = /* @__PURE__ */ new WeakMap<
	CompactApply,
	ElementsApply
>()

// the Apply the last failing call passed, and what it found for it
let lastElements: [apply: CompactApply, ...ElementsApply] | undefined

export const unreadElements = (
	allows: (data: unknown) => boolean,
	apply: CompactApply,
	i: number,
	data: readonly unknown[],
	pipedFromCtx?: Traversal | undefined,
	callOnFail?: FailHandler | null | undefined,
	onFail?: ArkErrors.Handler | null,
	Ctx?: IssuesClass
): unknown => {
	let last = lastElements
	if (last?.[0] !== apply || last[1] !== allows) {
		let found = elementsApplies.get(apply)
		if (found?.[0] !== allows)
			elementsApplies.set(apply, (found = [allows, elementsAt(allows, apply)]))
		lastElements = last = [apply, ...found]
	}
	return unreadCallErrors(
		last[2],
		data,
		pipedFromCtx,
		callOnFail,
		onFail,
		Ctx,
		i
	)
}

export type HoleKind = "function" | "class" | "symbol"

// an arity (0, 1 or 2+) or a description
type HoleFact = string | number

export const factOfHole = (
	hole: unknown,
	kind: HoleKind = "function",
	classes: Record<string, unknown> = {}
): HoleFact => {
	if (kind === "symbol" || typeof hole !== "function" || isValidator(hole))
		return describeValue(hole)
	if (kind === "function") return Math.min(hole.length, 2)
	const builtinName = getBuiltinNameOfConstructor(hole)
	if (builtinName) return `the builtin ${builtinName}`
	const { prototype } = hole
	if (!hasDomain(prototype, "object")) return "a function without a prototype"
	// compared with the builtins and other classes the definition holds
	const ancestors: string[] = []
	for (
		let ancestor = prototypeOf(prototype);
		ancestor;
		ancestor = prototypeOf(ancestor)
	) {
		const { constructor } = ancestor
		const ancestorName =
			typeof constructor === "function" &&
			constructor.prototype === ancestor &&
			getBuiltinNameOfConstructor(constructor)
		if (ancestorName) ancestors.push(ancestorName)
		for (const label in classes) {
			if ((classes[label] as Function).prototype === ancestor)
				ancestors.push(label)
		}
	}
	return ancestors.length ?
			`a class extending ${ancestors.join(", ")}`
		:	"a class"
}

export const describeShape = (value: unknown): string => {
	if (!hasDomain(value, "object")) return describeValue(value)
	if (value instanceof Date) return `a Date at ${dateGetTime.call(value)}`
	if (value instanceof RegExp) return `the RegExp ${value}`
	if (Array.isArray(value)) return `an array of length ${value.length}`
	const prototype = prototypeOf(value)
	if (prototype !== Object.prototype && prototype !== null)
		return describeValue(value)
	const kind = prototype ? "object" : "null-prototype object"
	const keys = Reflect.ownKeys(value)
	return keys.length ?
			`${prototype ? "an" : "a"} ${kind} with keys ${keys.map(String).join(", ")}`
		:	`an empty ${kind}`
}

/**
 * What a plain object or array of primitives holds, as 53 bits: what kind it
 * is, then each own key and its value as Object.is tells it from another. A
 * build writes it for what a site read whole, like an enum's values, in place
 * of each key and value, which would name them all again
 */
export const digestOf = (value: object): string => {
	let low = 0xdeadbeef
	let high = 0x41c6ce57
	// a part's end is mixed in too, so no two splits of one text agree
	const add = (part: string) => {
		for (let i = 0; i <= part.length; i++) {
			const code = i < part.length ? part.charCodeAt(i) : 0x10ffff
			low = Math.imul(low ^ code, 2654435761)
			high = Math.imul(high ^ code, 1597334677)
		}
	}
	const prototype = prototypeOf(value)
	add(
		Array.isArray(value) ? "array"
		: prototype === Object.prototype ? "object"
		: prototype === null ? "null"
		: "instance"
	)
	for (const k of Reflect.ownKeys(value)) {
		if (k === "length" && Array.isArray(value)) continue
		const v: unknown = Reflect.get(value, k)
		add(String(k))
		add(typeof v)
		add(Object.is(v, -0) ? "-0" : String(v))
	}
	low =
		Math.imul(low ^ (low >>> 16), 2246822507) ^
		Math.imul(high ^ (high >>> 13), 3266489909)
	high =
		Math.imul(high ^ (high >>> 16), 2246822507) ^
		Math.imul(low ^ (low >>> 13), 3266489909)
	return (4294967296 * (2097151 & high) + (low >>> 0)).toString(36)
}

export const writeDigestMismatchMessage = <label extends string>(
	label: label
): `${label} holds other keys or values than it was precompiled with` =>
	`${label} holds other keys or values than it was precompiled with`

// what a check says of a value a build written for size doesn't name
const unnamed = "A value a validator reads"

export const checkDigest = (
	value: unknown,
	expected: string,
	label: string = unnamed
): void => {
	if (!hasDomain(value, "object") || digestOf(value) !== expected)
		throwError(writeDigestMismatchMessage(label))
}

export const checkFacts = (
	actual: HoleFact,
	expected: HoleFact,
	label: string = unnamed
): void => {
	if (actual !== expected) {
		throwError(
			writeCreationMismatchMessage(
				label,
				describeFact(actual),
				describeFact(expected)
			)
		)
	}
}

// a function's fact alone, its arity, so a program whose holes are functions
// ships nothing of what tells a class or a symbol from the one a build read
export const checkArity = (
	value: unknown,
	expected: number,
	label?: string
): void =>
	checkFacts(
		typeof value !== "function" || isValidator(value) ?
			describeValue(value)
		:	Math.min(value.length, 2),
		expected,
		label
	)

const describeFact = (fact: HoleFact): string =>
	typeof fact === "string" ? fact : (
		`a function of ${
			fact === 0 ? "no parameters"
			: fact === 1 ? "1 parameter"
			: "2 or more parameters"
		}`
	)

export const checkIdentity = (
	value: unknown,
	expected: unknown,
	label: string = unnamed,
	expectedLabel = "another it reads"
): void => {
	if (value !== expected)
		throwError(writeIdentityMismatchMessage(label, expectedLabel))
}

type DefaultKey = [id: string, holes: readonly unknown[]]

const checkedDefaultOf = ([id, holes]: DefaultKey): InternTable => {
	let table = checkedDefaults.next(id)
	for (const hole of holes) table = table.next(hole)
	return table
}

// checked once per key, thrown in en as a ParseError
export const checkDefault = (
	validator: Validator,
	value: unknown,
	key: PropertyKey | null,
	defaultKey: DefaultKey
): void => {
	const checked = checkedDefaultOf(defaultKey)
	if (checked.value) return
	const out = validator.traverse(value)
	if (definedIssues && out instanceof definedIssues) {
		if (key === null) throwParseError(`Default ${out.summary}`)
		const atPath = new (issuesClass())()
		mergeIssues(atPath, out, [key])
		throwParseError(`Default for ${atPath.summary}`)
	}
	checked.value = true
}

export const checkInput = (
	value: unknown,
	expected: unknown,
	label: string = unnamed
): void => {
	if (!is(value, expected)) {
		throwError(
			writeCreationMismatchMessage(
				label,
				describeValue(value),
				describeValue(expected)
			)
		)
	}
}

// a module's progress is `undefined` before its body runs
export const checkProgress = (
	progress: number | undefined,
	at: number,
	name: string
): void => {
	if (progress === undefined || progress < at)
		throw new ReferenceError(`Cannot access '${name}' before initialization`)
}

export const checkFunction = (
	value: unknown,
	label: string = unnamed
): void => {
	if (typeof value !== "function") {
		throwError(
			writeCreationMismatchMessage(label, describeValue(value), "a function")
		)
	}
}

// a value holding a cell a validator reads, set only once its site has run
export const checkHeld = (
	value: unknown,
	label: string = unnamed,
	kind: "Type" | "Module" | "Scope" | "Generic" = "Type"
): void => {
	if (value === undefined) {
		throwError(
			writeCreationMismatchMessage(
				label,
				describeValue(value),
				`the ${kind} it was at build`
			)
		)
	}
}

// kept off the value so a program can't read it
const holesByValue = new WeakMap<
	object,
	[id: string | undefined, holes: readonly unknown[]]
>()

export const holdHoles = <value extends object>(
	value: value,
	id?: string,
	holes: readonly unknown[] = []
): value => {
	holesByValue.set(value, [id, freeze(holes)])
	return value
}

export const holesOf = (
	holder: unknown,
	id: string,
	label: string = unnamed,
	kind: "Type" | "Module" | "Scope" | "Generic" = "Type"
): readonly unknown[] => {
	const created = holesByValue.get(holder as object)
	if (created?.[0] !== id) {
		return throwError(
			writeCreationMismatchMessage(
				label,
				created ? `another ${kind}` : describeValue(holder),
				`the ${kind} it was at build`
			)
		)
	}
	return created[1]
}

// a factory's check of a value it receives
export const receiverOf =
	(
		id: string,
		label?: string,
		kind?: "Module" | "Scope" | "Generic"
	): ((holder: unknown) => readonly unknown[]) =>
	holder =>
		holesOf(holder, id, label, kind)

// held weakly so a call's functions don't outlive it
class InternTable {
	value: unknown = undefined
	private readonly tablesByObject = new WeakMap<object, InternTable>()
	// a symbol is a WeakMap key only in engines since ES2023
	private readonly tablesByValue = new Map<unknown, InternTable>()

	next(hole: unknown): InternTable {
		const tables =
			hasDomain(hole, "object") ? this.tablesByObject : this.tablesByValue
		let next = tables.get(hole as never)
		if (!next) tables.set(hole as never, (next = new InternTable()))
		return next
	}
}

export const internTable = (): InternTable => new InternTable()

const tablesByKey = /* @__PURE__ */ new Map<string, InternTable>()

// a key's table, so modules written apart can intern alike
export const internedTable = (key: string): InternTable => {
	let table = tablesByKey.get(key)
	if (!table) tablesByKey.set(key, (table = new InternTable()))
	return table
}

const checkedDefaults = /* @__PURE__ */ new InternTable()

// returns what it created before for the same holes
export const intern = <value>(
	table: InternTable,
	holes: readonly unknown[],
	create: () => value,
	// defaults a Type created first may not have checked
	defaults: readonly DefaultKey[] = []
): value => {
	for (const hole of holes) table = table.next(hole)
	if (
		table.value !== undefined &&
		defaults.some(key => !checkedDefaultOf(key).value)
	)
		create()
	return (table.value ??= create()) as value
}

const tablesByHolder = /* @__PURE__ */ new InternTable()

// as intern, in the table of an object a module declares for it
export const internIn = <value>(
	holder: object,
	holes: readonly unknown[],
	create: () => value,
	defaults?: readonly DefaultKey[]
): value => intern(tablesByHolder.next(holder), holes, create, defaults)

// what a key names, created by whichever module reaches it first
export const interned = <value, args extends unknown[]>(
	key: string,
	create: (...args: args) => value,
	...args: args
): value => intern(internedTable(key), [], () => create(...args))

const helpersKey = /* @__PURE__ */ Symbol.for("arktype.helpers")

// a mock, or a module a test runner replaced, fails
export const checkHelper = (
	helper: unknown,
	file: string,
	name: string,
	label: string
): void => {
	const registered = (
		Reflect.get(globalThis, helpersKey) as
			| Record<string, Record<string, unknown>>
			| undefined
	)?.[file]
	if (!registered || !(name in registered) || registered[name] !== helper) {
		throwError(
			writeCreationMismatchMessage(
				label,
				describeValue(helper),
				`the function ${file} exports as \`${name}\``
			)
		)
	}
}

const isValidator = (value: unknown): value is Validator =>
	isPrototypeOf.call(validatorMethods, value as object) ||
	isPrototypeOf.call(validatorPrototype, value as object)

// described by kind, so a bundle ships no printer
const describeValue = (value: unknown) =>
	isValidator(value) ?
		Reflect.getOwnPropertyDescriptor(value, "expression") ?
			String(value)
		:	"a Type"
	: typeof value === "string" ? JSON.stringify(value)
	: typeof value === "function" ? "a function"
	: value !== null && typeof value === "object" ? "an object"
	: String(value)

export const writeCreationMismatchMessage = <
	label extends string,
	actual extends string,
	expected extends string
>(
	label: label,
	actual: actual,
	expected: expected
): writeCreationMismatchMessage<label, actual, expected> =>
	`${label} is ${actual}, but was precompiled as ${expected}`

export type writeCreationMismatchMessage<
	label extends string,
	actual extends string,
	expected extends string
> = `${label} is ${actual}, but was precompiled as ${expected}`

export const writeIdentityMismatchMessage = <
	label extends string,
	expectedLabel extends string
>(
	label: label,
	expectedLabel: expectedLabel
): writeIdentityMismatchMessage<label, expectedLabel> =>
	`${label} is not ${expectedLabel}, which it was at build`

export type writeIdentityMismatchMessage<
	label extends string,
	expectedLabel extends string
> = `${label} is not ${expectedLabel}, which it was at build`

export const bakedJsonSchemaOptionsMessage =
	'A standalone validator\'s JSON Schema takes only a target it was built with, and a fallback only where it was built to apply one; set members["toJsonSchema"] true, or build with runtime: "arktype"'

export type bakedJsonSchemaOptionsMessage = typeof bakedJsonSchemaOptionsMessage

export const writeUnbakedMessage = <reason extends string>(
	reason: reason
): writeUnbakedMessage<reason> =>
	`${reason}. Build with runtime: "arktype" to write it where it's read.`

export type writeUnbakedMessage<reason extends string> =
	`${reason}. Build with runtime: "arktype" to write it where it's read.`

// json is shared between nodes, so frozen deeply
export const deepFreeze = <t>(value: t): t => {
	// what it holds more than once is frozen where it's made
	if (value && typeof value === "object" && !Object.isFrozen(value))
		for (const k in freeze(value)) deepFreeze(value[k])
	return value
}

// declared last, so a build labeling nothing drops it without splitting the
// declarations around it in two, which costs it bytes

// a site whose default message names its value by a label, which its issue
// notes, as a summary leaves out the key the label names
export const labelSiteOf = (
	code: ArkErrorCode,
	description: string | undefined,
	message: string,
	label: string
): SiteContext => ({
	code,
	description,
	x: message,
	text: issue => labeledIssue(issue, label)
})
