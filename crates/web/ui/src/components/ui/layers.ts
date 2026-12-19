// What is open over the page: dialogs, menus, pickers. Escape closes the top
// one only, and never reaches the page under it (where it stops the agent).

import { useLayoutEffect, useRef } from "preact/hooks";

/** The boxes that open over the page. They are drawn where they are written, so what is around them gets their events. */
export const LAYERS = ".an-scrim, .an-menu-layer, .an-field-options";

interface Layer {
	onEscape: () => void;
	/** Keeps Tab inside a dialog. A layer without it leaves Tab to the one under it. */
	onTab?: (event: KeyboardEvent) => void;
}

interface OpenLayer {
	handlers: Layer;
	/** Given while drawing, where a dialog comes before what is in it. Effects run the other way round. */
	rank: number;
}

const layers: OpenLayer[] = [];
let lastRank = 0;

function onKeyDown(event: KeyboardEvent): void {
	if (event.isComposing) return;
	if (event.key === "Tab") {
		for (let index = layers.length - 1; index >= 0; index--) {
			const { onTab } = layers[index].handlers;
			if (onTab) {
				onTab(event);
				return;
			}
		}
	}
	if (event.key !== "Escape") return;
	event.preventDefault();
	event.stopPropagation();
	layers[layers.length - 1].handlers.onEscape();
}

/** True while a dialog, a menu or a picker is open: shortcuts of the page must then do nothing. */
export function hasOpenLayer(): boolean {
	return layers.length > 0;
}

/** Registers a layer while `open`; the handlers may change between renders. */
export function useLayer(open: boolean, handlers: Layer): void {
	const layer = useRef<OpenLayer>({ handlers, rank: 0 }).current;
	layer.handlers = handlers;
	if (!open) layer.rank = 0;
	else if (!layer.rank) layer.rank = ++lastRank;
	// Before the paint: a key pressed as soon as the layer shows is already for it.
	useLayoutEffect(() => {
		if (!open) return;
		if (layers.length === 0) window.addEventListener("keydown", onKeyDown, true);
		layers.push(layer);
		layers.sort((one, other) => one.rank - other.rank);
		return () => {
			layers.splice(layers.indexOf(layer), 1);
			if (layers.length === 0) window.removeEventListener("keydown", onKeyDown, true);
		};
	}, [open]);
}
