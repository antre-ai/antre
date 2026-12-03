// ── Pane contribution registry ──────────────────────────────
//
// The `pane` extension point of the mods SDK (plans/2026-11-28-plan-mods-sdk.md
// §4.1–4.2): core panes register as `core/pane.<name>`, mods will register as
// `<mod-id>/<local-id>`. Every registration returns an idempotent disposer.

import { signal } from "@preact/signals";
import type { ComponentChild } from "preact";

export interface PaneContext {
	sessionKey: string;
	/** False while another pane's tab is in front: pause live work. */
	visible: boolean;
}

export interface PaneContribution {
	/** `core/pane.terminal`, `acme.github-prs/pulls`. */
	id: string;
	/** Translated title. */
	title: () => string;
	/** Icon class from the `an-i-*` set (tabs). */
	icon: string;
	/** Icon class from the `icon-*` mask set (menus). */
	menuIcon?: string;
	/** Position in menus and the dock, lower first; ties break on id. */
	order: number;
	/** Digit used with Mod+Alt to open the pane. */
	shortcutDigit?: string;
	render: (context: PaneContext) => ComponentChild;
}

const ID_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\/[a-z0-9][a-z0-9._-]*$/;

export const panes = signal<PaneContribution[]>([]);

function sorted(list: PaneContribution[]): PaneContribution[] {
	return [...list].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
}

export function registerPane(pane: PaneContribution): () => void {
	if (!ID_PATTERN.test(pane.id)) throw new Error(`invalid pane id: ${pane.id}`);
	if (panes.value.some((entry) => entry.id === pane.id)) throw new Error(`duplicate pane id: ${pane.id}`);
	panes.value = sorted([...panes.value, pane]);
	let disposed = false;
	return () => {
		if (disposed) return;
		disposed = true;
		panes.value = panes.value.filter((entry) => entry !== pane);
	};
}

export function findPane(id: string): PaneContribution | undefined {
	return panes.value.find((entry) => entry.id === id);
}
