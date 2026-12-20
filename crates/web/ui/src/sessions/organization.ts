// ── Session list organization ───────────────────────────────
//
// Custom groups (sidebar sections), pins and list filters. Groups and pins
// live on the server (`sessions.organization`), so every browser sees the
// same list; collapsed sections and filters are per browser.

import { computed, signal } from "@preact/signals";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { withReason } from "../refusal";
import type { RpcResponse } from "../types";
import { showToast } from "../ui";

export interface SessionGroup {
	id: string;
	name: string;
	position: number;
}

export interface Placement {
	groupId?: string;
	pinned: boolean;
}

interface Organization {
	groups: SessionGroup[];
	placements: Record<string, Placement>;
}

export type StatusFilter = "all" | "running" | "unread";

/** Pins kept in this browser before pins moved to the server. */
const LEGACY_PINNED_KEY = "antre-pinned-sessions";
const COLLAPSED_KEY = "antre-collapsed-session-groups";
const EXPANDED_KEY = "antre-expanded-session-groups";

/** Section id of the ungrouped sessions, for collapsing. */
export const UNGROUPED = "ungrouped";
/** Section id of the pinned sessions. */
export const PINNED = "pinned";

/** Section id of the sessions an OpenAI-compatible API key created. */
export function apiKeySectionId(apiKeyId: number): string {
	return `api-key:${apiKeyId}`;
}

export const sessionGroups = signal<SessionGroup[]>([]);
export const sessionPlacements = signal<Record<string, Placement>>({});
export const pinnedSessionKeys = computed(
	() =>
		new Set(
			Object.entries(sessionPlacements.value)
				.filter(([, placement]) => placement.pinned)
				.map(([key]) => key),
		),
);

/** Group being renamed, or `"new"` while a group is being created. */
export const editingGroupId = signal<string | null>(null);
/** Session that goes into the group being created, when it was made from a session's menu. */
export const pendingGroupSession = signal<string | null>(null);
export const collapsedSections = signal<Set<string>>(loadIds(COLLAPSED_KEY));
/** Sections that start collapsed and were opened in this browser. */
export const expandedSections = signal<Set<string>>(loadIds(EXPANDED_KEY));
export const branchFilter = signal<string>("");
export const statusFilter = signal<StatusFilter>("all");

function loadIds(storageKey: string): Set<string> {
	try {
		const ids: unknown = JSON.parse(localStorage.getItem(storageKey) || "[]");
		return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
	} catch {
		return new Set();
	}
}

export function isSectionCollapsed(id: string, collapsedByDefault = false): boolean {
	return collapsedByDefault ? !expandedSections.value.has(id) : collapsedSections.value.has(id);
}

export function toggleSectionCollapsed(id: string, collapsedByDefault = false): void {
	const ids = collapsedByDefault ? expandedSections : collapsedSections;
	const next = new Set(ids.value);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	ids.value = next;
	try {
		localStorage.setItem(collapsedByDefault ? EXPANDED_KEY : COLLAPSED_KEY, JSON.stringify([...next]));
	} catch {
		// Private mode: the section keeps its state for this page only.
	}
}

function failed(res: RpcResponse): boolean {
	if (res.ok) return false;
	showToast(withReason(t("sessions:groups.failed"), res.error), "error");
	return true;
}

/** Pins from before pins moved to the server are pinned there once. */
async function migrateLegacyPins(placements: Record<string, Placement>): Promise<boolean> {
	let keys: unknown;
	try {
		keys = JSON.parse(localStorage.getItem(LEGACY_PINNED_KEY) || "[]");
	} catch {
		return false;
	}
	if (!Array.isArray(keys) || keys.length === 0) return false;
	const missing = keys.filter((key): key is string => typeof key === "string" && !placements[key]?.pinned);
	const results = await Promise.all(missing.map((key) => sendRpc("sessions.pin", { key, pinned: true })));
	if (results.every((res) => res.ok)) localStorage.removeItem(LEGACY_PINNED_KEY);
	return missing.length > 0;
}

export async function loadOrganization(): Promise<void> {
	const res = await sendRpc<Organization>("sessions.organization", {});
	if (!(res.ok && res.payload)) return;
	if (await migrateLegacyPins(res.payload.placements)) {
		await loadOrganization();
		return;
	}
	sessionGroups.value = res.payload.groups;
	sessionPlacements.value = res.payload.placements;
}

function place(key: string, change: Partial<Placement>): void {
	const current = sessionPlacements.value[key] ?? { pinned: false };
	sessionPlacements.value = { ...sessionPlacements.value, [key]: { ...current, ...change } };
}

export async function setPinned(key: string, pinned: boolean): Promise<void> {
	place(key, { pinned });
	const res = await sendRpc("sessions.pin", { key, pinned });
	if (failed(res)) await loadOrganization();
}

export function togglePinned(key: string): void {
	void setPinned(key, !pinnedSessionKeys.value.has(key));
}

/** Put a session in a group, or back with the ungrouped ones (`null`). */
export async function moveSessionToGroup(key: string, groupId: string | null): Promise<void> {
	place(key, { groupId: groupId ?? undefined });
	const res = await sendRpc("sessions.move", { key, groupId });
	if (failed(res)) await loadOrganization();
}

export async function createGroup(name: string, withSession?: string): Promise<void> {
	const res = await sendRpc<SessionGroup>("sessions.groups.create", { name });
	if (failed(res) || !res.payload) return;
	sessionGroups.value = [...sessionGroups.value, res.payload];
	if (withSession) await moveSessionToGroup(withSession, res.payload.id);
}

export async function renameGroup(id: string, name: string): Promise<void> {
	sessionGroups.value = sessionGroups.value.map((group) => (group.id === id ? { ...group, name } : group));
	const res = await sendRpc("sessions.groups.rename", { id, name });
	if (failed(res)) await loadOrganization();
}

export async function moveGroup(id: string, delta: -1 | 1): Promise<void> {
	const groups = [...sessionGroups.value];
	const from = groups.findIndex((group) => group.id === id);
	const to = from + delta;
	if (from < 0 || to < 0 || to >= groups.length) return;
	const [moved] = groups.splice(from, 1);
	groups.splice(to, 0, moved);
	sessionGroups.value = groups;
	const res = await sendRpc("sessions.groups.reorder", { id, position: to });
	if (failed(res)) await loadOrganization();
}

export async function deleteGroup(id: string): Promise<void> {
	sessionGroups.value = sessionGroups.value.filter((group) => group.id !== id);
	const placements: Record<string, Placement> = {};
	for (const [key, placement] of Object.entries(sessionPlacements.value)) {
		placements[key] = placement.groupId === id ? { pinned: placement.pinned } : placement;
	}
	sessionPlacements.value = placements;
	const res = await sendRpc("sessions.groups.delete", { id });
	if (failed(res)) await loadOrganization();
}

/** The group a session is in, if that group still exists. */
export function groupOf(key: string): string | null {
	const id = sessionPlacements.value[key]?.groupId;
	return id && sessionGroups.value.some((group) => group.id === id) ? id : null;
}

/** Drag payload type for session rows. */
export const SESSION_DRAG_TYPE = "application/x-antre-session";
