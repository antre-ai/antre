// ── Live rows and the history that answers late ─────────────
//
// History is asked for, then answers. Meanwhile the socket and the composer add
// rows of their own: drawing the answer keeps them, each where it was.

import { HISTORY_ID_PREFIX, type TranscriptItem } from "./model";

function historyIndexOf(item: TranscriptItem): number | undefined {
	return "historyIndex" in item ? item.historyIndex : undefined;
}

function sameText(live: string, saved: string): boolean {
	return live.trim() !== "" && live.trim() === saved.trim();
}

/** Whether a row without a history index is the one saved as `saved`. */
function sameContent(live: TranscriptItem, saved: TranscriptItem, lastUser: TranscriptItem | undefined): boolean {
	if (live.kind === "tool" && saved.kind === "tool") {
		const sameRun = !(live.runId && saved.runId) || live.runId === saved.runId;
		return live.toolCallId !== "" && live.toolCallId === saved.toolCallId && sameRun;
	}
	if (historyIndexOf(live) !== undefined) return false;
	if (live.kind === "user" && saved.kind === "user") {
		const bySeq = live.seq !== undefined && saved.seq !== undefined;
		if (bySeq && live.seq !== saved.seq) return false;
		// The text of a command differs from the one that was sent for it.
		return sameText(live.text, saved.text) ? bySeq || saved === lastUser : bySeq && saved === lastUser;
	}
	if (live.kind === "assistant" && saved.kind === "assistant") {
		if (live.streaming) return !!live.runId && live.runId === saved.runId && saved.text.startsWith(live.text.trimEnd());
		const sameRun = !(live.runId && saved.runId) || live.runId === saved.runId;
		return sameRun && sameText(live.text, saved.text);
	}
	return live.kind === "notice" && saved.kind === "notice" && sameText(live.text, saved.text);
}

function indexKey(item: TranscriptItem): string | null {
	const index = historyIndexOf(item);
	return index === undefined ? null : `${item.kind}:${index}`;
}

/** The saved row under the id it is shown with, so that what was opened in it stays open, and with what only the page knows. */
function savedInPlace(live: TranscriptItem, saved: TranscriptItem): TranscriptItem {
	const known = Object.entries(saved).filter(
		([, value]) => !(value === undefined || value === "" || (Array.isArray(value) && value.length === 0)),
	);
	return { ...live, ...Object.fromEntries(known), id: live.id } as TranscriptItem;
}

/** For each row shown, the place in `history` of the row saved for it, or -1. */
function savedPlaces(history: TranscriptItem[], shown: TranscriptItem[]): number[] {
	const byId = new Map(history.map((saved, place) => [saved.id, place]));
	const byIndex = new Map(history.map((saved, place) => [indexKey(saved), place]));
	const lastUser = history.filter((saved) => saved.kind === "user").at(-1);
	const taken = new Set<number>();
	const places: number[] = new Array(shown.length).fill(-1);
	// From the end: the rows just added are the ones history ends with.
	for (let position = shown.length - 1; position >= 0; position--) {
		const row = shown[position];
		const key = indexKey(row);
		let place = byId.get(row.id) ?? (key === null ? undefined : byIndex.get(key)) ?? -1;
		if (place < 0 && !row.id.startsWith(HISTORY_ID_PREFIX)) {
			for (place = history.length - 1; place >= 0; place--) {
				if (!taken.has(place) && sameContent(row, history[place], lastUser)) break;
			}
		}
		if (place < 0 || taken.has(place)) continue;
		taken.add(place);
		places[position] = place;
	}
	return places;
}

/**
 * The rows of `history`, with the live rows of `shown` it does not hold. A live
 * row stays after the row it followed; without one, it goes to the end.
 */
export function withLiveRows(history: TranscriptItem[], shown: TranscriptItem[]): TranscriptItem[] {
	const thinking = shown.find((row) => row.kind === "thinking" && row.tone !== "loading");
	const rows = shown.filter((row) => row.kind !== "thinking");
	const places = savedPlaces(history, rows);
	const drawn = [...history];
	const liveBefore: TranscriptItem[][] = Array.from({ length: history.length + 1 }, () => []);
	let early: TranscriptItem[] = [];
	let next = -1;
	rows.forEach((row, position) => {
		const place = places[position];
		const live = !row.id.startsWith(HISTORY_ID_PREFIX);
		if (place < 0) {
			if (live) (next < 0 ? early : liveBefore[next]).push(row);
			return;
		}
		liveBefore[place].push(...early);
		early = [];
		next = Math.max(next, place + 1);
		drawn[place] = savedInPlace(row, history[place]);
	});
	liveBefore[history.length].push(...early);
	const merged = drawn.flatMap((row, place) => [...liveBefore[place], row]);
	return [...merged, ...liveBefore[history.length], ...(thinking ? [thinking] : [])];
}
