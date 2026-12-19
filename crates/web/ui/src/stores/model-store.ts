// ── Model store (signal-based) ──────────────────────────────
//
// Single source of truth for model data. Both Preact components
// (auto-subscribe) and imperative code (read .value) can use this.

import { computed, signal } from "@preact/signals";
import * as gon from "../gon";
import { sendRpc } from "../helpers";
import type { ModelInfo, ReasoningSuffix, RpcResponse } from "../types";

export const REASONING_SEP = "@reasoning-";

// ── Signals ──────────────────────────────────────────────────
export const models = signal<ModelInfo[]>([]);
/** Whether a model list has arrived, from bootstrap or `models.list`. */
export const loaded = signal(false);
export const selectedModelId = signal<string>(localStorage.getItem("antre-model") || "");
export const reasoningEffort = signal<string>(
	gon.get("reasoning_default") ?? (localStorage.getItem("antre-reasoning-effort") || ""),
);
let modelListGeneration = 0;

export const selectedModel = computed<ModelInfo | null>(() => {
	const id = selectedModelId.value;
	return models.value.find((m) => m.id === id) || null;
});

/** True when the currently selected model supports extended thinking. */
export const supportsReasoning = computed<boolean>(() => {
	const m = selectedModel.value;
	return !!m?.supportsReasoning;
});

/** Model ID with @reasoning-* suffix when effort is active. */
export const effectiveModelId = computed<string>(() => {
	const id = selectedModelId.value;
	if (!id) return "";
	const effort = reasoningEffort.value;
	if (effort && supportsReasoning.value) return id + REASONING_SEP + effort;
	return id;
});

// ── Helpers ──────────────────────────────────────────────────

/** Parse a model ID that may contain a @reasoning-* suffix.
 *  Returns { baseId, effort } where effort is "" if no suffix. */
export function parseReasoningSuffix(modelId: string): ReasoningSuffix {
	if (!modelId) return { baseId: "", effort: "" };
	const idx = modelId.indexOf(REASONING_SEP);
	if (idx === -1) return { baseId: modelId, effort: "" };
	return { baseId: modelId.substring(0, idx), effort: modelId.substring(idx + REASONING_SEP.length) };
}

// ── Methods ──────────────────────────────────────────────────

/** The list that came with the page. The answer of `models.list` wins, before or after it. */
export function seed(arr: ModelInfo[]): void {
	if (loaded.value) return;
	models.value = arr;
	loaded.value = true;
}

/** Replace the full model list, and drop the answer of a fetch under way. */
export function setAll(arr: ModelInfo[]): void {
	modelListGeneration++;
	models.value = arr || [];
	loaded.value = true;
}

/** Fetch models from the server via RPC. Returns whether the response succeeded. */
export function fetch(): Promise<boolean> {
	const generation = ++modelListGeneration;
	return sendRpc("models.list", {}).then((r) => {
		const res = r as RpcResponse<ModelInfo[]>;
		if (!res?.ok) return false;
		if (generation !== modelListGeneration) return true;
		models.value = res.payload || [];
		loaded.value = true;
		if (models.value.length === 0) return true;
		let saved = localStorage.getItem("antre-model") || "";
		// If the saved model has a reasoning suffix, strip it and restore the effort
		const parsed = parseReasoningSuffix(saved);
		if (parsed.effort) {
			saved = parsed.baseId;
			if (!gon.get("reasoning_default")) setReasoningEffort(parsed.effort);
			localStorage.setItem("antre-model", saved);
		}
		const found = models.value.find((m) => m.id === saved);
		const model = found || models.value[0];
		select(model.id);
		if (!found) localStorage.setItem("antre-model", model.id);
		return true;
	});
}

/** Select a model by id. Persists to localStorage. */
export function select(id: string): void {
	selectedModelId.value = id;
}

/** Set the reasoning effort level. Empty string means off. */
export function setReasoningEffort(effort: string): void {
	reasoningEffort.value = effort || "";
	localStorage.setItem("antre-reasoning-effort", effort || "");
}

/** Look up a model by id. */
export function getById(id: string): ModelInfo | null {
	return models.value.find((m) => m.id === id) || null;
}

export const modelStore = {
	models,
	loaded,
	selectedModelId,
	selectedModel,
	reasoningEffort,
	supportsReasoning,
	effectiveModelId,
	parseReasoningSuffix,
	seed,
	setAll,
	fetch,
	select,
	setReasoningEffort,
	getById,
};
