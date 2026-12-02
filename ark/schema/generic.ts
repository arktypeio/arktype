import {
	arkKind,
	Callable,
	flatMorph,
	functionNameOf,
	snapshot,
	throwParseError,
	type array,
	type Hkt,
	type JsonStructure
} from "@ark/util"
import { intrinsic } from "./intrinsic.ts"
import type { RootSchema } from "./parseSchema.ts"
import { isMutuallySimulated, jsonLengthOf, type BaseNode } from "./node.ts"
import { registerNodeId, type NodeId } from "./parse.ts"
import {
	identityOf,
	isResolvable,
	resolveShallowAliases
} from "./roots/alias.ts"
import type { BaseRoot } from "./roots/root.ts"
import type { BaseScope } from "./scope.ts"
import { Disjoint } from "./shared/disjoint.ts"
import { $ark } from "./shared/registry.ts"
import {
	inProgress,
	isResolutionFinal,
	queueUnchecked,
	uncheckedDiscards
} from "./shared/utils.ts"

export type GenericParamAst<
	name extends string = string,
	constraint = unknown
> = [name: name, constraint: constraint]

export type GenericParamDef<name extends string = string> =
	| name
	| readonly [name, unknown]

export const parseGeneric = (
	paramDefs: array<GenericParamDef>,
	bodyDef: unknown,
	$: BaseScope,
	alias?: string
): GenericRoot => new GenericRoot(paramDefs, bodyDef, $, $, null, alias)

export type genericParamNames<params extends array<GenericParamAst>> = {
	[i in keyof params]: params[i][0]
}

export type genericParamConstraints<params extends array<GenericParamAst>> = {
	[i in keyof params]: params[i][1]
}

export type GenericArgResolutions<
	params extends array<GenericParamAst> = array<GenericParamAst>
> = {
	[i in keyof params as params[i & `${number}`][0]]: BaseRoot
}

export class LazyGenericBody<
	argResolutions = {},
	returns = unknown
> extends Callable<(args: argResolutions) => returns> {}

// paramsDef and bodyDef are read by standalone builds
export class LazyGenericRoot extends Callable<
	() => GenericRoot,
	{ paramsDef: string; bodyDef: unknown }
> {}

export interface GenericAst<
	params extends array<GenericParamAst> = array<GenericParamAst>,
	bodyDef = unknown,
	$ = unknown,
	arg$ = $
> {
	[arkKind]: "generic"
	paramsAst: params
	bodyDef: bodyDef
	$: $
	arg$: arg$
	names: genericParamNames<params>
	t: this
}

const openInstancesByGeneric = new WeakMap<object, number>()
const frozenMemoByGeneric = new WeakMap<object, Record<PropertyKey, unknown>>()

export class GenericRoot<
	params extends array<GenericParamAst> = array<GenericParamAst>,
	bodyDef = unknown
> extends Callable<(...args: { [i in keyof params]: BaseRoot }) => BaseRoot> {
	readonly [arkKind] = "generic"
	declare readonly paramsAst: params
	declare readonly t: GenericAst<params, bodyDef, {}, {}>

	paramDefs: array<GenericParamDef>
	bodyDef: bodyDef
	$: BaseScope
	arg$: BaseScope
	hkt: Hkt.constructor | null
	description: string
	alias: string | undefined
	private instantiations: Record<string, BaseRoot | NodeId> = {}
	// the checks discarded as of when each instantiation's args were queued to
	// be checked, until they pass
	private unchecked: Record<string, number> = {}
	private pendingChecks: Record<string, () => void> = {}

	constructor(
		paramDefs: array<GenericParamDef>,
		bodyDef: bodyDef,
		$: BaseScope,
		arg$: BaseScope,
		hkt: Hkt.constructor | null,
		alias?: string
	) {
		super((...args: any[]) => {
			if (args.length !== this.names.length) {
				return throwParseError(
					writeArgCountMessage(
						this.alias ?? "generic",
						this.names,
						args.map(arg => this.arg$.parse(arg).expression)
					)
				)
			}
			const argNodes = flatMorph(this.names, (i, name) => [
				name,
				this.arg$.parse(args[i])
			]) as GenericArgResolutions<any>
			const argList = this.names.map(name => argNodes[name])
			const key = argList.map(identityOf).join(",")
			if (
				argList.some(
					(arg, i) =>
						!this.constraints[i].isUnknown() &&
						!(isResolvable(arg) && isResolvable(this.constraints[i]))
				)
			) {
				const depth = openInstancesByGeneric.get(this) ?? 0
				return this.arg$.lazilyResolve(
					() => this.instantiate(key, argNodes, depth),
					`${this.id}<${key}>`,
					this.alias ?? "generic",
					argList
				)
			}
			return this.instantiate(key, argNodes)
		})

		this.paramDefs = paramDefs
		this.bodyDef = bodyDef
		this.$ = $
		this.arg$ = arg$
		this.hkt = hkt
		this.description =
			hkt ?
				(new hkt().description ?? `a generic type for ${functionNameOf(hkt)}`)
			:	"a generic type"
		this.alias = alias
		if ($.resolved || !alias) void this.baseInstance
	}

	get id(): NodeId {
		return this.memo("id", () => registerNodeId(this.alias ?? "generic"))
	}

	get baseInstance(): BaseRoot {
		return this.memo(
			"baseInstance",
			() => this(...(this.constraints as any)) as never
		)
	}

	private instantiate(
		key: string,
		argNodes: GenericArgResolutions<any>,
		depth = openInstancesByGeneric.get(this) ?? 0
	): BaseRoot {
		const instantiation = this.instantiations[key]
		if (typeof instantiation === "string") {
			return this.$.node(
				"alias",
				{
					reference: instantiation,
					operator: this.alias ?? "generic",
					operands: this.names.map(name => argNodes[name])
				},
				{ reduced: true }
			)
		}
		// cached before its args' queued check ran, so if that was discarded
		// before it passed, by its own failure or its definition's, nothing
		// would check them again
		if (
			instantiation &&
			(this.unchecked[key] === undefined ||
				this.unchecked[key] === uncheckedDiscards())
		) {
			// whatever asks for it while its args' check is still queued waits on
			// that check too, or it would keep the instantiation if the check
			// failed, or was discarded, for the one that queued it
			if (this.unchecked[key] !== undefined && this.pendingChecks[key])
				queueUnchecked(this.pendingChecks[key])
			$ark.reached?.cached(this.instantiations, key)
			return instantiation
		}
		this.checkArgs(key, argNodes)
		const open = openInstancesByGeneric.get(this) ?? 0
		if (
			Math.max(open, depth) === maxOpenInstantiations ||
			((open || depth) &&
				this.names.reduce(
					(length, name) => length + jsonLengthOf(argNodes[name].json),
					0
				) > maxOpenArgumentsLength)
		) {
			throwParseError(
				writeUnclosedGenericCycleMessage(this.alias ?? this.description)
			)
		}
		const id = registerNodeId(this.alias ?? "generic")
		const mark = $ark.reached?.mark()
		this.instantiations[key] = id
		openInstancesByGeneric.set(this, Math.max(open, depth) + 1)
		try {
			const node =
				this.defIsLazy() ?
					this.arg$.parse(
						this.$.parseReturned(() => this.bodyDef(argNodes), id)
					)
				:	this.$.parse(this.bodyDef, { args: argNodes, id })
			if (inProgress.definitions && node.topAlias)
				delete this.instantiations[key]
			else {
				this.instantiations[key] = node
				$ark.reached?.store(mark, this.instantiations, key)
			}
			return node
		} catch (e) {
			delete this.instantiations[key]
			throw e
		} finally {
			openInstancesByGeneric.set(this, open)
		}
	}

	// throws for an arg outside its parameter's constraint, once aliases still open can be compared
	private checkArgs(key: string, argNodes: GenericArgResolutions<any>): void {
		const deferred: (() => void)[] = []
		for (let i = 0; i < this.names.length; i++) {
			const constraint = this.constraints[i]
			if (constraint.isUnknown()) continue
			const name = this.names[i]
			const arg = argNodes[name]
			const resolvedArg = (argNodes[name] = resolveShallowAliases(arg))
			const resolvedConstraint = resolveShallowAliases(constraint)
			if (resolvedArg.extends(resolvedConstraint)) continue
			const unsatisfied = () =>
				throwParseError(
					writeUnsatisfiedParameterConstraintMessage(
						name,
						constraint.expression,
						arg.expression
					)
				)
			if (isResolutionFinal() || !mayExtend(resolvedArg, resolvedConstraint))
				unsatisfied()
			deferred.push(
				() => resolvedArg.extends(resolvedConstraint) || unsatisfied()
			)
		}
		// cleared only once every arg has passed, so an instantiation cached before
		// one failed here is checked, and fails, each time it's asked for
		if (!deferred.length) {
			delete this.unchecked[key]
			delete this.pendingChecks[key]
			return
		}
		this.unchecked[key] = uncheckedDiscards()
		queueUnchecked(
			(this.pendingChecks[key] = () => {
				for (const check of deferred) check()
				delete this.unchecked[key]
				delete this.pendingChecks[key]
			})
		)
	}

	defIsLazy(): this is GenericRoot<params, LazyGenericBody> {
		return this.bodyDef instanceof LazyGenericBody
	}

	protected memo<name extends keyof this>(
		name: name,
		compute: () => this[name]
	): this[name] {
		if (Object.isExtensible(this)) {
			const value = compute()
			Object.defineProperty(this, name, { value })
			return value
		}
		let cache = frozenMemoByGeneric.get(this)
		if (!cache) frozenMemoByGeneric.set(this, (cache = {}))
		if (name in cache) return cache[name] as this[name]
		return (cache[name] = compute()) as this[name]
	}

	get json(): JsonStructure {
		return this.memo("json", () => ({
			params: this.params.map(param =>
				param[1].isUnknown() ? param[0] : [param[0], param[1].json]
			),
			body: snapshot(this.bodyDef) as never
		}))
	}

	get params(): { [i in keyof params]: [params[i][0], BaseRoot] } {
		return this.memo(
			"params",
			() =>
				this.paramDefs.map(param =>
					typeof param === "string" ?
						[param, intrinsic.unknown]
					:	[param[0], this.$.parseDef(param[1])]
				) as never
		)
	}

	get names(): genericParamNames<params> {
		return this.memo("names", () => this.params.map(e => e[0]) as never)
	}

	get constraints(): { [i in keyof params]: BaseRoot } {
		return this.memo("constraints", () => this.params.map(e => e[1]) as never)
	}

	get internal(): this {
		return this
	}

	get byId(): Record<string, BaseNode> {
		return this.baseInstance.internal.byId
	}

	get references(): BaseNode[] {
		return this.baseInstance.internal.references
	}
}

export type genericParamSchemasToAst<
	schemas extends readonly GenericParamDef[]
> = {
	[i in keyof schemas]: schemas[i] extends GenericParamDef<infer name> ?
		[name, unknown]
	:	never
}

export type genericHktToConstraints<hkt extends abstract new () => Hkt> =
	InstanceType<hkt>["constraints"]

export type GenericRootParser = <
	const paramsDef extends readonly GenericParamDef[]
>(
	...params: paramsDef
) => GenericRootBodyParser<genericParamSchemasToAst<paramsDef>>

export type GenericRootBodyParser<params extends array<GenericParamAst>> = {
	<const body>(body: RootSchema): GenericRoot<params, body>

	<hkt extends Hkt.constructor>(
		instantiateDef: LazyGenericBody<GenericArgResolutions<params>>,
		hkt: hkt
	): GenericRoot<
		{
			[i in keyof params]: [params[i][0], genericHktToConstraints<hkt>[i]]
		},
		InstanceType<hkt>
	>
}

const maxOpenInstantiations = 100

const maxOpenArgumentsLength = 1_000_000

const mayExtend = (l: BaseRoot, r: BaseRoot): boolean => {
	if (!l.hasAlias && !r.hasAlias) return false
	const intersection = l.intersect(r, false)
	return (
		!(intersection instanceof Disjoint) &&
		isMutuallySimulated(l, intersection, false)
	)
}

// as arktype's writeInvalidGenericArgCountMessage writes it for an
// instantiation in a string, like box<a, b>, which is checked as it's parsed
const writeArgCountMessage = (
	name: string,
	params: array<string>,
	args: array<string>
): string =>
	`${name}<${params.join(", ")}> requires exactly ${params.length} args (got ${
		args.length
	}${args.length === 0 ? "" : `: ${args.join(", ")}`})`

export const writeUnclosedGenericCycleMessage = (name: string): string =>
	`Instantiating ${name} recursed with new arguments more than ${maxOpenInstantiations} times`

export const writeUnsatisfiedParameterConstraintMessage = <
	name extends string,
	constraint extends string,
	arg extends string
>(
	name: name,
	constraint: constraint,
	arg: arg
): writeUnsatisfiedParameterConstraintMessage<name, constraint, arg> =>
	`${name} must be assignable to ${constraint} (was ${arg})`

export type writeUnsatisfiedParameterConstraintMessage<
	name extends string,
	constraint extends string,
	arg extends string
> = `${name} must be assignable to ${constraint} (was ${arg})`
