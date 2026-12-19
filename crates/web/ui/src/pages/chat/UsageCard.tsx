// ── /cost and /usage card ────────────────────────────────────
//
// Tokens and cost of the current session (priced from the models.dev
// catalog by `usage.cost`), and the plan or rate limits providers reported,
// with when they reset.

import type { VNode } from "preact";
import { KeyValue } from "../../components/ui/KeyValue";
import { List, ListRow } from "../../components/ui/List";
import { formatCompact, formatCurrency, formatDateTime, formatNumber } from "../../format";
import { t, useTranslation } from "../../i18n";
import { providerWithAccount } from "../../stores/account-store";
import { addThreadCard, Facts, Note, ThreadCard } from "./thread-card";

interface TokenCountsData {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

interface ModelUsageData {
	provider: string;
	model: string;
	turns: number;
	tokens: TokenCountsData;
	cost: number | null;
}

interface PlanLimitData {
	provider: string;
	accountId?: string;
	accountLabel?: string;
	kind: "quota" | "rateLimit";
	window: string | null;
	resetsAtMs: number | null;
	reportedAtMs: number;
	message: string;
}

export interface UsageData {
	currency: string;
	totalCost: number;
	tokens: TokenCountsData;
	turns: number;
	unpricedTurns: number;
	models: ModelUsageData[];
	limits?: PlanLimitData[];
}

/** "in 2h 5m" until `atMs`, or "now" once it passed. */
function formatResetIn(atMs: number, nowMs: number): string {
	const minutes = Math.max(0, Math.round((atMs - nowMs) / 60_000));
	if (minutes === 0) return t("chat:usage.resetNow");
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor((minutes % 1440) / 60);
	const mins = minutes % 60;
	const parts: string[] = [];
	if (days) parts.push(`${days}d`);
	if (hours) parts.push(`${hours}h`);
	if (mins && !days) parts.push(`${mins}m`);
	return t("chat:usage.resetIn", { duration: parts.join(" ") });
}

function tokenSummary(tokens: TokenCountsData): string {
	const parts = [
		t("chat:usage.inputTokens", { count: formatCompact(tokens.input) }),
		t("chat:usage.outputTokens", { count: formatCompact(tokens.output) }),
	];
	if (tokens.cacheRead) parts.push(t("chat:usage.cacheReadTokens", { count: formatCompact(tokens.cacheRead) }));
	if (tokens.cacheWrite) parts.push(t("chat:usage.cacheWriteTokens", { count: formatCompact(tokens.cacheWrite) }));
	return parts.join(" · ");
}

function limitKind({ kind, window }: PlanLimitData): string {
	if (kind !== "quota") return t("chat:usage.rateLimit");
	return t("chat:usage.quota", { window: window ? t(`chat:usage.window.${window}`) : "" }).trim();
}

function limitReset(resetsAtMs: number | null, nowMs: number): string {
	if (resetsAtMs === null) return t("chat:usage.resetUnknown");
	return `${formatResetIn(resetsAtMs, nowMs)} (${formatDateTime(resetsAtMs)})`;
}

interface UsageCardProps {
	data: UsageData;
	nowMs?: number;
}

function UsageCard({ data, nowMs = Date.now() }: UsageCardProps): VNode {
	const { t: chatT } = useTranslation("chat");
	const limits = data.limits ?? [];
	return (
		<ThreadCard icon="activity" title={chatT("usage.title")} data-testid="usage-card">
			<Facts title={t("chat:usage.sessionTitle")}>
				<KeyValue
					items={[
						{ label: t("chat:usage.cost"), value: formatCurrency(data.totalCost, data.currency) },
						{ label: t("chat:usage.tokens"), value: tokenSummary(data.tokens) },
						{ label: t("chat:usage.turns"), value: formatNumber(data.turns) },
					]}
				/>
				{data.unpricedTurns > 0 ? <Note>{t("chat:usage.unpriced", { count: data.unpricedTurns })}</Note> : null}
			</Facts>
			{data.models.length > 0 ? (
				<Facts title={t("chat:usage.byModel")}>
					<List label={t("chat:usage.byModel")}>
						{data.models.map(({ provider, model, cost, tokens }) => (
							<ListRow
								key={`${provider}::${model}`}
								data-testid="usage-model"
								title={<span className="an-mono">{`${provider}::${model}`}</span>}
								meta={`${cost === null ? t("chat:usage.noPrice") : formatCurrency(cost, data.currency)} · ${tokenSummary(tokens)}`}
							/>
						))}
					</List>
				</Facts>
			) : null}
			<Facts title={t("chat:usage.limitsTitle")}>
				{limits.length > 0 ? (
					<List label={t("chat:usage.limitsTitle")}>
						{limits.map((limit) => (
							<ListRow
								key={`${limit.provider}:${limit.accountId}:${limit.kind}:${limit.window}`}
								data-testid="usage-limit"
								title={providerWithAccount(limit.provider, { id: limit.accountId, label: limit.accountLabel })}
								meta={`${limitKind(limit)} — ${limitReset(limit.resetsAtMs, nowMs)}`}
								error={limit.message}
							/>
						))}
					</List>
				) : (
					<Note>{t("chat:usage.noLimits")}</Note>
				)}
			</Facts>
		</ThreadCard>
	);
}

export function showUsageCard(data: UsageData): void {
	addThreadCard(<UsageCard data={data} />);
}
