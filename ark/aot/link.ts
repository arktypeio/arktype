import { cellPrefix } from "arktype/internal/standalone.ts"
import { hashOf } from "arktype/util"
import MagicString, { type SourceMap } from "magic-string"
import type {
	ArrowFunctionExpression,
	CallExpression,
	Function,
	MemberExpression,
	Node,
	Span
} from "oxc-parser"
import { mapToSource } from "./host.ts"
import { SourceModule } from "./module.ts"
import { typeDeclarationsNamed, writeImportsAhead } from "./output.ts"
import {
	exportNameOf,
	isWriteTarget,
	walk,
	type Binding,
	type Reference
} from "./scope.ts"

export interface LinkedSite {
	source: string
	code: string
}

export interface LinkedBundle {
	sites: Record<string, LinkedCode>
	modules: Record<string, string>
	// units that would be declared as their site's validator, were validators to expose allows
	unexposed: number
}

export interface LinkedCode {
	code: string
	map: SourceMap | undefined
}

export interface LinkOptions {
	exposesAllows?: boolean | undefined
	exposesCheck?: boolean | undefined
	// the bundle is one chunk, so its units may be one module
	isOneChunk?: boolean
	// its units are checkers, so what they call may be shared
	sharesChecks?: boolean
	// its validators are created from checkers, by functions much alike
	sharesCreators?: boolean
	// its chunks are many, so the units most of its modules read are one module
	sharesUnits?: boolean
}

interface LinkPass {
	// the last pass, which links units into the sites reading them
	intoSites: boolean
	exposesAllows?: boolean | undefined
	exposesCheck?: boolean | undefined
	// declares each validator its units can, not only those they read
	declaresEach?: boolean
}

// writes each checker read once where it's read; changed modules are renamed and the originals kept
export const linkBundle = (
	sites: Record<string, LinkedSite>,
	modules: Record<string, string>,
	{
		exposesAllows = false,
		exposesCheck = false,
		isOneChunk = false,
		sharesChecks = false,
		sharesCreators = false,
		sharesUnits = false
	}: LinkOptions = {}
): LinkedBundle | undefined => {
	const created = sharesCreators ? withOneCreator(modules) : modules
	let codes = sharesChecks ? withSharedChecks(created) : created
	const siteCodes = Object.fromEntries(
		Object.entries(sites).map(([id, site]) => [id, site.code])
	)
	// units into units until none is read once by another, then into sites
	for (let pass = 0; pass < maxPasses; pass++) {
		const linker = new Linker(codes, siteCodes, sites)
		if (!linker.link({ intoSites: false })) break
		codes = linker.codes()
	}
	const linker = new Linker(codes, siteCodes, sites)
	// sharing reads what's linked, where what each site creates is already declared
	linker.link({
		intoSites: true,
		exposesAllows,
		exposesCheck,
		declaresEach: isOneChunk && !sharesChecks
	})
	codes = linker.codes()
	// Each cell stays its own module, as a flat bundle's does: a module another
	// plugin rewrote is written apart from the link, so it sets the cell it
	// imports, which must be the one the module of units reads
	const cells = Object.fromEntries(
		Object.entries(codes).filter(([specifier]) =>
			specifier.startsWith(cellPrefix)
		)
	)
	const one =
		isOneChunk ?
			oneModuleOf(
				Object.fromEntries(
					Object.entries(codes).filter(([specifier]) => !(specifier in cells))
				),
				linker.siteTexts()
			)
		:	undefined
	const shared =
		sharesUnits && !one ? sharedModulesOf(codes, linker.siteTexts()) : undefined
	if (shared) codes = shared.codes
	if (!one) {
		codes = Object.fromEntries(
			Object.entries(codes).map(([k, v]) => [k, stripUnusedProbes(v, false)])
		)
	}
	const originals = shared ? { ...modules, ...shared.modules } : modules
	let renamed = one?.renamed
	if (!renamed && sharesUnits) {
		const read = withoutUnread(
			codes,
			linker.siteTexts(),
			shared?.declaredIn ?? {}
		)
		// units reading each other in a cycle can't be renamed once one changes
		renamed = renamedOf(read, originals)
		if (renamed) codes = read
	}
	renamed ??= renamedOf(codes, originals)
	if (!renamed) return
	// a site reads what a module declares from it, under whatever it's named
	for (const specifier in shared?.declaredIn) {
		const module = shared!.declaredIn[specifier]
		renamed[specifier] = renamed[module] ?? module
	}
	const linked: LinkedBundle = {
		sites: {},
		modules: {},
		unexposed: linker.unexposed
	}
	if (one) codes = { ...cells, [one.specifier]: one.code }
	for (const specifier in codes) {
		linked.modules[renamed[specifier] ?? specifier] = withRenamed(
			codes[specifier],
			renamed
		)
	}
	for (const [id, site] of linker.sites(renamed)) linked.sites[id] = site
	if (one) optimizeOneFailsIn(one.specifier, linked)
	return linked
}

const maxPasses = 8

interface OneModule {
	specifier: string
	code: string
	renamed: Record<string, string>
}

interface Declared {
	text: string
	// what it reads of the units, and whether eagerly rather than in a function
	reads: [name: string, isEager: boolean][]
}

interface Declarations {
	declared: Map<string, Declared>
	// each import of another package by its local name
	imported: Map<string, string>
	// statements run for their effect, like one reading the runtime's version
	statements: Set<string>
	// each name a unit exports, declared or imported
	exported: Set<string>
}

// one module of what the sites read, each after what it reads; a unit must
// declare or import what it reads by its export name
const oneModuleOf = (
	codes: Record<string, string>,
	siteTexts: string[]
): OneModule | undefined => {
	const declarations = declarationsOf(codes, true)
	if (!declarations) return
	const { declared, imported, statements } = declarations
	const reachable = new Set<string>()
	const queue: string[] = []
	const reach = (name: string): boolean => {
		if (reachable.has(name)) return true
		if (!declared.has(name)) return imported.has(name)
		reachable.add(name)
		queue.push(name)
		return true
	}
	const renamed: Record<string, string> = {}
	const exported: string[] = []
	const exportedSet = new Set<string>()
	for (const text of siteTexts) {
		for (const match of text.matchAll(siteImport)) {
			const [, names, specifier] = match
			if (!(specifier in codes)) continue
			renamed[specifier] = ""
			for (const name of names.split(",")) {
				const [read] = name.trim().split(/\s+as\s+/)
				if (!declared.has(read) || !reach(read)) return
				if (!exportedSet.has(read)) {
					exportedSet.add(read)
					exported.push(read)
				}
			}
		}
	}
	for (let i = 0; i < queue.length; i++)
		for (const [read] of declared.get(queue[i])!.reads) if (!reach(read)) return
	// a site reading a unit other than by a named import would read nothing
	for (const text of siteTexts) {
		for (const [, specifier] of text.matchAll(virtualSource))
			if (specifier in codes && !(specifier in renamed)) return
	}
	// collapse trivial `const A = B` aliases (e.g. from withOneCreator) before clustering
	// so aliased creators merge into one block and drop redundant identifiers
	const aliases = new Map<string, string>()
	for (const name of reachable) {
		const m = /^const ([\w$]+) = ([\w$]+)$/.exec(declared.get(name)!.text)
		if (m && m[1] === name && m[2] !== name && reachable.has(m[2]))
			aliases.set(name, m[2])
	}
	const resolveAlias = (name: string): string => {
		let cur = name
		const seen = new Set<string>()
		while (aliases.has(cur) && !seen.has(cur)) {
			seen.add(cur)
			cur = aliases.get(cur)!
		}
		return cur
	}
	if (aliases.size) {
		const aliasRe = new RegExp(
			`"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|(?<!\\.)\\b(${[...aliases.keys()].join("|")})\\b(?!\\s*:)`,
			"g"
		)
		for (const alias of aliases.keys()) reachable.delete(alias)
		for (const name of reachable) {
			const entry = declared.get(name)!
			if (!entry.reads.some(([read]) => aliases.has(read))) continue
			declared.set(name, {
				text: entry.text.replace(aliasRe, (match, id?: string) =>
					id ? resolveAlias(id) : match
				),
				reads: entry.reads.map(([read, isEager]) => [
					resolveAlias(read),
					isEager
				])
			})
		}
	}
	const order = clusteredOrderOf(declared, reachable)
	if (!order) return
	const exportList = exported.map(name => {
		const target = resolveAlias(name)
		return target === name ? name : `${target} as ${name}`
	})
	const code = dedupOneModule(
		stripUnusedProbes(
			[
				...imported.values(),
				...statements,
				...order.map(name => declared.get(name)!.text),
				`export { ${exportList.join(", ")} }`
			].join("\n"),
			true,
			externalProbeUsageOf(siteTexts, codes)
		)
	)
	const specifier = `~arktype/${hashOf(code)}`
	for (const imported in renamed) renamed[imported] = specifier
	return { specifier, code, renamed }
}

const directPredicateArg: Record<string, number> = {
	dNa: 2,
	dNaK: 3,
	dOptNa: 3,
	dNaFR: 1,
	dNaP: 2,
	dOptNaP: 3,
	dNaFP: 1,
	dPred: 0,
	dPredRej: 0
}

// deduplicates repeated pure runtime calls, stateless RegExp literals, and
// closed anonymous narrow predicates across RootUnits inside oneModuleOf
const maxInlineFailsInCalls = 3

interface FailsInCall {
	call: CallExpression
	ctxName: string
	fnCode: string
	fnCallTarget: string
	dataCode: string
	keyNode: Node
	argsFromData: string
	argsFromFn: string
	inLoop: boolean
	parentNegated: boolean
	replaceStart: number
	replaceEnd: number
	resolvedOneFn: string | undefined
}

const isValidIdentifierKey = (name: string): boolean =>
	/^[$_A-Za-z][\w$]*$/.test(name)

const isCalleeAtom = (node: Node): boolean =>
	node.type === "Identifier" ||
	node.type === "MemberExpression" ||
	node.type === "CallExpression" ||
	node.type === "ThisExpression"

const propReadCodeOf = (
	source: string,
	dataCode: string,
	keyNode: Node
): string =>
	(
		keyNode.type === "Literal" &&
		typeof keyNode.value === "string" &&
		isValidIdentifierKey(keyNode.value)
	) ?
		`${dataCode}.${keyNode.value}`
	:	`${dataCode}[${source.slice(keyNode.start, keyNode.end)}]`

const isInsideLoop = (node: Node): boolean => {
	for (let p = node.parent; p; p = p.parent) {
		if (
			p.type === "FunctionDeclaration" ||
			p.type === "FunctionExpression" ||
			p.type === "ArrowFunctionExpression" ||
			p.type === "Program"
		)
			return false
		if (
			p.type === "ForStatement" ||
			p.type === "WhileStatement" ||
			p.type === "DoWhileStatement" ||
			p.type === "ForInStatement" ||
			p.type === "ForOfStatement"
		)
			return true
	}
	return false
}

const isStaticOneBinding = (
	binding: Binding | undefined,
	oneMod: SourceModule
): boolean => {
	if (
		!binding ||
		binding.scope !== oneMod.scopes.root ||
		binding.writes.length ||
		(binding.kind !== "const" && binding.kind !== "function")
	)
		return false
	if (
		binding.declaration.type === "VariableDeclarator" &&
		binding.declaration.init?.type === "Identifier"
	) {
		const target = oneMod.scopes.byId.get(binding.declaration.init)?.binding
		if (
			target?.kind === "import" &&
			importSourceOf(target) !== "arktype/runtime"
		)
			return false
	}
	return true
}

const resolveFnInOne = (
	fnNode: Node,
	mod: SourceModule,
	oneMod: SourceModule,
	oneSpec: string | undefined
): string | undefined => {
	const isMember =
		fnNode.type === "MemberExpression" &&
		!fnNode.computed &&
		fnNode.property.type === "Identifier"
	const id =
		fnNode.type === "Identifier" ? fnNode
		: isMember && fnNode.object.type === "Identifier" ? fnNode.object
		: undefined
	if (!id) return
	const binding = mod.scopes.byId.get(id)?.binding
	if (!binding) return
	if (oneSpec === undefined) {
		return isStaticOneBinding(binding, oneMod) ?
				mod.source.slice(fnNode.start, fnNode.end)
			:	undefined
	}
	if (importSourceOf(binding) !== oneSpec || isNamespaceImport(binding)) return
	const exported = oneMod.scopes.exportsByName[importedNameOf(binding)]
	if (
		exported?.kind !== "binding" ||
		!isStaticOneBinding(exported.binding, oneMod)
	)
		return
	return isMember ?
			`${exported.binding.name}.${(fnNode as MemberExpression & { property: { name: string } }).property.name}`
		:	exported.binding.name
}

const collectFailsInCalls = (
	mod: SourceModule,
	oneMod: SourceModule,
	oneSpec: string | undefined
): FailsInCall[] => {
	const { scopes, source } = mod
	const runtimeNs = new Set<string>()
	const failsInLocals = new Set<string>()
	for (const binding of Object.values(scopes.root.bindings)) {
		if (importSourceOf(binding) !== "arktype/runtime") continue
		if (isNamespaceImport(binding)) runtimeNs.add(binding.name)
		else if (importedNameOf(binding) === "failsIn")
			failsInLocals.add(binding.name)
	}
	if (!runtimeNs.size && !failsInLocals.size) return []
	const calls: FailsInCall[] = []
	walk(mod.program, node => {
		if (node.type !== "CallExpression" || node.arguments.length < 4) return true
		const { callee } = node
		const isNsCall =
			callee.type === "MemberExpression" &&
			!callee.computed &&
			callee.object.type === "Identifier" &&
			runtimeNs.has(callee.object.name) &&
			callee.property.type === "Identifier" &&
			callee.property.name === "failsIn" &&
			scopes.byId.get(callee.object)?.binding?.scope === scopes.root
		const isDirectCall =
			callee.type === "Identifier" &&
			failsInLocals.has(callee.name) &&
			scopes.byId.get(callee)?.binding?.scope === scopes.root
		if (!isNsCall && !isDirectCall) return true
		const [ctxNode, fnNode, dataNode, keyNode] = node.arguments
		if (ctxNode.type !== "Identifier") return true
		const parent = node.parent
		const parentNegated =
			parent?.type === "UnaryExpression" &&
			parent.operator === "!" &&
			parent.argument === node
		const fnCode = source.slice(fnNode.start, fnNode.end)
		const rawDataCode = source.slice(dataNode.start, dataNode.end)
		calls.push({
			call: node,
			ctxName: ctxNode.name,
			fnCode,
			fnCallTarget: isCalleeAtom(fnNode) ? fnCode : `(${fnCode})`,
			dataCode: isCalleeAtom(dataNode) ? rawDataCode : `(${rawDataCode})`,
			keyNode,
			// Join each argument's own slice instead of slicing across them:
			// a parenthesized final argument (e.g. a record's
			// `(isArray ? parse(k) : k)` key) ends before its closing
			// paren, so a cross-argument slice drops it and the rewritten
			// `_k(...)` / dispatched call is left unbalanced (#1860).
			argsFromData: node.arguments
				.slice(2)
				.map(arg => source.slice(arg.start, arg.end))
				.join(", "),
			argsFromFn: node.arguments
				.slice(1)
				.map(arg => source.slice(arg.start, arg.end))
				.join(", "),
			inLoop: isInsideLoop(node),
			parentNegated,
			replaceStart: parentNegated ? parent!.start : node.start,
			replaceEnd: parentNegated ? parent!.end : node.end,
			resolvedOneFn: resolveFnInOne(fnNode, mod, oneMod, oneSpec)
		})
		return false
	})
	return calls
}

const inlineFailsInCall = (
	edits: MagicString,
	source: string,
	call: FailsInCall
): void => {
	const propRead = propReadCodeOf(source, call.dataCode, call.keyNode)
	edits.overwrite(
		call.replaceStart,
		call.replaceEnd,
		call.parentNegated ?
			`(${call.ctxName}?._e ? !${call.ctxName}._k(${call.argsFromFn}) : ${call.fnCallTarget}(${propRead}))`
		:	`(${call.ctxName}?._e ? ${call.ctxName}._k(${call.argsFromFn}) : !${call.fnCallTarget}(${propRead}))`
	)
}

type FunctionNode = ArrowFunctionExpression | Function

const isFunctionNode = (node: Node): node is FunctionNode =>
	node.type === "ArrowFunctionExpression" ||
	node.type === "FunctionExpression" ||
	node.type === "FunctionDeclaration"

const enclosingFunctionOf = (node: Node): FunctionNode | undefined => {
	for (let p = node.parent; p; p = p.parent) if (isFunctionNode(p)) return p
}

const readsKeyBefore = (fn: Node, data: string, end: number): boolean => {
	let reads = false
	walk(fn, node => {
		if (reads || node.start >= end || (node !== fn && isFunctionNode(node)))
			return false
		reads =
			(node.type === "MemberExpression" &&
				node.object.type === "Identifier" &&
				node.object.name === data) ||
			(node.type === "BinaryExpression" &&
				node.operator === "in" &&
				node.right.type === "Identifier" &&
				node.right.name === data)
		return !reads
	})
	return reads
}

const isObjectCallCheck = (node: Node, data: string): boolean =>
	node.type === "BinaryExpression" &&
	node.operator === "===" &&
	node.left.type === "CallExpression" &&
	node.left.callee.type === "Identifier" &&
	node.left.callee.name === "Object" &&
	node.left.arguments.length === 1 &&
	node.left.arguments[0].type === "Identifier" &&
	node.left.arguments[0].name === data &&
	node.right.type === "Identifier" &&
	node.right.name === data

const isObjectCheck = (node: Node, data: string): boolean =>
	(node.type === "LogicalExpression" &&
		node.operator === "||" &&
		node.left.type === "BinaryExpression" &&
		node.left.operator === "instanceof" &&
		node.left.left.type === "Identifier" &&
		node.left.left.name === data &&
		node.left.right.type === "Identifier" &&
		node.left.right.name === "Object" &&
		isObjectCallCheck(node.right, data)) ||
	isObjectCallCheck(node, data)

const returnsUnlessObjectBefore = (
	fn: FunctionNode,
	data: string,
	end: number
): boolean =>
	fn.body?.type === "BlockStatement" &&
	fn.body.body.some(
		statement =>
			statement.end <= end &&
			statement.type === "IfStatement" &&
			!statement.alternate &&
			statement.test.type === "UnaryExpression" &&
			statement.test.operator === "!" &&
			isObjectCheck(statement.test.argument, data) &&
			(statement.consequent.type === "ReturnStatement" ||
				(statement.consequent.type === "BlockStatement" &&
					statement.consequent.body[statement.consequent.body.length - 1]
						?.type === "ReturnStatement"))
	)

const minPrimedCalls = 2

const primedCallsOf = (dispatched: FailsInCall[]): Set<FailsInCall> => {
	const callsByData = new Map<FunctionNode, Map<string, FailsInCall[]>>()
	for (const call of dispatched) {
		const data = call.call.arguments[2]
		const fn = enclosingFunctionOf(call.call)
		if (data.type !== "Identifier" || !fn) continue
		const byData = callsByData.get(fn) ?? new Map<string, FailsInCall[]>()
		callsByData.set(fn, byData)
		byData.set(data.name, [...(byData.get(data.name) ?? []), call])
	}
	const primed = new Set<FailsInCall>()
	for (const [fn, byData] of callsByData) {
		for (const [data, calls] of byData) {
			const [first] = calls
			if (
				calls.length >= minPrimedCalls &&
				first.keyNode.type === "Literal" &&
				returnsUnlessObjectBefore(fn, data, first.replaceStart) &&
				!readsKeyBefore(fn, data, first.replaceStart)
			)
				primed.add(first)
		}
	}
	return primed
}

const optimizeOneFailsIn = (oneSpec: string, linked: LinkedBundle): void => {
	const oneCode = linked.modules[oneSpec]
	if (!oneCode) return
	const oneMod = new SourceModule("one.js", oneCode, "one.js")
	if (oneMod.parseErrors.length) return
	const oneCalls = collectFailsInCalls(oneMod, oneMod, undefined)
	const siteMods = new Map<
		string,
		{ mod: SourceModule; calls: FailsInCall[] }
	>()
	let totalCalls = oneCalls.length
	for (const [id, site] of Object.entries(linked.sites)) {
		if (!site.code.includes("failsIn")) continue
		const mod = new SourceModule(id, site.code, id)
		if (mod.parseErrors.length) continue
		const calls = collectFailsInCalls(mod, oneMod, oneSpec)
		if (calls.length) {
			siteMods.set(id, { mod, calls })
			totalCalls += calls.length
		}
	}
	if (!totalCalls) return

	const inlineOnly = totalCalls <= maxInlineFailsInCalls
	const callGroups = [
		oneCalls,
		...[...siteMods.values()].map(entry => entry.calls)
	]
	const dispatches = (
		call: FailsInCall
	): call is FailsInCall & {
		resolvedOneFn: string
	} => !inlineOnly && !call.inLoop && call.resolvedOneFn !== undefined
	const primed = primedCallsOf(callGroups.flat().filter(dispatches))

	const fnCounts = new Map<string, number>()
	if (!inlineOnly) {
		for (const calls of callGroups) {
			for (const call of calls) {
				if (dispatches(call)) {
					fnCounts.set(
						call.resolvedOneFn,
						(fnCounts.get(call.resolvedOneFn) ?? 0) + 1
					)
				}
			}
		}
	}
	const uniqueFns = [...fnCounts.keys()].sort(
		(a, b) => fnCounts.get(b)! - fnCounts.get(a)!
	)
	const fnIndex = new Map(uniqueFns.map((fn, idx) => [fn, idx]))

	const freeIdent = (base: string, text: string): string => {
		let candidate = base
		for (
			let i = 0;
			new RegExp(
				`(?<![\\w$])${candidate.replace(/\$/g, "\\$")}(?![\\w$])`
			).test(text);
			i++
		)
			candidate = `${base}${i}`
		return candidate
	}
	const fkName = freeIdent("_$fk", oneCode)

	const rewriteCalls = (
		calls: FailsInCall[],
		edits: MagicString,
		source: string,
		calleeName: string
	): void => {
		for (const call of calls) {
			if (!dispatches(call)) {
				inlineFailsInCall(edits, source, call)
				continue
			}
			const idx = fnIndex.get(call.resolvedOneFn)!
			const dispatched = `${call.parentNegated ? "" : "!"}${calleeName}[${idx}](${call.ctxName}, ${call.argsFromData})`
			edits.overwrite(
				call.replaceStart,
				call.replaceEnd,
				primed.has(call) ?
					`(${source.slice(call.keyNode.start, call.keyNode.end)} in ${call.dataCode}, ${dispatched})`
				:	dispatched
			)
		}
	}

	const oneEdits = new MagicString(oneCode)
	rewriteCalls(oneCalls, oneEdits, oneCode, fkName)

	const siteUpdates = new Map<
		string,
		{
			mod: SourceModule
			edits: MagicString
			localFk: string | undefined
		}
	>()
	let usedInSites = false
	for (const [id, { mod, calls }] of siteMods) {
		const edits = new MagicString(mod.source)
		const localFk =
			calls.some(dispatches) ? freeIdent(fkName, mod.source) : undefined
		if (localFk) usedInSites = true
		rewriteCalls(calls, edits, mod.source, localFk ?? fkName)
		siteUpdates.set(id, { mod, edits, localFk })
	}

	if (uniqueFns.length) {
		const helperDecl = `const ${fkName} = [${uniqueFns.join(", ")}].map(fn => (ctx, data, key, ...missing) => ctx?._e ? !ctx._k(fn, data, key, ...missing) : fn(data[key]))\n`
		const lastStmt = oneMod.program.body[oneMod.program.body.length - 1]
		if (lastStmt?.type === "ExportNamedDeclaration" && !lastStmt.source) {
			oneEdits.prependLeft(lastStmt.start, helperDecl)
			if (usedInSites) {
				const lastSpec = lastStmt.specifiers[lastStmt.specifiers.length - 1]
				if (lastSpec) oneEdits.appendRight(lastSpec.end, `, ${fkName}`)
				else {
					oneEdits.overwrite(
						lastStmt.start,
						lastStmt.end,
						`export { ${fkName} }`
					)
				}
			}
		} else {
			oneEdits.append(
				`\n${helperDecl}${usedInSites ? `export { ${fkName} }\n` : ""}`
			)
		}
	}

	if (!oneEdits.hasChanged() && !siteUpdates.size) return
	const nextOneCode = oneEdits.hasChanged() ? oneEdits.toString() : oneCode
	const nextSpec =
		nextOneCode === oneCode ? oneSpec : `~arktype/${hashOf(nextOneCode)}`
	if (nextSpec !== oneSpec) {
		delete linked.modules[oneSpec]
		linked.modules[nextSpec] = nextOneCode
	} else if (nextOneCode !== oneCode) linked.modules[oneSpec] = nextOneCode

	for (const [id, site] of Object.entries(linked.sites)) {
		const update = siteUpdates.get(id)
		const needsSpecRename = nextSpec !== oneSpec && site.code.includes(oneSpec)
		if (!update && !needsSpecRename) continue
		const mod = update?.mod ?? new SourceModule(id, site.code, id)
		const edits = update?.edits ?? new MagicString(site.code)
		if (needsSpecRename) {
			for (const stmt of mod.program.body) {
				if (
					stmt.type === "ImportDeclaration" &&
					stmt.source.value === oneSpec
				) {
					edits.overwrite(
						stmt.source.start,
						stmt.source.end,
						JSON.stringify(nextSpec)
					)
				}
			}
		}
		if (update?.localFk) {
			const hasImports = mod.program.body.some(
				stmt => stmt.type === "ImportDeclaration"
			)
			const importText =
				update.localFk === fkName ?
					`import { ${fkName} } from ${JSON.stringify(nextSpec)}`
				:	`import { ${fkName} as ${update.localFk} } from ${JSON.stringify(nextSpec)}`
			writeImportsAhead(
				edits,
				mod.program,
				hasImports ? `\n${importText}` : importText
			)
		}
		if (!edits.hasChanged()) continue
		const nextMap = edits.generateMap({ hires: "boundary" })
		linked.sites[id] = {
			code: edits.toString(),
			map:
				site.map ?
					({
						...nextMap,
						mappings: mapToSource(nextMap, site.map, "").mappings
					} as SourceMap)
				:	nextMap
		}
	}
}

const withoutAliases = (module: SourceModule, edits: MagicString): boolean => {
	const { root } = module.scopes
	const targets = new Map<string, string>()
	const statements = new Map<string, Node>()
	for (const statement of module.program.body) {
		if (
			statement.type !== "VariableDeclaration" ||
			statement.kind !== "const" ||
			statement.declarations.length !== 1
		)
			continue
		const [{ id, init }] = statement.declarations
		if (id.type !== "Identifier" || init?.type !== "Identifier") continue
		const alias = root.bindings[id.name]
		if (
			!alias ||
			alias.writes.length ||
			root.bindings[init.name] === undefined ||
			module.scopes.bindingIn(init, init.name) !== root.bindings[init.name]
		)
			continue
		targets.set(id.name, init.name)
		statements.set(id.name, statement)
	}
	const targetOf = (name: string): string => {
		const seen = new Set<string>()
		while (targets.has(name) && !seen.has(name)) {
			seen.add(name)
			name = targets.get(name)!
		}
		return name
	}
	const removed: string[] = []
	for (const name of targets.keys()) {
		const target = targetOf(name)
		if (target === name || targets.has(target)) continue
		const references = root.bindings[name].references
		if (
			references.some(
				({ id, isWrite }) =>
					isWrite ||
					module.scopes.bindingIn(id, target) !== root.bindings[target]
			)
		)
			continue
		removed.push(name)
	}
	if (!removed.length) return false
	const removedStatements = removed.map(name => statements.get(name)!)
	for (const name of removed) {
		const target = targetOf(name)
		for (const { id } of root.bindings[name].references) {
			if (removedStatements.some(s => s.start <= id.start && id.end <= s.end))
				continue
			const parent = id.parent
			if (parent?.type === "ExportSpecifier") {
				edits.overwrite(
					parent.start,
					parent.end,
					`${target} as ${exportNameOf(parent.exported)}`
				)
			} else {
				edits.overwrite(
					id.start,
					id.end,
					parent?.type === "Property" && parent.shorthand ?
						`${name}: ${target}`
					:	target
				)
			}
		}
	}
	for (const statement of removedStatements)
		edits.remove(statement.start, statement.end)
	return true
}

const dedupOneModule = (code: string): string => {
	code = withCallsOnce(code, minOneModuleCall)
	const module = new SourceModule("dedup.js", code, "dedup.js")
	if (module.parseErrors.length) return code
	const { scopes } = module
	const runtimeNames = new Set<string>()
	for (const binding of Object.values(scopes.root.bindings)) {
		if (
			importSourceOf(binding) === "arktype/runtime" &&
			isNamespaceImport(binding)
		)
			runtimeNames.add(binding.name)
	}
	const sortedRefs = [...scopes.references].sort(
		(l, r) => l.id.start - r.id.start
	)
	const lowerBound = (pos: number): number => {
		let lo = 0
		let hi = sortedRefs.length
		while (lo < hi) {
			const mid = (lo + hi) >> 1
			if (sortedRefs[mid].id.start < pos) lo = mid + 1
			else hi = mid
		}
		return lo
	}
	const isClosedArrow = (fn: Node): boolean => {
		if (fn.type !== "ArrowFunctionExpression" || fn.async) return false
		for (let i = lowerBound(fn.start); i < sortedRefs.length; i++) {
			const { id, binding } = sortedRefs[i]
			if (id.start >= fn.end) break
			if (binding && (binding.id.start < fn.start || binding.id.end > fn.end))
				return false
		}
		let hasSpecial = false
		walk(fn, node => {
			if (
				node.type === "ThisExpression" ||
				(node.type === "Identifier" && node.name === "arguments")
			)
				hasSpecial = true
			return !hasSpecial
		})
		return !hasSpecial
	}
	// first non-import, non-effect-statement position for hoisting zero-dep helpers
	let hoistAt = -1
	const regexes = new Map<
		string,
		{ existingName?: string; decl?: Node; nodes: Node[] }
	>()
	const arrows = new Map<string, Node[]>()
	for (const statement of module.program.body) {
		if (
			statement.type === "ImportDeclaration" ||
			(statement.type === "ExpressionStatement" &&
				statement.expression.type === "ArrowFunctionExpression")
		)
			continue
		if (hoistAt === -1) hoistAt = statement.start
		// check for top-level `const re = /.../`
		if (
			statement.type === "VariableDeclaration" &&
			statement.kind === "const" &&
			statement.declarations.length === 1 &&
			statement.declarations[0].id.type === "Identifier" &&
			statement.declarations[0].init?.type === "Literal" &&
			"regex" in statement.declarations[0].init &&
			statement.declarations[0].init.regex
		) {
			const lit = statement.declarations[0].init
			const flags = lit.regex.flags
			if (!flags.includes("g") && !flags.includes("y")) {
				const raw = code.slice(lit.start, lit.end)
				const entry = regexes.get(raw)
				if (entry) {
					if (!entry.existingName && !entry.nodes.length) {
						entry.existingName = statement.declarations[0].id.name
						entry.decl = statement
					} else entry.nodes.push(lit)
				} else {
					regexes.set(raw, {
						existingName: statement.declarations[0].id.name,
						decl: statement,
						nodes: []
					})
				}
			}
			continue
		}
		walk(statement, node => {
			if (node.type === "Literal" && "regex" in node && node.regex) {
				const flags = node.regex.flags
				if (!flags.includes("g") && !flags.includes("y")) {
					const raw = code.slice(node.start, node.end)
					let entry = regexes.get(raw)
					if (!entry) regexes.set(raw, (entry = { nodes: [] }))
					entry.nodes.push(node)
				}
				return false
			}
			if (
				node.type === "CallExpression" &&
				node.callee.type === "MemberExpression" &&
				!node.callee.computed &&
				node.callee.object.type === "Identifier" &&
				runtimeNames.has(node.callee.object.name) &&
				node.callee.property.type === "Identifier"
			) {
				const idx = directPredicateArg[node.callee.property.name]
				if (idx !== undefined && idx < node.arguments.length) {
					const arg = node.arguments[idx]
					if (isClosedArrow(arg)) {
						const raw = code.slice(arg.start, arg.end)
						let list = arrows.get(raw)
						if (!list) arrows.set(raw, (list = []))
						list.push(arg)
					}
				}
			}
			return true
		})
	}
	if (hoistAt === -1) return code
	const edits = new MagicString(code)
	const hoisted: [key: string, decl: string][] = []
	let changed = false
	for (const [raw, { existingName, decl, nodes }] of regexes) {
		const total = nodes.length + (existingName ? 1 : 0)
		if (total === 1 && existingName && decl) {
			const binding = scopes.root.bindings[existingName]
			if (
				binding &&
				!binding.exportNames.length &&
				binding.references.length === 1
			) {
				const ref = binding.references[0].id
				if (!isDeferred(ref, statementOf(ref))) {
					const end = code[decl.end] === "\n" ? decl.end + 1 : decl.end
					edits.remove(decl.start, end)
					edits.overwrite(ref.start, ref.end, raw)
					changed = true
				}
			}
			continue
		}
		if (total < 2) continue
		if (existingName) {
			for (const node of nodes) {
				edits.overwrite(node.start, node.end, existingName)
				changed = true
			}
		} else {
			const name = `re${hashOf(raw)}`
			if (name in scopes.root.bindings) continue
			hoisted.push([`0\0${raw}`, `const ${name} = ${raw}\n`])
			for (const node of nodes) {
				edits.overwrite(node.start, node.end, name)
				changed = true
			}
		}
	}
	for (const [raw, nodes] of arrows) {
		if (nodes.length < 5 || (nodes.length - 1) * (raw.length - 4) < 64) continue
		const name = `fn${hashOf(raw)}`
		if (name in scopes.root.bindings) continue
		hoisted.push([`1\0${raw}`, `const ${name} = ${raw}\n`])
		for (const node of nodes) {
			edits.overwrite(node.start, node.end, name)
			changed = true
		}
	}
	if (withoutAliases(module, edits)) changed = true
	if (changed) {
		if (hoisted.length) {
			hoisted.sort((l, r) =>
				l[0] < r[0] ? -1
				: l[0] > r[0] ? 1
				: 0
			)
			edits.prependLeft(hoistAt, hoisted.map(h => h[1]).join(""))
		}
		code = edits.toString()
	}
	return cacheHotAllows(factorMessages(code))
}

type IdentNode = Extract<Node, { type: "Identifier" }>
type LiteralNode = Extract<Node, { type: "Literal" }>

type NaFactorSite = {
	call: CallExpression
	rtName: string
	callee: string
	pred: IdentNode
	msgNode: LiteralNode
	msg: string
	hasExtra: boolean
}

type MsgLitSite = {
	node: LiteralNode
	value: string
}

type ChosenAffix = {
	kind: "pre" | "suf"
	str: string
	name: string
}

type NuFactorSite = {
	call: CallExpression
	rtName: string
	arg0: Node
	kindLit: string
}

// factors repeated narrow (callee, pred, message suffix) wrappers, repeated
// dNu(x, <kind>) wrappers, and common message prefix/suffix constants in
// linked size-optimized modules
const factorMessages = (code: string): string => {
	if (
		!code.includes(".dNaK(") &&
		!code.includes(".dOptNa(") &&
		!code.includes(".dSay(") &&
		!code.includes(".dOpt(") &&
		!code.includes(".dDef(") &&
		!code.includes(".dNu(")
	)
		return code
	const module = new SourceModule("msg.js", code, "msg.js")
	if (module.parseErrors.length) return code
	const { program, scopes } = module
	let hoistAt = -1
	for (const stmt of program.body) {
		if (
			stmt.type !== "ImportDeclaration" &&
			stmt.type !== "ExpressionStatement"
		) {
			hoistAt = stmt.start
			break
		}
	}
	if (hoistAt === -1) return code
	const runtimeNames = new Set<string>()
	for (const binding of Object.values(scopes.root.bindings)) {
		if (
			importSourceOf(binding) === "arktype/runtime" &&
			isNamespaceImport(binding)
		)
			runtimeNames.add(binding.name)
	}
	if (!runtimeNames.size) return code

	const rtMember = (
		node: Node | null | undefined
	): [rtName: string, name: string] | undefined =>
		(
			node?.type === "MemberExpression" &&
			!node.computed &&
			node.object.type === "Identifier" &&
			runtimeNames.has(node.object.name) &&
			node.property.type === "Identifier"
		) ?
			[node.object.name, node.property.name]
		:	undefined

	const isStringLit = (node: Node | null | undefined): node is LiteralNode =>
		node?.type === "Literal" && typeof node.value === "string"

	const naSites: NaFactorSite[] = []
	const nuSites: NuFactorSite[] = []
	const msgSites: MsgLitSite[] = []
	const pushMsg = (node: Node | null | undefined): void => {
		if (!isStringLit(node)) return
		const value = node.value as string
		if (value.length >= 16 && value.includes(" "))
			msgSites.push({ node, value })
	}

	walk(program, node => {
		if (node.type !== "CallExpression") return true
		const args = node.arguments
		const rt = rtMember(node.callee)
		if (rt) {
			const [rtName, name] = rt
			if ((name === "dNaK" || name === "dOptNa") && args.length >= 5) {
				const pred = args[3]
				const msgNode = args[4]
				if (
					pred.type === "Identifier" &&
					pred.name !== "d" &&
					pred.name !== "_$r" &&
					pred.name in scopes.root.bindings &&
					isStringLit(msgNode)
				) {
					naSites.push({
						call: node,
						rtName,
						callee: name,
						pred,
						msgNode,
						msg: msgNode.value as string,
						hasExtra: args.length > 5
					})
				} else pushMsg(msgNode)
				if (args.length > 5) pushMsg(args[5])
			} else if (name === "dNu" && args.length === 2 && isStringLit(args[1])) {
				nuSites.push({
					call: node,
					rtName,
					arg0: args[0],
					kindLit: JSON.stringify(args[1].value)
				})
			} else if (name === "dSay" && args.length === 2) pushMsg(args[1])
			else if (name === "dOpt" && args.length === 4) pushMsg(args[3])
			else if (name === "dDef" && args.length === 5) pushMsg(args[4])
			else if (name === "dNa" && args.length >= 3) pushMsg(args[2])
			return true
		}
		if (
			node.callee.type === "Identifier" &&
			args.length === 2 &&
			node.callee.name in scopes.root.bindings &&
			!runtimeNames.has(node.callee.name) &&
			!node.callee.name.startsWith("create") &&
			isStringLit(args[1])
		) {
			const a0 = args[0]
			const isPropRead =
				(a0.type === "MemberExpression" &&
					!a0.computed &&
					a0.object.type === "Identifier" &&
					a0.object.name === "d") ||
				(a0.type === "Identifier" && a0.name === "_$r")
			if (isPropRead) pushMsg(args[1])
		}
		return true
	})

	const edits = new MagicString(code)
	const decls: string[] = []
	let changed = false
	const usedNames = new Set(Object.keys(scopes.root.bindings))
	const freshName = (prefix: string): string => {
		let i = 0
		while (usedNames.has(`${prefix}${i}`)) i++
		const name = `${prefix}${i}`
		usedNames.add(name)
		return name
	}

	// Pass A0: factor repeated runtime.dNu(x, "<kind>") wrappers
	if (nuSites.length >= 8) {
		const byKind = new Map<string, NuFactorSite[]>()
		for (const site of nuSites) {
			const gk = `${site.rtName}\0${site.kindLit}`
			let list = byKind.get(gk)
			if (!list) byKind.set(gk, (list = []))
			list.push(site)
		}
		for (const sites of byKind.values()) {
			if (sites.length < 8) continue
			const wName = freshName("_nu")
			const { rtName, kindLit } = sites[0]
			decls.push(`const ${wName} = _x => ${rtName}.dNu(_x, ${kindLit})\n`)
			for (const s of sites) {
				edits.overwrite(s.call.callee.start, s.call.callee.end, wName)
				edits.remove(s.arg0.end, s.call.end - 1)
			}
			changed = true
		}
	}

	// Pass A: factor repeated (rt, dNaK|dOptNa, pred, message suffix) wrappers
	if (naSites.length >= 4) {
		const byPred = new Map<string, NaFactorSite[]>()
		for (const site of naSites) {
			const gk = `${site.rtName}\0${site.callee}\0${site.pred.name}`
			let list = byPred.get(gk)
			if (!list) byPred.set(gk, (list = []))
			list.push(site)
		}
		const naDecls: [key: string, decl: string][] = []
		for (const sites of byPred.values()) {
			if (sites.length < 4) {
				for (const s of sites) pushMsg(s.msgNode)
				continue
			}
			const predBinding = scopes.root.bindings[sites[0].pred.name]
			const predDeclEnd = statementOf(predBinding.declaration).end
			let rem = sites
			for (;;) {
				const sufCounts = new Map<string, number>()
				for (const s of rem) {
					const m = s.msg
					for (let i = 0; i <= m.length - 8; i++) {
						if (m[i] === " ") {
							const suf = m.slice(i)
							sufCounts.set(suf, (sufCounts.get(suf) ?? 0) + 1)
						}
					}
				}
				let bestSuf = ""
				let bestCount = 0
				let bestScore = 0
				for (const [suf, count] of sufCounts) {
					if (count < 4) continue
					const score = (count - 1) * (suf.length - 2)
					if (score > bestScore) {
						bestScore = score
						bestSuf = suf
						bestCount = count
					}
				}
				if (!bestSuf) break
				const matched = rem.filter(s => s.msg.endsWith(bestSuf))
				const minStart = Math.min(...matched.map(s => s.call.start))
				if (
					predDeclEnd >= minStart ||
					(bestCount - 1) * (sites[0].pred.name.length + bestSuf.length - 4) <
						48
				) {
					rem = rem.filter(s => !s.msg.endsWith(bestSuf))
					for (const s of matched) pushMsg(s.msgNode)
					continue
				}
				const hasExtra = matched.some(s => s.hasExtra)
				const wName = freshName("_na")
				const { rtName, callee, pred } = matched[0]
				const params = hasExtra ? "(_d, _k, _b, _p, _x)" : "(_d, _k, _b, _p)"
				const extraArg = hasExtra ? ", _x" : ""
				naDecls.push([
					`${callee}\0${bestSuf}\0${pred.name}`,
					`const ${wName} = ${params} => ${rtName}.${callee}(_d, _k, _b, ${pred.name}, _p + ${JSON.stringify(bestSuf)}${extraArg})\n`
				])
				for (const s of matched) {
					const pre = s.msg.slice(0, -bestSuf.length)
					edits.overwrite(s.call.callee.start, s.call.callee.end, wName)
					edits.remove(s.call.arguments[2].end, s.call.arguments[3].end)
					edits.overwrite(s.msgNode.start, s.msgNode.end, JSON.stringify(pre))
				}
				changed = true
				rem = rem.filter(s => !s.msg.endsWith(bestSuf))
			}
			for (const s of rem) pushMsg(s.msgNode)
		}
		if (naDecls.length) {
			naDecls.sort((l, r) =>
				l[0] < r[0] ? -1
				: l[0] > r[0] ? 1
				: 0
			)
			for (const [, d] of naDecls) decls.push(d)
		}
	} else for (const s of naSites) pushMsg(s.msgNode)

	// Pass B: factor common space-aligned message prefixes/suffixes into constants
	if (msgSites.length >= 8) {
		let rem = msgSites
		const chosen: ChosenAffix[] = []
		for (let round = 0; round < 32; round++) {
			const sufCounts = new Map<string, number>()
			const preCounts = new Map<string, number>()
			for (const { value } of rem) {
				for (let i = 0; i <= value.length - 10; i++) {
					if (value[i] === " ") {
						const suf = value.slice(i)
						sufCounts.set(suf, (sufCounts.get(suf) ?? 0) + 1)
					}
				}
				for (let i = 12; i < value.length; i++) {
					if (value[i - 1] === " ") {
						const pre = value.slice(0, i)
						preCounts.set(pre, (preCounts.get(pre) ?? 0) + 1)
					}
				}
			}
			let bestKind: "pre" | "suf" | undefined
			let bestStr = ""
			let bestScore = 0
			for (const [str, count] of sufCounts) {
				if (count < 8) continue
				const score = (count - 1) * (str.length - 4)
				if (score > bestScore) {
					bestScore = score
					bestKind = "suf"
					bestStr = str
				}
			}
			for (const [str, count] of preCounts) {
				if (count < 8) continue
				const score = (count - 1) * (str.length - 4)
				if (score > bestScore) {
					bestScore = score
					bestKind = "pre"
					bestStr = str
				}
			}
			if (!bestKind || bestScore < 120) break
			const name = freshName("_ms")
			chosen.push({ kind: bestKind, str: bestStr, name })
			rem = rem.filter(({ value }) =>
				bestKind === "suf" ?
					!value.endsWith(bestStr)
				:	!value.startsWith(bestStr)
			)
		}
		if (chosen.length) {
			const msgDecls = chosen
				.slice()
				.sort((l, r) =>
					l.str < r.str ? -1
					: l.str > r.str ? 1
					: 0
				)
				.map(a => `const ${a.name} = ${JSON.stringify(a.str)}\n`)
			decls.unshift(...msgDecls)
			for (const { node, value } of msgSites) {
				for (const a of chosen) {
					if (a.kind === "suf" && value.endsWith(a.str)) {
						const pre = value.slice(0, -a.str.length)
						edits.overwrite(
							node.start,
							node.end,
							pre ? `${JSON.stringify(pre)} + ${a.name}` : a.name
						)
						changed = true
						break
					}
					if (a.kind === "pre" && value.startsWith(a.str)) {
						const suf = value.slice(a.str.length)
						edits.overwrite(
							node.start,
							node.end,
							suf ? `${a.name} + ${JSON.stringify(suf)}` : a.name
						)
						changed = true
						break
					}
				}
			}
		}
	}

	if (changed) {
		edits.prependLeft(hoistAt, decls.join(""))
		return edits.toString()
	}
	return code
}

// caches frequently read `.allows` on top-level validators (e.g. Id.allows read 8+ times)
const cacheHotAllows = (code: string): string => {
	if (!code.includes(".allows")) return code
	const module = new SourceModule("allows.js", code, "allows.js")
	if (module.parseErrors.length) return code
	const { scopes } = module
	const creatorAllowsIsIdentity = (
		name: string,
		passedArgs = 1,
		seen = new Set<string>()
	): boolean => {
		if (seen.has(name)) return false
		seen.add(name)
		const b = scopes.root.bindings[name]
		if (!b || b.declaration.type !== "VariableDeclarator") return false
		const fn = b.declaration.init
		if (!fn) return false
		if (fn.type === "Identifier")
			return creatorAllowsIsIdentity(fn.name, passedArgs, seen)
		if (fn.type !== "ArrowFunctionExpression") return false
		if (
			fn.body.type === "CallExpression" &&
			fn.params.length === 1 &&
			fn.params[0].type === "Identifier" &&
			fn.body.callee.type === "Identifier" &&
			fn.body.arguments[0]?.type === "Identifier" &&
			fn.body.arguments[0].name === fn.params[0].name
		) {
			return creatorAllowsIsIdentity(
				fn.body.callee.name,
				fn.body.arguments.length,
				seen
			)
		}
		if (
			fn.params.length < 1 ||
			fn.params[0].type !== "Identifier" ||
			fn.params[0].name !== "allows"
		)
			return false
		const src = code.slice(fn.start, fn.end)
		if (
			/(?:validator\.allows\s*=\s*|allows:\s*)allows\b/.test(src) &&
			!src.includes("dSub(allows)")
		)
			return true
		const lastParam = fn.params[fn.params.length - 1]
		return (
			passedArgs < fn.params.length &&
			lastParam.type === "Identifier" &&
			lastParam.name === "_o" &&
			src.includes("validator.allows = _o ?") &&
			src.includes(": allows")
		)
	}
	const edits = new MagicString(code)
	let changed = false
	for (const binding of Object.values(scopes.root.bindings)) {
		if (binding.kind !== "const") continue
		const stmt = statementOf(binding.declaration)
		const allowsReads: Node[] = []
		for (const { id } of binding.references) {
			const p = id.parent
			if (
				p?.type === "MemberExpression" &&
				!p.computed &&
				p.object === id &&
				p.property.type === "Identifier" &&
				p.property.name === "allows" &&
				!isWriteTarget(p) &&
				(p.start > stmt.end || isDeferred(p, statementOf(p)))
			)
				allowsReads.push(p)
		}
		const init =
			binding.declaration.type === "VariableDeclarator" ?
				binding.declaration.init
			:	undefined
		const canHoistInner =
			init?.type === "CallExpression" &&
			init.callee.type === "Identifier" &&
			init.callee.name.startsWith("create") &&
			init.arguments.length === 1 &&
			init.arguments[0].type === "CallExpression" &&
			creatorAllowsIsIdentity(init.callee.name)
		if (allowsReads.length < (canHoistInner ? 2 : 3)) continue
		const alias = `${binding.name}_a`
		if (alias in scopes.root.bindings) continue
		if (canHoistInner) {
			const arg = init.arguments[0]
			edits.prependLeft(
				stmt.start,
				`const ${alias} = /* @__PURE__ */ ${code.slice(arg.start, arg.end)}\n`
			)
			edits.overwrite(arg.start, arg.end, alias)
		} else
			edits.appendRight(stmt.end, `\nconst ${alias} = ${binding.name}.allows`)
		for (const node of allowsReads) edits.overwrite(node.start, node.end, alias)
		changed = true
	}
	return changed ? edits.toString() : code
}

const minOneModuleCall = 32

const containerRuntimeCallees = new Set([
	"dArr",
	"dArrU",
	"dArrT",
	"dArrF",
	"dArrL",
	"dArrLT",
	"dArrLF",
	"dEls",
	"dElsT",
	"dElsF",
	"dRec",
	"dIdx",
	"dUnion",
	"dDom",
	"dObjK",
	"dObjKOr",
	"dClosed",
	"dT",
	"dTF",
	"dDel",
	"dDelFail",
	"dBridge"
])

const pureCommentRe = /\/\* @__PURE__ \*\/ /g

const openProbeHeaderRe =
	/^function _\$d\(d\) { return [\w$.]*dNO\(d\) \? [\w$.]*(?:dCF\[0\]|dF)\(d, _\$d\) : ([\S\s]+) }$/

const hoistProbeHeaderRe =
	/^function _\$d\(d\) { let _\$r; return d != null && \(_\$r = d\.([\w$]+), d instanceof Object \|\| (?:![\w$.]*dNO\(d\)|Object\(d\) === d)\) \? ([\S\s]+) : [\w$.]*(?:dCF\[0\]|dF)\(d, _\$d\) }$/

const openArrowHeaderRe = /^d => ![\w$.]*dNO\(d\) && ([\S\s]+)$/

const declTokenRe = /"(?:[^"\\]|\\.)*"|(?<!\.)\b[\w$]+\b/g

const normalizeDeclText = (
	src: string,
	declared: ReadonlyMap<string, Declared>
): string => {
	let s = src.replace(pureCommentRe, "")
	const hoistProbe = hoistProbeHeaderRe.exec(s)
	if (hoistProbe)
		s = `d => ${hoistProbe[2].replace("_$r", `d.${hoistProbe[1]}`)}`
	else {
		const openProbe = openProbeHeaderRe.exec(s)
		if (openProbe) s = `d => ${openProbe[1]}`
		else {
			const openArrow = openArrowHeaderRe.exec(s)
			if (openArrow) s = `d => ${openArrow[1]}`
		}
	}
	return s.replace(declTokenRe, token => {
		if (token[0] === '"' || !declared.has(token) || token.startsWith("create"))
			return token
		const text = declared.get(token)!.text
		const eq = text.indexOf(" = ")
		if (eq !== -1) {
			let rhs = text.slice(eq + 3)
			if (rhs.startsWith(pureMarker)) rhs = rhs.slice(pureMarker.length)
			if (rhs.startsWith("runtime.") && rhs.length < 128) return rhs
		}
		return "_"
	})
}

const clusterKeyOf = (
	name: string,
	text: string,
	declared: ReadonlyMap<string, Declared>
): [group: number, rest: string] => {
	if (text.startsWith("function "))
		return [0, normalizeDeclText(text, declared)]
	const eq = text.indexOf(" = ")
	if (eq === -1) return [6, name]
	let rhs = text.slice(eq + 3)
	if (rhs.startsWith(pureMarker)) rhs = rhs.slice(pureMarker.length)
	if (name.startsWith("create"))
		return [0, `${name}\0${normalizeDeclText(rhs, declared)}`]
	if (
		rhs[0] === "/" ||
		rhs[0] === '"' ||
		rhs[0] === "[" ||
		rhs[0] === "{" ||
		/^(?:\d|true\b|false\b|null\b|void 0\b)/.test(rhs)
	)
		return [1, rhs]
	const rtCall = /^runtime\.([\w$]+)\(/.exec(rhs)
	if (rtCall) {
		const callee = rtCall[1]
		const normalized = normalizeDeclText(rhs, declared)
		if (containerRuntimeCallees.has(callee))
			return [3, `${callee}\0${normalized}`]
		return [2, `${callee}\0${[...normalized].reverse().join("")}`]
	}
	if (
		rhs.startsWith("function ") ||
		rhs.startsWith("d =>") ||
		rhs.startsWith("(")
	)
		return [4, normalizeDeclText(rhs, declared)]
	const createCall = /^(create[\w$]*)\(([\S\s]*)\)$/.exec(rhs)
	if (createCall) {
		const [, callee, rawInner] = createCall
		const inner =
			rawInner.startsWith(pureMarker) ?
				rawInner.slice(pureMarker.length)
			:	rawInner
		const innerKind =
			/^[\w$]+$/.test(inner) ? "0"
			: /^runtime\.dT\(/.test(inner) ? "4"
			: /^runtime\./.test(inner) ? "1"
			: (
				openProbeHeaderRe.test(inner) ||
				openArrowHeaderRe.test(inner) ||
				inner.startsWith("function _$d(")
			) ?
				"2"
			:	"5"
		const norm = normalizeDeclText(inner, declared)
		const naMatch =
			/runtime\.d(?:Opt)?Na\w*\((?:[^()"']|\([^)]*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')*?, ((?:[^,"']|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')+?), ("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/.exec(
				norm
			)
		const sufOf = (msg: string): string => {
			const mi = msg.indexOf("must ")
			return mi >= 0 ? msg.slice(mi) : msg.slice(-32)
		}
		const invOf = (s: string): string => {
			let out = ""
			for (let i = 0; i < s.length; i++)
				out += String.fromCharCode(0xffff - s.charCodeAt(i))
			return out
		}
		if (innerKind === "1") {
			if (naMatch) {
				return [
					6,
					`\0${callee}\0${invOf(sufOf(naMatch[2]))}\0${naMatch[1]}\0${norm}`
				]
			}
			return [6, `\x01${callee}\0${norm}`]
		}
		if (naMatch) {
			return [
				5,
				`${callee}\x01${sufOf(naMatch[2])}\0${naMatch[1]}\0${innerKind}\0${norm}`
			]
		}
		return [5, `${callee}\0${innerKind}\0${norm}`]
	}
	return [7, normalizeDeclText(rhs, declared)]
}

// Kahn's topological sort over eager dependencies only, breaking ties by LZ77
// cluster key so similar declarations stay adjacent within gzip's 32 KB window
const clusteredOrderOf = (
	declared: ReadonlyMap<string, Declared>,
	reachable: ReadonlySet<string>
): string[] | undefined => {
	const inDegree = new Map<string, number>()
	const dependents = new Map<string, string[]>()
	const baseGroups = new Map<string, number>()
	const restKeys = new Map<string, string>()
	const effGroup = new Map<string, number>()
	for (const name of reachable) {
		const decl = declared.get(name)!
		const [group, rest] = clusterKeyOf(name, decl.text, declared)
		baseGroups.set(name, group)
		restKeys.set(name, rest)
		effGroup.set(name, group)
		const seen = new Set<string>()
		for (const [read, isEager] of decl.reads) {
			if (!isEager || !reachable.has(read) || seen.has(read)) continue
			seen.add(read)
			let list = dependents.get(read)
			if (!list) dependents.set(read, (list = []))
			list.push(name)
		}
		inDegree.set(name, seen.size)
	}
	const heap: string[] = []
	const less = (l: string, r: string): boolean => {
		const lg = effGroup.get(l)!
		const rg = effGroup.get(r)!
		if (lg !== rg) return lg < rg
		const lk = restKeys.get(l)!
		const rk = restKeys.get(r)!
		return lk < rk || (lk === rk && l < r)
	}
	const push = (name: string): void => {
		let i = heap.length
		heap.push(name)
		while (i > 0) {
			const parent = (i - 1) >> 1
			if (!less(heap[i], heap[parent])) break
			const tmp = heap[parent]
			heap[parent] = heap[i]
			heap[i] = tmp
			i = parent
		}
	}
	const pop = (): string => {
		const top = heap[0]
		const last = heap.pop()!
		if (heap.length) {
			heap[0] = last
			let i = 0
			for (;;) {
				const left = (i << 1) + 1
				const right = left + 1
				let smallest = i
				if (left < heap.length && less(heap[left], heap[smallest]))
					smallest = left
				if (right < heap.length && less(heap[right], heap[smallest]))
					smallest = right
				if (smallest === i) break
				const tmp = heap[smallest]
				heap[smallest] = heap[i]
				heap[i] = tmp
				i = smallest
			}
		}
		return top
	}
	for (const [name, deg] of inDegree) if (deg === 0) push(name)
	const order: string[] = []
	while (heap.length) {
		const name = pop()
		const emittedGroup = effGroup.get(name)!
		order.push(name)
		const deps = dependents.get(name)
		if (!deps) continue
		for (const dep of deps) {
			// keep lower-group wrappers of higher-group declarations (e.g. dNu(validator))
			// in a clean block after the group they depend on instead of interleaving
			const depBase = baseGroups.get(dep)!
			const minGroup = depBase < emittedGroup ? emittedGroup + 1 : depBase
			if (minGroup > effGroup.get(dep)!) effGroup.set(dep, minGroup)
			const next = inDegree.get(dep)! - 1
			inDegree.set(dep, next)
			if (next === 0) push(dep)
		}
	}
	return order.length === reachable.size ? order : undefined
}

const transparentProbeWrappers = new Set([
	"dClosed",
	"dT",
	"dTF",
	"dDel",
	"dDelFail",
	"dArrL",
	"dArrLT",
	"dArrLF"
])

interface CreateObjSite {
	callee: Node
	fnNode: Node
	dtCall: Node | undefined
	bodyStart: number
	bodyEnd: number
	variantKey: string
	baseName: string
	finder: string | undefined
	needs: boolean
	selfExpr: string | undefined
	dNOExpr: string
	dFExpr: string | undefined
	hoistKey?: string | undefined
}

interface CreateDiscSite {
	call: Node
	casesNode: Node
	calleeName: string
	baseName: string
	finder: string | undefined
	hasFound: boolean
	rtName: string
	keyRaw: string
	declEnd: number
}

interface SubObjSite {
	fnNode: Node
	dtCall: Node | undefined
	bodyStart: number
	bodyEnd: number
	rtName: string
	hoistKey?: string | undefined
	selfExpr?: string | undefined
	dNOExpr?: string | undefined
	dFExpr?: string | undefined
}

interface BaseCreatorInfo {
	name: string
	declEnd: number
	paramsEnd: number
	hasFound: boolean
	allowsCallStart: number
	subAllowsStart: number | undefined
	rtName: string
}

// helpers whose check argument is unwrapped by un(); hot-loop helpers (dAr, dOpt) keep
// a separate unwrapping wrapper (dArV, dOptV) so TurboFan still inlines DirectCheck callees
const directUnwrapArg: Record<string, number> = {
	dOpt: 2,
	dOptA: 2,
	dArK: 2,
	dDef: 2,
	dDefF: 2,
	dArr: 0,
	dArrU: 0,
	dArrT: 0,
	dArrF: 0,
	dArrL: 1,
	dArrLT: 1,
	dArrLF: 1,
	dEls: 0,
	dElsT: 0,
	dElsF: 0,
	dRec: 0,
	dNu: 0,
	dSay: 0,
	dNaFR: 0,
	dNaFP: 0,
	dNaF: 0,
	dNaRejF: 0,
	dObjKOr: 0
}

const directUnwrapWrapper: Record<
	string,
	readonly [argIdx: number, wrapper: string]
> = {
	dAr: [1, "dArV"]
}

interface ExternalProbeUsage {
	needsProbe: Set<string>
	subProp: Map<string, "_" | "allows">
}

const isInsideDirectFn = (node: Node): boolean => {
	for (let cur = node.parent; cur; cur = cur.parent)
		if (cur.type === "FunctionExpression" && cur.id?.name === "_$d") return true

	return false
}

// scans site modules that host inlined Direct object checks (function _$d) to see which
// virtual-module exports are called directly inside a probed check or read via ._ / .allows
const externalProbeUsageOf = (
	siteTexts: string[],
	codes: Record<string, string>
): ExternalProbeUsage => {
	const needsProbe = new Set<string>()
	const subProp = new Map<string, "_" | "allows">()
	for (const text of siteTexts) {
		if (!text.includes("function _$d(")) continue
		const module = new SourceModule("site.js", text, "site.js")
		if (module.parseErrors.length) {
			for (const match of text.matchAll(siteImport)) {
				const [, names, specifier] = match
				if (!(specifier in codes)) continue
				for (const name of names.split(",")) {
					const [read] = name.trim().split(/\s+as\s+/)
					if (read) needsProbe.add(read)
				}
			}
			continue
		}
		const { scopes } = module
		const runtimeNames = new Set<string>()
		const importedExports = new Map<Binding, string>()
		for (const stmt of module.program.body) {
			if (stmt.type !== "ImportDeclaration") continue
			const src = stmt.source.value
			if (src === "arktype/runtime") {
				for (const spec of stmt.specifiers) {
					if (spec.type === "ImportNamespaceSpecifier")
						runtimeNames.add(spec.local.name)
				}
			} else if (src in codes) {
				for (const spec of stmt.specifiers) {
					if (spec.type !== "ImportSpecifier") continue
					const b = scopes.bindingsById.get(spec.local)
					const expName =
						spec.imported.type === "Identifier" ?
							spec.imported.name
						:	spec.imported.value
					if (b) importedExports.set(b, expName)
				}
			}
		}
		const rtMember = (node: Node | null | undefined): string | undefined =>
			(
				node?.type === "MemberExpression" &&
				!node.computed &&
				node.object.type === "Identifier" &&
				runtimeNames.has(node.object.name) &&
				node.property.type === "Identifier"
			) ?
				node.property.name
			:	undefined
		const inspect = (
			binding: Binding,
			exportName: string,
			seen = new Set<Binding>()
		): void => {
			if (seen.has(binding)) return
			seen.add(binding)
			for (const { id } of binding.references) {
				const p = id.parent
				if (!p) continue
				if (p.type === "CallExpression" && p.callee === id) {
					if (isInsideDirectFn(id)) needsProbe.add(exportName)
					continue
				}
				if (
					p.type === "VariableDeclarator" &&
					p.init === id &&
					p.id.type === "Identifier"
				) {
					const alias = scopes.bindingsById.get(p.id)
					if (alias) inspect(alias, exportName, seen)
					continue
				}
				if (
					p.type === "MemberExpression" &&
					!p.computed &&
					p.object === id &&
					p.property.type === "Identifier" &&
					(p.property.name === "_" || p.property.name === "allows")
				) {
					subProp.set(exportName, p.property.name)
					const gp = p.parent
					if (
						gp?.type === "CallExpression" &&
						gp.callee === p &&
						isInsideDirectFn(id)
					)
						needsProbe.add(exportName)
					continue
				}
				if (
					p.type === "CallExpression" &&
					p.arguments[0] === id &&
					(rtMember(p.callee) === "dSubOf" || rtMember(p.callee) === "allowsOf")
				) {
					subProp.set(
						exportName,
						rtMember(p.callee) === "dSubOf" ? "_" : "allows"
					)
					const gp = p.parent
					if (
						gp?.type === "VariableDeclarator" &&
						gp.id.type === "Identifier"
					) {
						const alias = scopes.bindingsById.get(gp.id)
						if (alias) inspect(alias, exportName, seen)
					} else if (
						gp?.type === "CallExpression" &&
						gp.callee === p &&
						isInsideDirectFn(id)
					)
						needsProbe.add(exportName)
				}
			}
		}
		for (const [binding, exportName] of importedExports)
			inspect(binding, exportName)
	}
	return { needsProbe, subProp }
}

// strips function _$d probe wrappers from Direct object/array checks that are never
// called directly as a required property target, drops !dNO(d) on dObjK cases, and
// hoists !dNO(d) into object validator creators on non-sub-referenced models
const stripUnusedProbes = (
	code: string,
	isComplete: boolean,
	external?: ExternalProbeUsage
): string => {
	if (!code.includes("function _$d(") && !code.includes(".dNO(")) return code
	const module = new SourceModule("strip.js", code, "strip.js")
	if (module.parseErrors.length) return code
	const { scopes } = module
	const runtimeNames = new Set<string>()
	for (const binding of Object.values(scopes.root.bindings)) {
		if (
			importSourceOf(binding) === "arktype/runtime" &&
			isNamespaceImport(binding)
		)
			runtimeNames.add(binding.name)
	}
	const defaultRt = [...runtimeNames][0]
	const rtMember = (node: Node | null | undefined): string | undefined =>
		(
			node?.type === "MemberExpression" &&
			!node.computed &&
			node.object.type === "Identifier" &&
			runtimeNames.has(node.object.name) &&
			node.property.type === "Identifier"
		) ?
			node.property.name
		:	undefined

	const bindingNeedsProbe = (
		binding: Binding,
		seen = new Set<Binding>()
	): boolean => {
		if (seen.has(binding)) return false
		seen.add(binding)
		if (!isComplete && binding.exportNames.length) return true
		if (
			external &&
			binding.exportNames.some(name => external.needsProbe.has(name))
		)
			return true
		for (const ref of binding.references) {
			const { id } = ref
			const p = id.parent
			if (!p) continue
			if (p.type === "CallExpression" && p.callee === id) {
				if (!isAtTopLevel(id)) return true
				continue
			}
			if (
				p.type === "MemberExpression" &&
				!p.computed &&
				p.object === id &&
				p.property.type === "Identifier" &&
				(p.property.name === "_" || p.property.name === "allows")
			) {
				const gp = p.parent
				if (
					gp?.type === "CallExpression" &&
					gp.callee === p &&
					!isAtTopLevel(id)
				)
					return true
				continue
			}
			if (
				p.type === "CallExpression" &&
				p.arguments[0] === id &&
				(rtMember(p.callee) === "dSubOf" || rtMember(p.callee) === "allowsOf")
			) {
				const gp = p.parent
				if (gp?.type === "VariableDeclarator" && gp.id.type === "Identifier") {
					const alias = scopes.bindingsById.get(gp.id)
					if (alias && bindingNeedsProbe(alias, seen)) return true
				} else if (
					gp?.type === "CallExpression" &&
					gp.callee === p &&
					!isAtTopLevel(id)
				)
					return true
			}
		}
		return false
	}

	const bindingExposesSub = (binding: Binding): boolean =>
		(!!external &&
			binding.exportNames.some(name => external.subProp.has(name))) ||
		binding.references.some(({ id }) => {
			const p = id.parent
			if (!p) return false
			if (
				p.type === "MemberExpression" &&
				!p.computed &&
				p.object === id &&
				p.property.type === "Identifier" &&
				(p.property.name === "_" || p.property.name === "allows")
			)
				return true
			return (
				p.type === "CallExpression" &&
				p.arguments[0] === id &&
				(rtMember(p.callee) === "dSubOf" || rtMember(p.callee) === "allowsOf")
			)
		})

	const isObjKCaseValue = (node: Node): boolean => {
		const prop = node.parent
		if (prop?.type !== "Property" || prop.value !== node) return false
		const obj = prop.parent
		if (obj?.type !== "ObjectExpression") return false
		const call = obj.parent
		if (call?.type !== "CallExpression") return false
		const fn = rtMember(call.callee)
		return (
			(fn === "dObjK" && call.arguments[1] === obj) ||
			(fn === "dObjKOr" && call.arguments[2] === obj)
		)
	}

	const isDirectUnwrapPosition = (node: Node): boolean => {
		const p = node.parent
		if (!p) return false
		if (p.type === "CallExpression" && p.callee !== node) {
			const fn = rtMember(p.callee)
			const idx = fn ? directUnwrapArg[fn] : undefined
			return idx !== undefined && p.arguments[idx] === node
		}
		if (p.type === "Property" && p.value === node) {
			const obj = p.parent
			if (
				obj?.type === "ObjectExpression" &&
				obj.parent?.type === "CallExpression"
			) {
				const fn = rtMember(obj.parent.callee)
				return (
					(fn === "dObjK" && obj.parent.arguments[1] === obj) ||
					(fn === "dObjKOr" && obj.parent.arguments[2] === obj) ||
					(fn === "dDom" && obj.parent.arguments[0] === obj)
				)
			}
		}
		if (p.type === "ArrayExpression" && p.parent?.type === "CallExpression") {
			const fn = rtMember(p.parent.callee)
			return (fn === "dUnion" || fn === "dAlike") && p.parent.arguments[0] === p
		}
		return false
	}

	const probeSelfOf = (
		binding: Binding,
		wrappedByCreate: boolean
	): string | undefined => {
		if (!wrappedByCreate) return binding.name
		let hasCheck = false
		let hasAllows = false
		for (const { id } of binding.references) {
			const p = id.parent
			if (!p) continue
			if (
				p.type === "MemberExpression" &&
				!p.computed &&
				p.object === id &&
				p.property.type === "Identifier"
			) {
				if (p.property.name === "_") hasCheck = true
				else if (p.property.name === "allows") hasAllows = true
			} else if (p.type === "CallExpression" && p.arguments[0] === id) {
				const m = rtMember(p.callee)
				if (m === "dSubOf") hasCheck = true
				else if (m === "allowsOf") hasAllows = true
			}
		}
		if (external) {
			for (const name of binding.exportNames) {
				const prop = external.subProp.get(name)
				if (prop === "_") hasCheck = true
				else if (prop === "allows") hasAllows = true
			}
		}
		return (
			hasCheck ? `${binding.name}._`
			: hasAllows ? `${binding.name}.allows`
			: undefined
		)
	}

	// inspect top-level create* declarations for object-guard hoisting (isComplete only)
	const baseCreators = new Map<string, BaseCreatorInfo>()
	const resolveCreator = (
		name: string,
		seen = new Set<string>()
	): { base: BaseCreatorInfo; finder: string | undefined } | undefined => {
		if (!isComplete || !defaultRt || seen.has(name)) return
		seen.add(name)
		const binding = scopes.root.bindings[name]
		if (!binding || binding.declaration.type !== "VariableDeclarator") return
		const init = binding.declaration.init
		if (!init) return
		if (init.type === "Identifier") return resolveCreator(init.name, seen)
		if (init.type !== "ArrowFunctionExpression") return
		const initSrc = code.slice(init.start, init.end)
		if (init.body.type === "CallExpression") {
			if (
				init.params.length === 1 &&
				init.params[0].type === "Identifier" &&
				init.body.callee.type === "Identifier" &&
				init.body.arguments.length === 2 &&
				init.body.arguments[0].type === "Identifier" &&
				init.body.arguments[0].name === init.params[0].name
			) {
				const target = resolveCreator(init.body.callee.name, seen)
				if (target && target.finder === undefined && target.base.hasFound) {
					return {
						base: target.base,
						finder: code.slice(
							init.body.arguments[1].start,
							init.body.arguments[1].end
						)
					}
				}
			}
			return
		}
		let info = baseCreators.get(name)
		if (!info) {
			if (
				initSrc.includes("allows:") ||
				initSrc.includes("_:") ||
				initSrc.includes("_o")
			)
				return
			const allowsIdx = initSrc.indexOf("allows(data) ?")
			if (
				allowsIdx < 0 ||
				initSrc.indexOf("allows(data) ?", allowsIdx + 1) >= 0
			)
				return
			const hasFound = init.params.length === 2
			if (
				init.params.length < 1 ||
				init.params.length > 2 ||
				init.params[0].type !== "Identifier" ||
				init.params[0].name !== "allows"
			)
				return
			let subAllowsStart: number | undefined
			const checkIdx = initSrc.indexOf("validator._ = allows")
			if (checkIdx >= 0)
				subAllowsStart = init.start + checkIdx + "validator._ = ".length
			else {
				const aIdx = initSrc.indexOf("validator.allows = allows")
				if (aIdx >= 0)
					subAllowsStart = init.start + aIdx + "validator.allows = ".length
				else if (initSrc.includes(".allows =")) return
			}
			const lastParam = init.params[init.params.length - 1]
			const stmt = statementOf(binding.declaration)
			info = {
				name,
				declEnd: stmt.end,
				paramsEnd: lastParam.end,
				hasFound,
				allowsCallStart: init.start + allowsIdx,
				subAllowsStart,
				rtName: defaultRt
			}
			baseCreators.set(name, info)
		}
		return { base: info, finder: undefined }
	}

	const edits = new MagicString(code)
	let changed = false
	const createObjSites: CreateObjSite[] = []
	const createDiscSites: CreateDiscSite[] = []
	const subObjSites: SubObjSite[] = []
	const unwrapWrapperSites = new Map<
		string,
		{ prop: Node; arg: Node; target: string }[]
	>()
	const keyFormSites = new Map<
		string,
		{
			prop: Node
			arg0: Node
			keyLit: string
			unwrapArg?: Node | undefined
			unwrapTarget?: string | undefined
		}[]
	>()
	const replacedR = new Set<number>()

	const keyOfPropArg = (arg: Node | undefined): string | undefined => {
		if (!arg) return undefined
		if (
			arg.type === "MemberExpression" &&
			arg.object.type === "Identifier" &&
			arg.object.name === "d"
		) {
			if (!arg.computed && arg.property.type === "Identifier")
				return JSON.stringify(arg.property.name)
			if (
				arg.computed &&
				arg.property.type === "Literal" &&
				typeof arg.property.value === "string"
			)
				return JSON.stringify(arg.property.value)
		}
		if (arg.type === "Identifier" && arg.name === "_$r") {
			for (
				let cur: Node | null | undefined = arg.parent;
				cur;
				cur = cur.parent
			) {
				if (cur.type === "FunctionExpression" && cur.id?.name === "_$d") {
					const m = /\(_\$r = d\.([\w$]+),/.exec(
						code.slice(cur.start, cur.start + 120)
					)
					return m ? JSON.stringify(m[1]) : undefined
				}
			}
		}
		return undefined
	}

	const tryRecordCreateObj = (
		fnNode: Node,
		bodyStart: number,
		bodyEnd: number,
		isPlainOrDT: boolean,
		needs: boolean,
		selfExpr: string | undefined,
		dNOExpr: string,
		dFExpr: string | undefined,
		hoistKey?: string
	): boolean => {
		if (
			!isComplete ||
			!isPlainOrDT ||
			code.slice(bodyStart, bodyEnd) === "true"
		)
			return false
		let inner: Node = fnNode
		let dtCall: Node | undefined
		if (
			inner.parent?.type === "CallExpression" &&
			inner.parent.arguments[0] === inner &&
			rtMember(inner.parent.callee) === "dT"
		) {
			dtCall = inner.parent
			inner = inner.parent
		}
		const call = inner.parent
		if (
			call?.type !== "CallExpression" ||
			call.arguments.length !== 1 ||
			call.arguments[0] !== inner ||
			call.callee.type !== "Identifier" ||
			!call.callee.name.startsWith("create")
		)
			return false
		const decl = call.parent
		if (
			decl?.type !== "VariableDeclarator" ||
			decl.init !== call ||
			decl.id.type !== "Identifier"
		)
			return false
		const binding = scopes.bindingsById.get(decl.id)
		if (!binding) return false
		const resolved = resolveCreator(call.callee.name)
		if (!resolved) return false
		// if validator exposes ._ or .allows, require baseCreator to support dSub(allows)
		if (
			(needs || bindingExposesSub(binding)) &&
			resolved.base.subAllowsStart === undefined
		)
			return false
		const variantKey = `${resolved.base.name}\0${resolved.finder ?? ""}`
		createObjSites.push({
			callee: call.callee,
			fnNode,
			dtCall,
			bodyStart,
			bodyEnd,
			variantKey,
			baseName: resolved.base.name,
			finder: resolved.finder,
			needs,
			selfExpr,
			dNOExpr,
			dFExpr,
			hoistKey
		})
		return true
	}

	walk(module.program, node => {
		if (
			isComplete &&
			node.type === "CallExpression" &&
			node.callee.type === "Identifier" &&
			node.callee.name.startsWith("create") &&
			node.arguments.length === 1 &&
			node.arguments[0].type === "CallExpression" &&
			rtMember(node.arguments[0].callee) === "dObjK" &&
			node.arguments[0].arguments.length === 2 &&
			node.arguments[0].arguments[0].type === "Literal" &&
			typeof node.arguments[0].arguments[0].value === "string"
		) {
			const calleeBinding = scopes.root.bindings[node.callee.name]
			if (calleeBinding) {
				const discCall = node.arguments[0]
				const rtObj = (discCall.callee as MemberExpression).object
				if (rtObj.type === "Identifier") {
					const resolved = resolveCreator(node.callee.name)
					createDiscSites.push({
						call: node,
						casesNode: discCall.arguments[1],
						calleeName: node.callee.name,
						baseName: resolved?.base.name ?? node.callee.name,
						finder: resolved?.finder,
						hasFound: resolved?.base.hasFound ?? false,
						rtName: rtObj.name,
						keyRaw: code.slice(
							discCall.arguments[0].start,
							discCall.arguments[0].end
						),
						declEnd:
							resolved?.base.declEnd ??
							statementOf(calleeBinding.declaration).end
					})
				}
			}
			return true
		}
		if (isComplete && node.type === "CallExpression") {
			const fn = rtMember(node.callee)
			if (fn === "dNa" || fn === "dAr" || fn === "dArB") {
				const keyLit = keyOfPropArg(node.arguments[0])
				if (keyLit) {
					const wrapper = fn === "dNa" ? "dNaK" : "dArK"
					const arg1 = fn !== "dNa" ? node.arguments[1] : undefined
					const unwrapArg =
						(
							arg1?.type === "MemberExpression" &&
							!arg1.computed &&
							arg1.object.type === "Identifier" &&
							arg1.property.type === "Identifier" &&
							(arg1.property.name === "_" || arg1.property.name === "allows")
						) ?
							arg1
						:	undefined
					let list = keyFormSites.get(wrapper)
					if (!list) keyFormSites.set(wrapper, (list = []))
					list.push({
						prop: (node.callee as MemberExpression).property,
						arg0: node.arguments[0],
						keyLit,
						unwrapArg,
						unwrapTarget:
							unwrapArg ?
								(unwrapArg.object as { name: string }).name
							:	undefined
					})
				}
			}
		}
		if (
			node.type === "MemberExpression" &&
			!node.computed &&
			node.object.type === "Identifier" &&
			node.property.type === "Identifier" &&
			(node.property.name === "_" || node.property.name === "allows")
		) {
			if (isDirectUnwrapPosition(node)) {
				edits.overwrite(node.start, node.end, node.object.name)
				changed = true
				return true
			}
			const p = node.parent
			if (p?.type === "CallExpression" && p.callee !== node) {
				const fn = rtMember(p.callee)
				const wrap = fn ? directUnwrapWrapper[fn] : undefined
				if (wrap && p.arguments[wrap[0]] === node) {
					let list = unwrapWrapperSites.get(wrap[1])
					if (!list) unwrapWrapperSites.set(wrap[1], (list = []))
					list.push({
						prop: (p.callee as MemberExpression).property,
						arg: node,
						target: node.object.name
					})
				}
			}
			return true
		}
		if (
			node.type === "CallExpression" &&
			(rtMember(node.callee) === "dSubOf" ||
				rtMember(node.callee) === "allowsOf") &&
			node.arguments.length === 1 &&
			node.arguments[0].type === "Identifier" &&
			isDirectUnwrapPosition(node)
		) {
			edits.overwrite(node.start, node.end, node.arguments[0].name)
			changed = true
			return true
		}
		if (node.type === "ArrowFunctionExpression") {
			const src = code.slice(node.start, node.end)
			const arrowMatch = /^(d => !([\w$]+)\.dNO\(d\) && )([\S\s]+)$/.exec(src)
			if (!arrowMatch) return true
			const [, prefix, rtName] = arrowMatch
			if (!runtimeNames.has(rtName)) return true
			const bodyStart = node.start + prefix.length
			const bodyEnd = node.end
			let cur: Node = node
			while (
				cur.parent?.type === "CallExpression" &&
				cur.parent.arguments[0] === cur
			) {
				const member = rtMember(cur.parent.callee)
				if (member && transparentProbeWrappers.has(member)) cur = cur.parent
				else break
			}
			if (isObjKCaseValue(cur)) {
				edits.overwrite(node.start, bodyStart, "d => ")
				changed = true
				return true
			}
			tryRecordCreateObj(
				node,
				bodyStart,
				bodyEnd,
				true,
				false,
				undefined,
				`${rtName}.dNO`,
				undefined
			)
			return true
		}
		if (node.type !== "FunctionExpression" || node.id?.name !== "_$d")
			return true
		let cur: Node = node
		let wrappedByCreate = false
		let isOnlyDT = true
		while (
			cur.parent?.type === "CallExpression" &&
			cur.parent.arguments[0] === cur
		) {
			const callee = cur.parent.callee
			const member = rtMember(callee)
			const isCreate =
				callee.type === "Identifier" && callee.name.startsWith("create")
			if (member && transparentProbeWrappers.has(member)) {
				if (member !== "dT") isOnlyDT = false
				cur = cur.parent
			} else if (isCreate) {
				wrappedByCreate = true
				cur = cur.parent
			} else break
		}
		let needs = false
		let selfExpr: string | undefined
		if (
			cur.parent?.type === "VariableDeclarator" &&
			cur.parent.init === cur &&
			cur.parent.id.type === "Identifier"
		) {
			const binding = scopes.bindingsById.get(cur.parent.id)
			if (!binding || bindingNeedsProbe(binding)) {
				needs = true
				selfExpr = binding && probeSelfOf(binding, wrappedByCreate)
			}
		} else if (
			cur.parent?.type === "CallExpression" &&
			cur.parent.callee === cur
		)
			needs = true

		const src = code.slice(node.start, node.end)
		const hoistOpenMatch =
			/^(function _\$d\(d\) { let _\$r; return d != null && \(_\$r = d\.([\w$]+), d instanceof Object \|\| (?:!([\w$.]*dNO)\(d\)|Object\(d\) === d)\) \? )([\S\s]+)( : ([\w$.]*(?:dCF\[0\]|dF))\(d, _\$d\) })$/.exec(
				src
			)
		if (hoistOpenMatch) {
			const [, prefix, hoistKey, dNOExpr, , suffix, dFExpr] = hoistOpenMatch
			const bodyStart = node.start + prefix.length
			const bodyEnd = node.end - suffix.length
			if (
				tryRecordCreateObj(
					node,
					bodyStart,
					bodyEnd,
					isOnlyDT,
					needs,
					selfExpr,
					dNOExpr ?? `${defaultRt}.dNO`,
					dFExpr,
					hoistKey
				)
			)
				return true
			if (!needs && isObjKCaseValue(cur)) {
				const rIdx = code.indexOf("_$r", bodyStart)
				if (rIdx >= 0 && rIdx < bodyEnd)
					edits.overwrite(rIdx, rIdx + 3, `d.${hoistKey}`)
				edits.overwrite(node.start, bodyStart, "d => ")
				edits.remove(bodyEnd, node.end)
				changed = true
			} else if (
				isComplete &&
				defaultRt &&
				!wrappedByCreate &&
				isOnlyDT &&
				!isObjKCaseValue(cur)
			) {
				subObjSites.push({
					fnNode: node,
					dtCall:
						(
							node.parent?.type === "CallExpression" &&
							node.parent.arguments[0] === node &&
							rtMember(node.parent.callee) === "dT"
						) ?
							node.parent
						:	undefined,
					bodyStart,
					bodyEnd,
					rtName: defaultRt,
					hoistKey
				})
			}
			return true
		}
		const openMatch =
			/^(function _\$d\(d\) { return ([\w$.]*dNO)\(d\) \? ([\w$.]*(?:dCF\[0\]|dF))\(d, _\$d\) : )([\S\s]+)( })$/.exec(
				src
			)
		if (openMatch) {
			const [, prefix, dNOExpr, dFExpr, body, suffix] = openMatch
			const bodyStart = node.start + prefix.length
			const bodyEnd = node.end - suffix.length
			if (
				tryRecordCreateObj(
					node,
					bodyStart,
					bodyEnd,
					isOnlyDT,
					needs,
					selfExpr,
					dNOExpr,
					dFExpr
				)
			)
				return true
			if (
				isComplete &&
				defaultRt &&
				!wrappedByCreate &&
				isOnlyDT &&
				needs &&
				body !== "true" &&
				!isObjKCaseValue(cur)
			) {
				subObjSites.push({
					fnNode: node,
					dtCall:
						(
							node.parent?.type === "CallExpression" &&
							node.parent.arguments[0] === node &&
							rtMember(node.parent.callee) === "dT"
						) ?
							node.parent
						:	undefined,
					bodyStart,
					bodyEnd,
					rtName: defaultRt,
					selfExpr,
					dNOExpr,
					dFExpr
				})
				return true
			}
			if (needs && !selfExpr) return true
			if (!needs && body === "true")
				edits.overwrite(node.start, node.end, `d => !${dNOExpr}(d)`)
			else {
				edits.overwrite(
					node.start,
					bodyStart,
					needs ? `d => ${dNOExpr}(d) ? ${dFExpr}(d, ${selfExpr}) : `
					: isObjKCaseValue(cur) ? "d => "
					: `d => !${dNOExpr}(d) && `
				)
				edits.remove(bodyEnd, node.end)
			}
			changed = true
			return true
		}
		if (needs && !selfExpr) return true
		const closedMatch =
			/^(function _\$d\(d\) { if \(([\w$.]*dNO)\(d\)\) return ([\w$.]*(?:dCF\[0\]|dF))\(d, _\$d\); )([\S\s]+)( })$/.exec(
				src
			)
		if (closedMatch) {
			const [, prefix, dNOExpr, dFExpr] = closedMatch
			const restStart = node.start + prefix.length
			edits.overwrite(
				node.start,
				restStart,
				needs ? `d => { if (${dNOExpr}(d)) return ${dFExpr}(d, ${selfExpr}); `
				: isObjKCaseValue(cur) ? "d => { "
				: `d => { if (${dNOExpr}(d)) return false; `
			)
			changed = true
			return true
		}
		const arrMatch =
			/^(function _\$d\(d\) { if \(!Array\.isArray\(d\)\) return ([\w$.]*d(?:F|CF\[0\]))\(d, _\$d\); )([\S\s]+)( })$/.exec(
				src
			)
		if (arrMatch) {
			const arrCall = node.parent
			if (
				!wrappedByCreate &&
				arrCall?.type === "CallExpression" &&
				arrCall.arguments[0] === node &&
				arrCall.arguments.length >= 2 &&
				arrCall.callee.type === "MemberExpression"
			) {
				const arrMember = rtMember(arrCall.callee)
				if (
					(arrMember === "dArrL" && arrCall.arguments.length === 2) ||
					(arrMember === "dArrLT" && arrCall.arguments.length === 2) ||
					(arrMember === "dArrLF" && arrCall.arguments.length <= 3)
				) {
					edits.overwrite(
						arrCall.callee.property.start,
						arrCall.callee.property.end,
						arrMember.replace("L", "")
					)
					edits.remove(node.start, arrCall.arguments[1].start)
					if (arrMember === "dArrLF" && arrCall.arguments.length === 3)
						edits.appendLeft(arrCall.arguments[2].start, "void 0, void 0, ")

					changed = true
					return false
				}
			}
			const [, prefix, dFExpr] = arrMatch
			const restStart = node.start + prefix.length
			edits.overwrite(
				node.start,
				restStart,
				needs ?
					`d => { if (!Array.isArray(d)) return ${dFExpr}(d, ${selfExpr}); `
				:	`d => { if (!Array.isArray(d)) return false; `
			)
			changed = true
		}
		return true
	})

	const keyEditedProps = new Set<number>()
	for (const [wrapper, sites] of keyFormSites) {
		const hasOpt =
			wrapper === "dArK" ? code.includes(".dOptA(") : code.includes(".dOptNa(")
		const minSites =
			hasOpt ? 1
			: wrapper === "dArK" && code.includes(".dArB(") ? 2
			: 16
		if (sites.length < minSites) continue
		for (const { prop, arg0, keyLit, unwrapArg, unwrapTarget } of sites) {
			edits.overwrite(prop.start, prop.end, wrapper)
			edits.overwrite(arg0.start, arg0.end, `d, ${keyLit}`)
			if (unwrapArg && unwrapTarget)
				edits.overwrite(unwrapArg.start, unwrapArg.end, unwrapTarget)
			keyEditedProps.add(prop.start)
			if (arg0.type === "Identifier" && arg0.name === "_$r")
				replacedR.add(arg0.start)
		}
		changed = true
	}

	for (const [wrapper, sites] of unwrapWrapperSites) {
		const remaining = sites.filter(s => !keyEditedProps.has(s.prop.start))
		if (remaining.length < 16) continue
		for (const { prop, arg, target } of remaining) {
			edits.overwrite(prop.start, prop.end, wrapper)
			edits.overwrite(arg.start, arg.end, target)
		}
		changed = true
	}

	let usedDSub = false
	if (createObjSites.length) {
		const byBase = new Map<string, CreateObjSite[]>()
		for (const site of createObjSites) {
			let list = byBase.get(site.baseName)
			if (!list) byBase.set(site.baseName, (list = []))
			list.push(site)
		}
		for (const [baseName, sites] of byBase) {
			const base = baseCreators.get(baseName)!
			if (sites.length < 4) {
				// fallback: strip deferred FunctionExpression sites normally
				for (const site of sites) {
					if (site.fnNode.type === "FunctionExpression" && !site.hoistKey) {
						if (site.needs && !site.selfExpr) continue
						edits.overwrite(
							site.fnNode.start,
							site.bodyStart,
							site.needs ?
								`d => ${site.dNOExpr}(d) ? ${site.dFExpr}(d, ${site.selfExpr}) : `
							:	`d => !${site.dNOExpr}(d) && `
						)
						edits.remove(site.bodyEnd, site.fnNode.end)
						changed = true
					}
				}
				continue
			}
			edits.appendRight(base.paramsEnd, ", _o")
			edits.prependLeft(
				base.allowsCallStart,
				`(!_o || !${base.rtName}.dNO(data)) && `
			)
			if (base.subAllowsStart !== undefined) {
				usedDSub = true
				edits.overwrite(
					base.subAllowsStart,
					base.subAllowsStart + 6,
					`_o ? ${base.rtName}.dSub(allows) : allows`
				)
			}
			const dtCounts = new Map<string, number>()
			for (const site of sites) {
				if (site.dtCall) {
					dtCounts.set(
						site.variantKey,
						(dtCounts.get(site.variantKey) ?? 0) + 1
					)
				}
			}
			const variants = new Map<string, string>()
			const dtVariants = new Map<string, string>()
			let variantIdx = 0
			const variantDecls: string[] = []
			// count repeated leading required property checks `<head>(d.<prop>) && ` per variant
			const leadPattern = /^([\w$]+)\((_\$r|d\.([\w$]+))\) && /
			const sitePlan: {
				site: CreateObjSite
				foldDt: boolean
				vName: string
				lead:
					| {
							head: string
							prop: string
							len: number
							rIdx: number | undefined
					  }
					| undefined
			}[] = []
			const leadCounts = new Map<string, number>()
			const leadMinStart = new Map<string, number>()
			for (const site of sites) {
				const foldDt =
					!!site.dtCall && (dtCounts.get(site.variantKey) ?? 0) >= 4
				let vName: string
				if (foldDt) {
					vName = dtVariants.get(site.variantKey) ?? ""
					if (!vName) {
						vName = `${baseName}_t${variantIdx++}`
						dtVariants.set(site.variantKey, vName)
						const secondArg =
							site.finder !== undefined ? `, ${site.finder}`
							: base.hasFound ? ", void 0"
							: ""
						variantDecls.push(
							`\nconst ${vName} = allows => ${baseName}(${base.rtName}.dT(allows)${secondArg}, 1)`
						)
					}
				} else {
					vName = variants.get(site.variantKey) ?? ""
					if (!vName) {
						vName = `${baseName}_o${variantIdx++}`
						variants.set(site.variantKey, vName)
						const secondArg =
							site.finder !== undefined ? `, ${site.finder}`
							: base.hasFound ? ", void 0"
							: ""
						variantDecls.push(
							`\nconst ${vName} = allows => ${baseName}(allows${secondArg}, 1)`
						)
					}
				}
				const bodyText = code.slice(site.bodyStart, site.bodyEnd)
				let lead:
					| {
							head: string
							prop: string
							len: number
							rIdx: number | undefined
					  }
					| undefined
				const lm = leadPattern.exec(bodyText)
				if (lm) {
					const head = lm[1]
					const isR = lm[2] === "_$r"
					const prop = isR ? site.hoistKey : lm[3]
					const headBinding = scopes.root.bindings[head]
					if (
						prop &&
						headBinding &&
						!head.startsWith("create") &&
						!runtimeNames.has(head)
					) {
						const lk = `${vName}\0${head}\0${prop}`
						leadCounts.set(lk, (leadCounts.get(lk) ?? 0) + 1)
						const prevMin = leadMinStart.get(lk)
						if (prevMin === undefined || site.fnNode.start < prevMin)
							leadMinStart.set(lk, site.fnNode.start)
						lead = {
							head,
							prop,
							len: lm[0].length,
							rIdx: isR ? site.bodyStart + lm[1].length + 1 : undefined
						}
					}
				}
				sitePlan.push({ site, foldDt, vName, lead })
			}
			const preVariants = new Map<string, string>()
			let preIdx = 0
			for (const { site, foldDt, vName, lead } of sitePlan) {
				let targetCallee = vName
				let trimLead = 0
				if (lead) {
					const lk = `${vName}\0${lead.head}\0${lead.prop}`
					const headBinding = scopes.root.bindings[lead.head]!
					const headEnd = statementOf(headBinding.declaration).end
					if (
						(leadCounts.get(lk) ?? 0) >= 16 &&
						headEnd < (leadMinStart.get(lk) ?? 0)
					) {
						let pName = preVariants.get(lk)
						if (!pName) {
							pName = `${vName}_p${preIdx++}`
							preVariants.set(lk, pName)
							variantDecls.push(
								`\nconst ${pName} = rest => ${vName}(${base.rtName}.dPre(${JSON.stringify(lead.prop)}, ${lead.head}, rest))`
							)
						}
						targetCallee = pName
						trimLead = lead.len
					}
				}
				if (site.hoistKey) {
					const rIdx = code.indexOf("_$r", site.bodyStart)
					if (
						rIdx >= 0 &&
						rIdx < site.bodyEnd &&
						!replacedR.has(rIdx) &&
						!(trimLead && lead?.rIdx === rIdx)
					)
						edits.overwrite(rIdx, rIdx + 3, `d.${site.hoistKey}`)
				}
				edits.overwrite(site.callee.start, site.callee.end, targetCallee)
				if (foldDt) {
					edits.overwrite(
						site.dtCall!.start,
						site.bodyStart + trimLead,
						"d => "
					)
					edits.remove(site.bodyEnd, site.dtCall!.end)
				} else {
					edits.overwrite(site.fnNode.start, site.bodyStart + trimLead, "d => ")
					if (site.bodyEnd < site.fnNode.end)
						edits.remove(site.bodyEnd, site.fnNode.end)
				}
			}
			edits.appendRight(base.declEnd, variantDecls.join(""))
			changed = true
		}
	}
	if (subObjSites.length) {
		for (const site of subObjSites) {
			if (!usedDSub) {
				if (!site.hoistKey && site.selfExpr && site.dNOExpr && site.dFExpr) {
					edits.overwrite(
						site.fnNode.start,
						site.bodyStart,
						`d => ${site.dNOExpr}(d) ? ${site.dFExpr}(d, ${site.selfExpr}) : `
					)
					edits.remove(site.bodyEnd, site.fnNode.end)
					changed = true
				}
				continue
			}
			if (site.hoistKey) {
				const rIdx = code.indexOf("_$r", site.bodyStart)
				if (rIdx >= 0 && rIdx < site.bodyEnd && !replacedR.has(rIdx))
					edits.overwrite(rIdx, rIdx + 3, `d.${site.hoistKey}`)
			}
			if (site.dtCall) {
				edits.prependLeft(
					site.dtCall.start,
					`/* @__PURE__ */ ${site.rtName}.dSub(`
				)
				edits.overwrite(site.fnNode.start, site.bodyStart, "d => ")
				edits.remove(site.bodyEnd, site.fnNode.end)
				edits.appendRight(site.dtCall.end, ")")
			} else {
				edits.overwrite(
					site.fnNode.start,
					site.bodyStart,
					`/* @__PURE__ */ ${site.rtName}.dSub(d => `
				)
				edits.overwrite(site.bodyEnd, site.fnNode.end, ")")
			}
			changed = true
		}
	}
	if (createDiscSites.length) {
		const byGroup = new Map<string, CreateDiscSite[]>()
		for (const site of createDiscSites) {
			const k = `${site.baseName}\0${site.finder ?? ""}\0${site.rtName}\0${site.keyRaw}`
			let list = byGroup.get(k)
			if (!list) byGroup.set(k, (list = []))
			list.push(site)
		}
		let discIdx = 0
		for (const sites of byGroup.values()) {
			if (sites.length < 4) continue
			const { baseName, finder, rtName, keyRaw, declEnd } = sites[0]
			const vName = `${baseName}_k${discIdx++}`
			const secondArg = finder !== undefined ? `, ${finder}` : ""
			edits.appendRight(
				declEnd,
				`\nconst ${vName} = cases => ${baseName}(${rtName}.dObjK(${keyRaw}, cases)${secondArg})`
			)
			for (const site of sites) {
				edits.overwrite(site.call.start, site.casesNode.start, `${vName}(`)
				edits.overwrite(site.casesNode.end, site.call.end, ")")
			}
			changed = true
		}
	}
	return changed ? edits.toString() : code
}

interface SharedModules {
	// each module declaring units, by its specifier
	modules: Record<string, string>
	// the module declaring each unit one does
	declaredIn: Record<string, string>
	// the rest, reading them, and them
	codes: Record<string, string>
}

// a bundler that splits a bundle into chunks copies a module too small for a
// chunk of its own into each chunk reading it, as webpack and Rspack do, and
// what most validators read is a few small units: what creates one, a check
// like a string's of some length. Declared in one module, they're copied where
// the runtime they read is, which a chunk the others load already holds. This
// many readers repay naming it in each
const minCommonReaders = 8

// the units enough others read as one module, with what those read, and each
// set of units the same sites reach as one: a bundler writes a module two
// others read apart from both, with a wrapper and a read of it in each, which
// units always loaded together needn't each pay. Undefined where no two share
// a module
const sharedModulesOf = (
	codes: Record<string, string>,
	siteTexts: string[]
): SharedModules | undefined => {
	const readsOf = (code: string) =>
		new Set(
			[...code.matchAll(virtualSource)]
				.map(match => match[1])
				.filter(specifier => specifier in codes)
		)
	const readers: Record<string, number> = {}
	for (const code of [...Object.values(codes), ...siteTexts])
		for (const read of readsOf(code)) readers[read] = (readers[read] ?? 0) + 1
	// a unit declaring a function, as a cell does its setter, stays its own
	const declarable = new Map<string, boolean>()
	const isDeclarable = (specifier: string): boolean => {
		let result = declarable.get(specifier)
		if (result === undefined) {
			result = !!declarationsOf({ [specifier]: codes[specifier] })
			declarable.set(specifier, result)
		}
		return result
	}
	const linkable = new Map<string, boolean>()
	const isLinkable = (specifier: string): boolean => {
		if (!linkable.has(specifier)) {
			linkable.set(specifier, false)
			linkable.set(
				specifier,
				isDeclarable(specifier) &&
					[...readsOf(codes[specifier])].every(isLinkable)
			)
		}
		return linkable.get(specifier)!
	}
	const common = new Set<string>()
	const declare = (specifier: string) => {
		if (common.has(specifier)) return
		common.add(specifier)
		for (const read of readsOf(codes[specifier])) declare(read)
	}
	for (const specifier in readers) {
		if (readers[specifier] >= minCommonReaders && isLinkable(specifier))
			declare(specifier)
	}
	// each site reaching a unit, through whichever units read it
	const sitesReaching = new Map<string, Set<number>>()
	for (const [i, text] of siteTexts.entries()) {
		const reach = (specifier: string) => {
			let sites = sitesReaching.get(specifier)
			if (!sites) sitesReaching.set(specifier, (sites = new Set()))
			if (sites.has(i)) return
			sites.add(i)
			for (const read of readsOf(codes[specifier])) reach(read)
		}
		for (const read of readsOf(text)) reach(read)
	}
	// what one site alone reaches a bundler writes into it anyway: one module
	// of it is what a call written in two of its units is declared once in
	const bySites = new Map<string, string[]>()
	for (const [specifier, sites] of sitesReaching) {
		if (common.has(specifier) || !isDeclarable(specifier)) continue
		const key = [...sites].sort((l, r) => l - r).join()
		const units = bySites.get(key)
		if (units) units.push(specifier)
		else bySites.set(key, [specifier])
	}
	// a unit reads only what at least its sites reach, so each set after those
	// more sites reach imports modules already named
	const sets = [
		[...common],
		...[...bySites.values()].sort(
			(l, r) => sitesReaching.get(r[0])!.size - sitesReaching.get(l[0])!.size
		)
	]
	const shared: SharedModules = { modules: {}, declaredIn: {}, codes: {} }
	for (const units of sets) {
		if (units.length < 2) continue
		const declarations = declarationsOf(
			Object.fromEntries(
				units.map(unit => [unit, withRenamed(codes[unit], shared.declaredIn)])
			)
		)
		const order =
			declarations && orderOf(declarations, declarations.declared.keys())
		if (!order) continue
		const code = withCallsOnce(
			[
				...declarations.imported.values(),
				...declarations.statements,
				...order.map(name => declarations.declared.get(name)!.text),
				// what each exported, one it only imports among them
				`export { ${[...declarations.exported].join(", ")} }`
			].join("\n")
		)
		const specifier = `~arktype/${hashOf(code)}`
		shared.modules[specifier] = code
		for (const unit of units) shared.declaredIn[unit] = specifier
	}
	if (!Object.keys(shared.modules).length) return
	Object.assign(shared.codes, shared.modules)
	for (const key in codes) {
		if (!(key in shared.declaredIn)) {
			shared.codes[key] = withCallsOnce(
				withRenamed(codes[key], shared.declaredIn)
			)
		}
	}
	return shared
}

const namedImport = /^import { (\S+) as (\S+) } from "([^"]+)"$/

const sideEffectImport = /^import\s*"[^"]+";?$/gm

// A bundler drops a declaration nothing reads, but not all it wrote for one:
// where it held another module's export, the minifier of Next.js keeps a read
// of that export in its place, `ns.name;`, as reading a namespace's member may
// run a getter. A unit declares more than a program reads, like the node of a
// Type only ever called, so each module is written with what the sites reach
// of it alone, through whichever units read it. One that isn't a list of
// declarations, like a cell's, is kept whole, with all it imports
const withoutUnread = (
	codes: Record<string, string>,
	siteTexts: string[],
	declaredIn: Record<string, string>
): Record<string, string> => {
	const parsed = new Map<string, Declarations | undefined>()
	const declarationsIn = (specifier: string) => {
		if (!parsed.has(specifier))
			parsed.set(specifier, declarationsOf({ [specifier]: codes[specifier] }))
		return parsed.get(specifier)
	}
	// each name reached in a module, declared or imported, or true for all
	const reached = new Map<string, Set<string> | true>()
	const reachAll = (specifier: string): void => {
		if (!(specifier in codes) || reached.get(specifier) === true) return
		const declarations = declarationsIn(specifier)
		reached.set(specifier, true)
		if (declarations) {
			for (const name of declarations.imported.keys())
				reachImport(declarations, name)
		} else reachImportsOf(codes[specifier])
	}
	// what a module read as text names of the units: each name it imports, or
	// all of a unit it reads any other way
	const reachImportsOf = (text: string): void => {
		const named = new Map<string, number>()
		for (const [, names, specifier] of text.matchAll(siteImport)) {
			named.set(specifier, (named.get(specifier) ?? 0) + 1)
			for (const name of names.split(",")) {
				const [read] = name.trim().split(/\s+as\s+/)
				if (read) reach(declaredIn[specifier] ?? specifier, read)
			}
		}
		const sources = new Map<string, number>()
		for (const [, specifier] of text.matchAll(virtualSource))
			sources.set(specifier, (sources.get(specifier) ?? 0) + 1)
		for (const [specifier, count] of sources) {
			if (count !== (named.get(specifier) ?? 0))
				reachAll(declaredIn[specifier] ?? specifier)
		}
	}
	const reachImport = (declarations: Declarations, local: string): void => {
		const text = declarations.imported.get(local)!
		const [, name, , from] = namedImport.exec(text) ?? []
		if (from) reach(declaredIn[from] ?? from, name)
		else {
			for (const [, specifier] of text.matchAll(virtualSource))
				reachAll(declaredIn[specifier] ?? specifier)
		}
	}
	const reach = (specifier: string, name: string): void => {
		if (!(specifier in codes)) return
		const known = reached.get(specifier)
		if (known === true || known?.has(name)) return
		const declarations = declarationsIn(specifier)
		if (!declarations) return reachAll(specifier)
		const { declared, imported, statements } = declarations
		const names = known ?? new Set<string>()
		names.add(name)
		if (!known) {
			reached.set(specifier, names)
			// a statement run for its effect keeps what it names
			for (const statement of statements) {
				for (const [read] of statement.matchAll(/[\w$]+/g))
					if (declared.has(read) || imported.has(read)) reach(specifier, read)
			}
		}
		if (imported.has(name)) return reachImport(declarations, name)
		for (const [read] of declared.get(name)?.reads ?? []) reach(specifier, read)
	}
	for (const text of siteTexts) reachImportsOf(text)
	const result: Record<string, string> = {}
	for (const specifier in codes) {
		const names = reached.get(specifier)
		const declarations = declarationsIn(specifier)
		result[specifier] = codes[specifier]
		// one no site reaches is left to the bundler, which drops it whole
		if (!names || names === true || !declarations) continue
		const { declared, imported, statements, exported } = declarations
		if (
			[...declared.keys()].every(name => names.has(name)) &&
			[...exported].every(name => names.has(name))
		)
			continue
		result[specifier] = [
			...(codes[specifier].match(sideEffectImport) ?? []),
			...[...imported].flatMap(([name, text]) => (names.has(name) ? text : [])),
			...statements,
			...[...declared].flatMap(([name, { text }]) =>
				names.has(name) ? text : []
			),
			`export { ${[...exported].filter(name => names.has(name)).join(", ")} }`
		].join("\n")
	}
	return result
}

const pureMarker = "/* @__PURE__ */ "

// A call written twice is shorter declared from about 18 characters, but gzip
// already writes the second as a match, so a name for it only adds to what's
// compressed: the shorter the call, the more. On an app of 128 modules writing
// validators, minified B / gzip B of its units and runtime: none 96743 / 28694;
// from 96 93588 / 28834; 64 93141 / 28871; 48 93151 / 29060; 18 92989 / 29184
const minOnceCall = 64

// The runtime makes the same checker of the same text, and nothing writes to
// one once it's made, so a call a module writes more than once is declared
// once, before the first statement reading it. Each occurrence must read only
// what the module declares or imports, or what the call itself binds, and one
// in a function not called as its statement runs must hold data alone: what
// else it names may not be set until the function's called
const withCallsOnce = (code: string, minLen = minOnceCall): string => {
	for (let pass = 0; pass < maxPasses; pass++) {
		const module = new SourceModule("once.js", code, "once.js")
		if (module.parseErrors.length) return code
		const { scopes } = module
		const sortedRefs = [...scopes.references].sort(
			(l, r) => l.id.start - r.id.start
		)
		const readsOnlyModule = (start: number, end: number) => {
			let lo = 0
			let hi = sortedRefs.length
			while (lo < hi) {
				const mid = (lo + hi) >> 1
				if (sortedRefs[mid].id.start < start) lo = mid + 1
				else hi = mid
			}
			for (let i = lo; i < sortedRefs.length; i++) {
				const { id, binding } = sortedRefs[i]
				if (id.start >= end) break
				if (
					id.end <= end &&
					binding &&
					binding.scope !== scopes.root &&
					(binding.id.start < start || binding.id.end > end)
				)
					return false
			}
			return true
		}
		const found = new Map<string, [start: number, end: number, at: number][]>()
		for (const statement of module.program.body) {
			if (statement.type === "ImportDeclaration") continue
			walk(statement, node => {
				const start = node.start - pureMarker.length
				if (
					node.type === "CallExpression" &&
					code.startsWith(pureRuntimeCall, start) &&
					node.end - node.start >= minLen
				) {
					const call = code.slice(start, node.end)
					if (
						isDeferred(node, statement) ?
							holdsOnlyData(call)
						:	readsOnlyModule(start, node.end)
					) {
						const calls = found.get(call)
						if (calls) calls.push([start, node.end, statement.start])
						else found.set(call, [[start, node.end, statement.start]])
					}
				}
				return true
			})
		}
		const edits = new MagicString(code)
		const covered: [start: number, end: number][] = []
		// the longest first, as what it holds is then written once with it
		for (const [call, calls] of [...found].sort(
			([l], [r]) => r.length - l.length
		)) {
			const free = calls.filter(
				([start]) => !covered.some(([from, to]) => from <= start && start < to)
			)
			const name = `once${hashOf(call)}`
			if (free.length < 2 || name in scopes.root.bindings) continue
			edits.prependLeft(
				Math.min(...free.map(([, , at]) => at)),
				`const ${name} = ${call}\n`
			)
			for (const [start, end] of free) {
				edits.overwrite(start, end, name)
				covered.push([start, end])
			}
		}
		if (!covered.length) return code
		code = edits.toString()
	}
	return code
}

// each of the names after what it reads as it's declared, or undefined where
// two read each other so
const orderOf = (
	{ declared, imported }: Declarations,
	names: Iterable<string>
): string[] | undefined => {
	const order: string[] = []
	const states = new Map<string, "visiting" | "done">()
	const visit = (name: string): "done" | "cycle" | undefined => {
		const declaration = declared.get(name)
		if (!declaration) return imported.has(name) ? "done" : undefined
		const state = states.get(name)
		if (state) return state === "done" ? "done" : "cycle"
		states.set(name, "visiting")
		for (const [read, isEager] of declaration.reads) {
			const visited = visit(read)
			if (!visited || (visited === "cycle" && isEager)) return
		}
		states.set(name, "done")
		order.push(name)
		return "done"
	}
	for (const name of names) if (visit(name) !== "done") return
	return order
}

// what each unit declares, imports and runs, where every unit is linkable
const declarationsOf = (
	codes: Record<string, string>,
	allowFunctions = false
): Declarations | undefined => {
	const declared = new Map<string, Declared>()
	const imported = new Map<string, string>()
	const statements = new Set<string>()
	const exported = new Set<string>()
	for (const key in codes) {
		const module = new SourceModule(`${key}.js`, codes[key], key)
		if (module.parseErrors.length) return
		const { source, scopes } = module
		// pre-bucket root-scope references by top-level statement so each
		// declaration scans only its own references instead of the whole module
		const refsByStmt = new Map<Node, Reference[]>()
		for (const ref of scopes.references) {
			if (ref.binding?.scope !== scopes.root) continue
			const stmt = statementOf(ref.id)
			let list = refsByStmt.get(stmt)
			if (!list) refsByStmt.set(stmt, (list = []))
			list.push(ref)
		}
		for (const statement of module.program.body) {
			if (statement.type === "ImportDeclaration") {
				const from = statement.source.value
				for (const specifier of statement.specifiers) {
					const local = specifier.local.name
					const text =
						specifier.type === "ImportNamespaceSpecifier" ?
							`import * as ${local} from ${JSON.stringify(from)}`
						: specifier.type === "ImportSpecifier" ?
							`import { ${exportNameOf(specifier.imported)} as ${local} } from ${JSON.stringify(from)}`
						:	undefined
					if (from in codes) {
						if (
							specifier.type !== "ImportSpecifier" ||
							exportNameOf(specifier.imported) !== local
						)
							return
					} else if (!text || (imported.get(local) ?? text) !== text) return
					else imported.set(local, text)
				}
			} else if (
				statement.type === "ExportNamedDeclaration" &&
				!statement.declaration
			) {
				if (statement.source) return
				for (const specifier of statement.specifiers) {
					const local = exportNameOf(specifier.local)
					const name = exportNameOf(specifier.exported)
					if (name !== local) {
						if (declared.has(name)) return
						declared.set(name, {
							text: `const ${name} = ${local}`,
							reads: [[local, true]]
						})
					}
					exported.add(name)
				}
			} else if (
				statement.type === "VariableDeclaration" ||
				(allowFunctions && statement.type === "FunctionDeclaration") ||
				statement.type === "ExportNamedDeclaration"
			) {
				const declaration =
					statement.type === "ExportNamedDeclaration" ?
						statement.declaration
					:	statement
				if (allowFunctions && declaration?.type === "FunctionDeclaration") {
					if (!declaration.id || declared.has(declaration.id.name)) return
					const reads: Declared["reads"] = []
					for (const { id, binding } of refsByStmt.get(statement) ?? []) {
						if (
							declaration.start <= id.start &&
							id.end <= declaration.end &&
							binding!.name !== declaration.id.name
						)
							reads.push([binding!.name, false])
					}
					if (statement.type === "ExportNamedDeclaration")
						exported.add(declaration.id.name)
					declared.set(declaration.id.name, {
						text: source.slice(declaration.start, declaration.end),
						reads
					})
					continue
				}
				if (declaration?.type !== "VariableDeclaration") return
				const [declarator] = declaration.declarations
				if (
					declaration.declarations.length !== 1 ||
					declarator.id.type !== "Identifier" ||
					declared.has(declarator.id.name)
				)
					return
				const reads: Declared["reads"] = []
				for (const { id, binding } of refsByStmt.get(statement) ?? []) {
					if (
						declaration.start <= id.start &&
						id.end <= declaration.end &&
						binding!.name !== declarator.id.name
					)
						reads.push([binding!.name, !isDeferred(id, declaration)])
				}
				if (statement.type === "ExportNamedDeclaration")
					exported.add(declarator.id.name)
				declared.set(declarator.id.name, {
					text: source.slice(declaration.start, declaration.end),
					reads
				})
			} else if (
				statement.type === "ExpressionStatement" &&
				statement.expression.type === "ArrowFunctionExpression"
			)
				// e.g. what reads the runtime's version, so another fails to link
				statements.add(source.slice(statement.start, statement.end))
			else return
		}
	}
	for (const name of declared.keys()) if (imported.has(name)) return
	return { declared, imported, statements, exported }
}

// each named import of a site, which the precompiler writes on one line
const siteImport = /^import {([^}]*)} from "(~arktype\/[^"]+)"/gm

// a reference within a function the statement doesn't call as it runs
const isEagerCallback = (node: Node): boolean =>
	node.parent?.type === "CallExpression" &&
	(node.parent.callee === node ||
		(node.parent.callee.type === "MemberExpression" &&
			!node.parent.callee.computed &&
			node.parent.callee.property.type === "Identifier" &&
			(node.parent.callee.property.name === "interned" ||
				node.parent.callee.property.name === "intern")))

const isDeferred = (id: Node, statement: Node): boolean => {
	for (let node = id.parent; node && node !== statement; node = node.parent) {
		if (
			(node.type === "ArrowFunctionExpression" ||
				node.type === "FunctionExpression") &&
			!isEagerCallback(node)
		)
			return true
	}
	return false
}

const pureRuntimeCall = "/* @__PURE__ */ runtime."

// past the call's closing paren, or at the text's end where it has none
const endOfCall = (code: string, from: number): number => {
	let depth = 0
	let isQuoted = false
	for (let i = from; i < code.length; i++) {
		const char = code[i]
		if (isQuoted) {
			if (char === "\\") i++
			else if (char === '"') isQuoted = false
		} else if (char === '"') isQuoted = true
		else if (char === "(") depth++
		else if (char === ")" && --depth === 0) return i + 1
	}
	return code.length
}

// calls the runtime with literals and what it exports alone
const holdsOnlyData = (call: string): boolean =>
	/^[\s(),:[\]{}-]*$/.test(
		call
			.replace(/"(?:[^"\\]|\\.)*"/g, "")
			.split("/* @__PURE__ */")
			.join("")
			.replace(/\bruntime\.[\w$]+/g, "")
			.replace(
				/\b(?:void 0|true|false|null|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b/g,
				""
			)
			.replace(/[\w$]+(?=:)/g, "")
	)

// each outermost call in text holding only data, as replace writes it
const replaceDataCalls = (
	code: string,
	replace: (call: string) => string | undefined
): string => {
	let replaced = ""
	let from = 0
	for (
		let at = code.indexOf(pureRuntimeCall);
		at !== -1;
		at = code.indexOf(pureRuntimeCall, from)
	) {
		const end = endOfCall(code, at + pureRuntimeCall.length)
		const call = code.slice(at, end)
		const written = holdsOnlyData(call) ? replace(call) : undefined
		if (written !== undefined) {
			replaced += code.slice(from, at) + written
			from = end
		} else {
			replaced += code.slice(from, at + pureRuntimeCall.length)
			from = at + pureRuntimeCall.length
		}
	}
	return replaced + code.slice(from)
}

// a shorter call's name and declaration cost what sharing saves, and gzip's matches
// save most of a call written less often anyway. On ntwine, gz KB, min MB, import G:
// at 2 calls of 90 116.8, 0.358, 0.179; at 5 of 64 116.2, 0.360, 0.179; none 116.6,
// 0.381, 0.199. On 92 Types, gz KB: 7.62; 7.36; 7.35. Smallest gz B since, at 5 of
// 64 / 7 of 40: benchScale's mixed apps of 200 Types 11349 / 11195, 11131 / 10967,
// 11283 / 11109, 50 and 10 within 8; board 92 6213 / 6191, 230 8730 / 8713, 1012
// 21501 / 21504; ntwine 128945 / 129015. Shorter or rarer calls than that cost
// again (at 7 of 32, 50 Types +40; at 3 of 64, +20)
const minSharedCall = 40

const minSharedCalls = 7

const writeImports = (names: Iterable<string>): string =>
	[...names]
		.map(name => `import { ${name} } from "~arktype/${name}"\n`)
		.join("")

// what a creator's validator is passed to fail with: a name, or one condition
const failArgument = String.raw`(\((?:[^()]|\([^()]*\))*\)|[\w.]+)`

// each way a creator's validator finds the issues of data its Allows rejected
const foundCall = new RegExp(
	String.raw`\bruntime\.(foundErrors|unreadErrors|applyIssues|dErrors|dApply)\(allows, data, ${failArgument}\)|\bruntime\.applyErrors\((runtime\.dAsChecker\()?allows\)?, data, runtime\.runtimeConfig, ${failArgument}, runtime\.Traversal\)`,
	"g"
)

const applyingErrors =
	"(apply, data, onFail) => runtime.applyErrors(apply, data, runtime.runtimeConfig, onFail, runtime.Traversal)"

const applyingDirectErrors =
	"(apply, data, onFail) => runtime.applyErrors(runtime.dAsChecker(apply), data, runtime.runtimeConfig, onFail, runtime.Traversal)"

// the module of a creator taking its root's Allows, itself or in an array
const creatorModule =
	/^import \* as runtime from "arktype\/runtime"\n\nconst (create\w+) = \((\[allows(?:, , transform)?]|allows(?:, transform)?)((?:, \w+(?: = (?:\[\]|[\w.]+))?)*)\) => {\n([\S\s]*)\n}\n\nexport { \1 }\n$/

interface Creator {
	specifier: string
	name: string
	takes: string
	rest: string
	body: string
	finder: string
	directValid?: "data" | "t" | "transform" | undefined
}

const directValidPattern = new RegExp(
	String.raw`\ballows\(data\) \? (allows\.t\(data\)|transform\(data\)|data) : (found\(allows, data, (?:${failArgument.slice(1, -1)})\))`,
	"g"
)

const withOneCreator = (
	modules: Record<string, string>
): Record<string, string> => {
	const alike = new Map<string, Creator[]>()
	for (const specifier of Object.keys(modules).sort()) {
		const match = creatorModule.exec(modules[specifier])
		if (!match) continue
		const [, name, takes, rest, written] = match
		const finders = new Set<string>()
		let body = written.replace(
			foundCall,
			(
				_,
				finder?: string,
				failing?: string,
				directApply?: string,
				traversed?: string
			) => {
				finders.add(
					finder ? `runtime.${finder}`
					: directApply ? applyingDirectErrors
					: applyingErrors
				)
				return `found(allows, data, ${failing ?? traversed})`
			}
		)
		if (finders.size !== 1 || /\bfound\b/.test(written)) continue
		let directValid: Creator["directValid"]
		if (written.includes("allows(data) ?") && !written.includes("const t =")) {
			const validMatches = [...body.matchAll(directValidPattern)]
			if (
				validMatches.length &&
				validMatches.every(m => m[1] === validMatches[0][1])
			) {
				directValid =
					validMatches[0][1] === "data" ? "data"
					: validMatches[0][1] === "transform(data)" ? "transform"
					: "t"
				body = body.replace(directValidPattern, "allows(data) ? __VALID__ : $2")
			}
		}
		const creator: Creator = {
			specifier,
			name,
			takes,
			rest,
			body,
			finder: [...finders][0],
			directValid
		}
		const key = `${rest}\n${body}`
		const creators = alike.get(key)
		if (creators) creators.push(creator)
		else alike.set(key, [creator])
	}
	const codes = { ...modules }
	const runtime = `import * as runtime from "arktype/runtime"\n\n`
	for (const creators of alike.values()) {
		if (creators.length < 2) continue
		const validModes = new Set(creators.map(c => c.directValid))
		if (validModes.has("t") && validModes.has("transform")) continue
		const first =
			creators.find(creator => creator.takes === "allows") ?? creators[0]
		const needsTransform =
			validModes.has("transform") &&
			validModes.size > 1 &&
			first.takes === "allows"
		const others = creators.filter(creator => creator !== first)
		const mergedBody =
			first.directValid === undefined ? first.body
			: needsTransform ?
				first.body.replace(/__VALID__/g, "(transform ? transform(data) : data)")
			: validModes.size > 1 ?
				`\tconst t = allows.t\n${first.body.replace(/__VALID__/g, "t ? t(data) : data")}`
			:	first.body.replace(
					/__VALID__/g,
					first.directValid === "data" ? "data"
					: first.directValid === "transform" ? "transform(data)"
					: "allows.t(data)"
				)
		const needsFinder = others.some(other => other.finder !== first.finder)
		codes[first.specifier] =
			`${runtime}const ${first.name} = (${first.takes}${first.rest}${needsFinder ? `, found = ${first.finder}` : ""}${needsTransform ? ", transform" : ""}) => {\n${needsFinder ? mergedBody : mergedBody.replace(/\bfound\(/g, `${first.finder}(`)}\n}\n\nexport { ${first.name} }\n`
		const passed = `${first.takes}${first.rest.replace(/ = (?:\[\]|[\w.]+)/g, "")}`
		const byVariant = new Map<string, Creator>([
			[`${first.takes}\n${first.finder}`, first]
		])
		for (const other of others) {
			const { specifier, name, takes, rest, finder, directValid } = other
			const variantKey = `${takes}\n${finder}`
			const prior = byVariant.get(variantKey)
			if (prior) {
				codes[specifier] =
					`import { ${prior.name} } from ${JSON.stringify(prior.specifier)}\nconst ${name} = ${prior.name}\n\nexport { ${name} }\n`
			} else {
				byVariant.set(variantKey, other)
				const forwardingRest =
					needsTransform ? rest.replace(/ = (?:\[\]|[\w.]+)/g, "") : rest
				const transformArg =
					needsTransform && directValid === "transform" ? ", transform" : ""
				codes[specifier] =
					`import { ${first.name} } from ${JSON.stringify(first.specifier)}\n${runtime}const ${name} = (${takes}${forwardingRest}) => ${first.name}(${passed}${needsFinder ? `, ${finder}` : ""}${transformArg})\n\nexport { ${name} }\n`
			}
		}
	}
	return codes
}

// a checker holding only data is the same wherever it's written, so what's
// written more than once is made once. Each makes closures an import runs,
// which gzip's matches for its text don't save
const withSharedChecks = (
	modules: Record<string, string>
): Record<string, string> => {
	const codes = { ...modules }
	// each shared call, of which only what it holds may be shared in turn
	const calls = new Map<string, string>()
	const importsOf = new Map<string, Set<string>>()
	const bodyOf = (call: string) => call.slice(pureRuntimeCall.length)
	for (let pass = 0; pass < maxPasses; pass++) {
		const counts = new Map<string, number>()
		const count = (code: string) => {
			replaceDataCalls(code, call => {
				counts.set(call, (counts.get(call) ?? 0) + 1)
				return undefined
			})
		}
		for (const specifier in codes) count(codes[specifier])
		for (const call of calls.values()) count(bodyOf(call))
		const shareIn = (code: string, imports: Set<string>) =>
			replaceDataCalls(code, call => {
				if (counts.get(call)! < minSharedCalls || call.length < minSharedCall)
					return
				const name = `check${hashOf(call)}`
				calls.set(name, call)
				imports.add(name)
				return name
			})
		let shared = false
		for (const specifier in codes) {
			const imports = new Set<string>()
			const code = shareIn(codes[specifier], imports)
			if (code === codes[specifier]) continue
			shared = true
			codes[specifier] = writeImports(imports) + code
		}
		for (const [name, call] of calls) {
			const imports = importsOf.get(name) ?? new Set<string>()
			importsOf.set(name, imports)
			const written = pureRuntimeCall + shareIn(bodyOf(call), imports)
			if (written === call) continue
			shared = true
			calls.set(name, written)
		}
		if (!shared) break
	}
	for (const [name, call] of calls) {
		codes[`~arktype/${name}`] =
			writeImports(importsOf.get(name)!) +
			`import * as runtime from "arktype/runtime"\n\nconst ${name} = ${call}\n\nexport { ${name} }\n`
	}
	return codes
}

export const virtualSource = /"(~arktype\/[^"]+)"/g

export const renamedOf = (
	codes: Record<string, string>,
	original: Record<string, string>
): Record<string, string> | undefined => {
	const importsOf = (specifier: string) =>
		[...codes[specifier].matchAll(virtualSource)]
			.map(match => match[1])
			.filter(imported => imported in codes)
	const renamed: Record<string, string> = {}
	const state: Record<string, "visiting" | "done"> = {}
	const visit = (specifier: string): boolean => {
		if (state[specifier] === "done") return true
		if (state[specifier] === "visiting") return false
		state[specifier] = "visiting"
		const imports = importsOf(specifier)
		for (const imported of imports) if (!visit(imported)) return false
		const code = withRenamed(codes[specifier], renamed)
		if (code !== original[specifier])
			renamed[specifier] = `${specifier}-${hashOf(code)}`
		state[specifier] = "done"
		return true
	}
	for (const specifier in codes) {
		if (visit(specifier)) continue
		// a cycle of modules any of which changed can't be renamed in order
		if (Object.keys(codes).some(s => codes[s] !== original[s])) return
	}
	return renamed
}

const withRenamed = (code: string, renamed: Record<string, string>) =>
	code.replace(virtualSource, (match, specifier: string) =>
		specifier in renamed ? JSON.stringify(renamed[specifier]) : match
	)

interface Unit {
	key: string
	module: SourceModule
	isSite: boolean
	prefix: string
	edits: MagicString
	added: string[]
	importsByLocal: Map<string, string>
	// each import of a unit a link wrote every read of into it, now removed
	unread: Node[]
	sortedRefs?: Reference[] | undefined
}

const sortedRefsOf = (unit: Unit): Reference[] =>
	(unit.sortedRefs ??= [...unit.module.scopes.references].sort(
		(l, r) => l.id.start - r.id.start
	))

const lowerBoundRef = (refs: readonly Reference[], pos: number): number => {
	let lo = 0
	let hi = refs.length
	while (lo < hi) {
		const mid = (lo + hi) >> 1
		if (refs[mid].id.start < pos) lo = mid + 1
		else hi = mid
	}
	return lo
}

interface Read {
	unit: Unit
	reference: Reference
}

interface Creation {
	site: Unit
	statement: Node
	name: string
	creator: Binding
	checker: Reference
	// each read of the validator by the site's own code
	reads: Reference[]
}

class Linker {
	private units: Unit[] = []
	private unitsByKey = new Map<string, Unit>()
	private readsByBinding = new Map<Binding, Read[]>()
	private ownerByBinding = new Map<Binding, Unit>()
	private declaresCreated = new Set<Binding>()
	private usesCheck = false
	private readAsCreated = new Set<Binding>()
	// each read a link wrote the declaration it reads over
	private inlined = new Set<Reference>()
	unexposed = 0

	constructor(
		codes: Record<string, string>,
		siteCodes: Record<string, string>,
		sites: Record<string, LinkedSite>
	) {
		for (const key in codes)
			this.add(key, new SourceModule(`${key}.js`, codes[key], key), false, "")
		for (const id in siteCodes) {
			this.add(
				id,
				new SourceModule(id, siteCodes[id], id),
				true,
				prefixOf(sites[id].source, id)
			)
		}
	}

	private add(
		key: string,
		module: SourceModule,
		isSite: boolean,
		prefix: string
	) {
		const unit: Unit = {
			key,
			module,
			isSite,
			prefix,
			edits: new MagicString(module.source),
			added: [],
			importsByLocal: new Map(),
			unread: []
		}
		this.units.push(unit)
		this.unitsByKey.set(key, unit)
	}

	codes(): Record<string, string> {
		const result: Record<string, string> = {}
		for (const unit of this.units)
			if (!unit.isSite) result[unit.key] = this.textOf(unit)
		return result
	}

	sites(renamed: Record<string, string>): [id: string, LinkedCode][] {
		return this.units.flatMap((unit): [string, LinkedCode][] => {
			if (!unit.isSite) return []
			const { edits, module } = unit
			for (const match of module.source.matchAll(virtualSource)) {
				const specifier = match[1]
				const isRemoved = unit.unread.some(
					({ start, end }) => start <= match.index && match.index < end
				)
				if (specifier in renamed && !isRemoved) {
					edits.overwrite(
						match.index,
						match.index + match[0].length,
						JSON.stringify(renamed[specifier])
					)
				}
			}
			writeImportsAhead(
				edits,
				module.program,
				withRenamed(unit.added.join(""), renamed)
			)
			return [
				[
					unit.key,
					{
						code: edits.toString(),
						map:
							edits.hasChanged() ?
								edits.generateMap({ hires: "boundary" })
							:	undefined
					}
				]
			]
		})
	}

	private textOf(unit: Unit): string {
		const text = unit.edits.clone()
		writeImportsAhead(text, unit.module.program, unit.added.join(""))
		return text.toString()
	}

	siteTexts(): string[] {
		return this.units.filter(unit => unit.isSite).map(unit => this.textOf(unit))
	}

	link({
		intoSites,
		exposesAllows = false,
		exposesCheck = false,
		declaresEach = false
	}: LinkPass): boolean {
		this.usesCheck = exposesCheck && !exposesAllows
		// e.g. a statement writing a checker read once, which a copy of it wouldn't have
		for (const unit of this.units) {
			const unread = unit.isSite ? unreadCreationsOf(unit) : undefined
			for (const reference of unit.module.scopes.references) {
				const statement = statementOf(reference.id)
				if (
					unread ? !unread.has(statement) : runs(statement, unit.module.source)
				)
					this.read(unit, reference)
			}
		}
		if (intoSites) {
			this.declareCreated(exposesAllows || exposesCheck, declaresEach)
			this.readAllowsAsCreated()
			this.readAssertAsCreated()
		}
		// a declaration written into can't be copied before it's read again
		const written = new Set<Node>()
		let linked = false
		for (const [binding, reads] of this.readsByBinding) {
			if (
				reads.length !== 1 ||
				this.declaresCreated.has(binding) ||
				this.readAsCreated.has(binding)
			)
				continue
			const owner = this.ownerByBinding.get(binding)!
			const [read] = reads
			const into = statementOf(read.reference.id)
			if (
				read.unit.isSite !== intoSites ||
				// a name a site exports can't be written as what declares it
				read.reference.id.parent?.type === "ExportSpecifier" ||
				// nor a validator an earlier link declared where the site's own code
				// reads it: written there, it would be created each time that runs
				(read.unit.isSite && createsValidator(owner, binding)) ||
				written.has(statementOf(binding.declaration)) ||
				!this.inline(owner, binding, read)
			)
				continue
			written.add(into)
			linked = true
		}
		this.removeUnread()
		return linked
	}

	// An import of a unit whose every read a link wrote over still names it, so
	// what decides which units a module reads, by the names its imports list,
	// would keep its declaration, and a bundler dropping that keeps a read of
	// each import it held, as `ns.name;`. One stays where what the link wrote
	// names it, as a declaration of the module copied within it does
	private removeUnread(): void {
		for (const unit of this.units) {
			let text: string | undefined
			for (const statement of unit.module.program.body) {
				if (
					statement.type !== "ImportDeclaration" ||
					!statement.source.value.startsWith("~arktype/") ||
					!statement.specifiers.length ||
					unit.unread.includes(statement)
				)
					continue
				const isUnread = statement.specifiers.every(({ local }) => {
					const binding = unit.module.scopes.bindingsById.get(local)
					if (!binding?.references.some(read => this.inlined.has(read)))
						return false
					text ??= unit.edits.toString()
					// named once, by this import
					return namesOf(text, binding.name) === 1
				})
				if (!isUnread) continue
				// its line stays, as imports a link adds are written after the
				// last import, before the line break ending it
				unit.edits.remove(statement.start, statement.end)
				unit.unread.push(statement)
			}
		}
	}

	// a validator read only as `.allows` is read as the checker it's created from
	private readAllowsAsCreated(): void {
		for (const site of this.units) {
			if (!site.isSite) continue
			const { module, edits } = site
			for (const statement of module.program.body) {
				if (
					statement.type !== "VariableDeclaration" ||
					statement.declarations.length !== 1
				)
					continue
				const [{ id, init }] = statement.declarations
				const binding =
					id.type === "Identifier" ?
						module.scopes.bindingsById.get(id)
					:	undefined
				const creator =
					init?.type === "CallExpression" &&
					module.scopes.byId.get(init.callee)?.binding
				if (
					!binding?.references.length ||
					binding.exportNames.length ||
					!creator ||
					!importSourceOf(creator)?.startsWith("~arktype/") ||
					init?.type !== "CallExpression" ||
					init.arguments.length !== 1 ||
					!this.createsAllowsObject(importedNameOf(creator))
				)
					continue
				const reads = binding.references.map(({ id }) => id.parent)
				if (!reads.every(readsAllows)) continue
				const [checker] = init.arguments
				const imported = module.scopes.byId.get(checker)?.binding
				const declared = imported && this.declarationOf(site, imported)
				if (declared) {
					// the checker stays declared, as an alias of it would be kept
					this.readAsCreated.add(declared[1])
					edits.remove(statement.start, statement.end)
					for (const read of reads)
						edits.overwrite(read.start, read.end, imported.name)
					continue
				}
				const annotation = pureAnnotationOf(module.source, init) ?? ""
				edits.remove(init.start - annotation.length, checker.start)
				edits.remove(checker.end, init.end)
				for (const read of reads) edits.remove(read.object.end, read.end)
			}
		}
	}

	// whether a create function makes an object of the allows it's passed alone
	private createsAllowsObject(name: string): boolean {
		const declaration = new RegExp(
			`\\bconst ${name} = \\(?allows\\)? => \\{\\s*const validator = \\{ allows: allows \\}\\s*return validator\\s*\\}`
		)
		return this.units.some(
			unit => !unit.isSite && declaration.test(unit.module.source)
		)
	}

	// an assert-only validator whose creator only wraps `{ assert: fn }` is
	// returned directly as `fn` when every binding calling that creator is
	// private and read only as `.assert`
	private readAssertAsCreated(): void {
		for (const unit of this.units) {
			if (unit.isSite) continue
			for (const statement of unit.module.program.body) {
				if (statement.type !== "VariableDeclaration") continue
				for (const declarator of statement.declarations) {
					if (
						declarator.id.type !== "Identifier" ||
						!declarator.id.name.startsWith("create") ||
						declarator.init?.type !== "ArrowFunctionExpression" ||
						declarator.init.body.type !== "BlockStatement" ||
						declarator.init.body.body.length !== 2
					)
						continue
					const [decl, ret] = declarator.init.body.body
					if (
						decl.type !== "VariableDeclaration" ||
						decl.declarations.length !== 1 ||
						ret.type !== "ReturnStatement" ||
						ret.argument?.type !== "Identifier" ||
						ret.argument.name !== "validator"
					)
						continue
					const validatorDecl = decl.declarations[0]
					if (
						validatorDecl.id.type !== "Identifier" ||
						validatorDecl.id.name !== "validator" ||
						validatorDecl.init?.type !== "ObjectExpression" ||
						validatorDecl.init.properties.length !== 1
					)
						continue
					const prop = validatorDecl.init.properties[0]
					if (
						prop.type !== "Property" ||
						prop.computed ||
						prop.shorthand ||
						prop.key.type !== "Identifier" ||
						prop.key.name !== "assert"
					)
						continue
					const binding = unit.module.scopes.root.bindings[declarator.id.name]
					if (!binding) continue
					const reads = this.readsByBinding.get(binding)
					if (!reads?.length) continue
					const memberReads: [Unit, MemberExpression][] = []
					let canUnwrap = true
					for (const { unit: site, reference } of reads) {
						if (!site.isSite) {
							canUnwrap = false
							break
						}
						const call = reference.id.parent
						const siteDeclarator =
							call?.type === "CallExpression" && call.callee === reference.id ?
								call.parent
							:	undefined
						const target =
							(
								siteDeclarator?.type === "VariableDeclarator" &&
								siteDeclarator.init === call &&
								siteDeclarator.id.type === "Identifier"
							) ?
								site.module.scopes.bindingsById.get(siteDeclarator.id)
							:	undefined
						if (
							!target?.references.length ||
							target.exportNames.length ||
							target.writes.length
						) {
							canUnwrap = false
							break
						}
						for (const { id } of target.references) {
							const parent = id.parent
							if (!readsAssert(parent) || parent.object !== id) {
								canUnwrap = false
								break
							}
							memberReads.push([site, parent])
						}
						if (!canUnwrap) break
					}
					if (!canUnwrap) continue
					unit.edits.remove(validatorDecl.init.start, prop.value.start)
					unit.edits.remove(prop.value.end, validatorDecl.init.end)
					for (const [site, read] of memberReads)
						site.edits.remove(read.object.end, read.end)
				}
			}
		}
	}

	// declares a checker one site creates its validator from as that validator,
	// among the units where they're one module
	private declareCreated(exposesAllows: boolean, declaresEach: boolean): void {
		const creationsByBinding = new Map<Binding, Creation | undefined>()
		for (const unit of this.units) {
			if (!unit.isSite) continue
			for (const reference of unit.module.scopes.references) {
				const declared =
					reference.binding && this.declarationOf(unit, reference.binding)
				if (!declared) continue
				const [, binding] = declared
				creationsByBinding.set(
					binding,
					creationsByBinding.has(binding) ? undefined : (
						creationOf(unit, reference)
					)
				)
			}
		}
		const readsOf = new Map<Binding, [Unit, Reference][]>()
		for (const unit of this.units) {
			if (unit.isSite) continue
			for (const reference of unit.module.scopes.references) {
				const declared =
					reference.id.parent?.type !== "ExportSpecifier" &&
					reference.binding &&
					this.declarationOf(unit, reference.binding)
				if (!declared || !creationsByBinding.get(declared[1])) continue
				const reads = readsOf.get(declared[1])
				if (reads) reads.push([unit, reference])
				else readsOf.set(declared[1], [[unit, reference]])
			}
		}
		const importsByUnit = new Map<Unit, Map<string, string>>()
		for (const [binding, creation] of creationsByBinding) {
			const reads = readsOf.get(binding) ?? []
			const live = this.readsByBinding.get(binding)?.length ?? 0
			// read elsewhere, by a unit, it reads the validator's allows
			const readsAllows = live > 1
			if (
				!creation ||
				!live ||
				(!readsAllows && !declaresEach) ||
				reads.some(
					([unit, { id }]) =>
						this.allowsReadOf(unit, "", new Map(), !isAtTopLevel(id)) ===
						undefined
				) ||
				!this.declareAsCreated(binding, creation, exposesAllows || !readsAllows)
			)
				continue
			if (readsAllows && !exposesAllows) {
				this.unexposed++
				continue
			}
			this.declaresCreated.add(binding)
			for (const [unit, { id }] of reads) {
				let imports = importsByUnit.get(unit)
				if (!imports) importsByUnit.set(unit, (imports = new Map()))
				unit.edits.overwrite(
					id.start,
					id.end,
					this.allowsReadOf(unit, id.name, imports, !isAtTopLevel(id))!
				)
			}
		}
		for (const [unit, imports] of importsByUnit) addImports(unit, imports)
	}

	// read as a call: a bundler keeps any property read of a declaration it otherwise drops
	private allowsReadOf(
		reader: Unit,
		validator: string,
		imports: Map<string, string>,
		deferred = false
	): string | undefined {
		if (this.usesCheck && deferred) return `${validator}._`
		if (deferred) return `${validator}.allows`
		const runtime = this.localOf(
			reader,
			"runtime",
			"* as",
			"arktype/runtime",
			imports
		)
		return (
			runtime &&
			`/* @__PURE__ */ ${runtime}.${
				this.usesCheck ? "dSubOf" : "allowsOf"
			}(${validator})`
		)
	}

	private declareAsCreated(
		binding: Binding,
		{ site, statement, name, creator, checker, reads }: Creation,
		edits: boolean
	): boolean {
		const owner = this.ownerByBinding.get(binding)!
		const declarator = binding.declaration
		if (
			declarator.type !== "VariableDeclarator" ||
			(declarator.init?.type !== "CallExpression" &&
				declarator.init?.type !== "ArrowFunctionExpression" &&
				declarator.init?.type !== "FunctionExpression") ||
			!isAtTopLevel(declarator)
		)
			return false
		const { init } = declarator
		const { source } = owner.module
		const isFn =
			init.type === "ArrowFunctionExpression" ||
			init.type === "FunctionExpression"
		if (
			!isFn &&
			!pureAnnotation.test(source.slice(declarator.id.end, init.start))
		)
			return false
		// e.g. a statement writing the checker's transform, which would write the validator's
		for (const reference of binding.references)
			if (runs(statementOf(reference.id), source)) return false
		const declared = this.declarationOf(site, creator)
		if (!declared) return false
		const [module, created] = declared
		const imports = new Map<string, string>()
		const local =
			created.exportNames.length ?
				this.localOf(
					owner,
					created.name,
					created.exportNames[0],
					module.key,
					imports,
					created
				)
			:	undefined
		if (local === undefined) return false
		if (!edits) return true
		owner.edits.prependRight(
			init.start,
			isFn ? `/* @__PURE__ */ ${local}(` : `${local}(/* @__PURE__ */ `
		)
		owner.edits.appendLeft(init.end, ")")
		addImports(owner, imports)
		// the unit is the validator now, under the name the site imports it by
		const validator = checker.id.name
		// and imported again under the const's own, so a read a plugin after
		// arktype's adds to the module, as a call of the validator, still binds
		const specifier = checker.binding && importSourceOf(checker.binding)
		if (specifier !== undefined) {
			const imported = importedNameOf(checker.binding!)
			addImports(
				site,
				new Map([
					[
						name,
						`\nimport { ${imported === name ? name : `${imported} as ${name}`} } from ${JSON.stringify(specifier)}`
					]
				])
			)
		}
		if (statement.type === "ExportNamedDeclaration") {
			site.edits.overwrite(
				statement.start,
				statement.end,
				specifier === undefined ?
					`export { ${validator} as ${name} }`
				:	`export { ${name} }`
			)
		} else site.edits.remove(statement.start, statement.end)
		// which each read by the site's own code reads, as no const is left to
		for (const { id } of reads) {
			const parent = id.parent
			if (parent?.type === "ExportSpecifier") {
				site.edits.overwrite(
					parent.start,
					parent.end,
					`${validator} as ${site.module.source.slice(parent.exported.start, parent.exported.end)}`
				)
			} else {
				site.edits.overwrite(
					id.start,
					id.end,
					parent?.type === "Property" && parent.shorthand ?
						`${name}: ${validator}`
					:	validator
				)
			}
		}
		// and a type of its name, which would merge with no import
		for (const { start, end } of typeDeclarationsNamed(
			site.module.program,
			name
		))
			site.edits.remove(start, end)
		return true
	}

	private read(unit: Unit, reference: Reference): void {
		const binding = reference.binding
		if (!binding || binding.scope !== unit.module.scopes.root) return
		// a unit's own list of what it declares reads none of it, where a site's
		// names a validator the app reads, as one a link before this declared
		if (reference.id.parent?.type === "ExportSpecifier" && !unit.isSite) return
		const declared = this.declarationOf(unit, binding)
		if (!declared) return
		const [owner, declaration] = declared
		const reads = this.readsByBinding.get(declaration)
		if (reads) {
			reads.push({ unit, reference })
			return
		}
		this.readsByBinding.set(declaration, [{ unit, reference }])
		this.ownerByBinding.set(declaration, owner)
		// what a declaration reads is live once it is
		const { declaration: node } = declaration
		const refs = sortedRefsOf(owner)
		for (let i = lowerBoundRef(refs, node.start); i < refs.length; i++) {
			const inner = refs[i]
			if (inner.id.start >= node.end) break
			if (inner.id !== declaration.id && inner.id.end <= node.end)
				this.read(owner, inner)
		}
	}

	private declarationOf(
		unit: Unit,
		binding: Binding
	): [Unit, Binding] | undefined {
		for (let depth = 0; depth < 16; depth++) {
			if (binding.kind === "const" || binding.kind === "function")
				return unit.isSite ? undefined : [unit, binding]
			const specifier = binding.declaration
			if (
				binding.kind !== "import" ||
				specifier.type !== "ImportSpecifier" ||
				specifier.parent?.type !== "ImportDeclaration"
			)
				return
			const target = this.unitsByKey.get(specifier.parent.source.value)
			const exported =
				target?.module.scopes.exportsByName[exportNameOf(specifier.imported)]
			if (!target || exported?.kind !== "binding") return
			unit = target
			binding = exported.binding
		}
	}

	private copySpan(
		owner: Unit,
		span: Span,
		read: Read,
		imports: Map<string, string>,
		exports: string[],
		deferred = false
	): string | undefined {
		const text = new MagicString(owner.module.source)
		const refs = sortedRefsOf(owner)
		for (let i = lowerBoundRef(refs, span.start); i < refs.length; i++) {
			const reference = refs[i]
			const { id } = reference
			if (id.start >= span.end) break
			if (span.end < id.end) continue
			const outer = reference.binding
			// a global, which a binding of the reader's may shadow
			if (!outer) {
				if (namesBinding(read.unit, id.name)) return
				continue
			}
			// e.g. a callback's parameter, or what the reader's own module declares
			if (outer.scope !== owner.module.scopes.root || read.unit === owner)
				continue
			const source = importSourceOf(outer)
			let local: string | undefined
			if (source === "arktype/runtime" && isNamespaceImport(outer))
				local = this.localOf(read.unit, outer.name, `* as`, source, imports)
			else if (source?.startsWith("~arktype/") && !isNamespaceImport(outer)) {
				local = this.localOf(
					read.unit,
					outer.name,
					importedNameOf(outer),
					source,
					imports,
					this.declarationOf(owner, outer)?.[1]
				)
			} else if (outer.kind === "const") {
				local = this.localOf(
					read.unit,
					outer.name,
					outer.name,
					owner.key,
					imports,
					outer
				)
				const exported = owner.module.scopes.exportsByName[outer.name]
				if (!exported) exports.push(outer.name)
				// e.g. `export { other as name }`, which an import of it would read
				else if (exported.kind !== "binding" || exported.binding !== outer)
					return
			} else if (
				source !== undefined &&
				outer.kind === "import" &&
				!isNamespaceImport(outer)
			) {
				// what a callback written into a unit reads of the app's own
				// modules, under a name no other import is given
				local = this.localOf(
					read.unit,
					outer.name,
					importedNameOf(outer),
					source,
					imports
				)
			}
			if (local === undefined) return
			const declared = this.declarationOf(owner, outer)?.[1]
			const value =
				declared && this.declaresCreated.has(declared) ?
					this.allowsReadOf(
						read.unit,
						local,
						imports,
						deferred || !isAtTopLevel(id)
					)
				:	local
			if (value === undefined) return
			if (value !== id.name) text.overwrite(id.start, id.end, value)
		}
		return text.slice(span.start, span.end)
	}

	private isMsgAcceptingRef(owner: Unit, node: Node): boolean {
		const rtConst = runtimeMemberOf(owner, node)
		if (rtConst) return directMsgConsts.has(rtConst)
		if (node.type !== "Identifier") return false
		const binding = owner.module.scopes.byId.get(node)?.binding
		const declared = binding && this.declarationOf(owner, binding)
		if (!declared) return false
		const [targetUnit, targetBinding] = declared
		const decl = targetBinding.declaration
		if (decl.type !== "VariableDeclarator" || !decl.init) return false
		const targetConst = runtimeMemberOf(targetUnit, decl.init)
		if (targetConst) return directMsgConsts.has(targetConst)
		if (decl.init.type !== "CallExpression") return false
		const targetFactory = runtimeMemberOf(targetUnit, decl.init.callee)
		return !!targetFactory && directMsgFactories.has(targetFactory)
	}

	// rewrites single-use direct factories called inside arrows without allocating:
	// dSay(plain, msg)(arg) -> plain(arg, msg)
	// dOpt/dDef/dDefF(..., dSay(plain, msg), ...) -> dOpt/dDef/dDefF(..., plain, ..., msg)
	private inlineIntoCall(owner: Unit, binding: Binding, read: Read): boolean {
		const declarator = binding.declaration
		if (
			declarator.type !== "VariableDeclarator" ||
			declarator.init?.type !== "CallExpression"
		)
			return false
		const init = declarator.init
		const factory = runtimeMemberOf(owner, init.callee)
		if (factory !== "dSay" || init.arguments.length !== 2) return false
		const { id } = read.reference
		const parent = id.parent
		if (parent?.type !== "CallExpression") return false
		const [plainArg, msgArg] = init.arguments
		if (msgArg.type !== "Literal" || typeof msgArg.value !== "string")
			return false
		if (!this.isMsgAcceptingRef(owner, plainArg)) return false
		const imports = new Map<string, string>()
		const exports: string[] = []
		const copiedMsg = this.copySpan(owner, msgArg, read, imports, exports, true)
		if (copiedMsg === undefined) return false
		const copiedPlain = this.copySpan(
			owner,
			plainArg,
			read,
			imports,
			exports,
			true
		)
		if (copiedPlain === undefined) return false
		const commit = () => {
			this.inlined.add(read.reference)
			addImports(read.unit, imports)
			for (const name of exports) {
				const statement = `\nexport { ${name} }`
				if (!owner.added.includes(statement)) owner.added.push(statement)
			}
			return true
		}
		if (parent.callee === id && parent.arguments.length === 1) {
			read.unit.edits.overwrite(id.start, id.end, copiedPlain)
			read.unit.edits.appendLeft(parent.arguments[0].end, `, ${copiedMsg}`)
			return commit()
		}
		if (parent.arguments[2] === id) {
			const helper = runtimeMemberOf(read.unit, parent.callee)
			if (helper === "dOpt" && parent.arguments.length === 3) {
				read.unit.edits.overwrite(
					id.start,
					id.end,
					`${copiedPlain}, ${copiedMsg}`
				)
				return commit()
			}
			// msg is dDef's fifth argument, before the rarer defaultsUndefined
			if (helper === "dDef" || helper === "dDefF") {
				const [, , , def, msg] = parent.arguments
				if (
					!def ||
					(msg &&
						(msg.type !== "UnaryExpression" || msg.operator !== "void")) ||
					parent.arguments.length > 6
				)
					return false
				read.unit.edits.overwrite(id.start, id.end, copiedPlain)
				if (msg) read.unit.edits.overwrite(msg.start, msg.end, copiedMsg)
				else read.unit.edits.appendLeft(def.end, `, ${copiedMsg}`)
				return commit()
			}
		}
		return false
	}

	private inline(owner: Unit, binding: Binding, read: Read): boolean {
		const declarator = binding.declaration
		if (
			!binding.name.endsWith("Allows") ||
			binding.kind !== "const" ||
			declarator.type !== "VariableDeclarator" ||
			(declarator.init?.type !== "CallExpression" &&
				declarator.init?.type !== "ArrowFunctionExpression" &&
				declarator.init?.type !== "FunctionExpression") ||
			!isAtTopLevel(declarator)
		)
			return false
		if (!isAtTopLevel(read.reference.id))
			return this.inlineIntoCall(owner, binding, read)
		const init = declarator.init
		const imports = new Map<string, string>()
		const exports: string[] = []
		const copied = this.copySpan(owner, init, read, imports, exports)
		if (copied === undefined) return false
		const { id } = read.reference
		// with its annotation, so a bundler still drops it where it's unread
		const annotation = pureAnnotation.test(
			owner.module.source.slice(declarator.id.end, init.start)
		)
		read.unit.edits.overwrite(
			id.start,
			id.end,
			`${annotation ? "/* @__PURE__ */ " : ""}${copied}`
		)
		this.inlined.add(read.reference)
		addImports(read.unit, imports)
		for (const name of exports) {
			const statement = `\nexport { ${name} }`
			if (!owner.added.includes(statement)) owner.added.push(statement)
		}
		return true
	}

	private localOf(
		reader: Unit,
		name: string,
		imported: string,
		source: string,
		imports: Map<string, string>,
		declared?: Binding
	): string | undefined {
		const local = reader.isSite ? `${reader.prefix}_${name}` : name
		const clause =
			imported === "* as" ?
				`* as ${local}`
			:	`{ ${imported === local ? local : `${imported} as ${local}`} }`
		const statement = `\nimport ${clause} from ${JSON.stringify(source)}`
		const existing = reader.module.scopes.root.bindings[local]
		if (existing) {
			// the reader already imports it, as a module of units does the runtime
			const isSame =
				imported === "* as" ?
					importSourceOf(existing) === source && isNamespaceImport(existing)
				:	this.declarationOf(reader, existing)?.[1] === declared
			return isSame ? local : undefined
		}
		// a global the reader reads, which the import would shadow
		if (
			reader.module.scopes.root.unresolved.some(
				({ id, binding }) => !binding && id.name === local
			)
		)
			return
		const added = reader.importsByLocal.get(local) ?? imports.get(local)
		if (added !== undefined) return added === statement ? local : undefined
		imports.set(local, statement)
		return local
	}
}

const directMsgConsts = new Set(["dS", "dN", "dB", "dO", "dA", "dIntCheck"])

const directMsgFactories = new Set([
	"dSR",
	"dNR",
	"dNRX",
	"dSPt",
	"dRep",
	"dSPtP",
	"dPt",
	"dCheck",
	"dMin",
	"dGt",
	"dMax",
	"dLt",
	"dMinL",
	"dMaxL",
	"dEqL",
	"dDiv",
	"dU",
	"dUs",
	"dNu",
	"dDom",
	"dObjK",
	"dObjKOr",
	"dUnion",
	"dAlike",
	"dInt",
	"dArr",
	"dArrU",
	"dArrT",
	"dArrF",
	"dEls",
	"dElsT",
	"dElsF",
	"dRec",
	"dIdx",
	"dBridge",
	"dSay",
	"dPred",
	"dPredBy",
	"dPredRej",
	"dPredDyn",
	"dNaF",
	"dNaRejF",
	"dNaFP",
	"dNaFR",
	"dMorph"
])

const runtimeMemberOf = (unit: Unit, node: Node): string | undefined => {
	if (
		node.type !== "MemberExpression" ||
		node.computed ||
		node.object.type !== "Identifier" ||
		node.property.type !== "Identifier"
	)
		return
	const binding = unit.module.scopes.byId.get(node.object)?.binding
	return (
			binding &&
				importSourceOf(binding) === "arktype/runtime" &&
				isNamespaceImport(binding)
		) ?
			node.property.name
		:	undefined
}

const readsAllows = (read: Node | null | undefined): read is MemberExpression =>
	read?.type === "MemberExpression" &&
	!read.computed &&
	read.property.type === "Identifier" &&
	read.property.name === "allows" &&
	!isWriteTarget(read)

const readsAssert = (read: Node | null | undefined): read is MemberExpression =>
	read?.type === "MemberExpression" &&
	!read.computed &&
	!read.optional &&
	read.property.type === "Identifier" &&
	read.property.name === "assert" &&
	!isWriteTarget(read)

// A site's const creating a validator from a checker nothing else in the module
// reads: one it exports, or one its own code reads, as a handler does the Type
// declared beside it.
//
// Declared as created, the validator is the unit's, made as the unit's module
// loads, and the site's const is gone: its export and its reads name what the
// site imports the unit as. That reads the same object wherever the const was
// read, given what's checked here and in declareAsCreated:
// - made once, by a call the precompiler wrote and marked pure, of the checker
//   alone, so when it's made is unobservable, and the unit's module loads
//   before the site's body runs, as any module a site imports does
// - no call fixing the config ahead of it, which a create function reads as
//   it makes a validator, so one the unit's module made as it loads, before
//   the site's body runs that call, would read the config unfixed
// - a const at the module's top level, so no write of it and no second
//   object: one in a function is created each time that runs, and is left
// - no read the module makes as it loads ahead of the declaration, which
//   throws where the const is and wouldn't of an import. One in a function is
//   read whenever that's called: called before the declaration ran, it threw,
//   and now reads the validator, as a module importing an exported one in a
//   cycle already could
// - no read TypeScript erases is rewritten, as scopes hold none, and a JSX
//   name isn't one an import's can be written as
const creationOf = (site: Unit, checker: Reference): Creation | undefined => {
	const call = checker.id.parent
	if (
		call?.type !== "CallExpression" ||
		call.arguments.length !== 1 ||
		call.arguments[0] !== checker.id ||
		call.callee.type !== "Identifier"
	)
		return
	const declarator = call.parent
	const declaration = declarator?.parent
	if (
		declarator?.type !== "VariableDeclarator" ||
		declarator.init !== call ||
		declarator.id.type !== "Identifier" ||
		declarator.id.typeAnnotation ||
		declaration?.type !== "VariableDeclaration" ||
		declaration.kind !== "const" ||
		declaration.declarations.length !== 1
	)
		return
	const isExported = declaration.parent?.type === "ExportNamedDeclaration"
	if (!isExported && declaration.parent?.type !== "Program") return
	const statement = isExported ? declaration.parent! : declaration
	const { scopes } = site.module
	if (fixesConfigBefore(site, statement)) return
	const binding = scopes.bindingsById.get(declarator.id)
	const creator = scopes.byId.get(call.callee)?.binding
	if (
		!binding ||
		!creator ||
		!importSourceOf(creator)?.startsWith("~arktype/") ||
		!importedNameOf(creator).startsWith("create")
	)
		return
	const reads = binding.references
	if (
		reads.length ?
			!reads.every(
				({ id, isWrite }) =>
					!isWrite &&
					id.type === "Identifier" &&
					(statement.end <= id.start ||
						id.parent?.type === "ExportSpecifier" ||
						isInFunction(id))
			) ||
			// read only as `.allows`, it's read as its checker instead
			(!binding.exportNames.length &&
				reads.every(({ id }) => readsAllows(id.parent)))
		:	!isExported || binding.exportNames.length !== 1
	)
		return
	return {
		site,
		statement,
		name: binding.name,
		creator,
		checker,
		reads
	}
}

// e.g. `$arkfixConfig()`, which the precompiler writes where a program's config is
// fixed, as the first Type arktype creates does
const fixesConfigBefore = ({ module }: Unit, statement: Node): boolean =>
	module.program.body.some(top => {
		if (
			top.end > statement.start ||
			top.type !== "ExpressionStatement" ||
			top.expression.type !== "CallExpression" ||
			top.expression.arguments.length ||
			top.expression.callee.type !== "Identifier"
		)
			return false
		const fixer = module.scopes.byId.get(top.expression.callee)?.binding
		return (
			!!fixer &&
			importSourceOf(fixer)?.startsWith("~arktype/") === true &&
			importedNameOf(fixer) === "default"
		)
	})

// whether a unit's declaration creates a validator, as declareAsCreated writes one
const createsValidator = (owner: Unit, binding: Binding): boolean => {
	const declarator = binding.declaration
	if (
		declarator.type !== "VariableDeclarator" ||
		declarator.init?.type !== "CallExpression" ||
		declarator.init.callee.type !== "Identifier"
	)
		return false
	const creator = owner.module.scopes.byId.get(declarator.init.callee)?.binding
	return (
		!!creator &&
		(creator.kind === "import" ?
			importedNameOf(creator)
		:	creator.name
		).startsWith("create")
	)
}

// how many times code names an identifier, whatever it binds
const namesOf = (code: string, name: string): number =>
	code.match(
		new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g")
	)?.length ?? 0

const addImports = (unit: Unit, imports: Map<string, string>): void => {
	for (const [local, statement] of imports) {
		unit.importsByLocal.set(local, statement)
		unit.added.push(statement)
	}
}

const namesBinding = (unit: Unit, name: string): boolean => {
	for (const binding of unit.module.scopes.bindingsById.values())
		if (binding.name === name) return true
	return false
}

// a site's validator no read reaches, which bundlers drop as its creation is pure
const unreadCreationsOf = (unit: Unit): Set<Node> => {
	const result = new Set<Node>()
	for (const statement of unit.module.program.body) {
		if (
			statement.type !== "VariableDeclaration" ||
			statement.kind !== "const" ||
			statement.declarations.length !== 1
		)
			continue
		const [declarator] = statement.declarations
		const binding =
			declarator.id.type === "Identifier" ?
				unit.module.scopes.bindingsById.get(declarator.id)
			:	undefined
		const callee =
			declarator.init?.type === "CallExpression" ?
				declarator.init.callee
			:	undefined
		const creator =
			callee?.type === "Identifier" ?
				unit.module.scopes.byId.get(callee)?.binding
			:	undefined
		if (
			binding &&
			!binding.references.length &&
			!binding.exportNames.length &&
			creator &&
			importSourceOf(creator)?.startsWith("~arktype/")
		)
			result.add(statement)
	}
	return result
}

const pureAnnotation = /\/\*\s*[#@]__PURE__\s*\*\//

// a declaration creating a checker doesn't run
const runs = (statement: Node, source: string): boolean => {
	const declaration =
		statement.type === "ExportNamedDeclaration" ?
			(statement.declaration ?? undefined)
		:	statement
	if (!declaration) return false
	if (
		declaration.type === "ImportDeclaration" ||
		declaration.type === "ExportAllDeclaration" ||
		declaration.type === "FunctionDeclaration"
	)
		return false
	if (
		declaration.type !== "VariableDeclaration" ||
		declaration.kind !== "const"
	)
		return true
	return declaration.declarations.some(
		declarator => !declarator.init || writesIn(declarator.init, source)
	)
}

// only a call the precompiler marks pure is known not to write
const writesIn = (expression: Node, source: string): boolean => {
	let writes = false
	walk(expression, node => {
		if (
			node.type === "ArrowFunctionExpression" ||
			node.type === "FunctionExpression"
		)
			return false
		writes ||=
			node.type === "AssignmentExpression" ||
			node.type === "UpdateExpression" ||
			node.type === "AwaitExpression" ||
			node.type === "TaggedTemplateExpression" ||
			(node.type === "UnaryExpression" && node.operator === "delete") ||
			((node.type === "CallExpression" || node.type === "NewExpression") &&
				!pureAnnotated.test(
					source.slice(Math.max(0, node.start - 32), node.start)
				))
		return !writes
	})
	return writes
}

const pureAnnotated = /\/\*\s*[#@]__PURE__\s*\*\/\s*$/

export const pureAnnotationOf = (
	source: string,
	call: Span
): string | undefined =>
	pureAnnotated.exec(
		source.slice(Math.max(0, call.start - 32), call.start)
	)?.[0]

export const statementOf = (node: Node): Node => {
	while (node.parent && node.parent.type !== "Program") node = node.parent
	return node
}

// within a function the module doesn't call where it's written, so run when
// that's called, not as the module loads
const isInFunction = (node: Node): boolean => {
	for (let parent = node.parent; parent; parent = parent.parent) {
		if (
			parent.type === "FunctionDeclaration" ||
			((parent.type === "FunctionExpression" ||
				parent.type === "ArrowFunctionExpression") &&
				!(
					parent.parent?.type === "CallExpression" &&
					parent.parent.callee === parent
				))
		)
			return true
	}
	return false
}

const isAtTopLevel = (node: Node): boolean => {
	for (let parent = node.parent; parent; parent = parent.parent) {
		if (
			parent.type === "FunctionDeclaration" ||
			parent.type === "FunctionExpression" ||
			parent.type === "ArrowFunctionExpression" ||
			parent.type === "ClassBody"
		)
			return false
	}
	return true
}

const importSourceOf = (binding: Binding): string | undefined =>
	(
		binding.kind === "import" &&
		binding.declaration.parent?.type === "ImportDeclaration"
	) ?
		binding.declaration.parent.source.value
	:	undefined

const isNamespaceImport = (binding: Binding): boolean =>
	binding.declaration.type === "ImportNamespaceSpecifier"

const importedNameOf = (binding: Binding): string =>
	binding.declaration.type === "ImportSpecifier" ?
		exportNameOf(binding.declaration.imported)
	:	"default"

// Svelte compiles a module like cart.svelte.ts after the build, refusing a name that begins with $
export const prefixOf = (source: string, id: string): string => {
	let prefix = /\.svelte\.\w+$/.test(id) ? "ark$" : "$ark"
	while (source.includes(prefix)) prefix += "$"
	return prefix
}

type WrittenPrototypeTarget = {
	code: string
	modules: Record<string, string>
}

export const unwrapSingleValidatorPrototype = (
	written: Record<string, WrittenPrototypeTarget>
): void => {
	let targetSpec: string | undefined
	let targetCode: string | undefined
	const seenModules = new Map<string, string>()
	const hasProto = (s: string) =>
		s.includes("runtime.contextualValidatorPrototype") ||
		s.includes("runtime.validatorPrototype")
	for (const { code, modules } of Object.values(written)) {
		if (hasProto(code)) return
		for (const [specifier, modCode] of Object.entries(modules)) {
			seenModules.set(specifier, modCode)
			if (!hasProto(modCode)) continue
			if (targetSpec && targetSpec !== specifier) return
			targetSpec = specifier
			targetCode = modCode
		}
	}
	if (!targetSpec || !targetCode) return
	const protoRef =
		targetCode.includes("runtime.contextualValidatorPrototype") ?
			"runtime.contextualValidatorPrototype"
		:	"runtime.validatorPrototype"
	const protoPropName = protoRef.slice("runtime.".length)
	const parts = targetCode.split(protoRef)
	if (parts.length !== 2) return

	const mod = new SourceModule(targetSpec, targetCode, targetSpec)
	if (mod.parseErrors.length) return

	let protoNode: MemberExpression | undefined
	walk(mod.program, node => {
		if (
			node.type === "MemberExpression" &&
			!node.computed &&
			node.object.type === "Identifier" &&
			node.object.name === "runtime" &&
			node.property.type === "Identifier" &&
			node.property.name === protoPropName
		) {
			protoNode = node
			return false
		}
		return true
	})
	if (!protoNode) return

	let creatorId: Node | undefined
	let creatorFn: ArrowFunctionExpression | undefined
	for (
		let cur: Node | null | undefined = protoNode.parent;
		cur;
		cur = cur.parent
	) {
		if (
			cur.type === "VariableDeclarator" &&
			cur.parent?.type === "VariableDeclaration" &&
			cur.parent.parent?.type === "Program" &&
			cur.id.type === "Identifier" &&
			cur.init?.type === "ArrowFunctionExpression" &&
			cur.init.body.type === "BlockStatement"
		) {
			creatorId = cur.id
			creatorFn = cur.init
			break
		}
	}
	if (!creatorId || !creatorFn || creatorId.type !== "Identifier") return
	const creatorBinding = mod.scopes.bindingsById.get(creatorId)
	if (!creatorBinding || creatorBinding.writes.length) return

	const setProtoCall = protoNode.parent
	if (
		setProtoCall?.type !== "CallExpression" ||
		setProtoCall.arguments.length !== 2 ||
		setProtoCall.arguments[1] !== protoNode
	)
		return
	const valDeclarator = setProtoCall.parent
	if (
		valDeclarator?.type !== "VariableDeclarator" ||
		valDeclarator.id.type !== "Identifier" ||
		valDeclarator.id.name !== "validator"
	)
		return
	const body = creatorFn.body as { body: Node[] }
	const lastStmt = body.body[body.body.length - 1]
	if (lastStmt?.type !== "ReturnStatement") return

	let callCount = 0
	const exportedNames: string[] = []
	const countTopLevelCall = (refId: Node): boolean => {
		const call = refId.parent
		if (
			call?.type !== "CallExpression" ||
			call.callee !== refId ||
			!isAtTopLevel(call) ||
			isInsideLoop(call)
		)
			return false
		callCount++
		return callCount <= 1
	}

	for (const { id } of creatorBinding.references) {
		if (id.parent?.type === "ExportSpecifier") {
			exportedNames.push(exportNameOf(id.parent.exported))
			continue
		}
		if (!countTopLevelCall(id)) return
	}

	if (exportedNames.length) {
		const exportedSet = new Set(exportedNames)
		const inspectConsumers = (
			sourceName: string,
			sourceCode: string
		): boolean => {
			if (!sourceCode.includes(targetSpec!)) return true
			const consumer = new SourceModule(sourceName, sourceCode, sourceName)
			if (consumer.parseErrors.length) return false
			for (const stmt of consumer.program.body) {
				if (
					(stmt.type === "ExportNamedDeclaration" ||
						stmt.type === "ExportAllDeclaration") &&
					stmt.source?.value === targetSpec
				)
					return false
				if (
					stmt.type !== "ImportDeclaration" ||
					stmt.source.value !== targetSpec
				)
					continue
				for (const spec of stmt.specifiers) {
					if (spec.type !== "ImportSpecifier") return false
					if (!exportedSet.has(exportNameOf(spec.imported))) continue
					const binding = consumer.scopes.bindingsById.get(spec.local)
					if (!binding || binding.writes.length) return false
					for (const { id } of binding.references)
						if (!countTopLevelCall(id)) return false
				}
			}
			return true
		}
		for (const [specifier, modCode] of seenModules) {
			if (specifier !== targetSpec && !inspectConsumers(specifier, modCode))
				return
		}
		for (const [id, site] of Object.entries(written))
			if (!inspectConsumers(id, site.code)) return
	}

	if (callCount !== 1) return

	const lineStart = targetCode.lastIndexOf("\n", lastStmt.start - 1) + 1
	const indent = targetCode.slice(lineStart, lastStmt.start)
	const edits = new MagicString(targetCode)
	const validateCall =
		protoRef === "runtime.contextualValidatorPrototype" ?
			"(input, options) => runtime.standardValidated(validator, input, options)"
		:	"input => runtime.standardResultOf(validator(input, undefined, null))"
	const withContextCall =
		protoRef === "runtime.contextualValidatorPrototype" ?
			"context => runtime.withContextOf(validator, context)"
		:	"() => validator"
	edits.overwrite(protoNode.start, protoNode.end, "runtime.validatorMethods")
	edits.appendLeft(
		lastStmt.start,
		`validator["~standard"] = {\n` +
			`${indent}\tvendor: "arktype",\n` +
			`${indent}\tversion: 1,\n` +
			`${indent}\tvalidate: ${validateCall}\n` +
			`${indent}}\n` +
			`${indent}validator.withContext = ${withContextCall}\n` +
			indent
	)
	const updated = edits.toString()
	for (const { modules } of Object.values(written))
		if (targetSpec in modules) modules[targetSpec] = updated
}
