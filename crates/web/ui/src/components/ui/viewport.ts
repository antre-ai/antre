// What a component may ask about the screen. The CSS side is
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

/** For the scrolls that a script starts, which do not follow the setting of the system by themselves. */
export function scrollBehaviour(): ScrollBehavior {
	return matches("(prefers-reduced-motion: reduce)") ? "instant" : "smooth";
}

let lastPress: "key" | "finger" | "mouse" | undefined;

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
	// The keyboard of a screen gives no code, at least on Android: only a real one proves that it is there.
	window.addEventListener("keydown", (event) => event.code && (lastPress = "key"), true);
	window.addEventListener(
		"pointerdown",
		(event) => (lastPress = event.pointerType === "touch" ? "finger" : "mouse"),
		true,
	);
}

/**
 * Whether the focus of a text field would now raise the keyboard of the screen, over what was just opened. Not `isTouch`:
 * a narrow window may have a mouse and a keyboard, and so may a tablet.
 */
export function raisesScreenKeyboard(): boolean {
	if (lastPress === "key") return false;
	return lastPress === "finger" || matches("(pointer: coarse)");
}
