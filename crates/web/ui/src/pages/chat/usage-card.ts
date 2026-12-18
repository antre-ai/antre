// ── /cost and /usage card ────────────────────────────────────
//
// Tokens and cost of the current session (priced from the models.dev
// catalog by `usage.cost`), and the plan or rate limits providers reported,
// with when they reset.

import { smartScrollToBottom } from "../../chat-ui";
import { formatTokens } from "../../helpers";
import { t } from "../../i18n";
import * as S from "../../state";
import { providerWithAccount } from "../../stores/account-store";
import { ctxEl, ctxRow, ctxSection } from "./context-card";
import { slashInjectStyles } from "./slash-commands";
import { appendNode } from "./transcript/actions";

export interface TokenCountsData {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

export interface ModelUsageData {
	provider: string;
	model: string;
	turns: number;
	tokens: TokenCountsData;
	cost: number | null;
}

export interface PlanLimitData {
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

export function formatCost(amount: number, currency: string): string {
	const digits = amount > 0 && amount < 0.01 ? 4 : 2;
	return `${currency === "USD" ? "$" : `${currency} `}${amount.toFixed(digits)}`;
}

/** "in 2h 5m" until `atMs`, or "now" once it passed. */
export function formatResetIn(atMs: number, nowMs: number): string {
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
		t("chat:usage.inputTokens", { count: formatTokens(tokens.input) }),
		t("chat:usage.outputTokens", { count: formatTokens(tokens.output) }),
	];
	if (tokens.cacheRead) parts.push(t("chat:usage.cacheReadTokens", { count: formatTokens(tokens.cacheRead) }));
	if (tokens.cacheWrite) parts.push(t("chat:usage.cacheWriteTokens", { count: formatTokens(tokens.cacheWrite) }));
	return parts.join(" · ");
}

function renderLimits(card: HTMLElement, limits: PlanLimitData[], nowMs: number): void {
	const sec = ctxSection(t("chat:usage.limitsTitle"));
	if (limits.length === 0) {
		sec.appendChild(ctxEl("div", "ctx-empty", t("chat:usage.noLimits")));
		card.appendChild(sec);
		return;
	}
	for (const limit of limits) {
		const kind =
			limit.kind === "quota"
				? t("chat:usage.quota", { window: limit.window ? t(`chat:usage.window.${limit.window}`) : "" }).trim()
				: t("chat:usage.rateLimit");
		const reset =
			limit.resetsAtMs === null
				? t("chat:usage.resetUnknown")
				: `${formatResetIn(limit.resetsAtMs, nowMs)} (${new Date(limit.resetsAtMs).toLocaleString()})`;
		const account = { id: limit.accountId, label: limit.accountLabel };
		const row = ctxRow(providerWithAccount(limit.provider, account), `${kind} — ${reset}`);
		row.dataset.testid = "usage-limit";
		row.title = limit.message;
		sec.appendChild(row);
	}
	card.appendChild(sec);
}

export function renderUsageCard(data: UsageData, nowMs: number = Date.now()): HTMLElement {
	slashInjectStyles();
	const card = ctxEl("div", "ctx-card");
	card.dataset.testid = "usage-card";
	const header = ctxEl("div", "ctx-header");
	header.appendChild(ctxEl("span", "ctx-header-title", t("chat:usage.title")));
	card.appendChild(header);

	const total = ctxSection(t("chat:usage.sessionTitle"));
	total.appendChild(ctxRow(t("chat:usage.cost"), formatCost(data.totalCost, data.currency), true));
	total.appendChild(ctxRow(t("chat:usage.tokens"), tokenSummary(data.tokens), true));
	total.appendChild(ctxRow(t("chat:usage.turns"), String(data.turns), true));
	if (data.unpricedTurns > 0) {
		total.appendChild(ctxEl("div", "ctx-empty", t("chat:usage.unpriced", { count: data.unpricedTurns })));
	}
	card.appendChild(total);

	if (data.models.length > 0) {
		const models = ctxSection(t("chat:usage.byModel"));
		for (const usage of data.models) {
			const cost = usage.cost === null ? t("chat:usage.noPrice") : formatCost(usage.cost, data.currency);
			const row = ctxRow(`${usage.provider}::${usage.model}`, `${cost} · ${tokenSummary(usage.tokens)}`, true);
			row.dataset.testid = "usage-model";
			models.appendChild(row);
		}
		card.appendChild(models);
	}

	renderLimits(card, data.limits ?? [], nowMs);
	return card;
}

export function showUsageCard(data: UsageData): void {
	if (!S.chatMsgBox) return;
	appendNode(renderUsageCard(data));
	smartScrollToBottom();
}
