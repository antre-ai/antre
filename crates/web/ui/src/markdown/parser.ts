// ── Line-driven block parser ────────────────────────────────
//
// Lines go in one at a time and are read once: each line first continues the
// open containers (block quotes, list items), then may start new blocks, and
// otherwise extends the open paragraph. This is CommonMark's two-phase block
// algorithm, plus GFM tables, `$$` math blocks and `+---+` ASCII tables.
//
// A top-level block is final once it closes: its output goes to `take()` and
// the parser forgets it. `fork()` copies only the open path, so a preview of
// an unfinished line costs the size of that path, not of the reply.

import { decodeEntities } from "./entities";
import { LineCursor } from "./line";
import type { Align, Block } from "./model";
import {
	AsciiTableNode,
	type BlockNode,
	CodeNode,
	ContainerNode,
	DocumentNode,
	HeadingNode,
	ItemNode,
	ListNode,
	MathNode,
	ParagraphNode,
	paragraphOf,
	QuoteNode,
	RuleNode,
	TableNode,
} from "./nodes";

/** Deeper quotes and lists read as text, to keep rendering off deep recursion. */
const MAX_NESTING = 24;
const ATX = /^(#{1,6})(?:[ \t]+(.*))?$/;
const FENCE = /^(`{3,}|~{3,})(.*)$/;
const SETEXT = /^(?:=+|-+)[ \t]*$/;
const RULE = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const BULLET = /^[-+*](?=[ \t]|$)/;
const ORDERED = /^(\d{1,9})([.)])(?=[ \t]|$)/;
const TASK = /^\[([ xX])\](?=[ \t]|$)[ \t]*/;
const DELIMITER_CELL = /^:?-+:?$/;
const ASCII_BORDER = /^\+(?:[-=]+\+)+$/;
const ASCII_ROW = /^\|.*\|$/;

/** What `startOne` did: nothing, a container, a leaf (the line is done), or a task item. */
type Start = "none" | "container" | "leaf" | "task";

interface ListMarker {
	ordered: boolean;
	marker: string;
	start: number;
	width: number;
}

export function stripAnsi(text: string): string {
	if (!text.includes("\u001b")) return text;
	let out = "";
	for (let index = 0; index < text.length; index++) {
		if (text.charCodeAt(index) === 27 && text[index + 1] === "[") {
			index += 2;
			while (index < text.length && !(text[index] >= "@" && text[index] <= "~")) index++;
			continue;
		}
		out += text[index];
	}
	return out;
}

/** Cells of a pipe-table row; `\|` is a literal pipe. */
export function splitCells(row: string): string[] {
	let text = row.trim();
	if (text.startsWith("|")) text = text.slice(1);
	if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
	const cells: string[] = [];
	let current = "";
	for (let index = 0; index < text.length; index++) {
		const ch = text[index];
		if (ch === "\\" && text[index + 1] === "|") {
			current += "|";
			index++;
		} else if (ch === "|") {
			cells.push(current.trim());
			current = "";
		} else current += ch;
	}
	cells.push(current.trim());
	return cells;
}

function delimiterRow(text: string): Align[] | null {
	if (!text.includes("|")) return null;
	const cells = splitCells(text);
	if (!cells.every((cell) => DELIMITER_CELL.test(cell))) return null;
	return cells.map((cell) => {
		const left = cell.startsWith(":");
		const right = cell.endsWith(":");
		if (left && right) return "center";
		if (right) return "right";
		return left ? "left" : null;
	});
}

/** `null` for a border line, cells for a `| … |` row, `undefined` for anything else. */
function asciiRow(text: string): string[] | null | undefined {
	const plain = stripAnsi(text).trim();
	if (ASCII_BORDER.test(plain)) return null;
	if (!ASCII_ROW.test(plain)) return undefined;
	return plain
		.slice(1, -1)
		.split("|")
		.map((cell) => cell.trim());
}

function listMarker(text: string): ListMarker | null {
	const bullet = BULLET.exec(text);
	if (bullet) return { ordered: false, marker: bullet[0], start: 1, width: 1 };
	const ordered = ORDERED.exec(text);
	if (!ordered) return null;
	return { ordered: true, marker: ordered[2], start: Number(ordered[1]), width: ordered[0].length };
}

function headingContent(text: string): string {
	return text.replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim();
}

function fenceLang(info: string): string {
	const word = info.trim().split(/\s+/)[0] ?? "";
	return decodeEntities(word.replace(/\\([!-/:-@[-`{-~])/g, "$1"));
}

function deepestOpen(root: ContainerNode): BlockNode | null {
	let current: BlockNode | null = root.lastOpen();
	while (current instanceof ContainerNode) {
		const next = current.lastOpen();
		if (!next) return current;
		current = next;
	}
	return current;
}

export class BlockParser {
	private doc = new DocumentNode();
	private finished: Block[] = [];

	/** Feed one complete line, without its line ending. */
	addLine(source: string): void {
		const line = new LineCursor(source.includes("\0") ? source.replace(/\0/g, "�") : source);
		const path: ContainerNode[] = [this.doc];
		let allMatched = true;
		for (;;) {
			const child = path[path.length - 1].lastOpen();
			if (!(child instanceof ContainerNode)) break;
			if (!this.continues(child, line)) {
				allMatched = false;
				break;
			}
			path.push(child);
		}
		const leaf = allMatched ? path[path.length - 1].lastOpen() : null;
		if (leaf && this.continueLeaf(leaf, line)) {
			this.after(path, false);
			return;
		}
		const tip = deepestOpen(this.doc);
		const blank = this.startBlocks(path, line, allMatched, leaf, tip);
		if (blank !== null) this.after(path, blank);
	}

	/** Close everything still open. */
	finish(): void {
		this.doc.lastOpen()?.close();
		this.collect();
	}

	/** Top-level blocks finished since the last call, in order. */
	take(): Block[] {
		const out = this.finished;
		this.finished = [];
		return out;
	}

	/** The open top-level block, if any. */
	openBlocks(tail: boolean): Block[] {
		const open = this.doc.lastOpen();
		return open ? [open.output(tail)] : [];
	}

	/** A copy that can take more lines without touching this parser. */
	fork(): BlockParser {
		const twin = new BlockParser();
		twin.doc = this.doc.clone() as DocumentNode;
		return twin;
	}

	/** The open leaf keeps its lines verbatim (code, math). */
	inVerbatim(): boolean {
		const tip = deepestOpen(this.doc);
		return tip instanceof CodeNode || tip instanceof MathNode;
	}

	private continues(node: ContainerNode, line: LineCursor): boolean {
		if (node instanceof ListNode) return true;
		if (node instanceof QuoteNode) {
			if (line.indent() > 3 || line.text[line.firstNonSpace()] !== ">") return false;
			line.skipSpaces();
			line.advance(1);
			if (line.text[line.pos] === " " || line.text[line.pos] === "\t") line.consume(1);
			return true;
		}
		if (node instanceof ItemNode) {
			if (line.isBlank()) return node.children.length > 0;
			if (line.col + line.indent() < node.contentCol) return false;
			line.consume(node.contentCol - line.col);
			return true;
		}
		return false;
	}

	/** Leaves that take whole lines before any block start is considered. */
	private continueLeaf(leaf: BlockNode, line: LineCursor): boolean {
		if (leaf instanceof CodeNode) {
			const fence = leaf.fence;
			if (fence) {
				const indent = line.indent();
				const trimmed = line.trimmed();
				let run = 0;
				while (trimmed[run] === fence.char) run++;
				if (indent < 4 && run >= fence.length && !trimmed.slice(run).trim()) {
					leaf.close();
					return true;
				}
				line.consume(Math.min(indent, fence.indent));
				leaf.addLine(line.rest());
				return true;
			}
			if (line.isBlank() || line.indent() >= 4) {
				line.consume(4);
				leaf.addLine(line.rest());
				return true;
			}
			leaf.close();
			return false;
		}
		if (leaf instanceof MathNode) {
			if (line.isBlank()) {
				leaf.close();
				return false;
			}
			const rest = line.rest();
			const content = rest.trimEnd();
			if (content.endsWith(leaf.closer)) {
				leaf.addLine(content.slice(0, -leaf.closer.length), rest);
				leaf.terminated = true;
				leaf.close();
				return true;
			}
			leaf.addLine(rest, rest);
			return true;
		}
		if (leaf instanceof AsciiTableNode) {
			const row = asciiRow(line.rest());
			if (row !== undefined) {
				leaf.addLine(line.rest(), row);
				return true;
			}
			leaf.close();
			return false;
		}
		if (leaf instanceof HeadingNode || leaf instanceof RuleNode) leaf.close();
		return false;
	}

	/**
	 * Open new containers and leaves for what the line starts, then place its
	 * text. Returns whether the line was blank, or `null` when the line needs
	 * no more bookkeeping.
	 */
	private startBlocks(
		path: ContainerNode[],
		line: LineCursor,
		allMatched: boolean,
		leaf: BlockNode | null,
		tip: BlockNode | null,
	): boolean | null {
		let started = false;
		for (;;) {
			// A paragraph can be continued or interrupted only by the line's first start.
			const paragraph = !started && leaf instanceof ParagraphNode ? leaf : null;
			const step = this.startOne(path, line, paragraph, !started && tip instanceof ParagraphNode);
			if (step === "leaf") return false;
			if (step === "none") break;
			started = true;
			if (step === "task") break;
		}
		return this.placeText(path, line, started, allMatched, leaf, tip);
	}

	/** Start one block at the cursor, if the line starts one there. */
	private startOne(
		path: ContainerNode[],
		line: LineCursor,
		paragraph: ParagraphNode | null,
		continuesText: boolean,
	): Start {
		const at = line.firstNonSpace();
		if (at >= line.text.length) return "none";
		const indent = line.indent();
		const rest = line.text.slice(at);
		if (indent >= 4) {
			if (continuesText) return "none";
			line.consume(4);
			const code = new CodeNode("", null);
			code.addLine(line.rest());
			this.add(path, code);
			return "leaf";
		}
		if (rest[0] === ">" && path.length < MAX_NESTING) {
			line.skipSpaces();
			line.advance(1);
			if (line.text[line.pos] === " " || line.text[line.pos] === "\t") line.consume(1);
			this.add(path, new QuoteNode());
			return "container";
		}
		if (this.startLeaf(path, line, rest, indent)) return "leaf";
		if (paragraph && this.underParagraph(path, paragraph, rest)) return "leaf";
		if (RULE.test(rest)) {
			const rule = new RuleNode();
			this.add(path, rule);
			rule.close();
			return "leaf";
		}
		const marker = listMarker(rest);
		if (!marker || path.length >= MAX_NESTING) return "none";
		const contentBlank = !rest.slice(marker.width).trim();
		if (paragraph && (contentBlank || (marker.ordered && marker.start !== 1))) return "none";
		return this.startItem(path, line, marker, contentBlank) ? "task" : "container";
	}

	/** A setext underline or a table delimiter row turns the paragraph above into a heading or table. */
	private underParagraph(path: ContainerNode[], paragraph: ParagraphNode, rest: string): boolean {
		if (SETEXT.test(rest)) {
			this.replaceLast(path, new HeadingNode(rest[0] === "=" ? 1 : 2, paragraph));
			return true;
		}
		return this.startTable(path, paragraph, rest);
	}

	/** The line's text, after its block starts: lazy continuation, blank line, or paragraph text. */
	private placeText(
		path: ContainerNode[],
		line: LineCursor,
		started: boolean,
		allMatched: boolean,
		leaf: BlockNode | null,
		tip: BlockNode | null,
	): boolean | null {
		const paragraph = leaf instanceof ParagraphNode ? leaf : null;
		const text = line.rest();
		const blank = line.isBlank();
		if (!(started || allMatched) && tip instanceof ParagraphNode && !blank) {
			tip.addLine(text);
			return false;
		}
		if (blank) {
			if (started) return false;
			if (allMatched) leaf?.close();
			else path[path.length - 1].lastOpen()?.close();
			for (const container of path) {
				if (container instanceof ListNode || container instanceof ItemNode) container.blankPending = true;
			}
			return true;
		}
		if (!started && paragraph) {
			paragraph.addLine(text);
			return false;
		}
		if (!started && leaf instanceof TableNode && text.includes("|")) {
			leaf.addRow(splitCells(text));
			return false;
		}
		const fresh = new ParagraphNode();
		fresh.addLine(text);
		this.add(path, fresh);
		return false;
	}

	/** Headings, fences, math and ASCII tables. */
	private startLeaf(path: ContainerNode[], line: LineCursor, rest: string, indent: number): boolean {
		const ch = rest[0];
		if (ch === "#") {
			const atx = ATX.exec(rest);
			if (!atx) return false;
			const depth = atx[1].length as 1 | 2 | 3 | 4 | 5 | 6;
			this.add(path, new HeadingNode(depth, paragraphOf([headingContent(atx[2] ?? "")])));
			return true;
		}
		if (ch === "`" || ch === "~") {
			const fence = FENCE.exec(rest);
			if (!fence || (ch === "`" && fence[2].includes("`"))) return false;
			this.add(path, new CodeNode(fenceLang(fence[2]), { char: ch, length: fence[1].length, indent }));
			return true;
		}
		if (ch === "$" || ch === "\\") return this.startMath(path, rest);
		// Terminal output often colours the border, so it may start with an ANSI escape.
		if ((ch === "+" || ch === "\u001b") && ASCII_BORDER.test(stripAnsi(rest).trim())) {
			const table = new AsciiTableNode();
			table.addLine(line.rest(), null);
			this.add(path, table);
			return true;
		}
		return false;
	}

	private startMath(path: ContainerNode[], rest: string): boolean {
		const closer = rest.startsWith("$$") ? "$$" : rest.startsWith("\\[") ? "\\]" : null;
		if (!closer) return false;
		const body = rest.slice(2);
		const end = body.indexOf(closer);
		const math = new MathNode(closer);
		if (end < 0) {
			math.addLine(body, rest);
			this.add(path, math);
			return true;
		}
		if (body.slice(end + closer.length).trim() || !body.slice(0, end).trim()) return false;
		math.addLine(body.slice(0, end), rest);
		math.terminated = true;
		this.add(path, math);
		math.close();
		return true;
	}

	/** A delimiter row under a paragraph line with as many cells starts a table. */
	private startTable(path: ContainerNode[], paragraph: ParagraphNode, rest: string): boolean {
		const align = delimiterRow(rest);
		if (!align) return false;
		const lines = paragraph.raw.split("\n");
		const header = splitCells(lines[lines.length - 1]);
		if (header.length !== align.length) return false;
		if (lines.length > 1) {
			const before = paragraphOf(lines.slice(0, -1));
			this.replaceLast(path, before);
			before.close();
		} else {
			const container = path[path.length - 1];
			container.children.pop();
		}
		this.add(path, new TableNode(header, align));
		return true;
	}

	/** Returns whether the item starts with a task box (the rest is its text). */
	private startItem(path: ContainerNode[], line: LineCursor, marker: ListMarker, contentBlank: boolean): boolean {
		line.skipSpaces();
		line.advance(marker.width);
		const markerEnd = line.col;
		const spaces = line.indent();
		let contentCol = markerEnd + 1;
		if (contentBlank) line.skipSpaces();
		else if (spaces >= 5) line.consume(1);
		else {
			contentCol = markerEnd + spaces;
			line.consume(spaces);
		}
		let task: boolean | null = null;
		const box = contentBlank ? null : TASK.exec(line.rest());
		if (box) {
			task = box[1] !== " ";
			line.skipSpaces();
			line.advance(3);
			line.skipSpaces();
		}
		const target = path[path.length - 1];
		const sameList = target instanceof ListNode && target.ordered === marker.ordered && target.marker === marker.marker;
		if (!sameList) this.add(path, new ListNode(marker.ordered, marker.marker, marker.start));
		this.add(path, new ItemNode(contentCol, task));
		return box !== null;
	}

	/** Add `node` under the deepest container that can hold it. */
	private add(path: ContainerNode[], node: BlockNode): void {
		let target = path[path.length - 1];
		while (target instanceof ListNode && !(node instanceof ItemNode)) {
			target.close();
			path.pop();
			target = path[path.length - 1];
		}
		target.lastOpen()?.close();
		if (target.blankPending && target.children.length > 0) {
			if (target instanceof ItemNode) target.looseChild = true;
			if (target instanceof ListNode) target.loose = true;
		}
		target.children.push(node);
		if (node instanceof ContainerNode) path.push(node);
	}

	private replaceLast(path: ContainerNode[], node: BlockNode): void {
		const container = path[path.length - 1];
		container.children[container.children.length - 1] = node;
	}

	private after(path: ContainerNode[], blank: boolean): void {
		if (!blank) for (const container of path) container.blankPending = false;
		this.collect();
	}

	private collect(): void {
		const children = this.doc.children;
		if (!children.some((child) => !child.open)) return;
		for (const child of children) if (!child.open) this.finished.push(child.output(false));
		this.doc.children = children.filter((child) => child.open);
	}
}
