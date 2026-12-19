// The server writes the texts of the page in every language of the app
// (`ShareTexts` in crates/common/src/outside_page/texts.rs); this picks one.

import { readStored } from "../browser-storage";

export interface ShareTexts {
	conversation: string;
	views: string;
	visibility: string;
	theme: string;
	lightTheme: string;
	systemTheme: string;
	darkTheme: string;
	user: string;
	tool: string;
	done: string;
	failed: string;
	reasoning: string;
	empty: string;
	image: string;
	openImage: string;
	closeImage: string;
	play: string;
	pause: string;
	copyCode: string;
	copy: string;
	copied: string;
	copyFailed: string;
	footer: string;
}

type Languages = Record<string, ShareTexts | undefined>;

function readLanguages(): Languages {
	return JSON.parse(document.getElementById("shareTexts")?.textContent || "{}") as Languages;
}

/** Put the page in the language stored by the app, when the server wrote it in another one. */
export function applyLanguage(): { language: string; texts: ShareTexts } {
	const root = document.documentElement;
	const languages = readLanguages();
	const written = languages[root.lang];
	if (!written) throw new Error("the page has no texts");
	const stored = readStored("antre-locale") ?? "";
	const texts = languages[stored];
	if (!texts || stored === root.lang) return { language: root.lang, texts: written };

	root.lang = stored;
	const unnamed = document.querySelector("h1[data-text]") !== null;
	if (unnamed) document.title = document.title.replace(written.conversation, texts.conversation);
	for (const element of document.querySelectorAll<HTMLElement>("[data-text]")) {
		element.textContent = texts[element.dataset.text as keyof ShareTexts];
	}
	for (const element of document.querySelectorAll<HTMLElement>("[data-label]")) {
		const name = element instanceof HTMLImageElement ? "alt" : "aria-label";
		element.setAttribute(name, texts[element.dataset.label as keyof ShareTexts]);
	}
	return { language: stored, texts };
}
