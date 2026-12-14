import type { IntrospectionMember } from "arktype/internal/runtime.ts"
import { introspectionMembers } from "arktype/internal/standalone.ts"
import { join } from "node:path"
import type { Class, Node, Span } from "oxc-parser"
import {
	enclosingFunctionOf,
	isFunctionNode,
	memberNameOf,
	readsArguments,
	type FunctionNode,
	type ModuleGraph
} from "./graph.ts"
import { dependencyOf } from "./host.ts"
import { parsePackageManifest } from "./util.ts"
import { SourceModule } from "./module.ts"
import {
	exportNameOf,
	isWriteTarget,
	operatorOf,
	propertyKeyOf,
	unwrapExpression,
	walk,
	type Binding
} from "./scope.ts"
import { runtimeParamsOf } from "./proofs.ts"
import { importsOf } from "./scan.ts"
import {
	globalNameOf,
	isDead,
	isSpan,
	mayReadThrough,
	readCallArguments,
	readCallResult,
	thisReadsOf,
	type ReachedModules,
	type ThisReads,
	type RuntimeModule,
	type UsageProgram,
	type UsedMember
} from "./usage.ts"

// a key the build can't name, like an array's index
export const anyKey: unique symbol = Symbol("any key")

export type Key = string | typeof anyKey

// what a value holds: the validator, or its ~standard, at path
export interface Held {
	path: readonly Key[]
	of: "type" | "standard"
	// reached through a dependency's read at a key it doesn't name, as likely
	// any object's, so losing track past it bakes every member without a warning
	quiet?: true
	// held one level deeper than it may be, where .flat() or .flatMap() may
	// have flattened the array holding it, so what holds it at anyKey may be its
	// element rather than an array
	unflattened?: true
}

export const validatorHeld: Held = { path: [], of: "type" }

export interface ReaderSeed {
	runtime: RuntimeModule
	node: Node
	held: Held
	// the Type it holds, which a module importing it may bake into it
	value?: unknown
}

// what a production bundle leaves out of a validator where no read needs it
export type PrunedMember =
	| "assert"
	| "meta"
	| "~standard"
	| "methods"
	| "withContext"

export const prunedMembers: readonly PrunedMember[] = [
	"assert",
	"meta",
	"~standard",
	"methods",
	"withContext"
]

const prunedMembersByName: Record<string, PrunedMember[]> = Object.assign(
	Object.create(null),
	{
		assert: ["assert"],
		meta: ["meta"],
		"~standard": ["~standard"],
		traverse: ["methods"],
		toString: ["methods"],
		// from(input) returns this.assert(input)
		from: ["methods", "assert"],
		// withContext(context) binds assert and ~standard
		withContext: ["withContext", "assert", "~standard"]
	}
)

// how the introspection members a validator bakes were decided
export type ReadStep = "dataflow" | "fields" | "lost"

export interface Reading {
	members: IntrospectionMember[]
	// each it may read, or every one where code the build can't see may
	pruned: PrunedMember[]
	// calls, allows, and error reads seen while following the validator
	used: UsedMember[]
	step: ReadStep
	// e.g. "node_modules/x/index.js:3:5 reads ~standard.jsonSchema"
	reads: string[]
	// e.g. "node_modules/x/index.js:3:5 stores it at a key the build can't name"
	lost: string[]
	// where code the build can't see may read it, which the runtime fails loudly
	unseen: string[]
	// where code the build can't see may read what holds it, which only finds
	// introspection members by name
	unfollowed: string[]
}

export interface ReaderProgram extends UsageProgram {
	// false where the build doesn't read the whole program, so no field read is followed
	whole: boolean
	// e.g. `type.errors` in `out instanceof type.errors`, from usage analysis
	errorsTests?: ReadonlySet<Node>
	// where the build doesn't, whether each module importing a module's export
	// bakes what it reads of it, as where the export is the validator itself
	importersBake?:
		| ((module: SourceModule, name: string, value: unknown) => boolean)
		| undefined
	// where they do, whether they bake what they read of a Type onto another
	// module's equal one
	equalsBake?: ((value: unknown) => boolean) | undefined
}

// every module a program's own reach through their imports, dependencies included
export const reachedModulesOf = (
	program: UsageProgram,
	graph: ModuleGraph,
	read: Map<string, SourceModule | null>
): ReachedModules => {
	const readers = new Readers({ ...program, whole: true }, graph, read)
	return {
		modules: readers.reachedModules(),
		resolve: (specifier, importer) => readers.resolve(specifier, importer)
	}
}

// what each validator's readers read of it, followed into its dependencies
export const readingsOf = (
	program: ReaderProgram,
	graph: ModuleGraph,
	// dependencies' modules, read once for every program
	read: Map<string, SourceModule | null>,
	seeds: readonly ReaderSeed[]
): Reading[] => {
	const readers = new Readers(program, graph, read)
	return seeds.map(seed => {
		const follow = new Follow(readers, seed.value)
		follow.push(seed.node, seed.runtime.module, seed.held)
		follow.run()
		return follow.reading()
	})
}

interface Lost {
	at: string
	why: string
}

interface Fact {
	node: Node
	module: SourceModule
	held: Held
}

interface Entry {
	call: Node
	module: SourceModule
	// e.g. anyKey for a map() callback, whose returns its call holds at an index
	wrap: readonly Key[]
	// a flatMap() callback, whose returned array its call flattens by one level
	flattens?: true
}

type Located<node extends Node = Node> = { node: node; module: SourceModule }

type Value =
	| { kind: "function"; fn: FunctionNode; module: SourceModule }
	| { kind: "class" | "instance"; cls: Class; module: SourceModule }
	| { kind: "object"; literal: Node; module: SourceModule }
	| { kind: "namespace"; module: SourceModule }

// what it is where it's held, which a guard reading it tests
const shapeKeyOf = (held: Held): string =>
	`${held.of}:${held.path.map(k => (k === anyKey ? "*" : JSON.stringify(k))).join(".")}`

const heldKeyOf = (held: Held): string =>
	`${held.quiet ? "?" : ""}${held.unflattened ? "^" : ""}${shapeKeyOf(held)}`

const emptyErrorsTests: ReadonlySet<Node> = new Set()

// the program's modules, read once for every validator
class Readers {
	program: ReaderProgram
	graph: ModuleGraph
	errorsTests: ReadonlySet<Node>
	private read: Map<string, SourceModule | null>
	private modulesById = new Map<string, SourceModule>()
	private runtimesByModule = new Map<SourceModule, RuntimeModule>()
	private importersById: Map<string, ImportEdge[]> | undefined
	private fieldReads: Map<Key, Located[]> | undefined
	private reached: readonly SourceModule[] | undefined
	private reads: ThisReads | undefined
	// undefined where a manifest doesn't parse, so it may read anything
	private dependenciesByRoot = new Map<
		string,
		ReadonlySet<string> | undefined
	>()

	constructor(
		program: ReaderProgram,
		graph: ModuleGraph,
		read: Map<string, SourceModule | null>
	) {
		this.program = program
		this.graph = graph
		this.errorsTests = program.errorsTests ?? emptyErrorsTests
		this.read = read
		for (const runtime of program.modules.values()) {
			this.runtimesByModule.set(runtime.module, runtime)
			this.modulesById.set(runtime.module.id, runtime.module)
		}
	}

	runtimeOf(module: SourceModule): RuntimeModule | undefined {
		return this.runtimesByModule.get(module)
	}

	moduleOf(id: string): SourceModule | undefined {
		const own = this.modulesById.get(id)
		if (own) return own
		let module = this.read.get(id)
		if (module === undefined) {
			const source =
				/\.[cm]?[jt]sx?$/.test(id) ? this.graph.host.readFile(id) : undefined
			module =
				source === undefined ? null : (
					new SourceModule(id, source, this.graph.pathOf(id))
				)
			this.read.set(id, module)
		}
		return module ?? undefined
	}

	resolve(specifier: string, importer: SourceModule): SourceModule | undefined {
		if (runtimeSpecifier.test(specifier)) return
		const id =
			(this.runtimesByModule.has(importer) &&
				this.program.resolve(specifier, importer.id)) ||
			this.graph.host.resolve(specifier, importer.id)
		return id === undefined ? undefined : this.moduleOf(id)
	}

	// whether a module may read what a package holds: the program's own, the
	// package's or one depending on it
	mayRead(module: SourceModule, owner: string): boolean {
		const dependency = dependencyOf(module.id)
		if (!dependency) return true
		const [root, name] = dependency
		if (name === owner) return true
		if (!this.dependenciesByRoot.has(root)) {
			const manifestPath = join(root, "package.json")
			const manifest = this.graph.host.readFile(manifestPath)
			let manifestDependencies: ReadonlySet<string> | undefined
			try {
				const { dependencies, peerDependencies, optionalDependencies } =
					manifest === undefined ?
						{}
					:	parsePackageManifest(manifest, manifestPath)
				manifestDependencies = new Set(
					Object.keys({
						...dependencies,
						...peerDependencies,
						...optionalDependencies
					})
				)
			} catch {
				// an unparseable manifest may declare any dependency, so what the
				// package reads can't be ruled out
			}
			this.dependenciesByRoot.set(root, manifestDependencies)
		}
		const dependsOn = this.dependenciesByRoot.get(root)
		return dependsOn === undefined || dependsOn.has(owner)
	}

	importersOf(id: string): ImportEdge[] {
		this.importersById ??= this.linkImporters()
		return this.importersById.get(id) ?? []
	}

	// each read of a property by name, anywhere the program reaches, or at
	// anyKey each that may read any, like `o[k]` or `Object.values(o)`
	fieldReadsOf(name: Key): Located[] {
		this.fieldReads ??= this.indexFields()
		return this.fieldReads.get(name) ?? []
	}

	private linkImporters(): Map<string, ImportEdge[]> {
		const result = new Map<string, ImportEdge[]>()
		for (const runtime of this.program.modules.values()) {
			const { module } = runtime
			const add = (specifier: string, edge: ImportEdge) => {
				const id = this.program.resolve(specifier, module.id)
				if (id === undefined) return
				const edges = result.get(id)
				if (edges) edges.push(edge)
				else result.set(id, [edge])
			}
			for (const statement of module.program.body) {
				if (statement.type === "ImportDeclaration") {
					if (statement.importKind === "type") continue
					for (const specifier of statement.specifiers) {
						if (
							specifier.type === "ImportSpecifier" &&
							specifier.importKind === "type"
						)
							continue
						const binding = module.scopes.bindingsById.get(specifier.local)!
						add(
							statement.source.value,
							specifier.type === "ImportNamespaceSpecifier" ?
								{ kind: "namespace", binding, module }
							:	{
									kind: "named",
									name:
										specifier.type === "ImportDefaultSpecifier" ?
											"default"
										:	exportNameOf(specifier.imported),
									binding,
									module
								}
						)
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
							{ kind: "whole", at: module.positionOf(statement) }
						:	{ kind: "star", module }
					)
				}
			}
			walk(module.program, node => {
				const specifier =
					node.type === "ImportExpression" ? node.source
					: (
						node.type === "CallExpression" &&
						node.callee.type === "Identifier" &&
						node.callee.name === "require"
					) ?
						node.arguments[0]
					:	undefined
				if (
					specifier?.type === "Literal" &&
					typeof specifier.value === "string"
				)
					add(specifier.value, { kind: "whole", at: module.positionOf(node) })
				return true
			})
		}
		return result
	}

	// every module the program's own reach through their imports, read from disk
	private indexFields(): Map<Key, Located[]> {
		const result = new Map<Key, Located[]>()
		const add = (name: unknown, located: Located) => {
			const key =
				typeof name === "string" || typeof name === "number" ?
					String(name)
				:	anyKey
			const reads = result.get(key)
			if (reads) reads.push(located)
			else result.set(key, [located])
		}
		for (const module of this.reachedModules()) {
			const runtime = this.runtimesByModule.get(module)
			walk(module.program, node => {
				if (runtime && isDead(node, runtime)) return false
				if (isModuleHelper(node, module)) return false
				// a type's computed key, like `[Tab.a]` in an interface, has no
				// parent, as nothing reads it as the program runs
				if (node.type === "MemberExpression" && !node.parent) return false
				if (node.type === "MemberExpression" && !isWriteTarget(node))
					add(memberNameOf(node), { node, module })
				else if (node.type === "ObjectPattern") {
					for (const property of node.properties) {
						if (property.type === "Property")
							add(propertyKeyOf(property), { node: property.value, module })
						else add(anyKey, { node: property, module })
					}
				} else if (
					node.type === "SpreadElement" &&
					node.parent?.type === "ObjectExpression"
				)
					add(anyKey, { node, module })
				else if (
					node.type === "CallExpression" &&
					keyedBuiltins.has(globalNameOf(node.callee, module))
				)
					add(anyKey, { node, module })
				return true
			})
		}
		return result
	}

	// every module the program's own reach through their imports, read from disk
	reachedModules(): readonly SourceModule[] {
		if (this.reached) return this.reached
		const pending = [...this.program.modules.values()].map(
			runtime => runtime.module
		)
		const seen = new Set(pending)
		for (let i = 0; i < pending.length; i++) {
			const module = pending[i]
			for (const [specifier] of importsOf(module.id, module.source).imports) {
				const target = this.resolve(specifier, module)
				if (target && !seen.has(target)) {
					seen.add(target)
					pending.push(target)
				}
			}
		}
		return (this.reached = pending)
	}

	// whether code the program reaches patches a builtin prototype, as
	// `Array.prototype.first = …`, which may add a method that returns the
	// elements or receiver of what it's called on
	get patchesBuiltins(): boolean {
		return this.thisReads.patchesBuiltins
	}

	// what functions no class binds read off their `this`, anywhere the program reaches
	get thisReads(): ThisReads {
		return (this.reads ??= thisReadsOf(this.reachedModules(), {
			entries: this.program.entries,
			exposed: this.program.exposed,
			resolve: (specifier, importer) => this.resolve(specifier, importer)
		}))
	}
}

// e.g. `namespace Schemas { export const User = type(...) }`, read off the namespace
const isNamespaceExport = ({ declaration }: Binding): boolean => {
	const statement =
		declaration.type === "VariableDeclarator" ? declaration.parent : declaration
	return (
		statement?.parent?.type === "ExportNamedDeclaration" &&
		statement.parent.parent?.type !== "Program"
	)
}

// arktype's own, which read nothing of a program's validators
const runtimeSpecifier = /^(?:arktype|@ark\/(?:schema|util))(?:\/|$)/

type ImportEdge =
	| { kind: "named"; name: string; binding: Binding; module: SourceModule }
	| { kind: "namespace"; binding: Binding; module: SourceModule }
	| { kind: "reexport"; name: string; as: string; module: SourceModule }
	| { kind: "star"; module: SourceModule }
	| { kind: "whole"; at: string }

// one validator's reads, followed until each is decided
class Follow {
	private readers: Readers
	private value: unknown
	private read = new Map<IntrospectionMember, string>()
	private pruned = new Set<PrunedMember>()
	private used = new Set<UsedMember>()
	private lost: Lost[] = []
	// where it lost track only past a quiet held
	private quietlyLost = false
	private quiet = false
	private unseen: string[] = []
	private unfollowed: string[] = []
	private followsFields = false
	private seen = new Map<Node, Set<string>>()
	private facts = 0
	private pending: Fact[] = []
	private entries = new Map<FunctionNode, Entry[]>()
	private returned = new Map<FunctionNode, Map<string, Held>>()
	private fields = new Set<string>()
	private exports = new Set<string>()
	// what each binding is bound to, which a guard reading it tests
	private heldsByBinding = new Map<Binding, Set<string>>()

	constructor(readers: Readers, value: unknown) {
		this.readers = readers
		this.value = value
	}

	push(node: Node, module: SourceModule, held: Held): void {
		// lost, it keeps each member whatever else reads it
		if (this.lost.length) return
		if (held.path.length > maxDepth) {
			return this.lose(
				node,
				module,
				"holds it nested deeper than the build follows"
			)
		}
		if (!this.isReached(node, module)) return
		const key = heldKeyOf(held)
		const keys = this.seen.get(node)
		if (keys?.has(key)) return
		if (keys) keys.add(key)
		else this.seen.set(node, new Set([key]))
		if ((keys?.size ?? 1) > maxHelds || ++this.facts > maxFacts) {
			return this.lose(
				node,
				module,
				"holds it in more ways than the build follows"
			)
		}
		this.pending.push({ node, module, held })
	}

	run(): void {
		for (
			let fact = this.pending.pop();
			fact && this.facts <= maxFacts && !this.lost.length;
			fact = this.pending.pop()
		) {
			this.quiet = !!fact.held.quiet
			this.readAt(fact)
		}
	}

	// whether a branch holding the node may run with the validator where its guard reads it
	private isReached(node: Node, module: SourceModule): boolean {
		for (let at = node; at.parent; at = at.parent) {
			const parent = at.parent
			let test: Node | undefined
			let expected = true
			if (
				parent.type === "IfStatement" ||
				parent.type === "ConditionalExpression"
			) {
				if (at === parent.test) continue
				test = parent.test
				expected = at === parent.consequent
			} else if (parent.type === "LogicalExpression" && at === parent.right) {
				test = parent.left
				expected = parent.operator === "&&"
				if (parent.operator === "??") {
					const left = this.evaluate(parent.left, module)
					if (left && left.kind !== "value") return false
					continue
				}
			} else if (
				(parent.type === "BlockStatement" ||
					parent.type === "Program" ||
					parent.type === "StaticBlock") &&
				!this.isReachedAfter(parent.body, at, module)
			)
				return false
			if (!test) continue
			const value = truthinessOf(this.evaluate(test, module))
			if (value !== undefined && value !== expected) return false
		}
		return true
	}

	// e.g. not past `if (!isStandardSchema(schema)) return`, reached by a validator
	private isReachedAfter(
		statements: readonly Node[],
		node: Node,
		module: SourceModule
	): boolean {
		for (const statement of statements) {
			if (statement === node) return true
			if (
				statement.type === "IfStatement" &&
				!statement.alternate &&
				exits(statement.consequent) &&
				truthinessOf(this.evaluate(statement.test, module)) === true
			)
				return false
			if (
				statement.type === "ReturnStatement" ||
				statement.type === "ThrowStatement"
			)
				return false
		}
		return true
	}

	// what an expression a guard tests is, where reading it with the validator decides it
	private evaluate(
		node: Node,
		module: SourceModule,
		env?: ReadonlyMap<Binding, Abstract>,
		depth = 0
	): Abstract | undefined {
		if (depth > 8) return
		node = unwrapExpression(node)
		const of = (inner: Node) => this.evaluate(inner, module, env, depth + 1)
		switch (node.type) {
			case "Literal":
				return { kind: "value", value: node.value }
			case "TemplateLiteral":
				return node.expressions.length ?
						undefined
					:	{ kind: "value", value: node.quasis[0].value.cooked }
			case "Identifier": {
				if (node.name === "undefined" && !module.scopes.byId.get(node)?.binding)
					return { kind: "value", value: undefined }
				const binding = module.scopes.byId.get(node)?.binding
				if (!binding) return
				if (env?.has(binding)) return env.get(binding)
				const helds = this.heldsByBinding.get(binding)
				if (helds?.size === 1 && !binding.writes.length) {
					const [key] = helds
					if (key === "type:") return { kind: "held", of: "type" }
					if (key === "standard:") return { kind: "held", of: "standard" }
				}
				const init = this.constInitOf(binding, module)
				return (
					init && this.evaluate(init.node, init.module, undefined, depth + 1)
				)
			}
			case "ChainExpression":
				return of(node.expression)
			case "MemberExpression": {
				const object = of(node.object)
				const name = memberNameOf(node)
				if (object?.kind !== "held" || typeof name !== "string") return
				return memberOfHeld(object.of, name)
			}
			case "UnaryExpression": {
				const value = of(node.argument)
				if (node.operator === "!") {
					const truthy = truthinessOf(value)
					return truthy === undefined ? undefined : (
							{ kind: "value", value: !truthy }
						)
				}
				if (node.operator === "typeof") {
					const type = typeOfAbstract(value)
					return type === undefined ? undefined : { kind: "value", value: type }
				}
				if (node.operator === "void") return { kind: "value", value: undefined }
				return
			}
			case "LogicalExpression": {
				const left = of(node.left)
				if (node.operator === "??") {
					if (!left) return
					return (
							left.kind === "value" &&
								(left.value === null || left.value === undefined)
						) ?
							of(node.right)
						:	left
				}
				const truthy = truthinessOf(left)
				if (truthy === undefined) return
				return truthy === (node.operator === "&&") ? of(node.right) : left
			}
			case "ConditionalExpression": {
				const truthy = truthinessOf(of(node.test))
				return truthy === undefined ? undefined : (
						of(truthy ? node.consequent : node.alternate)
					)
			}
			case "BinaryExpression": {
				if (node.operator === "in") {
					const right = of(node.right)
					if (right?.kind !== "held") return
					const left = of(node.left)
					if (left?.kind === "symbol") return { kind: "value", value: false }
					if (left?.kind !== "value" || typeof left.value !== "string") return
					return { kind: "value", value: hasMember(right.of, left.value) }
				}
				if (node.operator === "instanceof") {
					const left = of(node.left)
					if (left?.kind !== "held") return
					const right = unwrapExpression(node.right)
					// a validator's prototypes are arktype's, Function's and Object's
					if (right.type !== "Identifier") return
					const isGlobal = !module.scopes.byId.get(right)?.binding
					if (!isGlobal) return { kind: "value", value: false }
					return (
						(
							right.name === "Object" ||
								(right.name === "Function" && left.of === "type")
						) ?
							{ kind: "value", value: true }
						: right.name in globalThis ? { kind: "value", value: false }
						: undefined
					)
				}
				const isEquality = /^[!=]==?$/.test(node.operator)
				if (!isEquality) return
				const left = of(node.left)
				const right = of(node.right)
				const equal = equalityOf(left, right, node.operator.length === 3)
				return equal === undefined ? undefined : (
						{ kind: "value", value: node.operator[0] === "!" ? !equal : equal }
					)
			}
			case "CallExpression": {
				const callee = unwrapExpression(node.callee)
				const name = globalNameOf(callee, module)
				if (name === "Symbol.for" || name === "Symbol")
					return { kind: "symbol" }
				if (name === "Array.isArray") {
					const arg = node.arguments[0] && of(node.arguments[0])
					return arg?.kind === "held" ?
							{ kind: "value", value: false }
						:	undefined
				}
				const value = this.valueOf(callee, module)
				if (value?.kind !== "function") return
				const params = runtimeParamsOf(value.fn)
				const scope = new Map<Binding, Abstract>()
				for (const [i, param] of params.entries()) {
					if (param.type !== "Identifier") return
					const binding = value.module.scopes.bindingsById.get(param)
					const arg = node.arguments[i]
					const evaluated =
						arg && arg.type !== "SpreadElement" ? of(arg) : undefined
					if (binding && evaluated) scope.set(binding, evaluated)
				}
				return this.evaluateBody(value.fn, value.module, scope, depth + 1)
			}
		}
	}

	// what a helper like `isStandardSchema` returns, run on what it's passed
	private evaluateBody(
		fn: FunctionNode,
		module: SourceModule,
		env: Map<Binding, Abstract>,
		depth: number
	): Abstract | undefined {
		if (!fn.body || fn.async || fn.generator) return
		if (fn.body.type !== "BlockStatement")
			return this.evaluate(fn.body, module, env, depth)
		const run = (statements: readonly Node[]): Abstract | null | undefined => {
			for (const statement of statements) {
				switch (statement.type) {
					case "ReturnStatement":
						return statement.argument ?
								this.evaluate(statement.argument, module, env, depth)
							:	{ kind: "value", value: undefined }
					case "VariableDeclaration":
						for (const declarator of statement.declarations) {
							if (declarator.id.type !== "Identifier" || !declarator.init)
								return
							const binding = module.scopes.bindingsById.get(declarator.id)
							const value = this.evaluate(declarator.init, module, env, depth)
							if (binding && value) env.set(binding, value)
						}
						break
					case "IfStatement": {
						const truthy = truthinessOf(
							this.evaluate(statement.test, module, env, depth)
						)
						if (truthy === undefined) return
						const branch = truthy ? statement.consequent : statement.alternate
						if (!branch) break
						const result = run(
							branch.type === "BlockStatement" ? branch.body : [branch]
						)
						if (result !== null) return result
						break
					}
					case "ExpressionStatement":
						break
					default:
						return
				}
			}
			return null
		}
		return run(fn.body.body) ?? undefined
	}

	private constInitOf(
		binding: Binding,
		module: SourceModule,
		depth = 0
	): Located | undefined {
		if (depth > 8) return
		const { declaration } = binding
		if (
			binding.kind === "const" &&
			declaration.type === "VariableDeclarator" &&
			declaration.id === binding.id &&
			declaration.init
		)
			return { node: declaration.init, module }
		if (binding.kind !== "import") return
		const statement = declaration.parent
		if (
			statement?.type !== "ImportDeclaration" ||
			declaration.type !== "ImportSpecifier"
		)
			return
		const target = this.readers.resolve(statement.source.value, module)
		const entry =
			target?.scopes.exportsByName[exportNameOf(declaration.imported)]
		return entry?.kind === "binding" ?
				this.constInitOf(entry.binding, target!, depth + 1)
			:	undefined
	}

	reading(): Reading {
		const members = new Set(this.read.keys())
		const isLost = this.lost.length > 0 || this.quietlyLost
		const step: ReadStep =
			isLost ? "lost"
			: this.followsFields ? "fields"
			: "dataflow"
		if (isLost) for (const member of introspectionMembers) members.add(member)
		return {
			members: introspectionMembers.filter(member => members.has(member)),
			pruned:
				isLost || this.unseen.length || this.unfollowed.length ?
					[...prunedMembers]
				:	prunedMembers.filter(member => this.pruned.has(member)),
			used:
				isLost || this.unseen.length || this.unfollowed.length ?
					[...prunedMembers, "call", "allows", "piped", "errors"]
				:	[...this.used],
			step,
			reads: [...this.read].map(([member, at]) => `${at} reads ${member}`),
			lost: this.lost.map(lost => `${lost.at} ${lost.why}`),
			unseen: this.unseen,
			unfollowed: this.unfollowed
		}
	}

	private record(
		member: IntrospectionMember,
		node: Node,
		module: SourceModule
	) {
		if (!this.read.has(member)) this.read.set(member, module.positionOf(node))
	}

	// converting a validator to a primitive reads its expression, through
	// toString, as does converting an array holding it, which joins each element
	private convert(held: Held, at: Node, module: SourceModule): void {
		if (
			held.of !== "type" ||
			!held.path.every(key => key === anyKey || /^\d+$/.test(key))
		)
			return
		this.record("expression", at, module)
		this.pruned.add("methods")
		this.used.add("methods")
	}

	private lose(node: Node, module: SourceModule, why: string): void {
		if (this.quiet) this.quietlyLost = true
		else this.lost.push({ at: module.positionOf(node), why })
	}

	// what holds it reaches code the build can't see, which reads the
	// introspection members only by name
	private unfollow(node: Node, module: SourceModule, why: string): void {
		if (this.quiet) this.quietlyLost = true
		else this.unfollowed.push(`${module.positionOf(node)} ${why}`)
	}

	// whether what it holds may tell it apart from an equal Type another module
	// creates, which arktype returns as one value. A build reading a module at a
	// time keys each interned Type by the members its module bakes: a frozen one
	// bakes all an export would wherever it may be compared, and an unfrozen one
	// bakes a hole-free Type's after interning, as its importers do, so only one
	// holding a function, which no importer bakes onto, keeps what its own module
	// reads. A whole program merges what each site bakes
	private keysApart(held: Held): boolean {
		const { program } = this.readers
		return (
			!program.whole &&
			(!program.equalsBake ||
				(!held.path.length &&
					held.of === "type" &&
					!program.equalsBake(this.value)))
		)
	}

	private isComparison(read: Node, held: Held, module: SourceModule): boolean {
		return comparesIdentity(read, module) && this.keysApart(held)
	}

	private readAt({ node, module, held }: Fact): void {
		const [operand, parent] = operatorOf(node)
		if (!parent) return
		// passed to its site's factory, which finds the holes it holds by the
		// validator itself, reading no member
		const kept = this.readers.runtimeOf(module)?.kept
		if (kept?.some(span => isSpan(operand, span))) return
		const push = (to: Node, toHeld = held) => this.push(to, module, toHeld)
		const lose = (why: string) => this.lose(operand, module, why)
		const isValue = !held.path.length
		switch (parent.type) {
			case "ConditionalExpression":
				if (parent.test !== operand) push(parent)
				return
			case "LogicalExpression":
			case "AwaitExpression":
				return push(parent)
			case "SequenceExpression":
				if (parent.expressions[parent.expressions.length - 1] === operand)
					push(parent)
				return
			case "AssignmentExpression":
				if (parent.right !== operand) return
				push(parent)
				return this.write(parent.left, module, held)
			case "VariableDeclarator":
				if (parent.init === operand) this.bindPattern(parent.id, module, held)
				return
			case "AssignmentPattern":
				if (parent.right === operand) {
					this.bindPattern(parent.left, module, held)
					// `constructor(private schema = T)` also stores it at this.schema
					if (parent.parent?.type === "TSParameterProperty") {
						this.followField(
							parent.left.type === "Identifier" ? parent.left.name : undefined,
							parent,
							module,
							held
						)
					}
				}
				return
			case "Property":
				if (parent.key === operand) {
					// a computed key converts it to a string
					return this.convert(held, parent, module)
				}
				if (
					parent.value !== operand ||
					parent.parent?.type !== "ObjectExpression"
				) {
					return lose(
						`holds it at a key of ${module.snippetOf(parent.parent ?? parent)}, which the build can't follow`
					)
				}
				if (parent.kind !== "init") return lose("passes it to an accessor")
				const key =
					propertyKeyOf(parent) ??
					(parent.computed ? constantOf(parent.key, module) : undefined)
				if (key === "__proto__")
					return lose("sets it as a prototype, which inherits its members")
				// a method reads the object it's a member of as this, which no
				// reference to the object shows, so any read at its key may find it
				if (
					key !== undefined &&
					mayReadThrough(
						key,
						parent.parent,
						module,
						this.readers.thisReads,
						!held.path.length
					)
				)
					this.followField(key, parent, module, held)
				return push(parent.parent, {
					...held,
					path: [key ?? anyKey, ...held.path]
				})
			case "ArrayExpression":
				return push(parent, { ...held, path: [anyKey, ...held.path] })
			case "SpreadElement":
				return this.spread(parent, operand, module, held)
			case "PropertyDefinition":
				if (parent.value !== operand) return
				return this.followField(propertyKeyOf(parent), parent, module, held)
			case "MemberExpression":
				if (parent.object !== operand) {
					// a computed key converts it to a string
					return this.convert(held, parent, module)
				}
				return this.member(parent, module, held)
			case "CallExpression":
				if (parent.callee === operand) {
					if (isValue && held.of === "type") {
						this.used.add("call")
						readCallArguments(parent, this.used)
						readCallResult(
							parent,
							module,
							this.readers.runtimeOf(module),
							this.readers.errorsTests,
							this.used
						)
					}
					return
				}
				return this.pass(parent, operand, module, held)
			case "NewExpression":
				if (parent.callee === operand) {
					if (isValue && held.of === "type") {
						this.used.add("call")
						this.used.add("piped")
						this.used.add("errors")
					}
					return
				}
				return this.pass(parent, operand, module, held)
			case "TaggedTemplateExpression":
				if (parent.tag !== operand) return
				if (isValue && held.of === "type") {
					this.used.add("call")
					this.used.add("piped")
					this.used.add("errors")
				}
				return
			case "TemplateLiteral":
				// a tag is passed each expression as it is, not as a string, except String.raw
				if (
					parent.parent?.type === "TaggedTemplateExpression" &&
					globalNameOf(parent.parent.tag, module) !== "String.raw"
				)
					return lose("passes it to a template tag")
				return this.convert(held, parent, module)
			case "BinaryExpression":
				// `k in T` reads whether it has k
				if (parent.operator === "in" && parent.right === operand) {
					if (!isValue) return
					const key = constantOf(parent.left, module)
					if (key === undefined)
						return lose("tests it for a key the build can't name")
					this.readMember(key, held, parent, module)
					return
				}
				if (/^[!=]==?$/.test(parent.operator)) {
					if (isValue && this.isComparison(operand, held, module))
						lose("compares it")
					return
				}
				// `+` and arithmetic convert it to a primitive
				if (parent.operator !== "instanceof") this.convert(held, parent, module)
				return
			case "ReturnStatement":
				return this.returnFrom(
					enclosingFunctionOf(parent),
					parent,
					module,
					held
				)
			case "ArrowFunctionExpression":
				if (parent.body === operand)
					this.returnFrom(parent, parent, module, held)
				return
			case "ForOfStatement":
				if (parent.right !== operand || isValue) return
				return this.bindLeft(parent.left, module, {
					...held,
					path: held.path.slice(1)
				})
			case "ForInStatement":
				if (parent.right === operand && !held.path.length)
					lose("lists its keys")
				return
			case "ExportDefaultDeclaration":
				return this.readExport(module, "default", held, operand)
			case "YieldExpression":
				return lose("yields it from a generator")
			case "ThrowStatement":
				return lose("throws it")
			case "JSXExpressionContainer":
				return lose("passes it to a JSX element")
			case "SwitchStatement":
			case "SwitchCase":
				if (isValue && this.isComparison(operand, held, module))
					lose("compares it")
				return
			case "UnaryExpression":
			case "IfStatement":
			case "WhileStatement":
			case "DoWhileStatement":
			case "ForStatement":
			case "ExpressionStatement":
			case "ChainExpression":
				return
		}
		lose(
			`reads it in ${module.snippetOf(parent)}, which the build can't follow`
		)
	}

	// `target = value`, where target may be a property
	private write(target: Node, module: SourceModule, held: Held): void {
		target = unwrapExpression(target)
		if (target.type !== "MemberExpression")
			return this.bindPattern(target, module, held)
		const owner = globalNameOf(target.object, module)
		if (owner && globalObjects.has(owner)) {
			return this.lose(
				target,
				module,
				"stores it on the global object, which code outside the bundle may read"
			)
		}
		if (isCommonJsExports(owner, memberNameOf(target)))
			return this.lose(target, module, "exports it from CommonJS")
		// `o.__proto__ = T` makes o inherit T's members, which no read of a key
		// shows, though `o.__proto__ = { schema: T }` holds it at a key to follow
		if (memberNameOf(target) === "__proto__" && !held.path.length) {
			return this.lose(
				target,
				module,
				"sets it as a prototype, which inherits its members"
			)
		}
		this.followField(memberNameOf(target), target, module, held)
	}

	// stored at a key, which any read of it by name may read
	private followField(
		name: unknown,
		node: Node,
		module: SourceModule,
		held: Held
	): void {
		// a holder's own key names where the validator is
		const key =
			held.path.length ? held.path[held.path.length - 1]
			: typeof name === "string" || typeof name === "number" ? String(name)
			: anyKey
		const fieldHeld: Held = held.path.length ? { ...held, path: [] } : held
		if (key === anyKey)
			return this.lose(node, module, "stores it at a key the build can't name")
		if (!this.readers.program.whole) {
			return this.lose(
				node,
				module,
				`stores it at .${key}, which a build reading one module at a time can't follow`
			)
		}
		// a package's own objects are read by it, the program and packages depending on it
		const owner = dependencyOf(module.id)?.[1]
		const fieldKey = `${key}\0${owner}\0${heldKeyOf(fieldHeld)}`
		if (this.fields.has(fieldKey)) return
		this.fields.add(fieldKey)
		this.followsFields = true
		for (const read of this.readers.fieldReadsOf(key)) {
			if (owner !== undefined && !this.readers.mayRead(read.module, owner))
				continue
			if (isPatternTarget(read.node))
				this.bindPattern(read.node, read.module, fieldHeld)
			else this.push(read.node, read.module, fieldHeld)
		}
		const { quiet } = this
		for (const { node, module } of this.readers.fieldReadsOf(anyKey)) {
			if (this.lost.length) break
			if (owner !== undefined && !this.readers.mayRead(module, owner)) continue
			this.quiet = quiet || !!dependencyOf(module.id)
			const read: Held = this.quiet ? { ...fieldHeld, quiet: true } : fieldHeld
			const atKey: Held = { ...read, path: [key] }
			if (node.type === "RestElement")
				this.bindPattern(node.argument, module, atKey)
			else if (isPatternTarget(node)) this.bindPattern(node, module, read)
			else if (node.type === "MemberExpression") this.push(node, module, read)
			else if (node.type === "SpreadElement")
				this.push(node.parent!, module, atKey)
			else if (node.type === "CallExpression") {
				for (const i of node.arguments.keys())
					this.builtin(node, unwrapExpression(node.callee), i, module, atKey)
			}
		}
		this.quiet = quiet
	}

	private spread(
		spread: Extract<Node, { type: "SpreadElement" }>,
		operand: Node,
		module: SourceModule,
		held: Held
	): void {
		const container = spread.parent!
		if (!held.path.length) {
			if (container.type === "ObjectExpression" || held.of === "standard")
				return this.lose(operand, module, "copies its members")
			return
		}
		if (
			container.type === "ObjectExpression" ||
			container.type === "ArrayExpression"
		)
			return this.push(container, module, held)
		if (
			container.type === "CallExpression" ||
			container.type === "NewExpression"
		) {
			return this.pass(container, spread, module, {
				...held,
				path: held.path.slice(1)
			})
		}
	}

	private member(
		member: Extract<Node, { type: "MemberExpression" }>,
		module: SourceModule,
		held: Held
	): void {
		if (isWriteTarget(member)) return
		const name = memberNameOf(member)
		const key =
			typeof name === "string" || typeof name === "number" ? String(name)
			: member.computed ? constantOf(member.property, module)
			: undefined
		const [method, call] = operatorOf(member)
		// a promise's callback is passed what it resolves to
		if (
			key === "then" &&
			call?.type === "CallExpression" &&
			call.callee === method
		)
			return this.callback(call, module, held, [])
		const [first, ...rest] = held.path
		const called =
			(
				(call?.type === "CallExpression" && call.callee === method) ||
				(call?.type === "TaggedTemplateExpression" && call.tag === method)
			) ?
				call
			:	undefined
		// returns its receiver, whatever it holds
		if (called && key === "valueOf" && first !== key)
			return this.push(called, module, held)
		if (held.path.length) {
			if (
				called?.type === "CallExpression" &&
				key !== undefined &&
				first === anyKey &&
				key in arrayMethods
			)
				return this.arrayMethod(key, called, module, held)
			// a method the build doesn't model may return the elements or receiver it
			// holds, as a builtin's, a computed call (which may be "valueOf"), or one
			// the program patches onto a builtin prototype. On an array, any method
			// `arrayMethod` doesn't model loses, since the patch can be reached in
			// more ways than `patchesBuiltins` can enumerate (`const Arr = Array`,
			// `[].constructor.prototype`, ...)
			if (
				called &&
				(key === undefined ||
					(first === anyKey ?
						!held.unflattened ||
						key in Array.prototype ||
						key in Object.prototype ||
						this.readers.patchesBuiltins
					:	first !== key && this.readers.patchesBuiltins))
			) {
				return this.lose(
					member,
					module,
					`calls ${
						key !== undefined ? `.${key}`
						: member.computed && isSymbolRead(member.property) ?
							".[Symbol.iterator]"
						:	"a computed key"
					} on what holds it`
				)
			}
			if (key === undefined || first === anyKey || first === key)
				this.push(member, module, { ...held, path: rest })
			return
		}
		const read = this.readMember(key, held, member, module)
		if (read) this.push(member, module, read)
	}

	// e.g. `tools.map(tool => tool.inputSchema)`, passing each element on
	private arrayMethod(
		name: string,
		call: Extract<Node, { type: "CallExpression" }>,
		module: SourceModule,
		held: Held
	): void {
		const element: Held = { ...held, path: held.path.slice(1) }
		const returns = arrayMethods[name]
		if (returns === "unfollowed")
			return this.lose(call, module, `reduces it with .${name}`)
		if (returns === "convert") {
			this.convert(held, call, module)
			return
		}
		if (returns === "flat") {
			// flattens each leading array of its elements, to any depth, where one
			// flattened fewer times than the call's depth may be held deeper than it is
			const depth = flatDepthOf(call)
			for (let i = 0; i <= held.path.length; i++) {
				const path = held.path.slice(i)
				this.push(
					call,
					module,
					path[0] === anyKey && i < depth ?
						{ ...held, path, unflattened: true }
					:	{ ...held, path }
				)
				if (held.path[i] !== anyKey) break
			}
			return
		}
		if (returns === "holder") this.push(call, module, held)
		else if (returns === "element") this.push(call, module, element)
		this.callback(
			call,
			module,
			element,
			returns === "mapped" ? [anyKey] : undefined,
			0,
			name === "flatMap"
		)
		// flatMap flattens what its callback returns by one level, so a callback
		// returning an element rather than an array of them holds it at the same
		// depth
		if (name === "flatMap") this.callback(call, module, element, [], 0)
	}

	// a callback passed what its call reads, whose returns the call holds at wrap
	private callback(
		call: Extract<Node, { type: "CallExpression" }>,
		module: SourceModule,
		held: Held,
		wrap: readonly Key[] | undefined,
		index = 0,
		flattens = false,
		argIndex = 0
	): void {
		const callback = call.arguments[argIndex]
		if (!callback || callback.type === "SpreadElement") return
		const value = this.valueOf(callback, module)
		if (value?.kind !== "function") {
			return this.lose(
				callback,
				module,
				"passes it to a callback the build can't follow"
			)
		}
		if (readsArguments(value.fn)) {
			return this.lose(
				callback,
				module,
				"passes it to a function reading arguments"
			)
		}
		const param = runtimeParamsOf(value.fn)[index]
		if (param?.type === "RestElement") {
			this.bindPattern(param.argument, value.module, {
				...held,
				path: [anyKey, ...held.path]
			})
		} else if (param) this.bindPattern(param, value.module, held)
		if (wrap) {
			this.addEntry(
				value.fn,
				flattens ? { call, module, wrap, flattens } : { call, module, wrap }
			)
		}
	}

	// passed as an argument
	private pass(
		call: Extract<Node, { type: "CallExpression" | "NewExpression" }>,
		arg: Node,
		module: SourceModule,
		held: Held
	): void {
		const index = call.arguments.indexOf(arg as never)
		const spreadAt = call.arguments.findIndex(a => a.type === "SpreadElement")
		const callee = unwrapExpression(call.callee)
		const builtin = this.builtin(call, callee, index, module, held)
		if (builtin) return
		const value = this.calleeOf(call, module)
		if (!value) {
			// what holds it is stored where any read of its key may find it
			if (held.path.length) {
				this.unfollow(
					arg,
					module,
					`passes it to ${module.snippetOf(callee)}, which the build can't follow`
				)
				return this.followField(undefined, arg, module, held)
			}
			return this.lose(
				arg,
				module,
				`passes it to ${module.snippetOf(callee)}, which the build can't follow`
			)
		}
		const params = runtimeParamsOf(value.fn)
		const indices =
			spreadAt !== -1 && index >= spreadAt ?
				params.map((_, i) => i).slice(spreadAt)
			:	[index]
		for (const i of indices) {
			const param = params[i]
			if (param?.type === "RestElement") {
				this.bindPattern(param.argument, value.module, {
					...held,
					path: [anyKey, ...held.path]
				})
			} else if (param) this.bindPattern(param, value.module, held)
		}
		if (readsArguments(value.fn))
			return this.lose(arg, module, "passes it to a function reading arguments")
		this.addEntry(value.fn, { call, module, wrap: [] })
	}

	private addEntry(fn: FunctionNode, entry: Entry): void {
		const entries = this.entries.get(fn)
		if (entries) entries.push(entry)
		else this.entries.set(fn, [entry])
		for (const held of this.returned.get(fn)?.values() ?? [])
			this.push(entry.call, entry.module, entryHeldOf(held, entry))
	}

	private returnFrom(
		fn: FunctionNode | undefined,
		at: Node,
		module: SourceModule,
		held: Held
	): void {
		if (!fn) return
		const owner = fn.parent
		// e.g. `{ get schema() { return T } }`, read as its key
		if (
			(owner?.type === "Property" || owner?.type === "MethodDefinition") &&
			owner.kind === "get"
		)
			return this.followField(propertyKeyOf(owner), at, module, held)
		let returned = this.returned.get(fn)
		if (!returned) this.returned.set(fn, (returned = new Map()))
		const key = heldKeyOf(held)
		if (returned.has(key)) return
		returned.set(key, held)
		let entries = this.entries.get(fn)
		if (!entries) {
			entries = this.callsOf(fn, module)
			if (entries) this.entries.set(fn, entries)
		}
		if (!entries) {
			// what holds it is read where any read of its key may find it
			if (held.path.length) {
				this.unfollow(
					at,
					module,
					"returns it from a function whose calls the build can't follow"
				)
				return this.followField(undefined, at, module, held)
			}
			return this.lose(
				at,
				module,
				"returns it from a function whose calls the build can't follow"
			)
		}
		for (const entry of entries)
			this.push(entry.call, entry.module, entryHeldOf(held, entry))
	}

	// the calls of a function passed as a callback or held by a const, where each is seen
	private callsOf(fn: FunctionNode, module: SourceModule): Entry[] | undefined {
		const [operand, parent] = operatorOf(fn)
		if (parent?.type === "VariableDeclarator" && parent.init === operand) {
			const binding =
				parent.id.type === "Identifier" ?
					module.scopes.bindingsById.get(parent.id)
				:	undefined
			return binding && this.callsOfBinding(binding, module)
		}
		if (parent?.type !== "CallExpression" || parent.callee === operand) return
		const index = parent.arguments.indexOf(operand as never)
		const callee = unwrapExpression(parent.callee)
		const name =
			callee.type === "MemberExpression" ? memberNameOf(callee) : undefined
		// its result is what each callback returns, or reads them as booleans
		if (name === "then" || name === "catch" || name === "finally")
			return [{ call: parent, module, wrap: [] }]
		if (typeof name === "string" && name in arrayMethods) {
			return (
				name === "flatMap" ?
					[{ call: parent, module, wrap: [anyKey], flattens: true }]
				: arrayMethods[name] === "mapped" ?
					[{ call: parent, module, wrap: [anyKey] }]
				:	[]
			)
		}
		if (
			globalNameOf(callee, module) === "Array.from" &&
			index === 1 &&
			parent.arguments[0]?.type !== "SpreadElement"
		)
			return [{ call: parent, module, wrap: [anyKey] }]
		const value = this.valueOf(callee, module)
		if (value?.kind !== "function") return
		const param = runtimeParamsOf(value.fn)[index]
		const binding =
			param?.type === "Identifier" ?
				value.module.scopes.bindingsById.get(param)
			:	undefined
		return binding && this.callsOfBinding(binding, value.module)
	}

	private callsOfBinding(
		binding: Binding,
		module: SourceModule
	): Entry[] | undefined {
		if (binding.exportNames.length) return
		const entries: Entry[] = []
		for (const reference of binding.references) {
			if (reference.isWrite) continue
			const [operand, parent] = operatorOf(reference.id)
			if (parent?.type !== "CallExpression" || parent.callee !== operand) return
			entries.push({ call: parent, module, wrap: [] })
		}
		return entries
	}

	// a const, let, param or destructured binding
	private bindPattern(pattern: Node, module: SourceModule, held: Held): void {
		switch (pattern.type) {
			case "Identifier": {
				// a declaration, or a binding an assignment writes
				const binding =
					module.scopes.bindingsById.get(pattern) ??
					module.scopes.byId.get(pattern)?.binding
				if (!binding) {
					return this.lose(
						pattern,
						module,
						"stores it on the global object, which code outside the bundle may read"
					)
				}
				const helds = this.heldsByBinding.get(binding)
				if (helds) helds.add(shapeKeyOf(held))
				else this.heldsByBinding.set(binding, new Set([shapeKeyOf(held)]))
				this.readBinding(binding, module, held)
				return
			}
			case "AssignmentPattern":
				return this.bindPattern(pattern.left, module, held)
			case "MemberExpression":
				return this.write(pattern, module, held)
			case "ObjectPattern":
				for (const property of pattern.properties) {
					if (property.type === "RestElement") {
						if (!held.path.length)
							this.lose(property, module, "copies its members")
						else this.bindPattern(property.argument, module, held)
						continue
					}
					const key =
						propertyKeyOf(property) ??
						(property.computed ? constantOf(property.key, module) : undefined)
					if (!held.path.length) {
						const read = this.readMember(key, held, property, module)
						if (read) this.bindPattern(property.value, module, read)
						continue
					}
					const [first, ...rest] = held.path
					if (key === undefined || first === anyKey || first === key)
						this.bindPattern(property.value, module, { ...held, path: rest })
				}
				return
			case "ArrayPattern":
				if (!held.path.length) return
				for (const [i, element] of pattern.elements.entries()) {
					if (!element) continue
					if (element.type === "RestElement")
						this.bindPattern(element.argument, module, held)
					else if (held.path[0] === anyKey || held.path[0] === String(i)) {
						this.bindPattern(element, module, {
							...held,
							path: held.path.slice(1)
						})
					}
				}
				return
			case "RestElement":
				return this.bindPattern(pattern.argument, module, held)
			// `constructor(readonly schema: T)` also stores it at this.schema
			case "TSParameterProperty": {
				const { parameter } = pattern
				const target =
					parameter.type === "AssignmentPattern" ? parameter.left : parameter
				this.bindPattern(parameter, module, held)
				return this.followField(
					target.type === "Identifier" ? target.name : undefined,
					pattern,
					module,
					held
				)
			}
			// e.g. the `{}` of `Object.assign({}, held)`, read only as the call's result
			case "ObjectExpression":
				return
			default:
				return this.lose(
					pattern,
					module,
					"binds it in a pattern the build can't follow"
				)
		}
	}

	// a member read off the validator or its ~standard, and what it holds of it
	private readMember(
		key: string | undefined,
		held: Held,
		at: Node,
		module: SourceModule
	): Held | undefined {
		if (key === undefined) {
			if (held.of === "standard")
				this.record("~standard.jsonSchema", at, module)
			else this.lose(at, module, "reads it at a computed key")
			return
		}
		if (held.of === "standard") {
			if (key === "jsonSchema") this.record("~standard.jsonSchema", at, module)
			return
		}
		for (const read of prunedMembersByName[key] ?? []) {
			this.pruned.add(read)
			this.used.add(read)
		}
		if (key === "allows") this.used.add("allows")
		else if (key === "assert") this.readMethodCall(at, module, false)
		else if (key === "traverse") {
			this.used.add("call")
			this.readMethodCall(at, module, true)
		} else if (key === "withContext") {
			this.used.add("call")
			this.used.add("allows")
		} else if (
			(key === "call" || key === "apply" || key === "bind") &&
			at.type !== "BinaryExpression"
		) {
			this.used.add("call")
			this.used.add("piped")
			this.used.add("errors")
		}
		if (key === "~standard") return { ...held, path: [], of: "standard" }
		// e.g. `T.assert === U.assert`, each a value of the validator's own,
		// which code holding one may compare
		if (key in ownedMembers && this.keysApart(held) && !isUsedInPlace(at)) {
			this.lose(at, module, `holds its ${key}, which may be compared`)
			return
		}
		if (key === "toString") this.record("expression", at, module)
		else if (introspectionMembers.includes(key as never))
			this.record(key as IntrospectionMember, at, module)
		// a target other than the default is baked with ~standard.jsonSchema's
		if (key === "toJsonSchema" && !isCalledBare(at))
			this.record("~standard.jsonSchema", at, module)
	}

	private readMethodCall(
		at: Node,
		module: SourceModule,
		readsResult: boolean
	): void {
		if (at.type === "BinaryExpression") return
		if (at.type === "MemberExpression") {
			const [method, call] = operatorOf(at)
			if (call?.type === "CallExpression" && call.callee === method) {
				readCallArguments(call, this.used)
				if (readsResult) {
					readCallResult(
						call,
						module,
						this.readers.runtimeOf(module),
						this.readers.errorsTests,
						this.used
					)
				}
				return
			}
		}
		this.used.add("piped")
		if (readsResult) this.used.add("errors")
	}

	private bindLeft(left: Node, module: SourceModule, held: Held): void {
		if (left.type === "VariableDeclaration") {
			for (const declarator of left.declarations)
				this.bindPattern(declarator.id, module, held)
		} else this.write(left, module, held)
	}

	private readBinding(
		binding: Binding,
		module: SourceModule,
		held: Held
	): void {
		if (isNamespaceExport(binding))
			return this.lose(binding.id, module, "exports it from a namespace")
		const runtime = this.readers.runtimeOf(module)
		for (const reference of binding.references) {
			if (reference.isWrite || (runtime && isDead(reference.id, runtime)))
				continue
			const [operand, parent] = operatorOf(reference.id)
			// read by importers through the export
			if (
				parent?.type === "ExportSpecifier" ||
				(parent?.type === "ExportDefaultDeclaration" &&
					parent.declaration === operand)
			)
				continue
			this.push(reference.id, module, held)
		}
		for (const name of binding.exportNames)
			this.readExport(module, name, held, binding.id)
	}

	private readExport(
		module: SourceModule,
		name: string,
		held: Held,
		at: Node
	): void {
		const key = `${module.id}\0${name}\0${heldKeyOf(held)}`
		if (this.exports.has(key)) return
		this.exports.add(key)
		const { program } = this.readers
		if (!this.readers.runtimeOf(module))
			return this.lose(at, module, `exports it as ${name} from a dependency`)
		if (program.entries.has(module.id) || program.exposed.has(module.id)) {
			this.unseen.push(
				`${module.path} exports ${name}, which code outside the bundle may read`
			)
			return
		}
		if (!program.whole) {
			if (
				!held.path.length &&
				held.of === "type" &&
				program.importersBake?.(module, name, this.value)
			)
				return
			return this.lose(
				at,
				module,
				`exports it as ${name}, which a build reading one module at a time can't follow`
			)
		}
		for (const edge of this.readers.importersOf(module.id)) {
			switch (edge.kind) {
				case "named":
					if (edge.name === name)
						this.readBinding(edge.binding, edge.module, held)
					break
				case "namespace":
					for (const reference of edge.binding.references) {
						const [operand, parent] = operatorOf(reference.id)
						if (
							parent?.type === "MemberExpression" &&
							parent.object === operand
						) {
							const read = memberNameOf(parent)
							if (read === undefined) this.push(parent, edge.module, held)
							else if (read === name) this.push(parent, edge.module, held)
						} else if (!reference.isWrite) {
							this.push(reference.id, edge.module, {
								...held,
								path: [name, ...held.path]
							})
						}
					}
					break
				case "reexport":
					if (edge.name === name)
						this.readExport(edge.module, edge.as, held, at)
					break
				case "star":
					if (name !== "default") this.readExport(edge.module, name, held, at)
					break
				case "whole":
					this.lose(
						at,
						module,
						`exports it, and ${edge.at} loads its module whole`
					)
			}
		}
	}

	// whether it's a call to a global the build knows, which it follows here
	private builtin(
		call: Extract<Node, { type: "CallExpression" | "NewExpression" }>,
		callee: Node,
		index: number,
		module: SourceModule,
		held: Held
	): boolean {
		const name = globalNameOf(callee, module)
		if (name === undefined) return false
		const isValue = !held.path.length
		switch (name) {
			case "JSON.stringify":
				if (index === 0) {
					if (held.of === "standard")
						this.record("~standard.jsonSchema", call, module)
					else this.record("toJSON", call, module)
				}
				return true
			case "String":
				this.convert(held, call, module)
				return true
			case "String.raw":
				if (index === 0) {
					if (call.arguments[0]?.type === "SpreadElement")
						this.convert(held, call, module)
					if (held.path[0] === "raw" || held.path[0] === anyKey)
						this.convert({ ...held, path: held.path.slice(1) }, call, module)
				} else this.convert(held, call, module)
				return true
			case "Reflect.get": {
				if (index !== 0) return true
				const [, key] = call.arguments
				const constant = key && constantOf(key, module)
				if (!held.path.length) {
					const read = this.readMember(constant, held, call, module)
					if (read) this.push(call, module, read)
				} else if (
					constant === undefined ||
					held.path[0] === anyKey ||
					held.path[0] === constant
				)
					this.push(call, module, { ...held, path: held.path.slice(1) })
				return true
			}
			case "Object.getOwnPropertyDescriptor":
			case "Object.getOwnPropertyDescriptors":
			case "Reflect.getOwnPropertyDescriptor":
				if (index === 0) this.lose(call, module, "reads its descriptors")
				return true
			case "Object.defineProperty":
			case "Reflect.defineProperty": {
				if (index !== 2) return true
				const [target, key] = call.arguments
				const [first, ...rest] = held.path
				if (first !== "value" && first !== anyKey) return true
				const owner = globalNameOf(target, module)
				if (isCommonJsExports(owner))
					this.lose(call, module, "exports it from CommonJS")
				else if (owner && globalObjects.has(owner)) {
					this.lose(
						call,
						module,
						"stores it on the global object, which code outside the bundle may read"
					)
				} else {
					this.followField(constantOf(key, module), call, module, {
						...held,
						path: rest
					})
				}
				return true
			}
			// descriptors or entries, which store it at a key the build doesn't follow
			case "Object.create":
				// the prototype's members are read off what inherits them
				if (index === 0) {
					if (isValue) this.lose(call, module, "inherits its members")
					else this.push(call, module, held)
					return true
				}
				this.lose(call, module, "stores it at a key the build can't name")
				return true
			case "Object.defineProperties":
			case "Object.fromEntries":
				if (index === (name === "Object.fromEntries" ? 0 : 1))
					this.lose(call, module, "stores it at a key the build can't name")
				return true
			case "Object.freeze":
			case "Object.seal":
			case "Object.preventExtensions":
				if (index === 0) {
					if (isValue && !this.readers.program.whole)
						this.lose(call, module, `prevents extensions with ${name}`)
					this.push(call, module, held)
				}
				return true
			case "Promise.resolve":
				if (index === 0) this.push(call, module, held)
				return true
			case "Array.from": {
				if (
					call.arguments
						.slice(0, index + 1)
						.some(arg => arg.type === "SpreadElement")
				)
					return false
				if (index === 1) {
					if (isValue && held.of === "type") {
						this.used.add("call")
						this.used.add("piped")
						this.used.add("errors")
					}
					return isValue
				}
				if (index !== 0) return false
				if (call.type !== "CallExpression") return true
				const arrayHeld: Held =
					held.path.length ?
						{ ...held, path: [anyKey, ...held.path.slice(1)] }
					:	held
				if (call.arguments.length < 2) {
					this.push(call, module, arrayHeld)
					return true
				}
				if (isValue) return true
				if (call.arguments[1].type === "SpreadElement") {
					this.lose(
						call.arguments[1],
						module,
						"passes it to a callback the build can't follow"
					)
					return true
				}
				if (isUndefinedExpression(call.arguments[1], module)) {
					this.push(call, module, arrayHeld)
					return true
				}
				// a map function is passed each element
				this.callback(
					call,
					module,
					{ ...held, path: held.path.slice(1) },
					[anyKey],
					0,
					false,
					1
				)
				return true
			}
			case "Object.values":
			case "Object.entries":
				if (isValue)
					return (this.lose(call, module, "copies its members"), true)
				this.push(call, module, {
					...held,
					path:
						name === "Object.values" ?
							[anyKey, ...held.path.slice(1)]
						:	[anyKey, "1", ...held.path.slice(1)]
				})
				return true
			case "Object.assign":
				if (isValue)
					return (this.lose(call, module, "copies its members"), true)
				if (index === 0) this.push(call, module, held)
				else {
					this.push(call, module, held)
					this.write(call.arguments[0], module, held)
				}
				return true
			case "Object.keys":
			case "Object.getOwnPropertyNames":
				if (index === 0 && isValue) this.lose(call, module, "lists its keys")
				return true
			case "Object.is":
				if (isValue && this.isComparison(call.arguments[index], held, module))
					this.lose(call, module, "compares it")
				return true
			case "Object.isFrozen":
			case "Object.isSealed":
			case "Object.isExtensible":
			case "Array.isArray":
			case "Boolean":
			case "Number.isFinite":
			case "console.log":
			case "console.warn":
			case "console.error":
				return true
		}
		return false
	}

	private calleeOf(
		call: Extract<Node, { type: "CallExpression" | "NewExpression" }>,
		module: SourceModule
	): Extract<Value, { kind: "function" }> | undefined {
		const value = this.valueOf(call.callee, module)
		if (call.type === "NewExpression")
			return value?.kind === "class" ? this.constructorOf(value) : undefined
		return value?.kind === "function" ? value : undefined
	}

	private constructorOf(
		value: Extract<Value, { kind: "class" | "instance" }>,
		depth = 0
	): Extract<Value, { kind: "function" }> | undefined {
		for (const element of value.cls.body.body) {
			if (element.type === "MethodDefinition" && element.kind === "constructor")
				return { kind: "function", fn: element.value, module: value.module }
		}
		const parent =
			value.cls.superClass && depth < 16 ?
				this.valueOf(value.cls.superClass, value.module)
			:	undefined
		return parent?.kind === "class" ?
				this.constructorOf(parent, depth + 1)
			:	undefined
	}

	private methodOf(
		value: Extract<Value, { kind: "class" | "instance" }>,
		name: string,
		depth = 0
	): Extract<Value, { kind: "function" }> | undefined {
		const isStatic = value.kind === "class"
		for (const element of value.cls.body.body) {
			if (
				(element.type !== "MethodDefinition" &&
					element.type !== "PropertyDefinition") ||
				element.static !== isStatic ||
				propertyKeyOf(element) !== name
			)
				continue
			if (element.type === "MethodDefinition") {
				return element.kind === "method" ?
						{ kind: "function", fn: element.value, module: value.module }
					:	undefined
			}
			const fn = element.value && unwrapExpression(element.value)
			return fn && isFunctionNode(fn) ?
					{ kind: "function", fn, module: value.module }
				:	undefined
		}
		const parent =
			value.cls.superClass && depth < 16 ?
				this.valueOf(value.cls.superClass, value.module)
			:	undefined
		return parent?.kind === "class" ?
				this.methodOf({ ...parent, kind: value.kind }, name, depth + 1)
			:	undefined
	}

	// what an expression evaluates to, where the build can tell
	private valueOf(
		node: Node,
		module: SourceModule,
		depth = 0
	): Value | undefined {
		if (depth > 32) return
		node = unwrapExpression(node)
		switch (node.type) {
			case "FunctionExpression":
			case "ArrowFunctionExpression":
			case "FunctionDeclaration":
				return { kind: "function", fn: node, module }
			case "ClassExpression":
			case "ClassDeclaration":
				return { kind: "class", cls: node, module }
			case "ObjectExpression":
				return { kind: "object", literal: node, module }
			case "NewExpression": {
				const cls = this.valueOf(node.callee, module, depth + 1)
				return cls?.kind === "class" ? { ...cls, kind: "instance" } : undefined
			}
			case "ThisExpression": {
				const cls = enclosingClassOf(node)
				return cls && { kind: "instance", cls, module }
			}
			case "Identifier": {
				const binding = module.scopes.byId.get(node)?.binding
				return binding && this.bindingValueOf(binding, module, depth)
			}
			case "MemberExpression": {
				const name = memberNameOf(node)
				if (typeof name !== "string") return
				const object = this.valueOf(node.object, module, depth + 1)
				if (!object) return
				if (object.kind === "namespace")
					return this.exportValueOf(object.module, name, depth + 1)
				if (object.kind === "object") {
					const property = propertyOf(object.literal, name)
					return property && this.valueOf(property, object.module, depth + 1)
				}
				if (object.kind === "function") return
				return this.methodOf(object, name)
			}
			case "CallExpression": {
				// a builder's method returning `this`, like Elysia's .use()
				const callee = this.valueOf(node.callee, module, depth + 1)
				if (callee?.kind !== "function") return
				const returned = returnsOf(callee.fn)
				if (!returned.length) return
				const values = returned.map(r =>
					this.valueOf(r, callee.module, depth + 1)
				)
				const [first] = values
				return (
						first &&
							first.kind === "instance" &&
							values.every(v => v?.kind === "instance" && v.cls === first.cls)
					) ?
						first
					:	undefined
			}
		}
	}

	private bindingValueOf(
		binding: Binding,
		module: SourceModule,
		depth: number
	): Value | undefined {
		const { declaration } = binding
		switch (binding.kind) {
			case "function":
				return isFunctionNode(declaration) ?
						{ kind: "function", fn: declaration, module }
					:	undefined
			case "class":
				return declaration.type === "ClassDeclaration" ?
						{ kind: "class", cls: declaration, module }
					:	undefined
			case "const":
			case "let":
			case "var":
				if (
					binding.writes.length > 1 ||
					declaration.type !== "VariableDeclarator" ||
					declaration.id !== binding.id ||
					!declaration.init
				)
					return
				return this.valueOf(declaration.init, module, depth + 1)
			case "import": {
				const statement = declaration.parent
				if (statement?.type !== "ImportDeclaration") return
				const target = this.readers.resolve(statement.source.value, module)
				if (!target) return
				return declaration.type === "ImportNamespaceSpecifier" ?
						{ kind: "namespace", module: target }
					:	this.exportValueOf(
							target,
							declaration.type === "ImportSpecifier" ?
								exportNameOf(declaration.imported)
							:	"default",
							depth + 1
						)
			}
		}
	}

	private exportValueOf(
		module: SourceModule,
		name: string,
		depth: number
	): Value | undefined {
		if (depth > 32) return
		const entry = module.scopes.exportsByName[name]
		if (entry) {
			switch (entry.kind) {
				case "binding":
					return this.bindingValueOf(entry.binding, module, depth)
				case "expression":
					return this.valueOf(entry.node, module, depth + 1)
				case "reexport":
				case "namespace": {
					const target = this.readers.resolve(entry.specifier, module)
					if (!target) return
					return entry.kind === "namespace" ?
							{ kind: "namespace", module: target }
						:	this.exportValueOf(target, entry.name, depth + 1)
				}
			}
		}
		if (name === "default") return
		for (const specifier of module.scopes.starExports) {
			const target = this.readers.resolve(specifier, module)
			const value = target && this.exportValueOf(target, name, depth + 1)
			if (value) return value
		}
	}
}

// the node a site spans
export const nodeAt = (module: SourceModule, span: Span): Node | undefined => {
	let result: Node | undefined
	walk(module.program, node => {
		if (result) return false
		if (node.start === span.start && node.end === span.end) result = node
		return node.start <= span.start && span.end <= node.end
	})
	return result
}

// how deep in what holds it the build follows a validator
const maxDepth = 8

// how many ways one expression may hold it, and how many reads of it the
// build follows, before it bakes every member
const maxHelds = 8
const maxFacts = 20_000

type Abstract =
	| { kind: "held"; of: Held["of"] }
	| { kind: "value"; value: unknown }
	| { kind: "object" | "function" | "symbol" }

const truthinessOf = (value: Abstract | undefined): boolean | undefined =>
	!value ? undefined
	: value.kind === "value" ? !!value.value
	: true

const typeOfAbstract = (value: Abstract | undefined): string | undefined =>
	!value ? undefined
	: value.kind === "held" ?
		value.of === "type" ?
			"function"
		:	"object"
	: value.kind === "value" ?
		value.value === null ?
			"object"
		:	typeof value.value
	:	value.kind

// whether two values a guard compares are equal, where it can tell
const equalityOf = (
	l: Abstract | undefined,
	r: Abstract | undefined,
	strict: boolean
): boolean | undefined => {
	if (!l || !r) return
	if (l.kind === "value" && r.kind === "value")
		// eslint-disable-next-line eqeqeq
		return strict ? l.value === r.value : l.value == r.value
	// an object is never a primitive
	if (l.kind === "value" || r.kind === "value") {
		const value = l.kind === "value" ? l.value : (r as { value: unknown }).value
		return value === null || typeof value !== "object" ? false : undefined
	}
	if (l.kind === "held" && r.kind === "held") return l.of === r.of
}

// a validator's own members and those it inherits, as `in` finds them
const validatorKeys = new Set([
	"assert",
	"allows",
	"~standard",
	"meta",
	"traverse",
	"from",
	"withContext",
	...introspectionMembers.filter(member => member !== "~standard.jsonSchema"),
	...Object.getOwnPropertyNames(Function.prototype),
	...Object.getOwnPropertyNames(Object.prototype)
])

const standardKeys = new Set([
	"vendor",
	"version",
	"validate",
	"jsonSchema",
	...Object.getOwnPropertyNames(Object.prototype)
])

const hasMember = (of: Held["of"], name: string): boolean =>
	(of === "type" ? validatorKeys : standardKeys).has(name)

const memberOfHeld = (of: Held["of"], name: string): Abstract | undefined => {
	if (!hasMember(of, name)) return { kind: "value", value: undefined }
	if (of === "type") {
		if (name === "~standard") return { kind: "held", of: "standard" }
		if (name === "meta") return { kind: "object" }
		return introspectionMembers.includes(name as never) ? undefined : (
				{ kind: "function" }
			)
	}
	return (
		name === "vendor" ? { kind: "value", value: "arktype" }
		: name === "version" ? { kind: "value", value: 1 }
		: name === "jsonSchema" ? undefined
		: { kind: "function" }
	)
}

// a statement ending in return or throw
const exits = (statement: Node): boolean => {
	const last =
		statement.type === "BlockStatement" ?
			statement.body[statement.body.length - 1]
		:	statement
	return last?.type === "ReturnStatement" || last?.type === "ThrowStatement"
}

const wrapped = (held: Held, wrap: readonly Key[]): Held =>
	wrap.length ? { ...held, path: [...wrap, ...held.path] } : held

// .flat()'s depth, 1 by default, or any where the build can't name it
const flatDepthOf = (
	call: Extract<Node, { type: "CallExpression" }>
): number => {
	const [arg] = call.arguments
	if (!arg) return 1
	const depth = unwrapExpression(arg)
	return depth.type === "Literal" && typeof depth.value === "number" ?
			depth.value
		:	Infinity
}

// a flatMap() callback returning an array holds it one level shallower than
// its wrap, as the same call's entry without one does
const entryHeldOf = (held: Held, entry: Entry): Held =>
	entry.flattens && held.path[0] === anyKey ?
		{ ...wrapped(held, entry.wrap), unflattened: true }
	:	wrapped(held, entry.wrap)

// what each array method returns of its receiver: itself, an element or what its callback maps
const arrayMethods: Record<
	string,
	"holder" | "element" | "mapped" | "none" | "flat" | "convert" | "unfollowed"
> = Object.assign(Object.create(null), {
	filter: "holder",
	slice: "holder",
	concat: "holder",
	reverse: "holder",
	sort: "holder",
	toSorted: "holder",
	toReversed: "holder",
	find: "element",
	findLast: "element",
	at: "element",
	pop: "element",
	shift: "element",
	map: "mapped",
	flatMap: "mapped",
	forEach: "none",
	some: "none",
	every: "none",
	findIndex: "none",
	findLastIndex: "none",
	includes: "none",
	indexOf: "none",
	reduce: "unfollowed",
	reduceRight: "unfollowed",
	flat: "flat",
	join: "convert"
})

// e.g. `JSON.stringify`, where no binding shadows the global
const globalObjects = new Set(["globalThis", "window", "self", "global"])

// e.g. `exports.T = T` or `module.exports = { T }`, which a module importing
// it reads as its exports, by names no member read shows
const isCommonJsExports = (owner: string | undefined, name?: unknown) =>
	owner === "exports" ||
	owner === "module.exports" ||
	(owner === "module" && name === "exports")

// e.g. `T.toJsonSchema()`, rather than called with options or read to call later
const isCalledBare = (read: Node): boolean => {
	const [operand, call] = operatorOf(read)
	return (
		call?.type === "CallExpression" &&
		call.callee === operand &&
		!call.arguments.length
	)
}

// what a compiler declares in each module it emits as CommonJS to copy one
// module's exports to another's. Each reads a module's exports by key, which
// the build follows by what each module imports, never an object a program
// stores a validator in, so no read in one is a read of such a key

// tsc's, each as `var __createBinding = (this && this.__createBinding) || ...`
const tscModuleHelpers: ReadonlySet<string> = new Set([
	"__createBinding",
	"__setModuleDefault",
	"__importStar",
	"__exportStar",
	"__importDefault"
])

// SWC's and Babel's, each a function of the name its compiler gives it
const moduleHelperFunctions: ReadonlySet<string> = new Set([
	"_export",
	"_export_star",
	"_interop_require_default",
	"_interop_require_wildcard",
	"_interopRequireDefault",
	"_interopRequireWildcard",
	"_getRequireWildcardCache"
])

const isModuleHelper = (node: Node, module: SourceModule): boolean => {
	if (node.type === "FunctionDeclaration") {
		return (
			module.scopes.isCommonJs &&
			node.parent?.type === "Program" &&
			!!node.id &&
			moduleHelperFunctions.has(node.id.name)
		)
	}
	if (
		node.type !== "VariableDeclarator" ||
		node.id.type !== "Identifier" ||
		!tscModuleHelpers.has(node.id.name) ||
		node.parent?.parent?.type !== "Program" ||
		!node.init
	)
		return false
	const init = unwrapExpression(node.init)
	if (init.type !== "LogicalExpression" || init.operator !== "||") return false
	const inherited = unwrapExpression(init.left)
	if (inherited.type !== "LogicalExpression" || inherited.operator !== "&&")
		return false
	const read = unwrapExpression(inherited.right)
	return (
		unwrapExpression(inherited.left).type === "ThisExpression" &&
		read.type === "MemberExpression" &&
		read.object.type === "ThisExpression" &&
		memberNameOf(read) === node.id.name
	)
}

// globals reading an object at keys a call may not name
const keyedBuiltins: ReadonlySet<string | undefined> = new Set([
	"Reflect.get",
	"Object.values",
	"Object.entries",
	"Object.assign",
	"Object.getOwnPropertyDescriptor",
	"Object.getOwnPropertyDescriptors",
	"Reflect.getOwnPropertyDescriptor",
	"JSON.stringify"
])

// a key a const holds, like `const io = "input"`
const constantOf = (node: Node, module: SourceModule): string | undefined => {
	node = unwrapExpression(node)
	if (node.type === "Literal") {
		return typeof node.value === "string" || typeof node.value === "number" ?
				String(node.value)
			:	undefined
	}
	if (node.type === "TemplateLiteral" && !node.expressions.length)
		return node.quasis[0].value.cooked ?? undefined
	if (node.type !== "Identifier") return
	const binding = module.scopes.byId.get(node)?.binding
	const declaration = binding?.declaration
	return (
			binding?.kind === "const" &&
				declaration?.type === "VariableDeclarator" &&
				declaration.id === binding.id &&
				declaration.init
		) ?
			constantOf(declaration.init, module)
		:	undefined
}

const propertyOf = (literal: Node, name: string): Node | undefined => {
	if (literal.type !== "ObjectExpression") return
	for (const property of literal.properties) {
		if (
			property.type === "Property" &&
			property.kind === "init" &&
			propertyKeyOf(property) === name
		)
			return property.value
	}
}

// e.g. `x` in `const { v: x } = o` or `[x] = a`, but not `{ v: o.v }`
const isPatternTarget = ({ parent }: Node): boolean =>
	parent?.type === "ArrayPattern" ||
	parent?.type === "ObjectPattern" ||
	(parent?.type === "Property" && parent.parent?.type === "ObjectPattern")

const enclosingClassOf = (node: Node): Class | undefined => {
	for (let at = node.parent; at; at = at.parent) {
		if (at.type === "FunctionExpression" || at.type === "FunctionDeclaration") {
			const owner = at.parent
			if (owner?.type !== "MethodDefinition") return
			const cls = owner.parent?.parent
			return (
					cls?.type === "ClassDeclaration" || cls?.type === "ClassExpression"
				) ?
					cls
				:	undefined
		}
		if (at.type === "PropertyDefinition") {
			const cls = at.parent?.parent
			return (
					cls?.type === "ClassDeclaration" || cls?.type === "ClassExpression"
				) ?
					cls
				:	undefined
		}
	}
}

// each value a function returns, its body's if an arrow's
const returnsOf = (fn: FunctionNode): Node[] => {
	if (!fn.body) return []
	if (fn.body.type !== "BlockStatement") return [fn.body]
	const result: Node[] = []
	walk(fn.body, node => {
		if (
			isFunctionNode(node) ||
			node.type === "ClassDeclaration" ||
			node.type === "ClassExpression"
		)
			return false
		if (node.type === "ReturnStatement" && node.argument)
			result.push(node.argument)
		return true
	})
	return result
}

// the members holding values of a validator's own, which equal Types share
// in arktype, as `toString` and its prototype's other methods are anyway
const ownedMembers: Record<string, true> = Object.setPrototypeOf(
	{
		assert: true,
		allows: true,
		meta: true,
		json: true,
		toJSON: true,
		toJsonSchema: true
	},
	null
)

// called or read from where it's read, so held nowhere to compare
const isUsedInPlace = (read: Node): boolean => {
	const [operand, parent] = operatorOf(read)
	return (
		(parent?.type === "CallExpression" && parent.callee === operand) ||
		(parent?.type === "MemberExpression" &&
			parent.object === operand &&
			!isWriteTarget(parent))
	)
}

// whether code reading a value can tell it apart from an equal one, as
// equal Types are one value in arktype, which a build reading a module at a
// time keeps only where each bakes every member: `===` or Object.is with
// what may be one, or a switch over them
const comparesIdentity = (read: Node, module: SourceModule): boolean => {
	const [operand, parent] = operatorOf(read)
	if (!parent) return false
	switch (parent.type) {
		case "BinaryExpression":
			return (
				/^[!=]==?$/.test(parent.operator) &&
				!isPrimitiveLiteral(
					unwrapExpression(parent.left) === operand ?
						parent.right
					:	parent.left,
					module
				)
			)
		case "CallExpression": {
			if (globalNameOf(parent.callee, module) !== "Object.is") return false
			const other = parent.arguments.find(arg => arg !== operand)
			return !other || !isPrimitiveLiteral(other, module)
		}
		case "SwitchStatement":
			return (
				parent.discriminant === operand &&
				parent.cases.some(
					({ test }) => test && !isPrimitiveLiteral(test, module)
				)
			)
		case "SwitchCase": {
			const { discriminant } = parent.parent as Extract<
				Node,
				{ type: "SwitchStatement" }
			>
			return (
				parent.test === operand && !isPrimitiveLiteral(discriminant, module)
			)
		}
	}
	return false
}

const isUndefinedExpression = (node: Node, module: SourceModule): boolean => {
	const expression = unwrapExpression(node) as Node
	return (
		(expression.type === "UnaryExpression" && expression.operator === "void") ||
		(expression.type === "Identifier" &&
			expression.name === "undefined" &&
			!module.scopes.byId.get(expression)?.binding)
	)
}

// e.g. `null` or `"a"`, which no Type is, so comparing one to it tells nothing of identity
const isPrimitiveLiteral = (node: Node, module: SourceModule): boolean => {
	const expression = unwrapExpression(node) as Node
	return (
		expression.type === "Literal" ||
		expression.type === "TemplateLiteral" ||
		isUndefinedExpression(expression, module)
	)
}

// e.g. the `[Symbol.iterator]` of `x[Symbol.iterator]()`
const isSymbolRead = (property: Node): boolean =>
	property.type === "MemberExpression" &&
	property.object.type === "Identifier" &&
	property.object.name === "Symbol"
