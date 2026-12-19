// Which local models are loaded in memory, kept up to date from the events of the server.

import { onEvent } from "../events";
import { sendRpc } from "../helpers";
import type { LocalLlmLifecyclePayload, ModelStateEntry } from "./types";

/** By model id. */
const modelStates: Record<string, ModelStateEntry> = {};

/** Subscribe to lifecycle events. Call once on page load. */
export function initModelLifecycleTracking(): void {
	onEvent("local-llm.lifecycle", (payload: unknown) => {
		const { modelId, state, modelSizeBytes } = payload as LocalLlmLifecyclePayload;
		const known = modelId ? modelStates[modelId] : undefined;
		if (!known) return;
		known.is_loaded = state === "loaded";
		known.memory_bytes = modelSizeBytes ?? known.memory_bytes;
	});
	void readModelStates();
}

async function readModelStates(): Promise<void> {
	const res = await sendRpc<ModelStateEntry[]>("providers.local.model_states", {});
	if (!(res?.ok && Array.isArray(res.payload))) return;
	for (const entry of res.payload) modelStates[entry.model_id] = entry;
}
