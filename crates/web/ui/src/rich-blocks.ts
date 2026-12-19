// ── Mermaid diagrams and KaTeX math in rendered markdown ────
//
// Both libraries are large, so they load on first use. Mermaid runs with
// securityLevel "strict" (its SVG output is sanitised, no click handlers)
// and KaTeX with trust off, so model output cannot inject markup.

type KatexModule = typeof import("katex");
type MermaidModule = typeof import("mermaid");

let katexPromise: Promise<KatexModule> | null = null;
let mermaidPromise: Promise<MermaidModule["default"]> | null = null;
let diagramCounter = 0;

function loadKatex(): Promise<KatexModule> {
	if (!katexPromise) {
		katexPromise = Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([mod]) => mod);
	}
	return katexPromise;
}

/** Colours and font of the diagrams, from the tokens of the theme in use. */
function diagramTheme(): Record<string, string | boolean> {
	const root = document.documentElement;
	const style = getComputedStyle(root);
	const token = (name: string): string => style.getPropertyValue(`--${name}`).trim();
	return {
		darkMode: root.dataset.theme !== "light",
		fontFamily: token("font-text"),
		fontSize: "14px",
		background: token("ground"),
		primaryColor: token("raised"),
		primaryTextColor: token("ink"),
		primaryBorderColor: token("line-strong"),
		secondaryColor: token("raised-2"),
		secondaryTextColor: token("ink"),
		secondaryBorderColor: token("line-strong"),
		tertiaryColor: token("raised-2"),
		tertiaryTextColor: token("ink"),
		tertiaryBorderColor: token("line"),
		lineColor: token("ink-muted"),
		textColor: token("ink"),
		edgeLabelBackground: token("ground"),
		clusterBkg: token("raised-2"),
		clusterBorder: token("line"),
		noteBkgColor: token("raised-2"),
		noteTextColor: token("ink"),
		noteBorderColor: token("line-strong"),
	};
}

async function loadMermaid(): Promise<MermaidModule["default"]> {
	if (!mermaidPromise) mermaidPromise = import("mermaid").then((mod) => mod.default);
	const mermaid = await mermaidPromise;
	mermaid.initialize({
		startOnLoad: false,
		securityLevel: "strict",
		theme: "base",
		themeVariables: diagramTheme(),
	});
	return mermaid;
}

/** Typeset `tex` into `element`. KaTeX builds DOM nodes; no HTML string is parsed. */
export async function typesetMath(element: HTMLElement, tex: string, display: boolean): Promise<void> {
	const katex = await loadKatex();
	if (!element.isConnected) return;
	katex.default.render(tex, element, { displayMode: display, throwOnError: false, trust: false });
}

/**
 * Render a mermaid diagram as an SVG element, or `null` if the source is
 * invalid. Mermaid returns markup; it is parsed by a detached document
 * (scripts never run there) and the SVG node imported, instead of being
 * assigned to `innerHTML`.
 */
export async function renderMermaidSvg(source: string): Promise<SVGElement | null> {
	const mermaid = await loadMermaid();
	try {
		diagramCounter += 1;
		const { svg } = await mermaid.render(`antre-mermaid-${diagramCounter}`, source);
		const parsed = new DOMParser().parseFromString(svg, "text/html").body.querySelector("svg");
		return parsed ? (document.importNode(parsed, true) as SVGElement) : null;
	} catch {
		return null;
	}
}
