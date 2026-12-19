import type { RefObject } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";

let lastId = 0;

/** Not `useId`: its ids start again in each `render()` root, and the app has many. */
export function useUniqueId(): string {
	const [id] = useState(() => `an-${++lastId}`);
	return id;
}

/**
 * Draws the component again, for a native control whose owner may refuse a
 * change: the browser already shows the new value, and an owner that keeps the
 * old one does not draw.
 */
export function useRedraw(): () => void {
	const [, set] = useState({});
	return () => set({});
}

/**
 * Whether a box is under `width` px wide: a toolbar then gives up its texts
 * (`iconOnly`), whatever took the room. Not a container query: in some
 * browsers the container holds the menus and lists drawn in it. The box may
 * come later or be replaced, when the component that calls this draws it.
 */
export function useNarrow(box: RefObject<HTMLElement | null>, width: number): boolean {
	const [narrow, setNarrow] = useState(false);
	const [element, setElement] = useState<HTMLElement | null>(null);
	useLayoutEffect(() => setElement(box.current));
	useLayoutEffect(() => {
		if (!element) return;
		const measure = (): void => {
			// Out of sight it has no width: keep what it was.
			if (element.offsetWidth > 0) setNarrow(element.offsetWidth < width);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [element, width]);
	return narrow;
}
