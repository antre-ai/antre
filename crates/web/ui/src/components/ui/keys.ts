// How the keys of a shortcut are written: the symbols of the system on a Mac,
// the names on the user's keyboard elsewhere.

import { t } from "../../i18n";

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");

const MAC_SYMBOLS: Record<string, string> = {
	Mod: "⌘",
	Ctrl: "⌃",
	Alt: "⌥",
	Shift: "⇧",
	Enter: "↩",
	Esc: "esc",
};

const NAMES: Record<string, () => string> = {
	Mod: () => t("common:keys.ctrl"),
	Ctrl: () => t("common:keys.ctrl"),
	Shift: () => t("common:keys.shift"),
	Enter: () => t("common:keys.enter"),
	Esc: () => t("common:keys.escape"),
};

/** Keys pressed together, as one text. `Mod` is Cmd on a Mac and Ctrl elsewhere. */
export function keyCombination(keys: readonly string[]): string {
	return isMac
		? keys.map((key) => MAC_SYMBOLS[key] ?? key).join("")
		: keys.map((key) => NAMES[key]?.() ?? key).join("+");
}
