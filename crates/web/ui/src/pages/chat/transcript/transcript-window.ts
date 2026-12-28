// ── Sliding render window ───────────────────────────────────
//
// A very long thread rendered whole makes the scroll container taller than the
// browser can represent: Chromium clamps any scrollable element at ~33.5M px,
// so messages past that point are laid out but cannot be scrolled to, and the
// scrollbar maps the huge range onto a few pixels so it jumps in big blocks.
//
// So past a threshold the thread mounts only a sliding window of rows around
// what the reader is looking at. There are no full-height spacers: the off-
// window rows are simply not in the scroll space, which is what keeps the
// container short. The window slides as the reader nears an edge, and the
// position of the row they are looking at is preserved across each slide by
// anchoring to a row that stays mounted (the same technique the older-page
// load uses). Reaching the top edge with more history on the server loads the
// next page as before; the table of contents and search jump by index and
// mount the window around their target.
//
// Below the threshold nothing changes: the whole thread renders as before, so
// ordinary sessions keep an absolute, fully draggable scrollbar.

import { signal } from "@preact/signals";
import type { TranscriptItem } from "./model";

/**
 * Above this many shown rows the thread renders a sliding window. 400 rows of
 * mixed chat content is well under a megapixel — far below the browser's cap —
 * while being more than fills any viewport, so the reader rarely meets an edge.
 */
export const WINDOW_MAX = 400;
/** Rows mounted or dropped at an edge when the reader nears it. */
const WINDOW_STEP = 100;
/** The reader is "near" an edge within this many pixels of it. */
const EDGE_PX = 1000;

export interface RenderWindow {
	/** First shown-row index to render (inclusive). */
	start: number;
	/** Last shown-row index to render (exclusive). */
	end: number;
}

/**
 * Where the window sits. `tail` follows the newest rows (the common case: the
 * reader is at the bottom and new messages mount as they arrive). Once the
 * reader scrolls up into the history the window is pinned by the ids of its
 * first and last rows, so older pages prepended to the thread do not shift it.
 */
interface WindowAnchor {
	tail: boolean;
	startId?: string;
	endId?: string;
}

/** Bumped whenever the window moves on its own (a scroll, a jump), so the thread re-renders. */
export const windowRevision = signal(0);

let anchor: WindowAnchor = { tail: true };

/** The shown rows the thread last rendered, so the scroll handler windows the same array. */
let lastShown: TranscriptItem[] = [];

export function setLastShown(items: TranscriptItem[]): void {
	lastShown = items;
}

export function getLastShown(): TranscriptItem[] {
	return lastShown;
}

function bump(): void {
	windowRevision.value++;
}

/** The index of the row with `id`, searched from `hint` outward; -1 when gone. */
function indexOfId(all: TranscriptItem[], id: string | undefined, hint: number): number {
	if (id === undefined) return -1;
	if (all[hint]?.id === id) return hint;
	for (let i = 0; i < all.length; i++) {
		if (all[i].id === id) return i;
	}
	return -1;
}

/**
 * The rows to render for `all`, from the current anchor. Reads only — it never
 * changes the anchor, so rendering is pure; the scroll handler and the jumps
 * below move the window.
 */
export function resolveWindow(all: TranscriptItem[]): RenderWindow {
	const len = all.length;
	if (len <= WINDOW_MAX) return { start: 0, end: len };
	if (anchor.tail || anchor.startId === undefined) {
		return { start: Math.max(0, len - WINDOW_MAX), end: len };
	}
	const startIdx = indexOfId(all, anchor.startId, 0);
	if (startIdx < 0) return { start: Math.max(0, len - WINDOW_MAX), end: len };
	const endFound = indexOfId(all, anchor.endId, startIdx + WINDOW_MAX - 1);
	const end = endFound < 0 ? Math.min(len, startIdx + WINDOW_MAX) : endFound + 1;
	return { start: startIdx, end: Math.min(len, Math.max(end, startIdx + 1)) };
}

/** True while the thread is short enough to render whole. */
export function windowIsWhole(all: TranscriptItem[]): boolean {
	return all.length <= WINDOW_MAX;
}

function setAnchor(all: TranscriptItem[], start: number, end: number, tail: boolean): void {
	anchor = tail ? { tail: true } : { tail: false, startId: all[start]?.id, endId: all[Math.max(start, end - 1)]?.id };
	bump();
}

/** Follow the newest rows again (jump to latest, a fresh session, a sent message). */
export function windowFollowTail(): void {
	if (!anchor.tail) {
		anchor = { tail: true };
		bump();
	}
}

/** Center the window on `index` so a chapter or search hit can be mounted, then scrolled to. */
export function windowAroundIndex(all: TranscriptItem[], index: number): void {
	const len = all.length;
	if (len <= WINDOW_MAX) return;
	if (index >= len - WINDOW_MAX / 2) {
		windowFollowTail();
		return;
	}
	const start = Math.max(0, Math.min(index - Math.floor(WINDOW_MAX / 2), len - WINDOW_MAX));
	setAnchor(all, start, Math.min(len, start + WINDOW_MAX), false);
}

/** Center the window on the shown row whose history index is `historyIndex` (search, deep links). */
export function windowAroundHistoryIndex(historyIndex: number): boolean {
	const pos = lastShown.findIndex((item) => "historyIndex" in item && item.historyIndex === historyIndex);
	if (pos < 0) return false;
	windowAroundIndex(lastShown, pos);
	return true;
}

/** A row that stays mounted after the window moves, to keep the view steady. */
function anchorRow(box: HTMLElement, keep: "top" | "bottom"): { el: HTMLElement; top: number } | null {
	const rows = box.querySelectorAll<HTMLElement>("[data-history-index]");
	if (rows.length === 0) return null;
	const boxTop = box.getBoundingClientRect().top;
	if (keep === "top") {
		for (const el of rows) {
			if (el.getBoundingClientRect().bottom > boxTop) return { el, top: el.getBoundingClientRect().top };
		}
		return null;
	}
	const boxBottom = boxTop + box.clientHeight;
	let last: HTMLElement | null = null;
	for (const el of rows) {
		if (el.getBoundingClientRect().top < boxBottom) last = el;
		else break;
	}
	return last ? { el: last, top: last.getBoundingClientRect().top } : null;
}

/**
 * After the window moved, put `kept` back where it was so the reader does not jump.
 * Preact draws the moved window in a microtask queued by `setAnchor`, so this one
 * runs after it and before the frame is painted.
 */
function restoreAfterSlide(box: HTMLElement, kept: { el: HTMLElement; top: number } | null): void {
	void Promise.resolve().then(() => {
		if (!(kept && box.contains(kept.el))) return;
		box.scrollTop += kept.el.getBoundingClientRect().top - kept.top;
	});
}

/**
 * Moves the window when the reader nears an edge of the mounted rows. Returns
 * whether it reached the top with older pages still on the server, so the
 * caller can load the next one. Compensates the scroll position so the row the
 * reader is looking at stays put across the slide.
 */
export function updateWindowForScroll(box: HTMLElement, all: TranscriptItem[]): { wantsOlderPage: boolean } {
	if (all.length <= WINDOW_MAX) return { wantsOlderPage: false };
	const { start, end } = resolveWindow(all);
	const nearTop = box.scrollTop < EDGE_PX;
	const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < EDGE_PX;

	if (nearTop && start > 0) {
		const newStart = Math.max(0, start - WINDOW_STEP);
		const newEnd = Math.min(all.length, newStart + WINDOW_MAX);
		const kept = anchorRow(box, "top");
		setAnchor(all, newStart, newEnd, false);
		restoreAfterSlide(box, kept);
		return { wantsOlderPage: false };
	}
	if (nearBottom && end < all.length) {
		const newEnd = Math.min(all.length, end + WINDOW_STEP);
		const atTail = newEnd >= all.length;
		const newStart = Math.max(0, newEnd - WINDOW_MAX);
		const kept = anchorRow(box, "bottom");
		setAnchor(all, newStart, newEnd, atTail);
		restoreAfterSlide(box, kept);
		return { wantsOlderPage: false };
	}
	// At the top of everything mounted, with more history to fetch.
	return { wantsOlderPage: nearTop && start === 0 };
}

/**
 * The reader has left the bottom of a long thread: stop following the tail and
 * pin the window by id, so streaming rows neither drag the view nor drop rows
 * from under them (the "new messages" indicator brings them back to the tail).
 */
export function windowNoteScrolledUp(box: HTMLElement, all: TranscriptItem[]): void {
	if (!anchor.tail || all.length <= WINDOW_MAX) return;
	const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 64;
	if (atBottom) return;
	const { start, end } = resolveWindow(all);
	setAnchor(all, start, end, false);
}
