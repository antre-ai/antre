// ── "Reply ready" notices: tab count and toasts ─────────────

import { t } from "../../i18n";
import { switchSession } from "../../sessions";
import { sessionStore } from "../../stores/session-store";
import { countHiddenReply } from "../../tab-status";
import { showToast } from "../../ui";

/** Note a reply that finished; toasts when it belongs to a background session the user ran from here. */
export function noteReplyFinished(sessionKey: string, wasReplying: boolean): void {
	countHiddenReply();
	if (sessionKey === sessionStore.activeSessionKey.value) return;
	const session = sessionStore.getByKey(sessionKey);
	// Channel and cron sessions finish on their own schedule; a toast for each would be noise.
	if (!(session && wasReplying) || session.channelBinding || sessionKey.startsWith("cron:")) return;
	showToast(t("chat:notify.finished", { session: session.label || sessionKey }), "info", {
		action: { label: t("chat:notify.open"), onClick: () => switchSession(sessionKey) },
	});
}
