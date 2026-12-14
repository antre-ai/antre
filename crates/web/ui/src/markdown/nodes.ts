// ── Blocks under construction ───────────────────────────────
//
// The block parser keeps a tree of these while lines arrive. Only the nodes
// on the open path (the last child of each open container) change; a closed
// node computes its output once and keeps it, so finished blocks are never
// parsed or rebuilt again. `clone()` copies an open node so the parser can
// fork: a streamed reply previews its unfinished last line on a fork that is
// then dropped.

import { type InlineResult, parseInline } from "./inline";
import type { Align, Block, Inline, ListItem } from "./model";

const BREAK: Inline = { type: "br" };

export abstract class BlockNode {
	open = true;
	private result: Block | null = null;

	/** Close the node and its open descendants, and settle its output. */
	close(): void {
		if (!this.open) return;
		this.closeChildren();
		this.open = false;
		this.result = this.build(false);
	}

	/** `tail`: this node holds the text still being streamed. */
	output(tail: boolean): Block {
		return this.result ?? this.build(tail);
	}

	protected closeChildren(): void {
		// Leaves have no children.
	}

	protected abstract build(tail: boolean): Block;

	abstract clone(): BlockNode;
}

function copy<T extends object>(node: T): T {
	return Object.assign(Object.create(Object.getPrototypeOf(node)) as T, node);
}

// ── Containers ──────────────────────────────────────────────

export abstract class ContainerNode extends BlockNode {
	children: BlockNode[] = [];
	/** A blank line came last inside this container. */
	blankPending = false;

	lastOpen(): BlockNode | null {
		const last = this.children[this.children.length - 1];
		return last?.open ? last : null;
	}

	protected override closeChildren(): void {
		this.lastOpen()?.close();
	}

	protected outputs(tail: boolean): Block[] {
		const last = this.children.length - 1;
		return this.children.map((child, index) => child.output(tail && index === last && child.open));
	}

	override clone(): ContainerNode {
		const twin = copy(this);
		twin.children = this.children.slice();
		const last = twin.lastOpen();
		if (last) twin.children[twin.children.length - 1] = last.clone();
		return twin;
	}
}

export class DocumentNode extends ContainerNode {
	/** Never rendered: the parser emits the document's children one by one. */
	protected build(): Block {
		return { type: "paragraph", children: [], open: false };
	}
}

export class QuoteNode extends ContainerNode {
	protected build(tail: boolean): Block {
		return { type: "blockquote", children: this.outputs(tail) };
	}
}

export class ListNode extends ContainerNode {
	loose = false;

	constructor(
		readonly ordered: boolean,
		/** Bullet character, or the `.`/`)` after an ordered number. */
		readonly marker: string,
		readonly start: number,
	) {
		super();
	}

	protected build(tail: boolean): Block {
		const items = this.children as ItemNode[];
		const loose = this.loose || items.some((item) => item.looseChild);
		const last = items.length - 1;
		return {
			type: "list",
			ordered: this.ordered,
			start: this.start,
			loose,
			items: items.map((item, index) => item.item(tail && index === last && item.open)),
		};
	}
}

export class ItemNode extends ContainerNode {
	/** A child followed a blank line inside this item: the list is loose. */
	looseChild = false;
	private settled: ListItem | null = null;

	constructor(
		/** Column where the item's content starts. */
		readonly contentCol: number,
		readonly task: boolean | null,
	) {
		super();
	}

	item(tail: boolean): ListItem {
		if (this.settled) return this.settled;
		const item = { task: this.task, children: this.outputs(tail) };
		if (!this.open) this.settled = item;
		return item;
	}

	protected build(tail: boolean): Block {
		// Items render through their list; a lone item renders as a one-item list.
		return { type: "list", ordered: false, start: 1, loose: false, items: [this.item(tail)] };
	}
}

// ── Leaves ──────────────────────────────────────────────────

/**
 * Paragraph text, parsed inline in segments: when a new line arrives and the
 * lines before it leave nothing open (`unresolved`), those lines are parsed
 * for good and frozen; only the lines after them are parsed again as more
 * arrive. A long paragraph therefore costs about its own length, however
 * many lines or deltas it grows by. The last line is never frozen: it may be
 * the line still being typed, which renders in tail mode.
 */
export class ParagraphNode extends BlockNode {
	raw = "";
	private frozen: Inline[] = [];
	private pending = "";
	private parsed: InlineResult | null = null;

	addLine(line: string): void {
		const text = line.replace(/^[ \t]+/, "").replace(/[ \t]+$/, "");
		this.raw = this.raw ? `${this.raw}\n${text}` : text;
		if (this.pending) {
			this.parsed ??= parseInline(this.pending);
			if (!this.parsed.unresolved) {
				if (this.frozen.length) this.frozen.push(BREAK);
				for (const node of this.parsed.nodes) this.frozen.push(node);
				this.pending = "";
			}
		}
		this.pending = this.pending ? `${this.pending}\n${text}` : text;
		this.parsed = null;
	}

	inlines(tail: boolean): Inline[] {
		if (!this.pending) return this.frozen.slice();
		const parsed = tail ? parseInline(this.pending, true) : (this.parsed ??= parseInline(this.pending));
		if (!this.frozen.length) return parsed.nodes;
		return [...this.frozen, BREAK, ...parsed.nodes];
	}

	protected build(tail: boolean): Block {
		return { type: "paragraph", children: this.inlines(tail), open: tail };
	}

	override clone(): ParagraphNode {
		const twin = copy(this);
		twin.frozen = this.frozen.slice();
		return twin;
	}
}

export function paragraphOf(lines: string[]): ParagraphNode {
	const paragraph = new ParagraphNode();
	for (const line of lines) paragraph.addLine(line);
	return paragraph;
}

export class HeadingNode extends BlockNode {
	constructor(
		readonly depth: 1 | 2 | 3 | 4 | 5 | 6,
		readonly body: ParagraphNode,
	) {
		super();
	}

	protected build(tail: boolean): Block {
		return { type: "heading", depth: this.depth, children: this.body.inlines(tail), open: tail };
	}

	override clone(): HeadingNode {
		return new HeadingNode(this.depth, this.body.clone());
	}
}

export class RuleNode extends BlockNode {
	protected build(): Block {
		return { type: "hr" };
	}

	override clone(): RuleNode {
		return copy(this);
	}
}

export interface Fence {
	char: string;
	length: number;
	/** Columns of indentation removed from each content line. */
	indent: number;
}

export class CodeNode extends BlockNode {
	private text = "";
	private lines = 0;
	/** Blank lines inside indented code, kept only if more code follows. */
	private blanks = 0;

	constructor(
		readonly lang: string,
		/** `null` for indented code. */
		readonly fence: Fence | null,
	) {
		super();
	}

	addLine(line: string): void {
		if (!(this.fence || line.trim())) {
			this.blanks++;
			return;
		}
		const gap = "\n".repeat(this.blanks);
		this.blanks = 0;
		this.text = this.lines++ ? `${this.text}\n${gap}${line}` : `${gap}${line}`;
	}

	protected build(tail: boolean): Block {
		return { type: "code", lang: this.lang, text: this.text, open: tail };
	}

	override clone(): CodeNode {
		return copy(this);
	}
}

/** `$$…$$` or `\[…\]` on lines of their own. */
export class MathNode extends BlockNode {
	private tex = "";
	private readonly source: string[] = [];
	terminated = false;

	constructor(readonly closer: string) {
		super();
	}

	/** `source` is the whole line, kept in case the block never closes. */
	addLine(content: string, source: string): void {
		this.tex = this.source.length ? `${this.tex}\n${content}` : content;
		this.source.push(source);
	}

	protected build(tail: boolean): Block {
		// Never closed: it was not math after all, show the text as written.
		if (!(this.terminated || tail)) return paragraphOf(this.source).output(false);
		return { type: "math", tex: this.tex.trim(), open: tail };
	}

	override clone(): MathNode {
		const twin = copy(this);
		Object.assign(twin, { source: this.source.slice() });
		return twin;
	}
}

function parseCells(cells: string[], tail: boolean): Inline[][] {
	return cells.map((cell) => parseInline(cell, tail).nodes);
}

export class TableNode extends BlockNode {
	private rows: Inline[][][] = [];
	private lastRow: string[] | null = null;
	private readonly header: Inline[][];

	constructor(
		headerCells: string[],
		readonly align: Align[],
	) {
		super();
		this.header = parseCells(headerCells, false);
	}

	addRow(cells: string[]): void {
		const row = this.align.map((_, index) => cells[index] ?? "");
		this.rows.push(parseCells(row, false));
		this.lastRow = row;
	}

	protected build(tail: boolean): Block {
		const rows = this.rows.slice();
		if (tail && this.lastRow) rows[rows.length - 1] = parseCells(this.lastRow, true);
		return { type: "table", align: this.align, header: this.header, rows, open: tail };
	}

	override clone(): TableNode {
		const twin = copy(this);
		twin.rows = this.rows.slice();
		return twin;
	}
}

/** A table drawn with `+---+` borders, as CLI tools print them. Cells are plain text. */
export class AsciiTableNode extends BlockNode {
	private readonly source: string[] = [];
	private readonly rows: string[][] = [];

	addLine(line: string, cells: string[] | null): void {
		this.source.push(line);
		if (cells) this.rows.push(cells);
	}

	protected build(tail: boolean): Block {
		if (!this.rows.length) return paragraphOf(this.source).output(tail);
		const width = this.rows[0].length;
		const row = (cells: string[]): Inline[][] =>
			Array.from({ length: width }, (_, index) => {
				const text = cells[index] ?? "";
				return text ? [{ type: "text", text }] : [];
			});
		return {
			type: "table",
			align: Array.from({ length: width }, () => null),
			header: row(this.rows[0]),
			rows: this.rows.slice(1).map(row),
			open: tail,
		};
	}

	override clone(): AsciiTableNode {
		const twin = copy(this);
		Object.assign(twin, { source: this.source.slice(), rows: this.rows.slice() });
		return twin;
	}
}
