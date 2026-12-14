// Key specs only, so the command palette can show them without pulling in the
// chat and session modules (the onboarding bundle shares the palette).

import { signal } from "@preact/signals";

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");
const MOD = isMac ? "⌘" : "Ctrl";

export interface ShortcutSpec {
	id: string;
	/** Translation key under `chat:shortcuts`. */
	labelKey: string;
	keys: string[];
	/** How the keys go together; default: pressed at once. */
	join?: "then" | "or";
}

/** Every shortcut, in the order the help dialog lists them. */
export const SHORTCUTS: ShortcutSpec[] = [
	{ id: "new-chat", labelKey: "newChat", keys: [MOD, "Shift", "O"] },
	{ id: "focus", labelKey: "focusComposer", keys: ["Shift", "Esc"] },
	{ id: "sidebar", labelKey: "toggleSidebar", keys: [MOD, "Shift", "S"] },
	{ id: "next", labelKey: "nextSession", keys: ["Alt", "Shift", "↓"] },
	{ id: "prev", labelKey: "prevSession", keys: ["Alt", "Shift", "↑"] },
	{ id: "copy", labelKey: "copyLast", keys: ["Alt", "Shift", "C"] },
	{ id: "queueMessage", labelKey: "queueMessage", keys: ["Enter"] },
	{ id: "steerQueued", labelKey: "steerQueued", keys: ["Alt", "Enter"] },
	{ id: "sendQueuedNow", labelKey: "sendQueuedNow", keys: [MOD, "Enter"] },
	{ id: "stop", labelKey: "stop", keys: ["Esc"] },
	{ id: "edit", labelKey: "editEarlier", keys: ["Esc", "Esc"], join: "then" },
	{ id: "history", labelKey: "promptHistory", keys: ["↑", "↓"], join: "or" },
	{ id: "historySearch", labelKey: "searchPrompts", keys: ["Ctrl", "R"] },
	{ id: "palette", labelKey: "palette", keys: [MOD, "K"] },
	{ id: "pane-1", labelKey: "terminalPane", keys: [MOD, "Alt", "1"] },
	{ id: "pane-2", labelKey: "filesPane", keys: [MOD, "Alt", "2"] },
	{ id: "pane-3", labelKey: "changesPane", keys: [MOD, "Alt", "3"] },
	{ id: "pane-4", labelKey: "browserPane", keys: [MOD, "Alt", "4"] },
	{ id: "pane-5", labelKey: "sideQuestionsPane", keys: [MOD, "Alt", "5"] },
	{ id: "pane-0", labelKey: "togglePanes", keys: [MOD, "Alt", "0"] },
	{ id: "pane-prev", labelKey: "prevPane", keys: [MOD, "Alt", "["] },
	{ id: "pane-next", labelKey: "nextPane", keys: [MOD, "Alt", "]"] },
	{ id: "pane-close", labelKey: "closePaneTab", keys: [MOD, "Alt", "W"] },
	{ id: "help", labelKey: "help", keys: [MOD, "/"] },
];

export function shortcutText(id: string): string {
	const spec = SHORTCUTS.find((entry) => entry.id === id);
	return spec ? spec.keys.join(spec.join ? " " : "+") : "";
}

export const shortcutsHelpOpen = signal(false);
