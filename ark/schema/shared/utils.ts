import {
	arkKindOf,
	domainDescriptions,
	flatMorph,
	isArray,
	objectKindDescriptions,
	printable,
	type array,
	type mutable,
	type show,
	type Thunk
} from "@ark/util"
import type { BaseConstraint } from "../constraint.ts"
import type { GenericRoot } from "../generic.ts"
import type { InternalModule } from "../module.ts"
import type { BaseNode } from "../node.ts"
import type { BaseParseContext } from "../parse.ts"
import type { BaseRoot } from "../roots/root.ts"
import type { DiscriminantCases } from "../roots/union.ts"
import type { BaseScope } from "../scope.ts"
import type { ArkErrors } from "./errors.ts"

export const makeRootAndArrayPropertiesMutable = <o extends object>(
	o: o
): makeRootAndArrayPropertiesMutable<o> =>
	// this cast should not be required, but it seems TS is referencing
	// the wrong parameters here?
	flatMorph(o as never, (k, v) => [k, isArray(v) ? [...v] : v]) as never

export type makeRootAndArrayPropertiesMutable<inner> = {
	-readonly [k in keyof inner]: inner[k] extends array | undefined ?
		mutable<inner[k]>
	:	inner[k]
} & unknown

export type internalImplementationOf<
	external,
	typeOnlyKey extends keyof external = never
> = {
	// ensure functions accept compatible numbers of args
	[k in Exclude<keyof external, typeOnlyKey>]: external[k] extends (
		(...args: infer args) => unknown
	) ?
		(...args: { [i in keyof args]: never }) => unknown
	:	unknown
}

export interface ArkKinds {
	constraint: BaseConstraint
	root: BaseRoot
	scope: BaseScope
	generic: GenericRoot
	module: InternalModule
	errors: ArkErrors
	context: BaseParseContext
}

export type ArkKind = show<keyof ArkKinds>

export const hasArkKind = <kind extends ArkKind>(
	value: unknown,
	kind: kind
): value is ArkKinds[kind] => arkKindOf(value) === kind

export const isNode = (value: unknown): value is BaseNode => {
	const kind = arkKindOf(value)
	return kind === "root" || kind === "constraint"
}

export const inProgress: {
	definitions: number
	resolutions: number
	ioReads: number
	compositions: number
	cyclic: number
} = {
	definitions: 0,
	resolutions: 0,
	ioReads: 0,
	compositions: 0,
	cyclic: 0
}

export const isResolutionFinal = (): boolean =>
	!inProgress.definitions && !inProgress.resolutions

export const isIoFinal = (): boolean =>
	!inProgress.definitions && inProgress.resolutions === inProgress.ioReads

const uncheckedAssertions: (() => void)[] = []

let uncheckedKeys: Record<string, true> = {}
let uncheckedSeq = 0

/** how many deferred checks have been queued so far */
export const uncheckedQueued = (): number => uncheckedSeq

// a check can resolve the alias whose union queued it, so a keyed check is queued once
export const queueUnchecked = (assert: () => void, key?: string): void => {
	uncheckedSeq++
	if (key !== undefined) {
		if (uncheckedKeys[key]) return
		uncheckedKeys[key] = true
	}
	uncheckedAssertions.push(assert)
}

/**
 * marks a node created while a deferred check is pending so it isn't served
 * unchecked from nodesByKey if that check throws or is discarded
 */
export const markUnchecked = (node: BaseNode): void => {
	node.c.unchecked = (node.c.unchecked ?? 0) + 1
	queueUnchecked(() => {
		node.c.unchecked!--
	})
}

export type UncheckedOwner = [
	fail: (e: unknown) => void,
	from: number,
	to: number,
	unrun: () => void
]

const uncheckedOwners: UncheckedOwner[] = []

/** how many deferred checks are waiting to run */
export const uncheckedPending = (): number => uncheckedAssertions.length

/**
 * `fail` is called with what a waiting check throws, if it's one of those from
 * `from` up to `to`, so what was kept while it waited isn't read as if it passed.
 * `unrun` is called instead if those are discarded before any of them threw
 * and before all of them ran, whether another's check threw first or what
 * they waited on did: nothing has failed, and nothing will check it again
 */
export const ownUnchecked = (
	fail: (e: unknown) => void,
	from = 0,
	to = Infinity,
	unrun: () => void = fail as never
): UncheckedOwner => {
	const owner: UncheckedOwner = [fail, from, to, unrun]
	uncheckedOwners.push(owner)
	return owner
}

let assertingUnchecked = false

export const assertUnchecked = (): void => {
	// an assertion can resolve an alias, which asserts again, so what it queues
	// runs in the outer loop
	if (
		!isResolutionFinal() ||
		assertingUnchecked ||
		(!uncheckedAssertions.length && !uncheckedOwners.length)
	)
		return
	assertingUnchecked = true
	let passed = false
	let i = 0
	try {
		for (; i < uncheckedAssertions.length; i++) uncheckedAssertions[i]()
		passed = true
	} catch (e) {
		for (const [fail, from, to, unrun] of uncheckedOwners) {
			if (from <= i && i < to) fail(e)
			// those up to i passed, so one whose checks all came before it did too
			else if (i < from && from < to) unrun()
		}
		uncheckedOwners.length = 0
		throw e
	} finally {
		assertingUnchecked = false
		discardUnchecked(passed)
	}
}

let discards = 0

/**
 * how many times checks were discarded that hadn't all passed. Whatever was
 * cached while they waited is left unchecked, as nothing will queue them again
 * for a result that's read from a cache
 */
export const uncheckedDiscards = (): number => discards

const discardUnchecked = (passed?: boolean): void => {
	if (!uncheckedAssertions.length && !uncheckedOwners.length) return
	if (!passed && uncheckedAssertions.length) {
		discards++
		for (const [, from, to, unrun] of uncheckedOwners) if (from < to) unrun()
	}
	uncheckedAssertions.length = 0
	uncheckedOwners.length = 0
	uncheckedKeys = {}
}

export const resolving = <t>(resolve: () => t): t => {
	inProgress.resolutions++
	inProgress.cyclic++
	let result: t
	let resolved = false
	try {
		result = resolve()
		resolved = true
	} finally {
		leaveResolution(resolved)
	}
	assertUnchecked()
	return result
}

/**
 * what a resolution that threw left waiting is discarded with it, where
 * nothing is left open to do so: it would otherwise fail whatever resolves
 * next, whose checks they aren't
 */
export const leaveResolution = (resolved: boolean): void => {
	inProgress.resolutions--
	inProgress.cyclic--
	if (!resolved && isResolutionFinal()) discardUnchecked()
}

// a check left from a parse that threw would read its unresolved aliases
export const defining = <t>(define: () => t): t => {
	if (isResolutionFinal()) discardUnchecked()
	inProgress.definitions++
	inProgress.cyclic++
	let defined = false
	try {
		const result = define()
		defined = true
		return result
	} finally {
		inProgress.definitions--
		inProgress.cyclic--
		// nor is its error another Type's, which whatever resolves next would
		// throw if the checks waited for the next definition to discard them
		if (!defined && isResolutionFinal()) discardUnchecked()
	}
}

// a Type read while another node is built or described is nested in it
export const composing = <t>(compose: () => t): t => {
	inProgress.compositions++
	try {
		return compose()
	} finally {
		inProgress.compositions--
	}
}

// what a build's name for a callback it's yet to read holds past the callback's own
export const holeNameMarker = "$hole_"

const holeNameSuffix = /\$hole_[\da-z]+/g

// a build's placeholder leads with the name arktype would print for its
// callback, "fn" where it has none, so text hashed for a name drops the rest
// and names a Type as the program, running its own callbacks, does
export const withoutHoleNames = (s: string): string =>
	s.includes(holeNameMarker) ? s.replace(holeNameSuffix, "") : s

// a nested node prints as "..." past this length, so reuse at each level can't
// double it, whatever a build names its callbacks while it writes text
const maxNestedLength = 1000

export const elided = (nested: string): string =>
	(
		nested.length > maxNestedLength &&
		withoutHoleNames(nested).length > maxNestedLength
	) ?
		"..."
	:	nested

// prints as printedWithThis unless read while composing another node
export const printSelfAsThis = <node extends BaseRoot>(
	node: node,
	printedWithThis: BaseRoot
): node => {
	const { expression } = node
	return Object.defineProperties(node, {
		expression: {
			get: () =>
				inProgress.compositions ? expression : printedWithThis.expression
		},
		description: {
			get: () =>
				inProgress.compositions ?
					Reflect.get(Object.getPrototypeOf(node), "description", node)
				:	printedWithThis.description
		}
	})
}

export type unwrapDefault<thunkableValue> =
	thunkableValue extends Thunk<infer returnValue> ? returnValue : thunkableValue

export const valueAtPath = (
	path: array<PropertyKey>,
	data: unknown,
	end = path.length
): unknown => {
	let value: any = data
	for (let i = 0; i < end; i++) value = value?.[path[i]]
	return value
}

// whether data whose path is read from objects lacks the path's last key
export const isAbsent = (path: array<PropertyKey>, data: unknown): boolean =>
	path.length !== 0 &&
	!(
		path[path.length - 1] in
		(valueAtPath(path, data, path.length - 1) as object)
	)

export type DescribeBranchesOptions = {
	delimiter?: string
	finalDelimiter?: string
}

// what 2.x's slot says where a cast or JavaScript still passes it
export const removedProblemMessage = "problem was removed in 3.0; write message"

export const removedCloneMessage =
	"clone was removed in 3.0; remove it, or set mutatesInput to write into the input"

export const writeInvalidMetaMessage = (meta: string): string =>
	`Meta must be a string, an object or a function (was ${meta})`

// a user-authored description on a value, distinct from a built-in keyword's
// phrase or a node whose `expected` explicitly overrides its description
// (e.g. fromJsonSchema description annotations)
export const authoredDescriptionOf = (
	meta:
		| {
				readonly description?: string
				readonly expected?: unknown
				readonly keyword?: string
		  }
		| undefined
): string | undefined =>
	meta?.keyword === undefined && meta?.expected === undefined ?
		meta?.description
	:	undefined

export const describeBranches = (
	descriptions: readonly string[],
	opts?: DescribeBranchesOptions
): string => {
	const delimiter = opts?.delimiter ?? ", "
	const finalDelimiter = opts?.finalDelimiter ?? " or "

	if (descriptions.length === 0) return "never"

	if (descriptions.length === 1) return descriptions[0]
	if (
		descriptions.length === 2 &&
		((descriptions[0] === "false" && descriptions[1] === "true") ||
			(descriptions[0] === "true" && descriptions[1] === "false"))
	)
		return "boolean"

	// keep track of seen descriptions to avoid duplication
	const seen: Record<string, true | undefined> = Object.create(null)
	const unique = descriptions.filter(s => (seen[s] ? false : (seen[s] = true)))
	const last = unique.pop()!

	return `${unique.join(delimiter)}${unique.length ? finalDelimiter : ""}${last}`
}

const describeExpressionOptions: DescribeBranchesOptions = {
	delimiter: " | ",
	finalDelimiter: " | "
}

export const expressBranches = (expressions: readonly string[]): string =>
	describeBranches(expressions, describeExpressionOptions)

export const describeCases = ({
	discriminantKind,
	cases
}: DiscriminantCases): string =>
	describeBranches(
		discriminantKind === "domain" ?
			cases.map(domain =>
				domain === "Array" ?
					objectKindDescriptions.Array
				:	domainDescriptions[domain]
			)
		:	cases.map(unit =>
				unit === "" ? "empty" : printable(unit, { ownDataOnly: true })
			)
	)
