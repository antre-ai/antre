// Providers and their models: what the server holds, and the calls that change it.

import { signal } from "@preact/signals";
import { modelVersionScore, sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { fetchModels } from "../../models";
import { testModel } from "../../provider-validation";
import { localizeProviderNames } from "../../providers/names";
import { refusalReason, refusalText } from "../../providers/refusal";
import { stripModelNamespace } from "../../providers/shared";
import type { ProviderInfo } from "../../providers/types";
import { connected } from "../../signals";
import type { RpcResponse } from "../../types";
import type { ModelCatalogDetails } from "../../types/model";

export interface ConfiguredModel {
	id: string;
	provider: string;
	displayName?: string;
	preferred?: boolean;
	recommended?: boolean;
	createdAt?: number | null;
	disabled?: boolean;
	unsupported?: boolean;
	unsupportedReason?: string | null;
	supportsTools?: boolean;
	catalog?: ModelCatalogDetails;
}

export interface ProviderGroup {
	provider: string;
	displayName: string;
	authType: string;
	info: ProviderInfo | null;
	/** Saved preferred models, in the order they were starred. */
	starred: string[];
	models: ConfiguredModel[];
}

export type ProviderHealth = { kind: "quota"; resetsAt: number } | { kind: "error" | "ready" | "empty" };

interface DetectProgress {
	total: number;
	checked: number;
	supported: number;
	unsupported: number;
	errors: number;
}

interface ProviderStatusRow {
	provider: string;
	quotaResetsAt: number;
}

export const configuredModels = signal<ConfiguredModel[]>([]);
export const providerInfos = signal<ProviderInfo[]>([]);
export const quotaResets = signal<Map<string, number>>(new Map());
/** Whether the providers were read once: before that, nothing says that there is none. */
export const loaded = signal(false);
/** Why the last reading of the providers failed. */
export const loadError = signal("");
export const detecting = signal(false);
export const detectProgress = signal<DetectProgress | null>(null);
export const detectSummary = signal<DetectProgress | null>(null);
/** The last refresh was stopped before its end. */
export const detectStopped = signal(false);
export interface PageError {
	/** What could not be done. */
	title: string;
	reason: string;
}

/** Why an action on the whole page failed; those of a row say it in their row. */
export const pageError = signal<PageError | null>(null);

/** A change the server refused, shown in the row it was made in. */
export interface ProviderRefusal {
	/** The model it was about, if it was not the provider itself. */
	modelId?: string;
	message: string;
}

/** The last refusal of each provider. */
export const providerRefusals = signal<Map<string, ProviderRefusal>>(new Map());
export const busyProviders = signal<Map<string, "refresh" | "test" | "delete">>(new Map());
export const testResults = signal<Map<string, { ok: boolean; error?: string }>>(new Map());

/** The map with one entry set, or taken out with `null`. */
export function changed<Value>(map: Map<string, Value>, key: string, value: Value | null): Map<string, Value> {
	const next = new Map(map);
	if (value) next.set(key, value);
	else next.delete(key);
	return next;
}

function setBusy(provider: string, action: "refresh" | "test" | "delete" | null): void {
	busyProviders.value = changed(busyProviders.value, provider, action);
}

function forgetRefusal(provider: string): void {
	providerRefusals.value = changed(providerRefusals.value, provider, null);
}

/** Says what could not be done, then the reason of the server. */
function refuse(provider: string, action: string, res: RpcResponse | null | undefined, modelId?: string): void {
	const message = [t(action), refusalReason(res)].filter(Boolean).join(" ");
	providerRefusals.value = changed(providerRefusals.value, provider, { modelId, message });
}

function progressOf(payload: Partial<DetectProgress> | null | undefined): DetectProgress {
	return {
		total: payload?.total || 0,
		checked: payload?.checked || 0,
		supported: payload?.supported || 0,
		unsupported: payload?.unsupported || 0,
		errors: payload?.errors || 0,
	};
}

interface ModelsUpdatedEvent extends Partial<DetectProgress> {
	phase?: string;
	summary?: DetectProgress;
	error?: string;
}

export function handleModelsUpdated(payload: unknown): void {
	const data = payload as ModelsUpdatedEvent | null;
	switch (data?.phase) {
		case "start":
		case "progress":
			detecting.value = true;
			pageError.value = null;
			detectStopped.value = false;
			detectProgress.value = progressOf(data);
			return;
		case "complete":
		case "cancelled":
			detecting.value = false;
			if (data.summary) detectSummary.value = progressOf(data.summary);
			detectStopped.value = data.phase === "cancelled";
			void fetchProviders();
			return;
		case "error":
			detecting.value = false;
			pageError.value = { title: t("providers:modelDetectionFailed"), reason: data.error || "" };
			return;
		default:
	}
}

function rows<T>(payload: T[] | null | undefined): T[] {
	return Array.isArray(payload) ? payload : [];
}

let latestFetch = 0;

export async function fetchProviders(): Promise<void> {
	const fetchId = ++latestFetch;
	const [modelsRes, providersRes, statusRes] = await Promise.all([
		sendRpc<ConfiguredModel[]>("models.list_all", {}),
		sendRpc<ProviderInfo[]>("providers.available", {}),
		sendRpc<ProviderStatusRow[]>("providers.status", {}),
	]);
	// A later load may have answered first; its data is newer.
	if (fetchId !== latestFetch) return;
	const failed = [providersRes, modelsRes].find((res) => !res?.ok);
	loadError.value = failed ? refusalText(failed, "providers:failedToLoadProviders") : "";
	if (providersRes?.ok) {
		providerInfos.value = localizeProviderNames(rows(providersRes.payload)).filter((info) => info.configured);
		loaded.value = true;
	}
	if (modelsRes?.ok) configuredModels.value = rows(modelsRes.payload);
	if (statusRes?.ok) {
		quotaResets.value = new Map(rows(statusRes.payload).map((row) => [row.provider, row.quotaResetsAt]));
	}
}

function starIndex(starred: string[], modelId: string): number {
	const token = stripModelNamespace(modelId);
	return starred.findIndex((entry) => entry === modelId || stripModelNamespace(entry) === token);
}

export function isStarred(group: ProviderGroup, modelId: string): boolean {
	return starIndex(group.starred, modelId) !== -1;
}

function compareModels(group: ProviderGroup, a: ConfiguredModel, b: ConfiguredModel): number {
	const aStar = starIndex(group.starred, a.id);
	const bStar = starIndex(group.starred, b.id);
	if (aStar !== bStar) {
		if (aStar === -1) return 1;
		if (bStar === -1) return -1;
		return aStar - bStar;
	}
	if (Boolean(a.recommended) !== Boolean(b.recommended)) return a.recommended ? -1 : 1;
	const timeDelta = (b.createdAt || 0) - (a.createdAt || 0);
	if (timeDelta !== 0) return timeDelta;
	const versionDelta = modelVersionScore(b.id) - modelVersionScore(a.id);
	if (versionDelta !== 0) return versionDelta;
	return (a.displayName || a.id).localeCompare(b.displayName || b.id);
}

/** One group per configured provider, in the provider order of the add dialog. */
export function groupProviders(): ProviderGroup[] {
	const groups = new Map<string, ProviderGroup>();
	const infoByName = new Map(providerInfos.value.map((info) => [info.name, info]));
	const groupFor = (provider: string): ProviderGroup => {
		let group = groups.get(provider);
		if (!group) {
			const info = infoByName.get(provider) || null;
			group = {
				provider,
				displayName: info?.displayName || provider,
				authType: info?.authType || "api-key",
				info,
				starred: info?.models || [],
				models: [],
			};
			groups.set(provider, group);
		}
		return group;
	};
	for (const info of providerInfos.value) groupFor(info.name);
	for (const model of configuredModels.value) groupFor(model.provider).models.push(model);

	const result = Array.from(groups.values());
	for (const group of result) group.models.sort((a, b) => compareModels(group, a, b));
	return result.sort((a, b) => {
		const aOrder = a.info?.uiOrder;
		const bOrder = b.info?.uiOrder;
		if (aOrder !== undefined && bOrder !== undefined && aOrder !== bOrder) return aOrder - bOrder;
		if (aOrder !== undefined && bOrder === undefined) return -1;
		if (aOrder === undefined && bOrder !== undefined) return 1;
		return a.displayName.localeCompare(b.displayName);
	});
}

/** Why the last test failed; empty when it did not. */
export function testFailure(group: ProviderGroup): string {
	const test = testResults.value.get(group.provider);
	return test && !test.ok ? test.error || t("providers:testFailed") : "";
}

/** Why none of its models can be used; empty when one can, or when it has none. */
export function unusableReason({ models }: ProviderGroup): string {
	if (models.length === 0 || models.some((model) => !model.unsupported)) return "";
	return models.find((model) => model.unsupportedReason)?.unsupportedReason || t("providers:modelNotSupported");
}

export function providerHealth(group: ProviderGroup): ProviderHealth {
	const resetsAt = quotaResets.value.get(group.provider);
	if (resetsAt !== undefined && resetsAt > Date.now()) return { kind: "quota", resetsAt };
	if (testFailure(group) || unusableReason(group)) return { kind: "error" };
	return { kind: group.models.length > 0 ? "ready" : "empty" };
}

export async function refreshAll(): Promise<void> {
	if (!connected.value || detecting.value) return;
	detecting.value = true;
	pageError.value = null;
	detectSummary.value = null;
	detectStopped.value = false;
	const res = await sendRpc<Partial<DetectProgress> & { skipped?: boolean }>("models.detect_supported", {});
	if (!res?.ok) pageError.value = { title: t("providers:failedToDetectModels"), reason: refusalReason(res) };
	else if (!res.payload?.skipped) detectSummary.value = progressOf(res.payload);
	detecting.value = false;
	await Promise.all([fetchModels(), fetchProviders()]);
}

export async function cancelRefresh(): Promise<void> {
	const res = await sendRpc("models.cancel_detect", {});
	if (!res?.ok) pageError.value = { title: t("providers:modelDetectionFailed"), reason: refusalReason(res) };
}

/** Look for new models of one provider, then check which ones answer. */
export async function refreshProvider(group: ProviderGroup): Promise<void> {
	if (busyProviders.value.has(group.provider)) return;
	setBusy(group.provider, "refresh");
	forgetRefusal(group.provider);
	const res = await sendRpc("models.detect_supported", { provider: group.provider });
	if (!res?.ok) refuse(group.provider, "providers:failedToDetectModels", res);
	setBusy(group.provider, null);
	await Promise.all([fetchModels(), fetchProviders()]);
}

export async function testProvider(group: ProviderGroup): Promise<void> {
	const model = group.models.find((entry) => !(entry.disabled || entry.unsupported)) || group.models[0];
	if (!model || busyProviders.value.has(group.provider)) return;
	setBusy(group.provider, "test");
	forgetRefusal(group.provider);
	// The same result twice would look, and sound, as if nothing had been tested.
	testResults.value = changed(testResults.value, group.provider, null);
	const result = await testModel(model.id).catch(() => ({ ok: false, error: t("providers:testFailed") }));
	testResults.value = changed(testResults.value, group.provider, {
		ok: result.ok,
		error: result.ok ? undefined : result.error,
	});
	setBusy(group.provider, null);
}

export async function removeProvider(group: ProviderGroup): Promise<void> {
	setBusy(group.provider, "delete");
	forgetRefusal(group.provider);
	const res = await sendRpc("providers.remove_key", { provider: group.provider });
	setBusy(group.provider, null);
	if (!res?.ok) {
		refuse(group.provider, "providers:failedToDeleteProvider", res);
		return;
	}
	testResults.value = changed(testResults.value, group.provider, null);
	await Promise.all([fetchModels(), fetchProviders()]);
}

export async function setModelEnabled(
	{ provider }: ProviderGroup,
	model: ConfiguredModel,
	enabled: boolean,
): Promise<void> {
	const res = await sendRpc(enabled ? "models.enable" : "models.disable", { modelId: model.id });
	if (!res?.ok) {
		refuse(provider, "providers:failedToUpdateModel", res, model.id);
		return;
	}
	forgetRefusal(provider);
	configuredModels.value = configuredModels.value.map((entry) =>
		entry.id === model.id ? { ...entry, disabled: !enabled } : entry,
	);
	void fetchModels();
}

function setStarred(provider: string, starred: string[]): void {
	providerInfos.value = providerInfos.value.map((info) =>
		info.name === provider ? { ...info, models: starred } : info,
	);
}

/** Star or unstar a model. Starred models are listed first in the model picker, in star order. */
export async function toggleStar(group: ProviderGroup, model: ConfiguredModel): Promise<void> {
	const previous = group.starred;
	const index = starIndex(previous, model.id);
	const next = index === -1 ? [...previous, model.id] : previous.filter((_, position) => position !== index);
	setStarred(group.provider, next);
	const res = await sendRpc("providers.save_models", { provider: group.provider, models: next });
	if (!res?.ok) {
		setStarred(group.provider, previous);
		refuse(group.provider, "providers:failedToSaveModelPreferences", res, model.id);
		return;
	}
	forgetRefusal(group.provider);
	void fetchModels();
}

export function filterModels(models: ConfiguredModel[], query: string): ConfiguredModel[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return models;
	return models.filter(
		(model) => model.id.toLowerCase().includes(needle) || (model.displayName || "").toLowerCase().includes(needle),
	);
}
