// ── Inline markdown parser ──────────────────────────────────
//
// Turns the text of one paragraph, heading or table cell into inline nodes:
// emphasis, strong, strikethrough (`~~` only: a single `~` is "about" in
// chat replies), code spans, links and images, autolinks, TeX math, entities
// and line breaks (every newline in a paragraph is a break).
//
// Emphasis follows CommonMark's delimiter-run rules. Scanning is linear:
// failed searches are remembered (code span lengths, opener floors) so
// adversarial input does not go quadratic.
//
// `tail` mode is for the text still being streamed: openers that have no
// closer yet are closed at the end, a half-typed link shows its text, and
// markers with nothing after them are hidden, so the text renders as it will
// look once complete instead of flashing raw markers.

import { decodeEntities } from "./entities";
import type { Inline } from "./model";

export interface InlineResult {
	nodes: Inline[];
	/**
	 * Something left open (an opener, a bracket, a code span, a link cut at
	 * the end) that text after this one could still close. The paragraph parser
	 * only freezes text that is not unresolved.
	 */
	unresolved: boolean;
}

/** Deeper spans render flat, to keep views and serializers off deep recursion. */
const MAX_DEPTH = 32;
const MAX_PAREN_DEPTH = 32;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const UNICODE_PUNCT = /[\p{P}\p{S}]/u;
const WHITESPACE = /\s/;
const ENTITY = /&(?:#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/y;
const URI_AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/y;
const EMAIL_AUTOLINK =
	/<([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/y;
const URL_START = /(?:https?:\/\/[A-Za-z0-9]|www\.[A-Za-z0-9])/iy;
const EMAIL_LITERAL = /[A-Za-z0-9._+-]+@[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+/y;
const WORD_CHAR = /[A-Za-z0-9._+-]/;
const ANGLE_DEST_END = /[<>\n]/g;

/** Characters that may start something other than plain text. */
const SPECIAL = /[\\`*_~[\]!<&$\n]/g;

type Kind = "text" | "node" | "delim" | "bracket";

class Piece {
	prev: Piece | null = null;
	next: Piece | null = null;
	// Delimiter runs.
	char = "";
	count = 0;
	origCount = 0;
	canOpen = false;
	canClose = false;
	prevDelim: Piece | null = null;
	nextDelim: Piece | null = null;
	inDelims = false;
	// Brackets.
	image = false;
	active = true;
	prevBracket: Piece | null = null;
	delimBefore: Piece | null = null;
	at = 0;

	constructor(
		public kind: Kind,
		public text: string,
		public node: Inline | null = null,
	) {}
}

type LinkTail = { end: number; href: string; title: string | null } | "incomplete" | null;

function unescapeText(text: string): string {
	return text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

function codePointBefore(src: string, index: number): string {
	if (index <= 0) return "\n";
	const low = src.charCodeAt(index - 1);
	if (low >= 0xdc00 && low <= 0xdfff && index >= 2) return src.slice(index - 2, index);
	return src[index - 1];
}

function codePointAt(src: string, index: number): string {
	if (index >= src.length) return "\n";
	const code = src.codePointAt(index) ?? 0;
	return String.fromCodePoint(code);
}

function isSpace(ch: string): boolean {
	return WHITESPACE.test(ch);
}

function isPunct(ch: string): boolean {
	return UNICODE_PUNCT.test(ch);
}

function plainText(nodes: Inline[]): string {
	let out = "";
	for (const node of nodes) {
		if (node.type === "text" || node.type === "code") out += node.text;
		else if (node.type === "image") out += node.alt;
		else if (node.type === "math") out += node.tex;
		else if (node.type === "br") out += " ";
		else out += plainText(node.children);
	}
	return out;
}

class InlineParser {
	private readonly src: string;
	private readonly tail: boolean;
	private pos = 0;
	private buffer = "";
	private readonly head = new Piece("text", "");
	private last: Piece = this.head;
	private firstDelim: Piece | null = null;
	private lastDelim: Piece | null = null;
	private lastBracket: Piece | null = null;
	private readonly noCodeCloser = new Set<number>();
	private readonly noTitleCloser = new Set<string>();
	unresolved = false;

	constructor(src: string, tail: boolean) {
		this.src = src;
		this.tail = tail;
	}

	run(): InlineResult {
		const { src } = this;
		while (this.pos < src.length) {
			SPECIAL.lastIndex = this.pos;
			const found = SPECIAL.exec(src);
			const stop = found ? found.index : src.length;
			if (stop > this.pos) this.scanText(stop);
			else this.scanSpecial(src[this.pos]);
		}
		this.flush();
		this.finishBrackets();
		this.processEmphasis(null);
		if (this.tail) this.closeOpenDelims();
		this.dropDelims(null, true);
		return { nodes: this.collect(this.head.next, null), unresolved: this.unresolved };
	}

	// ── Text, autolinks ─────────────────────────────────────

	/** Plain text up to `stop`, watching word starts for literal URLs and emails. */
	private scanText(stop: number): void {
		const { src } = this;
		let index = this.pos;
		while (index < stop) {
			const before = index === 0 ? " " : src[index - 1];
			if (!WORD_CHAR.test(before)) {
				const link = this.literalLink(index);
				if (link) {
					this.buffer += src.slice(this.pos, index);
					this.pushNode(link.node);
					this.pos = link.end;
					return;
				}
			}
			index++;
		}
		this.buffer += src.slice(this.pos, stop);
		this.pos = stop;
	}

	private literalLink(index: number): { node: Inline; end: number } | null {
		const { src } = this;
		const before = index === 0 ? " " : src[index - 1];
		const ch = src[index];
		if ((ch === "h" || ch === "H" || ch === "w" || ch === "W") && /[\s*_~(]/.test(before)) {
			URL_START.lastIndex = index;
			if (URL_START.test(src)) return this.literalUrl(index);
		}
		if (!/[A-Za-z0-9]/.test(ch)) return null;
		EMAIL_LITERAL.lastIndex = index;
		const match = EMAIL_LITERAL.exec(src);
		if (!match) return null;
		let email = match[0];
		while (email.endsWith(".")) email = email.slice(0, -1);
		if (/[-_]$/.test(email) || !email.includes(".", email.indexOf("@"))) return null;
		return { node: this.link(`mailto:${email}`, email), end: index + email.length };
	}

	private literalUrl(index: number): { node: Inline; end: number } {
		const { src } = this;
		let end = index;
		while (end < src.length && !isSpace(src[end]) && src[end] !== "<") end++;
		let url = src.slice(index, end);
		let parens = 0;
		for (const ch of url) parens += ch === "(" ? 1 : ch === ")" ? -1 : 0;
		for (;;) {
			const lastChar = url[url.length - 1];
			if (/[?!.,:*_~'"]/.test(lastChar) || (lastChar === ")" && parens < 0)) {
				if (lastChar === ")") parens++;
				url = url.slice(0, -1);
				continue;
			}
			const amp = lastChar === ";" ? url.lastIndexOf("&") : -1;
			if (amp >= 0 && /^&[A-Za-z0-9]+;$/.test(url.slice(amp))) {
				url = url.slice(0, amp);
				continue;
			}
			break;
		}
		const href = /^www\./i.test(url) ? `http://${url}` : url;
		return { node: this.link(href, url), end: index + url.length };
	}

	private link(href: string, text: string): Inline {
		return { type: "link", href, title: null, children: [{ type: "text", text }] };
	}

	// ── Special characters ──────────────────────────────────

	private scanSpecial(ch: string): void {
		switch (ch) {
			case "\\":
				this.backslash();
				return;
			case "`":
				this.codeSpan();
				return;
			case "*":
			case "_":
			case "~":
				this.delimRun(ch);
				return;
			case "[":
				this.openBracket(false, 1);
				return;
			case "!":
				if (this.src[this.pos + 1] === "[") {
					this.openBracket(true, 2);
					return;
				}
				this.literal(1);
				return;
			case "]":
				this.closeBracket();
				return;
			case "<":
				this.angleAutolink();
				return;
			case "&":
				this.entity();
				return;
			case "$":
				this.dollarMath();
				return;
			case "\n":
				this.lineBreak(1);
				return;
			default:
				this.literal(1);
				return;
		}
	}

	private literal(length: number): void {
		this.buffer += this.src.slice(this.pos, this.pos + length);
		this.pos += length;
	}

	private backslash(): void {
		const { src, pos } = this;
		const next = src[pos + 1];
		if (next === "(") {
			const close = src.indexOf("\\)", pos + 2);
			const newline = src.indexOf("\n", pos + 2);
			if (close > pos + 2 && (newline < 0 || close < newline)) {
				const tex = src.slice(pos + 2, close).trim();
				if (tex) {
					this.pushNode({ type: "math", tex, display: false });
					this.pos = close + 2;
					return;
				}
			}
		}
		if (next === "\n") {
			this.lineBreak(2);
			return;
		}
		if (next !== undefined && ASCII_PUNCT.test(next)) {
			this.buffer += next;
			this.pos += 2;
			return;
		}
		if (next === undefined) this.unresolved = true;
		this.literal(1);
	}

	private lineBreak(length: number): void {
		this.buffer = this.buffer.replace(/[ \t]+$/, "");
		this.pushNode({ type: "br" });
		this.pos += length;
		while (this.src[this.pos] === " " || this.src[this.pos] === "\t") this.pos++;
	}

	private codeSpan(): void {
		const { src, pos } = this;
		let run = 1;
		while (src[pos + run] === "`") run++;
		const contentStart = pos + run;
		if (this.tail && contentStart >= src.length) {
			this.pos = contentStart;
			return;
		}
		if (!this.noCodeCloser.has(run)) {
			let search = contentStart;
			for (;;) {
				const tick = src.indexOf("`", search);
				if (tick < 0) break;
				let length = 1;
				while (src[tick + length] === "`") length++;
				if (length === run) {
					this.pushNode({ type: "code", text: this.codeText(src.slice(contentStart, tick)) });
					this.pos = tick + run;
					return;
				}
				search = tick + length;
			}
			this.noCodeCloser.add(run);
		}
		this.unresolved = true;
		if (this.tail) {
			const text = this.codeText(src.slice(contentStart));
			if (text.trim()) this.pushNode({ type: "code", text });
			this.pos = src.length;
			return;
		}
		this.literal(run);
	}

	private codeText(raw: string): string {
		const text = raw.replace(/\n/g, " ");
		if (text.length > 2 && text.startsWith(" ") && text.endsWith(" ") && text.trim()) return text.slice(1, -1);
		return text;
	}

	private delimRun(ch: string): void {
		const { src, pos } = this;
		let run = 1;
		while (src[pos + run] === ch) run++;
		if (this.tail && pos + run >= src.length) {
			this.pos += run;
			return;
		}
		if (ch === "~" && run !== 2) {
			this.literal(run);
			return;
		}
		const before = codePointBefore(src, pos);
		const after = codePointAt(src, pos + run);
		const leftFlanking = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
		const rightFlanking = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
		let canOpen = leftFlanking;
		let canClose = rightFlanking;
		if (ch === "_") {
			canOpen = leftFlanking && (!rightFlanking || isPunct(before));
			canClose = rightFlanking && (!leftFlanking || isPunct(after));
		}
		const piece = this.push(new Piece("delim", src.slice(pos, pos + run)));
		Object.assign(piece, { char: ch, count: run, origCount: run, canOpen, canClose });
		this.linkDelim(piece);
		this.pos += run;
	}

	private angleAutolink(): void {
		const { src, pos } = this;
		URI_AUTOLINK.lastIndex = pos;
		const uri = URI_AUTOLINK.exec(src);
		if (uri) {
			this.pushNode(this.link(uri[1], uri[1]));
			this.pos = pos + uri[0].length;
			return;
		}
		EMAIL_AUTOLINK.lastIndex = pos;
		const email = EMAIL_AUTOLINK.exec(src);
		if (email) {
			this.pushNode(this.link(`mailto:${email[1]}`, email[1]));
			this.pos = pos + email[0].length;
			return;
		}
		this.literal(1);
	}

	private entity(): void {
		ENTITY.lastIndex = this.pos;
		const match = ENTITY.exec(this.src);
		if (!match) {
			this.literal(1);
			return;
		}
		this.buffer += decodeEntities(match[0]);
		this.pos += match[0].length;
	}

	private dollarMath(): void {
		const { src, pos } = this;
		const newline = src.indexOf("\n", pos);
		const lineEnd = newline < 0 ? src.length : newline;
		if (src[pos + 1] === "$") {
			const close = src.indexOf("$$", pos + 2);
			const tex = close > 0 && close < lineEnd ? src.slice(pos + 2, close).trim() : "";
			if (!tex) {
				this.literal(2);
				return;
			}
			this.pushNode({ type: "math", tex, display: true });
			this.pos = close + 2;
			return;
		}
		const first = src[pos + 1];
		if (first === undefined || isSpace(first)) {
			this.literal(1);
			return;
		}
		const close = src.indexOf("$", pos + 1);
		const valid = close > pos + 1 && close < lineEnd && !isSpace(src[close - 1]) && !/[0-9]/.test(src[close + 1] ?? "");
		if (!valid) {
			this.literal(1);
			return;
		}
		this.pushNode({ type: "math", tex: src.slice(pos + 1, close).trim(), display: false });
		this.pos = close + 1;
	}

	// ── Links and images ────────────────────────────────────

	private openBracket(image: boolean, length: number): void {
		const piece = this.push(new Piece("bracket", image ? "![" : "["));
		piece.image = image;
		piece.at = this.pos;
		piece.delimBefore = this.lastDelim;
		piece.prevBracket = this.lastBracket;
		this.lastBracket = piece;
		this.pos += length;
	}

	private closeBracket(): void {
		const opener = this.lastBracket;
		if (!opener) {
			this.literal(1);
			return;
		}
		if (!opener.active) {
			this.lastBracket = opener.prevBracket;
			opener.kind = "text";
			this.literal(1);
			return;
		}
		const tail = this.linkTail(this.pos + 1);
		if (tail === null || (tail === "incomplete" && !this.tail)) {
			if (tail === "incomplete") this.unresolved = true;
			this.lastBracket = opener.prevBracket;
			opener.kind = "text";
			this.literal(1);
			return;
		}
		this.flush();
		this.processEmphasis(opener.delimBefore);
		this.dropDelims(opener.delimBefore, false);
		const children = this.collect(opener.next, null);
		this.last = opener;
		opener.next = null;
		this.lastBracket = opener.prevBracket;
		if (tail === "incomplete") {
			// A link still being typed shows its text until its URL is complete.
			opener.kind = "text";
			opener.text = "";
			for (const child of children) this.pushNode(child);
			this.pos = this.src.length;
			return;
		}
		opener.kind = "node";
		opener.text = "";
		opener.node = opener.image
			? { type: "image", src: tail.href, alt: plainText(children), title: tail.title }
			: { type: "link", href: tail.href, title: tail.title, children };
		DEPTH.set(opener.node, 1 + maxDepth(children));
		if (!opener.image) {
			for (let earlier = opener.prevBracket; earlier; earlier = earlier.prevBracket) {
				if (!earlier.image) earlier.active = false;
			}
		}
		this.pos = tail.end;
	}

	/** `(destination "title")` right after `]`; `incomplete` when the text ends inside it. */
	private linkTail(start: number): LinkTail {
		const { src } = this;
		if (start >= src.length) return "incomplete";
		if (src[start] !== "(") return null;
		const destination = this.linkDestination(this.skipLinkSpace(start + 1));
		if (destination === null || destination === "incomplete") return destination;
		let index = this.skipLinkSpace(destination.end);
		if (index >= src.length) return "incomplete";
		let title: string | null = null;
		if (index > destination.end && /["'(]/.test(src[index])) {
			const parsed = this.linkTitle(index);
			if (parsed === "incomplete") return parsed;
			title = parsed.title;
			index = this.skipLinkSpace(parsed.end);
			if (index >= src.length) return "incomplete";
		}
		if (src[index] !== ")") return null;
		return { end: index + 1, href: decodeEntities(unescapeText(destination.href)), title };
	}

	/** `<…>` or a run without spaces and with balanced parentheses. */
	private linkDestination(start: number): { href: string; end: number } | "incomplete" | null {
		const { src } = this;
		if (start >= src.length) return "incomplete";
		if (src[start] === "<") {
			ANGLE_DEST_END.lastIndex = start + 1;
			const close = ANGLE_DEST_END.exec(src);
			if (!close) return "incomplete";
			if (close[0] !== ">") return null;
			return { href: src.slice(start + 1, close.index), end: close.index + 1 };
		}
		let index = start;
		let depth = 0;
		for (; index < src.length; index++) {
			const ch = src[index];
			if (ch === "\\" && ASCII_PUNCT.test(src[index + 1] ?? "")) index++;
			else if (isSpace(ch) || ch.charCodeAt(0) < 0x20) break;
			else if (ch === "(" && ++depth > MAX_PAREN_DEPTH) return null;
			else if (ch === ")" && depth-- === 0) break;
		}
		if (index >= src.length) return "incomplete";
		if (depth > 0) return null;
		return { href: src.slice(start, index), end: index };
	}

	/** A quoted or parenthesized title starting at `start`. */
	private linkTitle(start: number): { title: string; end: number } | "incomplete" {
		const { src } = this;
		const closer = src[start] === "(" ? ")" : src[start];
		if (this.noTitleCloser.has(closer)) return "incomplete";
		let end = start + 1;
		while (end < src.length && src[end] !== closer) end += src[end] === "\\" ? 2 : 1;
		if (end >= src.length) {
			this.noTitleCloser.add(closer);
			return "incomplete";
		}
		return { title: decodeEntities(unescapeText(src.slice(start + 1, end))), end: end + 1 };
	}

	private skipLinkSpace(start: number): number {
		let index = start;
		let newlines = 0;
		while (index < this.src.length) {
			const ch = this.src[index];
			if (ch === "\n") {
				if (++newlines > 1) break;
			} else if (ch !== " " && ch !== "\t") break;
			index++;
		}
		return index;
	}

	private finishBrackets(): void {
		let dropped = false;
		for (let opener = this.lastBracket; opener; opener = opener.prevBracket) {
			this.unresolved = true;
			opener.kind = "text";
			// The last `[` of a line still being typed is likely a link to come.
			if (this.tail && !dropped && !this.src.includes("\n", opener.at)) opener.text = "";
			dropped = true;
		}
		this.lastBracket = null;
	}

	// ── Emphasis ────────────────────────────────────────────

	private linkDelim(piece: Piece): void {
		piece.inDelims = true;
		piece.prevDelim = this.lastDelim;
		if (this.lastDelim) this.lastDelim.nextDelim = piece;
		else this.firstDelim = piece;
		this.lastDelim = piece;
	}

	private unlinkDelim(piece: Piece): void {
		if (!piece.inDelims) return;
		piece.inDelims = false;
		if (piece.prevDelim) piece.prevDelim.nextDelim = piece.nextDelim;
		else this.firstDelim = piece.nextDelim;
		if (piece.nextDelim) piece.nextDelim.prevDelim = piece.prevDelim;
		else this.lastDelim = piece.prevDelim;
		piece.prevDelim = null;
		piece.nextDelim = null;
	}

	private processEmphasis(bottom: Piece | null): void {
		const floors = new Map<string, Piece | null>();
		let closer = bottom ? bottom.nextDelim : this.firstDelim;
		while (closer) {
			if (!closer.canClose) {
				closer = closer.nextDelim;
				continue;
			}
			const key = `${closer.char}${closer.canOpen ? 1 : 0}${closer.origCount % 3}`;
			const floor = floors.has(key) ? (floors.get(key) ?? null) : bottom;
			let opener = closer.prevDelim;
			while (opener && opener !== floor && opener !== bottom) {
				if (opener.char === closer.char && opener.canOpen && !oddMatch(opener, closer)) break;
				opener = opener.prevDelim;
			}
			if (!opener || opener === floor || opener === bottom) {
				floors.set(key, closer.prevDelim);
				const next = closer.nextDelim;
				if (!closer.canOpen) this.unlinkDelim(closer);
				closer = next;
				continue;
			}
			const use = closer.char === "~" || (opener.count >= 2 && closer.count >= 2) ? 2 : 1;
			for (let inner = closer.prevDelim; inner && inner !== opener; ) {
				const previous = inner.prevDelim;
				this.unlinkDelim(inner);
				inner = previous;
			}
			opener.count -= use;
			closer.count -= use;
			const kind = closer.char === "~" ? "del" : use === 2 ? "strong" : "em";
			this.wrap(opener, closer, kind);
			if (opener.count === 0) this.removeDelimPiece(opener);
			if (closer.count === 0) {
				const next = closer.nextDelim;
				this.removeDelimPiece(closer);
				closer = next;
			}
		}
	}

	/** Tail mode: close what is still open at the end, innermost first. */
	private closeOpenDelims(): void {
		for (let delim = this.lastDelim; delim; ) {
			const previous = delim.prevDelim;
			if (delim.canOpen && delim.count > 0) {
				if (delim.next) {
					if (delim.char === "~") this.wrap(delim, null, "del");
					else {
						if (delim.count >= 2) this.wrap(delim, null, "strong");
						if (delim.count % 2 === 1) this.wrap(delim, null, "em");
					}
				}
				delim.count = 0;
				this.removeDelimPiece(delim);
			}
			delim = previous;
		}
	}

	/** Literal text for delimiters at or above `bottom` that matched nothing. */
	private dropDelims(bottom: Piece | null, final: boolean): void {
		for (let delim = this.lastDelim; delim && delim !== bottom; ) {
			const previous = delim.prevDelim;
			if (final && delim.canOpen && delim.count > 0) this.unresolved = true;
			this.unlinkDelim(delim);
			delim = previous;
		}
	}

	private removeDelimPiece(piece: Piece): void {
		this.unlinkDelim(piece);
		this.unlinkPiece(piece);
	}

	/** Replace the pieces between `opener` and `closer` (or the end) with one span. */
	private wrap(opener: Piece, closer: Piece | null, kind: "strong" | "em" | "del"): void {
		const children = this.collect(opener.next, closer);
		const depth = 1 + maxDepth(children);
		const node = new Piece("node", "");
		if (depth > MAX_DEPTH) {
			node.kind = "text";
			node.text = plainText(children);
		} else {
			node.node = { type: kind, children };
			DEPTH.set(node.node, depth);
		}
		node.prev = opener;
		node.next = closer;
		opener.next = node;
		if (closer) closer.prev = node;
		else this.last = node;
	}

	// ── Piece list ──────────────────────────────────────────

	private flush(): void {
		if (!this.buffer) return;
		this.push(new Piece("text", this.buffer));
		this.buffer = "";
	}

	private push(piece: Piece): Piece {
		if (piece.kind !== "text") this.flush();
		piece.prev = this.last;
		this.last.next = piece;
		this.last = piece;
		return piece;
	}

	private pushNode(node: Inline): void {
		this.push(new Piece("node", "", node));
	}

	private unlinkPiece(piece: Piece): void {
		if (piece.prev) piece.prev.next = piece.next;
		if (piece.next) piece.next.prev = piece.prev;
		else if (piece.prev) this.last = piece.prev;
	}

	/** Pieces from `from` up to `until` (excluded) as nodes, adjacent text merged. */
	private collect(from: Piece | null, until: Piece | null): Inline[] {
		const out: Inline[] = [];
		let text = "";
		for (let piece = from; piece && piece !== until; piece = piece.next) {
			if (piece.kind === "node" && piece.node) {
				if (text) out.push({ type: "text", text });
				text = "";
				out.push(piece.node);
			} else if (piece.kind === "delim") {
				text += piece.char.repeat(piece.count);
			} else {
				text += piece.text;
			}
		}
		if (text) out.push({ type: "text", text });
		return out;
	}
}

function oddMatch(opener: Piece, closer: Piece): boolean {
	if (!(opener.canClose || closer.canOpen)) return false;
	if ((opener.origCount + closer.origCount) % 3 !== 0) return false;
	return !(opener.origCount % 3 === 0 && closer.origCount % 3 === 0);
}

/** Nesting depth of the spans and links built here, so it is never recomputed. */
const DEPTH = new WeakMap<Inline, number>();

function maxDepth(nodes: Inline[]): number {
	let depth = 0;
	for (const node of nodes) depth = Math.max(depth, DEPTH.get(node) ?? 0);
	return depth;
}

/** Characters parsed so far; the tests check streaming stays linear with it. */
export const inlineStats = { chars: 0 };

/** Parse the inline content of one block. */
export function parseInline(src: string, tail = false): InlineResult {
	inlineStats.chars += src.length;
	return new InlineParser(src, tail).run();
}
