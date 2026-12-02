// ── Session goal banner ─────────────────────────────────────

import { useEffect, useState } from "preact/hooks";
import { useTranslation } from "../../i18n";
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
	useEffect(() => {
		void refreshGoal(sessionKey);
	}, [sessionKey]);
	if (!goal || goal.status === "stopped" || dismissed === goal.updatedAtMs) return null;
	const act = async (action: "pause" | "resume" | "stop") => {
		setBusy(true);
		const ok = await changeGoal(action, sessionKey);
		setBusy(false);
		if (!ok) showToast(t("goal.actionFailed"), "error");
	};
	const finished = goal.status === "done" || goal.status === "blocked" || goal.status === "budget_exhausted";
	return (
		<div className="goal-banner" data-testid="goal-banner" data-status={goal.status}>
			<div className="goal-row">
				<span className="goal-meta">{t("goal.label")}</span>
				<span className={`goal-status goal-status-${goal.status}`}>{t(`goal.status.${goal.status}`)}</span>
				<span className="goal-objective" title={goal.objective}>
					{goal.objective}
				</span>
				<span className="goal-meta">
					{goal.maxTurns === null
						? t("goal.turnsUnlimited", { used: goal.turnsUsed })
						: t("goal.turns", { used: goal.turnsUsed, max: goal.maxTurns })}
				</span>
				{goal.status === "active" ? (
					<button type="button" className="queued-action" disabled={busy} onClick={() => void act("pause")}>
						{t("goal.pause")}
					</button>
				) : null}
				{goal.status === "paused" || goal.status === "blocked" || goal.status === "budget_exhausted" ? (
					<button type="button" className="queued-action" disabled={busy} onClick={() => void act("resume")}>
						{t("goal.resume")}
					</button>
				) : null}
				{goal.status === "active" || goal.status === "paused" ? (
					<button type="button" className="queued-action" disabled={busy} onClick={() => void act("stop")}>
						{t("goal.stop")}
					</button>
				) : null}
				{finished ? (
					<button type="button" className="queued-action" onClick={() => setDismissed(goal.updatedAtMs)}>
						{t("goal.dismiss")}
					</button>
				) : null}
			</div>
			{goal.criteria ? <div className="goal-meta">{t("goal.criteria", { criteria: goal.criteria })}</div> : null}
			{goal.checkCommand ? (
				<div className="goal-meta">
					{t("goal.check")} <code>{goal.checkCommand}</code>
				</div>
			) : null}
			{goal.lastReason ? <div className="goal-meta">{t("goal.lastCheck", { reason: goal.lastReason })}</div> : null}
		</div>
	);
}
