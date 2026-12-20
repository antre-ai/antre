// ── App shell: sidebar collapse, phone drawer and top bar ────

import { labelStaticElement } from "./i18n";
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

export function setSidebarCollapsed(collapsed: boolean): void {
	document.body.classList.toggle("sidebar-collapsed", collapsed);
	const btn = document.getElementById("sidebarCollapseBtn");
	if (btn) {
		labelStaticElement(btn, collapsed ? "common:sidebar.expand" : "common:sidebar.collapse");
		btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
	}
	writeCollapsed(collapsed);
}

export function initAppShell(): void {
	setSidebarCollapsed(readCollapsed());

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

	const newChatKbd = document.getElementById("newChatKbd");
	if (newChatKbd) newChatKbd.textContent = shortcutText("new-chat");
	const paletteKbd = document.getElementById("cmdPaletteKbd");
	if (paletteKbd) paletteKbd.textContent = shortcutText("palette");

	document.addEventListener("keydown", (e) => {
		if (e.key === "b" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !isMobile()) {
			e.preventDefault();
			setSidebarCollapsed(!document.body.classList.contains("sidebar-collapsed"));
		}
	});
}
