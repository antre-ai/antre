// Sessions drawer on phones

let sessionsPanel: HTMLElement | null = null;
let sessionsOverlay: HTMLElement | null = null;

/** What the drawer covers: the page, and the banners above it. */
const BEHIND = ".app-main, .app-banner";

/** The page behind the drawer cannot be reached, and its menu button says whether the drawer is open. */
function reflectDrawer(open: boolean): void {
	for (const element of document.querySelectorAll<HTMLElement>(BEHIND)) element.inert = open;
	for (const button of document.querySelectorAll('[aria-controls="sessionsPanel"]')) {
		button.setAttribute("aria-expanded", String(open));
	}
}

/** The page may have drawn its button again while the drawer was open, so it is looked up. */
function focusMenuButton(): void {
	const buttons = document.querySelectorAll<HTMLElement>('[aria-controls="sessionsPanel"]');
	[...buttons].find((button) => button.offsetParent !== null)?.focus({ preventScroll: true });
}

// Check if we're in mobile view
function isMobile(): boolean {
	return window.innerWidth < 768;
}

// Open sessions panel
function openSessions(): void {
	if (!(sessionsPanel && sessionsOverlay)) return;
	sessionsPanel.classList.add("open");
	sessionsPanel.classList.remove("hidden");
	sessionsOverlay.classList.add("visible");
	document.body.style.overflow = "hidden";
	reflectDrawer(true);
	document.getElementById("sidebarCloseBtn")?.focus({ preventScroll: true });
}

/** `restoreFocus` is for a drawer that is only put away: a session chosen in it takes the focus once loaded. */
function closeSessions({ restoreFocus = true } = {}): void {
	if (!(sessionsPanel && sessionsOverlay)) return;
	const hadFocus = sessionsPanel.contains(document.activeElement) || document.activeElement === document.body;
	const wasOpen = sessionsPanel.classList.contains("open");
	sessionsPanel.classList.remove("open");
	sessionsOverlay.classList.remove("visible");
	document.body.style.overflow = "";
	reflectDrawer(false);
	if (restoreFocus && wasOpen && hadFocus) focusMenuButton();
	// On mobile, also add hidden after transition
	if (isMobile()) {
		setTimeout(() => {
			if (!sessionsPanel?.classList.contains("open")) {
				sessionsPanel?.classList.add("hidden");
			}
		}, 300);
	}
}

// Toggle sessions panel
function toggleSessions(): void {
	if (sessionsPanel?.classList.contains("open")) {
		closeSessions();
	} else {
		openSessions();
	}
}

// Leaves no delay: once loaded the session gives the focus to its message box, which an inert page refuses.
function handleSessionClick(e: Event): void {
	if (isMobile() && (e.target as HTMLElement).closest(".session-item")) closeSessions({ restoreFocus: false });
}

// Handle resize - reset states when switching between mobile/desktop
function handleResize(): void {
	if (isMobile()) return;
	if (sessionsPanel?.classList.contains("open")) reflectDrawer(false);
	sessionsOverlay?.classList.remove("visible");
	document.body.style.overflow = "";
	// Desktop CSS owns the panel's visibility, so only drop the drawer state.
	sessionsPanel?.classList.remove("open");
}

// Initialize mobile interactions
export function initMobile(): void {
	sessionsPanel = document.getElementById("sessionsPanel");
	sessionsOverlay = document.getElementById("sessionsOverlay");

	if (sessionsOverlay) {
		sessionsOverlay.addEventListener("click", () => closeSessions());
	}

	// Close sessions when clicking session items on mobile
	if (sessionsPanel) {
		sessionsPanel.addEventListener("click", handleSessionClick);
	}

	// Handle resize events
	window.addEventListener("resize", handleResize);

	// Escape key closes the drawer
	document.addEventListener("keydown", (e: KeyboardEvent) => {
		if (e.key === "Escape" && sessionsPanel?.classList.contains("open") && isMobile()) {
			// The chat under it stops the reply with the same key.
			e.preventDefault();
			closeSessions();
		}
	});

	// Touch gestures for bottom sheet (sessions panel)
	if (sessionsPanel) {
		setupBottomSheetGestures(sessionsPanel);
	}
}

// Simple swipe-down gesture to close bottom sheet
function setupBottomSheetGestures(panel: HTMLElement): void {
	let startY = 0;
	let currentY = 0;
	let isDragging = false;

	panel.addEventListener(
		"touchstart",
		(e: TouchEvent) => {
			// Only initiate drag from the top area (drag handle region)
			const touch = e.touches[0];
			const panelRect = panel.getBoundingClientRect();
			if (touch.clientY - panelRect.top < 40) {
				startY = touch.clientY;
				isDragging = true;
			}
		},
		{ passive: true },
	);

	panel.addEventListener(
		"touchmove",
		(e: TouchEvent) => {
			if (!isDragging) return;
			currentY = e.touches[0].clientY;
			const deltaY = currentY - startY;

			// Only allow dragging down
			if (deltaY > 0) {
				panel.style.transform = `translateY(${deltaY}px)`;
			}
		},
		{ passive: true },
	);

	panel.addEventListener(
		"touchend",
		() => {
			if (!isDragging) return;
			isDragging = false;

			const deltaY = currentY - startY;
			panel.style.transform = "";

			// Close if dragged more than 100px down
			if (deltaY > 100) {
				closeSessions();
			}
		},
		{ passive: true },
	);
}

// Export functions for external use
export { closeSessions, isMobile, toggleSessions };
