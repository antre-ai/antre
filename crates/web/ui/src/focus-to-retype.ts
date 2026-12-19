/** Puts the user back on a refused value, ready to be typed again; the screen reader reads its error. */
export function focusToRetype(form: HTMLFormElement | null): void {
	const input = form?.querySelector("input");
	input?.focus();
	input?.select();
}
