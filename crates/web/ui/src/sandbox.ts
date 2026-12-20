// ── Sandbox of the session on screen ─────────────────────────

import { signal } from "@preact/signals";
import { updateCommandInputUI, updateTokenBar } from "./chat-ui";
import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { withReason } from "./refusal";
import * as sig from "./signals";
import * as S from "./state";
import type { SandboxMode } from "./types/gon";
import { showToast } from "./ui";

interface SandboxInfoRecord {
	backend?: string;
	mode?: SandboxMode;
}

/** Whether a session with no sandbox setting of its own runs sandboxed. */
export function defaultSessionSandbox(sessionKey: string): boolean {
	const mode = (S.sandboxInfo as SandboxInfoRecord | null)?.mode;
	if (mode === "off") return false;
	if (mode === "nonmain") return sessionKey !== "main";
	return true;
}

export interface SandboxBackend {
	id: string;
	label?: string;
	kind?: string;
	available?: boolean;
}

interface BackendsResponse {
	backends?: SandboxBackend[];
	default?: string;
}

export interface CachedImage {
	tag: string;
	skill_name?: string;
	size?: string;
}

interface SandboxSetting {
	sandbox_enabled?: boolean | null;
	sandbox_image?: string | null;
}

const NON_SANDBOX_BACKENDS = new Set(["none", "restricted-host"]);
/** The image of a session that chose none. */
export const DEFAULT_IMAGE = "ubuntu:25.10";

export const sandboxEnabled = signal(S.sessionSandboxEnabled);
/** Null for the default image. */
export const sandboxImage = signal(S.sessionSandboxImage);
/** Null until the server says which there are. */
const availableBackends = signal<SandboxBackend[] | null>(null);
let backendsFetchStarted = false;

function isSandboxBackend(backend: SandboxBackend): boolean {
	return backend.available !== false && !!backend.id && !NON_SANDBOX_BACKENDS.has(backend.id);
}

export function sandboxRuntimeAvailable(): boolean {
	if (availableBackends.value) return availableBackends.value.some(isSandboxBackend);
	const info = sig.sandboxInfo.value as SandboxInfoRecord | null;
	return isSandboxBackend({ id: info?.backend || "none" });
}

export function refreshAvailableBackends(): void {
	if (backendsFetchStarted) return;
	backendsFetchStarted = true;
	fetch("/api/sandbox/available-backends")
		.then((res) => (res.ok ? res.json() : { backends: [] }))
		.then((data: BackendsResponse) => {
			availableBackends.value = data.backends || [];
		})
		.catch(() => {
			availableBackends.value = [];
			backendsFetchStarted = false;
		})
		.finally(() => updateSandboxUI(S.sessionSandboxEnabled));
}

export interface SandboxChoices {
	backends: SandboxBackend[];
	images: CachedImage[];
}

/** What the session can run in. A list that does not load is left empty. */
export async function fetchSandboxChoices(): Promise<SandboxChoices> {
	const [{ backends }, { images }] = await Promise.all([
		fetch("/api/sandbox/available-backends")
			.then((res): Promise<BackendsResponse> => res.json())
			.catch((): BackendsResponse => ({})),
		fetch("/api/images/cached")
			.then((res): Promise<{ images?: CachedImage[] }> => res.json())
			.catch((): { images?: CachedImage[] } => ({})),
	]);
	return { backends: (backends ?? []).filter(isSandboxBackend), images: images ?? [] };
}

/** Where commands run decides the prompt sign and the meter of the composer too. */
export function updateSandboxUI(enabled: boolean): void {
	S.setSessionSandboxEnabled(!!enabled);
	sandboxEnabled.value = !!enabled;
	const sandboxed = !!enabled && sandboxRuntimeAvailable();
	S.setSessionExecMode(sandboxed ? "sandbox" : "host");
	S.setSessionExecPromptSymbol(sandboxed || S.hostExecIsRoot ? "#" : "$");
	updateCommandInputUI();
	updateTokenBar();
}

interface SandboxChange {
	sandboxEnabled?: boolean;
	sandboxImage?: string;
	sandboxBackend?: string;
}

/** The page says where commands run only once the server does: a refused change must not look done. */
async function changeSandbox(change: SandboxChange, show: (setting: SandboxSetting) => void): Promise<void> {
	const key = S.activeSessionKey;
	const res = await sendRpc<SandboxSetting>("sessions.patch", { key, ...change });
	if (!res?.ok) showToast(withReason(t("chat:sandbox.changeFailed"), res?.error), "error");
	else if (S.activeSessionKey === key) show(res.payload ?? {});
}

export function toggleSandbox(): Promise<void> {
	const enabled = !S.sessionSandboxEnabled;
	return changeSandbox({ sandboxEnabled: enabled }, (setting) => updateSandboxUI(setting.sandbox_enabled ?? enabled));
}

export function updateSandboxImageUI(image: string | null): void {
	S.setSessionSandboxImage(image || null);
	sandboxImage.value = image || null;
}

export function selectSandboxBackend(backendId: string): Promise<void> {
	return changeSandbox({ sandboxBackend: backendId }, () => S.setSessionSandboxBackend(backendId));
}

/** Null goes back to the default image. */
export function selectSandboxImage(tag: string | null): Promise<void> {
	return changeSandbox({ sandboxImage: tag || "" }, (setting) =>
		updateSandboxImageUI(setting.sandbox_image === undefined ? tag : setting.sandbox_image),
	);
}
