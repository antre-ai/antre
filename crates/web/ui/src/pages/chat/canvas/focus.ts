// Where the focus is and where it goes, for a pane that covers the chat on a phone.

/** Drawn by the chat page: this feature only finds it. */
function composerField(): HTMLTextAreaElement | null {
	return document.getElementById("chatInput") as HTMLTextAreaElement | null;
}

export function focusComposer(): void {
	composerField()?.focus();
}

/** What had the focus has left the page. */
export function focusIsLost(): boolean {
	return document.activeElement === document.body;
}

/** What a text field holds; `null` for anything else. */
export function typedText(node: EventTarget | null): string | null {
	if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) return node.value;
	return node instanceof HTMLElement && node.isContentEditable ? (node.textContent ?? "") : null;
}

/** Whether a message, or the text of the field in use, has been started. The chat page puts the focus in an empty field. */
export function isWriting(): boolean {
	return !!(composerField()?.value.trim() || typedText(document.activeElement)?.trim());
}

/** Puts the keyboard of a phone away before something covers the field. */
export function leaveField(): void {
	const { activeElement: field } = document;
	if (field instanceof HTMLElement && typedText(field) !== null) field.blur();
}
