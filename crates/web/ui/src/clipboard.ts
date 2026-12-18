/** Puts `text` on the clipboard; false when the browser refuses both ways. */
export async function writeClipboard(text: string): Promise<boolean> {
	if (navigator.clipboard) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Refused, or not a secure context: the older command below may still work.
		}
	}
	const area = document.createElement("textarea");
	area.value = text;
	area.style.position = "fixed";
	area.style.opacity = "0";
	const focused = document.activeElement;
	document.body.appendChild(area);
	try {
		area.select();
		return document.execCommand("copy");
	} catch {
		return false;
	} finally {
		area.remove();
		if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
	}
}
