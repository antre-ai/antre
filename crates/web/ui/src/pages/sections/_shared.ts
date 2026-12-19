// ── Shared state and helpers for settings sections ───────────
//
// This module holds module-level signals, types, and tiny helpers that
// multiple section components reference.  By extracting them here we
// avoid circular imports between SettingsPage.tsx and the individual
// section files.

import { signal } from "@preact/signals";
import { sendRpc } from "../../helpers";

// ── Types ────────────────────────────────────────────────────

export interface IdentityData {
	name?: string;
	emoji?: string;
	theme?: string;
	user_name?: string;
	soul?: string;
	[key: string]: unknown;
}

import type { RpcResponse } from "../../types/rpc";

export type { RpcResponse };

// ── Module-level signals ─────────────────────────────────────

export const identity = signal<IdentityData | null>(null);
export const loading = signal(true);
export const activeSection = signal("profile");
export const activeSubPath = signal("");
export const mobileSidebarVisible = signal(true);

// ── Mount state ──────────────────────────────────────────────

let _mounted = false;
let _containerRef: HTMLElement | null = null;

export function setMounted(v: boolean): void {
	_mounted = v;
}

export function getContainerRef(): HTMLElement | null {
	return _containerRef;
}

export function setContainerRef(el: HTMLElement | null): void {
	_containerRef = el;
}

// ── Render helper ────────────────────────────────────────────
// `rerender` is supplied by SettingsPage after it mounts via
// `setRerenderFn`.  This avoids the circular import that would
// occur if sections imported the <SettingsPage/> component.

let _rerenderFn: (() => void) | null = null;

export function setRerenderFn(fn: () => void): void {
	_rerenderFn = fn;
}

export function rerender(): void {
	if (_rerenderFn) _rerenderFn();
}

// ── Utility helpers ──────────────────────────────────────────

export function isMobileViewport(): boolean {
	return window.innerWidth < 768;
}

export function fetchIdentity(): void {
	if (!_mounted) return;
	sendRpc<IdentityData>("agents.identity.get", { agent_id: "main" }).then((res) => {
		if (res?.ok) identity.value = res.payload ?? null;
		loading.value = false;
		rerender();
	});
}
