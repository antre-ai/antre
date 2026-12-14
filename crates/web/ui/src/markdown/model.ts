// ── Markdown document model ─────────────────────────────────
//
// What the parser produces and the views render. Every value is plain data
// and is never mutated once returned, so a view can memoize on identity.
// See docs/src/frontend.md ("Chat Markdown") for the parser design.

export type Align = "left" | "right" | "center" | null;

export interface TextNode {
	type: "text";
	text: string;
}

export interface SpanNode {
	type: "strong" | "em" | "del";
	children: Inline[];
}

export interface CodeSpanNode {
	type: "code";
	text: string;
}

export interface BreakNode {
	type: "br";
}

export interface LinkNode {
	type: "link";
	/** As written; views filter it with `safeHref`. */
	href: string;
	title: string | null;
	children: Inline[];
}

export interface ImageNode {
	type: "image";
	/** As written; views filter it with `safeImageSrc`. */
	src: string;
	alt: string;
	title: string | null;
}

export interface InlineMathNode {
	type: "math";
	tex: string;
	/** `$$…$$` inside a paragraph. */
	display: boolean;
}

export type Inline = TextNode | SpanNode | CodeSpanNode | BreakNode | LinkNode | ImageNode | InlineMathNode;

/**
 * `open` marks the leaf that is still receiving text while a reply streams:
 * its views skip work that would be redone on every delta (highlighting,
 * typesetting).
 */
export interface ParagraphBlock {
	type: "paragraph";
	children: Inline[];
	open: boolean;
}

export interface HeadingBlock {
	type: "heading";
	depth: 1 | 2 | 3 | 4 | 5 | 6;
	children: Inline[];
	open: boolean;
}

export interface CodeBlockNode {
	type: "code";
	/** First word of the fence's info string, empty when none. */
	lang: string;
	text: string;
	open: boolean;
}

export interface MathBlock {
	type: "math";
	tex: string;
	open: boolean;
}

export interface QuoteBlock {
	type: "blockquote";
	children: Block[];
}

export interface ListItem {
	/** `null` for a plain item, otherwise whether the task box is checked. */
	task: boolean | null;
	children: Block[];
}

export interface ListBlock {
	type: "list";
	ordered: boolean;
	start: number;
	/** Loose lists wrap item paragraphs in `<p>`; tight ones do not. */
	loose: boolean;
	items: ListItem[];
}

export interface TableBlock {
	type: "table";
	align: Align[];
	header: Inline[][];
	rows: Inline[][][];
	open: boolean;
}

export interface RuleBlock {
	type: "hr";
}

export type Block =
	| ParagraphBlock
	| HeadingBlock
	| CodeBlockNode
	| MathBlock
	| QuoteBlock
	| ListBlock
	| TableBlock
	| RuleBlock;
