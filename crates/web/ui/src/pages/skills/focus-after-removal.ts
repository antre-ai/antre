import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

/**
 * A row that goes away takes the focus with it: gives it to the box around the
 * list, which needs `tabIndex={-1}`, so the keyboard goes on from there.
 */
export function useFocusAfterRemoval(count: number): RefObject<HTMLDivElement | null> {
	const box = useRef<HTMLDivElement>(null);
	const before = useRef(count);
	useEffect(() => {
		const { activeElement, body } = document;
		const lost = !activeElement || activeElement === body;
		if (count < before.current && lost) box.current?.focus();
		before.current = count;
	}, [count]);
	return box;
}
