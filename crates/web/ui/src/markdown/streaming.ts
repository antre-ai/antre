// ── Incremental markdown for streamed replies ───────────────
//
// A streamed reply only grows at the end. Once the lexer starts a new block,
// every block before it is complete: it is kept, with its token object and
// key, and never lexed again. Only the text after the last complete block is
// lexed on each update, so the cost of a delta does not grow with the reply
// and the components of finished blocks are never re-rendered.
//
// The last block is still being written. Its unclosed inline markers
// (`**bold`, `` `code ``, a half-typed link) are closed for display, so the
// text does not flash between raw markers and formatting as it streams.

import type { Token } from "marked";
import { lexMarkdown } from "./lexer";

export interface MarkdownBlock {
	/** Stable across updates: a block keeps its key when it closes. */
	key: number;
	token: Token;
	/** Still being written (streaming and last). */
	open: boolean;
}

/** Fold blank-line tokens into the block before them; they render nothing. */
function withoutSpaces(tokens: Token[]): Token[] {
	const out: Token[] = [];
	for (const token of tokens) {
		const previous = out[out.length - 1];
		if (token.type === "space" && previous) {
			out[out.length - 1] = { ...previous, raw: previous.raw + token.raw } as Token;
			continue;
		}
		out.push(token);
	}
	return out;
}

interface OpenMarker {
	marker: string;
	index: number;
}

function toggle(stack: OpenMarker[], marker: string, index: number): void {
	const at = stack.map((entry) => entry.marker).lastIndexOf(marker);
	if (at >= 0) stack.splice(at, 1);
	else stack.push({ marker, index });
}

function atLineStart(text: string, index: number): boolean {
	for (let i = index - 1; i >= 0; i--) {
		if (text[i] === "\n") return true;
		if (text[i] !== " " && text[i] !== "\t") return false;
	}
	return true;
}

/**
 * Close what the last, unfinished block left open so it renders as it will
 * look once complete. Fenced code is left alone: an unclosed fence already
 * runs to the end of the text.
 */
export function repairPartialMarkdown(raw: string): string {
	if (/^\s{0,3}(```|~~~)/.test(raw)) return raw;
	// A half-typed link or image shows its text until its URL is complete.
	let text = raw.replace(/!?\[([^\]\n]*)\]\([^)\s]*$/, "$1").replace(/!?\[([^\]\n]*)$/, "$1");
	const stack: OpenMarker[] = [];
	let i = 0;
	while (i < text.length) {
		const ch = text[i];
		if (ch === "\\") {
			i += 2;
			continue;
		}
		if (ch === "`") {
			let run = 1;
			while (text[i + run] === "`") run++;
			const fence = "`".repeat(run);
			const close = text.indexOf(fence, i + run);
			if (close < 0) {
				stack.push({ marker: fence, index: i });
				break;
			}
			i = close + run;
			continue;
		}
		if (text.startsWith("**", i)) {
			toggle(stack, "**", i);
			i += 2;
			continue;
		}
		if (text.startsWith("~~", i)) {
			toggle(stack, "~~", i);
			i += 2;
			continue;
		}
		if (ch === "*") {
			const bullet = atLineStart(text, i) && text[i + 1] === " ";
			const spaced = text[i + 1] === " " && (i === 0 || /\s/.test(text[i - 1]));
			if (!(bullet || spaced)) toggle(stack, "*", i);
		}
		i++;
	}
	if (stack.length === 0) return text;
	const trimmed = text.replace(/[ \t]+$/, "");
	text = trimmed;
	const closers: string[] = [];
	for (let k = stack.length - 1; k >= 0; k--) {
		const { marker, index } = stack[k];
		// A marker with nothing after it yet would render literally: drop it.
		if (index + marker.length >= text.length && closers.length === 0) {
			text = text.slice(0, index).replace(/[ \t]+$/, "");
			continue;
		}
		closers.push(marker);
	}
	return text + closers.join("");
}

export class BlockStream {
	private stable: MarkdownBlock[] = [];
	private stableText = "";
	private nextKey = 0;

	private reset(): void {
		this.stable = [];
		this.stableText = "";
	}

	update(text: string, streaming: boolean): MarkdownBlock[] {
		if (!text.startsWith(this.stableText)) this.reset();
		const tokens = withoutSpaces(lexMarkdown(text.slice(this.stableText.length)));
		const closedCount = streaming ? Math.max(tokens.length - 1, 0) : tokens.length;
		for (const token of tokens.slice(0, closedCount)) {
			this.stable.push({ key: this.nextKey++, token, open: false });
			this.stableText += token.raw;
		}
		const last = tokens[closedCount];
		if (!last) return [...this.stable];
		const repaired = repairPartialMarkdown(last.raw);
		const token = repaired === last.raw ? last : (withoutSpaces(lexMarkdown(repaired))[0] ?? last);
		return [...this.stable, { key: this.nextKey, token, open: true }];
	}
}
