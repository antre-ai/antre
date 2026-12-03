// ── Input a live screen sends: taps, swipes, clicks, keys ───

export type ScreenMode = "touch" | "pointer";

export interface ScreenInput {
	type: string;
	[key: string]: unknown;
}

/** Below this share of the screen, a press is a tap rather than a swipe. */
const TAP_SLOP = 0.02;

const TOUCH_KEYS: Record<string, string> = {
	Enter: "enter",
	Backspace: "delete",
	Tab: "tab",
	Escape: "back",
};

const POINTER_KEYS: Record<string, string> = {
	Enter: "enter",
	Backspace: "delete",
	Delete: "forward_delete",
	Tab: "tab",
	Escape: "escape",
	ArrowUp: "up",
	ArrowDown: "down",
	ArrowLeft: "left",
	ArrowRight: "right",
	Home: "home",
	End: "end",
	PageUp: "page_up",
	PageDown: "page_down",
};

/** The input a key press sends, or `null` to let the browser have it. */
export function keyInput(
	mode: ScreenMode,
	event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">,
): ScreenInput | null {
	if (event.ctrlKey || event.metaKey) return null;
	const named = (mode === "touch" ? TOUCH_KEYS : POINTER_KEYS)[event.key];
	if (named) return { type: "key", key: named };
	if (event.key.length === 1) return { type: "text", text: event.key };
	return null;
}

/** A press from `start` to `end` (fractions) held `elapsedMs`. */
export function gestureInput(
	mode: ScreenMode,
	start: { x: number; y: number },
	end: { x: number; y: number },
	elapsedMs: number,
	button = 0,
): ScreenInput {
	const moved = Math.hypot(end.x - start.x, end.y - start.y) > TAP_SLOP;
	if (mode === "pointer") {
		return moved
			? { type: "drag", x1: start.x, y1: start.y, x2: end.x, y2: end.y }
			: { type: "click", x: end.x, y: end.y, button: button === 2 ? "right" : "left" };
	}
	if (!moved) return { type: "tap", x: end.x, y: end.y };
	return {
		type: "swipe",
		x1: start.x,
		y1: start.y,
		x2: end.x,
		y2: end.y,
		duration_ms: Math.round(Math.min(2000, Math.max(100, elapsedMs))),
	};
}

/** Scrolling: a swipe on touch screens, a wheel event on windows. */
export function wheelInput(mode: ScreenMode, at: { x: number; y: number }, deltaY: number): ScreenInput {
	if (mode === "pointer") return { type: "scroll", x: at.x, y: at.y, dy: Math.sign(deltaY) * 3 };
	const from = deltaY > 0 ? 0.65 : 0.35;
	const to = deltaY > 0 ? 0.35 : 0.65;
	return { type: "swipe", x1: at.x, y1: from, x2: at.x, y2: to, duration_ms: 250 };
}

export const clamp = (value: number): number => Math.min(1, Math.max(0, value));
