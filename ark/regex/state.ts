import type {
	contains,
	ErrorMessage,
	noSuggest,
	NumberLiteral,
	setIndex,
	unionKeyOf,
	writeUnclosedGroupMessage,
	writeUnmatchedGroupCloseMessage,
	ZeroWidthSpace
} from "@ark/util"
import type { writeUnresolvableBackreferenceMessage } from "./escape.ts"
import type { quantify, QuantifyingChar } from "./quantify.ts"
import type {
	Flags,
	IndexedCaptures,
	NamedCaptures,
	Regex,
	UnicodeFlag
} from "./regex.ts"

export interface State extends State.Group {
	unscanned: string
	groups: State.Group[]
	/** the initial flags passed to the root of the expression */
	flags: string
}

export declare namespace State {
	export type from<s extends State> = s

	export type initialize<source extends string, flags extends string> = from<{
		unscanned: source
		groups: []
		capture: never
		branches: []
		sequence: SequenceTree.Empty
		root: ""
		caseInsensitive: [contains<flags, "i">, [], []]
		multiline: contains<flags, "m">
		flags: flags
	}>

	enum UnnamedCaptureKind {
		indexed,
		lookaround,
		negativeLookaround,
		noncapturing
	}

	export type CaptureKind = string | UnnamedCaptureKind

	export type Group = {
		/** the name of the group or its kind */
		capture: CaptureKind
		branches: RegexAst[]
		sequence: RegexAst
		root: RegexAst
		caseInsensitive: CaseInsensitiveState
		multiline: boolean
	}

	export namespace Group {
		export type from<g extends Group> = g

		type pop<init extends Group, last extends Group[]> = [...last, init]

		export type finalize<g extends Group> =
			g["branches"] extends [] ? pushQuantifiable<g["sequence"], g["root"]>
			: [...g["branches"], pushQuantifiable<g["sequence"], g["root"]>] extends (
				infer branches extends RegexAst[]
			) ?
				finalizeUnion<branches, []>
			:	never

		type finalizeUnion<
			remaining extends RegexAst[],
			flattened extends RegexAst[]
		> =
			remaining extends (
				[infer head extends RegexAst, ...infer tail extends RegexAst[]]
			) ?
				[head] extends [UnionTree<infer headBranches>] ?
					finalizeUnion<tail, [...flattened, ...headBranches]>
				:	finalizeUnion<tail, [...flattened, head]>
			:	UnionTree<flattened>
	}
}

export type Boundary = Anchor | "(" | ")" | "[" | "]"
export type Anchor = "^" | "$"
export type Control = QuantifyingChar | Boundary | "|" | "." | "{" | "}" | "\\"

export type AnchorMarker<inner extends Anchor = Anchor> =
	`<${ZeroWidthSpace}${inner}${ZeroWidthSpace}>`

export type StartAnchorMarker = AnchorMarker<"^">
export type EndAnchorMarker = AnchorMarker<"$">

/**
 * Under `u` or `v`, Unicode Simple Case Folding maps ASCII `k`/`K` with Kelvin
 * sign `\u212A` and `s`/`S` with long s `\u017F` (the only ASCII code points
 * with non-ASCII case-folding equivalents).
 */
export type foldCase<char extends string, unicode extends boolean> =
	unicode extends true ?
		char extends "k" | "K" | "\u212A" ? "k" | "K" | "\u212A"
		: char extends "s" | "S" | "\u017F" ? "s" | "S" | "\u017F"
		: Lowercase<char> | Uppercase<char>
	:	Lowercase<char> | Uppercase<char>

/**
 * Tracks whether case-insensitive matching is active alongside the cased-char
 * expansion budget `[active, currentBranchCased, maxBranchCased]` so sibling
 * `(?i:...)` groups share the budget instead of resetting it to zero.
 */
export type CaseInsensitiveState = [active: boolean, cased: 1[], maxCased: 1[]]

type longerTuple<a extends 1[], b extends 1[]> =
	a extends [...b, ...1[]] ? a : b

type resetBranchCased<
	groups extends State.Group[],
	budget extends CaseInsensitiveState
> = [
	budget[0],
	groups extends [...unknown[], infer parent extends State.Group] ?
		parent["caseInsensitive"][1]
	:	[],
	longerTuple<budget[2], budget[1]>
]

type pushGroupCaseInsensitive<
	current extends CaseInsensitiveState,
	modifier extends boolean | undefined
> =
	modifier extends boolean ? [modifier, current[1], current[1]]
	: current[1] extends [] ? current
	: [current[0], current[1], current[1]]

type popGroupCaseInsensitive<last extends State.Group, inner extends State> =
	inner["capture"] extends LookaroundKind ? last["caseInsensitive"]
	: inner["caseInsensitive"][1] extends [] ?
		inner["caseInsensitive"][2] extends [] ?
			last["caseInsensitive"]
		:	[
				last["caseInsensitive"][0],
				inner["caseInsensitive"][2],
				last["caseInsensitive"][2]
			]
	:	[
			last["caseInsensitive"][0],
			longerTuple<inner["caseInsensitive"][2], inner["caseInsensitive"][1]>,
			last["caseInsensitive"][2]
		]

export declare namespace s {
	export type error<message extends string> = State.from<{
		unscanned: ErrorMessage<message>
		groups: []
		capture: never
		branches: []
		sequence: SequenceTree.Empty
		root: ""
		caseInsensitive: [false, [], []]
		multiline: false
		flags: ""
	}>

	export type shiftQuantifiable<
		s extends State,
		root extends RegexAst,
		unscanned extends string
	> = State.from<{
		unscanned: unscanned
		groups: s["groups"]
		capture: s["capture"]
		branches: s["branches"]
		sequence: pushQuantifiable<s["sequence"], s["root"]>
		root: root
		caseInsensitive: s["caseInsensitive"]
		multiline: s["multiline"]
		flags: s["flags"]
	}>

	export type shiftQuantifiableRun<
		s extends State,
		prefix extends string,
		root extends RegexAst,
		unscanned extends string
	> = State.from<{
		unscanned: unscanned
		groups: s["groups"]
		capture: s["capture"]
		branches: s["branches"]
		sequence: pushQuantifiable<
			pushQuantifiable<s["sequence"], s["root"]>,
			prefix
		>
		root: root
		caseInsensitive: s["caseInsensitive"]
		multiline: s["multiline"]
		flags: s["flags"]
	}>

	export type shiftCasedChar<
		s extends State,
		root extends RegexAst,
		unscanned extends string
	> = State.from<{
		unscanned: unscanned
		groups: s["groups"]
		capture: s["capture"]
		branches: s["branches"]
		sequence: pushQuantifiable<s["sequence"], s["root"]>
		root: root
		caseInsensitive: [
			s["caseInsensitive"][0],
			[...s["caseInsensitive"][1], 1],
			s["caseInsensitive"][2]
		]
		multiline: s["multiline"]
		flags: s["flags"]
	}>

	export type pushQuantified<
		s extends State,
		quantified extends RegexAst,
		unscanned extends string
	> = State.from<{
		unscanned: unscanned
		groups: s["groups"]
		capture: s["capture"]
		branches: s["branches"]
		sequence: pushQuantifiable<s["sequence"], quantified>
		root: ""
		caseInsensitive: s["caseInsensitive"]
		multiline: s["multiline"]
		flags: s["flags"]
	}>

	export type pushQuantifier<
		s extends State,
		min extends number,
		max extends number | null,
		unscanned extends string
	> = State.from<{
		unscanned: unscanned
		groups: s["groups"]
		capture: s["capture"]
		branches: s["branches"]
		sequence: pushQuantifiable<
			s["sequence"],
			{
				kind: "quantifier"
				ast: s["root"]
				min: min
				max: max
			}
		>
		root: ""
		caseInsensitive: s["caseInsensitive"]
		multiline: s["multiline"]
		flags: s["flags"]
	}>

	export type finalizeBranch<
		s extends State,
		unscanned extends string
	> = State.from<{
		unscanned: unscanned
		groups: s["groups"]
		capture: s["capture"]
		branches: [...s["branches"], pushQuantifiable<s["sequence"], s["root"]>]
		sequence: SequenceTree.Empty
		root: ""
		caseInsensitive: s["caseInsensitive"][1] extends [] ? s["caseInsensitive"]
		:	resetBranchCased<s["groups"], s["caseInsensitive"]>
		multiline: s["multiline"]
		flags: s["flags"]
	}>

	export type anchor<
		s extends State,
		a extends AnchorMarker,
		unscanned extends string
	> = State.from<{
		unscanned: unscanned
		groups: s["groups"]
		capture: s["capture"]
		branches: s["branches"]
		sequence: pushQuantifiable<s["sequence"], pushQuantifiable<s["root"], a>>
		root: ""
		caseInsensitive: s["caseInsensitive"]
		multiline: s["multiline"]
		flags: s["flags"]
	}>

	export type pushGroup<
		s extends State,
		capture extends string | State.UnnamedCaptureKind,
		unscanned extends string,
		caseInsensitive extends boolean | undefined,
		multiline extends boolean | undefined = undefined
	> = State.from<{
		unscanned: unscanned
		groups: [...s["groups"], s]
		capture: capture
		branches: []
		sequence: SequenceTree.Empty
		root: ""
		caseInsensitive: pushGroupCaseInsensitive<
			s["caseInsensitive"],
			caseInsensitive
		>
		multiline: multiline extends boolean ? multiline : s["multiline"]
		flags: s["flags"]
	}>

	export type popGroup<s extends State, unscanned extends string> =
		s["groups"] extends State.Group.pop<infer last, infer init> ?
			State.from<{
				unscanned: unscanned
				groups: init
				capture: last["capture"]
				branches: last["branches"]
				sequence: s["capture"] extends LookaroundKind ?
					// pushed directly so a quantifier can't follow it, but its
					// captures are still counted
					pushQuantifiable<
						pushQuantifiable<last["sequence"], last["root"]>,
						GroupTree<State.Group.finalize<s>, s["capture"]>
					>
				:	pushQuantifiable<last["sequence"], last["root"]>
				root: s["capture"] extends CapturedGroupKind ?
					GroupTree<State.Group.finalize<s>, s["capture"]>
				: s["capture"] extends LookaroundKind ? ""
				: // non-capturing
					State.Group.finalize<s>
				caseInsensitive: popGroupCaseInsensitive<last, s>
				multiline: last["multiline"]
				flags: s["flags"]
			}>
		:	s.error<writeUnmatchedGroupCloseMessage<")", unscanned>>

	export type finalize<s extends State> =
		s["groups"] extends [unknown, ...unknown[]] ?
			ErrorMessage<writeUnclosedGroupMessage<")">>
		:	finalizeAst<State.Group.finalize<s>, s["flags"]>

	type finalizeAst<ast, flags extends string> =
		[ast] extends [string] ?
			applyAnchors<ast> extends infer pattern extends string ?
				contains<pattern, ZeroWidthSpace> extends false ?
					Regex<
						pattern,
						flags extends "" ? {}
						:	{ flags: flags extends Flags ? flags : Flags }
					>
				: contains<pattern, StartAnchorMarker> extends false ?
					contains<pattern, EndAnchorMarker> extends false ?
						Regex<
							pattern,
							flags extends "" ? {}
							:	{ flags: flags extends Flags ? flags : Flags }
						>
					:	ErrorMessage<writeMidAnchorError<"$">>
				:	ErrorMessage<writeMidAnchorError<"^">>
			:	never
		:	finalizeRoot<
				ast,
				{
					captures: EmptyCaptures
					names: {}
					priorBranchNames: never
					flags: flags
					errors: []
				}
			>

	type unanchorRoot<ast> =
		[ast] extends [SequenceTree] ?
			ast["ast"] extends (
				[
					infer first extends `${StartAnchorMarker}${string}`,
					...infer middle,
					infer last extends `${string}${EndAnchorMarker}`
				]
			) ?
				stripOuterAnchors<stripStartAnchor<first>, middle, stripEndAnchor<last>>
			:	null
		:	null

	type finalizeRoot<ast, ctx extends FinalizationContext> =
		unanchorRoot<ast> extends infer anchored extends unknown[] ?
			finalizeAnchoredOrError<SequenceTree.finalizeAnchored<anchored, ctx>>
		:	finalizeRegexOrError<finalizeTree<ast, ctx>>

	type stripStartAnchor<s extends string> =
		s extends `${StartAnchorMarker}${infer rest}` ? rest : never

	type stripEndAnchor<s extends string> =
		s extends `${infer init}${EndAnchorMarker}` ? init : never

	type stripOuterAnchors<
		firstRest extends string,
		middle extends unknown[],
		lastInit extends string
	> = [
		...([firstRest] extends [""] ? [] : [firstRest]),
		...middle,
		...([lastInit] extends [""] ? [] : [lastInit])
	]

	type finalizeAnchoredOrError<r extends FinalizationResult> =
		r["ctx"]["errors"] extends [] ?
			contains<r["pattern"], ZeroWidthSpace> extends false ?
				Regex<r["pattern"], finalizeContext<r["ctx"]>>
			: contains<r["pattern"], StartAnchorMarker> extends false ?
				contains<r["pattern"], EndAnchorMarker> extends false ?
					Regex<r["pattern"], finalizeContext<r["ctx"]>>
				:	ErrorMessage<writeMidAnchorError<"$">>
			:	ErrorMessage<writeMidAnchorError<"^">>
		:	Exclude<r["ctx"]["errors"][0], undefined>

	type finalizeRegexOrError<r extends FinalizationResult> =
		r["ctx"]["errors"] extends [] ?
			applyAnchors<r["pattern"]> extends infer pattern extends string ?
				// fast single-pass check: anchor markers contain ZeroWidthSpace
				contains<pattern, ZeroWidthSpace> extends false ?
					Regex<pattern, finalizeContext<r["ctx"]>>
				: // check the negation in case pattern is a union in which some
				// branches contain invalid anchors
				contains<pattern, StartAnchorMarker> extends false ?
					contains<pattern, EndAnchorMarker> extends false ?
						Regex<pattern, finalizeContext<r["ctx"]>>
					:	ErrorMessage<writeMidAnchorError<"$">>
				:	ErrorMessage<writeMidAnchorError<"^">>
			:	never
		:	// if there were errors, return the first one
			Exclude<r["ctx"]["errors"][0], undefined>

	type finalizeContext<ctx extends FinalizationContext> =
		ctx["captures"] extends EmptyCaptures ? finalizeContextWithoutCaptures<ctx>
		:	finalizeContextWithCaptures<{
				// re-align 1-based indexing for capture groups to 0-based for
				// external display
				captures: ctx["captures"] extends (
					[IndexedCaptureOffset, ...infer rest extends IndexedCaptures]
				) ?
					rest
				:	never
				names: ctx["names"]
				priorBranchNames: ctx["priorBranchNames"]
				flags: ctx["flags"]
				errors: ctx["errors"]
			}>

	type finalizeContextWithoutCaptures<ctx extends FinalizationContext> =
		ctx["flags"] extends "" ? {}
		:	{
				flags: ctx["flags"] extends Flags ? ctx["flags"] : Flags
			}

	type finalizeContextWithCaptures<ctx extends FinalizationContext> =
		keyof ctx["names"] extends never ?
			ctx["flags"] extends "" ?
				{ captures: ctx["captures"] }
			:	{
					captures: ctx["captures"]
					flags: ctx["flags"] extends Flags ? ctx["flags"] : Flags
				}
		: ctx["flags"] extends "" ?
			{
				captures: ctx["captures"]
				names: ctx["names"]
			}
		:	{
				captures: ctx["captures"]
				names: ctx["names"]
				flags: ctx["flags"] extends Flags ? ctx["flags"] : Flags
			}
}

export type RegexAst =
	| string
	| ReferenceNode
	| UnionTree
	| SequenceTree
	| GroupTree
	| QuantifierTree

export interface ReferenceNode<
	to extends string = string,
	caseInsensitive extends boolean = boolean
> {
	kind: "reference"
	to: to
	caseInsensitive: caseInsensitive
}

export declare namespace ReferenceNode {
	export type finalize<
		self extends ReferenceNode,
		ctx extends FinalizationContext,
		// ensure `to` distributes
		to extends string = self["to"]
	> =
		to extends NumberLiteral & keyof ctx["captures"] ?
			ctx["captures"][to] extends IncompleteCaptureGroup ?
				// referencing an unclosed group is a no-op, so error
				// to help users avoid it
				FinalizationResult.error<ctx, writeIncompleteReferenceError<to>>
			:	FinalizationResult.from<{
					pattern: inferReference<
						ctx["captures"][to],
						self["caseInsensitive"],
						ctx["flags"]
					>
					ctx: ctx
				}>
		: to extends keyof ctx["names"] ?
			ctx["names"][to] extends IncompleteCaptureGroup ?
				FinalizationResult.error<ctx, writeIncompleteReferenceError<to>>
			:	FinalizationResult.from<{
					pattern: inferReference<
						ctx["names"][to],
						self["caseInsensitive"],
						ctx["flags"]
					>
					ctx: ctx
				}>
		: to extends ctx["priorBranchNames"] ?
			FinalizationResult.from<{
				pattern: ""
				ctx: ctx
			}>
		:	FinalizationResult.error<ctx, writeUnresolvableBackreferenceMessage<to>>

	type inferReference<
		to extends string | undefined,
		caseInsensitive extends boolean,
		flags extends string
	> =
		to extends string ?
			caseInsensitive extends true ?
				expandBackreferenceCase<to, contains<flags, UnicodeFlag>>
			:	to
		:	""

	type expandBackreferenceCase<
		s extends string,
		unicode extends boolean,
		cased extends 1[] = []
	> =
		s extends "" ? ""
		: string extends s ? string
		: s extends `${infer head}${infer tail}` ?
			string extends head ?
				appendNonRedundant<
					string,
					expandBackreferenceCase<tail, unicode, cased>
				>
			: `${number}` extends head ?
				`${number}${expandBackreferenceCase<tail, unicode, cased>}`
			: Lowercase<head> extends Uppercase<head> ?
				`${head}${expandBackreferenceCase<tail, unicode, cased>}`
			: cased["length"] extends 6 ? string
			: `${foldCase<head, unicode>}${expandBackreferenceCase<tail, unicode, [...cased, 1]>}`
		:	string
}

export const writeIncompleteReferenceError = <ref extends string>(
	ref: ref
): writeIncompleteReferenceError<ref> =>
	`Reference to incomplete group '${ref}' has no effect`

export type writeIncompleteReferenceError<ref extends string> =
	`Reference to incomplete group '${ref}' has no effect`

export interface SequenceTree<ast extends RegexAst[] = RegexAst[]> {
	kind: "sequence"
	ast: ast
}

export declare namespace SequenceTree {
	export type Empty = SequenceTree<[]>

	export type finalize<
		self extends SequenceTree,
		ctx extends FinalizationContext
	> = _finalize<self["ast"], "", ctx>

	// top-level `^...$` sequence: prior to stripping `^`, `pattern` always began
	// with StartAnchorMarker so `appendNonRedundant` always produced `${pattern}${r}`
	export type finalizeAnchored<
		tree extends unknown[],
		ctx extends FinalizationContext
	> =
		tree extends [infer only] ? finalizeTree<only, ctx>
		:	_finalizeAnchored<tree, "", ctx>

	type _finalizeAnchored<
		tree extends unknown[],
		pattern extends string,
		ctx extends FinalizationContext
	> =
		tree extends [infer head, ...infer tail] ?
			finalizeTree<head, ctx> extends infer r ?
				r extends FinalizationResult ?
					_finalizeAnchored<tail, `${pattern}${r["pattern"]}`, r["ctx"]>
				:	never
			:	never
		:	FinalizationResult.from<{
				pattern: pattern
				ctx: ctx
			}>

	type _finalize<
		tree extends unknown[],
		pattern extends string,
		ctx extends FinalizationContext
	> =
		tree extends [infer head, ...infer tail] ?
			finalizeTree<head, ctx> extends infer r ?
				r extends FinalizationResult ?
					// preserve the distribution from Group.finalize
					_finalize<tail, appendNonRedundant<pattern, r["pattern"]>, r["ctx"]>
				:	never
			:	never
		:	FinalizationResult.from<{
				pattern: pattern
				ctx: ctx
			}>
}

export interface UnionTree<ast extends RegexAst[] = RegexAst[]> {
	kind: "union"
	ast: ast
}

export declare namespace UnionTree {
	export type finalize<
		self extends UnionTree,
		ctx extends FinalizationContext
	> = _finalize<self["ast"], [], ctx, ctx["captures"], ctx["priorBranchNames"]>

	type FinalizedBranch = {
		pattern: string
		captures: IndexedCaptures
		names: NamedCaptures
		errors: ErrorMessage[]
	}

	namespace FinalizedBranch {
		export type from<b extends FinalizedBranch> = b
	}

	type _finalize<
		astBranches extends unknown[],
		acc extends FinalizedBranch[],
		ctx extends FinalizationContext,
		priorCaptures extends IndexedCaptures,
		priorNames extends string
	> =
		astBranches extends [infer head, ...infer tail] ?
			finalizeTree<
				head,
				branchContextOf<ctx, priorCaptures, priorNames>
			> extends infer r extends FinalizationResult ?
				// a branch's results don't affect the next branch, so they're kept
				// together rather than finalizing the rest once for each
				_finalize<
					tail,
					[...acc, finalizeBranch<ctx, r>],
					ctx,
					r["ctx"]["captures"],
					r["ctx"]["captures"]["length"] extends priorCaptures["length"] ?
						priorNames
					:	priorNames | (unionKeyOf<r["ctx"]["names"]> & string)
				>
			:	never
		: priorCaptures["length"] extends ctx["captures"]["length"] ?
			finalizeCapturelessBranches<acc[number], ctx>
		:	finalizeBranches<
				keyof acc,
				acc,
				ctx,
				extractNewCaptures<ctx["captures"], priorCaptures>
			>

	type finalizeCapturelessBranches<
		branch extends FinalizedBranch,
		ctx extends FinalizationContext
	> =
		branch extends unknown ?
			FinalizationResult.from<{
				pattern: branch["pattern"]
				ctx: branch["errors"] extends [] ? ctx
				:	{
						flags: ctx["flags"]
						captures: ctx["captures"]
						names: ctx["names"]
						priorBranchNames: ctx["priorBranchNames"]
						errors: branch["errors"]
					}
			}>
		:	never

	// groups in previous branches can't participate in a match, so they are
	// captured as undefined (and prior branch group names are tracked separately
	// so ES2025 same-name groups across branches don't trigger duplicate errors)
	type branchContextOf<
		ctx extends FinalizationContext,
		priorCaptures extends IndexedCaptures,
		priorNames extends string
	> =
		[priorCaptures["length"], priorNames] extends (
			[ctx["captures"]["length"], ctx["priorBranchNames"]]
		) ?
			ctx
		:	FinalizationContext.from<{
				captures: {
					[i in keyof priorCaptures]: i extends keyof ctx["captures"] ?
						priorCaptures[i]
					:	undefined
				}
				names: ctx["names"]
				priorBranchNames: priorNames
				flags: ctx["flags"]
				errors: ctx["errors"]
			}>

	type finalizeBranch<
		ctx extends FinalizationContext,
		r extends FinalizationResult
	> =
		r extends unknown ?
			FinalizedBranch.from<{
				pattern: r["pattern"]
				captures: r["ctx"]["captures"]["length"] extends (
					ctx["captures"]["length"]
				) ?
					[]
				:	extractNewCaptures<ctx["captures"], r["ctx"]["captures"]>
				// undefined will be added to named captures as needed
				// by finalizeBranches since it can be done in one step
				names: r["ctx"]["names"]
				errors: r["ctx"]["errors"]
			}>
		:	never

	type finalizeBranches<
		i,
		acc extends FinalizedBranch[],
		ctx extends FinalizationContext,
		unionCaptures extends IndexedCaptures
	> =
		i extends keyof acc & NumberLiteral ?
			finalizeBranchResult<acc[i], acc, ctx, unionCaptures>
		:	never

	type finalizeBranchResult<
		branch extends FinalizedBranch,
		acc extends FinalizedBranch[],
		ctx extends FinalizationContext,
		unionCaptures extends IndexedCaptures
	> =
		branch extends unknown ?
			FinalizationResult.from<{
				pattern: branch["pattern"]
				ctx: {
					flags: ctx["flags"]
					captures: [
						...ctx["captures"],
						...{
							[j in keyof unionCaptures]: j extends keyof branch["captures"] ?
								branch["captures"][j]
							:	undefined
						}
					]
					names: {
						[k in unionKeyOf<acc[number]["names"]>]: k extends (
							keyof branch["names"]
						) ?
							branch["names"][k]
						:	undefined
					}
					priorBranchNames: ctx["priorBranchNames"]
					errors: branch["errors"]
				}
			}>
		:	never
}

export type CapturedGroupKind = string | State.UnnamedCaptureKind.indexed

export type LookaroundKind =
	| State.UnnamedCaptureKind.lookaround
	| State.UnnamedCaptureKind.negativeLookaround

export type IncompleteCaptureGroup = noSuggest<"incompleteCaptureGroup">

export type IndexedCaptureOffset = noSuggest<"indexedCaptureOffset">

/**
 * Offset captures to match 1-based indexing for references
 * (i.e so that \1 would match the first capture group)
 */
export type EmptyCaptures = [IndexedCaptureOffset]

export interface GroupTree<
	ast extends RegexAst = RegexAst,
	capture extends CapturedGroupKind | LookaroundKind =
		| CapturedGroupKind
		| LookaroundKind
> {
	kind: "group"
	capture: capture
	ast: ast
}

export declare namespace GroupTree {
	export type finalize<
		self extends GroupTree,
		ctx extends FinalizationContext
	> =
		self["capture"] extends string & keyof ctx["names"] ?
			FinalizationResult.error<
				ctx,
				writeDuplicateCaptureGroupNameError<self["capture"]>
			>
		: finalizeGroupAst<self, ctx> extends infer r ?
			// allow the result to distribute to a particular branch
			// to preserve associations between groups and references
			// so that e.g. "(a|b)\\1" is inferred as "aa" | "bb"
			// as opposed to "aa" | "ab" | "ba" | "bb"
			r extends FinalizationResult ?
				finalizeGroupResult<self, ctx, r>
			:	never
		:	never

	type finalizeGroupAst<
		self extends GroupTree,
		ctx extends FinalizationContext
	> = finalizeTree<
		self["ast"],
		self["capture"] extends string ?
			{
				// IncompleteCaptureGroup represents a capture group that is still being parsed
				// error on trying to reference it (will always be empty)
				captures: [...ctx["captures"], IncompleteCaptureGroup]
				names: ctx["names"] & { [_ in self["capture"]]: IncompleteCaptureGroup }
				priorBranchNames: ctx["priorBranchNames"]
				flags: ctx["flags"]
				errors: ctx["errors"]
			}
		: self["capture"] extends State.UnnamedCaptureKind.indexed ?
			{
				captures: [...ctx["captures"], IncompleteCaptureGroup]
				names: ctx["names"]
				priorBranchNames: ctx["priorBranchNames"]
				flags: ctx["flags"]
				errors: ctx["errors"]
			}
		:	ctx
	>

	type finalizeGroupResult<
		self extends GroupTree,
		ctx extends FinalizationContext,
		r extends FinalizationResult
	> = FinalizationResult.from<{
		// a lookaround consumes nothing
		pattern: self["capture"] extends LookaroundKind ? "" : r["pattern"]
		ctx: self["capture"] extends string ?
			finalizeNamedCapture<
				self["capture"],
				ctx["captures"]["length"],
				r["pattern"],
				r["ctx"]
			>
		: self["capture"] extends State.UnnamedCaptureKind.indexed ?
			finalizeUnnamedCapture<ctx["captures"]["length"], r["pattern"], r["ctx"]>
		: self["capture"] extends State.UnnamedCaptureKind.negativeLookaround ?
			finalizeNegativeLookaround<ctx, r["ctx"]>
		:	r["ctx"]
	}>

	// a negative lookaround matches only when its groups don't, so they
	// capture undefined
	type finalizeNegativeLookaround<
		base extends FinalizationContext,
		result extends FinalizationContext,
		lookaroundCaptures extends IndexedCaptures = extractNewCaptures<
			base["captures"],
			result["captures"]
		>
	> = FinalizationContext.from<{
		captures: [
			...base["captures"],
			...{ [i in keyof lookaroundCaptures]: undefined }
		]
		names: {
			[k in keyof result["names"]]: k extends keyof base["names"] ?
				result["names"][k]
			:	undefined
		}
		priorBranchNames: base["priorBranchNames"]
		flags: result["flags"]
		errors: result["errors"]
	}>

	type finalizeNamedCapture<
		name extends string,
		index extends number,
		pattern extends string,
		ctx extends FinalizationContext,
		clean extends string = anchorsAway<pattern>
	> = FinalizationContext.from<{
		// replace IncompleteCaptureGroup with the inferred reference
		captures: setCapture<ctx["captures"], index, clean>
		names: {
			[k in keyof ctx["names"]]: k extends name ? clean : ctx["names"][k]
		}
		priorBranchNames: ctx["priorBranchNames"]
		flags: ctx["flags"]
		errors: ctx["errors"]
	}>

	type finalizeUnnamedCapture<
		index extends number,
		pattern extends string,
		ctx extends FinalizationContext
	> = FinalizationContext.from<{
		captures: setCapture<ctx["captures"], index, anchorsAway<pattern>>
		names: ctx["names"]
		priorBranchNames: ctx["priorBranchNames"]
		flags: ctx["flags"]
		errors: ctx["errors"]
	}>

	// fast path when the capture being closed is the last entry (no nested captures)
	type setCapture<
		captures extends IndexedCaptures,
		index extends number,
		value extends string
	> =
		captures extends (
			[...infer prefix extends IndexedCaptures, IncompleteCaptureGroup]
		) ?
			prefix["length"] extends index ?
				[...prefix, value]
			:	setIndex<captures, index, value>
		:	setIndex<captures, index, value>
}

export interface QuantifierTree<ast extends RegexAst = RegexAst> {
	kind: "quantifier"
	ast: ast
	min: number
	max: number | null
}

export declare namespace QuantifierTree {
	export type finalize<
		self extends QuantifierTree,
		ctx extends FinalizationContext
	> =
		self["ast"] extends string ?
			FinalizationResult.from<{
				pattern: quantify<self["ast"], self["min"], self["max"]>
				ctx: ctx
			}>
		: finalizeTree<self["ast"], ctx> extends (
			infer r extends FinalizationResult
		) ?
			finalizeQuantifierResult<self, ctx, r>
		:	never

	type finalizeQuantifierResult<
		self extends QuantifierTree,
		ctx extends FinalizationContext,
		r extends FinalizationResult
	> =
		self["min"] extends 0 ?
			r["ctx"]["captures"]["length"] extends ctx["captures"]["length"] ?
				finalizeNonZeroMinQuantified<self, r>
			:	finalizeZeroMinQuantifiedWithCaptures<
					self,
					ctx,
					r,
					extractNewCaptures<ctx["captures"], r["ctx"]["captures"]>
				>
		:	finalizeNonZeroMinQuantified<self, r>

	type finalizeNonZeroMinQuantified<
		self extends QuantifierTree,
		r extends FinalizationResult
	> = FinalizationResult.from<{
		pattern: quantify<r["pattern"], self["min"], self["max"]>
		ctx: r["ctx"]
	}>

	type finalizeZeroMinQuantifiedWithCaptures<
		self extends QuantifierTree,
		ctx extends FinalizationContext,
		r extends FinalizationResult,
		quantifiedCaptures extends IndexedCaptures
	> =
		self["max"] extends 0 ? finalizeZeroQuantified<ctx, r, quantifiedCaptures>
		:	| finalizeZeroQuantified<ctx, r, quantifiedCaptures>
			| finalizeOnePlusQuantified<self["max"], r>

	// add `| undefined` to any capture groups quantified by zero
	type finalizeZeroQuantified<
		ctx extends FinalizationContext,
		r extends FinalizationResult,
		quantifiedCaptures extends IndexedCaptures
	> = FinalizationResult.from<{
		pattern: ""
		ctx: {
			captures: [
				...ctx["captures"],
				...{
					[i in keyof quantifiedCaptures]: undefined
				}
			]
			flags: r["ctx"]["flags"]
			names: zeroQuantifiedNames<ctx["names"], r["ctx"]["names"]>
			priorBranchNames: ctx["priorBranchNames"]
			errors: r["ctx"]["errors"]
		}
	}>

	type zeroQuantifiedNames<
		base extends NamedCaptures,
		result extends NamedCaptures
	> = {
		[k in keyof result]: k extends keyof base ? result[k] : undefined
	} & unknown

	type finalizeOnePlusQuantified<
		max extends number | null,
		r extends FinalizationResult
	> =
		max extends 1 ? r
		:	FinalizationResult.from<{
				// don't include 0 since it has been inferred separately
				pattern: quantify<r["pattern"], 1, max>
				ctx: r["ctx"]
			}>
}

export type pushQuantifiable<sequence extends RegexAst, root extends RegexAst> =
	root extends "" ? sequence
	: sequence extends string ?
		sequence extends "" ? root
		: root extends string ? appendNonRedundant<sequence, root>
		: SequenceTree<[sequence, root]>
	: sequence extends SequenceTree ? pushToSequence<sequence, root>
	: SequenceTree<[sequence, root]>

type pushToSequence<sequence extends SequenceTree, root extends RegexAst> =
	sequence extends SequenceTree.Empty ? root
	: root extends SequenceTree ?
		SequenceTree<[...sequence["ast"], ...root["ast"]]>
	:	SequenceTree<[...sequence["ast"], root]>

type extractNewCaptures<
	base extends IndexedCaptures,
	result extends IndexedCaptures
> =
	result extends readonly [...base, ...infer elements extends IndexedCaptures] ?
		elements
	:	[]

export interface FinalizationContext {
	captures: IndexedCaptures
	names: NamedCaptures
	flags: string
	priorBranchNames: string
	errors: ErrorMessage[]
}

export declare namespace FinalizationContext {
	export type from<ctx extends FinalizationContext> = ctx
}

export type FinalizationResult = {
	pattern: string
	ctx: FinalizationContext
}

export declare namespace FinalizationResult {
	export type from<r extends FinalizationResult> = r

	export type error<
		ctx extends FinalizationContext,
		message extends string
	> = from<{
		pattern: string
		ctx: {
			captures: ctx["captures"]
			names: ctx["names"]
			priorBranchNames: ctx["priorBranchNames"]
			flags: ctx["flags"]
			errors: [...ctx["errors"], ErrorMessage<message>]
		}
	}>
}

export type finalizeTree<tree, ctx extends FinalizationContext> =
	tree extends string ?
		FinalizationResult.from<{
			pattern: tree
			ctx: ctx
		}>
	: tree extends SequenceTree ? SequenceTree.finalize<tree, ctx>
	: tree extends UnionTree ? UnionTree.finalize<tree, ctx>
	: tree extends GroupTree ? GroupTree.finalize<tree, ctx>
	: tree extends QuantifierTree ? QuantifierTree.finalize<tree, ctx>
	: tree extends ReferenceNode ? ReferenceNode.finalize<tree, ctx>
	: never

type applyAnchors<pattern extends string> =
	pattern extends `${StartAnchorMarker}${infer startStripped}` ?
		startStripped extends `${infer bothStripped}${EndAnchorMarker}` ?
			bothStripped
		:	appendString<startStripped>
	: pattern extends `${infer endStripped}${EndAnchorMarker}` ?
		prependString<endStripped>
	:	prependString<appendString<pattern>>

type anchorsAway<pattern extends string> =
	pattern extends `${StartAnchorMarker}${infer startStripped}` ?
		startStripped extends `${infer bothStripped}${EndAnchorMarker}` ?
			bothStripped
		:	startStripped
	: pattern extends `${infer endStripped}${EndAnchorMarker}` ? endStripped
	: pattern

export type appendString<base extends string> =
	base extends unknown ?
		`${base}${string}` extends base ?
			base
		:	`${base}${string}`
	:	never

type prependString<base extends string> =
	base extends unknown ?
		`${string}${base}` extends base ?
			base
		:	`${string}${base}`
	:	never

type appendNonRedundant<base extends string, suffix extends string> =
	string extends base ?
		string extends suffix ?
			string
		:	`${base}${suffix}`
	: // this is not generalizable, but arkregex uses `${number}`
	// to represent digits, so it is valid to merge them as `${number}`.
	`${number}` extends base ?
		`${number}` extends suffix ?
			[base, suffix] extends [`${number}`, `${number}`] ?
				`${number}`
			:	`${base}${suffix}`
		:	`${base}${suffix}`
	:	`${base}${suffix}`

export const writeMidAnchorError = <anchor extends Anchor>(
	anchor: anchor
): writeMidAnchorError<anchor> => `Anchor ${anchor} may not appear mid-pattern`

type writeMidAnchorError<anchor extends Anchor> =
	`Anchor ${anchor} may not appear mid-pattern`

export const writeDuplicateCaptureGroupNameError = <name extends string>(
	name: name
): writeDuplicateCaptureGroupNameError<name> =>
	`Duplicate capture group name '${name}'`

export type writeDuplicateCaptureGroupNameError<name extends string> =
	`Duplicate capture group name '${name}'`
