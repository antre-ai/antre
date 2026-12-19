// Where the server stands while it checks a key and looks for models.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Progress } from "../components/ui/Progress";
import { onEvent } from "../events";
import { t } from "../i18n";
import { stripModelNamespace } from "./shared";
import type { ValidationEventPayload } from "./types";

const VALIDATION_PROGRESS_EVENT = "providers.validate.progress";

interface ValidationStage {
	/** 0 to 100. */
	value: number;
	message: string;
}

/** Null while nothing is being checked. */
export type ValidationProgress = Signal<ValidationStage | null>;

export function createValidationProgress(): ValidationProgress {
	return signal(null);
}

/** Never goes back: the events of two attempts can cross. */
export function advance(progress: ValidationProgress, value: number, message: string): void {
	progress.value = { value: Math.max(progress.peek()?.value ?? 0, value), message };
}

function attemptNumber(value: number | undefined): number {
	return Number.isFinite(value) ? Math.max(1, Math.floor(value as number)) : 1;
}

function probeStage({ totalAttempts, attempt, modelId }: ValidationEventPayload): ValidationStage {
	const total = attemptNumber(totalAttempts);
	const current = Math.min(attemptNumber(attempt), total);
	const model = stripModelNamespace(modelId);
	const message = model
		? t("providers:progress.probingNamed", { model, attempt: current, total })
		: t("providers:progress.probing", { attempt: current, total });
	return { value: 24 + (current / total) * 62, message };
}

/** The events carry an English sentence: the phase says the same in the language of the app. */
function stageOf(payload: ValidationEventPayload): ValidationStage | null {
	const { phase, modelCount } = payload;
	switch (phase) {
		case "start":
			return { value: 8, message: t("common:errors.validationStarting") };
		case "candidates_discovered":
			return {
				value: 24,
				message: Number.isFinite(modelCount)
					? t("providers:progress.discovered", { count: modelCount })
					: t("providers:progress.discoveredAny"),
			};
		case "probe_started":
		case "probe_failed":
		case "probe_timeout":
			return probeStage(payload);
		case "probe_succeeded":
			return { value: 94, message: t("common:errors.modelProbeOk") };
		case "complete":
			return { value: 100, message: t("common:errors.validationComplete") };
		case "error":
			return { value: 98, message: t("common:errors.validationFailed") };
		default:
			return null;
	}
}

export function createValidationRequestId(): string {
	const nonce = Math.random().toString(36).slice(2, 10);
	return `validate-${Date.now()}-${nonce}`;
}

/** Follows one validation until the returned function is called. */
export function followValidation(progress: ValidationProgress, requestId: string): () => void {
	return onEvent(VALIDATION_PROGRESS_EVENT, (payload) => {
		const event = payload as ValidationEventPayload | null;
		const stage = event?.requestId === requestId ? stageOf(event) : null;
		if (stage) advance(progress, stage.value, stage.message);
	});
}

export function ValidationProgressBar({ progress }: { progress: ValidationProgress }): VNode | null {
	const stage = progress.value;
	return stage && <Progress label={stage.message} value={stage.value} />;
}
