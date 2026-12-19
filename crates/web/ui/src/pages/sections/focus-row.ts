/**
 * Runs `remove`, which takes `row` out of its list, then gives the focus to the row that took its
 * place: the focused button went away with the row, and the keyboard would start again from the top.
 */
export async function focusRow(row: Element | null, remove: () => Promise<void>): Promise<void> {
	const list = row?.parentElement;
	const index = list ? [...list.children].indexOf(row) : -1;
	await remove();
	requestAnimationFrame(() => {
		const focused = document.activeElement;
		if (!list?.isConnected || (focused && focused !== document.body)) return;
		const next = list.children[Math.min(index, list.children.length - 1)];
		next?.querySelector<HTMLElement>("button:not(:disabled), a[href]")?.focus();
	});
}
