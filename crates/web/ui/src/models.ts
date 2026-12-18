// ── Model selector ──────────────────────────────────────────

import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { COLLAPSE_AT, groupModels, isGroupOpen, type ModelGroup } from "./model-groups";
import { showModelNotice } from "./pages/ChatPage";
import * as S from "./state";
import { keepAccount } from "./stores/account-store";
import {
	externalAgents,
	externalAgentsLoaded,
	fetchExternalAgents,
	findAgent,
	infoIdentity,
	sessionAgentIdentity,
} from "./stores/external-agents-store";
import { modelStore, REASONING_SEP } from "./stores/model-store";
import { sessionStore } from "./stores/session-store";
import type { ExternalAgentInfo, ModelInfo } from "./types";
import { showToast } from "./ui";

let modelsLoaded = false;
let fetchModelsGeneration = 0;
const switchingBackendSessions = new Set<string>();
const acpAutoBindAttempted = new Set<string>();
const acpAutoBindInFlight = new Set<string>();
const acpAutoBindFailures = new Map<string, number>();
const acpAutoBindRetryTimers = new Map<string, number>();
const ACP_AUTO_BIND_RETRY_BASE_MS = 1_000;
const ACP_AUTO_BIND_RETRY_MAX_MS = 30_000;

function installedAcpAgents(): ExternalAgentInfo[] {
	return externalAgents.value.filter((agent) => agent.installed && agent.isAcp);
}

function selectableAcpAgents(): ExternalAgentInfo[] {
	return sessionStore.activeSessionKey.value.startsWith("cron:") ? [] : installedAcpAgents();
}

function activeExternalAgent(): ExternalAgentInfo | null {
	const session = sessionStore.activeSession.value;
	return session ? findAgent(sessionAgentIdentity(session)) : null;
}

export function updateModelComboAvailability(autoBindAcp = true): void {
	if (!(S.modelComboBtn && S.modelComboLabel)) return;
	const sessionKey = sessionStore.activeSessionKey.value;
	const switchingBackend = switchingBackendSessions.has(sessionKey);
	const restoring = sessionStore.refreshInProgressKey.value === sessionKey;
	const disabled = switchingBackend || restoring;
	const externalKind = sessionStore.activeSession.value?.external_agent_kind || "";
	const externalAgent = activeExternalAgent();
	document
		.getElementById("reasoningCombo")
		?.classList.toggle("hidden", Boolean(externalKind) || !modelStore.supportsReasoning.value);
	(S.modelComboBtn as HTMLButtonElement).disabled = disabled;
	S.modelComboBtn.setAttribute("aria-disabled", disabled ? "true" : "false");
	S.modelComboBtn.title = restoring
		? t("chat:modelSelector.restoringSession")
		: switchingBackend
			? t("chat:modelSelector.switchingBackend")
			: t("chat:modelSelector.selectModelOrAgent");
	if (disabled) closeModelDropdown();
	if (externalKind) {
		const label = externalAgent?.name || externalKind;
		const unavailable = externalAgent?.installed === false;
		S.modelComboLabel.textContent = unavailable ? t("chat:modelSelector.unavailable", { name: label }) : label;
		S.modelComboLabel.title = unavailable
			? t("chat:modelSelector.agentUnavailable", { name: label })
			: t("chat:modelSelector.usingAgent", { name: label });
		return;
	}
	const model = modelStore.selectedModel.value;
	if (model) updateModelComboLabel(model);
	else updateAcpOnlyModelComboLabel();
	if (autoBindAcp) maybeAutoBindAcp();
}

function updateAcpOnlyModelComboLabel(): void {
	if (!S.modelComboLabel || modelStore.models.value.length > 0) return;
	if (selectableAcpAgents().length > 0) {
		S.modelComboLabel.textContent = t("chat:modelSelector.acpAgent");
		S.modelComboLabel.title = t("chat:modelSelector.selectAcpAgent");
		return;
	}
	const loaded = modelStore.loaded.value;
	S.modelComboLabel.textContent = loaded ? t("chat:modelSelector.noModel") : t("chat:modelSelector.loading");
	S.modelComboLabel.title = loaded ? t("chat:modelSelector.noModelHint") : "";
}

function setExternalAgentKind(sessionKey: string, kind: string | null, agentId: string | null = null): void {
	const session = sessionStore.getByKey(sessionKey);
	if (!session) return;
	session.external_agent_kind = kind;
	session.external_agent_id = agentId;
	session.dataVersion.value++;
}

function refreshSessionMetadata(): void {
	void import("./sessions").then(({ fetchSessions }) => fetchSessions());
}

function clearAcpAutoBindRetry(sessionKey: string): void {
	const timer = acpAutoBindRetryTimers.get(sessionKey);
	if (timer !== undefined) window.clearTimeout(timer);
	acpAutoBindRetryTimers.delete(sessionKey);
	acpAutoBindFailures.delete(sessionKey);
}

function scheduleAcpAutoBindRetry(sessionKey: string): void {
	if (acpAutoBindRetryTimers.has(sessionKey)) return;
	const failures = (acpAutoBindFailures.get(sessionKey) || 0) + 1;
	acpAutoBindFailures.set(sessionKey, failures);
	const delay = Math.min(ACP_AUTO_BIND_RETRY_BASE_MS * 2 ** Math.min(failures - 1, 5), ACP_AUTO_BIND_RETRY_MAX_MS);
	const timer = window.setTimeout(() => {
		acpAutoBindRetryTimers.delete(sessionKey);
		if (sessionStore.activeSessionKey.value === sessionKey) updateModelComboAvailability();
	}, delay);
	acpAutoBindRetryTimers.set(sessionKey, timer);
}

function maybeAutoBindAcp(): void {
	const session = sessionStore.activeSession.value;
	const sessionKey = sessionStore.activeSessionKey.value;
	if (
		!(session && sessionKey) ||
		sessionKey.startsWith("cron:") ||
		sessionStore.refreshInProgressKey.value === sessionKey ||
		switchingBackendSessions.has(sessionKey) ||
		!modelsLoaded ||
		!externalAgentsLoaded.value ||
		modelStore.models.value.length > 0 ||
		session.external_agent_kind ||
		acpAutoBindAttempted.has(sessionKey) ||
		acpAutoBindInFlight.has(sessionKey)
	) {
		return;
	}
	const agent = installedAcpAgents()[0];
	if (!agent) return;
	acpAutoBindInFlight.add(sessionKey);
	void bindAcpAgent(agent, false)
		.then((bound) => {
			if (bound) {
				acpAutoBindAttempted.add(sessionKey);
				clearAcpAutoBindRetry(sessionKey);
			}
		})
		.finally(() => {
			acpAutoBindInFlight.delete(sessionKey);
			if (!acpAutoBindAttempted.has(sessionKey)) scheduleAcpAutoBindRetry(sessionKey);
		});
}

async function bindAcpAgent(agent: ExternalAgentInfo, notifyFailure = true): Promise<boolean> {
	const sessionKey = sessionStore.activeSessionKey.value;
	if (sessionStore.refreshInProgressKey.value === sessionKey) return false;
	if (!sessionKey || sessionKey.startsWith("cron:")) return false;
	if (switchingBackendSessions.has(sessionKey)) return false;
	const active = sessionStore.activeSession.value;
	if (active && sessionAgentIdentity(active) === infoIdentity(agent)) {
		closeModelDropdown();
		return true;
	}
	switchingBackendSessions.add(sessionKey);
	updateModelComboAvailability();
	try {
		const res = await sendRpc("external_agents.bind", { sessionKey, kind: agent.kind, agentId: agent.agentId });
		if (!res?.ok) {
			if (notifyFailure) showToast(res?.error?.message || t("chat:modelSelector.selectAcpFailed"), "error");
			return false;
		}
		setExternalAgentKind(sessionKey, agent.kind, agent.agentId || null);
		refreshSessionMetadata();
		closeModelDropdown();
		return true;
	} catch {
		if (notifyFailure) showToast(t("chat:modelSelector.selectAcpFailed"), "error");
		return false;
	} finally {
		switchingBackendSessions.delete(sessionKey);
		updateModelComboAvailability();
	}
}

interface SessionModelChange {
	model?: string;
	/** The account to use, empty for Automatic. Left alone when absent. */
	accountId?: string;
}

/** Update the session here at once, then on the server; undone when it refuses. */
function patchSessionModel(sessionKey: string, change: SessionModelChange, failure: string): void {
	const session = sessionStore.getByKey(sessionKey);
	const before = session?.toMeta();
	if (session && before) {
		const account = change.accountId ?? keepAccount(before.model || "", change.model || "", before.accountId || "");
		const unchanged = change.accountId === undefined && account === (before.accountId || "");
		session.update({
			...before,
			model: change.model ?? before.model,
			accountId: account || null,
			accountRemovedLabel: unchanged ? before.accountRemovedLabel : null,
		});
	}
	const optimisticVersion = session?.dataVersion.value;
	const rollback = (message: string): void => {
		// A newer choice or authoritative metadata refresh owns the cache now.
		if (session && sessionStore.getByKey(sessionKey) === session && session.dataVersion.value === optimisticVersion) {
			session.update({
				...session.toMeta(),
				model: before?.model,
				accountId: before?.accountId,
				accountRemovedLabel: before?.accountRemovedLabel,
			});
		}
		showToast(message, "error");
	};
	const params: Record<string, unknown> = { key: sessionKey };
	if (change.model !== undefined) params.model = change.model;
	if (change.accountId !== undefined) params.accountId = change.accountId || null;
	void sendRpc("sessions.patch", params)
		.then((res) => {
			if (!res?.ok) rollback(res?.error?.serverMessage || res?.error?.message || failure);
		})
		.catch(() => rollback(failure));
}

/** Save the session's model, and its account when one is given (empty is Automatic). */
export function setSessionModel(sessionKey: string, modelId: string, accountId?: string): void {
	patchSessionModel(sessionKey, { model: modelId, accountId }, t("chat:modelSelector.saveModelFailed"));
}

/** Save which account of the model's provider the session uses; empty is Automatic. */
export function setSessionAccount(sessionKey: string, accountId: string): void {
	// The model goes along: until a first message it is only a choice made here.
	const model = sessionKey === sessionStore.activeSessionKey.value ? modelStore.effectiveModelId.value : "";
	patchSessionModel(sessionKey, { model: model || undefined, accountId }, t("chat:account.saveFailed"));
}

export interface ModelLabelInfo {
	id: string;
	displayName?: string;
}

export function modelDisplayLabel(model: ModelLabelInfo): string {
	return model.displayName || model.id;
}

export function modelTitle(model: ModelLabelInfo): string {
	const label = modelDisplayLabel(model);
	return model.displayName && model.displayName !== model.id ? `${model.displayName} (${model.id})` : label;
}

/** Wire id (and version label) under the name, when the name hides it. */
export function modelSecondaryLine(model: ModelInfo): string | null {
	const wireId = model.catalog?.wireId;
	if (!wireId || wireId === modelDisplayLabel(model)) return null;
	return wireId;
}

/** Compact token count: 1048576 -> "1M", 131072 -> "128K". */
export function formatTokenCount(tokens: number): string {
	if (tokens >= 1_000_000) {
		const millions = tokens / 1_000_000;
		return `${Number.isInteger(millions) ? millions : millions.toFixed(millions < 10 ? 2 : 1).replace(/\.?0+$/, "")}M`;
	}
	if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
	return String(tokens);
}

export function modelContextLabel(model: ModelInfo): { text: string; title: string } | null {
	if (!model.catalog) return null;
	const window = model.catalog.contextWindow;
	if (window == null) return { text: "?", title: t("common:labels.contextUnknown") };
	const size = formatTokenCount(window);
	return { text: size, title: t("common:labels.contextSize", { size }) };
}

function updateModelComboLabel(model: ModelInfo): void {
	if (!S.modelComboLabel) return;
	const label = modelDisplayLabel(model);
	S.modelComboLabel.textContent = label;
	S.modelComboLabel.title = modelTitle(model);
}

export function fetchModels(): Promise<void> {
	const generation = ++fetchModelsGeneration;
	return Promise.all([modelStore.fetch(), fetchExternalAgents()]).then(([didLoadModels]) => {
		if (generation !== fetchModelsGeneration) return;
		modelsLoaded = didLoadModels;
		// Dual-write to state.js for backward compat
		S.setModels(modelStore.models.value);
		S.setSelectedModelId(modelStore.selectedModelId.value);
		const model = modelStore.selectedModel.value;
		if (model) updateModelComboLabel(model);
		else updateAcpOnlyModelComboLabel();
		updateModelComboAvailability();

		// If the dropdown is currently open, re-render to reflect updated flags
		// (for example when a model becomes unsupported via a WS event).
		if (S.modelDropdown && !S.modelDropdown.classList.contains("hidden")) {
			const query = S.modelSearchInput ? (S.modelSearchInput as HTMLInputElement).value.trim() : "";
			renderModelList(query);
		}
	});
}

function commitModelSelection(m: ModelInfo, sessionKey = S.activeSessionKey, accountId?: string): void {
	modelStore.select(m.id);
	// Dual-write to state.js for backward compat
	S.setSelectedModelId(m.id);
	updateModelComboLabel(m);
	localStorage.setItem("antre-model", m.id);
	setSessionModel(sessionKey, modelStore.effectiveModelId.value, accountId);
	closeModelDropdown();
	// Show notice if model doesn't support tools
	showModelNotice(m);
}

/** Use `m` in the active session, with `accountId` when given (empty is Automatic). */
export function selectModel(m: ModelInfo, accountId?: string): void {
	if (sessionStore.refreshInProgressKey.value === sessionStore.activeSessionKey.value) return;
	const externalKind = sessionStore.activeSession.value?.external_agent_kind || "";
	if (!externalKind) {
		commitModelSelection(m, undefined, accountId);
		return;
	}
	const sessionKey = sessionStore.activeSessionKey.value;
	if (!sessionKey) return;
	if (switchingBackendSessions.has(sessionKey)) return;
	switchingBackendSessions.add(sessionKey);
	updateModelComboAvailability();
	void sendRpc("external_agents.unbind", { sessionKey })
		.then((res) => {
			if (!res?.ok) {
				showToast(res?.error?.message || t("chat:modelSelector.switchModelFailed"), "error");
				return;
			}
			setExternalAgentKind(sessionKey, null);
			refreshSessionMetadata();
			if (sessionStore.activeSessionKey.value === sessionKey) {
				commitModelSelection(m, sessionKey, accountId);
			} else {
				setSessionModel(sessionKey, m.id, accountId);
			}
		})
		.catch(() => {
			showToast(t("chat:modelSelector.switchModelFailed"), "error");
		})
		.finally(() => {
			switchingBackendSessions.delete(sessionKey);
			updateModelComboAvailability();
		});
}

export function openModelDropdown(): void {
	if ((S.modelComboBtn as HTMLButtonElement | null)?.disabled) return;
	if (!S.modelDropdown) return;
	S.modelDropdown.classList.remove("hidden");
	(S.modelSearchInput as HTMLInputElement).value = "";
	S.setModelIdx(-1);
	renderModelList("");
	requestAnimationFrame(() => {
		if (S.modelSearchInput) S.modelSearchInput.focus();
	});
}

export function closeModelDropdown(): void {
	if (!S.modelDropdown) return;
	S.modelDropdown.classList.add("hidden");
	if (S.modelSearchInput) (S.modelSearchInput as HTMLInputElement).value = "";
	S.setModelIdx(-1);
}

function buildModelItem(m: ModelInfo, currentId: string, showProvider: boolean): HTMLDivElement {
	const el = document.createElement("div");
	el.className = "model-dropdown-item";
	el.dataset.modelId = m.id;
	if (m.id === currentId) el.classList.add("selected");
	if (m.unsupported) el.classList.add("model-dropdown-item-unsupported");

	const text = document.createElement("span");
	text.className = "model-item-text";
	const label = document.createElement("span");
	label.className = "model-item-label";
	label.textContent = modelDisplayLabel(m);
	label.title = modelTitle(m);
	el.title = label.title;
	text.appendChild(label);
	const secondary = modelSecondaryLine(m);
	if (secondary) {
		const sub = document.createElement("span");
		sub.className = "model-item-wire-id";
		sub.textContent = secondary;
		text.appendChild(sub);
	}
	el.appendChild(text);

	const meta = document.createElement("span");
	meta.className = "model-item-meta";

	if (m.preferred) {
		const star = document.createElement("span");
		star.className = "an-i an-i-star-filled an-i--sm model-item-preferred";
		star.setAttribute("role", "img");
		star.setAttribute("aria-label", t("providers:page.preferredMark"));
		star.title = t("providers:page.preferredMark");
		meta.appendChild(star);
	}

	if (showProvider && m.provider) {
		const prov = document.createElement("span");
		prov.className = "model-item-provider";
		prov.textContent = providerName(m.provider);
		meta.appendChild(prov);
	}

	const context = modelContextLabel(m);
	if (context) {
		const ctx = document.createElement("span");
		ctx.className = "model-item-context";
		ctx.textContent = context.text;
		ctx.title = context.title;
		meta.appendChild(ctx);
	}

	if (m.catalog?.deprecated) {
		const badge = document.createElement("span");
		badge.className = "model-item-deprecated";
		badge.textContent = t("common:labels.deprecated");
		if (m.catalog.retiresAt) badge.title = t("common:labels.retiresOn", { date: m.catalog.retiresAt });
		meta.appendChild(badge);
	}

	if (m.supportsReasoning) {
		const brainIcon = document.createElement("span");
		brainIcon.className = "icon icon-xs icon-brain";
		brainIcon.title = t("chat:modelSelector.supportsReasoning");
		brainIcon.style.cssText = "opacity:0.5;flex-shrink:0;";
		meta.appendChild(brainIcon);
	}

	if (m.unsupported) {
		const badge = document.createElement("span");
		badge.className = "model-item-unsupported";
		badge.textContent = t("common:labels.unsupported");
		if (m.unsupportedReason) badge.title = m.unsupportedReason;
		meta.appendChild(badge);
	}

	if (meta.childNodes.length > 0) el.appendChild(meta);
	el.addEventListener("click", () => selectModel(m));
	return el;
}

function buildAcpItem(agent: ExternalAgentInfo, currentIdentity: string | null): HTMLDivElement {
	const el = document.createElement("div");
	el.className = "model-dropdown-item";
	el.dataset.externalAgentKind = agent.kind;
	if (agent.agentId) el.dataset.externalAgentId = agent.agentId;
	if (infoIdentity(agent) === currentIdentity) el.classList.add("selected");
	el.title = `${agent.name} (${agent.kind})`;

	const label = document.createElement("span");
	label.className = "model-item-label";
	label.textContent = agent.name;
	label.title = el.title;
	el.appendChild(label);

	const meta = document.createElement("span");
	meta.className = "model-item-meta";
	const provider = document.createElement("span");
	provider.className = "model-item-provider";
	provider.textContent = t("chat:modelSelector.acpAgent");
	meta.appendChild(provider);
	el.appendChild(meta);
	el.addEventListener("click", () => void bindAcpAgent(agent));
	return el;
}

function appendDivider(): void {
	const divider = document.createElement("div");
	divider.className = "model-dropdown-divider";
	S.modelDropdownList?.appendChild(divider);
}

const providerNames = new Map<string, string>();
const toggledGroups = new Map<string, boolean>();
let providerNamesRequested = false;

function providerName(provider: string): string {
	return providerNames.get(provider) || provider;
}

interface AvailableProvider {
	name: string;
	displayName?: string;
}

/** Display names come from `providers.available`; until it answers, sections show the provider id. */
function loadProviderNames(): void {
	if (providerNamesRequested) return;
	providerNamesRequested = true;
	void sendRpc<AvailableProvider[]>("providers.available", {}).then((res) => {
		if (!(res?.ok && Array.isArray(res.payload))) {
			providerNamesRequested = false;
			return;
		}
		for (const entry of res.payload) {
			if (entry.name && entry.displayName) providerNames.set(entry.name, entry.displayName);
		}
		if (S.modelDropdown && !S.modelDropdown.classList.contains("hidden")) {
			renderModelList(currentModelQuery());
		}
	});
}

function currentModelQuery(): string {
	return S.modelSearchInput ? (S.modelSearchInput as HTMLInputElement).value.trim() : "";
}

function appendSectionHeader(label: string, status: string, open: boolean | null, onToggle?: () => void): void {
	const header = document.createElement("div");
	header.className = "model-dropdown-group";
	const name = document.createElement("span");
	name.className = "model-dropdown-group-name";
	name.textContent = label;
	header.appendChild(name);
	if (status) {
		const info = document.createElement("span");
		info.className = "model-dropdown-group-status";
		info.textContent = status;
		header.appendChild(info);
	}
	if (open !== null && onToggle) {
		header.classList.add("collapsible");
		header.setAttribute("role", "button");
		header.setAttribute("aria-expanded", String(open));
		header.tabIndex = -1;
		const chevron = document.createElement("span");
		chevron.className = "model-dropdown-group-chevron";
		chevron.textContent = open ? "\u25BE" : "\u25B8";
		header.appendChild(chevron);
		header.addEventListener("click", (e) => {
			// The list is rebuilt, so the click target leaves the DOM before the outside-click check.
			e.stopPropagation();
			onToggle();
		});
	}
	S.modelDropdownList?.appendChild(header);
}

function groupStatus(group: ModelGroup): string {
	const count = t("chat:modelSelector.providerModels", { count: group.models.length });
	if (group.unavailable === 0) return count;
	return `${count} \u00B7 ${t("chat:modelSelector.providerUnavailable", { count: group.unavailable })}`;
}

export function renderModelList(query: string): void {
	if (!S.modelDropdownList) return;
	loadProviderNames();
	S.modelDropdownList.textContent = "";
	const acpAgents = matchingAcpAgents(query.toLowerCase());
	// @reasoning-* variants are hidden: the reasoning toggle picks them.
	const { starred, groups } = groupModels(modelStore.models.value, query, providerName, (m) =>
		m.id.includes(REASONING_SEP),
	);
	if (starred.length === 0 && groups.length === 0 && acpAgents.length === 0) {
		const empty = document.createElement("div");
		empty.className = "model-dropdown-empty";
		empty.textContent = t("common:labels.noMatchingModels");
		S.modelDropdownList.appendChild(empty);
		return;
	}
	const activeSession = sessionStore.activeSession.value;
	const currentIdentity = activeSession ? sessionAgentIdentity(activeSession) : null;
	const currentKind = activeSession?.external_agent_kind || "";
	for (const agent of acpAgents) {
		S.modelDropdownList.appendChild(buildAcpItem(agent, currentIdentity));
	}
	if (acpAgents.length > 0 && (starred.length > 0 || groups.length > 0)) appendDivider();
	const currentId = currentKind ? "" : modelStore.selectedModelId.value;
	if (starred.length > 0) {
		appendSectionHeader(t("chat:modelSelector.starred"), "", null);
		for (const m of starred) S.modelDropdownList.appendChild(buildModelItem(m, currentId, true));
	}
	for (const group of groups) appendModelGroup(group, query, currentId);
}

function appendModelGroup(group: ModelGroup, query: string, currentId: string): void {
	const open = isGroupOpen(group, query, currentId, toggledGroups.get(group.provider));
	const collapsible = !query.trim() && group.models.length > COLLAPSE_AT;
	appendSectionHeader(
		providerName(group.provider) || t("chat:modelSelector.otherProvider"),
		groupStatus(group),
		collapsible ? open : null,
		() => {
			toggledGroups.set(group.provider, !open);
			S.setModelIdx(-1);
			renderModelList(currentModelQuery());
		},
	);
	if (!open) return;
	for (const m of group.models) S.modelDropdownList?.appendChild(buildModelItem(m, currentId, false));
}

function matchingAcpAgents(q: string): ExternalAgentInfo[] {
	return selectableAcpAgents().filter(
		(agent) =>
			!q ||
			agent.name.toLowerCase().includes(q) ||
			agent.kind.toLowerCase().includes(q) ||
			// Keep the English alias searchable in every locale.
			"acp agent".includes(q) ||
			t("chat:modelSelector.acpAgent").toLowerCase().includes(q),
	);
}

function updateModelActive(): void {
	if (!S.modelDropdownList) return;
	const items = S.modelDropdownList.querySelectorAll<HTMLElement>(".model-dropdown-item");
	items.forEach((el, i) => {
		el.classList.toggle("kb-active", i === S.modelIdx);
	});
	if (S.modelIdx >= 0 && items[S.modelIdx]) {
		items[S.modelIdx].scrollIntoView({ block: "nearest" });
	}
}

export function bindModelComboEvents(): void {
	if (!(S.modelComboBtn && S.modelSearchInput && S.modelDropdownList && S.modelCombo)) return;

	S.modelComboBtn.addEventListener("click", () => {
		if ((S.modelComboBtn as HTMLButtonElement | null)?.disabled) return;
		if (S.modelDropdown?.classList.contains("hidden")) {
			openModelDropdown();
		} else {
			closeModelDropdown();
		}
	});

	S.modelSearchInput.addEventListener("input", () => {
		S.setModelIdx(-1);
		renderModelList((S.modelSearchInput as HTMLInputElement).value.trim());
	});

	S.modelSearchInput.addEventListener("keydown", (e: Event) => {
		const ke = e as KeyboardEvent;
		const items = S.modelDropdownList?.querySelectorAll<HTMLElement>(".model-dropdown-item");
		if (!items) return;
		if (ke.key === "ArrowDown") {
			ke.preventDefault();
			S.setModelIdx(Math.min(S.modelIdx + 1, items.length - 1));
			updateModelActive();
		} else if (ke.key === "ArrowUp") {
			ke.preventDefault();
			S.setModelIdx(Math.max(S.modelIdx - 1, 0));
			updateModelActive();
		} else if (ke.key === "Enter") {
			ke.preventDefault();
			if (S.modelIdx >= 0 && items[S.modelIdx]) {
				items[S.modelIdx].click();
			} else if (items.length === 1) {
				items[0].click();
			}
		} else if (ke.key === "Escape") {
			closeModelDropdown();
			S.modelComboBtn?.focus();
		}
	});
}

document.addEventListener("click", (e: MouseEvent) => {
	if (S.modelCombo && !S.modelCombo.contains(e.target as Node)) {
		closeModelDropdown();
	}
});

window.addEventListener("antre:locale-changed", () => {
	updateModelComboAvailability(false);
	if (S.modelDropdown && !S.modelDropdown.classList.contains("hidden")) {
		const query = S.modelSearchInput ? (S.modelSearchInput as HTMLInputElement).value.trim() : "";
		renderModelList(query);
	}
});
