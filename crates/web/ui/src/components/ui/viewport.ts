// The two questions a component may ask about the screen. The CSS side is
// `--control-*` in theme/tokens.css (touch) and the 767px breakpoint (phone).

const PHONE_QUERY = "(max-width: 767px)";
const TOUCH_QUERY = "(max-width: 767px), (pointer: coarse)";

function matches(query: string): boolean {
	return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

/** Narrow screens: dialogs and menus become bottom sheets. */
export function isPhone(): boolean {
	return matches(PHONE_QUERY);
}

/** Phones and touch tablets: controls take their touch height, and nothing depends on hover. */
export function isTouch(): boolean {
	return matches(TOUCH_QUERY);
}
