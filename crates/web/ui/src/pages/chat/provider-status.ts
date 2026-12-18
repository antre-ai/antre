// ── Provider refusals and stuck sessions, as chat notices ───
//
// When a provider refuses a request (quota used up, rate limit, no credit)
// the failover chain moves to the next one. The server reports each refusal
// as a `provider_failover` chat event; the chat shows it as a notice so a
// reply that takes long is explained, and the thinking line says which
// provider is tried next.

import { t } from "../../i18n";
import { providerWithAccount } from "../../stores/account-store";
import type { AccountRef } from "../../types/account";
import type { ProviderReason } from "../../types/session";
import type { ChatPayload } from "../../types/ws-events";

export type Refusal = ProviderReason["reason"];

export interface FailoverPayload extends Omit<ChatPayload, "reason"> {
	reason?: Refusal;
	resetsAt?: number | null;
	detail?: string;
	next?: { provider: string; model: string; account?: AccountRef | null } | null;
	attempt?: number;
	total?: number;
}

/** A reset time as the user reads it: the hour today, the date otherwise. */
export function formatResetTime(ms: number, now: Date = new Date()): string {
	const at = new Date(ms);
	const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	if (at.toDateString() === now.toDateString()) return time;
	return `${at.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

function refusalText(p: Pick<FailoverPayload, "reason" | "resetsAt" | "retryAfterMs">): string {
	switch (p.reason) {
		case "quota_exhausted":
			return p.resetsAt
				? t("chat:providerStatus.quotaUntil", { time: formatResetTime(p.resetsAt) })
				: t("chat:providerStatus.quota");
		case "rate_limited":
			return p.retryAfterMs
				? t("chat:providerStatus.rateLimitedFor", { seconds: Math.max(1, Math.ceil(p.retryAfterMs / 1000)) })
				: t("chat:providerStatus.rateLimited");
		case "billing":
			return t("chat:providerStatus.billing");
		case "auth":
			return t("chat:providerStatus.auth");
		case "unavailable":
			return t("chat:providerStatus.unavailable");
		default:
			return t("chat:providerStatus.error");
	}
}

/** What the reasons listed after an error say: the problems to fix, or every provider's failure. */
export type ReasonsKind = "toFix" | "others" | "all";

/** " To fix: openai: key refused." after an error's text, or nothing without reasons. */
export function reasonsText(kind: ReasonsKind, reasons: ProviderReason[] | undefined): string {
	if (!reasons?.length) return "";
	const list = reasons
		.map((r) =>
			t("errors:chat.reasons.item", { provider: providerWithAccount(r.provider, r.account), reason: refusalText(r) }),
		)
		.join(t("errors:chat.reasons.separator"));
	return ` ${t(`errors:chat.reasons.${kind}`, { list })}`;
}

/** "zai-code refused: quota used up until 18:00. Trying kimi-code (1 of 3 refused)." */
export function failoverNoticeText(p: FailoverPayload): string {
	const refused = t("chat:providerStatus.refused", {
		provider: p.provider ? providerWithAccount(p.provider, p.account) : p.model || "?",
		reason: refusalText(p),
	});
	const next = p.next
		? t("chat:providerStatus.trying", {
				provider: providerWithAccount(p.next.provider, p.next.account),
				refused: p.attempt ?? 1,
				total: p.total ?? 1,
			})
		: t("chat:providerStatus.noneLeft");
	return `${refused} ${next}`;
}

/** The short line under the thinking indicator while the next provider answers. */
export function failoverThinkingText(p: FailoverPayload): string {
	return p.next
		? t("chat:providerStatus.thinking", {
				provider: providerWithAccount(p.next.provider, p.next.account),
				refused: p.attempt ?? 1,
				total: p.total ?? 1,
			})
		: t("chat:providerStatus.noneLeft");
}
