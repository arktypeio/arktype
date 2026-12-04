import {
	$ark,
	Disjoint,
	defining,
	isNode,
	makeMorph,
	schemaScope,
	type BaseNode,
	type BaseParseContext,
	type BaseRoot,
	type BaseScope,
	type Intersection,
	type JsonSchema,
	type NodeSchema,
	type Predicate,
	type RootSchema,
	type Unit
} from "@ark/schema"
import {
	cached,
	hashOf,
	hasOwn,
	hasOwnKeys,
	isArray,
	isEmptyObject,
	isNonArray,
	printable,
	throwParseError,
	WeakCache,
	type array,
	type dict
} from "@ark/util"
// installs the engine, which reduces nodes as they're parsed
import "./engine.ts"
import { intersectNodesRoot } from "./intersections.ts"
import { ownKeyPredicates, ownKeysPredicates } from "./toJsonSchema.ts"

interface ReadContext {
	document: unknown
	// draft-07 and earlier ignore the keywords beside a $ref, and have none of
	// the 2019-09 keywords arksets can't read
	dialectBefore2019: boolean
	// 2019-09 and earlier don't define 2020-12's prefixItems or $dynamicRef
	dialectBefore2020: boolean
	// explicit 2020-12 removed draft-07's dependencies keyword
	dialect2020: boolean
	// draft-06 onward replaced draft-04's boolean exclusive bounds with numbers;
	// unversioned schemas still allow booleans for OpenAPI 3.0 compatibility
	numericExclusiveBounds: boolean
	// draft-04 identifies a resource with `id`
	idKey: "$id" | "id"
	documentResource: Resource
	// the resource whose base URI a $ref resolves against
	resource: Resource
	// indexed the first time a $ref isn't a JSON Pointer
	resourcesByUri: Record<string, Resource> | undefined
	resolvedRefs: Map<Resource, Map<string, RefTarget>>
	rootsByRef: Record<string, BaseRoot>
	refsBeingRead: string[]
	// refs entered since descending into a child value, mapped to ctx.inPredicate
	// at entry, to reject shallow cycles through combinators/predicates
	shallowRefPredDepth: Map<string, number>
	shallowEdgesByRef: Record<string, { plain: Set<string>; pred: Set<string> }>
	shallowBackEdgesByRef: Record<string, Set<string>>
	currentRef: string | undefined
	inPredicate: number
	refInPredicate: number
	// JS object stack within the current $ref frame, to reject circular objects
	reading: Set<object>
	depth: number
	// a cyclic ref is named by its target, so it prints alike in any history
	cyclesByRef: Record<string, BaseParseContext>
	cycleNames: Set<string>
}

interface Dialect {
	dialectBefore2019: boolean
	dialectBefore2020: boolean
	dialect2020: boolean
	numericExclusiveBounds: boolean
	idKey: "$id" | "id"
}

interface Resource {
	schema: unknown
	uri: string
	dialect: Dialect
}

const dialectOf = ($schema: unknown, fallback?: Dialect): Dialect => {
	if (typeof $schema !== "string" && fallback) return fallback
	const s = String($schema)
	const dialectBefore2019 = /draft-0[3-7]/.test(s)
	return {
		dialectBefore2019,
		dialectBefore2020: dialectBefore2019 || /2019-09/.test(s),
		dialect2020: /2020-12/.test(s),
		numericExclusiveBounds: /draft-0[67]|2019-09|2020-12/.test(s),
		idKey: /draft-0[34]/.test(s) ? "id" : "$id"
	}
}

const setResource = (ctx: ReadContext, resource: Resource): void => {
	ctx.resource = resource
	ctx.dialectBefore2019 = resource.dialect.dialectBefore2019
	ctx.dialectBefore2020 = resource.dialect.dialectBefore2020
	ctx.dialect2020 = resource.dialect.dialect2020
	ctx.numericExclusiveBounds = resource.dialect.numericExclusiveBounds
	ctx.idKey = resource.dialect.idKey
}

// what a JSON Schema accepts can't depend on configure(). The scope pins the
// option it can, and the nodes written here state the global-only ones
// (onUndeclaredKey, numberAllowsNaN, numberAllowsInfinity) themselves: a scope
// can't set those, and a node rebuilt in another scope, e.g. by an
// intersection with an arktype Type, would otherwise take that scope's
const jsonSchemaScope = /* @__PURE__ */ cached((): BaseScope => {
	const $ = schemaScope(
		{},
		{ name: "jsonSchema", exactOptionalPropertyTypes: true }
	)
	$.export()
	return $
})

const jsonSchemaRoot = (schema: RootSchema): BaseRoot =>
	jsonSchemaScope().schema(schema)

const jsonSchemaNode: BaseScope["node"] = (kind, schema, opts) =>
	jsonSchemaScope().node(kind, schema, opts)

// a number JSON Schema reads is finite, whatever configure() says
const numberDomain = {
	domain: "number",
	numberAllowsNaN: false,
	numberAllowsInfinity: false
} as const

// deep enough for real schemas (100-200+ levels) without risking a JS stack overflow
const maxReadDepth = 512
// a const or enum value nests a node per level, starting over at whatever depth
// of schema holds it. Printing or serializing a Type recurses through each
// node, and V8's default stack overflows its `.json` past about 175 levels of
// arrays, so a budget of 1024 accepted values whose Type then threw a
// RangeError for `.expression`, `.json` or its first uncompiled check. A
// default or example is only checked for depth and cycles, on the same budget
const maxValueDepth = 64

export const readJsonSchema = (
	schema: JsonSchema.Input,
	document: JsonSchema.Input = schema
): BaseRoot => {
	const documentDialect = dialectOf(
		isJsonSchemaObject(document) ? (document as dict).$schema : undefined
	)
	const documentResource: Resource = {
		schema: document,
		uri: documentUri,
		dialect: documentDialect
	}
	const ctx: ReadContext = {
		document,
		...documentDialect,
		documentResource,
		resource: documentResource,
		resourcesByUri: undefined,
		resolvedRefs: new Map(),
		rootsByRef: {},
		refsBeingRead: [],
		shallowRefPredDepth: new Map(),
		shallowEdgesByRef: {},
		shallowBackEdgesByRef: {},
		currentRef: undefined,
		inPredicate: 0,
		refInPredicate: 0,
		reading: new Set(),
		depth: 0,
		cyclesByRef: {},
		cycleNames: new Set()
	}
	const id = idOf(document, ctx)
	if (id !== undefined) documentResource.uri = resolveUri(id, documentUri, "#")
	try {
		const root = defining(() => read(schema, "#", ctx))
		const finalized = jsonSchemaScope().fin(root)
		// resolve cyclic refs that may only be reachable inside predicate closures
		// (not/if/oneOf) so shallow resolution cycles throw at definition time
		for (const ref in ctx.cyclesByRef) {
			const resolved = ctx.rootsByRef[ref]
			if (resolved?.hasAlias) jsonSchemaScope().fin(resolved, false)
		}
		return finalized
	} finally {
		for (const ref in ctx.cyclesByRef)
			$ark.nodesById.delete(ctx.cyclesByRef[ref].id)
	}
}

const read = (schema: unknown, pointer: string, ctx: ReadContext): BaseRoot => {
	if (typeof schema === "boolean")
		return schema ? $ark.kw.unknown : $ark.kw.never
	if (!isJsonSchemaObject(schema))
		return throwParseError(writeInvalidJsonSchemaMessage(pointer, schema))
	if (ctx.depth >= maxReadDepth)
		return throwParseError(writeMaxDepthMessage(pointer))
	if (ctx.reading.has(schema))
		return throwParseError(writeCircularSchemaMessage(pointer))
	ctx.reading.add(schema)
	ctx.depth++
	const enclosing = ctx.resource
	try {
		const o = schema as dict
		const id = schema === enclosing.schema ? undefined : idOf(o, ctx)
		if (id !== undefined) {
			const parsed = resolveUriParts(
				id,
				enclosing.uri,
				`${pointer}/${ctx.idKey}`
			)
			const dialect = dialectOf(o.$schema, enclosing.dialect)
			const isAnchorId =
				dialect.dialectBefore2019 && isPlainAnchor(parsed.fragment)
			setResource(ctx, {
				schema:
					isAnchorId ?
						parsed.uri === enclosing.uri ?
							enclosing.schema
						:	((ctx.resourcesByUri ??= indexResources(ctx))[parsed.uri]
								?.schema ?? schema)
					:	schema,
				uri: parsed.uri,
				dialect
			})
		}
		for (const k in o) checkKeyword(o, k, pointer, ctx)
		if (o.$ref !== undefined && ctx.dialectBefore2019)
			return readRef(o.$ref as string, pointer, ctx)
		const unknownRoot = $ark.kw.unknown
		let result: BaseRoot = unknownRoot
		if (o.$ref !== undefined) result = readRef(o.$ref as string, pointer, ctx)
		if (o.type !== undefined) {
			const typeConstraint = readType(o)
			result =
				result === unknownRoot ? typeConstraint : (
					intersectRoots(result, typeConstraint)
				)
		}
		if (o.const !== undefined) {
			const c = constRoot(o.const, `${pointer}/const`)
			result = result === unknownRoot ? c : intersectRoots(result, c)
		}
		if (o.enum !== undefined) {
			const items = o.enum as array
			const seen = new Set<object>([items])
			const e = unionOf(
				items.map((v, i) => constRoot(v, `${pointer}/enum/${i}`, 0, seen))
			)
			result = result === unknownRoot ? e : intersectRoots(result, e)
		}
		if (
			o.minimum !== undefined ||
			typeof o.exclusiveMinimum === "number" ||
			o.maximum !== undefined ||
			typeof o.exclusiveMaximum === "number" ||
			o.multipleOf !== undefined
		)
			result = readNumber(o, result)
		if (
			o.minLength !== undefined ||
			o.maxLength !== undefined ||
			o.pattern !== undefined
		)
			result = readString(o, pointer, result)
		if (
			o.items !== undefined ||
			o.prefixItems !== undefined ||
			o.additionalItems !== undefined ||
			o.minItems !== undefined ||
			o.maxItems !== undefined ||
			o.uniqueItems === true ||
			o.contains !== undefined
		)
			result = readArray(o, pointer, ctx, result)
		if (
			o.properties !== undefined ||
			o.patternProperties !== undefined ||
			o.additionalProperties !== undefined ||
			o.required !== undefined ||
			o.propertyNames !== undefined ||
			o.minProperties !== undefined ||
			o.maxProperties !== undefined ||
			o.dependencies !== undefined ||
			o.dependentRequired !== undefined ||
			o.dependentSchemas !== undefined
		)
			result = readObject(o, pointer, ctx, result)
		if (o.allOf !== undefined) {
			for (const branch of readEach(
				o.allOf as array,
				`${pointer}/allOf`,
				ctx
			)) {
				result =
					result === unknownRoot ? branch : intersectRoots(result, branch)
			}
		}
		if (o.anyOf !== undefined) {
			const u = unionOf(
				withShallowPredicate(ctx, () =>
					readEach(o.anyOf as array, `${pointer}/anyOf`, ctx)
				)
			)
			result = result === unknownRoot ? u : intersectRoots(result, u)
		}
		if (o.oneOf !== undefined) {
			const branches = withShallowPredicate(ctx, () =>
				readEach(o.oneOf as array, `${pointer}/oneOf`, ctx)
			)
			const oneOfRoot =
				branchesAreDisjoint(branches) ?
					unionOf(branches)
				:	opaqueRoot(
						["oneOf", idsOf(branches)],
						`exactly one of ${branches.map(expectedOf).join(", ")}`,
						data => branches.filter(branch => branch.allows(data)).length === 1,
						"`oneOf` keyword"
					)
			result =
				result === unknownRoot ? oneOfRoot : intersectRoots(result, oneOfRoot)
		}
		if (o.not !== undefined) {
			const negated = withShallowPredicate(ctx, () =>
				read(o.not, `${pointer}/not`, ctx)
			)
			// { not: {} } is how never is written, so it's read back as never
			const notRoot =
				negated.isUnknown() ?
					$ark.kw.never
				:	opaqueRoot(
						["not", negated.id],
						`other than ${expectedOf(negated)}`,
						data => !negated.allows(data),
						"`not` keyword"
					)
			result =
				result === unknownRoot ? notRoot : intersectRoots(result, notRoot)
		}
		if (o.if !== undefined || o.then !== undefined || o.else !== undefined) {
			const condRoot = readConditional(o, pointer, ctx)
			if (condRoot) {
				result =
					result === unknownRoot ? condRoot : intersectRoots(result, condRoot)
			}
		}
		if (o.type === undefined && o.nullable === true)
			result = unionOf([result, typeRoots().null])
		return withAnnotations(result, o, pointer)
	} finally {
		setResource(ctx, enclosing)
		ctx.depth--
		ctx.reading.delete(schema)
	}
}

const readRef = (ref: string, pointer: string, ctx: ReadContext): BaseRoot => {
	const target = resolveRef(ref, pointer, ctx)
	// refs within the document's own resource are keyed as written
	const key =
		target.resource.uri === documentUri ?
			`#${target.fragment}`
		:	`${target.resource.uri}#${target.fragment}`
	if (ctx.currentRef !== undefined) {
		const edges = (ctx.shallowEdgesByRef[ctx.currentRef] ??= {
			plain: new Set(),
			pred: new Set()
		})
		if (ctx.inPredicate > ctx.refInPredicate) edges.pred.add(key)
		else edges.plain.add(key)
	}
	if (hasOwn(ctx.rootsByRef, key)) {
		if (hasShallowPredicateCycle(key, ctx))
			return throwParseError(writeShallowCycleMessage(ref, pointer))
		const targets = ctx.shallowBackEdgesByRef[key]
		if (targets?.size) {
			for (const active of ctx.shallowRefPredDepth.keys()) {
				const activeTargets = (ctx.shallowBackEdgesByRef[active] ??= new Set())
				for (const t of targets) activeTargets.add(t)
			}
		}
		return ctx.rootsByRef[key]
	}
	// a ref within its own target is a cycle, resolved once that's read
	if (ctx.refsBeingRead.includes(key)) {
		const entryDepth = ctx.shallowRefPredDepth.get(key)
		if (entryDepth !== undefined && ctx.inPredicate > entryDepth)
			return throwParseError(writeShallowCycleMessage(ref, pointer))
		for (const active of ctx.shallowRefPredDepth.keys())
			(ctx.shallowBackEdgesByRef[active] ??= new Set()).add(key)
		ctx.cyclesByRef[key] ??= jsonSchemaScope().openSynthetic(
			cycleNameOf(target, key, ref, pointer, ctx)
		)
		return jsonSchemaScope().lazilyResolve(
			() => ctx.rootsByRef[key],
			ctx.cyclesByRef[key].id
		)
	}
	const enclosing = ctx.resource
	const prevReading = ctx.reading
	const prevRef = ctx.currentRef
	const prevRefInPredicate = ctx.refInPredicate
	setResource(ctx, target.resource)
	ctx.reading = new Set()
	ctx.currentRef = key
	ctx.refInPredicate = ctx.inPredicate
	ctx.refsBeingRead.push(key)
	ctx.shallowRefPredDepth.set(key, ctx.inPredicate)
	try {
		const root = read(target.schema, ref, ctx)
		return (ctx.rootsByRef[key] = root)
	} finally {
		ctx.shallowRefPredDepth.delete(key)
		ctx.refsBeingRead.pop()
		ctx.refInPredicate = prevRefInPredicate
		ctx.currentRef = prevRef
		ctx.reading = prevReading
		setResource(ctx, enclosing)
	}
}

const reachesActiveShallowRef = (
	startKey: string,
	ctx: ReadContext
): boolean => {
	const initial = ctx.shallowBackEdgesByRef[startKey]
	if (!initial?.size) return false
	const seen = new Set<string>()
	const stack = [...initial]
	while (stack.length) {
		const target = stack.pop()!
		if (ctx.shallowRefPredDepth.has(target)) return true
		if (seen.has(target)) continue
		seen.add(target)
		// follow targets that have since finished reading to catch transitive cycles
		if (hasOwn(ctx.rootsByRef, target)) {
			const next = ctx.shallowBackEdgesByRef[target]
			if (next) for (const t of next) if (!seen.has(t)) stack.push(t)
		}
	}
	return false
}

const hasShallowPredicateCycle = (
	startKey: string,
	ctx: ReadContext
): boolean => {
	if (
		ctx.shallowRefPredDepth.size === 0 ||
		!reachesActiveShallowRef(startKey, ctx) ||
		!ctx.shallowEdgesByRef[startKey]
	)
		return false
	const hitsCycle = (target: string, sawPred: boolean): boolean => {
		const entryDepth = ctx.shallowRefPredDepth.get(target)
		return entryDepth !== undefined && (sawPred || ctx.inPredicate > entryDepth)
	}
	const seenPlain = new Set<string>([startKey])
	const seenPred = new Set<string>()
	const queue: [ref: string, sawPred: boolean][] = [[startKey, false]]
	while (queue.length) {
		const [u, sawPred] = queue.shift()!
		const edges = ctx.shallowEdgesByRef[u]
		if (!edges) continue
		for (const v of edges.pred) {
			if (hitsCycle(v, true)) return true
			if (!seenPred.has(v)) {
				seenPred.add(v)
				queue.push([v, true])
			}
		}
		for (const v of edges.plain) {
			if (hitsCycle(v, sawPred)) return true
			if (sawPred) {
				if (!seenPred.has(v)) {
					seenPred.add(v)
					queue.push([v, true])
				}
			} else if (!seenPlain.has(v)) {
				seenPlain.add(v)
				queue.push([v, false])
			}
		}
	}
	return false
}

const validCycleIdentifier = /^[$A-Z_a-z][\w$]*$/

const reservedCycleNames = new Set([
	"this",
	"any",
	"void",
	"keyof",
	"typeof",
	"instanceof",
	"isNonArray",
	"hasOwnKeys"
])

const isReservedCycleName = (name: string): boolean => {
	if (reservedCycleNames.has(name) || name in Object.prototype) return true
	const $ = jsonSchemaScope()
	return (
		hasOwn($.res, name) ||
		hasOwn($.ambient, name) ||
		($ark.kw !== undefined && hasOwn($ark.kw, name))
	)
}

const cycleDefNameOf = (
	fragment: string,
	ref: string,
	pointer: string
): string | undefined => {
	if (!fragment.startsWith("/")) return
	const segments = fragment.split("/").slice(1)
	const len = segments.length
	const inDefs =
		(len >= 2 &&
			(segments[len - 2] === "$defs" || segments[len - 2] === "definitions")) ||
		(len >= 3 &&
			segments[len - 3] === "components" &&
			segments[len - 2] === "schemas")
	if (!inDefs) return
	const decoded = decodePointerSegment(
		segments[len - 1],
		ref,
		`${pointer}/$ref`
	)
	return validCycleIdentifier.test(decoded) && !isReservedCycleName(decoded) ?
			decoded
		:	undefined
}

const cycleNameOf = (
	target: RefTarget,
	key: string,
	ref: string,
	pointer: string,
	ctx: ReadContext
): string => {
	const candidate = cycleDefNameOf(target.fragment, ref, pointer)
	if (candidate) {
		let name = candidate
		for (
			let suffix = 2;
			ctx.cycleNames.has(name) || isReservedCycleName(name);
			suffix++
		)
			name = `${candidate}${suffix}`
		ctx.cycleNames.add(name)
		return name
	}
	const fallback = `synthetic${hashOf(`${key}\n${printable(target.schema)}`)}`
	ctx.cycleNames.add(fallback)
	return fallback
}

const withShallowPredicate = <t>(ctx: ReadContext, read: () => t): t => {
	ctx.inPredicate++
	try {
		return read()
	} finally {
		ctx.inPredicate--
	}
}

const withChildValue = <t>(ctx: ReadContext, read: () => t): t => {
	if (
		ctx.shallowRefPredDepth.size === 0 &&
		ctx.currentRef === undefined &&
		ctx.inPredicate === 0 &&
		ctx.refInPredicate === 0
	)
		return read()
	const prevShallowRefPredDepth = ctx.shallowRefPredDepth
	const prevRef = ctx.currentRef
	const prevInPredicate = ctx.inPredicate
	const prevRefInPredicate = ctx.refInPredicate
	ctx.shallowRefPredDepth = new Map()
	ctx.currentRef = undefined
	ctx.inPredicate = 0
	ctx.refInPredicate = 0
	try {
		return read()
	} finally {
		ctx.shallowRefPredDepth = prevShallowRefPredDepth
		ctx.currentRef = prevRef
		ctx.inPredicate = prevInPredicate
		ctx.refInPredicate = prevRefInPredicate
	}
}

interface RefTarget {
	schema: unknown
	// the resource enclosing the target, against which its own refs resolve
	resource: Resource
	fragment: string
}

const resolveRef = (
	ref: string,
	pointer: string,
	ctx: ReadContext
): RefTarget => {
	let byRef = ctx.resolvedRefs.get(ctx.resource)
	const cachedTarget = byRef?.get(ref)
	if (cachedTarget) return cachedTarget
	const target = resolveRefUncached(ref, pointer, ctx)
	if (!byRef) ctx.resolvedRefs.set(ctx.resource, (byRef = new Map()))
	byRef.set(ref, target)
	return target
}

const resolveRefUncached = (
	ref: string,
	pointer: string,
	ctx: ReadContext
): RefTarget => {
	const refPointer = `${pointer}/$ref`
	if (ref === "#" || ref.startsWith("#/"))
		return resolvePointer(ref, ref.slice(1), ctx.resource, refPointer, ctx)
	ctx.resourcesByUri ??= indexResources(ctx)
	let uri: URL
	try {
		uri = new URL(ref, ctx.resource.uri)
	} catch {
		return throwParseError(writeUnresolvableRefMessage(ref, refPointer))
	}
	const fragment = uri.hash.slice(1)
	uri.hash = ""
	const resource = ctx.resourcesByUri[uri.href]
	if (isPlainAnchor(fragment)) {
		const anchored = ctx.resourcesByUri[`${uri.href}#${fragment}`]
		if (anchored) {
			return {
				schema: anchored.schema,
				resource: resource ?? anchored,
				fragment
			}
		}
		return throwParseError(
			resource ?
				writeUnresolvableRefMessage(ref, refPointer)
			:	writeUnsupportedRefMessage(ref, refPointer)
		)
	}
	if (!resource)
		return throwParseError(writeUnsupportedRefMessage(ref, refPointer))
	return resolvePointer(ref, fragment, resource, refPointer, ctx)
}

// segments are percent-decoded, then unescaped (RFC 6901)
const resolvePointer = (
	ref: string,
	fragment: string,
	from: Resource,
	refPointer: string,
	ctx: ReadContext
): RefTarget => {
	let resource = from
	const target = fragment
		.split("/")
		.slice(1)
		.reduce((target, segment) => {
			if (target !== resource.schema) {
				const id = idOf(target, resource.dialect)
				if (id !== undefined) {
					const parsed = resolveUriParts(id, resource.uri, ref)
					const dialect = dialectOf(
						isJsonSchemaObject(target) ? (target as dict).$schema : undefined,
						resource.dialect
					)
					const isAnchorId =
						dialect.dialectBefore2019 && isPlainAnchor(parsed.fragment)
					resource = {
						schema:
							isAnchorId ?
								parsed.uri === resource.uri ?
									resource.schema
								:	((ctx.resourcesByUri ??= indexResources(ctx))[parsed.uri]
										?.schema ?? target)
							:	target,
						uri: parsed.uri,
						dialect
					}
				}
			}
			const key = decodePointerSegment(segment, ref, refPointer)
			return (
					typeof target === "object" && target !== null && hasOwn(target, key)
				) ?
					(target as dict)[key]
				:	throwParseError(writeUnresolvableRefMessage(ref, refPointer))
		}, from.schema)
	return { schema: target, resource, fragment }
}

const decodePointerSegment = (
	segment: string,
	ref: string,
	refPointer: string
): string => {
	let decoded: string
	try {
		decoded = decodeURIComponent(segment)
	} catch {
		// a malformed escape like %ZZ names no key
		return throwParseError(writeUnresolvableRefMessage(ref, refPointer))
	}
	return decoded.replace(/~1/g, "/").replace(/~0/g, "~")
}

// the base URI of a document without an absolute $id
const documentUri = "arksets:/document"

// the $id that starts a new resource. One that's only a fragment is an anchor.
const idOf = (schema: unknown, dialect: Dialect): string | undefined => {
	if (!isJsonSchemaObject(schema)) return
	const o = schema as dict
	if (o.$ref !== undefined && dialect.dialectBefore2019) return
	const id = o[dialect.idKey]
	return typeof id === "string" && id[0] !== "#" ? id : undefined
}

type ParsedUri = {
	uri: string
	fragment: string
}

const isPlainAnchor = (fragment: string): boolean =>
	fragment !== "" && fragment[0] !== "/"

const resolveUri = (id: string, base: string, pointer: string): string =>
	resolveUriParts(id, base, pointer).uri

const resolveUriParts = (
	id: string,
	base: string,
	pointer: string
): ParsedUri =>
	parseUri(id, base) ??
	throwParseError(writeInvalidKeywordMessage(pointer, "a URI reference", id))

const parseUri = (id: string, base: string): ParsedUri | undefined => {
	try {
		const parsed = new URL(id, base)
		const fragment = parsed.hash.slice(1)
		parsed.hash = ""
		return { uri: parsed.href, fragment }
	} catch {
		return
	}
}

// every resource by its URI, and every anchored schema by its resource's URI and anchor
const indexResources = (ctx: ReadContext): Record<string, Resource> => {
	const resourcesByUri: Record<string, Resource> = {
		[ctx.documentResource.uri]: ctx.documentResource
	}
	const visited = new Set<unknown>()
	const visit = (
		schema: unknown,
		enclosing: Resource,
		pointer: string,
		depth: number
	): void => {
		if (!isJsonSchemaObject(schema) || visited.has(schema)) return
		if (depth >= maxReadDepth) throwParseError(writeMaxDepthMessage(pointer))
		visited.add(schema)
		const o = schema as dict
		const id = schema === ctx.document ? undefined : idOf(o, enclosing.dialect)
		// an invalid $id throws where it's read
		const parsed = id === undefined ? undefined : parseUri(id, enclosing.uri)
		const dialect =
			parsed === undefined ?
				enclosing.dialect
			:	dialectOf(o.$schema, enclosing.dialect)
		const isAnchorId =
			parsed !== undefined &&
			dialect.dialectBefore2019 &&
			isPlainAnchor(parsed.fragment)
		const baseResource = isAnchorId ? resourcesByUri[parsed.uri] : undefined
		const resource: Resource =
			parsed === undefined ? enclosing : (
				{
					schema:
						baseResource?.schema ??
						(isAnchorId && parsed.uri === enclosing.uri ?
							enclosing.schema
						:	schema),
					uri: parsed.uri,
					dialect
				}
			)
		if (parsed !== undefined && !isAnchorId)
			resourcesByUri[parsed.uri] = resource
		for (const anchor of anchorsOf(
			o,
			resource.dialect,
			schema === ctx.document ? documentUri : enclosing.uri
		)) {
			resourcesByUri[`${resource.uri}#${anchor}`] = {
				schema,
				uri: resource.uri,
				dialect: resource.dialect
			}
		}
		// a keyword's value is checked only where it's read, so one here may be invalid
		for (const k in o) {
			if (
				(resource.dialect.dialectBefore2019 && keywordsFrom2019.has(k)) ||
				(resource.dialect.dialectBefore2020 && k === "prefixItems") ||
				(resource.dialect.dialect2020 && k === "dependencies")
			)
				continue
			const kind = keywordValueKinds[k]
			const keyPointer = `${pointer}/${escapePointer(k)}`
			if (kind === "schema") visit(o[k], resource, keyPointer, depth + 1)
			else if (kind === "items" || kind === "schemas" || kind === "branches") {
				if (isArray(o[k])) {
					for (let i = 0; i < o[k].length; i++)
						visit(o[k][i], resource, `${keyPointer}/${i}`, depth + 1)
				} else visit(o[k], resource, keyPointer, depth + 1)
			} else if (
				(kind === "schemasByKey" || kind === "dependencies") &&
				isJsonSchemaObject(o[k])
			) {
				for (const [subKey, v] of Object.entries(o[k])) {
					visit(
						v,
						resource,
						`${keyPointer}/${escapePointer(subKey)}`,
						depth + 1
					)
				}
			}
		}
		// an OpenAPI document's schemas
		if (schema === ctx.document && isJsonSchemaObject(o.components)) {
			const { schemas } = o.components as dict
			if (isJsonSchemaObject(schemas)) {
				for (const [subKey, v] of Object.entries(schemas)) {
					visit(
						v,
						resource,
						`${pointer}/components/schemas/${escapePointer(subKey)}`,
						depth + 1
					)
				}
			}
		}
	}
	visit(ctx.document, ctx.documentResource, "#", 0)
	return resourcesByUri
}

// before 2019-09, an anchor is a fragment-only id or the fragment of a URI id
const anchorsOf = (o: dict, dialect: Dialect, baseUri: string): string[] => {
	if (o.$ref !== undefined && dialect.dialectBefore2019) return []
	const id = o[dialect.idKey]
	const idFragment =
		typeof id === "string" && (id[0] === "#" || dialect.dialectBefore2019) ?
			parseUri(id, baseUri)?.fragment
		:	undefined
	const idAnchor =
		idFragment && isPlainAnchor(idFragment) ? idFragment : undefined
	return [o.$anchor, o.$dynamicAnchor, idAnchor].filter(
		(anchor): anchor is string => typeof anchor === "string" && !!anchor
	)
}

// OpenAPI 3.0's nullable adds null to the type beside it, as ajv reads it: the
// schema's other keywords still apply, so an enum or const without null, or
// a subschema with a type of its own, still excludes it
const typeNamesOf = (o: dict): array => {
	const names = isArray(o.type) ? o.type : [o.type]
	return o.nullable === true && !names.includes("null") ?
			[...names, "null"]
		:	names
}

const intersectRoots = (l: BaseRoot, r: BaseRoot): BaseRoot =>
	intersectNodesRoot(l, r, jsonSchemaScope()).toNeverIfDisjoint()

const emptyStrings: readonly string[] = []
const emptyRoots: readonly BaseRoot[] = []

const readType = (o: dict): BaseRoot => {
	const roots = typeRoots()
	if (typeof o.type === "string") {
		const base = roots[o.type as JsonSchema.TypeName]
		return o.nullable === true && o.type !== "null" ?
				unionOf([base, roots.null])
			:	base
	}
	const names = typeNamesOf(o)
	if (names.length === 1) return roots[names[0] as JsonSchema.TypeName]
	return unionOf(names.map(name => roots[name as JsonSchema.TypeName]))
}

const readNumber = (o: dict, result: BaseRoot): BaseRoot => {
	let minRule: number | undefined
	let minExclusive = false
	if (o.minimum !== undefined) {
		minRule = o.minimum as number
		minExclusive = o.exclusiveMinimum === true
	}
	if (typeof o.exclusiveMinimum === "number") {
		const ex = o.exclusiveMinimum
		if (
			minRule === undefined ||
			ex > minRule ||
			(ex === minRule && !minExclusive)
		) {
			minRule = ex
			minExclusive = true
		}
	}
	let maxRule: number | undefined
	let maxExclusive = false
	if (o.maximum !== undefined) {
		maxRule = o.maximum as number
		maxExclusive = o.exclusiveMaximum === true
	}
	if (typeof o.exclusiveMaximum === "number") {
		const ex = o.exclusiveMaximum
		if (
			maxRule === undefined ||
			ex < maxRule ||
			(ex === maxRule && !maxExclusive)
		) {
			maxRule = ex
			maxExclusive = true
		}
	}
	if (
		minRule !== undefined &&
		maxRule !== undefined &&
		(minRule > maxRule ||
			(minRule === maxRule && (minExclusive || maxExclusive)))
	)
		return applyOwnType(result, "number", $ark.kw.never)

	let divisor: number | undefined
	let multipleOfPred:
		| { predicate: Predicate<any>; meta: { description: string } }
		| undefined
	if (o.multipleOf !== undefined) {
		const d = o.multipleOf as number
		if (Number.isSafeInteger(d)) divisor = d
		else {
			multipleOfPred = opaque(
				["multipleOf", d],
				`a multiple of ${d}`,
				isDecimalMultipleOf(d),
				"`multipleOf` keyword"
			)
		}
	}

	const minSchema =
		minRule !== undefined ?
			minExclusive ? { rule: minRule, exclusive: true }
			:	minRule
		:	undefined
	const maxSchema =
		maxRule !== undefined ?
			maxExclusive ? { rule: maxRule, exclusive: true }
			:	maxRule
		:	undefined

	// when min < max (or one-sided), bounds cannot be disjoint or collapse to a
	// unit that could conflict with divisor, so all constraints parse in one pass
	if (minRule === undefined || maxRule === undefined || minRule < maxRule) {
		const roots = typeRoots()
		if (result === roots.integer) {
			return jsonSchemaRoot({
				domain: roots.number,
				divisor: divisor ?? 1,
				...(minSchema !== undefined && { min: minSchema }),
				...(maxSchema !== undefined && { max: maxSchema }),
				...(multipleOfPred && { predicate: [multipleOfPred] })
			} as never)
		}
		const constrained = jsonSchemaRoot({
			domain: roots.number,
			...(divisor !== undefined && { divisor }),
			...(minSchema !== undefined && { min: minSchema }),
			...(maxSchema !== undefined && { max: maxSchema }),
			...(multipleOfPred && { predicate: [multipleOfPred] })
		} as never)
		return applyOwnType(result, "number", constrained)
	}

	// minRule === maxRule (inclusive): fold via intersectRoots so unit x divisor
	// disjointness produces never instead of throwing
	const constraints: RootSchema[] = []
	if (minSchema !== undefined) constraints.push({ min: minSchema })
	if (maxSchema !== undefined) constraints.push({ max: maxSchema })
	if (divisor !== undefined) constraints.push({ divisor })
	else if (multipleOfPred) constraints.push({ predicate: [multipleOfPred] })
	return applyOwnType(result, "number", foldOwnType("number", constraints))
}

const readString = (o: dict, pointer: string, result: BaseRoot): BaseRoot => {
	const pattern =
		o.pattern === undefined ? undefined
		: o.pattern instanceof RegExp ? o.pattern
		: patternSchemaOf(o.pattern as string, `${pointer}/pattern`)
	const minLength = o.minLength as number | undefined
	const maxLength = o.maxLength as number | undefined
	const constrained =
		(
			minLength !== undefined &&
			maxLength !== undefined &&
			minLength > maxLength
		) ?
			$ark.kw.never
		:	jsonSchemaRoot({
				domain: $ark.kw.string,
				...(minLength !== undefined && { minLength }),
				...(maxLength !== undefined && { maxLength }),
				...(pattern !== undefined && { pattern: [pattern] })
			} as never)
	return applyOwnType(result, "string", constrained)
}

const readConditional = (
	o: dict,
	pointer: string,
	ctx: ReadContext
): BaseRoot | undefined => {
	if (o.if === undefined || (o.then === undefined && o.else === undefined)) {
		withChildValue(ctx, () => {
			if (o.if !== undefined) read(o.if, `${pointer}/if`, ctx)
			if (o.then !== undefined) read(o.then, `${pointer}/then`, ctx)
			if (o.else !== undefined) read(o.else, `${pointer}/else`, ctx)
		})
		return
	}
	const [condition, consequent, alternative] = withShallowPredicate(ctx, () => [
		read(o.if, `${pointer}/if`, ctx),
		read(o.then ?? true, `${pointer}/then`, ctx),
		read(o.else ?? true, `${pointer}/else`, ctx)
	])
	const ifFeature =
		o.then !== undefined && o.else !== undefined ? "`if`/`then`/`else` keyword"
		: o.then !== undefined ? "`if`/`then` keyword"
		: "`if`/`else` keyword"
	return opaqueRoot(
		["if", idsOf([condition, consequent, alternative])],
		`${expectedOf(consequent)} if ${expectedOf(condition)}, else ${expectedOf(alternative)}`,
		data =>
			condition.allows(data) ?
				consequent.allows(data)
			:	alternative.allows(data),
		ifFeature
	)
}

const readArray = (
	o: dict,
	pointer: string,
	ctx: ReadContext,
	result: BaseRoot
): BaseRoot => {
	if (
		o.prefixItems !== undefined &&
		isArray(o.items) &&
		!ctx.dialectBefore2020
	) {
		return throwParseError(
			writeInvalidKeywordMessage(
				`${pointer}/items`,
				"a schema beside prefixItems",
				o.items
			)
		)
	}
	// draft-07 and 2019-09 list a tuple's elements as items, followed by
	// additionalItems, and ignore 2020-12's prefixItems
	const elementsKey = isArray(o.items) ? "items" : "prefixItems"
	const restKey = elementsKey === "items" ? "additionalItems" : "items"
	const rawElements =
		elementsKey === "prefixItems" && ctx.dialectBefore2020 ?
			undefined
		:	(o[elementsKey] as array | undefined)
	const rawRest = o[restKey]
	let elements: readonly BaseRoot[] = emptyRoots
	let rest: BaseRoot =
		rawRest === undefined || rawRest === true ? $ark.kw.unknown
		: rawRest === false ? $ark.kw.never
		: $ark.kw.unknown
	if (
		(rawElements !== undefined && rawElements.length > 0) ||
		(rawRest !== undefined && typeof rawRest !== "boolean")
	) {
		withChildValue(ctx, () => {
			if (rawElements !== undefined && rawElements.length > 0)
				elements = readEach(rawElements, `${pointer}/${elementsKey}`, ctx)
			if (rawRest !== undefined && typeof rawRest !== "boolean")
				rest = read(rawRest, `${pointer}/${restKey}`, ctx)
		})
	}

	const minItems = o.minItems as number | undefined
	const maxItems = o.maxItems as number | undefined
	const predicates: NodeSchema<"predicate">[] = []
	if (o.uniqueItems === true) {
		predicates.push(
			opaque(
				["uniqueItems"],
				"an array of unique items",
				hasUniqueItems,
				"`uniqueItems` keyword"
			)
		)
	}
	const minContains = (
		ctx.dialectBefore2019 ? 1 : (o.minContains ?? 1)) as number
	const maxContains = (
		ctx.dialectBefore2019 ?
			Number.POSITIVE_INFINITY
		:	(o.maxContains ?? Number.POSITIVE_INFINITY)) as number
	if (o.contains !== undefined) {
		const contained = withChildValue(ctx, () =>
			read(o.contains, `${pointer}/contains`, ctx)
		)
		// any array has at least 0 items that are anything, so that relates as Array
		if (minContains !== 0 || maxContains !== Number.POSITIVE_INFINITY) {
			predicates.push(
				opaque(
					["contains", contained.id, minContains, maxContains],
					minContains === 1 && maxContains === Number.POSITIVE_INFINITY ?
						`an array containing ${expectedOf(contained)}`
					:	`an array with ${describeCount(minContains, maxContains, "item that is", "items that are")} ${expectedOf(contained)}`,
					(data: array) => {
						const count = data.filter(item => contained.allows(item)).length
						return count >= minContains && count <= maxContains
					},
					"`contains` keyword"
				)
			)
		}
	}

	const hasSequence = elements.length > 0 || !rest.isUnknown()
	if (
		!hasSequence &&
		minItems === undefined &&
		maxItems === undefined &&
		predicates.length === 0
	)
		return result

	// common non-tuple typed array with satisfiable length bounds parses in one pass
	if (
		elements.length === 0 &&
		!rest.isNever() &&
		(minItems === undefined || maxItems === undefined || minItems <= maxItems)
	) {
		const constrained = jsonSchemaRoot({
			proto: $ark.kw.Array,
			...(hasSequence && { sequence: { optionals: [], variadic: rest } }),
			...(minItems !== undefined && { minLength: minItems }),
			...(maxItems !== undefined && { maxLength: maxItems }),
			...(predicates.length > 0 && { predicate: predicates })
		} as never)
		return applyOwnType(result, "array", constrained)
	}

	const constraints: RootSchema[] = []
	if (elements.length === 0 && rest.isNever())
		constraints.push({ exactLength: 0 })
	else if (hasSequence) {
		constraints.push({
			sequence:
				rest.isNever() ?
					{ optionals: elements }
				:	{ optionals: elements, variadic: rest }
		})
	}
	if (minItems !== undefined) constraints.push({ minLength: minItems })
	if (maxItems !== undefined) constraints.push({ maxLength: maxItems })
	for (const p of predicates) constraints.push({ predicate: [p] })
	return applyOwnType(result, "array", foldOwnType("array", constraints))
}

type PatternProperty = {
	schema: { rule: string; flags?: "u" }
	matcher: RegExp
	value: BaseRoot
}

const emptyPatterns: readonly PatternProperty[] = []

const readObject = (
	o: dict,
	pointer: string,
	ctx: ReadContext,
	result: BaseRoot
): BaseRoot => {
	const properties = o.properties as dict | undefined
	const patternProperties = o.patternProperties as dict | undefined
	const rawAdditional = o.additionalProperties
	const additional =
		rawAdditional === undefined || rawAdditional === true ? $ark.kw.unknown
		: rawAdditional === false ? $ark.kw.never
		: withChildValue(ctx, () =>
				read(rawAdditional, `${pointer}/additionalProperties`, ctx)
			)
	const patterns: readonly PatternProperty[] =
		patternProperties === undefined ? emptyPatterns : (
			Object.keys(patternProperties).map(source => {
				const patternPointer = `${pointer}/patternProperties/${escapePointer(source)}`
				const schema = patternSchemaOf(source, patternPointer)
				return {
					schema,
					matcher: new RegExp(schema.rule, schema.flags),
					value: withChildValue(ctx, () =>
						read(patternProperties[source], patternPointer, ctx)
					)
				}
			})
		)
	const hasProperties = properties !== undefined
	const isDeclared = (k: string) =>
		(hasProperties && hasOwn(properties, k)) ||
		patterns.some(p => p.matcher.test(k))
	const required = (o.required ?? emptyStrings) as readonly string[]
	const requiredSet = required.length > 2 ? new Set(required) : undefined
	const propKeys = hasProperties ? Object.keys(properties) : emptyStrings
	const structure = {
		required: [] as unknown[],
		optional: [] as unknown[],
		index: (patterns.length > 0 ?
			patterns.map(p => ({
				signature: { domain: "string", pattern: [p.schema] },
				value: p.value
			}))
		:	[]) as unknown[],
		predicate: [] as unknown[],
		// stated, so configure({ onUndeclaredKey }) can't change it
		undeclared: (additional.isNever() ? "reject" : "ignore") as
			| "reject"
			| "ignore",
		// as properties lists them
		order: [] as string[]
	}
	const addKey = (key: string, fromProperties: boolean): boolean => {
		let value: BaseRoot =
			fromProperties ?
				read(
					properties![key],
					`${pointer}/properties/${escapePointer(key)}`,
					ctx
				)
			: patterns.length > 0 && patterns.some(p => p.matcher.test(key)) ?
				$ark.kw.unknown
			:	additional
		// a declared key meets every pattern it matches, else additionalProperties
		for (let i = 0; i < patterns.length; i++) {
			const p = patterns[i]
			if (p.matcher.test(key)) value = intersectRoots(value, p.value)
		}
		const isRequired =
			requiredSet ? requiredSet.has(key) : required.includes(key)
		if (isRequired && value.isNever()) return false
		// a JSON object's properties are its own, but a prop finds a key like
		// toString on Object.prototype. An index signature reads only own keys,
		// and a required one is also checked to be own
		if (key in Object.prototype) {
			addPrototypeKeyConstraint(structure, key, value, isRequired)
			return true
		}
		structure.order.push(key)
		if (isRequired) structure.required.push({ key, value })
		else structure.optional.push({ key, value })
		return true
	}
	if (propKeys.length > 0) {
		const ok = withChildValue(ctx, () => {
			for (let i = 0; i < propKeys.length; i++)
				if (!addKey(propKeys[i], true)) return false
			return true
		})
		if (!ok) return applyOwnType(result, "object", $ark.kw.never)
	}
	for (let i = 0; i < required.length; i++) {
		const key = required[i]
		if (hasProperties && hasOwn(properties, key)) continue
		if (!addKey(key, false))
			return applyOwnType(result, "object", $ark.kw.never)
	}
	if (!additional.isNever() && !additional.isUnknown()) {
		if (propKeys.length === 0 && patterns.length === 0)
			structure.index.push({ signature: "string", value: additional })
		else {
			structure.predicate.push(
				opaque(
					[
						"additionalProperties",
						additional.id,
						propKeys,
						patterns.map(p => p.schema)
					],
					`an object whose other properties are ${expectedOf(additional)}`,
					(data: dict) =>
						Object.keys(data).every(
							k => isDeclared(k) || additional.allows(data[k])
						),
					"`additionalProperties` keyword"
				)
			)
		}
	}
	if (
		o.propertyNames !== undefined ||
		o.minProperties !== undefined ||
		o.maxProperties !== undefined ||
		o.dependencies !== undefined ||
		o.dependentRequired !== undefined ||
		o.dependentSchemas !== undefined
	)
		structure.predicate.push(...readKeyPredicates(o, pointer, ctx))
	if (
		!(
			structure.required.length ||
			structure.optional.length ||
			structure.index.length ||
			structure.predicate.length ||
			structure.undeclared === "reject"
		)
	)
		return result
	const constrained = jsonSchemaRoot({
		domain: $ark.kw.object,
		predicate:
			structure.predicate.length > 0 ?
				[notArray(), ...structure.predicate]
			:	[notArray()],
		...(structure.required.length > 0 && { required: structure.required }),
		...(structure.optional.length > 0 && { optional: structure.optional }),
		...(structure.index.length > 0 && { index: structure.index }),
		undeclared: structure.undeclared,
		...(structure.order.length > 0 && { order: structure.order })
	} as never)
	return applyOwnType(result, "object", constrained)
}

// the keywords constraining an object's keys as a whole. One every object
// meets adds no predicate, which would keep it from relating to one without
const readKeyPredicates = (
	o: dict,
	pointer: string,
	ctx: ReadContext
): NodeSchema<"predicate">[] => {
	const predicates: NodeSchema<"predicate">[] = []
	if (o.propertyNames !== undefined) {
		const names = withChildValue(ctx, () =>
			read(o.propertyNames, `${pointer}/propertyNames`, ctx)
		)
		if (!$ark.kw.string.extends(names)) {
			predicates.push(
				opaque(
					["propertyNames", names.id],
					`an object whose keys are ${expectedOf(names)}`,
					(data: dict) => Object.keys(data).every(k => names.allows(k)),
					"`propertyNames` keyword"
				)
			)
		}
	}
	const min = (o.minProperties ?? 0) as number
	const max = (o.maxProperties ?? Number.POSITIVE_INFINITY) as number
	if (min !== 0 || max !== Number.POSITIVE_INFINITY) {
		const countFeature =
			min !== 0 && max !== Number.POSITIVE_INFINITY ?
				"`minProperties`/`maxProperties` keyword"
			: min !== 0 ? "`minProperties` keyword"
			: "`maxProperties` keyword"
		predicates.push(
			opaque(
				["properties", min, max],
				`an object with ${describeCount(min, max, "property", "properties")}`,
				(data: dict) => {
					const count = Object.keys(data).length
					return count >= min && count <= max
				},
				countFeature
			)
		)
	}
	if (
		o.dependencies !== undefined ||
		o.dependentRequired !== undefined ||
		o.dependentSchemas !== undefined
	) {
		const dependencyKeywords =
			ctx.dialectBefore2019 ? (["dependencies"] as const)
			: ctx.dialect2020 ? (["dependentRequired", "dependentSchemas"] as const)
			: (["dependencies", "dependentRequired", "dependentSchemas"] as const)
		for (const keyword of dependencyKeywords) {
			const dependencies = o[keyword] as dict | undefined
			if (!dependencies) continue
			for (const key in dependencies) {
				const dependency = dependencies[key]
				if (isArray(dependency)) {
					if (dependency.length === 0) continue
					predicates.push(
						opaque(
							["dependentRequired", key, dependency],
							`an object with ${dependency.join(", ")} if it has ${key}`,
							(data: dict) =>
								!hasOwn(data, key) ||
								dependency.every(k => hasOwn(data, k as string)),
							`\`${keyword}\` keyword`
						)
					)
				} else {
					const dependent = withShallowPredicate(ctx, () =>
						read(dependency, `${pointer}/${keyword}/${escapePointer(key)}`, ctx)
					)
					if (dependent.isUnknown()) continue
					predicates.push(
						opaque(
							["dependentSchemas", key, dependent.id],
							`${expectedOf(dependent)} if it has ${key}`,
							(data: dict) => !hasOwn(data, key) || dependent.allows(data),
							`\`${keyword}\` keyword`
						)
					)
				}
			}
		}
	}
	return predicates
}

type ConstrainedType = "number" | "string" | "array" | "object"

const foldOwnType = (
	type: ConstrainedType,
	constraints: RootSchema[]
): BaseRoot =>
	constraints.reduce<BaseRoot>(
		(result, constraint) =>
			intersectRoots(
				result,
				jsonSchemaRoot(
					isNode(constraint) ? constraint : (
						{ ...basisOf[type], ...(constraint as object) }
					)
				)
			),
		typeRoots()[type]
	)

// classifies a non-union branch into its exact JSON Schema domain when it is a
// strict subset of that JSON domain (no non-JSON values like NaN/Infinity/Array-as-object)
const jsonDomainOfBranch = (
	node: BaseRoot
): JsonSchema.TypeName | undefined => {
	if (node.is("domain")) {
		if (node.domain === "string") return "string"
		if (node.domain === "number") {
			return !node.numberAllowsNaN && !node.numberAllowsInfinity ?
					"number"
				:	undefined
		}
		return
	}
	if (node.is("unit")) {
		const u = node.unit
		if (typeof u === "string") return "string"
		if (typeof u === "boolean") return "boolean"
		if (u === null) return "null"
		if (typeof u === "number") return Number.isFinite(u) ? "number" : undefined
		return
	}
	if (node.is("proto")) return node.proto === Array ? "array" : undefined
	if (node.is("intersection")) {
		const { basis } = node
		if (!basis) return
		if (basis.is("domain")) {
			if (basis.domain === "string") return "string"
			if (basis.domain === "number") {
				return !basis.numberAllowsNaN && !basis.numberAllowsInfinity ?
						"number"
					:	undefined
			}
			if (basis.domain === "object") {
				return node.inner.predicate?.some(p => p.predicate === isNonArray) ?
						"object"
					:	undefined
			}
			return
		}
		if (basis.is("proto")) return basis.proto === Array ? "array" : undefined
	}
}

// applies a single-domain constraint to `result` without building the 6-branch
// `constrained | unconstrainedBy()[type]` union when `result`'s JSON domains
// are already known
const applyOwnType = (
	result: BaseRoot,
	type: ConstrainedType,
	constrained: BaseRoot
): BaseRoot => {
	if (result.isNever()) return result
	const ownRoot = typeRoots()[type]
	if (result === ownRoot) return constrained
	if (!result.is("union")) {
		const domain = jsonDomainOfBranch(result)
		if (domain === type) return intersectRoots(result, constrained)
		if (domain !== undefined) return result
	} else if (isEmptyObject(result.meta)) {
		const branches = result.branches
		let hasOwnDomain = false
		let allJsonDomains = true
		for (let i = 0; i < branches.length; i++) {
			const d = jsonDomainOfBranch(branches[i])
			if (d === undefined) {
				allJsonDomains = false
				break
			}
			if (d === type) hasOwnDomain = true
		}
		if (allJsonDomains) {
			if (!hasOwnDomain) return result
			const next: BaseRoot[] = []
			for (let i = 0; i < branches.length; i++) {
				const b = branches[i]
				if (jsonDomainOfBranch(b) === type) {
					const narrowed =
						b === ownRoot ? constrained : intersectRoots(b, constrained)
					if (!narrowed.isNever()) next.push(narrowed)
				} else next.push(b)
			}
			return (
				next.length === 0 ? $ark.kw.never
				: next.length === 1 ? next[0]
				: unionOf(next)
			)
		}
	}
	return intersectRoots(result, unionOf([constrained, unconstrainedBy()[type]]))
}

const basisOf = {
	number: { domain: numberDomain },
	string: { domain: "string" },
	array: { proto: Array },
	object: { domain: "object" }
} as const

// pure, so a bundle with only the engine drops the reader
const notArray = /* @__PURE__ */ cached(() => {
	// installs the rule only once a node can carry it
	$ark.sets!.disjointOf = disjointFromArray
	return jsonSchemaNode("predicate", {
		predicate: isNonArray,
		meta: { description: "not an array or function" }
	})
})

// sound since an Array basis checks Array.isArray
const disjointFromArray = (node: BaseNode): Disjoint | undefined => {
	if (!node.is("intersection")) return
	const { proto, predicate } = node.inner
	const nonArray = predicate?.find(node => node.predicate === isNonArray)
	return proto?.proto === Array && nonArray ?
			Disjoint.init("assignability", proto, nonArray.description)
		:	undefined
}

const typeRoots = /* @__PURE__ */ cached(
	(): Record<JsonSchema.TypeName, BaseRoot> => ({
		string: $ark.kw.string,
		number: jsonSchemaRoot(numberDomain),
		integer: jsonSchemaRoot({ domain: numberDomain, divisor: 1 }),
		boolean: $ark.kw.boolean,
		null: $ark.kw.null,
		array: $ark.kw.Array,
		object: jsonSchemaRoot({ domain: "object", predicate: [notArray()] })
	})
)

const otherThan = (...branches: BaseRoot[]) =>
	unionOf([...branches, typeRoots().boolean, typeRoots().null])

// a type's keywords constrain only that type, leaving the other JSON domains
// unconstrained (e.g. { minimum: 5 } allows "foo" but not undefined)
const unconstrainedBy = /* @__PURE__ */ cached(
	(): Record<ConstrainedType, BaseRoot> => {
		const { number, string, array, object } = typeRoots()
		return {
			number: otherThan(string, array, object),
			string: otherThan(number, array, object),
			array: otherThan(number, string, object),
			object: otherThan(number, string, array)
		}
	}
)

type PrototypeKeyTarget = {
	index: unknown[]
	predicate: unknown[]
}

const addPrototypeKeyConstraint = (
	target: PrototypeKeyTarget,
	key: string,
	value: BaseRoot,
	isRequired: boolean
): void => {
	target.index.push({
		signature: {
			domain: "string",
			pattern: [{ rule: `^${escapeRegex(key)}$` }]
		},
		value
	})
	if (isRequired) {
		const pred = opaque(
			["ownKey", key],
			`an object with its own ${key}`,
			(data: dict) => hasOwn(data, key),
			`\`Object.prototype\` key \`${key}\``
		)
		ownKeyPredicates.set(pred.predicate, key)
		target.predicate.push(pred)
	}
}

const decimalParts = (n: number): [coeff: bigint, exp: number] => {
	const s = `${n}`
	const eIndex = s.indexOf("e")
	const mantissa = eIndex === -1 ? s : s.slice(0, eIndex)
	let exp = eIndex === -1 ? 0 : Number(s.slice(eIndex + 1))
	const dot = mantissa.indexOf(".")
	if (dot !== -1) {
		exp -= mantissa.length - dot - 1
		return [BigInt(mantissa.slice(0, dot) + mantissa.slice(dot + 1)), exp]
	}
	return [BigInt(mantissa), exp]
}

// exact decimal divisibility so 0.3 / 0.1 and 1e308 / 0.5 behave without float drift
const isDecimalMultipleOf = (divisor: number): ((data: number) => boolean) => {
	const [sCoeff, sExp] = decimalParts(divisor)
	return (data: number) => {
		if (data === 0) return true
		if (!Number.isFinite(data)) return false
		const [dCoeff, dExp] = decimalParts(data)
		const expDiff = dExp - sExp
		if (expDiff >= 0) {
			if (sCoeff === 1n) return true
			return (dCoeff * 10n ** BigInt(expDiff)) % sCoeff === 0n
		}
		// Number.prototype.toString produces at most 21 significant digits
		if (expDiff < -21) return false
		return dCoeff % (sCoeff * 10n ** BigInt(-expDiff)) === 0n
	}
}

type RequiredPropEntry = {
	key: string
	value: BaseRoot
}

const constObjectRoot = (
	value: object,
	pointer: string,
	depth: number,
	seen: Set<object>
): BaseRoot => {
	const required: RequiredPropEntry[] = []
	const index: unknown[] = []
	const predicate: unknown[] = [notArray()]
	const ownKeys: string[] = []
	for (const [key, v] of Object.entries(value)) {
		const propValue = constRoot(
			v,
			`${pointer}/${escapePointer(key)}`,
			depth,
			seen
		)
		if (key in Object.prototype)
			addPrototypeKeyConstraint({ index, predicate }, key, propValue, true)
		else {
			required.push({ key, value: propValue })
			ownKeys.push(key)
		}
	}
	if (ownKeys.length) {
		const sortedKeys = ownKeys.length > 1 ? [...ownKeys].sort() : ownKeys
		const cacheKey = JSON.stringify(["ownKeys", sortedKeys])
		const predicateFn =
			predicatesByKey.get(cacheKey) ??
			predicatesByKey.set(
				cacheKey,
				makeMorph(hasOwnKeys as never, sortedKeys) as unknown as Predicate
			)
		ownKeysPredicates.add(predicateFn)
		predicate.push({
			predicate: predicateFn,
			meta: {
				description:
					sortedKeys.length === 1 ?
						`an object with its own ${sortedKeys[0]}`
					:	`an object with its own ${sortedKeys.join(", ")}`
			}
		})
	}
	return jsonSchemaRoot({
		domain: "object",
		predicate,
		required,
		...(index.length && { index }),
		undeclared: "reject"
	} as never)
}

const constRoot = (
	value: unknown,
	pointer: string,
	depth = 0,
	seen?: Set<object>
): BaseRoot => {
	if (typeof value !== "object" || value === null)
		return jsonSchemaNode("unit", { unit: value })
	const isArr = isArray(value)
	if (!isArr && !isJsonSchemaObject(value))
		return jsonSchemaNode("unit", { unit: value })
	if (depth >= maxValueDepth)
		return throwParseError(writeMaxDepthMessage(pointer, maxValueDepth))
	seen ??= new Set()
	if (seen.has(value))
		return throwParseError(writeCircularSchemaMessage(pointer))
	seen.add(value)
	try {
		return isArr ?
				jsonSchemaRoot(
					value.length === 0 ?
						{ proto: Array, exactLength: 0 }
					:	{
							proto: Array,
							sequence: {
								prefix: value.map((v, i) =>
									constRoot(v, `${pointer}/${i}`, depth + 1, seen)
								)
							}
						}
				)
			:	constObjectRoot(value, pointer, depth + 1, seen)
	} finally {
		seen.delete(value)
	}
}

// one predicate per keyword and subschemas, so equal reads relate
const predicatesByKey = /* @__PURE__ */ new WeakCache<Predicate>()

// human-readable JSON Schema feature for each opaque predicate, for AOT diagnostics
export const jsonSchemaPredicateKeywords = /* @__PURE__ */ new WeakMap<
	Function,
	string
>()

const opaque = (
	key: unknown[],
	description: string,
	predicate: Predicate<any>,
	feature = `\`${String(key[0])}\` keyword`
): { predicate: Predicate<any>; meta: { description: string } } => {
	const cacheKey = JSON.stringify(key)
	const existing = predicatesByKey.get(cacheKey)
	if (existing) return { predicate: existing, meta: { description } }
	jsonSchemaPredicateKeywords.set(predicate, feature)
	return {
		predicate: predicatesByKey.set(cacheKey, predicate),
		meta: { description }
	}
}

const opaqueRoot = (
	key: unknown[],
	description: string,
	predicate: Predicate,
	feature?: string
): BaseRoot =>
	jsonSchemaRoot({ predicate: [opaque(key, description, predicate, feature)] })

const idsOf = (roots: readonly BaseRoot[]) => roots.map(root => root.id)

// e.g. "at least 1 property" or "exactly 2 items that are"
const describeCount = (
	min: number,
	max: number,
	one: string,
	many: string
): string => {
	const range =
		max === Number.POSITIVE_INFINITY ? `at least ${min}`
		: min === max ? `exactly ${min}`
		: min === 0 ? `at most ${max}`
		: `${min} to ${max}`
	const count = max === Number.POSITIVE_INFINITY ? min : max
	return `${range} ${count === 1 ? one : many}`
}

const readEach = (schemas: array, pointer: string, ctx: ReadContext) =>
	schemas.map((schema, i) => read(schema, `${pointer}/${i}`, ctx))

const unionOf = (roots: readonly BaseRoot[]): BaseRoot =>
	jsonSchemaNode("union", { branches: roots.flatMap(root => root.branches) })

const isPrimitiveUnit = (node: BaseRoot): node is Unit.Node => {
	if (!node.is("unit")) return false
	const u = node.unit
	return (
		typeof u === "string" ||
		typeof u === "boolean" ||
		u === null ||
		(typeof u === "number" && !Number.isNaN(u))
	)
}

const isDiscriminableObjectBranch = (
	branch: BaseRoot
): branch is Intersection.Node =>
	branch.is("intersection") &&
	!branch.hasAlias &&
	branch.basis?.is("domain") === true &&
	branch.basis.domain === "object" &&
	(branch.structure?.required?.length ?? 0) > 0

const branchesAreDisjoint = (branches: BaseRoot[]): boolean => {
	const len = branches.length
	if (len <= 1) return true

	if (len >= 4) {
		// O(N) fast path for oneOf of primitive constants
		let allUnits = true
		const seenUnits = new Set<unknown>()
		for (let i = 0; i < len; i++) {
			const b = branches[i]
			if (!isPrimitiveUnit(b)) {
				allUnits = false
				break
			}
			if (seenUnits.has(b.unit)) return false
			seenUnits.add(b.unit)
		}
		if (allUnits) return true

		// O(N * R) fast path for discriminated oneOf of object variants: if every
		// branch requires the same key with pairwise-disjoint primitive unit values,
		// every pair of branches is guaranteed disjoint without O(N^2) intersections
		let allObjects = true
		for (let i = 0; i < len; i++) {
			if (!isDiscriminableObjectBranch(branches[i])) {
				allObjects = false
				break
			}
		}
		if (allObjects) {
			const objectBranches = branches as Intersection.Node[]
			const firstRequired = objectBranches[0].structure!.required!
			keys: for (let k = 0; k < firstRequired.length; k++) {
				const key = firstRequired[k].key
				const seen = new Set<unknown>()
				for (let i = 0; i < len; i++) {
					const prop = objectBranches[i].structure!.byKey[key]
					if (!prop?.required || prop.value.hasAlias) continue keys
					const units = prop.value.branches
					if (units.length === 0) continue keys
					for (let u = 0; u < units.length; u++) {
						const unitNode = units[u]
						if (!isPrimitiveUnit(unitNode)) continue keys
						if (seen.has(unitNode.unit)) continue keys
						seen.add(unitNode.unit)
					}
				}
				return true
			}
		}
	}

	const $ = jsonSchemaScope()
	for (let i = 0; i < len - 1; i++) {
		const l = branches[i]
		for (let j = i + 1; j < len; j++) {
			if (!(intersectNodesRoot(l, branches[j], $) instanceof Disjoint))
				return false
		}
	}
	return true
}

const expectedOf = (root: BaseRoot): string =>
	typeof root.meta.expected === "string" ? root.meta.expected : root.description

const checkAnnotationValue = (
	value: unknown,
	pointer: string,
	depth = 0,
	seen?: Set<object>
): void => {
	if (typeof value !== "object" || value === null) return
	if (depth >= maxValueDepth)
		throwParseError(writeMaxDepthMessage(pointer, maxValueDepth))
	seen ??= new Set()
	if (seen.has(value)) throwParseError(writeCircularSchemaMessage(pointer))
	seen.add(value)
	try {
		if (isArray(value)) {
			for (let i = 0; i < value.length; i++) {
				if (i in value)
					checkAnnotationValue(value[i], `${pointer}/${i}`, depth + 1, seen)
			}
		} else {
			for (const [key, v] of Object.entries(value)) {
				checkAnnotationValue(
					v,
					`${pointer}/${escapePointer(key)}`,
					depth + 1,
					seen
				)
			}
		}
	} finally {
		seen.delete(value)
	}
}

const withAnnotations = (
	root: BaseRoot,
	o: dict,
	pointer: string
): BaseRoot => {
	if (o.default !== undefined)
		checkAnnotationValue(o.default, `${pointer}/default`)
	if (o.examples !== undefined)
		checkAnnotationValue(o.examples, `${pointer}/examples`)
	let meta: dict | undefined
	for (let i = 0; i < annotationKeys.length; i++) {
		const k = annotationKeys[i]
		const v = o[k]
		if (v !== undefined) (meta ??= {})[k] = v
	}
	if (!meta || root.is("alias")) return root
	// a JSON Schema description is documentation, not an error expectation;
	// keep the structural description as `expected` so errors still name the
	// expected type while `.description` and `toJsonSchema()` preserve it
	if (typeof meta.description === "string") meta.expected = expectedOf(root)
	return root.configure(meta as never, "self")
}

const annotationKeys = [
	"title",
	"description",
	"format",
	"deprecated",
	"default",
	"examples"
] as const

// ajv compiles a pattern with "u", which only these constructs read differently
const flagsOf = (source: string): "u" | undefined => {
	let inClass = false
	for (let i = 0; i < source.length; i++) {
		const char = source[i]
		if (char > "\x7f") return "u"
		if (char === "\\") {
			const escaped = source[++i]
			if (escaped > "\x7f" || "DPSWpu".includes(escaped)) return "u"
		} else if (inClass) inClass = char !== "]"
		else if (char === "[") {
			if (source[i + 1] === "^") return "u"
			inClass = true
		} else if (char === ".") return "u"
	}
}

const patternSchemaOf = (source: string, pointer: string) => {
	try {
		new RegExp(source, "u")
	} catch {
		return throwParseError(
			writeInvalidKeywordMessage(pointer, "a valid pattern", source)
		)
	}
	const flags = flagsOf(source)
	return flags ? { rule: source, flags } : { rule: source }
}

type KeyBudget = {
	remaining: number
}

const canonicalJsonKey = (
	value: unknown,
	seen: Set<object>,
	budget: KeyBudget
): string => {
	if (value === null) return "null"
	switch (typeof value) {
		case "string":
			return JSON.stringify(value)
		case "number":
			return `${value}`
		case "boolean":
			return value ? "true" : "false"
		case "bigint":
			return `${value}n`
		case "undefined":
			return "undefined"
		case "object": {
			if (budget.remaining <= 0) return "..."
			if (seen.has(value)) return "@"
			budget.remaining--
			seen.add(value)
			try {
				if (isArray(value)) {
					const parts: string[] = []
					for (let i = 0; i < value.length; i++) {
						if (budget.remaining <= 0) {
							parts.push(`...(${value.length})`)
							break
						}
						budget.remaining--
						parts.push(canonicalJsonKey(value[i], seen, budget))
					}
					return `[${parts.join(",")}]`
				}
				const keys = Object.keys(value).sort()
				const parts: string[] = []
				for (let i = 0; i < keys.length; i++) {
					if (budget.remaining <= 0) {
						parts.push(`...(${keys.length})`)
						break
					}
					budget.remaining--
					const k = keys[i]
					parts.push(
						`${JSON.stringify(k)}:${canonicalJsonKey((value as dict)[k], seen, budget)}`
					)
				}
				return `{${parts.join(",")}}`
			} finally {
				seen.delete(value)
			}
		}
		default:
			return "?"
	}
}

// O(n) expected: primitives go through a Set (SameValueZero treats -0 and 0
// as equal per JSON Schema; NaN is skipped to match jsonEquals), while objects
// and arrays bucket by canonical sorted-key serialization and verify exact
// jsonEquals within each bucket
const hasUniqueItems = (data: array): boolean => {
	if (data.length <= 1) return true
	let primitives: Set<unknown> | undefined
	let objects: Map<string, unknown[]> | undefined
	let seen: Set<object> | undefined
	for (let i = 0; i < data.length; i++) {
		const item = data[i]
		if (typeof item !== "object" || item === null) {
			if (typeof item === "number" && Number.isNaN(item)) continue
			primitives ??= new Set()
			if (primitives.has(item)) return false
			primitives.add(item)
		} else {
			seen ??= new Set()
			const key = canonicalJsonKey(item, seen, { remaining: 256 })
			objects ??= new Map()
			const bucket = objects.get(key)
			if (bucket) {
				if (bucket.some(other => jsonEquals(item, other))) return false
				bucket.push(item)
			} else objects.set(key, [item])
		}
	}
	return true
}

const jsonEquals = (
	l: unknown,
	r: unknown,
	seen?: Map<object, object>
): boolean => {
	if (l === r) return true
	if (typeof l !== "object" || typeof r !== "object" || !l || !r) return false
	if (seen?.has(l)) return seen.get(l) === r
	seen ??= new Map()
	seen.set(l, r)
	try {
		if (isArray(l) || isArray(r)) {
			if (!isArray(l) || !isArray(r) || l.length !== r.length) return false
			for (let i = 0; i < l.length; i++)
				if (!jsonEquals(l[i], r[i], seen)) return false
			return true
		}
		const lKeys = Object.keys(l)
		return (
			lKeys.length === Object.keys(r).length &&
			lKeys.every(
				k => hasOwn(r, k) && jsonEquals((l as dict)[k], (r as dict)[k], seen)
			)
		)
	} finally {
		seen.delete(l)
	}
}

export const isJsonSchemaObject = (value: unknown): value is object => {
	if (typeof value !== "object" || value === null) return false
	const proto = Object.getPrototypeOf(value)
	return proto === Object.prototype || proto === null
}

const escapePointer = (key: string) =>
	key.replace(/~/g, "~0").replace(/\//g, "~1")

const escapeRegex = (source: string) =>
	source.replace(/[$()*+./?[\\\]^{|}]/g, "\\$&")

const isSchema = (v: unknown) => typeof v === "boolean" || isJsonSchemaObject(v)

const isEvery = (v: unknown, allows: (element: unknown) => boolean) =>
	isArray(v) && v.every(allows)

const isEveryValue = (v: unknown, allows: (value: unknown) => boolean) => {
	if (!isJsonSchemaObject(v)) return false
	for (const k in v) if (hasOwn(v, k) && !allows((v as dict)[k])) return false
	return true
}

const isString = (v: unknown) => typeof v === "string"

const isNumber = (v: unknown): v is number =>
	typeof v === "number" && Number.isFinite(v)

const typeNames: readonly unknown[] = [
	"string",
	"number",
	"integer",
	"boolean",
	"null",
	"array",
	"object"
] satisfies JsonSchema.TypeName[]

const typeNameSet: ReadonlySet<unknown> = new Set(typeNames)

const isUniqueStrings = (v: unknown): boolean => {
	if (!isArray(v)) return false
	const len = v.length
	if (len === 0) return true
	if (len === 1) return typeof v[0] === "string"
	if (len === 2)
		return typeof v[0] === "string" && typeof v[1] === "string" && v[0] !== v[1]
	const seen = new Set<string>()
	for (let i = 0; i < len; i++) {
		const el = v[i]
		if (typeof el !== "string" || seen.has(el)) return false
		seen.add(el)
	}
	return true
}

const keywordValues = {
	number: ["a number", isNumber],
	exclusiveBound: [
		"a number or a boolean",
		v => isNumber(v) || typeof v === "boolean"
	],
	divisor: ["a positive number", v => isNumber(v) && v > 0],
	count: [
		"a non-negative integer",
		v => Number.isInteger(v) && (v as number) >= 0
	],
	string: ["a string", isString],
	pattern: ["a string or RegExp", v => isString(v) || v instanceof RegExp],
	strings: ["an array of strings", v => isEvery(v, isString)],
	keys: ["an array of unique strings", isUniqueStrings],
	boolean: ["a boolean", v => typeof v === "boolean"],
	array: ["an array", isArray],
	schema: ["a schema", isSchema],
	schemas: ["an array of schemas", v => isEvery(v, isSchema)],
	branches: [
		"a non-empty array of schemas",
		v => isEvery(v, isSchema) && (v as array).length > 0
	],
	items: [
		"a schema or an array of schemas",
		v => isSchema(v) || isEvery(v, isSchema)
	],
	schemasByKey: ["an object of schemas", v => isEveryValue(v, isSchema)],
	stringsByKey: [
		"an object of string arrays",
		v => isEveryValue(v, v => isEvery(v, isString))
	],
	dependencies: [
		"an object of schemas or string arrays",
		v => isEveryValue(v, v => isSchema(v) || isEvery(v, isString))
	],
	type: [
		"a type name or an array of type names",
		v =>
			typeof v === "string" ?
				typeNameSet.has(v)
			:	isEvery(v, name => typeNameSet.has(name))
	]
} satisfies Record<string, [expected: string, allows: (v: unknown) => boolean]>

const keywordValueKinds: Record<string, keyof typeof keywordValues> = {
	$ref: "string",
	type: "type",
	enum: "array",
	minimum: "number",
	exclusiveMinimum: "exclusiveBound",
	maximum: "number",
	exclusiveMaximum: "exclusiveBound",
	multipleOf: "divisor",
	minLength: "count",
	maxLength: "count",
	pattern: "pattern",
	title: "string",
	description: "string",
	deprecated: "boolean",
	examples: "array",
	format: "string",
	prefixItems: "schemas",
	items: "items",
	additionalItems: "schema",
	minItems: "count",
	maxItems: "count",
	uniqueItems: "boolean",
	// OpenAPI 3.0
	nullable: "boolean",
	contains: "schema",
	minContains: "count",
	maxContains: "count",
	properties: "schemasByKey",
	required: "keys",
	patternProperties: "schemasByKey",
	additionalProperties: "schema",
	propertyNames: "schema",
	minProperties: "count",
	maxProperties: "count",
	dependentRequired: "stringsByKey",
	dependentSchemas: "schemasByKey",
	dependencies: "dependencies",
	allOf: "branches",
	anyOf: "branches",
	oneOf: "branches",
	not: "schema",
	if: "schema",
	then: "schema",
	else: "schema",
	// checked wherever they are, as a $ref into them reads only its target
	$defs: "schemasByKey",
	definitions: "schemasByKey"
}

// validation keywords introduced in 2019-09, ignored as unknown annotations
// under draft-07 and earlier
const keywordsFrom2019: ReadonlySet<string> = new Set([
	"dependentRequired",
	"dependentSchemas",
	"minContains",
	"maxContains"
])

// keywords from 2019-09 on, which a draft-07 or earlier validator ignores
const unsupportedKeywordsFrom2019: ReadonlySet<string> = new Set([
	"$recursiveRef",
	"unevaluatedItems",
	"unevaluatedProperties"
])

const checkKeyword = (
	o: dict,
	k: string,
	pointer: string,
	ctx: ReadContext
): void => {
	// JSON has no `undefined`, so explicit undefined values on JS schema
	// objects (e.g. optional properties or spreads) are treated as absent,
	// matching JSON.stringify as well as static inference and validation
	if (o[k] === undefined) return
	if (ctx.dialectBefore2019 && keywordsFrom2019.has(k)) return
	if (ctx.dialectBefore2020 && k === "prefixItems") return
	if (ctx.dialect2020 && k === "dependencies") return
	if (
		(unsupportedKeywordsFrom2019.has(k) && !ctx.dialectBefore2019) ||
		(k === "$dynamicRef" && !ctx.dialectBefore2020)
	)
		throwParseError(writeUnsupportedKeywordMessage(`${pointer}/${k}`))
	if (!hasOwn(keywordValueKinds, k)) return
	const kind =
		(
			ctx.numericExclusiveBounds &&
			(k === "exclusiveMinimum" || k === "exclusiveMaximum")
		) ?
			"number"
		:	keywordValueKinds[k]
	const [expected, allows] = keywordValues[kind]
	if (!(allows as (v: unknown) => boolean)(o[k])) {
		throwParseError(
			writeInvalidKeywordMessage(`${pointer}/${k}`, expected, o[k])
		)
	}
	if (k === "nullable") checkNullable(o, pointer)
	else if (
		k === "exclusiveMinimum" &&
		o[k] === true &&
		o.minimum === undefined
	) {
		throwParseError(
			writeExclusiveBoundRequiresBaseMessage(`${pointer}/${k}`, "minimum")
		)
	} else if (
		k === "exclusiveMaximum" &&
		o[k] === true &&
		o.maximum === undefined
	) {
		throwParseError(
			writeExclusiveBoundRequiresBaseMessage(`${pointer}/${k}`, "maximum")
		)
	}
}

// reject the contradiction of nullable: false beside a type that includes null
const checkNullable = (o: dict, pointer: string): void => {
	if (
		o.type !== undefined &&
		o.nullable === false &&
		(isArray(o.type) ? o.type : [o.type]).includes("null")
	)
		throwParseError(writeNonNullableNullMessage(`${pointer}/nullable`))
}

export const writeUnparsableSchemaMessage = (actual: string): string =>
	`Schema must be a Type, a Standard JSON Schema or a JSON Schema (was ${actual})`

export const writeUnreadableStandardSchemaMessage = (
	vendor: string,
	method: "input" | "output",
	cause: unknown
): string =>
	`${vendor}'s ~standard.jsonSchema.${method} threw (${cause instanceof Error ? cause.message : printable(cause)})`

export const writeInvalidJsonSchemaMessage = (
	pointer: string,
	actual: unknown
): string =>
	`JSON Schema at ${pointer} must be an object or a boolean (was ${printable(actual)})`

export const writeInvalidKeywordMessage = (
	pointer: string,
	expected: string,
	actual: unknown
): string => `${pointer} must be ${expected} (was ${printable(actual)})`

export const writeUnsupportedKeywordMessage = (pointer: string): string =>
	`${pointer} can't be read as a set of values`

export const writeUnsupportedRefMessage = (
	ref: string,
	pointer: string
): string =>
	`${pointer} must reference a schema in its own document (was ${ref})`

export const writeUnresolvableRefMessage = (
	ref: string,
	pointer: string
): string => `${pointer} (${ref}) doesn't resolve to a schema in its document`

export const writeNonNullableNullMessage = (pointer: string): string =>
	`${pointer} can't be false beside a type that includes null`

export const writeExclusiveBoundRequiresBaseMessage = (
	pointer: string,
	base: "minimum" | "maximum"
): string => `${pointer} can't be true without ${base}`

export const writeShallowCycleMessage = (
	ref: string,
	pointer: string
): string => `${pointer} has a shallow $ref cycle (${ref})`

export const writeCircularSchemaMessage = (pointer: string): string =>
	`JSON Schema at ${pointer} is circular`

export const writeMaxDepthMessage = (
	pointer: string,
	maxDepth = maxReadDepth
): string =>
	`JSON Schema at ${pointer} exceeds maximum nesting depth of ${maxDepth}`
