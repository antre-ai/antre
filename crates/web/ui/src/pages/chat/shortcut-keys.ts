// Key specs only, so the command palette can show them without pulling in the
// chat and session modules (the onboarding bundle shares the palette).

import { signal } from "@preact/signals";
import { keyCombination } from "../../components/ui/keys";
import * as gon from "../../gon";

export { isMac } from "../../components/ui/keys";

export interface ShortcutSpec {
	id: string;
	/** Translation key under `chat:shortcuts`. */
	labelKey: string;
	/** Named as in `keyCombination`. */
	keys: string[];
	/** How the keys go together; default: pressed at once. */
	join?: "then" | "or";
	/** For a thing that some machines do not offer. */
	offered?: () => boolean;
}

/** Every shortcut, in the order the help dialog lists them. */
export const SHORTCUTS: ShortcutSpec[] = [
	{ id: "new-chat", labelKey: "newChat", keys: ["Mod", "Shift", "O"] },
	{ id: "focus", labelKey: "focusComposer", keys: ["Shift", "Esc"] },
	{ id: "sidebar", labelKey: "toggleSidebar", keys: ["Mod", "Shift", "S"] },
	{ id: "next", labelKey: "nextSession", keys: ["Alt", "Shift", "↓"] },
	{ id: "prev", labelKey: "prevSession", keys: ["Alt", "Shift", "↑"] },
	{ id: "copy", labelKey: "copyLast", keys: ["Alt", "Shift", "C"] },
	{ id: "queueMessage", labelKey: "queueMessage", keys: ["Enter"] },
	{ id: "steerQueued", labelKey: "steerQueued", keys: ["Alt", "Enter"] },
	{ id: "sendQueuedNow", labelKey: "sendQueuedNow", keys: ["Mod", "Enter"] },
	{ id: "stop", labelKey: "stop", keys: ["Esc"] },
	{ id: "edit", labelKey: "editEarlier", keys: ["Esc", "Esc"], join: "then" },
	{ id: "history", labelKey: "promptHistory", keys: ["↑", "↓"], join: "or" },
	{ id: "historySearch", labelKey: "searchPrompts", keys: ["Ctrl", "R"] },
	{ id: "last-message", labelKey: "lastMessage", keys: ["F8"] },
	{ id: "palette", labelKey: "palette", keys: ["Mod", "K"] },
	{ id: "pane-1", labelKey: "terminalPane", keys: ["Mod", "Alt", "1"] },
	{ id: "pane-2", labelKey: "filesPane", keys: ["Mod", "Alt", "2"] },
	{ id: "pane-3", labelKey: "changesPane", keys: ["Mod", "Alt", "3"] },
	{ id: "pane-4", labelKey: "browserPane", keys: ["Mod", "Alt", "4"] },
	{ id: "pane-5", labelKey: "sideQuestionsPane", keys: ["Mod", "Alt", "5"] },
	{
		id: "pane-6",
		labelKey: "emulatorsPane",
		keys: ["Mod", "Alt", "6"],
		offered: () => !!gon.get("previews")?.emulators,
	},
	{
		id: "pane-7",
		labelKey: "desktopPane",
		keys: ["Mod", "Alt", "7"],
		offered: () => !!gon.get("previews")?.desktop,
	},
	{ id: "pane-8", labelKey: "canvasPane", keys: ["Mod", "Alt", "8"] },
	{ id: "pane-0", labelKey: "togglePanes", keys: ["Mod", "Alt", "0"] },
	{ id: "pane-prev", labelKey: "prevPane", keys: ["Mod", "Alt", "["] },
	{ id: "pane-next", labelKey: "nextPane", keys: ["Mod", "Alt", "]"] },
	{ id: "pane-close", labelKey: "closePaneTab", keys: ["Mod", "Alt", "W"] },
	{ id: "help", labelKey: "help", keys: ["Mod", "/"] },
];

/** The keys of a shortcut as the user's system writes them. */
export function shortcutText(id: string): string {
	const spec = SHORTCUTS.find((entry) => entry.id === id);
	if (!spec) return "";
	return spec.join ? spec.keys.map((key) => keyCombination([key])).join(" ") : keyCombination(spec.keys);
}

export const shortcutsHelpOpen = signal(false);
