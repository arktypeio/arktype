import { Callable, hasDomain, includes } from "arktype/util"
import * as arkregex from "arktype/regex"
import * as arktype from "arktype"
import * as arktypeCodecs from "arktype/codecs"
import * as arktypeGraph from "arktype/graph"
import type { Graph } from "arktype/graph"
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import * as arktypeConfig from "arktype/config"
import type { BaseRoot, GenericRoot } from "arktype/schema"
import type { Generic } from "arktype/internal/generic.ts"
import type {
	IntrospectionMember,
	UnavailableMember,
	Validator
} from "arktype/internal/runtime.ts"
import type { Scope } from "arktype/internal/scope.ts"
import type { TypeParser } from "arktype/internal/type.ts"
import { introspectionMembers } from "arktype/internal/standalone.ts"
import type { ArrayType } from "arktype/internal/variants/array.ts"
import type { BaseType } from "arktype/internal/variants/base.ts"
import type { DateType } from "arktype/internal/variants/date.ts"
import type { NumberType } from "arktype/internal/variants/number.ts"
import type { ObjectType } from "arktype/internal/variants/object.ts"
import type { StringType } from "arktype/internal/variants/string.ts"
import {
	visitorKeys,
	type ArrowFunctionExpression,
	type CallExpression,
	type Class,
	type ClassElement,
	type Function,
	type FunctionBody,
	type ImportDeclaration,
	type ImportSpecifier,
	type JSXOpeningElement,
	type MemberExpression,
	type NewExpression,
	type Node,
	type ObjectPropertyKind,
	type ParamPattern,
	type TSFunctionType,
	type TSInterfaceDeclaration,
	type TSInterfaceHeritage,
	type TSMethodSignature,
	type TaggedTemplateExpression,
	type ThisExpression,
	type TSIntersectionType,
	type TSSignature,
	type TSTupleElement,
	type TSType,
	type TSTypeAnnotation,
	type TSTypeQuery,
	type TSTypeReference,
	type TSTypeParameter,
	type TSTypeAliasDeclaration,
	type Span,
	type VariableDeclarator
} from "oxc-parser"
import { dirname, join } from "node:path"
import { isArkValue } from "./builtins.ts"
import {
	dependencyOf,
	optsIn,
	printablePathOf,
	runsOnArktype,
	type DependencyModes,
	type PackageNamesByDir,
	type PrecompileHost
} from "./host.ts"
import { SourceModule } from "./module.ts"
import {
	declaredIds,
	exportNameOf,
	isOwnEnumSeed,
	isWriteTarget,
	loadedSourceOf,
	unwrapChain,
	operatorOf,
	unwrapExpression,
	walk,
	type Binding,
	type Reference
} from "./scope.ts"
import { isTransparent, runtimeParamsOf } from "./proofs.ts"
import { hasOwn, parseJsonText, parsePackageManifest } from "./util.ts"

export type FunctionNode = Function | ArrowFunctionExpression

interface Reach {
	exact: Set<Node>
	held: Set<Node>
	isReadable: (exported: ImportTarget) => boolean
}

export type ArkExportName =
	| keyof typeof arktype
	| keyof typeof arktypeCodecs
	| keyof typeof arktypeGraph
	| keyof typeof arktypeConfig
	| keyof typeof arkregex

const arktypeNamespacesBySpecifier: Record<string, object> =
	Object.setPrototypeOf(
		{
			arktype,
			"arktype/codecs": arktypeCodecs,
			"arktype/graph": arktypeGraph,
			"arktype/config": arktypeConfig,
			"arktype/regex": arkregex,
			arkregex
		},
		null
	)

export const runtimeExports: Record<string, 1> = Object.setPrototypeOf(
	{
		ArkErrors: 1,
		byAncestorPath: 1,
		byPath: 1,
		firstIssue: 1,
		flatByPath: 1,
		flatMessagesByPath: 1,
		lineOf: 1,
		ParseError: 1,
		regex: 1,
		ToJsonSchemaError: 1,
		Traversal: 1,
		TraversalError: 1
	} satisfies { [name in ArkExportName]?: 1 },
	null
)

// functions reading errors that arktype/runtime doesn't export: messageIn
// writes a locale, which only arktype/i18n can
export const errorReaders: Record<string, 1> = Object.setPrototypeOf(
	{ messageIn: 1 } satisfies { [name in ArkExportName]?: 1 },
	null
)

// configure() runs as a call the build rewrites to pass its fingerprint
export const isRuntimeExport = (name: string): boolean =>
	name in runtimeExports || name === "configure"

const arkExports = new Set(
	Object.values(arktypeNamespacesBySpecifier).flatMap(namespace =>
		Object.entries(namespace).flatMap(([name, value]) =>
			name in runtimeExports ? [] : [value]
		)
	)
)

export const isArkObject = (value: unknown): boolean =>
	isArkValue(value) || value instanceof Callable || arkExports.has(value)

export const runtimeMembers: Record<string, 1> = Object.setPrototypeOf(
	{
		assert: 1,
		allows: 1,
		from: 1,
		withContext: 1,
		traverse: 1,
		tAllows: 1,
		tApply: 1,
		"~standard": 1
	},
	null
)

// the Type members a validator can have, as any other reads undefined
export const validatorMembers: Record<string, 1> = Object.setPrototypeOf(
	{
		meta: 1,
		allows: 1,
		assert: 1,
		traverse: 1,
		from: 1,
		withContext: 1,
		"~standard": 1
	} satisfies Record<
		Exclude<keyof Validator, keyof globalThis.Function | IntrospectionMember>,
		1
	>,
	null
)

// e.g. `assert` or `toString`, which a validator serves, ending a site
export const isValidatorMember = (name: unknown): boolean =>
	typeof name === "string" &&
	(name in validatorMembers || name in Function.prototype)

// documented members a node's content alone decides
export const nodeMembers: Record<string, 1> = Object.setPrototypeOf(
	{
		internal: 1,
		expression: 1,
		description: 1,
		meta: 1,
		assert: 1,
		allows: 1,
		from: 1,
		withContext: 1,
		traverse: 1,
		"~standard": 1,
		t: 1,
		infer: 1,
		inferIn: 1,
		inferOut: 1,
		inferIntrospectableOut: 1,
		toJsonSchema: 1,
		configure: 1,
		describe: 1,
		message: 1,
		label: 1,
		onUndeclaredKey: 1,
		onDeepUndeclaredKey: 1,
		in: 1,
		out: 1,
		encode: 1,
		project: 1,
		at: 1,
		vertex: 1,
		vertices: 1,
		edge: 1,
		brand: 1,
		array: 1,
		optional: 1,
		default: 1,
		filter: 1,
		narrow: 1,
		pipe: 1,
		to: 1,
		select: 1,
		as: 1,
		and: 1,
		or: 1,
		intersect: 1,
		equals: 1,
		ifEquals: 1,
		extends: 1,
		ifExtends: 1,
		overlaps: 1,
		extract: 1,
		exclude: 1,
		distribute: 1,
		atLeastLength: 1,
		atMostLength: 1,
		moreThanLength: 1,
		lessThanLength: 1,
		exactlyLength: 1,
		matching: 1,
		atLeast: 1,
		atMost: 1,
		moreThan: 1,
		lessThan: 1,
		divisibleBy: 1,
		atOrAfter: 1,
		atOrBefore: 1,
		laterThan: 1,
		earlierThan: 1,
		get: 1,
		keyof: 1,
		map: 1,
		merge: 1,
		omit: 1,
		partial: 1,
		pick: 1,
		props: 1,
		readonly: 1,
		required: 1,
		kind: 1,
		inner: 1,
		is: 1,
		assertIs: 1,
		toString: 1
	} satisfies Partial<
		Record<
			Exclude<
				| keyof BaseType
				| keyof Graph
				| keyof StringType
				| keyof NumberType
				| keyof DateType
				| keyof ArrayType<unknown[]>
				| keyof ObjectType
				| Extract<
						keyof BaseRoot,
						"kind" | "inner" | "is" | "assertIs" | "traverse" | "toString"
				  >,
				UnstableArkMember
			>,
			1
		>
	>,
	null
)

// a Scope's members its definitions alone decide, unlike its `name`
export const scopeMembers: Record<string, 1> = Object.setPrototypeOf(
	{
		t: 1,
		config: 1,
		exportedNames: 1,
		aliases: 1,
		internal: 1,
		defineSchema: 1,
		node: 1,
		unit: 1,
		enumerated: 1,
		valueOf: 1,
		instanceOf: 1,
		type: 1,
		match: 1,
		fn: 1,
		declare: 1,
		define: 1,
		generic: 1,
		schema: 1,
		import: 1,
		export: 1,
		resolve: 1
	} satisfies Partial<Record<keyof Scope, 1>>,
	null
)

// a Generic's members its definition alone decides
export const genericMembers: Record<string, 1> = Object.setPrototypeOf(
	{
		t: 1,
		bodyDef: 1,
		params: 1,
		names: 1,
		constraints: 1,
		$: 1,
		arg$: 1,
		internal: 1,
		baseInstance: 1
	} satisfies Partial<
		Record<
			| Exclude<keyof Generic, keyof Object | UnstableArkMember>
			| Extract<keyof GenericRoot, "baseInstance">,
			1
		>
	>,
	null
)

// e.g. `json`, which a standalone build folds at a site of its own
export const isIntrospectedProperty = (name: unknown): boolean =>
	name === "expression" || name === "description" || name === "json"

// what counts nodes or names registry entries, so differs per build
export const unstableArkMembers = {
	__proto__: null,
	id: 1,
	hash: 1,
	innerHash: 1,
	json: 1,
	typeJson: 1,
	innerJson: 1,
	metaJson: 1,
	bareJson: 1,
	toJSON: 1,
	references: 1,
	shallowRefs: 1,
	precompilation: 1
}

type UnstableArkMember = keyof typeof unstableArkMembers

// what a standalone build replaces with an object holding none of its members
export type StandInKind = "Scope" | "Generic"

const kinds = {
	type: 1,
	// a Scope, Module, Generic or method, or what only the build can read
	otherArk: 2,
	// a value arktype didn't create
	data: 4,
	// a function whose call may return a Type
	returnsType: 8,
	// a function whose call may return any arktype value
	returnsArk: 16,
	// data the build lost track of, which may be a Type
	unknown: 32,
	// data whose members the build lost track of, which may hold a Type
	holder: 64,
	// a function whose call may return what the build lost track of
	returnsUnsure: 128,
	// data the build has no source for, like an exported function's parameter
	opaque: 256,
	// data whose members the build has no source for, like one annotated `unknown`
	opaqueHolder: 512,
	// a function whose call may return what the build has no source for
	returnsOpaque: 1024
} as const

type KindBits = number

const anyKind: KindBits =
	kinds.type |
	kinds.otherArk |
	kinds.data |
	kinds.returnsType |
	kinds.returnsArk

const typeMethod: KindBits = kinds.otherArk | kinds.returnsType

// a Generic, which an instantiation reads as a Type
const genericKind: KindBits = kinds.otherArk | kinds.returnsType

const typeParserTypes: Record<string, 1> = Object.setPrototypeOf(
	{
		raw: 1,
		unit: 1,
		enumerated: 1,
		valueOf: 1,
		instanceOf: 1,
		or: 1,
		and: 1,
		merge: 1,
		pipe: 1
	} satisfies Partial<Record<keyof TypeParser, 1>>,
	null
)

// the Types arktype's `type` holds as properties, e.g. `type.string`, so
// `type.string.matching(...)` is a Type and what calling it returns is data,
// rather than a member of a Module, which may be any arktype value. `Record`
// is a Generic, so it isn't one
const typeParserKeywords: Record<string, 1> = Object.setPrototypeOf(
	{
		string: 1,
		number: 1,
		bigint: 1,
		boolean: 1,
		symbol: 1,
		undefined: 1,
		null: 1,
		object: 1,
		unknown: 1,
		false: 1,
		true: 1,
		never: 1,
		arrayIndex: 1,
		Key: 1,
		Array: 1,
		Date: 1
		// a literal without `valueOf` has Object's, which isn't 1
	} satisfies Partial<Record<Exclude<keyof TypeParser, keyof Object>, 1>>,
	null
)

const arkBits: KindBits =
	kinds.type | kinds.otherArk | kinds.returnsType | kinds.returnsArk

const unsure: KindBits = kinds.data | kinds.unknown

const opaque: KindBits = kinds.data | kinds.opaque

const opaqueBits: KindBits = kinds.opaque | kinds.opaqueHolder

const opaqueValueBits: KindBits = opaqueBits | kinds.returnsOpaque

// a literal holding a Type passed to a parameter is a holder
const holderOf = (held: KindBits): KindBits =>
	held & ~(kinds.data | opaqueValueBits) ? kinds.data | kinds.holder
	: held & opaqueValueBits ? opaque
	: kinds.data

const unsureOf = (kind: KindBits): KindBits =>
	kind & (kinds.unknown | kinds.holder) ? unsure
	: kind & opaqueBits ? opaque
	: 0

const lostOf = (kind: KindBits): KindBits =>
	kind & ~(kinds.data | opaqueValueBits) ? unsure
	: kind & opaqueValueBits ? opaque
	: kinds.data

// e.g. `User` in `_unref(User)`, as Vue compiles a script setup binding its template reads
const unrefedOf = (call: CallExpression, module: SourceModule) => {
	const callee = unwrapChain(call.callee)
	const declaration =
		callee.type === "Identifier" ?
			module.scopes.byId.get(callee)?.binding?.declaration
		:	undefined
	const [arg] = call.arguments
	return (
			declaration?.type === "ImportSpecifier" &&
				exportNameOf(declaration.imported) === "unref" &&
				/^(?:vue|@vue\/[\w-]+)$/.test(
					(declaration.parent as ImportDeclaration).source.value
				) &&
				arg?.type !== "SpreadElement"
		) ?
			arg
		:	undefined
}

// what a render function Vue compiles reads a component's script through
const componentContexts: Record<string, 1> = Object.setPrototypeOf(
	{ _ctx: 1, $setup: 1, $data: 1 },
	null
)

const storingMethods: Record<string, 1> = Object.setPrototypeOf(
	{ push: 1, unshift: 1, splice: 1, fill: 1, set: 1, add: 1 },
	null
)

const readingGlobals: Record<string, 1> = Object.setPrototypeOf(
	{
		String: 1,
		Number: 1,
		Boolean: 1,
		isNaN: 1,
		isFinite: 1,
		parseInt: 1,
		parseFloat: 1
	},
	null
)

const readingMembersByGlobal: Record<string, string[]> = Object.setPrototypeOf(
	{
		console: ["log", "info", "warn", "error", "debug", "dir", "table"],
		JSON: ["stringify"],
		Number: ["parseInt", "parseFloat", "isInteger", "isSafeInteger"],
		// not is, which compares identity, as equal Types share one in arktype
		Object: [
			"keys",
			"isFrozen",
			"isSealed",
			"isExtensible",
			"getOwnPropertyNames"
		],
		Array: ["isArray"],
		Error: ["isError"]
	},
	null
)

// how a value holds what the program can change of a value the build read:
// down to `depth` levels, the first `copied` of which it made itself, as
// `{ ...o }` makes one
export interface Held {
	depth: number
	copied: number
}

// e.g. what a rest parameter of a callback holds, which may be anything
// the receiver does
const unbounded: Held = { depth: Infinity, copied: 0 }

// past it, a value is followed as if it were unbounded
const maxDepth = 16

export const heldAs = (depth: number, copied = 0): Held => ({
	depth: depth > maxDepth ? Infinity : depth,
	copied: Math.min(copied, maxDepth)
})

// what a value holds of another: e.g. `o.a` its "element", `list.sort()`
// "self", `list.slice()` a "copy", `Object.entries(o)` "pairs" made for its
// values and a primitive "none"
type Relation = "self" | "element" | "copy" | "pairs" | "none"

const heldThrough = (held: Held, relation: Relation): Held | undefined =>
	relation === "self" ? held
	: relation === "element" ?
		heldAs(held.depth - 1, Math.max(0, held.copied - 1))
	: relation === "copy" ? heldAs(held.depth, Math.max(1, held.copied))
	: relation === "pairs" ? heldAs(held.depth + 1, Math.max(2, held.copied + 1))
	: undefined

// e.g. `[o]` or `{ o }`
const wrapperOf = (held: Held): Held => heldAs(held.depth + 1, held.copied + 1)

// each binding a pattern declares and how it holds what the value
// destructured into it does, or undefined for one the build doesn't follow,
// like a parameter property
const patternHoldingsOf = (
	pattern: Node,
	held: Held
): [id: Node, held: Held][] | undefined => {
	switch (pattern.type) {
		case "Identifier":
			return [[pattern, held]]
		case "AssignmentPattern":
			return patternHoldingsOf(pattern.left, held)
		case "ObjectPattern":
		case "ArrayPattern": {
			const result: [Node, Held][] = []
			const items =
				pattern.type === "ArrayPattern" ?
					pattern.elements
				:	pattern.properties.map(property =>
						property.type === "RestElement" ? property : property.value
					)
			for (const item of items) {
				if (!item) continue
				// e.g. `{ a, ...rest }`, whose rest is a copy
				const holdings =
					item.type === "RestElement" ?
						patternHoldingsOf(item.argument, heldThrough(held, "copy")!)
					:	patternHoldingsOf(item, heldThrough(held, "element")!)
				if (!holdings) return
				result.push(...holdings)
			}
			return result
		}
	}
}

const elementCallback: Relation[] = ["element", "none", "self"]
const reducer: Relation[] = ["element", "element", "none", "self"]
const comparator: Relation[] = ["element", "element"]

// the module an import or a require reads a binding from, and the name it
// reads, "*" for the whole module
const sourceOf = (
	binding: Binding
): [specifier: string, name: string] | undefined => {
	const declaration = binding.declaration
	switch (declaration.type) {
		case "ImportSpecifier":
		case "ImportDefaultSpecifier":
		case "ImportNamespaceSpecifier":
			return [
				(declaration.parent as ImportDeclaration).source.value,
				declaration.type === "ImportSpecifier" ?
					exportNameOf(declaration.imported)
				: declaration.type === "ImportDefaultSpecifier" ? "default"
				: "*"
			]
		case "VariableDeclarator": {
			const init = declaration.init && unwrapExpression(declaration.init)
			const loaded =
				init?.type === "CallExpression" ? loadedSourceOf(init) : undefined
			if (loaded?.type !== "Literal" || typeof loaded.value !== "string") return
			if (declaration.id.type === "Identifier") return [loaded.value, "*"]
			// e.g. `const { register } = require("registry")`
			const property =
				declaration.id.type === "ObjectPattern" ?
					declaration.id.properties.find(
						property =>
							property.type === "Property" && property.value === binding.id
					)
				:	undefined
			const name =
				property?.type === "Property" ? keyNameOf(property) : undefined
			return typeof name === "string" ? [loaded.value, name] : undefined
		}
	}
}

// e.g. `exports` or `module.exports`
const isExportsOf = (node: Node): boolean => {
	node = unwrapExpression(node)
	return (
		(node.type === "Identifier" && node.name === "exports") ||
		(node.type === "MemberExpression" &&
			node.object.type === "Identifier" &&
			node.object.name === "module" &&
			memberNameOf(node) === "exports")
	)
}

// what a CommonJS module exports as `name`, if it does once: e.g.
// `exports.name = value`, `module.exports = { name }` or TypeScript's
// re-export, `Object.defineProperty(exports, "name", { get: () => value })`
const commonExportOf = (
	module: SourceModule,
	name: string
): Node | undefined => {
	const values: Node[] = []
	let isKnown = true
	walk(module.program, node => {
		if (!isKnown) return false
		if (node.type === "CallExpression") {
			const [target, key, descriptor] = node.arguments
			if (!target || !isExportsOf(target)) return true
			if (key?.type !== "Literal" || typeof key.value !== "string")
				return (isKnown = false)
			if (key.value !== name) return true
			const property =
				descriptor?.type === "ObjectExpression" ?
					descriptor.properties.find(
						property =>
							property.type === "Property" &&
							(keyNameOf(property) === "get" || keyNameOf(property) === "value")
					)
				:	undefined
			const value =
				property?.type === "Property" ?
					unwrapExpression(property.value)
				:	undefined
			const exported =
				!value || property!.type !== "Property" ? undefined
				: keyNameOf(property as never) === "value" ? value
				: isFunctionNode(value) ? returnedOf(value)
				: undefined
			if (!exported) return (isKnown = false)
			values.push(exported)
			return true
		}
		if (node.type !== "AssignmentExpression") return true
		const target = unwrapExpression(node.left)
		const value = unwrapExpression(node.right)
		if (
			target.type === "MemberExpression" &&
			isExportsOf(target.object) &&
			memberNameOf(target) === name
		) {
			// e.g. `exports.a = exports.b = void 0`
			if (node.operator !== "=") isKnown = false
			else if (
				!(value.type === "UnaryExpression" && value.operator === "void") &&
				value.type !== "AssignmentExpression"
			)
				values.push(value)
		} else if (isExportsOf(target)) {
			if (node.operator !== "=") isKnown = false
			else if (name === "default") values.push(value)
			// `module.exports = fn` replaces each name it exported
			else if (value.type !== "ObjectExpression") isKnown = false
			else {
				for (const property of value.properties) {
					if (property.type !== "Property") isKnown = false
					else if (keyNameOf(property) === name) values.push(property.value)
				}
			}
		}
		return true
	})
	return isKnown && values.length === 1 ? values[0] : undefined
}

// a method each instance of a class runs, unless one may replace it
const methodIn = (
	cls: Class,
	name: string,
	module: SourceModule
): [FunctionNode, SourceModule] | undefined => {
	let method: FunctionNode | undefined
	for (const element of cls.body.body) {
		if (
			(element.type !== "MethodDefinition" &&
				element.type !== "PropertyDefinition") ||
			element.static ||
			keyNameOf(element) !== name
		)
			continue
		const value = element.value && unwrapExpression(element.value)
		if (
			method ||
			!value ||
			!isFunctionNode(value) ||
			(element.type === "MethodDefinition" && element.kind !== "method")
		)
			return
		method = value
	}
	return method && !replacesMember(cls, name) ? [method, module] : undefined
}

// e.g. `store` read only as `store.add(...)` or `new Store()`, so nothing
// can replace a member its instances run
const readsOnlyMembers = (binding: Binding): boolean =>
	!binding.writes.length &&
	binding.references.every(reference => {
		const [operand, parent] = operatorOf(reference.id)
		return (
			(parent?.type === "MemberExpression" &&
				parent.object === operand &&
				!isWriteTarget(parent)) ||
			(parent?.type === "NewExpression" && parent.callee === operand)
		)
	})

// e.g. `this.add = add` or `Object.assign(this, methods)`
const replacesMember = (cls: Class, name: string): boolean => {
	let result = false
	walk(cls.body, node => {
		if (
			(node.type === "MemberExpression" &&
				node.object.type === "ThisExpression" &&
				memberNameOf(node) === name &&
				isWriteTarget(node)) ||
			((node.type === "CallExpression" || node.type === "NewExpression") &&
				node.arguments.some(arg => arg.type === "ThisExpression"))
		)
			result = true
		return !result
	})
	return result
}

// what a builtin method's result holds of its receiver, and what its
// callback's parameters do, where it takes one
const heldByMethod: Record<string, [result: Relation, callback?: Relation[]]> =
	Object.setPrototypeOf(
		{
			at: ["element"],
			pop: ["element"],
			shift: ["element"],
			find: ["element", elementCallback],
			findLast: ["element", elementCallback],
			// without an initial value, its first element is its accumulator
			reduce: ["element", reducer],
			reduceRight: ["element", reducer],
			sort: ["self", comparator],
			reverse: ["self"],
			fill: ["self"],
			copyWithin: ["self"],
			slice: ["copy"],
			concat: ["copy"],
			splice: ["copy"],
			with: ["copy"],
			toReversed: ["copy"],
			toSpliced: ["copy"],
			values: ["copy"],
			filter: ["copy", elementCallback],
			toSorted: ["copy", comparator],
			entries: ["pairs"],
			// what a callback returns reaches code the build doesn't follow
			map: ["none", elementCallback],
			flatMap: ["none", elementCallback],
			forEach: ["none", elementCallback],
			some: ["none", elementCallback],
			every: ["none", elementCallback],
			findIndex: ["none", elementCallback],
			findLastIndex: ["none", elementCallback],
			includes: ["none"],
			indexOf: ["none"],
			lastIndexOf: ["none"],
			join: ["none"],
			keys: ["none"],
			push: ["none"],
			unshift: ["none"],
			hasOwnProperty: ["none"],
			propertyIsEnumerable: ["none"],
			isPrototypeOf: ["none"],
			toString: ["none"],
			toLocaleString: ["none"],
			valueOf: ["self"],
			get: ["element"],
			has: ["none"],
			// a Date's or RegExp's, which a site reads at run time
			getTime: ["none"],
			toISOString: ["none"],
			toJSON: ["none"],
			test: ["none"],
			exec: ["none"],
			// a TextEncoder's
			encode: ["none"]
		},
		null
	)

// what a global function's result holds of its first argument
const heldByGlobal: Record<string, Relation> = Object.setPrototypeOf(
	{
		"Object.freeze": "self",
		"Object.seal": "self",
		"Object.preventExtensions": "self",
		"Object.values": "copy",
		"Object.entries": "pairs",
		"Object.getOwnPropertyDescriptor": "copy",
		"Object.getOwnPropertyDescriptors": "pairs",
		"Array.from": "copy",
		"Reflect.get": "element"
	},
	null
)

// Object methods that return their first argument unchanged without reflecting on its properties
const identityObjectMethods: Record<string, 1> = Object.setPrototypeOf(
	{
		"Object.freeze": 1,
		"Object.seal": 1,
		"Object.preventExtensions": 1
	},
	null
)

// Object methods that test identity or extensibility without reflecting on properties
const predicateObjectMethods: Record<string, 1> = Object.setPrototypeOf(
	{
		"Object.is": 1,
		"Object.isFrozen": 1,
		"Object.isSealed": 1,
		"Object.isExtensible": 1
	},
	null
)

const nonReflectingObjectMethods: Record<string, 1> = Object.setPrototypeOf(
	{
		is: 1,
		freeze: 1,
		seal: 1,
		preventExtensions: 1,
		isFrozen: 1,
		isSealed: 1,
		isExtensible: 1
	},
	null
)

const mutatingMethods: Record<string, 1> = Object.setPrototypeOf(
	{
		...storingMethods,
		pop: 1,
		shift: 1,
		sort: 1,
		reverse: 1,
		copyWithin: 1,
		delete: 1,
		clear: 1
	},
	null
)

const typeMemberKinds: Record<string, KindBits> = Object.setPrototypeOf(
	{
		in: kinds.type,
		out: kinds.type,
		encode: kinds.type,
		project: typeMethod,
		at: typeMethod,
		vertex: typeMethod,
		vertices: kinds.otherArk,
		edge: typeMethod,
		and: typeMethod,
		or: typeMethod,
		intersect: anyKind,
		merge: typeMethod,
		pipe: typeMethod,
		to: typeMethod,
		narrow: typeMethod,
		filter: typeMethod,
		array: typeMethod,
		as: typeMethod,
		brand: typeMethod,
		configure: typeMethod,
		describe: typeMethod,
		message: typeMethod,
		label: typeMethod,
		onUndeclaredKey: typeMethod,
		onDeepUndeclaredKey: typeMethod,
		keyof: typeMethod,
		get: typeMethod,
		map: typeMethod,
		omit: typeMethod,
		pick: typeMethod,
		partial: typeMethod,
		required: typeMethod,
		readonly: typeMethod,
		extract: typeMethod,
		exclude: typeMethod,
		atLeastLength: typeMethod,
		atMostLength: typeMethod,
		moreThanLength: typeMethod,
		lessThanLength: typeMethod,
		exactlyLength: typeMethod,
		matching: typeMethod,
		atLeast: typeMethod,
		atMost: typeMethod,
		moreThan: typeMethod,
		lessThan: typeMethod,
		divisibleBy: typeMethod,
		atOrAfter: typeMethod,
		atOrBefore: typeMethod,
		laterThan: typeMethod,
		earlierThan: typeMethod,
		optional: anyKind,
		default: anyKind,
		ifEquals: anyKind,
		ifExtends: anyKind,
		equals: anyKind,
		extends: anyKind,
		overlaps: anyKind,
		distribute: anyKind,
		select: anyKind,
		props: anyKind,
		// the Type's node, so a member of a Type's data is data off it too
		internal: kinds.type | kinds.data,
		$: anyKind,
		precompilation: kinds.data
	} satisfies Record<
		UnavailableMember | Exclude<keyof Graph, keyof BaseType>,
		KindBits
	>,
	null
)

// a Type's members that exist only as types, so `typeof User.infer` is data
const inferenceMembers: Record<string, 1> = Object.setPrototypeOf(
	{ t: 1, infer: 1, inferIn: 1, inferOut: 1, inferIntrospectableOut: 1 },
	null
)

const exportKindOf = (name: ArkExportName): KindBits =>
	isRuntimeExport(name) || name in errorReaders ? kinds.data
	: name === "type" || name === "graph" ?
		kinds.otherArk | kinds.returnsType | kinds.returnsArk
	: name === "codec" || name === "project" || name === "fromJsonSchema" ?
		typeMethod
	:	kinds.otherArk | kinds.returnsArk

// e.g. a Type for `T.in`, a method for `T.and`, data for `T.expression`
const memberKindOf = (objectKind: KindBits, name: unknown): KindBits => {
	if (!isArk(objectKind))
		return (objectKind & kinds.data) | unsureOf(objectKind)
	const kind =
		// a Module member's kind is its alias's, whatever its name
		typeof name !== "string" || objectKind & kinds.otherArk ? anyKind
		: (
			isValidatorMember(name) ||
			name in runtimeMembers ||
			name in unstableArkMembers ||
			includes(introspectionMembers, name)
		) ?
			kinds.data
		:	(typeMemberKinds[name] ?? anyKind)
	return kind | (objectKind & kinds.data) | unsureOf(objectKind)
}

const callKindOf = (callee: KindBits): KindBits =>
	(callee & (kinds.type | kinds.data) ? kinds.data : 0) |
	(callee & kinds.returnsType ? kinds.type : 0) |
	(callee & kinds.returnsArk ? anyKind : 0) |
	(callee & kinds.returnsUnsure ? unsure : 0) |
	(callee & kinds.returnsOpaque ? opaque : 0) |
	unsureOf(callee)

const functionKindOf = (returned: KindBits): KindBits =>
	kinds.data |
	(returned & kinds.type ? kinds.returnsType : 0) |
	(returned & (anyKind & ~kinds.type & ~kinds.data) ? kinds.returnsArk : 0) |
	(returned & (kinds.unknown | kinds.holder) ? kinds.returnsUnsure : 0) |
	// e.g. a hook returning `context as State<T>`, whose call is no more
	// lost than what it returns, as one the build follows to the function is
	(returned & opaqueBits ? kinds.returnsOpaque : 0)

export const isArk = (kind: KindBits): boolean =>
	(kind & (kinds.type | kinds.otherArk)) !== 0

export const mayBeOtherArk = (kind: KindBits): boolean =>
	(kind & kinds.otherArk) !== 0

export const mayHoldArk = (kind: KindBits): boolean =>
	(kind & (kinds.holder | kinds.unknown)) !== 0

const isPrimitiveNode = (node: Node): boolean =>
	(node.type === "Literal" && !("regex" in node && node.regex)) ||
	node.type === "TemplateLiteral" ||
	node.type === "UnaryExpression"

// e.g. `{ o, toString() { ... } }`, whose conversion calls a method with what it holds
const isMethodHolder = (node: Node): boolean =>
	node.type === "ObjectExpression" &&
	node.properties.some(
		property =>
			property.type === "Property" &&
			(property.method ||
				property.kind !== "init" ||
				isFunctionNode(unwrapExpression(property.value)))
	)

// a value arktype made, which holds nothing the program writes
const isOnlyArk = (kind: KindBits): boolean =>
	isArk(kind) && (kind & ~arkBits) === 0

// e.g. `"a"` or a Type, which a method can't call back with what it holds
const isReadOnlyArg = (arg: Node, kind: KindBits): boolean =>
	arg.type === "Literal" || arg.type === "TemplateLiteral" || isOnlyArk(kind)

export const isOnlyType = (kind: KindBits): boolean =>
	(kind & (kinds.type | kinds.otherArk | kinds.data)) === kinds.type

const isFactory = (kind: KindBits): boolean =>
	(kind & (kinds.returnsType | kinds.returnsArk)) !== 0

export const mayReturnArk = (kind: KindBits): boolean =>
	isFactory(kind) || (kind & (kinds.returnsUnsure | kinds.returnsOpaque)) !== 0

interface Application {
	fn: FunctionNode
	args: readonly KindBits[]
}

// e.g. `user` of `class { user = type(...) }` or `opts => opts.user`
interface Member {
	owner: Node | Binding
	name: unknown
}

type Key = Binding | FunctionNode | Application | Member

type KindOfKey = (key: Key, module: SourceModule) => KindBits

const anchorOf = (key: Key): Span =>
	"kind" in key ? key.id
	: "args" in key ? key.fn
	: "owner" in key ?
		"type" in key.owner ?
			key.owner
		:	key.owner.id
	:	key

// e.g. `{ t }` from `wrap(A)` with `wrap = t => ({ t })`
interface Located {
	node: Node
	module: SourceModule
	kindOfKey: KindOfKey
}

// the whole program, as a production bundle's scan or --emit reads it
export interface ProgramView {
	ids: readonly string[]
	resolve: (specifier: string, importer: string) => string | undefined
}

// where another module writes a value, or may
export interface Elsewhere {
	node: Node
	module: SourceModule
}

// what holds a value its binding holds, as an alias or a default export
type Holding =
	| { binding: Binding; module: SourceModule; held: Held }
	| { name: "default"; module: SourceModule; held: Held }

// a name a value is exported as, and how it holds the value
type HeldExport = [module: SourceModule, name: string, held: Held]

interface Follow {
	writes: Node[]
	// what holds the binding's value next
	holdings: Holding[]
}

type ImporterEdge =
	// a namespace import's name is "*"
	| { kind: "import"; name: string; binding: Binding; module: SourceModule }
	| { kind: "reexport"; name: string; as: string; module: SourceModule }
	| { kind: "star"; module: SourceModule }
	| { kind: "whole"; module: SourceModule; node: Node }

export type ImportTarget =
	| { kind: "arktype"; name: ArkExportName; value: unknown }
	| { kind: "arktypeNamespace"; specifier: string; value: object }
	| { kind: "binding"; module: SourceModule; binding: Binding; name: string }
	| { kind: "namespace"; module: SourceModule }
	// `name` is what a module exports an expression as, where it isn't its
	// default export: e.g. `exports.a = { b: 1 }`, as tsc writes CommonJS
	| { kind: "expression"; module: SourceModule; node: Node; name?: string }
	| { kind: "json"; id: string; value: unknown; name?: string }
	| { kind: "unresolved"; message: string }
	| { kind: "package"; message: string }

// arktype/runtime's `type` holds only `errors`
const readsRuntimeExport = (
	module: SourceModule,
	specifier: ImportSpecifier
): boolean => {
	const name = exportNameOf(specifier.imported)
	if (name in runtimeExports) return true
	const binding = module.scopes.bindingsById.get(specifier.local)
	return (
		name === "type" &&
		!!binding?.references.every(
			({ id, isWrite }) =>
				!isWrite &&
				id.parent?.type === "MemberExpression" &&
				id.parent.object === id &&
				!id.parent.computed &&
				id.parent.property.name === "errors"
		)
	)
}

export class ModuleGraph {
	host: PrecompileHost
	cwd: string | undefined
	private modulesById: Record<string, SourceModule | ImportTarget> =
		Object.create(null)
	private kindsByKey = new Map<Key, KindBits>()
	private kindsByNode = new Map<Node, KindBits>()
	private localTypesByModule = new WeakMap<
		SourceModule,
		Record<string, LocalType | null>
	>()
	private exportedTypesByModule = new WeakMap<
		SourceModule,
		Map<string, ExportedType>
	>()
	private declaredTypeKinds = new Map<
		LocalType,
		Map<string, KindBits | undefined>
	>()
	// a helper's parameters as one call passes them
	// the .d.ts beside each JS module, or null where its build wrote none
	private declarationsById: Record<string, SourceModule | null> =
		Object.create(null)

	private bindingKindOfKeys = new WeakSet<KindOfKey>()
	private applicationsByFn = new Map<FunctionNode, Map<string, Application>>()
	private membersByOwner = new Map<Node | Binding, Map<unknown, Member>>()
	private resolving = new Set<Node>()
	private heldKindsByNode = new Map<Node, KindBits>()
	private writesByBinding = new WeakMap<Binding, Node[]>()
	// what mayWritesOf finds of each binding by how it holds a value
	private followsByBinding = new WeakMap<Binding, Map<string, Follow>>()
	// where a value reaches code the build doesn't follow, which may write it
	private escapes = new WeakSet<Node>()
	private holdings: Holding[] | undefined
	// how a function's calls are being followed, which its own calls aren't again
	private returning = new WeakMap<FunctionNode, Set<string>>()
	// what each method may write through `this`, by how it holds a value
	private thisWritesByFn = new WeakMap<FunctionNode, Map<string, Node[]>>()
	// each module of a package the build reads only for what a callee may
	// write, or null for one it can't read
	private packageModulesById = new Map<string, SourceModule | null>()
	view: ProgramView | undefined
	private importersById: Map<string, ImporterEdge[]> | undefined
	private elsewhereByHolder = new WeakMap<
		object,
		Map<number | string, Elsewhere | null>
	>()
	private importsById: Record<string, string[]> = Object.create(null)
	private optsInByPackage: Record<string, boolean> = Object.create(null)
	dependencies: DependencyModes
	// where Node runs each dependency as published, as for --emit
	leavesDependencies = false
	private packageNamesByDir: Record<string, string | undefined> =
		Object.create(null)
	private workspaceNamesByDir: PackageNamesByDir = Object.create(null)

	constructor(
		host: PrecompileHost,
		cwd?: string,
		dependencies: DependencyModes = {}
	) {
		this.host = host
		this.cwd = cwd
		this.dependencies = dependencies
	}

	pathOf(id: string): string {
		return this.cwd === undefined ? id : printablePathOf(this.cwd, id)
	}

	add(id: string, source: string, mappings?: string): SourceModule {
		const existing = this.modulesById[id]
		// a program evaluates a module once, so it stays as the graph holds it
		if (existing instanceof SourceModule && existing.source === source)
			return existing
		if (existing) this.forget([id])
		const module = new SourceModule(id, source, this.pathOf(id), mappings)
		this.modulesById[id] = module
		return module
	}

	// modules read again, as each importer read the previous version, so it's
	// evaluated again: the modules it held of them and their importers
	forget(ids: string[]): SourceModule[] {
		const dropped = [...ids]
		for (let i = 0; i < dropped.length; i++) {
			for (const importer in this.importsById) {
				if (
					this.importsById[importer].includes(dropped[i]) &&
					!dropped.includes(importer)
				)
					dropped.push(importer)
			}
		}
		const forgotten: SourceModule[] = []
		for (const droppedId of dropped) {
			delete this.importsById[droppedId]
			const module = this.modulesById[droppedId]
			if (module instanceof SourceModule) forgotten.push(module)
			if (ids.includes(droppedId)) delete this.modulesById[droppedId]
			else if (module instanceof SourceModule) {
				this.modulesById[droppedId] = new SourceModule(
					droppedId,
					module.source,
					module.path
				)
			}
		}
		this.exportedTypesByModule = new WeakMap()
		this.declaredTypeKinds.clear()
		return forgotten
	}

	moduleOf(id: string): SourceModule | ImportTarget {
		return (this.modulesById[id] ??= this.load(id, this.pathOf(id)))
	}

	resolve(
		specifier: string,
		importer: SourceModule,
		isValueImport?: () => boolean
	): ImportTarget | SourceModule {
		if (specifier in arktypeNamespacesBySpecifier) {
			return {
				kind: "arktypeNamespace",
				specifier,
				value: arktypeNamespacesBySpecifier[specifier]
			}
		}
		const id = this.host.resolve(specifier, importer.id, isValueImport)
		if (!id) {
			return {
				kind: "unresolved",
				message: `\`${specifier}\` cannot be resolved from ${importer.path}`
			}
		}
		if (!this.isFollowed(id)) {
			// one defining Types, so the fix is to precompile it with the program
			const [, name] = dependencyOf(id) ?? []
			return {
				kind: "package",
				message:
					!name || !this.importsArktype(id) || this.readsOnlyRuntime(id) ?
						`\`${specifier}\` is a package the build does not read`
					: this.leavesDependencies ?
						`\`${specifier}\` is a package ark emit leaves to Node, though ${specifier === name ? "it" : name} imports arktype`
					:	`\`${specifier}\` is a package the build does not read, though ${specifier === name ? "it" : name} imports arktype`
			}
		}
		const imports = (this.importsById[importer.id] ??= [])
		if (!imports.includes(id)) imports.push(id)
		this.modulesById[id] ??= this.load(id, specifier)
		return this.modulesById[id]
	}

	// e.g. @hono/arktype-validator, reading only `type.errors`
	readsOnlyRuntime(file: string): boolean {
		const source = this.host.readFile(file)
		if (source === undefined) return false
		const module = new SourceModule(file, source, file)
		if (module.parseErrors.length) return false
		let readsOnlyRuntime = true
		walk(module.program, node => {
			if (!readsOnlyRuntime) return false
			const specifier =
				(
					node.type === "ImportDeclaration" ||
					node.type === "ExportNamedDeclaration" ||
					node.type === "ExportAllDeclaration"
				) ?
					node.source
				:	loadedSourceOf(node)
			if (!specifier) return true
			if (
				specifier.type !== "Literal" ||
				typeof specifier.value !== "string" ||
				!/^arktype(?:\/|$)/.test(specifier.value)
			)
				return true
			readsOnlyRuntime =
				node.type === "ImportDeclaration" &&
				(node.importKind === "type" ||
					(specifier.value === "arktype" &&
						node.specifiers.every(
							imported =>
								imported.type === "ImportSpecifier" &&
								(imported.importKind === "type" ||
									readsRuntimeExport(module, imported))
						)))
			return false
		})
		return readsOnlyRuntime
	}

	// an arktype entry other than its runtime, imported or required
	importsArktype(id: string): boolean {
		const source = this.host.readFile(id)
		return (
			source !== undefined &&
			/(?:from|import|require\()\s*["']arktype(?:\/(?!runtime)[^"']*)?["']/.test(
				source
			)
		)
	}

	// outside node_modules, or in a package that opts in or the settings
	// precompile, but not a workspace package the settings run on arktype
	isFollowed(id: string): boolean {
		const [root, name] = dependencyOf(id) ?? []
		const manifestPath = root && join(root, "package.json")
		return root === undefined ?
				!runsOnArktype(id, this.dependencies, this.workspaceNamesByDir)
			:	!this.leavesDependencies &&
					(this.optsInByPackage[root] ??=
						this.dependencies[name!] === "aot" ||
						optsIn(
							this.host.readFile(manifestPath!),
							manifestPath,
							console.warn
						))
	}

	// e.g. `arksets` for a module a workspace links from its source
	packageNameOf(id: string): string | undefined {
		const dir = dirname(id)
		if (dir in this.packageNamesByDir) return this.packageNamesByDir[dir]
		const manifestPath = join(dir, "package.json")
		const manifest = this.host.readFile(manifestPath)
		let name: string | undefined
		if (manifest !== undefined) {
			try {
				name = parsePackageManifest(manifest, manifestPath).name
			} catch {
				// one that doesn't parse names nothing
			}
		}
		return (this.packageNamesByDir[dir] =
			manifest !== undefined ? name
			: dir === dirname(dir) ? undefined
			: this.packageNameOf(dir))
	}

	private load(id: string, specifier: string): SourceModule | ImportTarget {
		const source = this.host.readFile(id)
		if (source === undefined) {
			return {
				kind: "unresolved",
				message: `${this.pathOf(id)} cannot be read`
			}
		}
		if (id.endsWith(".json")) {
			try {
				return {
					kind: "json",
					id,
					value: parseJsonText(source, this.pathOf(id))
				}
			} catch {
				return {
					kind: "unresolved",
					message: `${this.pathOf(id)} is not valid JSON`
				}
			}
		}
		if (!/\.[cm]?[jt]sx?$/.test(id)) {
			return {
				kind: "unresolved",
				message: `\`${specifier}\` is not a JavaScript or TypeScript module`
			}
		}
		return new SourceModule(id, source, this.pathOf(id))
	}

	dependenciesOf(id: string): string[] {
		// a Set iterates in insertion order, entries added as it goes included,
		// and a program read whole reaches thousands
		const result = new Set([id])
		for (const reached of result) {
			for (const dependency of this.importsById[reached] ?? [])
				result.add(dependency)
		}
		return [...result]
	}

	// whether an import's module resolves without asking a bundler
	resolvesLocally(binding: Binding, module: SourceModule): boolean {
		const { parent } = binding.declaration as { parent?: Node }
		if (parent?.type !== "ImportDeclaration") return false
		const target = this.resolve(parent.source.value, module, () => false)
		return target instanceof SourceModule || target.kind !== "unresolved"
	}

	importOf(binding: Binding, module: SourceModule): ImportTarget {
		const declaration = binding.declaration
		const source =
			(
				declaration.type === "ImportSpecifier" ||
				declaration.type === "ImportDefaultSpecifier" ||
				declaration.type === "ImportNamespaceSpecifier"
			) ?
				(declaration.parent as Extract<Node, { type: "ImportDeclaration" }>)
					.source.value
			:	undefined
		if (source === undefined) {
			return {
				kind: "unresolved",
				message: `\`${binding.name}\` is a TypeScript import-equals declaration`
			}
		}
		const target = this.resolve(source, module)
		if (!(target instanceof SourceModule)) {
			if (target.kind === "json") {
				return (
					declaration.type === "ImportNamespaceSpecifier" ?
						{ ...target, name: "*" }
					: declaration.type === "ImportDefaultSpecifier" ?
						{ ...target, name: "default" }
					:	this.jsonExportOf(
							target,
							exportNameOf((declaration as ImportSpecifier).imported)
						)
				)
			}
			return (
					target.kind !== "arktypeNamespace" ||
						declaration.type === "ImportNamespaceSpecifier"
				) ?
					target
				:	arktypeExportOf(
						target,
						declaration.type === "ImportSpecifier" ?
							exportNameOf(declaration.imported)
						:	"default"
					)
		}
		return (
			declaration.type === "ImportNamespaceSpecifier" ?
				{ kind: "namespace", module: target }
			: declaration.type === "ImportDefaultSpecifier" ?
				this.exportOf(target, "default")
			:	this.exportOf(
					target,
					exportNameOf((declaration as ImportSpecifier).imported)
				)
		)
	}

	exportOf(
		module: SourceModule,
		name: string,
		seen = new Set<SourceModule>()
	): ImportTarget {
		const entry = module.scopes.exportsByName[name]
		if (entry) {
			switch (entry.kind) {
				case "binding":
					return entry.binding.kind === "import" ?
							this.importOf(entry.binding, module)
						:	{ kind: "binding", module, binding: entry.binding, name }
				case "expression":
					return { kind: "expression", module, node: entry.node, name }
				case "reexport":
				case "namespace": {
					const target = this.resolve(entry.specifier, module)
					if (!(target instanceof SourceModule)) {
						return (
							target.kind === "arktypeNamespace" && entry.kind === "reexport" ?
								arktypeExportOf(target, entry.name)
							: target.kind === "json" ?
								entry.kind === "namespace" ?
									{ ...target, name: "*" }
								:	this.jsonExportOf(target, entry.name)
							:	target
						)
					}
					return entry.kind === "namespace" ?
							{ kind: "namespace", module: target }
						:	this.exportOf(target, entry.name)
				}
			}
		}
		if (name !== "default" && !seen.has(module)) {
			seen.add(module)
			// a name a package may export is known only if no other module exports it
			let packageExport: ImportTarget | undefined
			for (const specifier of module.scopes.starExports) {
				const target = this.resolve(specifier, module)
				const result =
					target instanceof SourceModule ? this.exportOf(target, name, seen)
					: target.kind === "arktypeNamespace" ? arktypeExportOf(target, name)
					: target.kind === "json" ? this.jsonExportOf(target, name)
					: target.kind === "package" ? target
					: undefined
				if (result?.kind === "package") packageExport ??= result
				else if (result && result.kind !== "unresolved") return result
			}
			if (packageExport) return packageExport
		}
		return {
			kind: "unresolved",
			message:
				module.scopes.isCommonJs ?
					writeUnreadCommonJsMessage(module.path, name)
				:	`${module.path} has no export \`${name}\``
		}
	}

	private jsonExportOf(
		target: Extract<ImportTarget, { kind: "json" }>,
		name: string
	): ImportTarget {
		return (
			name === "default" ? { ...target, name }
			: (
				hasDomain(target.value, "object") &&
				!Array.isArray(target.value) &&
				hasOwn(target.value, name)
			) ?
				{
					kind: "json",
					id: target.id,
					name,
					value: Reflect.get(target.value, name)
				}
			:	{
					kind: "unresolved",
					message: `${this.pathOf(target.id)} has no export \`${name}\``
				}
		)
	}

	arkExportOf(
		reference: Reference,
		module: SourceModule
	): [name: ArkExportName, node: Node] | undefined {
		const binding = reference.binding
		if (binding?.kind !== "import" || reference.isWrite) return
		const target = this.importOf(binding, module)
		if (target.kind === "arktype") return [target.name, reference.id]
		const member = reference.id.parent
		if (
			target.kind !== "arktypeNamespace" ||
			member?.type !== "MemberExpression" ||
			member.object !== reference.id ||
			member.computed
		)
			return
		const exported = arktypeExportOf(target, member.property.name)
		return exported.kind === "arktype" ? [exported.name, member] : undefined
	}

	arkExportNameOf(node: Node, module: SourceModule): ArkExportName | undefined {
		node = unwrapChain(node)
		const id =
			node.type === "MemberExpression" ? unwrapChain(node.object) : node
		const reference = module.scopes.byId.get(id)
		const [name, read] =
			(reference && this.arkExportOf(reference, module)) ?? []
		return read === node ? name : undefined
	}

	kindOf(node: Node, module: SourceModule): KindBits {
		let result = this.kindsByNode.get(node)
		if (result === undefined) {
			result = this.transfer(node, module, this.finalKindOfKey)
			this.kindsByNode.set(node, result)
		}
		return result
	}

	private finalKindOfKey: KindOfKey = (key, module) =>
		this.kindsByKey.get(key) ?? this.solve(key, module)

	bindingKindOf(binding: Binding, module: SourceModule): KindBits {
		return this.finalKindOfKey(binding, module)
	}

	// a least fixpoint: a key is re-solved only when one it read grew
	private solve(key: Key, module: SourceModule): KindBits {
		// a fresh set, so a key never sees its own literal cut
		const resolving = this.resolving
		this.resolving = new Set()
		try {
			const assumed = new Map<Key, [KindBits, SourceModule]>([
				[key, [0, module]]
			])
			const readersByKey = new Map<Key, Set<Key>>()
			const pending: Key[] = [key]
			let reader = key
			const kindOfKey: KindOfKey = (read, origin) => {
				const final = this.kindsByKey.get(read)
				if (final !== undefined) return final
				let entry = assumed.get(read)
				if (!entry) {
					assumed.set(read, (entry = [0, origin]))
					pending.push(read)
				}
				let readers = readersByKey.get(read)
				if (!readers) readersByKey.set(read, (readers = new Set()))
				readers.add(reader)
				return entry[0]
			}
			while (pending.length) {
				reader = pending.pop()!
				const entry = assumed.get(reader)!
				const kind = entry[0] | this.keyKindOf(reader, entry[1], kindOfKey)
				if (kind === entry[0]) continue
				entry[0] = kind
				pending.push(...(readersByKey.get(reader) ?? []))
			}
			for (const [key, [kind]] of assumed) this.kindsByKey.set(key, kind)
			return assumed.get(key)![0]
		} finally {
			this.resolving = resolving
		}
	}

	private keyKindOf(
		key: Key,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		if ("args" in key) {
			return this.returnKindIn(
				key.fn,
				module,
				this.appliedKindOfKey(key, module, kindOfKey)
			)
		}
		if ("type" in key) return this.returnKindIn(key, module, kindOfKey)
		if ("owner" in key) {
			return "type" in key.owner ?
					this.fieldKindIn(key.owner, key.name, module, kindOfKey)
				:	this.passedMemberKindIn(key.owner, key.name, module, kindOfKey)
		}
		const binding = key
		switch (binding.kind) {
			case "import":
				return this.targetKindOf(this.importOf(binding, module), kindOfKey)
			case "param":
				return (
					this.paramKindOf(binding, module, kindOfKey) |
					this.writtenKindOf(binding, module, kindOfKey)
				)
			case "function":
				return (
					functionKindOf(
						kindOfKey(binding.declaration as FunctionNode, module)
					) | this.namespaceKindOf(binding, module, kindOfKey)
				)
			case "namespace":
			case "enum":
				return kinds.data | this.namespaceKindOf(binding, module, kindOfKey)
			// e.g. `C` given `static T = User` or `static { this.T = User }`
			case "class": {
				let held = this.heldKindOf({
					node: binding.declaration,
					module,
					kindOfKey
				})
				for (const write of this.writesThrough(binding, module)) {
					if (write.type === "AssignmentExpression")
						held |= this.transfer(write.right, module, kindOfKey)
				}
				return (
					holderOf(held) |
					this.storedKindOf(binding, module, kindOfKey) |
					this.namespaceKindOf(binding, module, kindOfKey)
				)
			}
			case "const":
			case "let":
			case "var":
				break
			default:
				return kinds.data
		}
		const declaration = binding.declaration
		const result =
			(declaration.type !== "VariableDeclarator" ? kinds.data
			: declaration.init ?
				this.patternKindOf(
					binding.id,
					declaration.id,
					this.transfer(declaration.init, module, kindOfKey),
					module,
					kindOfKey,
					{ node: declaration.init, module, kindOfKey }
				)
			:	this.iteratedKindOf(declaration, binding, module, kindOfKey)) |
			this.storedKindOf(binding, module, kindOfKey) |
			this.writtenKindOf(binding, module, kindOfKey)
		// e.g. `global as unknown as { steam: SteamClient }`, which types the
		// const as an annotation would, so declares what's stored in it too
		const annotated =
			(
				declaration.type === "VariableDeclarator" &&
				declaration.id === binding.id &&
				declaration.init
			) ?
				(castOf(declaration.init) ?? binding.id)
			:	binding.id
		return annotate(result, this.annotatedKindOf(annotated, module, kindOfKey))
	}

	private writtenKindOf(
		binding: Binding,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		let result = 0
		for (const write of binding.writes) {
			const parent = write.parent
			result |=
				(
					parent?.type === "AssignmentExpression" &&
					parent.operator === "=" &&
					parent.left === write
				) ?
					this.transfer(parent.right, module, kindOfKey)
				: parent?.type === "VariableDeclarator" && parent.init ?
					this.transfer(parent.init, module, kindOfKey)
				:	this.destructuredWriteOf(write, module, kindOfKey)
		}
		return result
	}

	// e.g. `N` given `namespace N { export const User = type(...) }`, merged across declarations
	private namespaceKindOf(
		binding: Binding,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		let held = 0
		let isNamespace = false
		for (let id of [binding.id, ...binding.writes]) {
			while (id.parent?.type === "TSQualifiedName") id = id.parent
			const declaration = id.parent
			if (declaration?.type !== "TSModuleDeclaration") continue
			isNamespace = true
			// e.g. `T` in `namespace A.B { export const T = ... }`, read off A
			walk(declaration, node => {
				if (node.type === "ExportNamedDeclaration" && node.declaration) {
					for (const exported of declaredIds(node.declaration)) {
						const inner = module.scopes.bindingsById.get(exported)
						if (inner) held |= kindOfKey(inner, module)
					}
				}
				return node === declaration || node.type === "TSModuleBlock"
			})
		}
		if (!isNamespace) return 0
		for (const write of this.writesThrough(binding, module)) {
			if (write.type === "AssignmentExpression")
				held |= this.transfer(write.right, module, kindOfKey)
		}
		return holderOf(held)
	}

	// e.g. `list.push(A)`, `o.User = A` or `Object.assign(o, { A })`
	private storedKindOf(
		binding: Binding,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		let stored = 0
		for (const { id } of binding.references) {
			const [operand, member] = operatorOf(id)
			if (
				member?.type === "CallExpression" &&
				member.arguments[0] === operand &&
				this.isGlobalMember(member.callee, module, "Object", "assign")
			) {
				for (const arg of member.arguments.slice(1))
					stored |= this.transfer(arg, module, kindOfKey)
				continue
			}
			if (member?.type !== "MemberExpression" || member.object !== operand)
				continue
			const [callee, parent] = operatorOf(member)
			if (parent?.type === "AssignmentExpression" && parent.left === callee)
				stored |= this.transfer(parent.right, module, kindOfKey)
			else if (
				parent?.type === "CallExpression" &&
				parent.callee === callee &&
				(memberNameOf(member) as never) in storingMethods
			) {
				for (const arg of parent.arguments)
					stored |= this.transfer(arg, module, kindOfKey)
			}
		}
		return holderOf(stored) & ~kinds.data
	}

	private destructuredWriteOf(
		write: Node,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		let root = write
		while (root.parent && isPatternPart(root.parent)) root = root.parent
		const parent = root.parent
		return parent?.type === "AssignmentExpression" && parent.left === root ?
				lostOf(this.transfer(parent.right, module, kindOfKey))
			:	kinds.data
	}

	private iteratedKindOf(
		declarator: Node,
		binding: Binding,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const loop = declarator.parent?.parent
		if (
			loop?.type !== "ForOfStatement" ||
			loop.left !== declarator.parent ||
			declarator.type !== "VariableDeclarator"
		)
			return kinds.data
		const iterated = this.literalOf(loop.right, module, kindOfKey)
		// each element, so a pattern destructures what it holds
		if (
			iterated?.node.type === "ArrayExpression" &&
			iterated.node.elements.every(element => element?.type !== "SpreadElement")
		) {
			let result = 0
			for (const element of iterated.node.elements) {
				if (!element) continue
				const source = { ...iterated, node: element }
				result |= this.patternKindOf(
					binding.id,
					declarator.id,
					this.transfer(element, iterated.module, iterated.kindOfKey),
					module,
					kindOfKey,
					source
				)
			}
			return result
		}
		const element =
			iterated?.node.type === "ArrayExpression" ?
				this.heldKindOf(iterated)
			:	memberKindOf(this.transfer(loop.right, module, kindOfKey), undefined)
		return this.patternKindOf(
			binding.id,
			declarator.id,
			element,
			module,
			kindOfKey
		)
	}

	// e.g. `A | B` for `t` given `f(A)` and `f(B)`, or any if `f` escapes
	private paramKindOf(
		binding: Binding,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const fn = binding.declaration as FunctionNode
		const params = runtimeParamsOf(fn)
		const index = params.findIndex(param => contains(param, binding.id))
		const calls = this.callsOf(fn, module)
		if (index === -1) return kinds.data
		const param = params[index]
		// e.g. `ts` in `(...ts) => ts[0].or("null")`, holding what it's passed
		if (param.type === "RestElement") {
			let held = calls ? 0 : this.passedKindOf(fn, module, kindOfKey)
			for (const call of calls ?? [])
				held |= this.argsKindOf(call.arguments.slice(index), module, kindOfKey)
			return this.patternKindOf(
				binding.id,
				param.argument,
				holderOf(held),
				module,
				kindOfKey
			)
		}
		const annotated =
			this.annotatedKindOf(
				param.type === "AssignmentPattern" ? param.left : param,
				module,
				kindOfKey
			) ??
			this.declaredParamKindOf(fn, index, module, kindOfKey) ??
			this.jsxCallbackParamKindOf(fn, index, module, kindOfKey)
		let result = 0
		for (const call of calls ?? [undefined]) {
			result |= this.patternKindOf(
				binding.id,
				param,
				annotate(
					call ?
						this.argKindOf(call, params, index, module, kindOfKey)
					:	this.passedKindOf(fn, module, kindOfKey),
					annotated
				),
				module,
				kindOfKey
			)
		}
		return result
	}

	// e.g. what `[A]` holds for `t` given `f(...[A])`, or an array of it for `...ts`
	private argKindOf(
		call: CallExpression | NewExpression,
		params: readonly Node[],
		index: number,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const args = call.arguments
		const spread = args.findIndex(arg => arg.type === "SpreadElement")
		const isRest = params[index]?.type === "RestElement"
		if (!isRest && (spread === -1 || index < spread)) {
			return args[index] ?
					this.transfer(args[index], module, kindOfKey)
				:	kinds.data
		}
		const held = this.argsKindOf(
			args.slice(spread === -1 ? index : Math.min(spread, index)),
			module,
			kindOfKey
		)
		return isRest ? holderOf(held) : held | kinds.data
	}

	// what any of args holds, a spread's members as its own
	private argsKindOf(
		args: CallExpression["arguments"],
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		let held = 0
		for (const arg of args) {
			held |=
				arg.type === "SpreadElement" ?
					memberKindOf(
						this.transfer(arg.argument, module, kindOfKey),
						undefined
					)
				:	this.transfer(arg, module, kindOfKey)
		}
		return held
	}

	private passedKindOf(
		fn: FunctionNode,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		let [operand, call] = operatorOf(fn)
		while (
			call?.type === "ArrayExpression" ||
			call?.type === "ObjectExpression" ||
			(call?.type === "Property" && call.value === operand)
		)
			[operand, call] = operatorOf(call)
		// e.g. `e` in `<input onFocus={e => e.target.select()} />`, which the
		// renderer calls with an event or element, unlike a component's prop
		if (
			call?.type === "JSXExpressionContainer" &&
			isIntrinsicElementAttribute(call.parent)
		)
			return kinds.data
		// e.g. an exported function or a method, called where the build can't see
		if (call?.type !== "CallExpression" || call.callee === operand)
			return opaque
		const callee = unwrapChain(call.callee)
		if (callee.type !== "MemberExpression") {
			return lostOf(
				this.transfer(callee, module, kindOfKey) &
					(kinds.returnsType | kinds.returnsArk)
			)
		}
		// a container method or `then` may pass what its receiver holds
		const name = memberNameOf(callee)
		return isContainerMethod(name) || name === "then" ?
				lostOf(
					this.transfer(callee.object, module, kindOfKey) &
						(kinds.unknown | kinds.holder)
				)
			:	kinds.data
	}

	// e.g. `Params` for `p` in `(p: Params) => p.or`, where `Params` is computed or `any`
	unreadAnnotationOf(node: Node, module: SourceModule): Node | undefined {
		let annotated = castOf(node)
		if (!annotated) {
			const id = unwrapChain(node)
			const binding = module.scopes.byId.get(id)?.binding
			const declaration = binding?.declaration
			// e.g. `def as Piped` for `p` in `const p = def as Piped`
			annotated =
				(
					declaration?.type === "VariableDeclarator" &&
					declaration.id === binding!.id &&
					declaration.init
				) ?
					(castOf(declaration.init) ?? binding!.id)
				:	binding?.id
		}
		const annotation =
			annotated && "typeAnnotation" in annotated ?
				annotated.typeAnnotation
			:	undefined
		if (!annotation) return
		const kind = this.annotatedKindOf(annotated!, module, this.finalKindOfKey)
		return kind === undefined || kind & kinds.opaque ? annotation : undefined
	}

	// e.g. unsure for `t: Type`, data for `s: JsonSchema`, none for `any`
	private annotatedKindOf(
		node: Node,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits | undefined {
		return "typeAnnotation" in node && node.typeAnnotation ?
				this.typeKindOf(node.typeAnnotation, node, module, kindOfKey)
			:	undefined
	}

	private typeKindOf(
		type: TSType | TSTypeAnnotation,
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey,
		depth = 0,
		typeArgs?: TypeArgs,
		state: TypeEvalState = newTypeEvalState()
	): KindBits | undefined {
		if (state.aborted || ++state.steps > maxTypeSteps) {
			state.aborted = true
			return
		}
		const union = (
			types: (TSType | TSTypeAnnotation | null)[],
			depth: number
		) =>
			this.unionKindOf(
				types,
				context,
				module,
				kindOfKey,
				depth,
				typeArgs,
				state
			)
		switch (type.type) {
			case "TSTypeAnnotation":
			case "TSParenthesizedType":
				return this.typeKindOf(
					type.typeAnnotation,
					context,
					module,
					kindOfKey,
					depth,
					typeArgs,
					state
				)
			case "TSAnyKeyword":
				return
			// says nothing at the top level, but data where nested
			case "TSUnknownKeyword":
			case "TSObjectKeyword":
				return depth < 2 ? undefined : kinds.data
			case "TSUnionType":
				return union(type.types, depth)
			case "TSConditionalType":
				return hasInferType(type.extendsType) ? undefined : (
						union([type.trueType, type.falseType], depth)
					)
			case "TSIntersectionType":
				return this.intersectionKindOf(
					type,
					context,
					module,
					kindOfKey,
					depth,
					typeArgs,
					state
				)
			case "TSArrayType":
				return union([type.elementType], depth + 1)
			// e.g. `readonly ArkError[]`, whose elements are as `ArkError[]`'s
			case "TSTypeOperator":
				return type.operator === "readonly" ?
						this.typeKindOf(
							type.typeAnnotation,
							context,
							module,
							kindOfKey,
							depth,
							typeArgs,
							state
						)
					:	kinds.data
			// e.g. data for `(typeof names)[number]`, but not `Parameters<typeof f>[0]`
			case "TSIndexedAccessType": {
				const object =
					type.objectType.type === "TSParenthesizedType" ?
						type.objectType.typeAnnotation
					:	type.objectType
				if (
					object.type !== "TSTypeQuery" &&
					object.type !== "TSIndexedAccessType" &&
					(object.type !== "TSTypeReference" || object.typeArguments)
				)
					return
				const kind = this.typeKindOf(
					object,
					context,
					module,
					kindOfKey,
					depth,
					typeArgs,
					state
				)
				return kind === undefined || isArk(kind) ?
						undefined
					:	memberKindOf(kind, undefined)
			}
			case "TSTypeLiteral":
				return this.signaturesKindOf(
					type.members,
					context,
					module,
					kindOfKey,
					depth,
					typeArgs,
					state
				)
			case "TSTypeQuery":
				state.queried = true
				return this.queryKindOf(type, context, module, kindOfKey)
			case "TSTupleType":
				return union(type.elementTypes.map(tupleElementTypeOf), depth + 1)
			// e.g. data for `() => void`, a function returning a Type for
			// `() => Type`. A member or element declaring one whose call may
			// return a Type is read as an unknown member, so `codec.era` for
			// `codec: { era: string; parse: () => unknown }` is still opaque
			case "TSFunctionType":
			case "TSConstructorType": {
				const fnContext =
					type.typeParameters?.params.length ?
						{ node: type, parent: context }
					:	context
				const returned = this.typeKindOf(
					type.returnType,
					fnContext,
					module,
					kindOfKey,
					depth + 1,
					typeArgs,
					state
				)
				if (returned === undefined) return
				const fn = functionKindOf(returned)
				return (
					depth === 0 ? fn
					: fn & ~kinds.data ? kinds.data | kinds.opaqueHolder
					: kinds.data
				)
			}
			case "TSTypeReference":
				return this.referenceKindOf(
					type,
					context,
					module,
					kindOfKey,
					depth,
					typeArgs,
					state
				)
			case "TSLiteralType":
			case "TSTemplateLiteralType":
				return kinds.data
			default:
				return type.type.endsWith("Keyword") ? kinds.data : undefined
		}
	}

	private unionKindOf(
		types: readonly (TSType | TSTypeAnnotation | null)[],
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		typeArgs: TypeArgs | undefined,
		state: TypeEvalState
	): KindBits | undefined {
		let result: KindBits = kinds.data
		for (const t of types) {
			if (!t) continue
			const kind = this.typeKindOf(
				t,
				context,
				module,
				kindOfKey,
				depth,
				typeArgs,
				state
			)
			if (kind === undefined) return
			result |= kind
		}
		return result
	}

	// e.g. `typeof def & { in: unknown }`, a Type only if some part says so
	private intersectionKindOf(
		type: TSIntersectionType,
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		typeArgs: TypeArgs | undefined,
		state: TypeEvalState
	): KindBits | undefined {
		const parts: (KindBits | undefined)[] = []
		for (const t of type.types) {
			parts.push(
				this.typeKindOf(t, context, module, kindOfKey, depth, typeArgs, state)
			)
			if (state.aborted) return
		}
		const declared = parts.filter(
			kind =>
				kind !== undefined && !(kind & (kinds.unknown | kinds.opaque | arkBits))
		)
		if (
			declared.length &&
			parts.every(
				kind => kind === undefined || !(kind & (kinds.unknown | arkBits))
			)
		)
			return declared.reduce<KindBits>((result, kind) => result | kind!, 0)
		let result: KindBits = kinds.data
		for (const kind of parts) {
			if (kind === undefined) return
			result |= kind
		}
		return result
	}

	// e.g. `typeof names`, or `typeof User.infer`, data whatever `User` is
	private queryKindOf(
		type: TSTypeQuery,
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits | undefined {
		const names: string[] = []
		let root = type.exprName
		while (root.type === "TSQualifiedName") {
			names.unshift(root.right.name)
			root = root.left
		}
		if (root.type !== "Identifier") return
		const queried = this.queriedOf(root.name, context, module, kindOfKey)
		if (!queried) return
		let [kind, value] = queried
		for (const name of names) {
			// e.g. `typeof User.infer.address`, as much data as `typeof User.infer`
			if (isArk(kind) && name in inferenceMembers) return kinds.data
			// e.g. the Type `schemas.User` for `typeof schemas.User.infer`
			const literal =
				value && this.literalOf(value.node, value.module, value.kindOfKey)
			const member = literal && this.valueIn(literal, name)
			if (member) {
				value = member
				kind = this.transfer(member.node, member.module, member.kindOfKey)
			} else {
				value = undefined
				kind = memberKindOf(kind, name)
			}
		}
		// e.g. `typeof $`, whose value may be a Scope, as `$`'s may be
		return (
			(kind & ~arkBits) | (isArk(kind) ? unsure | (kind & kinds.otherArk) : 0)
		)
	}

	// what a named type is: a parameter's constraint, arktype's own Type, a
	// local or imported alias, or a container holding what its arguments say
	private referenceKindOf(
		type: TSTypeReference,
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		typeArgs: TypeArgs | undefined,
		state: TypeEvalState
	): KindBits | undefined {
		const name = type.typeName
		let root = name
		while (root.type === "TSQualifiedName") root = root.left
		if (root.type !== "Identifier") return
		return this.namedTypeKindOf(
			root.name,
			name.type === "TSQualifiedName" && name.left === root ? name.right.name
			: name.type === "Identifier" ? undefined
			: null,
			type.typeArguments?.params,
			context,
			module,
			kindOfKey,
			depth,
			typeArgs,
			state
		)
	}

	// qualified: undefined for bare `Foo`, string for `NS.Foo`, null for deeper
	private namedTypeKindOf(
		rootName: string,
		qualified: string | undefined | null,
		argNodes: readonly TSType[] | undefined,
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		typeArgs: TypeArgs | undefined,
		state: TypeEvalState
	): KindBits | undefined {
		// e.g. `T` in `<T extends Type>(t: T) => ...`
		if (qualified === undefined) {
			const parameter = typeParameterOf(context, rootName)
			if (parameter) {
				if (typeArgs?.has(parameter)) return typeArgs.get(parameter)
				return parameter.constraint ?
						this.typeKindOf(
							parameter.constraint,
							context,
							module,
							kindOfKey,
							depth,
							typeArgs,
							state
						)
					:	undefined
			}
		}
		const imported = importedNameOf(module, rootName)
		if (imported) {
			const [specifier, importedName] = imported
			if (localSpecifier.test(specifier)) {
				// e.g. `T.Options` for `import type * as T from "./types.ts"`
				const exportName =
					qualified === undefined ? importedName
					: typeof qualified === "string" && importedName === "*" ? qualified
					: undefined
				return exportName === undefined ? undefined : (
						this.exportedTypeKindOf(
							specifier,
							exportName,
							context,
							module,
							kindOfKey,
							depth,
							argNodes,
							module,
							typeArgs,
							state
						)
					)
			}
			const isArkTypeName =
				qualified !== undefined ?
					typeof qualified === "string" &&
					(importedName === "*" ?
						qualified in arkTypeNames
					:	importedName === "type" && qualified === "Any")
				:	importedName in arkTypeNames
			if (!arkTypesSpecifier.test(specifier) || !isArkTypeName)
				return kinds.data
			return arkTypeKindOf(
				typeof qualified === "string" ? qualified : importedName
			)
		}
		if (qualified === undefined) {
			const local = this.localTypeOf(module, rootName)
			if (local) {
				return this.declaredTypeKindOf(
					local,
					context,
					module,
					kindOfKey,
					depth,
					argNodes,
					module,
					typeArgs,
					state
				)
			}
		}
		const args = argNodes ?? []
		// e.g. `Awaited<unknown>`, which is what its argument is
		if (qualified !== undefined || !(rootName in containerTypes)) {
			return this.unionKindOf(
				args,
				context,
				module,
				kindOfKey,
				depth + 1,
				typeArgs,
				state
			)
		}
		// e.g. `Record<string, unknown>`, holding what its arguments say,
		// as a type literal holds its members
		let held: KindBits = kinds.data
		for (const arg of args) {
			held |=
				this.typeKindOf(
					arg,
					context,
					module,
					kindOfKey,
					depth + 1,
					typeArgs,
					state
				) ?? kinds.opaqueHolder
			if (state.aborted) return
		}
		return held
	}

	private heritageKindOf(
		heritage: TSInterfaceHeritage,
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		typeArgs: TypeArgs | undefined,
		state: TypeEvalState
	): KindBits | undefined {
		const expr = heritage.expression
		if (expr.type === "Identifier") {
			return this.namedTypeKindOf(
				expr.name,
				undefined,
				heritage.typeArguments?.params,
				context,
				module,
				kindOfKey,
				depth,
				typeArgs,
				state
			)
		}
		if (expr.type === "MemberExpression" && !expr.computed) {
			const root = expr.object
			const property = expr.property
			if (root.type === "Identifier" && property.type === "Identifier") {
				return this.namedTypeKindOf(
					root.name,
					property.name,
					heritage.typeArguments?.params,
					context,
					module,
					kindOfKey,
					depth,
					typeArgs,
					state
				)
			}
		}
	}

	private bindTypeArgs(
		params: readonly TSTypeParameter[] | undefined,
		argNodes: readonly TSType[] | undefined,
		argContext: TypeContext,
		argModule: SourceModule,
		declContext: TypeContext,
		declModule: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		callerTypeArgs: TypeArgs | undefined,
		topLevel: boolean,
		state: TypeEvalState
	): TypeArgs | undefined {
		if (!params?.length) return topLevel ? undefined : callerTypeArgs
		let bound: Map<TSTypeParameter, KindBits | undefined> | undefined
		const ensureBound = () =>
			(bound ??= new Map(topLevel ? undefined : callerTypeArgs))
		for (let i = 0; i < params.length; i++) {
			const param = params[i]
			if (argNodes?.[i]) {
				ensureBound().set(
					param,
					this.typeKindOf(
						argNodes[i],
						argContext,
						argModule,
						kindOfKey,
						depth,
						callerTypeArgs,
						state
					)
				)
			} else if (param.default) {
				ensureBound().set(
					param,
					this.typeKindOf(
						param.default,
						declContext,
						declModule,
						kindOfKey,
						depth,
						bound ?? (topLevel ? undefined : callerTypeArgs),
						state
					)
				)
			}
			if (state.aborted) return
		}
		return bound ?? (topLevel ? undefined : callerTypeArgs)
	}

	// what a `typeof` names, with its value where a const or an export
	// declares one: a binding, or what a type-only import names, which the
	// module's scopes don't bind
	private queriedOf(
		name: string,
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey
	): [kind: KindBits, value: Located | undefined] | undefined {
		const binding = module.scopes.bindingIn(contextNodeOf(context), name)
		const target =
			binding ?
				binding.kind === "import" ?
					this.importOf(binding, module)
				:	{ kind: "binding" as const, module, binding, name }
			:	this.typeImportTargetOf(name, module)
		if (!target) return
		const declaration =
			target.kind === "binding" ? target.binding.declaration : undefined
		const value: Located | undefined =
			target.kind === "expression" ?
				{ node: target.node, module: target.module, kindOfKey }
			: (
				target.kind === "binding" &&
				declaration?.type === "VariableDeclarator" &&
				declaration.id === target.binding.id &&
				declaration.init
			) ?
				{ node: declaration.init, module: target.module, kindOfKey }
			:	undefined
		return [this.targetKindOf(target, kindOfKey), value]
	}

	// e.g. the `User` of "./types.ts" for `import type { User } from "./types.ts"`
	private typeImportTargetOf(
		name: string,
		module: SourceModule
	): ImportTarget | undefined {
		const imported = importedNameOf(module, name)
		if (!imported) return
		const [specifier, importedName] = imported
		// a type carries no value, so a host asks no bundler to resolve it
		const target = this.resolve(specifier, module, () => false)
		if (target instanceof SourceModule) {
			return importedName === "*" ?
					{ kind: "namespace", module: target }
				:	this.exportOf(target, importedName)
		}
		if (target.kind !== "arktypeNamespace") return
		return importedName === "*" ? target : arktypeExportOf(target, importedName)
	}

	// e.g. `opts: EnvOptions` in index.d.ts for `createEnv(opts)` in index.js,
	// which tsc or a bundler wrote beside it, so a package's built output is
	// read as its declarations annotate it
	private declaredParamKindOf(
		fn: FunctionNode,
		index: number,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits | undefined {
		const declarations = this.declarationsOf(module)
		if (!declarations) return
		const name = exportedFunctionNameOf(fn, module)
		if (name === undefined) return
		const param = declaredParamsOf(declarations, name)?.[index]
		if (!param) return
		return this.annotatedKindOf(
			param.type === "AssignmentPattern" ? param.left : param,
			declarations,
			kindOfKey
		)
	}

	// the .d.ts beside a JS module, where its build wrote one
	private declarationsOf(module: SourceModule): SourceModule | undefined {
		if (!/\.[cm]?jsx?$/.test(module.id)) return
		const id = module.id.replace(/\.([cm]?)jsx?$/, ".d.$1ts")
		let declarations = this.declarationsById[id]
		if (declarations === undefined) {
			const source = this.host.readFile(id)
			declarations = this.declarationsById[id] =
				source === undefined ? null : (
					new SourceModule(id, source, this.pathOf(id))
				)
		}
		return declarations ?? undefined
	}

	// a type literal or interface isn't a Type, though a member typed
	// `unknown` may hold one, which reads off it are as off a parameter
	private signaturesKindOf(
		signatures: TSSignature[],
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		typeArgs: TypeArgs | undefined,
		state: TypeEvalState
	): KindBits {
		let result: KindBits = kinds.data
		for (const signature of signatures) {
			if (state.aborted) return result
			if (
				signature.type === "TSMethodSignature" ||
				signature.type === "TSCallSignatureDeclaration" ||
				signature.type === "TSConstructSignatureDeclaration"
			) {
				const sigContext =
					signature.typeParameters?.params.length ?
						{ node: signature, parent: context }
					:	context
				const returned =
					signature.returnType ?
						this.typeKindOf(
							signature.returnType,
							sigContext,
							module,
							kindOfKey,
							depth + 2,
							typeArgs,
							state
						)
					:	undefined
				if (returned === undefined) result |= kinds.opaqueHolder
				else {
					const fn = functionKindOf(returned)
					result |=
						signature.type !== "TSMethodSignature" && depth === 0 ? fn
						: fn & ~kinds.data ? kinds.opaqueHolder
						: kinds.data
				}
				continue
			}
			const annotation =
				"typeAnnotation" in signature ? signature.typeAnnotation : null
			result |=
				(annotation &&
					this.typeKindOf(
						annotation,
						context,
						module,
						kindOfKey,
						depth + 1,
						typeArgs,
						state
					)) ??
				kinds.opaqueHolder
		}
		return result
	}

	private declaredTypeKindOf(
		declaration: LocalType,
		context: TypeContext,
		module: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		argNodes: readonly TSType[] | undefined,
		argModule: SourceModule | undefined,
		callerTypeArgs: TypeArgs | undefined,
		state: TypeEvalState
	): KindBits | undefined {
		if (this.resolving.has(declaration)) {
			const activeDepth = state.active.get(declaration)
			state.minCycle = Math.min(
				state.minCycle,
				activeDepth === undefined ? -1 : activeDepth
			)
			return kinds.data
		}
		if (state.recursion >= maxTypeRecursion) {
			state.aborted = true
			return
		}
		state.recursion++
		const topLevel = isTopLevelType(declaration)
		try {
			const params = declaration.typeParameters?.params
			const boundArgs = this.bindTypeArgs(
				params,
				argNodes,
				context,
				argModule ?? module,
				declaration,
				module,
				kindOfKey,
				depth,
				callerTypeArgs,
				topLevel,
				state
			)
			if (state.aborted) return
			let cacheKey: string | undefined
			let byKey: Map<string, KindBits | undefined> | undefined
			if (topLevel) {
				cacheKey = typeCacheKeyOf(depth, params, boundArgs)
				byKey = this.declaredTypeKinds.get(declaration)
				if (byKey?.has(cacheKey)) return byKey.get(cacheKey)
			}
			const myDepth = state.active.size
			const outerMinCycle = state.minCycle
			const outerQueried = state.queried
			state.minCycle = Infinity
			state.queried = false
			this.resolving.add(declaration)
			state.active.set(declaration, myDepth)
			let result: KindBits | undefined
			try {
				if (declaration.type === "TSInterfaceDeclaration") {
					result = this.signaturesKindOf(
						declaration.body.body,
						declaration,
						module,
						kindOfKey,
						depth,
						boundArgs,
						state
					)
					for (const heritage of declaration.extends ?? []) {
						if (state.aborted) return
						result |=
							this.heritageKindOf(
								heritage,
								declaration,
								module,
								kindOfKey,
								depth,
								boundArgs,
								state
							) ?? kinds.opaqueHolder
					}
				} else {
					result = this.typeKindOf(
						declaration.typeAnnotation,
						declaration,
						module,
						kindOfKey,
						depth,
						boundArgs,
						state
					)
				}
			} finally {
				this.resolving.delete(declaration)
				state.active.delete(declaration)
			}
			const selfContained = state.minCycle >= myDepth
			const queried = state.queried
			state.minCycle = Math.min(
				outerMinCycle,
				selfContained ? Infinity : state.minCycle
			)
			state.queried = outerQueried || queried
			if (
				topLevel &&
				cacheKey !== undefined &&
				selfContained &&
				!state.aborted &&
				(!queried || kindOfKey === this.finalKindOfKey)
			) {
				if (!byKey) {
					byKey = new Map()
					this.declaredTypeKinds.set(declaration, byKey)
				}
				byKey.set(cacheKey, result)
			}
			return state.aborted ? undefined : result
		} finally {
			state.recursion--
		}
	}

	private exportedTypeKindOf(
		specifier: string,
		name: string,
		context: TypeContext,
		importer: SourceModule,
		kindOfKey: KindOfKey,
		depth: number,
		argNodes: readonly TSType[] | undefined,
		argModule: SourceModule | undefined,
		callerTypeArgs: TypeArgs | undefined,
		state: TypeEvalState
	): KindBits | undefined {
		const resolved = this.resolveExportedType(specifier, name, importer, true)
		if (resolved.kind === "local") {
			return this.declaredTypeKindOf(
				resolved.declaration,
				context,
				resolved.module,
				kindOfKey,
				depth,
				argNodes,
				argModule,
				callerTypeArgs,
				state
			)
		}
		return resolved.kind === "kind" ? resolved.value : undefined
	}

	private exportedLocalTypeOf(
		specifier: string,
		name: string,
		importer: SourceModule
	): [LocalType, SourceModule] | undefined {
		const resolved = this.resolveExportedType(specifier, name, importer, false)
		return resolved.kind === "local" ?
				[resolved.declaration, resolved.module]
			:	undefined
	}

	private resolveExportedType(
		specifier: string,
		name: string,
		importer: SourceModule,
		localOnly: boolean,
		seen?: Set<string>
	): ExportedType {
		if (localOnly && !localSpecifier.test(specifier)) {
			return {
				kind: "kind",
				value:
					arkTypesSpecifier.test(specifier) && name in arkTypeNames ?
						arkTypeKindOf(name)
					:	kinds.data
			}
		}
		if (!localOnly && arkTypesSpecifier.test(specifier))
			return { kind: "opaque" }
		const cacheKey = `${localOnly ? "1" : "0"}\0${specifier}\0${name}`
		let bySpec = this.exportedTypesByModule.get(importer)
		const cached = bySpec?.get(cacheKey)
		if (cached) return cached
		const isRoot = !seen
		const result = this.findExportedType(
			specifier,
			name,
			importer,
			localOnly,
			seen ?? new Set()
		)
		if (isRoot) {
			if (!bySpec) {
				bySpec = new Map()
				this.exportedTypesByModule.set(importer, bySpec)
			}
			bySpec.set(cacheKey, result)
		}
		return result
	}

	// whether an exported type alias or interface of module names or holds a Type
	isArkTypeExport(module: SourceModule, name: string): boolean {
		const target = this.declarationsOf(module) ?? module
		return this.isArkExportedType(
			this.findExportedTypeIn(target, name, true, new Set())
		)
	}

	// whether any exported type alias or interface of module names or holds a Type
	exportsArkType(module: SourceModule, seen = new Set<string>()): boolean {
		const target = this.declarationsOf(module) ?? module
		if (seen.has(target.id)) return false
		seen.add(target.id)
		for (const statement of target.program.body) {
			if (statement.type === "ExportNamedDeclaration") {
				const declaration = statement.declaration
				if (
					(declaration?.type === "TSInterfaceDeclaration" ||
						declaration?.type === "TSTypeAliasDeclaration") &&
					this.isArkExportedType({
						kind: "local",
						declaration,
						module: target
					})
				)
					return true
				for (const exported of statement.specifiers) {
					if (this.isArkTypeExport(target, exportNameOf(exported.exported)))
						return true
				}
			} else if (
				statement.type === "ExportAllDeclaration" &&
				!statement.exported
			) {
				const next = this.resolve(statement.source.value, target, () => false)
				if (
					next instanceof SourceModule ?
						this.exportsArkType(next, seen)
					:	next.kind === "arktypeNamespace"
				)
					return true
			}
		}
		return false
	}

	private isArkExportedType(resolved: ExportedType): boolean {
		const kind =
			resolved.kind === "local" ?
				this.declaredTypeKindOf(
					resolved.declaration,
					resolved.declaration,
					resolved.module,
					this.finalKindOfKey,
					0,
					undefined,
					undefined,
					undefined,
					newTypeEvalState()
				)
			: resolved.kind === "kind" ? resolved.value
			: undefined
		return kind !== undefined && !!(kind & ~(kinds.data | opaqueValueBits))
	}

	private findExportedType(
		specifier: string,
		name: string,
		importer: SourceModule,
		localOnly: boolean,
		seen: Set<string>
	): ExportedType {
		// a type carries no value, so a host asks no bundler to resolve it
		const resolved = this.resolve(specifier, importer, () => false)
		// a JS module's types are in the .d.ts beside it
		const target =
			resolved instanceof SourceModule ?
				(this.declarationsOf(resolved) ?? resolved)
			:	resolved
		if (!(target instanceof SourceModule)) return { kind: "opaque" }
		return this.findExportedTypeIn(target, name, localOnly, seen)
	}

	private findExportedTypeIn(
		target: SourceModule,
		name: string,
		localOnly: boolean,
		seen: Set<string>
	): ExportedType {
		if (seen.has(target.id)) return { kind: "missing" }
		seen.add(target.id)
		for (const statement of target.program.body) {
			if (statement.type === "ExportNamedDeclaration") {
				const declaration = statement.declaration
				if (
					(declaration?.type === "TSInterfaceDeclaration" ||
						declaration?.type === "TSTypeAliasDeclaration") &&
					declaration.id.name === name
				)
					return { kind: "local", declaration, module: target }
				for (const exported of statement.specifiers) {
					if (exportNameOf(exported.exported) !== name) continue
					const localName = exportNameOf(exported.local)
					if (statement.source) {
						return this.resolveExportedType(
							statement.source.value,
							localName,
							target,
							localOnly,
							seen
						)
					}
					const local = this.localTypeOf(target, localName)
					if (local)
						return { kind: "local", declaration: local, module: target }
					const imported = importedNameOf(target, localName)
					return imported && imported[1] !== "*" ?
							this.resolveExportedType(
								imported[0],
								imported[1],
								target,
								localOnly,
								seen
							)
						:	{ kind: "opaque" }
				}
			} else if (
				statement.type === "ExportAllDeclaration" &&
				!statement.exported
			) {
				const found = this.resolveExportedType(
					statement.source.value,
					name,
					target,
					localOnly,
					seen
				)
				if (found.kind !== "missing") return found
			}
		}
		return { kind: "missing" }
	}

	// e.g. `item` in `<SearchableSelect.Root items={opts} getSearchFields={item => [item.label]} />`
	// or `<SearchableSelect.EachItem<Opt>>{({ item }) => item.label}</SearchableSelect.EachItem>`
	private jsxCallbackParamKindOf(
		fn: FunctionNode,
		index: number,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits | undefined {
		let [operand, container] = operatorOf(fn)
		while (
			(container?.type === "ConditionalExpression" &&
				(container.consequent === operand ||
					container.alternate === operand)) ||
			(container?.type === "LogicalExpression" && container.right === operand)
		)
			[operand, container] = operatorOf(container)
		if (container?.type !== "JSXExpressionContainer") return
		const parent = container.parent
		let opening: JSXOpeningElement | undefined
		let propName: string | undefined
		if (
			parent?.type === "JSXAttribute" &&
			parent.name.type === "JSXIdentifier" &&
			parent.parent?.type === "JSXOpeningElement"
		) {
			opening = parent.parent
			propName = parent.name.name
		} else if (parent?.type === "JSXElement") {
			opening = parent.openingElement
			propName = "children"
		}
		if (!opening || !propName) return
		const component = this.jsxComponentOf(opening.name, module, kindOfKey)
		if (!component) return
		const [compFn, compModule] = component
		const propsParam = this.componentPropsParamOf(compFn, compModule)
		if (!propsParam) return
		const [propsNode, propsContext, propsModule] = propsParam
		const typeParams = compFn.typeParameters?.params ?? []
		const compTypeArgs = new Map<TSTypeParameter, KindBits | undefined>()
		const explicitArgs = opening.typeArguments?.params ?? []
		for (let i = 0; i < typeParams.length; i++) {
			if (explicitArgs[i]) {
				compTypeArgs.set(
					typeParams[i],
					this.typeKindOf(explicitArgs[i], opening, module, kindOfKey, 0)
				)
			}
		}
		const unbound = new Set(
			typeParams.filter(param => !compTypeArgs.has(param))
		)
		if (unbound.size) {
			const hasUnsafeSpread = opening.attributes.some(
				attr =>
					attr.type === "JSXSpreadAttribute" &&
					this.transfer(attr.argument, module, kindOfKey) !== kinds.data
			)
			if (!hasUnsafeSpread) {
				const inferred = new Map<TSTypeParameter, KindBits>()
				for (const attr of opening.attributes) {
					if (
						attr.type !== "JSXAttribute" ||
						attr.name.type !== "JSXIdentifier" ||
						attr.name.name === propName
					)
						continue
					const attrKind =
						!attr.value || attr.value.type === "Literal" ? kinds.data
						: (
							attr.value.type === "JSXExpressionContainer" &&
							attr.value.expression.type !== "JSXEmptyExpression"
						) ?
							this.transfer(attr.value.expression, module, kindOfKey)
						:	kinds.data
					const entries = this.propTypesOf(
						propsNode,
						attr.name.name,
						propsContext,
						propsModule,
						compTypeArgs,
						undefined,
						kindOfKey,
						new Set()
					)
					if (!entries) continue
					for (const entry of entries) {
						if (entry.type.type === "TSMethodSignature") continue
						collectInferredTypeParams(
							entry.type,
							attrKind,
							entry.context,
							unbound,
							entry.paramAliases,
							inferred
						)
					}
				}
				for (const [param, kind] of inferred) compTypeArgs.set(param, kind)
			}
		}
		const entries = this.propTypesOf(
			propsNode,
			propName,
			propsContext,
			propsModule,
			compTypeArgs,
			undefined,
			kindOfKey,
			new Set()
		)
		if (!entries?.length) return
		let result: KindBits = 0
		let matched = false
		for (const entry of entries) {
			const callables = callableBranchesOf(entry.type)
			if (!callables) return
			for (const callable of callables) {
				const paramType = paramTypeAt(callable, index)
				if (!paramType) return
				const callContext =
					callable.typeParameters?.params.length ?
						{ node: callable, parent: entry.context }
					:	entry.context
				const kind = this.typeKindOf(
					paramType,
					callContext,
					entry.module,
					kindOfKey,
					0,
					entry.typeArgs
				)
				if (kind === undefined) return
				result |= kind
				matched = true
			}
		}
		return matched ? result : undefined
	}

	private componentPropsParamOf(
		compFn: FunctionNode,
		compModule: SourceModule
	): [type: TSType, context: Node, module: SourceModule] | undefined {
		const param = runtimeParamsOf(compFn)[0]
		const target = param?.type === "AssignmentPattern" ? param.left : param
		if (target && "typeAnnotation" in target && target.typeAnnotation)
			return [target.typeAnnotation.typeAnnotation, compFn, compModule]
		const declarations = this.declarationsOf(compModule)
		if (!declarations) return
		const name = exportedFunctionNameOf(compFn, compModule)
		if (name === undefined) return
		const declParam = declaredParamsOf(declarations, name)?.[0]
		const declTarget =
			declParam?.type === "AssignmentPattern" ? declParam.left : declParam
		if (
			declTarget &&
			"typeAnnotation" in declTarget &&
			declTarget.typeAnnotation
		) {
			return [
				declTarget.typeAnnotation.typeAnnotation,
				declTarget,
				declarations
			]
		}
	}

	private jsxComponentOf(
		name: Node,
		module: SourceModule,
		kindOfKey: KindOfKey
	): [FunctionNode, SourceModule] | undefined {
		const props: string[] = []
		let root = name
		while (root.type === "JSXMemberExpression") {
			props.unshift(root.property.name)
			root = root.object
		}
		if (root.type !== "JSXIdentifier" || /^[a-z]/.test(root.name)) return
		const binding = module.scopes.byId.get(root)?.binding
		if (!binding) return
		if (!props.length) return this.componentFunctionOfBinding(binding, module)
		let target: ImportTarget =
			binding.kind === "import" ?
				this.importOf(binding, module)
			:	{ kind: "binding", module, binding, name: binding.name }
		for (const prop of props) {
			if (target.kind === "namespace")
				target = this.exportOf(target.module, prop)
			else if (target.kind === "binding" || target.kind === "expression") {
				const literal = this.targetLiteralOf(target, kindOfKey, new Set())
				const value = literal && this.valueIn(literal, prop)
				if (!value) return
				const vNode = unwrapChain(value.node)
				if (vNode.type === "Identifier") {
					const vb = value.module.scopes.byId.get(vNode)?.binding
					if (!vb) return
					target =
						vb.kind === "import" ?
							this.importOf(vb, value.module)
						:	{
								kind: "binding",
								module: value.module,
								binding: vb,
								name: vb.name
							}
				} else
					target = { kind: "expression", module: value.module, node: vNode }
			} else return
		}
		return (
			target.kind === "binding" ?
				this.componentFunctionOfBinding(target.binding, target.module)
			: target.kind === "expression" ?
				this.componentFunctionOfNode(target.node, target.module)
			:	undefined
		)
	}

	private componentFunctionOfBinding(
		binding: Binding,
		module: SourceModule
	): [FunctionNode, SourceModule] | undefined {
		const direct = this.boundFunctionOf(binding, module)
		if (direct) return direct
		if (binding.kind === "import") {
			const target = this.importOf(binding, module)
			return (
				target.kind === "binding" ?
					this.componentFunctionOfBinding(target.binding, target.module)
				: target.kind === "expression" ?
					this.componentFunctionOfNode(target.node, target.module)
				:	undefined
			)
		}
		if (
			!binding.writes.length &&
			binding.declaration.type === "VariableDeclarator" &&
			binding.declaration.init
		)
			return this.componentFunctionOfNode(binding.declaration.init, module)
	}

	private componentFunctionOfNode(
		node: Node,
		module: SourceModule
	): [FunctionNode, SourceModule] | undefined {
		const unwrapped = namedFunctionOf(unwrapChain(node), module)
		if (isFunctionNode(unwrapped)) return [unwrapped, module]
		// e.g. `React.memo(Comp)` or `forwardRef((props, ref) => ...)`
		if (
			unwrapped.type === "CallExpression" &&
			unwrapped.arguments.length >= 1 &&
			unwrapped.arguments[0].type !== "SpreadElement"
		) {
			const callee = unwrapChain(unwrapped.callee)
			const calleeName =
				callee.type === "Identifier" ? callee.name
				: callee.type === "MemberExpression" ? memberNameOf(callee)
				: undefined
			if (calleeName === "memo" || calleeName === "forwardRef") {
				const arg = unwrapChain(unwrapped.arguments[0])
				if (arg.type === "Identifier") {
					const binding = module.scopes.byId.get(arg)?.binding
					return binding && this.componentFunctionOfBinding(binding, module)
				}
				return this.componentFunctionOfNode(arg, module)
			}
		}
	}

	private propTypesOf(
		type: TSType,
		propName: string,
		context: TypeContext,
		module: SourceModule,
		typeArgs: TypeArgs | undefined,
		paramAliases: ReadonlyMap<TSTypeParameter, TSTypeParameter> | undefined,
		kindOfKey: KindOfKey,
		seen: Set<Node>
	): PropTypeEntry[] | undefined {
		switch (type.type) {
			case "TSParenthesizedType":
				return this.propTypesOf(
					type.typeAnnotation,
					propName,
					context,
					module,
					typeArgs,
					paramAliases,
					kindOfKey,
					seen
				)
			case "TSAnyKeyword":
				return
			case "TSTypeLiteral":
				return this.signaturePropTypesOf(
					type.members,
					propName,
					context,
					module,
					typeArgs,
					paramAliases
				)
			case "TSIntersectionType": {
				const result: PropTypeEntry[] = []
				for (const part of type.types) {
					if (part.type === "TSAnyKeyword") return
					const entries = this.propTypesOf(
						part,
						propName,
						context,
						module,
						typeArgs,
						paramAliases,
						kindOfKey,
						seen
					)
					if (entries) result.push(...entries)
				}
				return result
			}
			case "TSUnionType": {
				const result: PropTypeEntry[] = []
				for (const part of type.types) {
					if (part.type === "TSAnyKeyword") return
					const entries = this.propTypesOf(
						part,
						propName,
						context,
						module,
						typeArgs,
						paramAliases,
						kindOfKey,
						seen
					)
					if (entries) result.push(...entries)
				}
				return result
			}
			case "TSTypeReference": {
				const name = type.typeName
				let root = name
				while (root.type === "TSQualifiedName") root = root.left
				if (root.type !== "Identifier") return []
				const qualified =
					name.type === "TSQualifiedName" && name.left === root ?
						name.right.name
					: name.type === "Identifier" ? undefined
					: null
				const utility =
					qualified === undefined ? root.name
					: typeof qualified === "string" && root.name === "React" ? qualified
					: undefined
				const args = type.typeArguments?.params ?? []
				if (
					utility &&
					args[0] &&
					(utility === "PropsWithChildren" ||
						utility === "Partial" ||
						utility === "Required" ||
						utility === "Readonly" ||
						utility === "NonNullable" ||
						utility === "Pick" ||
						utility === "Omit")
				) {
					if (
						utility === "Omit" &&
						args[1] &&
						matchesKeyLiteral(args[1], propName) === true
					)
						return []
					if (
						utility === "Pick" &&
						args[1] &&
						matchesKeyLiteral(args[1], propName) === false
					)
						return []
					return this.propTypesOf(
						args[0],
						propName,
						context,
						module,
						typeArgs,
						paramAliases,
						kindOfKey,
						seen
					)
				}
				let resolved: [LocalType, SourceModule] | undefined
				const imported = importedNameOf(module, root.name)
				if (imported) {
					const [specifier, importedName] = imported
					const exportName =
						qualified === undefined ? importedName
						: typeof qualified === "string" && importedName === "*" ? qualified
						: undefined
					if (exportName !== undefined)
						resolved = this.exportedLocalTypeOf(specifier, exportName, module)
				} else if (qualified === undefined) {
					const local = this.localTypeOf(module, root.name)
					if (local) resolved = [local, module]
				}
				if (!resolved) return []
				const [decl, declModule] = resolved
				if (seen.has(decl)) return []
				const declParams = decl.typeParameters?.params ?? []
				const boundArgs = this.bindTypeArgs(
					declParams,
					args,
					context,
					module,
					decl,
					declModule,
					kindOfKey,
					0,
					typeArgs,
					isTopLevelType(decl),
					newTypeEvalState()
				)
				let nextAliasesMap: Map<TSTypeParameter, TSTypeParameter> | undefined
				for (let i = 0; i < declParams.length; i++) {
					const arg = args[i]
					if (
						arg?.type === "TSTypeReference" &&
						arg.typeName.type === "Identifier" &&
						!arg.typeArguments
					) {
						const outer = typeParameterOf(context, arg.typeName.name)
						if (outer) {
							const rootParam = paramAliases?.get(outer) ?? outer
							if (!typeArgs?.has(rootParam)) {
								nextAliasesMap ??= new Map(paramAliases)
								nextAliasesMap.set(declParams[i], rootParam)
							}
						}
					}
				}
				const nextAliases = nextAliasesMap ?? paramAliases
				seen.add(decl)
				try {
					if (decl.type === "TSTypeAliasDeclaration") {
						return this.propTypesOf(
							decl.typeAnnotation,
							propName,
							decl,
							declModule,
							boundArgs,
							nextAliases,
							kindOfKey,
							seen
						)
					}
					const own = this.signaturePropTypesOf(
						decl.body.body,
						propName,
						decl,
						declModule,
						boundArgs,
						nextAliases
					)
					if (!own) return
					const result = [...own]
					for (const heritage of decl.extends ?? []) {
						const expr = heritage.expression
						const typeName =
							expr.type === "Identifier" ? expr
							: (
								expr.type === "MemberExpression" &&
								!expr.computed &&
								expr.object.type === "Identifier" &&
								expr.property.type === "Identifier"
							) ?
								({
									type: "TSQualifiedName",
									left: expr.object,
									right: expr.property,
									start: expr.start,
									end: expr.end
								} as const)
							:	undefined
						if (!typeName) continue
						const baseRef: TSTypeReference = {
							type: "TSTypeReference",
							typeName,
							typeArguments: heritage.typeArguments,
							start: heritage.start,
							end: heritage.end
						}
						const baseEntries = this.propTypesOf(
							baseRef,
							propName,
							decl,
							declModule,
							boundArgs,
							nextAliases,
							kindOfKey,
							seen
						)
						if (baseEntries) result.push(...baseEntries)
					}
					return result
				} finally {
					seen.delete(decl)
				}
			}
			default:
				return []
		}
	}

	private signaturePropTypesOf(
		signatures: TSSignature[],
		propName: string,
		context: TypeContext,
		module: SourceModule,
		typeArgs: TypeArgs | undefined,
		paramAliases: ReadonlyMap<TSTypeParameter, TSTypeParameter> | undefined
	): PropTypeEntry[] | undefined {
		for (const sig of signatures) {
			if (
				sig.type !== "TSPropertySignature" &&
				sig.type !== "TSMethodSignature"
			)
				continue
			if (keyNameOf(sig) !== propName) continue
			if (sig.type === "TSMethodSignature")
				return [{ type: sig, context, module, typeArgs, paramAliases }]
			if (!sig.typeAnnotation) return
			return [
				{
					type: sig.typeAnnotation.typeAnnotation,
					context,
					module,
					typeArgs,
					paramAliases
				}
			]
		}
		return []
	}

	// e.g. `type Schemas = { user: Type }`, unless the module declares two
	private localTypeOf(
		module: SourceModule,
		name: string
	): LocalType | undefined {
		let types = this.localTypesByModule.get(module)
		if (!types) {
			const found: Record<string, LocalType | null> = Object.create(null)
			walk(module.program, node => {
				if (
					node.type === "TSInterfaceDeclaration" ||
					node.type === "TSTypeAliasDeclaration"
				)
					found[node.id.name] = node.id.name in found ? null : node
				return true
			})
			this.localTypesByModule.set(module, (types = found))
		}
		return types[name] ?? undefined
	}

	// e.g. `f(A)`, `(t => t)(A)` or `new C(A)` for C's constructor; undefined if `f` escapes
	callsOf(
		fn: FunctionNode,
		module: SourceModule
	): (CallExpression | NewExpression)[] | undefined {
		const cls =
			(
				fn.parent?.type === "MethodDefinition" &&
				fn.parent.kind === "constructor"
			) ?
				fn.parent.parent!.parent!
			:	undefined
		const binding = bindingOfFunction(cls ?? fn, module)
		if (cls && (!binding || constructsReflectively(module))) return
		if (binding && (binding.exportNames.length || binding.writes.length)) return
		const result: (CallExpression | NewExpression)[] = []
		for (const id of binding ? binding.references.map(r => r.id) : [fn]) {
			if (isNamed(id, module)) continue
			const [operand, operator] = operatorOf(id)
			if (
				(operator?.type !== "CallExpression" &&
					operator?.type !== "NewExpression") ||
				operator.callee !== operand
			)
				return
			result.push(operator)
		}
		return result
	}

	private patternKindOf(
		node: Node,
		pattern: Node,
		kind: KindBits,
		module: SourceModule,
		kindOfKey: KindOfKey,
		source?: Located
	): KindBits {
		if (node === pattern) return kind
		const parent = node.parent!
		const isRest = parent.type === "RestElement"
		const owner = isRest ? parent.parent! : parent
		// e.g. `type(...)` for `user` in `const { user } = { user: type(...) }`
		const held =
			source &&
			parent.type !== "AssignmentPattern" &&
			this.destructuredValueOf(
				owner.type === "Property" ? owner.parent! : owner,
				pattern,
				source
			)
		const literal =
			held && this.literalOf(held.node, held.module, held.kindOfKey)
		if (literal) {
			const value =
				isRest ? undefined : this.valueIn(literal, keyIn(owner, node))
			return value ?
					this.transfer(value.node, value.module, value.kindOfKey)
				:	kinds.data |
						(value === null ? 0 : this.heldKindOf(literal)) |
						unsureOf(kind)
		}
		// e.g. `User` in `const { User } = S`, with `S` a namespace import
		const exported =
			held &&
			parent.type === "Property" &&
			this.namespaceExportOf(held.node, keyNameOf(parent), held.module)
		if (exported) return this.targetKindOf(exported, held.kindOfKey)
		const alias =
			held && parent.type === "Property" ?
				this.aliasKindOf(
					held.node,
					keyNameOf(parent),
					held.module,
					held.kindOfKey
				)
			:	undefined
		if (alias !== undefined) return alias
		switch (parent.type) {
			case "Property":
				return memberKindOf(
					this.patternKindOf(
						parent.parent!,
						pattern,
						kind,
						module,
						kindOfKey,
						source
					),
					keyNameOf(parent)
				)
			case "AssignmentPattern":
				return (
					this.patternKindOf(parent, pattern, kind, module, kindOfKey, source) |
					this.transfer(parent.right, module, kindOfKey)
				)
			default:
				return memberKindOf(
					this.patternKindOf(
						parent.type === "RestElement" && parent !== pattern ?
							parent.parent!
						:	parent,
						pattern,
						kind,
						module,
						kindOfKey,
						source
					),
					undefined
				)
		}
	}

	private destructuredValueOf(
		node: Node,
		pattern: Node,
		source: Located,
		seen = new Set<Node>()
	): Located | null | undefined {
		if (node === pattern) return source
		const owner = node.parent!
		if (owner.type !== "Property" && owner.type !== "ArrayPattern") return
		const held = this.destructuredValueOf(
			owner.type === "Property" ? owner.parent! : owner,
			pattern,
			source,
			seen
		)
		const literal =
			held && this.literalOf(held.node, held.module, held.kindOfKey, seen)
		return literal && this.valueIn(literal, keyIn(owner, node), seen)
	}

	private returnKindIn(
		fn: FunctionNode,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		if (fn.generator || !fn.body) return kinds.data
		const returned = this.returnedKindIn(fn.body, module, kindOfKey)
		return annotate(
			// e.g. a Type from `await load()`, which the build doesn't follow
			fn.async ? lostOf(returned) : returned,
			// e.g. data for `(): Promise<{ id: string }>`, as for a parameter
			fn.returnType ?
				this.typeKindOf(fn.returnType, fn, module, kindOfKey)
			:	undefined
		)
	}

	private returnedKindIn(
		body: NonNullable<FunctionNode["body"]>,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		if (body.type !== "BlockStatement")
			return this.transfer(body, module, kindOfKey)
		const statements = body.body
		// one that can end without a return statement returns undefined
		let result =
			statements[statements.length - 1]?.type === "ReturnStatement" ?
				0
			:	kinds.data
		walk(body, node => {
			if (isFunctionNode(node)) return false
			if (node.type === "ReturnStatement") {
				result |=
					node.argument ?
						this.transfer(node.argument, module, kindOfKey)
					:	kinds.data
			}
			return true
		})
		return result
	}

	private targetKindOf(
		target: ImportTarget,
		kindOfKey: KindOfKey,
		seen = new Set<SourceModule>()
	): KindBits {
		switch (target.kind) {
			case "arktype":
				return exportKindOf(target.name)
			case "arktypeNamespace":
				return kinds.otherArk
			case "binding":
				return kindOfKey(target.binding, target.module)
			case "expression":
				return this.transfer(target.node, target.module, kindOfKey)
			// e.g. `S` in `const { User } = S`, holding what its module exports
			case "namespace": {
				if (seen.has(target.module)) return kinds.data
				seen.add(target.module)
				let held = 0
				for (const name in target.module.scopes.exportsByName) {
					held |= this.targetKindOf(
						this.exportOf(target.module, name),
						kindOfKey,
						seen
					)
				}
				for (const specifier of target.module.scopes.starExports) {
					const exported = this.resolve(specifier, target.module)
					held |=
						exported instanceof SourceModule ?
							this.targetKindOf(
								{ kind: "namespace", module: exported },
								kindOfKey,
								seen
							)
						: exported.kind === "arktypeNamespace" ? kinds.otherArk
						: kinds.data
				}
				return holderOf(held)
			}
			default:
				return kinds.data
		}
	}

	private transfer(
		node: Node,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const cast = castOf(node)
		if (cast) {
			// a cast is data whatever reached it
			if (
				this.annotatedKindOf(cast, module, () => kinds.unknown) === kinds.data
			)
				return kinds.data
			return annotate(
				this.transfer(unwrapChain(node), module, kindOfKey),
				this.annotatedKindOf(cast, module, kindOfKey)
			)
		}
		node = unwrapChain(node)
		const cached =
			this.bindingKindOfKeys.has(kindOfKey) ?
				undefined
			:	this.kindsByNode.get(node)
		if (cached !== undefined) return cached
		switch (node.type) {
			case "Identifier": {
				const binding = module.scopes.byId.get(node)?.binding
				return binding ? kindOfKey(binding, module) : kinds.data
			}
			case "ArrowFunctionExpression":
			case "FunctionExpression":
				return functionKindOf(kindOfKey(node, module))
			case "MemberExpression": {
				const exported = this.namespaceMemberOf(node, module)
				if (exported) return this.targetKindOf(exported, kindOfKey)
				return this.memberKindIn(
					node,
					{ node: node.object, module, kindOfKey },
					new Set()
				)
			}
			case "CallExpression":
			case "TaggedTemplateExpression":
				return this.calledKindOf(node, module, kindOfKey)
			case "ConditionalExpression":
				return (
					this.transfer(node.consequent, module, kindOfKey) |
					this.transfer(node.alternate, module, kindOfKey)
				)
			case "LogicalExpression":
				return (
					this.transfer(node.left, module, kindOfKey) |
					this.transfer(node.right, module, kindOfKey)
				)
			case "SequenceExpression":
				return this.transfer(
					node.expressions[node.expressions.length - 1],
					module,
					kindOfKey
				)
			case "AssignmentExpression":
				return node.operator === "=" ?
						this.transfer(node.right, module, kindOfKey)
					:	kinds.data
			case "ObjectExpression":
			case "ArrayExpression":
				return this.holderKindOf(node, { node, module, kindOfKey })
			case "ThisExpression":
			case "NewExpression":
				return this.thisKindOf(node, module, kindOfKey)
			case "AwaitExpression":
				return this.transfer(node.argument, module, kindOfKey)
			default:
				return kinds.data
		}
	}

	// what a call returns: a Type from arktype's parsers or a Scope's, a
	// Generic from a definition with parameters, or what its callee returns
	private calledKindOf(
		node: CallExpression | TaggedTemplateExpression,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const callee = unwrapChain(
			node.type === "CallExpression" ? node.callee : node.tag
		)
		// e.g. `type({ a: "string" })`, as only parameters make a Generic
		if (
			node.type === "CallExpression" &&
			definesType(node) &&
			this.arkExportNameOf(callee, module) === "type"
		)
			return kinds.type
		if (
			callee.type === "MemberExpression" &&
			(memberNameOf(callee) as never) in typeParserTypes &&
			this.arkExportNameOf(callee.object, module) === "type"
		)
			return kinds.type
		// e.g. `$.type("User")`, with `$` a Scope, or `type.declare<User>().type(def)`
		if (
			node.type === "CallExpression" &&
			definesType(node) &&
			callee.type === "MemberExpression" &&
			memberNameOf(callee) === "type" &&
			(this.scopeCallOf(callee.object, module, kindOfKey) ||
				this.isDeclaration(callee.object, module, kindOfKey))
		)
			return kinds.type
		if (
			node.type === "CallExpression" &&
			this.definesGeneric(node, module, kindOfKey)
		)
			return genericKind
		const fn =
			this.functionOf(callee, module) ??
			this.methodOf(callee, module, kindOfKey)
		if (!fn) {
			const unrefed = node.type === "CallExpression" && unrefedOf(node, module)
			if (unrefed) return this.transfer(unrefed, module, kindOfKey)
			if (node.type === "CallExpression") {
				const global = this.globalMemberOf(callee, module)
				if (
					global &&
					global in identityObjectMethods &&
					node.arguments[0] &&
					node.arguments[0].type !== "SpreadElement"
				)
					return this.transfer(node.arguments[0], module, kindOfKey)
				if (global && global in predicateObjectMethods) return kinds.data
			}
			return (
				callKindOf(this.transfer(callee, module, kindOfKey)) |
				(node.type === "CallExpression" ?
					this.builtinPassedOf(node, module, kindOfKey)
				:	0)
			)
		}
		if (node.type !== "CallExpression" || !runtimeParamsOf(fn[0]).length)
			return kindOfKey(...fn)
		// e.g. `withId(A)` with `withId = t => t.and({ id: "string" })`
		return kindOfKey(this.applicationOf(node, fn[0], module, kindOfKey), fn[1])
	}

	// what a literal holds, or data while it's being resolved: e.g. `{ a: o.a }`
	// holds nothing until it holds something else
	private holderKindOf(node: Node, literal: Located): KindBits {
		if (this.resolving.has(node)) return kinds.data
		this.resolving.add(node)
		try {
			return holderOf(this.heldKindOf(literal))
		} finally {
			this.resolving.delete(node)
		}
	}

	// `this`, or what `new` creates: the object or class that owns it
	private thisKindOf(
		node: ThisExpression | NewExpression,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const owner = node.type === "ThisExpression" && ownerOf(node)
		if (owner && owner.type === "ObjectExpression")
			return this.transfer(owner, module, kindOfKey)
		// e.g. `static self = this`, which holds nothing until it holds something else
		const statics = node.type === "ThisExpression" && staticOwnerOf(node)
		if (statics)
			return this.holderKindOf(node, { node: statics, module, kindOfKey })
		const cls = this.classOf(node, module, kindOfKey)
		return (
			cls ? this.instanceKindOf(cls, kindOfKey)
			: node.type === "NewExpression" ?
				this.builtinPassedOf(node, module, kindOfKey)
			:	kinds.data
		)
	}

	// what `node` reads off `object`, where its name decides the read as the
	// member's own kind: e.g. a method's declared return, off whichever of
	// `globalForSteam.steam || new SteamClient(key)` holds the instance
	private memberKindIn(
		node: MemberExpression,
		object: Located,
		distributed: Set<Node>
	): KindBits {
		const alternatives = this.alternativesOf(object, distributed)
		if (alternatives) {
			return alternatives.reduce(
				(kind, alternative) =>
					kind | this.memberKindIn(node, alternative, distributed),
				0
			)
		}
		const { module, kindOfKey } = object
		const name = memberNameOf(node)
		const alias = this.aliasKindOf(object.node, name, module, kindOfKey)
		if (alias !== undefined) return alias
		const literal = this.literalOf(object.node, module, kindOfKey)
		if (literal) {
			// e.g. `o.a` in `const o = { a: o.a }`
			if (this.resolving.has(node)) return 0
			this.resolving.add(node)
			try {
				const value = this.valueIn(literal, name)
				// e.g. `list.at` or `schemas[key]`, which may read what a holder holds
				return value ?
						this.transfer(value.node, value.module, value.kindOfKey)
					:	kinds.data |
							(value === null ? 0 : this.heldKindOf(literal)) |
							unsureOf(this.transfer(object.node, module, kindOfKey))
			} finally {
				this.resolving.delete(node)
			}
		}
		if (typeof name === "string") {
			const cls = this.classOf(object.node, module, kindOfKey)
			if (cls) return kindOfKey(this.memberOf(cls.node, name), cls.module)
		}
		const passed = this.passedMemberKindOf(node, module, kindOfKey)
		if (passed !== undefined) return passed
		// the class of what a Type returns when validation fails
		if (
			name === "errors" &&
			this.arkExportNameOf(object.node, module) === "type"
		)
			return kinds.data
		if (
			typeof name === "string" &&
			name in typeParserKeywords &&
			this.arkExportNameOf(object.node, module) === "type"
		)
			return kinds.type
		return (
			memberKindOf(this.transfer(object.node, module, kindOfKey), name) |
			this.exposedKindOf(node, module, kindOfKey)
		)
	}

	// the values one of which a logical or conditional expression yields, as
	// a const or import holds it, e.g. `globalForSteam.steam` and
	// `new SteamClient(key)` for `steam = globalForSteam.steam || new SteamClient(key)`
	private alternativesOf(
		{ node, module, kindOfKey }: Located,
		distributed: Set<Node>
	): Located[] | undefined {
		node = unwrapChain(node)
		if (node.type === "Identifier") {
			const init = this.constInitOf(node, module, kindOfKey)
			if (!init) return
			;({ module, kindOfKey } = init)
			node = unwrapChain(init.node)
		}
		if (
			(node.type !== "LogicalExpression" &&
				node.type !== "ConditionalExpression") ||
			distributed.has(node)
		)
			return
		distributed.add(node)
		const result: Located[] = []
		const collect = (node: Node) => {
			node = unwrapChain(node)
			if (node.type === "LogicalExpression") {
				collect(node.left)
				collect(node.right)
			} else if (node.type === "ConditionalExpression") {
				collect(node.consequent)
				collect(node.alternate)
			} else result.push({ node, module, kindOfKey })
		}
		collect(node)
		return result
	}

	// e.g. `Object.freeze(A)` or `new Proxy(A, {})`, as a builtin may return
	// what it's passed
	private builtinPassedOf(
		call: CallExpression | NewExpression,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		let root = unwrapChain(call.callee)
		while (root.type === "MemberExpression") root = unwrapChain(root.object)
		if (root.type !== "Identifier" || module.scopes.byId.get(root)?.binding)
			return 0
		return lostOf(
			call.arguments.reduce(
				(kind, arg) => kind | this.transfer(arg, module, kindOfKey),
				0
			)
		)
	}

	private instanceKindOf(cls: Located, kindOfKey: KindOfKey): KindBits {
		let held = 0
		for (const name in fieldValuesOf(cls.node))
			held |= kindOfKey(this.memberOf(cls.node, name), cls.module)
		return holderOf(held)
	}

	private memberOf(owner: Node | Binding, name: unknown): Member {
		let members = this.membersByOwner.get(owner)
		if (!members) this.membersByOwner.set(owner, (members = new Map()))
		let member = members.get(name)
		if (!member) members.set(name, (member = { owner, name }))
		return member
	}

	// e.g. `Object.assign`, unless the module binds `Object`
	private isGlobalMember(
		node: Node,
		module: SourceModule,
		global: string,
		name: string
	): boolean {
		node = unwrapChain(node)
		if (node.type !== "MemberExpression" || memberNameOf(node) !== name)
			return false
		const object = unwrapChain(node.object)
		return (
			object.type === "Identifier" &&
			object.name === global &&
			!module.scopes.byId.get(object)?.binding
		)
	}

	private classOf(
		node: Node,
		module: SourceModule,
		kindOfKey: KindOfKey
	): Located | undefined {
		node = unwrapChain(node)
		if (node.type === "ThisExpression") {
			const owner = ownerOf(node)
			return owner && owner.type !== "ObjectExpression" ?
					{ node: owner, module, kindOfKey }
				:	undefined
		}
		const literal = this.literalOf(
			node.type === "NewExpression" ? node.callee : node,
			module,
			kindOfKey
		)
		return (
				literal?.node.type === "ClassDeclaration" ||
					literal?.node.type === "ClassExpression"
			) ?
				literal
			:	undefined
	}

	private fieldKindIn(
		cls: Node,
		name: unknown,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const values = fieldValuesOf(cls)[name as string]
		let held = 0
		for (const value of values ?? []) {
			// e.g. `schema` in `constructor(readonly schema: Schema) {}`
			const param = module.scopes.bindingsById.get(value)
			held |=
				param ? kindOfKey(param, module)
				: (
					value.parent?.type === "MethodDefinition" &&
					value.parent.kind === "get"
				) ?
					kindOfKey(value as FunctionNode, module)
				:	this.transfer(value, module, kindOfKey)
		}
		// e.g. `repo.schema = User`, which may write an instance's field
		for (const value of memberWritesOf(module)[name as string] ?? [])
			held |= this.transfer(value, module, kindOfKey)
		const parent =
			"superClass" in cls &&
			cls.superClass &&
			this.classOf(cls.superClass, module, kindOfKey)
		if (parent && this.mayDeclare(parent, name))
			held |= kindOfKey(this.memberOf(parent.node, name), parent.module)
		// e.g. a field a decorator or a subclass the build can't read sets
		else if (!values) held |= opaque
		return lostOf(held)
	}

	private mayDeclare(
		cls: Located,
		name: unknown,
		seen = new Set<Node>()
	): boolean {
		if (fieldValuesOf(cls.node)[name as string] || seen.has(cls.node))
			return true
		seen.add(cls.node)
		const superClass = "superClass" in cls.node && cls.node.superClass
		if (!superClass) return false
		const parent = this.classOf(superClass, cls.module, cls.kindOfKey)
		return !parent || this.mayDeclare(parent, name, seen)
	}

	// e.g. data for `opts.db` given `route({ db, input: type(...) })`, or
	// `$setup.User` in a Vue render function
	private exposedKindOf(
		member: MemberExpression,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const object = unwrapChain(member.object)
		const name = memberNameOf(member)
		const context = module.scopes.byId.get(object)?.binding
		if (
			context?.kind !== "param" ||
			!(context.name in componentContexts) ||
			typeof name !== "string"
		)
			return 0
		const { bindings } = module.scopes.root
		if (bindings[name]) return kindOfKey(bindings[name], module)
		const options =
			bindings._sfc_main &&
			this.bindingLiteralOf(bindings._sfc_main, module, kindOfKey, new Set())
		let result = 0
		for (const key of ["setup", "data"]) {
			const fn = options && this.valueIn(options, key)
			const returned = fn && isFunctionNode(fn.node) && returnedOf(fn.node)
			const exposed =
				returned && this.literalOf(returned, fn.module, fn.kindOfKey)
			const value = exposed && this.valueIn(exposed, name)
			if (value)
				result |= this.transfer(value.node, value.module, value.kindOfKey)
		}
		return result
	}

	private passedMemberKindOf(
		member: MemberExpression,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits | undefined {
		const object = unwrapChain(member.object)
		const binding = module.scopes.byId.get(object)?.binding
		if (binding?.kind !== "param" || binding.id.parent?.type === "RestElement")
			return
		const fn = binding.declaration as FunctionNode
		if (
			!runtimeParamsOf(fn).includes(binding.id as never) ||
			!this.callsOf(fn, module) ||
			binding.writes.length ||
			this.annotatedKindOf(binding.id, module, kindOfKey) !== undefined
		)
			return
		return kindOfKey(this.memberOf(binding, memberNameOf(member)), module)
	}

	private passedMemberKindIn(
		param: Binding,
		name: unknown,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits {
		const fn = param.declaration as FunctionNode
		const index = runtimeParamsOf(fn).indexOf(param.id as never)
		let result = 0
		for (const call of this.callsOf(fn, module)!) {
			const args = call.arguments
			const spread = args.findIndex(arg => arg.type === "SpreadElement")
			const arg = args[index]
			if (spread !== -1 && spread <= index) {
				result |= memberKindOf(
					this.argKindOf(call, runtimeParamsOf(fn), index, module, kindOfKey),
					name
				)
				continue
			}
			if (!arg) {
				result |= kinds.data
				continue
			}
			const literal = this.literalOf(arg, module, kindOfKey)
			const value = literal && this.valueIn(literal, name)
			result |=
				value ? this.transfer(value.node, value.module, value.kindOfKey)
				: value === null ? kinds.data
				: memberKindOf(this.transfer(arg, module, kindOfKey), name)
		}
		return result
	}

	private applicationOf(
		call: CallExpression,
		fn: FunctionNode,
		module: SourceModule,
		kindOfKey: KindOfKey
	): Application {
		const params = runtimeParamsOf(fn)
		const args = params.map((_, i) =>
			this.argKindOf(call, params, i, module, kindOfKey)
		)
		let applications = this.applicationsByFn.get(fn)
		if (!applications) this.applicationsByFn.set(fn, (applications = new Map()))
		const id = args.join()
		let result = applications.get(id)
		if (!result) applications.set(id, (result = { fn, args }))
		return result
	}

	private appliedKindOfKey(
		{ fn, args }: Application,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindOfKey {
		const params = runtimeParamsOf(fn)
		const derived = new Map<Key, KindBits>()
		const result: KindOfKey = (key, keyModule) => {
			const index =
				"kind" in key && key.kind === "param" && key.declaration === fn ?
					params.findIndex(param => contains(param, key.id))
				:	undefined
			// what fn declares, for the `T` passed, e.g. `N` in
			// `{ const N = T.or("null"); return N }`
			const anchor = anchorOf(key)
			if (
				index === undefined &&
				(keyModule !== module || anchor === fn || !contains(fn, anchor))
			)
				return kindOfKey(key, keyModule)
			let kind = derived.get(key)
			if (kind !== undefined) return kind
			// read while derived: a parameter holds what the call passes, else
			// what any call gives it
			kind =
				index === undefined ? kindOfKey(key, keyModule)
				: index === -1 ? kinds.data
				: this.patternKindOf(
						(key as Binding).id,
						params[index],
						args[index],
						module,
						result
					)
			derived.set(key, kind)
			kind =
				index === undefined ?
					this.keyKindOf(key, keyModule, result)
				:	kind | this.writtenKindOf(key as Binding, module, result)
			derived.set(key, kind)
			return kind
		}
		this.bindingKindOfKeys.add(result)
		return result
	}

	private literalOf(
		node: Node,
		module: SourceModule,
		kindOfKey: KindOfKey,
		seen = new Set<Node>()
	): Located | undefined {
		node = unwrapChain(node)
		if (seen.has(node)) return
		seen.add(node)
		switch (node.type) {
			case "ObjectExpression":
			case "ArrayExpression":
			case "ClassExpression":
				return { node, module, kindOfKey }
			case "ThisExpression": {
				const cls = staticOwnerOf(node)
				return cls && { node: cls, module, kindOfKey }
			}
			case "Identifier": {
				const binding = module.scopes.byId.get(node)?.binding
				return (
					binding && this.bindingLiteralOf(binding, module, kindOfKey, seen)
				)
			}
			case "MemberExpression": {
				const exported = this.namespaceMemberOf(node, module)
				if (exported) return this.targetLiteralOf(exported, kindOfKey, seen)
				const object = this.literalOf(node.object, module, kindOfKey, seen)
				const value = object && this.valueIn(object, memberNameOf(node), seen)
				return value ?
						this.literalOf(value.node, value.module, value.kindOfKey, seen)
					:	undefined
			}
			case "CallExpression": {
				const fn = this.functionOf(node.callee, module)
				const body = fn && returnedOf(fn[0])
				return body ?
						this.literalOf(
							body,
							fn[1],
							this.appliedKindOfKey(
								this.applicationOf(node, fn[0], module, kindOfKey),
								fn[1],
								kindOfKey
							),
							seen
						)
					:	undefined
			}
		}
	}

	private aliasKindOf(
		object: Node,
		name: unknown,
		module: SourceModule,
		kindOfKey: KindOfKey
	): KindBits | undefined {
		const definition = this.moduleDefinitionOf(object, module, kindOfKey)
		const alias = definition && this.aliasIn(definition, name)
		// a name it lacks may still be a member written in or inherited
		if (!alias) return
		if (alias.isGeneric) return kinds.otherArk | kinds.returnsType
		const { node, module: valueModule, kindOfKey: valueKindOfKey } = alias.value
		if (this.moduleDefinitionOf(node, valueModule, valueKindOfKey))
			return kinds.otherArk
		const value = unwrapChain(node)
		// a definition, which a Scope resolves to a Type
		if (
			value.type === "Literal" ||
			value.type === "TemplateLiteral" ||
			value.type === "ObjectExpression" ||
			value.type === "ArrayExpression"
		)
			return kinds.type
		// e.g. a Type, but not a Module, Generic or thunk the build can't see into
		return isOnlyType(this.transfer(value, valueModule, valueKindOfKey)) ?
				kinds.type
			:	undefined
	}

	private moduleDefinitionOf(
		node: Node,
		module: SourceModule,
		kindOfKey: KindOfKey,
		seen = new Set<Node>()
	): Located | undefined {
		node = unwrapChain(node)
		if (seen.has(node)) return
		seen.add(node)
		if (node.type === "Identifier") {
			const init = this.constInitOf(node, module, kindOfKey)
			return (
				init &&
				this.moduleDefinitionOf(init.node, init.module, init.kindOfKey, seen)
			)
		}
		if (node.type === "MemberExpression") {
			// e.g. `defs.shop` with `import * as defs from "./defs.ts"`
			const init = this.constInitOf(node, module, kindOfKey)
			if (init) {
				return this.moduleDefinitionOf(
					init.node,
					init.module,
					init.kindOfKey,
					seen
				)
			}
			// e.g. `M.sub` with `sub: type.module({ ... })`
			const parent = this.moduleDefinitionOf(
				node.object,
				module,
				kindOfKey,
				seen
			)
			const alias = parent && this.aliasIn(parent, memberNameOf(node))
			return alias && !alias.isGeneric ?
					this.moduleDefinitionOf(
						alias.value.node,
						alias.value.module,
						alias.value.kindOfKey,
						seen
					)
				:	undefined
		}
		if (node.type !== "CallExpression") return
		const callee = unwrapChain(node.callee)
		if (callee.type !== "MemberExpression") return
		const method = memberNameOf(callee)
		// `scope({ ... }).export()` or `type.module({ ... })`
		const call =
			(
				method === "module" &&
				this.arkExportNameOf(callee.object, module) === "type"
			) ?
				{ node, module, kindOfKey }
			: method === "export" ? this.scopeCallOf(callee.object, module, kindOfKey)
			: undefined
		const arg = (call?.node as CallExpression | undefined)?.arguments[0]
		const definition =
			arg &&
			arg.type !== "SpreadElement" &&
			this.literalOf(arg, call!.module, call!.kindOfKey)
		return definition && definition.node.type === "ObjectExpression" ?
				definition
			:	undefined
	}

	// e.g. `scope({ ... })`, `generic("t")({ ... })` or `type("<t>", { ... })`
	private definesGeneric(
		call: CallExpression,
		module: SourceModule,
		kindOfKey: KindOfKey
	): boolean {
		const callee = unwrapChain(call.callee)
		const [params] = call.arguments
		if (
			call.arguments.length === 2 &&
			params.type === "Literal" &&
			/^<.*>$/.test(String(params.value))
		)
			return this.isParser(callee, "type", module, kindOfKey)
		if (callee.type !== "CallExpression") return false
		const parser = unwrapChain(callee.callee)
		return (
			this.arkExportNameOf(parser, module) === "generic" ||
			this.isParser(parser, "generic", module, kindOfKey)
		)
	}

	private isParser(
		node: Node,
		name: "type" | "generic",
		module: SourceModule,
		kindOfKey: KindOfKey
	): boolean {
		if (name === "type" && this.arkExportNameOf(node, module) === "type")
			return true
		return (
			node.type === "MemberExpression" &&
			memberNameOf(node) === name &&
			(this.arkExportNameOf(node.object, module) === "type" ||
				!!this.scopeCallOf(node.object, module, kindOfKey))
		)
	}

	// e.g. `type.declare<User>()` or `$.declare<User>()`, which returns `{ type }`
	// holding the parser it's read off. Read as a member of a Type parser, it
	// would be any arktype value, so the Type its `type` defines would be one a
	// call returning it loses track of
	private isDeclaration(
		node: Node,
		module: SourceModule,
		kindOfKey: KindOfKey
	): boolean {
		node = unwrapChain(node)
		if (node.type !== "CallExpression") return false
		const callee = unwrapChain(node.callee)
		return (
			callee.type === "MemberExpression" &&
			memberNameOf(callee) === "declare" &&
			(this.arkExportNameOf(callee.object, module) === "type" ||
				!!this.scopeCallOf(callee.object, module, kindOfKey))
		)
	}

	private scopeCallOf(
		node: Node,
		module: SourceModule,
		kindOfKey: KindOfKey,
		seen = new Set<Node>()
	): Located | undefined {
		node = unwrapChain(node)
		if (seen.has(node)) return
		seen.add(node)
		if (node.type === "Identifier" || node.type === "MemberExpression") {
			const init = this.constInitOf(node, module, kindOfKey)
			return (
				init && this.scopeCallOf(init.node, init.module, init.kindOfKey, seen)
			)
		}
		return (
				node.type === "CallExpression" &&
					this.arkExportNameOf(node.callee, module) === "scope"
			) ?
				{ node, module, kindOfKey }
			:	undefined
	}

	// e.g. `shop` or `defs.shop`, imported from where it's declared
	private constInitOf(
		node: Node,
		module: SourceModule,
		kindOfKey: KindOfKey
	): Located | undefined {
		if (node.type === "MemberExpression") {
			const target = this.namespaceMemberOf(node, module)
			return target && this.targetInitOf(target, kindOfKey)
		}
		const binding = module.scopes.byId.get(node)?.binding
		return binding && this.bindingInitOf(binding, module, kindOfKey)
	}

	private bindingInitOf(
		binding: Binding,
		module: SourceModule,
		kindOfKey: KindOfKey
	): Located | undefined {
		if (binding.writes.length || this.writesThrough(binding, module).length)
			return
		if (binding.kind === "import")
			return this.targetInitOf(this.importOf(binding, module), kindOfKey)
		const declaration = binding.declaration
		return (
				binding.kind === "const" &&
					declaration.type === "VariableDeclarator" &&
					declaration.id === binding.id &&
					declaration.init
			) ?
				{ node: declaration.init, module, kindOfKey }
			:	undefined
	}

	private targetInitOf(
		target: ImportTarget,
		kindOfKey: KindOfKey
	): Located | undefined {
		return (
			target.kind === "binding" ?
				this.bindingInitOf(target.binding, target.module, kindOfKey)
			: target.kind === "expression" ?
				{ node: target.node, module: target.module, kindOfKey }
			:	undefined
		)
	}

	// null where the definition has no alias by the name, undefined if unknown
	private aliasIn(
		definition: Located,
		name: unknown
	): { value: Located; isGeneric: boolean } | null | undefined {
		if (typeof name !== "string") return
		const properties = membersOf(definition.node)
		for (let i = properties.length - 1; i >= 0; i--) {
			const property = properties[i]
			if (property.type === "SpreadElement") {
				const { module, kindOfKey } = definition
				const spread =
					this.literalOf(property.argument, module, kindOfKey) ??
					this.moduleDefinitionOf(property.argument, module, kindOfKey)
				const alias =
					spread?.node.type === "ObjectExpression" ?
						this.aliasIn(spread, name)
					:	undefined
				if (alias !== null) return alias
				continue
			}
			const key = "key" in property ? keyNameOf(property) : undefined
			if (
				key === undefined ||
				accessorKindOf(property) ||
				property.type !== "Property"
			)
				return
			const alias = String(key)
			const paramsStart = alias.indexOf("<")
			if (
				alias[0] === "#" ||
				(paramsStart === -1 ? alias : alias.slice(0, paramsStart)) !== name
			)
				continue
			if (property.method) return
			return {
				value: { ...definition, node: property.value },
				isGeneric: paramsStart !== -1
			}
		}
		return null
	}

	private bindingLiteralOf(
		binding: Binding,
		module: SourceModule,
		kindOfKey: KindOfKey,
		seen: Set<Node>
	): Located | undefined {
		if (binding.kind === "import") {
			return this.targetLiteralOf(
				this.importOf(binding, module),
				kindOfKey,
				seen
			)
		}
		const declaration = binding.declaration
		// a literal the program writes holds what the build can't tell
		if (binding.writes.length || this.writesThrough(binding, module).length)
			return
		if (binding.kind === "class")
			return { node: declaration, module, kindOfKey }
		if (
			binding.kind !== "const" ||
			declaration.type !== "VariableDeclarator" ||
			!declaration.init
		)
			return
		// e.g. `{ User }` for `users` in `const { users } = { users: { User } }`
		const held = this.destructuredValueOf(
			binding.id,
			declaration.id,
			{ node: declaration.init, module, kindOfKey },
			seen
		)
		return held ?
				this.literalOf(held.node, held.module, held.kindOfKey, seen)
			:	undefined
	}

	private targetLiteralOf(
		target: ImportTarget,
		kindOfKey: KindOfKey,
		seen: Set<Node>
	): Located | undefined {
		return (
			target.kind === "binding" ?
				this.bindingLiteralOf(target.binding, target.module, kindOfKey, seen)
			: target.kind === "expression" ?
				this.literalOf(target.node, target.module, kindOfKey, seen)
			:	undefined
		)
	}

	// null where the literal holds nothing at the key, undefined if unknown
	private valueIn(
		literal: Located,
		name: unknown,
		seen = new Set<Node>()
	): Located | null | undefined {
		const { node } = literal
		if (node.type === "ArrayExpression") {
			const index =
				typeof name === "number" ? name
				: typeof name === "string" && /^(?:0|[1-9]\d*)$/.test(name) ?
					Number(name)
				:	undefined
			// e.g. `length` or `map`, which no element can replace
			if (index === undefined) return null
			const elements = node.elements.slice(0, index + 1)
			if (elements.some(element => element?.type === "SpreadElement")) return
			const element = node.elements[index]
			return element ? { ...literal, node: element } : null
		}
		const properties = membersOf(node)
		const key = name === undefined ? undefined : String(name)
		for (let i = properties.length - 1; i >= 0; i--) {
			const property = properties[i]
			if (property.type === "SpreadElement") {
				const spread = this.literalOf(
					property.argument,
					literal.module,
					literal.kindOfKey,
					seen
				)
				const value = spread && this.valueIn(spread, name, seen)
				if (value !== null) return value
				continue
			}
			if (!("key" in property)) continue
			const propertyKey = keyNameOf(property)
			if (propertyKey === undefined || key === undefined) return
			if (String(propertyKey) !== key) continue
			const value = memberValueOf(property)
			if (accessorKindOf(property) === "get") {
				const returned = onlyReturnOf(value as FunctionNode)
				return returned && { ...literal, node: returned }
			}
			if (accessorKindOf(property) === "set") return
			return value ? { ...literal, node: value } : null
		}
		if (
			(node.type === "ClassDeclaration" || node.type === "ClassExpression") &&
			node.superClass
		) {
			const parent = this.literalOf(
				node.superClass,
				literal.module,
				literal.kindOfKey,
				seen
			)
			return parent && this.valueIn(parent, name, seen)
		}
		return null
	}

	private heldKindOf(literal: Located, seen = new Set<Node>()): KindBits {
		const { node, module, kindOfKey } = literal
		const isCached =
			!seen.size && !this.resolving.size && kindOfKey === this.finalKindOfKey
		let result = isCached ? this.heldKindsByNode.get(node) : undefined
		if (result !== undefined) return result
		result = 0
		if (seen.has(node)) return result
		seen.add(node)
		for (const member of node.type === "ArrayExpression" ?
			node.elements
		:	membersOf(node)) {
			if (!member || accessorKindOf(member) === "set") continue
			const value = memberValueOf(member)
			if (!value) continue
			if (accessorKindOf(member) === "get") {
				result |= kindOfKey(value as FunctionNode, module)
				continue
			}
			const held = value.type === "SpreadElement" ? value.argument : value
			const nested = this.literalOf(held, module, kindOfKey)
			result |=
				nested ? kinds.data | this.heldKindOf(nested, seen)
				: held === value ? this.transfer(value, module, kindOfKey)
				: memberKindOf(this.transfer(held, module, kindOfKey), undefined)
		}
		if (isCached) this.heldKindsByNode.set(node, result)
		return result
	}

	namespaceMemberOf(
		member: MemberExpression,
		module: SourceModule
	): ImportTarget | undefined {
		return this.namespaceExportOf(member.object, memberNameOf(member), module)
	}

	// e.g. `Caches.Entities.Report` given `export * as Caches from "./stores"`
	// and `export * as Entities from "./entities"` there: a module namespace
	// object is frozen, so each step reads one module's export
	private namespaceExportOf(
		object: Node,
		name: unknown,
		module: SourceModule
	): ImportTarget | undefined {
		if (typeof name !== "string") return
		object = unwrapChain(object)
		let target: ImportTarget | undefined
		if (object.type === "MemberExpression")
			target = this.namespaceMemberOf(object, module)
		else {
			const binding = module.scopes.byId.get(object)?.binding
			if (binding?.kind === "import") target = this.importOf(binding, module)
		}
		if (!target) return
		return (
			target.kind === "namespace" ? this.exportOf(target.module, name)
			: target.kind === "arktypeNamespace" ? arktypeExportOf(target, name)
			: undefined
		)
	}

	// e.g. `T.and` for `T`, or `type(def)` for `type`
	composerOf(node: Node, module: SourceModule): Node | undefined {
		const [operand, operator] = operatorOf(node)
		const kind = this.kindOf(node, module)
		return (
				operator?.type === "MemberExpression" ?
					operator.object === operand &&
					isArk(kind) &&
					isArk(this.kindOf(operator, module))
				: operator?.type === "CallExpression" ?
					operator.callee === operand && isFactory(kind)
				: operator?.type === "TaggedTemplateExpression" ?
					operator.tag === operand && isFactory(kind)
				:	false
			) ?
				operator
			:	undefined
	}

	// e.g. `or` and `T` for `T.or`, or `json` or `assert` where members drops it
	unavailableReadOf(
		node: Node,
		module: SourceModule,
		lacked: ReadonlySet<string>
	): [read: string | undefined, object: Node, isUnsure?: true] | undefined {
		let read: unknown
		let objects: Node[] = []
		let kindOf = (object: Node) => this.kindOf(object, module)
		if (node.type === "MemberExpression") {
			read = memberNameOf(node)
			objects = [node.object]
		} else if (
			(node.type === "Property" || node.type === "RestElement") &&
			node.parent?.type === "ObjectPattern"
		) {
			if (node.type === "Property") read = keyNameOf(node)
			const pattern = node.parent
			let root: Node = pattern
			while (root.parent && isPatternPart(root.parent)) root = root.parent
			const parent = root.parent
			const source =
				parent?.type === "VariableDeclarator" && parent.id === root ?
					parent.init
				: parent?.type === "AssignmentExpression" && parent.left === root ?
					parent.right
				: root.type === "AssignmentPattern" ? root.right
				: undefined
			if (source) {
				objects = [source]
				kindOf = source =>
					this.patternKindOf(
						pattern,
						root,
						this.kindOf(source, module),
						module,
						this.finalKindOfKey
					)
			}
		} else [read, objects] = this.reflectionOf(node, module) ?? [undefined, []]
		// e.g. `User.infer`, which only types a value: a Type reads undefined
		// for it, as a validator does
		if (typeof read === "string" && read in inferenceMembers) return
		// a validator prints its expression as its string
		if (read === "toString" && !lacked.has(read)) read = "expression"
		// every Type and standalone validator is callable (`typeof === "function"`)
		const candidates = objects.filter(
			object => !isProvenNotFunction(object, module)
		)
		const object = candidates.find(object => isOnlyType(kindOf(object)))
		// e.g. `t.or`, `${t}` or `Object.keys(t)`, where `t` may be a Type
		const unsure =
			!object &&
			(node.type === "MemberExpression" || typeof read === "string" ?
				candidates.find(object => isUnsureRead(read, kindOf(object), lacked))
			:	candidates.find(object => kindOf(object) & kinds.type))
		if (unsure) return [read as string, unsure, true]
		return (
				object &&
					(read === undefined ||
						(typeof read === "string" &&
							((!isValidatorMember(read) &&
								!includes(introspectionMembers, read)) ||
								lacked.has(read))))
			) ?
				[read, object]
			:	undefined
	}

	// e.g. `JSON.stringify(T)`, `Object.keys(T)`, `{ ...T }`
	private reflectionOf(
		node: Node,
		module: SourceModule
	): [read: unknown, objects: Node[]] | undefined {
		if (
			node.type === "SpreadElement" &&
			node.parent?.type === "ObjectExpression"
		)
			return [undefined, [node.argument]]
		if (node.type === "ForInStatement") return [undefined, [node.right]]
		// e.g. `${T}` or `"" + T`, which convert it to its string
		if (
			node.type === "TemplateLiteral" &&
			node.parent?.type !== "TaggedTemplateExpression"
		)
			return ["toString", node.expressions]
		if (node.type === "BinaryExpression" && node.operator === "+")
			return ["toString", [node.left, node.right]]
		if (node.type === "AssignmentExpression" && node.operator === "+=")
			return ["toString", [node.right]]
		if (node.type === "BinaryExpression" && node.operator === "in") {
			const key = node.left.type === "Literal" ? node.left.value : undefined
			return [key, [node.right]]
		}
		if (node.type !== "CallExpression") return
		const callee = unwrapChain(node.callee)
		const args = node.arguments.filter(arg => arg.type !== "SpreadElement")
		if (
			callee.type === "Identifier" &&
			callee.name === "String" &&
			!module.scopes.byId.get(callee)?.binding
		)
			return ["toString", args.slice(0, 1)]
		if (callee.type !== "MemberExpression") return
		const global = unwrapChain(callee.object)
		if (global.type !== "Identifier" || module.scopes.byId.get(global)?.binding)
			return
		const name = memberNameOf(callee)
		const [object, key] = args
		return (
			global.name === "JSON" && name === "stringify" ?
				["toJSON", args.slice(0, 1)]
			: (
				global.name === "Reflect" &&
				name === "get" &&
				key?.type === "Literal" &&
				typeof key.value === "string"
			) ?
				[key.value, [object]]
			: (
				(global.name === "Object" &&
					!(typeof name === "string" && name in nonReflectingObjectMethods)) ||
				global.name === "Reflect"
			) ?
				[undefined, args]
			:	undefined
		)
	}

	// e.g. `T.assert` in `T.assert(x)` or `type.errors`
	leavesArk(node: Node, module: SourceModule): boolean {
		for (;;) {
			const [operand, operator] = operatorOf(node)
			if (operator?.type !== "MemberExpression" || operator.object !== operand)
				return false
			if (!isArk(this.kindOf(operator, module))) return true
			node = operator
		}
	}

	// e.g. `getPlaces().type` or `.params`, which a precompiled Scope or Generic lacks
	scopeReadOf(
		node: Node,
		module: SourceModule
	): [read: string, kind: StandInKind] | undefined {
		if (node.type !== "MemberExpression") return
		const name = memberNameOf(node)
		if (typeof name !== "string") return
		const inScope = name in scopeMembers
		const inGeneric = name in genericMembers
		if (!inScope && !inGeneric) return
		const objectKind = this.kindOf(node.object, module)
		if (
			!mayBeOtherArk(objectKind) ||
			(name in typeMemberKinds && (objectKind & kinds.type) !== 0) ||
			this.isArktypeImport(node.object, module)
		)
			return
		const isGeneric =
			(objectKind & kinds.returnsType) !== 0 &&
			(objectKind & kinds.returnsArk) === 0
		return [name, inScope && (!inGeneric || !isGeneric) ? "Scope" : "Generic"]
	}

	// e.g. `getG()("string")` or `(flag ? G : G2)("string")`, instantiating what
	// may be a Generic outside a site, which no member read refuses; a callee
	// that may be a Type or any arktype value is a validation or judged as a site
	genericCallOf(node: Node, module: SourceModule): boolean {
		if (node.type !== "CallExpression") return false
		const callee = unwrapChain(node.callee)
		if (callee.type === "MemberExpression") return false
		const kind = this.kindOf(callee, module)
		return (
			mayBeOtherArk(kind) &&
			(kind & kinds.returnsType) !== 0 &&
			(kind & (kinds.type | kinds.returnsArk)) === 0 &&
			!this.isArktypeImport(callee, module)
		)
	}

	private isArktypeImport(node: Node, module: SourceModule): boolean {
		if (this.arkExportNameOf(node, module)) return true
		const binding = module.scopes.byId.get(node)?.binding
		if (binding?.kind !== "import") return false
		const target = this.importOf(binding, module).kind
		return target === "arktype" || target === "arktypeNamespace"
	}

	// e.g. `() => scope(...)` passed to a function the build doesn't analyze; a
	// held value like `[$]` counts
	reachesUnseen(
		node: Node,
		module: SourceModule,
		isReadable: (exported: ImportTarget) => boolean,
		held = false
	): boolean {
		return this.reaches(node, module, held, {
			exact: new Set(),
			held: new Set(),
			isReadable
		})
	}

	private reaches(
		node: Node,
		module: SourceModule,
		held: boolean,
		reach: Reach
	): boolean {
		const seen = held ? reach.held : reach.exact
		if (seen.has(node)) return false
		seen.add(node)
		const follow = (next: Node) => this.reaches(next, module, held, reach)
		const followExact = (next: Node) => this.reaches(next, module, false, reach)
		const followHeld = (next: Node) => this.reaches(next, module, true, reach)
		const [operand, operator] = operatorOf(node)
		switch (operator?.type) {
			case "MemberExpression": {
				if (operator.object !== operand || isWriteTarget(operator)) return false
				// a read off what may be a Scope is checked by scopeReadOf
				if (!held) return !mayBeOtherArk(this.kindOf(operand, module))
				const kind = this.kindOf(operator, module)
				return (
					(mayBeOtherArk(kind) && followExact(operator)) ||
					(mayHoldArk(kind) && follow(operator))
				)
			}
			case "CallExpression":
			case "NewExpression": {
				if (operator.callee === operand) return held
				const fn = this.functionOf(operator.callee, module)
				if (fn?.[1] !== module) return true
				// e.g. `hand($)` with `hand = s => each(s)`
				const param = runtimeParamsOf(fn[0])[
					operator.arguments.indexOf(operand as never)
				]
				return (
					param?.type !== "Identifier" ||
					this.readsReachUnseen(
						module.scopes.bindingsById.get(param),
						module,
						held,
						reach
					)
				)
			}
			case "ConditionalExpression":
			case "LogicalExpression":
				return (
					(operator.type === "LogicalExpression" ||
						operator.test !== operand) &&
					follow(operator)
				)
			case "SequenceExpression":
				return (
					operator.expressions[operator.expressions.length - 1] === operand &&
					follow(operator)
				)
			case "AwaitExpression":
				return follow(operator)
			case "ArrowFunctionExpression":
				return (
					operator.body === operand &&
					this.returnReachesUnseen(operator, module, held, reach)
				)
			case "ReturnStatement": {
				const fn = enclosingFunctionOf(operator)
				return !!fn && this.returnReachesUnseen(fn, module, held, reach)
			}
			case "VariableDeclarator":
				return (
					operator.id.type !== "Identifier" ||
					this.readsReachUnseen(
						module.scopes.bindingsById.get(operator.id),
						module,
						held,
						reach
					)
				)
			// e.g. `s = $`, after which reading `s` reads the Scope
			case "AssignmentExpression":
				return (
					operator.left !== operand &&
					(operator.left.type !== "Identifier" ||
						this.readsReachUnseen(
							module.scopes.byId.get(operator.left)?.binding,
							module,
							held,
							reach
						) ||
						follow(operator))
				)
			case "Property":
				return operator.value === operand && followHeld(operator.parent!)
			case "ArrayExpression":
				return followHeld(operator)
			// e.g. `[...list]`, or `{ ...$ }`, which copies what a precompiled Scope lacks
			case "SpreadElement":
				return (
					!held ||
					(operator.parent!.type !== "ArrayExpression" &&
						operator.parent!.type !== "ObjectExpression") ||
					follow(operator.parent!)
				)
			// e.g. `"type" in $`
			case "BinaryExpression":
				return operator.operator === "in" && operator.right === operand
			case "ExportDefaultDeclaration":
				return !reach.isReadable({ kind: "expression", module, node: operand })
			// e.g. `typeof $`, or `export { $ }`, checked as its binding is
			case "ExportSpecifier":
			case "ExpressionStatement":
			case "UnaryExpression":
			case "TemplateLiteral":
			case "IfStatement":
			case "SwitchStatement":
			case "SwitchCase":
			case "WhileStatement":
			case "DoWhileStatement":
			case "ForStatement":
			case "TSTypeQuery":
			case undefined:
				return false
		}
		// e.g. thrown, yielded, held by a class field or iterated
		return true
	}

	private readsReachUnseen(
		binding: Binding | undefined,
		module: SourceModule,
		held: boolean,
		reach: Reach
	): boolean {
		return (
			!binding ||
			(!!binding.exportNames.length &&
				!reach.isReadable({
					kind: "binding",
					module,
					binding,
					name: binding.exportNames[0]
				})) ||
			binding.references.some(
				reference =>
					!reference.isWrite && this.reaches(reference.id, module, held, reach)
			)
		)
	}

	// an importer can't read what an exported function returns
	private returnReachesUnseen(
		fn: FunctionNode,
		module: SourceModule,
		held: boolean,
		reach: Reach
	): boolean {
		if (bindingOfFunction(fn, module)?.exportNames.length) return true
		const calls = this.callsOf(fn, module)
		return !calls || calls.some(call => this.reaches(call, module, held, reach))
	}

	// e.g. `o.a = 1`, `list.push(x)` or `Object.assign(o, x)`, changing what a
	// binding holds without assigning it
	writesThrough(binding: Binding, module: SourceModule): Node[] {
		let result = this.writesByBinding.get(binding)
		if (!result) {
			result = []
			this.writesByBinding.set(binding, result)
			for (const reference of binding.references) {
				if (reference.isWrite) continue
				const write = this.writeFrom(reference.id, module)
				if (write) result.push(write)
			}
			// e.g. `static { this.T = User }`, writing its class
			if (binding.kind === "class") {
				walk(binding.declaration, node => {
					if (
						node.type === "MemberExpression" &&
						unwrapChain(node.object).type === "ThisExpression" &&
						staticOwnerOf(node) === binding.declaration &&
						isWriteTarget(node)
					)
						result!.push(writeOf(node))
					return true
				})
			}
		}
		return result
	}

	private writeFrom(node: Node, module: SourceModule): Node | undefined {
		for (;;) {
			const [operand, parent] = operatorOf(node)
			switch (parent?.type) {
				case "MemberExpression": {
					if (parent.object !== operand) return
					if (isWriteTarget(parent)) return writeOf(parent)
					const [callee, call] = operatorOf(parent)
					if (
						call?.type === "CallExpression" &&
						call.callee === callee &&
						(memberNameOf(parent) as never) in mutatingMethods
					)
						return call
					// e.g. `o.a.b = 1`, writing what `o` holds
					node = parent
					continue
				}
				case "CallExpression": {
					const index = parent.arguments.indexOf(operand as never)
					if (index === -1) return
					if (index === 0 && isObjectWrite(parent.callee, module)) return parent
					// e.g. `addB(o)` with `addB = o => { o.b = "number" }`
					const fn = this.functionOf(parent.callee, module)
					const param = fn && runtimeParamsOf(fn[0])[index]
					const written =
						fn &&
						param?.type === "Identifier" &&
						fn[1].scopes.bindingsById.get(param)
					return written && this.writesThrough(written, fn![1]).length ?
							parent
						:	undefined
				}
				// e.g. `const alias = o`, through which the program writes `o`
				case "VariableDeclarator": {
					const alias =
						parent.init === operand && parent.id.type === "Identifier" ?
							module.scopes.bindingsById.get(parent.id)
						:	undefined
					return alias && this.writesThrough(alias, module)[0]
				}
				// e.g. `for (const field of fields) field.x = 1`
				case "ForOfStatement": {
					const declaration = parent.left
					const id =
						(
							parent.right === operand &&
							declaration.type === "VariableDeclaration" &&
							declaration.declarations[0].id.type === "Identifier"
						) ?
							declaration.declarations[0].id
						:	undefined
					const element = id && module.scopes.bindingsById.get(id)
					return element && this.writesThrough(element, module)[0]
				}
				case "ConditionalExpression":
				case "LogicalExpression":
					node = parent
					continue
				default:
					return
			}
		}
	}

	// what may write the value a binding holds as `held` describes: a write at
	// a level it shares, like `[o][0].a = 1`, or where it reaches code the
	// build doesn't follow, like `new Map([["o", o]])`
	mayWritesOf(binding: Binding, module: SourceModule, held: Held): Node[] {
		return this.followOf(binding, module, held).writes
	}

	private followOf(binding: Binding, module: SourceModule, held: Held): Follow {
		const key = `${held.depth}:${held.copied}`
		let follows = this.followsByBinding.get(binding)
		if (!follows) this.followsByBinding.set(binding, (follows = new Map()))
		let result = follows.get(key)
		if (result) return result
		result = { writes: [], holdings: [] }
		follows.set(key, result)
		const outer = this.holdings
		this.holdings = result.holdings
		try {
			for (const reference of binding.references) {
				if (reference.isWrite || isOwnEnumSeed(reference.id, module.scopes))
					continue
				const write = this.mayWriteFrom(reference.id, module, held)
				if (write) result.writes.push(write)
			}
		} catch (e) {
			// one left unfinished would read as writing nothing
			follows.delete(key)
			throw e
		} finally {
			this.holdings = outer
		}
		return result
	}

	// what a method a value holds may write of it through `this`, as
	// `swap() { this.t = T }` does once the program calls `o.swap()`
	mayWritesThroughThis(
		fn: FunctionNode,
		module: SourceModule,
		held: Held
	): Node[] {
		const key = `${held.depth}:${held.copied}`
		let byHeld = this.thisWritesByFn.get(fn)
		if (!byHeld) this.thisWritesByFn.set(fn, (byHeld = new Map()))
		let result = byHeld.get(key)
		if (result) return result
		byHeld.set(key, (result = []))
		for (const node of [...fn.params, fn.body!]) {
			walk(node, child => {
				if (child.type === "ThisExpression") {
					const write = this.mayWriteFrom(child, module, held)
					if (write) result.push(write)
				}
				// a function other than an arrow has a `this` of its own
				return (
					!isFunctionNode(child) || child.type === "ArrowFunctionExpression"
				)
			})
		}
		return result
	}

	// reads the whole program, whose other modules may write what one exports
	readView(view: ProgramView | undefined): void {
		this.view = view
		this.importersById = undefined
		this.elsewhereByHolder = new WeakMap()
	}

	// where another module of the program may write the value a binding, or an
	// expression a module exports under a name (its default export, or what
	// CommonJS sets `exports.name` to), holds `depth` levels down: through an
	// import of it, of an alias exported in its place or of a module
	// re-exporting it
	elsewhereOf(
		module: SourceModule,
		holder: Binding | string,
		depth: number
	): Elsewhere | undefined {
		if (!this.view) return
		const isName = typeof holder === "string"
		const key = isName ? module : holder
		let byDepth = this.elsewhereByHolder.get(key)
		if (!byDepth) this.elsewhereByHolder.set(key, (byDepth = new Map()))
		const depthKey = isName ? `${depth}:${holder}` : depth
		let result = byDepth.get(depthKey)
		if (result === undefined) {
			const held = heldAs(depth)
			result =
				this.findElsewhere(
					isName ?
						[[module, holder, held]]
					:	this.exportsHolding(holder, module, held)
				) ?? null
			byDepth.set(depthKey, result)
		}
		return result ?? undefined
	}

	private findElsewhere(exports: HeldExport[]): Elsewhere | undefined {
		const seen = new Set<string>()
		for (let i = 0; i < exports.length; i++) {
			const [exporter, name, held] = exports[i]
			const key = `${exporter.id}\0${name}\0${held.depth}:${held.copied}`
			if (seen.has(key)) continue
			seen.add(key)
			// code the build doesn't follow may write it too: what loads its
			// module with require() or import(), as tsc's CommonJS does every
			// import, a dependency, or a read of a namespace re-exporting it.
			// The site's factory checks each value it read as it creates the
			// validator, as a build reading one module at a time relies on, so
			// only a write the build sees refuses the site
			for (const edge of this.importersOf(exporter.id)) {
				switch (edge.kind) {
					case "reexport":
						if (edge.name === name) exports.push([edge.module, edge.as, held])
						break
					case "star":
						if (name !== "default") exports.push([edge.module, name, held])
						break
					case "import": {
						if (edge.name !== "*" && edge.name !== name) break
						const write =
							edge.name === "*" ?
								this.namespaceWriteOf(
									edge.binding,
									edge.module,
									name,
									held,
									exports
								)
							:	this.mayWritesOf(edge.binding, edge.module, held)[0]
						if (write) {
							return {
								node: write,
								module: this.moduleOfNode(write) ?? edge.module
							}
						}
						if (edge.name !== "*") {
							exports.push(
								...this.exportsHolding(edge.binding, edge.module, held)
							)
						}
					}
				}
			}
		}
	}

	// where a namespace's reads of an export may write it, adding the names
	// what holds it next is exported as
	private namespaceWriteOf(
		namespace: Binding,
		module: SourceModule,
		name: string,
		held: Held,
		exports: HeldExport[]
	): Node | undefined {
		if (namespace.exportNames.length) return this.escape(namespace.id)
		const outer = this.holdings
		const holdings: Holding[] = (this.holdings = [])
		try {
			for (const reference of namespace.references) {
				const [operand, parent] = operatorOf(reference.id)
				const read =
					parent?.type === "MemberExpression" && parent.object === operand ?
						memberNameOf(parent)
					:	undefined
				// e.g. `ns.other`, another export
				if (typeof read === "string" && read !== name) continue
				// `ns.name` is the export itself, and `ns` holds it as a member
				const write =
					read === name ?
						this.mayWriteFrom(parent!, module, held)
					:	this.mayWriteFrom(reference.id, module, wrapperOf(held))
				if (write) return write
			}
		} finally {
			this.holdings = outer
		}
		for (const holding of holdings) {
			if ("binding" in holding) {
				exports.push(
					...this.exportsHolding(holding.binding, holding.module, holding.held)
				)
			} else exports.push([holding.module, holding.name, holding.held])
		}
	}

	// the names a value is exported as: a binding's own, and those of each
	// binding or default export holding it next
	private exportsHolding(
		binding: Binding,
		module: SourceModule,
		held: Held
	): HeldExport[] {
		const result: HeldExport[] = []
		const visited = new Set<Follow>()
		const visit = (binding: Binding, module: SourceModule, held: Held) => {
			const follow = this.followOf(binding, module, held)
			if (visited.has(follow)) return
			visited.add(follow)
			for (const name of binding.exportNames) result.push([module, name, held])
			for (const holding of follow.holdings) {
				if ("binding" in holding)
					visit(holding.binding, holding.module, holding.held)
				else result.push([holding.module, holding.name, holding.held])
			}
		}
		visit(binding, module, held)
		return result
	}

	private importersOf(id: string): ImporterEdge[] {
		this.importersById ??= this.linkImporters(this.view!)
		return this.importersById.get(id) ?? []
	}

	private linkImporters(view: ProgramView): Map<string, ImporterEdge[]> {
		const result = new Map<string, ImporterEdge[]>()
		for (const id of view.ids) {
			const module = this.modulesById[id]
			if (!(module instanceof SourceModule)) continue
			const add = (specifier: string, edge: ImporterEdge) => {
				const target = view.resolve(specifier, id)
				if (target === undefined) return
				const edges = result.get(target)
				if (edges) edges.push(edge)
				else result.set(target, [edge])
			}
			for (const statement of module.program.body) {
				if (statement.type === "ImportDeclaration") {
					if (statement.importKind === "type") continue
					for (const specifier of statement.specifiers) {
						const binding = module.scopes.bindingsById.get(specifier.local)
						if (!binding) continue
						add(statement.source.value, {
							kind: "import",
							name:
								specifier.type === "ImportNamespaceSpecifier" ? "*"
								: specifier.type === "ImportDefaultSpecifier" ? "default"
								: exportNameOf(specifier.imported),
							binding,
							module
						})
					}
				} else if (statement.type === "ExportNamedDeclaration") {
					if (!statement.source || statement.exportKind === "type") continue
					for (const specifier of statement.specifiers) {
						add(statement.source.value, {
							kind: "reexport",
							name: exportNameOf(specifier.local),
							as: exportNameOf(specifier.exported),
							module
						})
					}
				} else if (statement.type === "ExportAllDeclaration") {
					if (statement.exportKind === "type") continue
					add(
						statement.source.value,
						statement.exported ?
							{ kind: "whole", module, node: statement }
						:	{ kind: "star", module }
					)
				}
			}
		}
		return result
	}

	// the module a node was parsed from
	private moduleOfNode(node: Node): SourceModule | undefined {
		let root = node
		while (root.parent) root = root.parent
		for (const id in this.modulesById) {
			const module = this.modulesById[id]
			if (module instanceof SourceModule && module.program === root)
				return module
		}
	}

	// e.g. `type.valueOf(o)` or `User.and(o)`, which arktype reads
	private isArkCallee(callee: Node, module: SourceModule): boolean {
		callee = unwrapChain(callee)
		return (
			this.isArktypeImport(callee, module) ||
			(callee.type === "MemberExpression" &&
				(this.isArktypeImport(unwrapChain(callee.object), module) ||
					isOnlyArk(this.kindOf(callee.object, module))))
		)
	}

	// e.g. `o.max` given `o = { max: 5 }`, or a member of an enum
	private readsPrimitive(
		member: MemberExpression,
		module: SourceModule
	): boolean {
		const object = unwrapChain(member.object)
		let binding = module.scopes.byId.get(object)?.binding
		if (binding?.kind === "import") {
			const target = this.importOf(binding, module)
			binding = target.kind === "binding" ? target.binding : undefined
		}
		if (binding?.kind === "enum") return true
		const literal = this.literalOf(member.object, module, this.finalKindOfKey)
		const value = literal && this.valueIn(literal, memberNameOf(member))
		return !!value && isPrimitiveNode(unwrapExpression(value.node))
	}

	// e.g. "Object.values" for `Object.values`
	private globalMemberOf(node: Node, module: SourceModule): string | undefined {
		node = unwrapChain(node)
		if (node.type !== "MemberExpression") return
		const object = unwrapChain(node.object)
		const name = memberNameOf(node)
		return (
				object.type === "Identifier" &&
					typeof name === "string" &&
					!module.scopes.byId.get(object)?.binding
			) ?
				`${object.name}.${name}`
			:	undefined
	}

	// a global reading what it's passed, holding none of it after
	private readsOnly(callee: Node, module: SourceModule): boolean {
		callee = unwrapChain(callee)
		if (callee.type === "Identifier") {
			return (
				!module.scopes.byId.get(callee)?.binding &&
				callee.name in readingGlobals
			)
		}
		if (
			callee.type !== "MemberExpression" ||
			callee.object.type !== "Identifier" ||
			module.scopes.byId.get(callee.object)?.binding
		)
			return false
		const name = memberNameOf(callee)
		return (
			typeof name === "string" &&
			!!readingMembersByGlobal[callee.object.name]?.includes(name)
		)
	}

	isEscape(write: Node): boolean {
		return this.escapes.has(write)
	}

	private escape(node: Node): Node {
		this.escapes.add(node)
		return node
	}

	// e.g. `const { a } = o`, through whose bindings the program may write `o`
	private mayWriteThrough(
		pattern: Node,
		held: Held,
		module: SourceModule
	): Node | undefined {
		const holdings = patternHoldingsOf(pattern, held)
		if (!holdings) return this.escape(pattern)
		for (const [id, held] of holdings) {
			const binding = module.scopes.bindingsById.get(id)
			if (!binding || held.depth <= held.copied) continue
			// the program's imports of a package's modules aren't linked
			if (binding.exportNames.length && this.isPackageModule(module))
				return this.escape(id)
			this.holdings?.push({ binding, module, held })
			const [write] = this.mayWritesOf(binding, module, held)
			if (write) return write
		}
	}

	// e.g. `list.forEach(v => { v.a = 1 })`, passing what a receiver holds to a
	// callback, which is unknown unless the build reads it: each parameter
	// holds it by its relation in `params`
	private mayWriteInCallback(
		call: Node,
		arg: Node,
		module: SourceModule,
		held: Held,
		params: Relation[]
	): Node | undefined {
		if (arg.type === "SpreadElement") return this.escape(call)
		const fn = this.calleeOf(arg, module)
		if (!fn) {
			// e.g. `"a"` or `list.find(Boolean)`
			return (
					isReadOnlyArg(arg, this.kindOf(arg, module)) ||
						this.readsOnly(arg, module)
				) ?
					undefined
				:	this.escape(call)
		}
		// `arguments` aliases each parameter
		if (readsArguments(fn[0])) return this.escape(call)
		for (const [i, param] of runtimeParamsOf(fn[0]).entries()) {
			const isRest = param.type === "RestElement"
			// e.g. `(...args) => args[0].a = 1`, whose parameter holds anything
			const through =
				isRest ? unbounded : heldThrough(held, params[i] ?? "none")
			const write =
				through &&
				this.mayWriteThrough(isRest ? param.argument : param, through, fn[1])
			// one in another module is reported where it's passed
			if (write) {
				return (
					fn[1] === module ? write
					: this.escapes.has(write) ? this.escape(call)
					: call
				)
			}
		}
	}

	// each use of a value is followed to what holds it next, and any the build
	// doesn't know leaves its value unknown, as code it can't see may write it
	private mayWriteFrom(
		node: Node,
		module: SourceModule,
		held: Held
	): Node | undefined {
		for (;;) {
			// e.g. `o.a` of `o = { a: type("string") }` or `{ ...o }` of
			// `o = { a: "string" }`, sharing nothing the program can change
			if (held.depth <= held.copied) return
			const [operand, parent] = operatorOf(node)
			switch (parent?.type) {
				case "MemberExpression": {
					// e.g. `o[k]`, reading `k` as a key
					if (parent.object !== operand) return
					// a write to a level it copied changes what it made
					if (isWriteTarget(parent))
						return held.copied ? undefined : writeOf(parent)
					const [callee, call] = operatorOf(parent)
					if (call?.type === "CallExpression" && call.callee === callee) {
						const name = memberNameOf(parent)
						if (!held.copied && (name as never) in mutatingMethods) return call
						// e.g. `T.or(o)` or `schemas.user(data)`, calling a Type
						if (
							isOnlyArk(this.kindOf(operand, module)) ||
							isOnlyArk(this.kindOf(parent, module))
						)
							return
						// e.g. `o.reset()` given `o = { reset() { this.a = 1 } }`, run
						// with its receiver as `this`
						const method = this.methodOf(parent, module, this.finalKindOfKey)
						if (method) {
							const [write] = this.mayWritesThroughThis(...method, held)
							return (
								!write || method[1] === module ? write
								: this.escapes.has(write) ? this.escape(call)
								: call
							)
						}
						const builtin =
							typeof name === "string" ? heldByMethod[name] : undefined
						// one the build doesn't know may do anything with its receiver
						if (!builtin) return this.escape(call)
						const write =
							builtin[1] &&
							call.arguments[0] &&
							this.mayWriteInCallback(
								call,
								call.arguments[0],
								module,
								held,
								builtin[1]
							)
						if (write) return write
						const next = heldThrough(held, builtin[0])
						if (!next) return
						node = call
						held = next
						continue
					}
					// a Type or primitive holds nothing the program writes
					if (
						isOnlyArk(this.kindOf(parent, module)) ||
						this.readsPrimitive(parent, module)
					)
						return
					node = parent
					held = heldThrough(held, "element")!
					continue
				}
				case "CallExpression":
				case "NewExpression": {
					if (parent.callee === operand) return
					if (this.isArkCallee(parent.callee, module)) {
						// e.g. `type.define(o)`, returning what it's passed
						const callee = unwrapChain(parent.callee)
						if (
							callee.type !== "MemberExpression" ||
							memberNameOf(callee) !== "define"
						)
							return
						node = parent
						continue
					}
					const index = parent.arguments.indexOf(operand as never)
					// e.g. `f(...list, o)`, whose parameter `o` is passed to is unknown
					if (
						index === -1 ||
						parent.arguments
							.slice(0, index)
							.some(arg => arg.type === "SpreadElement")
					)
						return this.escape(parent)
					// e.g. `Object.assign(o, x)`, returning `o`
					if (index === 0 && isObjectWrite(parent.callee, module)) {
						if (!held.copied) return parent
						node = parent
						continue
					}
					const global = this.globalMemberOf(parent.callee, module)
					// e.g. `Object.assign({}, o)`, copying what `o` holds
					const relation =
						(
							global === "Object.assign" &&
							parent.arguments[0].type === "ObjectExpression"
						) ?
							"copy"
						: index === 0 && global ? heldByGlobal[global]
						: undefined
					if (relation) {
						// e.g. `Array.from(list, v => v.a = 1)`
						const write =
							global === "Array.from" &&
							parent.arguments[1] &&
							this.mayWriteInCallback(
								parent,
								parent.arguments[1],
								module,
								held,
								["element"]
							)
						if (write) return write
						node = parent
						held = heldThrough(held, relation)!
						continue
					}
					if (this.readsOnly(parent.callee, module))
						return isMethodHolder(node) ? this.escape(parent) : undefined
					const fn = this.calleeOf(parent.callee, module)
					const params = fn && runtimeParamsOf(fn[0])
					const last = params?.[params.length - 1]
					const param =
						params?.[index] ?? (last?.type === "RestElement" ? last : undefined)
					if (!param || readsArguments(fn![0])) return this.escape(parent)
					const write =
						param.type === "RestElement" ?
							this.mayWriteThrough(param.argument, wrapperOf(held), fn![1])
						:	this.mayWriteThrough(param, held, fn![1])
					return (
						write && (this.escapes.has(write) ? this.escape(parent) : parent)
					)
				}
				// e.g. `const alias = o`, through which the program writes `o`
				case "VariableDeclarator":
					return this.mayWriteThrough(parent.id, held, module)
				case "AssignmentExpression": {
					const assigned = module.scopes.byId.get(parent.left)?.binding
					if (!assigned) return this.escape(parent)
					this.holdings?.push({ binding: assigned, module, held })
					const [write] = this.mayWritesOf(assigned, module, held)
					if (write) return write
					node = parent
					continue
				}
				// e.g. `for (const field of fields) field.x = 1`
				case "ForOfStatement":
					return parent.left.type === "VariableDeclaration" ?
							this.mayWriteThrough(
								parent.left.declarations[0].id,
								heldThrough(held, "element")!,
								module
							)
						:	this.escape(parent)
				case "ConditionalExpression":
					if (parent.test === operand) return
					node = parent
					continue
				case "SequenceExpression":
					if (parent.expressions[parent.expressions.length - 1] !== operand)
						return
					node = parent
					continue
				// e.g. `{ o }`, holding `o` as a member
				case "Property":
					if (parent.value !== operand) return
					node = parent.parent!
					held = wrapperOf(held)
					continue
				case "ArrayExpression":
					node = parent
					held = wrapperOf(held)
					continue
				case "SpreadElement": {
					const spread = parent.parent!
					// e.g. `[...list]` or `{ ...o }`, copying what it holds
					if (
						spread.type === "ArrayExpression" ||
						spread.type === "ObjectExpression"
					) {
						node = spread
						held = heldThrough(held, "copy")!
						continue
					}
					// e.g. `type.enumerated(...values)`, which arktype only reads
					if (
						spread.type === "CallExpression" &&
						this.isArkCallee(spread.callee, module)
					)
						return
					return this.escape(spread)
				}
				case "LogicalExpression":
				case "AwaitExpression":
					node = parent
					continue
				case "ArrowFunctionExpression":
				case "ReturnStatement": {
					const fn =
						parent.type === "ReturnStatement" ?
							enclosingFunctionOf(parent)
						:	parent
					const calls = fn && this.callsOf(fn, module)
					if (!calls) return this.escape(parent)
					return this.mayWriteFromCalls(fn!, calls, module, held)
				}
				// e.g. `${o}`, which calls a method it holds
				case "TemplateLiteral":
				case "BinaryExpression":
				case "UnaryExpression":
					if (
						parent.type === "TemplateLiteral" &&
						parent.parent?.type === "TaggedTemplateExpression"
					)
						return this.escape(parent.parent!)
					return isMethodHolder(node) ? this.escape(parent) : undefined
				case "ExpressionStatement":
				case "IfStatement":
				case "SwitchStatement":
				case "SwitchCase":
				case "WhileStatement":
				case "DoWhileStatement":
				case "ForStatement":
				case "ForInStatement":
				case "TSTypeQuery":
				case "ExportSpecifier":
				case undefined:
					return
				// e.g. `export default { o }`, which an importer may write
				case "ExportDefaultDeclaration":
					if (this.isPackageModule(module)) return this.escape(parent)
					this.holdings?.push({ name: "default", module, held })
					return
				// e.g. thrown, yielded or held by a class field
				default:
					return this.escape(parent!)
			}
		}
	}

	// what each call a function returns a value from may write of it, with
	// one the function makes of itself followed by the outer call's
	private mayWriteFromCalls(
		fn: FunctionNode,
		calls: Node[],
		module: SourceModule,
		held: Held
	): Node | undefined {
		const key = `${held.depth}:${held.copied}`
		let returning = this.returning.get(fn)
		if (!returning) this.returning.set(fn, (returning = new Set()))
		if (returning.has(key)) return
		returning.add(key)
		try {
			for (const call of calls) {
				const write = this.mayWriteFrom(call, module, held)
				if (write) return write
			}
		} finally {
			returning.delete(key)
		}
	}

	// the function a call runs, as far as the write analysis follows it: one
	// the build reads, a class instance's method and, where the build reads
	// the whole program, one a package exports
	private calleeOf(
		callee: Node,
		module: SourceModule
	): [FunctionNode, SourceModule] | undefined {
		const fn =
			this.functionOf(callee, module) ?? this.instanceMethodOf(callee, module)
		if (fn || !this.view) return fn
		const definition = this.definitionOf(callee, module)
		return definition && isFunctionNode(definition[0]) ?
				(definition as [FunctionNode, SourceModule])
			:	undefined
	}

	// e.g. `store.add` given `const store = new Store()`
	private instanceMethodOf(
		callee: Node,
		module: SourceModule
	): [FunctionNode, SourceModule] | undefined {
		callee = unwrapChain(callee)
		if (callee.type !== "MemberExpression") return
		const name = memberNameOf(callee)
		const object = unwrapChain(callee.object)
		const binding = module.scopes.byId.get(object)?.binding
		const init =
			(
				binding?.kind === "const" &&
				binding.declaration.type === "VariableDeclarator" &&
				binding.declaration.init
			) ?
				unwrapExpression(binding.declaration.init)
			:	undefined
		if (
			typeof name !== "string" ||
			init?.type !== "NewExpression" ||
			!readsOnlyMembers(binding!)
		)
			return
		const cls = this.instanceClassOf(init.callee, module)
		return cls && methodIn(cls[0], name, cls[1])
	}

	// e.g. `Store` of `class Store {}`, unless the program may change it, or
	// one a package exports where the build reads the whole program
	private instanceClassOf(
		node: Node,
		module: SourceModule
	): [Class, SourceModule] | undefined {
		node = unwrapChain(node)
		const binding = module.scopes.byId.get(node)?.binding
		if (binding?.kind === "class") {
			return (
					readsOnlyMembers(binding) &&
						!this.writesThrough(binding, module).length
				) ?
					[binding.declaration as Class, module]
				:	undefined
		}
		const definition = this.view && this.definitionOf(node, module)
		return (
				definition &&
					(definition[0].type === "ClassDeclaration" ||
						definition[0].type === "ClassExpression")
			) ?
				(definition as [Class, SourceModule])
			:	undefined
	}

	// the function or class a value names, read through a package's modules:
	// e.g. `register` of `import { register } from "registry"`, or
	// `registry_1.register` of `const registry_1 = require("./registry")`
	private definitionOf(
		node: Node,
		module: SourceModule,
		seen = new Set<string>()
	): [Node, SourceModule] | undefined {
		node = namedFunctionOf(unwrapChain(node), module)
		if (
			isFunctionNode(node) ||
			node.type === "ClassDeclaration" ||
			node.type === "ClassExpression"
		)
			return [node, module]
		const [object, member] =
			node.type === "MemberExpression" ?
				[unwrapChain(node.object), memberNameOf(node)]
			:	[node, undefined]
		const binding =
			object.type === "Identifier" ?
				(module.scopes.byId.get(object)?.binding ??
				module.scopes.bindingsById.get(object))
			:	undefined
		if (!binding || binding.writes.length) return
		const source = sourceOf(binding)
		if (!source) {
			if (member !== undefined) return
			if (binding.kind === "function" || binding.kind === "class")
				return [binding.declaration, module]
			const init =
				binding.kind === "const" &&
				binding.declaration.type === "VariableDeclarator" &&
				binding.declaration.init
			return init ? this.definitionOf(init, module, seen) : undefined
		}
		const [specifier, imported] = source
		const name =
			imported === "*" ? member
			: member === undefined ? imported
			: undefined
		const target =
			typeof name === "string" ?
				this.packageModuleOf(specifier, module)
			:	undefined
		return target && this.exportedDefinitionOf(target, name as string, seen)
	}

	private exportedDefinitionOf(
		module: SourceModule,
		name: string,
		seen: Set<string>
	): [Node, SourceModule] | undefined {
		const key = `${module.id}\0${name}`
		if (seen.has(key)) return
		seen.add(key)
		const entry = module.scopes.exportsByName[name]
		if (entry?.kind === "reexport") {
			const target = this.packageModuleOf(entry.specifier, module)
			return target && this.exportedDefinitionOf(target, entry.name, seen)
		}
		const value =
			entry?.kind === "binding" ? entry.binding.id
			: entry?.kind === "expression" ? entry.node
			: entry ? undefined
			: commonExportOf(module, name)
		if (value) return this.definitionOf(value, module, seen)
		if (entry) return
		for (const specifier of module.scopes.starExports) {
			const target = this.packageModuleOf(specifier, module)
			const result = target && this.exportedDefinitionOf(target, name, seen)
			if (result) return result
		}
	}

	// a module of a package, which the build reads only for what its
	// functions may write
	private packageModuleOf(
		specifier: string,
		importer: SourceModule
	): SourceModule | undefined {
		const id = this.host.resolve(specifier, importer.id)
		if (!id || !/\.[cm]?[jt]sx?$/.test(id)) return
		const loaded = this.modulesById[id]
		if (loaded) return loaded instanceof SourceModule ? loaded : undefined
		let result = this.packageModulesById.get(id)
		if (result === undefined) {
			const source = this.host.readFile(id)
			result =
				source === undefined ? null : (
					new SourceModule(id, source, this.pathOf(id))
				)
			if (result?.parseErrors.length) result = null
			this.packageModulesById.set(id, result)
		}
		return result ?? undefined
	}

	private isPackageModule(module: SourceModule): boolean {
		return this.packageModulesById.get(module.id) === module
	}

	functionOf(
		callee: Node,
		module: SourceModule
	): [FunctionNode, SourceModule] | undefined {
		callee = unwrapChain(callee)
		if (isFunctionNode(callee)) return [callee, module]
		if (callee.type === "Identifier") {
			const binding = module.scopes.byId.get(callee)?.binding
			return binding && this.boundFunctionOf(binding, module)
		}
		if (callee.type !== "MemberExpression") return
		const target = this.namespaceMemberOf(callee, module)
		return target?.kind === "binding" ?
				this.boundFunctionOf(target.binding, target.module)
			:	undefined
	}

	private methodOf(
		callee: Node,
		module: SourceModule,
		kindOfKey: KindOfKey
	): [FunctionNode, SourceModule] | undefined {
		if (callee.type !== "MemberExpression") return
		const literal = this.literalOf(callee.object, module, kindOfKey)
		const value = literal && this.valueIn(literal, memberNameOf(callee))
		const fn = value && namedFunctionOf(unwrapChain(value.node), value.module)
		return fn && isFunctionNode(fn) ? [fn, value.module] : undefined
	}

	private boundFunctionOf(
		binding: Binding,
		module: SourceModule
	): [FunctionNode, SourceModule] | undefined {
		if (binding.kind === "import") {
			const target = this.importOf(binding, module)
			if (target.kind === "binding")
				return this.boundFunctionOf(target.binding, target.module)
			// e.g. `export default () => A`
			const fn =
				target.kind === "expression" &&
				namedFunctionOf(unwrapChain(target.node), target.module)
			return fn && isFunctionNode(fn) ? [fn, target.module] : undefined
		}
		const fn = functionOfBinding(binding, module)
		return fn && [fn, module]
	}

	// e.g. a Type, a literal holding one, or a function returning one
	definesArk(
		target: Extract<ImportTarget, { kind: "binding" | "expression" }>
	): boolean {
		const { module } = target
		let fn: readonly [FunctionNode, SourceModule] | undefined
		if (target.kind === "binding") {
			if (isArk(this.bindingKindOf(target.binding, module))) return true
			fn = this.boundFunctionOf(target.binding, module)
		} else {
			const node = unwrapChain(target.node)
			if (isArk(this.kindOf(node, module))) return true
			const named = namedFunctionOf(node, module)
			if (isFunctionNode(named)) fn = [named, module]
		}
		const returned = fn && returnedOf(fn[0])
		const literal =
			this.targetLiteralOf(target, this.finalKindOfKey, new Set()) ??
			(fn && returned && this.literalOf(returned, fn[1], this.finalKindOfKey))
		const held = literal ? this.heldKindOf(literal) : 0
		return (
			isArk(held) ||
			isFactory(held) ||
			(!!fn && isArk(this.finalKindOfKey(...fn)))
		)
	}
}

const arktypeExportOf = (
	namespace: Extract<ImportTarget, { kind: "arktypeNamespace" }>,
	name: string
): ImportTarget =>
	name in namespace.value ?
		{
			kind: "arktype",
			name: name as ArkExportName,
			value: Reflect.get(namespace.value, name)
		}
	:	{
			kind: "unresolved",
			message: `\`${namespace.specifier}\` has no export \`${name}\``
		}

export const memberNameOf = (member: MemberExpression): unknown =>
	member.computed ?
		member.property.type === "Literal" ?
			member.property.value
		:	undefined
	:	member.property.name

const keyNameOf = (property: { key: Node; computed: boolean }): unknown =>
	property.key.type === "Literal" ? property.key.value
	: property.computed || property.key.type !== "Identifier" ? undefined
	: property.key.name

const keyIn = (owner: Node, node: Node): unknown =>
	owner.type === "Property" ? keyNameOf(owner)
	: owner.type === "ArrayPattern" ? owner.elements.indexOf(node as never)
	: undefined

// e.g. `type(A, "|", B)`, as only `type("<t>", def)` makes a Generic
// e.g. `type({ a: "string" })` or `type(User, "[]")`, but not `type("<t>", def)`
const definesType = (call: CallExpression): boolean => {
	if (call.arguments.some(arg => arg.type === "SpreadElement")) return false
	const [first, ...rest] = call.arguments
	return (
		rest.length !== 1 ||
		first.type !== "Literal" ||
		!/^<.*>$/.test(String(first.value))
	)
}

// the name a module exports a function as, e.g. `createEnv` for
// `export { createEnv }` or `export const createEnv = opts => ...`
const exportedFunctionNameOf = (
	fn: FunctionNode,
	module: SourceModule
): string | undefined => {
	for (const name in module.scopes.exportsByName) {
		const entry = module.scopes.exportsByName[name]
		const exported =
			entry.kind === "expression" ? unwrapExpression(entry.node)
			: entry.kind === "binding" ? functionOfBinding(entry.binding, module)
			: undefined
		if (exported === fn) return name
	}
}

// what a declaration module declares a function's parameters as, e.g. for
// `declare function f(opts: Options): void`, `declare const f: (opts:
// Options) => void` or `export default function f(opts: Options): void`
const declaredParamsOf = (
	declarations: SourceModule,
	name: string
): ParamPattern[] | undefined => {
	for (const statement of declarations.program.body) {
		const declaration =
			(
				statement.type === "ExportNamedDeclaration" ||
				statement.type === "ExportDefaultDeclaration"
			) ?
				statement.declaration
			:	statement
		if (!declaration) continue
		// e.g. `export default _default` for `declare const _default: (opts: Options) => number`
		if (
			name === "default" &&
			statement.type === "ExportDefaultDeclaration" &&
			declaration.type === "Identifier"
		)
			return declaredParamsOf(declarations, declaration.name)
		if (
			(declaration.type === "TSDeclareFunction" ||
				declaration.type === "FunctionDeclaration") &&
			(declaration.id?.name === name ||
				(name === "default" && statement.type === "ExportDefaultDeclaration"))
		)
			return runtimeParamsOf(declaration)
		if (declaration.type !== "VariableDeclaration") continue
		for (const declarator of declaration.declarations) {
			const { id } = declarator
			if (id.type !== "Identifier" || id.name !== name) continue
			const annotation = id.typeAnnotation?.typeAnnotation
			return annotation?.type === "TSFunctionType" ?
					runtimeParamsOf(annotation)
				:	undefined
		}
	}
}

// the type a tuple element declares, e.g. `string` for `rest?: string`
const tupleElementTypeOf = (element: TSTupleElement): TSType =>
	element.type === "TSOptionalType" || element.type === "TSRestType" ?
		tupleElementTypeOf(element.typeAnnotation)
	: element.type === "TSNamedTupleMember" ?
		tupleElementTypeOf(element.elementType)
	:	element

const isUnavailableTypeMember = (
	read: string,
	lacked: ReadonlySet<string>
): boolean =>
	read in typeMemberKinds ||
	(read in runtimeMembers && !isValidatorMember(read)) ||
	lacked.has(read)

// e.g. `t.or` where `t` may be a Type, but not `list.map`. Off a value the
// build has no source for, like `res.json`, only what composes a Type or a
// build drops is read
const isUnsureRead = (
	read: unknown,
	kind: KindBits,
	lacked: ReadonlySet<string>
): boolean =>
	typeof read === "string" &&
	isUnavailableTypeMember(read, lacked) &&
	(kind & kinds.type ? !isOnlyType(kind)
	: kind & kinds.unknown ? !isContainerMethod(read)
	: !!(kind & kinds.opaque) &&
		!isContainerMethod(read) &&
		!includes(introspectionMembers, read))

// e.g. `in`, which reads a Type off any Type
export const isTypeOnlyMember = (name: PropertyKey): boolean =>
	typeof name === "string" &&
	(typeMemberKinds[name] === kinds.type ||
		typeMemberKinds[name] === kinds.otherArk)

// e.g. `or`, which a value the build can't see may read off a Type
export const isTypeMemberRead = (
	read: string,
	lacked: ReadonlySet<string>
): boolean => isUnavailableTypeMember(read, lacked) && !isContainerMethod(read)

// e.g. `or`, which returns a Type built from the one it's read off
export const isComposingMember = (name: string): boolean =>
	typeMemberKinds[name] === typeMethod

const isContainerMethod = (name: unknown): boolean =>
	typeof name === "string" && (name in Array.prototype || name in Map.prototype)

// an annotation narrows only what the build lost track of
// e.g. `onFocus={...}` on `<input>`, whose attributes the renderer reads,
// rather than on `<Field>`, a component that may pass a prop anything
const isIntrinsicElementAttribute = (node: Node | undefined): boolean =>
	node?.type === "JSXAttribute" &&
	node.parent?.type === "JSXOpeningElement" &&
	node.parent.name.type === "JSXIdentifier" &&
	/^[a-z]/.test(node.parent.name.name)

const annotate = (kind: KindBits, annotated: KindBits | undefined): KindBits =>
	annotated === undefined ? kind : (
		(kind & arkBits) | (kind & ~arkBits ? annotated : 0)
	)

const staticOwnerOf = (node: Node): Node | undefined => {
	const owner = ownerOf(node)
	if (!owner || owner.type === "ObjectExpression") return
	let element = node
	while (element.parent!.type !== "ClassBody") element = element.parent!
	return (
			element.type === "StaticBlock" || ("static" in element && element.static)
		) ?
			owner
		:	undefined
}

const ownerOf = (node: Node): Node | undefined => {
	for (let owner = node.parent; owner; owner = owner.parent) {
		if (owner.type === "ClassBody") return owner.parent!
		if (
			owner.type === "FunctionExpression" &&
			owner.parent?.type === "Property" &&
			owner.parent.parent?.type === "ObjectExpression"
		)
			return owner.parent.parent
	}
}

const fieldValuesByClass = new WeakMap<Node, Record<string, Node[]>>()

const fieldValuesOf = (cls: Node): Record<string, Node[]> => {
	const cached = fieldValuesByClass.get(cls)
	if (cached) return cached
	const result: Record<string, Node[]> = Object.create(null)
	const add = (name: unknown, ...values: Node[]) => {
		if (typeof name === "string") (result[name] ??= []).push(...values)
	}
	walk(cls, node => {
		if (node.type === "PropertyDefinition" && !node.static && node.value)
			add(keyNameOf(node), node.value)
		else if (
			node.type === "AssignmentExpression" &&
			node.left.type === "MemberExpression" &&
			node.left.object.type === "ThisExpression"
		)
			add(memberNameOf(node.left), node.right)
		else if (
			node.type === "MethodDefinition" &&
			(node.kind === "get" || node.kind === "method") &&
			!node.static
		)
			add(keyNameOf(node), node.value)
		else if (
			node.type === "CallExpression" &&
			node.callee.type === "MemberExpression" &&
			node.callee.object.type === "MemberExpression" &&
			node.callee.object.object.type === "ThisExpression" &&
			(memberNameOf(node.callee) as never) in storingMethods
		)
			add(memberNameOf(node.callee.object), ...(node.arguments as Node[]))
		// e.g. `constructor(readonly schema: Schema) {}`, its binding's id
		else if (node.type === "TSParameterProperty") {
			const id =
				node.parameter.type === "AssignmentPattern" ?
					node.parameter.left
				:	node.parameter
			if (id.type === "Identifier") add(id.name, id)
		}
		return true
	})
	fieldValuesByClass.set(cls, result)
	return result
}

const memberWritesByModule = new WeakMap<SourceModule, Record<string, Node[]>>()

// what `o.name = value` writes for each name, where `o` isn't `this`
const memberWritesOf = (module: SourceModule): Record<string, Node[]> => {
	let result = memberWritesByModule.get(module)
	if (result) return result
	const found: Record<string, Node[]> = Object.create(null)
	walk(module.program, node => {
		if (
			node.type === "AssignmentExpression" &&
			node.operator === "=" &&
			node.left.type === "MemberExpression" &&
			unwrapChain(node.left.object).type !== "ThisExpression"
		) {
			const name = memberNameOf(node.left)
			if (typeof name === "string") (found[name] ??= []).push(node.right)
		}
		return true
	})
	memberWritesByModule.set(module, (result = found))
	return result
}

const writersByGlobal: Record<string, string[]> = {
	Object: ["assign", "defineProperty", "defineProperties", "setPrototypeOf"],
	Reflect: ["set", "defineProperty", "deleteProperty", "setPrototypeOf"]
}

export const isObjectWrite = (callee: Node, module: SourceModule): boolean => {
	callee = unwrapExpression(callee)
	return (
		callee.type === "MemberExpression" &&
		!callee.computed &&
		callee.object.type === "Identifier" &&
		!module.scopes.byId.get(callee.object)?.binding &&
		!!writersByGlobal[callee.object.name]?.includes(callee.property.name)
	)
}

export const writeOf = (target: Node): Node => {
	const parent = target.parent!
	switch (parent.type) {
		case "AssignmentExpression":
		case "UpdateExpression":
		case "UnaryExpression":
			return parent
		case "ForInStatement":
		case "ForOfStatement":
			return target
	}
	return writeOf(parent)
}

type TypeContext = Node | { node: Node; parent: TypeContext }

const contextNodeOf = (context: TypeContext): Node =>
	"node" in context ? contextNodeOf(context.parent) : context

const hasInferType = (node: Node): boolean => {
	if (node.type === "TSInferType") return true
	for (const k of visitorKeys[node.type]) {
		const child = (node as never)[k] as Node | (Node | null)[] | null
		if (!child) continue
		if (Array.isArray(child)) {
			for (const item of child) if (item && hasInferType(item)) return true
		} else if (hasInferType(child)) return true
	}
	return false
}

const typeParameterOf = (
	context: TypeContext | null | undefined,
	name: string
): TSTypeParameter | undefined => {
	if (!context) return
	if ("node" in context) {
		return (
			("typeParameters" in context.node &&
				context.node.typeParameters?.params.find(
					param => param.name.name === name
				)) ||
			typeParameterOf(context.parent, name)
		)
	}
	return (
		("typeParameters" in context &&
			context.typeParameters?.params.find(param => param.name.name === name)) ||
		typeParameterOf(context.parent, name)
	)
}

const castOf = (node: Node): Node | undefined => {
	for (; isTransparent(node); node = node.expression) {
		if (
			(node.type === "TSAsExpression" || node.type === "TSTypeAssertion") &&
			!isConstReference(node.typeAnnotation)
		)
			return node
	}
}

// `const` in `[A, B] as const`, which names no type
const isConstReference = (type: TSType): boolean =>
	type.type === "TSTypeReference" &&
	type.typeName.type === "Identifier" &&
	type.typeName.name === "const"

const arkTypesSpecifier = /^(?:arktype|@ark\/(?:type|schema))(?:\/|$)/

// e.g. `./schemas` or `~/schemas`
const localSpecifier = /^(?:[#./~]|@\/)/

// e.g. `Scope`, whose value is one, which only a site may read
const arkTypeKindOf = (name: string): KindBits =>
	name === "Scope" || name === "Generic" ? unsure | kinds.otherArk : unsure

type LocalType = TSInterfaceDeclaration | TSTypeAliasDeclaration

type TypeArgs = ReadonlyMap<TSTypeParameter, KindBits | undefined>

type ExportedType =
	| { kind: "local"; declaration: LocalType; module: SourceModule }
	| { kind: "kind"; value: KindBits }
	| { kind: "opaque" }
	| { kind: "missing" }

type TypeEvalState = {
	steps: number
	recursion: number
	active: Map<LocalType, number>
	minCycle: number
	queried: boolean
	aborted: boolean
}

const maxTypeSteps = 1024
const maxTypeRecursion = 24

const newTypeEvalState = (): TypeEvalState => ({
	steps: 0,
	recursion: 0,
	active: new Map(),
	minCycle: Infinity,
	queried: false,
	aborted: false
})

const isTopLevelType = (declaration: LocalType): boolean =>
	declaration.parent?.type === "Program" ||
	(declaration.parent?.type === "ExportNamedDeclaration" &&
		declaration.parent.parent?.type === "Program")

const typeCacheKeyOf = (
	depth: number,
	params: readonly TSTypeParameter[] | undefined,
	boundArgs: TypeArgs | undefined
): string => {
	const clamped = depth < 2 ? depth : 2
	if (!params?.length) return String(clamped)
	let key = `${clamped}|`
	for (let i = 0; i < params.length; i++) {
		if (i) key += ","
		const param = params[i]
		if (!boundArgs?.has(param)) key += "-"
		else {
			const val = boundArgs.get(param)
			key += val === undefined ? "u" : val
		}
	}
	return key
}

type PropTypeEntry = {
	type: TSType | TSMethodSignature
	context: TypeContext
	module: SourceModule
	typeArgs: TypeArgs | undefined
	paramAliases: ReadonlyMap<TSTypeParameter, TSTypeParameter> | undefined
}

const nonFunctionTypeofs: Record<string, 1> = Object.setPrototypeOf(
	{
		object: 1,
		string: 1,
		number: 1,
		boolean: 1,
		bigint: 1,
		symbol: 1,
		undefined: 1
	},
	null
)

// e.g. `issue` inside `if (typeof issue === "object" && ...)`, which cannot
// hold a Type or standalone validator since both are callable functions
const isProvenNotFunction = (node: Node, module: SourceModule): boolean => {
	const id = unwrapChain(node)
	if (id.type !== "Identifier") return false
	const binding = module.scopes.byId.get(id)?.binding
	if (!binding || binding.writes.length) return false
	let child: Node = id
	for (let parent = id.parent; parent; child = parent, parent = parent.parent) {
		if (isFunctionNode(parent) || parent.type === "ClassBody") break
		if (parent.type === "LogicalExpression" && parent.right === child) {
			if (
				parent.operator === "&&" &&
				testProvesNotFunction(parent.left, true, binding, module)
			)
				return true
			if (
				parent.operator === "||" &&
				testProvesNotFunction(parent.left, false, binding, module)
			)
				return true
		} else if (parent.type === "ConditionalExpression") {
			if (
				parent.consequent === child &&
				testProvesNotFunction(parent.test, true, binding, module)
			)
				return true
			if (
				parent.alternate === child &&
				testProvesNotFunction(parent.test, false, binding, module)
			)
				return true
		} else if (parent.type === "IfStatement") {
			if (
				parent.consequent === child &&
				testProvesNotFunction(parent.test, true, binding, module)
			)
				return true
			if (
				parent.alternate === child &&
				testProvesNotFunction(parent.test, false, binding, module)
			)
				return true
		} else if (
			parent.type === "BlockStatement" ||
			parent.type === "SwitchCase" ||
			parent.type === "Program"
		) {
			const list =
				parent.type === "SwitchCase" ? parent.consequent : parent.body
			const index = list.indexOf(child as never)
			for (let i = index - 1; i >= 0; i--) {
				const stmt = list[i]
				if (stmt.type !== "IfStatement") continue
				const cExits = alwaysExits(stmt.consequent)
				const aExits = stmt.alternate ? alwaysExits(stmt.alternate) : false
				if (
					cExits &&
					!aExits &&
					testProvesNotFunction(stmt.test, false, binding, module)
				)
					return true
				if (
					aExits &&
					!cExits &&
					testProvesNotFunction(stmt.test, true, binding, module)
				)
					return true
			}
			if (parent.type === "Program") break
		}
	}
	return false
}

const alwaysExits = (node: Node): boolean => {
	switch (node.type) {
		case "ReturnStatement":
		case "ThrowStatement":
		case "ContinueStatement":
		case "BreakStatement":
			return true
		case "BlockStatement":
			return node.body.some(alwaysExits)
		case "IfStatement":
			return (
				!!node.alternate &&
				alwaysExits(node.consequent) &&
				alwaysExits(node.alternate)
			)
		default:
			return false
	}
}

const isBoundId = (
	node: Node,
	binding: Binding,
	module: SourceModule
): boolean => {
	const unwrapped = unwrapExpression(node)
	return (
		unwrapped.type === "Identifier" &&
		module.scopes.byId.get(unwrapped)?.binding === binding
	)
}

const isNullishLiteral = (node: Node, module: SourceModule): boolean => {
	const unwrapped = unwrapExpression(node)
	return (
		(unwrapped.type === "Literal" && unwrapped.value === null) ||
		(unwrapped.type === "Identifier" &&
			unwrapped.name === "undefined" &&
			!module.scopes.byId.get(unwrapped)?.binding)
	)
}

const nonFunctionTypeGuards: Record<string, string> = Object.setPrototypeOf(
	{
		Array: "isArray",
		Error: "isError"
	},
	null
)

const testProvesNotFunction = (
	node: Node,
	expectTruthy: boolean,
	binding: Binding,
	module: SourceModule
): boolean => {
	const test = unwrapExpression(node)
	if (test.type === "UnaryExpression" && test.operator === "!")
		return testProvesNotFunction(test.argument, !expectTruthy, binding, module)
	if (test.type === "LogicalExpression") {
		if (test.operator === "&&") {
			return expectTruthy ?
					testProvesNotFunction(test.left, true, binding, module) ||
						testProvesNotFunction(test.right, true, binding, module)
				:	testProvesNotFunction(test.left, false, binding, module) &&
						testProvesNotFunction(test.right, false, binding, module)
		}
		if (test.operator === "||") {
			return expectTruthy ?
					testProvesNotFunction(test.left, true, binding, module) &&
						testProvesNotFunction(test.right, true, binding, module)
				:	testProvesNotFunction(test.left, false, binding, module) ||
						testProvesNotFunction(test.right, false, binding, module)
		}
	}
	if (!expectTruthy && isBoundId(test, binding, module)) return true
	if (
		test.type === "BinaryExpression" &&
		(test.operator === "===" ||
			test.operator === "==" ||
			test.operator === "!==" ||
			test.operator === "!=")
	) {
		const isEq = test.operator === "===" || test.operator === "=="
		const holdsEq = expectTruthy ? isEq : !isEq
		const checkTypeof = (a: Node, b: Node): boolean => {
			const ua = unwrapExpression(a)
			const ub = unwrapExpression(b)
			if (
				ua.type === "UnaryExpression" &&
				ua.operator === "typeof" &&
				isBoundId(ua.argument, binding, module) &&
				ub.type === "Literal" &&
				typeof ub.value === "string"
			) {
				return holdsEq ?
						ub.value in nonFunctionTypeofs
					:	ub.value === "function"
			}
			return false
		}
		if (
			checkTypeof(test.left, test.right) ||
			checkTypeof(test.right, test.left)
		)
			return true
		if (
			holdsEq &&
			((isBoundId(test.left, binding, module) &&
				isNullishLiteral(test.right, module)) ||
				(isBoundId(test.right, binding, module) &&
					isNullishLiteral(test.left, module)))
		)
			return true
	}
	if (
		expectTruthy &&
		test.type === "CallExpression" &&
		test.arguments.length >= 1
	) {
		const callee = unwrapChain(test.callee)
		if (callee.type === "MemberExpression") {
			const obj = unwrapChain(callee.object)
			if (
				obj.type === "Identifier" &&
				obj.name in nonFunctionTypeGuards &&
				memberNameOf(callee) === nonFunctionTypeGuards[obj.name] &&
				!module.scopes.byId.get(obj)?.binding &&
				isBoundId(test.arguments[0], binding, module)
			)
				return true
		}
	}
	return false
}

const iterableTypeNames: Record<string, 1> = Object.setPrototypeOf(
	{
		Array: 1,
		ReadonlyArray: 1,
		ArrayLike: 1,
		Iterable: 1,
		Set: 1,
		ReadonlySet: 1
	},
	null
)

const collectInferredTypeParams = (
	type: TSType,
	attrKind: KindBits,
	context: TypeContext,
	unbound: ReadonlySet<TSTypeParameter>,
	paramAliases: ReadonlyMap<TSTypeParameter, TSTypeParameter> | undefined,
	inferred: Map<TSTypeParameter, KindBits>
): void => {
	switch (type.type) {
		case "TSParenthesizedType":
			return collectInferredTypeParams(
				type.typeAnnotation,
				attrKind,
				context,
				unbound,
				paramAliases,
				inferred
			)
		case "TSTypeOperator":
			if (type.operator === "readonly") {
				collectInferredTypeParams(
					type.typeAnnotation,
					attrKind,
					context,
					unbound,
					paramAliases,
					inferred
				)
			}
			return
		case "TSUnionType":
		case "TSIntersectionType":
			for (const part of type.types) {
				if (
					part.type === "TSNeverKeyword" ||
					part.type === "TSUndefinedKeyword" ||
					part.type === "TSNullKeyword"
				)
					continue
				collectInferredTypeParams(
					part,
					attrKind,
					context,
					unbound,
					paramAliases,
					inferred
				)
			}
			return
		case "TSArrayType":
			return collectInferredTypeParams(
				type.elementType,
				memberKindOf(attrKind, undefined),
				context,
				unbound,
				paramAliases,
				inferred
			)
		case "TSTupleType": {
			const elemKind = memberKindOf(attrKind, undefined)
			for (const elem of type.elementTypes) {
				collectInferredTypeParams(
					tupleElementTypeOf(elem),
					elemKind,
					context,
					unbound,
					paramAliases,
					inferred
				)
			}
			return
		}
		case "TSTypeReference": {
			const name = type.typeName
			if (name.type === "Identifier" && !type.typeArguments) {
				const param = typeParameterOf(context, name.name)
				const rootParam = param && (paramAliases?.get(param) ?? param)
				if (rootParam && unbound.has(rootParam)) {
					inferred.set(rootParam, (inferred.get(rootParam) ?? 0) | attrKind)
					return
				}
			}
			const args = type.typeArguments?.params
			if (!args?.length) return
			const nextKind =
				name.type === "Identifier" && name.name in iterableTypeNames ?
					memberKindOf(attrKind, undefined)
				:	lostOf(attrKind)
			for (const arg of args) {
				collectInferredTypeParams(
					arg,
					nextKind,
					context,
					unbound,
					paramAliases,
					inferred
				)
			}
			return
		}
		// do not infer covariant type arguments from callback parameter positions
		case "TSFunctionType":
		case "TSConstructorType":
			return
	}
}

const callableBranchesOf = (
	type: TSType | TSMethodSignature
): (TSFunctionType | TSMethodSignature)[] | undefined => {
	if (type.type === "TSMethodSignature" || type.type === "TSFunctionType")
		return [type]
	if (type.type === "TSParenthesizedType")
		return callableBranchesOf(type.typeAnnotation)
	if (
		type.type === "TSUndefinedKeyword" ||
		type.type === "TSNullKeyword" ||
		type.type === "TSNeverKeyword"
	)
		return []
	if (type.type === "TSUnionType") {
		const result: (TSFunctionType | TSMethodSignature)[] = []
		for (const part of type.types) {
			const branches = callableBranchesOf(part)
			if (!branches) return
			result.push(...branches)
		}
		return result
	}
}

const paramTypeAt = (
	callable: TSFunctionType | TSMethodSignature,
	index: number
): TSType | undefined => {
	const params = callable.params.filter(
		(param, i) =>
			!(i === 0 && param.type === "Identifier" && param.name === "this")
	)
	const param = params[index]
	if (param) {
		const target = param.type === "AssignmentPattern" ? param.left : param
		if (target.type === "RestElement") {
			const restType = target.typeAnnotation?.typeAnnotation
			return restType?.type === "TSArrayType" ? restType.elementType : undefined
		}
		return "typeAnnotation" in target ?
				target.typeAnnotation?.typeAnnotation
			:	undefined
	}
	const last = params[params.length - 1]
	if (last?.type === "RestElement") {
		const restType = last.typeAnnotation?.typeAnnotation
		return restType?.type === "TSArrayType" ? restType.elementType : undefined
	}
}

// true if every literal key in `type` includes `name`, false if none does,
// undefined if `type` is not a string literal or union of string literals
const matchesKeyLiteral = (type: TSType, name: string): boolean | undefined => {
	if (type.type === "TSParenthesizedType")
		return matchesKeyLiteral(type.typeAnnotation, name)
	if (type.type === "TSLiteralType" && type.literal.type === "Literal")
		return String(type.literal.value) === name
	if (type.type === "TSUnionType") {
		let matched = false
		for (const part of type.types) {
			const hit = matchesKeyLiteral(part, name)
			if (hit === undefined) return
			if (hit) matched = true
		}
		return matched
	}
}

// globals holding what their arguments describe, rather than being it
const containerTypes: Record<string, 1> = Object.setPrototypeOf(
	{
		Record: 1,
		Array: 1,
		ReadonlyArray: 1,
		ArrayLike: 1,
		Iterable: 1,
		Map: 1,
		ReadonlyMap: 1,
		WeakMap: 1,
		Set: 1,
		ReadonlySet: 1,
		WeakSet: 1,
		Promise: 1,
		PromiseLike: 1
	},
	null
)

const arkTypeNames: Record<string, 1> = Object.setPrototypeOf(
	{
		Type: 1,
		BaseType: 1,
		Module: 1,
		Generic: 1,
		Scope: 1,
		BaseRoot: 1,
		Submodule: 1,
		BoundModule: 1
	},
	null
)

// a module tsc didn't write, or an export it writes as statements that run,
// like an enum's
export const writeUnreadCommonJsMessage = (
	path: string,
	name: string
): string =>
	`${path} is CommonJS, which the build reads only where it sets \`exports.${name}\` once, to a value, as tsc writes \`export const ${name} = ...\``

const importedNameOf = (
	module: SourceModule,
	name: string
): [specifier: string, imported: string] | undefined => {
	for (const statement of module.program.body) {
		if (statement.type !== "ImportDeclaration") continue
		for (const specifier of statement.specifiers) {
			if (specifier.local.name === name) {
				return [
					statement.source.value,
					specifier.type === "ImportSpecifier" ?
						exportNameOf(specifier.imported)
					:	"*"
				]
			}
		}
	}
}

const isPatternPart = (node: Node): boolean =>
	node.type === "ObjectPattern" ||
	node.type === "ArrayPattern" ||
	node.type === "Property" ||
	node.type === "AssignmentPattern" ||
	node.type === "RestElement"

export const isFunctionNode = (node: Node): node is FunctionNode =>
	node.type === "ArrowFunctionExpression" ||
	node.type === "FunctionExpression" ||
	node.type === "FunctionDeclaration"

// e.g. `t.describe("short")` in `{ const t = type("string"); return t.describe("short") }`
export const staticBodyOf = (fn: FunctionNode): Node | undefined => {
	if (fn.async || fn.generator || !fn.body) return
	if (fn.body.type !== "BlockStatement") return fn.body
	const body = blockBodyOf(fn.body)
	return isNode(body) ? body : undefined
}

// e.g. `let max = 10`, where a static helper declares consts, then returns,
// from `if`s too
export const unstaticStatementOf = (fn: FunctionNode): Node | undefined => {
	if (fn.body?.type !== "BlockStatement") return
	const body = blockBodyOf(fn.body)
	return isNode(body) ? undefined : body.unstatic
}

// its consts, each declared before the first `if` or `return`
export const staticConstsOf = (fn: FunctionNode): VariableDeclarator[] => {
	if (fn.body?.type !== "BlockStatement") return []
	const statements = statementsOf(fn.body)
	const first = statements.findIndex(
		statement => !isDeclaredBeforeReturn(statement)
	)
	return statements
		.slice(0, first === -1 ? undefined : first)
		.flatMap(statement =>
			statement.type === "VariableDeclaration" ? statement.declarations : []
		)
}

// the statement keeping a body from being static, if one does
type Unstatic = { unstatic: Node | undefined }

const isNode = (body: Node | Unstatic): body is Node => "type" in body

// each conditional written for a body's `if`s, which is no node of its module
const guardedBodies = new WeakSet<Node>()

const blockBodies = new WeakMap<FunctionBody, Node | Unstatic>()

const blockBodyOf = (block: FunctionBody): Node | Unstatic => {
	let body = blockBodies.get(block)
	if (!body) {
		const statements = statementsOf(block)
		const first = statements.findIndex(
			statement => !isDeclaredBeforeReturn(statement)
		)
		const last = statements[statements.length - 1]
		body =
			first === -1 ?
				{ unstatic: last }
				// a body ending without a `return` returns undefined
			:	returnedFrom(statements, first, () => ({ unstatic: last }))
		blockBodies.set(block, body)
	}
	return body
}

// what the statements from `i` return: the argument of a `return`, or, for
// `if (test) return a` ahead of it, the conditional `test ? a : rest` those
// statements are another way to write, which the build evaluates as one.
// `rest` is what follows them, where they end without returning
const returnedFrom = (
	statements: readonly Node[],
	i: number,
	rest: () => Node | Unstatic
): Node | Unstatic => {
	if (i === statements.length) return rest()
	const statement = statements[i]
	if (statement.type === "ReturnStatement") {
		return (
			!statement.argument ? { unstatic: statement }
				// what follows a `return` never runs, so it's not what the author meant
			: i < statements.length - 1 ? { unstatic: statements[i + 1] }
			: statement.argument
		)
	}
	if (statement.type !== "IfStatement") return { unstatic: statement }
	let following: Node | Unstatic | undefined
	const follow = () => (following ??= returnedFrom(statements, i + 1, rest))
	const consequent = returnedBy(statement.consequent, follow)
	if (!isNode(consequent)) return consequent
	const alternate =
		statement.alternate ? returnedBy(statement.alternate, follow) : follow()
	if (!isNode(alternate)) return alternate
	// each branch returned, so what follows never runs
	if (!following && i < statements.length - 1)
		return { unstatic: statements[i + 1] }
	const guarded = {
		type: "ConditionalExpression",
		test: statement.test,
		consequent,
		alternate,
		start: statement.start,
		end: statement.end
	} as Node
	guardedBodies.add(guarded)
	return guarded
}

// what an `if`'s branch returns, which declares nothing of its own
const returnedBy = (
	branch: Node,
	rest: () => Node | Unstatic
): Node | Unstatic =>
	returnedFrom(
		branch.type === "BlockStatement" ? branch.body : [branch],
		0,
		rest
	)

const statementsOf = (body: FunctionBody) =>
	body.body.filter(
		statement =>
			!("directive" in statement && statement.directive) &&
			!isInferenceCheck(statement)
	)

// e.g. `schema.infer satisfies User;`, which checks what a Type infers as
// TypeScript reads it and does nothing as it runs: `infer` is undefined on a
// Type and on a validator alike
const isInferenceCheck = (statement: Node): boolean => {
	if (statement.type !== "ExpressionStatement") return false
	let checked: Node = statement.expression
	while (checked.type === "ParenthesizedExpression")
		checked = checked.expression
	if (checked.type !== "TSSatisfiesExpression") return false
	const read: Node = checked.expression
	return (
		read.type === "MemberExpression" &&
		!read.computed &&
		read.object.type === "Identifier" &&
		read.property.type === "Identifier" &&
		read.property.name in inferenceMembers
	)
}

const isDeclaredBeforeReturn = (statement: Node): boolean =>
	statement.type === "VariableDeclaration" ?
		statement.kind === "const"
	:	statement.type === "TSTypeAliasDeclaration" ||
		statement.type === "TSInterfaceDeclaration"

// the one expression it returns, which what its `if`s choose among isn't
const returnedOf = (fn: FunctionNode): Node | undefined => {
	if (!isStatic(fn)) return onlyReturnOf(fn)
	const body = staticBodyOf(fn)!
	return guardedBodies.has(body) ? undefined : body
}

const membersOf = (literal: Node): (ObjectPropertyKind | ClassElement)[] =>
	literal.type === "ObjectExpression" ? literal.properties
	: literal.type === "ClassDeclaration" || literal.type === "ClassExpression" ?
		literal.body.body.filter(element => "static" in element && element.static)
	:	[]

const memberValueOf = (member: Node): Node | null =>
	(
		member.type === "Property" ||
		member.type === "PropertyDefinition" ||
		member.type === "AccessorProperty" ||
		member.type === "MethodDefinition"
	) ?
		member.value
	:	member

const accessorKindOf = (member: Node): "get" | "set" | undefined =>
	(
		(member.type === "Property" || member.type === "MethodDefinition") &&
		(member.kind === "get" || member.kind === "set")
	) ?
		member.kind
	:	undefined

const onlyReturnOf = (fn: FunctionNode): Node | undefined => {
	if (fn.async || fn.generator || fn.body?.type !== "BlockStatement") return
	let result: Node | null | undefined
	let returns = 0
	walk(fn.body, node => {
		if (isFunctionNode(node)) return false
		if (node.type === "ReturnStatement") {
			returns++
			result = node.argument
		}
		return true
	})
	return returns === 1 ? (result ?? undefined) : undefined
}

const isStatic = (fn: FunctionNode): boolean =>
	!!staticBodyOf(fn) && !readsArguments(fn)

export const functionOfBinding = (
	binding: Binding,
	module: SourceModule
): FunctionNode | undefined => {
	if (binding.writes.length) return
	const fn =
		binding.kind === "function" ? binding.declaration
		: (
			binding.kind === "const" &&
			binding.declaration.type === "VariableDeclarator"
		) ?
			binding.declaration.init &&
			namedFunctionOf(unwrapExpression(binding.declaration.init), module)
		:	undefined
	return fn && isFunctionNode(fn) ? fn : undefined
}

// esbuild's keepNames: `__name(fn, "name")` returns `fn`
const namedFunctionOf = (node: Node, module: SourceModule): Node => {
	if (
		node.type !== "CallExpression" ||
		node.arguments.length !== 2 ||
		node.arguments[1].type !== "Literal" ||
		typeof node.arguments[1].value !== "string"
	)
		return node
	const namer = initOf(node.callee, module)
	if (
		namer?.type !== "ArrowFunctionExpression" ||
		namer.body.type !== "CallExpression" ||
		namer.body.callee.type !== "Identifier"
	)
		return node
	const define = namer.body.callee
	const [target, value] = namer.params.map(param =>
		param.type === "Identifier" ? param.name : ""
	)
	// a minifier renames the parameters and writes `true` as `!0`
	const call = compactTextOf(namer.body, module)
		.replace("{value,", "{value:value,")
		.replace("!0", "true")
	const defineProperty = initOf(define, module)
	return (
			namer.params.length === 2 &&
				target &&
				call ===
					`${define.name}(${target},"name",{value:${value},configurable:true})` &&
				defineProperty?.type === "MemberExpression" &&
				compactTextOf(defineProperty, module) === "Object.defineProperty" &&
				!module.scopes.byId.get(defineProperty.object)?.binding
		) ?
			unwrapChain(node.arguments[0])
		:	node
}

const isNamed = (node: Node, module: SourceModule): boolean =>
	node.parent?.parent?.type === "ExpressionStatement" &&
	namedFunctionOf(node.parent, module) === node

const initOf = (node: Node, module: SourceModule): Node | undefined => {
	const binding = module.scopes.byId.get(node)?.binding
	return (
			binding &&
				!binding.writes.length &&
				binding.declaration.type === "VariableDeclarator" &&
				binding.declaration.init
		) ?
			unwrapExpression(binding.declaration.init)
		:	undefined
}

const compactTextOf = (node: Node, module: SourceModule) =>
	module.textOf(node).replace(/\s/g, "")

// `arguments` aliases each parameter
export const readsArguments = (fn: FunctionNode): boolean => {
	if (fn.type === "ArrowFunctionExpression" || !fn.body) return false
	let result = false
	for (const node of [...fn.params, fn.body]) {
		walk(node, child => {
			if (child.type === "Identifier" && child.name === "arguments")
				result = true
			return (
				!result &&
				!(
					child.type === "FunctionExpression" ||
					child.type === "FunctionDeclaration"
				)
			)
		})
	}
	return result
}

export const arkPackageSpecifier =
	/^(arktype|@ark\/type|@ark\/schema|@ark\/util)(?:\/|$)/

// only a type-only import or export skips running its module
export const isTypeOnly = (statement: Node): boolean =>
	statement.type === "ImportDeclaration" ? statement.importKind === "type"
	: (
		statement.type === "ExportNamedDeclaration" ||
		statement.type === "ExportAllDeclaration"
	) ?
		statement.exportKind === "type"
	:	false

const constructsByModule = new WeakMap<SourceModule, boolean>()

// e.g. `new this(A)` or `new t.constructor(A)`
const constructsReflectively = (module: SourceModule): boolean => {
	let result = constructsByModule.get(module)
	if (result === undefined) {
		result = false
		walk(module.program, node => {
			if (
				(node.type === "NewExpression" &&
					unwrapExpression(node.callee).type === "ThisExpression") ||
				(node.type === "MetaProperty" && node.meta.name === "new") ||
				(node.type === "MemberExpression" &&
					memberNameOf(node) === "constructor")
			)
				result = true
			return !result
		})
		constructsByModule.set(module, result)
	}
	return result
}

const importsValuesByModule = new WeakMap<SourceModule, boolean>()

// an import a cycle can reach this module's exports through
export const importsValues = (module: SourceModule): boolean => {
	let result = importsValuesByModule.get(module)
	if (result === undefined) {
		result = module.program.body.some(statement => {
			const specifier = "source" in statement && statement.source?.value
			return (
				!!specifier &&
				!arkPackageSpecifier.test(specifier) &&
				!isTypeOnly(statement)
			)
		})
		importsValuesByModule.set(module, result)
	}
	return result
}

// e.g. `export function f() {}`, which is set before the module's body runs
export const isCallableBeforeBody = (fn: Node, module: SourceModule): boolean =>
	fn.type === "FunctionDeclaration" &&
	(fn.parent?.type === "ExportNamedDeclaration" ||
		fn.parent?.type === "ExportDefaultDeclaration" ||
		(fn.parent?.type === "Program" &&
			!!bindingOfFunction(fn, module)?.exportNames.length)) &&
	importsValues(module)

export const bindingOfFunction = (
	node: Node,
	module: SourceModule
): Binding | undefined => {
	if (node.parent && namedFunctionOf(node.parent, module) === node)
		node = node.parent
	const id =
		node.type === "FunctionDeclaration" || node.type === "ClassDeclaration" ?
			node.id
		: node.parent?.type === "VariableDeclarator" && node.parent.init === node ?
			node.parent.id
		:	undefined
	return id ? module.scopes.bindingsById.get(id) : undefined
}

export const enclosingFunctionOf = (node: Node): FunctionNode | undefined => {
	for (let parent = node.parent; parent; parent = parent.parent)
		if (isFunctionNode(parent)) return parent
}

const stepsByModule = new WeakMap<SourceModule, Map<Node, number>>()

// each top-level statement or declarator, numbered from 1
export const stepsOf = (module: SourceModule): Map<Node, number> => {
	let result = stepsByModule.get(module)
	if (!result) {
		stepsByModule.set(module, (result = new Map()))
		for (const statement of module.program.body) {
			const declaration =
				(
					(statement.type === "ExportNamedDeclaration" ||
						statement.type === "ExportDefaultDeclaration") &&
					statement.declaration
				) ?
					statement.declaration
				:	statement
			if (declaration.type !== "VariableDeclaration")
				result.set(statement, result.size + 1)
			else {
				for (const declarator of declaration.declarations)
					result.set(declarator, result.size + 1)
			}
		}
	}
	return result
}

// from 1, as a module's progress is 0 until it has run a step
export const progressOf = (binding: Binding, module: SourceModule): number => {
	const steps = stepsOf(module)
	let node: Node = binding.declaration
	while (!steps.has(node)) node = node.parent!
	return steps.get(node)!
}

// e.g. not `a` in `const { a, b = f() } = x`, as `f` can read it early
export const isSetLast = (binding: Binding): boolean => {
	const declarator = binding.declaration
	if (declarator.type !== "VariableDeclarator") return true
	for (
		let node: Node = binding.id;
		node !== declarator.id;
		node = node.parent!
	) {
		const pattern = node.parent!
		const entries =
			pattern.type === "ObjectPattern" ? pattern.properties
			: pattern.type === "ArrayPattern" ? pattern.elements
			: undefined
		if (entries && entries[entries.length - 1] !== node) return false
	}
	return true
}

export const initializedOf = (node: Node): VariableDeclarator | undefined => {
	// e.g. `type({ ... }) satisfies Type<Data>`, which runs as its expression
	while (
		node.parent &&
		isTransparent(node.parent) &&
		node.parent.expression === node
	)
		node = node.parent
	const declarator = node.parent
	return declarator?.type === "VariableDeclarator" && declarator.init === node ?
			declarator
		:	undefined
}

// a statement's first variable, so nothing it runs precedes its site
export const declarationStartOf = (node: Node): number | undefined => {
	const declarator = initializedOf(node)
	const declaration = declarator?.parent
	if (
		declaration?.type !== "VariableDeclaration" ||
		declaration.declarations[0] !== declarator
	)
		return
	const statement =
		declaration.parent?.type === "ExportNamedDeclaration" ?
			declaration.parent
		:	declaration
	return statement.parent?.type === "Program" ? statement.start : undefined
}

export const contains = (outer: Span, inner: Span): boolean =>
	outer.start <= inner.start && inner.end <= outer.end

export const readsBindingOf = (
	outer: Node,
	node: Node,
	module: SourceModule
): boolean => {
	let result = false
	walk(node, child => {
		const scope =
			child.type === "Identifier" ?
				module.scopes.byId.get(child)?.binding?.scope.node
			:	undefined
		if (scope && contains(outer, scope) && !contains(node, scope)) result = true
		return !result
	})
	return result
}
