// ── Room of the chat header ──────────────────────────────────
//
// Names, languages, mods and open panes all change what fits in it, so the
// header is measured: it gives up one text after the other until the rest
// has its place.

import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

interface Content {
	/** Its texts and buttons. */
	key: string;
	/** The width it wants, by step already tried. */
	wants: number[];
}

function contentKey(bar: HTMLElement): string {
	return `${bar.querySelectorAll("button").length} ${bar.textContent}`;
}

/** `is-measured` gives every part its width, long names a comfortable one only. */
function wantedWidth(bar: HTMLElement): number {
	bar.classList.add("is-measured");
	const width = bar.offsetWidth;
	bar.classList.remove("is-measured");
	return width;
}

/** How many of the `last` steps the header has to give up, from 0 when all of it fits. */
export function useHeaderStep(box: RefObject<HTMLElement | null>, last: number): number {
	const [step, setStep] = useState(0);
	const shown = useRef(step);
	shown.current = step;
	const content = useRef<Content>({ key: "", wants: [] });

	const settle = (): void => {
		const bar = box.current;
		// Out of sight it has no width.
		if (!bar?.offsetWidth) return;
		const { wants } = content.current;
		wants[shown.current] ??= wantedWidth(bar);
		const room = bar.offsetWidth;
		// The first step that fits, or that was not tried yet.
		let next = 0;
		while (next < last && wants[next] > room) next += 1;
		setStep(next);
	};

	useLayoutEffect(() => {
		// What the step itself changed is no new content: it would be measured again without end.
		if (box.current) content.current.key = contentKey(box.current);
		settle();
	}, [step]);

	useLayoutEffect(() => {
		const bar = box.current;
		if (!bar) return;
		const forget = (): void => {
			content.current = { key: contentKey(bar), wants: [] };
			settle();
		};
		const changes = new MutationObserver(() => {
			if (contentKey(bar) !== content.current.key) forget();
		});
		changes.observe(bar, { subtree: true, childList: true, characterData: true });
		const size = new ResizeObserver(settle);
		size.observe(bar);
		document.fonts.addEventListener("loadingdone", forget);
		return () => {
			changes.disconnect();
			size.disconnect();
			document.fonts.removeEventListener("loadingdone", forget);
		};
	}, []);

	return step;
}
