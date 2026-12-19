// ── Math and diagrams in markdown ───────────────────────────
//
// KaTeX and Mermaid load on first use. Until then, and while their block is
// still streaming, the source shows as text.

import { useEffect, useRef, useState } from "preact/hooks";
import { renderMermaidSvg, typesetMath } from "../rich-blocks";

interface MathProps {
	tex: string;
	display: boolean;
	/** Typeset only once the block is complete, to avoid re-typesetting every delta. */
	ready: boolean;
	/** `span` keeps display math valid inside a paragraph. */
	inline?: boolean;
}

export function MathView({ tex, display, ready, inline = false }: MathProps) {
	const ref = useRef<HTMLElement>(null);
	useEffect(() => {
		if (ready && ref.current) void typesetMath(ref.current, tex, display);
	}, [tex, display, ready]);
	const className = display ? "math-display" : "math-inline";
	return inline || !display ? (
		<span ref={ref} className={className} data-tex={tex}>
			{tex}
		</span>
	) : (
		<div ref={ref as preact.RefObject<HTMLDivElement>} className={className} data-tex={tex}>
			{tex}
		</div>
	);
}

/** The theme on screen, followed when the user or the hour changes it. */
function useDataTheme(): string | undefined {
	const [theme, setTheme] = useState(document.documentElement.dataset.theme);
	useEffect(() => {
		const observer = new MutationObserver(() => setTheme(document.documentElement.dataset.theme));
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
		return () => observer.disconnect();
	}, []);
	return theme;
}

/** A mermaid diagram above its source; the source hides once the diagram renders. */
export function useMermaid(
	source: string,
	enabled: boolean,
): { figureRef: preact.RefObject<HTMLElement | null>; rendered: boolean } {
	const figureRef = useRef<HTMLElement>(null);
	const [rendered, setRendered] = useState(false);
	const theme = useDataTheme();
	// biome-ignore lint/correctness/useExhaustiveDependencies: the drawing takes its colours from the theme.
	useEffect(() => {
		if (!enabled) return;
		let cancelled = false;
		void renderMermaidSvg(source).then((svg) => {
			const figure = figureRef.current;
			if (cancelled || !(svg && figure)) return;
			figure.replaceChildren(svg);
			setRendered(true);
		});
		return () => {
			cancelled = true;
		};
	}, [source, enabled, theme]);
	return { figureRef, rendered };
}
