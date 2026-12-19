// ── Voice provider text ──────────────────────────────────────
// The gateway sends stable provider ids and status codes; the wording lives here.

import { hasTranslation, t } from "./i18n";
import { idKey, serverText } from "./server-text";
import type { VoicePersonaResponse } from "./voice-utils";

interface VoxtralFacts {
	python?: { version?: string };
	cuda?: { memory_mb?: number };
}

export function voiceProviderDescription(id: string): string {
	const key = `settings:voiceProviders.${idKey(id)}.description`;
	return hasTranslation(key) ? t(key) : "";
}

export function voiceProviderHint(id: string): string {
	const key = `settings:voiceProviders.${idKey(id)}.hint`;
	return hasTranslation(key) ? t(key) : "";
}

export function voiceProviderStatus(status: string | undefined, id = ""): string {
	if (!status) return "";
	const code = idKey(status);
	const specific = `settings:voiceProviders.${idKey(id)}.${code}`;
	if (id && hasTranslation(specific)) return t(specific);
	const key = `settings:voiceProviders.status.${code}`;
	return hasTranslation(key) ? t(key) : status;
}

export function voxtralIssueText(code: string, facts: VoxtralFacts): string {
	const key = `settings:voiceProviders.voxtral.${idKey(code.replace(/_/g, "-"))}`;
	if (!hasTranslation(key)) return code;
	return t(key, {
		version: facts.python?.version || t("common:errors.unknown"),
		memory: facts.cuda?.memory_mb ?? 0,
	});
}

/** A text of a voice persona; the ones Antre ships are written in the language of the app. */
export function personaText(entry: VoicePersonaResponse, field: "label" | "description" | "profile"): string {
	const { persona } = entry;
	const own = field === "profile" ? persona.prompt.profile : persona[field];
	return entry.isDefault ? serverText(`settings:voicePersonas.${persona.id}.${field}`, own) : (own ?? "");
}
