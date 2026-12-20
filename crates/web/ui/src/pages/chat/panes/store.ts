// ── Side dock state ─────────────────────────────────────────
//
// Whether the dock is shown, which panes a session has open as tabs (in
// order), which one is in front, and the dock width. Kept per session in
// localStorage, so switching chats brings back each chat's own panes. Hiding
// the dock keeps its tabs; an open dock with no tab shows the pane choices.

import { computed, signal } from "@preact/signals";
import { findPane, panes } from "../../../contrib/panes";
import { activeSessionKey } from "../../../stores/session-store";

export interface DockState {
	visible: boolean;
	open: string[];
	active: string | null;
}

const STATE_PREFIX = "antre-panes:";
const WIDTH_KEY = "antre-panes-width";
export const MIN_DOCK_WIDTH = 320;
export const DEFAULT_DOCK_WIDTH = 520;

const EMPTY: DockState = { visible: false, open: [], active: null };

function readJson(key: string): unknown {
	try {
		const raw = localStorage.getItem(key);
		return raw ? JSON.parse(raw) : null;
	} catch {
		return null;
	}
}

function writeStorage(key: string, value: string | null): void {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {
		/* storage unavailable: state lasts for this page only */
	}
}

/** Stored state, cleaned of panes that are no longer registered. */
function loadDockState(sessionKey: string): DockState {
	const raw = readJson(STATE_PREFIX + sessionKey) as Partial<DockState> | null;
	const open = Array.isArray(raw?.open)
		? raw.open.filter((id): id is string => typeof id === "string" && Boolean(findPane(id)))
		: [];
	const active = typeof raw?.active === "string" && open.includes(raw.active) ? raw.active : (open[0] ?? null);
	// States saved before the dock could be hidden had no flag: open tabs meant a shown dock.
	const visible = typeof raw?.visible === "boolean" ? raw.visible : open.length > 0;
	return { visible, open, active };
}

function storedWidth(): number {
	const raw = Number(readJson(WIDTH_KEY));
	return Number.isFinite(raw) && raw >= MIN_DOCK_WIDTH ? raw : DEFAULT_DOCK_WIDTH;
}

export const dockState = signal<DockState>(EMPTY);
export const dockWidth = signal<number>(storedWidth());
/** The dock covers the whole page. */
export const dockFullscreen = signal(false);
export const dockOpen = computed(() => dockState.value.visible);

let stateSession = "";

/** Load the dock of `sessionKey`; call when the active session changes. */
export function followSession(sessionKey: string): void {
	stateSession = sessionKey;
	dockState.value = sessionKey ? loadDockState(sessionKey) : EMPTY;
	dockFullscreen.value = false;
}

function commit(next: DockState): void {
	dockState.value = next;
	const key = stateSession || activeSessionKey.value;
	if (!key) return;
	writeStorage(STATE_PREFIX + key, next.visible || next.open.length ? JSON.stringify(next) : null);
}

/** Show the dock with `id` in front, adding its tab if it is not open yet. */
export function openPane(id: string): void {
	if (!findPane(id)) return;
	const { open } = dockState.value;
	commit({ visible: true, open: open.includes(id) ? open : [...open, id], active: id });
}

/** Close a tab; the dock stays open and shows the pane choices after the last one. */
export function closePane(id: string): void {
	const { visible, open, active } = dockState.value;
	const index = open.indexOf(id);
	if (index < 0) return;
	const rest = open.filter((entry) => entry !== id);
	const nextActive = active === id ? (rest[Math.min(index, rest.length - 1)] ?? null) : active;
	commit({ visible, open: rest, active: nextActive });
}

export function closeOtherPanes(id: string): void {
	commit({ visible: true, open: [id], active: id });
}

export function closeAllPanes(): void {
	commit({ visible: true, open: [], active: null });
}

/** Hide the dock, keeping its tabs for next time. */
export function closeDock(): void {
	if (!dockState.value.visible) return;
	dockFullscreen.value = false;
	commit({ ...dockState.value, visible: false });
}

/** Show the dock on the tab last in front, or the pane choices. */
export function showDock(): void {
	const state = dockState.value;
	commit({ ...state, visible: true, active: state.active ?? state.open[0] ?? null });
}

export function toggleDock(): void {
	if (dockState.value.visible) closeDock();
	else showDock();
}

/** Show the pane, or hide the dock when that pane is already in front. */
export function togglePane(id: string): void {
	const { visible, open, active } = dockState.value;
	if (visible && open.includes(id) && active === id) closeDock();
	else openPane(id);
}

/** Bring the next (`1`) or previous (`-1`) tab to the front, wrapping around. */
export function cycleActivePane(delta: -1 | 1): void {
	const { visible, open, active } = dockState.value;
	if (!visible || open.length < 2) return;
	const index = active ? open.indexOf(active) : -1;
	const next = open[(index + delta + open.length) % open.length] as string;
	commit({ ...dockState.value, active: next });
}

/** Put the tab `id` at position `index` among the open tabs. */
export function reorderPane(id: string, index: number): void {
	const { open } = dockState.value;
	const from = open.indexOf(id);
	if (from < 0) return;
	const rest = open.filter((entry) => entry !== id);
	const target = Math.max(0, Math.min(rest.length, index));
	if (target === from) return;
	commit({ ...dockState.value, open: [...rest.slice(0, target), id, ...rest.slice(target)] });
}

export function movePane(id: string, delta: -1 | 1): void {
	const index = dockState.value.open.indexOf(id);
	if (index < 0) return;
	reorderPane(id, index + delta);
}

/** Leaves 320 px to the chat. */
export function maxDockWidth(): number {
	return Math.max(MIN_DOCK_WIDTH, window.innerWidth - 320);
}

export function setDockWidth(width: number): void {
	dockWidth.value = Math.round(Math.min(maxDockWidth(), Math.max(MIN_DOCK_WIDTH, width)));
	writeStorage(WIDTH_KEY, String(dockWidth.value));
}

/** Registered panes, for menus. */
export const paneList = computed(() => panes.value);
