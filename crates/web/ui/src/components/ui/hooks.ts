import { useState } from "preact/hooks";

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
