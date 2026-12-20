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
				chatAddErrorMsg(withReason(t("quotaWait.cancelFailed"), res?.error));
				return;
			}
			// Nothing was waiting any more (the run resumed meanwhile): drop the stale state.
			if (!res.payload?.cancelled) setSessionQuotaWait(parked.key, null);
		});
	}

	return (
		<span className="quota-wait-row" role="status" data-testid="quota-wait-status">
			<Icon name="clock" className="quota-wait-row__icon" />
			<span className="quota-wait-row__text">{quotaWaitStatusText(wait, now)}</span>
			<Button size="sm" disabled={cancelling} onClick={cancel}>
				{t("quotaWait.cancel")}
			</Button>
		</span>
	);
}
