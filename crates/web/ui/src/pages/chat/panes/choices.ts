// ── What the dock can open ──────────────────────────────────

import type { IconName } from "../../../components/ui/Icon";
import { shortcutText } from "../shortcut-keys";
import { dockState, openPane, paneList } from "./store";

export interface PaneChoice {
	id: string;
	title: string;
	icon: IconName;
	shortcut?: string;
	/** Already a tab of this dock. */
	isOpen: boolean;
	select: () => void;
}

/** Read inside a render so the list follows open tabs and the language. */
export function paneChoices(): PaneChoice[] {
	const { open } = dockState.value;
	return paneList.value.map<PaneChoice>((pane) => ({
		id: pane.id,
		title: pane.title(),
		icon: pane.icon,
		shortcut: pane.shortcutDigit ? shortcutText(`pane-${pane.shortcutDigit}`) : undefined,
		isOpen: open.includes(pane.id),
		select: () => openPane(pane.id),
	}));
}
