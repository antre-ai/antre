// Any other endpoint that speaks the OpenAI API.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Button } from "../components/ui/Button";
import { RefusalNotice } from "../components/ui/Failures";
import { TextField } from "../components/ui/Input";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { providerBaseUrlError, validateProviderKey } from "../provider-validation";
import { reasonOf } from "../refusal";
import { showConfigured, showModelChoice } from "./ModelChoice";
import { refreshProviderViews } from "./refresh-views";
import { focusFieldAtFault, isShown, type SetupStep, showStep } from "./setup";
import type { AddCustomPayload, ModelEntry, ProviderInfo } from "./types";
import {
	advance,
	createValidationProgress,
	createValidationRequestId,
	followValidation,
	type ValidationProgress,
	ValidationProgressBar,
} from "./validation-progress";

interface FieldErrors {
	endpoint?: string;
	apiKey?: string;
}

interface CustomForm {
	endpoint: Signal<string>;
	apiKey: Signal<string>;
	model: Signal<string>;
	busy: Signal<boolean>;
	fieldErrors: Signal<FieldErrors>;
	refusal: Signal<string>;
	progress: ValidationProgress;
}

interface CustomRequest {
	baseUrl: string;
	apiKey: string;
	model: string | null;
}

function CustomFields({ form }: { form: CustomForm }): VNode {
	const { endpoint, apiKey, model, fieldErrors, refusal, progress } = form;
	return (
		<>
			<TextField
				mono
				label={t("providers:custom.endpointUrl")}
				error={fieldErrors.value.endpoint}
				placeholder="https://api.example.com/v1"
				value={endpoint.value}
				onInput={(value) => {
					endpoint.value = value;
				}}
			/>
			<TextField
				type="password"
				mono
				label={t("providers:apiKey")}
				error={fieldErrors.value.apiKey}
				placeholder="sk-..."
				value={apiKey.value}
				onInput={(value) => {
					apiKey.value = value;
				}}
			/>
			<TextField
				mono
				label={t("providers:custom.modelIdOptional")}
				hint={t("providers:custom.autoDiscovery")}
				value={model.value}
				onInput={(value) => {
					model.value = value;
				}}
			/>
			<RefusalNotice reason={refusal.value} />
			<ValidationProgressBar progress={progress} />
		</>
	);
}

export function showCustomProviderForm(onBack: () => void): void {
	const form: CustomForm = {
		endpoint: signal(""),
		apiKey: signal(""),
		model: signal(""),
		busy: signal(false),
		fieldErrors: signal({}),
		refusal: signal(""),
		progress: createValidationProgress(),
	};

	function refuse(reason: string): void {
		form.progress.value = null;
		form.refusal.value = reason;
	}

	/** Goes to the choice of the models, or saves the one that was typed when the endpoint lists none. */
	async function addModels({ providerName, displayName }: AddCustomPayload, request: CustomRequest): Promise<void> {
		const { baseUrl, apiKey, model } = request;
		const requestId = createValidationRequestId();
		advance(form.progress, 12, t("providers:progress.discovering"));
		const stopFollowing = followValidation(form.progress, requestId);
		const result = await validateProviderKey(providerName, apiKey, baseUrl, model, requestId).finally(stopFollowing);
		const models = (result.models || []) as ModelEntry[];
		if (!model && (!result.valid || models.length === 0)) {
			refuse(result.error || t("providers:custom.noModelsDiscovered"));
			return;
		}
		if (models.length > 0) {
			const provider: ProviderInfo = { name: providerName, displayName, authType: "api-key", isCustom: true };
			if (isShown(step)) showModelChoice({ provider, models, credentials: null, onBack });
			return;
		}
		const saved = await sendRpc("providers.save_model", { provider: providerName, model });
		if (!saved?.ok) {
			refuse(reasonOf(saved?.error, t("providers:modal.saveModelsFailed")));
			return;
		}
		refreshProviderViews();
		if (isShown(step)) showConfigured(displayName, 1);
	}

	async function add(request: CustomRequest): Promise<void> {
		const res = await sendRpc<AddCustomPayload>("providers.add_custom", { ...request });
		if (res?.ok && res.payload) await addModels(res.payload, request);
		else refuse(reasonOf(res?.error, t("providers:custom.addFailed")));
	}

	async function save(): Promise<void> {
		if (form.busy.value) return;
		const baseUrl = form.endpoint.value.trim();
		const apiKey = form.apiKey.value.trim();
		const errors: FieldErrors = {
			endpoint: baseUrl ? (providerBaseUrlError(baseUrl) ?? undefined) : t("providers:validation.endpointRequired"),
			apiKey: apiKey ? undefined : t("providers:apiKeyRequired"),
		};
		form.fieldErrors.value = errors;
		form.refusal.value = "";
		if (errors.endpoint || errors.apiKey) {
			focusFieldAtFault();
			return;
		}
		form.busy.value = true;
		advance(form.progress, 8, t("providers:progress.saving"));
		try {
			await add({ baseUrl, apiKey, model: form.model.value.trim() || null });
		} catch (error) {
			refuse(reasonOf(error, t("providers:custom.addFailed")));
		} finally {
			form.busy.value = false;
		}
	}

	const step: SetupStep = {
		title: () => t("providers:modal.openaiCompatible"),
		content: () => <CustomFields form={form} />,
		action: () => (
			<Button type="submit" variant="primary" busy={form.busy.value}>
				{form.busy.value ? t("providers:custom.adding") : t("providers:addProvider")}
			</Button>
		),
		onSubmit: () => void save(),
		onBack,
	};
	showStep(step);
}
