import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { t } from "../i18n";
import { sessionStore } from "../stores/session-store";

interface WorkingStatusProps {
	/** Prefix the timer with "Working", as the phone header does. */
	withLabel?: boolean;
	className?: string;
}

export function formatWorkingTime(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const hours = Math.floor(total / 3600);
	const mins = Math.floor((total % 3600) / 60);
	const secs = total % 60;
	if (hours > 0) return `${hours}h ${mins}m`;
	if (mins > 0) return `${mins}m ${secs}s`;
	return `${secs}s`;
}

/** Live "Working · 1m 12s" while the active session's agent is replying. */
export function WorkingStatus({ withLabel = false, className = "" }: WorkingStatusProps): VNode | null {
	const sessionKey = sessionStore.activeSessionKey.value;
	const replying = sessionStore.activeSession.value?.replying.value ?? false;
	const [since, setSince] = useState<number | null>(null);
	const [now, setNow] = useState(Date.now());

	// The server does not send the run's start time, so the timer starts when
	// this client sees the run (a reload mid-run restarts it).
	useEffect(() => {
		const start = replying ? Date.now() : null;
		setSince(start);
		setNow(Date.now());
	}, [replying, sessionKey]);

	useEffect(() => {
		if (since === null) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [since]);

	if (!replying || since === null) return null;
	const elapsed = formatWorkingTime(now - since);
	return (
		<span className={`an-working ${className}`} role="status" data-testid="working-status">
			<span className="an-dot an-dot--live" aria-hidden="true" />
			{withLabel ? t("chat:working", { elapsed }) : elapsed}
		</span>
	);
}
