/**
 * A row of the Git view leaves its list when its file is staged or discarded, and takes the focus with it. Call
 * this before, then what it returns once the repository is read again: the same button of the next row gets the
 * focus, or the first file.
 */
export function holdRowFocus(button: HTMLElement): () => void {
	const row = button.closest("li");
	const list = row?.parentElement;
	const view = button.closest<HTMLElement>(".git-view");
	const place = row && list ? [...list.children].indexOf(row) : -1;
	const control = row ? [...row.querySelectorAll("button")].indexOf(button as HTMLButtonElement) : -1;
	return () => {
		// The rows are drawn after the state that moves them.
		requestAnimationFrame(() => {
			if (document.activeElement !== document.body) return;
			const rows = list?.isConnected ? list.children : [];
			const next = rows[Math.min(place, rows.length - 1)]?.querySelectorAll("button")[control];
			(next ?? view?.querySelector<HTMLElement>(".side-file") ?? view)?.focus();
		});
	};
}
