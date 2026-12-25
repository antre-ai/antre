// Pure rules of the history pages, kept apart from the stores so unit tests
// can load them.

import type { HistoryMessage } from "../types";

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

export function toValidHistoryIndex(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	const idx = Number(value);
	if (!Number.isInteger(idx) || idx < 0) return null;
	return idx;
}

export function historyIndexFromMessage(message: HistoryMessage | null | undefined): number | null {
	if (!(message && typeof message === "object")) return null;
	const idx = toValidHistoryIndex(message.historyIndex);
	if (idx !== null) return idx;
	return toValidHistoryIndex(message.messageIndex);
}

/** `historyIndex` of the first indexed message, the oldest one loaded. */
export function oldestHistoryIndex(history: HistoryMessage[]): number | null {
	if (!Array.isArray(history)) return null;
	for (const message of history) {
		const idx = historyIndexFromMessage(message);
		if (idx !== null) return idx;
	}
	return null;
}

/**
 * The paging of `loaded`, a run of messages that ends the thread: the page
 * before it exists when its first message is not the thread's first, the rule
 * the server applies to the pages it sends.
 */
export function pagingFromLoadedHistory(payload: HistoryPayload, loaded: HistoryMessage[]): HistoryPayload {
	const oldest = oldestHistoryIndex(loaded);
	if (oldest === null || oldest === 0) return { ...payload, hasMore: false, nextCursor: undefined };
	return { ...payload, hasMore: true, nextCursor: oldest };
}

function sameHistoryEntry(left: HistoryMessage, right: HistoryMessage): boolean {
	return (
		left.role === right.role &&
		left.created_at === right.created_at &&
		JSON.stringify(left.content ?? null) === JSON.stringify(right.content ?? null)
	);
}

/**
 * The server's newest page after the older cached messages it continues, so
 * that a session switch keeps the pages already scrolled back to. They are
 * kept only when the cache holds the page's first message unchanged: a
 * rewritten transcript (rollback, edit, compaction) renumbers its entries.
 */
export function withCachedOlderHistory(serverHistory: HistoryMessage[], cached: HistoryMessage[]): HistoryMessage[] {
	const first = oldestHistoryIndex(serverHistory);
	if (first === null || first === 0 || !Array.isArray(cached)) return serverHistory;
	const serverFirst = serverHistory.find((msg) => historyIndexFromMessage(msg) === first);
	const cachedFirst = cached.find((msg) => historyIndexFromMessage(msg) === first);
	if (!(serverFirst && cachedFirst && sameHistoryEntry(serverFirst, cachedFirst))) return serverHistory;
	const older = cached.filter((msg) => {
		const idx = historyIndexFromMessage(msg);
		return idx !== null && idx < first;
	});
	return older.length > 0 ? [...older, ...serverHistory] : serverHistory;
}
