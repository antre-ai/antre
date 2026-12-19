// The key of a provider, checked before it is saved.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Button } from "../components/ui/Button";
import { ExternalLink } from "../components/ui/ExternalLink";
import { TextField } from "../components/ui/Input";
import { Notice } from "../components/ui/Notice";
import { t } from "../i18n";
import { type ApiKeyHelp, providerApiKeyHelp } from "../provider-key-help";
import { providerBaseUrlError, validateProviderKey } from "../provider-validation";
import { showConfigured, showModelChoice } from "./ModelChoice";
import { type Credentials, saveProvider } from "./save-provider";
import { focusFieldAtFault, isShown, type SetupStep, showStep } from "./setup";
import { BYOM_PROVIDERS, errorText, OPENAI_COMPATIBLE_PROVIDERS } from "./shared";
import type { ModelEntry, ProviderInfo } from "./types";
import {
	advance,
	createValidationProgress,
	createValidationRequestId,
	followValidation,
	type ValidationProgress,
	ValidationProgressBar,
} from "./validation-progress";

interface FieldErrors {
	apiKey?: string;
	endpoint?: string;
	model?: string;
}

interface ApiKeyForm {
	provider: ProviderInfo;
	apiKey: Signal<string>;
	endpoint: Signal<string>;
	model: Signal<string>;
	busy: Signal<boolean>;
	fieldErrors: Signal<FieldErrors>;
	/** What the provider or the server answered. */
	refusal: Signal<string>;
	progress: ValidationProgress;
}

function KeyHelp({ help }: { help: ApiKeyHelp }): VNode {
	return (
		<>
			{help.text} {help.url ? <ExternalLink href={help.url}>{help.label || help.url}</ExternalLink> : null}
		</>
	);
}

function ApiKeyFields({ form }: { form: ApiKeyForm }): VNode {
	const { provider, apiKey, endpoint, model, fieldErrors, refusal, progress } = form;
	const help = providerApiKeyHelp(provider);
	return (
		<>
			<TextField
				type="password"
				mono
				label={t("providers:apiKey")}
				hint={help ? <KeyHelp help={help} /> : undefined}
				error={fieldErrors.value.apiKey}
				placeholder={provider.keyOptional ? undefined : "sk-..."}
				value={apiKey.value}
				onInput={(value) => {
					apiKey.value = value;
				}}
			/>
			{OPENAI_COMPATIBLE_PROVIDERS.includes(provider.name) ? (
				<TextField
					mono
					label={t("providers:endpointOptional")}
					hint={t("providers:endpointHint")}
					error={fieldErrors.value.endpoint}
					placeholder={provider.defaultBaseUrl || "https://api.example.com/v1"}
					value={endpoint.value}
					onInput={(value) => {
						endpoint.value = value;
					}}
				/>
			) : null}
			{BYOM_PROVIDERS.includes(provider.name) ? (
				<TextField
					mono
					label={t("providers:modelId")}
					error={fieldErrors.value.model}
					placeholder="model-id"
					value={model.value}
					onInput={(value) => {
						model.value = value;
					}}
				/>
			) : null}
			{refusal.value ? (
				<Notice tone="error">
					<span className="whitespace-pre-line">{refusal.value}</span>
				</Notice>
			) : null}
			<ValidationProgressBar progress={progress} />
		</>
	);
}

function readCredentials(form: ApiKeyForm): Credentials | null {
	const { provider, apiKey, endpoint, model, fieldErrors } = form;
	const key = apiKey.value.trim();
	const endpointValue = endpoint.value.trim() || null;
	const modelValue = model.value.trim() || null;
	const errors: FieldErrors = {
		apiKey: key || provider.keyOptional ? undefined : t("providers:apiKeyRequired"),
		endpoint: providerBaseUrlError(endpointValue) ?? undefined,
		model:
			BYOM_PROVIDERS.includes(provider.name) && !modelValue ? t("providers:validation.modelIdRequired") : undefined,
	};
	fieldErrors.value = errors;
	if (errors.apiKey || errors.endpoint || errors.model) {
		focusFieldAtFault();
		return null;
	}
	return { apiKey: key || provider.name, endpoint: endpointValue, model: modelValue };
}

/** `onBack` leaves the form; the step that follows it comes back here. */
export function showApiKeyForm(provider: ProviderInfo, onBack: () => void): void {
	const form: ApiKeyForm = {
		provider,
		apiKey: signal(""),
		endpoint: signal(""),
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

	async function check(credentials: Credentials): Promise<void> {
		const requestId = createValidationRequestId();
		const stopFollowing = followValidation(form.progress, requestId);
		const { apiKey, endpoint, model } = credentials;
		const result = await validateProviderKey(provider.name, apiKey, endpoint, model, requestId).finally(stopFollowing);
		if (!result.valid) {
			refuse(result.error || t("providers:modal.connectFailedCredentials"));
			return;
		}
		advance(form.progress, 100, t("common:errors.validationComplete"));
		// The only model of these providers was just tested: there is nothing to choose.
		if (BYOM_PROVIDERS.includes(provider.name)) {
			const saved = await saveProvider({ provider, credentials, modelIds: [] });
			if (isShown(step)) showConfigured(provider.displayName, saved.displayName, 0);
			return;
		}
		if (!isShown(step)) return;
		showModelChoice({
			provider,
			models: (result.models || []) as ModelEntry[],
			credentials,
			onBack: () => showApiKeyForm(provider, onBack),
		});
	}

	async function save(): Promise<void> {
		if (form.busy.value) return;
		form.refusal.value = "";
		const credentials = readCredentials(form);
		if (!credentials) return;
		form.busy.value = true;
		advance(form.progress, 10, t("providers:progress.discovering"));
		try {
			await check(credentials);
		} catch (error) {
			refuse(errorText(error, "providers:modal.connectFailed"));
		} finally {
			form.busy.value = false;
		}
	}

	const step: SetupStep = {
		title: () => provider.displayName,
		content: () => <ApiKeyFields form={form} />,
		action: () => (
			<Button type="submit" variant="primary" busy={form.busy.value}>
				{form.busy.value ? t("common:actions.saving") : t("common:actions.save")}
			</Button>
		),
		onSubmit: () => void save(),
		onBack,
	};
	showStep(step);
}
