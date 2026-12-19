/**
 * The button that removed a row goes with it, and the browser then starts again
 * from the top of the page: gives the focus to what holds the list (`tabIndex={-1}`).
 */
export function focusListAfterRemoval(list: HTMLElement | null): void {
	requestAnimationFrame(() => {
		if (document.activeElement === document.body) list?.focus({ preventScroll: true });
	});
}
