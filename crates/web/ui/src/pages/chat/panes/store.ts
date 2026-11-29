// ── Side dock state ─────────────────────────────────────────
//
// Which panes a session has open, which one is in front, and the dock
// width. Kept per session in localStorage, so switching chats brings back
// each chat's own panes.

import { computed, signal } from "@preact/signals";
import { findPane, panes } from "../../../contrib/panes";
import { activeSessionKey } from "../../../stores/session-store";

export interface DockState {
	open: string[];
	active: string | null;
}

const STATE_PREFIX = "antre-panes:";
const WIDTH_KEY = "antre-panes-width";
export const MIN_DOCK_WIDTH = 320;
export const DEFAULT_DOCK_WIDTH = 520;

const EMPTY: DockState = { open: [], active: null };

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
export function loadDockState(sessionKey: string): DockState {
	const raw = readJson(STATE_PREFIX + sessionKey) as Partial<DockState> | null;
	const open = Array.isArray(raw?.open)
		? raw.open.filter((id): id is string => typeof id === "string" && Boolean(findPane(id)))
		: [];
	const active = typeof raw?.active === "string" && open.includes(raw.active) ? raw.active : (open[0] ?? null);
	return { open, active };
}

function storedWidth(): number {
	const raw = Number(readJson(WIDTH_KEY));
	return Number.isFinite(raw) && raw >= MIN_DOCK_WIDTH ? raw : DEFAULT_DOCK_WIDTH;
}

export const dockState = signal<DockState>(EMPTY);
export const dockWidth = signal<number>(storedWidth());
export const dockOpen = computed(() => dockState.value.open.length > 0);

let stateSession = "";

/** Load the dock of `sessionKey`; call when the active session changes. */
export function followSession(sessionKey: string): void {
	stateSession = sessionKey;
	dockState.value = sessionKey ? loadDockState(sessionKey) : EMPTY;
}

function commit(next: DockState): void {
	dockState.value = next;
	const key = stateSession || activeSessionKey.value;
	if (!key) return;
	writeStorage(STATE_PREFIX + key, next.open.length ? JSON.stringify(next) : null);
}

export function openPane(id: string): void {
	if (!findPane(id)) return;
	const { open } = dockState.value;
	commit({ open: open.includes(id) ? open : [...open, id], active: id });
}

export function closePane(id: string): void {
	const { open, active } = dockState.value;
	const index = open.indexOf(id);
	if (index < 0) return;
	const rest = open.filter((entry) => entry !== id);
	const nextActive = active === id ? (rest[Math.min(index, rest.length - 1)] ?? null) : active;
	commit({ open: rest, active: nextActive });
}

export function closeOtherPanes(id: string): void {
	commit({ open: [id], active: id });
}

export function closeDock(): void {
	commit(EMPTY);
}

/** Show the pane, or close it when it is already in front. */
export function togglePane(id: string): void {
	const { open, active } = dockState.value;
	if (open.includes(id) && active === id) closePane(id);
	else openPane(id);
}

export function movePane(id: string, delta: -1 | 1): void {
	const open = [...dockState.value.open];
	const index = open.indexOf(id);
	const target = index + delta;
	if (index < 0 || target < 0 || target >= open.length) return;
	[open[index], open[target]] = [open[target] as string, open[index] as string];
	commit({ ...dockState.value, open });
}

export function setDockWidth(width: number): void {
	const max = Math.max(MIN_DOCK_WIDTH, window.innerWidth - 320);
	dockWidth.value = Math.round(Math.min(max, Math.max(MIN_DOCK_WIDTH, width)));
	writeStorage(WIDTH_KEY, String(dockWidth.value));
}

/** Registered panes, for menus. */
export const paneList = computed(() => panes.value);
