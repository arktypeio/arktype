import {
	$ark,
	hasArkKind,
	holeNameMarker,
	hashedPrefixLength,
	isDecidedByAllows,
	isNode,
	isRefinedPattern,
	madeMorphs,
	registryName,
	supportedJsonSchemaTargets,
	ToJsonSchema,
	unionJsonSchemaWritersKey,
	type BaseNode,
	type BaseRoot,
	type NodeId,
	type RootUnit,
	type UnionJsonSchemaWriters
} from "@ark/schema"

import {
	graphsByCarrier,
	rootApplyRuntime,
	rootApplyParts,
	type FailureSite,
	type RootApplyParam
} from "@ark/schema/internal"

import { writesInPlace } from "@ark/schema/mutatesInput"
import { jsonSchemaPredicateKeywords } from "arksets/internal"
import {
	appendStringifiedKey,
	arkKindOf,
	cached,
	constructorNameOf,
	flatMorph,
	functionNameOf,
	hashOf,
	hasDomain,
	isArray,
	isDateObject,
	isRegExpObject,
	isStandardSchema,
	isThunk,
	nameOf,
	ParseError,
	printable,
	prototypeOf,
	testsOrRejects,
	throwInternalError,
	throwParseError,
	unset,
	type Fn
} from "@ark/util"
import type { InternalTypedFn } from "../fn.ts"
import {
	pathFree,
	type HoleKind,
	type IntrospectionMember
} from "../runtime.ts"
import * as runtime from "../runtimeExports.ts"
import {
	defaultMembers,
	failureSources,
	introspectionMembers,
	invalidErrorsOf,
	internsByHolder,
	isCreatedByRuntime,
	wholeReads,
	writeFixConfig,
	writeFunction,
	writeLazyRead,
	writeValue,
	type BakedNamespace,
	type Baking,
	type Configured,
	type DefaultCheck,
	type ExportedValue,
	type FactoryParam,
	type Foldable,
	type IssueFeatures,
	type SharedWrite,
	type StandaloneBake,
	type StandaloneFactory,
	type StandaloneIntrospection,
	type ValidatorMember
} from "./baking.ts"
import {
	canPipe,
	creatorSourceOf,
	emptyMetaOf,
	frozen,
	boundApplierOf,
	fusedApplierOf,
	madeApplierOf,
	preciseFormOf,
	writtenAttributesOf,
	type CreatedFrom,
	type RootApplier,
	type ValidatorAttributes,
	type ValidatorForm
} from "./creators.ts"
import {
	assertReportsIssues,
	arraysForSize,
	compiledForSize,
	shapedArraysForSize,
	shapedForSize,
	throwingOnly,
	isChecker,
	isCheckerIn,
	isDirectChecker,
	isDirectIn,
	jsonVariantOf,
	pushesNoPath,
	refNameOf,
	rootUnitsOf,
	unitOf
} from "./compilers.ts"
import {
	directTransformFlags,
	hasDirectFused,
	hasPolymorphicUnboundedArrays,
	isNumericParseMorph
} from "./direct.ts"
import {
	reachesFailingMorph,
	selfTreeFastPathOf,
	writeDefaultFused
} from "./fused.ts"
import { writeFastApply } from "./fastApply.ts"
import {
	bindingsOf,
	contentKeyOf,
	contentNodesOf,
	encodeKey,
	holeNamePattern,
	isTypedFn,
	keyOf,
	kindNameOf,
	originalOf,
	partsOf,
	printablePrimitive,
	printedHoleNamePattern,
	receiverPrefix,
	registeredNameAt,
	traversalKeyOf,
	writeId,
	type ComposedString
} from "./keys.ts"
import {
	fallbackCodes,
	traceFallbacks,
	writeReplay,
	type FallbackTrace
} from "./fallbacks.ts"
import {
	noInlineOf,
	writeDependencies,
	writeScopeCall,
	type SharedModule,
	type UnitScope
} from "./modules.ts"
import {
	assertDescribed,
	ConfiguredWriter,
	failureSites,
	isDescribed,
	isKeyword,
	raisesNothing,
	isLiteralSite,
	missingDescriptionOf,
	raisedWritersByCode,
	raisingKeys,
	writeSiteOf,
	type IssueContext,
	type Writer
} from "./sites.ts"
import {
	calledMembersOf,
	declares,
	defaultedNodeKeys,
	forwardedOf,
	holdsDefaults,
	holdsObjectMeta,
	isSharedUnit,
	isWriting,
	isVariadicArray,
	namesReadBy,
	readWritten,
	returnedOf,
	writtenByUnits,
	writtenSelectedOf,
	type CollectedDefault
} from "./units.ts"
import {
	assertBakeableJsonSchema,
	cellSetterOf,
	cellSpecifierOf,
	holdsLocal,
	holeNameIn,
	isPlainLiteral,
	keywordMetas,
	runtimePathsByValue,
	totalBaked,
	DataParts,
	type DataPart,
	type DataPartModule,
	writeBakedLimitMessage,
	writeUnprecompilableMessage,
	type BakedLengths,
	type HoleCell
} from "./values.ts"
const hotDirectRuntime =
	/\bruntime\.(dNO|dF|dS|dN|dB|dO|dA|dDate|dOpt|dDef|dDefF|dAr|dArB|dOptA|dAt|dDis|tryParseNumericOrUndef|tryParseNumeric|hasOwn)\b/g

type TracedOptions = ToJsonSchema.Options & {
	[unionJsonSchemaWritersKey]: UnionJsonSchemaWriters
}

type DeclarationRole =
	| "shape"
	| "keys"
	| "literal"
	| "made"
	| "standIn"
	| "json"
	| "jsonSchema"
	| "traversal"

// constraints sorted by hash, which can include a function's name
const sortedConstraintKeys = ["pattern", "index"] as const

interface RootApplyOptions {
	// whether the build writes the validator itself, which calls the apply
	asValidator: boolean
	// whether anything reads the validator's .allows
	readsAllows: boolean
	// whether nothing but the call sets onFail
	unconfigured: boolean
	// whether the validator can be piped into, so its apply takes a traversal
	pipes: boolean
	// whether the validator fails only by its assert, so its apply throws
	throws?: boolean
}

// a validator as written: with its parts, or with a function creating them at
// its first call
interface WrittenValidator {
	parts: string
	attributes: string[]
	created: (load?: string) => string
}

interface WriteDataOptions {
	// collects the functions, Dates and bigints a schema holds
	values?: unknown[]
	// what it adds to, whose text then reads what it holds by reference
	parts?: DataParts
}

// what writing a part of a Type's data once declares, and how it's read
interface DataPartWriter {
	prefix: string
	valueOf: (text: string) => string
	declarationOf: (name: string, value: string) => string
	readsRuntime: boolean
	// where a part reading what's beside its validator goes, else it's
	// written where it's read
	declareLocal?: (value: string) => string
	// reading it in a module of its own
	readIn: (name: string) => string
	// reading it beside its validator
	read: (specifier: string, name: string) => string
}

// a JSON Schema's writer, whose text reads a Type's DataParts by reference
interface JsonSchemaWriter {
	text: string
	values: unknown[]
}

interface Declarations {
	statements: string[]
	namesByValue: Map<unknown, string>
	valuesByRole: Record<DeclarationRole, unknown[]>
}

const createDeclarations = (): Declarations => ({
	statements: [],
	namesByValue: new Map(),
	valuesByRole: {
		shape: [],
		keys: [],
		literal: [],
		made: [],
		standIn: [],
		json: [],
		jsonSchema: [],
		traversal: []
	}
})

// what a shared module's code is written from, which it declares or imports
interface WritingScope {
	params: string[]
	args: string[]
	imports: Record<string, string[]>
	shapesByName: Record<string, string>
	// the cell each ref read as it's called is, by the ref's name
	cellReads: Record<string, string>
	// each cell holding its function's text, by the ref's name
	narrowedBy: Record<string, HoleCell>
}

// a shared unit as it's written: what it returns and reads, and what it's passed
interface SharedUnit extends WritingScope {
	unit: RootUnit
	returned: string[]
	read: ReadonlySet<string>
	// cyclic roots, created with their own traversals
	own: BaseRoot[]
}

const writesByBaking = new WeakMap<Baking, Map<string, SharedWrite>>()

// arktype compares what a node's meta holds by identity, its key by content. A
// keyword's holds one object, wherever a Type reads it
const holdsObjectInMeta = ({ meta }: BaseNode): boolean =>
	Object.entries(meta).some(([k, v]) =>
		(k === "examples" ? (v as unknown[]) : [v]).some(
			value =>
				typeof value === "object" &&
				value !== null &&
				!keywordMetaObjects().has(value)
		)
	)

const keywordMetaObjects = cached(() => {
	const objects = new Set<unknown>()
	const read = (module: object) => {
		for (const value of Object.values(module)) {
			if (hasArkKind(value, "module")) read(value as object)
			else if (hasArkKind(value, "root")) {
				for (const node of value.references)
					for (const held of Object.values(node.meta)) objects.add(held)
			}
		}
	}
	read($ark.ambient as never)
	return objects
})

// the options writing a shared unit reads: not those writing an artifact's own
// validators, nor compiledInputs, which picks the unit itself
const bakingKeyOf = ({
	write,
	issues,
	sharedWrites,
	compilesValidators,
	compiledInputs,
	members,
	cells,
	interned,
	scopeNameOf,
	...rest
}: Baking): string => JSON.stringify([rest, [...members].sort()])

const sharedWritesOf = (baking: Baking): Map<string, SharedWrite> => {
	let writes = writesByBaking.get(baking)
	if (!writes) {
		const key = bakingKeyOf(baking)
		writes = baking.sharedWrites.get(key)
		if (!writes) baking.sharedWrites.set(key, (writes = new Map()))
		writesByBaking.set(baking, writes)
	}
	return writes
}

// a plain object or array holding only primitives a digest tells apart, at
// enough keys that it's smaller than a check of each
const isDigestible = (value: object): boolean => {
	if (!isPlainLiteral(value)) return false
	const keys = Reflect.ownKeys(value).filter(
		k => !(k === "length" && Array.isArray(value))
	)
	return (
		keys.length >= 4 &&
		keys.every(k => {
			const v: unknown = Reflect.get(value, k)
			return (
				typeof k === "string" &&
				typeof v !== "symbol" &&
				typeof v !== "function" &&
				!hasDomain(v, "object")
			)
		})
	)
}

const printedHolesByUnit = new WeakMap<RootUnit, string | null>()

const firstHoleName = new RegExp(holeNamePattern.source)

// the first hole name a unit's code prints, read once for each artifact writing it
const printedHoleOf = (unit: RootUnit): string | null => {
	let printed = printedHolesByUnit.get(unit)
	if (printed === undefined) {
		printed = null
		for (const [, source] of unit.members) {
			const match =
				source.includes(holeNameMarker) && source.match(firstHoleName)
			if (match) {
				printed = match[0]
				break
			}
		}
		printedHolesByUnit.set(unit, printed)
	}
	return printed
}

export class StandaloneArtifact {
	exports: Record<string, ExportedValue>
	sharedModules: Record<string, SharedModule>
	imports: Record<string, string[]>
	holeExpressions = new Map<unknown, string>()
	holeLabels = new Map<unknown, string>()
	classes = new Set<unknown>()
	checks: string[] = []
	checksAsWhole = false
	validatorNames = new Map<BaseRoot, string>()
	defaultValues = new Set<BaseRoot>()
	readRoots = new Set<BaseRoot>()
	runtimeReadRoots = new Set<BaseRoot>()
	unitRoots = new Set<BaseRoot>()
	unitsRead: [rootCount: number, units: RootUnit[]] | undefined
	writtenRead: [rootCount: number, nodes: BaseNode[]] | undefined
	// keyed by variant and id, as nodes sharing an id share a unit
	unitsByHead = new Map<string, RootUnit>()
	localNamesByUnit = new Map<RootUnit, string>()
	unit: RootUnit | undefined
	writing: WritingScope | undefined
	sharing: SharedWrite | undefined
	// whether what it creates reads a cell, so must be created after it's set
	readsCell = false
	// whether what's written is read as its code runs, not as its module loads
	defersCellReads = false
	// each cell its factory sets, from what parameter
	setCells: [cell: HoleCell, param: string][] = []
	// where its factory reads what holds a cell, keeping what set it
	heldReads: string[] = []
	// read only with `in`
	keyLookups: ReadonlySet<object>
	patternInstances: ReadonlySet<RegExp>
	defaultsByMorph: ReadonlyMap<unknown, CollectedDefault>
	defaultNames = new Map<unknown, string>()
	objectUnits: ReadonlySet<unknown>
	metas: ReadonlySet<object>
	declarations = createDeclarations()
	sharedWriters = new Map<string, string>()
	emitting = new Set<object>()
	moduleNames = new Map<object, string>()
	typedFnNames = new Map<InternalTypedFn, string>()
	stringModules: Record<ComposedString, Map<BaseRoot, string>> = {
		expression: new Map(),
		description: new Map()
	}
	links: string[] = []
	writtenValidators = new Map<string, string>()
	modules: string[] = []
	fills: string[] = []
	defaults: string[] = []
	lateNames = new Set<string>()
	comparedRoots: BaseRoot[]
	// written without holes; each factory call rekeys it
	templates = new Set<unknown>()
	exportedRoots: ReadonlySet<BaseRoot>
	checkedRoots: ReadonlySet<BaseRoot>
	factory: StandaloneFactory | undefined
	defaultChecks: readonly DefaultCheck[]
	holesByName = new Map<string, readonly unknown[]>()
	baking: Baking
	introspected: BaseRoot | undefined
	private cachesUnboundedArrays: boolean | undefined

	constructor(
		exports: Record<string, ExportedValue>,
		sharedModules: Record<string, SharedModule>,
		imports: Record<string, string[]>,
		baking: Baking,
		called?: StandaloneFactory | StandaloneIntrospection
	) {
		this.exports = exports
		this.baking = baking
		const introspected = called && "member" in called ? called : undefined
		this.introspected = introspected?.type
		this.factory = introspected ? undefined : (called as StandaloneFactory)
		this.defaultChecks = (introspected ?? this.factory)?.defaultChecks ?? []
		this.sharedModules = sharedModules
		this.imports = imports
		for (const [name, value] of Object.entries(exports)) {
			const path = appendStringifiedKey("", name)
			this.collectExport(value, path)
		}
		this.exportedRoots = new Set(this.roots)
		for (const [node] of this.defaultChecks)
			this.collectType(node.in as BaseRoot)
		this.checkedRoots = new Set(
			this.roots.filter(root => !this.exportedRoots.has(root))
		)
		// the runtime writes only en
		const locale = $ark.config.locale
		if (locale !== undefined && locale !== $ark.defaultConfig.locale)
			throwParseError(writeUnprecompilableMessage("a configured locale"))
		do {
			for (const root of this.roots) {
				if (this.unitRoots.has(root)) continue
				this.unitRoots.add(root)
				const variant = this.variantOf(root)
				for (const unit of this.unitsOf(root)) {
					for (const head of unit.roots) {
						const key = `${variant}${head.id}`
						if (!this.unitsByHead.has(key)) this.unitsByHead.set(key, unit)
					}
				}
			}
		} while (this.collectMetaTypes() || this.collectDefaultTypes())
		this.comparedRoots = this.roots
		for (const root of this.roots) {
			// only a meta may override the configured onFail
			if (root.meta.onFail === undefined && root.onFail !== $ark.cfg!.onFail)
				throwParseError(writeUnprecompilableMessage("onFail"))
		}
		// what one root's units write is read once for every artifact writing it
		const [root] = this.unitRoots
		const units = this.unitRoots.size === 1 ? this.unitsOf(root) : undefined
		let written = units && writtenByUnits.get(units)
		if (!written) {
			written = readWritten(this.units, this.writtenNodes)
			if (units) writtenByUnits.set(units, written)
		}
		let feature: keyof IssueFeatures
		for (feature in written.issues)
			if (written.issues[feature]) this.baking.issues[feature] = true
		this.metas = written.metas
		this.keyLookups = written.keyLookups
		this.patternInstances = written.patternInstances
		this.defaultsByMorph = written.defaultsByMorph
		this.objectUnits = written.objectUnits
	}

	// what it checks that arktype would itself run or throw at creation, read or
	// not. The rest only compares a read with the build's, for what was built
	// from it, so it goes with what read it
	get checksAtCreation(): boolean {
		return (
			this.defaultChecks.length > 0 ||
			(this.baking.checksTypes ? this.checks.length > 0 : this.checksAsWhole)
		)
	}

	receive(params: FactoryParam[]): void {
		const checked: CheckedHole[] = []
		for (let i = 0; i < params.length; i++) {
			const param = params[i]
			if (param.kind === "input") {
				const before = this.checks.length
				for (const [path, value] of param.reads) {
					this.compareInput(
						`p${i}`,
						path,
						value,
						param.label,
						checked,
						param.isWritable,
						param.mayBeUnset
					)
				}
				this.checksAsWhole ||= !!param.mayBeUnset && this.checks.length > before
			} else if (param.kind === "helper") {
				this.checksAsWhole = true
				this.checks.push(
					`runtime.checkHelper(p${i}, ${JSON.stringify(param.file)}, ${JSON.stringify(param.name)}, ${JSON.stringify(param.label)})`
				)
			} else if (param.kind === "progress") {
				this.checksAsWhole = true
				this.checks.push(
					`runtime.checkProgress(p${i}, ${param.at}, ${JSON.stringify(param.label)})`
				)
			} else if (this.cellOf(param.value)) {
				const cell = this.cellOf(param.value)!
				this.cellModuleOf(cell)
				this.setCells.push([cell, `p${i}`])
				this.holeLabels.set(param.value, param.label)
			} else if (this.receiveHole(param.value, `p${i}`, param.label)) {
				if (!param.isOwn) checked.push([param.value, param.kind, `p${i}`])
				if (param.kind === "class") this.classes.add(param.value)
			}
		}
		this.checkFacts(checked)
		this.refuseNameDependence()
	}

	cellOf(value: unknown): HoleCell | undefined {
		return this.baking.cells?.byHole.get(value)
	}

	// those a factory receives, as a cell holds the rest
	heldOf(holes: readonly unknown[]): readonly unknown[] {
		const { cells } = this.baking
		return cells ? holes.filter(hole => !cells.byHole.has(hole)) : holes
	}

	isShared(unit: RootUnit): boolean {
		return isSharedUnit(unit, this.baking.cells)
	}

	// declared where a call can reach it early, as an import cycle's can
	cellModuleOf(cell: HoleCell): string {
		const specifier = cellSpecifierOf(cell)
		const module: SharedModule =
			cell.text !== undefined ?
				{
					readsRuntime: true,
					imports: cell.imports ?? {},
					// through a call, as declared itself it would be named for the
					// variable, which a narrow with no description is described by
					declarations: [
						`var ${cell.name} = ${cell.rejects === undefined ? `/* @__PURE__ */ runtime.unnamed(${cell.text})` : cell.text}`
					],
					exports: [cell.name]
				}
			:	{
					readsRuntime: false,
					imports: {},
					declarations: [
						`var ${cell.name}`,
						// through arguments, as a minifier writing this into its site would
						// otherwise assign an anonymous function, naming it for the variable
						`function ${cellSetterOf(cell)}() {\n\t${cell.name} = arguments[0]\n\treturn true\n}`
					],
					exports: [cell.name, cellSetterOf(cell)]
				}
		this.sharing?.push([specifier, module])
		this.sharedModules[specifier] ??= module
		return specifier
	}

	readCell(cell: HoleCell): string {
		this.importName(this.cellModuleOf(cell), cell.name)
		return cell.name
	}

	emitCell(cell: HoleCell): string {
		if (cell.text !== undefined) return this.readCell(cell)
		// what a shared module writes runs before any site sets it
		if (this.writing && !this.defersCellReads) {
			throwInternalError(
				`Unexpected read of ${cell.name} as a shared module loads`
			)
		}
		this.readsCell = true
		return this.readCell(cell)
	}

	// what its factory runs ahead of what it creates, droppable with it
	writeSets(): string[] {
		return [
			...this.setCells.map(([cell, param]) => {
				this.importName(cellSpecifierOf(cell), cellSetterOf(cell))
				return `${cellSetterOf(cell)}(${param})`
			}),
			...this.heldReads
		]
	}

	checkFacts(checked: CheckedHole[]): void {
		// relate classes from referenced Types this factory didn't see
		for (const hole of this.classes) {
			if (!checked.some(([checkedHole]) => checkedHole === hole))
				checked.push([hole, "class", this.holeExpressions.get(hole)!])
		}
		const classesOf = <v>(valueOf: (hole: unknown) => v) =>
			Object.fromEntries(
				[...this.classes].map(hole => [
					this.holeLabels.get(hole)!,
					valueOf(hole)
				])
			)
		const classesArg = `, { ${Object.entries(
			classesOf(hole => this.holeExpressions.get(hole))
		)
			.map(([label, expression]) => `${JSON.stringify(label)}: ${expression}`)
			.join(", ")} }`
		for (const [hole, kind, expression] of checked) {
			const expected = runtime.factOfHole(
				hole,
				kind,
				classesOf(hole => hole)
			)
			const label = this.labelArg(this.holeLabels.get(hole))
			this.checks.push(
				kind === "function" && typeof expected === "number" ?
					`runtime.checkArity(${expression}, ${expected}${label})`
				:	`runtime.checkFacts(runtime.factOfHole(${expression}${kind === "function" ? "" : `, "${kind}"`}${kind === "class" ? classesArg : ""}), ${JSON.stringify(expected)}${label})`
			)
		}
	}

	// a printed hole name resolves at creation; code can't depend on it
	refuseNameDependence(): void {
		const holesByName: Record<string, unknown> = Object.create(null)
		const printedNameOf = (hole: unknown) =>
			`runtime.printable(runtime.functionNameOf(${this.holeExpressions.get(hole)}))`
		for (const hole of this.holeExpressions.keys()) {
			if (typeof hole !== "function") continue
			const name = functionNameOf(hole)
			if (!name.includes(holeNameMarker)) {
				throwInternalError(
					`Unexpected function ${this.holeLabels.get(hole)} not named by a placeholder`
				)
			}
			// one placeholder can name several functions; check they match
			const first = holesByName[name]
			if (first === undefined) holesByName[name] = hole
			else if (
				this.holeExpressions.get(hole) !== this.holeExpressions.get(first)
			) {
				this.checks.push(
					`runtime.checkFacts(${printedNameOf(hole)}, ${printedNameOf(first)}${this.labelArg(this.holeLabels.get(hole))})`
				)
			}
		}
		for (const unit of this.units) {
			const printed = printedHoleOf(unit)
			if (printed) {
				throwParseError(
					writeUnprecompilableMessage(
						`compiled code printing the name of ${this.holeLabels.get(this.holeNamed(printed)) ?? printed}`
					)
				)
			}
		}
		for (const node of this.declared) {
			const lists =
				node.is("union") ?
					node.inner.ordered ?
						[]
					:	[node.branches]
				:	sortedConstraintKeys.map(
						k => (node.inner as Record<string, unknown>)[k]
					)
			for (const list of lists) {
				if (!isArray(list)) continue
				for (let i = 1; i < list.length; i++)
					this.refuseHoleOrdering(list[i - 1] as BaseNode, list[i] as BaseNode)
			}
		}
	}

	holeNamed(name: string, read = functionNameOf): unknown {
		for (const hole of this.holeLabels.keys())
			if (typeof hole === "function" && read(hole) === name) return hole
	}

	// what names a value where a check of it throws, written after the check's
	// other arguments. A build written for size leaves it out: its checks
	// throw as often, saying "A value a validator reads" for what another names
	labelArg(label: string | undefined, after = ""): string {
		return this.baking.shortest ?
				after && `, undefined${after}`
			:	`, ${JSON.stringify(label)}${after}`
	}

	// a hole received twice is checked by identity
	receiveHole(hole: unknown, expression: string, label: string): boolean {
		const received = this.holeExpressions.get(hole)
		if (received) {
			this.checks.push(
				`runtime.checkIdentity(${expression}, ${received}${this.labelArg(label, this.labelArg(this.holeLabels.get(hole)))})`
			)
			return false
		}
		this.holeExpressions.set(hole, this.heldFrom(expression))
		this.holeLabels.set(hole, label)
		return true
	}

	// read through what a site passes, a hole a first call creates from is read
	// as the module loads, as a later write to what holds it can't change it. A
	// parameter is its own, and a Type's holes are frozen
	heldFrom(expression: string): string {
		if (!this.baking.defers || /^(?:p\d+|holes\d+\[\d+])$/.test(expression))
			return expression
		const name = `held${this.holeExpressions.size}`
		this.checks.push(`const ${name} = ${expression}`)
		return name
	}

	receiverOf(value: Foldable, id: string, label: string): string {
		if (!this.isComparedId(id))
			throwInternalError(`Comparing ${label}, whose id the scan didn't read`)
		const kind = hasArkKind(value, "root") ? "" : `, "${kindNameOf(value)}"`
		const args = `${writeId(id)}${this.labelArg(label, kind)}`
		const name = `${receiverPrefix}${hashOf(`runtime.holesOf(holder, ${args})`)}`
		this.importName(
			this.share(
				name,
				// a hoisted receiver is declared, so an import cycle can call it early
				this.baking.hoisted ?
					writeFunction(
						this.baking,
						name,
						"holder",
						`\treturn runtime.holesOf(holder, ${args})`
					)
				:	`const ${name} = /* @__PURE__ */ runtime.receiverOf(${args})`
			),
			name
		)
		return name
	}

	compareInput(
		param: string,
		path: PropertyKey[],
		value: unknown,
		root: string,
		checked: CheckedHole[],
		isWritable?: boolean,
		mayBeUnset?: boolean
	): void {
		let expression = param
		let label = root
		for (const k of path) {
			if (typeof k === "symbol") {
				return throwParseError(
					writeUnprecompilableMessage(`the symbol key of \`${label}\``)
				)
			}
			expression += `[${JSON.stringify(k)}]`
			label = appendStringifiedKey(label, k)
		}
		label = `\`${label}\``
		if (
			hasArkKind(value, "root") ||
			hasArkKind(value, "module") ||
			hasArkKind(value, "scope") ||
			hasArkKind(value, "generic")
		) {
			const [id, keyed] = keyOf(value)
			const allHoles = keyed.filter(
				hole => this.cellOf(hole)?.text === undefined
			)
			const holes = this.heldOf(allHoles)
			const isType = hasArkKind(value, "root")
			const holesName = `holes${this.checks.length}`
			if (holes.length) this.holesByName.set(holesName, holes)
			if (this.baking.checksTypes || holes.length || isWritable) {
				this.checks.push(
					`${holes.length ? `const ${holesName} = ` : ""}${this.receiverOf(value, id, label)}(${expression})`
				)
			} else if (keyed.length && mayBeUnset) {
				// a cell it reads is set by then only if what holds it has run,
				// and arktype would throw reading it even where no site sets one
				this.checks.push(
					`runtime.checkHeld(${expression}${this.labelArg(label, isType ? "" : `, "${kindNameOf(value)}"`)})`
				)
			} else if (allHoles.length)
				this.heldReads.push(`runtime.checkHeld(${expression})`)
			// relate a Module's, Scope's or Generic's classes to ours
			const related = isType ? [value, ...value.references] : this.writtenNodes
			const protos = related.flatMap(node =>
				node.is("proto") ? [node.proto] : []
			)
			for (let i = 0; i < holes.length; i++) {
				this.receiveHole(holes[i], `${holesName}[${i}]`, `${label}'s hole ${i}`)
				if (protos.includes(holes[i] as never)) this.classes.add(holes[i])
			}
			return
		}
		// e.g. a helper an import cycle left unset
		if (!path.length && typeof value === "function") {
			this.checks.push(
				`runtime.checkFunction(${expression}${this.labelArg(label)})`
			)
			return
		}
		// e.g. a config's message, read through an object the site is passed
		if (
			typeof value === "function" &&
			functionNameOf(value).includes(holeNameMarker)
		) {
			if (this.receiveHole(value, expression, label))
				checked.push([value, "function", expression])
			return
		}
		if (!hasDomain(value, "object")) {
			if (typeof value === "symbol") {
				throwParseError(
					writeUnprecompilableMessage(`${printable(value)} read from ${label}`)
				)
			}
			this.checks.push(
				`runtime.checkInput(${expression}, ${this.emit(value)}${this.labelArg(label)})`
			)
			return
		}
		// arktype validates one with a morph of its own, calling its validate
		if (isStandardSchema(value)) {
			throwParseError(
				writeUnprecompilableMessage(`the Standard Schema ${label}`)
			)
		}
		if (
			arkKindOf(value) !== undefined ||
			!(isPlainLiteral(value) || isDateObject(value) || isRegExpObject(value))
		) {
			throwParseError(
				writeUnprecompilableMessage(`${printable(value)} read from ${label}`)
			)
		}
		// a build leaving out what it verified checks one read whole, like an
		// enum's values, by a digest of its keys and values, as naming each to
		// say which changed writes them all again, each with its label
		if (!this.baking.checksTypes && isDigestible(value)) {
			this.checks.push(
				`runtime.checkDigest(${expression}, ${JSON.stringify(runtime.digestOf(value))}${this.labelArg(label)})`
			)
			return
		}
		this.checks.push(
			`runtime.checkFacts(runtime.describeShape(${expression}), ${JSON.stringify(runtime.describeShape(value))}${this.labelArg(label)})`
		)
		if (!isPlainLiteral(value)) return
		for (const k of Reflect.ownKeys(value)) {
			if (isArray(value) && k === "length") continue
			const key = isArray(value) ? Number(k) : k
			this.compareInput(
				param,
				[...path, key],
				Reflect.get(value, key),
				root,
				checked,
				isWritable,
				mayBeUnset
			)
		}
	}

	// sibling order by hash can depend on a hole's name
	refuseHoleOrdering(l: BaseNode, r: BaseNode): void {
		let i = 0
		while (i < l.hash.length && l.hash[i] === r.hash[i]) i++
		const name =
			// past a long hash's prefix, a digest of all of its JSON orders it
			(
				i >= hashedPrefixLength &&
				!(l.hash.endsWith("}") && r.hash.endsWith("}"))
			) ?
				(holeNameIn(l.json) ?? holeNameIn(r.json))
			:	[l.hash, r.hash]
					.map(hash => registeredNameAt(hash, i))
					.find(name => name?.includes(holeNameMarker))
		if (!name) return
		const hole = this.holeNamed(name, nameOf) ?? name
		throwParseError(
			writeUnprecompilableMessage(
				`an order that depends on the name of ${this.holeLabels.get(hole) ?? hole}`
			)
		)
	}

	get roots(): BaseRoot[] {
		return [...this.validatorNames.keys()]
	}

	get readsOnlyAllows(): boolean {
		return (
			!this.baking.called &&
			!this.baking.members.has("assert") &&
			!this.baking.members.has("~standard") &&
			!this.baking.members.has("withContext")
		)
	}

	// a flat unit is a module every artifact reading it shares, so one
	// artifact writing its units with dArrU writes again each another one
	// reads without it
	private get cachesArrays(): boolean {
		return (this.cachesUnboundedArrays ??=
			!this.baking.flattens && hasPolymorphicUnboundedArrays(this.roots))
	}

	variantOf(root: BaseRoot): number {
		const variant =
			(writesInPlace(root, this.baking.mutatesInput) ? 1
			: this.baking.detailsErrors && this.baking.shortest ? 2
			: 0) +
			3 * +this.baking.firstIssue +
			6 * +this.baking.shortest
		const compiled =
			variant < 2 && !this.baking.readsCallErrors ? throwingOnly + variant
			: variant !== 8 ? variant
			: !this.baking.combines || this.baking.compiledInputs.has(root.hash) ?
				// read only for allows, a validator writes no issues
				this.readsOnlyAllows ?
					0
				:	compiledForSize
			: this.cachesArrays ?
				this.baking.shapes ?
					shapedArraysForSize
				:	arraysForSize
			: this.baking.shapes ? shapedForSize
			: variant
		return this.baking.jsonInput ? jsonVariantOf(compiled) : compiled
	}

	unitsOf(root: BaseRoot): RootUnit[] {
		return rootUnitsOf(root, this.variantOf(root), this.baking.cells?.keyOf)
	}

	headUnitOf(root: BaseRoot): RootUnit {
		return this.unitsByHead.get(`${this.variantOf(root)}${root.id}`)!
	}

	// each node the units write, once: what their roots reference
	get writtenNodes(): BaseNode[] {
		if (this.writtenRead?.[0] !== this.unitRoots.size) {
			const written = new Set<BaseNode>()
			// roots written with all they reference
			const covered = new Set<BaseNode>()
			const cover = (root: BaseRoot) => {
				if (covered.has(root)) return
				const reached = root.selectReferences(isAny)
				// refsById can hold a node sharing another root's id
				const coversRoots = !reached.some(node => node.hasAlias)
				for (const node of reached) {
					written.add(node)
					if (coversRoots && node.isRoot()) covered.add(node)
				}
				covered.add(root)
			}
			// the roots units were written for first, as they reach the others
			for (const root of this.unitRoots) cover(root)
			for (const unit of this.units) {
				for (const node of unit.declared) written.add(node)
				for (const root of unit.roots) cover(root)
			}
			this.writtenRead = [this.unitRoots.size, [...written]]
		}
		return this.writtenRead[1]
	}

	writtenSelected(selects: (node: BaseNode) => boolean): BaseNode[] {
		return [...this.unitRoots].flatMap(root =>
			writtenSelectedOf(this.unitsOf(root), selects)
		)
	}

	get declared(): BaseNode[] {
		return this.units.flatMap(unit => unit.declared)
	}

	// unitRoots only grows
	get units(): RootUnit[] {
		if (this.unitsRead?.[0] !== this.unitRoots.size) {
			this.unitsRead = [
				this.unitRoots.size,
				[...new Set([...this.unitRoots].flatMap(root => this.unitsOf(root)))]
			]
		}
		return this.unitsRead[1]
	}

	get comparedValues(): unknown[] {
		return [
			// a default's own is read only by what checks it
			...this.comparedRoots.filter(root => !this.defaultValues.has(root)),
			...this.moduleNames.keys(),
			...this.typedFnNames.keys(),
			...this.declarations.valuesByRole.literal,
			...this.declarations.valuesByRole.standIn
		]
	}

	collectExport(value: unknown, path: string): void {
		if (hasArkKind(value, "root")) return this.collectType(value)
		if (hasArkKind(value, "scope") || hasArkKind(value, "generic")) return
		if (isTypedFn(value)) {
			this.collectType(value.params)
			return this.collectType(value.returns)
		}
		if (!hasArkKind(value, "module"))
			return throwParseError(writeUnprecompilableMessage(`the export ${path}`))
		for (const [k, entry] of Object.entries(value))
			this.collectExport(entry, appendStringifiedKey(path, k))
	}

	collectType(root: BaseRoot): void {
		if (this.validatorNames.has(root)) return
		const name = `validator${this.validatorNames.size}`
		this.validatorNames.set(root, name)
		this.lateNames.add(name)
	}

	collectMetaTypes(): boolean {
		const typeCount = this.validatorNames.size
		const visited = new Set<object>()
		const collect = (value: unknown): void => {
			if (!hasDomain(value, "object") || visited.has(value)) return
			visited.add(value)
			if (isNode(value)) {
				if (value.isRoot()) this.collectType(value)
			} else if (isPlainLiteral(value))
				for (const v of Object.values(value)) collect(v)
		}
		for (const node of this.writtenSelected(holdsObjectMeta))
			for (const v of Object.values(node.meta)) collect(v)
		return this.validatorNames.size > typeCount
	}

	// a default inlined by its parent still needs a validator
	collectDefaultTypes(): boolean {
		const typeCount = this.validatorNames.size
		const collect = (value: BaseRoot) => {
			if (!this.validatorNames.has(value)) this.defaultValues.add(value)
			this.collectType(value)
		}
		for (const node of this.writtenSelected(holdsDefaults)) {
			if (node.is("optional") && node.defMorph) collect(node.requiredValue)
			else if (node.is("sequence")) {
				for (const [value] of node.defaultables ?? [])
					collect(node.requiredOf(value))
			}
		}
		return this.validatorNames.size > typeCount
	}

	writeCreateBody(configured: Configured): string {
		this.writeSharedUnits()
		const values = Object.values(this.exports).map(value =>
			this.exportOf(value)
		)
		const statements = [
			writeFixConfig(configured),
			// no validators: only Scopes, Generics and their Modules
			...(this.roots.length ?
				this.writeBody(values)
			:	[this.declarations.statements.join("\n"), this.modules.join("\n")]),
			`return ${values.length === 1 ? values[0] : `[${values.join(", ")}]`}`
		]
		return statements.filter(statement => statement).join("\n\n")
	}

	// each export's validator as [callee, ...args], creatable from the imports alone
	writeCalls(): string[][] | undefined {
		if (!this.roots.length || this.baking.defers) return
		this.writeSharedUnits()
		const names = Object.values(this.exports).map(value =>
			hasArkKind(value, "root") ? this.readValidator(value) : undefined
		)
		this.writeBody()
		if (
			this.writtenValidators.size !== names.length ||
			this.declarations.statements.length ||
			this.sharedWriters.size ||
			this.localUnits.length ||
			this.links.length ||
			this.defaults.length ||
			this.modules.length ||
			this.fills.length
		)
			return
		const imported = new Set(Object.values(this.imports).flat())
		const calls: string[][] = []
		for (const name of names) {
			const written = (name && this.writtenValidators.get(name)) ?? ""
			const interned = /^runtime\.interned\(("[^"]*"), \(\) => (.*)\)$/s.exec(
				written
			)
			const call = /^([\w$]+)\(\s*((?:[\w$]+,\s*)*[\w$]+)?\s*\)$/.exec(
				interned ? interned[2] : written
			)
			const reads = call && [call[1], ...(call[2]?.split(/,\s*/) ?? [])]
			if (!reads?.every(read => imported.has(read))) return
			if (interned) {
				this.importName("arktype/runtime", "interned")
				reads.unshift("interned", interned[1])
			}
			calls.push(reads)
		}
		return calls
	}

	writeFactory(index: number, configured: Configured): string {
		const { type, params, internedBy } = this.factory!
		this.writeSharedUnits()
		const value = this.validatorNames.get(type as never) ?? this.exportOf(type)
		const defaults = this.writeDefaultChecks()
		const holes =
			internedBy === undefined ? undefined : (
				this.heldOf(keyOf(type)[1]).map(hole => this.holeExpressions.get(hole)!)
			)
		const body = this.writeBody([value, ...defaults.map(({ check }) => check)])
		body.push(...defaults.map(({ check }) => check), `return ${value}`)
		const defaultKeys =
			defaults.length ? `, [${defaults.map(({ key }) => key).join(", ")}]` : ""
		if (!holes)
			return this.writeFactoryFunction(index, params, configured, body)
		const interned = `runtime.${this.internsByHolder ? "internIn" : "intern"}(${this.internTableOf(internedBy!)}, [${holes.join(", ")}], ${this.baking.defers ? "function ()" : "() =>"} {\n${body.filter(statement => statement).join("\n\n")}\n}${defaultKeys})`
		// one holding none bakes as it's created
		const bakedAfter =
			this.internsAcrossModules &&
			this.validatorFormOf(type as never).bakedAfter
		return this.writeFactoryFunction(index, params, configured, [
			`return ${bakedAfter ? `runtime.bakeInto(${interned}, ${this.writeBakedAfter(type as never, bakedAfter)})` : interned}`
		])
	}

	// what this module reads of a Type holding holes, baked into the validator
	// whichever module's factory created it. Its declarations are its own, as
	// the factory's body runs only for the first
	private writeBakedAfter(
		root: BaseRoot,
		bakedAfter: ReadonlySet<IntrospectionMember>
	): string {
		const { declarations, sharedWriters } = this
		this.declarations = createDeclarations()
		this.sharedWriters = new Map()
		const attributes = `{ ${this.emitIntrospection(root, new Set(bakedAfter)).join(", ")} }`
		const statements = [
			...this.declarations.statements,
			this.sharedWriterDeclarations
		].filter(statement => statement)
		this.declarations = declarations
		this.sharedWriters = sharedWriters
		return statements.length ?
				`(() => {\n${statements.join("\n")}\nreturn ${attributes}\n})()`
			:	attributes
	}

	// a factory's holes tell the validators of one key apart, whichever module
	// created each; a validator holding none is interned where it's written
	private internTableOf(internedBy: number): string {
		const type = this.factory!.type as never
		return (
			this.internsAcrossModules ?
				`runtime.internedTable(${JSON.stringify(this.internKeyOf(type, this.validatorFormOf(type)))})`
			: this.internsByHolder ? `interned${internedBy}`
			: writeLazyRead(`interned${internedBy}`, "runtime.internTable()")
		)
	}

	// whether a factory's table is what an object its module declares keys in
	// the runtime, as a build written for size reads it: a factory it writes
	// is a const, which nothing reaches before its module declared the object,
	// so the table needn't be created by whichever call comes first
	get internsByHolder(): boolean {
		return internsByHolder(this.baking) && !this.internsAcrossModules
	}

	get internsAcrossModules(): boolean {
		// as never, as above: the docs' checker can't instantiate a factory's Type
		const type = this.factory!.type as never
		return (
			hasArkKind(type, "root") &&
			this.heldOf(keyOf(type)[1]).length > 0 &&
			this.internNameOf(type) !== undefined
		)
	}

	private internNameOf(root: BaseRoot): string | undefined {
		const { interned } = this.baking
		return (
			interned ? interned.get(root)
			: this.exportedRoots.has(root) ? this.contentNameOf(root)
			: undefined
		)
	}

	// names a Type a site creates that another may create equal, which arktype
	// returns as one value. A validator keeps the members its creator bakes, so
	// only those written alike share one
	private internKeyOf(root: BaseRoot, form: ValidatorForm): string | undefined {
		const named = this.internNameOf(root)
		if (named === undefined) return
		const { called, readsAllows, exposesCheck, piped } = form.reads
		return hashOf(
			JSON.stringify([
				named,
				// each module picks what's smallest for what it holds, and each
				// site what it's optimized for, and a validator behaves alike
				// however it's written
				bakingKeyOf({
					...this.baking,
					combines: false,
					shapes: false,
					shortest: false,
					flattens: false,
					defersIssues: false,
					strategy: ""
				}),
				[...form.members].sort(),
				form.isTemplate,
				called,
				readsAllows,
				!!exposesCheck,
				piped
			])
		)
	}

	// what arktype keys a node by, read in one module: each node's content in its
	// Scope and its original's, which key equal nodes apart. Each binding of the root
	// returned another value, which a child's key can't see. A cycle's aliases and a
	// Scope it can't name are told apart by identity
	private contentNameOf(root: BaseRoot): string | undefined {
		if (root.hasAlias) return
		const nodes = [...contentNodesOf(root)]
		if (nodes.some(holdsObjectInMeta)) return
		const { scopeNameOf } = this.baking
		const scopeName = ({ $ }: BaseNode) =>
			$.isBuiltin ? $.name : scopeNameOf?.($)
		const bindings = bindingsOf(root).map(scopeName)
		const scopes = nodes.flatMap(node =>
			[node, originalOf(node)].map(scopeName)
		)
		return [...bindings, ...scopes].includes(undefined) ? undefined : (
				`${keyOf(root)[0]} ${contentKeyOf(root)} ${bindings.join()} ${scopes.join()}`
			)
	}

	writeRekeying(read: string): string[] {
		const { type } = this.factory!
		const holes = this.heldOf(keyOf(type as never)[1])
		// holes matching a received value's are keyed by that value
		const received = [...this.holesByName].find(
			([, received]) =>
				received.length === holes.length &&
				received.every((hole, i) => hole === holes[i])
		)?.[0]
		return [
			...this.checks,
			`return ${
				holes.length ?
					`runtime.rekeyed(${read}, ${received ?? `[${this.emitAll(holes)}]`})`
				:	read
			}`
		]
	}

	writeIntrospection(
		{ member, type, data, params, thrown }: StandaloneIntrospection,
		index: number,
		configured: Configured
	): string {
		this.receive(params)
		this.writeSharedUnits()
		const parts = new DataParts()
		const value = this.baked(member, () =>
			member === "toJsonSchema" ?
				this.writeDataParts(
					parts,
					this.writeJsonSchema(
						type,
						() => {
							if (thrown) throw thrown
							return data
						},
						{ isRead: true, parts }
					),
					this.jsonSchemaParts
				)
			: member === "expression" ? this.emitExpression(type)
			: member === "description" ? this.emitDescription(type)
			: this.readJson(type)
		)
		this.assertBakedWithin()
		const defaults = this.writeDefaultChecks()
		return this.writeFactoryFunction(index, params, configured, [
			...(defaults.length ?
				[...this.writeBody(), ...defaults.map(({ check }) => check)]
			:	this.declarations.statements),
			`return ${value}`
		])
	}

	// a function baking members into the validator it's passed, or into each
	// of a module namespace's
	writeBake({ bakes, members }: StandaloneBake, index: number): string {
		const bake = (root: BaseRoot, read: string) =>
			`runtime.bakeInto(${read}, { ${this.emitIntrospection(root, new Set(members)).join(", ")} })`
		const bakeEach = (namespace: BakedNamespace, read: string): string[] =>
			Object.entries(namespace).flatMap(([name, value]) => {
				const at = `${read}[${JSON.stringify(name)}]`
				return hasArkKind(value, "root") ?
						[bake(value, at)]
					:	bakeEach(value, at)
			})
		const [param, baked] =
			hasArkKind(bakes, "root") ?
				["validator", `return ${bake(bakes, "validator")}`]
			:	[
					"namespace",
					`// a cycle may load it before the module exporting them
try {
${bakeEach(bakes, "namespace").join("\n")}
} catch {}
return namespace`
				]
		return writeFunction(
			this.baking,
			`factory${index}`,
			param,
			[
				this.declarations.statements.join("\n"),
				this.sharedWriterDeclarations,
				baked
			]
				.filter(statement => statement)
				.join("\n\n")
		)
	}

	get sharedWriterDeclarations(): string {
		return [...this.sharedWriters]
			.map(([writer, name]) => `const ${name} = ${writer}`)
			.join("\n")
	}

	writeFactoryFunction(
		index: number,
		params: FactoryParam[],
		configured: Configured,
		statements: string[]
	): string {
		return writeFunction(
			this.baking,
			`factory${index}`,
			params.map((_, i) => `p${i}`).join(", "),
			[
				writeFixConfig(configured),
				...this.writeSets(),
				...this.checks,
				...statements
			]
				.filter(statement => statement)
				.join("\n\n")
		)
	}

	writeDefaultChecks(): { check: string; key: string }[] {
		return this.defaultChecks.map(([node, defaultValue, key]) => {
			const input = node.in as BaseRoot
			// keyed by traversal, value and their holes
			const [inputId, inputHoles] = traversalKeyOf(input)
			const [valueId, valueHoles] = encodeKey(defaultValue, undefined, "value")
			const defaultKey = `[${JSON.stringify(hashOf(`${inputId} ${valueId}`))}, [${this.emitAll([...inputHoles, ...valueHoles])}]]`
			return {
				check: `runtime.checkDefault(${this.readByRuntime(input)}, ${this.emit(defaultValue)}, ${key === null ? "null" : this.emit(key)}, ${defaultKey})`,
				key: defaultKey
			}
		})
	}

	get localUnits(): RootUnit[] {
		return this.units.filter(unit => !this.isShared(unit))
	}

	writeSharedUnits(): void {
		for (const unit of this.units)
			if (this.isShared(unit)) this.writeShared(unit)
	}

	specifierOf(name: string): string {
		return `~arktype/${this.baking.strategy && `${this.baking.strategy}/`}${
			this.baking.defers ? "deferred/" : ""
		}${this.baking.hoisted ? "hoisted/" : ""}${name}`
	}

	readValue(name: string): string {
		return this.baking.hoisted ? `${name}()` : name
	}

	writeShared(unit: RootUnit): void {
		const specifier = this.specifierOf(unit.name)
		if (this.sharedModules[specifier]) return
		const writes = sharedWritesOf(this.baking)
		// content-equal units share a name, though not always a unit
		let write = writes.get(unit.name)
		if (!write) {
			this.sharing = write = []
			this.writeSharedModule(unit, specifier)
			this.sharing = undefined
			writes.set(unit.name, write)
		}
		for (const [written, module] of write)
			this.sharedModules[written] ??= module
	}

	writeSharedModule(unit: RootUnit, specifier: string): void {
		const declarations = this.declarations
		const returned = returnedOf(unit, this.baking)
		const writing: SharedUnit = {
			unit,
			returned,
			read: namesReadBy(unit, returned),
			own: unit.roots.filter(root =>
				unit.refs.some(
					ref => isNode(ref) && unit.names[ref.id] === unit.names[root.id]
				)
			),
			params: [],
			args: [],
			imports: {},
			shapesByName: {},
			cellReads: {},
			narrowedBy: {}
		}
		this.writing = writing
		this.declarations = createDeclarations()
		this.unit = unit
		for (const root of writing.own) {
			writing.shapesByName[unit.names[root.id]] = this.declareConst(
				root,
				"shape",
				"{}"
			)
		}
		const refs = this.writeSharedRefs(writing)
		const links = writing.own.map(root => {
			const shape = writing.shapesByName[unit.names[root.id]]
			returned.push(shape)
			return this.writeFilledShape(
				root,
				shape,
				unit,
				this.traversalsOf(root, unit)
			)
		})
		const [moduleDeclarations, scope] =
			this.baking.flattens ?
				[this.writeFlatUnit(writing, refs, links)]
			:	this.writeScopedUnit(writing, refs, links)
		moduleDeclarations.push(...this.writeUnitNodes(writing))
		if (scope) {
			for (const root of unit.roots) {
				const name = unit.names[root.id]
				scope.nodes[name] = `runtime.freeze(${this.writeShape(
					root,
					name,
					unit,
					this.traversalsOf(root, unit)
				)})`
			}
		}
		this.declarations = declarations
		this.unit = undefined
		this.writing = undefined
		this.sharing!.push([
			specifier,
			{
				readsRuntime: true,
				imports: writing.imports,
				declarations: moduleDeclarations,
				scope,
				exports: [
					unit.name,
					...unit.roots.map(root => `${unit.names[root.id]}Node`),
					...(this.baking.flattens ?
						returnedOf(unit, this.baking).filter(name => name)
					:	[])
				]
			}
		])
	}

	// the refs a unit's members read, declared unless received or imported
	writeSharedRefs(writing: SharedUnit): string[] {
		const { unit, read } = writing
		return unit.refs.flatMap((value, i) => {
			const name = refNameOf(unit.name, i)
			if (!read.has(name)) return []
			const cell = this.cellOf(value)
			if (cell) {
				if (cell.text !== undefined) writing.narrowedBy[name] = cell
				else writing.cellReads[name] = this.readCell(cell)
				return []
			}
			const { statements } = this.declarations
			const declared = statements.length
			const { readsCell } = this
			this.readsCell = false
			this.defersCellReads = true
			const emitted = this.emitRef(value)
			this.defersCellReads = false
			// e.g. a site whose description prints a cell's name, read as it fails
			if (this.readsCell) {
				if (statements.length !== declared) {
					throwInternalError(
						`Unexpected declaration of what reads a cell in ${unit.name}`
					)
				}
				writing.cellReads[name] = `(${emitted})`
				this.readsCell = readsCell
				return []
			}
			this.readsCell = readsCell
			const exported = /^runtime\.([\w$]+)$/.exec(emitted)?.[1]
			if (!this.baking.flattens) {
				const received =
					exported ? emitted
					: isLiteralSite(value, emitted) ? this.readSite(emitted)
					: undefined
				if (received === undefined) return [`const ${name} = ${emitted}`]
				// a unit's function receives what the runtime and other units share
				writing.params.push(name)
				writing.args.push(received)
				return []
			}
			// a flat module reads what the runtime exports by the ref's name
			if (exported) {
				this.importName("arktype/runtime", `${exported} as ${name}`)
				return []
			}
			// as it does a pattern the ref declares
			if (
				hasDomain(value, "object") &&
				isRegExpObject(value) &&
				statements.length === declared + 1
			) {
				statements[declared] =
					`const ${name}${statements[declared].slice(`const ${emitted}`.length)}`
				this.declarations.namesByValue.set(value, name)
				return []
			}
			return [`const ${name} = ${emitted}`]
		})
	}

	// a flat module declares its traversals at the top level, importing what it reads
	writeFlatUnit(
		writing: SharedUnit,
		refs: string[],
		links: string[]
	): string[] {
		const { unit, returned, read } = writing
		for (const name in unit.dependencies) {
			if (!read.has(name)) continue
			const dependency = unitOf(unit.dependencies[name][0], unit)
			this.importName(this.specifierOf(dependency.name), name)
		}
		const prologue = [...this.declarations.statements, ...refs]
		return [
			...writing.params.map(
				(param, i) => `const ${param} = ${writing.args[i]}`
			),
			...prologue,
			...this.declareMembers(unit, [...prologue, ...links, ...returned]),
			...links,
			`const ${unit.name} = [${returned.join(", ")}]`
		]
	}

	// a scoped unit's traversals are returned by one call, passed what they read
	writeScopedUnit(
		writing: SharedUnit,
		refs: string[],
		links: string[]
	): [declarations: string[], scope: UnitScope | undefined] {
		const { unit, returned, read } = writing
		const dependencies = this.dependenciesOf(unit, read)
		const [dependencyParams, dependencyArgs] = writeDependencies(
			dependencies,
			this.baking.shortest
		)
		const prologue = [...this.declarations.statements, ...refs]
		const statements = [
			...prologue,
			...this.declareMembers(unit, [...prologue, ...links, ...returned]),
			...links
		]
		// bind hot Direct runtime helpers as closure locals in unbundled standalone units
		// to avoid ESM namespace property lookups on every field check
		if (
			this.baking.shortest &&
			statements.some(
				line =>
					line.includes("function _$d(") ||
					line.includes("runtime.dNO(") ||
					line.includes("runtime.dObjK(")
			)
		) {
			const lifted = new Set<string>()
			for (const line of statements)
				for (const [, name] of line.matchAll(hotDirectRuntime)) lifted.add(name)

			if (lifted.size) {
				for (const name of lifted) {
					const param = `_${name}`
					if (!writing.params.includes(param)) {
						writing.params.push(param)
						writing.args.push(`runtime.${name}`)
					}
				}
				for (let i = 0; i < statements.length; i++) {
					statements[i] = statements[i].replace(
						hotDirectRuntime,
						(_, name: string) => `_${name}`
					)
				}
			}
		}
		const params = [...dependencyParams, ...writing.params]
		const array =
			params.length || prologue.length || links.length ?
				undefined
			:	this.writeUnitArray(unit, returned)
		const template =
			!array &&
			!params.length &&
			!links.length &&
			!Object.keys(writing.imports).length &&
			this.writeTemplateCall(unit, prologue, returned)
		const built =
			array ??
			(template ||
				writeScopeCall(
					params,
					[...dependencyArgs, ...writing.args],
					statements,
					returned,
					this.baking.shortest
				))
		const scope: UnitScope | undefined =
			this.baking.hoisted || links.length || template ?
				undefined
			:	{
					name: unit.name,
					dependencies,
					params: writing.params,
					args: writing.args,
					statements,
					returned,
					nodes: {},
					declaresOnlyRefs: !this.declarations.statements.length
				}
		return [
			this.baking.hoisted ?
				[
					`var ${unit.name}Unit`,
					`function ${unit.name}() {\n\treturn ${writeLazyRead(`${unit.name}Unit`, built)}\n}`
				]
			:	[
					`const ${unit.name} = ${array ? "" : `${template ? "" : noInlineOf(this.baking.shortest)}/* @__PURE__ */ `}${built}`
				],
			scope
		]
	}

	// each root's node: a cyclic root's shape, or one built from its traversals
	writeUnitNodes(writing: SharedUnit): string[] {
		const { unit, returned } = writing
		return unit.roots.map(root => {
			const name = unit.names[root.id]
			const shape = writing.shapesByName[name]
			const isChecker = this.isCheckerNode(root, unit)
			const readsCtx = this.writesCheckerNodes && root.allowsCtx
			return writeValue(
				this.baking.hoisted,
				`${name}Node`,
				shape ? `${this.readValue(unit.name)}[${returned.indexOf(shape)}]`
				: isChecker ?
					`runtime.${isDirectIn(unit, root) ? "dCheckerNode" : "checkerNode"}(${this.traversalsOf(root, unit)[0]}${root.reportsPred ? ", true" : ""})`
				: readsCtx ? this.writeCtxNode(root, unit)
				: `runtime.freeze(${this.writeShape(
						root,
						this.readValue(`${name}Node`),
						unit,
						this.traversalsOf(root, unit).map(
							traversal =>
								`${this.readValue(unit.name)}[${returned.indexOf(traversal)}]`
						)
					)})`,
				!shape && (isChecker || readsCtx)
			)
		})
	}

	// a node reading its ctx, from its flags and traversals. Nearly each is of
	// a checker that only checks, whose Allows is declared from its Apply, so
	// the runtime creates that one's node from its Apply alone, and the Allows
	// is declared only for what else reads it
	writeCtxNode(root: BaseRoot, unit: RootUnit): string {
		const flags = this.writeShapeFlags(root, unit)
		const traversals = this.traversalsOf(root, unit)
		const [allows, apply] = traversals
		const reportsPred = flags === "{ checksCtx: true, reportsPred: true }"
		return (
				traversals.length === 2 &&
					(reportsPred || flags === "{ checksCtx: true }") &&
					unit.members.some(
						([name, source]) =>
							name === allows &&
							source === `/* @__PURE__ */ runtime.allowsReadingCtx(${apply})`
					)
			) ?
				`runtime.readingCtxNode(${apply}${reportsPred ? ", true" : ""})`
			:	`runtime.ctxNode(${[flags, ...traversals].join(", ")})`
	}

	// whether a node may be written as the checker declared beside it
	get writesCheckerNodes(): boolean {
		return (
			this.baking.flattens && this.baking.detailsErrors && this.baking.combines
		)
	}

	// a node only transforming by a checker declared beside it, all of it read off that
	isCheckerNode(root: BaseRoot, unit: RootUnit): boolean {
		return (
			this.writesCheckerNodes &&
			isCheckerIn(unit, root) &&
			shapeFlags.every(
				flag => flag === "reportsPred" || !!root[flag] === (flag === "tfs")
			)
		)
	}

	// units differing only by their patterns share a template they pass them to
	writeTemplateCall(
		unit: RootUnit,
		prologue: string[],
		returned: string[]
	): string | undefined {
		const params: string[] = []
		const args: string[] = []
		const statements: string[] = []
		const declared: string[] = []
		for (const statement of prologue) {
			const [, name, value] = /^const (\w+) = ([^]*)$/.exec(statement) ?? []
			if (!name) return
			// a ref to a pattern the unit declares is passed the pattern
			if (params.includes(value) && /^literal\d+$/.test(value))
				params[params.indexOf(value)] = name
			else if (declared.some(read => new RegExp(`\\b${read}\\b`).test(value)))
				statements.push(statement)
			else {
				params.push(name)
				args.push(value)
			}
			declared.push(name)
		}
		if (!args.some(arg => arg.startsWith("/"))) return
		const body = [
			...statements,
			...this.declareMembers(unit, [...statements, ...returned]),
			`return [${returned.join(", ")}]`
		]
			.join("\n")
			.split(unit.name)
			.join("template")
		if (/\bliteral\d+\b/.test(body)) return
		// what a failure expects is passed, so units differing by theirs share
		// it: the last a ctx is passed where it fails data or a key, and the
		// last failsKey is
		const descriptions: string[] = []
		const shared = body.replace(
			/(ctx\._e\(\w+, "(?:[^"\\]|\\.)*", |ctx\._k\((?:\w+, ){2}"(?:[^"\\]|\\.)*", |runtime\.failsKey\(ctx, \w+(?:, "(?:[^"\\]|\\.)*"){2}, |runtime\.failsKeyRead\(ctx, \w+, "(?:[^"\\]|\\.)*", [\w$]+(?:\.[\w$]+|\["(?:[^"\\]|\\.)*"\])?, "(?:[^"\\]|\\.)*", )("(?:[^"\\]|\\.)*")\)/g,
			(_, call: string, description: string) => {
				if (!descriptions.includes(description)) descriptions.push(description)
				return `${call}d${descriptions.indexOf(description)})`
			}
		)
		const named = [
			...params.map(param => param.split(unit.name).join("template")),
			...descriptions.map((_, i) => `d${i}`)
		]
		args.push(...descriptions)
		const name = `template${hashOf(`${named} ${shared}`)}`
		this.importName(
			this.share(
				name,
				writeFunction(this.baking, name, named.join(", "), shared),
				{},
				shared.includes("runtime.")
			),
			name
		)
		return `${name}(${args.join(", ")})`
	}

	// traversals reading no other name of their unit need no scope
	writeUnitArray(unit: RootUnit, returned: string[]): string | undefined {
		const sourcesByName = new Map(
			this.declareMembers(unit, returned).map(declaration => {
				const [, name, source] = /^const ([\w$]+) = ([\S\s]*)$/.exec(
					declaration
				)!
				return [name, source]
			})
		)
		for (const source of sourcesByName.values())
			if (source.match(/[\w$]+/g)!.some(name => sourcesByName.has(name))) return
		const sources = returned.map(name => (name ? sourcesByName.get(name) : ""))
		if (sources.includes(undefined)) return
		return `[${sources.join(", ")}]`
	}

	// traversals read neither `this` nor `arguments`
	declareMembers(unit: RootUnit, readers: string[]): string[] {
		const called = calledMembersOf(unit.members, readers)
		const forwarded = forwardedOf(called)
		// an Allows shares its params' text with an Apply, unless only .allows is read
		const dropsCtx = this.baking.shortest || this.readsOnlyAllows
		const declarations = called.flatMap(([name, source]) => {
			if (forwarded.has(name)) return []
			// plain params; size and writing traversals drop a trailing unread ctx.
			// Most of a big program's traversals never run, and V8 parses an arrow
			// nested in a function in full at load, a function expression only
			// once it's called, unless parenthesized
			const written = source.replace(
				/^function\(([^)]*)\) {/,
				(signature, params: string) => {
					const read =
						(
							(dropsCtx || isWriting(name)) &&
							!/\bctx\b/.test(source.slice(signature.length))
						) ?
							params.replace(/, ctx$/, "")
						:	params
					return `${this.baking.shortest ? `(${read}) => {` : `function (${read}) {`}${
						// a writing traversal is strict even where a bundle's format
						// isn't; an ES module's code is strict as written
						isWriting(name) && !this.baking.esm ? `\n"use strict"\n` : ""
					}`
				}
			)
			return `const ${name} = ${this.readsCells(written)}`
		})
		for (const [name, target] of forwarded)
			declarations.push(`const ${name} = ${target}`)
		return declarations
	}

	// a ref read as its code runs, once the site holding the cell has, or a
	// cell holding its function's text, which a checker holds itself where the
	// function reads only its argument, or only tests it and rejects with a
	// message, importing what the text reads of other modules
	readsCells(fn: string): string {
		if (!this.writing) return fn
		const { cellReads, narrowedBy } = this.writing
		const refs = [...Object.keys(cellReads), ...Object.keys(narrowedBy)]
		return refs.length ?
				fn.replace(
					new RegExp(
						`(runtime\\.(?:narrowed(By|WithCtx|Rejecting)|dPred(By|Dyn|Ctx))\\(\\(\\) => |runtime\\.(dNaBy|dNaRej|dOptNaBy|dOptNaRej|dNaF|dNaRejF)\\(((?:[^()"']|"(?:[^"\\\\]|\\\\.)*")*,\\s*)\\(\\) => )?\\b(${refs.join("|")})\\b`,
						"g"
					),
					(
						_,
						narrows: string | undefined,
						kind: "By" | "WithCtx" | "Rejecting" | undefined,
						dPredKind: "By" | "Dyn" | "Ctx" | undefined,
						dNaKind:
							| "dNaBy"
							| "dNaRej"
							| "dOptNaBy"
							| "dOptNaRej"
							| "dNaF"
							| "dNaRejF"
							| undefined,
						dNaArgs: string | undefined,
						ref: string
					) => {
						const cell = narrowedBy[ref]
						if (!cell) return `${narrows ?? ""}${cellReads[ref]}`
						const held =
							dNaKind === "dNaBy" ?
								cell.rejects === undefined &&
								`runtime.dNaP(${dNaArgs}${cell.text}`
							: dNaKind === "dNaRej" ?
								cell.rejects !== undefined &&
								`runtime.dNa(${dNaArgs}${cell.rejects}`
							: dNaKind === "dOptNaBy" ?
								cell.rejects === undefined &&
								`runtime.dOptNaP(${dNaArgs}${cell.text}`
							: dNaKind === "dOptNaRej" ?
								cell.rejects !== undefined &&
								`runtime.dOptNa(${dNaArgs}${cell.rejects}`
							: dNaKind === "dNaF" ?
								cell.rejects === undefined &&
								`runtime.dNaFP(${dNaArgs}${cell.text}`
							: dNaKind === "dNaRejF" ?
								cell.rejects !== undefined &&
								`runtime.dNaFR(${dNaArgs}${cell.rejects}`
							: dPredKind === "By" ?
								cell.rejects === undefined && `runtime.dPred(${cell.text}`
							: dPredKind === "Dyn" || dPredKind === "Ctx" ?
								cell.rejects !== undefined && `runtime.dPredRej(${cell.rejects}`
							: kind === "By" ?
								cell.rejects === undefined && `runtime.narrowed(${cell.text}`
							:	kind &&
								cell.rejects !== undefined &&
								`runtime.rejectsWith(${cell.rejects}`
						if (!held) return `${narrows ?? ""}${this.readCell(cell)}`
						for (const specifier in cell.imports) {
							for (const name of cell.imports[specifier])
								this.importName(specifier, name)
						}
						return held
					}
				)
			:	fn
	}

	// a module's only validator compiles as it loads, others at their first call
	validatorOnLoad(fn: string): string {
		return (
				this.baking.compilesValidators &&
					!this.baking.shortest &&
					!this.baking.defers
			) ?
				`(${fn})`
			:	fn
	}

	traversalsOf(root: BaseRoot, unit: RootUnit): string[] {
		const name = unit.names[root.id]
		return unit.traversals[
			unit.roots.findIndex(head => unit.names[head.id] === name)
		]
	}

	pushesNoPath(root: BaseRoot): boolean {
		const unit = this.headUnitOf(root)
		const apply = this.traversalsOf(root, unit)?.[1]
		const source = unit.members.find(([name]) => name === apply)?.[1]
		return source !== undefined && pushesNoPath(source)
	}

	read(specifier: string, name: string, param = name, arg = param): string {
		this.importName(specifier, name)
		if (!this.writing || param === arg) return arg
		// a local can't take the name of the import it reads, as `const a = a()`
		// would read itself
		const local = param === name ? `${name}Read` : param
		if (!this.writing.params.includes(local)) {
			this.writing.params.push(local)
			this.writing.args.push(arg)
		}
		return local
	}

	importName(specifier: string, name: string): void {
		const names = ((this.writing?.imports ?? this.imports)[specifier] ??= [])
		if (!names.includes(name)) names.push(name)
	}

	// each array of traversals the unit reads, by the names read at its indices
	dependenciesOf(
		unit: RootUnit,
		read: ReadonlySet<string>
	): Record<string, string[]> {
		const namesBySource: Record<string, string[]> = {}
		for (const name in unit.dependencies) {
			if (!read.has(name)) continue
			const dependency = unitOf(unit.dependencies[name][0], unit)
			const index = dependency.traversals.flat().indexOf(name)
			const isShared = this.isShared(dependency)
			if (isShared)
				this.importName(this.specifierOf(dependency.name), dependency.name)
			const source =
				isShared ?
					this.readValue(dependency.name)
				:	this.localNamesByUnit.get(dependency)!
			namesBySource[source] ??= []
			namesBySource[source][index] = name
		}
		return namesBySource
	}

	// closed over what it's passed, so every Type reading a unit shares its code
	shareUnitFunction(params: string, body: string): string {
		const name = `local${hashOf(`${params}\n${body}`)}`
		this.importName(
			this.share(
				name,
				writeFunction(this.baking, name, params, body, false),
				{},
				body.includes("runtime.")
			),
			name
		)
		return name
	}

	writeBody(eagerReads?: string[]): string[] {
		const traversals = this.localUnits.map((unit, i) => {
			this.localNamesByUnit.set(unit, `traversals${i}`)
			const returned = returnedOf(unit, this.baking)
			const read = namesReadBy(unit, returned)
			const declared = unit.refs.flatMap((_, i) =>
				read.has(refNameOf(unit.name, i)) ? [i] : []
			)
			this.unit = unit
			const refs = declared.map(i => this.emitRef(unit.refs[i]))
			this.unit = undefined
			const [dependencyParams, dependencyArgs] = writeDependencies(
				this.dependenciesOf(unit, read),
				this.baking.shortest
			)
			const prologue = declared.map(
				(i, position) => `const ${refNameOf(unit.name, i)} = refs[${position}]`
			)
			// minifiers inline a call passing an array, not a rest parameter
			const unitFunction = this.shareUnitFunction(
				[...dependencyParams, "...refs"].join(", "),
				[
					...prologue,
					...this.declareMembers(unit, [...prologue, ...returned]),
					`return [${returned.join(", ")}]`
				].join("\n")
			)
			const args = [...dependencyArgs, ...refs]
			return `const traversals${i} = ${noInlineOf(this.baking.shortest)}${unitFunction}(${args.join(", ")})`
		})
		// written before filtering, as a meta can read a later one
		const validators = [...this.validatorNames].map(
			([root, name]) => [root, name, this.writeValidator(root)] as const
		)
		const written = validators.filter(
			([root]) => !this.defaultValues.has(root) || this.readRoots.has(root)
		)
		this.writtenValidators = new Map(
			written.map(([, name, validator]) => [name, validator.created()])
		)
		const deferred =
			eagerReads &&
			this.writeDeferred(
				traversals,
				written.map(([, name, validator]) => [name, validator]),
				eagerReads
			)
		return (
			deferred ?? [
				this.declarations.statements.join("\n"),
				this.sharedWriterDeclarations,
				traversals.join("\n"),
				this.links.join("\n"),
				[...this.writtenValidators]
					.map(([name, validator]) => `const ${name} = ${validator}`)
					.join("\n\n"),
				this.defaults.join("\n"),
				this.modules.join("\n"),
				this.fills.join("\n")
			]
		)
	}

	// splits a body into what a load must run, as what a module reads of it and
	// its checks read, and a function creating the rest at a validator's first call
	writeDeferred(
		traversals: string[],
		validators: (readonly [string, WrittenValidator])[],
		eagerReads: string[]
	): string[] | undefined {
		if (!this.baking.defers || !validators.length) return
		const statements = [
			...this.declarations.statements,
			...[...this.sharedWriters].map(
				([writer, name]) => `const ${name} = ${writer}`
			)
		]
		const declaredBy = new Map<string, string>()
		for (const statement of statements)
			declaredBy.set(/^const ([\w$]+) =/.exec(statement)![1], statement)
		const validatorsByName = new Map(validators)
		const fillsByName = new Map<string, string[]>()
		for (const fill of this.fills) {
			const target = /^runtime\.freeze\(runtime\.assign\(([\w$]+),/.exec(
				fill
			)![1]
			fillsByName.set(target, [...(fillsByName.get(target) ?? []), fill])
		}
		// nothing a load runs may read what only a first call creates
		const late = new Set(
			[...traversals, ...this.defaults].map(
				statement => /^const ([\w$]+) =/.exec(statement)![1]
			)
		)
		const eager = new Set<string>()
		const reads: string[] = [...eagerReads, ...this.modules]
		while (reads.length) {
			const read = reads.pop()!
			for (const word of read.match(/[\w$]+/g) ?? []) {
				if (late.has(word)) return
				if (eager.has(word)) continue
				const declared = declaredBy.get(word)
				const validator = validatorsByName.get(word)
				if (!declared && !validator) continue
				eager.add(word)
				if (declared) reads.push(declared)
				if (validator) reads.push(...validator.attributes)
				reads.push(...(fillsByName.get(word) ?? []))
			}
		}
		const eagerValidators = validators.filter(([name]) => eager.has(name))
		// e.g. a body creating only a Module's Scope
		if (!eagerValidators.length) return
		const isEager = (statement: string) =>
			eager.has(/^const ([\w$]+) =/.exec(statement)![1])
		const lateBody = [
			...statements.filter(statement => !isEager(statement)),
			...traversals,
			...this.links,
			...validators
				.filter(([name]) => !eager.has(name))
				.map(([name, validator]) => `const ${name} = ${validator.created()}`),
			...this.defaults,
			...this.fills.filter(
				fill => !eager.has(/assign\(([\w$]+),/.exec(fill)![1])
			)
		]
		const parts = eagerValidators.map(([, validator]) => validator.parts)
		const shared = parts.length > 1
		const load =
			shared ?
				`const load = runtime.once(function () {\n${lateBody.join("\n")}\nreturn [${parts.join(", ")}]\n})`
			:	""
		return [
			statements.filter(isEager).join("\n"),
			load,
			eagerValidators
				.map(([name, validator], i) => {
					const thunk =
						shared ?
							`() => load()[${i}]`
						:	`function () {\n${lateBody.join("\n")}\nreturn ${validator.parts}\n}`
					return `const ${name} = ${validator.created(thunk)}`
				})
				.join("\n\n"),
			this.modules.join("\n"),
			this.fills
				.filter(fill => eager.has(/assign\(([\w$]+),/.exec(fill)![1]))
				.join("\n")
		]
	}

	writeValidator(root: BaseRoot): WrittenValidator {
		const form = this.validatorFormOf(root)
		const { members, reads, isTemplate, ownsValidator, unconfigured } = form
		const exposes = reads.readsAllows || !!reads.exposesCheck
		const [applied, allows, isCompact] = this.emitRootApply(root, {
			asValidator: ownsValidator,
			readsAllows: exposes,
			unconfigured,
			pipes: form.pipes,
			// a validator nothing calls fails only by its assert
			throws:
				!isTemplate &&
				!ownsValidator &&
				preciseFormOf(this.baking, members, unconfigured, reads) === "object"
		})
		const { id, held, meta, attributes, onFail } = this.attributesOf(root, form)
		const { defers } = this.baking
		const fusing = fusedApplierOf(this.baking, form, applied)
		const fused = defers && fusing ? boundApplierOf(fusing, exposes) : fusing
		const making = fused ? undefined : madeApplierOf(form, applied, allows)
		// a node a creator is passed has to exist as it's called, where parts don't
		const made =
			defers && making && allows !== `${making.args}[0]` ? undefined : making
		// a template's parts are read by position
		const writesId =
			this.baking.holdsIds && (isTemplate || !!held || this.isComparedId(id))
		const written = writtenAttributesOf(
			this.baking,
			writesId,
			form,
			attributes,
			meta,
			onFail
		)
		const createsWith = !isTemplate && ownsValidator && form.byRuntime
		const rootApply = () =>
			typeof applied === "string" ? applied : (
				`${this.emitApplier(applied)}(${applied.args})`
			)
		// a validator's own calling convention around what's read of its node,
		// which a first call creates, so a deferring build reads it as parts
		const fromNode =
			(
				!defers &&
				ownsValidator &&
				!isCompact &&
				!isTemplate &&
				!form.byRuntime &&
				typeof applied === "object" &&
				allows === `${applied.args}.allows`
			) ?
				applied
			:	undefined
		const make =
			fused ? undefined
			: made ? this.emitApplier({ ...made, readsAllows: exposes })
			: fromNode ?
				this.emitApplier({
					...fromNode,
					params: fromNode.params.replace(/^node\b/, "node, configuredOnFail"),
					apply:
						form.pipes ?
							`runtime.callingRootApply([, ${fromNode.apply}], configuredOnFail)`
						:	`(rootApply => (data, _, onFail) => rootApply(data, onFail))(${fromNode.apply})`
				})
			: !ownsValidator ? undefined
			: isCompact ? rootApply()
			: form.pipes ?
				defers ? "runtime.callingDeferredRootApply"
				:	"runtime.callingRootApply"
			:	"([, rootApply]) => (data, _, onFail) => rootApply(data, onFail)"
		const [fusedParts, ...fusedRest] = fused?.args.split(", ") ?? []
		const parts =
			fused ? fusedParts
			: made ? made.args
			: fromNode ? fromNode.args
			: ownsValidator && isCompact ? allows
			: make ? `[${allows}, ${rootApply()}]`
			: defers ? `[${rootApply()}, ${allows}]`
			: ""
		const isBound =
			!!fused || !!made || (ownsValidator && (isCompact || form.pipes))
		const partsArgs = (load?: string): string[] => {
			const read =
				load ?
					isBound ? `[, ${load}]`
					:	`runtime.deferred(${load})`
				: defers && isBound ? `[, () => ${parts}]`
				: undefined
			if (fused) return [read ?? fusedParts, ...fusedRest]
			if (make) return [make, read ?? parts]
			return read ? [`...${read}`] : [rootApply(), allows]
		}
		const rest = [
			...(createsWith ?
				[
					writesId ? writeId(id) : "undefined",
					...(held ? [...written, held]
					: written[0] === `{ meta: ${emptyMetaOf(this.baking)} }` ? []
					: written)
				]
			:	[
					...written,
					...(!this.baking.holdsIds ? []
					: held ? [writeId(id), held]
					: onFail ? [writesId ? writeId(id) : "undefined", "undefined"]
					: writesId ? [writeId(id)]
					: [])
				]),
			...(onFail ? [onFail] : [])
		]
		const creator =
			isTemplate ? "["
			: !form.byRuntime ?
				`${this.creatorOf(
					form,
					fused,
					made ?
						allows === `${made.args}[0]` ?
							"parts"
						:	"node"
					: fromNode ? "node"
					: undefined
				)}(`
			: createsWith ? "runtime.createValidatorWith("
			: "runtime.createValidator("
		const closer = isTemplate ? "]" : ")"
		const internKey = held ? undefined : this.internKeyOf(root, form)
		return {
			parts,
			attributes: [
				...fusedRest,
				...rest,
				...(held && !this.baking.holdsIds ? [held] : [])
			],
			created: load => {
				const created = `${creator}\n\t${[...partsArgs(load), ...rest].join(",\n\t")}\n${closer}`
				if (held) {
					return this.baking.holdsIds ?
							created
						:	`runtime.holdHoles(${created}, ${writeId(id)}, ${held})`
				}
				if (!internKey) return created
				const interned = `runtime.interned(${JSON.stringify(internKey)}, () => ${created})`
				return form.bakedAfter ?
						`runtime.bakeInto(${interned}, { ${this.emitIntrospection(root, new Set(form.bakedAfter)).join(", ")} })`
					:	interned
			}
		}
	}

	validatorFormOf(root: BaseRoot): ValidatorForm {
		const isTemplate = this.templates.has(root)
		const isRuntimeRead = this.runtimeReadRoots.has(root)
		const baked = this.baking.bakedByRoot.get(root)?.members ?? []
		let members: ReadonlySet<ValidatorMember> =
			isRuntimeRead || baked.length ?
				new Set([
					...this.baking.members,
					...baked,
					...(isRuntimeRead ? defaultMembers : [])
				])
			:	this.baking.members
		// a build reading a module at a time bakes what each module reads of a
		// Type where it reads it, as a module importing one does, so equal Types
		// created apart key alike, as arktype returns them as one value. One
		// holding holes is baked where its factory interns it
		const bakedAfter =
			(
				!isTemplate &&
				!this.baking.interned &&
				!this.baking.freezes &&
				(this.heldOf(keyOf(root)[1]).length ?
					this.factory?.type === (root as never) && this.internsAcrossModules
				:	this.internNameOf(root) !== undefined)
			) ?
				new Set(
					introspectionMembers.filter(
						member => members.has(member) && !this.baking.members.has(member)
					)
				)
			:	undefined
		if (bakedAfter?.size) {
			members = new Set(
				[...members].filter(member => !bakedAfter.has(member as never))
			)
		}
		const byRuntime = isCreatedByRuntime(members, this.baking)
		const ownsValidator =
			!isTemplate &&
			(!this.baking.shortest || byRuntime) &&
			members.has("methods")
		const unconfigured = !this.baking.readsConfig && !root.meta.onFail
		return {
			members,
			reads: isRuntimeRead ? wholeReads : this.baking,
			isTemplate,
			ownsValidator,
			unconfigured,
			pipes: canPipe(this.baking, members, unconfigured),
			byRuntime,
			bakedAfter: bakedAfter?.size ? bakedAfter : undefined
		}
	}

	attributesOf(root: BaseRoot, form: ValidatorForm): ValidatorAttributes {
		const keepsMeta = form.members.has("meta")
		// emit meta before keying so an unemittable value is named
		const meta =
			!keepsMeta ? undefined
			: keywordMetas().has(root.meta) ? emptyMetaOf(this.baking)
			: this.emit(root.meta)
		const [id, allHoles] = (
			this.checkedRoots.has(root) ?
				traversalKeyOf
			:	keyOf)(root)
		const holes = this.heldOf(allHoles)
		assertDescribed(root)
		return {
			id,
			held:
				holes.length && !form.isTemplate ?
					`[${this.emitAll(holes)}]`
				:	undefined,
			meta,
			attributes: [
				...(keepsMeta ? [`meta: ${meta}`] : []),
				...this.emitIntrospection(root, form.members as Set<ValidatorMember>)
			],
			// without its meta, a validator still fails as the meta's onFail does
			onFail:
				!keepsMeta && root.meta.onFail ? this.emit(root.meta.onFail) : undefined
		}
	}
	creatorOf(
		form: ValidatorForm,
		applier: RootApplier | undefined,
		makes: CreatedFrom | undefined
	): string {
		const [params, body] = creatorSourceOf(this.baking, form, applier, makes)
		const name = `create${hashOf(`${params}\n${body}`)}`
		this.importName(
			this.share(
				name,
				writeFunction(this.baking, name, params, body),
				this.failureImports(applier?.failure)
			),
			name
		)
		return name
	}

	emitIntrospection(root: BaseRoot, baked: Set<ValidatorMember>): string[] {
		const members = this.bakedMembersOf(root, baked)
		const decided = introspectionMembers.filter(
			member => baked.has(member) && !this.baking.members.has(member)
		)
		if (
			totalBaked(this.bakedLengths) > this.baking.bakedLimit &&
			decided.length &&
			this.baking.bakedByRoot.get(root)?.lost
		) {
			// what it bakes having lost track of what reads it is left out
			// rather than fail the build, so reading it throws
			this.bakedLengths = {}
			for (const member of decided) baked.delete(member)
			return this.emitIntrospection(root, baked)
		}
		this.assertBakedWithin()
		return members
	}

	private bakedMembersOf(
		root: BaseRoot,
		baked: ReadonlySet<ValidatorMember>
	): string[] {
		const members: string[] = []
		const bakes = (member: IntrospectionMember) => baked.has(member)
		if (bakes("expression")) {
			this.baking.issues.holdsExpression = true
			members.push(`expression: ${this.emitExpression(root)}`)
		}
		if (bakes("description"))
			members.push(`description: ${this.emitDescription(root)}`)
		if (bakes("json") || bakes("toJSON")) {
			const json = this.baked(bakes("json") ? "json" : "toJSON", () =>
				this.readJson(root)
			)
			if (bakes("json")) members.push(`json: ${json}`)
			if (bakes("toJSON"))
				members.push(`toJSON: ${frozen(this.baking, `() => ${json}`)}`)
		}
		// its schemas for each target and their replays hold much alike, so all
		// are written before any is declared
		const parts = new DataParts()
		const writerOf = (write: () => unknown): JsonSchemaWriter => {
			const values: unknown[] = []
			const text = this.writeJsonSchemaWriter(root, write, values, parts)
			return { text, values }
		}
		const standard =
			bakes("~standard.jsonSchema") ?
				(["input", "output"] as const).map(io =>
					supportedJsonSchemaTargets.map(target =>
						writerOf(() => root["~standard"].jsonSchema[io]({ target }))
					)
				)
			:	[]
		const written = bakes("toJsonSchema") && writerOf(() => root.toJsonSchema())
		const bakedTexts = new Set(
			[written || [], ...standard].flat().map(({ text }) => text)
		)
		// set in members, it's read where the build can't see what target code
		// passes, so each is baked, a text like another's declared once
		const bakesEachTarget = this.baking.members.has("toJsonSchema")
		// else only targets whose text is already baked
		const targets =
			written ?
				supportedJsonSchemaTargets.map(target => {
					const writer = writerOf(() => root.toJsonSchema({ target }))
					return bakesEachTarget || bakedTexts.has(writer.text) ?
							writer
						:	undefined
				})
			:	[]
		const ignoresFallback = written && this.writesWithoutFallback(root)
		// where code may pass it options, as the build sees code do where it
		// bakes ~standard.jsonSchema with it, a call's fallback writes the
		// default and each target whose text is baked
		const replays =
			(
				written &&
				!ignoresFallback &&
				(bakes("~standard.jsonSchema") ||
					this.baking.members.has("toJsonSchema"))
			) ?
				this.baked("toJsonSchema", () => [
					...supportedJsonSchemaTargets.map(
						(target, i) => targets[i] && this.writeReplayOf(root, target, parts)
					),
					this.writeReplayOf(root, undefined, parts)
				])
			:	[]
		const writerText = (text: string) =>
			this.writeDataParts(parts, text, this.jsonSchemaParts)
		const declare = ({ text, values }: JsonSchemaWriter) =>
			this.declareJsonSchema(writerText(text), values)
		const standardWriters = this.baked("~standard.jsonSchema", () =>
			standard.map(writers => `[${writers.map(declare).join(", ")}]`)
		)
		if (written) {
			this.baked("toJsonSchema", () => {
				const writtenName = declare(written)
				const byTarget = targets.map(target => {
					if (!target) return 0
					const text = writerText(target.text)
					return (
						this.jsonSchemaNameOf(text) ??
						this.declareJsonSchema(text, target.values)
					)
				})
				const replayed = replays.map(replay => (replay ? declare(replay) : 0))
				members.push(
					replayed.some(Boolean) ?
						`toJsonSchema: runtime.replayedJsonSchema(${writtenName}, [${byTarget.join(", ")}], [${replayed.join(", ")}])`
					:	`toJsonSchema: runtime.bakedJsonSchema(${writtenName}, [${byTarget.join(", ")}]${ignoresFallback ? ", 1" : ""})`
				)
			})
		}
		if (standardWriters.length) {
			members.push(
				`"~standard": { jsonSchema: runtime.bakedStandardJsonSchema(${standardWriters.join(", ")}) }`
			)
		}
		return members
	}

	// the chars each introspection member of the Type being written bakes
	private bakedLengths: BakedLengths = {}
	private bakingMember: IntrospectionMember | undefined

	private baked<t>(member: IntrospectionMember, write: () => t): t {
		const outer = this.bakingMember
		this.bakingMember = member
		try {
			return write()
		} finally {
			this.bakingMember = outer
		}
	}

	private assertBakedWithin(): void {
		const lengths = this.bakedLengths
		this.bakedLengths = {}
		if (totalBaked(lengths) > this.baking.bakedLimit)
			throwParseError(writeBakedLimitMessage(lengths, this.baking.bakedLimit))
	}

	private countBaked(text: string): void {
		if (this.bakingMember === undefined) return
		this.bakedLengths[this.bakingMember] =
			(this.bakedLengths[this.bakingMember] ?? 0) + text.length
	}

	// a fallback a call passes, as hono-openapi does, changes nothing where none writes
	writesWithoutFallback(root: BaseRoot): boolean {
		let fellBack = false
		const fallback = flatMorph(
			root.$.cfg.toJsonSchema.fallback,
			(code, handler: Fn) => [
				code,
				(ctx: object) => {
					fellBack = true
					return handler(ctx)
				}
			]
		) as ToJsonSchema.HandlerByCode
		try {
			this.baking.write(() => {
				root.toJsonSchema({ fallback })
				for (const target of supportedJsonSchemaTargets)
					root.toJsonSchema({ target, fallback })
			})
		} catch {
			return false
		}
		return !fellBack
	}

	// nodes share json unless it prints a hole
	readJson(root: BaseRoot): string {
		const parts = new DataParts()
		const written = this.writeData(uncountedJsonOf(root.json), { parts })
		const writer: DataPartWriter = {
			prefix: "json",
			valueOf: text => `runtime.deepFreeze(${text})`,
			declarationOf: (name, value) =>
				writeValue(this.baking.hoisted, name, value),
			readsRuntime: true,
			declareLocal: value =>
				this.declarations.namesByValue.get(value) ??
				this.declareConst(value, "json", value),
			readIn: name => this.readValue(name),
			read: (specifier, name) =>
				this.read(specifier, name, name, this.readValue(name))
		}
		if (holdsLocal(root.json)) {
			const value = writer.valueOf(this.writeDataParts(parts, written, writer))
			this.countBaked(value)
			return (
				this.declarations.namesByValue.get(root.json) ??
				this.declareConst(root.json, "json", value)
			)
		}
		// its module imports what it holds, as what's read here can't
		const name = this.dataPartsOf(parts, writer).declare(parts.at(written))
		return writer.read(this.specifierOf(name), name)
	}

	// each part of data its text repeats, declared once
	private writeDataParts(
		parts: DataParts,
		text: string,
		writer: DataPartWriter
	): string {
		return parts.write(text, this.dataPartsOf(parts, writer).read)
	}

	private dataPartsOf(parts: DataParts, writer: DataPartWriter) {
		const moduleOf = (part: DataPart): DataPartModule => {
			if (part.module) return part.module
			const imports: Record<string, string[]> = {}
			const held: DataPart[] = []
			const value = writer.valueOf(
				parts.write(part.text, heldPart => {
					const { name } = moduleOf(heldPart)
					imports[this.specifierOf(name)] = [name]
					held.push(heldPart)
					return writer.readIn(name)
				})
			)
			return (part.module = {
				name: `${writer.prefix}${hashOf(value)}`,
				value,
				imports,
				held
			})
		}
		const declare = (part: DataPart): string => {
			const { name, value, imports, held } = moduleOf(part)
			if (!part.isDeclared) {
				part.isDeclared = true
				for (const heldPart of held) declare(heldPart)
				this.countBaked(value)
				this.share(
					name,
					writer.declarationOf(name, value),
					imports,
					writer.readsRuntime
				)
			}
			return name
		}
		const read = (part: DataPart): string | undefined => {
			if (part.local) {
				if (!writer.declareLocal) return
				const value = writer.valueOf(parts.write(part.text, read))
				this.countBaked(value)
				return writer.declareLocal(value)
			}
			const name = declare(part)
			return writer.read(this.specifierOf(name), name)
		}
		return { declare, read }
	}

	share(
		name: string,
		declaration: string,
		imports: Record<string, string[]> = {},
		readsRuntime = true
	): string {
		const specifier = this.specifierOf(name)
		const module: SharedModule = {
			readsRuntime,
			imports,
			declarations: [declaration],
			exports: [name]
		}
		this.sharing?.push([specifier, module])
		this.sharedModules[specifier] ??= module
		return specifier
	}

	readConstant(name: string, value: string): string {
		return this.read(
			this.share(name, writeValue(this.baking.hoisted, name, value)),
			name,
			name,
			this.readValue(name)
		)
	}

	// a site written once for every unit reading it
	readSite(emitted: string): string {
		const name = `site${hashOf(emitted)}`
		// an object is parenthesized to be an arrow's value, not its body
		const value = emitted[0] === "{" ? `(${emitted})` : emitted
		this.importName(
			this.share(name, writeValue(this.baking.hoisted, name, value)),
			name
		)
		return this.readValue(name)
	}

	readFailure(name: keyof typeof failureSources): string {
		return this.read(this.declareFailure(name), name)
	}

	declareFailure(name: keyof typeof failureSources): string {
		const [params, body] = failureSources[name]
		return this.share(
			name,
			writeFunction(
				this.baking,
				name,
				params,
				typeof body === "string" ? body : (
					body(invalidErrorsOf(this.baking.defersIssues))
				),
				name === "applyBy"
			),
			{},
			name === "invalid" || name === "invalidCall"
		)
	}

	failureImports(
		failure: keyof typeof failureSources | undefined
	): Record<string, string[]> {
		return failure ? { [this.declareFailure(failure)]: [failure] } : {}
	}

	// toJsonSchema() with the fallback a call passes, where arktype doesn't
	// read what one returns
	writeReplayOf(
		root: BaseRoot,
		target: ToJsonSchema.Target | undefined,
		parts: DataParts
	): JsonSchemaWriter | undefined {
		const write = (opts: TracedOptions) =>
			root.toJsonSchema(target ? { target, ...opts } : opts)
		let trace: FallbackTrace | undefined
		let thrown: unknown
		try {
			assertBakeableJsonSchema(root)
			trace = this.baking.write(() =>
				traceFallbacks(root, (fallback, writers) => {
					try {
						return write({ fallback, [unionJsonSchemaWritersKey]: writers })
					} catch (e) {
						throw (thrown = e)
					}
				})
			)
		} catch (e) {
			if (e === thrown || e instanceof ParseError) return
			throw e
		}
		if (!trace) return
		const values: unknown[] = []
		let replay: string | undefined
		try {
			replay = this.replayOf(trace, root, write, values, parts)
		} catch (e) {
			// e.g. a context holding a symbol key
			if (e instanceof ParseError) return
			throw e
		}
		return replay ? { text: parts.add(replay), values } : undefined
	}

	private replayOf(
		trace: FallbackTrace,
		root: BaseRoot,
		write: (opts: TracedOptions) => unknown,
		values: unknown[],
		parts: DataParts
	): string | undefined {
		const configured = root.$.cfg.toJsonSchema.fallback
		const firstCalls = new Map<string, number>()
		for (const step of trace.steps) {
			if ("code" in step && !firstCalls.has(step.code))
				firstCalls.set(step.code, step.call)
		}
		return writeReplay(
			trace,
			value => this.writeData(value, { values, parts }),
			(code, call) => {
				// the config module's, which configure() keeps as the program runs
				if (
					configured[code as ToJsonSchema.Code] !==
					ToJsonSchema.defaultConfig.fallback[code as never]
				)
					return `runtime.configuredFallbackOf(${JSON.stringify(code)})`
				// arktype throws at the first it can't convert, naming where it is
				if (call === undefined || firstCalls.get(code) !== call) return
				try {
					traceFallbacks(
						root,
						(fallback, writers) =>
							write({
								fallback: Object.fromEntries(
									fallbackCodes.map(c => [c, c === code ? undefined : fallback])
								),
								[unionJsonSchemaWritersKey]: writers
							}),
						true
					)
				} catch (e) {
					if (!(e instanceof ToJsonSchema.Error)) throw e
					// its context printed at runtime, results included
					const header = e.message.slice(0, e.message.indexOf("\n") + 1)
					return this.declareJsonSchema(
						`runtime.fallbackThrower(${JSON.stringify(code)}, ${this.emitString(header)})`,
						[]
					)
				}
			},
			(text, isLocal) => parts.add(text, undefined, isLocal)
		)
	}

	declareJsonSchema(writer: string, values: unknown[]): string {
		this.countBaked(writer)
		const declared = this.jsonSchemaNameOf(writer)
		if (declared) return declared
		// only a Date needs a declaration beside the validator
		if (values.some(value => typeof value === "object"))
			return this.declareConst(writer, "jsonSchema", writer)
		const written = this.declarations.valuesByRole.jsonSchema
		const name = `jsonSchema${written.length}`
		written.push(writer)
		this.sharedWriters.set(writer, name)
		return name
	}

	jsonSchemaNameOf(writer: string): string | undefined {
		return (
			this.sharedWriters.get(writer) ??
			this.declarations.namesByValue.get(writer)
		)
	}

	writeJsonSchemaWriter(
		root: BaseRoot,
		write: () => unknown,
		values: unknown[],
		parts: DataParts
	): string {
		return `() => ${this.writeJsonSchema(root, write, { values, parts })}`
	}

	// a part is read from a function, so each read has objects of its own
	get jsonSchemaParts(): DataPartWriter {
		return {
			prefix: "schema",
			valueOf: text => text,
			declarationOf: (name, value) =>
				writeFunction(this.baking, name, "", `\treturn ${value}`, false),
			readsRuntime: false,
			readIn: name => `${name}()`,
			read: (specifier, name) => {
				this.importName(specifier, name)
				return `${name}()`
			}
		}
	}

	// a schema read only via a validator throws where it's read
	writeJsonSchema(
		root: BaseRoot,
		write: () => unknown,
		{
			isRead = false,
			values = [],
			parts
		}: { isRead?: boolean; values?: unknown[]; parts: DataParts }
	): string {
		try {
			assertBakeableJsonSchema(root)
			let schema: unknown
			let thrown: unknown
			const writeOnce = () => {
				try {
					return write()
				} catch (e) {
					throw (thrown = e)
				}
			}
			try {
				schema = isRead ? writeOnce() : this.baking.write(writeOnce)
			} catch (e) {
				if (e instanceof ToJsonSchema.Error)
					return `runtime.throwJsonSchemaError(${JSON.stringify(e.code)}, ${this.emitString(e.message)}, ${this.writeData(e.context, { values })})`
				// e.g. a defaulted key intersected with an index signature
				if (e === thrown && e instanceof ParseError)
					return `runtime.throwParseError(${this.emitString(e.message)})`
				if (e instanceof ParseError) throw e
				throwParseError(
					`${writeUnprecompilableMessage("a JSON Schema whose writing throws")}: ${String(e)}`
				)
			}
			return `(${this.writeData(schema, { parts })})`
		} catch (e) {
			if (isRead || !(e instanceof ParseError)) throw e
			return `runtime.throwUnbaked(${JSON.stringify(e.message)})`
		}
	}

	writeData(
		value: unknown,
		opts: WriteDataOptions = {},
		seen = new Set<object>()
	): string {
		if (
			opts.values &&
			(typeof value === "function" ||
				typeof value === "symbol" ||
				typeof value === "bigint" ||
				(hasDomain(value, "object") && isDateObject(value)))
		) {
			opts.values.push(value)
			const text = this.emit(value)
			return opts.parts ? opts.parts.add(text, undefined, true) : text
		}
		if (typeof value === "string") {
			const text = this.emitString(value)
			return opts.parts && value.includes(holeNameMarker) ?
					opts.parts.add(text, undefined, true)
				:	text
		}
		if (value === undefined) return "void 0"
		if (
			value === null ||
			typeof value === "number" ||
			typeof value === "boolean"
		)
			return printablePrimitive(value)
		const written = opts.parts?.writtenAs(value as object)
		if (written) return written
		if (seen.has(value as object)) {
			return throwParseError(
				writeUnprecompilableMessage("cyclic introspection data")
			)
		}
		const prototype = hasDomain(value, "object") && prototypeOf(value)
		const isPlainArray = prototype === Array.prototype && Array.isArray(value)
		if (
			(!isPlainArray && prototype !== Object.prototype && prototype !== null) ||
			Object.getOwnPropertySymbols(value).length
		) {
			return throwParseError(
				writeUnprecompilableMessage(
					`introspection holding ${
						prototype ?
							`an instance of ${constructorNameOf(value as object) || "an anonymous class"}`
						:	printable(value)
					}`
				)
			)
		}
		seen.add(value as object)
		let text: string
		try {
			if (isPlainArray)
				text = `[${(value as unknown[]).map(v => this.writeData(v, opts, seen)).join(", ")}]`
			else {
				const entries = Object.entries(value as object).map(
					// a __proto__ key would set an object literal's prototype
					([k, v]) =>
						`${k === "__proto__" ? `["__proto__"]` : JSON.stringify(k)}: ${this.writeData(v, opts, seen)}`
				)
				if (prototype === null) entries.unshift("__proto__: null")
				text = `{ ${entries.join(", ")} }`
			}
		} finally {
			seen.delete(value as object)
		}
		return opts.parts ? opts.parts.add(text, value as object) : text
	}

	emitRootApply(
		root: BaseRoot,
		opts: RootApplyOptions
	): [rootApply: string | RootApplier, allows: string, isCompact: boolean] {
		const { asValidator, readsAllows, unconfigured, throws } = opts
		// a checker transforms by its t, so each is created alike
		const variant = this.variantOf(root)
		const checks = isChecker(root, variant)
		const direct = isDirectChecker(root, variant)
		// a narrow that only tests its data or rejects with a message is passed a
		// ctx of its checker's, which fails at a site as a check does. Each a
		// checker reaches is written as one, but through an alias, whose compiled
		// code passes it the root's ctx
		const sitesRejections =
			checks && this.baking.detailsErrors && !root.hasAlias
		const hasFailingMorph =
			root.hasMorph && (!direct || directTransformFlags(root) !== 0)
		const pureDefaultMorph =
			!direct && root.hasMorph && !reachesFailingMorph(root)
		const callbacks =
			hasFailingMorph ||
			declares(
				root,
				node =>
					node.is("predicate") &&
					!raisesNothing(node.predicate) &&
					!(sitesRejections && testsOrRejects.has(node.predicate))
			)
		if (!this.baking.detailsErrors) {
			return this.emitUndetailedApply(
				root,
				callbacks ? "Traversal" : "InternalTraversal",
				opts
			)
		}
		// callbacks only into runtime keywords report into ArkErrors
		const reportsIssues =
			!root.hasAlias &&
			!hasFailingMorph &&
			!callbacks &&
			!declares(
				root,
				node =>
					node.is("union") && !node.discriminant && !isDecidedByAllows(node)
			) &&
			// errors count their issues, and hold no branches
			!this.unitsOf(root).some(unit =>
				unit.members.some(
					([, source]) =>
						source.includes("ctx.errN") || source.includes("ctx.pushBr")
				)
			)
		if (reportsIssues) assertReportsIssues(this.unitsOf(root))
		const ctx =
			this.baking.firstIssue ?
				reportsIssues ?
					this.baking.stopsAtFirst ?
						"ArkErrors"
					:	"FirstIssues"
				:	"FirstIssueTraversal"
			: reportsIssues ? "ArkErrors"
			: callbacks ? "Traversal"
			: "InternalTraversal"
		// first-issue traversals drop the rest when finalized
		const appliesErrors = !this.baking.firstIssue || reportsIssues
		const runsNarrow = declares(
			root,
			node => node.is("predicate") && !isKeyword(node.predicate)
		)
		// for speed, issues reported into ArkErrors are found once read, unless a
		// callback, which runs when arktype would run it
		const unreads = reportsIssues && this.baking.defersIssues && !runsNarrow
		const [callErrors, elementErrors] =
			unreads ?
				["runtime.unreadCallErrors", "runtime.unreadElements"]
			:	["runtime.applyCallErrors", "runtime.applyElements"]
		const refOf = (param: RootApplyParam) =>
			param === "Traversal" ?
				ctx === "Traversal" || ctx === "FirstIssueTraversal" ?
					this.emitRaisingTraversal(ctx)
				:	`runtime.${ctx}`
			: param === "config" ? "runtime.runtimeConfig"
			: param === "TransformErrors" ? param
			: param === "applyRejected" ?
				appliesErrors ? "runtime.applyNodeErrors"
				:	"runtime.applyRejected"
			:	this.emit(rootApplyRuntime[param])
		const strategy = root.applyMode
		// an undiscriminated union's Transform finds its branch; a checker's t trusts its Allows
		const isArrow =
			!root.hasAlias &&
			(strategy === "allows" ||
				(strategy === "transform" &&
					(!hasFailingMorph || pureDefaultMorph) &&
					(checks || !(root.is("union") && !root.discriminant))))
		const tfs = strategy === "transform" && !checks
		const [flat, traversals] =
			isArrow && appliesErrors && !root.allowsCtx ?
				this.compactPartsOf(root, tfs ? [0, 1, 2] : [0, 1], asValidator)
			:	[]
		const canFuse =
			asValidator &&
			tfs &&
			(!hasFailingMorph || pureDefaultMorph) &&
			!writesInPlace(root, this.baking.mutatesInput) &&
			!runsNarrow &&
			!declares(
				root,
				node => node.is("predicate") && !raisesNothing(node.predicate)
			)
		if (traversals) {
			// errors that wait are of the class compiled code reports into, and a
			// build holding one writes its errors to find their issues once read
			if (unreads) this.baking.issues.findsOnRead = true
			const Ctx = refOf("Traversal")
			const local = !Ctx.startsWith("runtime.")
			// they're ArkErrors unless passed
			const passedCtx = unreads && Ctx === "runtime.ArkErrors" ? "" : `, ${Ctx}`
			// a unified root applies by its Allows
			const apply = this.appliedIndexOf(root) ? "apply" : "allows"
			const pattern =
				flat ?
					[
						...new Set(flat.map((_, i) => ["allows", apply, "transform"][i]))
					].join(", ")
				: !asValidator && this.baking.shortest ?
					`[allows${
						apply === "apply" ? ", apply"
						: tfs ? ","
						: ""
					}${tfs ? ", transform" : ""}]`
				:	`{ 0: allows${apply === "apply" ? ", 1: apply" : ""}${tfs ? ", 2: transform" : ""} }`
			const valid =
				direct ?
					root.tfs ?
						"allows.t(data)"
					:	"data"
				: checks ? "allows.t?.(data) ?? data"
				: tfs ? "transform(data)"
				: "data"
			const parts = flat ? [...new Set(flat)].join(", ") : traversals
			const elements =
				asValidator && !tfs && !direct && this.elementTraversalsOf(root)
			if (elements) {
				const elNode =
					root.is("intersection") ?
						root.structure?.sequence?.variadic
					:	undefined
				const refinedPatEl = elNode ? isRefinedPattern(elNode) : false
				const args = `[${traversals}[0], ${traversals}[${this.appliedIndexOf(root)}], ${elements}]`
				if (unreads && !this.baking.shortest) {
					const fast =
						this.baking.readsCallErrors ?
							writeFastApply(root, this.baking.firstIssue, "allowsElement")
						:	undefined
					if (fast?.startIdx) {
						const rejectedLoop =
							refinedPatEl ?
								`for (let i = 0, len = data.length; i < len; i++) { const e = data[i]; if (!allowsElement(e)) { runtime.rejected(allowsElement, e); return i } }`
							:	`for (let i = 0, len = data.length; i < len; i++) if (!allowsElement(data[i])) return i`
						const isFirstCtx = passedCtx === ", runtime.FirstIssues"
						const fastFn =
							isFirstCtx ? "runtime.unreadFastFirst"
							: passedCtx ? "runtime.unreadFastCallErrors"
							: "runtime.unreadFastCall"
						const fastCtx = isFirstCtx ? "" : passedCtx
						return [
							this.emitApplier({
								readsAllows,
								// monomorphic per-validator element loop + compiled static-path error walkers
								params: `{ 2: allowsElement }, onFail, rejectedIn = data => {
	${rejectedLoop}
}${fast.locals ? `, ${fast.locals}` : ""}, _fw = { c: ${fast.collect}, z: ${fast.summarize}, p: void 0 }`,
								apply: `(data, ...args) => {
	if (!Array.isArray(data)) return ${fastFn}(_fw, data, 0, args[0], args[1], onFail${fastCtx})
	const i = rejectedIn(data)
	return i === undefined ? data : ${fastFn}(_fw, data, i, args[0], args[1], onFail${fastCtx})
}`,
								args,
								local
							}),
							args,
							true
						]
					}
					if (!refinedPatEl) {
						const failsInLine = !passedCtx && !this.baking.defers
						return [
							this.emitApplier({
								readsAllows,
								// monomorphic per-validator element loop so TurboFan inlines
								// allowsElement/applyElement. The element its errors start at
								// is theirs (_j), so a failing call builds no closure over it
								params: `{ 1: apply, 2: allowsElement, 3: applyElement }, onFail, rejectedIn = data => {
	for (let i = 0, len = data.length; i < len; i++) if (!allowsElement(data[i])) return i
}, applyFrom = (data, ctx) => {
	const i = ctx._j
	const p = ctx._p ?? ctx.path
	p.push(i)
	const ok0 = applyElement(data[i], ctx)
	p.pop()
	if (!ok0) return false
	for (let j = i + 1, len = data.length; j < len; j++) {
		if (!allowsElement(data[j])) {
			p.push(j)
			const ok = applyElement(data[j], ctx)
			p.pop()
			if (!ok) return false
		}
	}
	return true
}${
									failsInLine ?
										", fail = runtime.unreadFailOf(apply, onFail), failFrom = runtime.unreadFailOf(applyFrom, onFail)"
									:	""
								}`,
								apply:
									!failsInLine ?
										`(data, ...args) => {
	if (!Array.isArray(data)) return ${callErrors}(apply, data, args[0], args[1], onFail${passedCtx})
	const i = rejectedIn(data)
	return i === undefined ? data : ${callErrors}(applyFrom, data, args[0], args[1], onFail, ${passedCtx ? passedCtx.slice(2) : "undefined"}, i)
}`
									:	`(data, ...args) => {
	if (!Array.isArray(data)) return fail(undefined, data, ...args)
	const i = rejectedIn(data)
	return i === undefined ? data : failFrom(i, data, ...args)
}`,
								args,
								local
							}),
							args,
							true
						]
					}
				}
				if (!refinedPatEl) {
					return [
						this.emitApplier({
							readsAllows,
							// a minifier inlines a const read once, but not a default
							params: `{ 1: apply, 2: allowsElement, 3: applyElement }, onFail, rejectedIn = data => {
	for (let i = 0, len = data.length; i < len; i++) if (!allowsElement(data[i])) return i
}`,
							apply: `(data, ...args) => {
	if (!Array.isArray(data)) return ${callErrors}(apply, data, args[0], args[1], onFail${passedCtx})
	const i = rejectedIn(data)
	return i === undefined ? data : ${elementErrors}(allowsElement, applyElement, i, data, args[0], args[1], onFail${passedCtx})
}`,
							args,
							local
						}),
						args,
						true
					]
				}
			}
			if (asValidator) {
				if (direct) {
					// dCallErrors' errors wait to be read, at any optimization
					if (reportsIssues && !runsNarrow)
						this.baking.issues.findsOnRead = true
					const directCtx =
						this.baking.firstIssue && !this.baking.stopsAtFirst ?
							`, ${Ctx}`
						:	""
					const failExpr =
						!reportsIssues ?
							`runtime.dCallApply(${apply}, data, args[0], args[1], ${unconfigured ? "null" : "onFail"}, ${Ctx})`
						:	`runtime.${runsNarrow ? "dCallApply" : "dCallErrors"}(${apply}, data, args[0], args[1]${
								unconfigured ?
									directCtx && `, null${directCtx}`
								:	`, onFail${directCtx}`
							})`
					if (
						!root.tfs &&
						!this.baking.defers &&
						isVariadicArray(root) &&
						reportsIssues &&
						!runsNarrow
					) {
						return [
							this.emitApplier({
								readsAllows,
								params: `${pattern}${unconfigured ? "" : ", onFail"}, el = allows._el, elApply = runtime.dAsEl(el), rejectedIn = data => { for (let i = 0, len = data.length; i < len; i++) if (!el(data[i])) return i }`,
								apply: `(data, ...args) => { if (!Array.isArray(data)) return ${failExpr}; const i = rejectedIn(data); return i === undefined ? data : runtime.unreadElements(el, elApply, i, data, args[0], args[1]${
									unconfigured ?
										directCtx && `, null${directCtx}`
									:	`, onFail${directCtx}`
								}) }`,
								args: parts,
								local,
								ownsCalls: true
							}),
							parts,
							true
						]
					}
					if (
						root.tfs &&
						!hasFailingMorph &&
						!this.baking.defers &&
						!writesInPlace(root, this.baking.mutatesInput) &&
						hasDirectFused(root)
					) {
						return [
							this.emitApplier({
								readsAllows,
								params: `${pattern}${unconfigured ? "" : ", onFail"}, fused = allows.f, _dDis = runtime.dDis`,
								apply: `(data, ...args) => { const out = fused(data); return out !== _dDis ? out : allows(data) ? ${valid} : ${failExpr} }`,
								args: parts,
								local,
								ownsCalls: true
							}),
							parts,
							true
						]
					}
					return [
						this.emitApplier({
							readsAllows,
							params: `${pattern}${unconfigured ? "" : ", onFail"}`,
							apply: `(data, ...args) => allows(data) ? ${valid} : ${failExpr}`,
							args: parts,
							local,
							ownsCalls: true
						}),
						parts,
						true
					]
				}
				if (canFuse) {
					const failCall = `${callErrors}(${apply}, data, args[0], args[1]${
						unconfigured ? passedCtx && ", null" : ", onFail"
					}${passedCtx})`
					if (isNumericParseMorph(root)) {
						return [
							this.emitApplier({
								readsAllows,
								params: `{ 1: ${apply} }${unconfigured ? "" : ", onFail"}, _tryNum = runtime.tryParseNumericOrUndef`,
								apply: `(data, ...args) => { const out = _tryNum(data); return out !== void 0 ? out : ${failCall} }`,
								args: parts,
								local
							}),
							parts,
							true
						]
					}
					const fused = writeDefaultFused(root)
					if (fused) {
						return [
							this.emitApplier({
								readsAllows,
								params: `${pattern}${unconfigured ? "" : ", onFail"}, fused = ${fused}, _dDis = runtime.dDis`,
								apply: `(data, ...args) => { const out = fused(data); return out !== _dDis ? out : allows(data) ? ${valid} : ${failCall} }`,
								args: parts,
								local
							}),
							parts,
							true
						]
					}
				}
				const isFirstCtx = passedCtx === ", runtime.FirstIssues"
				const fast =
					(
						unreads &&
						!this.baking.shortest &&
						this.baking.readsCallErrors &&
						!tfs
					) ?
						writeFastApply(
							root,
							this.baking.firstIssue,
							undefined,
							!this.baking.jsonInput,
							isFirstCtx && valid === "data"
						)
					:	undefined
				if (fast) {
					const fastFn =
						isFirstCtx ?
							fast.usesUndeclared ?
								"runtime.unreadFastFirstUndeclared"
							:	"runtime.unreadFastFirst"
						: passedCtx ? "runtime.unreadFastCallErrors"
						: fast.usesUndeclared ? "runtime.unreadFastUndeclared"
						: "runtime.unreadFastCall"
					const fastCtx = isFirstCtx ? "" : passedCtx
					const failTail =
						unconfigured ? fastCtx && `, null${fastCtx}` : `, onFail${fastCtx}`
					if (fast.directFirst) {
						const { defs, apply } = fast.directFirst.build(unconfigured)
						return [
							this.emitApplier({
								readsAllows,
								params: `${pattern}${unconfigured ? "" : ", onFail"}${fast.locals ? `, ${fast.locals}` : ""}, _fw = { c: ${fast.collect}, z: ${fast.summarize}, p: void 0 }${defs ? `, ${defs}` : ""}`,
								apply,
								args: parts,
								local
							}),
							parts,
							true
						]
					}
					if (fast.stepCheck) {
						return [
							this.emitApplier({
								readsAllows,
								params: `${pattern}${unconfigured ? "" : ", onFail"}${fast.locals ? `, ${fast.locals}` : ""}, _ck = ${fast.stepCheck}, _fw = { c: ${fast.collect}, z: ${fast.summarize}, p: ${fast.undeclaredPrefixes ?? "void 0"} }`,
								apply: `(data, ...args) => { const _st = _ck(data); return _st === 0 ? ${valid} : ${fastFn}(_fw, data, _st, args[0], args[1]${failTail}) }`,
								args: parts,
								local
							}),
							parts,
							true
						]
					}
					return [
						this.emitApplier({
							readsAllows,
							params: `${pattern}${unconfigured ? "" : ", onFail"}${fast.locals ? `, ${fast.locals}` : ""}, _fw = { c: ${fast.collect}, z: ${fast.summarize}, p: void 0 }`,
							apply: `(data, ...args) => allows(data) ? ${valid} : ${fastFn}(_fw, data, 0, args[0], args[1]${failTail})`,
							args: parts,
							local
						}),
						parts,
						true
					]
				}
				if (
					unreads &&
					!this.baking.shortest &&
					!passedCtx &&
					!this.baking.defers
				) {
					const at =
						apply === "apply" && this.pushesNoPath(root) ?
							pathFree
						:	"undefined"
					return [
						this.emitApplier({
							readsAllows,
							params: `${pattern}${unconfigured ? "" : ", onFail"}, fail = runtime.unreadFailOf(${apply}, ${unconfigured ? "null" : "onFail"})`,
							apply: `(data, ...args) => allows(data) ? ${valid} : fail(${at}, data, ...args)`,
							args: parts,
							local
						}),
						parts,
						true
					]
				}
				return [
					this.emitApplier({
						readsAllows,
						params: `${pattern}${unconfigured ? "" : ", onFail"}`,
						apply: `(data, ...args) => allows(data) ? ${valid} : ${callErrors}(${apply}, data, args[0], args[1]${
							(
								unreads &&
								apply === "apply" &&
								!this.baking.shortest &&
								this.pushesNoPath(root)
							) ?
								`, ${unconfigured ? "null" : "onFail"}, ${passedCtx ? passedCtx.slice(2) : "undefined"}, ${pathFree}`
							:	`${unconfigured ? passedCtx && ", null" : ", onFail"}${passedCtx}`
						})`,
						args: parts,
						local
					}),
					parts,
					true
				]
			}
			if (direct) {
				return [
					{
						params: pattern,
						apply: `(data, onFail) => allows(data) ? ${valid} : ${
							!reportsIssues ?
								`runtime.applyErrors(runtime.dAsChecker(${apply}), data, ${refOf("config")}, onFail, ${Ctx})`
							: throws && !runsNarrow && Ctx === "runtime.ArkErrors" ?
								`runtime.dThrow(${apply}, data)`
							:	`runtime.${runsNarrow ? "dApply" : "dErrors"}(${apply}, data, onFail${this.baking.firstIssue && !this.baking.stopsAtFirst ? `, ${Ctx}` : ""})`
						}`,
						args: parts,
						local
					},
					flat ? flat[0] : `${traversals}[0]`,
					false
				]
			}
			return [
				{
					params: pattern,
					apply: `(data, onFail) => allows(data) ? ${valid} : ${
						unreads ? `runtime.unreadErrors(${apply}, data, onFail${passedCtx})`
						: !reportsIssues ?
							`runtime.applyErrors(${apply}, data, ${refOf("config")}, onFail, ${Ctx})`
						: throws && !runsNarrow && Ctx === "runtime.ArkErrors" ?
							`runtime.throwIssues(${apply}, data)`
							// as arktype, a narrow finding data valid when asked again passes it
						:	`runtime.${runsNarrow ? "applyIssues" : "foundErrors"}(${apply}, data, onFail${this.baking.firstIssue && !this.baking.stopsAtFirst ? `, ${Ctx}` : ""})`
					}`,
					args: parts,
					local
				},
				flat ? flat[0] : `${traversals}[0]`,
				false
			]
		}
		const shape = this.shapeOf(root)
		if (isArrow) {
			const Traversal = refOf("Traversal")
			const local = !Traversal.startsWith("runtime.")
			if (canFuse && !root.allowsCtx) {
				const compact = asValidator && !this.baking.defers && !appliesErrors
				const args = compact ? `[${shape}.allows, ${shape}]` : shape
				const head =
					compact ? `[, node]${unconfigured ? "" : ", onFail"}` : "node"
				const sig = compact ? "(data, ...args)" : "(data, onFail)"
				const failCall =
					compact ?
						`runtime.applyRejectedCall(node, data, args[0], args[1], ${unconfigured ? "null" : "onFail"}, ${Traversal})`
					:	`${refOf("applyRejected")}(node, data, ${refOf("config")}, onFail, ${Traversal})`
				const finish = (
					params: string,
					applyExpr: string
				): [string | RootApplier, string, boolean] => {
					const applier = { params, apply: applyExpr, args, local }
					return compact ?
							[this.emitApplier({ ...applier, readsAllows }), args, true]
						:	[applier, `${shape}.allows`, false]
				}
				if (isNumericParseMorph(root)) {
					return finish(
						`${head}, _tryNum = runtime.tryParseNumericOrUndef`,
						`${sig} => { const out = _tryNum(data); return out !== void 0 ? out : ${failCall} }`
					)
				}
				const fused = writeDefaultFused(root)
				if (fused) {
					return finish(
						`${head}, fused = ${fused}, _dDis = runtime.dDis`,
						`${sig} => { const out = fused(data); return out !== _dDis ? out : node.allows(data) ? node.tTransform(data) : ${failCall} }`
					)
				}
			}
			return [
				{
					params: "node",
					// a checker's transform is its node's too, as it reads ctx
					apply: `(data, onFail) => node.allows(data) ? ${strategy === "transform" ? "node.tTransform(data)" : "data"} : ${refOf("applyRejected")}(node, data, ${refOf("config")}, onFail, ${Traversal})`,
					args: shape,
					local
				},
				`${shape}.allows`,
				false
			]
		}
		const [reads, apply, applyFailed] = rootApplyParts(
			root,
			this.headUnitOf(root).names[root.id],
			refOf
		)
		const selfTree =
			(
				asValidator &&
				root.hasAlias &&
				strategy === "allows" &&
				!root.checksCtx &&
				!runsNarrow
			) ?
				selfTreeFastPathOf(root)
			:	undefined
		if (selfTree) {
			const compact = !this.baking.defers
			const args = compact ? `[${shape}.allows, ${shape}]` : shape
			const applier: RootApplier = {
				params: [
					compact ? `[, node]${unconfigured ? "" : ", onFail"}` : "node",
					...reads,
					...(/\bTransformErrors\b/.test(apply) ?
						[`TransformErrors = ${this.emit(rootApplyRuntime.TransformErrors)}`]
					:	[]),
					...(applyFailed ? [`applyFailed = ${applyFailed}`] : []),
					"_ip = runtime.inProgress",
					`fastTree = ${selfTree}`
				].join(", "),
				apply: `((fallback => ${
					compact ?
						`(data, ...args) => (!_ip.cyclic && fastTree(data)) ? data : fallback(data, args[0] ? runtime.pipedInto(args[0]) : args[1] !== undefined ? args[1] : ${unconfigured ? "null" : "onFail"})`
					:	"(data, onFail) => (!_ip.cyclic && fastTree(data)) ? data : fallback(data, onFail)"
				})(${apply}))`,
				args,
				local: !refOf("Traversal").startsWith("runtime."),
				ownsCalls: true
			}
			return compact ?
					[this.emitApplier({ ...applier, readsAllows }), args, true]
				:	[applier, `${shape}.allows`, false]
		}
		// read as defaults, since minifiers inline a call that only takes node
		return [
			{
				params: [
					"node",
					...reads,
					...(/\bTransformErrors\b/.test(apply) ?
						[`TransformErrors = ${this.emit(rootApplyRuntime.TransformErrors)}`]
					:	[]),
					...(applyFailed ? [`applyFailed = ${applyFailed}`] : [])
				].join(", "),
				apply,
				args: shape,
				local: !refOf("Traversal").startsWith("runtime."),
				ownsCalls: true
			},
			`${shape}.allows`,
			false
		]
	}

	emitUndetailedApply(
		root: BaseRoot,
		ctx: string,
		{ asValidator, readsAllows, unconfigured, pipes }: RootApplyOptions
	): [rootApply: string | RootApplier, allows: string, isCompact: boolean] {
		const strategy = root.applyMode
		const invalid = "invalid(data, onFail)"
		const tfs = root.tfs
		// an undiscriminated union transforms what a branch allows, else unset
		const selects =
			strategy === "transform" && root.is("union") && !root.discriminant
		const captures = strategy === "transform" && root.hasMorph
		// a transform through a cycle, resolved from the root's shape
		const resolves = strategy === "contextualTransform" && root.hasAlias
		const [flat, traversals] =
			!root.allowsCtx && !resolves ?
				this.compactPartsOf(root, tfs ? [0, 2] : [0], asValidator)
			:	[]
		const shape = traversals ? undefined : this.shapeOf(root)
		const allows = traversals ? "allows" : "node.allows"
		const transform = traversals ? "transform" : "node.tTransform"
		const fails = [
			...(selects ? [`result === ${JSON.stringify(unset)}`] : []),
			...(captures ?
				[
					'result !== data && typeof result === "function" && result instanceof TransformErrors'
				]
			:	[])
		]
		const body =
			strategy === "contextualTransform" ?
				[
					...(resolves ?
						[
							"const untracked = runtime.allowsAcyclic(node, data)",
							`if (!(untracked ?? runtime.allowsInContext(node, data, runtime.runtimeConfig))) return ${invalid}`,
							`const ctx = new runtime.${ctx}(data, runtime.runtimeConfig)`,
							"ctx.isTree = untracked === undefined",
							`const result = runtime.transformResolution(ctx, ${JSON.stringify(this.headUnitOf(root).names[root.id])}, data, node.tTransform)`
						]
					:	[
							`if (!${allows}(data)) return ${invalid}`,
							`const ctx = new runtime.${ctx}(data, runtime.runtimeConfig)`,
							`const result = ${transform}(data, ctx)`
						]),
					`return ctx.hasError() ? ${invalid} : result`
				]
			: fails.length ?
				[
					...(selects ? [] : [`if (!${allows}(data)) return ${invalid}`]),
					`const result = ${transform}(data)`,
					`return ${fails.join(" || ")} ? ${invalid} : result`
				]
			:	undefined
		const params =
			!traversals ? "node"
			: flat ?
				[...(selects ? [] : ["allows"]), ...(tfs ? ["transform"] : [])].join(
					", "
				)
			: this.baking.shortest ?
				`[${selects ? "" : "allows"}${tfs ? ", , transform" : ""}]`
			:	`{ ${[...(selects ? [] : ["0: allows"]), ...(tfs ? ["2: transform"] : [])].join(", ")} }`
		const valid = tfs ? `${transform}(data)` : "data"
		const parts =
			!traversals ? undefined
			: flat ?
				[...(selects ? [] : [flat[0]]), ...(tfs ? [flat[1]] : [])].join(", ")
			:	traversals
		if (asValidator && parts && !body) {
			return [
				this.emitApplier({
					readsAllows,
					params: `${params}${unconfigured ? "" : ", onFail"}`,
					apply:
						pipes ?
							`(data, ...args) => ${allows}(data) ? ${valid} : invalidCall(data, args[0], args[1]${unconfigured ? "" : ", onFail"})`
						:	`(data, _, onFail) => ${allows}(data) ? ${valid} : ${invalid}`,
					failure: pipes ? "invalidCall" : "invalid",
					args: parts
				}),
				parts,
				true
			]
		}
		const apply =
			body ?
				`(data, onFail) => {\n\t\t${body.join("\n\t\t")}\n\t}`
			:	`(data, onFail) => ${allows}(data) ? ${valid} : ${invalid}`
		const node = parts ?? shape
		return [
			{
				params: `${params}${captures ? ", TransformErrors" : ""}`,
				apply,
				args: `${node}${captures ? `, ${this.emit(rootApplyRuntime.TransformErrors)}` : ""}`,
				failure: "invalid"
			},
			flat ? flat[0]
			: traversals ? `${traversals}[0]`
			: `${shape}.allows`,
			false
		]
	}

	// hashed with its args unless shortest: V8 can't inline an Allows call several roots share
	emitApplier({
		readsAllows,
		...applier
	}: Omit<RootApplier, "args"> & {
		args?: string
		readsAllows?: boolean
	}): string {
		const { params, apply, bound, failure, local, args } =
			(this.baking.defers &&
				readsAllows !== undefined &&
				boundApplierOf(applier as RootApplier, readsAllows)) ||
			applier
		if (local && !bound)
			return `((${params}) => ${this.validatorOnLoad(apply)})`
		const body = `${bound ? `${bound}\n` : ""}\treturn ${this.validatorOnLoad(apply)}`
		if (local) return `((${params}) => {\n${body}\n})`
		const name = `apply${hashOf(
			`${params}\n${body}${(!applier.ownsCalls && this.baking.shortest) || args === undefined ? "" : `\n${args}`}`
		)}`
		return this.read(
			this.share(
				name,
				writeFunction(this.baking, name, params, body),
				this.failureImports(failure)
			),
			name
		)
	}

	// where a root's unit array holds its Apply: with its Allows, if unified
	appliedIndexOf(root: BaseRoot): number {
		const [allows, apply] = this.traversalsOf(root, this.headUnitOf(root))
		return allows === apply ? 0 : 1
	}

	compactPartsOf(
		root: BaseRoot,
		indices: number[],
		asValidator: boolean
	): [flat?: string[] | undefined, traversals?: string | undefined] {
		const flat = asValidator ? undefined : this.flatTraversalsOf(root, indices)
		return [flat, flat ? flat[0] : this.compactTraversalsOf(root)]
	}

	flatTraversalsOf(root: BaseRoot, indices: number[]): string[] | undefined {
		const unit = this.headUnitOf(root)
		if (!this.baking.flattens || !this.isShared(unit)) return
		const specifier = this.specifierOf(unit.name)
		const traversals = this.traversalsOf(root, unit)
		return indices.map(i => this.read(specifier, traversals[i]))
	}

	// traversals of the element a root array's validator loops over
	elementTraversalsOf(root: BaseRoot): string | undefined {
		if (!isVariadicArray(root)) return
		const element = root.structure!.sequence!.variadic!
		if (
			(isRefinedPattern(element) &&
				(this.baking.shortest || !this.baking.readsCallErrors)) ||
			// its Allows runs again where it rejects, which a callback would see
			declares(
				element,
				node => node.is("predicate") && !isKeyword(node.predicate)
			) ||
			!this.unitsByHead.has(`${this.variantOf(element)}${element.id}`)
		)
			return
		const traversals = this.compactTraversalsOf(element)
		return (
			traversals &&
			`${traversals}[0], ${traversals}[${this.appliedIndexOf(element)}]`
		)
	}

	compactTraversalsOf(root: BaseRoot): string | undefined {
		const unit = this.headUnitOf(root)
		if (unit.traversals.flat()[0] !== this.traversalsOf(root, unit)[0]) return
		return this.isShared(unit) ?
				this.read(
					this.specifierOf(unit.name),
					unit.name,
					unit.name,
					this.readValue(unit.name)
				)
			:	this.localNamesByUnit.get(unit)
	}

	// shared so a factory's check and the validator use one module
	emitExpression(root: BaseRoot): string {
		if (root.expression.includes(holeNameMarker))
			return this.emitString(root.expression)
		const name = this.stringModuleOf(root, "expression")
		return `${this.read(this.specifierOf(name), name)}()`
	}

	// composed from referenced roots' modules where possible
	emitDescription(root: BaseRoot): string {
		if (root.description.includes(holeNameMarker))
			return this.emitString(root.description)
		const parts = partsOf(root, "description")
		if (parts.every(part => typeof part === "string"))
			return this.emitString(root.description)
		const name = this.writeStringModule(root, "description", parts)
		return `${this.read(this.specifierOf(name), name)}()`
	}

	stringModuleOf(root: BaseRoot, kind: ComposedString): string {
		return (
			this.stringModules[kind].get(root) ??
			this.writeStringModule(root, kind, partsOf(root, kind))
		)
	}

	writeStringModule(
		root: BaseRoot,
		kind: ComposedString,
		parts: (string | BaseRoot)[]
	): string {
		const imports: Record<string, string[]> = {}
		const body =
			parts
				.map(part => {
					if (typeof part === "string") return JSON.stringify(part)
					const name = this.stringModuleOf(part, kind)
					imports[this.specifierOf(name)] = [name]
					return `${name}()`
				})
				.join(" + ") || '""'
		const name = `${kind}${hashOf(body)}`
		this.share(
			name,
			writeFunction(this.baking, name, "", `\treturn ${body}`),
			imports,
			false
		)
		this.stringModules[kind].set(root, name)
		return name
	}

	// a bare placeholder is a class's or predicate's name, fn where anonymous
	emitString(s: string): string {
		const parts: string[] = []
		let start = 0
		for (const match of s.matchAll(printedHoleNamePattern)) {
			if (match.index > start)
				parts.push(JSON.stringify(s.slice(start, match.index)))
			const [, registered, predicate, fn, name] = match
			const placeholder = registered ?? predicate ?? fn ?? name
			const cell = this.baking.cells?.byPlaceholder.get(placeholder)
			if (cell?.text !== undefined) {
				parts.push(
					JSON.stringify(
						// as arktype prints a function with no name
						registered ? "$ark.fn"
						: predicate ? runtime.describePredicate({})
						: fn ? "Function(fn)"
						: "fn"
					)
				)
				start = match.index + match[0].length
				continue
			}
			const named = cell ? undefined : this.holeNamed(placeholder)
			const hole =
				cell ?
					this.emitCell(cell)
				:	(this.holeExpressions.get(named) ??
					throwParseError(
						writeUnprecompilableMessage(
							`the name of ${placeholder}, which the validator doesn't receive`
						)
					))
			parts.push(
				// the registry names a function as arktype's json refers to it
				registered ? `"$ark." + runtime.baseNameOf(${hole})`
				: predicate ? `runtime.describePredicate({ predicate: ${hole} })`
				: fn ? `"Function(" + runtime.baseNameOf(${hole}) + ")"`
				: this.classes.has(named) ?
					s.slice(0, match.index).endsWith("an instance of ") ?
						`(runtime.functionNameOf(${hole}) || "an anonymous class")`
					:	`runtime.functionNameOf(${hole})`
				:	`runtime.baseNameOf(${hole})`
			)
			start = match.index + match[0].length
		}
		if (start < s.length) parts.push(JSON.stringify(s.slice(start)))
		return parts.join(" + ") || '""'
	}

	// resolving or instantiating needs arktype, so an empty object
	exportOf(value: unknown): string {
		if (hasArkKind(value, "root")) return this.readValidator(value)!
		if (hasArkKind(value, "scope") || hasArkKind(value, "generic")) {
			const declared = this.declarations.namesByValue.get(value)
			if (declared) return declared
			return this.declareConst(
				value,
				"standIn",
				this.withHoles(value, "runtime.freeze({})")
			)
		}
		if (isTypedFn(value)) {
			let name = this.typedFnNames.get(value)
			if (name) return name
			name = `typedFn${this.typedFnNames.size}`
			this.typedFnNames.set(value, name)
			this.modules.push(
				`const ${name} = runtime.typedFn(${this.emit(value.raw)}, ${this.readByRuntime(value.params)}, ${this.readByRuntime(value.returns)})`
			)
			return name
		}
		if (!hasArkKind(value, "module"))
			return throwInternalError(`Unexpected export ${printable(value)}`)
		const declared = this.moduleNames.get(value)
		if (declared) return declared
		const entries = Object.entries(value).map(
			([k, entry]) => `[${JSON.stringify(k)}]: ${this.exportOf(entry)}`
		)
		const name = `module${this.moduleNames.size}`
		this.moduleNames.set(value, name)
		this.modules.push(
			`const ${name} = ${this.withHoles(value, `runtime.freeze({ ${entries.join(", ")} })`)}`
		)
		return name
	}

	withHoles(value: Foldable, expression: string): string {
		const [id, allHoles] = keyOf(value)
		const holes = this.heldOf(allHoles)
		if (!this.baking.holdsIds && !holes.length) return expression
		return holes.length || this.isComparedId(id) ?
				`runtime.holdHoles(${expression}, ${writeId(id)}${holes.length ? `, [${this.emitAll(holes)}]` : ""})`
			:	`runtime.holdHoles(${expression})`
	}

	isComparedId(id: string): boolean {
		return this.baking.cells?.comparedIds.has(id) ?? true
	}

	readValidator(root: BaseRoot): string | undefined {
		this.readRoots.add(root)
		return this.validatorNames.get(root)
	}

	readByRuntime(root: BaseRoot): string | undefined {
		this.runtimeReadRoots.add(root)
		return this.readValidator(root)
	}

	declareConst(
		value: unknown,
		role: DeclarationRole,
		expression: string
	): string {
		const values = this.declarations.valuesByRole[role]
		const name = `${role}${values.length}`
		values.push(value)
		this.declarations.namesByValue.set(value, name)
		this.declarations.statements.push(`const ${name} = ${expression}`)
		return name
	}

	shapeOf(node: BaseRoot): string {
		const unit = this.unit ? unitOf(node, this.unit) : this.headUnitOf(node)
		const name = unit.names[node.id]
		const own = this.writing?.shapesByName[name]
		if (own) return own
		if (this.isShared(unit)) {
			const shape = this.read(
				this.specifierOf(unit.name),
				`${name}Node`,
				name,
				this.readValue(`${name}Node`)
			)
			// a hoisted shape is read through its getter once per creation
			return this.writing || !this.baking.hoisted ?
					shape
				:	(this.declarations.namesByValue.get(node) ??
						this.declareConst(node, "shape", shape))
		}
		const declared = this.declarations.namesByValue.get(node)
		if (declared) return declared
		const shape = this.declareConst(node, "shape", "{}")
		const traversals = unit.traversals.flat()
		this.links.push(
			this.writeFilledShape(
				node,
				shape,
				unit,
				this.traversalsOf(node, unit).map(
					traversal =>
						`${this.localNamesByUnit.get(unit)}[${traversals.indexOf(traversal)}]`
				)
			)
		)
		return shape
	}

	// a shape declared before the traversals that read it, filled once they're
	// declared. A size build has the runtime fill one reading its ctx, as each
	// would otherwise write the same members and the function answering allows
	writeFilledShape(
		node: BaseRoot,
		shape: string,
		unit: RootUnit,
		traversals: string[]
	): string {
		if (
			this.baking.shortest &&
			this.baking.detailsErrors &&
			node.allowsCtx &&
			traversals[1]
		)
			return `runtime.ctxNode(${this.writeShapeFlags(node, unit)}, ${traversals[0]}, ${traversals[1]}, ${traversals[2] ?? "void 0"}, ${shape})`
		return `runtime.freeze(runtime.assign(${shape}, ${this.writeShape(node, shape, unit, traversals)}))`
	}

	// what a node reading its ctx is told apart by
	writeShapeFlags(node: BaseRoot, unit: RootUnit): string {
		const entries = shapeFlags.flatMap(flag =>
			flag !== "allowsCtx" && holdsFlag(node, flag) ? [`${flag}: true`] : []
		)
		if (node.hasAlias) {
			entries.unshift(
				`id: ${JSON.stringify(unit.names[node.id])}`,
				`trackedId: ${JSON.stringify(
					unit.names[node.trackedId as NodeId] ??
						throwParseError(
							writeUnprecompilableMessage(`${node.expression}'s cycle`)
						)
				)}`
			)
		}
		return `{ ${entries.join(", ")} }`
	}

	writeShape(
		node: BaseRoot,
		shape: string,
		unit: RootUnit,
		traversals: string[]
	): string {
		// read only when entering a cycle's resolution
		const ids =
			node.hasAlias ?
				`\n\tid: ${JSON.stringify(unit.names[node.id])},\n\ttrackedId: ${JSON.stringify(
					unit.names[node.trackedId as NodeId] ??
						throwParseError(
							writeUnprecompilableMessage(`${node.expression}'s cycle`)
						)
				)},`
			:	""
		const flags = shapeFlags.flatMap(flag =>
			holdsFlag(node, flag) ? [`\n\t${flag}: true,`] : []
		)
		// read past allows only by a cycle or a ctx-reading predicate
		const traverses = node.hasAlias || node.allowsCtx || node.checksCtx
		const transform = traversals[2] ? `\n\ttTransform: ${traversals[2]},` : ""
		const directShape = isDirectIn(unit, node)
		const apply =
			this.baking.detailsErrors ?
				directShape ? `runtime.dAsChecker(${traversals[1]})`
				:	traversals[1]
			: node.allowsCtx && !node.hasAlias ?
				`${this.readFailure("applyBy")}(${traversals[0]})`
			:	this.readFailure("applyInvalid")
		return `{${ids}${flags.join("")}${traverses ? `\n\ttAllows: ${traversals[0]},` : ""}
	tApply: ${apply},${transform}
	allows: ${
		node.allowsCtx ?
			`data => runtime.allowsUntracked(${shape}, data) ?? runtime.allowsInContext(${shape}, data, runtime.runtimeConfig)`
		:	traversals[0]
	}${traverses ? ",\n\t$: runtime.runtimeScope" : ""}
}`
	}

	emitRef(value: unknown): string {
		return this.emit(value)
	}

	emitAll(values: readonly unknown[]): string {
		return values.map(value => this.emit(value)).join(", ")
	}

	emit(value: unknown): string {
		const cell = this.cellOf(value)
		if (cell) return this.emitCell(cell)
		const hole = this.holeExpressions.get(value)
		if (hole) return hole
		if (typeof value === "string") return this.emitString(value)
		if (typeof value === "symbol")
			return throwParseError(writeUnprecompilableMessage(printable(value)))
		if (!hasDomain(value, "object")) return printablePrimitive(value)
		const runtimePath = runtimePathsByValue.get(value)
		if (runtimePath) return runtimePath
		const declared = this.declarations.namesByValue.get(value)
		if (declared) return declared
		const defaulted = this.defaultsByMorph.get(value)
		if (defaulted) return this.emitDefault(value, ...defaulted)
		const made = madeMorphs.get(value as never)
		if (made) {
			return this.declareConst(
				value,
				"made",
				`${this.emit(made[0])}(${this.emitAll(made[1])})`
			)
		}
		if (graphsByCarrier.has(value as never)) return "(v => v)"
		// a unit is compared by reference, so a copy wouldn't equal it
		if (this.objectUnits.has(value)) {
			throwParseError(
				writeUnprecompilableMessage(
					`the unit ${isNode(value) ? String(value) : printable(value)}`
				)
			)
		}
		if (isNode(value)) {
			return value.isRoot() ?
					this.shapeOf(value)
				:	throwParseError(
						writeUnprecompilableMessage(`${value.kind} ${value.expression}`)
					)
		}
		if (typeof value === "function") {
			const name = functionNameOf(value)
			if (Reflect.get(globalThis, name) === value)
				return `globalThis[${JSON.stringify(name)}]`
			const jsonSchemaFeature = jsonSchemaPredicateKeywords.get(value)
			return throwParseError(
				writeUnprecompilableMessage(
					jsonSchemaFeature ?
						`fromJsonSchema's ${jsonSchemaFeature}`
					:	printable(value)
				)
			)
		}
		if (failureSites.has(value)) return this.emitSite(value)
		// keys read only with `in`, so emitted without their props
		if (this.keyLookups.has(value)) {
			const keys = Reflect.ownKeys(value).map(
				k => `[${typeof k === "symbol" ? this.emit(k) : JSON.stringify(k)}]: 1`
			)
			return this.declareConst(
				value,
				"keys",
				`runtime.freeze({ __proto__: null, ${keys.join(", ")} })`
			)
		}
		if (this.emitting.has(value))
			return throwParseError(writeUnprecompilableMessage("a cyclic object"))
		if (isDateObject(value)) {
			if (Reflect.ownKeys(value).length) {
				throwParseError(
					writeUnprecompilableMessage("a Date with its own properties")
				)
			}
			return this.declareConst(value, "literal", `new Date(${value.getTime()})`)
		}
		if (isRegExpObject(value)) {
			if (Reflect.ownKeys(value).some(k => k !== "lastIndex")) {
				throwParseError(
					writeUnprecompilableMessage("a RegExp with its own properties")
				)
			}
			const regex = `/${value.source}/${value.flags}`
			// a pattern's own RegExp: arktype resets its lastIndex
			if (this.patternInstances.has(value))
				return this.declareConst(value, "literal", regex)
			return this.declareConst(
				value,
				"literal",
				value.lastIndex ?
					`runtime.assign(${regex}, { lastIndex: ${value.lastIndex} })`
				:	regex
			)
		}
		return (
			(this.metas.has(value) && this.readMeta(value)) || this.emitLiteral(value)
		)
	}

	readMeta(meta: object): string | undefined {
		if (!Reflect.ownKeys(meta).length) return "runtime.emptyMeta"
		const literal = this.writeSharedLiteral(meta)
		return literal && this.readConstant(`meta${hashOf(literal)}`, literal)
	}

	writeSharedLiteral(value: unknown): string | undefined {
		if (typeof value === "string")
			return value.includes(holeNameMarker) ? undefined : JSON.stringify(value)
		if (!hasDomain(value, "object"))
			return typeof value === "symbol" ? undefined : printablePrimitive(value)
		if (
			typeof value === "function" ||
			isNode(value) ||
			isDateObject(value) ||
			isRegExpObject(value) ||
			this.objectUnits.has(value) ||
			this.emitting.has(value)
		)
			return
		let isShared = true
		const [literal] = this.writeLiteral(
			value,
			element => this.writeSharedLiteral(element) ?? ((isShared = false), "")
		)
		return isShared ? `runtime.freeze(${literal})` : undefined
	}

	// called through a function, as validators come after traversals
	emitDefault(
		morph: unknown,
		key: PropertyKey,
		value: BaseRoot,
		defaultValue: unknown
	): string {
		if (this.baking.cells?.isDefaultShared(morph))
			return this.readSharedDefault(key, value, defaultValue)
		// one morph per default, whose guard prevents double defaulting
		let name = this.defaultNames.get(morph)
		if (name) return `(data, ctx) => ${name}(data, ctx)`
		this.collectType(value)
		name = `default${this.defaults.length}`
		this.defaultNames.set(morph, name)
		const flags = defaultedNodeKeys.filter(k => value[k]).map(k => `${k}: true`)
		const isThunkInput =
			typeof defaultValue === "function" && isThunk(defaultValue)
		// the morph traverses the value only to transform what it writes
		const validator =
			isThunkInput || value.alters || value.hasAlias ?
				this.readByRuntime(value)
			:	this.readValidator(value)
		this.defaults.push(
			`const ${name} = runtime.computeDefaultValueMorph(${this.emit(key)}, ${validator}, ${this.emit(defaultValue)}, {${flags.length ? ` ${flags.join(", ")} ` : ""}}${typeof defaultValue === "function" ? `, ${isThunkInput}` : ""})`
		)
		return `(data, ctx) => ${name}(data, ctx)`
	}

	// its own module's, reading a thunk's cell only as it runs
	readSharedDefault(
		key: PropertyKey,
		value: BaseRoot,
		defaultValue: unknown
	): string {
		const flags = defaultedNodeKeys.filter(k => value[k]).map(k => `${k}: true`)
		const isThunkInput = typeof defaultValue === "function"
		const isTraversed = isThunkInput || value.alters
		return this.readSharedValue("default", () => {
			const isRead = this.runtimeReadRoots.has(value)
			this.runtimeReadRoots.add(value)
			const validator =
				isTraversed ? this.writeValidator(value).created() : "void 0"
			if (!isRead) this.runtimeReadRoots.delete(value)
			const input =
				isThunkInput ?
					`() => ${this.readCell(this.cellOf(defaultValue)!)}()`
				:	this.emit(defaultValue)
			return `runtime.computeDefaultValueMorph(${this.emit(key)}, ${validator}, ${input}, {${flags.length ? ` ${flags.join(", ")} ` : ""}}${isThunkInput ? ", true" : ""})`
		})
	}

	// a value a module of its own declares, named for its text
	readSharedValue(prefix: string, write: () => string): string {
		const { writing, declarations, sharedWriters, unit } = this
		const scope: WritingScope = {
			params: [],
			args: [],
			imports: {},
			shapesByName: {},
			cellReads: {},
			narrowedBy: {}
		}
		this.writing = scope
		this.declarations = createDeclarations()
		this.sharedWriters = new Map()
		this.unit = undefined
		const written = write()
		const statements = [
			...scope.params.map((param, i) => `const ${param} = ${scope.args[i]}`),
			...this.declarations.statements,
			this.sharedWriterDeclarations
		].filter(statement => statement)
		this.writing = writing
		this.declarations = declarations
		this.sharedWriters = sharedWriters
		this.unit = unit
		const expression =
			statements.length ?
				`(() => {\n${statements.join("\n")}\nreturn ${written}\n})()`
			:	written
		const name = `${prefix}${hashOf(expression)}`
		this.importName(
			this.share(
				name,
				writeValue(this.baking.hoisted, name, expression),
				scope.imports
			),
			name
		)
		return this.readValue(name)
	}

	emitWriters(writers: readonly Writer[]): string {
		return `[${writers
			.map(writer =>
				writer instanceof ConfiguredWriter ?
					`runtime.configuredWriterOf(${JSON.stringify(writer.code)}, ${JSON.stringify(writer.k)})`
				: writer === undefined ? "void 0"
				: this.emit(writer)
			)
			.join(", ")}]`
	}

	// a callback's traversal, writing the program's text for codes it raises
	emitRaisingTraversal(ctx: "Traversal" | "FirstIssueTraversal"): string {
		const written = raisedWritersByCode()
		if (!written.length) return `runtime.${ctx}`
		const key = raisingKeys[ctx]
		return (
			this.declarations.namesByValue.get(key) ??
			this.declareConst(
				key,
				"traversal",
				`/* @__PURE__ */ runtime.raisingTraversalOf(runtime.${ctx}, { ${written
					.map(
						([code, writers, keeps]) =>
							`${code}: [${this.emitWriters(writers)}, ${keeps}]`
					)
					.join(", ")} })`
			)
		)
	}

	emitSite(site: object): string {
		// a discriminant's site holds the path it's read at
		if (Array.isArray(site)) return `[${this.emitAll(site)}]`
		if ("code" in site) {
			const { code, description, written } = site as IssueContext
			if (!written)
				return writeSiteOf(site as IssueContext, s => this.emitString(s))
			return `runtime.writtenSiteOf(${this.emit(code)}, ${description === undefined ? "void 0" : this.emitString(description)}, ${this.emit(written.context)}, ${this.emitWriters(written.writers)}${written.keeps ? `, ${written.keeps}` : ""})`
		}
		const missing = missingDescriptionOf(site)
		if (missing !== undefined) {
			const { v: value } = site as FailureSite
			if (!value) return `runtime.requiredSiteOf(${this.emitString(missing)})`
			if (isDescribed(value as IssueContext)) {
				return writeSiteOf(
					value as IssueContext,
					s => this.emitString(s),
					"keySiteOf",
					missing
				)
			}
		}
		return `{ ${Object.entries(site)
			.map(
				([k, v]) =>
					`${k}: ${hasDomain(v, "object") ? this.emitSite(v) : this.emit(v)}`
			)
			.join(", ")} }`
	}

	emitLiteral(value: object): string {
		const [literal, elements] = this.writeLiteral(value)
		if (!elements.some(element => this.lateNames.has(element)))
			return this.declareConst(value, "literal", `runtime.freeze(${literal})`)
		const prototype = prototypeOf(value)
		// assigning a __proto__ key to an object would set its prototype
		if (
			prototype === Object.prototype &&
			Object.getOwnPropertyNames(value).includes("__proto__")
		) {
			throwParseError(
				writeUnprecompilableMessage("a __proto__ key beside a Type")
			)
		}
		const name = this.declareConst(
			value,
			"literal",
			Array.isArray(value) ? "[]"
			: prototype === null ? "{ __proto__: null }"
			: "{}"
		)
		this.lateNames.add(name)
		this.fills.push(`runtime.freeze(runtime.assign(${name}, ${literal}))`)
		return name
	}

	writeLiteral(
		value: object,
		emitElement = (element: unknown) => this.emitElement(element)
	): [literal: string, elements: string[]] {
		const prototype = prototypeOf(value)
		const isPlainArray = prototype === Array.prototype && Array.isArray(value)
		if (!isPlainArray && prototype !== Object.prototype && prototype !== null) {
			return throwParseError(
				writeUnprecompilableMessage(
					`an instance of ${constructorNameOf(value) || "an anonymous class"}`
				)
			)
		}
		const symbol = Object.getOwnPropertySymbols(value)[0]
		if (symbol) {
			throwParseError(
				writeUnprecompilableMessage(`the symbol key ${printable(symbol)}`)
			)
		}
		const descriptors = Object.getOwnPropertyDescriptors(value)
		const keys = Object.getOwnPropertyNames(value).filter(
			k => !isPlainArray || k !== "length"
		)
		// an array is copied by index, so holes or extra keys would be lost
		if (
			isPlainArray &&
			(keys.length !== descriptors.length.value ||
				keys.some((k, i) => k !== `${i}`))
		) {
			throwParseError(
				writeUnprecompilableMessage("an array with holes or other properties")
			)
		}
		for (const k of keys) {
			if (!("value" in descriptors[k])) {
				throwParseError(
					writeUnprecompilableMessage(`the accessor ${JSON.stringify(k)}`)
				)
			}
			if (!descriptors[k].enumerable) {
				throwParseError(
					writeUnprecompilableMessage(
						`the non-enumerable property ${JSON.stringify(k)}`
					)
				)
			}
		}
		this.emitting.add(value)
		const elements = keys.map(k => emitElement(descriptors[k].value))
		this.emitting.delete(value)
		const entries = keys.map((k, i) => `[${JSON.stringify(k)}]: ${elements[i]}`)
		if (prototype === null) entries.unshift("__proto__: null")
		const literal =
			isPlainArray ? `[${elements.join(", ")}]`
			: entries.length ? `{ ${entries.join(", ")} }`
			: "{}"
		return [literal, elements]
	}

	emitElement(value: unknown): string {
		return isNode(value) && value.isRoot() && !this.objectUnits.has(value) ?
				(this.readValidator(value) ??
					throwInternalError(
						`Unexpected Type ${value.expression} outside a meta`
					))
			:	this.emit(value)
	}
}

const shapeFlags = [
	"tfsById",
	"hasAlias",
	"tfs",
	"allowsCtx",
	"checksCtx",
	"reportsPred"
] as const

// whether a node's shape is written holding a flag. That its transform's
// keyed by id is whether an alias resolves to it, which a node equal to it,
// written as the same unit, may differ in: only a transform reads it, so it's
// left out where there's none and the two are written alike
const holdsFlag = (
	node: BaseRoot,
	flag: (typeof shapeFlags)[number]
): boolean => (flag === "tfsById" ? node.tfs && node.tfsById : node[flag])

const isAny = (): boolean => true

// a registry name's count is how many values the process named alike before
// it, so a reference arktype's serializer wrote drops it (a string reading
// like one is quoted, so it bakes as written)
const countedReference = new RegExp(
	`^(${registryName.replace("$", "\\$")}\\.[\\w$]+?)\\$[1-9]\\d*$`
)

// a cycle's reference is written by its node id, whose count orders the nodes
// the process created alike before it (a watch build's worker counts on from
// its last build), so each is numbered again by where the json first reaches it
export const uncountedJsonOf = (json: unknown): unknown => {
	// a node's json holds a reference's, however many times it's referenced
	const seen = new Map<unknown, unknown>()
	const renumbered = new Map<string, string>()
	const counts: Record<string, number> = {}
	const uncounted = (json: unknown): unknown => {
		if (typeof json === "string") {
			const id = json.slice(registryName.length + 1)
			if (!json.startsWith(`${registryName}.`) || !$ark.nodesById.get(id))
				return json.replace(countedReference, "$1")
			let written = renumbered.get(id)
			if (!written) {
				// a node id's prefix never ends in a digit
				const prefix = id.replace(/\d+$/, "")
				written = `${registryName}.${prefix}${(counts[prefix] = (counts[prefix] ?? 0) + 1)}`
				renumbered.set(id, written)
			}
			return written
		}
		if (!hasDomain(json, "object")) return json
		let result = seen.get(json)
		if (!result) {
			result =
				Array.isArray(json) ?
					json.map(uncounted)
				:	flatMorph(json, (k, v) => [k, uncounted(v)])
			seen.set(json, result)
		}
		return result
	}
	return uncounted(json)
}

type CheckedHole = [hole: unknown, kind: HoleKind, expression: string]
