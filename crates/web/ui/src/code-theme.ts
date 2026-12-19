// ── Colours of highlighted code ─────────────────────────────
//
// The colour tokens of the app as a Shiki theme, so that code follows the theme of the page.

import type { ThemeRegistration } from "shiki";

/** Scopes of TextMate grammars: the most precise one wins. */
const SCOPES: [color: string, scopes: string[]][] = [
	["--code-ink", ["source", "text", "variable", "punctuation", "meta.embedded", "keyword.operator"]],
	[
		"--code-keyword",
		["keyword", "storage", "variable.language", "entity.name.tag", "markup.heading", "entity.name.section"],
	],
	[
		"--code-string",
		[
			"string",
			"punctuation.definition.string",
			"markup.inline.raw",
			"constant.other.symbol",
			"markup.inserted",
			"punctuation.definition.inserted",
			"meta.diff.header.to-file",
		],
	],
	[
		"--code-number",
		["constant.numeric", "constant.language", "constant.character.escape", "support.constant", "constant.other"],
	],
	[
		"--code-function",
		["entity.name.function", "support.function", "meta.function-call.generic", "markup.underline.link"],
	],
	[
		"--code-type",
		[
			"entity.name.type",
			"entity.name.class",
			"entity.name.namespace",
			"entity.other.inherited-class",
			"entity.other.attribute-name",
			"support.type",
			"punctuation.support.type",
			"support.class",
		],
	],
	["--state-error", ["markup.deleted", "punctuation.definition.deleted", "meta.diff.header.from-file", "invalid"]],
	["--code-comment", ["comment", "punctuation.definition.comment", "markup.quote"]],
];

export const CODE_THEME: ThemeRegistration = {
	name: "antre",
	// Both themes of the app: the tokens change, not the rules.
	type: "dark",
	fg: "var(--code-ink)",
	bg: "var(--code-bg)",
	settings: SCOPES.map(([color, scope]) => ({ scope, settings: { foreground: `var(${color})` } })),
};
