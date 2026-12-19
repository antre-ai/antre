// Providers and their models: what the server holds, and the calls that change it.

import { signal } from "@preact/signals";
import { modelVersionScore, sendRpc } from "../../helpers";
import { t } from "../../i18n";
import { fetchModels } from "../../models";
import { testModel } from "../../provider-validation";
import { localizeProviderNames } from "../../providers/names";
import { stripModelNamespace } from "../../providers/shared";
import type { ProviderInfo } from "../../providers/types";
import { connected } from "../../signals";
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

export type ProviderHealth =
	| { kind: "quota"; resetsAt: number }
	| { kind: "error"; message: string }
	| { kind: "ready" }
	| { kind: "empty" };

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
export const loading = signal(false);
export const detecting = signal(false);
export const detectProgress = signal<DetectProgress | null>(null);
export const detectSummary = signal<DetectProgress | null>(null);
export const pageError = signal("");
export const busyProviders = signal<Map<string, "refresh" | "test" | "delete">>(new Map());
export const testResults = signal<Map<string, { ok: boolean; error?: string }>>(new Map());

function setBusy(provider: string, action: "refresh" | "test" | "delete" | null): void {
	const next = new Map(busyProviders.value);
	if (action) next.set(provider, action);
	else next.delete(provider);
	busyProviders.value = next;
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
			pageError.value = "";
			detectProgress.value = progressOf(data);
			return;
		case "complete":
		case "cancelled":
			detecting.value = false;
			if (data.summary) detectSummary.value = progressOf(data.summary);
			if (data.phase === "cancelled") pageError.value = t("providers:detectionCancelled");
			void fetchProviders();
			return;
		case "error":
			detecting.value = false;
			pageError.value = data.error || t("providers:modelDetectionFailed");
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
	loading.value = true;
	const [modelsRes, providersRes, statusRes] = await Promise.all([
		sendRpc<ConfiguredModel[]>("models.list_all", {}),
		sendRpc<ProviderInfo[]>("providers.available", {}),
		sendRpc<ProviderStatusRow[]>("providers.status", {}),
	]).finally(() => {
		if (fetchId === latestFetch) loading.value = false;
	});
	// A later load may have answered first; its data is newer.
	if (fetchId !== latestFetch) return;
	if (providersRes?.ok)
		providerInfos.value = localizeProviderNames(rows(providersRes.payload)).filter((info) => info.configured);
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

export function providerHealth(group: ProviderGroup): ProviderHealth {
	const resetsAt = quotaResets.value.get(group.provider);
	if (resetsAt !== undefined && resetsAt > Date.now()) return { kind: "quota", resetsAt };
	const test = testResults.value.get(group.provider);
	if (test && !test.ok) return { kind: "error", message: test.error || t("providers:testFailed") };
	if (group.models.length === 0) return { kind: "empty" };
	const usable = group.models.filter((model) => !model.unsupported);
	if (usable.length === 0) {
		const reason = group.models.find((model) => model.unsupportedReason)?.unsupportedReason;
		return { kind: "error", message: reason || t("providers:modelNotSupported") };
	}
	return { kind: "ready" };
}

export async function refreshAll(): Promise<void> {
	if (!connected.value || detecting.value) return;
	detecting.value = true;
	pageError.value = "";
	detectSummary.value = null;
	const res = await sendRpc<Partial<DetectProgress> & { skipped?: boolean }>("models.detect_supported", {});
	if (!res?.ok) pageError.value = res?.error?.message || t("providers:failedToDetectModels");
	else if (!res.payload?.skipped) detectSummary.value = progressOf(res.payload);
	detecting.value = false;
	await Promise.all([fetchModels(), fetchProviders()]);
}

export async function cancelRefresh(): Promise<void> {
	const res = await sendRpc("models.cancel_detect", {});
	if (!res?.ok) pageError.value = res?.error?.message || t("providers:modelDetectionFailed");
}

/** Look for new models of one provider, then check which ones answer. */
export async function refreshProvider(group: ProviderGroup): Promise<void> {
	if (busyProviders.value.has(group.provider)) return;
	setBusy(group.provider, "refresh");
	pageError.value = "";
	const res = await sendRpc("models.detect_supported", { provider: group.provider });
	if (!res?.ok) pageError.value = res?.error?.message || t("providers:failedToDetectModels");
	setBusy(group.provider, null);
	await Promise.all([fetchModels(), fetchProviders()]);
}

export async function testProvider(group: ProviderGroup): Promise<void> {
	const model = group.models.find((entry) => !(entry.disabled || entry.unsupported)) || group.models[0];
	if (!model || busyProviders.value.has(group.provider)) return;
	setBusy(group.provider, "test");
	const result = await testModel(model.id).catch(() => ({ ok: false, error: t("providers:testFailed") }));
	const next = new Map(testResults.value);
	next.set(group.provider, { ok: result.ok, error: result.ok ? undefined : result.error });
	testResults.value = next;
	setBusy(group.provider, null);
}

export async function removeProvider(group: ProviderGroup): Promise<void> {
	setBusy(group.provider, "delete");
	pageError.value = "";
	const res = await sendRpc("providers.remove_key", { provider: group.provider });
	setBusy(group.provider, null);
	if (!res?.ok) {
		pageError.value = res?.error?.message || t("providers:failedToDeleteProvider");
		return;
	}
	const tests = new Map(testResults.value);
	tests.delete(group.provider);
	testResults.value = tests;
	await Promise.all([fetchModels(), fetchProviders()]);
}

export async function setModelEnabled(model: ConfiguredModel, enabled: boolean): Promise<void> {
	const res = await sendRpc(enabled ? "models.enable" : "models.disable", { modelId: model.id });
	if (!res?.ok) {
		pageError.value = res?.error?.message || t("providers:failedToUpdateModel");
		return;
	}
	pageError.value = "";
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
		pageError.value = res?.error?.message || t("providers:failedToSaveModelPreferences");
		return;
	}
	pageError.value = "";
	void fetchModels();
}

export function filterModels(models: ConfiguredModel[], query: string): ConfiguredModel[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return models;
	return models.filter(
		(model) => model.id.toLowerCase().includes(needle) || (model.displayName || "").toLowerCase().includes(needle),
	);
}
