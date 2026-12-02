// ── Custom OpenAI-compatible provider form ───────────────────

import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { fetchModels } from "../models";
import { providerBaseUrlError, validateProviderKey } from "../provider-validation";
import * as S from "../state";
import type { RpcResponse } from "../types";
import { showModelSelector } from "./auth-flow";
import {
	bindValidationProgressEvents,
	closeProviderModal,
	completeValidationProgress,
	createValidationProgress,
	createValidationRequestId,
	els,
	openProviderModal,
	resetValidationProgress,
	setFormError,
	setValidationProgress,
} from "./shared";
import type { AddCustomPayload, ModelEntry, ProviderInfo } from "./types";

export function showCustomProviderForm(): void {
	const m = els();
	m.title.textContent = t("providers:modal.openaiCompatible");
	m.body.textContent = "";

	const form = document.createElement("div");
	form.className = "provider-key-form";

	// Endpoint URL
	const urlLabel = document.createElement("label");
	urlLabel.className = "text-xs text-[var(--muted)]";
	urlLabel.textContent = t("providers:custom.endpointUrl");
	form.appendChild(urlLabel);

	const urlInp = document.createElement("input");
	urlInp.className = "provider-key-input";
	urlInp.type = "text";
	urlInp.placeholder = "https://api.example.com/v1";
	form.appendChild(urlInp);

	// API Key
	const keyLabel = document.createElement("label");
	keyLabel.className = "text-xs text-[var(--muted)] mt-2";
	keyLabel.textContent = t("providers:apiKey");
	form.appendChild(keyLabel);

	const keyInp = document.createElement("input");
	keyInp.className = "provider-key-input";
	keyInp.type = "password";
	keyInp.placeholder = "sk-...";
	form.appendChild(keyInp);

	// Model ID (optional)
	const modelLabel = document.createElement("label");
	modelLabel.className = "text-xs text-[var(--muted)] mt-2";
	modelLabel.textContent = t("providers:custom.modelIdOptional");
	form.appendChild(modelLabel);

	const modelInp = document.createElement("input");
	modelInp.className = "provider-key-input";
	modelInp.type = "text";
	modelInp.placeholder = t("providers:custom.autoDiscovery");
	form.appendChild(modelInp);

	const errorPanel = document.createElement("div");
	errorPanel.className = "alert-error-text text-[var(--error)] whitespace-pre-line";
	errorPanel.style.display = "none";
	form.appendChild(errorPanel);

	const validationProgress = createValidationProgress(form, "mt-1");

	const btns = document.createElement("div");
	btns.className = "btn-row";
	btns.style.marginTop = "12px";

	const backBtn = document.createElement("button");
	backBtn.className = "provider-btn provider-btn-secondary";
	backBtn.textContent = t("common:actions.back");
	backBtn.addEventListener("click", openProviderModal);
	btns.appendChild(backBtn);

	const saveBtn = document.createElement("button");
	saveBtn.className = "provider-btn";
	saveBtn.textContent = t("providers:custom.addProvider");
	saveBtn.addEventListener("click", () => {
		const url = urlInp.value.trim();
		const key = keyInp.value.trim();
		const model = modelInp.value.trim() || null;

		if (!url) {
			setFormError(errorPanel, t("providers:validation.endpointRequired"));
			return;
		}
		if (!key) {
			setFormError(errorPanel, "API key is required.");
			return;
		}
		const endpointError = providerBaseUrlError(url);
		if (endpointError) {
			setFormError(errorPanel, endpointError);
			return;
		}

		saveBtn.disabled = true;
		saveBtn.textContent = t("providers:custom.adding");
		setValidationProgress(validationProgress, 8, t("providers:progress.saving"));
		setFormError(errorPanel, null);

		sendRpc<AddCustomPayload>("providers.add_custom", { baseUrl: url, apiKey: key, model: model })
			.then((res: RpcResponse<AddCustomPayload>) => {
				if (!res?.ok) {
					saveBtn.disabled = false;
					saveBtn.textContent = t("providers:custom.addProvider");
					resetValidationProgress(validationProgress);
					setFormError(errorPanel, res?.error?.message || t("providers:custom.addFailed"));
					return;
				}
				const result = res.payload as AddCustomPayload;
				const providerName = result.providerName;
				const displayName = result.displayName;
				const requestId = createValidationRequestId();
				setValidationProgress(validationProgress, 12, t("providers:progress.discovering"));
				const stopProgressEvents = bindValidationProgressEvents(validationProgress, requestId);

				// Validate the provider to discover models
				validateProviderKey(providerName, key, url, model, requestId)
					.then((valResult) => {
						if (!(valResult.valid || model)) {
							saveBtn.disabled = false;
							saveBtn.textContent = t("providers:custom.addProvider");
							resetValidationProgress(validationProgress);
							setFormError(errorPanel, valResult.error || t("providers:custom.noModelsDiscovered"));
							return;
						}

						if (valResult.models && valResult.models.length > 0) {
							completeValidationProgress(validationProgress, "Done.");
							// Show model selector
							const customProvider: ProviderInfo = {
								name: providerName,
								displayName: displayName,
								authType: "api-key",
								keyOptional: false,
								isCustom: true,
							};
							showModelSelector(customProvider, valResult.models as ModelEntry[], key, url, model, true);
						} else if (model) {
							// Model specified manually -- save it and finish
							sendRpc("providers.save_model", { provider: providerName, model: model }).then(() => {
								completeValidationProgress(validationProgress, "Done.");
								fetchModels();
								if (S.refreshProvidersPage) S.refreshProvidersPage();
								m.body.textContent = "";
								const status = document.createElement("div");
								status.className = "provider-status";
								status.textContent = t("providers:modal.configured", { provider: displayName });
								m.body.appendChild(status);
								setTimeout(closeProviderModal, 1500);
							});
						} else {
							saveBtn.disabled = false;
							saveBtn.textContent = t("providers:custom.addProvider");
							resetValidationProgress(validationProgress);
							setFormError(errorPanel, t("providers:custom.noModelsDiscovered"));
						}
					})
					.catch((err: Error) => {
						saveBtn.disabled = false;
						saveBtn.textContent = t("providers:custom.addProvider");
						resetValidationProgress(validationProgress);
						setFormError(errorPanel, err?.message || t("providers:validationError"));
					})
					.finally(() => {
						stopProgressEvents();
					});
			})
			.catch((err: Error) => {
				saveBtn.disabled = false;
				saveBtn.textContent = t("providers:custom.addProvider");
				resetValidationProgress(validationProgress);
				setFormError(errorPanel, err?.message || t("providers:custom.addFailed"));
			});
	});
	btns.appendChild(saveBtn);
	form.appendChild(btns);
	m.body.appendChild(form);
	urlInp.focus();
}
