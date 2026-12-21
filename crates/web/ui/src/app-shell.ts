// ── App shell: sidebar collapse, phone drawer and top bar ────

import { init as i18nReady, labelStaticElement } from "./i18n";
import { closeSessions, isMobile, toggleSessions } from "./mobile";
import { shortcutText } from "./pages/chat/shortcut-keys";

const COLLAPSED_KEY = "antre-sidebar-collapsed";

function readCollapsed(): boolean {
	try {
		return localStorage.getItem(COLLAPSED_KEY) === "1";
	} catch {
		return false;
	}
}

function writeCollapsed(collapsed: boolean): void {
	try {
		localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
	} catch {
		// Private windows can refuse storage; the toggle still works for this page.
	}
}

/** Folded by the page to make room for a pane, not by the user. */
let foldedForPane = false;
/** The user opened it again beside that pane: it stays. */
let keptBesidePane = false;

function applyCollapsed(collapsed: boolean): void {
	document.body.classList.toggle("sidebar-collapsed", collapsed);
	const btn = document.getElementById("sidebarCollapseBtn");
	if (btn) {
		labelStaticElement(btn, collapsed ? "common:sidebar.expand" : "common:sidebar.collapse");
		btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
	}
}

export function setSidebarCollapsed(collapsed: boolean): void {
	keptBesidePane = foldedForPane && !collapsed;
	foldedForPane = false;
	applyCollapsed(collapsed);
	writeCollapsed(collapsed);
}

export function foldSidebarForPane(): void {
	if (keptBesidePane || document.body.classList.contains("sidebar-collapsed")) return;
	foldedForPane = true;
	applyCollapsed(true);
}

export function unfoldSidebarAfterPane(): void {
	keptBesidePane = false;
	if (!foldedForPane) return;
	foldedForPane = false;
	applyCollapsed(false);
}

export function initAppShell(): void {
	applyCollapsed(readCollapsed());

	document.getElementById("sidebarCollapseBtn")?.addEventListener("click", () => {
		setSidebarCollapsed(!document.body.classList.contains("sidebar-collapsed"));
	});

	document.getElementById("sidebarCloseBtn")?.addEventListener("click", () => closeSessions());

	document.getElementById("mobileMenuBtn")?.addEventListener("click", (e) => {
		e.stopPropagation();
		toggleSessions();
	});

	// These live in the drawer on phones; leave it once used.
	document.getElementById("newSessionBtn")?.addEventListener("click", () => {
		if (isMobile()) closeSessions({ restoreFocus: false });
	});
	document.getElementById("commandPaletteBtn")?.addEventListener("click", () => {
		if (isMobile()) closeSessions();
	});

	// Outside a Mac the keys are words of the language, there once it is loaded.
	void i18nReady().then(showShortcutKeys, showShortcutKeys);
	window.addEventListener("antre:locale-changed", showShortcutKeys);

	document.addEventListener("keydown", (e) => {
		if (e.key === "b" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !isMobile()) {
			e.preventDefault();
			setSidebarCollapsed(!document.body.classList.contains("sidebar-collapsed"));
		}
	});
}

function showShortcutKeys(): void {
	const newChatKbd = document.getElementById("newChatKbd");
	if (newChatKbd) newChatKbd.textContent = shortcutText("new-chat");
	const paletteKbd = document.getElementById("cmdPaletteKbd");
	if (paletteKbd) paletteKbd.textContent = shortcutText("palette");
}
