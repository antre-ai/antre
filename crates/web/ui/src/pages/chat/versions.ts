// ── Message versions (◀ n/m ▶) ──────────────────────────────
//
// An edit or a regeneration keeps the replaced branch of the conversation as
// an earlier version (`sessions.truncate`). `sessions.versions` lists the
// divergence points of the history; `sessions.switch_version` puts another
// version, with everything after it, back in the history, and with
// `files: "restore"` the files the agent had written in that version.

import { effect, signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { clearHistoryPaginationState, clearSessionHistoryCache, switchSession } from "../../sessions";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { waitForSessionReady } from "./rewind";
import type { UserItem } from "./transcript/model";
import { transcriptItems } from "./transcript/store";

export interface VersionGroup {
	/** History index of the first message that differs between versions. */
	anchor: number;
	/** Version ids in creation order, shown as 1..n. */
	positions: number[];
	active: number;
	/** User messages after the active version's first one, if it is a user message. */
	userRankFromEnd: number | null;
}

/** Pending question of the version dialog: swap the files too, or not. */
export const versionFilesPrompt = signal<{ resolve: (mode: "restore" | "keep" | null) => void } | null>(null);

/** Ask whether a version switch also swaps the agent's files; null when cancelled. */
export function askVersionFiles(): Promise<"restore" | "keep" | null> {
	return new Promise((resolve) => {
		versionFilesPrompt.value?.resolve(null);
		versionFilesPrompt.value = { resolve };
	});
}

/** `filesChanged`: the session's agent has written files, so a switch can swap them. */
export const versionGroups = signal<{ sessionKey: string; groups: VersionGroup[]; filesChanged: boolean } | null>(null);

export async function refreshVersions(sessionKey: string): Promise<void> {
	const res = await sendRpc<{ groups?: VersionGroup[]; filesChanged?: boolean }>("sessions.versions", {
		key: sessionKey,
	});
	if (!res?.ok) return;
	if (sessionStore.activeSessionKey.value !== sessionKey) return;
	versionGroups.value = {
		sessionKey,
		groups: res.payload?.groups || [],
		filesChanged: res.payload?.filesChanged === true,
	};
}

/** The version group that starts at this user message, if any. */
export function groupForUserItem(item: UserItem, groups: VersionGroup[]): VersionGroup | null {
	if (item.historyIndex !== undefined) {
		return groups.find((group) => group.anchor === item.historyIndex) || null;
	}
	const userItems = transcriptItems.value.filter((entry) => entry.kind === "user");
	const position = userItems.findIndex((entry) => entry.id === item.id);
	if (position < 0) return null;
	const rankFromEnd = userItems.length - 1 - position;
	return groups.find((group) => group.userRankFromEnd === rankFromEnd) || null;
}

export async function switchVersion(
	sessionKey: string,
	anchor: number,
	position: number,
	fileMode: "keep" | "restore" = "restore",
): Promise<void> {
	if (sessionStore.getByKey(sessionKey)?.replying.value === true) throw new Error(t("chat:versions.stopFirst"));
	const res = await sendRpc<{ files?: { restored: number; errors: string[]; missingSnapshot: boolean } | null }>(
		"sessions.switch_version",
		{ key: sessionKey, anchor, position, files: fileMode },
	);
	if (!res?.ok) throw new Error(res?.error?.message || t("chat:versions.failed"));
	const files = res.payload?.files;
	if (files?.errors.length) showToast(t("chat:versions.filesErrors", { count: files.errors.length }), "error");
	else if (files?.missingSnapshot) showToast(t("chat:versions.noSavedFiles"), "info");
	else if (files?.restored) showToast(t("chat:versions.filesRestored", { count: files.restored }), "success");
	clearSessionHistoryCache(sessionKey);
	clearHistoryPaginationState(sessionKey);
	switchSession(sessionKey);
	await waitForSessionReady(sessionKey).catch(() => undefined);
	await refreshVersions(sessionKey);
}

/**
 * Keep `versionGroups` in step with the session on screen: reload it when the
 * session changes, when its history finishes loading, and when a reply ends
 * (an edit followed by a send creates a version).
 */
export function trackVersions(): () => void {
	let lastSignature = "";
	return effect(() => {
		const sessionKey = sessionStore.activeSessionKey.value;
		const loading = sessionStore.switchInProgress.value;
		const replying = sessionKey ? sessionStore.getByKey(sessionKey)?.replying.value === true : false;
		const userCount = transcriptItems.value.filter((entry) => entry.kind === "user").length;
		if (!sessionKey || loading || replying) return;
		const signature = `${sessionKey}|${userCount}`;
		if (signature === lastSignature) return;
		lastSignature = signature;
		if (versionGroups.value?.sessionKey !== sessionKey) versionGroups.value = null;
		void refreshVersions(sessionKey);
	});
}
