// Keeps the toasts above the composer, whose height changes with what is typed and asked.

const INSET = "--toast-inset";

/** Follows the bottom of the transcript. Returns the function that gives the room back. */
export function keepToastsAbove(transcript: HTMLElement): () => void {
	const root = document.documentElement;
	const place = (): void => {
		const below = window.innerHeight - transcript.getBoundingClientRect().bottom;
		// Past half of the window, a composer on a phone would push the toasts out of it.
		const inset = Math.min(Math.max(0, below), window.innerHeight / 2);
		root.style.setProperty(INSET, `${Math.round(inset)}px`);
	};
	const observer = new ResizeObserver(place);
	observer.observe(transcript);
	place();
	return () => {
		observer.disconnect();
		root.style.removeProperty(INSET);
	};
}
