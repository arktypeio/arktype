import {
	arkKind,
	defineLazily,
	flatMorph,
	hashOf,
	hasOwn,
	isInstanceOf,
	isPlainObjectOrArray,
	isThunk,
	ParseError,
	printable,
	throwInternalError,
	throwParseError,
	WeakCache,
	type Dict,
	type Fn,
	type Hkt,
	type JsonStructure,
	type anyOrNever,
	type array,
	type conform,
	type intersectUnion,
	type noSuggest,
	type satisfy,
	type show
} from "@ark/util"
import {
	assertNoProblemConfig,
	mergeConfigs,
	recordFirstType,
	removedCloneMessage,
	resolveGlobalConfig,
	type ArkSchemaConfig,
	type ResolvedConfig
} from "./config.ts"
import {
	GenericRoot,
	LazyGenericBody,
	LazyGenericRoot,
	type GenericRootParser
} from "./generic.ts"
import { bootstrap } from "./intrinsic.ts"
import type { NodeInput, nodeOfKind, reducibleKindOf } from "./kinds.ts"
import {
	RootModule,
	bindModule,
	type InternalModule,
	type PreparsedNodeResolution,
	type SchemaModule,
	type instantiateRoot
} from "./module.ts"
import {
	referencesThroughAliases,
	resolveReachedAliases,
	rootApplyRuntimeOf,
	type BaseNode
} from "./node.ts"
import {
	nodesById,
	parseNode,
	registerNodeId,
	resolveDescription,
	withId,
	type AttachedParseContext,
	type BaseParseContext,
	type BaseParseContextInput,
	type BaseParseOptions,
	type NodeId
} from "./parse.ts"
import { parseSchema, type RootSchema } from "./parseSchema.ts"
import {
	isResolvable,
	resolveShallowAliases,
	writeUnresolvableMessage,
	type Alias
} from "./roots/alias.ts"
import { BaseRoot } from "./roots/root.ts"
import type { Union } from "./roots/union.ts"
import type { Unit } from "./roots/unit.ts"
import { canJit, tryJit } from "./shared/compile.ts"
import { nodeKinds, type NodeKind } from "./shared/implement.ts"
import type { Locale } from "./shared/locale.ts"
import { $ark, ambientResolver } from "./shared/registry.ts"
import { missingSetEngineMessage } from "./shared/sets.ts"
import type { Traversal } from "./shared/traversal.ts"
import {
	assertUnchecked,
	composing,
	defining,
	hasArkKind,
	inProgress,
	isNode,
	ownUnchecked,
	printSelfAsThis,
	resolving,
	uncheckedPending,
	withoutHoleNames
} from "./shared/utils.ts"
import { bindPrecompiledUnits, precompile, precompileRoot } from "./units.ts"

export type InternalResolutions = Record<string, InternalResolution | undefined>

export type exportedNameOf<$> = Exclude<
	keyof $ & string,
	PrivateDeclaration | noSuggest
>

export type resolvableReferenceIn<$> =
	[keyof $] extends [never] ? never
	: // checked without distributing, as most scopes have no key to filter
	[keyof $ & (PrivateDeclaration | noSuggest | "root")] extends [never] ?
		keyof $ & string
	:	| Exclude<
				keyof $ & string,
				// technically, root subtypes are resolvable, but there's never a good
				// reason to use them over the base alias
				PrivateDeclaration | noSuggest | "root"
		  >
		| privateAliasOf<Extract<keyof $, PrivateDeclaration>>

type privateAliasOf<k> =
	k extends PrivateDeclaration<infer alias> ? alias : never

export type resolveReference<reference extends resolvableReferenceIn<$>, $> =
	reference extends keyof $ ? $[reference] : $[`#${reference}` & keyof $]

export type flatResolutionsOf<$> = show<
	intersectUnion<
		resolvableReferenceIn<$> extends infer k ?
			k extends keyof $ & string ?
				resolutionsOfReference<k, $[k]>
			:	unknown
		:	unknown
	>
>

type resolutionsOfReference<k extends string, v> =
	[v] extends [{ [arkKind]: "module" }] ?
		[v] extends [anyOrNever] ?
			{ [_ in k]: v }
		:	prefixKeys<flatResolutionsOf<v>, k> & {
				[
					innerKey in keyof v as innerKey extends "root" ? k : never
				]: v[innerKey]
			}
	:	{ [_ in k]: v }

type prefixKeys<o, prefix extends string> = {
	[k in keyof o & string as `${prefix}.${k}`]: o[k]
} & unknown

export type PrivateDeclaration<key extends string = string> = `#${key}`

export type InternalResolution = BaseRoot | GenericRoot | InternalModule

export type toInternalScope<$> = BaseScope<{
	[k in Exclude<keyof $, noSuggest>]: $[k] extends { [arkKind]: infer kind } ?
		[$[k]] extends [anyOrNever] ? BaseRoot
		: kind extends "generic" ? GenericRoot
		: kind extends "module" ? InternalModule
		: never
	:	BaseRoot
}>

type CachedResolution = BaseParseContext | BaseRoot | GenericRoot

const throwMismatchedNodeRootError = (expected: NodeKind, actual: NodeKind) =>
	throwParseError(
		`Node of kind ${actual} is not valid as a ${expected} definition`
	)

export const writeDuplicateAliasError = <alias extends string>(
	alias: alias
): writeDuplicateAliasError<alias> =>
	`#${alias} duplicates public alias ${alias}`

export type writeDuplicateAliasError<alias extends string> =
	`#${alias} duplicates public alias ${alias}`

export const writeForeignArkMessage = (subject: string): string =>
	`${subject} is from another version or copy of arktype, like 2.x. Upgrade the package that brought it in, or add an override so it uses this arktype`

export type AliasDefEntry = [name: string, defValue: unknown]

// Fallback counter for anonymous scopes; scopes are identified by instance
// identity rather than names to support HMR and multi-bundle environments.
let anonymousScopeCount = 0
let scopeCount = 0

// options whose non-default values need an arktype import
export type InstalledOption = "errors" | "mutatesInput"

export const writeMissingImportMessage = <
	option extends InstalledOption,
	value extends string
>(
	option: option,
	value: value
): writeMissingImportMessage<option, value> =>
	`${option}: ${value} requires import "arktype/${option}"`

export type writeMissingImportMessage<
	option extends InstalledOption,
	value extends string
> = `${option}: ${value} requires import "arktype/${option}"`

export type GlobalOnlyConfigOptionName = satisfy<
	keyof ArkSchemaConfig,
	| "dateAllowsInvalid"
	| "numberAllowsInfinity"
	| "numberAllowsNaN"
	| "onUndeclaredKey"
	| "keywords"
	| "locale"
>

const globalOnlyConfigOptionNames: readonly GlobalOnlyConfigOptionName[] = [
	"dateAllowsInvalid",
	"numberAllowsInfinity",
	"numberAllowsNaN",
	"onUndeclaredKey",
	"keywords",
	"locale"
]

export const writeGlobalOnlyConfigMessage = <
	name extends GlobalOnlyConfigOptionName
>(
	name: name
): writeGlobalOnlyConfigMessage<name> =>
	`${name} can only be configured globally, with configure()`

export type writeGlobalOnlyConfigMessage<
	name extends GlobalOnlyConfigOptionName
> = `${name} can only be configured globally, with configure()`

export type SchemaAmbient = RootModule<any> | InternalResolutions

export const writeInvalidAmbientMessage = (actual: unknown): string =>
	`ambient must be a Module or a record of Types, Generics, or Modules (was ${printable(actual)})`

export const writeInvalidAmbientEntryMessage = (
	key: string,
	actual: unknown
): string =>
	`ambient.${key} must be a Type, Generic, or Module (was ${printable(actual)})`

const validateAmbientConfig = (ambient: unknown): void => {
	if (hasArkKind(ambient, "module")) {
		if (!isInstanceOf(ambient, RootModule))
			throwParseError(writeForeignArkMessage("ambient"))
		return
	}
	if (
		typeof ambient !== "object" ||
		ambient === null ||
		Array.isArray(ambient) ||
		!isPlainObjectOrArray(ambient)
	)
		throwParseError(writeInvalidAmbientMessage(ambient))
	for (const [k, v] of Object.entries(ambient)) {
		if (
			(hasArkKind(v, "root") && !isInstanceOf(v, BaseRoot)) ||
			(hasArkKind(v, "module") && !isInstanceOf(v, RootModule)) ||
			(hasArkKind(v, "generic") && !isInstanceOf(v, GenericRoot))
		)
			throwParseError(writeForeignArkMessage(`ambient.${k}`))
		if (
			!hasArkKind(v, "root") &&
			!hasArkKind(v, "module") &&
			!hasArkKind(v, "generic")
		)
			throwParseError(writeInvalidAmbientEntryMessage(k, v))
	}
}

export interface ScopeOnlyConfigOptions {
	name?: string
	prereducedAliases?: boolean
	ambient?: SchemaAmbient | undefined
}

export interface ArkSchemaScopeConfig
	extends
		Omit<ArkSchemaConfig, GlobalOnlyConfigOptionName>,
		ScopeOnlyConfigOptions {}

export interface ResolvedScopeConfig
	extends ResolvedConfig, ScopeOnlyConfigOptions {}

$ark.ambient ??= {} as never

// the context of an alias cached as a union or morph of one yet to resolve
const pendingContexts = new WeakMap<BaseRoot, BaseParseContext>()

// a resolved alias whose checks were discarded before they ran is resolved
// again by its next reference, which queues them again. Registered, so that
// an alias holding what it resolved to reaches the same resolution
const unresolve = (ctx: BaseParseContext): void => {
	if (ctx.phase !== "resolved") return
	ctx.phase = "unresolved"
	nodesById.set(ctx.id, ctx)
	ctx.$.res[ctx.alias!] = ctx
}

const registerParseContext = <ctx extends BaseParseContext>(ctx: ctx): ctx =>
	nodesById.pin(ctx.id, ctx) as ctx

const publishNode = (ctx: BaseParseContext, node: BaseRoot): BaseRoot => {
	nodesById.set(ctx.id, node)
	if (ctx.aliases) {
		for (const alias of ctx.aliases) alias.target = node
		ctx.aliases = undefined
	}
	return node
}

export abstract class BaseScope<$ extends {} = {}> {
	readonly name: string
	/** where it was created among scopes, which tells it apart where its name may not */
	readonly index: number = scopeCount++
	readonly isBuiltin: boolean
	readonly scopeConfig: ArkSchemaScopeConfig | undefined

	get [arkKind](): "scope" {
		return "scope"
	}

	/** `refsById`, once read */
	private _refsById: { [id: string]: BaseNode } | undefined
	get byId(): { [id: string]: BaseNode } {
		if (!this._refsById && this._exported) {
			this._refsById = Object.create(null)
			for (const name in this._exported) {
				const resolution = this._exported[name]
				if (isNode(resolution)) addReferences(this._refsById!, resolution.byId)
			}
		}
		return this._refsById ?? {}
	}

	private _references: readonly BaseNode[] | undefined
	get references(): readonly BaseNode[] {
		if (!this._references && this._exported) {
			const references = Object.values(this.byId)
			this._references =
				this._lazy ? references : referencesThroughAliases(references)
		}
		return this._references ?? []
	}

	/** each alias's resolution, or the parse context of one still unresolved */
	readonly res: {
		[alias: string]: CachedResolution | undefined
	} = Object.create(null)
	/** each reference bound to this scope, so it's bound once */
	private readonly boundRefs = new WeakMap<
		BaseNode | GenericRoot,
		BaseNode | GenericRoot
	>()

	exportedNames: string[] = []
	readonly aliases: Record<string, unknown> = {}
	resolved = false
	readonly nodesByKey: WeakCache<BaseNode> = new WeakCache()

	constructor(
		/** The set of names defined at the root-level of the scope mapped to their
		 * corresponding definitions.**/
		def: Record<string, unknown>,
		config?: ArkSchemaScopeConfig,
		isBuiltin = false
	) {
		this.name = config?.name ?? `anonymousScope${anonymousScopeCount++}`
		this.isBuiltin = isBuiltin
		this.scopeConfig = config
		// a scope's would be honored for some and silently ignored for others
		for (const k of globalOnlyConfigOptionNames) {
			if ((config as ArkSchemaConfig | undefined)?.[k] !== undefined)
				throwParseError(writeGlobalOnlyConfigMessage(k))
		}
		assertNoProblemConfig(config as ArkSchemaConfig | undefined)
		if (config && "clone" in config) throwParseError(removedCloneMessage)
		if (config?.ambient !== undefined) validateAmbientConfig(config.ambient)

		const aliasEntries = Object.entries(def).map(entry =>
			this.preparseEntry(...entry)
		)

		for (const [k, v] of aliasEntries) {
			if (
				(hasArkKind(v, "module") && !isInstanceOf(v, RootModule)) ||
				(hasArkKind(v, "generic") && !isInstanceOf(v, GenericRoot))
			)
				throwParseError(writeForeignArkMessage(k))
			let name = k
			if (k[0] === "#") {
				name = k.slice(1)
				if (hasOwn(this.aliases, name))
					throwParseError(writeDuplicateAliasError(name))
				this.aliases[name] = v
			} else {
				if (hasOwn(this.aliases, name))
					throwParseError(writeDuplicateAliasError(k))
				this.aliases[name] = v
				this.exportedNames.push(name)
			}
			if (
				!hasArkKind(v, "module") &&
				!hasArkKind(v, "generic") &&
				!isThunk(v)
			) {
				const preparsed = this.preparseOwn(v, { alias: name })
				this.res[name] =
					hasArkKind(preparsed, "root") ?
						this.bindRef(preparsed)
					:	this.createParseCtx(preparsed)
			}
		}
	}

	get config(): ArkSchemaScopeConfig {
		return mergeConfigs($ark.config, this.scopeConfig)
	}

	/** its config, with defaults and global config applied */
	get cfg(): ResolvedScopeConfig {
		// the first read fixes the global config, so configure throws after it
		const globalConfig = ($ark.cfg ??= resolveGlobalConfig($ark.defaultConfig))
		const cfg = mergeConfigs(globalConfig, this.scopeConfig)
		const missing: InstalledOption | undefined =
			cfg.errors !== "all" && !$ark.errorModes ? "errors"
			: cfg.mutatesInput && !$ark.inPlace ? "mutatesInput"
			: undefined
		if (missing) {
			throwParseError(
				writeMissingImportMessage(missing, printable(cfg[missing]))
			)
		}
		// locale is global-only, though an untyped config can pass one
		if (cfg.locale !== globalConfig.locale)
			(cfg as { locale: Locale.Resolved }).locale = globalConfig.locale
		return this.memo("cfg", cfg)
	}

	get intrinsic(): Omit<typeof $ark.kw, `json${string}`> {
		// intrinsic won't be available during bootstrapping,  so we lie
		// about the type here as an extrnal convenience
		const bound = {} as never
		const intrinsic = $ark.kw
		for (const k in intrinsic) {
			// don't include cyclic aliases from JSON scope
			if (k.startsWith("json")) continue
			defineLazily(bound, k, () =>
				this.bindKw(intrinsic[k as keyof typeof intrinsic])
			)
		}
		return this.memo("intrinsic", bound)
	}

	/** defines `name` as an own property holding `value`, so the getter it shadows runs once */
	protected memo<name extends keyof this>(
		name: name,
		value: this[name]
	): this[name] {
		if (Object.isExtensible(this)) Object.defineProperty(this, name, { value })
		return value
	}

	get internal(): this {
		return this
	}

	private _json: JsonStructure | undefined
	get json(): JsonStructure {
		if (!this._json) {
			this.export()
			this._json = resolutionsToJson(this._exported!)
		}
		return this._json
	}

	defineSchema<def extends RootSchema>(def: def): def {
		return def
	}

	generic: GenericRootParser = (...params) => {
		const $: BaseScope = this as never
		return (def: unknown, possibleHkt?: Hkt.constructor) =>
			new GenericRoot(
				params,
				possibleHkt ?
					// wrapped rather than bound, since binding reads the body's name and length
					new LazyGenericBody(args => (def as Fn)(args))
				:	def,
				$,
				$,
				possibleHkt ?? null
			) as never
	}

	units = (values: array, opts?: BaseParseOptions): BaseRoot => {
		const uniqueValues: unknown[] = []
		for (const value of values)
			if (!uniqueValues.includes(value)) uniqueValues.push(value)

		const branches = uniqueValues.map(unit => this.node("unit", { unit }, opts))
		return this.node(
			"union",
			{ branches },
			{
				...opts,
				reduced: true
			}
		)
	}

	lazilyResolve(
		resolve: () => BaseRoot,
		reference: string = registerNodeId("synthetic"),
		operator?: string,
		operands?: readonly BaseRoot[]
	): Alias.Node {
		return this.node(
			"alias",
			operator && operands ?
				{ reference, resolve, operator, operands }
			:	{ reference, resolve },
			{ reduced: true }
		)
	}

	schema = (schema: RootSchema, opts?: BaseParseOptions): BaseRoot =>
		this.fin(parseSchema(schema, this, opts))

	/** `reference` copied into this scope, unless it's already this scope's or an alias */
	bindRef<reference extends BaseNode | GenericRoot>(
		reference: reference
	): reference {
		if (
			reference.$ === this ||
			(isNode(reference) ?
				reference.is("alias")
				// a generic bound to this scope keeps the one it was defined in as its $
			:	reference.arg$ === this)
		)
			return reference
		let bound = this.boundRefs.get(reference)
		if (!bound) {
			bound =
				isNode(reference) ?
					composing(() => {
						const copy = new (reference.constructor as any)(reference, this)
						copy.c.boundFrom = reference
						// a bound node keeps the descriptions of the scope that created it
						if (reference.keptDesc || !this.describesLike(reference.$)) {
							copy.keptDesc = true
							copy.c.description = reference.description
						}
						return resolveDescription(copy as BaseNode)
					})
				:	new GenericRoot(
						reference.params as never,
						reference.bodyDef,
						reference.$,
						this as never,
						reference.hkt,
						reference.alias
					)
			this.boundRefs.set(reference, bound)
		}
		return bound as never
	}

	// a keyword resolved by name is described by this scope, except through a cycle
	bindKw<reference extends BaseNode | GenericRoot>(
		reference: reference
	): reference {
		if (
			!isNode(reference) ||
			reference.isCyclic ||
			this.describesLike(reference.$)
		)
			return this.bindRef(reference)
		return reference.transform((kind, inner) => inner, {
			bindScope: this,
			reduced: true
		}) as never
	}

	private describesLike($: BaseScope): boolean {
		return nodeKinds.every(
			kind => this.cfg[kind].description === $.cfg[kind].description
		)
	}

	resolveRoot(name: string): BaseRoot {
		return (
			this.maybeResolveRoot(name) ??
			throwParseError(writeUnresolvableMessage(name))
		)
	}

	maybeResolveRoot(name: string): BaseRoot | undefined {
		const result = this.maybeResolve(name)
		if (hasArkKind(result, "generic")) return
		return result
	}

	/** If name is a valid reference to a submodule alias, return its resolution  */
	protected maybeResolveSubalias(
		name: string
	): BaseRoot | GenericRoot | undefined {
		const resolution =
			(this._lazy && maybeResolveExport(this._lazy, name)) ??
			maybeResolveSubalias(this.aliases, name)
		if (resolution) return resolution
		// an alias shadows the keyword of its name, including what only the
		// keyword's submodule holds
		const dotIndex = name.indexOf(".")
		if (dotIndex !== -1 && hasOwn(this.aliases, name.slice(0, dotIndex))) return
		const keyword = maybeResolveSubalias(this.ambient, name)
		return keyword && this.holdAmbient(name, this.bindKw(keyword))
	}

	// an ambient module can be another scope's, read lazily, whose alias a
	// check still waiting could fail or leave unchecked, so what this scope
	// keeps of it is dropped with it
	private holdAmbient<resolution extends BaseRoot | GenericRoot>(
		name: string,
		resolution: resolution
	): resolution {
		this.res[name] = resolution
		if (uncheckedPending()) {
			ownUnchecked(() => {
				if (this.res[name] === resolution) delete this.res[name]
			})
		}
		return resolution
	}

	get ambient(): InternalModule {
		return (this.scopeConfig?.ambient ?? $ark.ambient) as never
	}

	private aliasOf(ctx: BaseParseContext): Alias.Node {
		const alias = this.node("alias", { reference: ctx.id }, { reduced: true })
		if (!ctx.closes) alias.closes = false
		return alias
	}

	private resolveContext(
		name: string,
		ctx: BaseParseContext,
		node: BaseRoot
	): BaseRoot {
		if (ctx.isReferencedById) {
			if (nodesById.get(node.id) !== node) node = withId(node, ctx.id)
			publishNode(ctx, node)
		} else nodesById.delete(ctx.id)
		return (this.res[name] = node)
	}

	private resolvePending(name: string, pending: BaseRoot): BaseRoot {
		if (inProgress.definitions && !isResolvable(pending)) {
			// read by its id once it can resolve, so held by what's cached until
			// then rather than by the registry, which a throw that keeps it from
			// resolving would leave holding it, and its scope, for good
			const waiting = nodesById.get(pending.id)
			if (hasArkKind(waiting, "context")) {
				pendingContexts.set(pending, waiting)
				nodesById.set(pending.id, waiting)
			}
			return this.node("alias", { reference: pending.id }, { reduced: true })
		}
		const ctx = nodesById.get(pending.id) as BaseParseContext
		const mark = $ark.reached?.mark()
		// resolving it can instantiate a generic whose args are checked later,
		// by when what that check would fail is its resolution
		const unchecked = ownUnchecked(
			e => {
				ctx.phase = "failed"
				ctx.error = e
				// registered again, so an alias holding what it resolved to throws too
				nodesById.set(ctx.id, ctx)
				this.res[name] = ctx
			},
			uncheckedPending(),
			Infinity,
			() => unresolve(ctx)
		)
		try {
			const resolution = resolving(() =>
				this.resolveContext(name, ctx, resolveShallowAliases(pending))
			)
			$ark.reached?.store(mark, this.res, name)
			return resolution
		} finally {
			// what's queued from here on isn't its own
			unchecked[2] = uncheckedPending()
		}
	}

	maybeResolve(
		name: string
	): Exclude<CachedResolution, BaseParseContext> | undefined {
		const cached = this.res[name]
		if (cached && !hasArkKind(cached, "context")) {
			$ark.reached?.cached(this.res, name)
			if (hasArkKind(cached, "root") && cached.topAlias)
				return this.resolvePending(name, cached)
			return this.bindRef(cached)
		}
		const mark = $ark.reached?.mark()
		const resolution = this.resolveUncached(name, cached, mark)
		$ark.reached?.store(mark, this.res, name)
		return resolution
	}

	// resolves the context of an alias's definition, by the phase a reference finds it in
	private resolveDefinition(
		name: string,
		ctx: BaseParseContext,
		mark: number | undefined
	): BaseRoot {
		if (ctx.phase === "resolving" || ctx.phase === "member") {
			reach(ctx)
			if (ctx.phase === "resolving") ctx.closes = true
			return this.aliasOf(ctx)
		}
		if (ctx.phase === "failed") throw ctx.error
		// read as its resolution is cached, e.g. by the expression of a node
		// its id is written to, which a reference reaches once it is
		if (ctx.phase === "resolved") return this.aliasOf(ctx)
		registerParseContext(ctx).phase = "resolving"
		ctx.index = ctx.lowlink = openDefinitions.push(ctx) - 1
		const membersStart = openMembers.length
		const uncheckedStart = uncheckedPending()
		let node: BaseRoot
		try {
			node = this.parseOpenDef(ctx.def, ctx)
		} catch (e) {
			// reset so the next reference reparses it and throws the same error,
			// as is each member of a component it leaves open
			for (const open of [ctx, ...openMembers.splice(membersStart)]) {
				open.phase = "unresolved"
				delete open.resolution
				nodesById.delete(open.id)
			}
			throw e
		} finally {
			openDefinitions.pop()
		}
		reach(ctx)
		if (ctx.lowlink < ctx.index && !node.topAlias) {
			ctx.phase = "member"
			ctx.resolution = node
			openMembers.push(ctx)
			return this.aliasOf(ctx)
		}
		ctx.phase = "resolved"
		const component = [ctx]
		// a deferred check failed; reparsing would reuse checked nodes
		const fail = (e: unknown) => {
			for (const failed of component) {
				failed.phase = "failed"
				failed.error = e
				// registered again, so an alias holding what it resolved to throws too
				nodesById.set(failed.id, failed)
				failed.$.res[failed.alias!] = failed
			}
		}
		try {
			const resolved = resolving(() => {
				// it reaches no definition still open, so its component closes with it
				if (ctx.lowlink === ctx.index) {
					const members = openMembers.splice(membersStart)
					component.push(...members)
					for (const member of members) {
						member.phase = "resolved"
						member.$.resolveContext(member.alias!, member, member.resolution!)
						$ark.reached?.store(mark, member.$.res, member.alias)
						delete member.resolution
					}
				}
				const resolved =
					node.topAlias ?
						this.resolvePending(name, (this.res[name] = withId(node, ctx.id)))
					:	this.resolveContext(name, ctx, node)
				if ($ark.cfg && !$ark.cfgFrozenBy && !inProgress.definitions)
					recordFirstType(resolved, undefined, name)
				return resolved
			})
			// those its definitions left for a parse still open fail it the same way
			if (uncheckedPending() > uncheckedStart) {
				ownUnchecked(fail, uncheckedStart, uncheckedPending(), () => {
					for (const unchecked of component) unresolve(unchecked)
				})
			}
			return resolved
		} catch (e) {
			fail(e)
			throw e
		}
	}

	private resolveUncached(
		name: string,
		cached: BaseParseContext | undefined,
		mark: number | undefined
	): Exclude<CachedResolution, BaseParseContext> | undefined {
		if (hasOwn(this.aliases, name)) $ark.reached?.alias(this, name)
		if (cached) return this.resolveDefinition(name, cached, mark)
		const isScopeAlias = hasOwn(this.aliases, name)
		let def: unknown =
			isScopeAlias ? this.aliases[name]
			: !isPrivateKey(name) && hasOwn(this.ambient, name) ? this.ambient[name]
			: undefined

		if (!def) return this.maybeResolveSubalias(name)

		// referencing a thunk's alias while it's called is a cycle, but a
		// generic's body is called again
		if (isScopeAlias && isThunk(def) && !(def instanceof LazyGenericRoot)) {
			const preparsed = this.preparseOwn(def, { alias: name })
			const ctx = registerParseContext(
				this.createParseCtx(preparsed as BaseParseContextInput)
			)
			this.res[name] = ctx
			ctx.phase = "resolving"
			try {
				def = defining(() => this.normValue(ctx.def))
			} catch (e) {
				if (ctx.aliases) {
					const retry = () => this.resolveRoot(name)
					for (const alias of ctx.aliases) alias.c.aliasResolve = retry
				}
				nodesById.delete(ctx.id)
				throw e
			} finally {
				// registered while the call runs, so an alias parsed during it resolves by name
				delete this.res[name]
			}
			if (!hasArkKind(def, "generic") && !hasArkKind(def, "module")) {
				ctx.def = def
				ctx.phase = "unresolved"
				this.res[name] = ctx
				// parsing its definition discards checks still open, so they're made first
				try {
					assertUnchecked()
				} catch (e) {
					if (ctx.aliases) {
						const retry = () => this.resolveRoot(name)
						for (const alias of ctx.aliases) alias.c.aliasResolve = retry
					}
					nodesById.delete(ctx.id)
					throw e
				}
				return this.maybeResolve(name)
			}
			nodesById.delete(ctx.id)
		} else def = this.normValue(def)

		if (hasArkKind(def, "generic")) {
			const generic = (this.res[name] = this.bindRef(def))
			generic.alias ??= name
			// instantiated once cached, so its errors surface here and its body can reference it
			try {
				void generic.baseInstance
			} catch (e) {
				delete this.res[name]
				throw e
			}
			return generic
		}

		if (hasArkKind(def, "module")) {
			if (!def.root) throwParseError(writeMissingSubmoduleAccessMessage(name))
			return isScopeAlias ?
					(this.res[name] = this.fin(this.bindRef(def.root)))
				:	this.holdAmbient(name, this.fin(this.bindKw(def.root)))
		}

		return isScopeAlias ?
				(this.res[name] = this.parse(def, { alias: name }))
			:	this.holdAmbient(name, this.fin(this.bindKw(def as BaseRoot)))
	}

	protected createParseCtx<input extends BaseParseContextInput>(
		input: input
	): input & AttachedParseContext {
		bootstrap()
		const ctx = input as input & AttachedParseContext
		ctx[arkKind] = "context"
		ctx.$ = this as never
		ctx.id = input.id ?? registerNodeId(input.prefix)
		ctx.phase = "unresolved"
		return ctx
	}

	traversal(root: unknown): Traversal {
		return new (rootApplyRuntimeOf(this.cfg).Traversal)(root, this.cfg)
	}

	import(): SchemaModule<{
		[k in exportedNameOf<$> as PrivateDeclaration<k>]: $[k]
	}>
	import<names extends exportedNameOf<$>[]>(
		...names: names
	): SchemaModule<
		{
			[k in names[number] as PrivateDeclaration<k>]: $[k]
		} & unknown
	>
	import(...names: string[]): SchemaModule {
		return new RootModule(
			flatMorph(this.export(...(names as any)), (alias, value) => [
				`#${alias}`,
				value
			]) as never
		) as never
	}

	unitFn: Fn | undefined

	get precompilation(): string | undefined {
		return this.unitFn?.toString()
	}

	private _exported: InternalResolutions | undefined
	private _exports: RootExportCache | undefined
	export(): SchemaModule<{ [k in exportedNameOf<$>]: $[k] }>
	export<names extends exportedNameOf<$>[]>(
		...names: names
	): SchemaModule<
		{
			[k in names[number]]: $[k]
		} & unknown
	>
	export(...names: string[]): SchemaModule {
		if (!this._exports) {
			const mark = $ark.reached?.mark()
			// an alias resolving can export again, which returns what's exported so far
			this._exports = {}
			try {
				for (const name of this.exportedNames) {
					const def = this.aliases[name]
					this._exports[name] =
						this._lazy ? this._lazy[name]
						: hasArkKind(def, "module") ? bindModule(def, this)
						: this.maybeResolve(name)!
				}
				// a private alias nothing exported references is checked as an
				// exported one is, rather than only where a reference reaches it
				for (const name in this.aliases) {
					if (
						!hasOwn(this._exports, name) &&
						!hasArkKind(this.aliases[name], "module")
					)
						this.maybeResolve(name)
				}
				this._exported = resolutionsOfModule(this, this._exports)

				Object.assign(this.res, this._exported)

				if (!this._lazy) {
					// every alias's resolution is now final, so compiling reads each once
					this.resolved = true
					const hasAlias = Object.values(this._exported).some(
						resolution => isNode(resolution) && resolution.hasAlias
					)
					// resolves each alias they reach, which can throw
					let uncompiled =
						hasAlias || bindPrecompiledUnits ? this.references : []
					if (bindPrecompiledUnits) {
						// inline-compiled branches bind on their own
						bindPrecompiledUnits(uncompiled)
						uncompiled = uncompiled.filter(node => !node.unitFn)
					}
					if (canJit(this.cfg)) {
						// resolving aliases can throw, so they compile on export
						if (uncompiled.some(node => node.hasAlias))
							this.unitFn = tryJit(() => precompile(uncompiled, this))
						else {
							for (const name in this._exported) {
								const resolution = this._exported[name]
								if (hasArkKind(resolution, "root") && !resolution.unitFn)
									resolution.deferJit()
							}
						}
					}
				}
			} catch (e) {
				// so a later call throws the same error, and nothing resolved since
				// is kept as if every alias had
				this._exports = undefined
				if (!this._lazy) this.resolved = false
				throw e
			}
			$ark.reached?.store(mark, this, "export")
		} else $ark.reached?.cached(this, "export")
		const namesToExport = names.length ? names : this.exportedNames
		return new RootModule(
			flatMorph(namesToExport, (_, name) => [
				name,
				hasOwn(this._exports!, name) ? this._exports![name] : undefined
			]) as never
		) as never
	}

	resolve<name extends exportedNameOf<$>>(
		name: name
	): instantiateRoot<$[name]> {
		return (this._lazy ?? this.export())[name as never]
	}

	/** the module `exportLazily` returns, once read */
	private _lazy: InternalModule | undefined

	exportLazily(): SchemaModule<{ [k in exportedNameOf<$>]: $[k] }> {
		if (!this._lazy) {
			const exports = new RootModule({})
			const resolve = (name: string) => {
				const def = this.aliases[name]
				return hasArkKind(def, "module") ?
						bindModuleLazily(def, this)
					:	finalizeExport(this, this.maybeResolve(name)!)
			}
			for (const name of this.exportedNames)
				defineLazily(exports, name, resolve, isFinalResolution)
			this._lazy = exports as never
			this.resolved = true
		}
		return this._lazy as never
	}

	node = <kind extends NodeKind, reduced extends boolean = false>(
		kind: kind,
		input: NodeInput<kind>,
		opts = {} as BaseParseOptions<reduced>
	): nodeOfKind<reduced extends true ? kind : reducibleKindOf<kind>> => {
		// nodes are functions, so a schema object is never one
		if (typeof (input as unknown) === "function" && isNode(input)) {
			return input.kind === kind ?
					(this.bindRef(input) as never)
				:	throwMismatchedNodeRootError(kind, input.kind)
		}

		if (kind === "union") {
			const union = input as Union.Inner
			const branches = union.branches.flatMap(branch =>
				(branch as BaseRoot).is("union") ?
					(branch as {} as Union.Node).branches
				:	branch
			)
			if (branches.length === 1) return this.bindRef(branches[0]) as never
			// a set engine rejects overlapping branches that transform differently
			if (
				!union.ordered &&
				!$ark.sets &&
				branches.length > 1 &&
				branches.some(branch => branch.alters)
			)
				throwParseError(missingSetEngineMessage)
			input = { ...input, branches } as never
		}

		// -0 === 0, so a unit of either is the same type
		if (kind === "unit" && Object.is((input as Unit.Inner).unit, -0))
			input = { ...input, unit: 0 } as never

		bootstrap()
		const result = this.bindRef(
			parseNode({
				kind,
				def: input as NodeInput,
				$: this,
				id: opts.id,
				alias: opts.alias,
				reduced: opts.reduced
			})
		)
		if (
			$ark.cfg &&
			!$ark.cfgFrozenBy &&
			!inProgress.definitions &&
			!inProgress.resolutions &&
			hasArkKind(result, "root")
		)
			recordFirstType(result)
		return result as never
	}

	parse = (def: unknown, opts: BaseParseOptions = {}): BaseRoot =>
		this.fin(this.parseDef(def, opts))

	/** parses a definition in this scope to a node */
	parseDef(def: unknown, opts: BaseParseOptions = {}): BaseRoot {
		if (hasArkKind(def, "root") && isInstanceOf(def, BaseRoot))
			return this.bindRef(def.internal)

		const ctxInputOrNode = this.preparseOwn(def, opts)
		if (hasArkKind(ctxInputOrNode, "root")) return this.bindRef(ctxInputOrNode)

		const ctx = registerParseContext(this.createParseCtx(ctxInputOrNode))
		let node: BaseRoot
		try {
			node = this.parseOpenDef(def, ctx)
			node = resolving(() => {
				if (node.topAlias && !inProgress.definitions)
					node = resolveShallowAliases(node)

				// if the node is recursive e.g. { box: "this" }, we need to make sure it
				// has the original id from context so that its references compile correctly
				if (ctx.isReferencedById) node = publishNode(ctx, withId(node, ctx.id))
				else nodesById.delete(ctx.id)
				return node
			})
		} catch (e) {
			nodesById.delete(ctx.id)
			throw e
		}
		if (!ctx.isReferencedAsThis || ctx.name) return node
		// parsed again, since the nodes that reference it have printed `this`
		return printSelfAsThis(
			this.parseDef(def, {
				...opts,
				name: `${ctx.prefix}${hashOf(withoutHoleNames(node.expression))}`
			}),
			node
		)
	}

	/**
	 * parses the definition `define` returns to the node of `id`, which what
	 * `define` builds can reference before it returns, as a generic's function
	 * body does by instantiating its generic with the args it was passed
	 */
	parseReturned(define: () => unknown, id: NodeId): BaseRoot {
		const ctx = registerParseContext(
			this.createParseCtx({ def: undefined, prefix: id, id })
		)
		try {
			// a definition is open while it runs, so a Type built there that
			// references `id` isn't resolved before there's a node to find
			let node = defining(() => this.parseDef(define()))
			return resolving(() => {
				if (!ctx.isReferencedById) {
					nodesById.delete(id)
					return node
				}
				if (node.topAlias && !inProgress.definitions)
					node = resolveShallowAliases(node)
				return publishNode(ctx, withId(node, id))
			})
		} catch (e) {
			nodesById.delete(id)
			throw e
		}
	}

	openSynthetic(name: string | undefined): BaseParseContext {
		return registerParseContext(
			this.createParseCtx({
				def: undefined,
				prefix: "synthetic",
				...(name && { name })
			})
		)
	}

	/** parses a definition in this scope while its aliases may still be open */
	private parseOpenDef(def: unknown, ctx: BaseParseContext): BaseRoot {
		return defining(() => this.bindRef(this.parseOwn(def, ctx)))
	}

	fin<node extends BaseRoot>(node: node, jit = true): node {
		// an alias may reference a definition still parsing, e.g. Record<string, this>
		if ((inProgress.definitions || inProgress.resolutions) && node.hasAlias)
			return node

		// resolving aliases can throw, so they resolve on definition
		if (node.hasAlias) resolveReachedAliases(node)
		if (node.unitFn || !jit) {
			if (
				$ark.cfg &&
				!$ark.cfgFrozenBy &&
				!inProgress.definitions &&
				!inProgress.resolutions
			)
				recordFirstType(node)
			return node
		}
		bindPrecompiledUnits?.([node])
		const canCompile = !node.unitFn && canJit(this.cfg)
		if (
			$ark.cfg &&
			!$ark.cfgFrozenBy &&
			!inProgress.definitions &&
			!inProgress.resolutions
		)
			recordFirstType(node)
		if (canCompile) node.deferJit()
		return node
	}

	jit(node: BaseNode): void {
		tryJit(() =>
			precompileRoot(
				node,
				node.hasAlias ?
					referencesThroughAliases(node.references)
				:	node.references
			)
		)
		// compiling binds what it checked before, unless the host refused
		if (node.c.preJit) {
			if (Object.isExtensible(node)) node.allows = node.c.preJit
			node.c.preJit = undefined
		}
	}

	protected abstract preparseOwn(
		def: unknown,
		opts: BaseParseOptions
	): BaseRoot | BaseParseContextInput

	abstract parseOwn(def: unknown, ctx: BaseParseContext): BaseRoot

	/** an alias's entry as the scope writes it, its generic params and keyword config applied, before it's parsed */
	protected abstract preparseEntry(k: string, v: unknown): AliasDefEntry

	/** a scope value as the definition it's parsed from, e.g. a Type's internal node */
	protected abstract normValue(resolution: unknown): unknown
}

export class SchemaScope<$ extends {} = {}> extends BaseScope<$> {
	parseOwn(def: unknown, ctx: BaseParseContext): BaseRoot {
		return parseSchema(def, this, ctx.alias ? { alias: ctx.alias } : undefined)
	}

	protected preparseOwn(
		def: unknown,
		opts: BaseParseOptions
	): BaseRoot | BaseParseContextInput {
		return hasArkKind(def, "root") ? def : (
				{ ...opts, def, prefix: opts.alias ?? "schema" }
			)
	}

	protected preparseEntry(k: string, v: unknown): AliasDefEntry {
		return [k, v]
	}

	protected normValue(v: unknown): unknown {
		return v
	}
}

const bindModuleLazily = (
	module: InternalModule,
	$: BaseScope
): InternalModule => {
	const bound = new RootModule({})
	const resolve = (k: string) => {
		const resolution = module[k]
		return hasArkKind(resolution, "module") ?
				bindModuleLazily(resolution, $)
			:	finalizeExport($, $.bindRef(resolution as BaseRoot | GenericRoot))
	}
	for (const k in module) defineLazily(bound, k, resolve, isFinalResolution)
	return bound as never
}

/**
 * whether a module's member can hold `resolution`: an alias referencing a
 * definition still resolving is a placeholder, read while that definition's
 * expression is written, which the member would otherwise hold for good. So
 * would one read while a check that could still fail it waits, e.g. by
 * another scope's definition, whose throwing un-resolves the alias but
 * couldn't reach the member
 */
export const isFinalResolution = (resolution: unknown): boolean =>
	!hasArkKind(resolution, "root") ||
	(isResolvable(resolution) && !uncheckedPending())

export const finalizeExport = (
	$: BaseScope,
	resolution: BaseRoot | GenericRoot
): BaseRoot | GenericRoot =>
	hasArkKind(resolution, "root") ? $.fin(resolution) : resolution

const openDefinitions: BaseParseContext[] = []
const openMembers: BaseParseContext[] = []

const reach = (ctx: BaseParseContext) => {
	const referencer = openDefinitions[openDefinitions.length - 1]
	if (referencer && ctx.lowlink! < referencer.lowlink!)
		referencer.lowlink = ctx.lowlink!
}

const maybeResolveExport = (
	exports: InternalModule,
	name: string
): BaseRoot | GenericRoot | undefined => {
	if (!name.includes(".")) return
	let resolution: unknown = exports
	for (const k of name.split(".")) {
		if (!hasArkKind(resolution, "module")) return
		resolution = (resolution as Dict)[k]
	}
	return hasArkKind(resolution, "root") || hasArkKind(resolution, "generic") ?
			resolution
		:	undefined
}

const addReferences = (
	base: BaseNode["byId"],
	references: BaseNode["byId"]
) => {
	for (const id in references) base[id] ??= references[id]
}

const resolutionsToJson = (res: InternalResolutions): JsonStructure =>
	flatMorph(res, (k, v) => [
		k,
		hasArkKind(v, "root") || hasArkKind(v, "generic") ? v.json
		: hasArkKind(v, "module") ? resolutionsToJson(v)
		: throwInternalError(`Unexpected resolution ${printable(v)}`)
	])

const resolvingAmbient = new Set<string>()

/** calls `fn` with `resolveAmbient(name)` resolving nothing */
export const whileResolvingAmbient = <t>(name: string, fn: () => t): t => {
	resolvingAmbient.add(name)
	try {
		return fn()
	} finally {
		resolvingAmbient.delete(name)
	}
}

/** the root the builtin keyword named resolves to, if any */
export const resolveAmbient = (name: string): BaseRoot | undefined => {
	// writing the keyword's own expression asks for it while this resolves it
	if (resolvingAmbient.has(name)) return
	return whileResolvingAmbient(name, () => {
		const ambient: InternalModule = $ark.ambient as never
		const resolution =
			hasOwn(ambient, name) ?
				ambient[name]
			:	maybeResolveSubalias(ambient, name)
		return (
			hasArkKind(resolution, "module") ? resolution.root
			: hasArkKind(resolution, "root") ? resolution
			: undefined
		)
	})
}

ambientResolver.resolve = resolveAmbient

// a module from import() holds each alias under one, to be spread into a
// scope rather than read through
const isPrivateKey = (key: string): boolean => key[0] === "#"

const maybeResolveSubalias = (
	base: Dict,
	name: string
): BaseRoot | GenericRoot | undefined => {
	const dotIndex = name.indexOf(".")
	if (dotIndex === -1) return

	const dotPrefix = name.slice(0, dotIndex)
	// if the name includes ".", but the prefix is not an alias, it
	// might be something like a decimal literal, so just fall through to return
	if (isPrivateKey(dotPrefix) || !hasOwn(base, dotPrefix)) return
	const prefixSchema = base[dotPrefix]
	if (!hasArkKind(prefixSchema, "module"))
		return throwParseError(writeNonSubmoduleDotMessage(dotPrefix))

	const subalias = name.slice(dotIndex + 1)
	const resolution =
		!isPrivateKey(subalias) && hasOwn(prefixSchema, subalias) ?
			prefixSchema[subalias]
		:	undefined

	if (resolution === undefined)
		return maybeResolveSubalias(prefixSchema, subalias)

	if (hasArkKind(resolution, "root") || hasArkKind(resolution, "generic"))
		return resolution

	if (hasArkKind(resolution, "module")) {
		return (
			resolution.root ??
			throwParseError(writeMissingSubmoduleAccessMessage(name))
		)
	}

	throwInternalError(
		`Unexpected resolution for alias '${name}': ${printable(resolution)}`
	)
}

type instantiateAliases<aliases> = {
	[k in keyof aliases]: aliases[k] extends InternalResolution ? aliases[k]
	:	BaseRoot
} & unknown

export type SchemaScopeParser = <const aliases>(
	aliases: {
		[k in keyof aliases]: conform<
			aliases[k],
			RootSchema | PreparsedNodeResolution
		>
	},
	config?: ArkSchemaScopeConfig
) => BaseScope<instantiateAliases<aliases>>

export const schemaScope: SchemaScopeParser = (aliases, config) =>
	new SchemaScope(aliases, config)

export const rootSchemaScope: SchemaScope = new SchemaScope(
	{},
	{ name: "schema" },
	true
)

export const bootstrapRootScope = (): void => {
	// ensure the scope is resolved so JIT will be applied to future types
	rootSchemaScope.export()
}

export const parseAsSchema = (
	def: unknown,
	opts?: BaseParseOptions
): BaseRoot | ParseError => {
	try {
		return rootSchema(def as RootSchema, opts) as never
	} catch (e) {
		if (e instanceof ParseError) return e
		throw e
	}
}

export type RootExportCache = Record<
	string,
	BaseRoot | GenericRoot | RootModule | undefined
>

const resolutionsOfModule = ($: BaseScope, typeSet: RootExportCache) => {
	const result: InternalResolutions = {}
	for (const k in typeSet) {
		const v = typeSet[k]
		if (hasArkKind(v, "module")) {
			const innerResolutions = resolutionsOfModule($, v as never)
			const prefixedResolutions = flatMorph(
				innerResolutions,
				(innerK, innerV) => [`${k}.${innerK}`, innerV]
			)
			Object.assign(result, prefixedResolutions)
		} else if (hasArkKind(v, "root") || hasArkKind(v, "generic")) result[k] = v
		else throwInternalError(`Unexpected scope resolution ${printable(v)}`)
	}
	return result
}

export { writeUnresolvableMessage }

export const writeNonSubmoduleDotMessage = <name extends string>(
	name: name
): writeNonSubmoduleDotMessage<name> =>
	`'${name}' must reference a module to be accessed using dot syntax`

export type writeNonSubmoduleDotMessage<name extends string> =
	`'${name}' must reference a module to be accessed using dot syntax`

export const writeMissingSubmoduleAccessMessage = <name extends string>(
	name: name
): writeMissingSubmoduleAccessMessage<name> =>
	`Reference to submodule '${name}' must specify an alias`

export type writeMissingSubmoduleAccessMessage<name extends string> =
	`Reference to submodule '${name}' must specify an alias`

export const rootSchema: BaseScope["schema"] = rootSchemaScope.schema
export const node: BaseScope["node"] = rootSchemaScope.node
export const defineSchema: BaseScope["defineSchema"] =
	rootSchemaScope.defineSchema
export const genericNode: BaseScope["generic"] = rootSchemaScope.generic
