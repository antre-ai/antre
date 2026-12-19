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
 * For a form that opens in a row of a list: brings the whole row into view, as it may be far from the
 * button that opened it, and puts the cursor in its first field. On touch, where that would bring the
 * keyboard, the form itself takes the focus (`tabIndex={-1}` and a name). Then gives the focus back to the button.
 */
export function useFormFocus(): RefObject<HTMLFormElement | null> {
	const form = useRef<HTMLFormElement>(null);
	useLayoutEffect(() => {
		const opener = document.activeElement;
		const row = form.current?.closest("li");
		const list = row?.closest<HTMLElement>('[tabindex="-1"]') ?? null;
		(isTouch() ? form.current : form.current?.querySelector("input"))?.focus({ preventScroll: true });
		row?.scrollIntoView({ block: "nearest" });
		return () => {
			const backToOpener = opener instanceof HTMLElement && opener !== document.body;
			focusAfterRemoval(backToOpener ? opener : list);
		};
	}, []);
	return form;
}
