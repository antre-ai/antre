// ── Reasoning effort of the session ──────────────────────────
//
// Goes to the backend as a `@reasoning-*` suffix on the model id.

import * as gon from "./gon";
import { t } from "./i18n";
import { setSessionModel } from "./models";
import { modelStore } from "./stores/model-store";
import { sessionStore } from "./stores/session-store";

export const EFFORT_VALUES: string[] = ["", "minimal", "low", "medium", "high", "xhigh", "max"];

export function effortLabel(effort: string): string {
	const map: Record<string, string> = {
		"": t("chat:reasoningOff"),
		minimal: t("chat:reasoningMinimal"),
		low: t("chat:reasoningLow"),
		medium: t("chat:reasoningMedium"),
		high: t("chat:reasoningHigh"),
		xhigh: t("chat:reasoningExtraHigh"),
		max: t("chat:reasoningMax"),
	};
	return map[effort] ?? t("chat:reasoningOff");
}

export function canChooseEffort(): boolean {
	const session = sessionStore.activeSession.value;
	void session?.dataVersion.value;
	return modelStore.supportsReasoning.value && !session?.external_agent_kind;
}

/**
 * Restoring a session applies its metadata after its history. Until then it
 * would overwrite the effort picked here.
 */
export function effortChoiceBlocked(): boolean {
	return sessionStore.refreshInProgressKey.value === sessionStore.activeSessionKey.value;
}

export function selectEffort(effort: string): void {
	if (effortChoiceBlocked()) return;
	modelStore.setReasoningEffort(effort);
	const key = sessionStore.activeSessionKey.value;
	const model = modelStore.effectiveModelId.value;
	if (key && model) setSessionModel(key, model);
}

/**
 * Forgets the effort once the model is known not to reason. A configured
 * default stays: `effectiveModelId` only adds the suffix to a model that reasons.
 */
export function dropUnsupportedEffort(): void {
	const cannotReason = !!modelStore.selectedModel.value && !modelStore.supportsReasoning.value;
	if (modelStore.reasoningEffort.value && cannotReason && !gon.get("reasoning_default")) {
		modelStore.setReasoningEffort("");
	}
}

/** Takes the effort from a session's stored model id, and gives back the id without it. */
export function restoreReasoningFromModelId(modelId: string): string {
	const parsed = modelStore.parseReasoningSuffix(modelId);
	if (modelId) modelStore.setReasoningEffort(parsed.effort);
	else if (gon.get("reasoning_default")) modelStore.setReasoningEffort(gon.get("reasoning_default") || "");
	return parsed.baseId || modelId;
}
