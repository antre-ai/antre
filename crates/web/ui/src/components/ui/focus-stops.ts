// What the Tab key reaches in a dialog or a popover.

export const FOCUSABLE =
	"a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]";

/** What opens the keyboard of a phone. */
export const TEXT_ENTRY = 'input:not([type="checkbox"], [type="radio"]), textarea';

function isSameRadioGroup(one: Element, other: Element): boolean {
	const both = [one, other].every((element) => element instanceof HTMLInputElement && element.type === "radio");
	return both && (one as HTMLInputElement).name === (other as HTMLInputElement).name;
}

/** Radios of one group are a single stop: the checked one. */
function isSkippedRadio(element: HTMLElement, root: HTMLElement): boolean {
	return [...root.querySelectorAll('input[type="radio"]:checked')].some(
		(checked) => checked !== element && isSameRadioGroup(checked, element),
	);
}

/** What Tab stops on, in order. */
export function tabStops(root: HTMLElement): HTMLElement[] {
	return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
		(element) =>
			element.tabIndex >= 0 &&
			element.getClientRects().length > 0 &&
			// Content of a closed <details> still has a box in Chromium.
			!element.closest("details:not([open]) > :not(summary)") &&
			!isSkippedRadio(element, root),
	);
}

/** Whether Tab, or Shift+Tab, still has somewhere to go in `root` from where the focus is. */
export function hasNextStop(root: HTMLElement, backwards: boolean): boolean {
	const focused = document.activeElement;
	// The focus may be on something that is not a stop, such as a list that a click reached.
	if (!focused || focused === root || !root.contains(focused)) return false;
	const side = backwards ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
	return tabStops(root).some(
		(stop) => focused.compareDocumentPosition(stop) & side && !isSameRadioGroup(focused, stop),
	);
}
