// An action can take away the control that started it. The focus then falls on the page, and the keyboard
// starts again at the top: these give it a place close to where it was.

import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { tabStops } from "./ui/focus-stops";

export function isFocusLost(focused = document.activeElement): boolean {
	return !focused || focused === document.body || focused.matches(":disabled");
}

/**
 * A row that goes away takes the focus with it: gives it to the box around the
 * list, which needs `tabIndex={-1}`, so the keyboard goes on from there.
 */
export function useFocusAfterRemoval(count: number): RefObject<HTMLDivElement | null> {
	const box = useRef<HTMLDivElement>(null);
	const before = useRef(count);
	useEffect(() => {
		if (count < before.current && isFocusLost()) box.current?.focus();
		before.current = count;
	}, [count]);
	return box;
}

/**
 * For the controls of a row, one of which can go or turn off once it was used. The focus goes to the next
 * one of them, else to the first control of the row.
 */
export function useFocusInRow<Box extends HTMLElement = HTMLDivElement>(): RefObject<Box | null> {
	const box = useRef<Box>(null);
	// Read while drawing: afterwards nothing says that the focus was here.
	const row = box.current?.closest("li") ?? box.current;
	const wasHere = !!row?.contains(document.activeElement);
	useLayoutEffect(() => {
		if (!(wasHere && row && isFocusLost())) return;
		const left = box.current ? tabStops(box.current) : [];
		(left[0] ?? tabStops(row)[0])?.focus({ preventScroll: true });
	});
	return box;
}

/** For what leaves the page while it has the focus: hands it to the first box around it that takes a `tabIndex`. */
export function useFocusHandedOn<Box extends HTMLElement = HTMLDivElement>(): RefObject<Box | null> {
	const box = useRef<Box>(null);
	// A layout effect: the others are cleaned up once the box is gone.
	useLayoutEffect(
		() => () => {
			const { current } = box;
			if (!current?.contains(document.activeElement)) return;
			current.parentElement?.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
		},
		[],
	);
	return box;
}
