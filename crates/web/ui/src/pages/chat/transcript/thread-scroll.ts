// ── Following the end of the thread ─────────────────────────
//
// The view stays at the end when the reader is there, whatever grows: a new
// message, the line of the working agent, a picture that loads, the composer.

import { isChatAtBottom, scrollChatToBottom, showNewContentIndicator } from "../../../chat-ui";
import * as S from "../../../state";
import { THREAD_EMPTY_CLASS } from "./empty-state";
import type { TranscriptItem } from "./model";

/** For this long after a fold is clicked, the thread grows because of the reader. */
const FOLD_MS = 400;

let wasAtBottom = true;
let lastRow: { id?: string; count: number } = { count: 0 };

/** The welcome is read from its top, whatever its height. */
function showsWelcome(): boolean {
	return S.chatMsgBox?.classList.contains(THREAD_EMPTY_CLASS) === true;
}

/** Measured when the store changes, before the DOM grows: a tall insert still keeps the view at the end. */
export function noteEndBeforeRender(): void {
	wasAtBottom = showsWelcome() || isChatAtBottom();
}

/** Older messages were added above: the end, where new ones show, is the same. */
function grewAbove(items: TranscriptItem[]): boolean {
	const rows = items.filter((item) => item.kind !== "thinking");
	const previous = lastRow;
	lastRow = { id: rows.at(-1)?.id, count: rows.length };
	return lastRow.count > previous.count && lastRow.id !== undefined && lastRow.id === previous.id;
}

export function followNewContent(items: TranscriptItem[]): void {
	const above = grewAbove(items);
	if (S.chatBatchLoading || showsWelcome()) return;
	if (S.autoScrollMode === "always" || wasAtBottom) scrollChatToBottom(true);
	else if (!above) showNewContentIndicator();
}

/** Keeps the end in view when the thread or its frame changes height. Returns how to stop. */
export function followThreadSize(scroller: HTMLElement, column: HTMLElement): () => void {
	let foldedAt = Number.NEGATIVE_INFINITY;
	const noteFold = (event: MouseEvent) => {
		if (event.target instanceof Element && event.target.closest("[aria-expanded], summary")) {
			foldedAt = performance.now();
		}
	};
	const keepEnd = () => {
		if (showsWelcome()) return;
		const folding = performance.now() - foldedAt < FOLD_MS;
		if (wasAtBottom && !folding) scroller.scrollTop = scroller.scrollHeight;
		else noteEndBeforeRender();
	};
	const observer = new ResizeObserver(keepEnd);
	observer.observe(scroller);
	observer.observe(column);
	scroller.addEventListener("scroll", noteEndBeforeRender, { passive: true });
	column.addEventListener("click", noteFold);
	return () => {
		observer.disconnect();
		scroller.removeEventListener("scroll", noteEndBeforeRender);
		column.removeEventListener("click", noteFold);
	};
}
