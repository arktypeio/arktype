import {
	BMP_MAX,
	DIGIT_CHAR_SET,
	EMPTY_CHAR_SET,
	LINE_TERM_CHAR_SET,
	SPACE_CHAR_SET,
	UNICODE_MAX,
	WORD_CHAR_SET,
	WORD_IU_CHAR_SET,
	caseFoldCharSet,
	charSetOf,
	complementCharSet,
	fullCharSet,
	unionCharSets,
	type CharSet
} from "./charSet.ts"

export type AnchorKind = "start" | "end" | "word" | "nonWord"

export type RegexAst =
	| { kind: "empty" }
	| { kind: "chars"; set: CharSet }
	| { kind: "anchor"; anchor: AnchorKind }
	| {
			kind: "lookaround"
			direction: "ahead" | "behind"
			negate: boolean
			body: RegexAst
	  }
	| { kind: "seq"; items: RegexAst[] }
	| { kind: "alt"; branches: RegexAst[] }
	| { kind: "quant"; body: RegexAst; min: number; max: number }

export type ParsedRegexFlags = {
	ignoreCase: boolean
	multiline: boolean
	dotAll: boolean
	unicode: boolean
	sticky: boolean
	maxChar: number
}

type ParsedRegex = {
	ast: RegexAst
	flags: ParsedRegexFlags
}

const emptyAst: RegexAst = { kind: "empty" }

const isHexDigit = (code: number): boolean =>
	(code >= 0x30 && code <= 0x39) ||
	(code >= 0x41 && code <= 0x46) ||
	(code >= 0x61 && code <= 0x66)

const hexValue = (code: number): number =>
	code <= 0x39 ? code - 0x30
	: code <= 0x46 ? code - 0x37
	: code - 0x57

const isDecimalDigit = (code: number): boolean => code >= 0x30 && code <= 0x39

const parseFlags = (flags = ""): ParsedRegexFlags | null => {
	let ignoreCase = false
	let multiline = false
	let dotAll = false
	let unicode = false
	let sticky = false
	for (let i = 0; i < flags.length; i++) {
		switch (flags[i]) {
			case "i":
				ignoreCase = true
				break
			case "m":
				multiline = true
				break
			case "s":
				dotAll = true
				break
			case "u":
				unicode = true
				break
			case "y":
				sticky = true
				break
			case "g":
			case "d":
				break
			default:
				// e.g. v (unicodeSets) or unknown future flags
				return null
		}
	}
	if (sticky && multiline) return null
	return {
		ignoreCase,
		multiline,
		dotAll,
		unicode,
		sticky,
		maxChar: unicode ? UNICODE_MAX : BMP_MAX
	}
}

class RegexParser {
	private pos = 0
	private failed = false
	private readonly source: string
	private readonly flags: ParsedRegexFlags
	private readonly dotSet: CharSet

	constructor(source: string, flags: ParsedRegexFlags) {
		this.source = source
		this.flags = flags
		this.dotSet =
			flags.dotAll ?
				fullCharSet(flags.maxChar)
			:	complementCharSet(LINE_TERM_CHAR_SET, flags.maxChar)
	}

	parse(): RegexAst | null {
		const ast = this.parseAlt()
		if (this.failed || !ast || this.pos !== this.source.length) return null
		return ast
	}

	private fail(): null {
		this.failed = true
		return null
	}

	private readCodePoint(): number {
		if (this.flags.unicode) {
			const cp = this.source.codePointAt(this.pos)!
			this.pos += cp > 0xffff ? 2 : 1
			return cp
		}
		return this.source.charCodeAt(this.pos++)
	}

	private parseAlt(): RegexAst | null {
		const first = this.parseSeq()
		if (!first) return null
		if (this.pos >= this.source.length || this.source[this.pos] !== "|")
			return first
		const branches: RegexAst[] = [first]
		while (this.pos < this.source.length && this.source[this.pos] === "|") {
			this.pos++
			const next = this.parseSeq()
			if (!next) return null
			branches.push(next)
		}
		return { kind: "alt", branches }
	}

	private parseSeq(): RegexAst | null {
		const items: RegexAst[] = []
		while (this.pos < this.source.length) {
			const ch = this.source[this.pos]
			if (ch === "|" || ch === ")") break
			const term = this.parseTerm()
			if (!term) return null
			if (term.kind !== "empty") items.push(term)
		}
		if (items.length === 0) return emptyAst
		if (items.length === 1) return items[0]
		return { kind: "seq", items }
	}

	private parseTerm(): RegexAst | null {
		const atom = this.parseAtom()
		if (!atom) return null
		const quant = this.parseQuantifier()
		if (quant === null) return null
		if (quant === undefined) return atom
		if (atom.kind === "lookaround") return this.fail()
		if (quant.min === 0 && quant.max === 0) return emptyAst
		if (quant.min === 1 && quant.max === 1) return atom
		return { kind: "quant", body: atom, min: quant.min, max: quant.max }
	}

	private parseAtom(): RegexAst | null {
		const ch = this.source[this.pos]
		if (ch === "^") {
			this.pos++
			return { kind: "anchor", anchor: "start" }
		}
		if (ch === "$") {
			this.pos++
			return { kind: "anchor", anchor: "end" }
		}
		if (ch === ".") {
			this.pos++
			return { kind: "chars", set: this.dotSet }
		}
		if (ch === "[") return this.parseCharClass()
		if (ch === "(") return this.parseGroup()
		if (ch === "\\") return this.parseEscape()
		const cp = this.readCodePoint()
		return this.literalCharNode(cp)
	}

	private literalCharNode(cp: number): RegexAst | null {
		const base = charSetOf(cp)
		if (!this.flags.ignoreCase) return { kind: "chars", set: base }
		const folded = caseFoldCharSet(base, this.flags.unicode)
		return folded ? { kind: "chars", set: folded } : this.fail()
	}

	private parseGroup(): RegexAst | null {
		this.pos++ // skip '('
		let lookaround: { direction: "ahead" | "behind"; negate: boolean } | null =
			null
		if (this.source[this.pos] === "?") {
			this.pos++
			const next = this.source[this.pos]
			if (next === ":") this.pos++
			else if (next === "=") {
				this.pos++
				lookaround = { direction: "ahead", negate: false }
			} else if (next === "!") {
				this.pos++
				lookaround = { direction: "ahead", negate: true }
			} else if (next === "<") {
				this.pos++
				const after = this.source[this.pos]
				if (after === "=") {
					this.pos++
					lookaround = { direction: "behind", negate: false }
				} else if (after === "!") {
					this.pos++
					lookaround = { direction: "behind", negate: true }
				} else {
					// named capture group (?<name>...)
					const end = this.source.indexOf(">", this.pos)
					if (end === -1) return this.fail()
					this.pos = end + 1
				}
			} else {
				// inline flag modifiers (?ims-ims:...) or unknown group syntax
				return this.fail()
			}
		}
		const body = this.parseAlt()
		if (!body || this.source[this.pos] !== ")") return this.fail()
		this.pos++ // skip ')'
		if (lookaround) {
			return {
				kind: "lookaround",
				direction: lookaround.direction,
				negate: lookaround.negate,
				body
			}
		}
		return body
	}

	private parseEscape(): RegexAst | null {
		this.pos++ // skip '\'
		if (this.pos >= this.source.length) return this.fail()
		const ch = this.source[this.pos]
		if (ch === "b") {
			this.pos++
			return { kind: "anchor", anchor: "word" }
		}
		if (ch === "B") {
			this.pos++
			return { kind: "anchor", anchor: "nonWord" }
		}
		if (ch === "p" || ch === "P") {
			if (this.flags.unicode) return this.fail()
			this.pos++
			return this.literalCharNode(ch.charCodeAt(0))
		}
		if (ch === "k") {
			// named backreference in u mode or when named captures exist
			if (this.flags.unicode || this.source[this.pos + 1] === "<")
				return this.fail()
			this.pos++
			return this.literalCharNode(0x6b)
		}
		const shorthand = this.tryParseClassShorthand(ch)
		if (shorthand) {
			this.pos++
			return { kind: "chars", set: shorthand }
		}
		const cp = this.parseCharEscapeBody(false)
		if (cp === null) return null
		return this.literalCharNode(cp)
	}

	private tryParseClassShorthand(ch: string): CharSet | null {
		const { maxChar, unicode, ignoreCase } = this.flags
		switch (ch) {
			case "d":
				return DIGIT_CHAR_SET
			case "D":
				return complementCharSet(DIGIT_CHAR_SET, maxChar)
			case "w":
				return unicode && ignoreCase ? WORD_IU_CHAR_SET : WORD_CHAR_SET
			case "W":
				return complementCharSet(
					unicode && ignoreCase ? WORD_IU_CHAR_SET : WORD_CHAR_SET,
					maxChar
				)
			case "s":
				return SPACE_CHAR_SET
			case "S":
				return complementCharSet(SPACE_CHAR_SET, maxChar)
			default:
				return null
		}
	}

	// parses the body of a character escape (after '\'); returns single code point or null on bailout
	private parseCharEscapeBody(inClass: boolean): number | null {
		const ch = this.source[this.pos]
		switch (ch) {
			case "t":
				this.pos++
				return 0x09
			case "n":
				this.pos++
				return 0x0a
			case "v":
				this.pos++
				return 0x0b
			case "f":
				this.pos++
				return 0x0c
			case "r":
				this.pos++
				return 0x0d
			case "b":
				if (inClass) {
					this.pos++
					return 0x08
				}
				return this.fail()
			case "0": {
				const next = this.source.charCodeAt(this.pos + 1)
				if (isDecimalDigit(next)) return this.fail()
				this.pos++
				return 0x00
			}
			case "1":
			case "2":
			case "3":
			case "4":
			case "5":
			case "6":
			case "7":
			case "8":
			case "9":
				// backreferences (outside class) and legacy octal escapes (inside class)
				return this.fail()
			case "c": {
				const next = this.source.charCodeAt(this.pos + 1)
				if ((next >= 0x41 && next <= 0x5a) || (next >= 0x61 && next <= 0x7a)) {
					this.pos += 2
					return next % 32
				}
				if (inClass && ((next >= 0x30 && next <= 0x39) || next === 0x5f)) {
					this.pos += 2
					return next % 32
				}
				if (this.flags.unicode) return this.fail()
				// Annex B: invalid \c falls back to literal backslash + c (or fails)
				return this.fail()
			}
			case "x": {
				const h1 = this.source.charCodeAt(this.pos + 1)
				const h2 = this.source.charCodeAt(this.pos + 2)
				if (isHexDigit(h1) && isHexDigit(h2)) {
					this.pos += 3
					return (hexValue(h1) << 4) | hexValue(h2)
				}
				if (this.flags.unicode) return this.fail()
				this.pos++
				return 0x78
			}
			case "u": {
				if (this.flags.unicode && this.source[this.pos + 1] === "{") {
					const end = this.source.indexOf("}", this.pos + 2)
					if (end === -1 || end === this.pos + 2) return this.fail()
					let cp = 0
					for (let i = this.pos + 2; i < end; i++) {
						const code = this.source.charCodeAt(i)
						if (!isHexDigit(code)) return this.fail()
						cp = cp * 16 + hexValue(code)
						if (cp > UNICODE_MAX) return this.fail()
					}
					this.pos = end + 1
					return cp
				}
				const h1 = this.source.charCodeAt(this.pos + 1)
				const h2 = this.source.charCodeAt(this.pos + 2)
				const h3 = this.source.charCodeAt(this.pos + 3)
				const h4 = this.source.charCodeAt(this.pos + 4)
				if (
					isHexDigit(h1) &&
					isHexDigit(h2) &&
					isHexDigit(h3) &&
					isHexDigit(h4)
				) {
					this.pos += 5
					const first =
						(hexValue(h1) << 12) |
						(hexValue(h2) << 8) |
						(hexValue(h3) << 4) |
						hexValue(h4)
					// combine surrogate escape pairs in unicode mode: \uD83D\uDE00
					if (
						this.flags.unicode &&
						first >= 0xd800 &&
						first <= 0xdbff &&
						this.source[this.pos] === "\\" &&
						this.source[this.pos + 1] === "u"
					) {
						const l1 = this.source.charCodeAt(this.pos + 2)
						const l2 = this.source.charCodeAt(this.pos + 3)
						const l3 = this.source.charCodeAt(this.pos + 4)
						const l4 = this.source.charCodeAt(this.pos + 5)
						if (
							isHexDigit(l1) &&
							isHexDigit(l2) &&
							isHexDigit(l3) &&
							isHexDigit(l4)
						) {
							const second =
								(hexValue(l1) << 12) |
								(hexValue(l2) << 8) |
								(hexValue(l3) << 4) |
								hexValue(l4)
							if (second >= 0xdc00 && second <= 0xdfff) {
								this.pos += 6
								return 0x10000 + ((first - 0xd800) << 10) + (second - 0xdc00)
							}
						}
					}
					return first
				}
				if (this.flags.unicode) return this.fail()
				this.pos++
				return 0x75
			}
			default:
				return this.readCodePoint()
		}
	}

	private parseCharClass(): RegexAst | null {
		this.pos++ // skip '['
		let negated = false
		if (this.source[this.pos] === "^") {
			negated = true
			this.pos++
		}
		let combined: CharSet = EMPTY_CHAR_SET
		while (this.pos < this.source.length && this.source[this.pos] !== "]") {
			const first = this.parseClassAtom()
			if (!first) return null
			if (
				this.source[this.pos] === "-" &&
				this.pos + 1 < this.source.length &&
				this.source[this.pos + 1] !== "]"
			) {
				if (first.single !== undefined) {
					const saved = this.pos
					this.pos++ // skip '-'
					const second = this.parseClassAtom()
					if (!second) return null
					if (second.single !== undefined) {
						if (first.single > second.single) return this.fail()
						let range = charSetOf(first.single, second.single)
						if (this.flags.ignoreCase) {
							const folded = caseFoldCharSet(range, this.flags.unicode)
							if (!folded) return this.fail()
							range = folded
						}
						combined = unionCharSets(combined, range)
						continue
					}
					// Annex B: e.g. [a-\d] treats '-' as literal
					if (this.flags.unicode) return this.fail()
					this.pos = saved
				}
			}
			let part = first.set
			if (first.needsCaseFold && this.flags.ignoreCase) {
				const folded = caseFoldCharSet(part, this.flags.unicode)
				if (!folded) return this.fail()
				part = folded
			}
			combined = unionCharSets(combined, part)
		}
		if (this.source[this.pos] !== "]") return this.fail()
		this.pos++ // skip ']'
		const finalSet =
			negated ? complementCharSet(combined, this.flags.maxChar) : combined
		return { kind: "chars", set: finalSet }
	}

	private parseClassAtom(): {
		set: CharSet
		single?: number
		needsCaseFold: boolean
	} | null {
		if (this.source[this.pos] === "\\") {
			this.pos++
			if (this.pos >= this.source.length) return this.fail()
			const ch = this.source[this.pos]
			if ((ch === "p" || ch === "P") && this.flags.unicode) return this.fail()
			const shorthand = this.tryParseClassShorthand(ch)
			if (shorthand) {
				this.pos++
				// shorthands are already exact under i/iu
				return { set: shorthand, needsCaseFold: false }
			}
			const cp = this.parseCharEscapeBody(true)
			if (cp === null) return null
			return { set: charSetOf(cp), single: cp, needsCaseFold: true }
		}
		const cp = this.readCodePoint()
		return { set: charSetOf(cp), single: cp, needsCaseFold: true }
	}

	private parseQuantifier(): { min: number; max: number } | undefined | null {
		if (this.pos >= this.source.length) return undefined
		const ch = this.source[this.pos]
		let min: number
		let max: number
		if (ch === "?") {
			this.pos++
			min = 0
			max = 1
		} else if (ch === "*") {
			this.pos++
			min = 0
			max = Number.POSITIVE_INFINITY
		} else if (ch === "+") {
			this.pos++
			min = 1
			max = Number.POSITIVE_INFINITY
		} else if (ch === "{") {
			const saved = this.pos
			this.pos++
			const minStr = this.readDigits()
			if (minStr.length === 0) {
				this.pos = saved
				return undefined
			}
			min = Number(minStr)
			if (this.source[this.pos] === "}") {
				this.pos++
				max = min
			} else if (this.source[this.pos] === ",") {
				this.pos++
				if (this.source[this.pos] === "}") {
					this.pos++
					max = Number.POSITIVE_INFINITY
				} else {
					const maxStr = this.readDigits()
					if (maxStr.length === 0 || this.source[this.pos] !== "}") {
						this.pos = saved
						return undefined
					}
					this.pos++
					max = Number(maxStr)
				}
			} else {
				this.pos = saved
				return undefined
			}
			if (max < min) return this.fail()
		} else return undefined
		// lazy modifier does not change the language accepted by .test()
		if (this.source[this.pos] === "?") this.pos++
		return { min, max }
	}

	private readDigits(): string {
		const start = this.pos
		while (
			this.pos < this.source.length &&
			isDecimalDigit(this.source.charCodeAt(this.pos))
		)
			this.pos++
		return this.source.slice(start, this.pos)
	}
}

export const parseRegex = (
	source: string,
	flags?: string
): ParsedRegex | null => {
	const parsedFlags = parseFlags(flags)
	if (!parsedFlags) return null
	const ast = new RegexParser(source, parsedFlags).parse()
	if (!ast) return null
	return { ast, flags: parsedFlags }
}
