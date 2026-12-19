import { t } from "../i18n";
import { fetchModels } from "../models";
import * as S from "../state";
import type { ProviderInfo } from "./types";

/** Providers whose endpoint can be replaced by another one with the same API. */
export const OPENAI_COMPATIBLE_PROVIDERS: string[] = [
	"openai",
	"mistral",
	"openrouter",
	"cerebras",
	"minimax",
	"moonshot",
	"venice",
	"nearai",
	"ollama",
];

/** Providers that do not list their models: the user names one. */
export const BYOM_PROVIDERS: string[] = ["venice"];

function normalizeEndpointForCompare(rawUrl: string | null | undefined): string | null {
	const trimmed = rawUrl?.trim();
	if (!trimmed) return null;
	try {
		const parsed = new URL(trimmed);
		const pathname = parsed.pathname.replace(/\/+$/, "");
		return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${pathname}`;
	} catch {
		return trimmed.replace(/\/+$/, "").toLowerCase();
	}
}

/** OpenAI with another endpoint is saved as a custom provider, so it does not replace the real one. */
export function shouldUseCustomProviderForOpenAi(provider: ProviderInfo, endpoint: string | null): boolean {
	if (provider.name !== "openai") return false;
	const normalized = normalizeEndpointForCompare(endpoint);
	if (!normalized) return false;
	return normalized !== normalizeEndpointForCompare(provider.defaultBaseUrl || "https://api.openai.com/v1");
}

export function stripModelNamespace(modelId: string | null | undefined): string {
	if (!modelId) return "";
	const sep = modelId.lastIndexOf("::");
	return sep >= 0 ? modelId.slice(sep + 2) : modelId;
}

/** Shows what a setup changed, in the model picker and in the settings. */
export function refreshProviderViews(): void {
	void fetchModels();
	S.refreshProvidersPage?.();
}

export function errorText(error: unknown, fallback: string): string {
	return (error instanceof Error && error.message) || t(fallback);
}
