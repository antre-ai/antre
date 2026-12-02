import { sendRpc } from "./helpers";
import { t } from "./i18n";
import type { RpcResponse } from "./types";

const MODEL_SERVICE_NOT_CONFIGURED = "model service not configured";
const MODEL_TEST_RETRY_ATTEMPTS = 40;
const MODEL_TEST_RETRY_DELAY_MS = 250;
const COMPLETION_ENDPOINT_SUFFIXES = ["/chat/completions", "/responses"];

interface ProbeResult {
	status?: string;
	error?: string;
}

interface DetectPayload {
	results?: ProbeResult[];
	total?: number;
	supported?: number;
	unsupported?: number;
	errors?: number;
}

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
}

export interface ValidateConnectionResult {
	ok: boolean;
	message: string | null;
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

function firstProbeFailure(payload: DetectPayload | undefined): string | null {
	const results = Array.isArray(payload?.results) ? payload?.results : [];
	const failed = results.find((r) => r?.status === "error" || r?.status === "unsupported");
	if (!failed) return null;
	if (typeof failed.error === "string" && failed.error.trim()) {
		return failed.error.trim();
	}
	return null;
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
	if (lower.includes("ollama pull")) {
		return error;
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
			error: humanizeProbeError(res?.error?.message || t("common:errors.validateFailed")) as string,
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

		const message = res?.error?.message || t("common:errors.modelTestFailed");
		const lower = String(message).toLowerCase();
		const shouldRetry = lower.includes(MODEL_SERVICE_NOT_CONFIGURED) && attempt < MODEL_TEST_RETRY_ATTEMPTS - 1;

		if (!shouldRetry) {
			return {
				ok: false,
				error: humanizeProbeError(message) as string,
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

export async function validateProviderConnection(providerName: string): Promise<ValidateConnectionResult> {
	const res = await sendRpc("models.detect_supported", {
		provider: providerName,
		reason: "provider_credentials_validation",
	});

	if (!res?.ok) {
		return {
			ok: false,
			message: res?.error?.message || t("common:errors.validateProviderFailed"),
		};
	}

	const payload = (res.payload || {}) as DetectPayload;
	const total = payload.total || 0;
	const supported = payload.supported || 0;
	const unsupported = payload.unsupported || 0;
	const errors = payload.errors || 0;

	if (supported > 0) {
		return {
			ok: true,
			message: null,
		};
	}

	// No probe targets usually means no model is configured yet.
	if (total === 0) {
		return {
			ok: true,
			message: null,
		};
	}

	let reason = firstProbeFailure(payload);
	if (!reason) {
		reason = `0/${total} models responded successfully (unsupported: ${unsupported}, errors: ${errors}).`;
	}

	return {
		ok: false,
		message: t("providers:validation.savedButFailed", { reason }),
	};
}
