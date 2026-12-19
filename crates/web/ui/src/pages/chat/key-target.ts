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

/** Whether Escape there can refuse what the agent asks: not in a field, nor in a message that has been started. */
export function canRefuseFrom(target: EventTarget | null): boolean {
	const isStarted = target instanceof HTMLTextAreaElement && target.value.trim().length > 0;
	return !(isStarted || keepsEscape(target));
}
