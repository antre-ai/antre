// ── Cards of a thread that has nothing yet ──────────────────

import type { TranscriptItem } from "./model";

/** The welcome, and the card that asks for a provider. */
const EMPTY_STATE_IDS = new Set(["dom-welcomeCard", "dom-noProvidersCard"]);

/** On the scroll container while it holds such a card alone. */
export const THREAD_EMPTY_CLASS = "chat-messages-empty";

const isEmptyState = (item: TranscriptItem): boolean => EMPTY_STATE_IDS.has(item.id);

export function isThreadEmpty(items: TranscriptItem[]): boolean {
	return items.length > 0 && items.every(isEmptyState);
}

/** The items to draw. The welcome leaves as soon as there is something to read, or to answer under the thread. */
export function shownItems(items: TranscriptItem[], awaitsUser: boolean): TranscriptItem[] {
	return isThreadEmpty(items) && !awaitsUser ? items : items.filter((item) => !isEmptyState(item));
}
