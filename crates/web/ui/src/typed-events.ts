/** Extract the value from an input/select/textarea change event. */
export function targetValue(e: Event): string {
	const eventTarget = e.currentTarget ?? e.target;
	if (
		eventTarget instanceof HTMLInputElement ||
		eventTarget instanceof HTMLSelectElement ||
		eventTarget instanceof HTMLTextAreaElement
	) {
		return eventTarget.value;
	}
	return "";
}

/** Extract the checked state from a checkbox change event. */
export function targetChecked(e: Event): boolean {
	const eventTarget = e.currentTarget ?? e.target;
	return eventTarget instanceof HTMLInputElement ? eventTarget.checked : false;
}
