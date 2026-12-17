// ── Edit an earlier message, regenerate ─────────────────────
//
// Built on three server calls: `sessions.rewind_points` (user turns with
// their history index and the runs that followed), `sessions.truncate`
// (drop the conversation after a point, and with `files: "restore"` undo the
// file changes made since) and `checkpoints.restore` (undo the file changes
// of given runs, for a code-only rewind).

import { effect, signal } from "@preact/signals";
import { sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { clearHistoryPaginationState, clearSessionHistoryCache, fetchSessions, switchSession } from "../../sessions";
import * as S from "../../state";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { dispatchChatMessage } from "./chat-send";
import type { UserItem } from "./transcript/model";
import { transcriptItems } from "./transcript/store";

export interface RewindPoint {
	index: number;
	text: string;
	hasAttachments: boolean;
	runIds: string[];
	/** One of `runIds` changed a file. */
	filesChanged?: boolean;
}

/** The user message the edit dialog is open for; `null` when closed. */
export const editTarget = signal<{ sessionKey: string; point: RewindPoint; points: RewindPoint[] } | null>(null);

/** Set when the dialog should list every turn (Esc Esc) instead of one. */
export const editPickerOpen = signal<{ sessionKey: string; points: RewindPoint[] } | null>(null);

export async function fetchRewindPoints(sessionKey: string): Promise<RewindPoint[]> {
	const res = await sendRpc<{ points?: RewindPoint[] }>("sessions.rewind_points", { key: sessionKey });
	if (!res?.ok) throw new Error(res?.error?.message || t("chat:edit.loadFailed"));
	return res.payload?.points || [];
}

/**
 * Match a rendered user message to its rewind point. Items sent in this
 * page view have no history index yet, so they are matched by their rank
 * from the end, which history paging cannot shift.
 */
export function pointForUserItem(item: UserItem, points: RewindPoint[]): RewindPoint | null {
	if (item.historyIndex !== undefined) {
		const exact = points.find((point) => point.index === item.historyIndex);
		if (exact) return exact;
	}
	const userItems = transcriptItems.value.filter((entry) => entry.kind === "user");
	const rankFromEnd = userItems.length - 1 - userItems.findIndex((entry) => entry.id === item.id);
	if (rankFromEnd < 0 || rankFromEnd >= points.length) return null;
	return points[points.length - 1 - rankFromEnd];
}

function sessionIsReplying(sessionKey: string): boolean {
	return sessionStore.getByKey(sessionKey)?.replying.value === true;
}

/** Runs at or after `point`: their file changes come after that message. */
export function runIdsFrom(point: RewindPoint, points: RewindPoint[]): string[] {
	return points.filter((entry) => entry.index >= point.index).flatMap((entry) => entry.runIds);
}

/** Whether a file changed at or after `point`, so there is code to rewind. */
export function filesChangedFrom(point: RewindPoint, points: RewindPoint[]): boolean {
	return points.some((entry) => entry.index >= point.index && entry.filesChanged === true);
}

export type RewindMode = "both" | "conversation" | "code";

interface FilesOutcome {
	restored: number;
	errors: string[];
}

async function truncateTo(sessionKey: string, keep: number, restoreFiles = false): Promise<FilesOutcome | null> {
	const res = await sendRpc<{ files?: FilesOutcome | null }>("sessions.truncate", {
		key: sessionKey,
		keep,
		files: restoreFiles ? "restore" : "keep",
	});
	if (!res?.ok) throw new Error(res?.error?.message || t("chat:edit.failed"));
	clearSessionHistoryCache(sessionKey);
	clearHistoryPaginationState(sessionKey);
	return res.payload?.files || null;
}

async function restoreFilesFor(sessionKey: string, runIds: string[]): Promise<FilesOutcome> {
	if (runIds.length === 0) return { restored: 0, errors: [] };
	const res = await sendRpc<{ restored?: number; errors?: string[] }>("checkpoints.restore", { sessionKey, runIds });
	if (!res?.ok) throw new Error(res?.error?.message || t("chat:edit.restoreFailed"));
	return { restored: res.payload?.restored || 0, errors: res.payload?.errors || [] };
}

/** Wait until `sessionKey` is on screen and its history has loaded. */
export function waitForSessionReady(sessionKey: string, timeoutMs = 10_000): Promise<void> {
	return new Promise((resolve, reject) => {
		let stop: (() => void) | null = null;
		const timer = setTimeout(() => {
			stop?.();
			reject(new Error(t("chat:edit.openTimeout")));
		}, timeoutMs);
		stop = effect(() => {
			const ready = sessionStore.activeSessionKey.value === sessionKey && !sessionStore.switchInProgress.value;
			if (!ready) return;
			clearTimeout(timer);
			queueMicrotask(() => stop?.());
			resolve();
		});
	});
}

function putInComposer(text: string): void {
	const input = S.chatInput as HTMLTextAreaElement | null;
	if (!input) return;
	input.value = text;
	input.dispatchEvent(new Event("input"));
	input.focus();
	input.setSelectionRange(text.length, text.length);
}

/**
 * Rewind to an earlier message. `both` and `conversation` drop it and
 * everything after it and put its text back in the composer (`both` also
 * undoes the file changes since); `code` only undoes the file changes and
 * keeps the conversation.
 */
export async function editFrom(
	sessionKey: string,
	point: RewindPoint,
	points: RewindPoint[],
	mode: RewindMode,
): Promise<void> {
	if (sessionIsReplying(sessionKey)) throw new Error(t("chat:edit.stopFirst"));
	if (mode === "code") {
		const outcome = await restoreFilesFor(sessionKey, runIdsFrom(point, points));
		if (outcome.errors.length) showToast(t("chat:edit.restoreErrors", { count: outcome.errors.length }), "error");
		else showToast(t("chat:edit.codeDone", { count: outcome.restored }), "success");
		return;
	}
	const outcome = await truncateTo(sessionKey, point.index, mode === "both");
	fetchSessions();
	switchSession(sessionKey);
	await waitForSessionReady(sessionKey).catch(() => undefined);
	putInComposer(point.text);
	if (outcome?.errors.length) {
		showToast(t("chat:edit.restoreErrors", { count: outcome.errors.length }), "error");
	} else if (mode === "both" && outcome) {
		showToast(t("chat:edit.doneWithFiles", { count: outcome.restored }), "success");
	}
	if (point.hasAttachments) showToast(t("chat:edit.attachmentsDropped"), "info");
}

/** Drop the last reply and ask again with the same user message. */
export async function regenerateLastTurn(sessionKey: string): Promise<void> {
	if (sessionIsReplying(sessionKey)) throw new Error(t("chat:edit.replyRunning"));
	const points = await fetchRewindPoints(sessionKey);
	const last = points[points.length - 1];
	if (!last) throw new Error(t("chat:edit.nothingToRegenerate"));
	if (last.hasAttachments) throw new Error(t("chat:edit.regenerateAttachments"));
	await truncateTo(sessionKey, last.index);
	switchSession(sessionKey);
	await waitForSessionReady(sessionKey);
	await dispatchChatMessage({ sessionKey, text: last.text });
}
