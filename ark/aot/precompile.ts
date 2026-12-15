import {
	$ark,
	encodeWithoutCodecsMessage,
	projectWithoutGraphMessage,
	hasArkKind,
	holeNameMarker,
	writeMissingImportMessage,
	writePrecompiledUnits,
	type BaseNode,
	type BaseRoot,
	type BaseScope,
	type ErrorDetail,
	type MutatesInput
} from "arktype/schema"
import * as arkSchema from "arktype/schema"

import { fingerprintOf } from "arktype/schema/runtime"

import { writeMissingInverseMessage } from "arktype/schema/internal"
import {
	appendStringifiedKey,
	flatMorph,
	functionNameOf,
	hashOf,
	hasDomain,
	includes,
	isThunk,
	ParseError,
	printable,
	readsOnlyData,
	returnsReports,
	throwError,
	throwParseError,
	type Fn
} from "arktype/util"
import { ark, configure } from "arktype"
// for configured errors and mutatesInput
import "arktype/errors"
import "arktype/mutatesInput"
import type { HoleKind, IntrospectionMember } from "arktype/internal/runtime.ts"
// by its entry, as a program loads it: built, a path under arktype/internal is
// arktype's own exports, with type, scope and match
import * as arktypeRuntime from "arktype/runtime"
import {
	appendPath,
	cellSetterOf,
	cellSpecifierOf,
	collectDefaults,
	heldSpecifier,
	defaultMembers,
	holdsDefaults,
	holdsObjectMeta,
	holeNameIn,
	holeNamePattern,
	introspectionMembers,
	isPlainLiteral,
	isSharedUnit,
	keyOf,
	kindNameOf,
	noIssueFeatures,
	printablePrimitive,
	rootUnitsOf,
	runtimeKeyOf,
	traversalKeyOf,
	writeUnprecompilableMessage,
	type BakedMembers,
	type BakedNamespace,
	type Checks,
	type CollectedDefault,
	type HoleCell,
	type HoleCells,
	type Optimization,
	type ValidatorMember,
	type ValidatorMembers,
	type DefaultCheck,
	type FactoryParam,
	type Foldable,
	type IssueFeatures,
	type SharedWrites,
	type StandaloneBake,
	type StandaloneModules,
	type StandaloneOptions,
	type Configured
} from "arktype/internal/standalone.ts"
import MagicString, { type SourceMap } from "magic-string"
import { isBuiltin } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type {
	CallExpression,
	ImportDeclaration,
	MemberExpression,
	Node,
	Span,
	StringLiteral
} from "oxc-parser"
import { isPlainContainer } from "./builtins.ts"
import {
	labelOf,
	paramOf,
	parameterOf,
	annotationSnippetOf,
	genericDefinitionOf,
	genericSiteDefinitionOf,
	innermostSnippetOf,
	reasonsOf,
	type Diagnostic,
	type Rule
} from "./diagnostics.ts"
import { chainOf, DynamicValue } from "./dynamic.ts"
import { resolveDroppedNarrowDiagnostics } from "./droppedNarrow.ts"
import { declaredNameOf } from "./holeNames.ts"
import {
	bakeAt,
	emptyFactory,
	heldModule,
	importFolded,
	planFactory,
	reacherOf,
	receive,
	runtimeModuleOf,
	spliceSite,
	unplan,
	type Folding,
	type PassedInput,
	type PlannedSites,
	type SiteFactory
} from "./fold.ts"
import {
	arkPackageSpecifier,
	bindingOfFunction,
	contains,
	declarationStartOf,
	initializedOf,
	errorReaders,
	importsValues,
	isArk,
	isArkObject,
	isComposingMember,
	functionOfBinding,
	mayReturnArk,
	isFunctionNode,
	isObjectWrite,
	writeOf,
	isOnlyType,
	isRuntimeExport,
	isTypeMemberRead,
	isTypeOnly,
	isValidatorMember,
	mayBeOtherArk,
	mayHoldArk,
	memberNameOf,
	ModuleGraph,
	progressOf,
	runtimeExports,
	runtimeMembers,
	staticBodyOf,
	stepsOf,
	type FunctionNode,
	type ImportTarget,
	type ProgramView,
	type StandInKind
} from "./graph.ts"
import {
	arkPackageName,
	dependencyOf,
	mapToSource,
	narrowsIssues,
	specifierOf,
	readsNodes,
	runsOnArktype,
	runtimeSpecifiers,
	runtimeVariantOf,
	scriptExtensions,
	transformedFilterOf,
	transformedId,
	type DependencyModes,
	type PrecompileHost,
	type RuntimeVariant
} from "./host.ts"
import { parsePackageManifest } from "./util.ts"
import {
	changeableDepthOf,
	createSiteState,
	findDynamic,
	holderLabelOf,
	inferredNameOf,
	Interpreter,
	isCall,
	isDeclaredAs,
	isDefaultCheck,
	isDynamic,
	isLoop,
	isRunAtLoad,
	type InterpreterOptions,
	ModuleNamespace,
	type Read,
	runsBeforeBody,
	type SiteState,
	type Trace
} from "./interpreter.ts"
import { parseCode, SourceModule, type StrategyMark } from "./module.ts"
import type { Preset } from "./presets.ts"
import { inertImportsOf } from "./inert.ts"
import { isTransparent } from "./proofs.ts"
import { closedTextOf, rejectingOf, SameEachRun } from "./sameEachRun.ts"
import { resolvePrecompileOptions } from "./settings.ts"
import {
	exportNameOf,
	isDiscarded,
	isMemberRead,
	isWriteTarget,
	loadedSourceOf,
	loadedSpecifierOf,
	operatorOf,
	runsOnceAtLoad,
	unwrapChain,
	unwrapExpression,
	walk,
	type Binding,
	type BindingKind,
	type Reference as ScopeReference
} from "./scope.ts"
import type { ShadowContract } from "./shadow.ts"
import {
	flattenBundle,
	readsReplaced,
	type FlatBundle,
	type FlatSite
} from "./flat.ts"
import {
	writeKeptMembersMessage,
	writeLostMessage,
	writeUnprunedMessage,
	unseenFlatMessage,
	writeUnscannedCellsMessage,
	writeUnscannedFlatMessage,
	writeUnseenMessage,
	type ScannedProgram,
	type ScannedUsage
} from "./scan.ts"
import {
	linkBundle,
	prefixOf,
	unwrapSingleValidatorPrototype,
	virtualSource,
	type LinkedBundle,
	type LinkedSite,
	type LinkOptions
} from "./link.ts"
import {
	anyKey,
	nodeAt,
	reachedModulesOf,
	readingsOf,
	validatorHeld,
	type ReaderProgram,
	type ReaderSeed
} from "./readers.ts"
import {
	isDead,
	isSpan,
	parseValidators,
	passedReaderOf,
	unprecompiled,
	usedMembersOf,
	type RuntimeModule,
	type UsageProgram,
	type UsedMember
} from "./usage.ts"
import {
	createdBy,
	exportedRootsOf,
	filterSites,
	findSites,
	heldStandInOf,
	holdsValidate,
	isCoveredBy,
	isFoldable,
	isFolded,
	holdsHole,
	isHeld,
	isWithin,
	keyedMethodOf,
	methodMembers,
	rangeOf,
	rangesOf,
	refuse,
	refuseDynamic,
	rejectionOf,
	rootsIn,
	siteNameOf,
	standInKindOf,
	textOfInput,
	thunksIn,
	type Helper,
	type Hole,
	type Input,
	type Reference,
	type Site,
	type SiteCandidate,
	type SiteRead
} from "./sites.ts"
import {
	cacheHint,
	configurationConflictMessage,
	configurationConflictReason,
	configuredHintOf,
	isUnstaticHelperReason,
	configuredThreadMessage,
	copiesHint,
	composedRefusalHint,
	derivedHint,
	frozenHint,
	hintsByRule,
	writeGenericHint,
	writeHelperCallHint,
	writeOpaqueHelperHint,
	writeOpaqueParameterHint,
	islandHint,
	islandValueMessage,
	localeHint,
	markerHint,
	nodePackageHint,
	runtimeImportHint,
	writeUnexportedRuntimeMessage,
	dynamicImportHint,
	unresolvedHint,
	versionHint,
	writeVersionHint,
	writeComposedRuntimeHint,
	writeConfiguredOptionHint,
	writeConflictHint,
	writeMessageInHint,
	writeNoConfigHint,
	writeStaticHint,
	writeErrorsMismatchMessage,
	writeKeyedHint,
	writeMutatesInputMismatchMessage,
	writeSchemaExportHint,
	writeStandaloneDependencyMessage,
	writeTurbopackDependencyMessage,
	writeUnreadableConfigMessage,
	writeUnsureHint,
	writeVariantOption,
	withAllowUnsafe,
	codecsImportHint,
	graphImportHint,
	unwrittenHint
} from "./messages.ts"
import {
	commaAfter,
	firstStatementOf,
	formatImportName,
	importsEndOf,
	inlineModules,
	isErased,
	keepImportedModules,
	noValidators,
	pruneArktypeImports,
	pruneArktypeReexports,
	writeConfigFixer,
	writeImportsAhead,
	writeUnitTable,
	writeValidators
} from "./output.ts"
import { programSizesOf, validatorsToArktypeOf } from "./runtimeSize.ts"
import {
	combinesChecks,
	shapesPayIn,
	unitsExposingAllowsPays
} from "./smaller.ts"
import {
	declarationsOf,
	isKeyConflict,
	islandStrategyHint,
	keyConflictHint,
	nearestTo,
	SchemaStrategies,
	strategyMarker,
	strategyOfSpecifier,
	strategyMarkerHint,
	strayStrategyMarkerMessage,
	unnamedDeclarationHint,
	writeIslandStrategyMessage,
	writeKeyConflictMessage,
	writeStrategyLabel,
	writeUnknownStrategyMessage,
	writeUnnamedDeclarationMessage,
	type KeyConflict,
	type NamedDeclaration,
	type ResolvedStrategy,
	type Strategy
} from "./strategies.ts"
export * from "./messages.ts"
export * from "./presets.ts"
export * from "./settings.ts"
export * from "./strategies.ts"

const holdsDefaultsOrAlias = (node: BaseNode): boolean =>
	holdsDefaults(node) || node.is("alias")

export type PrecompileMode = "standalone" | "cache"

export interface PrecompileOptions extends InterpreterOptions {
	cwd?: string | undefined
	/** settings for a goal, which any other setting overrides */
	preset?: Preset | undefined
	/** the module calling configure(), or false if none does */
	config?: string | false | undefined
	/** inline virtual modules, for hosts without them */
	inline?: boolean | undefined
	/** what a factory checks at creation */
	creationChecks?: Checks | undefined
	/** members a validator has besides validating */
	members?: ValidatorMembers | undefined
	/** "first" stops at the first issue, "none" says only "is invalid" */
	errors?: ErrorDetail | undefined
	freeze?: boolean | undefined
	/** false creates validators as their modules load */
	lazy?: boolean | undefined
	mutatesInput?: MutatesInput | undefined
	/** "size" writes validators smaller and slower */
	optimize?: Optimization | undefined
	/** "size" writes errors smaller and slower to read, defaulting to optimize */
	optimizeErrors?: Optimization | undefined
	/** how a validator can be written, by name, beside "fastest" and "smallest" */
	strategies?: Record<string, Strategy> | undefined
	/**
	 * the strategy each module is written with, by its path or a glob from
	 * cwd, or one of its declarations, as "src/money.ts#Money"; what no key
	 * matches is written as optimize says
	 */
	schemas?: Record<string, string> | undefined
	/** trusts data to hold only own, enumerable keys, as JSON.parse's output does */
	jsonInput?: boolean | undefined
	/** the chars a site's baked introspection may total, 1 MB by default */
	bakedLimit?: number | undefined
	/** also create each site with arktype and throw where they diverge */
	shadow?: boolean | undefined
	/** false keeps what no read in a production bundle needs */
	prune?: boolean | undefined
	/** warn rather than fail where the output may throw at runtime */
	allowUnsafe?: boolean | undefined
	/** false silences dropped-narrow warnings when a structural operation drops a root .narrow() */
	droppedNarrow?: boolean | undefined
	/** packages that don't opt in, precompiled ("aot") or run on arktype */
	dependencies?: DependencyModes | undefined
	/**
	 * @internal whether validators are created at their first call: "large" for
	 * a module writing enough, as Turbopack's production build sets, true for a
	 * test, whatever it writes and in place of one function
	 */
	defers?: boolean | "large" | undefined
	/**
	 * @internal true where the bundle is an ES module, strict throughout, as
	 * esbuild's sets from its format: a writing traversal then needs no
	 * "use strict" of its own
	 */
	esm?: boolean | undefined
}

type ProgramReads = Pick<
	ProgramUsage,
	| "members"
	| "called"
	| "readsAllows"
	| "exposesCheck"
	| "piped"
	| "combines"
	| "shapes"
	| "stopsAtFirst"
	| "baked"
	| "flattens"
	| "cells"
	| "interned"
> & {
	// what a module another plugin rewrote bakes, given its runtime
	bakedAs?: (runtime: RuntimeModule) => ReadonlyMap<string, BakedMembers>
	// a module another plugin rewrote, as the scan read it
	scanned?: RuntimeModule | undefined
}

interface ProgramUsage {
	members: ValidatorMembers
	// whether its units are declared in one function
	flattens?: boolean | undefined
	// the introspection members each site's validator bakes, as its readers
	// read it, by the site's key
	baked?: ReadonlyMap<string, BakedMembers> | undefined
	// what each site of a module another plugin rewrote bakes, by its key there
	rewrittenBaked: Map<string, BakedMembers>
	// the program as scanned and each module as planned, which a module
	// another plugin rewrote is read in place of
	program: ScannedProgram
	planned: ReadonlyMap<string, RuntimeModule>
	// false where no read may leave a failure's errors unread
	called: boolean
	// false where no read takes a validator's .allows
	readsAllows: boolean
	// true where validators expose their raw check on ._ for cross-schema calls
	exposesCheck?: boolean
	// false where no call passes a second argument, a traversal to pipe into
	piped: boolean
	sources: Record<string, string>
	// each module as the bundle is written, linked across it
	written: Record<string, PrecompiledModule>
	// its units declared in one function, where a one-chunk build pays for it
	flat?: FlatBundle | undefined
	// each module it wrote from other code than the scan read, as another
	// plugin rewrote it, by the source it wrote it from
	unscanned: Map<string, [source: string, written: PrecompiledModule]>
	// whether a size build writes the program's nodes as checkers, as is
	// smaller for the program as a whole
	combines?: boolean
	// whether its checkers write common intersections as shapes
	shapes?: boolean
	// true where every validator in the bundle stops at its first issue via issueFeatures.stopsAtFirst
	stopsAtFirst?: boolean
	// holes the program creates once, which a variable can hold for any Type
	cells?: HoleCells | undefined
	// the roots sites in modules apart create, by what names each
	interned?: ReadonlyMap<unknown, string> | undefined
	// whether any of its validators is written for size
	sizes: boolean
	// what its issues hold, where the reads it saw need less than any may
	issues?: IssueFeatures | undefined
}

// a module's exports written one way, as one artifact
interface StrategyWrite {
	optimize: Optimization
	// "" for the build's own, else what names its shared modules apart
	strategy: string
	names: string[]
}

interface WrittenValidators {
	validators: StandaloneModules
	names: ReadonlySet<string>
	strategy: string
}

interface ProgramPlan {
	sources: Record<string, string>
	// what each module would read, before any writes a validator
	planned: Map<string, RuntimeModule>
	precompiled: string[]
}

interface WrittenProgram {
	written: Record<string, PrecompiledModule>
	runtimes: Map<string, RuntimeModule>
}

// a program's modules, read whole before any is precompiled
export interface ReadProgram {
	modules: Record<string, { source: string; mappings?: string | undefined }>
	// what each module's specifiers resolve to, where the host resolved them
	targets?: Record<string, Record<string, string>> | undefined
	// modules code the build doesn't read may import, like a framework's own
	exposed?: readonly string[] | undefined
	// each module import() loads, as the host resolved it
	dynamicImports?: readonly string[] | undefined
}

export interface ModuleAnalysis {
	sites: Site[]
	diagnostics: Diagnostic[]
	dependencies: string[]
}

export interface PrecompiledModule extends ModuleAnalysis {
	code: string
	// undefined when the module is unchanged
	map: SourceMap | undefined
	// virtual module sources by specifier
	modules: Record<string, string>
	// what its validators' issues may hold, where it writes any
	issues?: IssueFeatures | undefined
	// each local it reads a validator by whose strategy a key or marker chose,
	// which a build weighing what its own options write leaves out
	chosen?: string[] | undefined
	// the helpers it exports whose calls the build folds, which only a precompiled module can call
	foldedHelpers: string[]
}

// a package arktype runs on, which must load once
export type ArkPackage = "arktype"

interface PackageCopy {
	version: string
	// the file it was first resolved from
	importer: string
}

interface CopiesReport {
	message: string
	reasons: string[]
	hint: string
}

// run other than once as its module runs: in a function, a class or a loop
const isRepeated = (fn: Node): boolean => {
	for (let node = fn.parent; node; node = node.parent) {
		if (isFunctionNode(node) || node.type === "ClassBody" || isLoop(node))
			return true
	}
	return false
}

// a module loaded under two queries, or with one and without, as esbuild holds
// a run of each where the scan reads one module, and one a bundle read as
// built holds as two
const modulesRunApart = ({
	entries,
	targets,
	builtApart
}: ScannedProgram): Set<string> => {
	const queries = new Map(entries.map(id => [id, ""]))
	const apart = new Set<string>(builtApart)
	for (const importing of Object.values(targets)) {
		for (const specifier in importing) {
			const id = importing[specifier]
			const query = /(?!^)[#?].*$/.exec(specifier)?.[0] ?? ""
			if ((queries.get(id) ?? query) !== query) apart.add(id)
			queries.set(id, query)
		}
	}
	return apart
}

// whether every root reaching a site reaches all of them, so any chunk a
// bundler splits the program into at its entries holds each site or none.
// import() splits where a host chooses, so it's never one chunk's
const sitesChunkTogether = (
	{ entries, exposed, targets, dynamicImports }: ScannedProgram,
	sites: readonly string[]
): boolean => {
	if (dynamicImports.length) return false
	const isSite = new Set(sites)
	for (const root of new Set([...entries, ...exposed])) {
		const seen = new Set([root])
		const layer = [root]
		let reached = 0
		while (layer.length) {
			const id = layer.pop()!
			if (isSite.has(id)) reached++
			for (const specifier in targets[id]) {
				const target = targets[id][specifier]
				if (seen.has(target)) continue
				seen.add(target)
				layer.push(target)
			}
		}
		if (reached && reached !== isSite.size) return false
	}
	return true
}

const runsAsItsModuleLoads = (read: Node): boolean => {
	for (let node = read.parent; node; node = node.parent)
		if (isFunctionNode(node) || node.type === "ClassBody") return false
	return true
}

// e.g. `Object.defineProperty(f, "name", { value: "g" })`, the same each run
const isLiteralRename = (read: Node, module: SourceModule): boolean => {
	const call = read.parent
	if (call?.type !== "CallExpression" || call.arguments[0] !== read)
		return false
	const { callee } = call
	const [, key, descriptor] = call.arguments
	return (
		callee.type === "MemberExpression" &&
		callee.object.type === "Identifier" &&
		callee.object.name === "Object" &&
		!module.scopes.byId.get(callee.object)?.binding &&
		memberNameOf(callee) === "defineProperty" &&
		key?.type === "Literal" &&
		key.value === "name" &&
		descriptor?.type === "ObjectExpression" &&
		descriptor.properties.every(
			property =>
				property.type === "Property" &&
				!property.computed &&
				property.value.type === "Literal"
		)
	)
}

// the ids compareInput compares of what a factory reads
const collectComparedIds = (
	value: unknown,
	isWritable: boolean | undefined,
	byHole: ReadonlyMap<unknown, HoleCell>,
	ids: Set<string>
): void => {
	if (
		hasArkKind(value, "root") ||
		hasArkKind(value, "module") ||
		hasArkKind(value, "scope") ||
		hasArkKind(value, "generic")
	) {
		const [id, holes] = keyOf(value)
		if (isWritable || holes.some(hole => !byHole.has(hole))) ids.add(id)
	} else if (isPlainContainer(value)) {
		for (const k of Reflect.ownKeys(value))
			collectComparedIds(Reflect.get(value, k), isWritable, byHole, ids)
	}
}

// what a default's value is, a cycle's hash naming only its aliases and its
// key only the shape of what it holds; undefined if a hole has no cell to name
const contentOfDefaulted = (
	value: BaseRoot,
	byHole: ReadonlyMap<unknown, HoleCell>
): string | undefined => {
	if (!value.hasAlias) return value.hash
	const [id, holes] = keyOf(value)
	const names = holes.map(hole => byHole.get(hole)?.name)
	return names.includes(undefined) ? undefined : `${id} ${names.join()}`
}

// from this many characters written for a module, what its import spends on code
// it may never call outweighs reading it through a variable. A module's own text
// decides, so no output depends on build order
const deferredFrom = 90_000

const defersCreation = ({ code, modules }: StandaloneModules): boolean => {
	let chars = code.length
	for (const specifier in modules) chars += modules[specifier].length
	return chars >= deferredFrom
}

// a cell's name, which is its function's, as the build named that for its content
const cellNameOf = (hole: unknown): string => {
	const placeholder = functionNameOf(hole as Fn)
	return `hole${placeholder.slice(placeholder.indexOf(holeNameMarker) + holeNameMarker.length)}`
}

// what a cell holding its function's text is declared with
type CellText = Pick<HoleCell, "imports" | "rejects"> & { text: string }

// a cell some site sets
const isSetCell = (hole: unknown, cells: HoleCells | undefined): boolean => {
	const cell = cells?.byHole.get(hole)
	return !!cell && cell.text === undefined
}

const unsupportedModule = (file: string, message: string): Diagnostic => ({
	severity: "error",
	rule: "unsupported",
	file,
	start: 0,
	end: 0,
	line: 1,
	column: 1,
	message,
	reasons: [],
	hint: undefined
})

const holdsCell = (value: unknown, cells: HoleCells | undefined): boolean =>
	isFoldable(value) && keyOf(value)[1].some(hole => isSetCell(hole, cells))

// where a site's factory finds a hole: passed, or held by a Type it reads
const setsOrHolds = (param: FactoryParam, hole: unknown): boolean =>
	param.kind === "input" ?
		param.reads.some(
			([, value]) => isFoldable(value) && keyOf(value)[1].includes(hole)
		)
	:	param.kind === "function" && param.value === hole

export const precompileModule = (
	source: string,
	id: string,
	host: PrecompileHost,
	opts?: PrecompileOptions
): PrecompiledModule => new Precompiler(host, opts).precompile(source, id)

export class Precompiler {
	graph: ModuleGraph
	interpreter: Interpreter
	config: string | undefined
	inline: boolean
	private defers: boolean | "large" | undefined
	checkHelpers: boolean
	private mode: PrecompileMode
	// false where `config` is, so configure() fails
	private configures: boolean
	private shadow: boolean
	private allowUnsafe: boolean
	private droppedNarrow: boolean
	// e.g. `{"members":{"meta":false}}`, so shadow mode skips the meta
	private shadowContract: string | undefined
	private members: ValidatorMembers
	// e.g. traverse, from and toString where members.methods is false
	private lackedMembers: ReadonlySet<string>
	// those and the introspection members it doesn't bake, which a read off
	// what may be a Type can't fold
	private unsureLackedMembers: ReadonlySet<string>
	private errors: ErrorDetail | undefined
	private variant: RuntimeVariant | undefined
	private mutatesInput: MutatesInput | undefined
	private standalone: StandaloneOptions
	// whether nothing chose what its validators are compiled for, so a program
	// they leave larger than arktype would is one to say so of
	private optimizeUnset: boolean
	// what its options choose for each definition, beside what a marker does
	private strategies: SchemaStrategies
	private declarationsByModule = new WeakMap<SourceModule, NamedDeclaration[]>()
	private configuration: Configuration | undefined
	private loadedBeforeConfigure: string[] | undefined
	private configureCallsByModule = new WeakMap<SourceModule, CallExpression[]>()
	private readsByModule = new WeakMap<SourceModule, SiteRead[]>()
	private readCandidatesByModule = new WeakMap<SourceModule, SiteCandidate[]>()
	private candidatesByModule = new WeakMap<SourceModule, SiteCandidate[]>()
	private calledParamsByFn = new WeakMap<
		FunctionNode,
		CalledParam | undefined
	>()
	private inertByModule = new WeakMap<SourceModule, boolean>()
	private namesArkById: Record<string, boolean> = Object.create(null)
	private importsPatternsById: Record<string, boolean> = Object.create(null)
	private valueSpecifiersById: Record<
		string,
		[source: string, specifiers: ReadonlySet<string> | undefined]
	> = Object.create(null)
	// each module's import cycle (SCC), numbered as found
	private componentsById: Record<string, number> = Object.create(null)
	// whether a module's text imports reach it again, as its source had it
	private onCycleById: Record<string, [source: string, isOnCycle: boolean]> =
		Object.create(null)
	private exportsArkByModule = new WeakMap<SourceModule, boolean>()
	private arkBindingsById: Record<
		string,
		[source: string, bound: Record<string, ArkImportBinding[]> | undefined]
	> = Object.create(null)
	private analysesByModule = new WeakMap<SourceModule, ModuleAnalysis>()
	// the sites of each module being analyzed
	private sitesByAnalyzing = new WeakMap<SourceModule, Site[]>()
	// whether a site of the program read whole reads a Type off a holder
	private readsOffHolders: boolean | undefined
	private sameEachRun: SameEachRun | undefined
	// the modules a program's build writes, which import its units
	private siteModules: ReadonlySet<string> = new Set()
	// whether loading each module read for a cell's text runs nothing
	private declaresOnlyById = new Map<string, boolean>()
	private runsApart: ReadonlySet<string> = new Set()
	// whether the program's bundler runs each module it holds once for a runtime
	private runsOnce = false
	// each shared unit's modules, written once for every module reading it
	private sharedWrites: SharedWrites = new Map()
	// the validators a site's factory last read, which inlining reads again
	private inlined: SourceModule | undefined
	// why the analyses' configuration can't be applied
	private analyzedProblem: string | undefined
	private bindingsByInput = new WeakMap<Input, Binding>()
	// each module's refused sites by value, e.g. a Scope configured by a parameter
	private refusalsByModule = new WeakMap<SourceModule, Map<unknown, Node>>()
	// each module's reads off what may be a Scope or Generic, refused without a site
	private scopeReadsByModule = new WeakMap<SourceModule, ScopeRead[]>()
	// modules being analyzed, which a refused site reaching their functions doesn't reenter
	private analyzing = new Set<SourceModule>()
	// each warning that a site accepts a Standard Schema, by span, which
	// writing it may still refuse
	private schemaWarningSpans = new WeakMap<Diagnostic, Span>()
	private packagesByEntry: Record<string, [root: string, version: string]> =
		Object.create(null)
	private copiesByPackage: Record<ArkPackage, Record<string, PackageCopy>> = {
		arktype: {}
	}
	private reportedDependencies = new Set<string>()
	private intrinsicUnits: Record<string, string> | undefined
	private runtimesById: Record<string, RuntimeModule> = Object.create(null)
	// dependencies' modules, read to follow a validator passed to them
	private readModules = new Map<string, SourceModule | null>()
	private usagesByProgram = new Map<string, ProgramUsage>()

	constructor(host: PrecompileHost, opts: PrecompileOptions = {}) {
		opts = resolvePrecompileOptions(opts)
		this.graph = new ModuleGraph(host, opts.cwd, opts.dependencies)
		this.interpreter = new Interpreter(
			this.graph,
			opts,
			module => this.readsOf(module),
			// arktype throws reading .encode in a program built on it
			module => this.mode !== "standalone" || this.importsCodecs(module),
			module => this.mode !== "standalone" || this.importsGraph(module),
			module =>
				this.importsPatterns(module.id) ||
				(this.config !== undefined && this.importsPatterns(this.config))
		)
		this.mode = opts.runtime === "arktype" ? "cache" : "standalone"
		this.config = opts.config || undefined
		this.configures = opts.config !== false
		this.inline = !!opts.inline
		this.defers = opts.defers
		const checks = opts.creationChecks ?? "types"
		this.checkHelpers = this.mode === "standalone" && checks === "helpers"
		this.shadow = this.mode === "standalone" && !!opts.shadow
		this.allowUnsafe = !!opts.allowUnsafe
		this.droppedNarrow = opts.droppedNarrow !== false
		this.members = opts.members ?? {}
		this.errors = opts.errors
		this.variant = runtimeVariantOf(opts)
		this.mutatesInput = opts.mutatesInput
		this.standalone = {
			members: this.members,
			errors: this.errors,
			freeze: opts.freeze !== false,
			lazy: opts.lazy !== false,
			checks,
			mutatesInput: this.mutatesInput,
			optimize: opts.optimize ?? "speed",
			defersIssues: true,
			jsonInput: opts.jsonInput,
			bakedLimit: opts.bakedLimit,
			esm: opts.esm
		}
		this.optimizeUnset = opts.optimize === undefined
		this.strategies = new SchemaStrategies(
			opts,
			this.standalone.optimize!,
			opts.cwd
		)
		this.lackedMembers = new Set(
			defaultMembers.flatMap(member =>
				this.members[member] !== false ? []
				: member === "methods" ? methodMembers
				: [member]
			)
		)
		this.unsureLackedMembers = new Set([
			...this.lackedMembers,
			...introspectionMembers.filter(member => this.members[member] === false)
		])
		const contract: ShadowContract = {}
		if (this.members.meta === false) contract.members = { meta: false }
		if (this.mutatesInput) contract.mutatesInput = this.mutatesInput
		if (this.errors && this.errors !== "all") contract.errors = this.errors
		this.shadowContract =
			Object.keys(contract).length ? JSON.stringify(contract) : undefined
	}

	// whether validators hold the ids a factory compares a Type read off a
	// holder by under creationChecks "none": unless the build read the whole
	// program and no site of it reads one
	private get holdsIds(): boolean {
		const view = this.graph.view
		if (this.standalone.checks !== "none" || !view) return true
		return (this.readsOffHolders ??= view.ids.some(id => {
			if (!this.isTransformed(id)) return false
			const module = this.graph.moduleOf(id)
			return (
				module instanceof SourceModule &&
				this.importsArk(module.source, id) &&
				this.analysisOf(module).sites.some(site =>
					site.inputs.some(input => this.isOffHolder(input))
				)
			)
		}))
	}

	// e.g. `import settings from "./settings.json"`, which holds no Type
	private isJsonImport(input: Input): boolean {
		if (input.kind !== "import") return false
		const module = this.graph.moduleOf(input.file!)
		return !(module instanceof SourceModule) && module.kind === "json"
	}

	private rootOf(input: Input): Binding | Node | undefined {
		if (input.kind === "local") return this.bindingsByInput.get(input)
		const imported = this.graph.moduleOf(input.file!)
		if (!(imported instanceof SourceModule)) return
		const target = this.graph.exportOf(imported, input.name)
		return (
			target.kind === "binding" ? target.binding
			: target.kind === "expression" ? target.node
			: undefined
		)
	}

	// whether a site's path reads a member of a Type, as `User.in`, rather than
	// a Type off what holds it, as `Fields.user`
	private readsMemberThrough(input: Input): boolean {
		if (!input.path.length || this.isJsonImport(input)) return false
		const root = this.rootOf(input)
		const evaluated = root && this.interpreter.evaluatedOf(root)
		if (!evaluated) return true
		let value = evaluated.value
		for (const k of input.path) {
			if (hasArkKind(value, "root")) return true
			value = hasDomain(value, "object") ? Reflect.get(value, k) : undefined
		}
		return false
	}

	// a Type a site reads off what the program can change, as `H.a`, or one a
	// binding or export holds that was read off it, as `C` given
	// `const C = H.a`. Under creationChecks "none" its factory still checks
	// it's the Type the build read, so a write the build missed fails loudly.
	private isOffHolder(input: Input): boolean {
		if (this.isJsonImport(input)) return false
		const root = this.rootOf(input)
		const evaluated = root && this.interpreter.evaluatedOf(root)
		if (!evaluated) return true
		if (input.path.length) return changeableDepthOf(evaluated.value) > 0
		const isCreated =
			"type" in root! ?
				this.interpreter.sitesByNode.get(unwrapExpression(root))?.value ===
				input.value
			:	this.isCreatedBy(root, input.value)
		return !isCreated && evaluated.trace.holders.length > 0
	}

	// whether no runtime or other build's validator can add issues to this bundle
	private canPruneIssues(program: ScannedProgram): boolean {
		for (const id in program.arkImports) {
			if (
				readsNodes(id) ||
				runsOnArktype(id, this.graph.dependencies) ||
				program.arkImports[id].some(
					specifier =>
						!runtimeSpecifiers.includes(specifier) &&
						!specifier.startsWith("arktype/util") &&
						!specifier.startsWith("@ark/util")
				)
			)
				return false
		}
		return true
	}

	// what a bundle's issues may hold, where no runtime or other build's validator can add any
	private issuesOf(
		program: ScannedProgram,
		written: Record<string, PrecompiledModule>,
		used: Set<UsedMember> | string,
		stopsAtFirst = false
	): IssueFeatures | undefined {
		if (!this.canPruneIssues(program)) return
		const issues: IssueFeatures = { ...noIssueFeatures }
		for (const id in written) {
			const held = written[id].issues
			if (!held) continue
			for (const k in issues) {
				const feature = k as keyof IssueFeatures
				issues[feature] ||= held[feature]
			}
			const codes = [written[id].code, ...Object.values(written[id].modules)]
			issues.traversesUnions ||= codes.some(code => code.includes("Traversal"))
			issues.joinsKept ||= codes.some(code => code.includes("transformKept"))
			// its message is a failed default's summary
			issues.readsErrors ||= codes.some(code => code.includes("checkDefault"))
		}
		issues.stopsAtFirst = stopsAtFirst
		// a member set true is one code the build can't see may read. An assert
		// set true doesn't hold the class of what it throws: code the build
		// can't see has no name for a class the bundle doesn't export, and one
		// it exports or names is seen, as "thrown"
		return issuesReading(
			issues,
			member =>
				typeof used === "string" ||
				used.has(member) ||
				this.members[member as ValidatorMember] === true
		)
	}

	// the whole program, as a production bundle's scan or --emit reads it, so
	// a site reading a value another of its modules may write is refused; or
	// none, as a build reading a module at a time, which a kept precompiler
	// reads once the build that read one ends
	readProgram(program: ReadProgram | undefined): void {
		if (program) this.graph.readView(this.viewOf(program))
		else if (this.graph.view) this.graph.readView(undefined)
		else return
		// what another module may write was read without the program
		this.analysesByModule = new WeakMap()
		this.readsOffHolders = undefined
	}

	private viewOf(program: ReadProgram): ProgramView {
		const resolve = (specifier: string, importer: string) =>
			program.targets?.[importer]?.[specifier] ??
			this.graph.host.resolve(specifier, importer)
		for (const id in program.modules) {
			const { source, mappings } = program.modules[id]
			this.add(id, source, mappings)
		}
		return { ids: Object.keys(program.modules), resolve }
	}

	// what a bundle's validators are read for, so its next transforms leave out what no read needs
	scan(program: ScannedProgram): ScannedUsage {
		return this.withActive(() => {
			this.readProgram(program)
			this.usagesByProgram.delete(program.key)
			const unwritten: ScannedUsage = {
				dropped: [],
				linked: false,
				replaced: [],
				written: false,
				holders: [],
				verifies: false
			}
			if (this.mode !== "standalone") return unwritten
			const plan = this.planProgram(program)
			if (typeof plan === "string") return { ...unwritten, unpruned: plan }
			const used = this.usedIn(program, plan.planned)
			return this.scanAs(
				program,
				plan,
				unwritten,
				used,
				typeof used === "string" ? this.keptMembersMessageOf(used) : undefined
			)
		})
	}

	// where a Scope is created, naming it to each module reaching it, if it runs once
	private scopeNameOf(
		scope: BaseScope,
		module: SourceModule
	): string | undefined {
		const [state, ...others] = this.sitesDefining(scope, module)
		return !state || others.length || isRepeated(state.node) ?
				undefined
			:	`${this.graph.pathOf(state.module.id)}:${state.node.start}`
	}

	// the roots sites in modules apart create, which arktype returns as one value,
	// each named by the first site and baking what any of them read
	private internedIn(
		{ planned, precompiled }: ProgramPlan,
		baked: ReadonlyMap<string, BakedMembers>,
		comparesTypes: boolean
	): [
		interned: ReadonlyMap<unknown, string>,
		baked: ReadonlyMap<string, BakedMembers>
	] {
		const sitesByRoot = new Map<
			unknown,
			[path: string, site: Site, id: string][]
		>()
		for (const id of precompiled) {
			const path = this.graph.pathOf(id)
			for (const span of planned.get(id)!.folded) {
				for (const root of rootsIn((span as Site).value)) {
					const sites = sitesByRoot.get(root)
					if (sites) sites.push([path, span as Site, id])
					else sitesByRoot.set(root, [[path, span as Site, id]])
				}
			}
		}
		const interned = new Map<unknown, string>()
		const merged = new Map(baked)
		for (const [root, sites] of sitesByRoot) {
			if (
				!this.runsApart.has(sites[0][2]) &&
				sites.every(([, , id]) => id === sites[0][2])
			)
				continue
			// a hole could be a callback that creating it twice would run twice
			if (!comparesTypes && !keyOf(root as BaseRoot)[1].length) continue
			const [path, { start }] = sites.reduce((first, site) =>
				(
					site[0] < first[0] ||
					(site[0] === first[0] && site[1].start < first[1].start)
				) ?
					site
				:	first
			)
			interned.set(root, `${keyOf(root as BaseRoot)[0]} ${path}:${start}`)
			const keys = sites.map(([, site, id]) => siteKeyOf(id, site))
			const read = keys.flatMap(key => merged.get(key) ?? [])
			if (!read.length) continue
			const members: BakedMembers = {
				members: [...new Set(read.flatMap(({ members }) => members))],
				lost: read.some(({ lost }) => lost)
			}
			for (const key of keys) merged.set(key, members)
		}
		return [interned, merged]
	}

	private scanAs(
		program: ScannedProgram,
		plan: ProgramPlan,
		unwritten: ScannedUsage,
		used: Set<UsedMember> | string,
		unpruned: string | undefined
	): ScannedUsage {
		const { planned, precompiled } = plan
		const readings = this.readingsIn({
			...this.usageProgramOf(program, planned),
			whole: true
		})
		const dropped =
			typeof used === "string" ?
				[]
			:	defaultMembers.filter(
					member => this.members[member] === undefined && !used.has(member)
				)
		const isRead = (read: UsedMember) =>
			typeof used === "string" || used.has(read)
		const called = isRead("call")
		const readsAllows = isRead("allows")
		const piped = isRead("piped")
		this.runsApart = modulesRunApart(program)
		this.runsOnce = !!program.runsOnce
		const [interned, baked] = this.internedIn(
			plan,
			readings.baked,
			typeof used === "string" ||
				[...used].some(read => !readsNoIdentity.includes(read))
		)
		// a size build's units are already module constants
		const flattens =
			(!!program.isOneChunk || sitesChunkTogether(program, precompiled)) &&
			!this.inline &&
			this.standalone.optimize === "speed" &&
			this.defers !== true
		const canPrune = this.canPruneIssues(program)
		const stopsAtFirst =
			this.errors === "first" &&
			canPrune &&
			[...plan.planned.values()].every(r => !r.module.islands.length)
		// a program read whole is written too, as its issues may hold less than any
		const usage: ProgramUsage = {
			flattens,
			members: {
				...this.members,
				...Object.fromEntries(dropped.map(member => [member, false]))
			},
			baked,
			rewrittenBaked: new Map(),
			program,
			planned,
			called,
			readsAllows,
			exposesCheck: false,
			piped,
			sources: plan.sources,
			written: {},
			unscanned: new Map(),
			cells: this.cellsOf(plan),
			interned,
			sizes: this.sizesIn(plan),
			stopsAtFirst
		}
		this.usagesByProgram.set(program.key, usage)
		let wrote = this.writeSmaller(program, plan, usage)
		if (
			wrote &&
			usage.stopsAtFirst &&
			Object.values(wrote.written).some(m => m.issues === anyIssues)
		) {
			usage.stopsAtFirst = false
			wrote = this.writeSmaller(program, plan, usage)
		}
		if (!wrote) {
			this.usagesByProgram.delete(program.key)
			return unwritten
		}
		const unprunedAsWritten = this.unprunedAsWrittenOf(
			program,
			wrote.runtimes,
			usage,
			dropped
		)
		// written keeping each member, it still follows the program whole, so
		// bakes only what it reads
		if (unprunedAsWritten) {
			return this.scanAs(
				program,
				plan,
				unwritten,
				unprunedAsWritten,
				unprunedAsWritten
			)
		}
		const linked =
			this.inline || this.standalone.lazy ?
				false
			:	this.linkProgram(program, plan, usage, wrote)
		const { written, runtimes } = wrote
		// when no callback in the bundle reads context, fold withContext directly to
		// `() => validator` before unwrapping single-validator prototypes so
		// unwrapped validators use `validatorMethods` and single-arg standardValidated
		if (
			canPrune &&
			Object.values(written).every(m => !m.issues?.readsContext)
		) {
			const withContextCall =
				"context => runtime.withContextOf(validator, context)"
			const contextualProto = "runtime.contextualValidatorPrototype"
			const foldWithContext = (code: string) =>
				code
					.split(withContextCall)
					.join("() => validator")
					.split(contextualProto)
					.join("runtime.validatorPrototype")
			for (const id in written) {
				if (
					written[id].code.includes(withContextCall) ||
					written[id].code.includes(contextualProto)
				) {
					written[id] = {
						...written[id],
						code: foldWithContext(written[id].code)
					}
				}
				const { modules } = written[id]
				for (const specifier in modules) {
					if (
						modules[specifier].includes(withContextCall) ||
						modules[specifier].includes(contextualProto)
					)
						modules[specifier] = foldWithContext(modules[specifier])
				}
			}
		}
		if (canPrune) unwrapSingleValidatorPrototype(written)
		// one function declares the units of each validator it flattens, those a
		// key or marker chose with the rest, which are told apart only as written
		// before it: the rest weigh no more than either, so the lesser is theirs
		const unflattened =
			(
				flattens &&
				this.optimizeUnset &&
				Object.values(written).some(module => module.chosen)
			) ?
				{ ...written }
			:	undefined
		usage.flat =
			flattens ?
				this.flattenWritten(written, plan.sources, program, runtimes)
			:	undefined
		usage.written = written
		const issues = this.issuesOf(program, written, used, !!usage.stopsAtFirst)
		usage.issues = issues
		const timesArktype =
			this.optimizeUnset ?
				Math.min(
					validatorsToArktypeOf(written, new Set(usage.flat?.replaced)),
					unflattened && usage.flat ?
						validatorsToArktypeOf(unflattened, new Set())
					:	Infinity
				)
			:	0
		return {
			dropped,
			linked,
			replaced: usage.flat?.replaced ?? [],
			written: true,
			holders: precompiled.filter(id => {
				const runtime = planned.get(id)!
				return runtime.validators.length > 0 || runtime.holdsOther
			}),
			// what it leaves out a read it didn't see may need, as an
			// introspection member it baked only where it saw code read it
			verifies:
				dropped.length > 0 ||
				this.decided.length > 0 ||
				!usage.called ||
				!usage.readsAllows ||
				!usage.piped ||
				narrowsIssues(issues),
			unpruned,
			lost: readings.lost.length ? writeLostMessage(readings.lost) : undefined,
			timesArktype: timesArktype > 1 ? timesArktype : undefined,
			baked: readings.decisions,
			issues
		}
	}

	// as written, a validator may be read in a way the plan didn't see, as
	// where a factory checks a Type it's passed
	private unprunedAsWrittenOf(
		program: ScannedProgram,
		runtimes: ReadonlyMap<string, RuntimeModule>,
		{ called, readsAllows, piped }: ProgramUsage,
		dropped: UsedMember[]
	): string | undefined {
		if (!dropped.length && called && readsAllows && piped) return
		const used = this.usedIn(program, runtimes)
		const isRead = (read: UsedMember) =>
			typeof used === "string" || used.has(read)
		if (
			dropped.some(isRead) ||
			(!called && isRead("call")) ||
			(!readsAllows && isRead("allows")) ||
			(!piped && isRead("piped"))
		) {
			return typeof used === "string" ?
					this.keptMembersMessageOf(used)
				:	writeUnprunedMessage(
						"its precompiled code reads more of a validator than the program does"
					)
		}
	}

	// a hole a build reading the whole program can prove takes one value is
	// held by a variable, so what reads it needn't be passed it: its site sets
	// the variable, and every Type above it shares its code like one without
	// holes. A function its module creates once, read only where that's known,
	// is one value each time the module runs; another run writes the same text
	private cellsOf({
		planned,
		precompiled
	}: ProgramPlan): HoleCells | undefined {
		if (this.standalone.checks !== "none" || this.shadow || this.inline) return
		this.sameEachRun = new SameEachRun(this.graph, this.interpreter)
		const isCell = new Map<unknown, boolean>()
		const factories = precompiled.flatMap(id => [...planned.get(id)!.factories])
		const namesKept = new Map<Binding, boolean>()
		const keepsName = (read: Binding, module: SourceModule) => {
			const target =
				read.kind === "import" ? this.graph.importOf(read, module) : undefined
			const [binding, origin] =
				target?.kind === "binding" ? [target.binding, target.module]
				: target ? []
				: [read, module]
			if (!binding) return false
			let kept = namesKept.get(binding)
			if (kept === undefined) {
				namesKept.set(
					binding,
					(kept = this.keepsName(binding, origin!, planned))
				)
			}
			return kept
		}
		for (const id of precompiled) {
			const { module, factories } = planned.get(id)!
			for (const [site] of factories) {
				for (const { value, isOneValue, binding } of site.references) {
					if (
						!site.holes.concat(site.called).some(hole => hole.value === value)
					)
						continue
					isCell.set(
						value,
						isCell.get(value) !== false &&
							isOneValue &&
							this.isCreatedOnce(value) &&
							(!binding || keepsName(binding, module))
					)
				}
			}
		}
		this.siteModules = new Set(precompiled)
		this.declaresOnlyById.clear()
		const texts = new Map<unknown, CellText>()
		for (const [site] of factories) {
			for (const reference of site.references) {
				if (!isCell.get(reference.value) || texts.has(reference.value)) continue
				const text = this.closedPredicateTextOf(site, reference)
				if (text) texts.set(reference.value, text)
			}
		}
		// a validator can read one only where its site runs what sets it
		for (const [site, factory] of factories) {
			if (site.introspection) continue
			const created = createdBy(site)
			if (!created) continue
			for (const hole of keyOf(created)[1]) {
				if (
					!texts.has(hole) &&
					!factory.params.some(param => setsOrHolds(param, hole))
				)
					isCell.set(hole, false)
			}
		}
		const holes = [...isCell.keys()].filter(hole => isCell.get(hole))
		const placeholders = holes.map(hole => functionNameOf(hole as Fn))
		const byHole = new Map<unknown, HoleCell>()
		const byPlaceholder = new Map<string, HoleCell>()
		for (const [i, hole] of holes.entries()) {
			const placeholder = placeholders[i]
			// e.g. a module two queries load, each run its own
			if (
				placeholders.indexOf(placeholder) !==
				placeholders.lastIndexOf(placeholder)
			)
				continue
			const cell: HoleCell = { name: cellNameOf(hole), ...texts.get(hole) }
			byHole.set(hole, cell)
			byPlaceholder.set(placeholder, cell)
		}
		const defaults = new Map<unknown, string>()
		const defaultValues = new Map<unknown, BaseRoot>()
		const sharedDefaults = new Map<unknown, boolean>()
		const keyOfValue = (value: object | symbol | string) =>
			// what prints a hole's name reads the same wherever its site moves
			typeof value === "string" ?
				value.includes(holeNameMarker) ?
					JSON.stringify(
						value.replace(
							holeNamePattern,
							name => byPlaceholder.get(name)?.name ?? name
						)
					)
				:	undefined
			:	(byHole.get(value)?.name ?? defaults.get(value) ?? runtimeKeyOf(value))
		const comparedIds = new Set<string>()
		for (const [, { params }] of factories) {
			for (const param of params) {
				if (param.kind !== "input") continue
				for (const [, value] of param.reads)
					collectComparedIds(value, param.isWritable, byHole, comparedIds)
			}
		}
		const cells: HoleCells = {
			comparedIds,
			byHole,
			byPlaceholder,
			defaults,
			keyOf: keyOfValue,
			isDefaultShared: morph => {
				const value = defaultValues.get(morph)
				if (!value) return false
				let shared = sharedDefaults.get(morph)
				if (shared === undefined) {
					sharedDefaults.set(morph, (shared = false))
					shared = rootUnitsOf(value, 0, keyOfValue).every(unit =>
						isSharedUnit(unit, cells)
					)
					sharedDefaults.set(morph, shared)
				}
				return shared
			}
		}
		const collected = new Map<unknown, CollectedDefault>()
		for (const [site] of factories) {
			const created = createdBy(site)
			if (!created) continue
			const seen = new Set<BaseRoot>()
			const collectIn = (root: BaseRoot) => {
				if (seen.has(root)) return
				seen.add(root)
				for (const node of root.selectReferences(holdsDefaultsOrAlias)) {
					if (node.is("alias")) collectIn(node.resolution)
					else collectDefaults(node as never, collected)
				}
			}
			for (const root of rootsIn(created)) collectIn(root)
		}
		for (const [morph, [key, value, defaultValue]] of collected) {
			if (
				typeof key === "symbol" ||
				holdsObjectMeta(value) ||
				typeof defaultValue === "symbol" ||
				(hasDomain(defaultValue, "object") &&
					!(isThunk(defaultValue) && byHole.has(defaultValue)))
			)
				continue
			const content = contentOfDefaulted(value, byHole)
			if (content === undefined) continue
			defaults.set(
				morph,
				`default ${printable(key)} ${content} ${byHole.get(defaultValue)?.name ?? printablePrimitive(defaultValue)}`
			)
			defaultValues.set(morph, value)
		}
		return cells
	}

	// the text of a narrow a unit holds, which reads only what it's passed, what
	// it declares and what it imports of modules loading which runs nothing. One
	// reading only its argument is written where it's read; any other, in its
	// cell's module, by a call, so nothing names it for a variable holding it
	private closedPredicateTextOf(
		site: Site,
		reference: Site["references"][number]
	): CellText | undefined {
		const { value } = reference
		const standIn = this.standInOf(value)
		const node = standIn?.closure?.node
		const created = createdBy(site)
		if (
			!node ||
			!created ||
			reference.binding ||
			reference.start !== node.start ||
			reference.end !== node.end ||
			declaredNameOf(node) !== "" ||
			// a read of its Type before its site has run throws where a site sets it
			this.isOnCycle(standIn!.module) ||
			!rootsIn(created).some(root =>
				root.references.some(
					ref => ref.is("predicate") && ref.predicate === value
				)
			)
		)
			return
		return this.cellTextOf(cellNameOf(value), node, standIn!.module)
	}

	// a function's text as its cell's module holds it: what it reads of another
	// module is imported there from the module declaring it, under a name of
	// the cell's own, as units sharing a module share its names
	private cellTextOf(
		name: string,
		node: Node,
		module: SourceModule
	): CellText | undefined {
		const imports: Record<string, string[]> = {}
		const aliases = new Map<Binding, string | undefined>()
		const aliasOf = (binding: Binding) => {
			if (aliases.has(binding)) return aliases.get(binding)
			const target =
				binding.kind === "import" ?
					this.graph.importOf(binding, module)
				:	undefined
			let alias: string | undefined
			if (
				target?.kind === "binding" &&
				!this.runsApart.has(target.module.id) &&
				this.declaresOnly(target.module)
			) {
				alias = `${name}_${aliases.size}`
				;(imports[target.module.id] ??= []).push(
					`${formatImportName(target.name)} as ${alias}`
				)
			}
			aliases.set(binding, alias)
			return alias
		}
		// one that only tests data and rejects with a message is a call holding
		// the test and the message, the test a function's name where it's one
		const rejecting = rejectingOf(node, module)
		const tested =
			rejecting &&
			closedTextOf(node, module, aliasOf, rejecting.callee ?? rejecting.test)
		const rejects =
			tested === undefined ? undefined
			: rejecting!.callee ? `${tested}, ${rejecting!.message}`
			: `${rejecting!.data} => ${rejecting!.fails ? "!" : ""}(${tested}), ${rejecting!.message}`
		const text =
			rejects === undefined ?
				closedTextOf(node, module, aliasOf)
			:	`/* @__PURE__ */ runtime.rejecting(${rejects})`
		if (text === undefined) return
		return {
			text,
			...(Object.keys(imports).length ? { imports } : {}),
			...(rejects === undefined ? {} : { rejects })
		}
	}

	// whether loading a module, and each it imports, runs nothing but
	// declarations, so a unit importing it changes nothing by loading it first.
	// A module the build writes imports units, and one on a cycle loads in an
	// order its entry decides, so neither is
	// (`isInert` asks another question, of a module declaring Types)
	private declaresOnly(module: SourceModule): boolean {
		let declares = this.declaresOnlyById.get(module.id)
		if (declares === undefined) {
			this.declaresOnlyById.set(module.id, false)
			const imports =
				this.siteModules.has(module.id) ? undefined : inertImportsOf(module)
			declares =
				!!imports &&
				imports.every(specifier => {
					const target = this.graph.resolve(specifier, module)
					return target instanceof SourceModule && this.declaresOnly(target)
				})
			this.declaresOnlyById.set(module.id, declares)
		}
		return declares
	}

	// a module another plugin rewrote creates its holes anew, where what the scan
	// wrote reads them through their cells, so its sites must set the same ones,
	// or write the same text
	private adoptCells(
		module: SourceModule,
		sites: Site[],
		scanned: RuntimeModule,
		cells: HoleCells,
		diagnostics: Diagnostic[]
	): void {
		const functionsIn = (read: readonly Site[]) =>
			read.flatMap(site =>
				site.holes.flatMap(hole =>
					hole.kind === "function" ? [hole.value] : []
				)
			)
		const before = functionsIn([...scanned.factories.keys()])
		if (!before.some(hole => cells.byHole.has(hole))) return
		const after = functionsIn(sites)
		const nameOf = (hole: unknown) =>
			declaredNameOf(this.standInOf(hole)!.closure!.node)
		const isSameText = ({ name, text, imports }: HoleCell, hole: unknown) => {
			if (text === undefined) return true
			const { closure, module } = this.standInOf(hole)!
			const after = this.cellTextOf(name, closure!.node, module)
			return (
				after !== undefined &&
				shapeOfCode(after.text) === shapeOfCode(text) &&
				JSON.stringify(after.imports) === JSON.stringify(imports)
			)
		}
		const isSame = (i: number) =>
			!cells.byHole.has(before[i]) ||
			(after[i] !== undefined &&
				this.isCreatedOnce(after[i]) &&
				nameOf(after[i]) === nameOf(before[i]) &&
				readsOnlyData.has(after[i] as Fn) ===
					readsOnlyData.has(before[i] as Fn) &&
				returnsReports.has(after[i] as Fn) ===
					returnsReports.has(before[i] as Fn) &&
				isSameText(cells.byHole.get(before[i])!, after[i]) &&
				sites.every(site =>
					site.references.every(
						reference => reference.value !== after[i] || reference.isOneValue
					)
				))
		if (before.length !== after.length || !before.every((_, i) => isSame(i))) {
			diagnostics.push(
				unsupportedModule(
					module.id,
					writeUnscannedCellsMessage(this.graph.pathOf(module.id))
				)
			)
			return
		}
		for (const [i, hole] of before.entries()) {
			const cell = cells.byHole.get(hole)
			if (!cell) continue
			cells.byHole.set(after[i], cell)
			cells.byPlaceholder.set(functionNameOf(after[i] as Fn), cell)
		}
	}

	// A function its module's own run declares is one value while that run is
	// the only one. Where a module's text may run again, as native modules do
	// for a chunk imported under another query, two runs must not differ, which
	// sameEachRun proves of what it reads. A webpack or Rspack runtime keeps
	// each module it ran in its registry and runs none twice, and the units a
	// module reads are modules of that same registry, so there the function
	// needs no proof: a second runtime on the page, or a worker's, runs its own
	// copy of both. That leaves a module the bundle holds twice (runsApart),
	// and one required again after its run threw under
	// `output.strictModuleErrorHandling`, whose second run then sets what its
	// validators read, as it would have had the first not thrown
	private isCreatedOnce(hole: unknown): boolean {
		const standIn = this.standInOf(hole)
		const closure = standIn?.closure
		return (
			standIn?.kind === "function" &&
			!!closure &&
			!closure.env &&
			!isRepeated(closure.node) &&
			!this.runsApart.has(standIn.module.id) &&
			functionNameOf(hole as Fn).includes(holeNameMarker) &&
			(this.runsOnce || !!this.sameEachRun?.of(closure.node, standIn.module))
		)
	}

	// the function itself, or a binding nothing else writes that's declared as
	// it, read after it's set, so one value wherever it's read
	private isOneValueRead(
		read: Node,
		hole: unknown,
		module: SourceModule
	): boolean {
		const [source] = this.interpreter.sourceOf(hole) ?? []
		if (!source) return false
		if (read === source) return true
		if (read.type !== "Identifier") return false
		const binding = module.scopes.byId.get(read)?.binding
		if (!binding) return false
		const target =
			binding.kind === "import" ?
				this.graph.importOf(binding, module)
			:	{ kind: "binding" as const, binding }
		return (
			target.kind === "binding" &&
			target.binding.kind !== "var" &&
			isDeclaredAs(target.binding, source)
		)
	}

	// what prints a hole's name reads it as it fails, where a factory reads it
	// at its site, so nothing may rename it after: its reads past the first
	// site reading it, and in other modules, can only call it or be other sites
	private keepsName(
		binding: Binding,
		origin: SourceModule,
		planned: ReadonlyMap<string, RuntimeModule>
	): boolean {
		const sitesIn = (module: SourceModule) =>
			planned.get(module.id)?.folded ?? []
		const isHarmless = ({ id }: ScopeReference, module: SourceModule) => {
			const { parent } = id
			return (
				(parent?.type === "CallExpression" && parent.callee === id) ||
				parent?.type === "ExportSpecifier" ||
				sitesIn(module).some(site => contains(site, id))
			)
		}
		const firstSite = Math.min(
			...binding.references.flatMap(({ id }) =>
				sitesIn(origin)
					.filter(site => contains(site, id))
					.map(site => site.start)
			)
		)
		if (
			!binding.references.every(
				reference =>
					isHarmless(reference, origin) ||
					(reference.id.start < firstSite &&
						runsAsItsModuleLoads(reference.id) &&
						isLiteralRename(reference.id, origin))
			)
		)
			return false
		for (const { module } of planned.values()) {
			for (const statement of module.program.body) {
				if (statement.type !== "ImportDeclaration") continue
				for (const { local } of statement.specifiers) {
					const imported = module.scopes.bindingsById.get(local)
					if (!imported) continue
					const target = this.graph.importOf(imported, module)
					if (
						target.kind === "binding" ?
							target.binding === binding &&
							!imported.references.every(reference =>
								isHarmless(reference, module)
							)
						:	target.kind === "namespace" && target.module === origin
					)
						return false
				}
			}
		}
		return true
	}

	// what each module would read, before any writes a validator, or why one fails to precompile
	private planProgram(program: ScannedProgram): ProgramPlan | string {
		const plan: ProgramPlan = {
			sources: {},
			planned: new Map(),
			precompiled: []
		}
		for (const id in program.modules) {
			const { source, transformed, mappings } = program.modules[id]
			plan.sources[id] = source
			if (
				transformed &&
				this.isTransformed(id) &&
				this.importsArk(source, id)
			) {
				const runtime = this.plannedRuntimeOf(source, id, mappings)
				// a bundle building the module as read fails, reporting why
				if (!runtime) {
					return writeUnprunedMessage(
						`${this.graph.pathOf(id)} fails to precompile`
					)
				}
				plan.planned.set(id, runtime)
				plan.precompiled.push(id)
			} else plan.planned.set(id, unprecompiled(this.graph.add(id, source)))
		}
		return plan
	}

	private writeProgram(
		program: ScannedProgram,
		{ sources, planned, precompiled }: ProgramPlan
	): WrittenProgram | undefined {
		const written: Record<string, PrecompiledModule> = {}
		const runtimes = new Map(planned)
		for (const id of precompiled) {
			written[id] = this.precompile(
				sources[id],
				id,
				program.modules[id].mappings,
				program.key
			)
			runtimes.set(id, this.runtimesById[id])
			if (written[id].diagnostics.some(d => d.severity === "error")) return
		}
		return { written, runtimes }
	}

	// a write the program doesn't keep leaves the runtimes of the one it does
	private restoreRuntimes(
		{ runtimes }: WrittenProgram,
		{ precompiled }: ProgramPlan
	): void {
		for (const [id, runtime] of runtimes)
			if (precompiled.includes(id)) this.runtimesById[id] = runtime
	}

	// checkers or compiled nodes, whichever the program is smaller written
	// as. Compiled where it's shorter minified, as for a few Types, or where
	// it's smaller gzipped by more than gzipEstimateMargin, as for a few
	// dozen: compiled code repeats itself, so it compresses to about a
	// quarter of its length, where checkers' runtime compresses to about half.
	// Where its sites load apart, as chunks, each is gzipped alone, as
	// compiled code repeats itself only within one. Compiled, shop's 23 validators were 5,583 B gzipped to the checkers'
	// 6,785 (14,589 B minified to 20,311) and started in 1.9ms to 2.7ms,
	// with no runtime to compile and no transforms to probe at a first parse
	private writeSmaller(
		program: ScannedProgram,
		plan: ProgramPlan,
		usage: ProgramUsage
	): WrittenProgram | undefined {
		const decides = combinesChecks({
			...this.standalone,
			optimize: usage.sizes ? "size" : "speed"
		})
		if (decides) usage.combines = true
		const wrote = this.writeProgram(program, plan)
		if (!wrote || !decides || !mayCompiledBeSmaller(wrote.written)) return wrote
		usage.combines = false
		const compiled = this.writeProgram(program, plan)
		if (compiled) {
			const loadsApart =
				!program.isOneChunk && !sitesChunkTogether(program, plan.precompiled)
			const compiledSizes = programSizesOf(compiled.written, loadsApart)
			const checkersSizes = programSizesOf(wrote.written, loadsApart)
			if (
				compiledSizes.min < checkersSizes.min ||
				compiledSizes.gzip < checkersSizes.gzip * (1 - gzipEstimateMargin)
			)
				return compiled
		}
		usage.combines = true
		this.restoreRuntimes(wrote, plan)
		return wrote
	}

	// links the program's units across its modules, writing it again where
	// exposing allows or writing shapes repays the runtime it reads
	private linkProgram(
		program: ScannedProgram,
		plan: ProgramPlan,
		usage: ProgramUsage,
		wrote: WrittenProgram
	): boolean {
		const { sources } = plan
		// units written for size, where the bundle is one chunk, are one module
		const isOneChunk = !!program.isOneChunk && usage.sizes
		const sharesCreators = !!usage.sizes
		// each module as written, before a link writes the units a site reads
		// once into it
		let unlinked = { ...wrote.written }
		let link = this.linkWritten(wrote.written, sources, {
			exposesAllows: usage.readsAllows,
			isOneChunk,
			sharesCreators
		})
		// a unit a site creates its validator from is declared as that
		// validator where validators expose their check
		if (link.unexposed >= unitsExposingAllowsPays && usage.combines) {
			usage.exposesCheck = true
			const exposed = this.writeProgram(program, plan)
			if (exposed) {
				Object.assign(wrote, exposed)
				unlinked = { ...wrote.written }
				link = this.linkWritten(wrote.written, sources, {
					exposesAllows: usage.readsAllows,
					exposesCheck: true,
					isOneChunk,
					sharesCreators
				})
			} else {
				usage.exposesCheck = false
				this.restoreRuntimes(wrote, plan)
			}
		}
		// checkers write common intersections as shapes where enough do to
		// repay the runtime they read (only applies when non-Direct combinators exist)
		if (
			isOneChunk &&
			usage.combines &&
			hasNonDirectCombinators(wrote.written)
		) {
			usage.shapes = true
			const shaped = this.writeProgram(program, plan)
			const shapedLink =
				shaped &&
				this.linkWritten(shaped.written, sources, {
					exposesAllows: usage.readsAllows,
					exposesCheck: usage.exposesCheck,
					isOneChunk,
					sharesCreators
				})
			if (shaped && shapedLink && shapesPayIn(shaped.written)) {
				Object.assign(wrote, shaped)
				link = shapedLink
			} else {
				usage.shapes = false
				this.restoreRuntimes(wrote, plan)
			}
		}
		// each decision above weighs each call, so what they share is shared last
		if (usage.combines) {
			// from the units as written, as the links above wrote each unit a
			// site of many chunks reads once into it, where it reads none of
			// what they share. One chunk's links declared each in its module
			if (!isOneChunk) Object.assign(wrote.written, unlinked)
			const shared = this.linkWritten(wrote.written, sources, {
				exposesAllows: usage.readsAllows,
				exposesCheck: usage.exposesCheck,
				isOneChunk,
				sharesChecks: true,
				sharesCreators,
				sharesUnits: !isOneChunk
			})
			return link.changed || shared.changed
		}
		return link.changed
	}

	// why a bundle, read as built, may read what its scan left out: a module a
	// plugin ahead rewrote passes if it reads the same
	unseenIn(program: ScannedProgram): string | undefined {
		const usage = this.usagesByProgram.get(program.key)
		if (!usage) return
		if (usage.flat && this.readsReplacedIn(program, usage, usage.flat))
			return unseenFlatMessage
		const runtimes = this.builtRuntimesOf(program, usage)
		if (typeof runtimes === "string") return writeUnseenMessage(runtimes)
		const read = this.unseenReadIn(program, runtimes, usage)
		return (
			read &&
			writeUnseenMessage(
				`the bundle it built reads more than the modules it read: ${read}. Another plugin wrote or rewrote a module after it read it`,
				"List precompile.vite() right after your framework's plugin and ahead of react(), a Babel plugin or another that rewrites modules, or set prune: false to build them whole"
			)
		)
	}

	// what a bundle reads that its scan left out, as the loaders after the
	// plugin built each module from what reached the plugin, as webpack's do,
	// or as a Rollup plugin's transforms after it did: the read, and a module
	// whose loaders' work makes it
	unseenBuiltIn(
		program: ScannedProgram,
		after = "the loaders after it"
	): UnseenBuilt | undefined {
		const usage = this.usagesByProgram.get(program.key)
		if (!usage) return
		const runtimes = this.builtRuntimesOf(program, usage)
		if (typeof runtimes === "string") return { id: undefined, read: runtimes }
		const built = new Map<string, RuntimeModule>()
		// each site of a module as built, by the key of the site it is in the
		// module as the plugin wrote it, as their sites are in the same order
		const keys = new Map<string, string>()
		for (const id in program.modules) {
			const { built: code, source, transformed } = program.modules[id]
			if (code === undefined) continue
			const written = runtimes.get(id)!
			// one that reached the plugin as CommonJS, like a workspace package
			// tsc built, reads no more as built: the scan left each member in
			// what it loads with require()
			const wasCommonJs = isCommonJs(this.add(id, source))
			// it holds no import or export, so what it reads of a validator,
			// through require() or exports, is beyond what the build follows
			if (isCommonJs(this.add(id, code))) {
				if (wasCommonJs) continue
				return { id, read: "", commonJs: true }
			}
			const runtime =
				transformed && this.isTransformed(id) && this.importsArk(code, id) ?
					this.plannedRuntimeOf(code, id, undefined, true)
				:	unprecompiled(this.graph.add(id, code))
			if (!runtime) {
				return {
					id,
					read: `${this.graph.pathOf(id)}, as ${after} built it, fails to precompile`
				}
			}
			for (const kind of ["validators", "modules"] as const) {
				if (runtime[kind].length !== written[kind].length) {
					return {
						id,
						read: `${this.graph.pathOf(id)} creates ${runtime[kind].length} ${kind === "modules" ? "Modules" : kind} as ${after} built it, and ${written[kind].length} as it wrote it`
					}
				}
				for (const [i, site] of runtime[kind].entries())
					keys.set(siteKeyOf(id, site), siteKeyOf(id, written[kind][i]))
			}
			// a fold it would make of a read only the loaders after it wrote, like
			// `User.expression`, stays a read in the bundle, which it never folded
			built.set(id, { ...runtime, folded: foldsAlikeOf(runtime, written) })
		}
		const readWith = (ids: readonly string[]) =>
			this.unseenReadIn(
				program,
				new Map([...runtimes, ...ids.map(id => [id, built.get(id)!] as const)]),
				usage,
				keys
			)
		const ids = [...built.keys()]
		const read = readWith(ids)
		if (!read) return
		// the fewest modules as built, in order, that read it, the last of
		// which adds the read
		let [fewest, most] = [0, ids.length]
		while (most - fewest > 1) {
			const middle = (fewest + most) >> 1
			if (readWith(ids.slice(0, middle))) most = middle
			else fewest = middle
		}
		return {
			id: ids[most - 1],
			read: readWith(ids.slice(0, most)) ?? read,
			members: this.unseenMembersIn(
				program,
				new Map([...runtimes, ...built]),
				usage,
				keys
			)
		}
	}

	// each member the modules read that it left out, where members, set true
	// for each, has a build keep all they read: where they call no validator,
	// read no allows and pass no traversal that it left out too
	private unseenMembersIn(
		program: ScannedProgram,
		runtimes: ReadonlyMap<string, RuntimeModule>,
		usage: ProgramUsage,
		keys: ReadonlyMap<string, string>
	): string[] | undefined {
		const used = this.usedIn(program, runtimes)
		if (
			typeof used === "string" ||
			(!usage.called && used.has("call")) ||
			(!usage.readsAllows && used.has("allows")) ||
			(!usage.piped && used.has("piped"))
		)
			return
		const members: string[] = [
			...defaultMembers.filter(
				member =>
					usage.members[member] === false &&
					this.members[member] === undefined &&
					used.has(member)
			),
			...this.unbakedIn(program, runtimes, usage, keys)
		]
		// its issues then hold what a read of each of those needs
		const issues =
			usage.issues &&
			issuesReading(usage.issues, member => members.includes(member))
		return unreadIssuesOf(issues, member => used.has(member)) ? undefined : (
				members
			)
	}

	// each module of a program as the host emitted it, or why one can't be read
	private builtRuntimesOf(
		program: ScannedProgram,
		usage: ProgramUsage
	): Map<string, RuntimeModule> | string {
		const runtimes = new Map<string, RuntimeModule>()
		for (const id in program.modules) {
			const { source, transformed, mappings } = program.modules[id]
			// as the host emitted it, whether as the scan wrote it or whole
			const emitted = this.runtimesById[id]
			if (emitted?.module.source === source) {
				runtimes.set(id, emitted)
				continue
			}
			const planned = usage.planned.get(id)
			if (planned?.module.source === source) {
				runtimes.set(id, planned)
				continue
			}
			if (
				transformed &&
				this.isTransformed(id) &&
				this.importsArk(source, id)
			) {
				const runtime = this.plannedRuntimeOf(source, id, mappings)
				if (!runtime)
					return `${this.graph.pathOf(id)}, as it built it, fails to precompile`
				runtimes.set(id, runtime)
			} else runtimes.set(id, unprecompiled(this.graph.add(id, source)))
		}
		return runtimes
	}

	// what the modules read of a validator that it left out, as "a module
	// reads assert of a validator", or where it loses track of one
	private unseenReadIn(
		program: ScannedProgram,
		runtimes: ReadonlyMap<string, RuntimeModule>,
		usage: ProgramUsage,
		keys?: ReadonlyMap<string, string>
	): string | undefined {
		const used = this.usedIn(program, runtimes)
		const [unbaked] = this.unbakedIn(program, runtimes, usage, keys)
		if (unbaked) return `a module reads ${unbaked} of a validator`
		const dropped = defaultMembers.filter(
			member =>
				usage.members[member] === false && this.members[member] === undefined
		)
		// a read it can't follow may need any member, where it left one out
		if (typeof used === "string") {
			return (
					dropped.length ||
						!usage.called ||
						!usage.readsAllows ||
						!usage.piped ||
						unreadIssuesOf(usage.issues, () => true)
				) ?
					used
				:	undefined
		}
		const read = dropped.find(member => used.has(member))
		if (read) return `a module reads ${read} of a validator`
		if (!usage.called && used.has("call")) return "a module calls a validator"
		if (!usage.readsAllows && used.has("allows"))
			return "a module reads a validator's allows"
		if (!usage.piped && used.has("piped"))
			return "a module passes a validator a traversal"
		return unreadIssuesOf(usage.issues, member => used.has(member))
	}

	// each introspection member the bundle as built reads of a validator its
	// module, as written, didn't bake
	private unbakedIn(
		program: ScannedProgram,
		runtimes: ReadonlyMap<string, RuntimeModule>,
		usage: ProgramUsage,
		// each site's key as the plugin wrote it, by its key as built
		keys?: ReadonlyMap<string, string>
	): IntrospectionMember[] {
		const unbaked = new Set<IntrospectionMember>()
		const { baked } = this.readingsIn({
			...this.usageProgramOf(program, runtimes),
			whole: true
		})
		for (const [builtKey, { members }] of baked) {
			const key = keys?.get(builtKey) ?? builtKey
			const id = key.slice(0, key.indexOf("\0"))
			if (!(id in usage.sources)) continue
			const written =
				usage.sources[id] === program.modules[id]?.source ?
					usage.baked?.get(key)
				:	usage.rewrittenBaked.get(key)
			for (const member of members)
				if (!written?.members.includes(member)) unbaked.add(member)
		}
		return [...unbaked]
	}

	// whether the bundle as built keeps a read of a module the flat function
	// replaced, where a module another plugin rewrote reads what the scan didn't see
	private readsReplacedIn(
		program: ScannedProgram,
		usage: ProgramUsage,
		flat: FlatBundle
	): boolean {
		const modules = new Map<string, SourceModule>()
		const virtual = { ...flat.modules }
		for (const id in program.modules) {
			const { source } = program.modules[id]
			const [unscannedSource, unscanned] = usage.unscanned.get(id) ?? []
			const written =
				usage.sources[id] === source ? usage.written[id]
				: unscannedSource === source ? unscanned
				: undefined
			if (written) Object.assign(virtual, written.modules)
			modules.set(id, new SourceModule(id, written?.code ?? source, id))
		}
		for (const specifier in virtual) {
			modules.set(
				specifier,
				new SourceModule(`${specifier}.js`, virtual[specifier], specifier)
			)
		}
		return readsReplaced(
			modules,
			{
				entries: [...program.entries, ...program.exposed],
				resolve: (specifier, importer) => program.targets[importer]?.[specifier]
			},
			flat.replaced
		)
	}

	// a member members sets is the same whatever the program reads
	private keptMembersMessageOf(reason: string): string | undefined {
		const kept = defaultMembers.filter(
			member => this.members[member] === undefined
		)
		return kept.length ? writeKeptMembersMessage(reason, kept) : undefined
	}

	private usedIn(
		program: ScannedProgram,
		modules: ReadonlyMap<string, RuntimeModule>
	): Set<UsedMember> | string {
		const usageProgram = this.usageProgramOf(program, modules)
		const use = usedMembersOf(usageProgram)
		if (typeof use === "string") return use
		if (!use.handedOff) return use.used
		// code the plan doesn't follow is followed for each validator, keeping
		// every member where that loses track of one too
		const readerProgram = {
			...usageProgram,
			whole: true,
			errorsTests: use.errorsTests
		}
		const { seeds } = seedsOf(readerProgram)
		const readings = readingsOf(
			readerProgram,
			this.graph,
			this.readModules,
			seeds
		)
		for (const [i, reading] of readings.entries()) {
			const lost = reading.lost[0] ?? reading.unfollowed[0]
			if (lost) {
				const { runtime, node } = seeds[i]
				return `the validator at ${runtime.module.positionOf(node)} is lost where ${lost}`
			}
			if (reading.unseen.length) return reading.unseen[0]
		}
		return new Set<UsedMember>([
			...use.used,
			...readings.flatMap(reading => reading.pruned),
			...readings.flatMap(reading => reading.used),
			// passed through code usage.ts didn't follow, which may call it or compare identity
			"call",
			"identity"
		])
	}

	private externalUsesArktypeCache = new Map<string, boolean>()

	private externalMayUseArktype(entryId: string): boolean {
		const cached = this.externalUsesArktypeCache.get(entryId)
		if (cached !== undefined) return cached
		const visited = new Set<string>([entryId])
		const queue = [entryId]
		const maxChecked = 64
		for (let i = 0; i < queue.length; i++) {
			const id = queue[i]
			const prior = this.externalUsesArktypeCache.get(id)
			if (prior !== undefined) {
				if (prior) {
					this.externalUsesArktypeCache.set(entryId, true)
					return true
				}
				continue
			}
			const source = this.graph.host.readFile(id)
			if (
				source === undefined ||
				source.includes("arktype") ||
				/\b(?:eval|require)\s*\(|\bimport\s*\(/.test(source)
			) {
				this.externalUsesArktypeCache.set(entryId, true)
				return true
			}
			for (const [, spec] of source.matchAll(importSpecifier)) {
				if (spec === "arktype" || spec.startsWith("arktype/")) {
					this.externalUsesArktypeCache.set(entryId, true)
					return true
				}
				if (spec.startsWith("node:") || isBuiltin(spec)) continue
				const next = this.graph.host.resolve(spec, id)
				if (!next) {
					this.externalUsesArktypeCache.set(entryId, true)
					return true
				}
				if (!visited.has(next)) {
					if (visited.size >= maxChecked) {
						this.externalUsesArktypeCache.set(entryId, true)
						return true
					}
					visited.add(next)
					queue.push(next)
				}
			}
		}
		this.externalUsesArktypeCache.set(entryId, false)
		return false
	}

	private usageProgramOf(
		program: ScannedProgram,
		modules: ReadonlyMap<string, RuntimeModule>
	): UsageProgram {
		const usageProgram: UsageProgram = {
			entries: new Set(program.entries),
			exposed: new Set(program.exposed),
			exposesLoaded: !!program.exposesLoaded,
			modules,
			resolve: (specifier, importer) => program.targets[importer]?.[specifier],
			mayUseArktype: (specifier, importer) => {
				const target =
					program.targets[importer]?.[specifier] ??
					this.graph.host.resolve(specifier, importer)
				if (!target) return true
				return this.externalMayUseArktype(target.split("?")[0])
			},
			reached: () =>
				reachedModulesOf(usageProgram, this.graph, this.readModules)
		}
		return usageProgram
	}

	// the introspection members members leaves each site's validator, as code
	// reading it reads them, and where it lost track of that code
	private readingsIn(
		program: ReaderProgram,
		// each site's Type, which a module importing it may bake into it
		valuesByKey?: ReadonlyMap<string, unknown>
	): ProgramReadings {
		const baked = new Map<string, BakedMembers>()
		const lost: string[] = []
		const decisions: string[] = []
		const { decided } = this
		if (!decided.length) return { baked, lost, decisions }
		const { keys, seeds } = seedsOf(program, valuesByKey)
		const readings = readingsOf(program, this.graph, this.readModules, seeds)
		for (const [i, reading] of readings.entries()) {
			const members = reading.members.filter(member => decided.includes(member))
			if (members.length)
				baked.set(keys[i], { members, lost: reading.step === "lost" })
			const at = seeds[i].runtime.module.positionOf(seeds[i].node)
			const lostAt = reading.lost[0]
			if (lostAt) lost.push(`${at}, because ${lostAt}`)
			decisions.push(
				`${at} bakes ${members.length ? members.join(", ") : "nothing"} (${reading.step}${reading.unseen.length ? `; ${reading.unseen[0]}` : ""})`
			)
		}
		return { baked, lost, decisions }
	}

	// the introspection members no setting decides, which the build bakes
	// where it sees code read them
	private get decided(): IntrospectionMember[] {
		return introspectionMembers.filter(
			member =>
				this.members[member] === undefined &&
				(member !== "~standard.jsonSchema" ||
					this.members["~standard"] !== false)
		)
	}

	// what a module reads of each validator it imports, baked where it reads
	// it, as a build reading one module at a time can't see those reads from
	// the module creating it
	private importedBakesOf(
		module: SourceModule,
		program: ReaderProgram
	): ImportedBake[] {
		const { decided } = this
		if (!decided.length) return []
		const runtime = program.modules.get(module.id)!
		const seeds: ReaderSeed[] = []
		// reads of a whole module, which may read any validator it exports
		const wholes = new Map<SourceModule, Node[]>()
		const addWhole = (read: Node, target: SourceModule) => {
			const reads = wholes.get(target)
			if (reads) reads.push(read)
			else wholes.set(target, [read])
		}
		for (const statement of module.program.body) {
			if (
				statement.type !== "ImportDeclaration" ||
				statement.importKind === "type"
			)
				continue
			for (const specifier of statement.specifiers) {
				if (
					specifier.type === "ImportSpecifier" &&
					specifier.importKind === "type"
				)
					continue
				const binding = module.scopes.bindingsById.get(specifier.local)!
				const kind = this.graph.bindingKindOf(binding, module)
				if (!isArk(kind) && !mayHoldArk(kind)) continue
				const target = this.graph.importOf(binding, module)
				const value =
					target.kind === "binding" || target.kind === "expression" ?
						this.interpreter.exportValue(target).value
					:	undefined
				if (
					target.kind !== "namespace" &&
					(!isBakeable(value) || this.isExportNonExtensible(target))
				)
					continue
				for (const reference of binding.references) {
					// an export is read by the modules importing it
					const [, parent] = operatorOf(reference.id)
					if (
						reference.isWrite ||
						reference.id.type !== "Identifier" ||
						isDead(reference.id, runtime) ||
						parent?.type === "ExportSpecifier" ||
						parent?.type === "ExportDefaultDeclaration"
					)
						continue
					if (target.kind !== "namespace") {
						seeds.push({
							runtime,
							node: reference.id,
							held: validatorHeld,
							value
						})
						continue
					}
					// e.g. `ns.inner.T`, through a namespace it exports
					let read: Node = reference.id
					let namespace = target.module
					for (;;) {
						const [operand, parent] = operatorOf(read)
						const name =
							parent?.type === "MemberExpression" && parent.object === operand ?
								memberNameOf(parent)
							:	undefined
						if (typeof name !== "string") {
							addWhole(read, namespace)
							break
						}
						const exported = this.graph.exportOf(namespace, name)
						if (exported.kind === "namespace") {
							read = parent!
							namespace = exported.module
							continue
						}
						const value =
							exported.kind === "binding" || exported.kind === "expression" ?
								this.interpreter.exportValue(exported).value
							:	undefined
						if (isBakeable(value) && !this.isExportNonExtensible(exported))
							seeds.push({ runtime, node: parent!, held: validatorHeld, value })
						break
					}
				}
			}
		}
		walk(module.program, node => {
			if (isDead(node, runtime)) return false
			const source = loadedSourceOf(node)
			const target =
				source?.type === "Literal" &&
				typeof source.value === "string" &&
				this.graph.resolve(source.value, module)
			if (target instanceof SourceModule) addWhole(node, target)
			return true
		})
		const readsByRoot = new Map<BaseRoot, [BakedMembers, Node[]]>()
		const readings = readingsOf(program, this.graph, this.readModules, seeds)
		for (const [i, reading] of readings.entries()) {
			const read = reading.members.filter(member => decided.includes(member))
			if (!read.length) continue
			const root = seeds[i].value as BaseRoot
			const [prior, reads] = readsByRoot.get(root) ?? [undefined, []]
			const members = new Set([...(prior?.members ?? []), ...read])
			readsByRoot.set(root, [
				{
					members: decided.filter(member => members.has(member)),
					lost: !!prior?.lost || reading.step === "lost"
				},
				[...reads, seeds[i].node]
			])
		}
		const bakes = [...readsByRoot].map(
			([root, [members, reads]], i): ImportedBake => ({
				name: `bake${i}`,
				baked: { bakes: root, ...members },
				reads
			})
		)
		for (const [target, reads] of wholes) {
			const roots = this.validatorExportsOf(target)
			if (!Object.keys(roots).length) continue
			bakes.push({
				name: `bake${bakes.length}`,
				baked: { bakes: roots, members: decided, lost: true },
				reads
			})
		}
		return bakes
	}

	// an export's value, where its own module can't change it
	private exportedValueOf(module: SourceModule, name: string): unknown {
		const target = this.graph.exportOf(module, name)
		return target.kind === "binding" || target.kind === "expression" ?
				this.interpreter.exportValue(target).value
			:	undefined
	}

	private isNonExtensibleCall(node: Node, module: SourceModule): boolean {
		const unwrapped = unwrapChain(node)
		if (unwrapped.type !== "CallExpression") return false
		const callee = unwrapChain(unwrapped.callee)
		if (callee.type !== "MemberExpression") return false
		const obj = unwrapChain(callee.object)
		if (obj.type !== "Identifier" || module.scopes.byId.get(obj)?.binding)
			return false
		const name = memberNameOf(callee)
		return (
			obj.name === "Object" &&
			(name === "freeze" || name === "seal" || name === "preventExtensions")
		)
	}

	private isBindingNonExtensible(
		binding: Binding,
		module: SourceModule,
		seen = new Set<Binding>()
	): boolean {
		if (seen.has(binding)) return false
		seen.add(binding)
		for (const reference of binding.references) {
			const [operand, parent] = operatorOf(reference.id)
			if (
				parent?.type === "CallExpression" &&
				parent.arguments[0] === operand &&
				this.isNonExtensibleCall(parent, module)
			)
				return true
			if (
				parent?.type === "VariableDeclarator" &&
				parent.init === operand &&
				parent.id.type === "Identifier"
			) {
				const alias = module.scopes.bindingsById.get(parent.id)
				if (alias && this.isBindingNonExtensible(alias, module, seen))
					return true
			}
		}
		const init =
			binding.declaration.type === "VariableDeclarator" ?
				binding.declaration.init
			:	undefined
		return !!init && this.isNodeNonExtensible(init, module, seen)
	}

	private isNodeNonExtensible(
		node: Node,
		module: SourceModule,
		seen = new Set<Binding>()
	): boolean {
		const unwrapped = unwrapChain(node)
		if (this.isNonExtensibleCall(unwrapped, module)) return true
		if (unwrapped.type === "Identifier") {
			const binding = module.scopes.byId.get(unwrapped)?.binding
			if (binding) return this.isBindingNonExtensible(binding, module, seen)
		}
		return false
	}

	private isExportNonExtensible(target: ImportTarget): boolean {
		if (target.kind === "binding")
			return this.isBindingNonExtensible(target.binding, target.module)
		if (target.kind === "expression")
			return this.isNodeNonExtensible(target.node, target.module)
		return false
	}

	private isSiteNonExtensible(site: Span, module: SourceModule): boolean {
		const node = nodeAt(module, site)
		if (!node) return false
		const [operand, parent] = operatorOf(node)
		if (
			parent?.type === "CallExpression" &&
			parent.arguments[0] === operand &&
			this.isNonExtensibleCall(parent, module)
		)
			return true
		if (
			parent?.type === "VariableDeclarator" &&
			parent.init === operand &&
			parent.id.type === "Identifier"
		) {
			const binding = module.scopes.bindingsById.get(parent.id)
			return !!binding && this.isBindingNonExtensible(binding, module)
		}
		return false
	}

	// the Types a module exports, by name, as an import of it whole reads them
	private validatorExportsOf(
		module: SourceModule,
		seen = new Set([module])
	): BakedNamespace {
		const result: BakedNamespace = {}
		for (const specifier of module.scopes.starExports) {
			const target = this.graph.resolve(specifier, module)
			if (!(target instanceof SourceModule) || seen.has(target)) continue
			seen.add(target)
			const roots = this.validatorExportsOf(target, seen)
			delete roots.default
			Object.assign(result, roots)
		}
		for (const name in module.scopes.exportsByName) {
			const exported = this.graph.exportOf(module, name)
			// e.g. `export * as schemas from "./schemas.ts"`
			if (exported.kind === "namespace") {
				if (seen.has(exported.module)) continue
				seen.add(exported.module)
				const inner = this.validatorExportsOf(exported.module, seen)
				if (Object.keys(inner).length) result[name] = inner
				continue
			}
			const value = this.exportedValueOf(module, name)
			if (isBakeable(value) && !this.isExportNonExtensible(exported))
				result[name] = value
		}
		return result
	}

	// what a module's precompiled code would read at runtime, or undefined where it fails
	private plannedRuntimeOf(
		source: string,
		id: string,
		mappings: string | undefined,
		// planned where it refuses code too, as what a loader after the plugin
		// built of a module, which the bundle doesn't run as precompiled: a
		// site it refuses stays code that runs, and a refused read, like one
		// TypeScript's types told it was of no Type, is followed as the reads
		// of each validator reach it
		refusing = false
	): RuntimeModule | undefined {
		const module = this.add(id, source, mappings)
		this.configuration ??= this.applyConfiguration()
		const { sites, diagnostics } = this.analysisOf(module)
		const prefix = prefixOf(source, id)
		const { namesBySite, factoriesBySite, folded } = this.planSites(
			module,
			sites,
			new MagicString(source),
			prefix,
			diagnostics
		)
		if (!refusing && diagnostics.some(d => d.severity === "error")) return
		return this.runtimeOfPlan(module, { namesBySite, factoriesBySite, folded })
	}

	private runtimeOfPlan(
		module: SourceModule,
		{
			namesBySite,
			factoriesBySite,
			folded
		}: Pick<PlannedSites, "namesBySite" | "factoriesBySite" | "folded">
	): RuntimeModule {
		const kept: Span[] = []
		const read: Binding[] = []
		const inputs: Record<string, string[]> = {}
		// a factory checks a Type it's passed only with creationChecks set
		const readsPassed = this.standalone.checks !== "none"
		for (const site of namesBySite.keys()) {
			folded.push(site)
			const factory = factoriesBySite.get(site)
			if (!factory) continue
			kept.push(...factory.spans)
			if (readsPassed)
				for (const [, binding] of factory.bindings) read.push(binding)
			for (const [specifier, name] of factory.imports)
				(inputs[specifier] ??= []).push(name)
		}
		return runtimeModuleOf(module, folded, kept, read, inputs, factoriesBySite)
	}

	// each strategy's modules are linked as a build of their own, as validators
	// written otherwise share no unit: the build's own first, then those it
	// optimizes otherwise, where only a build for size shares what it calls
	private linkWritten(
		written: Record<string, PrecompiledModule>,
		sources: Record<string, string>,
		opts: LinkOptions
	): { changed: boolean; unexposed: number } {
		const strategies = new Set([""])
		for (const id in written) {
			for (const specifier in written[id].modules)
				strategies.add(strategyOfSpecifier(specifier))
		}
		let changed = false
		let unexposed = 0
		for (const strategy of strategies) {
			const linked = this.linkStrategy(
				written,
				sources,
				strategy,
				(strategy || this.standalone.optimize) === "size" ?
					opts
				:	{ exposesAllows: !!opts.exposesAllows }
			)
			changed ||= linked.changed
			unexposed += linked.unexposed
		}
		return { changed, unexposed }
	}

	private linkStrategy(
		written: Record<string, PrecompiledModule>,
		sources: Record<string, string>,
		strategy: string,
		opts: LinkOptions
	): { changed: boolean; unexposed: number } {
		const sites: Record<string, LinkedSite> = {}
		const modules: Record<string, string> = {}
		// what other strategies wrote, which this one's link leaves as it is
		const apart: Record<string, string> = {}
		for (const id in written) {
			sites[id] = { source: sources[id], code: written[id].code }
			for (const specifier in written[id].modules) {
				;(strategyOfSpecifier(specifier) === strategy ? modules : apart)[
					specifier
				] = written[id].modules[specifier]
			}
		}
		const linked = linkBundle(sites, modules, opts)
		if (!linked) return { changed: false, unexposed: 0 }
		if (strategy) nameUnder(strategy, linked)
		Object.assign(linked.modules, apart)
		let changed = false
		for (const id in written) {
			const { code, map } = linked.sites[id]
			if (code === written[id].code) continue
			changed = true
			const precompiled = written[id].map!
			written[id] = {
				...written[id],
				code,
				map: {
					...precompiled,
					mappings: mapToSource(map!, precompiled, sources[id]).mappings
				} as never
			}
		}
		const reach = reacherOf(linked.modules)
		for (const id in written) {
			const reached = reach(written[id].code)
			if (
				Object.keys(reached).some(
					specifier => reached[specifier] !== written[id].modules[specifier]
				)
			)
				changed = true
			written[id] = { ...written[id], modules: reached }
		}
		return { changed, unexposed: linked.unexposed }
	}

	// declares the units a one-chunk bundle reads in one function, if it pays
	private flattenWritten(
		written: Record<string, PrecompiledModule>,
		sources: Record<string, string>,
		program: ScannedProgram,
		runtimes: ReadonlyMap<string, RuntimeModule>
	): FlatBundle | undefined {
		const sites: Record<string, string> = {}
		const modules: Record<string, string> = {}
		// what a strategy for size wrote, whose units are module constants already
		const apart: Record<string, string> = {}
		for (const id in written) {
			sites[id] = written[id].code
			for (const specifier in written[id].modules) {
				;(strategyOfSpecifier(specifier) ? apart : modules)[specifier] =
					written[id].modules[specifier]
			}
		}
		const flat = flattenBundle(sites, modules, {
			modules: [...runtimes.values()].map(runtime => runtime.module),
			entries: [...program.entries, ...program.exposed],
			resolve: (specifier, importer) => program.targets[importer]?.[specifier]
		})
		if (!flat) return
		const reach = reacherOf({ ...apart, ...flat.modules })
		for (const id in written) {
			written[id] = flatWrittenOf(
				written[id],
				flat.sites[id],
				sources[id],
				reach
			)
		}
		return flat
	}

	private usageIn(
		program: string | undefined,
		id: string,
		source: string
	): ProgramReads {
		const usage =
			program === undefined ? undefined : this.usagesByProgram.get(program)
		if (!usage || !(id in usage.sources)) {
			return {
				members: this.members,
				called: true,
				readsAllows: true,
				piped: true,
				cells: usage?.cells
			}
		}
		if (usage.sources[id] === source) return usage
		// one another plugin rewrote is written as the rest, so they share their
		// units, as the host fails a bundle reading more than its scan found
		return {
			...usage,
			scanned: usage.planned.get(id),
			baked: undefined,
			bakedAs: runtime => {
				const { baked } = this.readingsIn({
					...this.usageProgramOf(
						usage.program,
						new Map(usage.planned).set(id, runtime)
					),
					whole: true
				})
				for (const [key, members] of baked)
					if (key.startsWith(`${id}\0`)) usage.rewrittenBaked.set(key, members)
				return baked
			}
		}
	}

	// files changed since it read them, so each module reading them is read
	// again: the modules it forgot, or undefined where a change may reach past
	// what modules hold
	forget(files: string[]): SourceModule[] | undefined {
		if (
			files.some(
				file =>
					!transformedId.test(file) ||
					declarationFile.test(file) ||
					file === this.config ||
					this.configuration?.modules.includes(file)
			)
		)
			return
		const dropped = new Set(this.graph.forget(files))
		this.interpreter.forget(dropped)
		if (files.length) {
			this.namesArkById = Object.create(null)
			this.importsPatternsById = Object.create(null)
			this.componentsById = Object.create(null)
			this.onCycleById = Object.create(null)
			this.loadedBeforeConfigure = undefined
		}
		// a build's, which the next scans and reports again
		this.runtimesById = Object.create(null)
		this.usagesByProgram.clear()
		this.reportedDependencies.clear()
		this.forgetCopies()
		return [...dropped]
	}

	// a module as its bundle's scan wrote it, if it's unchanged since
	private writtenIn(
		program: string | undefined,
		id: string,
		source: string
	): PrecompiledModule | undefined {
		const usage =
			program === undefined ? undefined : this.usagesByProgram.get(program)
		const written = usage?.written[id]
		return written && usage.sources[id] === source ?
				{
					...written,
					sites: written.sites.map(site => ({ ...site })),
					diagnostics: [...written.diagnostics]
				}
			:	undefined
	}

	isTransformed(id: string): boolean {
		return transformedId.test(id) && this.graph.isFollowed(id)
	}

	// some refusals surface only while it writes validators
	analyze(source: string, id: string): ModuleAnalysis {
		const { sites, diagnostics, dependencies } = this.precompile(source, id)
		return { sites, diagnostics, dependencies }
	}

	// its sites and diagnostics before validators are written
	analyzeSites(source: string, id: string): ModuleAnalysis {
		return this.withActive(() => {
			const module = this.add(id, source)
			// analyzed under the thread's configuration
			if (threadConfiguration) this.configuration ??= this.applyConfiguration()
			const analysis = this.analysisOf(module)
			analysis.diagnostics.push(...this.checkConfigOrder(module))
			return analysis
		})
	}

	// a module another plugin writes, like a compiled Svelte component, is read but not precompiled
	checkUnwritten(source: string, id: string, mappings?: string): Diagnostic[] {
		return this.withActive(() => {
			if (this.mode !== "standalone" || !this.importsArk(source, id)) return []
			const module = this.add(id, source, mappings)
			this.configuration ??= this.applyConfiguration()
			const { sites, diagnostics } = this.analysisOf(module)
			for (const site of sites) {
				if (site.status === "island") continue
				diagnostics.push(
					this.diagnostic(
						module,
						site,
						"unsupported",
						`${module.snippetOf(site)} can't be precompiled in a module another plugin writes`,
						[
							`the build reads ${module.path} only once another plugin has written it, so it can't write a validator there`
						],
						unwrittenHint
					)
				)
			}
			return diagnostics
		})
	}

	// a config module given anew is read again
	private add(id: string, source: string, mappings?: string): SourceModule {
		const module = this.graph.add(id, source, mappings)
		if (this.configuration?.modules.includes(id)) this.configuration = undefined
		return module
	}

	// whether a module may define a Type, judged from its imports
	importsArk(source: string, id: string): boolean {
		if (arktypeSpecifier.test(source)) return true
		if (this.mode === "standalone") {
			for (const [, specifier] of source.matchAll(importSpecifier)) {
				if (
					nodePackageSpecifier.test(specifier) ||
					localeSpecifier.test(specifier)
				)
					return true
			}
		}
		let bound: Record<string, ArkImportBinding[]> | undefined | null = null
		for (const [targetId, specifier] of this.followedImportsOf(source, id)) {
			if (!this.namesArk(targetId)) continue
			const target = this.graph.moduleOf(targetId)
			if (!(target instanceof SourceModule) || !this.exportsArk(target))
				continue
			if (bound === null) bound = this.arkBindingSpecifiersOf(source, id)
			// where the text doesn't parse, any import counts
			if (!bound) return true
			if (
				bound[specifier]?.some(({ name, typeOnly }) =>
					typeOnly ?
						name === "*" ?
							this.graph.exportsArkType(target)
						:	this.graph.isArkTypeExport(target, name)
					:	name === "*" || this.isArkExport(this.graph.exportOf(target, name))
				)
			)
				return true
		}
		return false
	}

	// for each specifier, the exports a module binds where a Type can reach its
	// code: a value import it reads, a re-export, a `typeof` query naming an
	// import (type or value), or an imported type alias that itself names a Type.
	// An import of a data type alone, like `import type { Shape }` for
	// `typeof Shape.infer`, binds no Type. Undefined where the text doesn't parse
	private arkBindingSpecifiersOf(
		source: string,
		id: string
	): Record<string, ArkImportBinding[]> | undefined {
		const cached = this.arkBindingsById[id]
		if (cached?.[0] === source) return cached[1]
		const module = new SourceModule(id, source, this.graph.pathOf(id))
		let bound: Record<string, ArkImportBinding[]> | undefined
		if (!module.parseErrors.length) {
			const names: Record<string, ArkImportBinding[]> = (bound =
				Object.create(null))
			const add = (specifier: string, binding: ArkImportBinding) =>
				(names[specifier] ??= []).push(binding)
			// read from the text, as a walk of values skips types. One in an
			// expression counts too, which only checks more. `typeof User.infer`
			// is data, whatever `User` is
			const queried = new Set(
				Array.from(source.matchAll(typeofQuery), match => match[1])
			)
			walk(module.program, node => {
				if (node.type === "ImportDeclaration") {
					for (const specifier of node.specifiers) {
						const isType =
							node.importKind === "type" ||
							(specifier.type === "ImportSpecifier" &&
								specifier.importKind === "type")
						const isValueRead =
							!isType &&
							!!module.scopes.bindingsById.get(specifier.local)?.references
								.length
						const name =
							specifier.type === "ImportSpecifier" ?
								exportNameOf(specifier.imported)
							: specifier.type === "ImportDefaultSpecifier" ? "default"
							: "*"
						add(node.source.value, {
							name,
							typeOnly: !(isValueRead || queried.has(specifier.local.name))
						})
					}
				} else if (node.type === "ExportNamedDeclaration" && node.source) {
					for (const specifier of node.specifiers) {
						if (node.exportKind !== "type" && specifier.exportKind !== "type") {
							add(node.source.value, {
								name: exportNameOf(specifier.local),
								typeOnly: false
							})
						}
					}
				} else if (node.type === "ExportAllDeclaration") {
					if (node.exportKind !== "type")
						add(node.source.value, { name: "*", typeOnly: false })
				} else {
					// e.g. `import("./schemas.ts")` or `require("./schemas.ts")`
					const loaded = loadedSpecifierOf(node)
					if (typeof loaded === "string")
						add(loaded, { name: "*", typeOnly: false })
				}
				return true
			})
		}
		this.arkBindingsById[id] = [source, bound]
		return bound
	}

	// imports the build follows, other than arktype's
	textImportsOf(source: string, id: string): string[] {
		return this.followedImportsOf(source, id).map(([targetId]) => targetId)
	}

	private followedImportsOf(
		source: string,
		id: string
	): [targetId: string, specifier: string][] {
		const result: [string, string][] = []
		for (const [, specifier] of source.matchAll(importSpecifier)) {
			if (arkPackageSpecifier.test(specifier)) continue
			const targetId = this.graph.host.resolve(specifier, id, () => {
				const specifiers = this.valueSpecifiersOf(source, id)
				return !specifiers || specifiers.has(specifier)
			})
			if (targetId && this.graph.isFollowed(targetId))
				result.push([targetId, specifier])
		}
		return result
	}

	// what a module's text may import a value from, unlike an `import type`, or
	// undefined where it doesn't parse
	private valueSpecifiersOf(
		source: string,
		id: string
	): ReadonlySet<string> | undefined {
		const cached = this.valueSpecifiersById[id]
		if (cached?.[0] === source) return cached[1]
		const module = new SourceModule(id, source, this.graph.pathOf(id))
		let specifiers: Set<string> | undefined
		if (!module.parseErrors.length) {
			specifiers = new Set()
			walk(module.program, node => {
				const specifier =
					node.type === "ImportDeclaration" ?
						this.isKept(node, module) && node.source.value
					: node.type === "ExportNamedDeclaration" ?
						!!node.source &&
						node.exportKind !== "type" &&
						(!node.specifiers.length ||
							node.specifiers.some(
								specifier => specifier.exportKind !== "type"
							)) &&
						node.source.value
					: node.type === "ExportAllDeclaration" ?
						node.exportKind !== "type" && node.source.value
					:	loadedSpecifierOf(node)
				if (typeof specifier === "string") specifiers!.add(specifier)
				return true
			})
		}
		this.valueSpecifiersById[id] = [source, specifiers]
		return specifiers
	}

	textClosureOf(
		id: string,
		importsOf = (id: string) =>
			this.textImportsOf(this.graph.host.readFile(id) ?? "", id)
	): string[] {
		// in the order reached: a Set iterates what's added as it goes
		const result = new Set([id])
		for (const reached of result)
			for (const target of importsOf(reached)) result.add(target)
		return [...result]
	}

	// read from text, so type-only imports count. Each input of each site asks
	// it of its module, and the answer reads every module that one reaches, so
	// it's kept until a file changes
	private isOnCycle(module: SourceModule): boolean {
		const cached = this.onCycleById[module.id]
		if (cached?.[0] === module.source) return cached[1]
		let isOnCycle = false
		this.textClosureOf(module.id, id => {
			const imports = this.textImportsOf(
				id === module.id ? module.source : (this.graph.host.readFile(id) ?? ""),
				id
			)
			isOnCycle ||= imports.includes(module.id)
			return imports
		})
		this.onCycleById[module.id] = [module.source, isOnCycle]
		return isOnCycle
	}

	// a value import, which no transpiler drops
	private isKept(node: Node, module: SourceModule): node is ImportDeclaration {
		return (
			node.type === "ImportDeclaration" &&
			node.importKind !== "type" &&
			(!node.specifiers.length ||
				node.specifiers.some(
					specifier =>
						!!module.scopes.bindingsById.get(specifier.local)?.references.length
				))
		)
	}

	private namesArk(id: string): boolean {
		if (id in this.namesArkById) return this.namesArkById[id]
		const reached = [id]
		for (let i = 0; i < reached.length; i++) {
			const source = this.graph.host.readFile(reached[i])
			if (source === undefined) continue
			if (arktypeSpecifier.test(source)) return (this.namesArkById[id] = true)
			for (const targetId of this.textImportsOf(source, reached[i])) {
				if (this.namesArkById[targetId]) return (this.namesArkById[id] = true)
				if (!(targetId in this.namesArkById) && !reached.includes(targetId))
					reached.push(targetId)
			}
		}
		// nothing reached reaches arktype either
		for (const reachedId of reached) this.namesArkById[reachedId] = false
		return false
	}

	// assumed true while being read, for cycles
	private exportsArk(module: SourceModule): boolean {
		const cached = this.exportsArkByModule.get(module)
		if (cached !== undefined) return cached
		this.exportsArkByModule.set(module, true)
		const result =
			Object.keys(module.scopes.exportsByName).some(name =>
				this.isArkExport(this.graph.exportOf(module, name))
			) ||
			module.scopes.starExports.some(specifier => {
				const target = this.graph.resolve(specifier, module)
				return target instanceof SourceModule ?
						this.exportsArk(target)
					:	target.kind === "arktypeNamespace"
			})
		this.exportsArkByModule.set(module, result)
		return result
	}

	private isArkExport(target: ImportTarget): boolean {
		switch (target.kind) {
			case "arktype":
				return !(target.name in runtimeExports)
			case "arktypeNamespace":
				return true
			case "namespace":
				return this.exportsArk(target.module)
			case "expression":
			case "binding":
				return this.graph.definesArk(target)
			default:
				return false
		}
	}

	// so a lint reports each file's copies
	forgetCopies(): void {
		for (const name of Object.keys(this.copiesByPackage) as ArkPackage[])
			this.copiesByPackage[name] = {}
	}

	// copies other than those reached before
	private readCopies(name: ArkPackage, importer: string): CopiesReport[] {
		const entry = this.graph.host.resolve(name, importer)
		if (!entry) return []
		const [root, version] = (this.packagesByEntry[entry] ??= this.packageOf(
			name,
			entry
		))
		const copies = this.copiesByPackage[name]
		if (copies[root]) return []
		copies[root] = { version, importer }
		const reports =
			Object.keys(copies).length > 1 ? [this.copiesReportOf(name)] : []
		const own = this.ownPackageOf(name)
		if (own[0] !== root && own[1] !== version && version !== "unknown") {
			reports.push({
				message: `${name} resolves to ${version}, but @ark/aot runs on ${own[1]}`,
				reasons: [
					`${version} at ${this.graph.pathOf(root)}, reached from ${this.graph.pathOf(importer)}`,
					`${own[1]} at ${this.graph.pathOf(own[0])}, which @ark/aot imports`
				],
				// a dependency's copy is deduped, not matched
				hint:
					name === "arktype" && !dependencyOf(importer) ?
						this.versionHintOf(root, version)
					:	versionHint
			})
		}
		return reports
	}

	// a dependency that isn't transformed is checked here
	readDependency(
		importer: string,
		host?: "Turbopack"
	): { errors: string[]; warnings: string[] } {
		const [, dependency] = dependencyOf(importer) ?? []
		if (!dependency || this.graph.isFollowed(importer))
			return { errors: [], warnings: [] }
		const errors = this.readCopies("arktype", importer).map(renderCopiesReport)
		const warnings: string[] = []
		if (
			this.mode === "standalone" &&
			!readsNodes(importer) &&
			!runsOnArktype(importer, this.graph.dependencies) &&
			!this.reportedDependencies.has(dependency) &&
			!this.graph.readsOnlyRuntime(importer)
		) {
			this.reportedDependencies.add(dependency)
			const message =
				host ?
					writeTurbopackDependencyMessage(dependency)
				:	writeStandaloneDependencyMessage(dependency)
			// what it reads off arktype throws at runtime, so the hint isn't allowUnsafe
			if (this.allowUnsafe) warnings.push(message)
			else errors.push(message)
		}
		return { errors, warnings }
	}

	// what reading each dependency the modules reach reports, as a build
	// does for each of them importing arktype
	readDependenciesOf(ids: string[]): { errors: string[]; warnings: string[] } {
		const result = { errors: [] as string[], warnings: [] as string[] }
		const reached = [...ids]
		const seen = new Set(ids)
		for (let i = 0; i < reached.length; i++) {
			const id = reached[i]
			const source = this.graph.host.readFile(id)
			if (source === undefined) continue
			if (i >= ids.length && this.graph.importsArktype(id)) {
				const { errors, warnings } =
					this.graph.isFollowed(id) ?
						{
							errors: this.readCopies("arktype", id).map(renderCopiesReport),
							warnings: []
						}
					:	this.readDependency(id)
				result.errors.push(...errors)
				result.warnings.push(...warnings)
			}
			for (const [, specifier] of source.matchAll(loadedSpecifier)) {
				if (arkPackageSpecifier.test(specifier)) continue
				const target = this.graph.host.resolve(specifier, id)
				if (
					target &&
					dependencyOf(target) &&
					scriptExtensions.some(extension => target.endsWith(extension)) &&
					!seen.has(target)
				) {
					seen.add(target)
					reached.push(target)
				}
			}
		}
		return result
	}

	// each script the modules import that a build transforms too, as a
	// workspace package's source a bundler resolves past its node_modules link
	transformedImportsOf(ids: string[], packages: string[]): string[] {
		const { include, exclude } = transformedFilterOf(packages)
		const imported: string[] = []
		const seen = new Set(ids)
		for (const id of ids) {
			const source = this.graph.host.readFile(id)
			if (source === undefined) continue
			for (const [, specifier] of source.matchAll(loadedSpecifier)) {
				if (arkPackageSpecifier.test(specifier)) continue
				const target = this.graph.host.resolve(specifier, id)
				if (
					target &&
					!seen.has(target) &&
					include.test(target) &&
					!exclude.test(target) &&
					!/\.d\.[cm]?ts$/.test(target)
				) {
					seen.add(target)
					imported.push(target)
				}
			}
		}
		return imported
	}

	private packageOf(
		name: string,
		entry: string
	): [root: string, version: string] {
		for (
			let root = dirname(entry);
			root !== dirname(root);
			root = dirname(root)
		) {
			const manifestPath = join(root, "package.json")
			const manifest = this.graph.host.readFile(manifestPath)
			if (manifest === undefined) continue
			const { name: packageName, version } = parsePackageManifest(
				manifest,
				manifestPath
			)
			if (packageName === name) return [root, version ?? "unknown"]
		}
		return [dirname(entry), "unknown"]
	}

	// each package.json naming a version the output depends on, so a cache
	// keyed by reads drops it after an upgrade
	get ownManifests(): string[] {
		return [
			this.ownPackageOf("arktype")[0],
			this.packageOf("@ark/aot", fileURLToPath(import.meta.url))[0]
		].map(root => join(root, "package.json"))
	}

	// the @ark/aot released with a program's arktype, which arktype's package.json names
	private versionHintOf(root: string, version: string): string {
		const manifestPath = join(root, "package.json")
		const { arkAotVersion } = parsePackageManifest(
			this.graph.host.readFile(manifestPath)!,
			manifestPath
		)
		return arkAotVersion ?
				writeVersionHint(version, arkAotVersion)
			:	versionHint
	}

	// the copy the precompiler builds with, which its validators are written for
	private ownPackageOf(name: ArkPackage): [root: string, version: string] {
		return (ownPackagesByName[name] ??= this.packageOf(
			name,
			fileURLToPath(import.meta.resolve(name))
		))
	}

	private copiesReportOf(name: ArkPackage): CopiesReport {
		const copies = this.copiesByPackage[name]
		return {
			hint: copiesHint,
			message: `${name} resolves to more than one copy`,
			reasons: Object.keys(copies).map(
				root =>
					`${copies[root].version} at ${this.graph.pathOf(root)}, reached from ${this.graph.pathOf(copies[root].importer)}`
			)
		}
	}

	// `mappings` maps the source to its file's, as a transpiling host's map does
	precompile(
		source: string,
		id: string,
		mappings?: string,
		// the bundle a scan read, whose validators lack what no read needs
		program?: string
	): PrecompiledModule {
		return this.withActive(() => {
			const written = this.writtenIn(program, id, source)
			if (written) return written
			const precompiled = this.precompileUnscanned(
				source,
				id,
				mappings,
				program
			)
			const usage =
				program === undefined ? undefined : this.usagesByProgram.get(program)
			if (!usage?.flat) return precompiled
			const flat = this.flatUnscannedOf(precompiled, source, id, usage.flat)
			// as the bundle holds it, which the host checks once it's built
			usage.unscanned.set(id, [source, flat])
			return flat
		})
	}

	// one another plugin rewrote reads the units as the rest do
	private flatUnscannedOf(
		precompiled: PrecompiledModule,
		source: string,
		id: string,
		flat: FlatBundle
	): PrecompiledModule {
		if (
			!Object.keys(precompiled.modules).some(specifier =>
				flat.replaced.includes(specifier)
			)
		)
			return precompiled
		const site = flat.rewrite(id, precompiled.code, precompiled.modules)
		if (site) {
			// what a strategy for size wrote stays as written
			const apart = Object.fromEntries(
				Object.entries(precompiled.modules).filter(([specifier]) =>
					strategyOfSpecifier(specifier)
				)
			)
			return flatWrittenOf(
				precompiled,
				site,
				source,
				reacherOf({ ...apart, ...flat.modules, ...site.modules })
			)
		}
		// its units would be copies of those the bundle reads from one
		// function, which another validator could tell apart
		precompiled.diagnostics.push(
			unsupportedModule(id, writeUnscannedFlatMessage(this.graph.pathOf(id)))
		)
		return precompiled
	}

	private precompileUnscanned(
		source: string,
		id: string,
		mappings: string | undefined,
		program: string | undefined
	): PrecompiledModule {
		const module = this.add(id, source, mappings)
		this.configuration ??= this.applyConfiguration()
		const s = new MagicString(source)
		// a test driver transforms it only to register its helpers, so it's
		// checked as any other build checks it: not at all
		if (this.checkHelpers && !this.importsArk(source, id)) {
			this.registerHelpers(module, s)
			return {
				code: s.toString(),
				map: mapOf(s, id),
				sites: [],
				dependencies: this.dependenciesOfArtifact(module),
				diagnostics: [],
				modules: {},
				foldedHelpers: []
			}
		}
		const { sites, diagnostics } = this.analysisOf(module)
		diagnostics.push(...this.checkConfigOrder(module))
		diagnostics.push(...this.copyDiagnosticsOf(module))
		if (this.mode === "standalone")
			diagnostics.push(...this.chooseStrategies(module, sites))
		const prefix = prefixOf(source, id)
		const modules: Record<string, string> = {}
		// locals for virtual modules' exports, by specifier
		const imports: Record<string, Record<string, string>> = {}
		let issues: IssueFeatures | undefined
		let inputImports = ""
		let chosen: string[] = []
		if (this.mode === "standalone") {
			;[issues, inputImports, chosen] = this.writeStandalone(
				module,
				sites,
				s,
				prefix,
				modules,
				imports,
				diagnostics,
				this.usageIn(program, id, source)
			)
		} else this.writeCachedUnits(sites, modules, imports)
		this.insertImports(
			module,
			s,
			prefix,
			modules,
			imports,
			inputImports,
			program === undefined ? undefined : (
				this.usagesByProgram.get(program)?.program
			)
		)
		return {
			code: s.toString(),
			map: mapOf(s, id),
			sites,
			dependencies: this.dependenciesOfArtifact(module),
			diagnostics,
			modules: this.inline ? {} : modules,
			issues,
			...(chosen.length && { chosen }),
			foldedHelpers:
				this.mode === "standalone" ?
					this.foldedHelpersOf(module).map(([name]) => name)
				:	[]
		}
	}

	// each import of an arktype package the build found more than one copy of
	private copyDiagnosticsOf(module: SourceModule): Diagnostic[] {
		const result: Diagnostic[] = []
		for (const [name, specifier] of this.arkImportsOf(module)) {
			for (const report of this.readCopies(name, module.id)) {
				result.push(
					this.diagnostic(
						module,
						specifier,
						"copies",
						report.message,
						report.reasons,
						report.hint
					)
				)
			}
		}
		return result
	}

	// the packages whose copies precompiling a module read, which a cache
	// answering it reads again
	arkPackagesOf(id: string): ArkPackage[] {
		const module = this.graph.moduleOf(id)
		return module instanceof SourceModule ?
				this.arkImportsOf(module).map(([name]) => name)
			:	[]
	}

	// each import or export of a package arktype runs on, with its specifier
	private arkImportsOf(
		module: SourceModule
	): [name: ArkPackage, specifier: StringLiteral][] {
		const result: [name: ArkPackage, specifier: StringLiteral][] = []
		for (const node of module.program.body) {
			const specifier =
				(
					node.type === "ImportDeclaration" ||
					node.type === "ExportAllDeclaration" ||
					node.type === "ExportNamedDeclaration"
				) ?
					node.source
				:	null
			const name = specifier && arkPackageSpecifier.exec(specifier.value)?.[1]
			if (name && name in this.copiesByPackage)
				result.push([name as ArkPackage, specifier])
		}
		return result
	}

	// reads the copies the packages reach from a module a cache answers for,
	// as precompiling it does, or none where one would be reported, which
	// only precompiling it can
	readCopiesOf(packages: ArkPackage[], importer: string): boolean {
		const read = this.copiesByPackage
		this.copiesByPackage = flatMorph(read, (name, copies) => [
			name,
			{ ...copies }
		])
		if (packages.every(name => !this.readCopies(name, importer).length))
			return true
		this.copiesByPackage = read
		return false
	}

	// folds the module's sites into validators, then links its islands and
	// marks its progress; returns the issue features its errors can hold and
	// the imports of what its sites are passed
	private writeStandalone(
		module: SourceModule,
		sites: Site[],
		s: MagicString,
		prefix: string,
		modules: Record<string, string>,
		imports: Record<string, Record<string, string>>,
		diagnostics: Diagnostic[],
		reads: ProgramReads
	): [issues: IssueFeatures, inputImports: string, chosen: string[]] {
		const [inputImports, written, chosen, folded, kept] = this.foldSites(
			module,
			sites,
			s,
			prefix,
			modules,
			imports,
			diagnostics,
			reads
		)
		this.linkIslands(module, sites, s, prefix)
		this.inlineRegexCalls(module, folded, kept, s)
		this.markProgress(module, sites, s, prefix)
		if (this.checkHelpers) this.registerHelpers(module, s)
		// esbuild loads stdin as written, which holding no site leaves it
		if (this.mode === "standalone" && !module.id.includes("<stdin>."))
			this.nameErrorsClass(module, folded, kept, s, prefix)
		if (module.id === this.config) this.stampConfiguration(module, s)
		return [
			// an island's errors are arktype's, which may hold anything
			module.islands.length ? anyIssues : written,
			Object.entries(inputImports)
				.map(
					([specifier, locals]) =>
						`\nimport { ${Object.keys(locals)
							.map(name => `${formatImportName(name)} as ${locals[name]}`)
							.join(", ")} } from ${JSON.stringify(specifier)}`
				)
				.join(""),
			chosen
		]
	}

	// arkregex's regex is `(src, flags) => new RegExp(src, flags)`, typed, so
	// `regex(src, flags)` or `regex.as(src, flags)` outside a site is written as
	// `new RegExp(src, flags)`, which saves a call; a bare read like `[regex]`
	// still reads it from arktype/runtime
	private inlineRegexCalls(
		module: SourceModule,
		folded: readonly Span[],
		kept: readonly Span[],
		s: MagicString
	): void {
		for (const reference of module.scopes.references) {
			const id = reference.id
			if (isInIsland(id, module) || isErased(id, folded, kept)) continue
			const [name, read] = this.graph.arkExportOf(reference, module) ?? []
			if (name !== "regex" || !read) continue
			const parent = read.parent
			const callee =
				(
					parent?.type === "MemberExpression" &&
					parent.object === read &&
					!parent.computed &&
					!parent.optional &&
					parent.property.name === "as"
				) ?
					parent
				:	read
			const call = callee.parent
			if (
				call?.type === "CallExpression" &&
				call.callee === callee &&
				!call.optional
			)
				s.overwrite(callee.start, callee.end, "new RegExp")
		}
	}

	// `type.errors` is `ArkErrors`, which leaves `type`, a frozen object holding
	// only it, for no read outside a site
	private nameErrorsClass(
		module: SourceModule,
		folded: readonly Span[],
		kept: readonly Span[],
		s: MagicString,
		prefix: string
	): void {
		const name = `${prefix}ArkErrors`
		for (const statement of module.program.body) {
			if (
				statement.type !== "ImportDeclaration" ||
				statement.importKind === "type" ||
				!/^arktype(?:\/runtime)?$/.test(statement.source.value)
			)
				continue
			let read = false
			for (const specifier of statement.specifiers) {
				if (
					specifier.type !== "ImportSpecifier" ||
					specifier.importKind === "type" ||
					exportNameOf(specifier.imported) !== "type"
				)
					continue
				const binding = module.scopes.bindingsById.get(specifier.local)!
				for (const { id } of binding.references) {
					const member = id.parent
					if (
						member?.type !== "MemberExpression" ||
						member.object !== id ||
						member.optional ||
						memberNameOf(member) !== "errors" ||
						isWriteTarget(member) ||
						isErased(member, folded, kept)
					)
						continue
					s.overwrite(member.start, member.end, name)
					read = true
				}
			}
			if (read) {
				writeImportsAhead(
					s,
					module.program,
					`\nimport { ArkErrors as ${name} } from ${JSON.stringify(statement.source.value)}`,
					statement.end
				)
			}
		}
	}

	// cache mode's units: one module per unit, which Types share, beside
	// arktype's builtin scopes
	private writeCachedUnits(
		sites: Site[],
		modules: Record<string, string>,
		imports: Record<string, Record<string, string>>
	): void {
		const roots = sites.flatMap(site => [
			...site.roots,
			...exportedRootsOf(site.value)
		])
		if (!roots.length) return
		// arktype's builtin scopes, exported with the first Type
		const intrinsicUnits = (this.intrinsicUnits ??= writePrecompiledUnits(
			Object.values($ark.kw).filter(value => hasArkKind(value, "root"))
		))
		const intrinsicTable = writeUnitTable(intrinsicUnits)
		const intrinsicSpecifier = `~arktype/units/${hashOf(intrinsicTable)}`
		modules[intrinsicSpecifier] = intrinsicTable
		imports[intrinsicSpecifier] = {}
		const units = writePrecompiledUnits(roots)
		for (const key in units) {
			if (key in intrinsicUnits) continue
			const specifier = `~arktype/units/${key}`
			modules[specifier] = writeUnitTable({ [key]: units[key] })
			imports[specifier] = {}
		}
	}

	private inlinedModuleOf(specifier: string, source: string): SourceModule {
		if (this.inlined?.id !== specifier || this.inlined.source !== source)
			this.inlined = new SourceModule(specifier, source, specifier)
		return this.inlined
	}

	// the virtual modules' imports, inlined or imported beside arktype so they run where it does
	private insertImports(
		module: SourceModule,
		s: MagicString,
		prefix: string,
		modules: Record<string, string>,
		imports: Record<string, Record<string, string>>,
		inputImports: string,
		program: ScannedProgram | undefined
	): void {
		let inserted = ""
		if (this.inline) {
			inserted = inlineModules(
				module,
				s,
				prefix,
				modules,
				imports,
				(id, source) => this.inlinedModuleOf(id, source)
			)
		} else {
			for (const specifier in imports) {
				const locals = imports[specifier]
				const from = JSON.stringify(specifier)
				if (!Object.keys(locals).length) inserted += `\nimport ${from}`
				for (const name in locals) {
					inserted +=
						name === "default" ?
							`\nimport ${locals[name]} from ${from}`
						:	`\nimport { ${formatImportName(name)} as ${locals[name]} } from ${from}`
				}
			}
		}
		const config = inserted && this.configFirstOf(module, program)
		if (config && !this.inline)
			inserted = `\nimport ${JSON.stringify(config)}${inserted}`
		const end = importsEndOf(module.program)
		const arktypeImport = this.arktypeImportOf(module)
		// beside arktype where it's imported among them
		if (arktypeImport && arktypeImport.end <= end) {
			writeImportsAhead(s, module.program, inputImports, end)
			writeImportsAhead(s, module.program, inserted, arktypeImport.end)
		} else writeImportsAhead(s, module.program, inputImports + inserted, end)
	}

	// a size build creates a module's validators as their module loads, where
	// a site would run once all its imports had, one of which may load the
	// config module, or once something calls it, after any module of its
	// program may have. So it loads it ahead of them, if every site would run
	// after it, as one creating as its module loads ahead of it throws as
	// arktype does. A build reading each module alone can't tell whether its
	// program loads the config module, so it's loaded as though it does
	private configFirstOf(
		module: SourceModule,
		program: ScannedProgram | undefined
	): string | undefined {
		const config = this.config
		if (
			config === undefined ||
			!this.configures ||
			module.id === config ||
			!this.writesForSize(module)
		)
			return
		const isLoaded =
			this.importClosureOf(module.id).includes(config) ||
			((!program || config in program.modules) &&
				this.analysisOf(module).sites.every(site => site.deferred))
		return isLoaded ? specifierOf(module.id, config) : undefined
	}

	// e.g. a site in `f` reading `Base`, which a cycle can reach first
	private markProgress(
		module: SourceModule,
		sites: Site[],
		s: MagicString,
		prefix: string
	): void {
		const marked = new Set<number>()
		for (const site of sites) {
			if (site.status === "accepted" && site.progress)
				marked.add(site.progress[0])
		}
		if (!marked.size) return
		s.prependLeft(
			firstStatementOf(module.program).start,
			`var ${prefix}m = 0;\n`
		)
		const steps = [...stepsOf(module).keys()]
		const sitesByRange = rangesOf(sites)
		// shared across runs of steps that neither throw nor call out
		const runEnds: number[] = []
		for (let at = steps.length; at > 0; at--) {
			runEnds[at] =
				at < steps.length && this.isInertStep(steps[at], sitesByRange) ?
					runEnds[at + 1]
				:	at
		}
		for (const end of new Set([...marked].map(at => runEnds[at]))) {
			const text = `${prefix}m = ${end};`
			const step = steps[end - 1]
			const declaration = step.parent!
			if (
				step.type === "VariableDeclarator" &&
				declaration.type === "VariableDeclaration" &&
				declaration.declarations[declaration.declarations.length - 1] !== step
			) {
				// e.g. `const A = a(), B = b()`, split after A
				const comma = commaAfter(s.original, step.end)
				s.overwrite(
					comma,
					comma + 1,
					`;\n${text}\n${declaration.parent!.type === "ExportNamedDeclaration" ? "export " : ""}${declaration.kind} `
				)
			} else {
				let statement = step
				while (statement.parent !== module.program)
					statement = statement.parent!
				s.appendLeft(statement.end, `\n${text}`)
			}
		}
	}

	// so a fold throws before `Base` is set, as arktype would
	private receiveReadFirst(
		site: Site,
		binding: Binding,
		declaring: SourceModule,
		reader: string
	): string | undefined {
		// a test driver registers helpers once their module ran
		if (
			this.checkHelpers &&
			site.helpers.some(helper => helper.file === declaring.id)
		)
			return
		if (!binding.exportNames.length)
			return `\`${reader}\` can run before \`${binding.name}\` (${declaring.positionOf(binding.id)}) is set; export \`${binding.name}\` so the site can receive it`
		const input: Input = {
			kind: "import",
			file: declaring.id,
			name: binding.exportNames[0],
			path: [],
			value: this.interpreter.valueOfBinding(binding, declaring)
		}
		if (!site.inputs.some(existing => isCoveredBy(input, existing)))
			site.inputs.push(input)
	}

	// whether a cycle can call the module's sites first
	private isReachedEarly(module: SourceModule): boolean {
		const arktypeImport = this.arktypeImportOf(module)
		return module.program.body.some(statement => {
			if (arktypeImport && statement.start > arktypeImport.start) return false
			const specifier =
				statement.type === "ImportDeclaration" ?
					statement.importKind !== "type" && statement.source.value
				: (
					statement.type === "ExportAllDeclaration" ||
					statement.type === "ExportNamedDeclaration"
				) ?
					statement.source?.value
				:	undefined
			if (!specifier || arkPackageSpecifier.test(specifier)) return false
			const targetId = this.graph.host.resolve(specifier, module.id)
			return (
				!!targetId &&
				this.graph.isFollowed(targetId) &&
				this.componentOf(targetId) === this.componentOf(module.id)
			)
		})
	}

	// Tarjan's algorithm, iteratively
	private componentOf(root: string): number {
		const components = this.componentsById
		if (root in components) return components[root]
		// past every component found so far
		let found = Object.keys(components).length
		let visited = 0
		const indices: Record<string, number> = Object.create(null)
		const lows: Record<string, number> = Object.create(null)
		const stack: string[] = []
		const frames: [id: string, targets: string[]][] = []
		const visit = (id: string) => {
			indices[id] = lows[id] = visited++
			stack.push(id)
			frames.push([
				id,
				this.textImportsOf(this.graph.host.readFile(id) ?? "", id)
			])
		}
		visit(root)
		while (frames.length) {
			const [id, targets] = frames[frames.length - 1]
			const target = targets.pop()
			if (target !== undefined) {
				if (target in components) continue
				if (target in indices) lows[id] = Math.min(lows[id], indices[target])
				else visit(target)
				continue
			}
			frames.pop()
			if (frames.length) {
				const parent = frames[frames.length - 1][0]
				lows[parent] = Math.min(lows[parent], lows[id])
			}
			if (lows[id] !== indices[id]) continue
			let member: string
			do components[(member = stack.pop()!)] = found
			while (member !== id)
			found++
		}
		return components[root]
	}

	private definesArk(binding: Binding, module: SourceModule): boolean {
		return this.graph.definesArk({
			kind: "binding",
			module,
			binding,
			name: binding.name
		})
	}

	private arktypeImportOf(module: SourceModule): ImportDeclaration | undefined {
		return module.program.body.find(
			(statement): statement is ImportDeclaration =>
				statement.type === "ImportDeclaration" &&
				statement.importKind !== "type" &&
				(statement.source.value === "arktype" ||
					statement.specifiers.some(specifier => {
						const binding = module.scopes.bindingsById.get(specifier.local)
						return !!binding && this.definesArk(binding, module)
					}))
		)
	}

	private applyConfiguration(): Configuration {
		const { module, modules, call, version, files } = this.readConfiguration()
		const applied = threadConfiguration
		if (applied && applied.version === version) return applied
		if (holdsOtherConfiguration(files)) throwError(configuredThreadMessage)
		const evaluated =
			module && call && this.evaluateConfiguration(call, module, modules)
		const problem =
			evaluated &&
			(evaluated.problem ??
				// configure() would throw after the first Type
				(!applied && $ark.cfg ?
					"configure() is called after its argument creates a Type"
				:	undefined))
		const configuration: Configuration = {
			modules,
			version,
			files,
			fingerprint:
				evaluated && !problem ?
					fingerprintOf(evaluated.value ?? {})
				:	undefined,
			problem,
			reasons: evaluated ? evaluated.reasons : [],
			hint: evaluated?.hint
		}
		if (applied) {
			// e.g. the config module transpiled by an earlier plugin
			return problem || configuration.fingerprint === applied.fingerprint ?
					configuration
				:	{
						...configuration,
						fingerprint: undefined,
						problem: configurationConflictMessage,
						reasons: [configurationConflictReason],
						hint: writeConflictHint(this.graph.pathOf(this.config!))
					}
		}
		if (evaluated) {
			if (!problem) {
				configuration.interpreter = this.interpreter
				configure(evaluated.value as never)
			}
			threadConfiguration = configuration
		}
		// so a later configure() throws, as after the first Type
		void ark.internal.cfg
		return configuration
	}

	// keeps the shared thread configuration's writer interpreter on the active
	// stack when a replacement Precompiler runs sites under its writers
	private withActive<t>(run: () => t): t {
		const configInterpreter = threadConfiguration?.interpreter
		return configInterpreter && configInterpreter !== this.interpreter ?
				configInterpreter.withActive(() => this.interpreter.withActive(run))
			:	this.interpreter.withActive(run)
	}

	get conflictsWithThread(): boolean {
		return this.configuration?.problem === configurationConflictMessage
	}

	// a baked schema can't see the program change what its writer reads
	private bake<t>(write: () => t): t {
		let result: [{ value: t } | { thrown: unknown }, { reads: Read[] }]
		try {
			// baked only where what it read can't change
			result = this.interpreter.traceOf(() => {
				try {
					return { value: write() }
				} catch (e) {
					if (e instanceof DynamicValue) throw e
					return { thrown: e }
				}
			})
		} catch (e) {
			if (!(e instanceof DynamicValue)) throw e
			return throwParseError(
				`${writeUnprecompilableMessage("a JSON Schema whose configured writer the build can't evaluate")}: ${chainOf(e).join(": ")}`
			)
		}
		const [written, { reads }] = result
		if (reads.length) {
			const { root, path } = reads[0]
			const label = path.reduce<string>(
				(label, key) => appendStringifiedKey(label, key),
				root.kind === "binding" ? root.binding.name : root.name
			)
			throwParseError(
				writeUnprecompilableMessage(
					`a JSON Schema whose configured writer reads \`${label}\`, which the program can change,`
				)
			)
		}
		if ("thrown" in written) throw written.thrown
		return written.value
	}

	private dependenciesOfArtifact(module: SourceModule): string[] {
		const modules = [
			// includes modules read for earlier imports
			...this.graph.dependenciesOf(module.id),
			...this.configuration!.modules
		]
		return [
			...new Set([
				...modules,
				...modules.flatMap(id => this.graph.host.tsconfigOf?.(id) ?? [])
			])
		]
	}

	// arktype takes one configuration per thread
	get needsNewThread(): boolean {
		return holdsOtherConfiguration(this.readConfiguration().files)
	}

	private readConfiguration() {
		if (this.config === undefined) {
			return {
				module: undefined,
				modules: [],
				call: undefined,
				version: undefined,
				files: undefined
			}
		}
		const module = this.graph.moduleOf(this.config)
		if (!(module instanceof SourceModule)) {
			return throwError(
				writeUnreadableConfigMessage(this.graph.pathOf(this.config))
			)
		}
		const modules = this.importClosureOf(module.id)
		const call = this.configureCallsOf(module)[0]
		return {
			module,
			modules,
			call,
			version:
				call &&
				hashOf(
					modules
						.map(id => `${this.graph.pathOf(id)}\n${this.sourceOf(id)}`)
						.join("\n")
				),
			files: call && hashOf(this.filesOf(module.id).join("\n"))
		}
	}

	// a host may give other text than the file's
	private filesOf(id: string): string[] {
		const sourcesById: Record<string, string | undefined> = {}
		return this.textClosureOf(id, reached => {
			const source = (sourcesById[reached] = this.graph.host.readFile(reached))
			if (source === undefined) return []
			const module = new SourceModule(
				reached,
				source,
				this.graph.pathOf(reached)
			)
			return this.importsIn(module).map(([target]) => target)
		}).map(reached => `${this.graph.pathOf(reached)}\n${sourcesById[reached]}`)
	}

	private sourceOf(id: string): string | undefined {
		const module = this.graph.moduleOf(id)
		return module instanceof SourceModule ?
				module.source
			:	this.graph.host.readFile(id)
	}

	private stampConfiguration(module: SourceModule, s: MagicString): void {
		const call = this.configureCallsOf(module)[0]
		const { fingerprint, problem } = this.configuration!
		if (!call || fingerprint === undefined || problem) return
		if (call.arguments.length)
			s.appendLeft(call.arguments[0].end, `, ${JSON.stringify(fingerprint)}`)
		else s.appendLeft(call.end - 1, `{}, ${JSON.stringify(fingerprint)}`)
	}

	private planSites(
		module: SourceModule,
		sites: Site[],
		s: MagicString,
		prefix: string,
		diagnostics: Diagnostic[],
		cells?: HoleCells
	): PlannedSites {
		const plan: PlannedSites = {
			namesBySite: new Map(),
			factoriesBySite: new Map(),
			exportsByName: {},
			folded: []
		}
		// sites arktype returned one Type for share a table
		const tablesByValue = new Map<unknown, number>()
		// e.g. a site in a Scope thunk, inside text a call replaces
		const replaced: [site: Site, spans: readonly Span[]][] = []
		for (const site of sites) {
			if (
				site.status !== "accepted" ||
				replaced.some(
					([outer, spans]) =>
						contains(outer, site) && !spans.some(span => contains(span, site))
				)
			)
				continue
			if (site.definition) {
				const call = site.definition.parent!
				s.overwrite(call.start, site.definition.start, "(")
				s.overwrite(site.definition.end, call.end, ")")
				plan.folded.push(site)
				continue
			}
			let reasons: string[]
			let factory: SiteFactory | undefined
			try {
				reasons = this.unsupportedReasonsOf(site, module)
				if (!reasons.length && !site.parseError)
					factory = this.factoryOf(site, module, reasons, prefix, cells)
			} catch (e) {
				reasons = reasonsOf(e)
			}
			if (reasons.length) {
				this.refusePlanned(module, site, reasons, diagnostics)
				continue
			}
			// checked at each call, as a factory is
			if (site.introspection) factory ??= emptyFactory()
			else if (site.parseError) {
				plan.namesBySite.set(site, siteNameOf(site))
				// checks progress before throwing, as a factory does
				if (site.progress) {
					plan.factoriesBySite.set(site, {
						...emptyFactory(),
						inputs: [`${prefix}m`]
					})
				}
				replaced.push([site, []])
				continue
			}
			if (factory) {
				planFactory(plan, site, factory, tablesByValue)
				replaced.push([site, factory.spans])
			} else {
				const name = `v${siteNameOf(site)}`
				plan.namesBySite.set(site, name)
				plan.exportsByName[name] = site.value as never
				replaced.push([site, []])
			}
		}
		// a stand-in a site refused here reads is left to arktype with it
		for (const site of this.refuseStandInsRead(module, sites, diagnostics))
			unplan(plan, site)
		return plan
	}

	private refusePlanned(
		module: SourceModule,
		site: Site,
		reasons: string[],
		diagnostics: Diagnostic[]
	): void {
		// its ParseError fails the build already, unless allowUnsafe
		if (
			this.allowUnsafe ||
			!site.parseError ||
			!isEncodingError(site.parseError)
		)
			diagnostics.push(this.refuseWritten(module, site, reasons))
		// a site it refuses accepts nothing as a Standard Schema
		for (let i = diagnostics.length - 1; i >= 0; i--) {
			const span = this.schemaWarningSpans.get(diagnostics[i])
			if (span?.start === site.start && span.end === site.end)
				diagnostics.splice(i, 1)
		}
	}

	private foldSites(
		module: SourceModule,
		sites: Site[],
		s: MagicString,
		prefix: string,
		modules: Record<string, string>,
		imports: Record<string, Record<string, string>>,
		diagnostics: Diagnostic[],
		reads: ProgramReads
	): [
		inputImports: Record<string, Record<string, string>>,
		issues: IssueFeatures,
		// each local a site reads a validator by that a key or marker chose
		// the strategy of
		chosen: string[],
		folded: Span[],
		kept: Span[]
	] {
		if (reads.scanned && reads.cells)
			this.adoptCells(module, sites, reads.scanned, reads.cells, diagnostics)
		const plan = this.planSites(
			module,
			sites,
			s,
			prefix,
			diagnostics,
			reads.cells
		)
		const { namesBySite, factoriesBySite, folded } = plan
		const configured = this.configuredOf(module)
		const [written, bakes] = this.writePlanned(
			module,
			sites,
			plan,
			configured,
			reads,
			diagnostics
		)
		// what each artifact's sites share as they're folded
		const inputImports: Folding["inputImports"] = {}
		const imported = new Set<string>()
		const kept: Span[] = []
		const passed: Binding[] = []
		const read: Binding[] = []
		const foldingOf = ({
			validators,
			strategy
		}: Pick<WrittenValidators, "validators" | "strategy">): Folding => ({
			module,
			s,
			prefix,
			validators,
			specifier: `~arktype/${strategy && `${strategy}/`}${hashOf(validators.code)}`,
			configured,
			modules,
			imports,
			inputImports,
			imported,
			checking: new Set(validators.checking),
			kept,
			passed,
			read,
			fixedAt: Infinity,
			cells: reads.cells
		})
		const foldings = written.map(foldingOf)
		// a site that throws a ParseError imports no validator
		const unwritten = foldingOf({ validators: noValidators, strategy: "" })
		const foldingNamed = (name: string) =>
			foldings[written.findIndex(({ names }) => names.has(name))] ?? unwritten
		const choosesHere = this.choosesIn(module)
		// each local a site whose strategy was chosen reads, and each another does
		const chosen = new Set<string>()
		const unchosen = new Set<string>()
		for (const [site, name] of namesBySite) {
			const folding = foldingNamed(name)
			this.foldSite(site, name, factoriesBySite.get(site), folding)
			folded.push(site)
			if (!choosesHere) continue
			const strategy = this.strategyOf(module, site)
			const read =
				!isKeyConflict(strategy) && strategy.name !== undefined ?
					chosen
				:	unchosen
			for (const local of foldedLocalsOf(folding.validators, name, prefix))
				read.add(local)
		}
		for (const { name, reads, sites } of bakes) {
			importFolded(
				undefined,
				name,
				prefix + name,
				undefined,
				foldingNamed(name)
			)
			for (const read of reads) bakeAt(s, module, read, prefix + name)
			for (const site of sites ?? []) {
				s.prependRight(site.start, `${prefix}${name}(`)
				s.appendLeft(site.end, ")")
			}
		}
		const fixedAt = Math.min(
			unwritten.fixedAt,
			...foldings.map(folding => folding.fixedAt)
		)
		// fixed at the first droppable site, as arktype does at its first Type
		if (fixedAt !== Infinity && configured !== false) {
			const fixer = writeConfigFixer(configured)
			const fixerSpecifier = `~arktype/${hashOf(fixer)}`
			modules[fixerSpecifier] = fixer
			imports[fixerSpecifier] = { default: `${prefix}fixConfig` }
			s.appendLeft(fixedAt, `${prefix}fixConfig()\n`)
		}
		const pruned = this.replaceArktypeImports(module, s, prefix, folded, kept)
		keepImportedModules(module, folded, kept, passed, pruned, s)
		this.runtimesById[module.id] = runtimeModuleOf(
			module,
			folded,
			kept,
			read,
			Object.fromEntries(
				Object.entries(inputImports).map(([specifier, locals]) => [
					specifier,
					Object.keys(locals)
				])
			),
			factoriesBySite
		)
		this.checkRuntimeImports(module, sites, kept, diagnostics)
		diagnostics.sort((l, r) => l.start - r.start)
		const issues: IssueFeatures = { ...noIssueFeatures }
		for (const { validators } of written) {
			for (const k in issues) {
				const feature = k as keyof IssueFeatures
				issues[feature] ||= validators.issues[feature]
			}
		}
		return [
			inputImports,
			issues,
			// what both read is weighed, as the rest is
			[...chosen].filter(local => !unchosen.has(local)),
			folded,
			kept
		]
	}

	// the config a module's validators are stamped with, where the build configures one
	private configuredOf(module: SourceModule): Configured {
		const { fingerprint, problem } = this.configuration!
		return (
			!this.configures ? false
			: fingerprint === undefined || problem ? undefined
			: {
					fingerprint,
					path: module.path,
					config: specifierOf(module.id, this.config!)
				}
		)
	}

	// written again without a stand-in a site the writer refuses reads
	private writePlanned(
		module: SourceModule,
		sites: Site[],
		plan: PlannedSites,
		configured: Configured,
		{
			members,
			called,
			readsAllows,
			exposesCheck,
			piped,
			combines,
			shapes,
			stopsAtFirst,
			baked,
			bakedAs,
			flattens,
			cells,
			interned
		}: ProgramReads,
		diagnostics: Diagnostic[]
	): [written: WrittenValidators[], bakes: ImportedBake[]] {
		const { namesBySite, exportsByName } = plan
		let bakes: ImportedBake[] = []
		let readsAlone = false
		if (bakedAs) {
			baked = bakedAs(
				this.runtimeOfPlan(module, { ...plan, folded: [...plan.folded] })
			)
		} else if (!baked) {
			// a build reading no whole bundle follows each module's validators alone
			const program: ReaderProgram = {
				entries: new Set(),
				exposed: new Set(),
				modules: new Map([
					[
						module.id,
						this.runtimeOfPlan(module, { ...plan, folded: [...plan.folded] })
					]
				]),
				resolve: () => undefined,
				whole: false,
				// a frozen validator takes no member its importer bakes
				...(!this.standalone.freeze && {
					importersBake: (exporter, name, value) =>
						isBakeable(value) &&
						this.exportedValueOf(exporter, name) === value &&
						!this.isExportNonExtensible(this.graph.exportOf(exporter, name)),
					equalsBake: isBakeable
				})
			}
			baked = this.readingsIn(
				program,
				new Map(
					[...namesBySite.keys()].map(site => [
						siteKeyOf(module.id, site),
						site.value
					])
				)
			).baked
			if (program.importersBake) {
				bakes = this.importedBakesOf(module, program)
				readsAlone = true
			}
			for (const bake of bakes) exportsByName[bake.name] = bake.baked
		}
		const bakedByName: Record<string, BakedMembers> = {}
		for (const [site, name] of namesBySite) {
			const members = baked.get(siteKeyOf(module.id, site))
			if (!members) continue
			// its equal in another module may be created first, so it's baked as
			// what reads that is — unless this module makes it non-extensible
			if (
				readsAlone &&
				isBakeable(site.value) &&
				!this.isSiteNonExtensible(site, module)
			) {
				const bake: ImportedBake = {
					name: `bake${bakes.length}`,
					baked: { bakes: site.value, ...members },
					reads: [],
					sites: [site]
				}
				bakes.push(bake)
				exportsByName[bake.name] = bake.baked
			} else bakedByName[name] = members
		}
		for (;;) {
			const refusalsByName: Record<string, string[]> = {}
			// one artifact for each way the module's validators are written
			const written = this.writesOf(module, sites, plan, bakes).map(
				({ optimize, strategy, names }): WrittenValidators => {
					const refusals: Record<string, string[]> = {}
					const write = (defers: boolean) =>
						writeValidators(
							Object.fromEntries(
								names.map(name => [name, exportsByName[name]])
							),
							{
								...this.standalone,
								optimize,
								strategy,
								holdsIds: this.holdsIds,
								members,
								called,
								readsAllows,
								exposesCheck,
								piped,
								combines,
								shapes,
								stopsAtFirst,
								cells,
								interned,
								scopeNameOf: scope => this.scopeNameOf(scope, module),
								baked: bakedByName,
								configured,
								bake: write => this.bake(write),
								sharedWrites: this.sharedWrites,
								defers,
								// a unit a first call reads runs at its first call too
								hoisted: this.isReachedEarly(module) || defers,
								// shadow mode calls what it compares
								values: !this.shadow,
								readOnLoad: [...namesBySite]
									.filter(([site]) => site.declarationStart !== undefined)
									.map(([, name]) => name)
							},
							refusals,
							this.inline
						)
					const canDefer =
						!flattens && this.standalone.lazy === true && optimize === "speed"
					let validators = write(canDefer && this.defers === true)
					if (
						canDefer &&
						this.defers === "large" &&
						!Object.keys(refusals).length &&
						defersCreation(validators)
					)
						validators = write(true)
					Object.assign(refusalsByName, refusals)
					return { validators, names: new Set(names), strategy }
				}
			)
			for (const [site, name] of namesBySite) {
				if (!refusalsByName[name]) continue
				diagnostics.push(this.refuseWritten(module, site, refusalsByName[name]))
				unplan(plan, site)
			}
			// what a read off an import bakes past bakedLimit fails at that read
			for (const bake of bakes) {
				if (!refusalsByName[bake.name]) continue
				diagnostics.push(
					this.diagnostic(
						module,
						bake.reads[0],
						"unsupported",
						refusalsByName[bake.name][0],
						refusalsByName[bake.name].slice(1),
						undefined
					)
				)
				delete exportsByName[bake.name]
			}
			bakes = bakes.filter(bake => !refusalsByName[bake.name])
			const refused = this.refuseStandInsRead(module, sites, diagnostics)
			if (!refused.length) return [written, bakes]
			for (const site of refused) unplan(plan, site)
		}
	}

	// what a definition is written with: what a key naming it, a marker on it
	// or a key naming its module chooses, else as the build's own options say
	private strategyOf(
		module: SourceModule,
		site: Span
	): ResolvedStrategy | KeyConflict {
		let declarations = this.declarationsByModule.get(module)
		if (!declarations) {
			declarations = declarationsOf(module)
			this.declarationsByModule.set(module, declarations)
		}
		const declaration = declarations.find(declared => contains(declared, site))
		// the innermost marker over it, unless it names no strategy
		let marked: StrategyMark | undefined
		for (const mark of module.strategyMarks) {
			if (
				contains(mark.node, site) &&
				this.strategies.has(mark.name) &&
				(!marked || contains(marked.node, mark.node))
			)
				marked = mark
		}
		return this.strategies.strategyOf(
			module.id,
			declaration?.names ?? [],
			marked?.name
		)
	}

	private optimizeOf(module: SourceModule, site: Span): Optimization {
		const strategy = this.strategyOf(module, site)
		// two keys that tie fail the build, which writes it as it would without them
		return isKeyConflict(strategy) ?
				this.strategies.defaultOptimize
			:	strategy.optimize
	}

	// what each of a module's definitions is written for. Sites creating one
	// Type create one validator, as arktype returns one Type for them, so each
	// is written as the fastest of them is
	private optimizesOf(
		module: SourceModule,
		sites: readonly Site[]
	): Map<Site, Optimization> {
		const optimizeBySite = new Map<Site, Optimization>()
		if (!this.choosesIn(module)) {
			for (const site of sites)
				optimizeBySite.set(site, this.strategies.defaultOptimize)
			return optimizeBySite
		}
		for (const site of sites) {
			if (site.status === "accepted")
				optimizeBySite.set(site, this.optimizeOf(module, site))
		}
		if (new Set(optimizeBySite.values()).size < 2) return optimizeBySite
		const compiled = new Set<unknown>()
		for (let found = true; found;) {
			found = false
			for (const [site, optimize] of optimizeBySite) {
				const roots = rootsIn(site.value)
				if (optimize === "speed") for (const root of roots) compiled.add(root)
				else if (roots.some(root => compiled.has(root))) {
					optimizeBySite.set(site, "speed")
					found = true
				}
			}
		}
		return optimizeBySite
	}

	// says of each site what it's written with, where a key chooses for any
	// module or a marker for one of its own, and reports what one chooses that
	// it can't:
	// nothing, as a key naming no declaration does, or what another as specific
	// chooses otherwise, or how arktype creates an island's Type
	private chooseStrategies(module: SourceModule, sites: Site[]): Diagnostic[] {
		const result = module.strayStrategyMarkers.map(marker =>
			this.diagnostic(
				module,
				marker,
				"unsupported",
				strayStrategyMarkerMessage,
				[],
				strategyMarkerHint
			)
		)
		if (!this.choosesIn(module)) {
			// where schemas chooses for any module, each site says what it's
			// written with, so a key that was meant to match one shows it doesn't
			if (this.strategies.keys.length) {
				const { default: unchosen, defaultOptimize } = this.strategies
				for (const site of sites) {
					if (site.status === "accepted")
						site.strategy = writeStrategyLabel(unchosen, defaultOptimize)
				}
			}
			return result
		}
		for (const mark of module.strategyMarks) {
			if (!this.strategies.has(mark.name)) {
				result.push(
					this.diagnostic(
						module,
						mark.comment,
						"unsupported",
						writeUnknownStrategyMessage(
							`\`// ${strategyMarker}${mark.name && ` ${mark.name}`}\``,
							mark.name,
							this.strategies.names
						),
						[],
						false
					)
				)
			} else if (!sites.some(site => contains(mark.node, site))) {
				result.push(
					this.diagnostic(
						module,
						mark.comment,
						"unsupported",
						strayStrategyMarkerMessage,
						[],
						strategyMarkerHint
					)
				)
			}
		}
		const declarations = declarationsOf(module).filter(declaration =>
			sites.some(site => contains(declaration, site))
		)
		for (const key of this.strategies.keysOf(module.id)) {
			if (
				key.declaration === undefined ||
				// a glob names the declaration in whichever of its modules has it
				key.isGlob ||
				declarations.some(({ names }) => names.includes(key.declaration!))
			)
				continue
			result.push(
				this.diagnostic(
					module,
					{ start: 0, end: 0 },
					"unsupported",
					writeUnnamedDeclarationMessage(
						key,
						nearestTo(
							key.declaration,
							declarations.flatMap(({ names }) => names)
						)
					),
					[],
					unnamedDeclarationHint
				)
			)
		}
		const optimizeBySite = this.optimizesOf(module, sites)
		const conflicts = new Set<string>()
		for (const site of sites) {
			const strategy = this.strategyOf(module, site)
			if (isKeyConflict(strategy)) {
				const message = writeKeyConflictMessage(strategy, module.path)
				if (conflicts.has(message)) continue
				conflicts.add(message)
				result.push(
					this.diagnostic(
						module,
						site,
						"unsupported",
						message,
						[],
						keyConflictHint
					)
				)
			} else if (site.status === "accepted") {
				site.strategy = writeStrategyLabel(
					strategy,
					optimizeBySite.get(site) ?? strategy.optimize
				)
			} else if (site.status === "island" && strategy.isOwn) {
				result.push(
					this.diagnostic(
						module,
						site,
						"unsupported",
						writeIslandStrategyMessage(strategy.by!),
						[],
						islandStrategyHint
					)
				)
			}
		}
		return result
	}

	private writesForSize(module: SourceModule): boolean {
		if (!this.choosesIn(module)) return this.standalone.optimize === "size"
		const { sites } = this.analysisOf(module)
		return [...this.optimizesOf(module, sites).values()].includes("size")
	}

	// whether any validator of a program is written for size, as its own
	// options or a key or marker choosing for one says
	private sizesIn({ planned, precompiled }: ProgramPlan): boolean {
		return (
			this.standalone.optimize === "size" ||
			precompiled.some(id => {
				const { module, folded } = planned.get(id)!
				return (
					this.choosesIn(module) &&
					[...this.optimizesOf(module, folded as Site[]).values()].includes(
						"size"
					)
				)
			})
		)
	}

	// each key of schemas that chooses for a definition of a module, which
	// --check tells from one that chooses for none
	choosingKeysOf(id: string, sites: readonly Span[]): string[] {
		const module = this.graph.moduleOf(id)
		if (this.mode !== "standalone" || !(module instanceof SourceModule))
			return []
		const declarations = declarationsOf(module)
		return this.strategies
			.keysOf(id)
			.filter(key =>
				key.declaration === undefined ?
					sites.length > 0
				:	declarations.some(
						declaration =>
							declaration.names.includes(key.declaration!) &&
							sites.some(site => contains(declaration, site))
					)
			)
			.map(key => key.key)
	}

	// whether a key or marker chooses for any of a module's definitions
	private choosesIn(module: SourceModule): boolean {
		return (
			this.mode === "standalone" &&
			(module.strategyMarks.length > 0 ||
				this.strategies.keysOf(module.id).length > 0)
		)
	}

	// the module's exports by how each is written
	private writesOf(
		module: SourceModule,
		sites: readonly Site[],
		{ namesBySite, exportsByName }: PlannedSites,
		bakes: readonly ImportedBake[]
	): StrategyWrite[] {
		const optimizeBySite = this.optimizesOf(module, sites)
		const namesByOptimize = new Map<Optimization, string[]>()
		const add = (optimize: Optimization, name: string) => {
			const names = namesByOptimize.get(optimize)
			if (names) names.push(name)
			else namesByOptimize.set(optimize, [name])
		}
		const own = this.strategies.defaultOptimize
		for (const [site, name] of namesBySite)
			if (name in exportsByName) add(optimizeBySite.get(site) ?? own, name)
		// what a read of an import bakes is written as the build's own are
		for (const bake of bakes)
			if (bake.name in exportsByName) add(own, bake.name)
		return [...namesByOptimize].map(([optimize, names]) => ({
			optimize,
			strategy: optimize === own ? "" : optimize,
			names
		}))
	}

	private foldSite(
		site: Site,
		name: string,
		factory: SiteFactory | undefined,
		folding: Folding
	): void {
		const { module, s, prefix, validators, configured } = folding
		// a folded factory may call a function it shares, passing its index
		const [exported, index] = validators.folds[name] ?? [name]
		// e.g. a size build's validator, created where it's read
		const created = validators.calls[name]
		const local =
			created ?
				`/* @__PURE__ */ ${prefix}_${created[0]}(${created
					.slice(1)
					// but for what names a Type that's interned
					.map(read => (read[0] === '"' ? read : `${prefix}_${read}`))
					.join(", ")})`
			:	prefix + exported
		if (!folding.imported.has(exported)) {
			folding.imported.add(exported)
			importFolded(site, exported, local, created, folding)
		}
		const isValue = !!created || validators.values.includes(name)
		// a value's site reads only the inputs arktype's could throw reading
		const inputs =
			factory?.inputs.filter(
				input =>
					!isValue ||
					!factory.inert.includes(input) ||
					factory.cellInputs.includes(input)
			) ?? []
		for (const [specifier, name, local] of factory?.imports ?? []) {
			if (inputs.includes(local))
				(folding.inputImports[specifier] ??= {})[name] = local
		}
		folding.kept.push(...(factory?.spans ?? []))
		// a value's inputs evaluate in place, and a factory may ignore its own
		const readerOf =
			!isValue && !!factory?.bindings.length ?
				(folding.readsPassedBy ??= passedReaderOf(() =>
					this.inline ?
						this.inlinedModuleOf(folding.specifier, validators.code).program
					:	parseValidators(validators.code)
				))
			:	undefined
		for (const [input, binding] of factory?.bindings ?? []) {
			folding.passed.push(binding)
			if (!readerOf) continue
			// its params hold what it keeps in place ahead of its inputs
			const reads = inputs.flatMap((read, i) =>
				read === input ? readerOf(exported, factory!.spans.length + i) : []
			)
			if (
				reads.includes("any") ||
				(reads.includes("off") && factory!.readsMembers.includes(input))
			)
				folding.read.push(binding)
		}
		// droppable with its variable unless it throws or checks; a function's
		// only where it fixes no config and reads nothing
		const isPure =
			!site.parseError &&
			!site.introspection?.thrown &&
			!folding.checking.has(name) &&
			(site.declarationStart !== undefined ||
				(site.initializes &&
					configured === false &&
					!factory?.spans.length &&
					!inputs.length))
		if (isPure && site.declarationStart !== undefined)
			folding.fixedAt = Math.min(folding.fixedAt, site.declarationStart)
		const call = `${isPure ? "/* @__PURE__ */ " : ""}${
			this.shadow ?
				this.shadowCallOf(site, module, factory, local, index, prefix)
			:	`${local}(${index ?? ""}`
		}`
		if (isValue && factory?.holdsCells)
			this.foldHeldSite(site, local, inputs, isPure, factory, folding)
		else if (!factory?.spans.length && !inputs.length)
			s.overwrite(site.start, site.end, isValue ? local : `${call})`)
		else {
			spliceSite(
				s,
				site,
				factory?.spans ?? [],
				inputs,
				isValue ? "("
				: index === undefined && !this.shadow ? call
				: `${call}, `,
				isValue ? `, ${local})` : ")"
			)
		}
	}

	// a bundle reading the validator reads what sets the cells it reads, dropping
	// both where nothing does; what else the site reads is read but not checked
	private foldHeldSite(
		site: Site,
		local: string,
		inputs: string[],
		isPure: boolean,
		factory: SiteFactory,
		{ s, prefix, modules, imports, cells }: Folding
	): void {
		const pure = isPure ? "/* @__PURE__ */ " : ""
		modules[heldSpecifier] = heldModule
		imports[heldSpecifier] = { held: `${prefix}held` }
		const wrappers = factory.spans.map((_, i): [string, string] => {
			const param = factory.params[i]
			if (param.kind === "input") {
				return param.reads.some(([, value]) => holdsCell(value, cells)) ?
						["", ""]
					:	["[", "]"]
			}
			const cell =
				param.kind === "function" ? cells!.byHole.get(param.value) : undefined
			if (!cell) return ["[", "]"]
			const setter = `${prefix}${cellSetterOf(cell)}`
			;(imports[cellSpecifierOf(cell)] ??= {})[cellSetterOf(cell)] = setter
			return [`${pure}${setter}(`, ")"]
		})
		spliceSite(
			s,
			site,
			factory.spans,
			inputs.map(input =>
				factory.cellInputs.includes(input) ? input : `[${input}]`
			),
			`${pure}${prefix}held(${local}, `,
			")",
			wrappers
		)
	}

	// a shadow build loads its comparer first, beside whichever runtime is imported
	private replaceArktypeImports(
		module: SourceModule,
		s: MagicString,
		prefix: string,
		folded: Site[],
		kept: Span[]
	): ReadonlySet<Node> {
		if (this.shadow) {
			if (folded.length) {
				s.prependLeft(
					firstStatementOf(module.program).start,
					this.shadowContract ?
						`import { shadowUnder as ${prefix}shadowUnder } from "@ark/aot/shadow"\nfunction ${prefix}shadow(...args) { return ${prefix}shadowUnder(${this.shadowContract}, ...args) }\n`
					:	`import { shadow as ${prefix}shadow } from "@ark/aot/shadow"\n`
				)
			}
			return new Set()
		}
		// linkIslands leaves configure()'s import to the runtime
		const linked = module.islands.filter(
			island =>
				!this.configureCallsOf(module).some(call => contains(island, call))
		)
		pruneArktypeReexports(module, s, name => name in arktypeRuntime)
		return pruneArktypeImports(
			module,
			[...folded, ...linked],
			kept,
			s,
			({ local }, isRead) => {
				const binding = module.scopes.bindingsById.get(local)!
				// one nothing reads fails to link only by a name arktype/runtime
				// lacks, however a barrel renames it, and is followed only where the
				// precompiler resolves it, as a bundler asked answers each import
				const target =
					isRead ? this.graph.importOf(binding, module)
					: this.graph.resolvesLocally(binding, module) ?
						this.graph.importOf(binding, module)
					:	undefined
				return (
					target?.kind === "arktypeNamespace" ||
					(target?.kind === "arktype" &&
						(isRead || !(target.name in arktypeRuntime)))
				)
			}
		)
	}

	// arktype receives each span through a parameter, evaluated once
	private shadowCallOf(
		site: Site,
		module: SourceModule,
		factory: SiteFactory | undefined,
		local: string,
		index: number | undefined,
		prefix: string
	): string {
		const spans = factory?.spans ?? []
		const callbacks: number[] = []
		const proved: number[] = []
		for (const [i, param] of (factory?.params ?? []).entries()) {
			if (param.kind !== "function") continue
			callbacks.push(i)
			if (
				readsOnlyData.has(param.value as Fn) ||
				returnsReports.has(param.value as Fn)
			)
				proved.push(i)
		}
		const parameterSpans = [
			...spans.map((span, i): [Reference, number] => [span, i]),
			...(factory?.repeats ?? []).filter(
				([repeat]) => !spans.some(span => contains(span, repeat))
			)
		].sort(([l], [r]) => l.start - r.start)
		let original = ""
		let start = site.start
		for (const [span, i] of parameterSpans) {
			// `{ address }` keeps its key as `{ address: $arkh0 }`
			original += `${module.textOf({ start, end: span.start })}${span.isShorthand ? `${module.textOf(span)}: ` : ""}${prefix}h${i}`
			start = span.end
		}
		original += module.textOf({ start, end: site.end })
		const params = spans.map((_, i) => `${prefix}h${i}`)
		const create = index === undefined ? local : `${local}.bind(null, ${index})`
		return `${prefix}shadow(${JSON.stringify(`${module.positionOf(site)}  ${module.snippetOf(site)}`)}, ${create}, (${params.join(", ")}) => (${original}), [${callbacks.join(", ")}], [${proved.join(", ")}]`
	}

	// an arktype import that arktype/runtime lacks fails to link
	private checkRuntimeImports(
		module: SourceModule,
		sites: Site[],
		kept: readonly Span[],
		diagnostics: Diagnostic[]
	): void {
		const spans = [...sites, ...module.islands]
		for (const statement of module.program.body) {
			if (
				statement.type !== "ImportDeclaration" ||
				statement.source.value !== "arktype" ||
				statement.importKind === "type"
			)
				continue
			for (const specifier of statement.specifiers) {
				if (
					specifier.type !== "ImportSpecifier" ||
					specifier.importKind === "type" ||
					exportNameOf(specifier.imported) in arktypeRuntime ||
					// reported at each call
					exportNameOf(specifier.imported) in errorReaders
				)
					continue
				const read = module.scopes.bindingsById
					.get(specifier.local)
					?.references.find(({ id }) => !isErased(id, spans, kept))
				if (!read) continue
				// reported by the analysis as used outside a site, reported once here
				const outside = `\`${specifier.local.name}\` is used outside a precompiled site`
				for (let i = diagnostics.length - 1; i >= 0; i--)
					if (diagnostics[i].message === outside) diagnostics.splice(i, 1)
				diagnostics.push(
					this.diagnostic(
						module,
						read.id,
						"R4",
						writeUnexportedRuntimeMessage(module.textOf(read.id)),
						[],
						runtimeImportHint
					)
				)
			}
		}
	}

	// only another module's export can be a mock
	private mockableHelpersOf(site: Site, module: SourceModule): Helper[] {
		return this.checkHelpers ?
				site.helpers.filter(helper => helper.file !== module.id)
			:	[]
	}

	// throws for what the build can't key, refusing the site
	private assertKeyable(site: Site): void {
		if (site.status !== "accepted" || !isFoldable(site.value)) return
		keyOf(site.value)
		for (const [node] of site.defaultChecks) keyOf(node.in as BaseRoot)
	}

	// e.g. a narrow an intersection reduced to `never` dropped
	private droppedHolesOf(site: Site): Set<unknown> {
		const dropped = new Set<unknown>()
		// a Scope or Generic holds its definitions, not what they reduce to
		const value = site.introspection?.type ?? site.value
		if (!hasArkKind(value, "root") && !hasArkKind(value, "module"))
			return dropped
		const held = [
			...keyOf(value)[1],
			...site.defaultChecks.flatMap(
				([node]) => traversalKeyOf(node.in as BaseRoot)[1]
			)
		]
		// e.g. a Standard Schema's morph, holding its validate
		if (
			held.some(
				value =>
					typeof value === "function" && !this.interpreter.standIns.has(value)
			)
		)
			return dropped
		for (const hole of [...site.holes, ...site.called]) {
			if (hole.kind === "function" && !held.includes(hole.value))
				dropped.add(hole.value)
		}
		return dropped
	}

	private factoryOf(
		site: Site,
		module: SourceModule,
		reasons: string[],
		prefix: string,
		cells: HoleCells | undefined
	): SiteFactory | undefined {
		const created = createdBy(site)
		if (!created) return
		const [, holes] = keyOf(created)
		const dropped = this.droppedHolesOf(site)
		const helpers = this.mockableHelpersOf(site, module)
		if (
			!holes.length &&
			!site.inputs.length &&
			!site.defaultChecks.length &&
			!site.progress &&
			// one its module creates in place is always the same
			!site.references.some(
				reference => dropped.has(reference.value) && !reference.isOwnHole
			) &&
			!helpers.length
		)
			return
		// a default's check reads functions the value may drop
		const held = [
			...new Set([
				...holes,
				...site.defaultChecks.flatMap(
					([node]) => traversalKeyOf(node.in as BaseRoot)[1]
				)
			])
		]
		const factory = emptyFactory()
		const passed = this.receiveReferences(
			site,
			module,
			held,
			dropped,
			factory,
			reasons,
			cells
		)
		this.receiveInputs(site, module, prefix, passed, factory, reasons, cells)
		for (const helper of helpers)
			this.receiveHelper(helper, site, module, prefix, factory, reasons)
		if (site.progress) {
			factory.inputs.push(`${prefix}m`)
			factory.params.push({
				kind: "progress",
				label: site.progress[1],
				at: site.progress[0]
			})
		}
		return factory
	}

	// what a Scope's definitions hold for arktype to call as an alias resolves,
	// so not yet known as called
	private thunksOf(site: Site): unknown[] {
		if (!hasArkKind(site.value, "scope")) return []
		return thunksIn(this.interpreter.definitionsByScope.get(site.value))
	}

	private receiveReferences(
		site: Site,
		module: SourceModule,
		held: unknown[],
		dropped: ReadonlySet<unknown>,
		factory: SiteFactory,
		reasons: string[],
		cells: HoleCells | undefined
	): Set<unknown> {
		const holesByValue = new Map(
			[...site.holes, ...site.called].map(hole => [hole.value, hole])
		)
		const read = new Set<unknown>()
		const passed = new Set<unknown>()
		// one value read through two texts is passed through each
		const spansByValue = new Map<unknown, Map<string, number>>()
		// read only to check, passed only if the program can change it
		const unchecked = new Set<unknown>()
		const calledByChecks = new Set(
			site.defaultChecks.flatMap(([node]) => keyOf(node.in as BaseRoot)[1])
		)
		const thunks = this.thunksOf(site)
		for (const reference of site.references) {
			const text = module.snippetOf(reference)
			const hole = holesByValue.get(reference.value)
			// e.g. beside a Standard Schema's morph, where nothing the site reads is dropped
			if (hole && site.called.includes(hole) && !dropped.has(hole.value))
				continue
			// a standalone Scope never calls one, as its key doesn't hold them
			if (hole && !held.includes(hole.value) && thunks.includes(hole.value))
				continue
			// a dropped class decided which branch survived
			if (
				hole &&
				!held.includes(hole.value) &&
				hole.kind !== "class" &&
				!dropped.has(hole.value)
			) {
				reasons.push(
					site.arktypeArguments.some(arg => holdsValidate(arg, hole.value)) ?
						writeUnprecompilableMessage(
							`the Standard Schema holding ${labelOf(module, reference)}`
						)
					:	`${labelOf(module, reference)} is wrapped in a function arktype creates, which a standalone validator can't create yet`
				)
				continue
			}
			const allHoles =
				hole ? [hole.value] : keyOf(reference.value as Foldable)[1]
			for (const value of allHoles) read.add(value)
			const holes = allHoles.filter(
				value => cells?.byHole.get(value)?.text === undefined
			)
			// a Type holding a Standard Schema holds the morph arktype wrapped its
			// validate in, which no site received, so it can't be passed or baked
			if (
				!hole &&
				holes.some(
					value =>
						typeof value === "function" && !this.interpreter.standIns.has(value)
				)
			) {
				reasons.push(
					writeUnprecompilableMessage(`the Standard Schema \`${text}\` holds`)
				)
				continue
			}
			if (
				(site.introspection || (hole && dropped.has(hole.value))) &&
				!holes.some(value => calledByChecks.has(value)) &&
				(hole ? reference.isOwnHole : reference.isCreated || !reference.mustRun)
			) {
				for (const value of holes) unchecked.add(value)
				continue
			}
			// passing what arktype creates in the site would run arktype; its
			// holes are passed where the site names them
			if (!hole && reference.isCreated) continue
			// a Type without holes is written into the site
			if (
				holes.length &&
				this.isIslandValue(
					reference.value,
					site,
					module,
					reference.fixedBy && [reference.fixedBy, module]
				)
			) {
				if (!passed.has(reference.value)) reasons.push(islandValueMessage(text))
				passed.add(reference.value)
				continue
			}
			// a Type read before its site ran throws even where no site sets a cell
			if (
				!holes.length &&
				(!allHoles.length ||
					hole ||
					(reference.binding &&
						this.isBindingSetBefore(reference.binding, site, module)))
			)
				continue
			const spanByText =
				spansByValue.get(reference.value) ?? new Map<string, number>()
			if (spanByText.has(text)) {
				factory.repeats.push([reference, spanByText.get(text)!])
				continue
			}
			if (
				factory.spans.length &&
				reference.start < factory.spans[factory.spans.length - 1].end
			) {
				reasons.push(
					`\`${text}\` is read inside another value its factory receives`
				)
			}
			passed.add(reference.value)
			spansByValue.set(
				reference.value,
				spanByText.set(text, factory.spans.length)
			)
			factory.spans.push(reference)
			factory.holdsCells ||= holes.some(value => isSetCell(value, cells))
			factory.params.push(
				hole ?
					{
						kind: hole.kind as HoleKind,
						label: labelOf(module, reference),
						value: hole.value,
						isOwn: reference.isOwnHole
					}
				:	{
						kind: "input",
						label: text,
						reads: [[[], reference.value]],
						mayBeUnset:
							!reference.binding ||
							!this.isBindingSetBefore(reference.binding, site, module)
					}
			)
		}
		const supplied = new Set<unknown>()
		for (const input of site.inputs) {
			if (input.path.length || !passed.has(input.value))
				this.suppliedHolesOf(input.value, supplied)
		}
		for (const value of held) {
			if (read.has(value) || unchecked.has(value) || supplied.has(value))
				continue
			// arktype's own value, which the emitter handles
			const source = this.interpreter.sourceOf(value)
			if (!source) continue
			const [node, origin] = source
			reasons.push(
				`the site's value holds ${labelOf(origin, node)}, which ${holesByValue.has(value) ? "it reads outside its own source" : "its factory can't receive"}`
			)
		}
		return passed
	}

	private receiveInputs(
		site: Site,
		module: SourceModule,
		prefix: string,
		passed: Set<unknown>,
		factory: SiteFactory,
		reasons: string[],
		cells: HoleCells | undefined
	): void {
		const readsByRoot = new Map<string, Input[]>()
		for (const input of site.inputs) {
			// a Type passed where the site reads it is compared there
			if (!input.path.length && passed.has(input.value)) continue
			const key = `${input.kind} ${input.file} ${input.name}`
			readsByRoot.set(key, [...(readsByRoot.get(key) ?? []), input])
		}
		for (const reads of readsByRoot.values()) {
			const island = reads.find(input =>
				this.isIslandValue(
					input.value,
					site,
					module,
					this.originOf(input, module)
				)
			)
			if (island) {
				reasons.push(islandValueMessage(textOfInput(island)))
				continue
			}
			const passedAs = this.inputExpressionOf(reads[0], site, module, prefix)
			if (typeof passedAs === "string") {
				reasons.push(passedAs)
				continue
			}
			if (reads.some(input => this.readsMemberThrough(input)))
				factory.readsMembers.push(passedAs.expression)
			const isSet = this.isSetBefore(reads[0], site, module)
			receive(factory, passedAs, {
				kind: "input",
				label: passedAs.label,
				reads: reads.map(input => [input.path, input.value]),
				...(this.standalone.checks === "none" &&
					reads.some(input => this.isOffHolder(input)) && {
						isWritable: true
					}),
				mayBeUnset: !isSet
			})
			if (isSet) factory.inert.push(passedAs.expression)
			if (reads.some(input => holdsCell(input.value, cells))) {
				factory.holdsCells = true
				factory.cellInputs.push(passedAs.expression)
			}
		}
	}

	// imported where no cycle runs the module first, or declared above a site its top level runs
	private isSetBefore(input: Input, site: Site, module: SourceModule): boolean {
		return this.isBindingSetBefore(
			input.kind === "local" ? this.bindingsByInput.get(input) : undefined,
			site,
			module
		)
	}

	private isBindingSetBefore(
		binding: Binding | undefined,
		site: Site,
		module: SourceModule
	): boolean {
		if (!binding || binding.kind === "import") return !this.isOnCycle(module)
		return (
			site.declarationStart !== undefined &&
			binding.scope === module.scopes.root &&
			(binding.kind === "var" ||
				binding.kind === "function" ||
				((binding.kind === "const" ||
					binding.kind === "let" ||
					binding.kind === "class") &&
					binding.declaration.end <= site.start))
		)
	}

	private receiveHelper(
		helper: Helper,
		site: Site,
		module: SourceModule,
		prefix: string,
		factory: SiteFactory,
		reasons: string[]
	): void {
		const exporter = this.graph.moduleOf(helper.file) as SourceModule
		const label = `\`${helper.name}\` (${exporter.positionOf(helper)})`
		if (!(helper.name in this.registeredHelpersOf(exporter))) {
			reasons.push(
				`${label} is a static helper its module doesn't export through a binding, so a test driver can't register it`
			)
			return
		}
		const passedAs = this.inputExpressionOf(
			{
				kind: "import",
				file: helper.file,
				name: helper.name,
				path: [],
				value: undefined
			},
			site,
			module,
			prefix
		)
		if (typeof passedAs === "string") {
			reasons.push(passedAs)
			return
		}
		receive(factory, passedAs, {
			kind: "helper",
			label,
			file: exporter.path,
			name: helper.name
		})
	}

	// registered so factories can check against module mocks
	private registerHelpers(module: SourceModule, s: MagicString): void {
		const registered = Object.entries(this.registeredHelpersOf(module))
		if (!registered.length) return
		// leads with an identifier: stripping a type alias drops a ";"
		s.append(
			`\nObject.assign((globalThis[Symbol.for("arktype.helpers")] ??= { __proto__: null }), { ${JSON.stringify(module.path)}: { __proto__: null, ${registered
				.map(([name, local]) => `${JSON.stringify(name)}: ${local}`)
				.join(", ")} } })`
		)
	}

	private registeredHelpersOf(module: SourceModule): Record<string, string> {
		const result: Record<string, string> = {}
		for (const [name, entry] of Object.entries(module.scopes.exportsByName)) {
			if (
				entry.kind !== "binding" ||
				entry.binding.kind === "import" ||
				name === "__proto__"
			)
				continue
			const value = this.interpreter.valueOfBinding(entry.binding, module)
			if (this.standInOf(value)?.kind === "function")
				result[name] = entry.binding.name
		}
		return result
	}

	private standInOf(value: unknown) {
		return hasDomain(value, "object") ?
				this.interpreter.standIns.get(value)
			:	undefined
	}

	// the holes a factory reads from an input, as compareInput does: a Type's,
	// and a literal's functions
	private suppliedHolesOf(
		value: unknown,
		holes: Set<unknown>,
		seen = new Set<unknown>()
	): Set<unknown> {
		if (!hasDomain(value, "object") || seen.has(value)) return holes
		seen.add(value)
		if (
			hasArkKind(value, "root") ||
			hasArkKind(value, "module") ||
			hasArkKind(value, "scope") ||
			hasArkKind(value, "generic")
		)
			for (const hole of keyOf(value)[1]) holes.add(hole)
		else if (typeof value === "function") {
			if (this.standInOf(value)?.kind === "function") holes.add(value)
		} else if (isPlainLiteral(value)) {
			for (const k of Reflect.ownKeys(value))
				this.suppliedHolesOf(Reflect.get(value, k), holes, seen)
		}
		return holes
	}

	// a hole the site's text lacks is named by its declaration
	private sourceNamed(
		message: string,
		site: Site,
		module: SourceModule
	): string {
		return message.replace(holeNamePattern, name => {
			const standIn = this.interpreter.standInsByName.get(name)
			if (!standIn) return name
			const reference = site.references.find(
				reference => this.standInOf(reference.value) === standIn
			)
			return reference ?
					module.snippetOf(reference)
				:	(this.interpreter.nameOf(standIn) ??
						standIn.module.snippetOf(standIn.node))
		})
	}

	// a factory can't receive a runtime island's Type
	private isIslandValue(
		value: unknown,
		site: Site,
		module: SourceModule,
		origin: [Binding, SourceModule] | undefined
	): boolean {
		if (!hasArkKind(value, "root")) return false
		// a binding a site initialized holds that site's Type, not one equal to it
		if (origin && this.isCreatedBy(origin[0], value))
			return isInIsland(origin[0].declaration, origin[1])
		if (
			this.sitesDefining(value, module).some(state =>
				isInIsland(state.node, state.module)
			)
		)
			return true
		// another module's export is read where it's declared
		return site.inputs.some(input => {
			if (input.kind !== "import" || input.value !== value) return false
			const imported = this.graph.moduleOf(input.file!)
			if (!(imported instanceof SourceModule)) return false
			const target = this.graph.exportOf(imported, input.name)
			return (
				(target.kind === "binding" &&
					isInIsland(target.binding.declaration, target.module)) ||
				(target.kind === "expression" && isInIsland(target.node, target.module))
			)
		})
	}

	private originOf(
		input: Input,
		module: SourceModule
	): [Binding, SourceModule] | undefined {
		if (input.path.length) return
		if (input.kind === "local")
			return [this.bindingsByInput.get(input)!, module]
		const imported = this.graph.moduleOf(input.file!)
		if (!(imported instanceof SourceModule)) return
		const target = this.graph.exportOf(imported, input.name)
		return target.kind === "binding" ?
				[target.binding, target.module]
			:	undefined
	}

	private inputExpressionOf(
		input: Input,
		site: Site,
		module: SourceModule,
		prefix: string
	): PassedInput | string {
		const isVisible = (binding: Binding) =>
			![...module.scopes.bindingsById.values()].some(
				other =>
					other !== binding &&
					other.name === binding.name &&
					contains(other.scope.node, site) &&
					contains(binding.scope.node, other.scope.node)
			)
		if (input.kind === "local") {
			const binding = this.bindingsByInput.get(input)!
			return isVisible(binding) ?
					{ expression: binding.name, label: binding.name, binding }
				:	`\`${binding.name}\` (${module.positionOf(binding.id)}) is shadowed where the site is written, so its factory can't receive it`
		}
		let namespace: PassedInput | undefined
		const importing: PassedInput[] = []
		for (const binding of module.scopes.bindingsById.values()) {
			if (
				binding.kind !== "import" ||
				!isVisible(binding) ||
				!this.isKept(binding.declaration.parent!, module)
			)
				continue
			const target = this.graph.importOf(binding, module)
			if (target.kind === "namespace" && target.module.id === input.file) {
				const expression = appendStringifiedKey(binding.name, input.name)
				namespace = { expression, label: expression, binding }
			} else if (
				(target.kind === "json" &&
					target.id === input.file &&
					(target.name ?? "default") === input.name) ||
				((target.kind === "binding" || target.kind === "expression") &&
					target.module.id === input.file &&
					(target.name ?? "default") === input.name)
			) {
				importing.push({
					expression: binding.name,
					label: binding.name,
					binding
				})
			}
		}
		// the binding the site names, where another imports the value too, as
		// through a re-export, so a mock of what the site reads reaches it
		if (importing.length) {
			return (
				importing.find(({ binding }) =>
					binding!.references.some(({ id }) => contains(site, id))
				) ?? importing[0]
			)
		}
		if (namespace) return namespace
		// e.g. `h` imported where a cycle can run this before h.ts
		if (
			!module.program.body.some(
				statement =>
					this.isKept(statement, module) &&
					this.graph.host.resolve(statement.source.value, module.id) ===
						input.file
			) &&
			this.isOnCycle(module)
		)
			return `importing \`${input.name}\` from ${this.graph.pathOf(input.file!)} here could run it earlier than the program does, as ${module.path} is on an import cycle`
		const specifier = specifierOf(module.id, input.file!)
		const local = `${prefix}i${hashOf(`${specifier} ${input.name}`)}`
		return {
			expression: local,
			label: input.name,
			imported: [specifier, input.name, local]
		}
	}

	private refusal(
		module: SourceModule,
		site: Site,
		rule: "R1" | "R2" | "unsupported",
		reasons = site.reasons,
		// why it's refused, whose innermost value the hint names
		dynamic?: DynamicValue,
		// the site's expression, read for what an island of it would compose
		node?: Node
	): Diagnostic {
		const keyed = keyedMethodOf(site)
		const hint =
			keyed && rule === "unsupported" ?
				writeKeyedHint(module.snippetOf(site), this.keyHoldingOf(site, module))
			:	(configuredHintOf(reasons) ??
				(rule === "R1" && dynamic ?
					writeStaticHint(innermostSnippetOf(dynamic, site, module))
				:	undefined))
		return this.diagnostic(
			module,
			site,
			rule,
			`${module.snippetOf(site)} ${rule === "unsupported" ? "can't be precompiled yet" : "cannot be precompiled"}`,
			reasons.map(reason => this.sourceNamed(reason, site, module)),
			this.composedHintOf(hint, node, module) ?? hint
		)
	}

	// the hint for a refused definition composing other Types: where one of
	// them is refused, its report is the one to act on, and where the build
	// precompiles them, marking this one would hand arktype their validators
	private composedHintOf(
		hint: string | undefined,
		node: Node | undefined,
		module: SourceModule
	): string | undefined {
		if (!node) return
		let composes = false
		let refused = false
		walk(node, child => {
			if (refused) return false
			if (child.type !== "Identifier") return true
			const reference = module.scopes.byId.get(child)
			const binding = reference?.binding
			if (
				!binding ||
				contains(node, binding.id) ||
				this.graph.arkExportOf(reference, module)
			)
				return true
			const kind = this.graph.kindOf(child, module)
			if (!isArk(kind) && !mayReturnArk(kind)) return true
			composes = true
			// e.g. `User` in `type({ user: User })`, itself refused
			refused = isArk(kind) && this.isRefusedDefinition(binding, module)
			return true
		})
		return (
			refused ? composedRefusalHint
			: composes && hint?.includes("// @ark-runtime") ?
				writeComposedRuntimeHint(hint)
			:	undefined
		)
	}

	// e.g. `plan` for `const Plan = T.default("free")` read as `{ plan: Plan }`
	private keyHoldingOf(site: Site, module: SourceModule): string | undefined {
		let key: string | undefined
		walk(module.program, node => {
			if (key !== undefined) return false
			if (
				node.type !== "VariableDeclarator" ||
				node.init?.start !== site.start ||
				node.init.end !== site.end
			)
				return true
			const property = module.scopes.bindingsById
				.get(node.id)
				?.references.find(
					({ id }) => id.parent?.type === "Property" && id.parent.value === id
				)?.id.parent
			if (property?.type === "Property" && !property.computed)
				key = module.snippetOf(property.key)
			return false
		})
		return key
	}

	// so returned sites agree with diagnostics
	private refuseWritten(
		module: SourceModule,
		site: Site,
		reasons: string[]
	): Diagnostic {
		const diagnostic = this.refusal(
			module,
			site,
			reasons.some(isUnstaticHelperReason) ? "R1" : "unsupported",
			reasons
		)
		refuse(site, reasons)
		return diagnostic
	}

	private refuseThrown(
		module: SourceModule,
		site: Site,
		e: unknown
	): Diagnostic {
		refuse(site, reasonsOf(e))
		return this.refusal(
			module,
			site,
			"R1",
			site.reasons,
			e instanceof DynamicValue ? e : undefined
		)
	}

	// a factory compares by definition, which misses what calls return
	private incomparableReasonsOf(site: Site, module: SourceModule): string[] {
		const reads: [value: unknown, text: string][] = [
			...site.references
				.filter(reference => !reference.fixedBy)
				.map((reference): [unknown, string] => [
					reference.value,
					module.snippetOf(reference)
				]),
			...site.inputs
				.filter(
					input =>
						input.kind === "import" ||
						input.path.length ||
						!this.isCreatedBy(this.bindingsByInput.get(input), input.value)
				)
				.map((input): [unknown, string] => [input.value, textOfInput(input)])
		]
		const result: string[] = []
		const seen = new Set<unknown>()
		for (const [value, text] of reads) {
			if (seen.has(value)) continue
			seen.add(value)
			if (!isFoldable(value)) continue
			const [, holes, refusal, thunks] = keyOf(value)
			if (refusal) {
				result.push(
					`\`${appendPath(text, refusal[0])}\` ${refusal[1]}, so a factory can't compare it`
				)
				continue
			}
			// e.g. `aAndB: () => $.type("a&b")`
			const resolved = thunks.find(([scope, alias]) =>
				site.aliases.some(
					([resolvedScope, resolvedAlias]) =>
						resolvedScope === scope && resolvedAlias === alias
				)
			)
			if (resolved) {
				result.push(
					`\`${appendPath(text, resolved[2])}\`'s alias \`${resolved[1]}\` is a thunk the site resolves, so a factory can't compare what it returns`
				)
				continue
			}
			for (const hole of holes) {
				const standIn = this.standInOf(hole)
				if (
					standIn &&
					(site.calls.includes(standIn) ||
						this.interpreter.calledDefining(value, standIn)) &&
					!(
						hasArkKind(value, "root") && !this.resolvesCaller(value, hole, site)
					)
				) {
					result.push(
						`arktype calls ${this.interpreter.labelOf(standIn)} while defining what \`${hasArkKind(value, "root") ? appendPath(text, "$") : text}\` creates, so a factory can't compare it`
					)
					break
				}
			}
		}
		return result
	}

	// only a resolved Scope alias can hold a call's result unchecked
	private resolvesCaller(type: BaseRoot, hole: unknown, site: Site): boolean {
		if (traversalKeyOf(type)[1].includes(hole)) return false
		const holders = Object.keys(type.$.aliases).filter(alias =>
			this.interpreter.holesIn(type.$.aliases[alias]).has(hole)
		)
		return (
			!holders.length ||
			site.aliases.some(([$, alias]) => $ === type.$ && holders.includes(alias))
		)
	}

	// errors and mutatesInput a Scope configures must match the build's
	private configuredReasonsOf(site: Site): string[] {
		const value = createdBy(site)
		if (this.mode !== "standalone" || !value) return []
		const roots =
			hasArkKind(value, "scope") ? exportedRootsOf(value) : rootsIn(value)
		const builtErrors = this.errors ?? "all"
		const errors = roots
			.map(root => root.$.config.errors)
			.find(
				errors =>
					errors !== undefined &&
					errors !== builtErrors &&
					errors !== $ark.config.errors
			)
		const builtMutatesInput = this.mutatesInput ?? false
		const mutatesInput = roots
			.map(root => root.$.config.mutatesInput)
			.find(
				mutatesInput =>
					mutatesInput !== undefined &&
					mutatesInput !== builtMutatesInput &&
					mutatesInput !== $ark.config.mutatesInput
			)
		const result: string[] = []
		if (errors) result.push(writeErrorsMismatchMessage(errors, builtErrors))
		if (mutatesInput !== undefined) {
			result.push(
				writeMutatesInputMismatchMessage(mutatesInput, builtMutatesInput)
			)
		}
		return result
	}

	private unsupportedReasonsOf(site: Site, module: SourceModule): string[] {
		const keyed = keyedMethodOf(site)
		const result =
			site.parseError || isFoldable(site.value) || site.introspection ? []
			: keyed ?
				[
					`.${keyed}() gives the definition of an object's key, not a Type, so it's precompiled where an object holds it`
				]
			:	["its value is not a Type, Module, Scope, Generic or TypedFn"]
		if (result.length && site.unavailableRead && !keyed) {
			result.push(
				`it reads \`${site.unavailableRead}\`, which a standalone validator lacks`
			)
		}
		// a thrower checks nothing, though the error can depend on any read
		for (const hole of site.holes) {
			const isReceived = !hole.isCalledAtDefinition && hole.kind !== "opaque"
			if (isReceived && !site.parseError) continue
			const holeModule = this.graph.moduleOf(hole.file) as SourceModule
			const label = labelOf(holeModule, hole)
			if (hole.isCalledAtDefinition) result.push(`arktype calls ${label}`)
			else if (hole.kind !== "opaque")
				result.push(`${label} is read by a definition that throws a ParseError`)
			else {
				const dynamic = this.standInOf(hole.value)?.dynamic
				result.push(
					`${label} ${dynamic ? "is not static, so the site holds it" : "is held"} as a Standard Schema, which a standalone validator can't receive yet`,
					...(dynamic ? chainOf(dynamic) : [])
				)
			}
		}
		result.push(...this.incomparableReasonsOf(site, module))
		result.push(...this.configuredReasonsOf(site))
		if (site.parseError) {
			const holes = this.interpreter.holesIn(site.arktypeArguments)
			for (const hole of site.holes) holes.delete(hole.value)
			for (const hole of holes) {
				const standIn = this.standInOf(hole)
				const source = this.interpreter.sourceOf(hole)
				result.push(
					`arktype is passed a value holding ${
						standIn ? this.interpreter.labelOf(standIn)
						: source ? labelOf(source[1], source[0])
						: `\`${String(hole)}\``
					}`
				)
			}
			// a placeholder reached arktype by an unrecorded route
			if (
				!site.holes.length &&
				!holes.size &&
				site.parseError.message.search(holeNamePattern) !== -1
			) {
				result.push(
					"its ParseError prints the name of a function the build knows only by a placeholder"
				)
			}
			for (const input of site.inputs) {
				result.push(
					`\`${textOfInput(input)}\` is ${
						input.kind === "import" ?
							`imported from ${this.graph.pathOf(input.file!)}`
						:	"declared in a function around the site"
					}`
				)
			}
			for (const helper of this.checkHelpers ? site.helpers : []) {
				result.push(
					`it calls the static helper \`${helper.name}\` (${(this.graph.moduleOf(helper.file) as SourceModule).positionOf(helper)})`
				)
			}
		}
		return result
	}

	// reanalyzing would evaluate over values arktype already changed
	private analysisOf(module: SourceModule): ModuleAnalysis {
		const problem =
			this.configuration?.problem &&
			[this.configuration.problem, ...this.configuration.reasons].join("\n")
		if (problem !== this.analyzedProblem) {
			this.analysesByModule = new WeakMap()
			this.analyzedProblem = problem
		}
		let analysis = this.analysesByModule.get(module)
		if (!analysis) {
			this.analyzing.add(module)
			try {
				this.analysesByModule.set(module, (analysis = this._analyze(module)))
			} finally {
				this.analyzing.delete(module)
			}
		}
		return {
			sites: analysis.sites.map(site => ({ ...site })),
			diagnostics: [...analysis.diagnostics],
			dependencies: analysis.dependencies
		}
	}

	private _analyze(module: SourceModule): ModuleAnalysis {
		if (module.parseErrors.length) return this.unparsedAnalysisOf(module)
		const candidates = this.candidatesOf(module)
		const settled: SiteCandidate[] = []
		const settledRangesByFn = new Map<FunctionNode | undefined, Set<string>>()
		const candidatesBySite = new Map<Site, SiteCandidate>()
		const analyzing: Analyzing = {
			module,
			sites: [],
			diagnostics: [],
			configureStart: this.configureStartOf(module)
		}
		const { sites, diagnostics } = analyzing
		this.sitesByAnalyzing.set(module, sites)
		const refusals = new Map<unknown, Node>()
		this.refusalsByModule.set(module, refusals)
		for (const candidate of candidates) {
			let settledRanges = settledRangesByFn.get(candidate.fn)
			if (!settledRanges)
				settledRangesByFn.set(candidate.fn, (settledRanges = new Set()))
			if (isWithin(candidate.state.node, settledRanges)) continue
			try {
				if (!(candidate.isSite ??= this.settle(candidate))) continue
				// settling can move the candidate to a fallback inside it
				const node = candidate.state.node
				settled.push(candidate)
				settledRanges.add(rangeOf(node))
				if (isFolded(candidate, settled, this.interpreter)) continue
				const site = this.finalize(candidate, module)
				if (
					site.status === "rejected" &&
					isFoldable(candidate.state.value) &&
					!hasArkKind(candidate.state.value, "root")
				)
					refusals.set(candidate.state.value, node)
				if (this.mode === "standalone") this.assertKeyable(site)
				const refused = this.refuseAnalyzed(site, candidate, analyzing)
				if (refused) {
					sites.push(refused)
					continue
				}
				sites.push(site)
				candidatesBySite.set(site, candidate)
			} catch (e) {
				const node = candidate.state.node
				// covering what it contains, as a settled site does
				settledRanges.add(rangeOf(node))
				const site = this.siteOf(candidate, module)
				sites.push(site)
				diagnostics.push(this.refuseThrown(module, site, e))
			}
		}
		for (const [site, candidate] of candidatesBySite) {
			try {
				diagnostics.push(...this.diagnosticsOf(site, candidate, module))
			} catch (e) {
				diagnostics.push(this.refuseThrown(module, site, e))
			}
		}
		if (this.mode === "standalone") {
			this.scopeReadsByModule.set(
				module,
				scopeReadsOf(
					module,
					candidates,
					this.holeSpansOf(candidates, module),
					this.graph
				)
			)
			this.refuseStandInsRead(module, sites, diagnostics)
		}
		diagnostics.push(...this.checkConfiguration(module))
		let quiet: FunctionNode[] = []
		if (this.mode === "standalone") {
			quiet = this.quietFunctionsOf(module, sites)
			diagnostics.push(
				...this.checkStandalone(module, candidates, settled),
				...this.checkIslands(module, sites),
				...this.checkDynamicImports(module),
				...this.checkHelperReads(module, sites, quiet)
			)
		}
		// nothing runs what they hold unless the build reports it
		const isQuiet = (span: Span) => quiet.some(fn => contains(fn, span))
		// e.g. `type({ data: item })` in `(item: Type) => type({ data: item })`,
		// evaluated holding `item` as a Standard Schema, which each call replaces
		const holdsParam = (site: Site) => {
			const candidate = candidatesBySite.get(site)
			return !!candidate && !!this.heldParamOf(candidate.state)
		}
		const seenDropped = new Set<string>()
		return {
			sites: sites
				.filter(
					site =>
						!isQuiet(site) || (site.status === "accepted" && !holdsParam(site))
				)
				.sort((l, r) => l.start - r.start),
			diagnostics: diagnostics
				.filter(diagnostic => {
					if (diagnostic.file === module.id && isQuiet(diagnostic)) return false
					if (diagnostic.rule === "dropped-narrow") {
						const key = `${diagnostic.file}:${diagnostic.start}:${diagnostic.end}:${diagnostic.message}`
						if (seenDropped.has(key)) return false
						seenDropped.add(key)
					}
					return true
				})
				.sort((l, r) => l.start - r.start),
			dependencies: this.graph.dependenciesOf(module.id)
		}
	}

	private unparsedAnalysisOf(module: SourceModule): ModuleAnalysis {
		return {
			sites: [],
			diagnostics: module.parseErrors.map(message =>
				this.diagnostic(
					module,
					module.program,
					"syntax",
					`${module.path} cannot be parsed: ${message}`
				)
			),
			dependencies: [module.id]
		}
	}

	// a finalized site the build still refuses: a stand-in passed to code it
	// can't see, or a Type created before configure() runs or under a
	// configuration it can't apply
	private refuseAnalyzed(
		site: Site,
		candidate: SiteCandidate,
		analyzing: Analyzing
	): Site | undefined {
		const { module, diagnostics } = analyzing
		const node = candidate.state.node
		const unseen =
			this.mode === "standalone" &&
			site.status === "accepted" &&
			standInKindOf(candidate.state.value)
		if (
			unseen &&
			this.graph.reachesUnseen(node, module, this.isReadableExport)
		) {
			const reasons = [
				`it's passed to code the build can't see, which may read what a precompiled ${unseen} lacks`
			]
			diagnostics.push(this.refusal(module, site, "unsupported", reasons))
			return refuse(site, reasons)
		}
		if (
			site.status !== "rejected" &&
			!candidate.fn &&
			site.start < analyzing.configureStart
		) {
			const message = `${module.snippetOf(node)} is created while the config module loads, before configure() runs`
			diagnostics.push(this.diagnostic(module, node, "R3", message))
			// cache mode leaves it to arktype, which creates it as the program does
			if (this.mode === "standalone") return refuse(site, [message])
		}
		const configuration = this.configuration
		if (
			configuration?.problem &&
			this.mode === "standalone" &&
			site.status === "accepted"
		) {
			const message = `${module.snippetOf(node)} is created under a configuration the build can't apply`
			const refusal = [
				`${configuration.problem} (${this.graph.pathOf(this.config!)})`,
				...configuration.reasons
			]
			// the module's first such site says why, and the rest point to it
			diagnostics.push(
				this.diagnostic(
					module,
					node,
					"R3",
					message,
					analyzing.unappliedAt ?
						[`for the reasons given at ${analyzing.unappliedAt}`]
					:	refusal,
					analyzing.unappliedAt ? false : configuration.hint
				)
			)
			analyzing.unappliedAt ??= module.positionOf(node)
			return refuse(site, [message, ...refusal])
		}
	}

	// a precompiled Scope or Generic lacks its members, so a rejected site
	// reading it is left to arktype with it
	private refuseStandInsRead(
		module: SourceModule,
		sites: Site[],
		diagnostics: Diagnostic[]
	): Site[] {
		const standIns = new Map<unknown, Site>()
		for (const site of sites) {
			if (site.status === "accepted" && standInKindOf(site.value))
				standIns.set(site.value, site)
		}
		const refused: Site[] = []
		const leave = (
			read: Site,
			reader: Span,
			from: SourceModule,
			name: string
		) => {
			const reasons = [
				`${from.snippetOf(reader)} (${from.positionOf(reader)}) reads \`${name}\` but isn't precompiled, so arktype must define \`${name}\` for it`
			]
			diagnostics.push(
				this.diagnostic(
					module,
					read,
					"unsupported",
					`${module.snippetOf(read)} is left to arktype`,
					reasons,
					false
				)
			)
			refused.push(refuse(read, reasons))
		}
		const readers: Span[] = [
			...sites.filter(site => site.status === "rejected"),
			...(this.scopeReadsByModule.get(module) ?? []).map(([node]) =>
				spanOfScopeRead(node)
			)
		]
		for (const site of readers) {
			for (const [binding, value, isHeld] of this.standInsReachedBy(
				site,
				module,
				sites
			)) {
				const read = standIns.get(value)
				if (read) {
					if (read.status !== "rejected")
						leave(read, site, module, binding.name)
				} else {
					this.reportReplacedRead(
						site,
						module,
						binding.name,
						value,
						isHeld,
						diagnostics
					)
				}
			}
		}
		return refused
	}

	// a refused site reads a Scope or Generic another module precompiles,
	// which that module's answer can't depend on, so the site's own reports it
	private reportReplacedRead(
		site: Span,
		module: SourceModule,
		name: string,
		value: unknown,
		isHeld: boolean,
		diagnostics: Diagnostic[]
	): void {
		const replaced = this.standInSiteOf(value, module)
		if (!replaced) return
		const [source, origin] = replaced
		const message = `${module.snippetOf(site)} reads \`${name}\`, which the build replaced with an object that lacks its members`
		// reported once, as each pass over the module's sites finds it
		if (diagnostics.some(d => d.start === site.start && d.message === message))
			return
		diagnostics.push(
			this.diagnostic(
				module,
				site,
				"unsupported",
				message,
				[
					`\`${name}\` ${isHeld ? "holds" : "is"} ${origin.snippetOf(source)} (${origin.positionOf(source)}), a ${standInKindOf(value)} the build precompiles`
				],
				`Put // @ark-runtime on the line before ${origin.snippetOf(source)}, so arktype defines it at runtime, or build with runtime: "arktype".`,
				"error"
			)
		)
	}

	// the accepted site of another module the reader reaches whose value is
	// the Scope or Generic
	private standInSiteOf(
		value: unknown,
		module: SourceModule
	): [Site, SourceModule] | undefined {
		for (const { module: from } of this.sitesDefining(value, module)) {
			if (from === module || this.analyzing.has(from)) continue
			const site = this.analysisOf(from).sites.find(
				site => site.status === "accepted" && site.value === value
			)
			if (site) return [site, from]
		}
	}

	// the refused site of a module the reader reaches whose value it is
	private refusalOf(
		value: unknown,
		module: SourceModule
	): [Node, SourceModule] | undefined {
		if (!isFoldable(value) || hasArkKind(value, "root")) return
		for (const { module: from } of this.sitesDefining(value, module)) {
			if (!this.analysesByModule.has(from) && !this.analyzing.has(from))
				this.analysisOf(from)
			const node = this.refusalsByModule.get(from)?.get(value)
			if (node) return [node, from]
		}
	}

	// each site of a module the reader reaches evaluated to the value, however
	// the build came to evaluate it first, as an importer's evaluation may
	private sitesDefining(value: unknown, module: SourceModule): SiteState[] {
		const reached = this.graph
			.dependenciesOf(module.id)
			.map(id => this.graph.moduleOf(id))
		return this.interpreter
			.sitesDefining(value)
			.filter(state => reached.includes(state.module))
	}

	// each Scope or Generic a refused site may read, with the binding the site
	// names: the value of each binding referenced inside it, whatever a
	// container it holds holds, and the same through the declarations of the
	// local bindings those read, as `chosen` in `const chosen = flag ? H.alt :
	// H.$` reads `H`, whose value holds both
	private standInsReachedBy(
		site: Span,
		module: SourceModule,
		sites: Site[]
	): [named: Binding, value: unknown, isHeld: boolean][] {
		const result: [Binding, unknown, boolean][] = []
		const bindings = new Set<Binding>()
		const values = new Set<unknown>()
		// the span of a function reached, whose sites a call creates
		const spans: [Span, SourceModule, named?: Binding][] = [[site, module]]
		const visit = (value: unknown, named: Binding, isHeld: boolean) => {
			if (values.has(value)) return
			values.add(value)
			if (standInKindOf(value)) result.push([named, value, isHeld])
			else if (isPlainContainer(value)) {
				for (const key of Reflect.ownKeys(value))
					visit(Reflect.get(value, key), named, true)
			} else if (typeof value === "function") {
				const source = this.interpreter.sourceOf(value)
				if (source) spans.push([source[0], source[1], named])
			}
		}
		// e.g. `ns.held.s` for `import * as ns`, whose exports the binding's value doesn't hold
		const modules = new Set<SourceModule>()
		const visitExports = (exporting: SourceModule, named: Binding) => {
			if (modules.has(exporting)) return
			modules.add(exporting)
			for (const name in exporting.scopes.exportsByName) {
				const target = this.graph.exportOf(exporting, name)
				if (target.kind === "binding" || target.kind === "expression")
					visit(this.interpreter.exportValue(target).value, named, true)
				else if (target.kind === "namespace") visitExports(target.module, named)
			}
			for (const specifier of exporting.scopes.starExports) {
				const target = this.graph.resolve(specifier, exporting)
				if (target instanceof SourceModule) visitExports(target, named)
			}
		}
		while (spans.length) {
			const [span, from, through] = spans.pop()!
			// e.g. `scope(...)` in `const make = () => scope(...)`, for `make().type(...)`
			const sitesWithin =
				from === module ? sites : (
					(this.analysesByModule.get(from)?.sites ??
					(this.analyzing.has(from) ?
						[]
					:	this.analyzeSites(from.source, from.id).sites))
				)
			for (const inner of sitesWithin) {
				if (
					inner.status === "accepted" &&
					inner.start >= span.start &&
					inner.end <= span.end &&
					through
				)
					visit(inner.value, through, true)
			}
			if (from !== module) continue
			for (const { binding, id } of module.scopes.references) {
				if (
					!binding ||
					id.start < span.start ||
					id.end > span.end ||
					bindings.has(binding)
				)
					continue
				bindings.add(binding)
				const named = through ?? binding
				visit(
					this.interpreter.valueOfBinding(binding, module),
					named,
					named !== binding
				)
				if (binding.kind === "import") {
					const target = this.graph.importOf(binding, module)
					if (target.kind === "namespace") visitExports(target.module, named)
				} else if (binding.kind !== "param")
					spans.push([binding.declaration, module, named])
			}
		}
		return result
	}

	// a helper whose calls the build folds, and each function the program
	// reaches only through sites, which run what they read only at build
	private quietFunctionsOf(
		module: SourceModule,
		sites: Site[]
	): FunctionNode[] {
		const quiet: FunctionNode[] = []
		const unread: [FunctionNode, Binding][] = []
		for (const binding of module.scopes.bindingsById.values()) {
			const fn = functionOfBinding(binding, module)
			if (!fn) continue
			if (this.calledParamOf(fn, module)) quiet.push(fn)
			else if (!binding.exportNames.length) unread.push([fn, binding])
		}
		for (let grew = true; grew;) {
			grew = false
			for (const [fn, binding] of unread) {
				if (
					quiet.includes(fn) ||
					!binding.references.every(reference =>
						isReachedOnlyAtBuild(reference.id, sites, quiet)
					)
				)
					continue
				quiet.push(fn)
				grew = true
			}
		}
		return quiet
	}

	// e.g. `[10, 20].map(text)`, which calls text where the build can't fold it
	private checkHelperReads(
		module: SourceModule,
		sites: Site[],
		quiet: FunctionNode[]
	): Diagnostic[] {
		const result: Diagnostic[] = []
		const report = (read: Node, fn: FunctionNode, called: CalledParam) => {
			const name = inferredNameOf(fn)
			result.push(
				this.diagnostic(
					module,
					read,
					"R1",
					`\`${module.snippetOf(read)}\` is read outside a call the build precompiles`,
					[
						`${called.module.snippetOf(called.read)} (${called.module.positionOf(called.read)}) reads \`${called.param.name}\`, a parameter of ${inferredNameOf(called.param.declaration as FunctionNode) || "a function"}, so the build precompiles it at each call to ${name}`
					],
					writeHelperCallHint(name)
				)
			)
		}
		for (const reference of module.scopes.references) {
			const binding = reference.binding
			if (
				!binding ||
				reference.isWrite ||
				(binding.kind !== "import" && !functionOfBinding(binding, module))
			)
				continue
			let read: Node = reference.id
			const [operand, parent] = operatorOf(read)
			const target =
				binding.kind === "import" ?
					this.graph.importOf(binding, module)
				:	undefined
			if (target?.kind === "namespace") {
				if (parent?.type === "MemberExpression" && parent.object === operand)
					read = parent
				// e.g. `Object.values(fields)`, reading each helper it exports
				else if (read.parent?.type !== "ExportSpecifier") {
					const [helper] = this.foldedHelpersOf(target.module)
					if (helper && !isReachedOnlyAtBuild(read, sites, quiet))
						report(read, helper[1], helper[2])
					continue
				}
			}
			const fn = this.graph.functionOf(read, module)
			const called = fn && this.calledParamOf(...fn)
			if (
				called &&
				read.parent?.type !== "ExportSpecifier" &&
				!isReachedOnlyAtBuild(read, sites, quiet)
			)
				report(read, fn[0], called)
		}
		// e.g. `import("./fields.ts")`, whose namespace holds each helper
		walk(module.program, node => {
			const source = loadedSpecifierOf(node)
			const target =
				typeof source === "string" ?
					this.graph.resolve(source, module)
				:	undefined
			const [helper] =
				target instanceof SourceModule ? this.foldedHelpersOf(target) : []
			if (helper && !isReachedOnlyAtBuild(node, sites, quiet))
				report(node, helper[1], helper[2])
			return true
		})
		return result
	}

	// e.g. `text` for `export const text = (max: number) => type(...)`, which
	// an unprecompiled module can't call
	private foldedHelpersOf(
		module: SourceModule,
		seen = new Set<SourceModule>()
	): [name: string, fn: FunctionNode, called: CalledParam][] {
		seen.add(module)
		const result: [string, FunctionNode, CalledParam][] = []
		for (const name in module.scopes.exportsByName) {
			const target = this.graph.exportOf(module, name)
			const fn =
				target.kind === "binding" &&
				functionOfBinding(target.binding, target.module)
			const called = fn && this.calledParamOf(fn, target.module)
			if (called) result.push([name, fn, called])
		}
		for (const specifier of module.scopes.starExports) {
			const target = this.graph.resolve(specifier, module)
			if (!(target instanceof SourceModule) || seen.has(target)) continue
			for (const helper of this.foldedHelpersOf(target, seen)) {
				if (
					helper[0] !== "default" &&
					!(helper[0] in module.scopes.exportsByName)
				)
					result.push(helper)
			}
		}
		return result
	}

	// registered first, so each site runs once however it's reached
	private readsOf(module: SourceModule): SiteRead[] {
		const cached = this.readsByModule.get(module)
		if (cached) return cached
		const reads = findSites(module, this.graph, this.mode === "standalone")
		this.readsByModule.set(module, reads)
		for (const { candidate } of reads) {
			if (candidate && !candidate.callee)
				this.interpreter.sitesByNode.set(candidate.state.node, candidate.state)
		}
		return reads
	}

	// with calls to helpers, which are sites only where the helper needs them
	private readCandidatesOf(module: SourceModule): SiteCandidate[] {
		const cached = this.readCandidatesByModule.get(module)
		if (cached) return cached
		const candidates = filterSites(
			this.readsOf(module),
			module,
			this.interpreter
		)
		this.readCandidatesByModule.set(module, candidates)
		return candidates
	}

	private candidatesOf(module: SourceModule): SiteCandidate[] {
		const cached = this.candidatesByModule.get(module)
		if (cached) return cached
		const candidates = this.readCandidatesOf(module).filter(
			candidate => !candidate.callee || this.foldsCallsTo(candidate)
		)
		this.candidatesByModule.set(module, candidates)
		return candidates
	}

	// a call to a helper is a site where the build folds the helper's calls,
	// and where it composes what the call returns, like `base().or("number")`,
	// which is a site as what composes a Type is, the call running as written
	private foldsCallsTo(call: SiteCandidate): boolean {
		if (!this.calledParamOf(...call.callee!) && !this.composesCall(call))
			return false
		this.interpreter.sitesByNode.set(call.state.node, call.state)
		return true
	}

	// e.g. `base().or("number")` for `base`, but not `base()` alone, nor
	// `getScope().type("a")`, as a Scope or Generic is precompiled only where
	// the build sees each read of it
	private composesCall(candidate: SiteCandidate): boolean {
		const call = operatorOf(candidate.root)[1]
		return (
			call?.type === "CallExpression" &&
			candidate.state.node !== call &&
			contains(candidate.state.node, call) &&
			isOnlyType(this.graph.kindOf(call, candidate.state.module))
		)
	}

	// e.g. `max` in `const text = (max: number) => type(`string <= ${max}`)`,
	// known only at each call, so each is folded
	private calledParamOf(
		fn: FunctionNode,
		module: SourceModule
	): CalledParam | undefined {
		if (this.calledParamsByFn.has(fn)) return this.calledParamsByFn.get(fn)
		// a helper reaching itself is judged by its other reads
		this.calledParamsByFn.set(fn, undefined)
		// a declaration's kind is its binding's
		const binding = bindingOfFunction(fn, module)
		if (
			this.mode !== "standalone" ||
			!staticBodyOf(fn) ||
			// a runtime island, which arktype defines at each call
			module.islands.some(island => contains(fn, island)) ||
			!mayReturnArk(
				binding ?
					this.graph.bindingKindOf(binding, module)
				:	this.graph.kindOf(fn, module)
			)
		)
			return
		let result: CalledParam | undefined
		const candidates = this.readCandidatesOf(module)
		for (const candidate of candidates) {
			if (
				!contains(fn, candidate.state.node) ||
				(candidate.callee && !this.foldsCallsTo(candidate))
			)
				continue
			if (!(candidate.isSite ??= this.settle(candidate))) continue
			const param =
				paramOf(rejectionOf(candidate.state)) ??
				this.heldParamOf(candidate.state)
			if (param) {
				result = { module, read: candidate.state.node, param }
				break
			}
		}
		// e.g. `T.or("null")` in `<t>(T: Type<t>) => T.or("null")`
		walk(fn, node => {
			if (
				result ||
				candidates.some(candidate => contains(candidate.state.node, node))
			)
				return false
			const [read, object, isUnsure] =
				(node.type === "MemberExpression" &&
					!isWriteTarget(node) &&
					this.graph.unavailableReadOf(
						node,
						module,
						this.unsureLackedMembers
					)) ||
				[]
			const id = object && unwrapChain(object)
			const binding =
				id?.type === "Identifier" ?
					module.scopes.byId.get(id)?.binding
				:	undefined
			if (
				typeof read === "string" &&
				isComposingMember(read) &&
				binding?.kind === "param" &&
				binding.declaration === fn &&
				!isInIsland(node, module) &&
				// arktype's own packages are the runtime, as checkStandalone reads them
				!(
					isUnsure &&
					arkPackageName.test(this.graph.packageNameOf(module.id) ?? "")
				)
			)
				result = { module, read: node, param: binding }
			return !result
		})
		this.calledParamsByFn.set(fn, result)
		return result
	}

	// e.g. `item` in `(item: Type) => type({ data: item })`, which the site
	// could hold only as a Standard Schema that isn't a Type, so each call is
	// precompiled with the Type it passes, as one reading a param's value is
	private heldParamOf(state: SiteState): Binding | undefined {
		for (const hole of state.holes) {
			const standIn = this.standInOf(hole)
			if (
				standIn?.kind !== "opaque" ||
				!standIn.dynamic ||
				!this.interpreter.checkedAsSchema(state, standIn)
			)
				continue
			const param = paramOf(standIn.dynamic)
			if (param) return param
		}
	}

	private settle(candidate: SiteCandidate): boolean {
		const type = this.typeEndOf(candidate)
		if (type) {
			candidate.state = type
			candidate.fallbacks = candidate.fallbacks.filter(node =>
				contains(type.node, node)
			)
			this.interpreter.sitesByNode.set(type.node, type)
		}
		while (true) {
			const state = this.interpreter.evaluateSite(candidate.state)
			// reading a member a validator has makes no request
			if (
				candidate.kind === "reference" &&
				!state.requests.length &&
				!state.unavailableReads.length &&
				isMemberRead(state.node, candidate.root)
			)
				return false
			const rejection = rejectionOf(state)
			const fallback = rejection && this.fallbackOf(candidate, rejection)
			if (!fallback) return true
			if (fallback === candidate.root) return false
			candidate.state = createSiteState(fallback, state.module)
			this.interpreter.sitesByNode.set(fallback, candidate.state)
		}
	}

	// e.g. `$.type("b")` in `$.type("b").assert(data)`
	private typeEndOf({ ends, state }: SiteCandidate): SiteState | undefined {
		for (const end of ends) {
			const evaluated = this.interpreter.evaluateSite(
				this.interpreter.sitesByNode.get(end) ??
					createSiteState(end, state.module)
			)
			if (hasArkKind(evaluated.value, "root")) return evaluated
		}
	}

	// e.g. a Type imported from a module that only declares Types, as the
	// site's trace read it
	private isInertRead(
		value: unknown,
		from: SourceModule | undefined,
		module: SourceModule,
		runsFirst: boolean,
		trace: Trace
	): boolean {
		return (
			!!from &&
			!runsFirst &&
			this.interpreter
				.modulesDeclaring(value, trace)
				.every(declaring => declaring === module || declaring === from) &&
			this.isInert(from)
		)
	}

	// imports no values and runs only creations that can't throw
	private isInert(module: SourceModule): boolean {
		const cached = this.inertByModule.get(module)
		if (cached !== undefined) return cached
		this.inertByModule.set(module, false)
		if (importsValues(module)) return false
		const sitesByRange = rangesOf(this.analysisOf(module).sites)
		const result = module.program.body.every(statement =>
			this.isInertStep(statement, sitesByRange)
		)
		this.inertByModule.set(module, result)
		return result
	}

	// e.g. `export const User = type(...)`
	private isInertStep(step: Node, sitesByRange: Map<string, Site>): boolean {
		const isInertValue = (node: Node | null | undefined): boolean => {
			if (!node) return true
			const value = unwrapExpression(node)
			return (
				value.type === "Literal" ||
				(value.type === "TemplateLiteral" && !value.expressions.length) ||
				isFunctionNode(value) ||
				this.isInertSite(sitesByRange.get(rangeOf(value)))
			)
		}
		if (step.type === "VariableDeclarator")
			return step.id.type === "Identifier" && isInertValue(step.init)
		const declaration =
			(
				step.type === "ExportNamedDeclaration" ||
				step.type === "ExportDefaultDeclaration"
			) ?
				step.declaration
			:	step
		if (!declaration) return true
		switch (declaration.type) {
			case "ImportDeclaration":
			case "ExportAllDeclaration":
			case "FunctionDeclaration":
			case "TSTypeAliasDeclaration":
			case "TSInterfaceDeclaration":
			case "TSDeclareFunction":
				return true
			case "ExpressionStatement":
				return !!declaration.directive
			case "VariableDeclaration":
				return declaration.declarations.every(declarator =>
					this.isInertStep(declarator, sitesByRange)
				)
			default:
				return (
					step.type === "ExportDefaultDeclaration" && isInertValue(declaration)
				)
		}
	}

	private isInertSite(site: Site | undefined): boolean {
		return (
			site?.status === "accepted" &&
			!site.parseError &&
			!site.progress &&
			!site.inputs.length &&
			!site.defaultChecks.length &&
			!site.checks
		)
	}

	// e.g. `a.ts` for `User` or `a.User` imported from "./a.ts"
	private importedFromOf(
		node: Node,
		module: SourceModule
	): SourceModule | undefined {
		node = unwrapExpression(node)
		while (node.type === "MemberExpression")
			node = unwrapExpression(node.object)
		const binding = module.scopes.byId.get(node)?.binding
		const declaration = binding?.kind === "import" && binding.declaration.parent
		if (declaration && declaration.type === "ImportDeclaration") {
			const target = this.graph.resolve(declaration.source.value, module)
			if (target instanceof SourceModule) return target
		}
	}

	// a rejected validation leaves its callee or argument as the site
	private fallbackOf(
		candidate: SiteCandidate,
		rejection: DynamicValue
	): Node | undefined {
		const { fallbacks, state } = candidate
		if (rejection.code === "validation") {
			const validation = rejection.node
			if (
				validation.type === "CallExpression" &&
				rejection.module === state.module
			) {
				for (let i = fallbacks.length - 1; i >= 0; i--) {
					if (contains(validation.callee, fallbacks[i]))
						return fallbacks.splice(i)[0]
				}
			}
			return
		}
		const call = state.node
		if (
			call.type !== "CallExpression" ||
			!state.requests.every(
				([node, module]) =>
					module === state.module &&
					call.arguments.some(arg => contains(arg, node))
			)
		)
			return
		const fallback = fallbacks[fallbacks.length - 1]
		if (fallback && !contains(call.callee, fallback)) return fallbacks.pop()
	}

	private siteOf(candidate: SiteCandidate, module: SourceModule): Site {
		const { node } = candidate.state
		const [line, column] = module.lineAndColumnOf(node.start)
		return {
			kind: candidate.kind,
			start: node.start,
			end: node.end,
			line,
			column,
			status: "accepted",
			reasons: [],
			value: undefined,
			roots: [],
			parseError: undefined,
			arktypeArguments: candidate.state.arktypeArguments,
			holes: [],
			called: [],
			calls: [],
			checks: true,
			inputs: [],
			helpers: [],
			references: [],
			definition: undefined,
			defaultChecks: [],
			aliases: [],
			declarationStart: declarationStartOf(node),
			deferred: !isRunAtLoad(node, module),
			initializes: !!initializedOf(node),
			introspection: undefined,
			unavailableRead: undefined,
			progress: undefined
		}
	}

	private finalize(candidate: SiteCandidate, module: SourceModule): Site {
		const { state } = candidate
		const site = this.siteOf(candidate, module)
		if (this.mode === "standalone" && isInIsland(state.node, module)) {
			site.status = "island"
			return site
		}
		const dynamic =
			this.receiveValue(site, state, module) ?? this.writtenElsewhereIn(state)
		if (dynamic) return refuseDynamic(site, dynamic)
		const runsFirst = runsBeforeBody(state.node, module)
		const unreadable = this.receiveReads(site, candidate, module, runsFirst)
		if (unreadable) return refuseDynamic(site, unreadable)
		this.receiveHelpers(site, state, module, runsFirst)
		for (const [binding, declaring, reader] of state.trace.readFirst) {
			if (declaring === module) continue
			const unchecked = this.receiveReadFirst(site, binding, declaring, reader)
			if (unchecked) {
				return refuseDynamic(
					site,
					new DynamicValue(module, state.node, unchecked)
				)
			}
		}
		this.collectReferences(site, state, module, runsFirst)
		return site
	}

	// what the site evaluated to, or why the build refuses it
	private receiveValue(
		site: Site,
		state: SiteState,
		module: SourceModule
	): DynamicValue | undefined {
		const checks = new Set<DefaultCheck>()
		// a thunk alias is a pair and a check a triple
		for (const reached of state.reached) {
			if (isCall(reached)) {
				if (!site.calls.includes(reached.standIn))
					site.calls.push(reached.standIn)
			} else if (isDefaultCheck(reached)) checks.add(reached)
			else if (Array.isArray(reached)) site.aliases.push(reached)
		}
		const dynamic = rejectionOf(state)
		if (dynamic) return dynamic
		if (state.error instanceof ParseError) {
			// e.g. an island's, whose thrower couldn't check what it reads
			if (this.interpreter.parseErrorSites.get(state.error) !== state) {
				return new DynamicValue(
					module,
					state.node,
					`\`${module.snippetOf(state.node)}\` reads a definition that throws a ParseError`
				)
			}
			site.parseError = state.error
		} else {
			site.value = state.value
			site.roots = state.roots
			// arktype checks a default where it first creates its node
			site.defaultChecks = [...checks]
			site.checks = this.interpreter.checksAtCreation(state)
			// e.g. a Generic aliased `define`, whose instantiation is a Type
			if (!isFoldable(state.value))
				site.definition = this.definitionOf(state.node, module)
			if (this.mode === "standalone") {
				site.introspection = state.introspection
				const read = state.unavailableReads.find(
					read => !isOnlyType(this.graph.kindOf(read, module))
				)
				if (read) site.unavailableRead = module.snippetOf(read)
			}
		}
		for (const [value, [read]] of state.readsByValue) {
			const refused = this.refusalOf(value, module)
			if (!refused) continue
			return new DynamicValue(
				module,
				read,
				`\`${module.snippetOf(read)}\` is the ${kindNameOf(value)} at ${refused[1].positionOf(refused[0])}, which the build refuses`
			)
		}
		for (const [binding, declaring] of state.trace.readFirst) {
			if (declaring !== module) continue
			const at = progressOf(binding, module)
			if (at > (site.progress?.[0] ?? 0)) site.progress = [at, binding.name]
		}
	}

	// a value the site read that another module of the program may write,
	// which a module evaluating alone doesn't see
	private writtenElsewhereIn(state: SiteState): DynamicValue | undefined {
		for (const [declaring, holder, depth] of state.trace.holders) {
			const elsewhere = this.graph.elsewhereOf(declaring, holder, depth)
			if (!elsewhere) continue
			const name = holderLabelOf(declaring, holder)
			const why = new DynamicValue(
				elsewhere.module,
				elsewhere.node,
				`${name} ${this.graph.isEscape(elsewhere.node) ? "reaches code the build doesn't follow" : "is written"} at ${elsewhere.module.positionOf(elsewhere.node)}, so its value at the site is not known`
			)
			return declaring === state.module || holder === "default" ?
					why
				:	new DynamicValue(
						state.module,
						state.node,
						`${name} is imported from ${declaring.path}`,
						why
					)
		}
	}

	// the module a read's root is imported from, where the site's module imports it
	private importerOf(
		root: Read["root"],
		module: SourceModule
	): SourceModule | undefined {
		if (root.kind !== "export" || root.importer !== module) return
		const imported = this.graph.moduleOf(root.file)
		return imported instanceof SourceModule ? imported : undefined
	}

	// the site's inputs and holes, or the read that keeps it from having them
	private receiveReads(
		site: Site,
		candidate: SiteCandidate,
		module: SourceModule,
		runsFirst: boolean
	): DynamicValue | undefined {
		const { state } = candidate
		const introspected = site.introspection?.type
		for (const read of state.trace.reads) {
			// introspection needs the Type only where a mock can replace it or it
			// prints a hole's name, which the Type's site sets or holds
			if (
				read.value === introspected &&
				!read.path.length &&
				holeNameIn(site.value) === undefined &&
				!this.checkHelpers &&
				!this.interpreter.isCheckedAtCreation(introspected, state.trace) &&
				this.isInertRead(
					introspected,
					this.importerOf(read.root, module),
					module,
					runsFirst,
					state.trace
				)
			)
				continue
			const input = this.inputOf(read, candidate, module)
			if (input instanceof DynamicValue) return input
			if (!site.inputs.some(existing => isCoveredBy(input, existing)))
				site.inputs.push(input)
		}
		const supplied = new Set<unknown>()
		for (const input of site.inputs) this.suppliedHolesOf(input.value, supplied)
		this.receiveCalls(state, supplied)
		for (const value of state.holes) {
			const isCalled =
				!site.parseError && !isHeld(value, state, this.interpreter)
			const hole = this.holeOf(value, candidate, module, supplied)
			if (!isCalled) {
				if (hole instanceof DynamicValue) return hole
				site.holes.push(hole)
			} else if (!(hole instanceof DynamicValue) && hole.kind === "function")
				site.called.push(hole)
		}
		site.holes.sort((l, r) => l.start - r.start)
	}

	// e.g. `labeled("Id")` in `.configure(labeled("Id"))`, read in place of the
	// functions each call creates
	private receiveCalls(state: SiteState, supplied: Set<unknown>): void {
		for (const value of state.holes) {
			if (
				supplied.has(value) ||
				state.readsByValue.has(value) ||
				!this.standInOf(value)?.closure?.env
			)
				continue
			let supplier: SiteState["calls"][number] | undefined
			for (const call of state.calls) {
				const [node, result, helper, declaring] = call
				if (
					(!supplier || contains(supplier[0], node)) &&
					this.suppliedHolesOf(result, new Set()).has(value) &&
					// only a Type its helper's own site creates holds holes to receive
					this.isTransformed(declaring.id) &&
					!declaring.islands.some(
						island => contains(helper, island) || contains(island, helper)
					) &&
					!this.calledParamOf(helper, declaring)
				)
					supplier = call
			}
			if (!supplier) continue
			state.readsByValue.set(supplier[1], [supplier[0]])
			this.suppliedHolesOf(supplier[1], supplied)
		}
	}

	// each exported function the site read, which a mock can replace
	private receiveHelpers(
		site: Site,
		state: SiteState,
		module: SourceModule,
		runsFirst: boolean
	): void {
		for (const { root, value } of state.trace.exportedFunctions) {
			const standIn = this.interpreter.standIns.get(value as object)
			const node = standIn?.closure?.node
			if (
				root.kind !== "export" ||
				!node ||
				// arktype caches what it called a helper for, so another site's
				// call can decide this one's value, as the site reached its entry
				!(
					this.interpreter.calledIn(state, value) ||
					state.trace.helpers.some(([helper]) => helper === node)
				) ||
				site.helpers.some(
					helper => helper.file === root.file && helper.name === root.name
				)
			)
				continue
			const entry = (this.graph.moduleOf(root.file) as SourceModule).scopes
				.exportsByName[root.name]
			const declaration =
				entry.kind === "binding" ? entry.binding.id
				: entry.kind === "expression" ? entry.node
				: node
			site.helpers.push({
				file: root.file,
				name: root.name,
				start: declaration.start,
				end: declaration.end
			})
			// a bundler can drop the helper's module, or a cycle run the site first
			if (
				!this.checkHelpers &&
				!this.isInertRead(
					value,
					this.importerOf(root, module),
					module,
					runsFirst,
					state.trace
				)
			) {
				site.inputs.push({
					kind: "import",
					file: root.file,
					name: root.name,
					path: [],
					value
				})
			}
		}
	}

	// each read of a value the site's call must still see
	private collectReferences(
		site: Site,
		state: SiteState,
		module: SourceModule,
		runsFirst: boolean
	): void {
		for (const [value, reads] of state.readsByValue) {
			if (
				isDynamic(value) ||
				(!hasArkKind(value, "root") &&
					![...site.holes, ...site.called].some(hole => hole.value === value) &&
					!(isFoldable(value) && keyOf(value)[1].length) &&
					!state.calls.some(([, result]) => result === value))
			)
				continue
			const isImportInput = site.inputs.some(
				input => input.kind === "import" && input.value === value
			)
			for (const node of reads) {
				const read = unwrapExpression(node)
				const isInert = this.isInertRead(
					value,
					this.importedFromOf(node, module),
					module,
					runsFirst,
					state.trace
				)
				site.references.push({
					start: node.start,
					end: node.end,
					value,
					fixedBy: this.fixedByOf(read, value, isImportInput, module),
					isOwnHole: this.interpreter.isOwnHole(node, value, module),
					isInert,
					isCreated: state.requests.some(
						([request, declaring]) =>
							declaring === module && contains(read, request)
					),
					// `"sideEffects": false` lets a bundler drop the declaring module
					mustRun:
						this.interpreter.isCheckedAtCreation(value, state.trace) ||
						(!isInert &&
							this.interpreter
								.modulesDeclaring(value, state.trace)
								.some(declaring => declaring !== module)),
					binding: module.scopes.byId.get(read)?.binding,
					isOneValue: this.isOneValueRead(read, value, module),
					isShorthand:
						node.parent?.type === "Property" &&
						node.parent.shorthand &&
						node.parent.value === node
				})
			}
		}
		site.references.sort((l, r) => l.start - r.start)
	}

	// e.g. `$` in `const $ = scope(…)`
	private fixedByOf(
		read: Node,
		value: unknown,
		isImportInput: boolean,
		module: SourceModule
	): Binding | undefined {
		if (isImportInput || read.type !== "Identifier") return
		const binding = module.scopes.byId.get(read)?.binding
		return this.isCreatedBy(binding, value) ? binding : undefined
	}

	private isCreatedBy(binding: Binding | undefined, value: unknown): boolean {
		const declaration = binding?.declaration
		return (
			!!binding &&
			binding.kind !== "import" &&
			!binding.writes.length &&
			declaration?.type === "VariableDeclarator" &&
			declaration.id === binding.id &&
			!!declaration.init &&
			this.interpreter.sitesByNode.get(unwrapExpression(declaration.init))
				?.value === value
		)
	}

	// e.g. `$.define({ a: "string" })`, kept if it reads no arktype
	private definitionOf(node: Node, module: SourceModule): Node | undefined {
		const call = unwrapExpression(node)
		if (call.type !== "CallExpression" || call.arguments.length !== 1) return
		const [definition] = call.arguments
		const callee = unwrapExpression(call.callee)
		const reference = module.scopes.byId.get(callee)
		const isDefine =
			callee.type === "MemberExpression" ?
				!callee.computed &&
				callee.property.name === "define" &&
				isArk(this.graph.kindOf(callee.object, module))
			:	!!reference &&
				this.graph.arkExportOf(reference, module)?.[0] === "define"
		if (!isDefine || definition.type === "SpreadElement") return
		let readsArk = false
		walk(definition, child => {
			const binding =
				child.type === "Identifier" ?
					module.scopes.byId.get(child)?.binding
				:	undefined
			readsArk ||= !!binding && this.definesArk(binding, module)
			return !readsArk
		})
		return readsArk ? undefined : definition
	}

	private inputOf(
		read: Read,
		candidate: SiteCandidate,
		module: SourceModule
	): Input | DynamicValue {
		const { root, path, value } = read
		if (root.kind === "export")
			return { kind: "import", file: root.file, name: root.name, path, value }
		const { binding } = root
		if (
			root.module === module &&
			contains(binding.scope.node, candidate.state.node)
		) {
			const input: Input = {
				kind: "local",
				file: undefined,
				name: binding.name,
				path,
				value
			}
			this.bindingsByInput.set(input, binding)
			return input
		}
		if (binding.exportNames.length) {
			return {
				kind: "import",
				file: root.module.id,
				name: binding.exportNames[0],
				path,
				value
			}
		}
		return new DynamicValue(
			module,
			candidate.state.node,
			`the site reads \`${binding.name}\` (${root.module.positionOf(binding.id)}), which its module cannot import, so the site cannot compare it at creation`
		)
	}

	private holeOf(
		value: unknown,
		candidate: SiteCandidate,
		module: SourceModule,
		supplied: Set<unknown>
	): Hole | DynamicValue {
		const standIn =
			typeof value === "symbol" ? undefined : (
				this.interpreter.standIns.get(value as object)!
			)
		const { readsByValue } = candidate.state
		const source =
			readsByValue.get(value)?.[0] ??
			(standIn?.dynamic && readsByValue.get(standIn.dynamic)?.[0])
		// a function a call created is reached through what holds it
		if (!source && standIn?.closure?.env && !supplied.has(value)) {
			return new DynamicValue(
				standIn.module,
				standIn.node,
				`the function at ${standIn.module.positionOf(standIn.node)} is created by each call to a static helper, so the precompiled site cannot reach it`
			)
		}
		const [node, origin] =
			source ? [source, module]
			: standIn ? [standIn.node, standIn.module]
			: this.interpreter.sourcesBySymbol.get(value as symbol)!
		if (
			standIn?.kind === "opaque" &&
			!this.interpreter.checkedAsSchema(candidate.state, standIn)
		) {
			return new DynamicValue(
				origin,
				node,
				// a Scope parses an alias only once a definition resolves it
				(
					hasArkKind(candidate.state.value, "scope") &&
						this.interpreter.holesIn(candidate.state.value).has(value)
				) ?
					`the build can't tell how a Scope holds \`${origin.snippetOf(node)}\` before arktype resolves its aliases`
				:	`\`${origin.snippetOf(node)}\` is passed as a value rather than a definition, so it must be static`,
				standIn.dynamic
			)
		}
		return {
			file: origin.id,
			start: node.start,
			end: node.end,
			value,
			kind: standIn?.kind ?? "symbol",
			// arktype's own call of a function the value keeps, like a narrow
			// deciding a union's unit, is answered by the function its factory
			// receives, so only a call from code arktype ran leaves it unknown
			isCalledAtDefinition:
				this.interpreter.calledIn(candidate.state, value, false) ||
				(this.interpreter.calledIn(candidate.state, value, true) &&
					!holdsHole(
						candidate.state.introspection?.type ?? candidate.state.value,
						value
					))
		}
	}

	private diagnosticsOf(
		site: Site,
		candidate: SiteCandidate,
		module: SourceModule
	): Diagnostic[] {
		if (site.status === "island") return []
		const node = candidate.state.node
		if (site.status === "rejected") {
			const rejection = rejectionOf(candidate.state)
			return [
				this.refusal(
					module,
					site,
					rejection?.hasCode("unsupported") ? "unsupported"
					: rejection?.hasCode("callback") ? "R2"
					: "R1",
					site.reasons,
					rejection,
					node
				)
			]
		}
		const result: Diagnostic[] = []
		if (
			site.parseError &&
			!(
				this.mode === "standalone" &&
				!isEncodingError(site.parseError) &&
				this.unsupportedReasonsOf(site, module).length
			)
		) {
			const hint =
				site.parseError.message === encodeWithoutCodecsMessage ?
					codecsImportHint
				: site.parseError.message === projectWithoutGraphMessage ?
					graphImportHint
				:	hintsByRule.parse
			result.push(
				this.diagnostic(
					module,
					node,
					"parse",
					`${module.snippetOf(node)} throws a ParseError`,
					[this.sourceNamed(site.parseError.message, site, module)],
					// arktype throws it too, so it fails with runtime: "arktype" as well
					this.allowUnsafe ? hint : withAllowUnsafe(hint),
					this.allowUnsafe ? "warning" : "error"
				)
			)
		}
		if (
			this.droppedNarrow &&
			!site.parseError &&
			candidate.state.droppedNarrows.length
		) {
			result.push(
				...resolveDroppedNarrowDiagnostics(
					candidate.state,
					module,
					this.diagnostic.bind(this)
				)
			)
		}
		if (this.mode !== "standalone") return result
		for (const value of candidate.state.holes) {
			const standIn = this.standInOf(value)
			if (
				!standIn?.dynamic ||
				!this.interpreter.checkedAsSchema(candidate.state, standIn)
			)
				continue
			const source = candidate.state.readsByValue.get(standIn.dynamic)?.[0]
			const [node, origin] =
				source ? [source, module] : [standIn.node, standIn.module]
			const warning = this.diagnostic(
				origin,
				node,
				"R4",
				`\`${origin.snippetOf(node)}\` is not static, so the site accepts it only as a Standard Schema that is not a Type`,
				chainOf(standIn.dynamic),
				this.opaqueHintOf(standIn.dynamic, candidate.state.node, module),
				"warning"
			)
			this.schemaWarningSpans.set(warning, { start: site.start, end: site.end })
			result.push(warning)
		}
		return result
	}

	// a parameter that may be a Type is better a Generic's
	private opaqueHintOf(
		dynamic: DynamicValue,
		site: Node,
		module: SourceModule
	): string {
		let link: DynamicValue | undefined = dynamic
		while (link && link.code !== "parameter") link = link.cause
		const param = link && parameterOf(link.node, link.module)
		if (!param?.fn) return writeOpaqueHelperHint(chainOf(dynamic))
		return writeOpaqueParameterHint(
			param.fn,
			param.binding.name,
			link!.module === module ?
				genericSiteDefinitionOf(site, param.binding, module)
			:	undefined
		)
	}

	private configureCallsOf(module: SourceModule): CallExpression[] {
		const cached = this.configureCallsByModule.get(module)
		if (cached) return cached
		const result: CallExpression[] = []
		for (const reference of module.scopes.references) {
			const [name, read] = this.graph.arkExportOf(reference, module) ?? []
			const call = read?.parent
			if (
				name === "configure" &&
				call?.type === "CallExpression" &&
				call.callee === read
			)
				result.push(call)
		}
		this.configureCallsByModule.set(module, result)
		return result
	}

	// a module whose imports, which run before it, load arktype/codecs. A build
	// reading each module alone can't see another loading it first, so a module
	// encoding imports it itself, as one a test loads alone must
	private importsCodecs(module: SourceModule): boolean {
		return this.importsSpecifier(module.id, codecsSpecifier)
	}

	private importsGraph(module: SourceModule): boolean {
		return this.importsSpecifier(module.id, graphSpecifier)
	}

	private importsPatterns(id: string): boolean {
		return (this.importsPatternsById[id] ??= this.importsSpecifier(
			id,
			patternsSpecifier
		))
	}

	private importsSpecifier(id: string, specifier: RegExp): boolean {
		return this.importClosureOf(id).some(reachedId => {
			const reached = this.graph.moduleOf(reachedId)
			return (
				reached instanceof SourceModule &&
				reached.program.body.some(
					statement =>
						"source" in statement &&
						specifier.test(statement.source?.value ?? "") &&
						!isTypeOnly(statement)
				)
			)
		})
	}

	private importClosureOf(id: string): string[] {
		return this.textClosureOf(id, reached =>
			this.importsOf(reached).map(([target]) => target)
		)
	}

	private importsOf(id: string): [target: string, isErased: boolean][] {
		const module = this.graph.moduleOf(id)
		return module instanceof SourceModule ? this.importsIn(module) : []
	}

	private isErased(statement: Node, module: SourceModule): boolean {
		return (
			statement.type === "ImportDeclaration" ? !this.isKept(statement, module)
			: statement.type === "ExportNamedDeclaration" ?
				statement.exportKind === "type" ||
				(!!statement.specifiers.length &&
					statement.specifiers.every(
						specifier => specifier.exportKind === "type"
					))
			:	isTypeOnly(statement)
		)
	}

	private importsIn(
		module: SourceModule
	): [target: string, isErased: boolean][] {
		const result: [string, boolean][] = []
		for (const statement of module.program.body) {
			const specifier = "source" in statement && statement.source?.value
			if (!specifier || arkPackageSpecifier.test(specifier)) continue
			const target = this.graph.host.resolve(
				specifier,
				module.id,
				() => !this.isErased(statement, module)
			)
			if (target && this.graph.isFollowed(target))
				result.push([target, isTypeOnly(statement)])
		}
		return result
	}

	private configureStartOf(module: SourceModule): number {
		const config =
			this.config === undefined ? undefined : this.graph.moduleOf(this.config)
		if (!(config instanceof SourceModule)) return -Infinity
		const call = this.configureCallsOf(config)[0]
		if (!call) return -Infinity
		if (config === module) return call.start
		this.loadedBeforeConfigure ??= this.loadedBefore(config.id)
		return this.loadedBeforeConfigure.includes(module.id) ? Infinity : -Infinity
	}

	// an import loading a module that creates a Type before the config module
	private checkConfigOrder(module: SourceModule): Diagnostic[] {
		const config = this.config
		if (
			config === undefined ||
			module.id === config ||
			!this.importClosureOf(module.id).includes(config)
		)
			return []
		const loaded = new Set([module.id])
		// each module an import loads, in the order the program runs them
		const load = (id: string, order: string[]) => {
			if (loaded.has(id)) return
			loaded.add(id)
			for (const [target, isErased] of this.importsOf(id))
				if (!isErased) load(target, order)
			order.push(id)
		}
		for (const statement of module.program.body) {
			const specifier = "source" in statement && statement.source?.value
			if (!specifier || isTypeOnly(statement)) continue
			const target = this.graph.host.resolve(specifier, module.id)
			if (!target || !this.graph.isFollowed(target)) continue
			const order: string[] = []
			load(target, order)
			const configured = order.indexOf(config)
			// what the config module loads itself is reported there
			const creating = order
				.slice(0, configured === -1 ? undefined : configured)
				.find(
					id =>
						!this.importClosureOf(config).includes(id) &&
						this.createsTypeAtLoad(id)
				)
			if (creating) {
				return [
					this.diagnostic(
						module,
						statement,
						"R3",
						`${module.snippetOf(statement)} loads ${this.graph.pathOf(creating)}, which creates a Type, before the config module ${this.graph.pathOf(config)} runs configure()`,
						[
							`unless the program loaded ${this.graph.pathOf(config)} earlier, creating the Type throws`
						],
						this.unsafeHintOf(
							`Import ${this.graph.pathOf(config)} first, before any module that creates a Type.`
						),
						this.unsafeSeverity
					)
				]
			}
			if (configured !== -1) return []
		}
		return []
	}

	private createsTypeAtLoad(id: string): boolean {
		const module = this.graph.moduleOf(id)
		return (
			module instanceof SourceModule &&
			this.isTransformed(id) &&
			this.importsArk(module.source, id) &&
			(this.analysisOf(module).sites.some(
				site => site.status === "accepted" && !site.deferred
			) ||
				this.callsCreatorAtLoad(module))
		)
	}

	// e.g. `make()` as it loads, where `make` is another module's, holding a site
	// that module can't tell runs then
	private callsCreatorAtLoad(module: SourceModule): boolean {
		let calls = false
		walk(module.program, node => {
			if (node.type === "CallExpression" && isRunAtLoad(node, module)) {
				const target = this.graph.functionOf(node.callee, module)
				calls ||=
					!!target &&
					target[1] !== module &&
					this.isTransformed(target[1].id) &&
					this.createsOnCall(...target)
			}
			return !calls
		})
		return calls
	}

	// whether calling fn runs a site its module accepted, not in a function within
	private createsOnCall(fn: FunctionNode, module: SourceModule): boolean {
		return this.analysisOf(module).sites.some(site => {
			if (site.status !== "accepted" || !contains(fn, site)) return false
			let within = false
			walk(fn, node => {
				within ||= node !== fn && isFunctionNode(node) && contains(node, site)
				return !within && contains(node, site)
			})
			return !within
		})
	}

	// a module importing this one back may run before or after it
	private loadedBefore(id: string): string[] {
		const loadedImportsOf = (from: string) =>
			this.importsOf(from).flatMap(([target, isErased]) =>
				isErased ? [] : [target]
			)
		const result: string[] = []
		for (const target of loadedImportsOf(id)) {
			if (!this.importClosureOf(target).includes(id))
				result.push(...this.textClosureOf(target, loadedImportsOf))
		}
		return result
	}

	private checkConfiguration(module: SourceModule): Diagnostic[] {
		const result: Diagnostic[] = []
		const calls = this.configureCallsOf(module)
		for (let i = 0; i < calls.length; i++) {
			const misplaced =
				!this.configures ?
					"configure() is called, but the build's `config` is false"
				: this.config === undefined ?
					"configure() is called, but the build has no `config` module"
				: this.config !== module.id ?
					`configure() is called outside the config module ${this.graph.pathOf(this.config)}`
				: i > 0 ? "configure() is called more than once"
				: undefined
			const { problem, reasons, hint } =
				misplaced ?
					{
						problem: misplaced,
						reasons: [],
						hint:
							!this.configures ?
								"Remove the call, or name its module as the build's `config`."
							: this.config === undefined ? writeNoConfigHint(module.path)
							: undefined
					}
				:	(this.configuration ??
					this.evaluateConfiguration(
						calls[i],
						module,
						this.importClosureOf(module.id)
					))
			if (problem) {
				result.push(
					this.diagnostic(module, calls[i], "R3", problem, reasons, hint)
				)
			} else if (this.mode === "standalone")
				result.push(...this.checkConfiguredOptions(module, calls[i]))
		}
		return result
	}

	// errors and mutatesInput configure() sets, reported once at the call
	private checkConfiguredOptions(
		module: SourceModule,
		call: CallExpression
	): Diagnostic[] {
		const result: Diagnostic[] = []
		const built = {
			errors: this.errors ?? "all",
			mutatesInput: this.mutatesInput ?? false
		}
		const imported = this.importClosureOf(module.id).flatMap(id => {
			const reached = this.graph.moduleOf(id)
			return reached instanceof SourceModule ?
					reached.program.body.flatMap(statement =>
						statement.type === "ImportDeclaration" ?
							[statement.source.value]
						:	[]
					)
				:	[]
		})
		for (const option of ["errors", "mutatesInput"] as const) {
			const configured = $ark.config[option]
			if (configured === undefined) continue
			if (configured !== built[option]) {
				result.push(
					this.diagnostic(
						module,
						call,
						"R3",
						option === "errors" ?
							writeErrorsMismatchMessage(configured as never, built.errors)
						:	writeMutatesInputMismatchMessage(
								configured as never,
								built.mutatesInput
							),
						[],
						writeConfiguredOptionHint(option, printable(configured))
					)
				)
			}
			if (
				configured !== "all" &&
				configured !== false &&
				!imported.includes(`arktype/${option}`)
			) {
				result.push(
					this.diagnostic(
						module,
						call,
						"R3",
						writeMissingImportMessage(option, printable(configured)),
						[],
						`Import "arktype/${option}" in the config module, as arktype throws creating a Type without it.`
					)
				)
			}
		}
		return result
	}

	private evaluateConfiguration(
		call: CallExpression,
		module: SourceModule,
		modules: string[]
	): Pick<Configuration, "problem" | "reasons" | "hint"> & { value: unknown } {
		// the build applies it before any site, so it must run once at load
		if (!runsOnceAtLoad(call)) {
			return {
				value: undefined,
				problem:
					"configure() must be called once, unconditionally, at the config module's top level",
				reasons: []
			}
		}
		const argument = call.arguments[0]
		if (!argument) return { value: undefined, problem: undefined, reasons: [] }
		const value = this.interpreter.evaluateSite(
			createSiteState(argument, module)
		)
		const dynamic = rejectionOf(value)
		const result = dynamic ? chainOf(dynamic) : []
		const objects = new Set<unknown>()
		const addReason = (reason: string) =>
			result.includes(reason) || result.push(reason)
		const visit = (o: unknown) => {
			if (typeof o !== "object" || o === null || objects.has(o)) return
			objects.add(o)
			if (o instanceof ModuleNamespace) {
				result.push(
					"a namespace import used as a value is not in the static subset: import what it exports by name, or declare an object it exports in the call"
				)
			}
			if (!isPlainContainer(o)) return
			for (const k of Reflect.ownKeys(o)) {
				const v = Reflect.get(o, k)
				const standIn = this.standInOf(v)
				if (
					k === "description" &&
					standIn &&
					!(standIn.closure && staticBodyOf(standIn.closure.node))
				) {
					addReason(
						`the description writer at ${standIn.module.positionOf(standIn.node)} must be a static helper, since arktype calls it while defining types`
					)
				}
				// only registered symbols match between the build and the program
				if (typeof k === "symbol" && Symbol.keyFor(k) === undefined) {
					const [node, origin] = this.interpreter.sourcesBySymbol.get(k) ?? [
						call,
						module
					]
					addReason(
						`the symbol key ${String(k)} at ${origin.positionOf(node)} must be a string or one Symbol.for() returns, since the runtime can't match another with the build's`
					)
				}
				visit(v)
			}
		}
		if (!dynamic) {
			visit(value.value)
			// configure() returns a copy holding the same writers and keys
			visit(this.interpreter.configurationOf(call, value.value))
			result.push(...this.writeReasonsIn(objects, value.trace.reads, modules))
		}
		return {
			value: value.value,
			problem:
				result.length ? `${module.snippetOf(call)} is not static` : undefined,
			reasons: result,
			hint: dynamic || !result.length ? undefined : false
		}
	}

	// a write after configure() reaches the program but not the build
	private writeReasonsIn(
		objects: Set<unknown>,
		reads: Read[],
		ids: string[]
	): string[] {
		const result = new Set<string>()
		// from the argument's own reads, not other sites'
		for (const { root, value } of reads) {
			const [name, path] =
				root.kind === "export" ? [root.name, this.graph.pathOf(root.file)]
				: root.kind === "binding" && root.binding.exportNames.length ?
					[root.binding.name, root.module.path]
				:	[]
			if (path && objects.has(value)) {
				result.add(
					`\`${name}\` is exported from ${path}, so another module can write what the configuration holds: declare it in the call instead`
				)
			}
		}
		for (const id of ids) {
			const module = this.graph.moduleOf(id)
			if (!(module instanceof SourceModule)) continue
			for (const reference of module.scopes.references) {
				if (!reference.binding || reference.isWrite) continue
				const [write] =
					this.writeInto(reference.id, module, o => objects.has(o)) ?? []
				if (write) {
					result.add(
						`${labelOf(module, write)} writes what the configuration holds: declare the value in the call instead`
					)
				}
			}
		}
		return [...result]
	}

	// a Type member read off an import the build can't follow, like a bundler's
	// alias, once per import
	private unresolvedReadsOf(module: SourceModule): Diagnostic[] {
		const result: Diagnostic[] = []
		const warned = new Set<string>()
		// only a kept import binds what a read reads, so an `import type` isn't resolved
		if (
			!module.program.body.some(
				statement =>
					this.isKept(statement, module) &&
					this.isUnresolved(statement.source.value, module)
			)
		)
			return result
		walk(module.program, node => {
			if (isSkipped(node, module)) return false
			if (node.type !== "MemberExpression" || isWriteTarget(node)) return true
			const read = memberNameOf(node)
			if (
				typeof read !== "string" ||
				!isTypeMemberRead(read, this.lackedMembers)
			)
				return true
			const specifier = this.unresolvedImportOf(node.object, module)
			if (specifier === undefined || warned.has(specifier)) return true
			warned.add(specifier)
			result.push(
				this.diagnostic(
					module,
					node,
					"R4",
					`${module.snippetOf(node)} reads ${read}, which a standalone validator lacks`,
					[
						`\`${module.snippetOf(node.object)}\` comes from \`${specifier}\`, which the build can't resolve, so it may be a Type, which the standalone runtime replaces with a validator`
					],
					this.unsafeHintOf(unresolvedHint),
					this.unsafeSeverity
				)
			)
			return true
		})
		return result
	}

	private unresolvedImportOf(
		object: Node,
		module: SourceModule
	): string | undefined {
		// e.g. `z` for `z.string().optional`
		let root = unwrapChain(object)
		while (root.type === "MemberExpression" || root.type === "CallExpression") {
			root = unwrapChain(
				root.type === "MemberExpression" ? root.object : root.callee
			)
		}
		const declaration = module.scopes.byId.get(root)?.binding?.declaration
		const specifier =
			declaration?.parent?.type === "ImportDeclaration" ?
				declaration.parent.source.value
			:	undefined
		return specifier !== undefined && this.isUnresolved(specifier, module) ?
				specifier
			:	undefined
	}

	private isUnresolved(specifier: string, module: SourceModule): boolean {
		return (
			!arkPackageSpecifier.test(specifier) &&
			this.graph.host.resolve(specifier, module.id) === undefined
		)
	}

	private checkStandalone(
		module: SourceModule,
		candidates: SiteCandidate[],
		settled: SiteCandidate[]
	): Diagnostic[] {
		const written = new Set<Node>()
		const writes = new Set<Node>()
		const result = this.frozenWriteDiagnosticsOf(module, written, writes)
		result.push(...this.strayImportDiagnosticsOf(module, candidates, written))
		const settledValues = new Map(
			settled.map(candidate => [
				rangeOf(candidate.state.node),
				candidate.state.value
			])
		)
		const unavailable = this.unavailableReadsIn(module, settled, writes)
		// arktype's own packages are the runtime a standalone build ships
		const isArkPackage = arkPackageName.test(
			this.graph.packageNameOf(module.id) ?? ""
		)
		result.push(...this.scopeReadDiagnosticsOf(module, candidates))
		for (const read of unavailable) {
			const diagnostic = this.unavailableReadDiagnosticOf(
				read,
				unavailable,
				settledValues,
				isArkPackage,
				module
			)
			if (diagnostic) result.push(diagnostic)
		}
		result.push(...this.unresolvedReadsOf(module))
		result.push(...this.importedEscapesOf(module))
		if (!isArkPackage) result.push(...this.nodePackageDiagnosticsOf(module))
		return result
	}

	// a write into an arktype value, which the standalone runtime freezes
	private frozenWriteDiagnosticsOf(
		module: SourceModule,
		written: Set<Node>,
		writes: Set<Node>
	): Diagnostic[] {
		const result: Diagnostic[] = []
		for (const reference of module.scopes.references) {
			if (
				!reference.binding ||
				reference.isWrite ||
				isInIsland(reference.id, module)
			)
				continue
			const [write, value, isDirect] =
				this.writeInto(reference.id, module, isArkObject) ?? []
			if (!write) continue
			written.add(reference.id)
			writes.add(write)
			result.push(
				this.diagnostic(
					module,
					write,
					"R4",
					`${module.snippetOf(write)} writes to ${isDirect ? "an arktype value" : "what an arktype value holds"}, which throws at runtime`,
					[
						`\`${module.snippetOf(value!)}\` is an arktype value, which the standalone runtime freezes with what it holds`
					],
					frozenHint
				)
			)
		}
		return result
	}

	private holeSpansOf(
		candidates: readonly SiteCandidate[],
		module: SourceModule
	): Span[] {
		const holes: Span[] = []
		for (const { state } of candidates) {
			for (const value of state.holes) {
				const standIn = this.standInOf(value)
				if (
					standIn &&
					standIn.module === module &&
					contains(state.node, standIn.node) &&
					standIn.node !== state.node
				)
					holes.push(standIn.node)
			}
		}
		return holes
	}

	// an arktype import used outside a precompiled site
	private strayImportDiagnosticsOf(
		module: SourceModule,
		candidates: SiteCandidate[],
		written: Set<Node>
	): Diagnostic[] {
		const result: Diagnostic[] = []
		const candidateNodes = candidates.map(candidate => candidate.state.node)
		const candidateHoles = this.holeSpansOf(candidates, module)
		for (const reference of module.scopes.references) {
			const binding = reference.binding
			if (
				binding?.kind !== "import" ||
				reference.isWrite ||
				written.has(reference.id)
			)
				continue
			const target = this.graph.importOf(binding, module)
			const id = reference.id
			if (target.kind !== "arktype" && target.kind !== "arktypeNamespace")
				continue
			const [name, read] = this.graph.arkExportOf(reference, module) ?? []
			const parent = read?.parent
			// a re-export is checked at each use instead
			if (
				id.parent?.type === "ExportSpecifier" ||
				id.parent?.type === "ExportDefaultDeclaration" ||
				(name && name in runtimeExports) ||
				(name === "configure" &&
					parent?.type === "CallExpression" &&
					parent.callee === read) ||
				// a function of errors reads data, which a validator returns
				(this.graph.leavesArk(id, module) && !(name && name in errorReaders)) ||
				isInIsland(id, module)
			)
				continue
			if (isErased(id, candidateNodes, candidateHoles)) continue
			result.push(
				name && name in errorReaders ?
					this.errorReaderDiagnostic(module, name, read!)
				:	this.diagnostic(
						module,
						id,
						"R4",
						`\`${binding.name}\` is used outside a precompiled site`
					)
			)
		}
		return result
	}

	private unavailableReadsIn(
		module: SourceModule,
		settled: SiteCandidate[],
		writes: Set<Node>
	): UnavailableRead[] {
		const unavailable: UnavailableRead[] = []
		const settledByRange = new Map(
			settled.map(candidate => [rangeOf(candidate.state.node), candidate])
		)
		const scannedHoles = new Set<Node>()
		const scan = (root: Node): void => {
			walk(root, node => {
				if (isSkipped(node, module)) return false
				const candidate = settledByRange.get(rangeOf(node))
				if (candidate) {
					for (const value of candidate.state.holes) {
						const standIn = this.standInOf(value)
						if (
							standIn &&
							standIn.module === module &&
							contains(node, standIn.node) &&
							standIn.node !== node &&
							!scannedHoles.has(standIn.node)
						) {
							scannedHoles.add(standIn.node)
							scan(standIn.node)
						}
					}
					return false
				}
				const read =
					!(node.type === "MemberExpression" && isWriteTarget(node)) &&
					!writes.has(node) &&
					this.graph.unavailableReadOf(node, module, this.unsureLackedMembers)
				if (read && !this.isDeclaredInIsland(read[1], module))
					unavailable.push([node, ...read])
				return true
			})
		}
		scan(module.program)
		return unavailable
	}

	private scopeReadDiagnosticsOf(
		module: SourceModule,
		candidates: SiteCandidate[]
	): Diagnostic[] {
		const result: Diagnostic[] = []
		for (const [node, read, kind] of this.scopeReadsByModule.get(module) ??
			scopeReadsOf(
				module,
				candidates,
				this.holeSpansOf(candidates, module),
				this.graph
			)) {
			const span = spanOfScopeRead(node)
			result.push(
				this.diagnostic(
					module,
					span,
					"unsupported",
					`${module.snippetOf(span)} can't be precompiled yet`,
					[
						node.type === "CallExpression" ?
							`\`${module.snippetOf(node.callee)}\` may be a ${kind}, which a standalone build replaces with an object that can't be called`
						:	`\`${module.snippetOf(node.object)}\` may be a ${kind}, which a standalone build replaces with an object that lacks \`${read}\``
					],
					node.type === "CallExpression" ?
						`Assign it to a const and instantiate that, which the build precompiles, or build with runtime: "arktype".`
					:	`Assign it to a const and read \`${read}\` off that, which the build precompiles, or build with runtime: "arktype".`
				)
			)
		}
		return result
	}

	// why a const or import a read composes isn't precompiled, where the
	// build refused the site defining it, e.g. `User` in `User.array()`
	private refusedDefinitionOf(
		object: Node,
		module: SourceModule
	): DynamicValue | undefined {
		const id = unwrapChain(object)
		const binding =
			id.type === "Identifier" ? module.scopes.byId.get(id)?.binding : undefined
		if (!binding || !this.isRefusedDefinition(binding, module)) return
		return findDynamic(
			this.interpreter.exportValue({ kind: "expression", module, node: id })
				.value
		)
	}

	private isRefusedDefinition(
		binding: Binding,
		module: SourceModule,
		seen = new Set<Binding>()
	): boolean {
		if (seen.has(binding)) return false
		seen.add(binding)
		if (binding.kind === "import") {
			const target = this.graph.importOf(binding, module)
			return (
				target.kind === "binding" &&
				this.isRefusedDefinition(target.binding, target.module, seen)
			)
		}
		const declaration = binding.declaration
		const init =
			binding.kind === "const" && declaration.type === "VariableDeclarator" ?
				declaration.init
			:	undefined
		if (!init) return false
		// a module being analyzed has judged each of its sites by now
		let sites = this.sitesByAnalyzing.get(module)
		if (!sites) {
			if (!this.analysesByModule.has(module) && !this.analyzing.has(module))
				this.analysisOf(module)
			sites = this.analysesByModule.get(module)?.sites
		}
		return !!sites?.some(
			site =>
				site.status === "rejected" &&
				site.start >= init.start &&
				site.end <= init.end
		)
	}

	private unavailableReadDiagnosticOf(
		[node, read, object, isUnsureRead]: UnavailableRead,
		unavailable: UnavailableRead[],
		settledValues: Map<string, unknown>,
		isArkPackage: boolean,
		module: SourceModule
	): Diagnostic | undefined {
		const objectRange = rangeOf(unwrapChain(object))
		let settledValue = settledValues.get(objectRange)
		let isSettled = settledValues.has(objectRange)
		// a reflection on what the build can evaluate, like a Module, reflects
		// on a Type only where it's one
		if (isUnsureRead && read === undefined && !isSettled) {
			const { value } = this.interpreter.exportValue({
				kind: "expression",
				module,
				node: object
			})
			if (!findDynamic(value)) {
				settledValue = value
				isSettled = true
			}
		}
		// a computed site is sure, so a reflection, a node traversal, or a
		// member the options drop is read off a Type
		const isUnsure =
			isUnsureRead &&
			!(
				hasArkKind(settledValue, "root") &&
				(read === undefined ||
					this.lackedMembers.has(read) ||
					(read in runtimeMembers && !isValidatorMember(read)))
			)
		// a chain is reported where it first reads one
		if (
			(isUnsure && (isArkPackage || isSettled)) ||
			unavailable.some(([inner]) => inner !== node && contains(node, inner)) ||
			this.members[read as ValidatorMember] === true
		)
			return
		const dropped =
			read === undefined || !this.lackedMembers.has(read) ? undefined
			: includes(methodMembers, read) ? "methods"
			: read
		// derived from a Scope, Module or Generic, which an annotation doesn't narrow
		const isDerived =
			isUnsure && !dropped && mayBeOtherArk(this.graph.kindOf(object, module))
		// e.g. `T.or("null")` in `<t>(T: Type<t>) => ...`, which a Generic writes
		const param =
			(
				!isDerived &&
				!dropped &&
				typeof read === "string" &&
				isComposingMember(read)
			) ?
				parameterOf(object, module)
			:	undefined
		// a callback, like `map`'s, isn't one a Generic can replace
		const generic = param?.fn ? param : undefined
		// e.g. `User.array()` where `User`'s definition is refused, so nothing
		// could cover the read: its report is the one to act on
		const refused =
			!isUnsure && !dropped && read !== undefined && !isSettled ?
				this.refusedDefinitionOf(object, module)
			:	undefined
		if (refused) {
			return this.diagnostic(
				module,
				node,
				"R1",
				`${module.snippetOf(node)} composes \`${module.snippetOf(object)}\`, which can't be precompiled`,
				chainOf(refused),
				composedRefusalHint
			)
		}
		return this.diagnostic(
			module,
			node,
			"R4",
			read === undefined ?
				`${module.snippetOf(node)} reflects on a Type, whose properties a standalone validator doesn't share`
			:	`${module.snippetOf(node)} reads ${read}, which a standalone validator lacks`,
			[
				isDerived ?
					`\`${module.snippetOf(object)}\` is read off what may be an arktype value, so it may be a Type, which the standalone runtime replaces with a validator`
				: generic && isUnsure ?
					`\`${generic.binding.name}\` is a parameter of ${generic.fn}, so it may be a Type, which the standalone runtime replaces with a validator`
				: isUnsure ?
					`the build can't tell where \`${module.snippetOf(object)}\` comes from, so it may be a Type, which the standalone runtime replaces with a validator`
				: dropped ?
					`the build's \`members\` option sets ${JSON.stringify(dropped)} false, so no validator has ${read}`
				:	`\`${module.snippetOf(object)}\` is a Type, which the standalone runtime replaces with a validator, and no precompiled site covers the read`
			],
			isDerived ? derivedHint
			: generic ?
				writeGenericHint(
					generic.fn,
					generic.binding.name,
					genericDefinitionOf(node, module),
					!isUnsure || generic.isAnnotated,
					isUnsure ?
						annotationSnippetOf(
							this.graph.unreadAnnotationOf(object, module),
							module
						)
					:	undefined
				)
			: isUnsure ?
				writeUnsureHint(
					dropped ? `leave members[${JSON.stringify(dropped)}] unset`
					: includes(introspectionMembers, read) ?
						`set members[${JSON.stringify(read)}] true, or build with runtime: "arktype"`
					:	'build with runtime: "arktype"',
					annotationSnippetOf(
						this.graph.unreadAnnotationOf(object, module),
						module
					)
				)
			: dropped ?
				`Leave members[${JSON.stringify(dropped)}] unset if the program reads it.`
			:	undefined
		)
	}

	// an import of @ark/schema or a locale, which only a runtime island can read
	private nodePackageDiagnosticsOf(module: SourceModule): Diagnostic[] {
		const result: Diagnostic[] = []
		for (const statement of module.program.body) {
			if (statement.type !== "ImportDeclaration") continue
			const source = statement.source.value
			const isLocale = localeSpecifier.test(source)
			if (!isLocale && !nodePackageSpecifier.test(source)) continue
			for (const specifier of statement.specifiers) {
				const name =
					(
						(source === "arktype/schema" || source === "@ark/schema") &&
						specifier.type === "ImportSpecifier"
					) ?
						exportNameOf(specifier.imported)
					:	undefined
				// e.g. `Traversal`, shared unless errors "none" copies the runtime
				if (
					name !== undefined &&
					this.errors !== "none" &&
					sharedSchemaExports.includes(name)
				)
					continue
				const binding = module.scopes.bindingsById.get(specifier.local)
				for (const reference of binding?.references ?? []) {
					if (isInIsland(reference.id, module)) continue
					result.push(
						name !== undefined && name in runtimeExports ?
							this.diagnostic(
								module,
								reference.id,
								"R4",
								`\`${binding!.name}\` is ${source}'s, not the standalone runtime's`,
								// a class, unlike a function like firstIssue
								/^[A-Z]/.test(name) ?
									[
										`what a standalone validator creates isn't an instance of ${source}'s ${name}`
									]
								:	[],
								writeSchemaExportHint(name)
							)
						:	this.diagnostic(
								module,
								reference.id,
								"R4",
								`\`${binding!.name}\` is used outside a runtime island`,
								isLocale ?
									[
										`${source} writes arktype's errors in a locale, which needs the description writers of arktype's nodes, so a standalone validator writes its errors only in en`
									]
								:	[
										`${source} reads the nodes arktype creates, which a standalone build replaces with validators`
									],
								isLocale ? localeHint : nodePackageHint
							)
					)
				}
			}
		}
		return result
	}

	// e.g. `messageIn(issue, de)`, where the program can read `issue.message`
	private errorReaderDiagnostic(
		module: SourceModule,
		name: string,
		read: Node
	): Diagnostic {
		const [callee, call] = operatorOf(read)
		const isCall = call?.type === "CallExpression" && call.callee === callee
		const issue =
			isCall && call.arguments.length ?
				module.snippetOf(call.arguments[0])
			:	"issue"
		return this.diagnostic(
			module,
			isCall ? call : read,
			"R4",
			isCall ?
				`${module.snippetOf(call)} calls ${name}, which arktype/runtime doesn't export`
			:	`\`${module.snippetOf(read)}\` is arktype's, which arktype/runtime doesn't export`,
			[],
			writeMessageInHint(issue)
		)
	}

	// e.g. `each($)` with `$` a Scope another module's build precompiles
	private importedEscapesOf(module: SourceModule): Diagnostic[] {
		const result: Diagnostic[] = []
		for (const reference of module.scopes.references) {
			const binding = reference.binding
			if (binding?.kind !== "import" || reference.isWrite) continue
			let node: Node = reference.id
			let target = this.graph.importOf(binding, module)
			const [operand, operator] = operatorOf(node)
			if (
				target.kind === "namespace" &&
				operator?.type === "MemberExpression" &&
				operator.object === operand
			) {
				const member = this.graph.namespaceMemberOf(operator, module)
				if (member) [node, target] = [operator, member]
			}
			const [kind, held] = this.importedStandInOf(target) ?? []
			if (
				kind &&
				this.graph.reachesUnseen(node, module, this.isReadableExport, held)
			) {
				const reasons = [
					`it's passed to code the build can't see, which may read what a precompiled ${kind} lacks`
				]
				result.push(
					this.diagnostic(
						module,
						node,
						"unsupported",
						`${module.snippetOf(node)} can't be precompiled yet`,
						reasons,
						configuredHintOf(reasons)
					)
				)
			}
		}
		return result
	}

	// the stand-in an export is or holds, as a namespace holds its module's
	private importedStandInOf(
		target: ImportTarget
	): [kind: StandInKind, held: boolean] | undefined {
		if (target.kind === "namespace") {
			for (const name in target.module.scopes.exportsByName) {
				const [kind] =
					this.importedStandInOf(this.graph.exportOf(target.module, name)) ?? []
				if (kind) return [kind, true]
			}
			return
		}
		if (target.kind !== "binding" && target.kind !== "expression") return
		const declaration =
			target.kind === "binding" ? target.binding.declaration : target.node
		const kind =
			target.kind === "binding" ?
				this.graph.bindingKindOf(target.binding, target.module)
			:	this.graph.kindOf(target.node, target.module)
		if (
			!this.isTransformed(target.module.id) ||
			isInIsland(declaration, target.module) ||
			!(mayBeOtherArk(kind) || mayHoldArk(kind))
		)
			return
		const { value } = this.interpreter.exportValue(target)
		const standIn = standInKindOf(value)
		if (standIn) return [standIn, false]
		const held = heldStandInOf(value)
		if (held) return [held, true]
	}

	// where an importer can't, its exporter refuses a Scope reaching the export
	private isReadableExport = (exported: ImportTarget): boolean =>
		(exported.kind === "binding" || exported.kind === "expression") &&
		!findDynamic(this.interpreter.exportValue(exported).value)

	// e.g. `T` declared in a `// @ark-runtime` definition
	private isDeclaredInIsland(node: Node, module: SourceModule): boolean {
		node = unwrapChain(node)
		const binding = module.scopes.byId.get(node)?.binding
		return !!binding && isInIsland(binding.declaration, module)
	}

	private writeInto(
		id: Node,
		module: SourceModule,
		isWritten: (value: unknown) => boolean
	): [write: Node, value: Node, isDirect: boolean] | undefined {
		// reads since the last call, any of which may be arktype's
		const objects: Node[] = [id]
		for (let node = id; ; node = node.parent!) {
			const parent = node.parent!
			if (isTransparent(parent)) continue
			let write: Node | undefined
			if (parent.type === "MemberExpression" && parent.object === node) {
				if (isWriteTarget(parent)) write = writeOf(parent)
			} else if (parent.type === "CallExpression" && parent.callee === node)
				objects.length = 0
			else if (
				parent.type === "CallExpression" &&
				parent.arguments[0] === node &&
				isObjectWrite(parent.callee, module)
			)
				write = parent
			else return
			if (write) {
				for (let i = objects.length - 1; i >= 0; i--) {
					const state = this.interpreter.evaluateSite(
						createSiteState(objects[i], module, { readsLiterals: true })
					)
					if (isWritten(state.value))
						return [write, objects[i], i === objects.length - 1]
				}
				return
			}
			objects.push(parent)
		}
	}

	// e.g. `(await import("arktype")).type`, loading arktype/runtime with no
	// definition to precompile
	private checkDynamicImports(module: SourceModule): Diagnostic[] {
		const result: Diagnostic[] = []
		walk(module.program, node => {
			if (loadedSpecifierOf(node) === "arktype" && !isDiscarded(node)) {
				result.push(
					this.diagnostic(
						module,
						node,
						"R4",
						`${module.snippetOf(node)} loads arktype, which a standalone build replaces with arktype/runtime`,
						[],
						dynamicImportHint
					)
				)
			}
			return true
		})
		return result
	}

	// what a runtime island reaches must run on arktype too
	private checkIslands(module: SourceModule, sites: Site[]): Diagnostic[] {
		const result = module.strayMarkers.map(marker =>
			this.diagnostic(
				module,
				marker,
				"R4",
				"`// @ark-runtime` marks nothing",
				[],
				markerHint
			)
		)
		if (this.variant) {
			result.push(...this.variantIslandDiagnosticsOf(module))
			return result
		}
		const islands: IslandVisit = {
			module,
			result,
			visited: new Set(),
			reaches: false
		}
		for (const island of module.islands) {
			if (
				sites.some(site => site.status === "accepted" && contains(site, island))
			) {
				result.push(
					this.diagnostic(
						module,
						island,
						"R4",
						`\`${module.snippetOf(island)}\` is marked // @ark-runtime inside a definition the build precompiles`,
						[],
						markerHint
					)
				)
				continue
			}
			islands.reaches = sites.some(
				site => site.status === "island" && contains(island, site)
			)
			this.visitIsland(island, module, [], islands)
			if (!islands.reaches) {
				result.push(
					this.diagnostic(
						module,
						island,
						"R4",
						`\`${module.snippetOf(island)}\` is marked // @ark-runtime but doesn't use arktype`,
						[],
						markerHint
					)
				)
			}
		}
		return result
	}

	// a build writing its errors for size or as none gives its validators a
	// runtime of their own, which an island's errors aren't from
	private variantIslandDiagnosticsOf(module: SourceModule): Diagnostic[] {
		const option = writeVariantOption(this.variant!)
		return module.islands.map(island =>
			this.diagnostic(
				module,
				island,
				"R4",
				`a runtime island returns arktype's errors, which aren't instances of type.errors under ${option}`,
				[
					this.variant === "lean" ?
						"a build writing its errors for size gives its validators a runtime of their own"
					:	"a build whose errors say only that data is invalid gives its validators a runtime of their own"
				],
				this.variant === "lean" ?
					'Precompile the definition, or build with optimizeErrors: "speed".'
				:	`Precompile the definition, or build without ${option}.`
			)
		)
	}

	// what an island reads, through each binding it reaches, reporting
	// arktype's values read outside one
	private visitIsland(
		node: Node,
		origin: SourceModule,
		reasons: string[],
		islands: IslandVisit
	): void {
		walk(node, child => {
			const reference =
				child.type === "Identifier" ? origin.scopes.byId.get(child) : undefined
			const binding = reference?.binding
			if (!binding || reference.isWrite || contains(node, binding.declaration))
				return true
			const [name, arkRead] = this.graph.arkExportOf(reference, origin) ?? []
			if (arkRead) {
				islands.reaches = true
				if (
					!isInIsland(arkRead, origin) &&
					!isRuntimeExport(name!) &&
					!this.graph.leavesArk(child, origin)
				) {
					islands.result.push(
						this.diagnostic(
							origin,
							arkRead,
							"R4",
							`\`${origin.snippetOf(arkRead)}\` is arktype/runtime's outside a runtime island`,
							reasons,
							islandHint
						)
					)
				}
				return true
			}
			const [read, target] = this.islandReadOf(child, binding, origin)
			if (target.kind !== "binding" && target.kind !== "expression") {
				if (target.kind !== "json") islands.reaches = true
				return true
			}
			const declaration =
				target.kind === "binding" ? target.binding.declaration : target.node
			if (isInIsland(declaration, target.module)) {
				islands.reaches = true
				return true
			}
			if (
				isArk(
					target.kind === "binding" ?
						this.graph.bindingKindOf(target.binding, target.module)
					:	this.graph.kindOf(target.node, target.module)
				)
			) {
				islands.reaches = true
				// e.g. `User(data)` or `User.assert(data)`, which a validator runs
				if (
					!(
						read.parent?.type === "CallExpression" &&
						read.parent.callee === read
					) &&
					!this.graph.leavesArk(child, origin)
				) {
					islands.result.push(
						this.diagnostic(
							origin,
							read,
							"R4",
							`\`${origin.snippetOf(read)}\` is a precompiled validator, which a runtime island can only validate with`,
							reasons,
							islandHint
						)
					)
				}
				return true
			}
			if (
				target.kind === "binding" &&
				!(target.binding.kind in declaredBindingKinds)
			)
				return true
			// what an earlier island visited reported what it reaches
			if (islands.visited.has(declaration)) {
				islands.reaches = true
				return true
			}
			islands.visited.add(declaration)
			const step = `\`${origin.snippetOf(read)}\` (${target.module.positionOf(target.kind === "binding" ? target.binding.id : declaration)})`
			this.visitIsland(
				declaration,
				target.module,
				reasons.length ?
					[`${reasons[0]}, ${step}`]
				:	[
						`the runtime island at ${islands.module.positionOf(node)} reaches it through ${step}`
					],
				islands
			)
			return true
		})
	}

	// what an island's reference reads: its binding, or e.g. `schemas.User` for
	// `schemas` a namespace import
	private islandReadOf(
		child: Node,
		binding: Binding,
		origin: SourceModule
	): [read: Node, target: ImportTarget] {
		const target: ImportTarget =
			binding.kind === "import" ?
				this.graph.importOf(binding, origin)
			:	{ kind: "binding", module: origin, binding, name: binding.name }
		const [operand, member] = operatorOf(child)
		const exported =
			target.kind === "namespace" &&
			member?.type === "MemberExpression" &&
			member.object === operand &&
			this.graph.namespaceMemberOf(member, origin)
		return exported ? [member, exported] : [child, target]
	}

	// islands read arktype's exports from arktype itself
	private linkIslands(
		module: SourceModule,
		sites: Site[],
		s: MagicString,
		prefix: string
	): void {
		const namespace = `${prefix}$island`
		const arktype = `${prefix}$arktype`
		let isLinked = false
		let isArktypeLinked = false
		for (const reference of module.scopes.references) {
			const id = reference.id
			if (
				!isInIsland(id, module) ||
				sites.some(site => site.status === "accepted" && contains(site, id))
			)
				continue
			const [name, read] = this.graph.arkExportOf(reference, module) ?? []
			// the runtime's configure() configures islands too
			if (this.configureCallsOf(module).some(call => call.callee === read))
				continue
			const node = read ?? id
			let linked: string
			if (read) {
				linked = `${namespace}.${name}`
				isLinked = true
			} else if (
				!reference.isWrite &&
				this.isArktypeNamespace(reference.binding, module)
			) {
				// e.g. `ark` in `export const lib = ark`
				linked = arktype
				isArktypeLinked = true
			} else continue
			const parent = node.parent
			s.overwrite(
				node.start,
				node.end,
				parent?.type === "Property" && parent.shorthand ?
					`${module.textOf(node)}: ${linked}`
				:	linked
			)
		}
		if (isLinked || isArktypeLinked) {
			s.prependLeft(
				firstStatementOf(module.program).start,
				`import "arktype/internal/island.js"\n` +
					(isLinked ?
						`import * as ${namespace} from "arktype/internal"\n`
					:	"") +
					(isArktypeLinked ?
						`import * as ${arktype} from "arktype/internal/arktype.js"\n`
					:	"")
			)
		}
	}

	private isArktypeNamespace(
		binding: Binding | undefined,
		module: SourceModule
	): boolean {
		if (binding?.kind !== "import") return false
		const target = this.graph.importOf(binding, module)
		return target.kind === "arktypeNamespace" && target.specifier === "arktype"
	}

	// what may throw at runtime fails unless allowUnsafe is set
	private get unsafeSeverity(): Diagnostic["severity"] {
		return this.mode === "cache" || this.allowUnsafe ? "warning" : "error"
	}

	private unsafeHintOf(hint: string): string {
		return this.unsafeSeverity === "error" ? withAllowUnsafe(hint) : hint
	}

	private diagnostic(
		module: SourceModule,
		span: Span,
		rule: Rule,
		message: string,
		reasons: string[] = [],
		hint?: string | false,
		severity: Diagnostic["severity"] = (
			this.mode === "cache" && rule !== "syntax" && rule !== "copies"
		) ?
			"warning"
		:	"error"
	): Diagnostic {
		const [line, column] = module.lineAndColumnOf(span.start)
		return {
			severity,
			rule,
			file: module.id,
			start: span.start,
			end: span.end,
			line,
			column,
			message,
			reasons,
			hint:
				rule === "syntax" ? undefined
				: (
					this.mode === "cache" &&
					rule !== "copies" &&
					rule !== "parse" &&
					rule !== "dropped-narrow"
				) ?
					cacheHint
				:	(hint ?? hintsByRule[rule]) || undefined
		}
	}
}

interface Configuration {
	modules: string[]
	// hash of its modules' paths and text, if configure() is called
	version: string | undefined
	// the same for their files, which a host may transpile
	files: string | undefined
	// what the program's configure() checks it received
	fingerprint: string | undefined
	// why configure() can't be applied
	problem: string | undefined
	reasons: string[]
	// false where the reasons say how to fix them
	hint?: string | false | undefined
	// the interpreter that evaluated configure() writers shared across replacements
	interpreter?: Interpreter | undefined
}

let threadConfiguration: Configuration | undefined

// each local a site reads its validator by: the validator's, or where it's
// created in place, what creates it and each unit it's passed
const foldedLocalsOf = (
	validators: Pick<StandaloneModules, "folds" | "calls">,
	name: string,
	prefix: string
): string[] => {
	const created = validators.calls[name]
	return created ?
			created.flatMap(read => (read[0] === '"' ? [] : `${prefix}_${read}`))
		:	[prefix + (validators.folds[name]?.[0] ?? name)]
}

// what a link declares anew it names for its content alone, so a strategy's
// are named under it again, apart from the build's own
const nameUnder = (strategy: string, linked: LinkedBundle): void => {
	const renamed: Record<string, string> = {}
	for (const specifier in linked.modules) {
		if (strategyOfSpecifier(specifier) !== strategy) {
			renamed[specifier] =
				`~arktype/${strategy}/${specifier.slice("~arktype/".length)}`
		}
	}
	if (!Object.keys(renamed).length) return
	const rename = (code: string) =>
		code.replace(virtualSource, (match, specifier: string) =>
			specifier in renamed ? JSON.stringify(renamed[specifier]) : match
		)
	linked.modules = Object.fromEntries(
		Object.entries(linked.modules).map(([specifier, code]) => [
			renamed[specifier] ?? specifier,
			rename(code)
		])
	)
	for (const id in linked.sites) {
		linked.sites[id] = {
			...linked.sites[id],
			code: rename(linked.sites[id].code)
		}
	}
}

// arktype can't change its configuration once set
// undefined where nothing changed
const mapOf = (s: MagicString, id: string): SourceMap | undefined =>
	s.hasChanged() ?
		s.generateMap({ source: id, includeContent: true, hires: "boundary" })
	:	undefined

// a module reading the units a one-chunk bundle declares in one function
const flatWrittenOf = (
	written: PrecompiledModule,
	{ code, map }: FlatSite,
	source: string,
	reach: (code: string) => Record<string, string>
): PrecompiledModule => ({
	...written,
	code,
	map:
		map && written.map ?
			({
				...written.map,
				mappings: mapToSource(map, written.map, source).mappings
			} as never)
		:	written.map,
	modules: reach(code)
})

const holdsOtherConfiguration = (files: string | undefined): boolean =>
	threadConfiguration ?
		threadConfiguration.files !== files
	:	Object.keys($ark.config).length > 0 ||
		(files !== undefined && $ark.cfg !== undefined)

const ownPackagesByName: Partial<
	Record<ArkPackage, [root: string, version: string]>
> = {}

const localeSpecifier = /^(?:arktype|@ark\/type)\/locales(?:\/|$)/

// packages reading arktype's nodes, which validators lack
const nodePackageSpecifier =
	/^(?:(?:arksets|@ark\/fast-check|arktype\/(?:schema|internal)|@ark\/(?:type|schema)\/internal)(?:\/|$)|@ark\/schema$)/

// @ark/schema exports the runtime shares (not ArkErrors)
const sharedSchemaExports = Object.keys(runtimeExports).filter(
	name =>
		(arkSchema as Record<string, unknown>)[name] ===
		(arktypeRuntime as Record<string, unknown>)[name]
)

// a missing inverse, which a Type's definition alone decides, or a missing
// import of arktype/codecs, either failing the build whatever the build reads
const isEncodingError = (e: Error) =>
	e.message.startsWith(writeMissingInverseMessage("")) ||
	e.message === encodeWithoutCodecsMessage ||
	e.message === projectWithoutGraphMessage

const codecsSpecifier = /^(?:arktype|@ark\/type)\/(?:codecs|graph)$/
const graphSpecifier = /^(?:arktype|@ark\/type)\/graph$/
const patternsSpecifier = /^(?:arktype|@ark\/type)\/patterns$/

// e.g. `from "arktype"`, `import("arktype")` or `require("arktype")`
const arktypeSpecifier =
	/\b(?:from|import\s*\(?|require\s*\()\s*["'](?:(?:arktype|@ark\/type)(?:\/(?:config|codecs|graph|patterns|regex))?|arkregex|@ark\/regex)["']/

// e.g. `from "./a.ts"`, `import "./a.ts"` or `import("./a.ts")`
const importSpecifier = /\b(?:from|import\s*\(?)\s*["']([^"']+)["']/g
type ArkImportBinding = {
	name: string
	typeOnly: boolean
}

// a `typeof` query's operand, but not one of a Type's own inferred types,
// like `typeof User.infer`, which is data
const typeofQuery =
	/\btypeof\s+([\w$]+)(?!\s*\.\s*(?:infer|inferIn|inferOut|t)\b)/g

// a .d.ts beside a JavaScript module, which the graph reads for its types
const declarationFile = /\.d\.[cm]?ts$/

const loadedSpecifier = /\b(?:from|import|require)\s*\(?\s*["']([^"']+)["']/g

const renderCopiesReport = (report: CopiesReport): string =>
	[
		report.message,
		...report.reasons.map(reason => `  ${reason}`),
		`  ${report.hint}`
	].join("\n")

const isInIsland = (node: Node, module: SourceModule) =>
	module.islands.some(island => contains(island, node))

// a walk for what a module reads skips an island, which runs on arktype, and
// what only types, e.g. `interface A extends B.C {}`
const isSkipped = (node: Node, module: SourceModule) =>
	isInIsland(node, module) ||
	(node.type.startsWith("TS") && !isTransparent(node))

const declaredBindingKinds = {
	const: 1,
	let: 1,
	var: 1,
	function: 1,
	class: 1
} satisfies Partial<Record<BindingKind, 1>>

// a member read off a Type a standalone validator lacks, or off what may be one
type UnavailableRead = [
	node: Node,
	read: string | undefined,
	object: Node,
	isUnsureRead?: true
]

// a module's sites and diagnostics as they're analyzed
interface Analyzing {
	module: SourceModule
	sites: Site[]
	diagnostics: Diagnostic[]
	configureStart: number
	// where the module first reports a configuration it can't apply
	unappliedAt?: string
}

// the islands of one module being checked, and whether the one being visited reaches arktype
interface IslandVisit {
	module: SourceModule
	result: Diagnostic[]
	visited: Set<Node>
	reaches: boolean
}

// a member read off what may be a Scope or Generic, or a call of what may be a Generic
type ScopeRead = [
	node: MemberExpression | CallExpression,
	read: string | undefined,
	kind: StandInKind
]

// e.g. `chosen.type(...)` for `const chosen = flag ? H.alt : H.$`, outside any site
const scopeReadsOf = (
	module: SourceModule,
	candidates: SiteCandidate[],
	holes: readonly Span[],
	graph: ModuleGraph
): ScopeRead[] => {
	const candidateNodes = candidates.map(candidate => candidate.state.node)
	const reads: ScopeRead[] = []
	walk(module.program, node => {
		if (isSkipped(node, module)) return false
		if (isErased(node, candidateNodes, holes)) return true
		const read = graph.scopeReadOf(node, module)
		if (read) reads.push([node as MemberExpression, ...read])
		else if (graph.genericCallOf(node, module))
			reads.push([node as CallExpression, undefined, "Generic"])
		return true
	})
	return reads
}

// e.g. `getPlaces().type(...)`, reported as the call
const spanOfScopeRead = (node: MemberExpression | CallExpression): Span => {
	if (node.type === "CallExpression") return node
	const [callee, call] = operatorOf(node)
	return call?.type === "CallExpression" && call.callee === callee ? call : node
}

// a parameter a helper reads where the build refuses it, as each call passes it
interface CalledParam {
	module: SourceModule
	read: Node
	param: Binding
}

// a read the output keeps runs only if the build folds it or reports it
const isReachedOnlyAtBuild = (
	node: Node,
	sites: Site[],
	quiet: FunctionNode[]
): boolean =>
	quiet.some(fn => contains(fn, node)) ||
	sites.some(
		site =>
			contains(site, node) &&
			(site.status === "rejected" ||
				(site.status === "accepted" &&
					!site.references.some(reference => contains(reference, node)) &&
					!(site.definition && contains(site.definition, node))))
	)

// reads that can't tell two values of one Type apart: a call, or a method
// called where it's read (one read to call elsewhere is piped), each Type's
// assert its own and its prototype's shared; and a call's errors, which hold
// no Type. Any other read of one, or of what it holds, lets it escape where
// code may compare it, so equal Types are one value as arktype's are
const readsNoIdentity: UsedMember[] = [
	"call",
	"assert",
	"methods",
	"issues",
	"summary",
	"errors",
	"thrown",
	"external"
]

// what the gzip estimate leans toward compiled code by, as it counts every
// branch of the checkers' runtime, where a bundle drops those its issue
// features rule out: at saas it put compiled 2.7% under checkers, which
// built 1.4% over them
const gzipEstimateMargin = 0.05

// compiled nodes can only beat checkers gzipped when the bundle is too small
// to amortize the checker runtime; skip the redundant compiled pass past that.
// Checkers are smaller gzipped from about 50 schemas in each corpus of size
// at scale (by the estimates, 12,042 B compiled to their 12,588 at 50 models,
// 19,111 to 16,045 at 100), but at saas (121 modules, 92 kB), compiled now
// builds to 7,877 B to their 9,328, so the pass runs to about twice its size,
// where writing it again costs well under a second
const mayCompiledBeSmaller = (
	written: Record<string, PrecompiledModule>
): boolean => {
	const seen = new Set<string>()
	let bytes = 0
	for (const id in written) {
		for (const specifier in written[id].modules) {
			if (seen.has(specifier)) continue
			seen.add(specifier)
			bytes += written[id].modules[specifier].length
			if (seen.size >= 256 || bytes >= 256_000) return false
		}
	}
	return true
}

// writeShape only fires on non-Direct combinators (runtime.allOf(...))
const hasNonDirectCombinators = (
	written: Record<string, PrecompiledModule>
): boolean => {
	const seen = new Set<string>()
	for (const id in written) {
		for (const specifier in written[id].modules) {
			if (seen.has(specifier)) continue
			seen.add(specifier)
			if (written[id].modules[specifier].includes("runtime.allOf(")) return true
		}
	}
	return false
}

// each may hand a program's code its errors, or throws them
const readsErrorsWhole: UsedMember[] = ["errors", "assert", "methods", "piped"]

// a bundle's issues, holding what each read of a validator needs of its errors
const issuesReading = (
	issues: IssueFeatures,
	isRead: (member: UsedMember) => boolean
): IssueFeatures => {
	const readsErrors = issues.readsErrors || readsErrorsWhole.some(isRead)
	return {
		...issues,
		readsErrors,
		readsIssues:
			issues.readsIssues ||
			readsErrors ||
			issues.traversesUnions ||
			isRead("issues") ||
			isRead("~standard"),
		// a Standard Schema failure's message is its errors' summary
		readsSummary:
			issues.readsSummary ||
			readsErrors ||
			isRead("summary") ||
			isRead("~standard"),
		rewritesUnions:
			issues.rewritesUnions ||
			readsErrors ||
			issues.traversesUnions ||
			isRead("~standard"),
		namesTraversalError: issues.namesTraversalError || isRead("thrown"),
		mayDefineTraversalError:
			issues.mayDefineTraversalError || isRead("external")
	}
}

// what a read needs of a failure's errors that a bundle's issues, written for
// the reads its scan saw, don't hold
const unreadIssuesOf = (
	issues: IssueFeatures | undefined,
	isRead: (member: UsedMember) => boolean
): string | undefined =>
	!issues ? undefined
	: !issues.readsErrors && readsErrorsWhole.some(isRead) ?
		"a module reads the errors a validator returns"
	: !issues.readsIssues && (isRead("issues") || isRead("~standard")) ?
		"a module reads the issues of the errors a validator returns"
	: !issues.readsSummary && isRead("summary") ?
		"a module reads the summary of the errors a validator returns"
	: (!issues.rewritesUnions || !issues.readsSummary) && isRead("~standard") ?
		"a module reads ~standard of a validator"
	: !issues.namesTraversalError && isRead("thrown") ?
		"a module names TraversalError, the class of what an assert throws"
	: !issues.mayDefineTraversalError && isRead("external") ?
		"a module imports a dependency that may name TraversalError"
	:	undefined

// what arktype's own errors, like an island's, may hold
const anyIssues: IssueFeatures = {
	reportsIndices: true,
	bracketsKeys: true,
	writesText: true,
	callsSiteText: true,
	listsUnions: true,
	rewritesUnions: true,
	traversesUnions: true,
	appliesValues: true,
	transformsBranches: true,
	failsInBranches: true,
	discriminatesBooleans: true,
	labelsValues: true,
	joinsKept: true,
	reportsUndeclared: true,
	marksFailedItems: true,
	testsKeysIn: true,
	readsContext: true,
	readsIssues: true,
	readsSummary: true,
	readsErrors: true,
	holdsExpression: true,
	namesTraversalError: true,
	mayDefineTraversalError: true,
	// arktype's errors hold their issues in a field
	findsOnRead: false,
	stopsAtFirst: false
}

// a Type whose members a module importing it can bake, as it holds no value
// only its own module has, like a narrow's function
// a module a loader after the plugin built as CommonJS: one with no import or
// export, which requires or exports through module or exports
const isCommonJs = (module: SourceModule): boolean =>
	!module.program.body.some(
		statement =>
			statement.type === "ImportDeclaration" ||
			statement.type === "ExportNamedDeclaration" ||
			statement.type === "ExportDefaultDeclaration" ||
			statement.type === "ExportAllDeclaration"
	) && /\b(?:require\s*\(|exports\b|module\.exports\b)/.test(module.source)

// what a bundle as the loaders after the plugin built it reads that its scan
// left out: the read, and a module whose loaders' work makes it, or that they
// compiled to CommonJS, whose reads it can't follow
export interface UnseenBuilt {
	id: string | undefined
	read: string
	commonJs?: true
	// each member to set true in members for a build to keep what the program
	// as built reads, where it left out nothing else that's read
	members?: string[] | undefined
}

// the folds of a module as built that it made of the module as it wrote it:
// each validator site, which the two hold in the same order, each other fold
// whose text it folded there too, as a loader may move code, and, where as
// many are left on each side, the rest in order, as one reprinting it, like
// TypeScript's dropping `as any`, changes their text but not their number.
// Any other is a read a loader added, which the bundle reads as it is
const foldsAlikeOf = (built: RuntimeModule, written: RuntimeModule): Span[] => {
	const textOf = ({ module }: RuntimeModule, { start, end }: Span) =>
		module.source.slice(start, end).replace(/\s+/g, "").replace(/'/g, '"')
	const isSite = (runtime: RuntimeModule, span: Span) =>
		[...runtime.validators, ...runtime.modules].some(site => isSpan(span, site))
	const unmatched = new Map<string, number>()
	let writtenLeft = 0
	for (const span of written.folded) {
		if (isSite(written, span)) continue
		const text = textOf(written, span)
		unmatched.set(text, (unmatched.get(text) ?? 0) + 1)
		writtenLeft++
	}
	const left: Span[] = []
	const kept = built.folded.filter(span => {
		if (isSite(built, span)) return true
		const text = textOf(built, span)
		const count = unmatched.get(text)
		if (!count) {
			left.push(span)
			return false
		}
		unmatched.set(text, count - 1)
		writtenLeft--
		return true
	})
	return left.length === writtenLeft ? [...kept, ...left] : kept
}

const isBakeable = (value: unknown): value is BaseRoot =>
	hasArkKind(value, "root") && !keyOf(value)[1].length

// a function a module bakes an imported validator's members with, and the
// reads it wraps in it
interface ImportedBake {
	name: string
	baked: StandaloneBake
	reads: Node[]
	sites?: Site[]
}

interface ProgramReadings {
	baked: Map<string, BakedMembers>
	// each validator it bakes every introspection member into, and why
	lost: string[]
	// what each validator bakes, and how it decided
	decisions: string[]
}

// what a function's text means, however it's spaced and parenthesized
const shapeOfCode = (text: string): string =>
	JSON.stringify(parseCode("a.js", `(${text})`, {}).program.body, (k, v) =>
		k === "start" || k === "end" || k === "raw" || k === "parent" ?
			undefined
		:	v
	)

const siteKeyOf = (id: string, site: Span) => `${id}\0${site.start}:${site.end}`

// each validator and Module a program's sites create, keyed by site
const seedsOf = (
	program: ReaderProgram,
	valuesByKey?: ReadonlyMap<string, unknown>
): { keys: string[]; seeds: ReaderSeed[] } => {
	const keys: string[] = []
	const seeds: ReaderSeed[] = []
	for (const runtime of program.modules.values()) {
		const { module } = runtime
		for (const [sites, held] of [
			[runtime.validators, validatorHeld],
			[runtime.modules, { path: [anyKey], of: "type" }]
		] as const) {
			for (const site of sites) {
				const node = nodeAt(module, site)
				if (!node) continue
				const key = siteKeyOf(module.id, site)
				keys.push(key)
				seeds.push({ runtime, node, held, value: valuesByKey?.get(key) })
			}
		}
	}
	return { keys, seeds }
}
