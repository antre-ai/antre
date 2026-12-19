// Groups the model picker's entries: starred models first, then one section per provider.

import type { ModelInfo } from "./types/model";

/** Groups with more models than this start folded, unless they hold the current model. */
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

/**
 * Starred (`preferred`) models are listed once, in `starred`, not again in
 * their provider's group. Server order is kept inside each list.
 */
export function groupModels(models: ModelInfo[], isHidden: (model: ModelInfo) => boolean = () => false): GroupedModels {
	const starred: ModelInfo[] = [];
	const byProvider = new Map<string, ModelGroup>();
	for (const model of models) {
		if (isHidden(model)) continue;
		if (model.preferred) {
			starred.push(model);
			continue;
		}
		const provider = model.provider || "";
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
