// The one way for code that builds DOM by hand to show a library component.

import type { VNode } from "preact";
import { render } from "preact";

export interface Rendered {
	/** The element the component drew. */
	readonly element: HTMLElement;
	/** Draws it again with new props, keeping its state and focus. */
	update: (node: VNode) => void;
	/** Unmounts it and takes it out of the page. */
	remove: () => void;
}

/**
 * Renders `node` at the end of `parent`:
 *
 *     const save = renderInto(buttons, <Button variant="primary" onClick={onSave}>{label}</Button>);
 *     save.update(<Button variant="primary" busy>{label}</Button>);
 *
 * The wrapper has `display: contents`, so the parent's flex or grid lays out the
 * component itself. Call `remove` for components that listen outside themselves
 * (dialogs, menus); plain controls can be dropped along with their parent.
 */
export function renderInto(parent: ParentNode & Node, node: VNode): Rendered {
	const host = document.createElement("span");
	host.className = "an-host";
	parent.appendChild(host);
	render(node, host);
	return {
		get element() {
			return host.firstElementChild as HTMLElement;
		},
		update: (next) => render(next, host),
		remove: () => {
			render(null, host);
			host.remove();
		},
	};
}
