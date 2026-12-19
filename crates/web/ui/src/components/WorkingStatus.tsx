import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { formatDuration } from "../format";
import { t } from "../i18n";
import { sessionHasPendingApproval } from "../stores/approval-store";
import { sessionHasPendingQuestion } from "../stores/question-store";
import { sessionStore } from "../stores/session-store";
import { StatusDot } from "./ui/Badge";

const SECOND_MS = 1000;

/** What the run waits for from the user, if it waits. */
function awaitedFromUser(sessionKey: string): string | null {
	if (sessionHasPendingApproval(sessionKey)) return t("chat:awaitingApproval");
	if (sessionHasPendingQuestion(sessionKey)) return t("chat:awaitingAnswer");
	return null;
}

interface WorkingStatusProps {
	/** What the agent does now, when more is known than that it works. */
	step?: string;
}

/** "Working · 1m 12s", the one sign in the thread that the agent of the open session is at work. */
export function WorkingStatus({ step }: WorkingStatusProps): VNode | null {
	const sessionKey = sessionStore.activeSessionKey.value;
	const working = (sessionStore.activeSession.value?.replying.value ?? false) || step !== undefined;
	const [since, setSince] = useState<number | null>(null);
	const [now, setNow] = useState(Date.now());

	// The server does not send the run's start time, so the timer starts when
	// this client sees the run (a reload mid-run restarts it).
	useEffect(() => {
		const start = working ? Date.now() : null;
		setSince(start);
		setNow(Date.now());
	}, [working, sessionKey]);

	useEffect(() => {
		if (since === null) return;
		const timer = window.setInterval(() => setNow(Date.now()), SECOND_MS);
		return () => window.clearInterval(timer);
	}, [since]);

	if (!working) return null;
	const awaited = awaitedFromUser(sessionKey);
	if (awaited) {
		return (
			<span
				className="thread-working inline-flex items-center gap-2 text-xs font-medium text-ink-muted"
				data-testid="working-status"
			>
				<StatusDot />
				<span role="status">{awaited}</span>
			</span>
		);
	}
	const seconds = since === null ? 0 : Math.floor((now - since) / SECOND_MS);
	return (
		<span className="an-working thread-working" data-testid="working-status">
			<StatusDot tone="agent" live />
			<span>
				<span role="status">{step ?? t("chat:working")}</span>
				{" · "}
				<span role="timer">{formatDuration(Math.max(1, seconds) * SECOND_MS)}</span>
			</span>
		</span>
	);
}
