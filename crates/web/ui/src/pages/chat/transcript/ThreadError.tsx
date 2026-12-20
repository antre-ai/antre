// ── Errors in the thread ────────────────────────────────────

import { useEffect, useState } from "preact/hooks";
import { Button } from "../../../components/ui/Button";
import { RetryNotice } from "../../../components/ui/Failures";
import { Notice } from "../../../components/ui/Notice";
import { formatDuration } from "../../../format";
import { useTranslation } from "../../../i18n";
import { withReason } from "../../../refusal";
import { olderHistoryFailures, retryOlderHistory } from "../../../sessions/session-history";
import * as S from "../../../state";
import { providerWithAccount } from "../../../stores/account-store";
import { sendChat } from "../chat-send";
import { keepFocusAfter } from "../keep-focus-after";
import type { ErrorAction, ErrorItem } from "./model";

const MINUTE_MS = 60_000;
const TICK_MS = 1000;

/** "Resets in 2h 10m", then that the limit should be gone. */
function ResetCountdown({ resetsAt }: { resetsAt: number }) {
	const { t } = useTranslation("errors");
	const [now, setNow] = useState(Date.now);
	const left = resetsAt - now;
	const over = left <= 0;
	useEffect(() => {
		if (over) return;
		const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
		return () => window.clearInterval(timer);
	}, [over]);
	if (over) return <div className="text-state-ok">{t("countdown.resetReady")}</div>;
	const time = formatDuration(Math.ceil(left / MINUTE_MS) * MINUTE_MS);
	// The notice is an alert: without this, a screen reader would read it again each minute.
	return (
		<div key="counting" aria-live="off" className="text-ink-muted">
			{t("countdown.resetsIn", { time })}
		</div>
	);
}

/** Sends the message that asks the agent to go on, through the composer. */
function ContinueButton() {
	const { t } = useTranslation("errors");
	const [sent, setSent] = useState(false);
	const resume = () => {
		if (!S.chatInput) return;
		setSent(true);
		(S.chatInput as HTMLTextAreaElement).value = t("chat.continueMessage");
		sendChat();
	};
	return (
		<Button size="sm" disabled={sent} onClick={() => void keepFocusAfter(resume)}>
			{sent ? t("chat.continuing") : t("chat.continue")}
		</Button>
	);
}

/** A run that failed: what happened, on which provider, until when, and how to go on. */
export function ThreadError({ item }: { item: ErrorItem }) {
	const { t } = useTranslation("chat");
	const { title, detail, provider, account, resetsAt, canContinue } = item;
	const more = !!(detail || provider || resetsAt);
	return (
		<Notice
			// Continue stays beside the text, on a phone too.
			compact={canContinue || !more}
			tone="error"
			title={title}
			actions={canContinue ? <ContinueButton /> : undefined}
			data-item-id={item.id}
			data-testid="thread-error"
		>
			{more ? (
				<>
					{detail ? <div>{detail}</div> : null}
					{provider ? (
						<div className="text-ink-muted">
							{t("ui.provider", { provider: providerWithAccount(provider, account) })}
						</div>
					) : null}
					{resetsAt ? <ResetCountdown resetsAt={resetsAt} /> : null}
				</>
			) : null}
		</Notice>
	);
}

/** At the top of the thread, where the older messages would be. */
export function OlderMessagesFailure({ sessionKey }: { sessionKey: string }) {
	const { t } = useTranslation("chat");
	const failure = olderHistoryFailures.value.get(sessionKey);
	if (!failure) return null;
	return (
		<RetryNotice
			compact
			retrying={failure.retrying}
			onRetry={() => void keepFocusAfter(() => retryOlderHistory(sessionKey))}
		>
			{withReason(t("session.olderFailed"), failure.cause)}
		</RetryNotice>
	);
}

interface ErrorLineProps {
	text: string;
	details?: string;
	action?: ErrorAction;
	itemId?: string;
}

/** An error that is one sentence: a message refused, a command that failed. */
export function ErrorLine({ text, details, action, itemId }: ErrorLineProps) {
	return (
		<Notice
			compact={!details}
			tone="error"
			details={details}
			actions={
				action ? (
					<Button size="sm" onClick={() => void keepFocusAfter(action.run)}>
						{action.label}
					</Button>
				) : undefined
			}
			data-item-id={itemId}
			data-testid="thread-error"
		>
			{text}
		</Notice>
	);
}
