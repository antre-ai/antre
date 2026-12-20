// ── Session loop (/loop) ────────────────────────────────────
//
// A prompt the server sends again on an interval, or at delays the agent
// picks with `schedule_wakeup`. This module mirrors the active session's
// loop for the banner.

import { signal } from "@preact/signals";
import { onEvent } from "../../events";
import { formatDuration } from "../../format";
import { callRpc, sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { withReason } from "../../refusal";
import { idKey, serverText } from "../../server-text";
import type { RpcError } from "../../types";

export interface SessionLoop {
	sessionKey: string;
	prompt: string;
	/** Seconds between runs; `null` when the agent picks each delay. */
	intervalSecs: number | null;
	/** Unix ms of the next run; `null` while a self-paced run is going. */
	nextAt: number | null;
	iterations: number;
	createdAt: number;
	expiresAt: number;
	reason: string | null;
}

interface LoopPayload {
	loop: SessionLoop | null;
	message?: string;
}

/** What `/loop` did; mirrors `LoopOutcome`. */
interface LoopAnswer extends LoopPayload {
	outcome?: "none" | "shown" | "started" | "stopped" | "not_running";
}

/** Why `/loop` was refused; mirrors `LoopError`. */
interface LoopRefusal {
	reason: string;
	minSecs?: number;
	maxSecs?: number;
}

export const sessionLoop = signal<SessionLoop | null>(null);
let trackedSession = "";

export async function refreshLoop(sessionKey: string): Promise<void> {
	trackedSession = sessionKey;
	if (!sessionKey) {
		sessionLoop.value = null;
		return;
	}
	const res = await sendRpc<LoopPayload>("loop.get", { sessionKey });
	if (trackedSession !== sessionKey) return;
	sessionLoop.value = res.ok && res.payload ? res.payload.loop : null;
}

/** Keep the banner in sync with server-side changes. Returns the unsubscribe. */
export function watchLoop(): () => void {
	return onEvent("loop.updated", (payload) => {
		const update = payload as { sessionKey?: string; loop?: SessionLoop | null };
		if (update.sessionKey !== trackedSession) return;
		sessionLoop.value = update.loop ?? null;
	});
}

/** Throws why the server refuses. */
export async function stopLoop(sessionKey: string): Promise<void> {
	await callRpc("loop.stop", { sessionKey });
	if (trackedSession === sessionKey) sessionLoop.value = null;
}

/** How often the loop runs. */
export function loopPace(entry: SessionLoop): string {
	if (entry.intervalSecs === null) return t("chat:loop.selfPaced");
	return t("chat:loop.every", { interval: formatDuration(entry.intervalSecs * 1000) });
}

/** When the loop runs next. */
export function loopNextRun(entry: SessionLoop, now: number): string {
	if (entry.nextAt === null) return t("chat:loop.runningNow");
	if (entry.nextAt <= now) return t("chat:loop.dueNow");
	return t("chat:loop.nextIn", { wait: formatDuration(Math.ceil((entry.nextAt - now) / 1000) * 1000) });
}

/** The answer of `/loop` in the language of the page. */
function answerText({ outcome, loop, message }: LoopAnswer): string {
	const title = serverText(`chat:loop.result.${idKey(outcome ?? "")}`, message ?? "", { prompt: loop?.prompt });
	if (!(loop && outcome)) return title;
	const details = [loopPace(loop), loopNextRun(loop, Date.now()), t("chat:loop.runs", { count: loop.iterations })];
	return `${title}\n${details.join(" · ")}`;
}

function refusalText(error: RpcError | undefined): string {
	const sentence = withReason(t("chat:slash.loopFailed"), error);
	const refusal = error?.details as LoopRefusal | undefined;
	if (!refusal?.reason) return sentence;
	return serverText(`chat:loop.refused.${idKey(refusal.reason)}`, sentence, {
		min: formatDuration((refusal.minSecs ?? 0) * 1000),
		max: formatDuration((refusal.maxSecs ?? 0) * 1000),
	});
}

/** Run `/loop <args>` and say what happened. */
export async function runLoopCommand(sessionKey: string, command: string): Promise<{ ok: boolean; text: string }> {
	const res = await sendRpc<LoopAnswer>("loop.command", { sessionKey, command });
	if (res.ok && res.payload) {
		if (trackedSession === sessionKey) sessionLoop.value = res.payload.loop;
		return { ok: true, text: answerText(res.payload) };
	}
	return { ok: false, text: refusalText(res.error) };
}
