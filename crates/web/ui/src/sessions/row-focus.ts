// Where the keyboard goes on from in the list of sessions.

import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { tabStops } from "../components/ui/focus-stops";
import { isFocusLost } from "../components/ui/kept-focus";
import { sessionStore } from "../stores/session-store";

/**
 * A row can go while the keyboard is on it: its session is deleted, archived or put elsewhere, its group is deleted.
 * The keyboard then goes on from the same session when it is still listed, else from what comes next in the list.
 */
export function useRowFocus(row: RefObject<HTMLElement | null>, sessionKey?: string): void {
	// Before the browser paints: the row still has the focus at this point.
	useLayoutEffect(
		() => () => {
			const gone = row.current;
			const focused = document.activeElement;
			const list = document.getElementById("sessionList");
			if (!(list && gone?.contains(focused) && focused?.matches(":focus-visible"))) return;
			const others = tabStops(list).filter((stop) => !gone.contains(stop));
			const isAfter = (stop: HTMLElement): boolean =>
				!!(gone.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING);
			const next = others.find(isAfter) ?? others.at(-1);
			requestAnimationFrame(() => {
				// The session that opens in its place gives the focus to the message box.
				if (!isFocusLost() || sessionStore.switchInProgress.value) return;
				const moved = [...list.querySelectorAll<HTMLElement>(".session-item")].find(
					({ dataset }) => dataset.sessionKey === sessionKey,
				);
				(moved ?? (next?.isConnected ? next : tabStops(list)[0]))?.focus();
			});
		},
		[sessionKey],
	);
}
