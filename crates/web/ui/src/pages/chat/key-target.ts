// ── Whose key it is ─────────────────────────────────────────

/** Panes that send every key to a shell, a browser or a device. */
const KEY_FORWARDERS = ".xterm, .side-browser__frame.is-controlled, .side-screen__frame.is-controlled";
const TEXT_FIELDS =
	"textarea, select, [contenteditable]:not([contenteditable='false']), input:not([type='checkbox'], [type='radio'], [type='range'], [type='button'], [type='submit'])";

/**
 * Whether Escape belongs to what has the focus: a commit message, a search, a comment, a terminal. The page must then
 * not deny a request or stop the reply. The message box is the field of the chat itself.
 */
export function keepsEscape(target: EventTarget | null): boolean {
	if (!(target instanceof Element) || target.id === "chatInput") return false;
	return target.closest(KEY_FORWARDERS) !== null || target.closest(TEXT_FIELDS) !== null;
}

/** Whether a text has been started there. */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
		return target.value.trim().length > 0;
	}
	return target.isContentEditable;
}
