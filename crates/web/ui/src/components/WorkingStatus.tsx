import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { formatDuration } from "../format";
import { t } from "../i18n";
import { sessionStore } from "../stores/session-store";
import { StatusDot } from "./ui/Badge";
import { classNames } from "./ui/class-names";

const SECOND_MS = 1000;

interface WorkingStatusProps {
	/** Prefix the timer with "Working", as the phone header does. */
	withLabel?: boolean;
	className?: string;
}

/** Live "Working · 1m 12s" while the active session's agent is replying. */
export function WorkingStatus({ withLabel = false, className }: WorkingStatusProps): VNode | null {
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
		const timer = window.setInterval(() => setNow(Date.now()), SECOND_MS);
		return () => window.clearInterval(timer);
	}, [since]);

	if (!replying || since === null) return null;
	const seconds = Math.max(1, Math.floor((now - since) / SECOND_MS));
	const elapsed = formatDuration(seconds * SECOND_MS);
	return (
		<span className={classNames("an-working", className)} role="status" data-testid="working-status">
			<StatusDot tone="agent" live />
			{withLabel ? t("chat:working", { elapsed }) : elapsed}
		</span>
	);
}
