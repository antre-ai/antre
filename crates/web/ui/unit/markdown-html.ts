// ── Markdown blocks as an HTML string ───────────────────────
//
// Lets a test read what the parser understood. The app draws the blocks with `MarkdownBlocks`.

import { safeHref, safeImageSrc } from "../src/markdown/links";
import type { Align, Block, Inline, ListBlock, TableBlock } from "../src/markdown/model";

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function inlineHtml(nodes: Inline[]): string {
	return nodes.map(inlineNode).join("");
}

function inlineNode(node: Inline): string {
	switch (node.type) {
		case "text":
			return escapeHtml(node.text);
		case "strong":
		case "em":
		case "del":
			return `<${node.type}>${inlineHtml(node.children)}</${node.type}>`;
		case "code":
			return `<code>${escapeHtml(node.text)}</code>`;
		case "br":
			return "<br>";
		case "link": {
			const href = safeHref(node.href);
			if (!href) return `<span>${inlineHtml(node.children)}</span>`;
			const title = node.title ? ` title="${escapeHtml(node.title)}"` : "";
			return `<a href="${escapeHtml(href)}"${title} target="_blank" rel="noopener noreferrer">${inlineHtml(node.children)}</a>`;
		}
		case "image": {
			const src = safeImageSrc(node.src);
			if (!src) return escapeHtml(node.alt);
			const title = node.title ? ` title="${escapeHtml(node.title)}"` : "";
			return `<img src="${escapeHtml(src)}" alt="${escapeHtml(node.alt)}"${title} loading="lazy">`;
		}
		case "math": {
			const tex = escapeHtml(node.tex);
			return `<span class="${node.display ? "math-display" : "math-inline"}" data-tex="${tex}">${tex}</span>`;
		}
	}
}

function alignAttr(align: Align): string {
	return align ? ` class="text-${align}"` : "";
}

function tableHtml(table: TableBlock): string {
	const cell = (tag: string, nodes: Inline[], index: number) =>
		`<${tag}${alignAttr(table.align[index] ?? null)}>${inlineHtml(nodes)}</${tag}>`;
	const head = `<thead><tr>${table.header.map((nodes, index) => cell("th", nodes, index)).join("")}</tr></thead>`;
	const rows = table.rows.map((row) => `<tr>${row.map((nodes, index) => cell("td", nodes, index)).join("")}</tr>`);
	const body = rows.length ? `<tbody>${rows.join("")}</tbody>` : "";
	return `<div class="msg-table-wrap"><table class="msg-table">${head}${body}</table></div>`;
}

function listHtml(list: ListBlock): string {
	const items = list.items.map((item) => {
		const box = item.task === null ? "" : `<input type="checkbox" disabled${item.task ? " checked" : ""}> `;
		const [first, ...others] = item.children;
		if (box && first?.type === "paragraph") {
			const lead = `${box}${inlineHtml(first.children)}`;
			const rest = blocksHtml(others, !list.loose);
			return `<li class="task-list-item">${list.loose ? `<p>${lead}</p>` : lead}${rest}</li>`;
		}
		const content = blocksHtml(item.children, !list.loose);
		return box ? `<li class="task-list-item">${box}${content}</li>` : `<li>${content}</li>`;
	});
	if (!list.ordered) return `<ul>${items.join("")}</ul>`;
	return `<ol${list.start === 1 ? "" : ` start="${list.start}"`}>${items.join("")}</ol>`;
}

function blockHtml(block: Block, tight: boolean): string {
	switch (block.type) {
		case "paragraph":
			return tight ? inlineHtml(block.children) : `<p>${inlineHtml(block.children)}</p>`;
		case "heading":
			return `<h${block.depth}>${inlineHtml(block.children)}</h${block.depth}>`;
		case "code": {
			const lang = block.lang ? ` data-lang="${escapeHtml(block.lang)}"` : "";
			return `<pre class="code-block"><code${lang}>${escapeHtml(block.text)}</code></pre>`;
		}
		case "math": {
			const tex = escapeHtml(block.tex);
			return `<div class="math-display" data-tex="${tex}">${tex}</div>`;
		}
		case "blockquote":
			return `<blockquote>${blocksHtml(block.children, false)}</blockquote>`;
		case "list":
			return listHtml(block);
		case "table":
			return tableHtml(block);
		case "hr":
			return "<hr>";
	}
}

function blocksHtml(blocks: Block[], tight: boolean): string {
	return blocks.map((block) => blockHtml(block, tight)).join("\n");
}

export function markdownHtml(blocks: Block[]): string {
	return blocksHtml(blocks, false);
}
