// Sessions drawer on phones

let sessionsPanel: HTMLElement | null = null;
let sessionsOverlay: HTMLElement | null = null;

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
}

// Close sessions panel
function closeSessions(): void {
	if (!(sessionsPanel && sessionsOverlay)) return;
	sessionsPanel.classList.remove("open");
	sessionsOverlay.classList.remove("visible");
	document.body.style.overflow = "";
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

// Handle session item clicks - close sessions on mobile after selection
function handleSessionClick(e: Event): void {
	if (isMobile() && (e.target as HTMLElement).closest(".session-item")) {
		setTimeout(closeSessions, 100);
	}
}

// Handle resize - reset states when switching between mobile/desktop
function handleResize(): void {
	if (isMobile()) return;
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
		sessionsOverlay.addEventListener("click", closeSessions);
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
