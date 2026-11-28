// ── Markdown lexer for the chat ─────────────────────────────
//
// Marked's lexer turns text into tokens; components render the tokens, so
// no HTML string is ever built. Extensions add TeX math and the ASCII
// tables (`+---+` borders) that terminal tools print.

import { Marked, type Token, type TokenizerExtension, type Tokens } from "marked";
import { mathBlockExtension, mathInlineExtension } from "../markdown-math";

export interface AsciiTableToken extends Tokens.Generic {
	type: "asciiTable";
	raw: string;
	header: string[];
	rows: string[][];
}

export interface MathToken extends Tokens.Generic {
	type: "mathBlock" | "mathInline";
	raw: string;
	tex: string;
	display?: boolean;
}

function stripAnsi(text: string): string {
	let out = "";
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 27 && text[i + 1] === "[") {
			i += 2;
			while (i < text.length && !(text[i] >= "@" && text[i] <= "~")) i++;
			continue;
		}
		out += text[i];
	}
	return out;
}

const BORDER_ROW = /^\+(?:[-=]+\+)+$/;
const PIPE_ROW = /^\|.*\|$/;

function cells(line: string): string[] {
	return stripAnsi(line)
		.trim()
		.replace(/^\|/, "")
		.replace(/\|$/, "")
		.split("|")
		.map((cell) => cell.trim());
}

/** A table drawn with `+---+` borders and `|` rows, as CLI tools print them. */
export function parseAsciiTable(src: string): AsciiTableToken | null {
	const lines = src.split("\n");
	if (!BORDER_ROW.test(stripAnsi(lines[0] ?? "").trim())) return null;
	const rows: string[][] = [];
	let used = 0;
	for (const line of lines) {
		const plain = stripAnsi(line).trim();
		if (BORDER_ROW.test(plain)) {
			used++;
			continue;
		}
		if (!PIPE_ROW.test(plain)) break;
		rows.push(cells(line));
		used++;
	}
	if (rows.length === 0) return null;
	const raw = lines.slice(0, used).join("\n") + (used < lines.length ? "\n" : "");
	const width = rows[0].length;
	const fit = (row: string[]) => Array.from({ length: width }, (_, index) => row[index] ?? "");
	return { type: "asciiTable", raw, header: fit(rows[0]), rows: rows.slice(1).map(fit) };
}

const asciiTableExtension: TokenizerExtension = {
	name: "asciiTable",
	level: "block",
	start(src: string) {
		const match = /(^|\n)\+[-=]+\+/.exec(src);
		return match ? match.index + match[1].length : undefined;
	},
	tokenizer(src: string) {
		return parseAsciiTable(src) ?? undefined;
	},
};

const marked = new Marked({ gfm: true, breaks: true, async: false });
marked.use({ extensions: [mathBlockExtension, mathInlineExtension, asciiTableExtension] });

export function lexMarkdown(src: string): Token[] {
	return marked.lexer(src);
}
