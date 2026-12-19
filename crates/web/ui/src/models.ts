// ── The model, or the ACP agent, of the session ─────────────

import { signal } from "@preact/signals";
import { formatCompact } from "./format";
import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { showModelNotice } from "./pages/chat/ModelNotice";
import * as S from "./state";
import { keepAccount } from "./stores/account-store";
import {
	externalAgents,
	externalAgentsLoaded,
	fetchExternalAgents,
	infoIdentity,
	sessionAgentIdentity,
} from "./stores/external-agents-store";
import { modelStore } from "./stores/model-store";
import { sessionStore } from "./stores/session-store";
import type { ExternalAgentInfo, ModelInfo } from "./types";
import { showToast } from "./ui";

let modelsLoaded = false;
let fetchModelsGeneration = 0;
/** Sessions going from a model to an ACP agent, or back. */
const switchingSessions = signal<ReadonlySet<string>>(new Set());
/** Opens and closes the list of models, for what is not its button: `/model`. */
export const modelPickerOpen = signal(false);
const acpAutoBindAttempted = new Set<string>();
const acpAutoBindInFlight = new Set<string>();
const acpAutoBindFailures = new Map<string, number>();
const acpAutoBindRetryTimers = new Map<string, number>();
const ACP_AUTO_BIND_RETRY_BASE_MS = 1_000;
const ACP_AUTO_BIND_RETRY_MAX_MS = 30_000;

function installedAcpAgents(): ExternalAgentInfo[] {
	return externalAgents.value.filter((agent) => agent.installed && agent.isAcp);
}

/** A scheduled run has no agent of its own to talk to. */
export function selectableAcpAgents(): ExternalAgentInfo[] {
	return sessionStore.activeSessionKey.value.startsWith("cron:") ? [] : installedAcpAgents();
}

function setSwitching(sessionKey: string, switching: boolean): void {
	const next = new Set(switchingSessions.value);
	if (switching) next.add(sessionKey);
	else next.delete(sessionKey);
	switchingSessions.value = next;
}

/** Why the model cannot be changed for now; empty when it can. */
export function modelChoiceBlocked(): string {
	const sessionKey = sessionStore.activeSessionKey.value;
	if (sessionStore.refreshInProgressKey.value === sessionKey) return t("chat:modelSelector.restoringSession");
	return switchingSessions.value.has(sessionKey) ? t("chat:modelSelector.switchingBackend") : "";
}

/** After a change of session, of model list or of agents: the picker draws itself, this keeps the rest in step. */
export function updateModelComboAvailability(autoBindAcp = true): void {
	if (!S.chatMsgBox) return;
	if (modelChoiceBlocked()) closeModelPicker();
	const bound = sessionStore.activeSession.value?.external_agent_kind;
	if (autoBindAcp && !bound) maybeAutoBindAcp();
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
		switchingSessions.value.has(sessionKey) ||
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

export async function bindAcpAgent(agent: ExternalAgentInfo, notifyFailure = true): Promise<boolean> {
	const sessionKey = sessionStore.activeSessionKey.value;
	if (sessionStore.refreshInProgressKey.value === sessionKey) return false;
	if (!sessionKey || sessionKey.startsWith("cron:")) return false;
	if (switchingSessions.value.has(sessionKey)) return false;
	const active = sessionStore.activeSession.value;
	if (active && sessionAgentIdentity(active) === infoIdentity(agent)) {
		closeModelPicker();
		return true;
	}
	setSwitching(sessionKey, true);
	updateModelComboAvailability();
	try {
		const res = await sendRpc("external_agents.bind", { sessionKey, kind: agent.kind, agentId: agent.agentId });
		if (!res?.ok) {
			if (notifyFailure) showToast(res?.error?.message || t("chat:modelSelector.selectAcpFailed"), "error");
			return false;
		}
		setExternalAgentKind(sessionKey, agent.kind, agent.agentId || null);
		refreshSessionMetadata();
		closeModelPicker();
		return true;
	} catch {
		if (notifyFailure) showToast(t("chat:modelSelector.selectAcpFailed"), "error");
		return false;
	} finally {
		setSwitching(sessionKey, false);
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

/** What the provider calls it, under the name, when the name hides it. */
export function modelSecondaryLine(model: ModelInfo): string | null {
	const id = model.catalog?.wireId ?? model.id;
	return id === modelDisplayLabel(model) ? null : id;
}

export function modelContextLabel(model: ModelInfo): { text: string; title: string } | null {
	if (!model.catalog) return null;
	const window = model.catalog.contextWindow;
	if (window == null) return { text: "?", title: t("common:labels.contextUnknown") };
	const size = formatCompact(window);
	return { text: size, title: t("common:labels.contextSize", { size }) };
}

export function fetchModels(): Promise<void> {
	const generation = ++fetchModelsGeneration;
	return Promise.all([modelStore.fetch(), fetchExternalAgents()]).then(([didLoadModels]) => {
		if (generation !== fetchModelsGeneration) return;
		modelsLoaded = didLoadModels;
		// Dual-write to state.js for backward compat
		S.setModels(modelStore.models.value);
		S.setSelectedModelId(modelStore.selectedModelId.value);
		updateModelComboAvailability();
	});
}

function commitModelSelection(m: ModelInfo, sessionKey = S.activeSessionKey, accountId?: string): void {
	modelStore.select(m.id);
	// Dual-write to state.js for backward compat
	S.setSelectedModelId(m.id);
	localStorage.setItem("antre-model", m.id);
	setSessionModel(sessionKey, modelStore.effectiveModelId.value, accountId);
	closeModelPicker();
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
	if (switchingSessions.value.has(sessionKey)) return;
	setSwitching(sessionKey, true);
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
			setSwitching(sessionKey, false);
			updateModelComboAvailability();
		});
}

export function openModelPicker(): void {
	if (!modelChoiceBlocked()) modelPickerOpen.value = true;
}

function closeModelPicker(): void {
	modelPickerOpen.value = false;
}
