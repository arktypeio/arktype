import { flatMorph } from "arktype/util"
import ts from "typescript"

import { getConfig } from "../config.ts"
import { getFileKey } from "../utils.ts"
import {
	duplicateDefinitionMarkerError,
	findDefinitionMarkers,
	formatDefinitionPath,
	normalizeDefinitionTargets,
	type DefinitionsResult
} from "./definitions.ts"
import type {
	ArgAssertionData,
	AssertionsByFile,
	DefinitionTarget,
	TypeAssertionData,
	TypeRelationship
} from "./getCachedAssertions.ts"
import {
	TsServer,
	extractArgumentTypesFromCall,
	getDescendants,
	getInternalTypeChecker,
	type ArgumentTypes,
	type StringifiableType
} from "./ts.ts"
import {
	gatherInlineInstantiationData,
	getCallExpressionsByName,
	getCallLocationFromCallExpression
} from "./utils.ts"

export const analyzeProjectAssertions = (): AssertionsByFile => {
	const config = getConfig()
	const instance = TsServer.instance
	const filePaths = instance.rootFiles
	const diagnosticsByFile = getDiagnosticsByFile()
	const assertionsByFile: AssertionsByFile = {}
	const attestAliasInstantiationMethodCalls = config.attestAliases.map(
		alias => `${alias}.instantiations`
	)
	for (const path of filePaths) {
		const file = instance.getSourceFileOrThrow(path)
		const assertionsInFile = getAssertionsInFile(
			file,
			diagnosticsByFile,
			config.attestAliases
		)
		if (assertionsInFile.length)
			assertionsByFile[getFileKey(file.fileName)] = assertionsInFile
		if (!config.skipInlineInstantiations) {
			gatherInlineInstantiationData(
				file,
				assertionsByFile,
				attestAliasInstantiationMethodCalls
			)
		}
	}
	return assertionsByFile
}

export const getAssertionsInFile = (
	file: ts.SourceFile,
	diagnosticsByFile: DiagnosticsByFile,
	attestAliases: string[]
): TypeAssertionData[] => {
	const assertCalls = getCallExpressionsByName(file, attestAliases)
	return assertCalls.map(call => analyzeAssertCall(call, diagnosticsByFile))
}

export const analyzeAssertCall = (
	assertCall: ts.CallExpression,
	diagnosticsByFile: DiagnosticsByFile
): TypeAssertionData => {
	const types = extractArgumentTypesFromCall(assertCall)
	const location = getCallLocationFromCallExpression(assertCall)
	const args = types.args.map(arg => serializeArg(arg, types))
	const typeArgs = types.typeArgs.map(typeArg => serializeArg(typeArg, types))
	const errors = checkDiagnosticMessages(assertCall, diagnosticsByFile)
	const completions = getCompletions(assertCall)

	// Extract JSDoc comment for first argument if available
	const jsdoc = extractJSDocFromArgument(assertCall)

	const result: TypeAssertionData = {
		location,
		args,
		typeArgs,
		errors,
		completions
	}

	if (jsdoc) result.jsdoc = jsdoc
	if (hasDefinitionsCall(assertCall)) {
		const defs = getDefinitions(assertCall)
		if ("definitions" in defs) result.definitions = defs.definitions
		if (defs.definitionsError) result.definitionsError = defs.definitionsError
	}

	return result
}

/**
 * Extract JSDoc comments associated with the first argument of a call expression
 */
const extractJSDocFromArgument = (
	callExpr: ts.CallExpression
): string | undefined => {
	// We're only interested in the first argument
	const firstArg = callExpr.arguments[0]
	if (!firstArg) return undefined

	const checker = getInternalTypeChecker()

	// If the argument is a property access expression (e.g., out.foo)
	if (ts.isPropertyAccessExpression(firstArg)) {
		// Try to find the symbol for the property
		const propSymbol = checker.getSymbolAtLocation(firstArg)
		if (propSymbol) {
			// Get JSDoc from property declarations
			return getJSDocFromSymbol(propSymbol)
		}
	}
	// If argument is an identifier, try to find its declaration's JSDoc
	else if (ts.isIdentifier(firstArg)) {
		const symbol = checker.getSymbolAtLocation(firstArg)
		if (symbol) return getJSDocFromSymbol(symbol)
	}

	return undefined
}

/**
 * Extract JSDoc comments from a symbol's declarations
 */
const getJSDocFromSymbol = (symbol: ts.Symbol): string | undefined => {
	// Get JSDoc directly from the symbol if possible
	const symbolDocumentation = ts.displayPartsToString(
		symbol.getDocumentationComment(getInternalTypeChecker())
	)
	if (symbolDocumentation) return symbolDocumentation.trim()

	// If no symbol documentation, try to get JSDoc from declarations
	const declarations = symbol.getDeclarations() || []
	for (const declaration of declarations) {
		// For property declarations in object literals, get the JSDoc comment
		if (
			ts.isPropertyAssignment(declaration) ||
			ts.isShorthandPropertyAssignment(declaration) ||
			ts.isPropertyDeclaration(declaration)
		) {
			const jsDocTags = ts.getJSDocTags(declaration)
			if (jsDocTags.length > 0) {
				return jsDocTags
					.map(tag => {
						const comment = tag.comment?.toString() || ""
						return tag.tagName.text + (comment ? ` ${comment}` : "")
					})
					.join("\n")
			}

			// Try to get JSDoc comment before the property
			const jsDocComments = ts.getJSDocCommentsAndTags(declaration)
			if (jsDocComments && jsDocComments.length > 0) {
				return jsDocComments
					.map(doc => {
						if (ts.isJSDoc(doc)) return doc.comment || ""

						return ""
					})
					.filter(Boolean)
					.join("\n")
					.trim()
			}
		}
	}

	return undefined
}

const serializeArg = (
	arg: StringifiableType,
	context: ArgumentTypes
): ArgAssertionData => ({
	type: arg.toString(),
	relationships: {
		args: context.args.map(other => compareTsTypes(arg, other)),
		typeArgs: context.typeArgs.map(other => compareTsTypes(arg, other))
	}
})

const getCompletions = (attestCall: ts.CallExpression) => {
	const arg = attestCall.arguments[0]
	if (arg === undefined) return {}

	const descendants = getDescendants(arg)
	const file = attestCall.getSourceFile()
	const text = file.getFullText()
	// null prototype so inherited names like "constructor" aren't seen as duplicates
	const completions: Record<string, string[]> = Object.create(null)

	for (const descendant of descendants) {
		if (ts.isStringLiteral(descendant) || ts.isTemplateLiteral(descendant)) {
			// descendant.pos tends to be an open quote while d.end tends to be right after the closing quote.
			// It seems to be more consistent using this to get the pos for the completion over descendant.pos
			const lastPositionOfInnerString =
				descendant.end - (/["'`]/.test(text[descendant.end - 1]) ? 1 : 2)
			const completionData =
				TsServer.instance.virtualEnv.languageService.getCompletionsAtPosition(
					file.fileName,
					lastPositionOfInnerString,
					undefined
				)
			const prefix =
				"text" in descendant ? descendant.text : descendant.getText()

			const entries = completionData?.entries ?? []

			if (prefix in completions)
				return `Encountered multiple completion candidates for string(s) '${prefix}'. Assertions on the same prefix must be split into multiple attest calls so the results can be distinguished.`

			completions[prefix] = []
			for (const entry of entries) {
				if (entry.name.startsWith(prefix) && entry.name.length > prefix.length)
					completions[prefix].push(entry.name)
			}
		}
	}

	return flatMorph(completions, (prefix, entries) =>
		entries.length >= 1 ? [prefix, entries.sort()] : []
	)
}

const hasDefinitionsCall = (callExpr: ts.CallExpression): boolean => {
	let current: ts.Node | undefined = callExpr.parent
	while (current) {
		if (
			ts.isPropertyAccessExpression(current) &&
			current.name.text === "definitions"
		)
			return true
		if (
			ts.isPropertyAccessExpression(current) ||
			ts.isCallExpression(current) ||
			ts.isParenthesizedExpression(current) ||
			ts.isAwaitExpression(current)
		)
			current = current.parent
		else break
	}
	return false
}

const findTokenAt = (
	root: ts.Node,
	pos: number,
	file: ts.SourceFile
): ts.Node | undefined => {
	if (pos < root.getStart(file) || pos >= root.end) return undefined
	let found: ts.Node | undefined
	ts.forEachChild(root, child => {
		found ??= findTokenAt(child, pos, file)
	})
	return found ?? root
}

const getDeclarationNameText = (name: ts.Node, file: ts.SourceFile): string =>
	(
		ts.isIdentifier(name) ||
		ts.isStringLiteral(name) ||
		ts.isNumericLiteral(name)
	) ?
		name.text
	:	name.getText(file)

const getDeclarationPath = (node: ts.Node, file: ts.SourceFile): string => {
	const parts: string[] = []
	let current: ts.Node | undefined = node
	while (current && !ts.isSourceFile(current)) {
		if (
			(ts.isPropertySignature(current) ||
				ts.isPropertyAssignment(current) ||
				ts.isShorthandPropertyAssignment(current) ||
				ts.isPropertyDeclaration(current) ||
				ts.isMethodSignature(current) ||
				ts.isMethodDeclaration(current) ||
				ts.isGetAccessorDeclaration(current) ||
				ts.isSetAccessorDeclaration(current) ||
				ts.isVariableDeclaration(current) ||
				ts.isTypeAliasDeclaration(current) ||
				ts.isInterfaceDeclaration(current) ||
				ts.isClassDeclaration(current) ||
				ts.isFunctionDeclaration(current) ||
				ts.isEnumDeclaration(current) ||
				ts.isEnumMember(current) ||
				ts.isParameter(current) ||
				ts.isModuleDeclaration(current)) &&
			current.name
		)
			parts.unshift(getDeclarationNameText(current.name, file))

		current = current.parent
	}
	return parts.join(".")
}

const resolveDefinitionsAtToken = (
	tok: ts.Node,
	file: ts.SourceFile
): DefinitionTarget => {
	const ls = TsServer.instance.virtualEnv.languageService
	const program = ls.getProgram()
	const tokStart = tok.getStart(file)
	const defs = ls.getDefinitionAtPosition(file.fileName, tokStart) ?? []
	const isObjectPropertyKey =
		ts.isPropertyAssignment(tok.parent) && tok.parent.name === tok

	const paths: string[] = []
	for (const def of defs) {
		if (
			isObjectPropertyKey &&
			def.fileName === file.fileName &&
			def.textSpan.start === tokStart
		)
			continue

		const defFile = program?.getSourceFile(def.fileName)
		const defNode =
			defFile ? findTokenAt(defFile, def.textSpan.start, defFile) : undefined
		const symbolPath =
			defFile && defNode ? getDeclarationPath(defNode, defFile) : def.name
		paths.push(
			formatDefinitionPath({
				callFile: file.fileName,
				defFile: def.fileName,
				symbolPath
			})
		)
	}
	return normalizeDefinitionTargets(paths)
}

const unwrapTargetExpression = (expr: ts.Expression): ts.Expression => {
	let current = expr
	while (true) {
		if (ts.isParenthesizedExpression(current)) current = current.expression
		else if (
			ts.isAsExpression(current) ||
			ts.isSatisfiesExpression(current) ||
			ts.isTypeAssertionExpression(current) ||
			ts.isNonNullExpression(current)
		)
			current = current.expression
		else if (ts.isArrowFunction(current) && !ts.isBlock(current.body))
			current = current.body
		else return current
	}
}

const getDefinitions = (attestCall: ts.CallExpression): DefinitionsResult => {
	const arg = attestCall.arguments[0]
	if (!arg) return { definitions: null }

	const file = attestCall.getSourceFile()
	const text = file.getFullText()
	const markers = findDefinitionMarkers(text, arg.getStart(file), arg.end)

	if (markers.length) {
		const map: Record<string, DefinitionTarget> = Object.create(null)
		for (const marker of markers) {
			const tok = findTokenAt(arg, marker.pos, file)
			if (!tok) continue
			const key = marker.label || getDeclarationNameText(tok, file)
			if (key in map)
				return { definitionsError: duplicateDefinitionMarkerError(key) }
			map[key] = resolveDefinitionsAtToken(tok, file)
		}
		return { definitions: map }
	}

	const target = unwrapTargetExpression(arg)
	if (ts.isPropertyAccessExpression(target))
		return { definitions: resolveDefinitionsAtToken(target.name, file) }

	if (ts.isIdentifier(target))
		return { definitions: resolveDefinitionsAtToken(target, file) }

	if (ts.isObjectLiteralExpression(target)) {
		const map: Record<string, DefinitionTarget> = Object.create(null)
		for (const prop of target.properties) {
			if (
				!ts.isPropertyAssignment(prop) &&
				!ts.isShorthandPropertyAssignment(prop)
			)
				continue
			const key = getDeclarationNameText(prop.name, file)
			if (key in map)
				return { definitionsError: duplicateDefinitionMarkerError(key) }
			map[key] = resolveDefinitionsAtToken(prop.name, file)
		}
		return { definitions: map }
	}

	return { definitions: null }
}

export type DiagnosticData = {
	start: number
	end: number
	message: string
}

export type DiagnosticsByFile = Record<string, DiagnosticData[]>

export const getDiagnosticsByFile = (): DiagnosticsByFile => {
	const diagnosticsByFile: DiagnosticsByFile = {}
	const diagnostics: ts.Diagnostic[] = getInternalTypeChecker().getDiagnostics()
	for (const diagnostic of diagnostics)
		addDiagnosticDataFrom(diagnostic, diagnosticsByFile)

	return diagnosticsByFile
}

const addDiagnosticDataFrom = (
	diagnostic: ts.Diagnostic,
	diagnosticsByFile: DiagnosticsByFile
) => {
	const filePath = diagnostic.file?.fileName
	if (!filePath) return

	const fileKey = getFileKey(filePath)
	const start = diagnostic.start ?? -1
	const end = start + (diagnostic.length ?? 0)
	let message = diagnostic.messageText
	if (typeof message === "object") message = concatenateChainedErrors([message])

	const data: DiagnosticData = {
		start,
		end,
		message
	}
	if (diagnosticsByFile[fileKey]) diagnosticsByFile[fileKey].push(data)
	else diagnosticsByFile[fileKey] = [data]
}

const concatenateChainedErrors = (
	diagnostics: ts.DiagnosticMessageChain[]
): string =>
	diagnostics
		.map(
			msg =>
				`${msg.messageText}${
					msg.next ? concatenateChainedErrors(msg.next) : ""
				}`
		)
		.join("\n")

export const compareTsTypes = (
	l: StringifiableType,
	r: StringifiableType
): TypeRelationship => {
	const lString = l.toString()
	const rString = r.toString()
	// Ensure two unresolvable types are not treated as equivalent
	if (l.isUnresolvable || r.isUnresolvable) return "none"
	// Treat `any` as a supertype of every other type
	if (lString === "any") return rString === "any" ? "equality" : "supertype"
	if (rString === "any") return "subtype"
	// Otherwise, determine if the types are equivalent by checking mutual assignability
	const checker = getInternalTypeChecker()
	const isSubtype = checker.isTypeAssignableTo(l, r)
	const isSupertype = checker.isTypeAssignableTo(r, l)
	return (
		isSubtype ?
			isSupertype ? "equality"
			:	"subtype"
		: isSupertype ? "supertype"
		: "none"
	)
}

export const checkDiagnosticMessages = (
	attestCall: ts.CallExpression,
	diagnosticsByFile: DiagnosticsByFile
): string[] => {
	const fileKey = getFileKey(attestCall.getSourceFile().fileName)
	const fileDiagnostics = diagnosticsByFile[fileKey]
	if (!fileDiagnostics) return []

	const diagnosticMessagesInArgRange: string[] = []
	for (const diagnostic of fileDiagnostics) {
		if (
			diagnostic.start >= attestCall.getStart() &&
			diagnostic.end <= attestCall.getEnd()
		)
			diagnosticMessagesInArgRange.push(diagnostic.message)
	}
	return diagnosticMessagesInArgRange
}
