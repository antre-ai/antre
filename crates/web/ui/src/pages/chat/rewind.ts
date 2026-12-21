// ── Edit an earlier message, regenerate ─────────────────────
//
// Built on three server calls: `sessions.rewind_points` (user turns with
// their history index and the runs that followed), `sessions.truncate`
// (drop the conversation after a point, and with `files: "restore"` undo the
// file changes made since) and `checkpoints.restore` (undo the file changes
// of given runs, for a code-only rewind).

import { effect, signal } from "@preact/signals";
import { callRpc } from "../../helpers";
import { t } from "../../i18n";
import { clearHistoryPaginationState, clearSessionHistoryCache, fetchSessions, switchSession } from "../../sessions";
import * as S from "../../state";
import { sessionStore } from "../../stores/session-store";
import { showToast } from "../../ui";
import { dispatchChatMessage } from "./chat-send";
import { isSessionOpen } from "./command-place";
import { saveDraft } from "./composer-drafts";
import type { UserItem } from "./transcript/model";
import { transcriptItems } from "./transcript/store";

export interface RewindPoint {
	index: number;
	text: string;
	hasAttachments: boolean;
	runIds: string[];
	/** One of `runIds` changed a file. */
	filesChanged?: boolean;
	/** The message's `created_at`, checked by `sessions.truncate`. */
	createdAt?: number;
	/** User messages after this one when the points were read. */
	usersAfter?: number;
}

/** The user message the edit dialog is open for; `null` when closed. */
export const editTarget = signal<{ sessionKey: string; point: RewindPoint; points: RewindPoint[] } | null>(null);

/** Set when the dialog should list every turn (Esc Esc) instead of one. */
export const editPickerOpen = signal<{ sessionKey: string; points: RewindPoint[] } | null>(null);

// What follows throws only why it could not be done: the caller knows what was asked.

export async function fetchRewindPoints(sessionKey: string): Promise<RewindPoint[]> {
	const answer = await callRpc<{ points?: RewindPoint[] }>("sessions.rewind_points", { key: sessionKey });
	return answer.points || [];
}

/**
 * Match a rendered user message to its rewind point. Items sent in this
 * page view have no history index yet, so they are matched by their rank
 * from the end, which history paging cannot shift. An item with a history
 * index matches that point or none: guessing would cut the conversation
 * at another message.
 */
export function pointForUserItem(item: UserItem, points: RewindPoint[]): RewindPoint | null {
	if (item.historyIndex !== undefined) {
		return points.find((point) => point.index === item.historyIndex) || null;
	}
	const userItems = transcriptItems.value.filter((entry) => entry.kind === "user");
	const position = userItems.findIndex((entry) => entry.id === item.id);
	if (position < 0) return null;
	const rankFromEnd = userItems.length - 1 - position;
	if (rankFromEnd >= points.length) return null;
	return points[points.length - 1 - rankFromEnd];
}

function sessionIsReplying(sessionKey: string): boolean {
	return sessionStore.getByKey(sessionKey)?.replying.value === true;
}

/** Runs at or after `point`: their file changes come after that message. */
function runIdsFrom(point: RewindPoint, points: RewindPoint[]): string[] {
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

/** Sessions with a rewind under way: a second one would cut from a history about to change. */
const rewinding = new Set<string>();

async function oneRewindAtATime<T>(sessionKey: string, rewind: () => Promise<T>): Promise<T> {
	if (rewinding.has(sessionKey)) throw new Error(t("chat:edit.stillRewinding"));
	rewinding.add(sessionKey);
	try {
		return await rewind();
	} finally {
		rewinding.delete(sessionKey);
	}
}

/**
 * Cut the conversation before `point`. The server refuses when the message
 * there is no longer `point`'s; `lastTurn` also asks that no user message
 * follows it.
 */
async function truncateTo(
	sessionKey: string,
	point: RewindPoint,
	options: { restoreFiles?: boolean; lastTurn?: boolean } = {},
): Promise<FilesOutcome | null> {
	const answer = await callRpc<{ files?: FilesOutcome | null }>("sessions.truncate", {
		key: sessionKey,
		keep: point.index,
		files: options.restoreFiles ? "restore" : "keep",
		expect: {
			role: "user",
			...(point.createdAt === undefined ? {} : { createdAt: point.createdAt }),
			...(options.lastTurn ? { usersAfter: 0 } : {}),
		},
	});
	clearSessionHistoryCache(sessionKey);
	clearHistoryPaginationState(sessionKey);
	return answer.files || null;
}

async function restoreFilesFor(sessionKey: string, runIds: string[]): Promise<FilesOutcome> {
	if (runIds.length === 0) return { restored: 0, errors: [] };
	const answer = await callRpc<Partial<FilesOutcome>>("checkpoints.restore", { sessionKey, runIds });
	return { restored: answer.restored || 0, errors: answer.errors || [] };
}

/** Wait until `sessionKey` is on screen and its history has loaded. */
function waitForSessionReady(sessionKey: string, timeoutMs = 10_000): Promise<void> {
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

/** The composer of another session is not for this text: it waits as a draft. */
function putInComposer(sessionKey: string, text: string): void {
	const input = S.chatInput;
	if (!(input && isSessionOpen(sessionKey))) {
		saveDraft(sessionKey, text);
		return;
	}
	input.value = text;
	input.dispatchEvent(new Event("input"));
	input.focus();
	input.setSelectionRange(text.length, text.length);
}

/** Shows what the server changed in the conversation, unless the user has left it. */
export async function showSessionAgain(sessionKey: string): Promise<void> {
	if (!isSessionOpen(sessionKey)) return;
	switchSession(sessionKey);
	await waitForSessionReady(sessionKey);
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
	await oneRewindAtATime(sessionKey, () => rewindTo(sessionKey, point, points, mode));
}

async function rewindTo(
	sessionKey: string,
	point: RewindPoint,
	points: RewindPoint[],
	mode: RewindMode,
): Promise<void> {
	if (mode === "code") {
		const outcome = await restoreFilesFor(sessionKey, runIdsFrom(point, points));
		if (outcome.errors.length) showToast(t("chat:edit.restoreErrors", { count: outcome.errors.length }), "error");
		else showToast(t("chat:edit.codeDone", { count: outcome.restored }), "success");
		return;
	}
	const outcome = await truncateTo(sessionKey, point, { restoreFiles: mode === "both" });
	fetchSessions();
	await showSessionAgain(sessionKey).catch(() => undefined);
	putInComposer(sessionKey, point.text);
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
	await oneRewindAtATime(sessionKey, async () => {
		const points = await fetchRewindPoints(sessionKey);
		const last = points[points.length - 1];
		if (!last) throw new Error(t("chat:edit.nothingToRegenerate"));
		if (last.hasAttachments) throw new Error(t("chat:edit.regenerateAttachments"));
		await truncateTo(sessionKey, last, { lastTurn: true });
		await showSessionAgain(sessionKey);
		await dispatchChatMessage({ sessionKey, text: last.text });
	});
}
