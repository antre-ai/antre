/** What the keyboard goes on from once `row` was changed or removed. */
function nextFocus(row: Element, list: Element, index: number, around: Element[]): HTMLElement | null | undefined {
	const next = row.isConnected ? row : list.isConnected && list.children[Math.min(index, list.children.length - 1)];
	if (next) return next.querySelector<HTMLElement>("button:not(:disabled), a[href]");
	// The list went away with its last row: the title of the part of the page it was in.
	const title = around
		.filter((element) => element.isConnected)
		.map((element) => element.querySelector<HTMLElement>("h1, h2, h3, h4"))
		.find((heading) => heading !== null);
	if (title) title.tabIndex = -1;
	return title;
}

/**
 * Runs `change`, which takes `row` out of its list or the pressed button out of `row`, then gives the
 * focus to what took its place: without this the keyboard starts again from the top of the page.
 */
export async function focusRow(row: Element | null, change: () => Promise<void>): Promise<void> {
	const list = row?.parentElement;
	const index = list ? [...list.children].indexOf(row) : -1;
	const around: Element[] = [];
	for (let element = list?.parentElement; element; element = element.parentElement) around.push(element);
	await change();
	requestAnimationFrame(() => {
		const focused = document.activeElement;
		if (!list || (focused && focused !== document.body)) return;
		nextFocus(row, list, index, around)?.focus();
	});
}
