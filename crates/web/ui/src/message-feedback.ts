// ── Thumbs up/down on a reply ───────────────────────────────
//
// Sends a "user-feedback" score for the trace that produced the reply.

import { callRpc, sendRpc } from "./helpers";
import { t } from "./i18n";

export type FeedbackSignal = "positive" | "negative";

interface FeedbackStatus {
	enabled: boolean;
	instrumentation_active: boolean;
	retention_days: number;
}

let available: Promise<boolean> | null = null;

/** Whether scores are collected, asked once per page load: a thumb that goes nowhere is worse than no thumb. */
export function feedbackAvailable(): Promise<boolean> {
	available ??= sendRpc<FeedbackStatus>("feedback.status", {}).then(
		(result) => !!(result?.ok && result.payload?.enabled && result.payload.instrumentation_active),
	);
	return available;
}

/** Record or withdraw (`null`) an opinion. Throws why it was not kept. */
export async function sendFeedback(sessionKey: string, runId: string, signal: FeedbackSignal | null): Promise<void> {
	const { ok, outcome } = await callRpc<{ ok?: boolean; outcome?: string }>("feedback.submit", {
		sessionKey,
		messageId: runId,
		signal: signal ?? "clear",
	});
	if (ok) return;
	switch (outcome) {
		case "unknown_message":
			throw new Error(t("chat:feedback.tooOld"));
		case "disabled":
			throw new Error(t("chat:feedback.off"));
		default:
			throw new Error(t("common:errors.unknown"));
	}
}
