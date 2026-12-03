// ── Mod panels as panes ──────────────────────────────────────
//
// Each `[[contributes.panels]]` entry of a running mod becomes a pane
// `<mod-id>/panel.<id>` in the side dock. Registrations follow `modUi`: a mod
// that is disabled or revoked loses its panes at once.

import { effect } from "@preact/signals";
import { registerPane } from "../contrib/panes";
import { ModSurface } from "./ModSurface";
import { modUi, panelPaneId, startModUi } from "./store";

const ICONS: Record<string, string> = {
	puzzle: "an-i-puzzle",
	activity: "an-i-activity",
	book: "an-i-book",
	box: "an-i-box",
	branch: "an-i-branch",
	chat: "an-i-chat",
	clock: "an-i-clock",
	file: "an-i-file",
	folder: "an-i-folder",
	globe: "an-i-globe",
	graph: "an-i-graph",
	layers: "an-i-layers",
	list: "an-i-list-check",
	server: "an-i-server",
	shield: "an-i-shield",
	spark: "an-i-spark",
	star: "an-i-star",
	terminal: "an-i-terminal",
};

let stop: (() => void) | null = null;

/** Keep mod panes registered for the page's lifetime; idempotent. */
export function mountModPanes(): void {
	if (stop) return;
	startModUi();
	let disposers: (() => void)[] = [];
	stop = effect(() => {
		for (const dispose of disposers) dispose();
		disposers = [];
		for (const mod of modUi.value) {
			mod.panels.forEach((panel, index) => {
				disposers.push(
					registerPane({
						id: panelPaneId(mod.id, panel.id),
						// Attributed: a mod panel always names its mod.
						title: () => `${panel.title} · ${mod.name}`,
						icon: ICONS[panel.icon] ?? "an-i-puzzle",
						menuIcon: "icon-puzzle",
						order: 100 + index,
						render: () => <ModSurface modId={mod.id} modName={mod.name} surface={`panel.${panel.id}`} />,
					}),
				);
			});
		}
	});
}
