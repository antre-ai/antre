// ── Incremental markdown for streamed replies ───────────────
//
// A streamed reply only grows at the end. Each complete line is fed to the
// block parser once; a top-level block that closes is final, keeps its key
// and its output object, and is never parsed or re-rendered again.
//
// The line still being typed is previewed on a fork of the parser, dropped
// after use, so a delta costs the new text plus the open block's path. The
// open leaf is parsed in tail mode: unclosed `**`, backticks or a half-typed
// link render as they will look once complete. A partial line made only of
// markers (`-`, `#`, `|--`, a fence) waits for more text, so it does not
// flash as a paragraph before becoming a list, heading, table or fence.

import type { Block } from "./model";
import { BlockParser } from "./parser";

export interface MarkdownBlock {
	/** Stable across updates: a block keeps its key when it closes. */
	key: number;
	token: Block;
	/** Still being written (streaming and last). */
	open: boolean;
}

const MARKERS_ONLY = /^[ \t]*(?:[-#>|:*+_=`~$\\[\] \t]*|\d{1,9}[.)]?[ \t]*)$/;
const FENCE_START = /^[ \t]*(?:`+|~+|\$\$?|\\\]?)$/;

function withoutCr(line: string): string {
	return line.endsWith("\r") ? line.slice(0, -1) : line;
}

/** Feed the complete lines of `text` between `from` and `end` to `parser`. */
function feedLines(parser: BlockParser, text: string, from: number, end: number): void {
	let start = from;
	while (start < end) {
		const newline = text.indexOf("\n", start);
		parser.addLine(withoutCr(text.slice(start, newline)));
		start = newline + 1;
	}
}

/** One-shot parse of a complete text. */
export function parseMarkdown(text: string): Block[] {
	const parser = new BlockParser();
	const end = text.lastIndexOf("\n") + 1;
	feedLines(parser, text, 0, end);
	if (end < text.length) parser.addLine(withoutCr(text.slice(end)));
	parser.finish();
	return parser.take();
}

export class BlockStream {
	private parser = new BlockParser();
	/** The complete lines already fed. */
	private consumed = "";
	private stable: MarkdownBlock[] = [];
	private nextKey = 0;

	private reset(): void {
		this.parser = new BlockParser();
		this.consumed = "";
		this.stable = [];
	}

	update(text: string, streaming: boolean): MarkdownBlock[] {
		if (!text.startsWith(this.consumed)) this.reset();
		const end = text.lastIndexOf("\n") + 1;
		if (end > this.consumed.length) {
			feedLines(this.parser, text, this.consumed.length, end);
			this.consumed = text.slice(0, end);
			for (const token of this.parser.take()) this.stable.push({ key: this.nextKey++, token, open: false });
		}
		const preview = this.preview(text.slice(end), streaming);
		if (!preview.length) return this.stable.slice();
		return [...this.stable, ...preview.map((token, index) => ({ key: this.nextKey + index, token, open: streaming }))];
	}

	private preview(partial: string, streaming: boolean): Block[] {
		if (!streaming) {
			const fork = this.parser.fork();
			if (partial) fork.addLine(withoutCr(partial));
			fork.finish();
			return fork.take();
		}
		if (!partial || this.waits(partial)) return this.parser.openBlocks(true);
		const fork = this.parser.fork();
		fork.addLine(withoutCr(partial));
		return [...fork.take(), ...fork.openBlocks(true)];
	}

	private waits(partial: string): boolean {
		return this.parser.inVerbatim() ? FENCE_START.test(partial) : MARKERS_ONLY.test(partial);
	}
}
