// ── Session plan (update_plan) ──────────────────────────────
//
// The agent keeps an ordered list of steps current with its `update_plan`
// tool. The server stores it per session and broadcasts each change; this
// module mirrors the active session's plan for the card.

import { signal } from "@preact/signals";
import { onEvent } from "../../events";
import { sendRpc } from "../../helpers";

export type PlanStepStatus = "pending" | "in_progress" | "completed";

export interface PlanStep {
	content: string;
	status: PlanStepStatus;
}

export interface SessionPlan {
	steps: PlanStep[];
	explanation?: string;
	updatedAtMs: number;
}

export const sessionPlan = signal<SessionPlan | null>(null);
let trackedSession = "";

export async function refreshPlan(sessionKey: string): Promise<void> {
	trackedSession = sessionKey;
	if (!sessionKey) {
		sessionPlan.value = null;
		return;
	}
	const res = await sendRpc<{ plan: SessionPlan | null }>("plan.get", { sessionKey });
	if (trackedSession !== sessionKey) return;
	sessionPlan.value = res.ok && res.payload ? res.payload.plan : null;
}

/** Keep the card in sync with server-side changes. Returns the unsubscribe. */
export function watchPlan(): () => void {
	return onEvent("plan.updated", (payload) => {
		const update = payload as { sessionKey?: string; plan?: SessionPlan | null };
		if (update.sessionKey !== trackedSession) return;
		sessionPlan.value = update.plan ?? null;
	});
}

export function completedSteps(plan: SessionPlan): number {
	return plan.steps.filter((step) => step.status === "completed").length;
}
