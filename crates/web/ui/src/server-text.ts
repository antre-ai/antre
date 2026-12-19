// ── Texts sent by the server ─────────────────────────────────
// The server names things by a stable id or code and adds an English sentence.
// The wording lives in the locales; the sentence is what an id we do not know
// yet, or a text the user wrote, falls back on.

import { hasTranslation, t } from "./i18n";

/** A server id (`apple-container`, `host_key_changed`) as the part of a locale key. */
export function idKey(id: string): string {
	return id.replace(/[-_]+([a-z0-9])/gi, (_match, letter: string) => letter.toUpperCase());
}

/** The text of `key`, or the sentence of the server when no locale has it. */
export function serverText(key: string, sentence: string | null | undefined, params?: Record<string, unknown>): string {
	return hasTranslation(key, params) ? t(key, params) : (sentence ?? "");
}
