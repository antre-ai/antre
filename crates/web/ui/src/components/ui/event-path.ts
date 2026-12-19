/**
 * Whether an event went through something that matches `selector` on its way to the element that listens. Not
 * `closest`: by then, the click on a button or an option may have taken away what it was on.
 */
export function cameThrough(event: Event, selector: string): boolean {
	const path = event.composedPath();
	const inside = path.slice(0, path.indexOf(event.currentTarget as EventTarget));
	return inside.some((node) => node instanceof Element && node.matches(selector));
}
