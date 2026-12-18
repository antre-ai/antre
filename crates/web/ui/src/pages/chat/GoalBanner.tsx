// ── Session goal, in the composer's header ──────────────────

import { useEffect, useState } from "preact/hooks";
import { IconButton } from "../../components/ui/IconButton";
import { useTranslation } from "../../i18n";
import { connected } from "../../signals";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { changeGoal, refreshGoal, sessionGoal, watchGoal } from "./goal";

export function GoalBanner() {
	const { t } = useTranslation("chat");
	const sessionKey = sessionStore.activeSessionKey.value;
	const goal = sessionGoal.value;
	const [busy, setBusy] = useState(false);
	const [dismissed, setDismissed] = useState<number | null>(null);
	useEffect(() => watchGoal(), []);
	const isConnected = connected.value;
	// A direct page load mounts this before the socket is up; refetch on (re)connect.
	useEffect(() => {
		if (isConnected) void refreshGoal(sessionKey);
	}, [sessionKey, isConnected]);
	if (!goal || goal.status === "stopped" || dismissed === goal.updatedAtMs) return null;
	const act = async (action: "pause" | "resume" | "stop") => {
		setBusy(true);
		const ok = await changeGoal(action, sessionKey);
		setBusy(false);
		if (!ok) showToast(t("goal.actionFailed"), "error");
	};
	const finished = goal.status === "done" || goal.status === "blocked" || goal.status === "budget_exhausted";
	const statusIcon = goal.status === "paused" ? "pause" : goal.status === "done" ? "check" : finished ? "warn" : null;
	return (
		<section className="composer-goal" data-testid="goal-banner" data-status={goal.status} aria-label={t("goal.label")}>
			<div className="composer-goal-row">
				<span className="an-i an-i-target composer-goal-icon" aria-hidden="true" />
				<span className="composer-goal-objective" title={goal.objective}>
					{goal.objective}
				</span>
				<span className={`composer-goal-status composer-goal-status-${goal.status}`}>
					{statusIcon ? <span className={`an-i an-i--sm an-i-${statusIcon}`} aria-hidden="true" /> : null}
					{t(`goal.status.${goal.status}`)}
				</span>
				<span className="composer-goal-meta">
					{goal.maxTurns === null
						? t("goal.turnsUnlimited", { used: goal.turnsUsed })
						: t("goal.turns", { used: goal.turnsUsed, max: goal.maxTurns })}
				</span>
				{goal.status === "active" ? (
					<IconButton icon="pause" label={t("goal.pause")} disabled={busy} onClick={() => void act("pause")} />
				) : null}
				{goal.status === "paused" || goal.status === "blocked" || goal.status === "budget_exhausted" ? (
					<IconButton icon="play" label={t("goal.resume")} disabled={busy} onClick={() => void act("resume")} />
				) : null}
				{goal.status === "active" || goal.status === "paused" ? (
					<IconButton icon="stop" label={t("goal.stop")} disabled={busy} onClick={() => void act("stop")} />
				) : null}
				{finished ? (
					<IconButton icon="x" label={t("goal.dismiss")} onClick={() => setDismissed(goal.updatedAtMs)} />
				) : null}
			</div>
			{goal.lastReason || goal.criteria || goal.checkCommand ? (
				<div className="composer-goal-details">
					{goal.lastReason ? <p>{t("goal.lastCheck", { reason: goal.lastReason })}</p> : null}
					{goal.criteria ? <p>{t("goal.criteria", { criteria: goal.criteria })}</p> : null}
					{goal.checkCommand ? (
						<p>
							{t("goal.check")} <code>{goal.checkCommand}</code>
						</p>
					) : null}
				</div>
			) : null}
		</section>
	);
}
