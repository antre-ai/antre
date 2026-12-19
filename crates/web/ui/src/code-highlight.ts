// ── Syntax highlighting (Shiki) ────────────────────────────
//
// Lazy-loads the Shiki highlighter on app startup. Code blocks
// rendered during streaming show a language badge but no colors;
// highlighting is applied after the stream completes or when
// history messages are loaded.

import type { BundledLanguage, BundledTheme, HighlighterGeneric } from "shiki";
import { CODE_THEME } from "./code-theme";

let highlighter: HighlighterGeneric<BundledLanguage, BundledTheme> | null = null;
let highlighterInitPromise: Promise<void> | null = null;
const languageLoadPromises: Map<string, Promise<void>> = new Map();
let withoutWasm = false;

/** For a page whose policy forbids WebAssembly, which the default engine needs. Call before the first highlight. */
export function highlightWithoutWasm(): void {
	withoutWasm = true;
}

/**
 * Initialize the Shiki highlighter. Call once at app startup (fire-and-forget).
 * Safe to call multiple times -- subsequent calls are no-ops.
 */
export async function initHighlighter(): Promise<HighlighterGeneric<BundledLanguage, BundledTheme> | null> {
	if (highlighter) return highlighter;
	if (highlighterInitPromise) {
		await highlighterInitPromise;
		return highlighter;
	}
	highlighterInitPromise = (async (): Promise<void> => {
		try {
			const shiki = await import("shiki");
			// Load only the theme at startup; grammars are loaded on demand per language.
			highlighter = await shiki.createHighlighter({
				themes: [CODE_THEME],
				langs: [],
				// Shiki takes an undefined engine for a choice, not for the default one.
				...(withoutWasm && { engine: shiki.createJavaScriptRegexEngine({ forgiving: true }) }),
			});
		} catch (err) {
			console.warn("[shiki] failed to initialize highlighter:", err);
		}
	})();
	await highlighterInitPromise;
	return highlighter;
}

async function ensureLanguageLoaded(lang: string): Promise<boolean> {
	if (!(highlighter && lang)) return false;
	const loadedLangs = highlighter.getLoadedLanguages();
	if (loadedLangs.includes(lang)) return true;
	let inFlight = languageLoadPromises.get(lang);
	if (!inFlight) {
		const { loadLanguage } = highlighter;
		// It throws for a name it does not know, instead of rejecting.
		inFlight = Promise.resolve()
			.then(() => loadLanguage(lang as BundledLanguage))
			.catch(() => {
				// Unknown/unsupported language -- leave code block unhighlighted.
			})
			.finally(() => {
				languageLoadPromises.delete(lang);
			});
		languageLoadPromises.set(lang, inFlight);
	}
	await inFlight;
	return highlighter.getLoadedLanguages().includes(lang);
}

/** A highlighted token: its text and its color, which follows the theme by itself. */
export interface CodeToken {
	content: string;
	style: Record<string, string>;
}

/** Highlight `code` into lines of colored tokens, or `null` for an unknown language. */
export async function highlightToTokens(code: string, lang: string): Promise<CodeToken[][] | null> {
	await initHighlighter();
	if (!(highlighter && (await ensureLanguageLoaded(lang)))) return null;
	try {
		const result = highlighter.codeToTokens(code, {
			lang: lang as BundledLanguage,
			theme: CODE_THEME,
		});
		return result.tokens.map((line) =>
			line.map((token) => ({ content: token.content, style: { color: token.color ?? "" } })),
		);
	} catch {
		return null;
	}
}
