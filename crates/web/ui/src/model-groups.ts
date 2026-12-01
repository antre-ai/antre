// Groups the model picker's entries: starred models first, then one section per provider.

import type { ModelInfo } from "./types/model";

/** Sections with more models than this start collapsed, unless searched or holding the current model. */
export const COLLAPSE_AT = 8;

export interface ModelGroup {
	provider: string;
	models: ModelInfo[];
	unavailable: number;
}

export interface GroupedModels {
	starred: ModelInfo[];
	groups: ModelGroup[];
}

function matches(model: ModelInfo, words: string[], providerName: string): boolean {
	if (words.length === 0) return true;
	const haystack = `${model.displayName || ""} ${model.id} ${model.provider || ""} ${providerName}`.toLowerCase();
	return words.every((word) => haystack.includes(word));
}

/**
 * Filters `models` by every word of `query` (name, id, provider id or provider name) and
 * groups them. Starred (`preferred`) models are listed once, in `starred`, not again in
 * their provider's section. Server order is kept inside each list.
 */
export function groupModels(
	models: ModelInfo[],
	query: string,
	providerName: (provider: string) => string,
	isHidden: (model: ModelInfo) => boolean = () => false,
): GroupedModels {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const starred: ModelInfo[] = [];
	const byProvider = new Map<string, ModelGroup>();
	for (const model of models) {
		if (isHidden(model)) continue;
		const provider = model.provider || "";
		if (!matches(model, words, providerName(provider))) continue;
		if (model.preferred) {
			starred.push(model);
			continue;
		}
		let group = byProvider.get(provider);
		if (!group) {
			group = { provider, models: [], unavailable: 0 };
			byProvider.set(provider, group);
		}
		group.models.push(model);
		if (model.unsupported) group.unavailable += 1;
	}
	return { starred, groups: [...byProvider.values()] };
}

/** Whether a section shows its models. `toggled` holds the user's explicit choice, if any. */
export function isGroupOpen(group: ModelGroup, query: string, currentId: string, toggled?: boolean): boolean {
	if (query.trim()) return true;
	if (toggled !== undefined) return toggled;
	if (group.models.length <= COLLAPSE_AT) return true;
	return group.models.some((model) => model.id === currentId);
}
