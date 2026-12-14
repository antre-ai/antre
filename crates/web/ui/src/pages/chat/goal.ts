// ── Session goal (/goal) ────────────────────────────────────
//
// A goal the agent keeps working toward across turns. The server checks
// each finished turn and starts the next one until the goal is met,
// blocked, stopped or out of turns; this module mirrors the active
// session's goal for the banner.

import { signal } from "@preact/signals";
import { onEvent } from "../../events";
import { sendRpc } from "../../helpers";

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

export async function changeGoal(action: "pause" | "resume" | "stop", sessionKey: string): Promise<boolean> {
	const res = await sendRpc(`goal.${action}`, { sessionKey });
	return res.ok;
}

/** Run `/goal <args>` and return the server's summary, or an error message. */
export async function runGoalCommand(sessionKey: string, command: string): Promise<{ ok: boolean; text: string }> {
	const res = await sendRpc<GoalPayload>("goal.set", { sessionKey, command });
	if (res.ok && res.payload) {
		if (trackedSession === sessionKey) sessionGoal.value = res.payload.goal;
		return { ok: true, text: res.payload.message ?? "" };
	}
	return { ok: false, text: res.error?.serverMessage ?? res.error?.message ?? "/goal failed" };
}
