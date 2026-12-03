// ── Mod UI store ─────────────────────────────────────────────
//
// Loads the UI contributions of running mods (`mods.ui`), keeps them fresh on
// `mods.changed`, registers mod panels as panes and exposes mod commands to the
// command palette. Everything a mod shows is drawn by the app's own components
// from validated view data; no mod HTML or script reaches this page.

import { effect, signal } from "@preact/signals";
import { onEvent } from "../events";
import { sendRpc } from "../helpers";
import { connected } from "../signals";
import { showToast } from "../ui";
import type { Effect, ModUi, Reaction, UiEventPayload, ViewNode } from "./types";

export const modUi = signal<ModUi[]>([]);
/** Bumped to make mounted surfaces render again (`refresh` effect, reload). */
export const surfaceEpoch = signal<Record<string, number>>({});

let started = false;
let pending: Promise<void> | null = null;

export function refreshModUi(): Promise<void> {
	if (pending) return pending;
	pending = sendRpc<{ mods: ModUi[] }>("mods.ui", {})
		.then((res) => {
			// A gateway without mods answers UNAVAILABLE: nothing to draw.
			modUi.value = res.ok && res.payload ? res.payload.mods : [];
			bumpAll();
		})
		.finally(() => {
			pending = null;
		});
	return pending;
}

/** Start following mod UI changes; idempotent. */
export function startModUi(): void {
	if (started) return;
	started = true;
	onEvent("mods.changed", () => {
		void refreshModUi();
	});
	// Load on every (re)connection; the first call may predate the socket.
	effect(() => {
		if (connected.value) void refreshModUi();
	});
}

export function surfaceKey(modId: string, surface: string): string {
	return `${modId}#${surface}`;
}

function bumpAll(): void {
	const next: Record<string, number> = {};
	for (const [key, value] of Object.entries(surfaceEpoch.value)) next[key] = value + 1;
	surfaceEpoch.value = next;
}

export function bumpSurface(modId: string, surface?: string | null): void {
	const next = { ...surfaceEpoch.value };
	const prefix = `${modId}#`;
	for (const key of Object.keys(next)) {
		if (key === surfaceKey(modId, surface ?? "") || (!surface && key.startsWith(prefix))) next[key] += 1;
	}
	surfaceEpoch.value = next;
}

export function trackSurface(modId: string, surface: string): void {
	const key = surfaceKey(modId, surface);
	if (!(key in surfaceEpoch.value)) surfaceEpoch.value = { ...surfaceEpoch.value, [key]: 0 };
}

export interface RenderResult {
	view?: ViewNode;
	error?: string;
}

export async function renderSurface(modId: string, surface: string): Promise<RenderResult> {
	const res = await sendRpc<{ view: ViewNode }>("mods.render", { id: modId, surface }, 15_000);
	if (res.ok && res.payload) return { view: res.payload.view };
	return { error: res.error?.serverMessage ?? res.error?.message ?? "render failed" };
}

export interface ReactionResult {
	reaction?: Reaction;
	error?: string;
}

export async function sendUiEvent(modId: string, surface: string, event: UiEventPayload): Promise<ReactionResult> {
	const res = await sendRpc<Reaction>("mods.uiEvent", { id: modId, surface, event }, 15_000);
	if (res.ok && res.payload) return { reaction: res.payload };
	return { error: res.error?.serverMessage ?? res.error?.message ?? "event failed" };
}

export async function runModCommand(modId: string, command: string): Promise<ReactionResult> {
	const res = await sendRpc<Reaction>("mods.runCommand", { id: modId, command }, 15_000);
	if (res.ok && res.payload) return { reaction: res.payload };
	return { error: res.error?.serverMessage ?? res.error?.message ?? "command failed" };
}

type PanelOpener = (paneId: string) => void;
let panelOpener: PanelOpener | null = null;

/** The chat page registers how to open a pane; the store stays free of it. */
export function setPanelOpener(opener: PanelOpener | null): void {
	panelOpener = opener;
}

export function panelPaneId(modId: string, panel: string): string {
	return `${modId}/panel.${panel}`;
}

const TOAST_TYPES: Record<string, string> = {
	neutral: "info",
	info: "info",
	success: "success",
	warning: "warning",
	danger: "error",
};

function modName(modId: string): string {
	return modUi.value.find((entry) => entry.id === modId)?.name ?? modId;
}

/** Apply effects the daemon already checked against the mod's grant. */
export function applyEffects(modId: string, effects: Effect[] | undefined): void {
	for (const effect of effects ?? []) {
		if (effect.type === "toast") {
			// Attributed, so a mod cannot pass its message off as the app's.
			showToast(`${modName(modId)}: ${effect.text}`, TOAST_TYPES[effect.tone ?? "neutral"] ?? "info");
		} else if (effect.type === "openPanel") {
			panelOpener?.(panelPaneId(modId, effect.panel));
		} else if (effect.type === "refresh") {
			bumpSurface(modId, effect.surface);
		}
	}
}

/** Run a command and apply its effects; errors are shown attributed. */
export async function runCommandWithEffects(modId: string, command: string): Promise<void> {
	const result = await runModCommand(modId, command);
	if (result.reaction) applyEffects(modId, result.reaction.effects);
	else showToast(`${modName(modId)}: ${result.error}`, "error");
}
