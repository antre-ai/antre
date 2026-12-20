// ── Session loop banner ─────────────────────────────────────

import { useEffect, useState } from "preact/hooks";
import { Badge } from "../../components/ui/Badge";
import { IconButton } from "../../components/ui/IconButton";
import { useTranslation } from "../../i18n";
import { withReason } from "../../refusal";
import { connected } from "../../signals";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { keepFocusAfter } from "./keep-focus-after";
import { loopNextRun, loopPace, refreshLoop, sessionLoop, stopLoop, watchLoop } from "./loop";
import { RunBanner } from "./RunBanner";

const CLOCK_TICK_MS = 1000;

export function LoopBanner() {
	const { t } = useTranslation("chat");
	const sessionKey = sessionStore.activeSessionKey.value;
	const entry = sessionLoop.value;
	const [busy, setBusy] = useState(false);
	const [now, setNow] = useState(Date.now());
	useEffect(() => watchLoop(), []);
	const isConnected = connected.value;
	// A direct page load mounts this before the socket is up; refetch on (re)connect.
	useEffect(() => {
		if (isConnected) void refreshLoop(sessionKey);
	}, [sessionKey, isConnected]);
	useEffect(() => {
		if (!entry) return;
		const timer = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
		return () => window.clearInterval(timer);
	}, [entry]);
	if (!entry) return null;
	const stop = async () => {
		setBusy(true);
		try {
			await keepFocusAfter(() => stopLoop(sessionKey));
		} catch (cause) {
			showToast(withReason(t("loop.stopFailed"), cause), "error");
		} finally {
			setBusy(false);
		}
	};
	return (
		<RunBanner
			icon="refresh"
			name={t("loop.label")}
			text={entry.prompt}
			badge={
				<Badge tone="accent" size="sm">
					{loopPace(entry)}
				</Badge>
			}
			meta={
				<>
					<span data-testid="loop-next">{loopNextRun(entry, now)}</span>
					<span>{t("loop.runs", { count: entry.iterations })}</span>
				</>
			}
			actions={<IconButton icon="stop" label={t("loop.stop")} busy={busy} onClick={() => void stop()} />}
			data-testid="loop-banner"
		>
			{entry.reason ? <p>{t("loop.reason", { reason: entry.reason })}</p> : null}
		</RunBanner>
	);
}
