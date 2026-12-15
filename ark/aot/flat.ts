import { hashOf } from "arktype/util"
import { cellPrefix, heldSpecifier } from "arktype/internal/standalone.ts"
import MagicString, { type SourceMap } from "magic-string"
import type { Node, Program, Span, VariableDeclarator } from "oxc-parser"
import { memberNameOf } from "./graph.ts"
import {
	prefixOf,
	pureAnnotationOf,
	renamedOf,
	statementOf,
	virtualSource
} from "./link.ts"
import { parseCode, SourceModule } from "./module.ts"
import { typeDeclarationsNamed, writeImportsAhead } from "./output.ts"
import {
	exportNameOf,
	isWriteTarget,
	loadedSourceOf,
	ModuleScopes,
	unwrapExpression,
	walk,
	type Binding,
	type Reference
} from "./scope.ts"
import { minifiedLengthOf } from "./smaller.ts"

export interface FlatBundle {
	sites: Record<string, FlatSite>
	modules: Record<string, string>
	// what a module reading one of these would read a copy of
	replaced: string[]
	// a site as another plugin rewrote it, read from the function as its scan
	// was, unless it would read a copy, given the modules it writes
	rewrite: (
		id: string,
		code: string,
		modules: Record<string, string>
	) => RewrittenSite | undefined
}

export interface FlatSite {
	code: string
	map: SourceMap | undefined
}

export interface RewrittenSite extends FlatSite {
	// the modules it writes anew, as they read the function
	modules: Record<string, string>
}

// a bundle's modules other than its sites and generated modules, as the bundler resolves them
export interface FlatProgram {
	modules: Iterable<SourceModule>
	// modules code outside the bundle may read any export of
	entries: Iterable<string>
	resolve: (specifier: string, importer: string) => string | undefined
}

// declares a one-chunk bundle's units in one function: V8 inlines a call
// through its constant, not through a module variable a bundler writes as a var
export const flattenBundle = (
	sites: Record<string, string>,
	modules: Record<string, string>,
	program: FlatProgram,
	whereSmaller = true
): FlatBundle | undefined => {
	const parsed = new Map<string, SourceModule>()
	for (const specifier in modules) {
		parsed.set(
			specifier,
			new SourceModule(`${specifier}.js`, modules[specifier], specifier)
		)
	}
	for (const id in sites) parsed.set(id, new SourceModule(id, sites[id], id))
	if ([...parsed.values()].some(module => module.parseErrors.length)) return
	// a site as written, the rest as the scan read them
	const bundled = new Map(parsed)
	for (const module of program.modules)
		if (!bundled.has(module.id)) bundled.set(module.id, module)
	const keptIn = (
		modules: ReadonlyMap<string, SourceModule>,
		skipped?: ReadonlyMap<SourceModule, Creation[]>
	) => keptCodeOf(modules, program, skipped)
	const kept = keptIn(bundled)
	const units = unitsOf(modules, parsed, kept)
	if (!units) return
	const creationsBySite = creationsIn(sites, parsed, units, kept)
	const creations = [...creationsBySite.values()].flat()
	const flat = writeFlat(units, creations)
	if (!flat) return
	const specifier = `~arktype/${hashOf(flat.code)}`
	const flattened = new Set(units.map(unit => unit.specifier))
	// a flattened unit is read from the function's module
	const read = new Set(creations.map(creation => creation.name))
	const created = new Map(
		[...creationsBySite].map(([id, creations]) => [parsed.get(id)!, creations])
	)
	const readKept = creations.length ? keptIn(bundled, created) : kept
	const repointed = new Map<string, Repointed[]>()
	for (const [key, module] of parsed) {
		if (flattened.has(key)) continue
		const edits = repointedIn(
			module,
			flattened,
			flat.exported,
			specifier,
			read,
			binding => readKept.reads(binding)
		)
		if (!edits) return
		if (edits.length) repointed.set(key, edits)
	}
	if (!read.size) return
	// as a minifier writes them, flat only where it's smaller
	const unflattened = [
		...units.flatMap(unit =>
			unit.declarations.map(d => unit.module.source.slice(d.start, d.end))
		),
		...new Set(creations.map(creation => creation.creator)),
		...creations.flatMap(creation =>
			creation.args.filter(arg => arg.startsWith("("))
		)
	]
	if (
		whereSmaller &&
		minifiedLengthOf(flat.write([...read])) >=
			minifiedLengthOf(unflattened.join("\n"))
	)
		return
	const codes: Record<string, string> = { ...modules }
	for (const key of flattened) delete codes[key]
	codes[specifier] = flat.writeModule([...read])
	const edit = (
		module: SourceModule,
		edits: Repointed[],
		rename: (specifier: string) => string
	): MagicString | undefined => {
		let s: MagicString | undefined
		for (const { start, end, imports } of edits) {
			s ??= new MagicString(module.source)
			s.overwrite(start, end, writeImports(imports, rename))
		}
		for (const match of module.source.matchAll(virtualSource)) {
			const target = rename(match[1])
			if (
				target === match[1] ||
				edits.some(
					({ start, end }) => start <= match.index && match.index < end
				)
			)
				continue
			s ??= new MagicString(module.source)
			s.overwrite(
				match.index,
				match.index + match[0].length,
				JSON.stringify(target)
			)
		}
		return s
	}
	for (const [key, edits] of repointed) {
		if (key in codes)
			codes[key] = edit(parsed.get(key)!, edits, unrenamed)!.toString()
	}
	const renamed = renamedOf(codes, modules)
	if (!renamed) return
	const rename = (specifier: string) => renamed[specifier] ?? specifier
	const bundle: FlatBundle = {
		sites: {},
		modules: { ...modules },
		replaced: [
			...flattened,
			...Object.keys(renamed).filter(key => key in modules)
		],
		rewrite: (id, code, written) => {
			if (!bundled.has(id)) return
			const site = new SourceModule(id, code, id)
			const added = new Map<string, SourceModule>()
			for (const key in written) {
				if (!parsed.has(key))
					added.set(key, new SourceModule(`${key}.js`, written[key], key))
			}
			if ([site, ...added.values()].some(module => module.parseErrors.length))
				return
			const rewrittenParsed = new Map([...parsed, ...added]).set(id, site)
			const rewritten = new Map([...bundled, ...added]).set(id, site)
			const keptAsRewritten = keptIn(rewritten)
			const scanned = creationsBySite.get(id) ?? []
			// a creation is the function's only where the scan found it here
			const creations = (
				creationsIn(
					{ [id]: code },
					rewrittenParsed,
					units,
					keptAsRewritten
				).get(id) ?? []
			).filter(creation =>
				scanned.some(c => createsSame(c, creation, flat.unwrapped))
			)
			const readAsRewritten = keptIn(
				rewritten,
				new Map(created).set(site, creations)
			)
			// kept code reads a unit's own module only where the scan's did, or
			// where what it writes reads it from the function
			for (const [key, module] of rewrittenParsed) {
				const isWritten = module === site || added.has(key)
				for (const statement of module.program.body) {
					if (
						statement.type !== "ImportDeclaration" ||
						!flattened.has(statement.source.value)
					)
						continue
					for (const imported of statement.specifiers) {
						const binding = module.scopes.root.bindings[imported.local.name]
						if (
							readAsRewritten.reads(binding) &&
							(isWritten ?
								imported.type !== "ImportSpecifier" ||
								!flat.exported.has(
									`${statement.source.value}\0${exportNameOf(imported.imported)}`
								)
							:	!readKept.reads(binding))
						)
							return
					}
				}
			}
			const reads = new Set<string>()
			const codes: Record<string, string> = {}
			for (const [key, module] of added) {
				const edits = repointedIn(
					module,
					flattened,
					flat.exported,
					specifier,
					reads,
					binding => readAsRewritten.reads(binding)
				)
				if (!edits) return
				codes[key] = edit(module, edits, rename)?.toString() ?? module.source
			}
			// read where it's left, as the function makes each creation in its place
			const edits = repointedIn(
				site,
				flattened,
				flat.exported,
				specifier,
				reads,
				binding =>
					!binding.references.every(({ id }) =>
						creations.some(c => c.start <= id.start && id.start < c.end)
					),
				true
			)
			// the function's module exports only what its scan read
			if (!edits || [...reads].some(name => !read.has(name))) return
			// a module it writes anew is named for what it reads
			const renamedAdded = renamedOf(codes, written)
			if (!renamedAdded) return
			const renameAdded = (specifier: string) =>
				renamedAdded[specifier] ?? rename(specifier)
			const modules: Record<string, string> = {}
			for (const key in codes) {
				modules[renameAdded(key)] = codes[key].replace(
					virtualSource,
					(_, imported: string) => JSON.stringify(renameAdded(imported))
				)
			}
			return {
				...flatSiteOf(
					site,
					edit(site, edits, renameAdded),
					creations,
					keptAsRewritten,
					rename(specifier),
					flat.unwrapped
				),
				modules
			}
		}
	}
	for (const key in codes) {
		bundle.modules[rename(key)] = codes[key].replace(
			virtualSource,
			(_, imported: string) => JSON.stringify(rename(imported))
		)
	}
	for (const id in sites) {
		bundle.sites[id] = flatSiteOf(
			parsed.get(id)!,
			edit(parsed.get(id)!, repointed.get(id) ?? [], rename),
			creationsBySite.get(id) ?? [],
			kept,
			rename(specifier),
			flat.unwrapped
		)
	}
	return bundle
}

// whether code the bundler keeps reads a module the function replaced, as a
// module another plugin rewrote may where it reads a validator its scan didn't
export const readsReplaced = (
	modules: ReadonlyMap<string, SourceModule>,
	program: Pick<FlatProgram, "entries" | "resolve">,
	replaced: readonly string[]
): boolean => {
	const kept = keptCodeOf(modules, program)
	return replaced.some(specifier => {
		const module = modules.get(specifier)
		return !!module && kept.readsFrom(module)
	})
}

const keptCodeOf = (
	modules: ReadonlyMap<string, SourceModule>,
	program: Pick<FlatProgram, "entries" | "resolve">,
	skipped?: ReadonlyMap<SourceModule, readonly Creation[]>
): KeptCode => {
	const kept = new KeptCode(modules, program.resolve, skipped)
	for (const module of modules.values()) kept.keepRead(module)
	for (const id of program.entries) {
		const entry = modules.get(id)
		if (entry) kept.keepExports(entry)
	}
	return kept
}

// a site importing what it creates from the flat module, without the
// annotations on what it kept
const flatSiteOf = (
	site: SourceModule,
	s: MagicString | undefined,
	created: Creation[],
	kept: KeptCode,
	specifier: string,
	unwrapped: Set<string>
): FlatSite => {
	const source = JSON.stringify(specifier)
	for (const [start, end] of keptAnnotationsIn(site, kept)) {
		if (
			created.some(creation => creation.start <= start && end <= creation.end)
		)
			continue
		s ??= new MagicString(site.source)
		s.remove(start, end)
	}
	const prefix = prefixOf(site.source, site.id)
	for (const { start, end, name, declared } of created) {
		s ??= new MagicString(site.source)
		// an import, which a bundler doesn't write as a variable holding another
		if (declared) {
			s.overwrite(
				declared.start,
				declared.end,
				`import { ${name} as ${declared.name} } from ${source}\n${declared.exported ? `export { ${declared.name} }\n` : ""}`
			)
			// a read of its one member reads the validator it is
			if (unwrapped.has(name)) {
				for (const [start, end] of declared.memberReads!.spans)
					s.remove(start, end)
			}
			for (const { start, end } of typeDeclarationsNamed(
				site.program,
				declared.name
			))
				s.remove(start, end)
		} else {
			const local = `${prefix}_${name}`
			s.overwrite(start, end, local)
			writeImportsAhead(
				s,
				site.program,
				`\nimport { ${name} as ${local} } from ${source}`
			)
		}
	}
	return s ?
			{ code: s.toString(), map: s.generateMap({ hires: "boundary" }) }
		:	{ code: site.source, map: undefined }
}

const unrenamed = (specifier: string) => specifier

// a validator a site creates from units the function declares, which the
// function creates in its place
interface Creation {
	// the call's span, with its annotation
	start: number
	end: number
	name: string
	creator: string
	// the name the function declares the creator as, if others call it
	shared: string | undefined
	// each unit's name or function's text
	args: string[]
	// the declaration it's all of, which an import of it can replace
	declared:
		| {
				start: number
				end: number
				name: string
				exported: boolean
				// the member each read reads, where all read the same one
				memberReads: MemberReads | undefined
		  }
		| undefined
}

const creationsIn = (
	sites: Record<string, string>,
	parsed: Map<string, SourceModule>,
	units: UnitModule[],
	kept: KeptCode
): Map<string, Creation[]> => {
	const result = new Map<string, Creation[]>()
	const declaredIn = new Map(units.map(unit => [unit.specifier, unit]))
	const originOf = (
		binding: Binding | undefined
	): [specifier: string, name: string] | undefined => {
		if (binding?.kind !== "import") return
		const specifier = binding.declaration
		if (
			specifier.type !== "ImportSpecifier" ||
			specifier.parent?.type !== "ImportDeclaration"
		)
			return
		const source = specifier.parent.source.value
		const target = parsed.get(source)
		const entry = target?.scopes.exportsByName[exportNameOf(specifier.imported)]
		if (entry?.kind !== "binding") return
		return entry.binding.kind === "import" ?
				originOf(entry.binding)
			:	[source, entry.binding.name]
	}
	const callsOf = new Map<string, number>()
	for (const module of parsed.values()) {
		for (const binding of Object.values(module.scopes.root.bindings)) {
			const origin = originOf(binding)
			if (!origin) continue
			const key = origin.join("\0")
			const calls = binding.references.filter(
				reference =>
					reference.id.parent?.type !== "ExportSpecifier" &&
					kept.statements.has(statementOf(reference.id))
			).length
			callsOf.set(key, (callsOf.get(key) ?? 0) + calls)
		}
	}
	const names = new Set<string>()
	for (const id in sites) {
		const module = parsed.get(id)!
		const creations: Creation[] = []
		for (const { statement, declaration, call } of keptCallsIn(module, kept)) {
			if (
				call.callee.type !== "Identifier" ||
				!call.arguments.length ||
				!call.arguments.every(arg => arg.type === "Identifier")
			)
				continue
			// a creation the precompiler marks pure runs the same anywhere
			const annotation = pureAnnotationOf(module.source, call)
			if (!annotation) continue
			const bindingOf = (id: Node) =>
				module.scopes.root.bindings[(id as { name: string }).name]
			const creator = originOf(bindingOf(call.callee))
			const args = call.arguments.map(arg => originOf(bindingOf(arg)))
			const fn = creator && creatorFnOf(parsed.get(creator[0])!)
			// a unit by its name, a function nothing else reads by its text
			const written = args.map(arg => {
				if (!arg) return
				if (
					declaredIn
						.get(arg[0])
						?.declarations.some(d => declaredNameOf(d) === arg[1])
				)
					return arg[1]
				const passed =
					callsOf.get(arg.join("\0")) === 1 && creatorFnOf(parsed.get(arg[0])!)
				// parenthesized, so it compiles as it loads
				return passed && `(${passed})`
			})
			if (!fn || written.some(arg => !arg)) continue
			const isShared = callsOf.get(creator.join("\0")) !== 1
			// named for what it's created of where its creator creates others
			const name = `${(isShared ? args[0]! : creator)[1]}Validator`
			if (names.has(name)) continue
			names.add(name)
			const [declarator] = declaration.declarations
			creations.push({
				start: call.start - annotation.length,
				end: call.end,
				name,
				creator: fn,
				shared: isShared ? creator[1] : undefined,
				args: written as string[],
				declared:
					(
						declaration.kind === "const" &&
						declaration.declarations.length === 1 &&
						declarator.id.type === "Identifier" &&
						unwrapExpression(declarator.init!) === call
					) ?
						{
							start: statement.start,
							end: statement.end,
							name: declarator.id.name,
							exported: statement !== declaration,
							memberReads:
								statement === declaration ?
									memberReadsOf(module.scopes.root.bindings[declarator.id.name])
								:	undefined
						}
					:	undefined
			})
		}
		if (creations.length) result.set(id, creations)
	}
	return result
}

const isHeldCall = (call: Call, module: SourceModule): boolean => {
	const binding =
		call.callee.type === "Identifier" ?
			module.scopes.root.bindings[call.callee.name]
		:	undefined
	const statement = binding?.kind === "import" && binding.declaration.parent
	return (
		!!statement &&
		statement.type === "ImportDeclaration" &&
		statement.source.value === heldSpecifier
	)
}

const keptCallsIn = (module: SourceModule, kept: KeptCode) => {
	const result: {
		statement: Node
		declaration: Extract<Node, { type: "VariableDeclaration" }>
		call: Call
	}[] = []
	for (const statement of module.program.body) {
		const declaration =
			statement.type === "ExportNamedDeclaration" ?
				statement.declaration
			:	statement
		if (
			declaration?.type !== "VariableDeclaration" ||
			!kept.statements.has(statement)
		)
			continue
		for (const { init } of declaration.declarations) {
			const call = init && unwrapExpression(init)
			if (call?.type !== "CallExpression") continue
			// a validator held with what sets the cells it reads
			const held = call.arguments[0]
			result.push({
				statement,
				declaration,
				call:
					isHeldCall(call, module) && held?.type === "CallExpression" ?
						held
					:	call
			})
		}
	}
	return result
}

// if it reads only units and runtime members that don't change after load, as configuration may
const creatorFnOf = (module: SourceModule): string | undefined => {
	if (!isUnitModule(module)) return
	const declarations = module.program.body.filter(
		statement => statement.type === "VariableDeclaration"
	)
	if (
		declarations.length !== 1 ||
		declarations[0].type !== "VariableDeclaration"
	)
		return
	const init = declarations[0].declarations[0].init!
	if (
		init.type !== "ArrowFunctionExpression" ||
		init.body.type !== "BlockStatement" ||
		importsOf(module).some(source => source !== runtimeSource)
	)
		return
	const text = module.source.slice(init.start, init.end)
	return /\bruntime\.(?:runtimeConfig|holdHoles)\b/.test(text) ? undefined : (
			text
		)
}

interface MemberReads {
	name: string
	spans: [start: number, end: number][]
}

// the member every read of a binding reads, as `.assert` or `.allows`
const memberReadsOf = (binding: Binding): MemberReads | undefined => {
	let name: string | undefined
	const spans: [number, number][] = []
	for (const { id } of binding.references) {
		const member = id.parent
		const read =
			member?.type === "MemberExpression" && member.object === id ?
				memberNameOf(member)
			:	undefined
		if (
			typeof read !== "string" ||
			(name !== undefined && read !== name) ||
			isWriteTarget(member!)
		)
			return
		name = read
		spans.push([id.end, member!.end])
	}
	return name === undefined ? undefined : { name, spans }
}

// oxc's minifier keeps the annotations of creations kept code reads
const keptAnnotationsIn = (
	module: SourceModule,
	kept: KeptCode
): [start: number, end: number][] =>
	keptCallsIn(module, kept).flatMap(({ call }) => {
		const annotation = pureAnnotationOf(module.source, call)
		return annotation ? [[call.start - annotation.length, call.start]] : []
	})

// whether a rewritten site's creation is one its scan found, which the function makes
const createsSame = (
	scanned: Creation,
	rewritten: Creation,
	unwrapped: ReadonlySet<string>
): boolean =>
	scanned.name === rewritten.name &&
	scanned.creator === rewritten.creator &&
	scanned.shared === rewritten.shared &&
	scanned.args.length === rewritten.args.length &&
	scanned.args.every((arg, i) => arg === rewritten.args[i]) &&
	(!unwrapped.has(scanned.name) ||
		rewritten.declared?.memberReads?.name ===
			scanned.declared!.memberReads!.name)

// an import of units, each name read from the function's module if it's there
interface Repointed {
	start: number
	end: number
	imports: [specifier: string, names: string[]][]
}

const repointedIn = (
	module: SourceModule,
	flattened: ReadonlySet<string>,
	exported: ReadonlySet<string>,
	specifier: string,
	read: Set<string>,
	isRead: (binding: Binding) => boolean,
	// whether it drops an import of the precompiler's that nothing reads, as
	// a rewritten site's are read only where the function creates in its place
	drops = false
): Repointed[] | undefined => {
	const result: Repointed[] = []
	for (const statement of module.program.body) {
		if (statement.type !== "ImportDeclaration") continue
		const source = statement.source.value
		const flat: string[] = []
		const kept: string[] = []
		let dropped = false
		for (const imported of statement.specifiers) {
			if (imported.type !== "ImportSpecifier") {
				// a unit read whole would be a copy of the function's
				if (flattened.has(source)) return
				continue
			}
			const name = exportNameOf(imported.imported)
			const local = imported.local.name
			const named = name === local ? name : `${name} as ${local}`
			const isReadHere = isRead(module.scopes.root.bindings[local])
			// an import nothing kept reads links to the unit's own module
			if (isReadHere && exported.has(`${source}\0${name}`)) {
				read.add(name)
				flat.push(named)
			} else if (drops && !isReadHere && source.startsWith("~arktype/"))
				dropped = true
			else kept.push(named)
		}
		if (!flat.length && !dropped) continue
		result.push({
			start: statement.start,
			end: statement.end,
			imports: [
				...(flat.length ? [[specifier, flat] as [string, string[]]] : []),
				...(kept.length ? [[source, kept] as [string, string[]]] : [])
			]
		})
	}
	return result
}

const writeImports = (
	imports: Repointed["imports"],
	rename: (specifier: string) => string
) =>
	imports
		.map(
			([specifier, names]) =>
				`import { ${names.join(", ")} } from ${JSON.stringify(rename(specifier))}`
		)
		.join("\n")

interface UnitModule {
	specifier: string
	module: SourceModule
	declarations: Node[]
}

// the code a bundler keeps, as it drops a pure declaration no kept code reads
class KeptCode {
	statements = new Set<Node>()
	private imports = new Set<Binding>()
	private exports = new Set<string>()
	private modules: ReadonlyMap<string, SourceModule>
	private resolve: FlatProgram["resolve"]
	private referencesIn = new Map<SourceModule, Map<Node, Reference[]>>()
	// spans whose references keep nothing, as the function makes them
	private skipped: ReadonlyMap<SourceModule, readonly Creation[]>

	constructor(
		modules: ReadonlyMap<string, SourceModule>,
		resolve: FlatProgram["resolve"],
		skipped: ReadonlyMap<SourceModule, readonly Creation[]> = new Map()
	) {
		this.modules = modules
		this.resolve = resolve
		this.skipped = skipped
	}

	keepRead(module: SourceModule): void {
		for (const statement of module.program.body) {
			if (
				statement.type === "ImportDeclaration" ||
				statement.type === "ExportAllDeclaration"
			)
				continue
			if (statement.type === "ExportNamedDeclaration") {
				if (
					statement.declaration &&
					!isPure(statement.declaration, module.source)
				)
					this.keep(module, statement)
				continue
			}
			// e.g. `export default T`, kept where an import reads it
			if (statement.type === "ExportDefaultDeclaration") {
				const { declaration } = statement
				if (
					declaration.type !== "FunctionDeclaration" &&
					!isPureExpression(declaration, module.source)
				)
					this.keep(module, statement)
				continue
			}
			if (
				statement.type === "TSImportEqualsDeclaration" &&
				statement.moduleReference.type === "TSExternalModuleReference"
			)
				this.keepLoaded(statement.moduleReference.expression, module)
			if (!isPure(statement, module.source)) this.keep(module, statement)
		}
		// e.g. import() or require(), reading every export
		walk(module.program, node => {
			const loaded = loadedSourceOf(node)
			if (loaded) this.keepLoaded(loaded, module)
			return true
		})
	}

	keepExports(module: SourceModule): void {
		for (const name in module.scopes.exportsByName)
			this.keepExport(module, name)
		for (const specifier of module.scopes.starExports) {
			const target = this.targetOf(specifier, module)
			if (target) this.keepExports(target)
		}
	}

	keep(module: SourceModule, statement: Node): void {
		if (this.statements.has(statement)) return
		this.statements.add(statement)
		const skipped = this.skipped.get(module) ?? []
		for (const reference of this.referencesOf(module).get(statement) ?? []) {
			const { start } = reference.id
			if (!skipped.some(span => span.start <= start && start < span.end))
				this.keepBinding(module, reference.binding)
		}
	}

	reads(binding: Binding | undefined): boolean {
		return !!binding && this.imports.has(binding)
	}

	readsFrom(module: SourceModule): boolean {
		for (const key of this.exports)
			if (key.startsWith(`${module.id}\0`)) return true
		return false
	}

	// a module loaded by a specifier it can't read may be any
	private keepLoaded(specifier: Node, module: SourceModule): void {
		if (specifier.type === "Literal" && typeof specifier.value === "string") {
			const target = this.targetOf(specifier.value, module)
			if (target) this.keepExports(target)
		} else for (const loaded of this.modules.values()) this.keepExports(loaded)
	}

	private keepExport(module: SourceModule, name: string): void {
		const key = `${module.id}\0${name}`
		if (this.exports.has(key)) return
		this.exports.add(key)
		const entry = module.scopes.exportsByName[name]
		if (entry?.kind === "binding")
			return this.keepBinding(module, entry.binding)
		if (entry?.kind === "reexport" || entry?.kind === "namespace") {
			const target = this.targetOf(entry.specifier, module)
			if (!target) return
			return entry.kind === "reexport" ?
					this.keepExport(target, entry.name)
				:	this.keepExports(target)
		}
		if (entry) return this.keep(module, statementOf(entry.node))
		if (name === "default") return
		for (const specifier of module.scopes.starExports) {
			const target = this.targetOf(specifier, module)
			if (target) this.keepExport(target, name)
		}
	}

	private keepBinding(module: SourceModule, binding: Binding | undefined) {
		if (!binding || binding.scope !== module.scopes.root) return
		if (binding.kind !== "import") {
			this.keep(module, statementOf(binding.declaration))
			return
		}
		if (this.imports.has(binding)) return
		this.imports.add(binding)
		const specifier = binding.declaration
		if (specifier.parent?.type !== "ImportDeclaration") return
		const target = this.targetOf(specifier.parent.source.value, module)
		if (!target) return
		if (specifier.type === "ImportSpecifier")
			this.keepExport(target, exportNameOf(specifier.imported))
		else if (specifier.type === "ImportDefaultSpecifier")
			this.keepExport(target, "default")
		else this.keepExports(target)
	}

	// a generated module by its specifier, another as the bundler resolves it
	private targetOf(
		specifier: string,
		importer: SourceModule
	): SourceModule | undefined {
		const id =
			this.modules.has(specifier) ?
				specifier
			:	this.resolve(specifier, importer.id)
		return id === undefined ? undefined : this.modules.get(id)
	}

	private referencesOf(module: SourceModule): Map<Node, Reference[]> {
		let result = this.referencesIn.get(module)
		if (result) return result
		result = new Map()
		for (const reference of module.scopes.references) {
			const statement = statementOf(reference.id)
			const references = result.get(statement)
			if (references) references.push(reference)
			else result.set(statement, [reference])
		}
		this.referencesIn.set(module, result)
		return result
	}
}

// a unit module declares each value as one const, as isUnitModule checks
const declaredNameOf = (declaration: Node): string =>
	(
		(declaration as Extract<Node, { type: "VariableDeclaration" }>)
			.declarations[0].id as { name: string }
	).name

const isPure = (statement: Node, source: string): boolean => {
	switch (statement.type) {
		case "FunctionDeclaration":
		case "EmptyStatement":
			return true
		case "VariableDeclaration":
			return statement.declarations.every(
				declarator =>
					declarator.id.type === "Identifier" &&
					(!declarator.init || isPureExpression(declarator.init, source))
			)
	}
	return false
}

const isPureExpression = (node: Node, source: string): boolean => {
	node = unwrapExpression(node)
	switch (node.type) {
		case "Literal":
		case "Identifier":
		case "ArrowFunctionExpression":
		case "FunctionExpression":
			return true
		case "TemplateLiteral":
			return node.expressions.every(e => isPureExpression(e, source))
		case "ArrayExpression":
			return node.elements.every(
				e => !e || (e.type !== "SpreadElement" && isPureExpression(e, source))
			)
		// e.g. `schemas = { user: User }`, which a bundler drops with the
		// validators only it reads. A computed key other than a literal may call toString
		case "ObjectExpression":
			return node.properties.every(
				p =>
					p.type === "Property" &&
					(!p.computed || p.key.type === "Literal") &&
					isPureExpression(p.value, source)
			)
		case "CallExpression":
		case "NewExpression":
			return pureAnnotationOf(source, node) !== undefined
	}
	return false
}

// each after those it reads, or undefined where one can't be written into a function
const unitsOf = (
	modules: Record<string, string>,
	parsed: Map<string, SourceModule>,
	kept: KeptCode
): UnitModule[] | undefined => {
	const units = new Map<string, UnitModule>()
	for (const specifier in modules) {
		const module = parsed.get(specifier)!
		const declarations = module.program.body.filter(
			statement =>
				statement.type === "VariableDeclaration" &&
				kept.statements.has(statement)
		)
		if (declarations.length && isUnitModule(module))
			units.set(specifier, { specifier, module, declarations })
	}
	// a module of values, e.g. a template, gains nothing in the function unless
	// a unit there reads it
	const read = new Set(
		[...units.values()]
			.filter(unit => unit.declarations.some(declaresUnit))
			.map(unit => unit.specifier)
	)
	for (const specifier of read) {
		for (const source of importsOf(units.get(specifier)!.module))
			if (units.has(source)) read.add(source)
	}
	for (const specifier of units.keys())
		if (!read.has(specifier)) units.delete(specifier)
	// a unit reading a module other than a unit's can't read it in the function
	for (let dropped = true; dropped;) {
		dropped = false
		for (const unit of units.values()) {
			if (
				importsOf(unit.module).some(
					source =>
						source !== runtimeSource &&
						!source.startsWith(cellPrefix) &&
						!units.has(source)
				)
			) {
				units.delete(unit.specifier)
				dropped = true
			}
		}
	}
	const ordered: UnitModule[] = []
	const state = new Map<string, "visiting" | "done">()
	const visit = (unit: UnitModule): boolean => {
		if (state.get(unit.specifier) === "done") return true
		if (state.get(unit.specifier) === "visiting") return false
		state.set(unit.specifier, "visiting")
		for (const source of importsOf(unit.module)) {
			const read = units.get(source)
			if (read && !visit(read)) return false
		}
		state.set(unit.specifier, "done")
		ordered.push(unit)
		return true
	}
	for (const unit of units.values()) if (!visit(unit)) return
	// two modules declaring a name would declare it twice in one function
	const declared = new Set<string>()
	for (const unit of ordered) {
		for (const name of Object.keys(unit.module.scopes.root.bindings)) {
			const binding = unit.module.scopes.root.bindings[name]
			if (binding.kind === "import") continue
			if (declared.has(name)) return
			declared.add(name)
		}
	}
	return ordered
}

const declaresUnit = (declaration: Node): boolean => {
	const init = (declaration as Extract<Node, { type: "VariableDeclaration" }>)
		.declarations[0].init!
	return (
		init.type === "ArrayExpression" ||
		(init.type === "CallExpression" &&
			(init.callee.type === "Identifier" ||
				(init.callee.type === "ArrowFunctionExpression" &&
					init.callee.params.length > 0)))
	)
}

const runtimeSource = "arktype/runtime"

const importsOf = (module: SourceModule): string[] =>
	module.program.body.flatMap(statement =>
		statement.type === "ImportDeclaration" ? [statement.source.value] : []
	)

// the runtime, units it reads by the names they declare, its declarations and their export
const isUnitModule = (module: SourceModule): boolean =>
	module.program.body.every(statement => {
		switch (statement.type) {
			case "ImportDeclaration":
				return statement.source.value === runtimeSource ?
						statement.specifiers.length === 1 &&
							statement.specifiers[0].type === "ImportNamespaceSpecifier" &&
							statement.specifiers[0].local.name === "runtime"
					:	statement.source.value.startsWith("~arktype/") &&
							statement.specifiers.every(
								specifier =>
									specifier.type === "ImportSpecifier" &&
									exportNameOf(specifier.imported) === specifier.local.name
							)
			case "VariableDeclaration":
				return (
					statement.kind === "const" &&
					statement.declarations.length === 1 &&
					statement.declarations[0].id.type === "Identifier" &&
					!!statement.declarations[0].init
				)
			case "ExportNamedDeclaration":
				return (
					!statement.source &&
					!statement.declaration &&
					statement.specifiers.every(
						specifier =>
							exportNameOf(specifier.exported) === exportNameOf(specifier.local)
					)
				)
		}
		return false
	})

type Call = Extract<Node, { type: "CallExpression" }>
type Arrow = Extract<Node, { type: "ArrowFunctionExpression" }>
type ArrayLiteral = Extract<Node, { type: "ArrayExpression" }>
type Block = Extract<Node, { type: "BlockStatement" }>
type Return = Extract<Node, { type: "ReturnStatement" }>
type Member = { key: { value: number }; value: Node }

type Declaration =
	// a function of the units it reads, called with them
	| {
			kind: "factory"
			name: string
			node: Node
			call: Call
			fn: Arrow
			// a validator a creation returns, rather than functions
			returnsValue: boolean
			// what it's destructured as, if not a unit
			names: string[] | undefined
	  }
	// its functions, e.g. [allows, apply]
	| { kind: "array"; name: string; node: Node; array: ArrayLiteral }
	// a template's functions for its constants
	| { kind: "templateCall"; name: string; node: Node; id: Node; length: number }
	// e.g. a template, a site or a receiver
	| { kind: "value"; name: string; node: Node }

type Factory = Extract<Declaration, { kind: "factory" }>

const roles = ["Allows", "Apply", "Transform"]

interface Flat {
	exported: Set<string>
	// each creation that is its validator's one member
	unwrapped: Set<string>
	code: string
	/** the declaration of the names read */
	write: (read: string[]) => string
	/** that declaration as the flat module, importing the runtime and exporting them */
	writeModule: (read: string[]) => string
}

interface UnitTexts {
	texts: string[]
	specifiersByName: Map<string, string>
	created: Set<string>
}

// each unit's declaration, then each creation's, unless a name is declared twice
const unitTextsOf = (
	units: UnitModule[],
	creations: Creation[]
): UnitTexts | undefined => {
	const specifiersByName = new Map<string, string>()
	const texts: string[] = []
	for (const unit of units) {
		for (const declaration of unit.declarations) {
			texts.push(unit.module.source.slice(declaration.start, declaration.end))
			specifiersByName.set(declaredNameOf(declaration), unit.specifier)
		}
	}
	const created = new Set<string>()
	const creators = new Set<string>()
	for (const { name, creator, shared, args } of creations) {
		if (specifiersByName.has(name) || created.has(name)) return
		created.add(name)
		if (shared && specifiersByName.has(shared)) return
		if (shared && !creators.has(shared)) {
			creators.add(shared)
			texts.push(`const ${shared} = (${creator})`)
		}
		texts.push(
			`const ${name} = ${shared ?? `(${creator})`}(${args.join(", ")})`
		)
	}
	return { texts, specifiersByName, created }
}

const writeFlat = (
	units: UnitModule[],
	creations: Creation[]
): Flat | undefined => {
	const unitTexts = unitTextsOf(units, creations)
	if (!unitTexts) return
	const { texts, specifiersByName, created } = unitTexts
	const inlined = withTemplatesInlined(texts.join("\n"))
	if (!inlined) return
	const { code } = inlined
	// an inlined template is no longer the function's to return
	for (const name of inlined.names) specifiersByName.delete(name)
	const { program, errors } = parseUnits(code)
	if (errors.length) return
	const scopes = new ModuleScopes(program)
	const top = scopes.root.bindings
	const templates = new Map<string, number>()
	const declarations = (program.body as Node[]).map(statement =>
		declarationOf(statement, scopes, templates, created)
	)
	const factories = declarations.filter(
		(d): d is Factory => d.kind === "factory"
	)
	if (!factories.length) return
	const names = new Set<string>()
	const globals = new Set<string>()
	const bindingsNamed = new Map<string, Binding[]>()
	const bindingsIn = new Map<Node, Binding[]>()
	for (const binding of new Set(scopes.bindingsById.values())) {
		names.add(binding.name)
		pushTo(bindingsNamed, binding.name, binding)
		pushTo(bindingsIn, binding.scope.node, binding)
	}
	for (const reference of scopes.references) {
		if (reference.binding) continue
		names.add(reference.id.name)
		globals.add(reference.id.name)
	}
	const values = new Map<string, string>()
	const holders = new Map<string, string>()
	const fresh = (base: string) => {
		let name = base
		for (let i = 1; names.has(name) || values.has(name); i++)
			name = `${base}$${i}`
		names.add(name)
		return name
	}
	const isFree = (name: string) =>
		!values.has(name) && !(name in top) && !globals.has(name)
	// what a factory's parameter reads of the unit it's passed
	const memberReads = new Map<Binding, string>()
	for (const d of factories) {
		for (const [i, param] of d.fn.params.entries()) {
			if (param.type !== "ObjectPattern") continue
			const unit = (d.call.arguments[i] as { name: string }).name
			for (const p of param.properties as never as Member[]) {
				memberReads.set(
					scopes.bindingsById.get(p.value)!,
					`${unit}[${p.key.value}]`
				)
			}
		}
	}
	const membersOf = new Map<string, string[]>()
	const nameMembers = (unit: string, length: number) => {
		const members = Array.from({ length }, (_, i) => {
			const name = `${unit}${roles[i] ?? i}`
			// as the factories reading it name it
			const isRead = (bindingsNamed.get(name) ?? []).every(
				binding => memberReads.get(binding) === `${unit}[${i}]`
			)
			return isRead && isFree(name) ? name : fresh(name)
		})
		for (const member of members) {
			values.set(member, member)
			holders.set(member, member)
		}
		membersOf.set(unit, members)
		return members
	}
	const wholeOf = (unit: string) => `[${membersOf.get(unit)!.join(", ")}]`
	const s = new MagicString(code)
	const replace = (id: Node, text: string) => {
		const parent = id.parent
		const isShorthand =
			parent?.type === "Property" && parent.shorthand && parent.value === id
		s.overwrite(
			id.start,
			id.end,
			isShorthand ? `${(id as { name: string }).name}: ${text}` : text
		)
	}
	const flattenFactory = (d: Factory) => {
		const body = d.fn.body as Block
		const renamed = new Map<Binding, string>()
		let aliases = ""
		// a parameter reads what the function already holds, if no local hides it
		const alias = (binding: Binding, value: string) => {
			if (binding.name === value) return
			// a primitive is written where it's read
			if (
				primitive.test(value) &&
				!binding.writes.length &&
				binding.references.every(
					({ id }) =>
						id.parent?.type !== "MemberExpression" || id.parent.object !== id
				)
			) {
				renamed.set(binding, value)
				return
			}
			// e.g. what a factory flattened before declares
			const holder =
				holders.get(value) ?? (values.get(value) === value ? value : undefined)
			const isHidden = bindingsNamed
				.get(holder!)
				?.some(
					other =>
						other !== binding &&
						d.fn.start <= other.id.start &&
						other.id.start < d.fn.end
				)
			if (holder && !isHidden) {
				if (holder !== binding.name) renamed.set(binding, holder)
				return
			}
			const name = isFree(binding.name) ? binding.name : fresh(binding.name)
			values.set(name, value)
			holders.set(value, name)
			aliases += `const ${name} = ${value}\n`
			if (name !== binding.name) renamed.set(binding, name)
		}
		for (const [i, param] of d.fn.params.entries()) {
			const arg = d.call.arguments[i]
			if (param.type === "Identifier") {
				const value =
					arg.type === "Identifier" && membersOf.has(arg.name) ?
						wholeOf(arg.name)
					:	code.slice(arg.start, arg.end)
				const binding = scopes.bindingsById.get(param)!
				// a runtime value only passed on, e.g. a failure site, needs no constant
				if (
					runtimeMember.test(value) &&
					binding.references.every(
						({ id }) =>
							id.parent?.type === "CallExpression" &&
							id.parent.arguments.includes(id as never)
					)
				)
					renamed.set(binding, value)
				else alias(binding, value)
			} else if (param.type === "ObjectPattern") {
				const unit = (arg as { name: string }).name
				for (const p of param.properties as never as Member[]) {
					alias(
						scopes.bindingsById.get(p.value)!,
						membersOf.get(unit)?.[p.key.value] ?? `${unit}[${p.key.value}]`
					)
				}
			}
		}
		const returned = body.body[body.body.length - 1] as Return
		const returnedLocal =
			d.returnsValue && returned.argument?.type === "Identifier" ?
				scopes.byId.get(returned.argument)?.binding
			:	undefined
		const destructured = new Map<Binding | undefined, string>(
			d.names?.map((name, i) => [
				scopes.byId.get(
					(returned.argument as ArrayLiteral).elements[i] as never
				)?.binding,
				name
			])
		)
		for (const binding of bindingsIn.get(d.fn) ?? []) {
			if (binding.kind === "param") continue
			const name =
				binding === returnedLocal ?
					d.name
				:	(destructured.get(binding) ??
					(isFree(binding.name) ? binding.name : fresh(binding.name)))
			values.set(name, name)
			if (name !== binding.name) renamed.set(binding, name)
		}
		for (const [binding, name] of renamed) {
			const ids = new Set<Node>([
				binding.id,
				...binding.writes,
				...binding.references.map(reference => reference.id)
			])
			for (const id of ids) {
				if (id.start <= body.start) continue
				// terser and swc would inline a function called once
				const isCalled =
					binding.kind === "param" &&
					id.parent?.type === "CallExpression" &&
					id.parent.callee === id
				replace(id, isCalled ? `/* @__NOINLINE__ */ ${name}` : name)
			}
		}
		s.overwrite(d.node.start, body.start + 1, aliases)
		if (returnedLocal || d.names) {
			s.overwrite(returned.start, d.node.end, "")
			return
		}
		if (d.returnsValue) {
			const value = returned.argument!
			s.overwrite(returned.start, value.start, `const ${d.name} = `)
			s.overwrite(value.end, d.node.end, "")
			return
		}
		const elements = (returned.argument as ArrayLiteral).elements as Node[]
		membersOf.set(
			d.name,
			elements.map(e => {
				const binding = scopes.byId.get(e as never)?.binding
				return (binding && renamed.get(binding)) ?? (e as { name: string }).name
			})
		)
		s.overwrite(returned.start, d.node.end, "")
	}
	for (const d of declarations) {
		if (d.kind === "value") {
			values.set(d.name, d.name)
			holders.set(d.name, d.name)
		} else if (d.kind === "templateCall") {
			const members = nameMembers(d.name, d.length)
			s.overwrite(d.id.start, d.id.end, `[${members.join(", ")}]`)
		} else if (d.kind === "array") {
			const elements = d.array.elements as Node[]
			const members = nameMembers(d.name, elements.length)
			s.overwrite(d.node.start, d.array.start + 1, `const ${members[0]} = `)
			for (let i = 1; i < elements.length; i++) {
				const comma = commaBetween(
					code,
					elements[i - 1].end,
					elements[i].start
				)!
				s.overwrite(comma, comma + 1, `, ${members[i]} =`)
			}
			// a trailing comma, as where errors "none" leaves no Apply, would
			// continue the declaration
			const trailing = commaBetween(
				code,
				elements[elements.length - 1].end,
				d.array.end - 1
			)
			s.overwrite(trailing ?? d.array.end - 1, d.array.end, "")
		} else flattenFactory(d)
	}
	// a unit read whole in the function is its members
	const isFactoryArg = spansContaining(factories.flatMap(d => d.call.arguments))
	for (const { id, binding } of scopes.references) {
		if (
			binding?.scope === scopes.root &&
			membersOf.has(binding.name) &&
			!isFactoryArg(id)
		)
			replace(id, wholeOf(binding.name))
	}
	const { body, unwrapped } = withMembersUnwrapped(
		s.toString(),
		Object.fromEntries(
			creations.flatMap(c =>
				c.declared?.memberReads ? [[c.name, c.declared.memberReads.name]] : []
			)
		)
	)
	const exported = new Set<string>()
	for (const [name, specifier] of specifiersByName)
		exported.add(`${specifier}\0${name}`)
	const cellImports = [
		...new Set(
			units.flatMap(({ module }) =>
				importsOf(module).filter(source => source.startsWith(cellPrefix))
			)
		)
	]
		.map(
			source =>
				`import { ${source.slice(cellPrefix.length)} } from ${JSON.stringify(source)}\n`
		)
		.join("")
	// as measured for size, then written
	const writtenByReturned = new Map<string, WrittenUnits>()
	const flat: Flat = {
		exported,
		unwrapped,
		code: body,
		write: read => {
			const values = read.map(name =>
				membersOf.has(name) ? wholeOf(name) : name
			)
			// one value is returned as itself
			const returned =
				values.length === 1 ? values[0] : `[${values.join(", ")}]`
			const key = `${returned}\0${read.join(",")}`
			let written = writtenByReturned.get(key)
			if (written === undefined) {
				written = writtenUnitsOf(body, returned, read, created)
				writtenByReturned.set(key, written)
			}
			const names = written.read ?? read
			// swc would inline the IIFE, making its constants module variables
			// V8 doesn't inline calls through
			return `const ${names.length === 1 ? names[0] : `[${names.join(", ")}]`} = /* @__NOINLINE__ */ (() => {
${written.body}
return ${written.returned}
})()`
		},
		writeModule: read => `import * as runtime from "arktype/runtime"
${cellImports}
${flat.write(read)}

export { ${read.join(", ")} }
`
	}
	return flat
}

// a validator created as an object of the one member each read reads is that member
const withMembersUnwrapped = (
	code: string,
	readMembers: Record<string, string>
): { body: string; unwrapped: Set<string> } => {
	const unwrapped = new Set<string>()
	if (!Object.keys(readMembers).length) return { body: code, unwrapped }
	const { program } = parseUnits(code)
	const s = new MagicString(code)
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") continue
		for (const { id, init } of statement.declarations) {
			const [property] =
				init?.type === "ObjectExpression" && init.properties.length === 1 ?
					init.properties
				:	[]
			if (
				id.type !== "Identifier" ||
				!(id.name in readMembers) ||
				property?.type !== "Property" ||
				property.kind !== "init" ||
				property.method ||
				property.computed ||
				property.key.type !== "Identifier" ||
				property.key.name !== readMembers[id.name]
			)
				continue
			s.overwrite(
				init!.start,
				init!.end,
				code.slice(property.value.start, property.value.end)
			)
			unwrapped.add(id.name)
		}
	}
	return { body: s.toString(), unwrapped }
}

const parseUnits = (code: string) =>
	parseCode("units.js", code, { sourceType: "module", preserveParens: false })

interface ParsedUnits {
	code: string
	program: Program
	scopes: ModuleScopes
}

type UnitsParser = (code: string) => ParsedUnits

// a pass reuses the parse before it where that one changed nothing
const unitsParser = (): UnitsParser => {
	let last: ParsedUnits | undefined
	return code => {
		if (last?.code !== code) {
			const { program } = parseUnits(code)
			last = { code, program, scopes: new ModuleScopes(program) }
		}
		return last
	}
}

interface WrittenUnits {
	body: string
	returned: string
	read?: string[] | undefined
}

const pureReturnedOf = (
	{ body, returned }: WrittenUnits,
	parse: UnitsParser,
	read?: string[],
	created?: ReadonlySet<string>
): boolean[] | undefined => {
	if (!read || read.length <= 1) return
	const code = `${body}\n;${returned}`
	const { program, scopes } = parse(code)
	const last = program.body[program.body.length - 1] as Node | undefined
	const array =
		(
			last?.type === "ExpressionStatement" &&
			last.expression.type === "ArrayExpression"
		) ?
			last.expression
		:	undefined
	if (!array || array.elements.length !== read.length) return
	const isPureRef = (node: Node): boolean => {
		node = unwrapExpression(node)
		if (node.type === "Identifier") {
			if (created?.has(node.name)) return true
			const binding = scopes.byId.get(node)?.binding
			if (!binding || binding.scope !== scopes.root) return true
			if (binding.declaration.type === "VariableDeclarator") {
				const init = binding.declaration.init
				return !init || isPureExpression(init, code)
			}
			return binding.declaration.type === "FunctionDeclaration"
		}
		if (node.type === "ArrayExpression") {
			return node.elements.every(
				e => !e || (e.type !== "SpreadElement" && isPureRef(e))
			)
		}
		return isPureExpression(node, code)
	}
	return array.elements.map(
		el => !!el && el.type !== "SpreadElement" && isPureRef(el)
	)
}

const writtenUnitsOf = (
	body: string,
	returned: string,
	read?: string[],
	created?: ReadonlySet<string>
): WrittenUnits => {
	const parse = unitsParser()
	let written: WrittenUnits = { body, returned }
	for (const pass of [
		skipAliases,
		inlineCalls,
		mergeEqualFunctions,
		dropUnread,
		readPartsDirectly
	])
		written = untilUnchanged(written, parse, pass)
	const writesArrows = minifiedLengthOf(written.body) < minLazyText
	written = untilUnchanged(
		written,
		parse,
		writesArrows ? functionsAsArrows : shareObjectChecks
	)
	written = untilUnchanged(written, parse, shareMessagedApplies(writesArrows))
	written = untilUnchanged(written, parse, shareFailuresAs(writesArrows))
	written = untilUnchanged(written, parse, mergeEqualFunctions)
	written = untilUnchanged(written, parse, dropUnread)
	const pureReturned = pureReturnedOf(written, parse, read, created)
	written = untilUnchanged(written, parse, writtenWhereRead)
	written = inGzipOrder(written, read, pureReturned)
	written.body = functionsDeclared(written.body)
	return written
}

// an edit of the units' body, parsed with what it returns after a `;`, true
// where it knows running again would change nothing
type UnitsPass = (
	units: ParsedUnits,
	s: MagicString,
	body: string
) => boolean | void

const untilUnchanged = (
	{ body, returned }: WrittenUnits,
	parse: UnitsParser,
	pass: UnitsPass
): WrittenUnits => {
	for (;;) {
		const code = `${body}\n;${returned}`
		const s = new MagicString(code)
		const isSettled = pass(parse(code), s, body)
		if (!s.hasChanged()) return { body, returned }
		returned = s.slice(body.length + 2, code.length)
		body = s.slice(0, body.length)
		if (isSettled) return { body, returned }
	}
}

// a constant declared as another, or a function only forwarding its parameters, is read as that one
const skipAliases: UnitsPass = ({ program, scopes }, s) => {
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") continue
		for (const { id, init } of statement.declarations) {
			const binding = scopes.bindingsById.get(id)
			const isAlias = init?.type === "Identifier" && statement.kind === "const"
			const target =
				isAlias ? scopes.byId.get(init)?.binding
				: init ? forwardedOf(init, scopes)
				: undefined
			if (
				!binding ||
				target?.scope !== scopes.root ||
				target.kind !== "const" ||
				target === binding ||
				(!isAlias &&
					!binding.references.every(
						({ id }) =>
							id.parent?.type === "CallExpression" && id.parent.callee === id
					))
			)
				continue
			renameReferences(s, binding, target.name)
		}
	}
}

const renameReferences = (s: MagicString, binding: Binding, name: string) => {
	for (const { id } of binding.references) {
		const parent = id.parent
		s.overwrite(
			id.start,
			id.end,
			parent?.type === "Property" && parent.shorthand ?
				`${binding.name}: ${name}`
			:	name
		)
	}
}

type FunctionExpressionNode = Extract<
	Node,
	{ type: "ArrowFunctionExpression" | "FunctionExpression" }
>

const isFunctionExpression = (node: Node): node is FunctionExpressionNode =>
	node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression"

const forwardedOf = (fn: Node, scopes: ModuleScopes): Binding | undefined => {
	if (!isFunctionExpression(fn) || fn.async) return
	const [only] = fn.body.type === "BlockStatement" ? fn.body.body : []
	const call =
		fn.body.type !== "BlockStatement" ? fn.body
		: fn.body.body.length === 1 && only.type === "ReturnStatement" ?
			only.argument
		:	undefined
	if (
		call?.type !== "CallExpression" ||
		call.callee.type !== "Identifier" ||
		!passesParams(call, fn)
	)
		return
	return scopes.byId.get(call.callee)?.binding
}

// a function read once, as a call passing its own parameters, is its body where it's called
const inlineCalls: UnitsPass = ({ code, program, scopes }, s, body) => {
	const declared = new Map<string, number>()
	for (const { name } of scopes.bindingsById.values())
		declared.set(name, (declared.get(name) ?? 0) + 1)
	// by position, so those within a function are found by search
	let sorted: Reference[] | undefined
	const referencesIn = (fn: Node) => {
		sorted ??= [...scopes.references].sort((l, r) => l.id.start - r.id.start)
		let low = 0
		let high = sorted.length
		while (low < high) {
			const mid = (low + high) >> 1
			if (sorted[mid].id.start < fn.start) low = mid + 1
			else high = mid
		}
		const result: Reference[] = []
		for (let i = low; i < sorted.length && sorted[i].id.start < fn.end; i++)
			result.push(sorted[i])
		return result
	}
	const readsAlike = (fn: Node) =>
		referencesIn(fn).every(
			({ id, binding }) =>
				id.end > fn.end ||
				(binding?.declaration === fn ? !binding.writes.length
				: binding && binding.id.start > fn.start && binding.id.end < fn.end ?
					binding.kind !== "var"
				:	(declared.get(id.name) ?? 0) <= 1)
		)
	// each inline reads the code as parsed, so no other may touch its span
	const edited: [start: number, end: number][] = []
	const isEdited = (start: number, end: number) =>
		edited.some(span => start < span[1] && span[0] < end)
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") continue
		const { declarations } = statement
		for (const [i, { id, init: fn }] of declarations.entries()) {
			const references = scopes.bindingsById.get(id)?.references ?? []
			const call = references[0]?.id.parent
			if (
				!fn ||
				!isFunctionExpression(fn) ||
				fn.async ||
				references.length !== 1 ||
				call?.type !== "CallExpression" ||
				call.callee !== references[0].id ||
				(call.start > fn.start && call.end < fn.end) ||
				!passesParams(call, fn, scopes) ||
				!readsAlike(fn)
			)
				continue
			const onlyReturn =
				(
					fn.body.type === "BlockStatement" &&
					fn.body.body.length === 1 &&
					fn.body.body[0].type === "ReturnStatement" &&
					fn.body.body[0].argument
				) ?
					fn.body.body[0].argument
				:	undefined
			const [replaced, text] =
				fn.body.type !== "BlockStatement" ?
					call.parent?.type !== "ExpressionStatement" ?
						[call, `(${code.slice(fn.body.start, fn.body.end)})`]
					:	[]
				: onlyReturn && call.parent?.type !== "ExpressionStatement" ?
					[call, `(${code.slice(onlyReturn.start, onlyReturn.end)})`]
				: (
					call.parent?.type === "ReturnStatement" &&
					fn.body.body[fn.body.body.length - 1]?.type === "ReturnStatement"
				) ?
					[call.parent, code.slice(fn.body.start, fn.body.end)]
				:	[]
			if (!replaced) continue
			const [start, end] =
				declarations.length === 1 ?
					[statement.start, statementEndIn(body, statement)]
				: i < declarations.length - 1 ?
					[declarations[i].start, declarations[i + 1].start]
				:	[declarations[i - 1].end, declarations[i].end]
			if (isEdited(replaced.start, replaced.end) || isEdited(start, end))
				continue
			edited.push([replaced.start, replaced.end], [start, end])
			s.overwrite(replaced.start, replaced.end, text!)
			s.remove(start, end)
			break
		}
	}
}

// a constant read once, where the units run once, is written where it's read: a
// minified name is the one text gzip can't shrink, and a validator's read only
// to be returned says nothing. A value moves only where it then runs as surely,
// and in the same order with each impure call; a function read once moves with
// the value it's passed in, as a traversal into its validator's creation
const writtenWhereRead: UnitsPass = ({ code, program, scopes }, s, body) => {
	const functions: [VariableDeclarator, Reference][] = []
	const values: [VariableDeclarator, Reference][] = []
	// where each impure statement or initializer runs
	const impure = new Map<Node, number>()
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") {
			if (
				statement.type !== "EmptyStatement" &&
				(statement.type !== "ExpressionStatement" ||
					!isPureExpression(statement.expression, code))
			)
				impure.set(statement, statement.start)
			continue
		}
		for (const declarator of statement.declarations) {
			const { id, init } = declarator
			if (init && !isPureExpression(init, code))
				impure.set(declarator, declarator.start)
			const binding = scopes.bindingsById.get(id)
			const [read] = binding?.references ?? []
			if (
				statement.kind !== "const" ||
				!init ||
				binding?.references.length !== 1 ||
				read.isWrite ||
				read.id.start < declarator.end
			)
				continue
			if (isFunctionExpression(unwrapExpression(init))) {
				if (isRunOnce(read.id)) functions.push([declarator, read])
			} else if (isRunSurely(read.id)) values.push([declarator, read])
		}
	}
	const moving = new Map<Reference, VariableDeclarator>()
	const hasImpureBetween = (
		declarator: VariableDeclarator,
		readStart: number
	): boolean => {
		for (const [other, at] of impure) {
			if (other !== declarator && declarator.end < at && at < readStart)
				return true
		}
		return false
	}
	// the last first, so one moving past another sees where it went
	for (const [declarator, read] of values.reverse()) {
		const passes =
			(impure.size > 0 && hasImpureBetween(declarator, read.id.start)) ||
			callsBefore(topStatementOf(read.id), read.id, code)
		if (passes) continue
		moving.set(read, declarator)
		if (impure.has(declarator)) impure.set(declarator, read.id.start)
	}
	if (!moving.size) return true
	const isInMoved = spansContaining([...moving.values()].map(d => d.init!))
	for (const [declarator, read] of functions)
		if (isInMoved(read.id)) moving.set(read, declarator)
	const reads = [...moving.keys()].sort((l, r) => l.id.start - r.id.start)
	const lowerBoundRead = (pos: number): number => {
		let lo = 0
		let hi = reads.length
		while (lo < hi) {
			const mid = (lo + hi) >> 1
			if (reads[mid].id.start < pos) lo = mid + 1
			else hi = mid
		}
		return lo
	}
	// a span's text with each read within it written as what it reads
	const textOf = (start: number, end: number): string => {
		let text = ""
		for (let i = lowerBoundRead(start); i < reads.length; i++) {
			const read = reads[i]
			if (read.id.start >= end) break
			if (read.id.start < start || read.id.end > end) continue
			text += code.slice(start, read.id.start) + writtenAt(read)
			start = read.id.end
		}
		return text + code.slice(start, end)
	}
	const writtenAt = (read: Reference) => {
		const { init } = moving.get(read)!
		const text = textOf(init!.start, init!.end)
		const parent = read.id.parent
		return (
			parent?.type === "Property" && parent.shorthand ?
				`${read.id.name}: ${text}`
			: (
				(parent?.type === "CallExpression" ||
					parent?.type === "NewExpression") &&
				parent.callee === read.id
			) ?
				`(${text})`
			:	text
		)
	}
	const moved = new Set(moving.values())
	const isMoved = spansContaining([...moved].map(d => d.init!))
	for (const read of reads) {
		if (!isMoved(read.id))
			s.overwrite(read.id.start, read.id.end, writtenAt(read))
	}
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") continue
		const { declarations } = statement
		let last = declarations.length - 1
		while (last >= 0 && moved.has(declarations[last])) last--
		if (last === -1) {
			s.remove(statement.start, statementEndIn(body, statement))
			continue
		}
		for (let i = 0; i < last; i++) {
			if (moved.has(declarations[i]))
				s.remove(declarations[i].start, declarations[i + 1].start)
		}
		if (last < declarations.length - 1) {
			s.remove(
				declarations[last].end,
				statementEndIn(body, declarations[declarations.length - 1])
			)
		}
	}
	return true
}

// a function's read the units' own body runs, once, as no function, class or loop holds it
const isRunOnce = (id: Node): boolean => {
	for (let node = id.parent; node; node = node.parent) {
		switch (node.type) {
			case "ArrowFunctionExpression":
			case "FunctionExpression":
			case "FunctionDeclaration":
			case "ClassBody":
			case "ForStatement":
			case "ForInStatement":
			case "ForOfStatement":
			case "WhileStatement":
			case "DoWhileStatement":
				return false
		}
	}
	return true
}

// a value's read run once, and whenever its statement is, as an element, an argument or a property's value
const isRunSurely = (id: Node): boolean => {
	let child = id
	for (let node = id.parent; node; child = node, node = node.parent) {
		switch (node.type) {
			case "ArrayExpression":
			case "ObjectExpression":
			case "ParenthesizedExpression":
			case "ExpressionStatement":
			case "VariableDeclaration":
			case "Program":
				continue
			case "Property":
				if (node.value !== child || node.computed) return false
				continue
			case "CallExpression":
			case "NewExpression":
				if (node.callee === child) return false
				continue
			case "VariableDeclarator":
				if (node.init !== child) return false
				continue
			default:
				return false
		}
	}
	return true
}

const topStatementOf = (node: Node): Node => {
	while (node.parent && node.parent.type !== "Program") node = node.parent
	return node
}

// whether a statement calls something impure before it reads a value there
const callsBefore = (statement: Node, read: Node, code: string): boolean => {
	let calls = false
	walk(statement, node => {
		if (
			(node.type === "CallExpression" || node.type === "NewExpression") &&
			node.end <= read.start &&
			!isPureExpression(node, code)
		)
			calls = true
		return !isFunctionExpression(node)
	})
	return calls
}

// the last statement's span takes in the `;` and return the pass appends
const statementEndIn = (body: string, statement: Node): number =>
	Math.min(statement.end, body.length)

const passesParams = (
	call: Node & { type: "CallExpression" },
	fn: FunctionExpressionNode,
	scopes?: ModuleScopes
) =>
	(scopes ?
		call.arguments.length <= fn.params.length
	:	call.arguments.length === fn.params.length) &&
	fn.params.every(
		(param, i) =>
			param.type === "Identifier" &&
			(i < call.arguments.length ?
				call.arguments[i].type === "Identifier" &&
				(call.arguments[i] as { name: string }).name === param.name
			:	!scopes!.bindingsById.get(param)?.references.length)
	)

// a function written as another is, reading what that reads, is that one, as
// content can differ below what a traversal reads: a Transform writing defaults
// doesn't read its unit's bounds. Its readers may then be written alike in turn.
// A function holding properties keeps them to itself
const mergeEqualFunctions: UnitsPass = ({ code, program, scopes }, s) => {
	const firstByText = new Map<string, Binding>()
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration" || statement.kind !== "const")
			continue
		for (const { id, init } of statement.declarations) {
			const binding = scopes.bindingsById.get(id)
			if (
				!binding ||
				!init ||
				!isFunctionExpression(init) ||
				binding.references.some(
					({ id }) =>
						id.parent?.type === "MemberExpression" && id.parent.object === id
				)
			)
				continue
			const text = textOfFunction(code, init, binding)
			const first = firstByText.get(text)
			if (!first) firstByText.set(text, binding)
			else renameReferences(s, binding, first.name)
		}
	}
}

// its text without what a build's passes annotate apart, and reading itself as itself
const textOfFunction = (code: string, fn: Node, binding: Binding): string => {
	let text = ""
	let at = fn.start
	const own = binding.references
		.filter(({ id }) => fn.start <= id.start && id.end <= fn.end)
		.sort((l, r) => l.id.start - r.id.start)
	for (const { id } of own) {
		text += `${code.slice(at, id.start)}\0`
		at = id.end
	}
	return (text + code.slice(at, fn.end)).replace(noInlineAnnotation, "")
}

const noInlineAnnotation = /\/\* @__NOINLINE__ \*\/ /g

// an array's element read where it's written is that element, and a value read
// from a function called where it's declared is that value, since what its
// annotation told a bundler has been decided
const readPartsDirectly: UnitsPass = ({ code, program }, s) => {
	walk(program, node => {
		if (
			node.type !== "MemberExpression" ||
			!node.computed ||
			node.object.type !== "ArrayExpression" ||
			node.property.type !== "Literal" ||
			typeof node.property.value !== "number" ||
			!node.object.elements.every(element => element?.type === "Identifier")
		)
			return true
		const element = node.object.elements[node.property.value] as {
			name: string
		}
		s.overwrite(node.start, node.end, element.name)
		return false
	})
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") continue
		for (const { init } of statement.declarations) {
			if (
				init?.type !== "CallExpression" ||
				init.arguments.length ||
				init.callee.type !== "ArrowFunctionExpression" ||
				init.callee.params.length ||
				init.callee.body.type === "BlockStatement"
			)
				continue
			const { body } = init.callee
			s.overwrite(init.start, init.end, code.slice(body.start, body.end))
		}
	}
}

// V8 parses a function declared for a sixth less than a constant holding it, and
// a call reads it without checking it's been initialized
const functionsDeclared = (body: string): string => {
	const { program } = parseUnits(body)
	const s = new MagicString(body)
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration" || statement.kind !== "const")
			continue
		const { declarations } = statement
		if (!declarations.some(declaresFunction)) continue
		s.overwrite(
			statement.start,
			statement.end,
			declarations
				.map(declarator =>
					declaresFunction(declarator) ?
						`function ${(declarator.id as { name: string }).name}${body.slice(
							declarator.init!.start + "function".length,
							declarator.init!.end
						)}`
					:	`const ${body.slice(declarator.start, declarator.end)}`
				)
				.join("\n")
		)
	}
	return s.toString()
}

const declaresFunction = ({ id, init }: VariableDeclarator): boolean =>
	id.type === "Identifier" && !!init && isPlainFunction(init)

// a function expression that neither names itself nor is async or a generator
const isPlainFunction = (
	node: Node
): node is Node & { type: "FunctionExpression"; body: Node } =>
	node.type === "FunctionExpression" &&
	!node.id &&
	!!node.body &&
	!node.async &&
	!node.generator

interface FailingCall {
	callee: Span
	/** what the call is on, passed first where it's the errors */
	on: string | undefined
	first: Span
	/** span of constant arguments to remove from each call site */
	literals: Span
	/** minimum byte savings required for this group */
	minSaved: number
	/** effective per-call saved bytes */
	savedPerCall: number
}

const isConstantFailureArg = (arg: Node): boolean =>
	arg.type === "Literal" ||
	(arg.type === "Identifier" && arg.name === "undefined") ||
	(arg.type === "UnaryExpression" &&
		((arg.operator === "void" && arg.argument.type === "Literal") ||
			(arg.operator === "-" &&
				arg.argument.type === "Literal" &&
				typeof arg.argument.value === "number"))) ||
	(arg.type === "MemberExpression" &&
		!arg.computed &&
		arg.object.type === "Identifier" &&
		arg.object.name === "runtime" &&
		arg.property.type === "Identifier")

interface MessagedApply {
	id: Node & { type: "Identifier"; name: string }
	binding: Binding
	init: FunctionExpressionNode
	p0: string
	p1: string
	msgParam: string
	msg: string | undefined
	msgRaw: string | undefined
	calls: (Node & { type: "CallExpression" })[]
	templateBody: string
}

const isSafeUnmessagedRef = (ref: Reference, bodyLength: number): boolean => {
	const id = ref.id
	const parent = id.parent
	if (!parent) return false
	if (parent.type === "ArrayExpression" && id.start > bodyLength) return true
	if (parent.type !== "CallExpression") return false
	if (parent.arguments.some(arg => arg.type === "SpreadElement")) return false
	if (parent.callee === id) return parent.arguments.length === 2
	if (
		parent.callee.type === "MemberExpression" &&
		!parent.callee.computed &&
		parent.callee.property.type === "Identifier"
	) {
		const prop = parent.callee.property.name
		if (prop === "_k" && parent.arguments[0] === id)
			return parent.arguments.length <= 4
		if (
			parent.callee.object.type === "Identifier" &&
			parent.callee.object.name === "runtime"
		) {
			if (prop === "optKey" && parent.arguments[1] === id)
				return parent.arguments.length === 4
			if (prop === "optKeyBy" && parent.arguments[2] === id)
				return parent.arguments.length === 5
			if (prop === "reqKeyBy" && parent.arguments[2] === id)
				return parent.arguments.length === 6
		}
	}
	return false
}

// deduplicates leaf Apply functions that differ only by a single custom message
// string literal, passing that message as a third parameter through _k / optKey
// / optKeyBy / reqKeyBy, and hoists repeated message literals in singletons
const shareMessagedApplies =
	(writesArrows: boolean): UnitsPass =>
	({ code, program, scopes }, s, body) => {
		const messagedByKey = new Map<string, MessagedApply[]>()
		const unmessagedByKey = new Map<string, MessagedApply>()
		for (const statement of program.body as Node[]) {
			if (
				statement.type !== "VariableDeclaration" ||
				statement.kind !== "const"
			)
				continue
			for (const { id, init } of statement.declarations) {
				if (
					id.type !== "Identifier" ||
					!applyName.test(id.name) ||
					!init ||
					!isFunctionExpression(init) ||
					init.async ||
					init.params.length !== 2 ||
					init.params[0].type !== "Identifier" ||
					init.params[1].type !== "Identifier" ||
					init.body.type !== "BlockStatement"
				)
					continue
				const binding = scopes.bindingsById.get(id)
				if (!binding || !binding.references.length) continue
				const p0 = init.params[0].name
				const p1 = init.params[1].name
				const fourArgs: (Node & { type: "CallExpression" })[] = []
				const threeArgs: (Node & { type: "CallExpression" })[] = []
				let disqualified = false
				walk(init.body, node => {
					if (disqualified) return false
					if (
						node !== init &&
						(isFunctionExpression(node) || node.type === "FunctionDeclaration")
					)
						return false
					if (node.type !== "CallExpression") return true
					if (
						node.callee.type === "MemberExpression" &&
						!node.callee.computed &&
						node.callee.property.type === "Identifier"
					) {
						const prop = node.callee.property.name
						if (
							prop === "_k" ||
							prop === "optKey" ||
							prop === "optKeyBy" ||
							prop === "reqKeyBy" ||
							prop === "failsSite" ||
							prop === "failsKeySite"
						) {
							disqualified = true
							return false
						}
						if (
							prop === "_e" &&
							node.callee.object.type === "Identifier" &&
							node.callee.object.name === p1
						) {
							if (node.arguments.some(arg => arg.type === "SpreadElement")) {
								disqualified = true
								return false
							}
							if (node.arguments.length === 4) {
								const arg3 = node.arguments[3]
								if (arg3.type === "Literal" && typeof arg3.value === "string")
									fourArgs.push(node)
								else {
									disqualified = true
									return false
								}
							} else if (node.arguments.length === 3) threeArgs.push(node)
							else {
								disqualified = true
								return false
							}
						}
					}
					return true
				})
				if (disqualified) continue
				const fnTextNoStrings = code
					.slice(init.start, init.end)
					.replace(/"(?:[^"\\]|\\.)*"/g, '""')
				const bodyText = code.slice(init.body.start, init.body.end)
				const base = init.body.start
				const pickParam = () => {
					let candidate = "m"
					let n = 0
					while (new RegExp(`\\b${candidate}\\b`).test(fnTextNoStrings))
						candidate = `_m${n++}`
					return candidate
				}
				if (fourArgs.length > 0) {
					const msg = (fourArgs[0].arguments[3] as { value: string }).value
					if (
						msg.length < 4 ||
						!fourArgs.every(
							call => (call.arguments[3] as { value: string }).value === msg
						)
					)
						continue
					const msgParam = pickParam()
					let templateBody = ""
					let cursor = 0
					for (const call of fourArgs) {
						const arg3 = call.arguments[3]
						templateBody += bodyText.slice(cursor, arg3.start - base) + msgParam
						cursor = arg3.end - base
					}
					templateBody += bodyText.slice(cursor)
					const key = `(${p0}, ${p1}, ${msgParam}) ${templateBody}`
					pushTo(messagedByKey, key, {
						id,
						binding,
						init,
						p0,
						p1,
						msgParam,
						msg,
						msgRaw: JSON.stringify(msg),
						calls: fourArgs,
						templateBody
					})
				} else if (threeArgs.length > 0) {
					if (
						!binding.references.every(ref =>
							isSafeUnmessagedRef(ref, body.length)
						)
					)
						continue
					const msgParam = pickParam()
					let templateBody = ""
					let cursor = 0
					for (const call of threeArgs) {
						const arg2 = call.arguments[2]
						templateBody +=
							bodyText.slice(cursor, arg2.end - base) + `, ${msgParam}`
						cursor = arg2.end - base
					}
					templateBody += bodyText.slice(cursor)
					const key = `(${p0}, ${p1}, ${msgParam}) ${templateBody}`
					if (!unmessagedByKey.has(key)) {
						unmessagedByKey.set(key, {
							id,
							binding,
							init,
							p0,
							p1,
							msgParam,
							msg: undefined,
							msgRaw: undefined,
							calls: threeArgs,
							templateBody
						})
					}
				}
			}
		}

		const declarations: string[] = []
		for (const [key, entries] of messagedByKey) {
			const unmessaged = unmessagedByKey.get(key)
			if (entries.length >= 2 || (entries.length === 1 && unmessaged)) {
				const sample = entries[0]
				let sharedName: string
				if (unmessaged) {
					sharedName = unmessaged.id.name
					s.appendRight(
						unmessaged.init.params[1].end,
						`, ${unmessaged.msgParam}`
					)
					for (const call of unmessaged.calls)
						s.appendRight(call.arguments[2].end, `, ${unmessaged.msgParam}`)
				} else {
					sharedName = nameFreeIn(code, `applyM${declarations.length}`)
					declarations.push(
						writesArrows ?
							`const ${sharedName} = (${sample.p0}, ${sample.p1}, ${sample.msgParam}) => ${sample.templateBody}\n`
						:	`const ${sharedName} = function (${sample.p0}, ${sample.p1}, ${sample.msgParam}) ${sample.templateBody}\n`
					)
				}
				for (const entry of entries) {
					let needsWrapper = false
					for (const ref of entry.binding.references) {
						const id = ref.id
						const parent = id.parent
						if (
							parent?.type === "CallExpression" &&
							parent.callee.type === "MemberExpression" &&
							!parent.callee.computed &&
							parent.callee.property.type === "Identifier" &&
							!parent.arguments.some(arg => arg.type === "SpreadElement")
						) {
							const prop = parent.callee.property.name
							const onRuntime =
								parent.callee.object.type === "Identifier" &&
								parent.callee.object.name === "runtime"
							if (
								prop === "_k" &&
								parent.arguments[0] === id &&
								parent.arguments.length === 5 &&
								parent.arguments[4].type === "Literal" &&
								parent.arguments[4].value === entry.msg
							) {
								const ctxName = code.slice(
									parent.callee.object.start,
									parent.callee.object.end
								)
								const expectedText = code.slice(
									parent.arguments[3].start,
									parent.arguments[3].end
								)
								s.overwrite(
									parent.callee.start,
									parent.callee.end,
									"runtime.reqKeyM"
								)
								s.overwrite(id.start, id.end, `${ctxName}, ${sharedName}`)
								s.overwrite(
									parent.arguments[3].start,
									parent.arguments[4].end,
									`${entry.msgRaw}, ${expectedText}`
								)
								continue
							}
							if (
								onRuntime &&
								prop === "optKey" &&
								parent.arguments[1] === id &&
								parent.arguments.length === 4
							) {
								s.overwrite(
									parent.callee.property.start,
									parent.callee.property.end,
									"optKeyM"
								)
								s.overwrite(id.start, id.end, sharedName)
								s.appendRight(parent.arguments[3].end, `, ${entry.msgRaw}`)
								continue
							}
							if (
								onRuntime &&
								prop === "optKeyBy" &&
								parent.arguments[2] === id &&
								parent.arguments.length === 5
							) {
								s.overwrite(
									parent.callee.property.start,
									parent.callee.property.end,
									"optKeyByM"
								)
								s.overwrite(id.start, id.end, sharedName)
								s.appendRight(parent.arguments[4].end, `, ${entry.msgRaw}`)
								continue
							}
							if (
								onRuntime &&
								prop === "reqKeyByM" &&
								parent.arguments[2] === id &&
								parent.arguments.length === 7 &&
								parent.arguments[5].type === "Literal" &&
								parent.arguments[5].value === entry.msg
							) {
								s.overwrite(id.start, id.end, sharedName)
								continue
							}
						}
						needsWrapper = true
					}
					if (needsWrapper) {
						s.overwrite(
							entry.init.start,
							entry.init.end,
							writesArrows ?
								`(${entry.p0}, ${entry.p1}) => ${sharedName}(${entry.p0}, ${entry.p1}, ${entry.msgRaw})`
							:	`function (${entry.p0}, ${entry.p1}) { return ${sharedName}(${entry.p0}, ${entry.p1}, ${entry.msgRaw}) }`
						)
					}
				}
			} else {
				const entry = entries[0]
				if (
					entry.calls.length >= 2 &&
					(entry.calls.length - 1) * entry.msgRaw!.length > 14
				) {
					s.appendRight(
						entry.init.body.start + 1,
						` const ${entry.msgParam} = ${entry.msgRaw};`
					)
					for (const call of entry.calls) {
						s.overwrite(
							call.arguments[3].start,
							call.arguments[3].end,
							entry.msgParam
						)
					}
				}
			}
		}
		if (declarations.length) s.prependRight(0, declarations.join(""))
		return true
	}

// what fails is written as literals where it fails, as gzip writes its text's
// repeats in fewer bytes than a name. Literals whose repeats are bytes enough
// are written once, in a function each failure calls, so the text a load parses
// shrinks. Nothing runs as the program loads, and only a failing call pays for
// the frame
const shareFailuresAs =
	(writesArrows: boolean): UnitsPass =>
	({ code, program, scopes }, s) => {
		// by the call each would share, then its parameters
		const callsByShared = new Map<string, FailingCall[]>()
		const paramsByShared = new Map<string, string>()
		walk(program, node => {
			if (
				node.type !== "CallExpression" ||
				node.callee.type !== "MemberExpression" ||
				node.callee.object.type !== "Identifier" ||
				node.callee.property.type !== "Identifier"
			)
				return true
			const fails = node.callee.property.name
			const onRuntime = node.callee.object.name === "runtime"
			const args = node.arguments
			if (onRuntime && (fails === "failsSite" || fails === "failsKeySite")) {
				const expectedLen = fails === "failsSite" ? 3 : 4
				if (
					args.length === expectedLen &&
					!args.some(arg => arg.type === "SpreadElement")
				) {
					const siteArg = args[1]
					const isConstSite =
						(siteArg.type === "Identifier" &&
							scopes.byId.get(siteArg)?.binding?.scope === scopes.root &&
							scopes.byId.get(siteArg)?.binding?.kind === "const") ||
						isClosedConstant(siteArg)
					if (isConstSite) {
						const siteText = code.slice(siteArg.start, siteArg.end)
						const params =
							fails === "failsSite" ? "ctx, data" : "ctx, data, key"
						const shared =
							fails === "failsSite" ?
								`runtime.failsSite(ctx, ${siteText}, data)`
							:	`runtime.failsKeySite(ctx, ${siteText}, data, key)`
						paramsByShared.set(shared, params)
						const isIdent = siteArg.type === "Identifier"
						const literals = { start: args[0].end, end: siteArg.end }
						pushTo(callsByShared, shared, {
							callee: node.callee,
							on: undefined,
							first: args[0],
							literals,
							minSaved: isIdent ? 64 : minSavedByShared,
							savedPerCall: isIdent ? 3 : literals.end - literals.start
						})
					}
				}
				return true
			}
			const passed = (onRuntime ? passedToFailing : passedToErrors).get(fails)
			if (
				!passed ||
				args.length <= passed.length ||
				args.some(
					(arg, i) =>
						arg.type === "SpreadElement" ||
						(i >= passed.length && !isConstantFailureArg(arg))
				)
			)
				return true
			const literals = {
				start: args[passed.length - 1].end,
				end: args[args.length - 1].end
			}
			const shared = `${onRuntime ? "runtime" : "ctx"}.${fails}(${passed.join(", ")}${code.slice(literals.start, literals.end)})`
			paramsByShared.set(
				shared,
				(onRuntime ? passed : ["ctx", ...passed]).join(", ")
			)
			pushTo(callsByShared, shared, {
				callee: node.callee,
				on: onRuntime ? undefined : node.callee.object.name,
				first: args[0],
				literals,
				minSaved: minSavedByShared,
				savedPerCall: literals.end - literals.start
			})
			// an Apply a key is entered by may be written where it's passed
			return true
		})
		const declarations: string[] = []
		for (const [shared, calls] of callsByShared) {
			const { minSaved, savedPerCall } = calls[0]
			if ((calls.length - 1) * savedPerCall < minSaved) continue
			const name = nameFreeIn(code, `fails${declarations.length}`)
			const params = paramsByShared.get(shared)!
			declarations.push(
				writesArrows ?
					`const ${name} = (${params}) => ${shared}\n`
				:	`const ${name} = function (${params}) { return ${shared} }\n`
			)
			for (const { callee, on, first, literals } of calls) {
				s.overwrite(callee.start, callee.end, name)
				if (on) s.appendLeft(first.start, `${on}, `)
				s.remove(literals.start, literals.end)
			}
		}
		if (declarations.length) s.prependRight(0, declarations.join(""))
		return true
	}

// what a call failing as literals passes of its own before them: the errors'
// methods, and the runtime's functions taking the errors first
const passedToErrors = new Map([
	["_e", ["data"]],
	["_k", ["apply", "data", "key"]]
])

const passedToFailing = new Map([
	["failsKey", ["ctx", "data", "key"]],
	["failsVal", ["ctx", "data", "key"]],
	["failsWith", ["ctx", "data"]],
	["failsKeyWith", ["ctx", "data", "key"]],
	["failsIn", ["ctx", "apply", "data", "key"]],
	["reqKeyBy", ["ctx", "allows", "apply", "data", "key"]],
	["reqKeyM", ["ctx", "apply", "data", "key", "message"]],
	["reqKeyByM", ["ctx", "allows", "apply", "data", "key", "message"]],
	["applyPred", ["ctx", "predicate", "data"]],
	["enumKey", ["ctx", "data", "key"]]
])

// the bytes of literals a function must save to be written. esbuild default,
// min / gz (B), sharing none, what saves 384, 768 and 1536: 92 Types 77147 /
// 11838, 73377 / 11855, 74586 / 11838, 75352 / 11820; 1012 617274 / 42964,
// 543642 / 42366, 548454 / 42381, 561099 / 42400. shop's 28 keys missing "a
// string" save 297, and shared cost it 5 B of gz (min -282)
const minSavedByShared = 384

// an Apply opens by checking data is an object, in a program of objects the text
// it most repeats. Hot on a rejected call, V8 inlines each call as it read the text
const shareObjectChecks: UnitsPass = ({ code, program }, s) => {
	// each with what it returns where it fails, if it's a statement returning
	const checks: [start: number, text: string, fails: string | undefined][] = []
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") continue
		for (const { id, init } of statement.declarations) {
			if (
				!init ||
				!isFunctionExpression(init) ||
				!applyName.test((id as { name?: string }).name ?? "")
			)
				continue
			for (const check of code
				.slice(init.start, init.end)
				.matchAll(objectCheck))
				checks.push([init.start + check.index, check[0], check[1]])
		}
	}
	const isObject = nameFreeIn(code, "isObjectData")
	const notObject = nameFreeIn(code, "notObjectData")
	const fails = checks.find(check => check[2])?.[2]
	const helpers = `const ${isObject} = function (data) { return data instanceof Object || Object(data) === data }\n${
		fails ?
			`const ${notObject} = function (data, ctx) { return ${fails} }\n`
		:	""
	}`
	const calls = checks.map(([, , fails]) =>
		fails ?
			`if (!${isObject}(data)) return ${notObject}(data, ctx)`
		:	`${isObject}(data)`
	)
	if (
		minifiedLengthOf(helpers + calls.join("")) >=
		minifiedLengthOf(checks.map(([, text]) => text).join(""))
	)
		return true
	for (const [i, [start, text]] of checks.entries())
		s.overwrite(start, start + text.length, calls[i])
	s.prependRight(0, helpers)
	return true
}

// arrows are shorter than function expressions and gzip smaller, and V8 reads
// them in full where a function holds them. That costs about 47 instructions a
// byte of this text (6394 bytes cost 0.3M, 33745 cost 1.6M), so under half a
// million the bytes are worth more
const minLazyText = 12_000

const functionsAsArrows: UnitsPass = ({ code, program }, s) => {
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") continue
		for (const { init } of statement.declarations) {
			if (!init || !isPlainFunction(init)) continue
			let readsOwn = false
			walk(init, node => {
				if (
					node.type === "ThisExpression" ||
					(node.type === "Identifier" && node.name === "arguments")
				)
					readsOwn = true
				return !readsOwn
			})
			if (readsOwn) continue
			s.overwrite(
				init.start,
				init.body.start,
				`${code.slice(init.start + "function".length, init.body.start).trim()} => `
			)
		}
	}
	return true
}

const applyName = /Apply(?:\$\d+)?$/

const objectCheck =
	/if \(!\(\(data instanceof Object \|\| Object\(data\) === data\)\)\) {\s*return (!ctx\._e\(data, "domain", "an object"\));?\s*}|\(data instanceof Object \|\| Object\(data\) === data\)/g

const nameFreeIn = (code: string, name: string): string =>
	code.includes(name) ? nameFreeIn(code, `${name}_`) : name

// a bundler drops only a module's unread declarations, not a function's
const dropUnread: UnitsPass = ({ code, program, scopes }, s, body) => {
	const dropped: Node[] = []
	// dropped once nothing reads them
	const droppable: Binding[] = []
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") continue
		const { declarations } = statement
		const unread = declarations.map(declarator => {
			const binding = scopes.bindingsById.get(declarator.id)
			if (
				!binding ||
				(declarator.init && !isPureExpression(declarator.init, code))
			)
				return false
			if (binding.references.length) {
				droppable.push(binding)
				return false
			}
			// a name declared again is bound by its next declaration
			if (binding.writes.length) droppable.push(binding)
			dropped.push(declarator)
			return true
		})
		if (unread.every(Boolean))
			s.remove(statement.start, statementEndIn(body, statement))
		else if (unread.some(Boolean)) {
			const kept = declarations.filter((_, i) => !unread[i])
			s.overwrite(
				statement.start,
				statementEndIn(body, statement),
				`${statement.kind} ${kept.map(d => code.slice(d.start, d.end)).join(", ")}`
			)
		}
	}
	// settled unless a declaration was read only by those dropped
	const isDropped = spansContaining(dropped)
	return !droppable.some(binding =>
		binding.references.every(({ id }) => isDropped(id))
	)
}

const pureAnnotation = /^\s*[#@]__PURE__\s*$/

const stripPureAnnotations = (source: string, annotations: readonly Span[]) => {
	let next = 0
	return (start: number, end: number): string => {
		while (next < annotations.length && annotations[next].start < start) next++
		let text = ""
		for (; next < annotations.length && annotations[next].end <= end; next++) {
			text += source.slice(start, annotations[next].start)
			start = annotations[next].end
		}
		return text + source.slice(start, end)
	}
}

const gzipSortKeyOf = (text: string): string =>
	text
		.replace(noInlineAnnotation, "")
		.replace(pureCommentRe, "")
		.replace(identTokenRe, token => (unitNameTest.test(token) ? "_" : token))

const isClosedConstant = (node: Node): boolean => {
	node = unwrapExpression(node)
	switch (node.type) {
		case "Literal":
			return true
		case "Identifier":
			return node.name === "undefined"
		case "UnaryExpression":
			return (
				(node.operator === "void" ||
					node.operator === "-" ||
					node.operator === "+") &&
				isClosedConstant(node.argument)
			)
		case "ArrayExpression":
			return node.elements.every(
				e => !e || (e.type !== "SpreadElement" && isClosedConstant(e))
			)
		case "ObjectExpression":
			return node.properties.every(
				p =>
					p.type === "Property" &&
					(!p.computed || p.key.type === "Literal") &&
					isClosedConstant(p.value)
			)
	}
	return false
}

const restKindOf = (node: Node): string => {
	node = unwrapExpression(node)
	if (node.type === "Literal") {
		if ("regex" in node && node.regex) return "0"
		return typeof node.value === "string" ? "1" : "2"
	}
	if (node.type === "ArrayExpression") return "3"
	if (node.type === "ObjectExpression") return "4"
	return "5"
}

// functions first and beside those like them, so gzip finds their repeats,
// where there are enough to pay; co-sorts pure elements of written.returned
// with their destructured names, and strips pure annotations as a bundler keeps
// the calls anyway and oxc's minifier keeps their bytes
const inGzipOrder = (
	written: WrittenUnits,
	read?: string[],
	pureReturned?: boolean[]
): WrittenUnits => {
	const { body, returned } = written
	const { program, comments } = parseUnits(body)
	const annotations = comments.filter(comment =>
		pureAnnotation.test(comment.value)
	)
	const textOf = stripPureAnnotations(body, annotations)
	const functions: [key: string, text: string][] = []
	const closedRest: [key: string, text: string][] = []
	const rest: string[] = []
	for (const statement of program.body as Node[]) {
		if (statement.type !== "VariableDeclaration") {
			rest.push(textOf(statement.start, statement.end))
			continue
		}
		for (const declarator of statement.declarations) {
			const text = `${statement.kind} ${textOf(declarator.start, declarator.end)}`
			const { init } = declarator
			if (init && isFunctionExpression(init))
				functions.push([gzipSortKeyOf(body.slice(init.start, init.end)), text])
			else if (statement.kind === "const" && init && isClosedConstant(init)) {
				closedRest.push([
					`${restKindOf(init)}\0${gzipSortKeyOf(body.slice(init.start, init.end))}`,
					text
				])
			} else rest.push(text)
		}
	}
	// parse returned expression to count functions inside single-use validators
	// inlined by writtenWhereRead and co-sort pure returned array elements
	const wrapped = `(${returned})`
	const parsedReturned = parseUnits(wrapped)
	const returnedAnnotations = parsedReturned.comments.filter(comment =>
		pureAnnotation.test(comment.value)
	)
	const returnedTextOf = stripPureAnnotations(wrapped, returnedAnnotations)
	let returnedFunctions = 0
	walk(parsedReturned.program, node => {
		if (isFunctionExpression(node)) returnedFunctions++
		return true
	})
	const totalFunctions = functions.length + returnedFunctions
	if (totalFunctions < minSortedFunctions) {
		return {
			body: stripPureAnnotations(body, annotations)(0, body.length),
			returned: stripPureAnnotations(wrapped, returnedAnnotations)(
				1,
				wrapped.length - 1
			),
			read
		}
	}
	const cmpKey = ([l]: [string, unknown], [r]: [string, unknown]) =>
		l < r ? -1
		: l > r ? 1
		: 0
	functions.sort(cmpKey)
	closedRest.sort(cmpKey)
	const sortedBody = [
		...functions.map(([, text]) => text),
		...closedRest.map(([, text]) => text),
		...rest
	].join("\n")
	// co-sort (read[i], element[i]) pairs across contiguous runs of pure elements
	const stmt = parsedReturned.program.body[0] as Node | undefined
	const array =
		(
			stmt?.type === "ExpressionStatement" &&
			stmt.expression.type === "ArrayExpression"
		) ?
			stmt.expression
		:	undefined
	if (!read || !array || array.elements.length !== read.length) {
		return {
			body: sortedBody,
			returned: stripPureAnnotations(wrapped, returnedAnnotations)(
				1,
				wrapped.length - 1
			),
			read
		}
	}
	const elements = array.elements as (Node | null)[]
	const pureFlags =
		pureReturned && pureReturned.length === elements.length ?
			pureReturned
		:	elements.map(
				el =>
					!!el && el.type !== "SpreadElement" && isPureExpression(el, wrapped)
			)
	const elementTexts = elements.map(el =>
		el ? returnedTextOf(el.start, el.end) : ""
	)
	const sortedRead = [...read]
	const sortedElements = [...elementTexts]
	for (let i = 0; i < elements.length;) {
		if (!pureFlags[i]) {
			i++
			continue
		}
		let j = i
		while (j < elements.length && pureFlags[j]) j++
		if (j - i > 1) {
			const slice: [key: string, idx: number][] = []
			for (let k = i; k < j; k++)
				slice.push([gzipSortKeyOf(elementTexts[k]), k])
			slice.sort((l, r) =>
				l[0] < r[0] ? -1
				: l[0] > r[0] ? 1
				: l[1] - r[1]
			)
			for (let k = 0; k < slice.length; k++) {
				const srcIdx = slice[k][1]
				sortedRead[i + k] = read[srcIdx]
				sortedElements[i + k] = elementTexts[srcIdx]
			}
		}
		i = j
	}
	return {
		body: sortedBody,
		returned: `[${sortedElements.join(", ")}]`,
		read: sortedRead
	}
}

const minSortedFunctions = 32

const pureCommentRe = /\/\* @__PURE__ \*\/ /g

const runtimeMember = /^runtime\.\w+$/

const primitive =
	/^(?:\d[\d+.e]*|"(?:[^\n"\\]|\\.)*"|true|false|null|undefined)$/

const identTokenRe = /\b[\w$]+\b/g

const unitNameTest =
	/(?:R\d+|Allows|Apply|Transform)(?:\$\d+)?$|^(?:fails\d+|(?:literal|site|regex|hole)[0-9a-z]+)(?:\$\d+)?$/

const declarationOf = (
	statement: Node,
	scopes: ModuleScopes,
	templates: Map<string, number>,
	created: ReadonlySet<string>
): Declaration => {
	const { id, init } = (
		statement as Extract<Node, { type: "VariableDeclaration" }>
	).declarations[0]
	const name = (id as { name: string }).name
	const node = statement
	switch (init!.type) {
		case "ArrayExpression":
			if (
				init!.elements.length &&
				init!.elements.every(
					e =>
						e?.type === "ArrowFunctionExpression" ||
						e?.type === "FunctionExpression"
				)
			)
				return { kind: "array", name, node, array: init! }
			break
		case "ArrowFunctionExpression":
		case "FunctionExpression": {
			const length = returnedLengthOf(init!)
			if (length) templates.set(name, length)
			break
		}
		case "CallExpression": {
			const callee = init!.callee
			if (callee.type === "Identifier") {
				const length = templates.get(callee.name)
				if (length) return { kind: "templateCall", name, node, id, length }
			} else if (
				callee.type === "ArrowFunctionExpression" &&
				isFactory(init!, callee, scopes, created.has(name))
			) {
				// e.g. a template called once, inlined as its call's function
				const names =
					id.type === "ArrayPattern" ?
						id.elements.map(e => (e?.type === "Identifier" ? e.name : ""))
					:	undefined
				if (!names || namesReturnedLocals(names, callee, scopes)) {
					return {
						kind: "factory",
						name: names ? names.join(", ") : name,
						node,
						call: init!,
						fn: callee,
						returnsValue: created.has(name),
						names
					}
				}
			}
		}
	}
	return { kind: "value", name, node }
}

// a template called once becomes its call's function, flattened as a factory
const withTemplatesInlined = (
	code: string
): { code: string; names: string[] } | undefined => {
	const { program, errors } = parseUnits(code)
	if (errors.length) return
	const scopes = new ModuleScopes(program)
	const s = new MagicString(code)
	const names: string[] = []
	for (const statement of program.body as Node[]) {
		if (
			statement.type !== "VariableDeclaration" ||
			statement.declarations.length !== 1
		)
			continue
		const { id, init: fn } = statement.declarations[0]
		if (fn?.type !== "ArrowFunctionExpression" || !returnedLengthOf(fn))
			continue
		const references = scopes.bindingsById.get(id)?.references ?? []
		const callee = references[0]?.id
		const call = callee?.parent
		const declarator = call?.parent
		if (
			references.length === 1 &&
			call?.type === "CallExpression" &&
			call.callee === callee &&
			declarator?.type === "VariableDeclarator" &&
			declarator.init === call &&
			(declarator.id.type === "Identifier" ||
				declarator.id.type === "ArrayPattern") &&
			statementOf(declarator).parent?.type === "Program"
		) {
			s.overwrite(callee.start, callee.end, `(${code.slice(fn.start, fn.end)})`)
			s.remove(statement.start, statement.end)
			names.push((id as { name: string }).name)
		}
	}
	return { code: s.toString(), names }
}

const namesReturnedLocals = (
	names: string[],
	fn: Arrow,
	scopes: ModuleScopes
): boolean => {
	if (!names.every(Boolean) || names.length !== returnedLengthOf(fn))
		return false
	const body = (fn.body as Block).body
	const returned = (body[body.length - 1] as Return).argument as ArrayLiteral
	const bindings = returned.elements.map(
		e => scopes.byId.get(e as never)?.binding
	)
	return (
		new Set(bindings).size === bindings.length &&
		bindings.every(binding => binding?.scope.node === fn)
	)
}

const returnedLengthOf = (fn: Node): number | undefined => {
	if (
		(fn.type !== "ArrowFunctionExpression" &&
			fn.type !== "FunctionExpression") ||
		fn.body?.type !== "BlockStatement"
	)
		return
	const returned = fn.body.body[fn.body.body.length - 1] as Node | undefined
	if (
		returned?.type !== "ReturnStatement" ||
		returned.argument?.type !== "ArrayExpression" ||
		!returned.argument.elements.every(e => e?.type === "Identifier")
	)
		return
	return returned.argument.elements.length
}

const isFactory = (
	call: Call,
	fn: Arrow,
	scopes: ModuleScopes,
	returnsValue: boolean
): boolean => {
	if (fn.async || (!returnsValue && !returnedLengthOf(fn))) return false
	let params = fn.params as Node[]
	const rest = params[params.length - 1] as Node | undefined
	if (rest?.type === "RestElement") {
		if (scopes.bindingsById.get(rest.argument)?.references.length) return false
		params = params.slice(0, -1)
	}
	if (call.arguments.length !== params.length) return false
	const isFlat = params.every((param, i) => {
		const arg = call.arguments[i]
		if (arg.type === "SpreadElement") return false
		if (param.type === "Identifier") return true
		return (
			param.type === "ObjectPattern" &&
			arg.type === "Identifier" &&
			param.properties.every(
				p =>
					p.type === "Property" &&
					!p.computed &&
					p.key.type === "Literal" &&
					typeof p.key.value === "number" &&
					p.value.type === "Identifier"
			)
		)
	})
	if (!isFlat) return false
	// its body runs as the function's, so it can return only at its end
	let returns = 0
	walk(fn.body, node => {
		if (node.type === "ReturnStatement") returns++
		return node === fn.body || !isFunction(node)
	})
	return returns === 1
}

const isFunction = (node: Node) =>
	node.type === "ArrowFunctionExpression" ||
	node.type === "FunctionExpression" ||
	node.type === "FunctionDeclaration" ||
	node.type === "ClassExpression" ||
	node.type === "ClassDeclaration"

// a token can't run across the text between two spans
const spansContaining = (
	spans: readonly Span[]
): ((token: Span) => boolean) => {
	const union: Span[] = []
	for (const span of [...spans].sort((l, r) => l.start - r.start)) {
		const last = union[union.length - 1]
		if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
		else union.push({ start: span.start, end: span.end })
	}
	return token => {
		let low = 0
		let high = union.length - 1
		while (low <= high) {
			const mid = (low + high) >> 1
			if (union[mid].end < token.end) low = mid + 1
			else if (union[mid].start > token.start) high = mid - 1
			else return true
		}
		return false
	}
}

const pushTo = <k, v>(map: Map<k, v[]>, key: k, value: v) => {
	const values = map.get(key)
	if (values) values.push(value)
	else map.set(key, [value])
}

// the comma separating two elements, past their parentheses and comments
const commaBetween = (
	code: string,
	start: number,
	end: number
): number | undefined => {
	for (let i = start; i < end; i++) {
		if (code[i] === ",") return i
		if (code.startsWith("/*", i)) i = code.indexOf("*/", i + 2) + 1
		else if (code.startsWith("//", i)) i = code.indexOf("\n", i)
	}
}
