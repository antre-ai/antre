// ── Session goal, in the composer's header ──────────────────

import { useEffect, useState } from "preact/hooks";
import { Badge, type Tone } from "../../components/ui/Badge";
import type { IconName } from "../../components/ui/Icon";
import { IconButton } from "../../components/ui/IconButton";
import { useTranslation } from "../../i18n";
import { withReason } from "../../refusal";
import { connected } from "../../signals";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { changeGoal, type GoalStatus, goalCommand, goalReasonText, refreshGoal, sessionGoal, watchGoal } from "./goal";
import { keepFocusAfter } from "./keep-focus-after";
import { replaceComposer } from "./panes/composer";
import { RunBanner } from "./RunBanner";

/** A stopped goal has no banner. */
const STATE_LOOK: Record<Exclude<GoalStatus, "stopped">, { tone: Tone; icon?: IconName }> = {
	active: { tone: "accent" },
	paused: { tone: "warn", icon: "pause" },
	blocked: { tone: "error", icon: "warn" },
	budget_exhausted: { tone: "error", icon: "warn" },
	done: { tone: "ok", icon: "check" },
};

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
		try {
			await keepFocusAfter(() => changeGoal(action, sessionKey).finally(() => setBusy(false)));
		} catch (cause) {
			showToast(withReason(t("goal.actionFailed"), cause), "error");
		}
	};
	const { status } = goal;
	const finished = status === "done" || status === "blocked" || status === "budget_exhausted";
	const { tone, icon } = STATE_LOOK[status];
	const reason = goalReasonText(goal.lastReason, goal.lastReasonCode);
	return (
		<RunBanner
			attached
			icon="target"
			name={t("goal.label")}
			text={goal.objective}
			badge={
				<Badge tone={tone} icon={icon} size="sm">
					{t(`goal.status.${status}`)}
				</Badge>
			}
			meta={
				<span>
					{goal.maxTurns === null
						? t("goal.turnsUnlimited", { used: goal.turnsUsed })
						: t("goal.turns", { used: goal.turnsUsed, max: goal.maxTurns })}
				</span>
			}
			actions={
				<>
					{status === "active" || status === "paused" ? (
						<IconButton icon="edit" label={t("goal.edit")} onClick={() => replaceComposer(goalCommand(goal))} />
					) : null}
					{status === "active" ? (
						<IconButton icon="pause" label={t("goal.pause")} disabled={busy} onClick={() => void act("pause")} />
					) : null}
					{status === "paused" || status === "blocked" || status === "budget_exhausted" ? (
						<IconButton icon="play" label={t("goal.resume")} disabled={busy} onClick={() => void act("resume")} />
					) : null}
					{status === "active" || status === "paused" ? (
						<IconButton icon="stop" label={t("goal.stop")} disabled={busy} onClick={() => void act("stop")} />
					) : null}
					{finished ? (
						<IconButton
							icon="x"
							label={t("goal.dismiss")}
							onClick={() => void keepFocusAfter(() => setDismissed(goal.updatedAtMs))}
						/>
					) : null}
				</>
			}
			data-testid="goal-banner"
			data-status={status}
		>
			{reason || goal.criteria || goal.checkCommand ? (
				<>
					{reason ? <p>{t("goal.lastCheck", { reason })}</p> : null}
					{goal.criteria ? <p>{t("goal.criteria", { criteria: goal.criteria })}</p> : null}
					{goal.checkCommand ? (
						<p>
							{t("goal.check")} <code>{goal.checkCommand}</code>
						</p>
					) : null}
				</>
			) : null}
		</RunBanner>
	);
}
