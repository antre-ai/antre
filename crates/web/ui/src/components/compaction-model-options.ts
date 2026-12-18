// ── Compaction model choices (Memory settings, agent forms) ──

import { modelStore } from "../stores/model-store";

export interface ModelOption {
	value: string;
	label: string;
}

export function modelLabel(id: string): string {
	const model = modelStore.models.value.find((m) => m.id === id);
	return model ? `${model.displayName || model.id} (${model.provider})` : id;
}

/** Every model, after an empty choice; `current` stays listed when its provider is gone. */
export function compactionModelOptions(emptyLabel: string, current: string): ModelOption[] {
	const options = [
		{ value: "", label: emptyLabel },
		...modelStore.models.value
			.filter((m) => !m.id.includes("@reasoning-"))
			.map((m) => ({ value: m.id, label: modelLabel(m.id) })),
	];
	if (current && !options.some((option) => option.value === current)) options.push({ value: current, label: current });
	return options;
}
