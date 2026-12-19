// ── Fast mode of the session on screen ───────────────────────
//
// Same state as `/fast`; the server keeps it per session in memory.

import { effect, signal } from "@preact/signals";
import { onEvent } from "./events";
import { sendRpc } from "./helpers";
import { sessionStore } from "./stores/session-store";

interface FastModePayload {
	sessionKey: string;
	fastMode: boolean;
}

interface SessionPatchedPayload {
	kind?: string;
	sessionKey?: string;
	fastMode?: boolean;
}

/** The active session's fast mode, for every control that shows it. */
export const fastModeEnabled = signal(false);

async function refresh(sessionKey: string): Promise<void> {
	const res = await sendRpc<FastModePayload>("chat.fast_mode", { sessionKey });
	if (!(res?.ok && res.payload)) return;
	if (sessionStore.activeSessionKey.value === sessionKey) fastModeEnabled.value = res.payload.fastMode;
}

export async function toggleFastMode(): Promise<void> {
	const sessionKey = sessionStore.activeSessionKey.value;
	if (!sessionKey) return;
	const enabled = !fastModeEnabled.value;
	const res = await sendRpc<FastModePayload>("chat.fast_mode", { sessionKey, enabled });
	if (res?.ok && res.payload) fastModeEnabled.value = res.payload.fastMode;
}

/** Follows the session on screen, and changes made elsewhere. Returns what stops it. */
export function trackFastMode(): () => void {
	const stopRefreshing = effect(() => {
		const sessionKey = sessionStore.activeSessionKey.value;
		if (sessionKey) void refresh(sessionKey);
	});
	const stopListening = onEvent("session", (payload: unknown) => {
		const patch = payload as SessionPatchedPayload;
		if (patch?.kind !== "patched" || typeof patch.fastMode !== "boolean") return;
		if (patch.sessionKey === sessionStore.activeSessionKey.value) fastModeEnabled.value = patch.fastMode;
	});
	return () => {
		stopRefreshing();
		stopListening();
	};
}
