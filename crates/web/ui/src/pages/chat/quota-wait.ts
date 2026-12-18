// ── Quota waits: the wording of a run parked until a provider quota resets ─

import { t } from "../../i18n";
import type { QuotaWaitInfo } from "../../types/session";
import { formatResetTime, reasonsText } from "./provider-status";

/** "42 min", "1 h 05", or "under a minute". */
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

type WaitKind = "reset" | "unknown" | "sooner";

/** Whether the next attempt is the reset, or a try with the reset unknown or still to come. */
function waitKind(wait: QuotaWaitInfo): WaitKind {
	if (wait.resetsAt === null) return "unknown";
	return wait.nextAttemptAt < wait.resetsAt ? "sooner" : "reset";
}

const STATUS_KEYS: Record<WaitKind, string> = {
	reset: "chat:quotaWait.status",
	unknown: "chat:quotaWait.statusUnknown",
	sooner: "chat:quotaWait.statusSooner",
};

const SHORT_KEYS: Record<WaitKind, string> = {
	reset: "chat:quotaWait.short",
	unknown: "chat:quotaWait.shortUnknown",
	sooner: "chat:quotaWait.shortSooner",
};

const CARD_KEYS: Record<WaitKind, string> = {
	reset: "errors:chat.quotaWait.detail",
	unknown: "errors:chat.quotaWait.nextAttempt",
	sooner: "errors:chat.quotaWait.nextSooner",
};

/**
 * "Kimi quota used up — resuming automatically at 14:30 (in 42 min)", or only
 * the next attempt when it is not the reset.
 */
export function quotaWaitStatusText(wait: QuotaWaitInfo, now: number = Date.now()): string {
	const kind = waitKind(wait);
	const remaining = wait.nextAttemptAt - now;
	if (remaining <= 0) {
		return t(kind === "reset" ? "chat:quotaWait.resuming" : "chat:quotaWait.retrying", {
			provider: providerName(wait),
		});
	}
	return t(STATUS_KEYS[kind], {
		provider: providerName(wait),
		time: formatResetTime(wait.nextAttemptAt, new Date(now)),
		remaining: formatRemaining(remaining),
	});
}

/** The sidebar row's tooltip: "Kimi quota used up — resumes at 14:30". */
export function quotaWaitShortText(wait: QuotaWaitInfo, now: number = Date.now()): string {
	return t(SHORT_KEYS[waitKind(wait)], {
		provider: providerName(wait),
		time: formatResetTime(wait.nextAttemptAt, new Date(now)),
	});
}

/** The text of the card put back in the thread after a reload. */
export function quotaWaitCardText(wait: QuotaWaitInfo): string {
	const text = t(CARD_KEYS[waitKind(wait)], { time: formatResetTime(wait.nextAttemptAt) });
	return text + reasonsText("toFix", wait.reasons);
}
