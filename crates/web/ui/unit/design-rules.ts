// What the design system refuses outside its library. Each rule looks at one file.

export interface Finding {
	file: string;
	line: number;
	rule: string;
	text: string;
}

const CONTROLS = new Set(["button", "input", "select", "textarea"]);
const BUILT_CONTROL = /createElement\(\s*["'](?:button|input|select|textarea)["']/;
/** The title of a frame is its name, and the one of the document is the name of the tab. */
const TITLE_SET = /(?<!\bdocument)\.title = |\.setAttribute\(\s*["']title["']/;

const OLD_CLASSES = [
	"provider-btn",
	"provider-key-input",
	"provider-item",
	"provider-card",
	"provider-modal",
	"modal-(?:box|overlay|header|body|footer|close)",
	"model-card",
	"model-combo",
	"model-dropdown",
	"backend-card",
	"backend-cards",
	"recommended-badge",
	"tier-badge",
	"toggle-(?:switch|slider|track)",
	"alert-(?:error|warn|warning|success|info|ok)",
	"skills-toast",
	"icon-(?!96)[a-z]",
	"logs-btn",
	"settings-btn",
	"status-dot",
];
const OLD_CLASS = new RegExp(`["'\`\\s.](${OLD_CLASSES.join("|")})[\\w-]*(?=["'\`\\s.])`);

const COLOUR =
	/["'`(:,\s](#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b(?![\w-]))|\b(?:rgba?|hsla?)\(\s*\d|\b(?:bg|text|border(?:-[trblxy])?|ring|from|to|via|fill|stroke|divide|outline|accent|shadow|decoration|caret|placeholder)-(?:black|white|(?:red|green|blue|yellow|amber|orange|gray|slate|zinc|neutral|emerald|teal|cyan|indigo|violet|purple|pink|rose|lime|sky|fuchsia|stone)-\d{2,3})\b/;

const EMOJI = /\p{Extended_Pictographic}|\\u\{1[fF]|\\u[dD]83[c-eC-E]|\\u26[aA]0/u;
const BARE_ELEMENT = /(?:^|,)\s*(?:button|input|select|textarea|h[1-6]|p|ul|li|table|td|th|label)(?=[\s{,:.[>+~]|$)/;
/** Icons and text styles: a page may place and colour them. */
const OPEN_BLOCKS = new Set(["an-i", "an-type"]);
const TEST_ID = /\b(?:testId|data-testid)="[^"]*"/g;
const DATE_OR_NUMBER = /\.toLocale(?:Date|Time)?String\(/;

const LIVE_REGION = /\baria-live\b|\brole="(?:status|alert|log)"/;

/** Only Preact writes the page: what a file or a server holds stays text. */
const RAW_HTML = /\bdangerouslySetInnerHTML\b|\.(?:inner|outer)HTML\s*\+?=(?!=)|\binsertAdjacentHTML\b/;

/** Comments are blanked, so that line numbers stay right. */
function withoutComments(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
		.replace(/(^|[\s;{}(),])\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, " "));
}

interface Tag {
	name: string;
	line: number;
	/** Its attributes, without what they hold between braces. */
	attributes: string;
}

/** The elements that a source writes in JSX, not the components: their names start with a capital letter. */
function readTags(source: string): Tag[] {
	const tags: Tag[] = [];
	for (const { 0: start, 1: name, index } of source.matchAll(/(?<![\w)\]])<([a-z][a-z0-9]*)(?=[\s>/])/g)) {
		let attributes = "";
		let depth = 0;
		for (const char of source.slice(index + start.length)) {
			if (char === "}") depth -= 1;
			if (depth === 0) {
				if (char === ">") break;
				attributes += char;
			}
			if (char === "{") depth += 1;
		}
		tags.push({ name, line: source.slice(0, index).split("\n").length, attributes });
	}
	return tags;
}

export interface Vocabulary {
	/** Blocks of `theme/ui.css`: only the library writes them. */
	library: ReadonlySet<string>;
	/** Every custom property that exists. */
	properties: ReadonlySet<string>;
}

export function readVocabulary(sheets: { ui: string; all: string }): Vocabulary {
	return {
		library: new Set(
			[...sheets.ui.matchAll(/^\s*\.(an-[a-z0-9]+)/gm)]
				.map(([, name]) => name)
				.filter((name) => !OPEN_BLOCKS.has(name)),
		),
		properties: new Set([...sheets.all.matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name)),
	};
}

export function checkScript(file: string, source: string, words: Vocabulary): Finding[] {
	const found: Finding[] = [];
	const own = new Set([...source.matchAll(/["'`](--[\w-]+)["'`]/g)].map(([, name]) => name));
	const code = withoutComments(source);
	const lines = code.split("\n");
	for (const { name, line, attributes } of readTags(code)) {
		const add = (rule: string): number => found.push({ file, line, rule, text: lines[line - 1].trim().slice(0, 140) });
		if (CONTROLS.has(name) && !/\btype="(?:hidden|file)"/.test(attributes)) add("raw control");
		if (name !== "iframe" && /(?:^|\s)title[=\s]/.test(attributes)) add("native tooltip");
		if (LIVE_REGION.test(attributes) && /\bempty:hidden\b/.test(attributes)) add("hidden status region");
	}
	lines.forEach((text, index) => {
		const add = (rule: string): number => found.push({ file, line: index + 1, rule, text: text.trim().slice(0, 140) });
		if (BUILT_CONTROL.test(text)) add("raw control");
		if (RAW_HTML.test(text)) add("raw HTML");
		if (TITLE_SET.test(text)) add("native tooltip");
		if (OLD_CLASS.test(text.replace(TEST_ID, ""))) add("old class");
		if (COLOUR.test(text)) add("hard-coded colour");
		if (EMOJI.test(text.replace(/[©®™✓✕✗✔✖↔↩↪⌫⏎▶◀☰]/gu, ""))) add("emoji");
		if (DATE_OR_NUMBER.test(text)) add("date or number out of format.ts");
		if (/\bstyle="/.test(text)) add("inline style");
		for (const [, block] of text.matchAll(/["'`\s](an-[a-z0-9]+)(?:--|__|["'`\s])/g)) {
			if (words.library.has(block)) {
				add(`class of the library (${block})`);
				break;
			}
		}
		for (const [, name] of text.matchAll(/var\((--[\w-]+)/g)) {
			if (!(words.properties.has(name) || own.has(name))) add(`unknown property ${name}`);
		}
	});
	return found;
}

export function checkSheet(file: string, source: string, words: Vocabulary): Finding[] {
	const found: Finding[] = [];
	withoutComments(source)
		.split("\n")
		.forEach((text, index) => {
			const add = (rule: string): number =>
				found.push({ file, line: index + 1, rule, text: text.trim().slice(0, 140) });
			if (COLOUR.test(text)) add("hard-coded colour");
			if (/!important/.test(text)) add("!important");
			if (/min-height:\s*(?:44|48)px/.test(text)) add("touch size set by hand");
			// What `:has()` looks for is not what the rule draws.
			const selector = (/^[^@{}]*(?:\{|,\s*$)/.exec(text)?.[0] ?? "").replace(/:has\([^)]*\)/g, "");
			const block = [...selector.matchAll(/\.(an-[a-z0-9]+)/g)].find(([, name]) => words.library.has(name));
			if (block) add(`restyles the library (${block[1]})`);
			if (BARE_ELEMENT.test(selector.replace(/\([^)]*\)/g, ""))) add("element styled everywhere");
			for (const [, name] of text.matchAll(/var\((--[\w-]+)/g)) {
				if (!words.properties.has(name)) add(`unknown property ${name}`);
			}
		});
	return found;
}
