// ── What a compaction did, in the thread ─────────────────────

import type { VNode } from "preact";
import { KeyValue, type KeyValueItem } from "../../components/ui/KeyValue";
import { formatCompact, formatNumber, formatPercent } from "../../format";
import { t, useTranslation } from "../../i18n";
import { addThreadCard, Facts, Note, ThreadCard } from "./thread-card";

interface CompactCardData {
	mode?: string;
	messageCount?: number;
	totalTokens?: number;
	estimatedNextInputTokens?: number;
	contextWindow?: number;
	contextWindowKnown?: boolean;
	compactionTotalTokens?: number;
	compactionInputTokens?: number;
	compactionOutputTokens?: number;
	/** Present, in English, unless the configuration asks not to repeat where this is set. */
	settingsHint?: string;
	fallbackReason?: string;
	summaryModel?: string;
}

const MODE_LABELS: Record<string, string> = {
	deterministic: "chat:page.compaction.deterministic",
	recency_preserving: "chat:page.compaction.recency",
	structured: "chat:page.compaction.structured",
	llm_replace: "chat:page.compaction.llmReplace",
};

function modeLabel(mode: string): string {
	return MODE_LABELS[mode] ? t(MODE_LABELS[mode]) : mode;
}

function strategyFacts(data: CompactCardData, mode: string): KeyValueItem[] {
	const facts: KeyValueItem[] = [{ label: t("chat:ctx.row.mode"), value: modeLabel(mode) }];
	if (data.summaryModel) facts.push({ label: t("chat:page.summaryModel"), value: data.summaryModel });
	if (data.fallbackReason) facts.push({ label: t("chat:context.compactFallback"), value: data.fallbackReason });
	const total = data.compactionTotalTokens || 0;
	if (total > 0) {
		const used = t("chat:page.tokensInOut", {
			total: formatCompact(total),
			input: formatCompact(data.compactionInputTokens || 0),
			output: formatCompact(data.compactionOutputTokens || 0),
		});
		facts.push({ label: t("chat:page.tokensUsed"), value: used });
	} else if (!data.summaryModel) {
		facts.push({ label: t("chat:page.tokensUsed"), value: t("chat:page.noLlmCall") });
	}
	return facts;
}

function beforeFacts(data: CompactCardData): KeyValueItem[] {
	const { totalTokens, estimatedNextInputTokens, contextWindow } = data;
	const facts: KeyValueItem[] = [{ label: t("chat:ctx.row.messages"), value: formatNumber(data.messageCount || 0) }];
	if (totalTokens) facts.push({ label: t("chat:slash.totalTokens"), value: formatCompact(totalTokens) });
	if (estimatedNextInputTokens) {
		facts.push({ label: t("chat:ctx.nextInput"), value: formatCompact(estimatedNextInputTokens) });
	}
	const usage = t("chat:page.contextUsage");
	if (data.contextWindowKnown === false) {
		facts.push({ label: usage, value: t("common:labels.contextUnknown") });
	} else if (contextWindow) {
		const pct = formatPercent((estimatedNextInputTokens || totalTokens || 0) / contextWindow);
		facts.push({ label: usage, value: t("chat:ctx.pctOf", { pct, total: formatCompact(contextWindow) }) });
	}
	return facts;
}

function afterFacts(mode: string | undefined): KeyValueItem[] {
	const status = t("chat:ctx.row.status");
	const replacesAll = !mode || mode === "deterministic" || mode === "llm_replace";
	if (!replacesAll) return [{ label: status, value: t("chat:page.headTail") }];
	return [
		{ label: t("chat:ctx.row.messages"), value: t("chat:page.oneSummary") },
		{ label: status, value: t("chat:page.replaced") },
	];
}

function CompactCard({ data }: { data: CompactCardData }): VNode {
	const { t: chatT } = useTranslation("chat");
	return (
		<ThreadCard icon="shrink" title={chatT("page.compacted")} data-testid="compact-card">
			{data.mode ? (
				<Facts title={chatT("page.strategy")}>
					<KeyValue items={strategyFacts(data, data.mode)} />
				</Facts>
			) : null}
			<Facts title={chatT("page.before")}>
				<KeyValue items={beforeFacts(data)} />
			</Facts>
			<Facts title={chatT("page.after")}>
				<KeyValue items={afterFacts(data.mode)} />
			</Facts>
			{data.settingsHint ? (
				<Facts title={t("common:actions.configure")}>
					<Note>{chatT("page.compaction.settingsHint")}</Note>
				</Facts>
			) : null}
		</ThreadCard>
	);
}

export function renderCompactCard(data: CompactCardData): void {
	addThreadCard(<CompactCard data={data} />);
}
