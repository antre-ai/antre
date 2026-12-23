// ── Quota wait status at the end of the thread ───────────────
//
// Shown instead of the working timer while the active session's run waits
// for a provider quota to reset; the server resumes it on its own.

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { chatAddErrorMsg } from "../../chat-ui";
import { Button } from "../../components/ui/Button";
import { Icon } from "../../components/ui/Icon";
import { sendRpc } from "../../helpers";
import { useTranslation } from "../../i18n";
import { withReason } from "../../refusal";
import { setSessionQuotaWait } from "../../sessions";
import { sessionDisplayName } from "../../sessions/session-label";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { keepFocusAfter } from "./keep-focus-after";
import { quotaWaitStatusText } from "./quota-wait";

const TICK_MS = 15_000;

export function QuotaWaitStatus(): VNode | null {
	const { t } = useTranslation("chat");
	const session = sessionStore.activeSession.value;
	const wait = session?.quotaWait.value ?? null;
	const [now, setNow] = useState(Date.now());
	const [cancelling, setCancelling] = useState(false);
	const [retrying, setRetrying] = useState(false);

	useEffect(() => {
		setCancelling(false);
		setRetrying(false);
		setNow(Date.now());
		if (!wait) return;
		const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
		return () => window.clearInterval(timer);
	}, [wait]);

	if (!(session && wait) || session.replying.value) return null;
	const parked = session;
	const counting = wait.nextAttemptAt > now;

	async function cancel(): Promise<void> {
		setCancelling(true);
		const res = await sendRpc<{ cancelled?: boolean }>("chat.cancel_quota_wait", { sessionKey: parked.key });
		if (res.ok) {
			// Nothing was waiting any more (the run resumed meanwhile): drop the stale state.
			if (!res.payload?.cancelled) setSessionQuotaWait(parked.key, null);
		} else if (sessionStore.activeSessionKey.value === parked.key) {
			setCancelling(false);
			chatAddErrorMsg(withReason(t("quotaWait.cancelFailed"), res.error));
		} else {
			const failed = t("quotaWait.cancelFailedIn", { session: sessionDisplayName(parked) });
			showToast(withReason(failed, res.error), "error");
		}
	}

	async function retry(): Promise<void> {
		setRetrying(true);
		const res = await sendRpc<{ retrying?: boolean }>("chat.retry_quota_wait", { sessionKey: parked.key });
		if (res.ok) {
			if (!res.payload?.retrying) setSessionQuotaWait(parked.key, null);
			return;
		}
		setRetrying(false);
		chatAddErrorMsg(withReason(t("quotaWait.retryFailed"), res.error));
	}

	return (
		<span className="quota-wait-row" role="status" data-testid="quota-wait-status">
			<Icon name="clock" className="quota-wait-row__icon" />
			{/* The minutes that are left change on their own: only the end of the wait is news. */}
			<span key={String(counting)} aria-live={counting ? "off" : undefined} className="quota-wait-row__text">
				{quotaWaitStatusText(wait, now)}
			</span>
			<Button size="sm" icon="refresh" busy={retrying} disabled={cancelling} onClick={() => void keepFocusAfter(retry)}>
				{t("quotaWait.retry")}
			</Button>
			<Button size="sm" disabled={cancelling || retrying} onClick={() => void keepFocusAfter(cancel)}>
				{t("quotaWait.cancel")}
			</Button>
		</span>
	);
}
