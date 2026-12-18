// Colours of the terminals, from the design tokens.

import type { ITerminalOptions, ITheme, Terminal } from "@xterm/xterm";

/** What has one token in both themes. */
const SHARED = {
	background: "code-bg",
	foreground: "code-ink",
	cursor: "lake",
	cursorAccent: "code-bg",
	red: "state-error",
	green: "state-ok",
	yellow: "code-number",
	blue: "state-info",
	magenta: "code-type",
	cyan: "lake",
	brightBlack: "ink-muted",
	brightRed: "state-error",
	brightGreen: "state-ok",
	brightYellow: "code-number",
	brightBlue: "state-info",
	brightMagenta: "code-type",
	brightCyan: "lake-hover",
};
/** Black stays dark and white stays light: programs use them as grounds too. */
const DARK = { black: "raised-2", white: "ink", brightWhite: "ink-strong" };
const LIGHT = { black: "ink-strong", white: "line", brightWhite: "raised" };

/** The wash of the accent cannot be told from the light ground. */
const SELECTION_ALPHA = "4d";

function terminalTheme(): ITheme {
	const root = document.documentElement;
	const style = getComputedStyle(root);
	const tokens = { ...SHARED, ...(root.dataset.theme === "light" ? LIGHT : DARK) };
	const value = (token: string): string => style.getPropertyValue(`--${token}`).trim();
	const colours = Object.entries(tokens).map(([colour, token]) => [colour, value(token)]);
	return { ...Object.fromEntries(colours), selectionBackground: `${value("lake")}${SELECTION_ALPHA}` };
}

/**
 * For `new Terminal()`. The contrast keeps readable what a program writes in
 * white on our light ground, or in a colour of its own. Its price: xterm's DOM
 * renderer also greys inverse text, such as the status line of vim, to 4.8:1.
 */
export function terminalColours(): ITerminalOptions {
	return { theme: terminalTheme(), minimumContrastRatio: 4.5 };
}

/** Follows the theme of the app until the returned function is called. */
export function followTheme(terminal: Pick<Terminal, "options">): () => void {
	const observer = new MutationObserver(() => {
		terminal.options.theme = terminalTheme();
	});
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
	return () => observer.disconnect();
}
