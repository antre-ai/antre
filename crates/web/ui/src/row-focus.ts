import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

interface RowFocus {
	/** For the element around the list. */
	listRef: RefObject<HTMLDivElement | null>;
	/** Call it when the row is about to be removed. */
	leaving: (id: string) => void;
}

/**
 * A form that takes the place of its page leaves the focus nowhere when it closes: gives it back to
 * what opened it. Call the result with the selector of that control before `away` turns true.
 */
export function useFocusBack(away: boolean): (opener: string) => void {
	const opener = useRef<string | null>(null);
	useLayoutEffect(() => {
		if (away || !opener.current) return;
		document.querySelector<HTMLElement>(opener.current)?.focus();
		opener.current = null;
	}, [away]);
	return (selector) => {
		opener.current = selector;
	};
}

/** A row that is removed takes the focus with it: gives it to the row that takes its place. */
export function useRowFocus(ids: ReadonlyArray<string>): RowFocus {
	const listRef = useRef<HTMLDivElement>(null);
	const last = useRef<{ id: string; index: number } | null>(null);
	const order = ids.join("\n");

	useLayoutEffect(() => {
		const { current: gone } = last;
		if (!gone || ids.includes(gone.id)) return;
		last.current = null;
		// The user may have gone somewhere else while the server answered.
		if (document.activeElement !== document.body) return;
		const rows = listRef.current?.querySelectorAll("li") ?? [];
		const next = rows[Math.min(gone.index, rows.length - 1)] ?? listRef.current;
		next?.querySelector<HTMLElement>("button, input, a[href]")?.focus();
	}, [order]);

	return {
		listRef,
		leaving: (id) => {
			last.current = { id, index: ids.indexOf(id) };
		},
	};
}
