import { flatMorph, throwInternalError } from "arktype/util"
import {
	duplicateDefinitionMarkerError,
	findDefinitionMarkers,
	formatDefinitionPath,
	normalizeDefinitionTargets,
	type DefinitionsResult
} from "../cache/definitions.ts"
import type {
	ArgAssertionData,
	AssertionsByFile,
	Completions,
	DefinitionTarget,
	TypeAssertionData,
	TypeRelationship
} from "../cache/getCachedAssertions.ts"
import { getConfig } from "../config.ts"
import { getFileKey } from "../utils.ts"
import { getInstantiationsContributedByNodes } from "./instantiations.ts"
import {
	TsgoServer,
	ast,
	getAliasSymbolFlag,
	getAncestors,
	getCallExpressionsByName,
	getCallLocation,
	getDescendants,
	getFirstFunctionDescendant,
	getNoTruncation,
	type CallExpression,
	type Node,
	type SourceFile,
	type Type
} from "./server.ts"

export const analyzeProjectAssertions = (): AssertionsByFile => {
	const config = getConfig()
	const server = TsgoServer.instance
	server.disableCommentDirectives()
	const assertionsByFile: AssertionsByFile = {}
	for (const path of server.rootFiles) {
		const file = server.getSourceFileOrThrow(path)
		const assertions: TypeAssertionData[] = getCallExpressionsByName(
			file,
			config.attestAliases
		).map(call => analyzeAssertCall(call, file))
		if (!config.skipInlineInstantiations) {
			assertions.push(
				...getInlineInstantiationData(
					file,
					config.attestAliases.map(alias => `${alias}.instantiations`)
				)
			)
		}
		if (assertions.length) assertionsByFile[getFileKey(path)] = assertions
	}
	return assertionsByFile
}

type StringifiedType = {
	type: Type
	string: string
	isUnresolvable: boolean
}

const analyzeAssertCall = (
	call: CallExpression,
	file: SourceFile
): TypeAssertionData<"type"> => {
	const args = call.arguments.map(stringifyTypeAtLocation)
	const typeArgs = call.typeArguments?.map(stringifyTypeAtLocation) ?? []
	const serializeArg = (arg: StringifiedType): ArgAssertionData => ({
		type: arg.string,
		relationships: {
			args: args.map(other => compareTypes(arg, other)),
			typeArgs: typeArgs.map(other => compareTypes(arg, other))
		}
	})
	const result: TypeAssertionData<"type"> = {
		location: getCallLocation(call),
		args: args.map(serializeArg),
		typeArgs: typeArgs.map(serializeArg),
		errors: getErrorsInCall(call, file),
		completions: getCompletions(call, file)
	}
	const jsdoc = getJsdoc(call)
	if (jsdoc) result.jsdoc = jsdoc
	if (hasDefinitionsCall(call)) {
		const defs = getDefinitions(call, file)
		if ("definitions" in defs) result.definitions = defs.definitions
		if (defs.definitionsError) result.definitionsError = defs.definitionsError
	}
	return result
}

export const stringifyTypeAtLocation = (node: Node): StringifiedType => {
	const checker = TsgoServer.instance.project.checker
	const type = checker.getTypeAtLocation(node)
	let string = checker.typeToString(type)
	if (string.includes("...")) {
		const nonTruncated = checker.typeToString(
			type,
			undefined,
			getNoTruncation()
		)
		string =
			nonTruncated.includes(" any") && !string.includes(" any") ?
				nonTruncated.replace(/ any/g, " cyclic")
			:	nonTruncated
	}
	return {
		type,
		string,
		isUnresolvable: type.isErrorType()
	}
}

const compareTypes = (
	l: StringifiedType,
	r: StringifiedType
): TypeRelationship => {
	// ensure two unresolvable types are not treated as equivalent
	if (l.isUnresolvable || r.isUnresolvable) return "none"
	// treat `any` as a supertype of every other type
	if (l.string === "any") return r.string === "any" ? "equality" : "supertype"
	if (r.string === "any") return "subtype"
	const checker = TsgoServer.instance.project.checker
	const isSubtype = checker.isTypeAssignableTo(l.type, r.type)
	const isSupertype = checker.isTypeAssignableTo(r.type, l.type)
	return (
		isSubtype ?
			isSupertype ? "equality"
			:	"subtype"
		: isSupertype ? "supertype"
		: "none"
	)
}

type DiagnosticData = {
	pos: number
	end: number
	message: string
}

const diagnosticsByFile = new Map<SourceFile, DiagnosticData[]>()

type Diagnostic = {
	text: string
	messageChain?: readonly Diagnostic[] | undefined
}

const concatenateChainedErrors = (diagnostics: readonly Diagnostic[]): string =>
	diagnostics
		.map(
			d =>
				`${d.text}${d.messageChain ? concatenateChainedErrors(d.messageChain) : ""}`
		)
		.join("\n")

const getErrorsInCall = (call: CallExpression, file: SourceFile): string[] => {
	let diagnostics = diagnosticsByFile.get(file)
	if (!diagnostics) {
		diagnostics = TsgoServer.instance.project.program
			.getSemanticDiagnostics(file.fileName)
			.map(d => ({
				pos: d.pos,
				end: d.end,
				message: concatenateChainedErrors([d])
			}))
		diagnosticsByFile.set(file, diagnostics)
	}
	const start = call.getStart()
	const end = call.getEnd()
	return diagnostics
		.filter(d => d.pos >= start && d.end <= end)
		.map(d => d.message)
}

const getCompletions = (
	call: CallExpression,
	file: SourceFile
): Completions => {
	const arg = call.arguments[0]
	if (arg === undefined) return {}

	const text = file.getFullText()
	// null prototype so inherited names like "constructor" aren't seen as duplicates
	const completions: Record<string, string[]> = Object.create(null)

	for (const descendant of getDescendants(arg)) {
		if (!ast.isStringLiteral(descendant) && !ast.isTemplateLiteral(descendant))
			continue
		// end is right after the closing quote, so step inside the string
		const position =
			descendant.end - (/["'`]/.test(text[descendant.end - 1]) ? 1 : 2)
		const prefix =
			ast.isTemplateExpression(descendant) ?
				descendant.getText()
			:	descendant.text

		if (prefix in completions)
			return `Encountered multiple completion candidates for string(s) '${prefix}'. Assertions on the same prefix must be split into multiple attest calls so the results can be distinguished.`

		const entries =
			TsgoServer.instance.project.languageService.getCompletionsAtPosition(
				file.fileName,
				position,
				// Use the same checker that inferred the call's argument types.
				{ includeSymbol: true }
			)?.entries ?? []

		completions[prefix] = entries
			// names of optional properties are suffixed with "?", but a string's
			// filter text can be just its last word, like "/a" for "#/a"
			.map(entry =>
				entry.filterText && entry.name.startsWith(entry.filterText) ?
					entry.filterText
				:	entry.name
			)
			.filter(name => name.startsWith(prefix) && name.length > prefix.length)
	}

	return flatMorph(completions, (prefix, entries) =>
		entries.length >= 1 ? [prefix, entries.sort()] : []
	)
}

const hasDefinitionsCall = (call: CallExpression): boolean => {
	const sk = ast.SyntaxKind
	let current = call.parent
	while (current) {
		if (
			ast.isPropertyAccessExpression(current) &&
			current.name.text === "definitions"
		)
			return true
		if (
			ast.isPropertyAccessExpression(current) ||
			ast.isCallExpression(current) ||
			current.kind === sk.ParenthesizedExpression ||
			current.kind === sk.AwaitExpression
		)
			current = current.parent
		else break
	}
	return false
}

const findTokenAt = (root: Node, pos: number): Node | undefined => {
	if (pos < root.getStart() || pos >= root.end) return undefined
	let found: Node | undefined
	root.forEachChild(child => {
		found ??= findTokenAt(child, pos)
	})
	return found ?? root
}

const getTsgoNodeNameText = (node: Node): string =>
	"text" in node && typeof node.text === "string" ? node.text : node.getText()

const getNamedDeclKinds = (): Set<number> => {
	const sk = ast.SyntaxKind
	return new Set<number>([
		sk.PropertySignature,
		sk.PropertyAssignment,
		sk.ShorthandPropertyAssignment,
		sk.PropertyDeclaration,
		sk.MethodSignature,
		sk.MethodDeclaration,
		sk.GetAccessor,
		sk.SetAccessor,
		sk.VariableDeclaration,
		sk.TypeAliasDeclaration,
		sk.InterfaceDeclaration,
		sk.ClassDeclaration,
		sk.FunctionDeclaration,
		sk.EnumDeclaration,
		sk.EnumMember,
		sk.Parameter,
		sk.ModuleDeclaration
	])
}

const getTsgoDeclarationPath = (node: Node): string => {
	const sk = ast.SyntaxKind
	const namedDeclKinds = getNamedDeclKinds()
	const parts: string[] = []
	let current: Node | undefined = node
	while (current && current.kind !== sk.SourceFile) {
		if (namedDeclKinds.has(current.kind) && "name" in current && current.name)
			parts.unshift(getTsgoNodeNameText(current.name as Node))

		current = current.parent
	}
	return parts.join(".")
}

const getPropertySymbolsFromType = (
	type: Type | undefined,
	propName: string
): ReturnType<
	typeof TsgoServer.instance.project.checker.getPropertyOfType
>[] => {
	if (!type) return []
	if (type.isUnionType() || type.isIntersectionType()) {
		return type
			.getTypes()
			.flatMap(member => getPropertySymbolsFromType(member, propName))
	}
	const prop = TsgoServer.instance.project.checker.getPropertyOfType(
		type,
		propName
	)
	return prop ? [prop] : []
}

const resolveTsgoDefinitionsAtToken = (
	tok: Node,
	file: SourceFile
): DefinitionTarget => {
	const sk = ast.SyntaxKind
	const checker = TsgoServer.instance.project.checker
	const aliasFlag = getAliasSymbolFlag()
	const parent = tok.parent
	const decls: Node[] = []

	if (
		parent &&
		parent.kind === sk.PropertyAssignment &&
		"name" in parent &&
		parent.name === tok
	) {
		const ctx = checker.getContextualType(parent.parent as never)
		const propName = getTsgoNodeNameText(tok)
		for (const sym of getPropertySymbolsFromType(ctx, propName)) {
			if (!sym) continue
			for (const declRef of sym.declarations) {
				const resolved: Node | undefined = declRef.resolve()
				if (resolved && resolved !== parent) decls.push(resolved)
			}
		}
	} else if (
		parent &&
		parent.kind === sk.ShorthandPropertyAssignment &&
		"name" in parent &&
		parent.name === tok
	) {
		const ctx = checker.getContextualType(parent.parent as never)
		const propName = getTsgoNodeNameText(tok)
		for (const sym of getPropertySymbolsFromType(ctx, propName)) {
			if (!sym) continue
			for (const declRef of sym.declarations) {
				const resolved: Node | undefined = declRef.resolve()
				if (resolved && resolved !== parent) decls.push(resolved)
			}
		}
		let valSym = checker.getShorthandAssignmentValueSymbol(parent as never)
		if (valSym && valSym.flags & aliasFlag)
			valSym = checker.getAliasedSymbol(valSym) ?? valSym
		if (valSym) {
			for (const declRef of valSym.declarations) {
				const resolved = declRef.resolve()
				if (resolved) decls.push(resolved)
			}
		}
	} else if (
		parent &&
		parent.kind === sk.BindingElement &&
		parent.parent?.kind === sk.ObjectBindingPattern
	) {
		const bindingParent = parent as Node & {
			propertyName?: Node
			name: Node
		}
		if (
			bindingParent.propertyName === tok ||
			(!bindingParent.propertyName && bindingParent.name === tok)
		) {
			const patternType = checker.getTypeAtLocation(parent.parent)
			const propName = getTsgoNodeNameText(tok)
			for (const sym of getPropertySymbolsFromType(patternType, propName)) {
				if (!sym) continue
				for (const declRef of sym.declarations) {
					const resolved = declRef.resolve()
					if (resolved) decls.push(resolved)
				}
			}
		}
	} else {
		let sym = checker.getSymbolAtLocation(tok)
		if (sym && sym.flags & aliasFlag) sym = checker.getAliasedSymbol(sym) ?? sym
		if (sym) {
			for (const declRef of sym.declarations) {
				const resolved = declRef.resolve()
				if (resolved) decls.push(resolved)
			}
		}
	}

	const paths = decls.map(decl =>
		formatDefinitionPath({
			callFile: file.fileName,
			defFile: decl.getSourceFile().fileName,
			symbolPath: getTsgoDeclarationPath(decl)
		})
	)
	return normalizeDefinitionTargets(paths)
}

const unwrapTsgoTargetExpression = (expr: Node): Node => {
	const sk = ast.SyntaxKind
	let current = expr
	while (true) {
		if (
			current.kind === sk.ParenthesizedExpression ||
			current.kind === sk.AsExpression ||
			current.kind === sk.SatisfiesExpression ||
			current.kind === sk.TypeAssertionExpression ||
			current.kind === sk.NonNullExpression
		)
			current = (current as Node & { expression: Node }).expression
		else if (ast.isArrowFunction(current) && current.body.kind !== sk.Block)
			current = current.body
		else return current
	}
}

const getDefinitions = (
	call: CallExpression,
	file: SourceFile
): DefinitionsResult => {
	const arg = call.arguments[0]
	if (!arg) return { definitions: null }

	const text = file.getFullText()
	const markers = findDefinitionMarkers(text, arg.getStart(), arg.end)

	if (markers.length) {
		const map: Record<string, DefinitionTarget> = Object.create(null)
		for (const marker of markers) {
			const tok = findTokenAt(arg, marker.pos)
			if (!tok) continue
			const key = marker.label || getTsgoNodeNameText(tok)
			if (key in map)
				return { definitionsError: duplicateDefinitionMarkerError(key) }
			map[key] = resolveTsgoDefinitionsAtToken(tok, file)
		}
		return { definitions: map }
	}

	const sk = ast.SyntaxKind
	const target = unwrapTsgoTargetExpression(arg)
	if (ast.isPropertyAccessExpression(target))
		return { definitions: resolveTsgoDefinitionsAtToken(target.name, file) }

	if (ast.isIdentifier(target))
		return { definitions: resolveTsgoDefinitionsAtToken(target, file) }

	if (target.kind === sk.ObjectLiteralExpression) {
		const obj = target as Node & { properties: readonly Node[] }
		const map: Record<string, DefinitionTarget> = Object.create(null)
		for (const prop of obj.properties) {
			if (
				prop.kind !== sk.PropertyAssignment &&
				prop.kind !== sk.ShorthandPropertyAssignment
			)
				continue
			const nameNode = (prop as Node & { name: Node }).name
			const key = getTsgoNodeNameText(nameNode)
			if (key in map)
				return { definitionsError: duplicateDefinitionMarkerError(key) }
			map[key] = resolveTsgoDefinitionsAtToken(nameNode, file)
		}
		return { definitions: map }
	}

	return { definitions: null }
}

const getJsdoc = (call: CallExpression): string | undefined => {
	const arg = call.arguments[0]
	if (!arg || !(ast.isPropertyAccessExpression(arg) || ast.isIdentifier(arg)))
		return

	const checker = TsgoServer.instance.project.checker
	const symbol = checker.getSymbolAtLocation(arg)
	if (!symbol) return

	const declarations = symbol.declarations.flatMap(
		declaration => declaration.resolve() ?? []
	)

	// read from the AST where possible since tsgo's documentation flattens links
	const documentation = (
		[...new Set(declarations.map(getDocumentationComment))]
			.filter(Boolean)
			.join("\n") || symbol.getDocumentationComment(checker)
	).trim()
	if (documentation) return documentation

	for (const declaration of declarations) {
		if (
			ast.isPropertyAssignment(declaration) ||
			ast.isShorthandPropertyAssignment(declaration) ||
			ast.isPropertyDeclaration(declaration)
		) {
			const tags = ast.getJSDocTags(declaration)
			if (tags.length) {
				return tags
					.map(tag => {
						const name = TsgoServer.instance.getOriginalText(tag.tagName)
						const comment = ast.getTextOfJSDocComment(tag.comment)
						return name + (comment ? ` ${comment}` : "")
					})
					.join("\n")
			}
		}
	}
}

// like TS, only the last JSDoc block of each host is documentation
const getDocumentationComment = (declaration: Node): string => {
	const hosts = [declaration]
	// a variable statement's JSDoc belongs to its first variable
	const statement = declaration.parent?.parent
	if (
		statement &&
		ast.isVariableStatement(statement) &&
		statement.declarationList.declarations[0].pos === declaration.pos
	)
		hosts.push(statement)
	return hosts
		.map(host => {
			const doc = host.jsDoc?.[host.jsDoc.length - 1]
			return doc && ast.isJSDoc(doc) && ast.getTextOfJSDocComment(doc.comment)
		})
		.filter(Boolean)
		.join("\n")
}

const getInlineInstantiationData = (
	file: SourceFile,
	instantiationMethodCalls: string[]
): TypeAssertionData<"bench">[] => {
	const calls = getCallExpressionsByName(file, instantiationMethodCalls)
	const blocks = calls.map(call => {
		// the test containing the statement that calls attest.instantiations
		const testStatement = getAncestors(call).filter(ancestor =>
			ast.isExpressionStatement(ancestor)
		)[1]
		return (
			(testStatement && getFirstFunctionDescendant(testStatement)) ??
			throwInternalError(
				`Unable to resolve test associated with ${call.getText()}`
			)
		)
	})
	const counts = getInstantiationsContributedByNodes(file, blocks)
	return calls.map((call, i) => ({
		location: getCallLocation(call),
		count: counts[i]
	}))
}
