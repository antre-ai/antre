// ── ANSI text → styled segments ─────────────────────────────
//
// Parses SGR colour/weight sequences and OSC 8 hyperlinks from terminal
// output (status line scripts). Every other escape sequence is dropped.

export interface AnsiStyle {
	color?: string;
	background?: string;
	bold?: boolean;
	dim?: boolean;
	italic?: boolean;
	underline?: boolean;
	strike?: boolean;
	inverse?: boolean;
}

export interface AnsiSegment {
	text: string;
	style: AnsiStyle;
	href?: string;
}

/** The eight colours of a terminal, then their bright forms, as the tokens of the app. */
const HUES = ["state-error", "state-ok", "code-number", "state-info", "code-type", "lake"];
const BRIGHT_HUES = [...HUES.slice(0, 5), "lake-hover"];

const palette = (black: string, hues: string[], white: string): string[] =>
	[black, ...hues, white].map((token) => `var(--${token})`);

const TEXT_COLORS = [...palette("ink-muted", HUES, "ink"), ...palette("ink-muted", BRIGHT_HUES, "ink-strong")];
const GROUND_COLORS = [...palette("raised-2", HUES, "line"), ...palette("line-strong", BRIGHT_HUES, "line-strong")];

const isBlackOrWhite = (index: number): boolean => index % 8 === 0 || index % 8 === 7;
const NEUTRAL_TEXT = new Set(TEXT_COLORS.filter((_, index) => isBlackOrWhite(index)));
const HUE_GROUNDS = new Set(GROUND_COLORS.filter((_, index) => !isBlackOrWhite(index)));

/** Black or white on a hue: only the ground of the page reads on all of them in both themes. */
function readable(style: AnsiStyle): AnsiStyle {
	const { color, background } = style;
	if (!(color && background && NEUTRAL_TEXT.has(color) && HUE_GROUNDS.has(background))) return style;
	return { ...style, color: "var(--ground)" };
}

function color256(index: number, colors: string[]): string | undefined {
	if (index < 0 || index > 255) return undefined;
	if (index < 16) return colors[index];
	if (index < 232) {
		const value = index - 16;
		const levels = [0, 95, 135, 175, 215, 255];
		const r = levels[Math.floor(value / 36)];
		const g = levels[Math.floor(value / 6) % 6];
		const b = levels[value % 6];
		return `rgb(${r}, ${g}, ${b})`;
	}
	const gray = 8 + (index - 232) * 10;
	return `rgb(${gray}, ${gray}, ${gray})`;
}

/** Read an extended colour (`38;5;n` or `38;2;r;g;b`) starting at `codes[i]`. */
function extendedColor(codes: number[], i: number): { color?: string; consumed: number } {
	const colors = codes[i] === 48 ? GROUND_COLORS : TEXT_COLORS;
	if (codes[i + 1] === 5) return { color: color256(codes[i + 2] ?? -1, colors), consumed: 2 };
	if (codes[i + 1] === 2) {
		const [r, g, b] = [codes[i + 2], codes[i + 3], codes[i + 4]];
		const valid = [r, g, b].every((v) => v !== undefined && v >= 0 && v <= 255);
		return { color: valid ? `rgb(${r}, ${g}, ${b})` : undefined, consumed: 4 };
	}
	return { consumed: 0 };
}

const SIMPLE_CODES: Record<number, (style: AnsiStyle) => void> = {
	1: (s) => {
		s.bold = true;
	},
	2: (s) => {
		s.dim = true;
	},
	3: (s) => {
		s.italic = true;
	},
	4: (s) => {
		s.underline = true;
	},
	7: (s) => {
		s.inverse = true;
	},
	9: (s) => {
		s.strike = true;
	},
	22: (s) => {
		s.bold = false;
		s.dim = false;
	},
	23: (s) => {
		s.italic = false;
	},
	24: (s) => {
		s.underline = false;
	},
	27: (s) => {
		s.inverse = false;
	},
	29: (s) => {
		s.strike = false;
	},
	39: (s) => {
		s.color = undefined;
	},
	49: (s) => {
		s.background = undefined;
	},
};

/** The basic 16-colour foreground or background a code selects, if any. */
function basicColor(code: number): { key: "color" | "background"; value: string } | null {
	if (code >= 30 && code <= 37) return { key: "color", value: TEXT_COLORS[code - 30] };
	if (code >= 90 && code <= 97) return { key: "color", value: TEXT_COLORS[code - 90 + 8] };
	if (code >= 40 && code <= 47) return { key: "background", value: GROUND_COLORS[code - 40] };
	if (code >= 100 && code <= 107) return { key: "background", value: GROUND_COLORS[code - 100 + 8] };
	return null;
}

function applySgr(style: AnsiStyle, params: string): AnsiStyle {
	let next: AnsiStyle = { ...style };
	const codes = params === "" ? [0] : params.split(";").map((part) => (part === "" ? 0 : Number(part)));
	for (let i = 0; i < codes.length; i++) {
		const code = codes[i];
		const basic = basicColor(code);
		if (code === 0) next = {};
		else if (SIMPLE_CODES[code]) SIMPLE_CODES[code](next);
		else if (basic) next[basic.key] = basic.value;
		else if (code === 38 || code === 48) {
			const { color, consumed } = extendedColor(codes, i);
			next[code === 38 ? "color" : "background"] = color;
			i += consumed;
		}
	}
	return next;
}

function safeHref(url: string): string | undefined {
	return /^https?:\/\//i.test(url) ? url : undefined;
}

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
// CSI (ESC [ … final byte), OSC (ESC ] … BEL or ESC \), or a lone two-byte escape.
const ESCAPE = new RegExp(
	`${ESC}(?:\\[([0-9;?]*)([@-~])|\\]([^${BEL}${ESC}]*)(?:${BEL}|${ESC}\\\\)|[@-Z\\\\\\-_])`,
	"g",
);

/** Split one line of terminal output into styled segments. */
export function parseAnsi(line: string): AnsiSegment[] {
	const segments: AnsiSegment[] = [];
	let style: AnsiStyle = {};
	let href: string | undefined;
	let last = 0;
	const push = (text: string) => {
		if (!text) return;
		const shown = readable(style);
		segments.push(href ? { text, style: shown, href } : { text, style: shown });
	};
	for (const match of line.matchAll(ESCAPE)) {
		push(line.slice(last, match.index));
		last = (match.index ?? 0) + match[0].length;
		if (match[2] === "m") style = applySgr(style, match[1] ?? "");
		else if (match[3] !== undefined) {
			const osc = match[3];
			if (osc.startsWith("8;")) {
				const url = osc.slice(osc.indexOf(";", 2) + 1);
				href = url ? safeHref(url) : undefined;
			}
		}
	}
	push(line.slice(last));
	return segments;
}
