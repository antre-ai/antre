// ── The keyboard on iOS ─────────────────────────────────────
//
// iOS does not shrink the page for the keyboard: it scrolls the whole page
// up, which takes the top bar off the screen. Here the page is made as tall
// as what the keyboard leaves, and kept at the top, so that the bars and the
// composer stay in place as they do on Android.

import { nativeApp } from "./native-app";

/** Below this, a change of the visible height is the browser's bars, not a keyboard. */
const KEYBOARD_MIN_PX = 120;

/** The height the keyboard covers, or 0 when it is closed. */
export function keyboardCover(pageHeight: number, visibleHeight: number): number {
	const covered = Math.round(pageHeight - visibleHeight);
	return covered >= KEYBOARD_MIN_PX ? covered : 0;
}

export function isIos(platform: string | undefined, userAgent: string, touchPoints: number): boolean {
	if (platform) return platform === "ios";
	return /iP(hone|ad|od)/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
}

export function followIosKeyboard(): void {
	const viewport = window.visualViewport;
	if (!(viewport && isIos(nativeApp()?.platform, navigator.userAgent, navigator.maxTouchPoints))) return;
	const root = document.documentElement;
	const update = (): void => {
		const covered = keyboardCover(window.innerHeight, viewport.height);
		root.classList.toggle("keyboard-open", covered > 0);
		if (covered > 0) root.style.setProperty("--page-height", `${Math.round(viewport.height)}px`);
		else root.style.removeProperty("--page-height");
		if (window.scrollY !== 0) window.scrollTo(0, 0);
	};
	viewport.addEventListener("resize", update);
	viewport.addEventListener("scroll", update);
}
