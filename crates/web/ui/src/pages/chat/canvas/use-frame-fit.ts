import type { CSSProperties } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

interface FrameFit {
	/** For the box that shows the frame. */
	ref: { current: HTMLDivElement | null };
	/** Under 1 when the box is narrower than the screen it shows. */
	scale: number;
	style: CSSProperties | undefined;
}

/** Lays a frame out at the width of a screen, and draws it smaller where the box has less room. Null fills the box. */
export function useFrameFit(width: number | null): FrameFit {
	const ref = useRef<HTMLDivElement>(null);
	const [box, setBox] = useState({ width: 0, height: 0 });
	useLayoutEffect(() => {
		const { current: element } = ref;
		if (!element) return;
		const measure = (): void => setBox({ width: element.clientWidth, height: element.clientHeight });
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	if (width === null) return { ref, scale: 1, style: undefined };
	const scale = box.width > 0 ? Math.min(1, box.width / width) : 1;
	if (scale === 1) return { ref, scale, style: { width: `${width}px` } };
	return {
		ref,
		scale,
		style: { width: `${width}px`, height: `${box.height / scale}px`, transform: `scale(${scale})` },
	};
}
