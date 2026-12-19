// ── HTML and SVG snippets in replies ────────────────────────

export const PREVIEWABLE_LANGS = new Set(["html", "htm", "svg"]);

export interface Snippet {
	lang: string;
	code: string;
}

const FENCE = /^```([A-Za-z]+)[^\n]*\n([\s\S]*?)^```/gm;
const MAX_TITLE_CHARS = 80;

/** `htm` read as `html`, trailing newlines dropped, as both the markdown and the rendered block give them. */
export function normalizedSnippet(lang: string, code: string): Snippet {
	const normalized = lang.toLowerCase();
	return { lang: normalized === "htm" ? "html" : normalized, code: code.replace(/\n+$/, "") };
}

/** Closed ```html / ```svg blocks of a markdown reply, in order. */
export function snippetsOf(markdown: string): Snippet[] {
	const found: Snippet[] = [];
	for (const match of markdown.matchAll(FENCE)) {
		const lang = match[1].toLowerCase();
		if (PREVIEWABLE_LANGS.has(lang) && match[2].trim()) found.push(normalizedSnippet(lang, match[2]));
	}
	return found;
}

/** The parser decodes entities in a title, and reads no tag there. */
function decodeEntities(text: string): string {
	return new DOMParser().parseFromString(`<title>${text}`, "text/html").title;
}

/** A short name for a snippet: its `<title>`, first heading, or "" when none. */
export function snippetTitle(snippet: Snippet): string {
	const tagged =
		/<title[^>]*>([\s\S]*?)<\/title>/i.exec(snippet.code) ?? /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(snippet.code);
	if (!tagged) return "";
	const text = decodeEntities(tagged[1].replace(/<[^>]*>/g, ""))
		.replace(/\s+/g, " ")
		.trim();
	return text.length > MAX_TITLE_CHARS ? `${text.slice(0, MAX_TITLE_CHARS - 1)}…` : text;
}

/** The document to stage for a snippet; SVG gets a bare page around it. */
export function snippetDocument(snippet: Snippet): string {
	return snippet.lang === "svg" ? `<!doctype html><body style="margin:0">${snippet.code}</body>` : snippet.code;
}

/** Stable identity of a snippet, shared by its inline card and the list. */
export function snippetKey(snippet: Snippet): string {
	let hash = 5381;
	for (let index = 0; index < snippet.code.length; index++) {
		hash = (Math.imul(hash, 33) ^ snippet.code.charCodeAt(index)) >>> 0;
	}
	return `snippet:${snippet.lang}:${hash.toString(36)}:${snippet.code.length}`;
}
