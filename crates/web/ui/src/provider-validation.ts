import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { reasonOf } from "./refusal";
import type { RpcResponse } from "./types";

const MODEL_SERVICE_NOT_CONFIGURED = "model service not configured";
const MODEL_TEST_RETRY_ATTEMPTS = 40;
const MODEL_TEST_RETRY_DELAY_MS = 250;
const COMPLETION_ENDPOINT_SUFFIXES = ["/chat/completions", "/responses"];

interface ValidateKeyPayload {
	valid?: boolean;
	models?: ValidatedModel[];
	error?: string;
}

export interface ValidatedModel {
	id: string;
	displayName: string;
	provider?: string;
	supportsTools?: boolean;
}

export interface ValidateKeyResult {
	valid: boolean;
	models?: ValidatedModel[];
	error?: string;
}

export interface TestModelResult {
	ok: boolean;
	error?: string;
	/** No answer in time: a local server may still be loading the model. */
	timedOut?: boolean;
	/** The server cannot test models yet. */
	untestable?: boolean;
}

export function providerBaseUrlError(baseUrl: string | null | undefined): string | null {
	const trimmed = baseUrl?.trim().replace(/\/+$/, "") || "";
	if (!trimmed) return null;
	try {
		const parsed = new URL(trimmed);
		if (!((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname)) {
			return t("providers:validation.needScheme");
		}
	} catch {
		return t("providers:validation.invalidUrl");
	}
	const lower = trimmed.toLowerCase();
	const suffix = COMPLETION_ENDPOINT_SUFFIXES.find((value) => lower.endsWith(value));
	if (!suffix) return null;
	const suggested = trimmed.slice(0, -suffix.length) || trimmed;
	return t("providers:validation.basePath", { suggested, trimmed });
}

/**
 * Map raw error strings to user-friendly messages.
 */
export function humanizeProbeError(error: string | null | undefined): string | null | undefined {
	if (!error || typeof error !== "string") return error;
	const lower = error.toLowerCase();

	if (
		lower.includes("401") ||
		lower.includes("unauthorized") ||
		lower.includes("invalid api key") ||
		lower.includes("invalid x-api-key")
	) {
		return t("common:errors.invalidApiKey");
	}
	if (lower.includes("403") || lower.includes("forbidden")) {
		return t("providers:validation.noAccess");
	}
	if (lower.includes("permission")) {
		return error;
	}
	if (lower.includes("429") || lower.includes("rate limit") || lower.includes("too many requests")) {
		return t("providers:validation.rateLimited");
	}
	if (lower.includes("timeout") || lower.includes("timed out")) {
		return t("providers:validation.timeout");
	}
	if (lower.includes("connection refused") || lower.includes("econnrefused")) {
		return t("providers:validation.refused");
	}
	if (lower.includes("dns") || lower.includes("getaddrinfo") || lower.includes("name or service not known")) {
		return t("common:errors.endpointUnresolved");
	}
	if (lower.includes("no ollama models found")) {
		return t("providers:validation.noOllamaModels");
	}
	if (lower.includes("ollama pull")) {
		return error;
	}
	if (lower.includes("no models available for this provider")) {
		return t("providers:validation.noModels");
	}
	if (lower.includes("404") || lower.includes("not found")) {
		return t("providers:validation.modelNotFound");
	}

	return error;
}

export function isModelServiceNotConfigured(error: string): boolean {
	if (!error || typeof error !== "string") return false;
	return error.toLowerCase().includes(MODEL_SERVICE_NOT_CONFIGURED);
}

export function isTimeoutError(error: string): boolean {
	if (!error || typeof error !== "string") return false;
	const lower = error.toLowerCase();
	return lower.includes("timeout") || lower.includes("timed out");
}

/**
 * Validate provider credentials without saving them.
 * Returns { valid, models?, error? }.
 */
export async function validateProviderKey(
	provider: string,
	apiKey: string,
	baseUrl: string | null,
	model: string | null,
	requestId?: string,
): Promise<ValidateKeyResult> {
	const payload: Record<string, string> = { provider, apiKey };
	if (baseUrl) payload.baseUrl = baseUrl;
	if (model) payload.model = model;
	if (requestId) payload.requestId = requestId;

	const res = (await sendRpc("providers.validate_key", payload)) as RpcResponse<ValidateKeyPayload>;
	if (!res?.ok) {
		return {
			valid: false,
			error: humanizeProbeError(reasonOf(res?.error, t("common:errors.validateFailed"))) as string,
		};
	}

	const data = res.payload || {};
	if (data.valid) {
		return { valid: true, models: data.models || [] };
	}
	return {
		valid: false,
		error: humanizeProbeError(data.error || t("common:errors.validationFailed")) as string,
	};
}

/**
 * Test a single model from the live registry.
 * Returns { ok, error? }.
 */
export async function testModel(modelId: string): Promise<TestModelResult> {
	for (let attempt = 0; attempt < MODEL_TEST_RETRY_ATTEMPTS; attempt++) {
		const res: RpcResponse = await sendRpc("models.test", { modelId });
		if (res?.ok) {
			return { ok: true };
		}

		const reason = reasonOf(res?.error, t("common:errors.modelTestFailed"));
		const untestable = isModelServiceNotConfigured(reason);

		if (!untestable || attempt === MODEL_TEST_RETRY_ATTEMPTS - 1) {
			return {
				ok: false,
				error: humanizeProbeError(reason) as string,
				timedOut: res?.error?.code === "TIMEOUT" || isTimeoutError(reason),
				untestable,
			};
		}

		await new Promise<void>((resolve) => {
			window.setTimeout(resolve, MODEL_TEST_RETRY_DELAY_MS);
		});
	}

	return {
		ok: false,
		error: humanizeProbeError(t("common:errors.modelTestFailed")) as string,
	};
}

/**
 * Build the payload for a `providers.save_key` RPC call.
 */
export function buildSaveKeyPayload(
	providerName: string,
	apiKey: string,
	baseUrl: string | null,
	model: string | null,
): Record<string, string> {
	const payload: Record<string, string> = { provider: providerName, apiKey };
	if (baseUrl) payload.baseUrl = baseUrl;
	if (model) payload.model = model;
	return payload;
}

/**
 * Persist provider credentials via the `providers.save_key` RPC.
 * Returns the RPC response (check `.ok` for success).
 */
export function saveProviderKey(
	providerName: string,
	apiKey: string,
	baseUrl: string | null,
	model: string | null,
): Promise<RpcResponse> {
	const payload = buildSaveKeyPayload(providerName, apiKey, baseUrl, model);
	return sendRpc("providers.save_key", payload);
}
