// ── Fast mode toggle ─────────────────────────────────────────
//
// A composer button, shown when the selected model has a faster (priority)
// tier, that turns the session's fast mode on or off. Same state as `/fast`;
// the server keeps it per session in memory.

import { effect, signal } from "@preact/signals";
import { onEvent } from "./events";
import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { modelStore } from "./stores/model-store";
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

let button: HTMLButtonElement | null = null;
let disposers: Array<() => void> = [];

function render(enabled: boolean): void {
	fastModeEnabled.value = enabled;
	if (!button) return;
	button.setAttribute("aria-pressed", enabled ? "true" : "false");
	button.classList.toggle("text-[var(--accent)]", enabled);
	button.title = enabled ? t("chat:fastMode.on") : t("chat:fastMode.off");
}

async function refresh(sessionKey: string): Promise<void> {
	const res = await sendRpc<FastModePayload>("chat.fast_mode", { sessionKey });
	if (res?.ok && res.payload && sessionStore.activeSessionKey.value === sessionKey) render(res.payload.fastMode);
}

export async function toggleFastMode(): Promise<void> {
	const sessionKey = sessionStore.activeSessionKey.value;
	if (!sessionKey) return;
	const enabled = !fastModeEnabled.value;
	const res = await sendRpc<FastModePayload>("chat.fast_mode", { sessionKey, enabled });
	if (res?.ok && res.payload) render(res.payload.fastMode);
}

export function bindFastModeToggle(): void {
	button = document.querySelector<HTMLButtonElement>("#fastModeBtn");
	if (!button) return;
	button.setAttribute("aria-label", t("chat:fastMode.label"));
	button.addEventListener("click", () => void toggleFastMode());
	disposers.push(
		effect(() => {
			const supported = !!modelStore.selectedModel.value?.supportsFastMode;
			button?.classList.toggle("hidden", !supported);
		}),
		effect(() => {
			const sessionKey = sessionStore.activeSessionKey.value;
			if (sessionKey) void refresh(sessionKey);
		}),
		onEvent("session", (payload: unknown) => {
			const patch = payload as SessionPatchedPayload;
			if (patch?.kind !== "patched" || typeof patch.fastMode !== "boolean") return;
			if (patch.sessionKey === sessionStore.activeSessionKey.value) render(patch.fastMode);
		}),
	);
}

export function unbindFastModeToggle(): void {
	for (const dispose of disposers) dispose();
	disposers = [];
	button = null;
}
