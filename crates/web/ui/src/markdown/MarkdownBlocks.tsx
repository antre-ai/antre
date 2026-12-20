// ── Markdown as Preact components ───────────────────────────
//
// The parser's blocks render as elements; no HTML string is built or
// injected, so raw HTML in a reply shows as text and only filtered URLs
// become links or images. A finished block keeps its object, so its
// component is skipped on every later delta (see `streaming.ts`).
//
// Code blocks and images come from `MarkdownParts`: the app and the page of a
// shared conversation do not draw them alike, and the page must not load the app.

import type { ComponentChildren, ComponentType } from "preact";
import { createContext } from "preact";
import { memo } from "preact/compat";
import { useContext, useMemo, useRef } from "preact/hooks";
import { tipAttributes } from "../components/ui/Tooltip";
import { safeHref, safeImageSrc } from "./links";
import type { Align, Block, Inline, ListBlock, TableBlock } from "./model";
import { MathView } from "./RichNodes";
import { BlockStream } from "./streaming";

export interface CodeProps {
	text: string;
	/** What follows the opening fence. */
	lang: string;
	/** Still streaming: no colors or diagram yet, they would redo on every delta. */
	open: boolean;
}

export interface ImageProps {
	/** Already filtered by `safeImageSrc`. */
	src: string;
	alt: string;
	title?: string;
	/** Already in a link: a link of its own would hide where the first one goes. */
	linked: boolean;
}

export interface MarkdownPartsValue {
	Code: ComponentType<CodeProps>;
	Image: ComponentType<ImageProps>;
}

export function WebImage({ src, alt, title }: ImageProps) {
	return <img src={src} alt={alt} {...tipAttributes(title, alt)} loading="lazy" />;
}

/** For a text of somebody else: loading an image would tell its site who reads the page. */
export function LinkedImage({ src, alt, linked }: ImageProps) {
	if (linked) return <>{alt || src}</>;
	return (
		<a href={src} target="_blank" rel="noopener noreferrer">
			{alt || src}
		</a>
	);
}

function PlainCode({ text }: CodeProps) {
	return (
		<pre>
			<code>{text}</code>
		</pre>
	);
}

export const MarkdownParts = createContext<MarkdownPartsValue>({ Code: PlainCode, Image: WebImage });
const InLink = createContext(false);

function CodeSlot(props: CodeProps) {
	const { Code } = useContext(MarkdownParts);
	return <Code {...props} />;
}

function ImageSlot(props: Omit<ImageProps, "linked">) {
	const { Image } = useContext(MarkdownParts);
	const linked = useContext(InLink);
	return <Image {...props} linked={linked} />;
}

function alignClass(align: Align): string | undefined {
	if (align === "right") return "text-right";
	if (align === "center") return "text-center";
	if (align === "left") return "text-left";
	return undefined;
}

interface InlineProps {
	nodes: Inline[];
	/** Still streaming: math is typeset once the text is final. */
	open: boolean;
}

function InlineView({ nodes, open }: InlineProps) {
	return <>{nodes.map((node, index) => renderInline(node, index, open))}</>;
}

function renderInline(node: Inline, key: number, open: boolean): ComponentChildren {
	switch (node.type) {
		case "text":
			return node.text;
		case "strong":
			return (
				<strong key={key}>
					<InlineView nodes={node.children} open={open} />
				</strong>
			);
		case "em":
			return (
				<em key={key}>
					<InlineView nodes={node.children} open={open} />
				</em>
			);
		case "del":
			return (
				<del key={key}>
					<InlineView nodes={node.children} open={open} />
				</del>
			);
		case "code":
			return <code key={key}>{node.text}</code>;
		case "br":
			return <br key={key} />;
		case "link": {
			const href = safeHref(node.href);
			const content = <InlineView nodes={node.children} open={open} />;
			return href ? (
				<a key={key} href={href} {...tipAttributes(node.title ?? undefined)} target="_blank" rel="noopener noreferrer">
					<InLink.Provider value={true}>{content}</InLink.Provider>
				</a>
			) : (
				<span key={key}>{content}</span>
			);
		}
		case "image": {
			const src = safeImageSrc(node.src);
			return src ? <ImageSlot key={key} src={src} alt={node.alt} title={node.title ?? undefined} /> : node.alt;
		}
		case "math":
			return <MathView key={key} tex={node.tex} display={node.display} ready={!open} inline />;
	}
}

function TableView({ table }: { table: TableBlock }) {
	const { align, open } = table;
	return (
		<div className="msg-table-wrap">
			<table className="msg-table">
				<thead>
					<tr>
						{table.header.map((cell, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: columns never reorder.
							<th key={index} className={alignClass(align[index] ?? null)}>
								<InlineView nodes={cell} open={open} />
							</th>
						))}
					</tr>
				</thead>
				{table.rows.length ? (
					<tbody>
						{table.rows.map((row, rowIndex) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: rows only grow at the end.
							<tr key={rowIndex}>
								{row.map((cell, index) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: columns never reorder.
									<td key={index} className={alignClass(align[index] ?? null)}>
										<InlineView nodes={cell} open={open} />
									</td>
								))}
							</tr>
						))}
					</tbody>
				) : null}
			</table>
		</div>
	);
}

function TaskBox({ checked }: { checked: boolean }) {
	return <input type="checkbox" className="an-check" checked={checked} disabled />;
}

function ListView({ list }: { list: ListBlock }) {
	const items = list.items.map((item, index) => {
		const [first, ...others] = item.children;
		const box = item.task === null ? null : <TaskBox checked={item.task} />;
		// The task box sits inside the first paragraph, as GitHub renders it.
		const lead =
			box && first?.type === "paragraph" ? (
				<>
					{list.loose ? (
						<p>
							{box} <InlineView nodes={first.children} open={first.open} />
						</p>
					) : (
						<>
							{box} <InlineView nodes={first.children} open={first.open} />
						</>
					)}
					<Blocks blocks={others} tight={!list.loose} />
				</>
			) : (
				<>
					{box}
					<Blocks blocks={item.children} tight={!list.loose} />
				</>
			);
		return (
			// biome-ignore lint/suspicious/noArrayIndexKey: items only grow at the end.
			<li key={index} className={item.task === null ? undefined : "task-list-item"}>
				{lead}
			</li>
		);
	});
	if (!list.ordered) return <ul>{items}</ul>;
	return <ol start={list.start === 1 ? undefined : list.start}>{items}</ol>;
}

interface BlockProps {
	block: Block;
	/** Inside a tight list item: paragraphs render without `<p>`. */
	tight: boolean;
}

function BlockContent({ block, tight }: BlockProps) {
	switch (block.type) {
		case "paragraph": {
			const content = <InlineView nodes={block.children} open={block.open} />;
			return tight ? content : <p>{content}</p>;
		}
		case "heading": {
			const Tag = `h${block.depth}` as "h1";
			return (
				<Tag>
					<InlineView nodes={block.children} open={block.open} />
				</Tag>
			);
		}
		case "code":
			return <CodeSlot text={block.text} lang={block.lang} open={block.open} />;
		case "math":
			return <MathView tex={block.tex} display={true} ready={!block.open} />;
		case "blockquote":
			return (
				<blockquote>
					<Blocks blocks={block.children} tight={false} />
				</blockquote>
			);
		case "list":
			return <ListView list={block} />;
		case "table":
			return <TableView table={block} />;
		case "hr":
			return <hr />;
	}
}

/** Finished blocks keep their objects, so this skips them on every delta. */
const BlockView = memo(BlockContent, (prev, next) => prev.block === next.block && prev.tight === next.tight);

function Blocks({ blocks, tight }: { blocks: Block[]; tight: boolean }) {
	return (
		<>
			{blocks.map((block, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: nested blocks only grow at the end.
				<BlockView key={index} block={block} tight={tight} />
			))}
		</>
	);
}

export interface MarkdownProps {
	text: string;
	streaming?: boolean;
}

export function MarkdownBlocks({ text, streaming = false }: MarkdownProps) {
	const stream = useRef<BlockStream | null>(null);
	if (!stream.current) stream.current = new BlockStream();
	const blocks = useMemo(() => stream.current?.update(text, streaming) ?? [], [text, streaming]);
	return (
		<>
			{blocks.map((block) => (
				<BlockView key={block.key} block={block.token} tight={false} />
			))}
		</>
	);
}
