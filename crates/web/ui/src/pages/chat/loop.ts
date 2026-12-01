// ── Session loop (/loop) ────────────────────────────────────
//
// A prompt the server sends again on an interval, or at delays the agent
// picks with `schedule_wakeup`. This module mirrors the active session's
// loop for the banner.

import { signal } from "@preact/signals";
import { onEvent } from "../../events";
import { sendRpc } from "../../helpers";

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

export async function stopLoop(sessionKey: string): Promise<boolean> {
	const res = await sendRpc("loop.stop", { sessionKey });
	if (res.ok && trackedSession === sessionKey) sessionLoop.value = null;
	return res.ok;
}

/** Run `/loop <args>` and return the server's summary, or an error message. */
export async function runLoopCommand(sessionKey: string, command: string): Promise<{ ok: boolean; text: string }> {
	const res = await sendRpc<LoopPayload>("loop.command", { sessionKey, command });
	if (res.ok && res.payload) {
		if (trackedSession === sessionKey) sessionLoop.value = res.payload.loop;
		return { ok: true, text: res.payload.message ?? "" };
	}
	return { ok: false, text: res.error?.serverMessage ?? res.error?.message ?? "/loop failed" };
}

/** `90` → `1m 30s`. */
export function formatSeconds(total: number): string {
	const seconds = Math.max(0, Math.round(total));
	const parts: [number, string][] = [
		[Math.floor(seconds / 86_400), "d"],
		[Math.floor((seconds % 86_400) / 3_600), "h"],
		[Math.floor((seconds % 3_600) / 60), "m"],
		[seconds % 60, "s"],
	];
	const text = parts.filter(([amount]) => amount > 0).map(([amount, unit]) => `${amount}${unit}`);
	return text.length ? text.join(" ") : "0s";
}
