// ── Quota wait status at the end of the thread ───────────────
//
// Shown instead of the working timer while the active session's run waits
// for a provider quota to reset; the server resumes it on its own.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { sendRpc } from "../../helpers";
import { useTranslation } from "../../i18n";
import { sessionStore } from "../../stores/session-store";
import { quotaWaitStatusText } from "./quota-wait";

const TICK_MS = 15_000;

export function QuotaWaitStatus(): VNode | null {
	const { t } = useTranslation("chat");
	const session = sessionStore.activeSession.value;
	const wait = session?.quotaWait.value ?? null;
	const [now, setNow] = useState(Date.now());
	const [cancelling, setCancelling] = useState(false);

	useEffect(() => {
		setCancelling(false);
		setNow(Date.now());
		if (!wait) return;
		const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
		return () => window.clearInterval(timer);
	}, [wait]);

	if (!(session && wait) || session.replying.value) return null;
	const parked = session;

	function cancel(): void {
		setCancelling(true);
		sendRpc<{ cancelled?: boolean }>("chat.cancel_quota_wait", { sessionKey: parked.key }).then((res) => {
			if (!res?.ok) {
				setCancelling(false);
				return;
			}
			// Nothing was waiting any more (the run resumed meanwhile): drop the stale state.
			if (!res.payload?.cancelled) parked.quotaWait.value = null;
		});
	}

	return (
		<span className="an-quota-wait" role="status" data-testid="quota-wait-status">
			<span className="icon icon-sm icon-clock" aria-hidden="true" />
			<span className="an-quota-wait-text">{quotaWaitStatusText(wait, now)}</span>
			<button
				type="button"
				className="provider-btn provider-btn-secondary an-quota-wait-cancel"
				disabled={cancelling}
				onClick={cancel}
			>
				{t("quotaWait.cancel")}
			</button>
		</span>
	);
}
