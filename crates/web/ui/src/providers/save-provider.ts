// Saves a provider that answered, with the models chosen for it.

import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { isModelServiceNotConfigured, isTimeoutError, saveProviderKey, testModel } from "../provider-validation";
import { refreshProviderViews, shouldUseCustomProviderForOpenAi, stripModelNamespace } from "./shared";
import type { AddCustomPayload, ProviderInfo } from "./types";

export interface Credentials {
	apiKey: string;
	endpoint: string | null;
	/** The model typed by hand, for a provider that does not list its own. */
	model: string | null;
}

interface SaveRequest {
	provider: ProviderInfo;
	/** Null when they are stored already: after a sign-in, or for a custom provider. */
	credentials: Credentials | null;
	modelIds: string[];
}

interface SavedProvider {
	displayName: string;
	/** The first model was slow to answer. It is saved anyway: a local server may still be loading it. */
	timedOut: boolean;
}

interface StoredProvider {
	name: string;
	displayName: string;
	custom: boolean;
}

async function storeCredentials({ provider, credentials, modelIds }: SaveRequest): Promise<StoredProvider> {
	const known = { name: provider.name, displayName: provider.displayName, custom: false };
	if (!credentials) return known;
	const { apiKey, endpoint, model } = credentials;
	const [firstModel] = modelIds;
	if (shouldUseCustomProviderForOpenAi(provider, endpoint)) {
		const payload: Record<string, string | null> = { baseUrl: endpoint, apiKey };
		if (firstModel) payload.model = stripModelNamespace(firstModel);
		const res = await sendRpc<AddCustomPayload>("providers.add_custom", payload);
		if (!res?.ok) throw new Error(res?.error?.message || t("providers:failedToSave"));
		return {
			name: res.payload?.providerName || provider.name,
			displayName: res.payload?.displayName || provider.displayName,
			custom: true,
		};
	}
	const res = await saveProviderKey(provider.name, apiKey, endpoint, (provider.keyOptional && firstModel) || model);
	if (!res?.ok) throw new Error(res?.error?.message || t("providers:failedToSave"));
	return known;
}

/** Throws what to show when the provider refuses. */
export async function saveProvider(request: SaveRequest): Promise<SavedProvider> {
	const stored = await storeCredentials(request);
	const { displayName } = stored;
	const { modelIds } = request;
	if (modelIds.length === 0) {
		refreshProviderViews();
		return { displayName, timedOut: false };
	}
	const models = stored.custom ? modelIds.map(stripModelNamespace) : modelIds;
	const tested = stored.custom ? `${stored.name}::${models[0]}` : models[0];
	const test = await testModel(tested);
	const reason = test.ok ? "" : test.error || "";
	const timedOut = isTimeoutError(reason);
	const untestable = isModelServiceNotConfigured(reason);
	if (!(test.ok || timedOut || untestable)) throw new Error(reason || t("providers:modelTestFailed"));
	if (timedOut) console.warn("models.test timed out for", tested, "— saving models anyway");
	if (untestable) console.warn("models.test unavailable in provider settings, saving the models without a test");

	const saved = await sendRpc("providers.save_models", { provider: stored.name, models });
	if (!saved?.ok) throw new Error(saved?.error?.message || t("providers:modal.saveModelsFailed"));
	localStorage.setItem("antre-model", tested);
	refreshProviderViews();
	return { displayName, timedOut };
}
