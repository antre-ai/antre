import { useEffect, useRef } from "preact/hooks";

/** Gives the focus to `target`, unless the user has put it somewhere. */
export function takeLostFocus(target: HTMLElement | null): void {
	if (!target || (document.activeElement && document.activeElement !== document.body)) return;
	if (target.tabIndex < 0) target.tabIndex = -1;
	target.focus();
}

/**
 * A control that goes away with the panel it closes takes the focus with it, and the
 * keyboard starts again at the top of the page. Call the returned function with the id
 * of what comes instead: it gets the focus once drawn.
 */
export function useNextFocus(): (id: string) => void {
	const nextId = useRef<string | null>(null);
	useEffect(() => {
		const target = nextId.current ? document.getElementById(nextId.current) : null;
		if (!target) return;
		nextId.current = null;
		takeLostFocus(target);
	});
	return (id) => {
		nextId.current = id;
	};
}
