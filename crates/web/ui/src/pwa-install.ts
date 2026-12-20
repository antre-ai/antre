// PWA install banner: "Add to Home Screen" on phones.

import { h, render } from "preact";
import { InstallBanner, type InstallWay } from "./components/InstallBanner";
import { isMobileApp } from "./native-app";
import { canPromptInstall, isAndroid, isIOS, isStandalone, promptInstall, setupInstallPrompt } from "./pwa";

const DISMISS_KEY = "pwa-install-dismissed";
const DISMISS_DAYS = 7;
/** Chrome announces that it can install shortly after the page loads; later than this, it will not. */
const PROMPT_WAIT_MS = 3000;

function isDismissed(): boolean {
	const dismissed = localStorage.getItem(DISMISS_KEY);
	if (!dismissed) return false;
	const days = (Date.now() - Number.parseInt(dismissed, 10)) / (1000 * 60 * 60 * 24);
	return days < DISMISS_DAYS;
}

function isIOSSafari(): boolean {
	const ua = navigator.userAgent;
	return isIOS() && /Safari/.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS/.test(ua);
}

export function initInstallBanner(): void {
	if (isStandalone() || isMobileApp() || isDismissed()) return;
	const host = document.getElementById("installBanner");
	if (!host) return;

	const hide = (): void => render(null, host);
	const show = (way: InstallWay): void =>
		render(
			h(InstallBanner, {
				way,
				onInstall: () => {
					void promptInstall().then((result) => {
						if (result.outcome === "accepted") hide();
					});
				},
				onDismiss: () => {
					localStorage.setItem(DISMISS_KEY, Date.now().toString());
					hide();
				},
			}),
			host,
		);

	if (isIOS()) {
		show(isIOSSafari() ? "ios" : "ios-other-browser");
	} else if (isAndroid()) {
		setupInstallPrompt(() => show("prompt"));
		setTimeout(() => {
			if (!(canPromptInstall() || isStandalone())) show("android");
		}, PROMPT_WAIT_MS);
	}
}
