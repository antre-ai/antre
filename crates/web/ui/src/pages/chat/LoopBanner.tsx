// ── Session loop banner ─────────────────────────────────────

import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../../i18n";
import { connected } from "../../signals";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { formatSeconds, refreshLoop, sessionLoop, stopLoop, watchLoop } from "./loop";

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
		const ok = await stopLoop(sessionKey);
		setBusy(false);
		if (!ok) showToast(t("loop.stopFailed"), "error");
	};
	const pace =
		entry.intervalSecs === null
			? t("loop.selfPaced")
			: t("loop.every", { interval: formatSeconds(entry.intervalSecs) });
	const next =
		entry.nextAt === null
			? t("loop.runningNow")
			: entry.nextAt <= now
				? t("loop.dueNow")
				: t("loop.nextIn", { wait: formatSeconds((entry.nextAt - now) / 1000) });
	return (
		<div className="goal-banner" data-testid="loop-banner">
			<div className="goal-row">
				<span className="goal-meta">{t("loop.label")}</span>
				<span className="goal-status goal-status-active">{pace}</span>
				<span className="goal-objective" title={entry.prompt}>
					{entry.prompt}
				</span>
				<span className="goal-meta" data-testid="loop-next">
					{next}
				</span>
				<span className="goal-meta">{t("loop.runs", { count: entry.iterations })}</span>
				<button type="button" className="queued-action" disabled={busy} onClick={() => void stop()}>
					{t("loop.stop")}
				</button>
			</div>
			{entry.reason ? <div className="goal-meta">{t("loop.reason", { reason: entry.reason })}</div> : null}
		</div>
	);
}
