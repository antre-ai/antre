// ── /context window grid ─────────────────────────────────────
//
// A 10×10 grid where each cell is 1% of the model's context window, coloured
// by what fills it (system prompt, tools, MCP tools, memory files, messages)
// and left empty for free space, with a legend of token counts.

import { formatCompact, formatPercent } from "../../format";
import { t } from "../../i18n";

export interface ContextBreakdownData {
	systemPrompt: number;
	tools: number;
	mcpTools: number;
	memoryFiles: number;
	messages: number;
	free: number;
	used: number;
	contextWindow: number;
	contextWindowKnown: boolean;
	estimated: boolean;
}

type Category = "systemPrompt" | "tools" | "mcpTools" | "memoryFiles" | "messages" | "free";

const CATEGORIES: { key: Category; swatch: string }[] = [
	{ key: "systemPrompt", swatch: "bg-[var(--accent)]" },
	{ key: "tools", swatch: "bg-[var(--info)]" },
	{ key: "mcpTools", swatch: "bg-[var(--warn)]" },
	{ key: "memoryFiles", swatch: "bg-[var(--ok)]" },
	{ key: "messages", swatch: "bg-[var(--text-strong)]" },
	{ key: "free", swatch: "bg-transparent border border-[var(--border)]" },
];

const CELLS = 100;

/** How many of the grid's cells each category fills, in grid order. */
export function cellCounts(data: ContextBreakdownData): Record<Category, number> {
	const total = data.contextWindowKnown && data.contextWindow > 0 ? data.contextWindow : Math.max(data.used, 1);
	const counts = {} as Record<Category, number>;
	let assigned = 0;
	for (const { key } of CATEGORIES) {
		if (key === "free") continue;
		const tokens = data[key];
		// Anything present gets at least one cell so it stays visible.
		const cells = tokens > 0 ? Math.max(1, Math.round((tokens / total) * CELLS)) : 0;
		counts[key] = Math.min(cells, CELLS - assigned);
		assigned += counts[key];
	}
	counts.free = data.contextWindowKnown ? CELLS - assigned : 0;
	return counts;
}

function percent(tokens: number, data: ContextBreakdownData): string {
	if (!(data.contextWindowKnown && data.contextWindow > 0)) return "";
	return ` (${formatPercent(tokens / data.contextWindow, 1)})`;
}

function el(tag: string, className: string, text?: string): HTMLElement {
	const node = document.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

/** The grid and its legend, as a context card section. */
export function renderContextGrid(data: ContextBreakdownData): HTMLElement {
	const section = el("div", "ctx-section");
	section.dataset.testid = "context-grid";
	section.appendChild(el("div", "ctx-section-title", t("chat:context.windowTitle")));

	const summary = data.contextWindowKnown
		? t("chat:context.windowUsed", {
				used: formatCompact(data.used),
				window: formatCompact(data.contextWindow),
				percent: formatPercent(data.used / Math.max(data.contextWindow, 1)),
			})
		: t("chat:context.windowUnknown", { used: formatCompact(data.used) });

	const layout = el("div", "flex flex-wrap items-start gap-4");
	const grid = el("div", "grid grid-cols-10 gap-[3px] shrink-0");
	grid.setAttribute("role", "img");
	grid.setAttribute("aria-label", summary);
	const counts = cellCounts(data);
	for (const { key, swatch } of CATEGORIES) {
		for (let index = 0; index < counts[key]; index += 1) {
			const cell = el("span", `block w-3 h-3 rounded-sm ${swatch}`);
			cell.dataset.category = key;
			grid.appendChild(cell);
		}
	}
	layout.appendChild(grid);

	const legend = el("ul", "list-none m-0 p-0 flex flex-col gap-1 text-xs");
	legend.setAttribute("aria-label", t("chat:context.legend"));
	for (const { key, swatch } of CATEGORIES) {
		if (key === "free" && !data.contextWindowKnown) continue;
		const item = el("li", "flex items-center gap-2");
		item.appendChild(el("span", `inline-block w-3 h-3 rounded-sm shrink-0 ${swatch}`));
		item.appendChild(el("span", "text-[var(--text)]", t(`chat:context.category.${key}`)));
		item.appendChild(
			el("span", "font-mono text-[var(--muted)]", `${formatCompact(data[key])}${percent(data[key], data)}`),
		);
		legend.appendChild(item);
	}
	layout.appendChild(legend);
	section.appendChild(layout);

	section.appendChild(el("div", "text-xs text-[var(--muted)] mt-2", summary));
	if (data.estimated) section.appendChild(el("div", "text-xs text-[var(--muted)]", t("chat:context.estimated")));
	return section;
}
