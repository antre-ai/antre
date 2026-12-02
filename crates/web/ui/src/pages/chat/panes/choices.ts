// ── What the dock can open ──────────────────────────────────
//
// Every registered pane, plus the design canvas, which keeps its own pane
// beside the chat (opening it hides the dock).

import { t } from "../../../i18n";
import { paneOpen as canvasOpen, togglePane as toggleCanvasPane } from "../canvas/store";
import { shortcutText } from "../shortcut-keys";
import { dockState, openPane, paneList } from "./store";

export interface PaneChoice {
	id: string;
	title: string;
	/** Icon class from the `an-i-*` set. */
	icon: string;
	/** Icon class from the `icon-*` mask set, for menus. */
	menuIcon?: string;
	shortcut?: string;
	/** Already a tab of this dock (or, for the canvas, already shown). */
	isOpen: boolean;
	select: () => void;
}

export const CANVAS_CHOICE = "core/canvas";

/** Read inside a render so the list follows open tabs and the language. */
export function paneChoices(): PaneChoice[] {
	const { open } = dockState.value;
	const registered = paneList.value.map<PaneChoice>((pane) => ({
		id: pane.id,
		title: pane.title(),
		icon: pane.icon,
		menuIcon: pane.menuIcon,
		shortcut: pane.shortcutDigit ? shortcutText(`pane-${pane.shortcutDigit}`) : undefined,
		isOpen: open.includes(pane.id),
		select: () => openPane(pane.id),
	}));
	const canvas: PaneChoice = {
		id: CANVAS_CHOICE,
		title: t("panes:canvas"),
		icon: "an-i-palette",
		menuIcon: "icon-palette",
		isOpen: canvasOpen.value,
		select: () => {
			if (!canvasOpen.peek()) toggleCanvasPane();
		},
	};
	return [...registered, canvas];
}
