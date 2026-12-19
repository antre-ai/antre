// ── Following the end of the thread ─────────────────────────
//
// The view stays at the end when the reader is there, whatever grows: a new
// message, the line of the working agent, a picture that loads, the composer.

import {
	dropScrollsToBottom,
	hideNewContentIndicator,
	isChatAtBottom,
	scrollChatToBottom,
	showNewContentIndicator,
	showsWelcome,
} from "../../../chat-ui";
import * as S from "../../../state";
import { sessionStore } from "../../../stores/session-store";
import type { TranscriptItem } from "./model";

/** For this long after a fold is clicked, the thread grows because of the reader. */
const FOLD_MS = 400;

let wasAtBottom = true;
/** The rows drawn last, to tell new content from rows drawn again or added above. */
let drawn: { sessionKey: string; ids: Set<string>; last?: TranscriptItem } = { sessionKey: "", ids: new Set() };

/** Measured when the store changes, before the DOM grows: a tall insert still keeps the view at the end. */
export function noteEndBeforeRender(): void {
	wasAtBottom = showsWelcome() || isChatAtBottom();
}

/** How much a row says: it goes up while a reply streams, and when a call ends. */
function extent(row: TranscriptItem): number {
	if (row.kind === "assistant") return row.text.trim().length;
	return row.kind === "tool" && row.status !== "running" ? 1 : 0;
}

/** Whether the thread says more at its end, where new messages show. */
function grewAtEnd(items: TranscriptItem[]): boolean {
	const rows = items.filter((item) => item.kind !== "thinking");
	const previous = drawn;
	const last = rows.at(-1);
	const sessionKey = sessionStore.activeSessionKey.value;
	drawn = { sessionKey, ids: new Set(rows.map((row) => row.id)), last };
	if (!last || previous.ids.size === 0 || previous.sessionKey !== sessionKey) return false;
	if (last.id === previous.last?.id) return extent(last) > extent(previous.last);
	return !previous.ids.has(last.id);
}

export function followNewContent(items: TranscriptItem[]): void {
	const grew = grewAtEnd(items);
	if (S.chatBatchLoading || showsWelcome()) return;
	if (S.autoScrollMode === "always" || wasAtBottom) scrollChatToBottom(true);
	else if (grew) showNewContentIndicator();
}

/** Takes the reader to `target` at once: the content that grows meanwhile would stop a smooth scroll. */
export function showInThread(target: HTMLElement, block: ScrollLogicalPosition): void {
	dropScrollsToBottom();
	hideNewContentIndicator();
	target.scrollIntoView({ behavior: "instant", block });
	noteEndBeforeRender();
}

/** Keeps the end in view when the thread or its frame changes height. Returns how to stop. */
export function followThreadSize(scroller: HTMLElement, column: HTMLElement): () => void {
	let foldedAt = Number.NEGATIVE_INFINITY;
	let width = scroller.clientWidth;
	const noteScroll = () => {
		// The browser moves the thread when a side pane changes its width: the reader did not leave the end.
		if (scroller.clientWidth === width) noteEndBeforeRender();
	};
	const noteFold = (event: MouseEvent) => {
		if (event.target instanceof Element && event.target.closest("[aria-expanded], summary")) {
			foldedAt = performance.now();
		}
	};
	const keepEnd = () => {
		width = scroller.clientWidth;
		if (showsWelcome()) return;
		const folding = performance.now() - foldedAt < FOLD_MS;
		if (wasAtBottom && !folding) scroller.scrollTop = scroller.scrollHeight;
		else noteEndBeforeRender();
	};
	const observer = new ResizeObserver(keepEnd);
	observer.observe(scroller);
	observer.observe(column);
	scroller.addEventListener("scroll", noteScroll, { passive: true });
	column.addEventListener("click", noteFold);
	return () => {
		observer.disconnect();
		scroller.removeEventListener("scroll", noteScroll);
		column.removeEventListener("click", noteFold);
	};
}
