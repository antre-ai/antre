import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { isTouch } from "../../components/ui/viewport";

/**
 * What had the focus is gone, and the browser would start again from the top of the page: gives it
 * to what holds the list (`tabIndex={-1}`).
 */
export function focusAfterRemoval(list: HTMLElement | null): void {
	requestAnimationFrame(() => {
		if (document.activeElement === document.body) list?.focus({ preventScroll: true });
	});
}

/**
 * For a form that opens inside a list: puts the cursor in its first field, except on touch where it
 * would bring the keyboard, and gives the focus back to the button that opened it.
 */
export function useFormFocus(): RefObject<HTMLFormElement | null> {
	const form = useRef<HTMLFormElement>(null);
	useLayoutEffect(() => {
		const opener = document.activeElement;
		const list = form.current?.closest<HTMLElement>('[tabindex="-1"]') ?? null;
		if (!isTouch()) form.current?.querySelector("input")?.focus();
		return () => {
			const backToOpener = opener instanceof HTMLElement && opener !== document.body;
			focusAfterRemoval(backToOpener ? opener : list);
		};
	}, []);
	return form;
}
