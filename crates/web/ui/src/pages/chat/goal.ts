// ── Session goal (/goal) ────────────────────────────────────
//
// A goal the agent keeps working toward across turns. The server checks
// each finished turn and starts the next one until the goal is met,
// blocked, stopped or out of turns; this module mirrors the active
// session's goal for the banner.

import { signal } from "@preact/signals";
import { onEvent } from "../../events";
import { callRpc, sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { withReason } from "../../refusal";
import { idKey, serverText } from "../../server-text";
import type { RpcError } from "../../types";

export type GoalStatus = "active" | "paused" | "done" | "blocked" | "stopped" | "budget_exhausted";

export interface SessionGoal {
	sessionKey: string;
	objective: string;
	criteria: string | null;
	checkCommand: string | null;
	status: GoalStatus;
	/** Null when the goal has no turn budget. */
	maxTurns: number | null;
	turnsUsed: number;
	createdAtMs: number;
	updatedAtMs: number;
	lastReason: string | null;
}

/** A goal turn the server sent in the user's place; mirrors `GoalTurnNotice`. */
export interface GoalTurnNotice {
	kind: "goal";
	phase: "start" | "continue";
	objective: string;
	turn: number;
	maxTurns?: number;
	reason?: string;
	nextStep?: string;
	failedCheck?: string;
}

interface GoalPayload {
	goal: SessionGoal | null;
	message?: string;
}

/** What `/goal` did; mirrors `GoalOutcome`. */
type GoalOutcome = "none" | "shown" | "set" | "paused" | "resumed" | "stopped" | "cleared";

interface GoalAnswer extends GoalPayload {
	outcome?: GoalOutcome;
}

/** Why `/goal` was refused; mirrors `GoalError`. */
interface GoalRefusal {
	reason: string;
	status?: GoalStatus;
	quote?: string;
	flag?: string;
	value?: string;
}

export const sessionGoal = signal<SessionGoal | null>(null);
let trackedSession = "";

export async function refreshGoal(sessionKey: string): Promise<void> {
	trackedSession = sessionKey;
	if (!sessionKey) {
		sessionGoal.value = null;
		return;
	}
	const res = await sendRpc<GoalPayload>("goal.get", { sessionKey });
	if (trackedSession !== sessionKey) return;
	sessionGoal.value = res.ok && res.payload ? res.payload.goal : null;
}

/** Keep the banner in sync with server-side changes. Returns the unsubscribe. */
export function watchGoal(): () => void {
	return onEvent("goal.updated", (payload) => {
		const update = payload as { sessionKey?: string; goal?: SessionGoal | null };
		if (update.sessionKey !== trackedSession) return;
		sessionGoal.value = update.goal ?? null;
	});
}

/** Throws why the server refuses. */
export async function changeGoal(action: "pause" | "resume" | "stop", sessionKey: string): Promise<void> {
	await callRpc(`goal.${action}`, { sessionKey });
}

/** The answer of `/goal` in the language of the page. */
function answerText({ outcome, goal, message }: GoalAnswer): string {
	const title = serverText(`chat:goal.result.${outcome}`, message ?? "", { objective: goal?.objective });
	if (!(goal && outcome) || outcome === "stopped") return title;
	const turns =
		goal.maxTurns === null
			? t("chat:goal.turnsUnlimited", { used: goal.turnsUsed })
			: t("chat:goal.turns", { used: goal.turnsUsed, max: goal.maxTurns });
	const lines = [title, outcome === "shown" ? `${t(`chat:goal.status.${goal.status}`)} · ${turns}` : turns];
	if (goal.criteria) lines.push(t("chat:goal.criteria", { criteria: goal.criteria }));
	if (goal.checkCommand) lines.push(`${t("chat:goal.check")} ${goal.checkCommand}`);
	if (goal.lastReason) lines.push(t("chat:goal.lastCheck", { reason: goal.lastReason }));
	return lines.join("\n");
}

function refusalText(error: RpcError | undefined): string {
	const sentence = withReason(t("chat:slash.goalFailed"), error);
	const refusal = error?.details as GoalRefusal | undefined;
	if (!refusal?.reason) return sentence;
	const status = refusal.status && t(`chat:goal.status.${refusal.status}`);
	return serverText(`chat:goal.refused.${idKey(refusal.reason)}`, sentence, { ...refusal, status });
}

/** Run `/goal <args>` and say what happened. */
export async function runGoalCommand(sessionKey: string, command: string): Promise<{ ok: boolean; text: string }> {
	const res = await sendRpc<GoalAnswer>("goal.set", { sessionKey, command });
	if (res.ok && res.payload) {
		if (trackedSession === sessionKey) sessionGoal.value = res.payload.goal;
		return { ok: true, text: answerText(res.payload) };
	}
	return { ok: false, text: refusalText(res.error) };
}
