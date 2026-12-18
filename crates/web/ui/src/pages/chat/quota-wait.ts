// ── Quota waits: the wording of a run parked until a provider quota resets ─

import { t } from "../../i18n";
import type { QuotaWaitInfo } from "../../types/session";
import { formatResetTime } from "./provider-status";

/** "42 min", "1 h 05", or "under a minute" until `resetsAt`. */
export function formatRemaining(ms: number): string {
	const mins = Math.ceil(ms / 60_000);
	if (mins <= 1) return t("chat:quotaWait.underMinute");
	if (mins < 60) return t("chat:quotaWait.minutes", { count: mins });
	const hours = Math.floor(mins / 60);
	return t("chat:quotaWait.hours", { hours, minutes: String(mins % 60).padStart(2, "0") });
}

function providerName(wait: QuotaWaitInfo): string {
	return wait.provider || t("chat:quotaWait.unknownProvider");
}

/** "Kimi quota used up — resuming automatically at 14:30 (in 42 min)". */
export function quotaWaitStatusText(wait: QuotaWaitInfo, now: number = Date.now()): string {
	const remaining = wait.resetsAt - now;
	if (remaining <= 0) return t("chat:quotaWait.resuming", { provider: providerName(wait) });
	return t("chat:quotaWait.status", {
		provider: providerName(wait),
		time: formatResetTime(wait.resetsAt, new Date(now)),
		remaining: formatRemaining(remaining),
	});
}

/** The sidebar row's tooltip: "Kimi quota used up — resumes at 14:30". */
export function quotaWaitShortText(wait: QuotaWaitInfo, now: number = Date.now()): string {
	return t("chat:quotaWait.short", {
		provider: providerName(wait),
		time: formatResetTime(wait.resetsAt, new Date(now)),
	});
}
