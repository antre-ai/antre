// ── /context window grid ─────────────────────────────────────
//
// A 10×10 grid where each cell is 1% of the model's context window, coloured
// by what fills it (system prompt, tools, MCP tools, memory files, messages)
// and left empty for free space, with a legend of token counts.

import type { VNode } from "preact";
import { formatCompact, formatPercent } from "../../format";
import { t } from "../../i18n";
import { Facts, Note } from "./thread-card";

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
	{ key: "systemPrompt", swatch: "bg-lake" },
	{ key: "tools", swatch: "bg-state-info" },
	{ key: "mcpTools", swatch: "bg-state-warn" },
	{ key: "memoryFiles", swatch: "bg-state-ok" },
	{ key: "messages", swatch: "bg-ink-strong" },
	{ key: "free", swatch: "bg-transparent border border-line" },
];

const CELLS = 100;

/** How many of the grid's cells each category fills, in grid order. */
function cellCounts(data: ContextBreakdownData): Record<Category, number> {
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

interface SwatchProps {
	className: string;
	/** What a cell of the grid stands for. */
	category?: Category;
}

function Swatch({ className, category }: SwatchProps): VNode {
	return <span className={`block size-3 shrink-0 rounded-corner-s ${className}`} data-category={category} />;
}

/** The grid and its legend, as a part of the context card. */
export function ContextGrid({ data }: { data: ContextBreakdownData }): VNode {
	const summary = data.contextWindowKnown
		? t("chat:context.windowUsed", {
				used: formatCompact(data.used),
				window: formatCompact(data.contextWindow),
				percent: formatPercent(data.used / Math.max(data.contextWindow, 1)),
			})
		: t("chat:context.windowUnknown", { used: formatCompact(data.used) });
	const counts = cellCounts(data);
	return (
		<Facts title={t("chat:context.windowTitle")}>
			<div className="flex flex-col gap-2" data-testid="context-grid">
				<div className="flex flex-wrap items-start gap-4">
					<div className="grid shrink-0 grid-cols-10 gap-[3px]" role="img" aria-label={summary}>
						{CATEGORIES.flatMap(({ key, swatch }) =>
							Array.from({ length: counts[key] }, (_, index) => (
								<Swatch key={`${key}-${index}`} className={swatch} category={key} />
							)),
						)}
					</div>
					<ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs" aria-label={t("chat:context.legend")}>
						{CATEGORIES.filter(({ key }) => key !== "free" || data.contextWindowKnown).map(({ key, swatch }) => (
							<li key={key} className="flex items-center gap-2">
								<Swatch className={swatch} />
								<span className="text-ink">{t(`chat:context.category.${key}`)}</span>
								<span className="font-code text-ink-muted">
									{formatCompact(data[key])}
									{percent(data[key], data)}
								</span>
							</li>
						))}
					</ul>
				</div>
				<Note>{summary}</Note>
				{data.estimated ? <Note>{t("chat:context.estimated")}</Note> : null}
			</div>
		</Facts>
	);
}
