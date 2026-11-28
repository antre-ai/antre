// ── Markdown as Preact components ───────────────────────────
//
// Tokens from the lexer render as elements; no HTML string is built or
// injected, so raw HTML in a reply shows as text and only filtered URLs
// become links or images. See `streaming.ts` for how a streamed reply keeps
// the nodes of its finished blocks.

import type { Token, Tokens } from "marked";
import type { ComponentChildren } from "preact";
import { memo } from "preact/compat";
import { useMemo, useRef } from "preact/hooks";
import { CodeBlock } from "./CodeBlock";
import { decodeEntities } from "./entities";
import type { AsciiTableToken, MathToken } from "./lexer";
import { safeHref, safeImageSrc } from "./links";
import { MathView } from "./RichNodes";
import { BlockStream, type MarkdownBlock } from "./streaming";

type Align = "left" | "right" | "center" | null;

function alignClass(align: Align): string | undefined {
	if (align === "right") return "text-right";
	if (align === "center") return "text-center";
	if (align === "left") return "text-left";
	return undefined;
}

function Inline({ tokens, open }: { tokens: Token[] | undefined; open: boolean }) {
	if (!tokens) return null;
	return <>{tokens.map((token, index) => renderInline(token, index, open))}</>;
}

function renderInline(token: Token, key: number, open: boolean): ComponentChildren {
	switch (token.type) {
		case "text": {
			const text = token as Tokens.Text;
			return text.tokens ? <Inline key={key} tokens={text.tokens} open={open} /> : decodeEntities(text.text);
		}
		case "escape":
			return (token as Tokens.Escape).text;
		case "strong":
			return (
				<strong key={key}>
					<Inline tokens={(token as Tokens.Strong).tokens} open={open} />
				</strong>
			);
		case "em":
			return (
				<em key={key}>
					<Inline tokens={(token as Tokens.Em).tokens} open={open} />
				</em>
			);
		case "del":
			return (
				<del key={key}>
					<Inline tokens={(token as Tokens.Del).tokens} open={open} />
				</del>
			);
		case "codespan":
			return <code key={key}>{decodeEntities((token as Tokens.Codespan).text)}</code>;
		case "br":
			return <br key={key} />;
		case "link": {
			const link = token as Tokens.Link;
			const href = safeHref(link.href);
			const content = <Inline tokens={link.tokens} open={open} />;
			return href ? (
				<a key={key} href={href} title={link.title ?? undefined} target="_blank" rel="noopener noreferrer">
					{content}
				</a>
			) : (
				<span key={key}>{content}</span>
			);
		}
		case "image": {
			const image = token as Tokens.Image;
			const src = safeImageSrc(image.href);
			return src ? (
				<img key={key} src={src} alt={image.text} title={image.title ?? undefined} loading="lazy" />
			) : (
				decodeEntities(image.text)
			);
		}
		case "checkbox":
			return <input key={key} type="checkbox" checked={(token as Tokens.Checkbox).checked} disabled />;
		case "mathInline": {
			const math = token as MathToken;
			return <MathView key={key} tex={math.tex} display={math.display === true} ready={!open} inline />;
		}
		case "html":
			return (token as Tokens.HTML).text;
		default:
			return "raw" in token ? token.raw : null;
	}
}

function TableView({
	header,
	rows,
	aligns,
	open,
}: {
	header: Token[][];
	rows: Token[][][];
	aligns: Align[];
	open: boolean;
}) {
	return (
		<div className="msg-table-wrap">
			<table className="msg-table">
				<thead>
					<tr>
						{header.map((cell, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: columns never reorder.
							<th key={index} className={alignClass(aligns[index] ?? null)}>
								<Inline tokens={cell} open={open} />
							</th>
						))}
					</tr>
				</thead>
				{rows.length ? (
					<tbody>
						{rows.map((row, rowIndex) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: rows only grow at the end.
							<tr key={rowIndex}>
								{row.map((cell, index) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: columns never reorder.
									<td key={index} className={alignClass(aligns[index] ?? null)}>
										<Inline tokens={cell} open={open} />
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

function textCells(cells: string[]): Token[][] {
	return cells.map((text) => [{ type: "text", raw: text, text } as Tokens.Text]);
}

function ListView({ list, open }: { list: Tokens.List; open: boolean }) {
	const items = list.items.map((item, index) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: items only grow at the end.
		<li key={index} className={item.task ? "task-list-item" : undefined}>
			<Blocks tokens={item.tokens} open={open} tight={!item.loose} />
		</li>
	));
	if (!list.ordered) return <ul>{items}</ul>;
	const start = typeof list.start === "number" && list.start !== 1 ? list.start : undefined;
	return <ol start={start}>{items}</ol>;
}

function BlockToken({ token, open, tight = false }: { token: Token; open: boolean; tight?: boolean }) {
	switch (token.type) {
		case "space":
		case "def":
			return null;
		case "paragraph": {
			const content = <Inline tokens={(token as Tokens.Paragraph).tokens} open={open} />;
			return tight ? content : <p>{content}</p>;
		}
		case "text": {
			const text = token as Tokens.Text;
			return text.tokens ? <Inline tokens={text.tokens} open={open} /> : <>{decodeEntities(text.text)}</>;
		}
		case "heading": {
			const heading = token as Tokens.Heading;
			const Tag = `h${Math.min(Math.max(heading.depth, 1), 6)}` as "h1";
			return (
				<Tag>
					<Inline tokens={heading.tokens} open={open} />
				</Tag>
			);
		}
		case "code": {
			const code = token as Tokens.Code;
			return <CodeBlock text={code.text} lang={code.lang ?? ""} open={open} />;
		}
		case "blockquote":
			return (
				<blockquote>
					<Blocks tokens={(token as Tokens.Blockquote).tokens} open={open} />
				</blockquote>
			);
		case "list":
			return <ListView list={token as Tokens.List} open={open} />;
		case "table": {
			const table = token as Tokens.Table;
			return (
				<TableView
					header={table.header.map((cell) => cell.tokens)}
					rows={table.rows.map((row) => row.map((cell) => cell.tokens))}
					aligns={table.align}
					open={open}
				/>
			);
		}
		case "asciiTable": {
			const table = token as AsciiTableToken;
			return <TableView header={textCells(table.header)} rows={table.rows.map(textCells)} aligns={[]} open={open} />;
		}
		case "hr":
			return <hr />;
		case "checkbox":
			return <input type="checkbox" checked={(token as Tokens.Checkbox).checked} disabled />;
		case "mathBlock": {
			const math = token as MathToken;
			return <MathView tex={math.tex} display={true} ready={!open} />;
		}
		case "html":
			// Raw HTML from the model is shown, never interpreted.
			return <p className="md-raw-html">{(token as Tokens.HTML).text.trimEnd()}</p>;
		default:
			return "raw" in token ? <p>{token.raw.trimEnd()}</p> : null;
	}
}

function Blocks({ tokens, open, tight = false }: { tokens: Token[]; open: boolean; tight?: boolean }) {
	return (
		<>
			{tokens.map((token, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: nested tokens of one block never reorder.
				<BlockToken key={index} token={token} open={open} tight={tight} />
			))}
		</>
	);
}

/** A finished block keeps its token object, so it never re-renders. */
const TopBlock = memo(
	function TopBlock({ block }: { block: MarkdownBlock }) {
		return <BlockToken token={block.token} open={block.open} />;
	},
	(prev, next) => prev.block.token === next.block.token && prev.block.open === next.block.open,
);

interface MarkdownProps {
	text: string;
	streaming?: boolean;
}

export function Markdown({ text, streaming = false }: MarkdownProps) {
	const stream = useRef<BlockStream | null>(null);
	if (!stream.current) stream.current = new BlockStream();
	const blocks = useMemo(() => stream.current?.update(text, streaming) ?? [], [text, streaming]);
	return (
		<>
			{blocks.map((block) => (
				<TopBlock key={block.key} block={block} />
			))}
		</>
	);
}
