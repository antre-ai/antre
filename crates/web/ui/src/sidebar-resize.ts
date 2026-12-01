// ── Resizable sidebar ───────────────────────────────────────
//
// A drag handle on the sidebar's right edge. The width is kept per browser
// and applied through `--sidebar-width`; the collapsed rail and the phone
// drawer keep their own sizes.

import { t } from "./i18n";

const WIDTH_KEY = "antre-sidebar-width";
export const DEFAULT_SIDEBAR_WIDTH = 264;
export const MIN_SIDEBAR_WIDTH = 200;
export const MAX_SIDEBAR_WIDTH = 480;
const KEY_STEP = 24;

function clampWidth(width: number): number {
	return Math.round(Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width)));
}

function readWidth(): number {
	try {
		const raw = Number(localStorage.getItem(WIDTH_KEY));
		return Number.isFinite(raw) && raw > 0 ? clampWidth(raw) : DEFAULT_SIDEBAR_WIDTH;
	} catch {
		return DEFAULT_SIDEBAR_WIDTH;
	}
}

function applyWidth(handle: HTMLElement, width: number, persist: boolean): number {
	const clamped = clampWidth(width);
	document.documentElement.style.setProperty("--sidebar-width", `${clamped}px`);
	handle.setAttribute("aria-valuenow", String(clamped));
	if (persist) {
		try {
			localStorage.setItem(WIDTH_KEY, String(clamped));
		} catch {
			// Private windows can refuse storage; the width still applies to this page.
		}
	}
	return clamped;
}

export function initSidebarResize(): void {
	const panel = document.getElementById("sessionsPanel");
	if (!panel || panel.querySelector(".app-sidebar-handle")) return;
	const handle = document.createElement("div");
	handle.className = "app-sidebar-handle";
	handle.tabIndex = 0;
	handle.setAttribute("role", "separator");
	handle.setAttribute("aria-orientation", "vertical");
	handle.setAttribute("aria-label", t("common:sidebar.resize"));
	handle.setAttribute("aria-valuemin", String(MIN_SIDEBAR_WIDTH));
	handle.setAttribute("aria-valuemax", String(MAX_SIDEBAR_WIDTH));
	panel.appendChild(handle);
	let width = applyWidth(handle, readWidth(), false);

	handle.addEventListener("pointerdown", (event) => {
		event.preventDefault();
		handle.setPointerCapture(event.pointerId);
		const startX = event.clientX;
		const startWidth = width;
		document.body.classList.add("is-resizing-sidebar");
		const move = (moveEvent: PointerEvent) => {
			width = applyWidth(handle, startWidth + (moveEvent.clientX - startX), false);
		};
		const up = () => {
			width = applyWidth(handle, width, true);
			document.body.classList.remove("is-resizing-sidebar");
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", up);
			handle.removeEventListener("pointercancel", up);
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", up);
		handle.addEventListener("pointercancel", up);
	});
	handle.addEventListener("dblclick", () => {
		width = applyWidth(handle, DEFAULT_SIDEBAR_WIDTH, true);
	});
	handle.addEventListener("keydown", (event) => {
		if (event.key === "ArrowRight") width = applyWidth(handle, width + KEY_STEP, true);
		else if (event.key === "ArrowLeft") width = applyWidth(handle, width - KEY_STEP, true);
		else return;
		event.preventDefault();
	});
}
