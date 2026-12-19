// ── Names of providers ───────────────────────────────────────

import { hasTranslation, t } from "../i18n";
import { idKey } from "../server-text";

interface NamedProvider {
	name: string;
	displayName?: string;
}

/** Brands keep their name; what Antre named itself is written in the language of the app. */
export function localizeProviderNames<T extends NamedProvider>(providers: T[]): T[] {
	return providers.map((provider) => {
		const key = `providers:names.${idKey(provider.name)}`;
		return hasTranslation(key) ? { ...provider, displayName: t(key) } : provider;
	});
}
