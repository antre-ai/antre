import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** Ref for the highlighted option of a menu, kept visible while keys move it. */
export function useActiveOptionInView(active: number | undefined): RefObject<HTMLDivElement | null> {
	const ref = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		ref.current?.scrollIntoView({ block: "nearest" });
	}, [active]);
	return ref;
}
