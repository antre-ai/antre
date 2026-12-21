// ── Session history: loading, caching, pagination ─────────────────

import { signal } from "@preact/signals";
import {
	getLastShown,
	updateWindowForScroll,
	WINDOW_MAX,
	windowNoteScrolledUp,
} from "../pages/chat/transcript/transcript-window";
import { fetchOrThrow } from "../refusal";
import * as S from "../state";
import {
	clearSessionHistory,
	getHistoryRevision,
	getSessionHistory,
	replaceSessionHistory,
	upsertSessionHistoryMessage,
} from "../stores/session-history-cache";
import { clearUnreadReplies } from "../stores/session-row-store";
import { sessionStore } from "../stores/session-store";
import type { HistoryMessage } from "../types";
import { clearSessionChapters, parseChapterMarks, setSessionChapters } from "./session-chapters";

interface ChatParams {
	content?: unknown[];
	text?: string;
	_seq?: number | null;
}

interface HistoryPaginationState {
	hasMore: boolean;
	nextCursor: number | null;
	totalMessages: number | null;
	loadingOlder: boolean;
}

export interface HistoryPayload {
	historyCacheHit?: boolean;
	history?: HistoryMessage[];
	historyTruncated?: boolean;
	historyDroppedCount?: number;
	historyOmitted?: boolean;
	hasMore?: boolean;
	nextCursor?: number;
	totalMessages?: number;
	chapters?: unknown;
}

/** History message with optional created_at and seq fields for outgoing user messages. */
interface OutgoingUserMessage extends HistoryMessage {
	created_at?: number;
	seq?: number | null;
}

const SESSION_HISTORY_PAGE_LIMIT = 120;
/** The largest page the server returns (`SESSION_HISTORY_MAX_LIMIT`). */
const SESSION_HISTORY_MAX_PAGE_LIMIT = 500;
const HISTORY_AUTOLOAD_THRESHOLD_PX = 120;
const sessionHistoryPaging = new Map<string, HistoryPaginationState>();

interface OlderHistoryFailure {
	cause: unknown;
	retrying: boolean;
}

/** Sessions whose older messages did not come. Scrolling asks for them no more: the reader does, at the top of the thread. */
export const olderHistoryFailures = signal<ReadonlyMap<string, OlderHistoryFailure>>(new Map());

function setOlderHistoryFailure(key: string, failure: OlderHistoryFailure | null): void {
	if (!(failure || olderHistoryFailures.value.has(key))) return;
	const next = new Map(olderHistoryFailures.value);
	if (failure) next.set(key, failure);
	else next.delete(key);
	olderHistoryFailures.value = next;
}
let historyScrollEl: HTMLElement | null = null;
let historyScrollRaf = 0;

function toValidHistoryIndex(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	const idx = Number(value);
	if (!Number.isInteger(idx) || idx < 0) return null;
	return idx;
}

export function clearHistoryPaginationState(key?: string): void {
	if (key === undefined) {
		sessionHistoryPaging.clear();
		olderHistoryFailures.value = new Map();
		clearSessionChapters();
		return;
	}
	if (!key) return;
	sessionHistoryPaging.delete(key);
	setOlderHistoryFailure(key, null);
	clearSessionChapters(key);
}

export function setHistoryPaginationState(key: string, payload: HistoryPayload): void {
	if (!key) return;
	const hasMore = payload?.hasMore === true;
	const nextCursor = toValidHistoryIndex(payload?.nextCursor);
	const totalMessages = Number(payload?.totalMessages);
	sessionHistoryPaging.set(key, {
		hasMore: hasMore && nextCursor !== null,
		nextCursor: hasMore ? nextCursor : null,
		totalMessages: Number.isInteger(totalMessages) && totalMessages >= 0 ? totalMessages : null,
		loadingOlder: false,
	});
	// The server sends the whole session's chapters with every page; a cache
	// hit carries none and leaves the ones already known in place.
	const chapters = parseChapterMarks(payload?.chapters);
	if (chapters) setSessionChapters(key, chapters);
	setOlderHistoryFailure(key, null);
}

export function getHistoryPaginationState(key: string): HistoryPaginationState | null {
	return sessionHistoryPaging.get(key) || null;
}

export function isHistoryCacheComplete(key: string): boolean {
	const paging = getHistoryPaginationState(key);
	return !paging || paging.hasMore !== true;
}

export function historyIndexFromMessage(message: HistoryMessage | null | undefined): number | null {
	if (!(message && typeof message === "object")) return null;
	const idx = toValidHistoryIndex(message.historyIndex);
	if (idx !== null) return idx;
	return toValidHistoryIndex(message.messageIndex);
}

export function computeHistoryTailIndex(history: HistoryMessage[]): number {
	let max = -1;
	if (!Array.isArray(history)) return max;
	for (let i = 0; i < history.length; i += 1) {
		const indexed = historyIndexFromMessage(history[i]);
		if (indexed !== null) {
			if (indexed > max) max = indexed;
			continue;
		}
		if (i > max) max = i;
	}
	return max;
}

function historyHasUnindexedMessages(history: HistoryMessage[]): boolean {
	if (!Array.isArray(history)) return false;
	for (const msg of history) {
		if (historyIndexFromMessage(msg) === null) return true;
	}
	return false;
}

function currentSessionTailIndex(key: string): number | null {
	const session = sessionStore.getByKey(key);
	if (session && typeof session.messageCount === "number" && session.messageCount > 0) {
		return session.messageCount - 1;
	}
	if (key === S.activeSessionKey && S.lastHistoryIndex >= 0) {
		return S.lastHistoryIndex + 1;
	}
	return null;
}

export function cacheSessionHistoryMessage(key: string, message: HistoryMessage, historyIndex?: number): void {
	upsertSessionHistoryMessage(key, message, historyIndex);
}

export function cacheOutgoingUserMessage(key: string, chatParams: ChatParams): void {
	if (!(key && chatParams)) return;
	const historyIndex = currentSessionTailIndex(key);
	const next: OutgoingUserMessage = {
		role: "user",
		content: (chatParams.content && Array.isArray(chatParams.content)
			? chatParams.content
			: chatParams.text || "") as string,
		created_at: Date.now(),
		seq: chatParams._seq || null,
	};
	if (historyIndex !== null) next.historyIndex = historyIndex;
	upsertSessionHistoryMessage(key, next, historyIndex ?? undefined);
}

export function clearSessionHistoryCache(key?: string): void {
	clearSessionHistory(key);
	clearHistoryPaginationState(key);
}

export async function fetchSessionHistoryViaHttp(
	key: string,
	options?: { cachedMessageCount?: number; cursor?: number; limit?: number },
): Promise<HistoryPayload> {
	const opts = options || {};
	const query = new URLSearchParams();
	if (Number.isInteger(opts.cachedMessageCount) && (opts.cachedMessageCount as number) >= 0) {
		query.set("cached_message_count", String(opts.cachedMessageCount));
	}
	if (Number.isInteger(opts.cursor) && (opts.cursor as number) >= 0) {
		query.set("cursor", String(opts.cursor));
	}
	if (Number.isInteger(opts.limit) && (opts.limit as number) > 0) {
		query.set("limit", String(opts.limit));
	}
	let url = `/api/sessions/${encodeURIComponent(key)}/history`;
	const qs = query.toString();
	if (qs) url += `?${qs}`;

	const response = await fetchOrThrow(url, { headers: { Accept: "application/json" } });
	return (await response.json().catch(() => null)) || {};
}

export function mergeHistoryPages(existingHistory: HistoryMessage[], olderHistory: HistoryMessage[]): HistoryMessage[] {
	const older = Array.isArray(olderHistory) ? olderHistory : [];
	const current = Array.isArray(existingHistory) ? existingHistory : [];
	if (older.length === 0) return current;
	if (current.length === 0) return older;

	const byIndex = new Map<number, HistoryMessage>();
	const ordered: HistoryMessage[] = [];
	const pushMessage = (msg: HistoryMessage): void => {
		const idx = historyIndexFromMessage(msg);
		if (idx === null) {
			ordered.push(msg);
			return;
		}
		if (!byIndex.has(idx)) {
			ordered.push(msg);
		}
		byIndex.set(idx, msg);
	};

	for (const olderMsg of older) pushMessage(olderMsg);
	for (const currentMsg of current) pushMessage(currentMsg);

	return ordered.map((msg) => {
		const idx = historyIndexFromMessage(msg);
		if (idx === null) return msg;
		return byIndex.get(idx) || msg;
	});
}

/** The server's history, then the messages that were cached from live events after it was read. */
export function withNewerMessages(serverHistory: HistoryMessage[], cached: HistoryMessage[]): HistoryMessage[] {
	const tail = computeHistoryTailIndex(serverHistory);
	return [...serverHistory, ...cached.filter((msg) => (historyIndexFromMessage(msg) ?? -1) > tail)];
}

function canLoadOlderHistory(key: string): boolean {
	const paging = getHistoryPaginationState(key);
	if (!(paging?.hasMore && Number.isInteger(paging.nextCursor))) return false;
	if (paging.loadingOlder) return false;
	return true;
}

function maybeLoadOlderHistoryFromScroll(): void {
	if (!S.chatMsgBox) return;
	if (S.chatMsgBox.scrollTop > HISTORY_AUTOLOAD_THRESHOLD_PX) return;
	const key = sessionStore.activeSessionKey.value || S.activeSessionKey;
	if (!key) return;
	if (!canLoadOlderHistory(key) || olderHistoryFailures.value.has(key)) return;
	void loadOlderHistoryPage(key);
}

function handleHistoryScroll(): void {
	if (historyScrollRaf) return;
	historyScrollRaf = requestAnimationFrame(() => {
		historyScrollRaf = 0;
		const box = S.chatMsgBox;
		const all = getLastShown();
		if (box && all.length > WINDOW_MAX) {
			// A windowed thread: slide the mounted rows with the reader, and only
			// fetch the next server page once the window is at the oldest loaded row.
			windowNoteScrolledUp(box, all);
			if (!updateWindowForScroll(box, all).wantsOlderPage) return;
		}
		maybeLoadOlderHistoryFromScroll();
	});
}

export function ensureHistoryScrollBinding(): void {
	const nextEl = S.chatMsgBox;
	if (historyScrollEl === nextEl) return;
	if (historyScrollEl) {
		historyScrollEl.removeEventListener("scroll", handleHistoryScroll);
	}
	historyScrollEl = nextEl;
	if (!historyScrollEl) return;
	historyScrollEl.addEventListener("scroll", handleHistoryScroll, { passive: true });
}

export async function retryOlderHistory(key: string): Promise<void> {
	const failure = olderHistoryFailures.value.get(key);
	if (!failure || failure.retrying) return;
	setOlderHistoryFailure(key, { ...failure, retrying: true });
	await loadOlderHistoryPage(key);
	// Another session was opened before the answer: this one asks again when it is back.
	if (olderHistoryFailures.value.get(key)?.retrying) setOlderHistoryFailure(key, null);
}

/**
 * Loads older history until the message at `index` is in the thread, so the
 * table of contents can take the reader to a chapter from a part of the
 * session that was not loaded yet. Each request asks for the whole gap, up to
 * the server's page cap, so a distant chapter takes a few requests rather than
 * one per page; the thread stays contiguous. Stops when a page fails or makes
 * no progress, so it never loops without end.
 */
export async function ensureHistoryLoadedToIndex(key: string, index: number): Promise<void> {
	for (let guard = 0; guard < 200; guard++) {
		const paging = getHistoryPaginationState(key);
		// No pages left, or the smallest loaded index already reaches `index`.
		if (!paging?.hasMore || paging.nextCursor === null || index >= paging.nextCursor) return;
		const reachedBefore = paging.nextCursor;
		const gap = Math.min(SESSION_HISTORY_MAX_PAGE_LIMIT, Math.max(1, reachedBefore - index));
		await loadOlderHistoryPage(key, Math.max(SESSION_HISTORY_PAGE_LIMIT, gap), false);
		if (sessionStore.activeSessionKey.value !== key) return;
		const after = getHistoryPaginationState(key);
		if (!after || after.nextCursor === reachedBefore) return;
	}
}

/**
 * Keeps the reader on the message they were looking at after an older page is
 * prepended, then (for a windowed thread, whose rows are pinned by id) slides
 * the window up into the freshly loaded rows so they become reachable.
 */
function restoreScrollAfterOlderPage(beforeTop: number, beforeHeight: number): void {
	const box = S.chatMsgBox;
	if (!box) return;
	box.scrollTop = Math.max(0, beforeTop + (box.scrollHeight - beforeHeight));
	const shownAll = getLastShown();
	if (shownAll.length > WINDOW_MAX) updateWindowForScroll(box, shownAll);
}

/**
 * Fetches the page before the oldest loaded message. `continueFromScroll`
 * chains the next page while the reader is still at the top of a thread short
 * enough to be drawn whole; a windowed thread waits for the reader's next
 * scroll instead, and a chapter jump drives its own requests.
 */
async function loadOlderHistoryPage(
	key: string,
	limit = SESSION_HISTORY_PAGE_LIMIT,
	continueFromScroll = true,
): Promise<void> {
	// One request per session at a time: a second caller waits for it.
	const pending = olderPageInFlight.get(key);
	if (pending) return pending;
	const request = fetchOlderHistoryPage(key, limit);
	olderPageInFlight.set(
		key,
		request.then(() => undefined),
	);
	let fetched = false;
	try {
		fetched = await request;
	} finally {
		olderPageInFlight.delete(key);
	}
	if (
		fetched &&
		continueFromScroll &&
		sessionStore.activeSessionKey.value === key &&
		getLastShown().length <= WINDOW_MAX
	) {
		maybeLoadOlderHistoryFromScroll();
	}
}

const olderPageInFlight = new Map<string, Promise<void>>();

/** Whether a page was requested; `false` when there was nothing to load. */
async function fetchOlderHistoryPage(key: string, limit: number): Promise<boolean> {
	if (!canLoadOlderHistory(key)) return false;
	const paging = getHistoryPaginationState(key);
	if (!paging) return false;
	if (sessionStore.activeSessionKey.value !== key) return false;

	const nextState = { ...paging, loadingOlder: true };
	sessionHistoryPaging.set(key, nextState);

	// Lazy import to avoid circular dependency
	const { renderHistory } = await import("./session-render");
	try {
		const payload = await fetchSessionHistoryViaHttp(key, {
			cursor: nextState.nextCursor as number,
			limit,
		});
		if (sessionStore.activeSessionKey.value !== key) return false;

		const older = Array.isArray(payload.history) ? payload.history : [];
		const current = getSessionHistory(key) || [];
		if (older.length > 0 && payload.historyCacheHit !== true) {
			replaceSessionHistory(key, mergeHistoryPages(current, older));
		}
		setHistoryPaginationState(key, payload);

		const merged = getSessionHistory(key) || [];
		const sessionEntry = sessionStore.getByKey(key);
		const totalCountHint = Number.isInteger(sessionEntry?.messageCount)
			? (sessionEntry?.messageCount as number)
			: Number(payload.totalMessages) || merged.length;
		const beforeHeight = S.chatMsgBox ? S.chatMsgBox.scrollHeight : 0;
		const beforeTop = S.chatMsgBox ? S.chatMsgBox.scrollTop : 0;
		renderHistory(key, merged, null, null, totalCountHint, true);
		// Preact draws the rows in a microtask: the reader stays at the message that was on screen.
		await Promise.resolve();
		if (S.chatMsgBox && sessionStore.activeSessionKey.value === key) {
			restoreScrollAfterOlderPage(beforeTop, beforeHeight);
		}
	} catch (cause) {
		setOlderHistoryFailure(key, { cause, retrying: false });
	} finally {
		const latest = getHistoryPaginationState(key);
		if (latest) sessionHistoryPaging.set(key, { ...latest, loadingOlder: false });
	}
	return true;
}

export function shouldApplyServerHistory(
	key: string,
	serverHistory: HistoryMessage[],
	requestRevision: number,
): boolean {
	const current = getSessionHistory(key);
	if (!current) return true;
	const serverTail = computeHistoryTailIndex(serverHistory);
	const currentTail = computeHistoryTailIndex(current);
	if (serverTail > currentTail) return true;
	if (serverTail < currentTail) return false;
	const currentRevision = getHistoryRevision(key);
	if (currentRevision === requestRevision) return true;
	return !historyHasUnindexedMessages(current);
}

export function syncHistoryState(
	key: string,
	history: HistoryMessage[],
	historyTailIndex: number,
	totalCountHint: number | null,
): void {
	const loadedCount = Array.isArray(history) ? history.length : 0;
	const sessionEntry = sessionStore.getByKey(key);
	const legacy = (S.sessions as import("../types").SessionMeta[]).find((s) => s.key === key);
	const existingCount = Number.isInteger(sessionEntry?.messageCount) ? (sessionEntry?.messageCount as number) : 0;
	const legacyCount = Number.isInteger(legacy?.messageCount) ? (legacy?.messageCount as number) : 0;
	const hintedCount = Number.isInteger(totalCountHint) ? totalCountHint! : 0;
	const count = Math.max(loadedCount, existingCount, hintedCount, legacyCount);
	if (sessionEntry) {
		sessionEntry.syncCounts(count, count);
		sessionEntry.localUnread.value = false;
		clearUnreadReplies(key);
		sessionEntry.lastHistoryIndex.value = historyTailIndex;
	}
	if (legacy) {
		legacy.messageCount = count;
		legacy.lastSeenMessageCount = count;
		legacy._localUnread = false;
	}
	S.setLastHistoryIndex(historyTailIndex);
}

export { SESSION_HISTORY_PAGE_LIMIT };
