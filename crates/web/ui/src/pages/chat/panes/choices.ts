// ── What the dock can open ──────────────────────────────────
//
// Every registered pane, plus the design canvas, which keeps its own pane
// beside the chat (opening it hides the dock).

import type { IconName } from "../../../components/ui/Icon";
import { focusNext } from "../../../components/ui/kept-focus";
import { t } from "../../../i18n";
import { paneOpen as canvasOpen, togglePane as toggleCanvasPane } from "../canvas/store";
import { shortcutText } from "../shortcut-keys";
import { dockState, openPane, paneList } from "./store";

export interface PaneChoice {
	id: string;
	title: string;
	icon: IconName;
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
		shortcut: pane.shortcutDigit ? shortcutText(`pane-${pane.shortcutDigit}`) : undefined,
		isOpen: open.includes(pane.id),
		select: () => openPane(pane.id),
	}));
	const canvas: PaneChoice = {
		id: CANVAS_CHOICE,
		title: t("panes:canvas"),
		icon: "palette",
		isOpen: canvasOpen.value,
		select: () => {
			if (!canvasOpen.peek()) toggleCanvasPane();
			// It takes the place of the dock, and of the menu this was chosen in.
			focusNext(".canvas-pane [aria-selected='true']");
		},
	};
	return [...registered, canvas];
}
