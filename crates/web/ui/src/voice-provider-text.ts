// ── Voice provider text ──────────────────────────────────────
// The gateway sends stable provider ids and status codes; the wording lives here.

import { hasTranslation, t } from "./i18n";

interface VoxtralFacts {
	python?: { version?: string };
	cuda?: { memory_mb?: number };
}

function providerKey(id: string): string {
	return id.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

export function voiceProviderDescription(id: string): string {
	const key = `settings:voiceProviders.${providerKey(id)}.description`;
	return hasTranslation(key) ? t(key) : "";
}

export function voiceProviderHint(id: string): string {
	const key = `settings:voiceProviders.${providerKey(id)}.hint`;
	return hasTranslation(key) ? t(key) : "";
}

export function voiceProviderStatus(status: string | undefined, id = ""): string {
	if (!status) return "";
	const code = providerKey(status.replace(/_/g, "-"));
	const specific = `settings:voiceProviders.${providerKey(id)}.${code}`;
	if (id && hasTranslation(specific)) return t(specific);
	const key = `settings:voiceProviders.status.${code}`;
	return hasTranslation(key) ? t(key) : status;
}

export function voxtralIssueText(code: string, facts: VoxtralFacts): string {
	const key = `settings:voiceProviders.voxtral.${providerKey(code.replace(/_/g, "-"))}`;
	if (!hasTranslation(key)) return code;
	return t(key, {
		version: facts.python?.version || t("common:errors.unknown"),
		memory: facts.cuda?.memory_mb ?? 0,
	});
}
