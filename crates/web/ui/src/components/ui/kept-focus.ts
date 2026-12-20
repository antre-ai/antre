// An action can take away the control that started it: its button, its row, the form that held the page. The browser
// then drops the focus, and the keyboard starts again at the top. A frame that keeps the focus hands it to what is
// closest to where it was, so the parts drawn in it have nothing to do.

import { TEXT_ENTRY, tabStops } from "./focus-stops";
import { LAYERS } from "./layers";
import { raisesScreenKeyboard } from "./viewport";

const ROW = "li, tr";
const TITLE = "h1, h2, h3, h4";
const PART = "section, li, tr";
/** What a control opens: when it closes, the focus goes back to that control. See `openerOf` for `data-opened`. */
const OPENED = `${LAYERS}, aside, [data-opened]`;

interface Spot {
	element: Element;
	/** Its place among its siblings. */
	index: number;
}

/** Where the focus is, kept for when it goes. */
interface Place {
	control: HTMLElement;
	/** The control and what is around it, up to the frame. */
	path: Spot[];
	/** The dialog, the menu or the panel that the control is in, and where the focus was before. */
	opened: Element | null;
	before: Place | null;
}

/** What `focusNext` was asked for, until it is drawn or the user does something else. */
let wanted: string[] = [];
/** What has the focus for want of better: what is asked for next takes it. */
let standIn: Element | null = null;
/** What the user goes to: nothing has the focus until it is there, and the field that is left can draw the page. */
let reaching: EventTarget | null = null;

/** Whether the keyboard is nowhere: what had the focus is gone or turned off, and the user has not put it elsewhere. */
export function isFocusLost(): boolean {
	if (reaching) return false;
	const { activeElement: focused } = document;
	return !focused || focused === document.body || focused === standIn || focused.matches(":disabled");
}

function giveFocus(target: HTMLElement, options?: FocusOptions): boolean {
	if (target.tabIndex < 0) target.tabIndex = -1;
	target.focus(options);
	return document.activeElement === target;
}

function forget({ target }: Event): void {
	if (target !== standIn) wanted = [];
}

function reached(): void {
	reaching = null;
}

function reach({ relatedTarget }: FocusEvent): void {
	reaching = relatedTarget;
	// It is never there when the page is drawn without it meanwhile.
	if (reaching) setTimeout(reached);
}

function giveWanted(): boolean {
	if (wanted.length === 0 || !isFocusLost()) return false;
	const target = wanted.map((selector) => document.querySelector<HTMLElement>(selector)).find((found) => found);
	if (!(target && giveFocus(target))) return false;
	wanted = [];
	standIn = null;
	return true;
}

/**
 * Says what gets the focus once the control that has it is gone, when that is not what is closest: what opened the form
 * that closes, the panel that takes the place of a button. The first of `selectors` that is in the page takes it, and
 * they may name what is not drawn yet. Nothing happens if the user does something first.
 */
export function focusNext(...selectors: string[]): void {
	wanted = selectors;
	for (const act of ["focusin", "pointerdown", "keydown"]) document.addEventListener(act, forget, true);
	queueMicrotask(giveWanted);
}

function placeOf(control: HTMLElement, frame: Element, last: Place | null): Place {
	const path: Spot[] = [];
	for (let element: Element | null = control; element; element = element === frame ? null : element.parentElement) {
		const siblings = element.parentElement?.children ?? [];
		path.push({ element, index: Array.prototype.indexOf.call(siblings, element) });
	}
	const opened = control.closest(OPENED);
	let before = opened && last;
	while (before && opened?.contains(before.control)) ({ before } = before);
	return { control, path, opened, before };
}

/** The title that `element` is under, not that of another part drawn in it. */
function titleOf(element: Element): HTMLElement | undefined {
	return [...element.querySelectorAll<HTMLElement>(TITLE)].find((title) => {
		const part = title.closest(PART);
		return (!part || part.contains(element)) && title.getClientRects().length > 0;
	});
}

/** What `panel` names in its `data-opened`, when it does: other controls can stand between the two. */
function openerOf(panel: Element): HTMLElement | null {
	return document.getElementById(panel.getAttribute("data-opened") ?? "");
}

/** Its controls, but on a phone a text field opens the keyboard over the page. */
function stopsIn(element: Element): HTMLElement[] {
	return tabStops(element as HTMLElement).filter((stop) => !(raisesScreenKeyboard() && stop.matches(TEXT_ENTRY)));
}

/** What to go on from: what is left in the row or the form, else the next row, else the title of the part or its box. */
function closestTo({ control, path }: Place): HTMLElement | undefined {
	let gone: Spot | undefined;
	for (const spot of path) {
		const { element } = spot;
		if (!element.isConnected) {
			gone = spot;
			continue;
		}
		const isInside = !!element.closest(`${ROW}, form`);
		const stops = stopsIn(element);
		const next = gone && (isInside || gone.element.matches(ROW)) ? element.children : [];
		const inPlace = next[Math.min(gone?.index ?? 0, next.length - 1)];
		const stop = stops.find((other) => inPlace?.contains(other)) ?? (isInside ? stops[0] : undefined);
		if (stop) return stop;
		gone = undefined;
		// Turned off, and alone: it gets the focus back when it is turned on again.
		if (control.isConnected) continue;
		const title = titleOf(element);
		if (title) return title;
		if (element.matches('[role="tabpanel"]') || spot === path.at(-1)) return element as HTMLElement;
	}
	return undefined;
}

function isUsable(control: HTMLElement): boolean {
	return control.isConnected && !control.matches(":disabled");
}

/**
 * The `ref` of the element around a page, a pane or a step. When what has the focus goes away or is turned off, the
 * focus goes to the next control of its row or its form, else to the row that takes its place, else to the title of
 * the part it was in, or to the first control of a part without a title. From a dialog, an `aside` or a panel marked
 * `data-opened`, it goes back to what had it before, or to the control whose id is in `data-opened`. When another page
 * takes the place of this one, it goes to its title. Nothing happens when the user has put the focus elsewhere, or when
 * the page has given it.
 */
export function keepFocus(element: HTMLElement | null): (() => void) | undefined {
	if (!element) return;
	const frame = element;
	let place: Place | null = null;

	function onFocusIn({ target }: FocusEvent): void {
		if (target !== standIn) standIn = null;
		place = placeOf(target as HTMLElement, frame, place);
	}

	function onBlur({ relatedTarget }: FocusEvent): void {
		// Nothing is kept on the way, only once `reached` has run.
		if (relatedTarget) setTimeout(keep);
		if (relatedTarget instanceof Element && relatedTarget.closest(OPENED)) return;
		// Some browsers also tell the control that is being removed: it is still in the page at this point.
		queueMicrotask(() => {
			if (place && document.activeElement !== place.control && isUsable(place.control)) place = null;
		});
	}

	function keep(): void {
		if (giveWanted() || !place) return;
		if (isUsable(place.control)) {
			if (isFocusLost()) giveFocus(place.control, { preventScroll: true });
			else place = placeOf(place.control, frame, place.before);
			return;
		}
		if (!isFocusLost()) return;
		let from = place;
		while (from.opened && !from.opened.isConnected) {
			const opener = openerOf(from.opened);
			const before = opener ? placeOf(opener, frame, null) : from.before;
			if (!before) break;
			from = before;
		}
		const closest = isUsable(from.control) ? from.control : closestTo(from);
		if (!closest) return;
		const isControl = closest.tabIndex >= 0;
		// A box shows no ring when it has the focus: its first control takes it, when there is one.
		const next = isControl || closest.matches(TITLE) ? closest : (stopsIn(closest)[0] ?? closest);
		standIn = isControl ? null : next;
		giveFocus(next, { preventScroll: true });
	}

	giveWanted();
	document.addEventListener("blur", reach, true);
	document.addEventListener("focus", reached, true);
	frame.addEventListener("focusin", onFocusIn);
	// Not `focusout`: it comes after what the field draws when it is left.
	frame.addEventListener("blur", onBlur, true);
	const observer = new MutationObserver(keep);
	observer.observe(frame, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
	return () => {
		// A button of a page can put another page in its place: the title says which one.
		if (wanted.length === 0 && frame.matches(".an-page") && frame.contains(document.activeElement)) {
			focusNext(".an-page .an-page-title");
		}
		observer.disconnect();
		frame.removeEventListener("focusin", onFocusIn);
		frame.removeEventListener("blur", onBlur, true);
	};
}
