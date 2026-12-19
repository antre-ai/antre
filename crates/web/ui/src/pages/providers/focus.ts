import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { isTouch } from "../../components/ui/viewport";

/**
 * For a form that opens in a row of a list: brings the whole row into view, as it may be far from the
 * button that opened it, and puts the cursor in its first field. On touch, where that would bring the
 * keyboard, the form itself takes the focus (`tabIndex={-1}` and a name). With `data-opened` on the form, the page
 * gives the focus back to the button.
 */
export function useFormFocus(): RefObject<HTMLFormElement | null> {
	const form = useRef<HTMLFormElement>(null);
	useLayoutEffect(() => {
		(isTouch() ? form.current : form.current?.querySelector("input"))?.focus({ preventScroll: true });
		form.current?.closest("li")?.scrollIntoView({ block: "nearest" });
	}, []);
	return form;
}
