// ── Canvas events and the composer chips of the canvas ──

import { effect } from "@preact/signals";
import { render } from "preact";
import { connected } from "../../../signals";
import * as S from "../../../state";
import { activeSessionKey } from "../../../stores/session-store";
import { initArtifactEvents, loadArtifacts, resetArtifacts } from "./artifacts";
import { ElementChips } from "./ElementChips";
import { initCanvasEvents, loadSessionDesigns, resetCanvasPane } from "./store";

let stopSessionWatch: (() => void) | null = null;
let stopEvents: (() => void) | null = null;
let stopArtifactEvents: (() => void) | null = null;

export function mountCanvas(): void {
	const chips = S.$("canvasChipsMount");
	if (chips) render(<ElementChips />, chips);
	stopEvents = initCanvasEvents();
	stopArtifactEvents = initArtifactEvents();
	stopSessionWatch = effect(() => {
		const key = activeSessionKey.value;
		if (!connected.value) return;
		void loadSessionDesigns(key);
		void loadArtifacts();
	});
}

export function unmountCanvas(): void {
	stopSessionWatch?.();
	stopSessionWatch = null;
	stopEvents?.();
	stopEvents = null;
	stopArtifactEvents?.();
	stopArtifactEvents = null;
	const chips = S.$("canvasChipsMount");
	if (chips) render(null, chips);
	resetCanvasPane();
	resetArtifacts();
}
