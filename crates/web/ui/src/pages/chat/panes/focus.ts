/**
 * Gives the focus to the first of `places` that takes it, when what had it is no longer drawn. Call this once the
 * state that removes it is set: the places are looked up after the next drawing.
 */
export function recoverFocus(...places: Array<() => HTMLElement | null | undefined>): void {
	requestAnimationFrame(() => {
		for (const find of places) {
			if (document.activeElement !== document.body) return;
			find()?.focus();
		}
	});
}
