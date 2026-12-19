// ── Compaction divider ──────────────────────────────────────
//
// Compaction no longer deletes messages: the model continues from a summary
// while everything above stays in the transcript. This divider marks where,
// with the summary the model got one click away.

import { useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { KeyValue, type KeyValueItem } from "../../../components/ui/KeyValue";
import { Prose } from "../../../components/ui/Prose";
import { formatCompact, formatPercent } from "../../../format";
import { t } from "../../../i18n";
import type { CompactPayload } from "../../../types/ws-events";
import { Markdown } from "./Markdown";
import type { CompactionItem } from "./model";

const MODE_KEYS: Record<string, string> = {
	deterministic: "chat:page.compaction.deterministic",
	recency_preserving: "chat:page.compaction.recency",
	structured: "chat:page.compaction.structured",
	llm_replace: "chat:page.compaction.llmReplace",
};

function tokensUsed(report: CompactPayload): string | null {
	const total = report.compactionTotalTokens ?? 0;
	if (total > 0) {
		return t("chat:page.tokensInOut", {
			total: formatCompact(total),
			input: formatCompact(report.compactionInputTokens ?? 0),
			output: formatCompact(report.compactionOutputTokens ?? 0),
		});
	}
	return report.summaryModel ? null : t("chat:page.noLlmCall");
}

function sizeBefore({ totalTokens, contextWindow, contextWindowKnown }: CompactPayload): string | null {
	if (!totalTokens) return null;
	if (!contextWindow || contextWindowKnown === false) return formatCompact(totalTokens);
	const pct = formatPercent(totalTokens / contextWindow);
	return t("chat:ctx.pctOf", { pct, total: formatCompact(contextWindow) });
}

function reportFacts(report: CompactPayload): KeyValueItem[] {
	const { mode } = report;
	const keepsEnds = mode !== undefined && mode !== "deterministic" && mode !== "llm_replace";
	const facts: [label: string, value: string | null | undefined][] = [
		["chat:page.strategy", mode && (MODE_KEYS[mode] ? t(MODE_KEYS[mode]) : mode)],
		["chat:page.summaryModel", report.summaryModel],
		["chat:context.compactFallback", report.fallbackReason],
		["chat:page.tokensUsed", tokensUsed(report)],
		["chat:page.before", sizeBefore(report)],
		["chat:page.after", t(keepsEnds ? "chat:page.headTail" : "chat:page.oneSummary")],
	];
	return facts.flatMap(([label, value]) => (value ? [{ label: t(label), value }] : []));
}

interface CompactionDividerProps {
	item: CompactionItem;
}

export function CompactionDivider({ item }: CompactionDividerProps) {
	const [open, setOpen] = useState(false);
	const { report } = item;
	const hasDetails = item.summary.trim().length > 0 || report !== undefined;
	const label = (
		<span className="compaction-divider-label">
			<span>{t("chat:compactionDivider.label")}</span>
			{item.compactedMessages > 0 ? (
				<span className="text-ink-muted">
					{t("chat:compactionDivider.messages", { count: item.compactedMessages })}
				</span>
			) : null}
		</span>
	);
	return (
		<div
			className="compaction-divider"
			data-item-id={item.id}
			data-history-index={item.historyIndex}
			data-testid="compaction-divider"
		>
			<div className="compaction-divider-head">
				{hasDetails ? (
					<Button
						variant="ghost"
						size="sm"
						longLabel="wrap"
						iconEnd={open ? "chevron-down" : "chevron-right"}
						aria-expanded={open}
						onClick={() => setOpen(!open)}
					>
						{label}
					</Button>
				) : (
					<span className="an-type-caption">{label}</span>
				)}
			</div>
			{open ? (
				<div className="compaction-divider-body">
					<p>{t(item.legacy ? "chat:compactionDivider.legacyNote" : "chat:compactionDivider.note")}</p>
					<Prose size="sm" data-testid="compaction-summary">
						<Markdown text={item.summary} />
					</Prose>
					{report ? <KeyValue items={reportFacts(report)} /> : null}
					{report?.settingsHint ? <p>{report.settingsHint}</p> : null}
				</div>
			) : null}
		</div>
	);
}
