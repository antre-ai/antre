// ── The Antre app that shows this page, if any ───────────────

import type { AntreNativeApp } from "./types/native-app";

/** Set by the desktop and mobile apps (apps/tauri) before the page runs. */
export function nativeApp(): AntreNativeApp | undefined {
	return window.__ANTRE_APP__;
}

/** The phone app registers for push by itself and fills the screen; the desktop one is a window like a browser. */
export function isMobileApp(): boolean {
	const platform = nativeApp()?.platform;
	return platform === "ios" || platform === "android";
}
