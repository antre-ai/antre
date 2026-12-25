// ── Session switching: switch, restore, refresh ─────────────────

import { chatAddMsg, removeThinking, updateCommandInputUI, updateTokenBar } from "../chat-ui";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { updateModelComboAvailability } from "../models";
import { mcpToolsEnabled } from "../pages/chat/chat-toggles";
import { commandPlace } from "../pages/chat/command-place";
import { setComposerStopButton } from "../pages/chat/send-button";
import { currentThinkingText as liveThinkingText, resumeStreamedText } from "../pages/chat/transcript/actions";
import { clearTranscript } from "../pages/chat/transcript/store";
import { updateSessionProjectSelect } from "../project-combo";
import { restoreReasoningFromModelId } from "../reasoning-toggle";
import { withReason } from "../refusal";
import { sessionPath } from "../router";
import { defaultSessionSandbox, updateSandboxImageUI, updateSandboxUI } from "../sandbox";
import * as S from "../state";
import { modelStore } from "../stores/model-store";
import { setSessionQuestions } from "../stores/question-store";
import {
	clearSessionHistory,
	getHistoryRevision,
	getSessionHistory,
	pinSessionHistory,
	replaceSessionHistory,
} from "../stores/session-history-cache";
import {
	getSessionRunStateRevision,
	insertSessionInOrder,
	quotaWaitChangeCount,
	Session,
	sessionClearCount,
	sessionRunEndCount,
	sessionStore,
} from "../stores/session-store";
import type { HistoryMessage, RpcResponse, SessionMeta } from "../types";
import type { WebQuestion } from "../types/questions";
import type { QuotaWaitInfo } from "../types/session";
import { type HistoryPayload, pagingFromLoadedHistory, withCachedOlderHistory } from "./history-pages";
import {
	clearHistoryPaginationState,
	fetchSessionHistoryViaHttp,
	getHistoryPaginationState,
	isHistoryCacheComplete,
	SESSION_HISTORY_PAGE_LIMIT,
	setHistoryPaginationState,
	shouldApplyServerHistory,
	withNewerMessages,
} from "./session-history";
import {
	hideSessionLoadIndicator,
	postHistoryLoadActions,
	renderHistory,
	type SearchContext,
	showSessionLoadIndicator,
} from "./session-render";

/** Focus the chat input unless the user is editing a text field (e.g. rename
 *  input, search field) or moved the focus elsewhere while the session loaded:
 *  `focusedAtSwitch` is what had it when the switch started. */
function focusChatInputIfIdle(focusedAtSwitch: Element | null): void {
	const el = document.activeElement;
	if (el && el !== document.body && el !== S.chatInput) {
		if (el !== focusedAtSwitch) return;
		const tag = el.tagName;
		if (tag === "INPUT" || tag === "TEXTAREA" || (el as HTMLElement).isContentEditable) return;
	}
	S.chatInput?.focus();
}

// ── Types ────────────────────────────────────────────────────

interface SwitchPayload {
	entry?: SessionMeta;
	history?: HistoryMessage[];
	historyCacheHit?: boolean;
	historyTruncated?: boolean;
	historyDroppedCount?: number;
	historyOmitted?: boolean;
	replying?: boolean;
	thinkingText?: string;
	/** Reply text the active run streamed before this client (re)connected. */
	streamText?: string;
	voicePending?: boolean;
	/** A run parked until a provider quota resets. */
	quotaWait?: QuotaWaitInfo | null;
	/** Agent questions and MCP forms waiting in this session. */
	pendingQuestions?: WebQuestion[];
	hasMore?: boolean;
	nextCursor?: number;
	totalMessages?: number;
}

/** Parameters for the sessions.switch RPC call. */
interface SwitchRpcParams {
	key: string;
	project_id?: string;
	include_history?: boolean;
}

/** Sandbox runtime information from gon/server state. */
interface SandboxInfoPayload {
	backend?: string;
}

// ── Module state ─────────────────────────────────────────────

let switchRequestSeq = 0;
const latestSwitchRequestBySession = new Map<string, number>();

// ── MCP toggle restore ──────────────────────────────────────
function restoreMcpToggle(mcpEnabled: boolean): void {
	mcpToolsEnabled.value = mcpEnabled;
}

// ── Restore session state ───────────────────────────────────

function restoreSessionState(entry: SessionMeta, projectId?: string): void {
	const effectiveProjectId = entry.projectId || projectId || "";
	S.setActiveProjectId(effectiveProjectId);
	localStorage.setItem("antre-project", effectiveProjectId);
	updateSessionProjectSelect(effectiveProjectId);
	const baseModelId = restoreReasoningFromModelId(entry.model || "");
	if (entry.model) {
		modelStore.select(baseModelId);
		S.setSelectedModelId(baseModelId);
		localStorage.setItem("antre-model", baseModelId);
	}
	const sandboxEnabled = entry.sandbox_enabled ?? defaultSessionSandbox(entry.key);
	updateSandboxUI(sandboxEnabled);
	updateSandboxImageUI(entry.sandbox_image || null);
	S.setSessionSandboxBackend(entry.sandbox_backend || null);
	const sandboxRuntimeAvailable = ((S.sandboxInfo as SandboxInfoPayload | null)?.backend || "none") !== "none";
	const effectiveSandboxRoute = sandboxEnabled && sandboxRuntimeAvailable;
	S.setSessionExecMode(effectiveSandboxRoute ? "sandbox" : "host");
	S.setSessionExecPromptSymbol(effectiveSandboxRoute || S.hostExecIsRoot ? "#" : "$");
	updateCommandInputUI();
	restoreMcpToggle(!entry.mcpDisabled);
	updateModelComboAvailability();
}

// ── Switch request tracking ─────────────────────────────────

function startSwitchRequest(key: string): number {
	switchRequestSeq += 1;
	latestSwitchRequestBySession.set(key, switchRequestSeq);
	return switchRequestSeq;
}

function isLatestSwitchRequest(key: string, requestId: number): boolean {
	return latestSwitchRequestBySession.get(key) === requestId;
}

function startSessionRefresh(key: string, blockRealtimeEvents: boolean): void {
	sessionStore.refreshInProgressKey.value = key;
	sessionStore.switchInProgress.value = !!blockRealtimeEvents;
	sessionStore.switchAnswered.value = false;
	S.setSessionSwitchInProgress(!!blockRealtimeEvents);
	updateModelComboAvailability();
}

function finishSessionRefresh(key: string): void {
	if (sessionStore.refreshInProgressKey.value !== key) return;
	sessionStore.refreshInProgressKey.value = "";
	sessionStore.switchInProgress.value = false;
	sessionStore.switchAnswered.value = true;
	S.setSessionSwitchInProgress(false);
	updateModelComboAvailability();
}

function resetSwitchViewState(): void {
	hideSessionLoadIndicator();
	clearTranscript();
	S.setStreamText("");
	S.setLastToolOutput("");
	S.setVoicePending(false);
	S.setLastHistoryIndex(-1);
	S.setSessionTokens({ input: 0, output: 0 });
	S.setSessionCurrentInputTokens(0);
	S.setSessionCurrentContextTokens(0);
	S.setSessionContextWindow(0);
	S.setSessionContextWindowKnown(true);
	setComposerStopButton(false);
	updateTokenBar();
}

/** The list may predate the account's deletion; the switch answer is fresh. */
function applyAccountFromSwitch(session: Session, entry: SessionMeta): void {
	const accountId = entry.accountId || null;
	const accountRemovedLabel = entry.accountRemovedLabel || null;
	if (session.accountId === accountId && session.accountRemovedLabel === accountRemovedLabel) return;
	session.update({ ...session.toMeta(), accountId, accountRemovedLabel });
}

function ensureSessionInClientStore(key: string, entry: SessionMeta, projectId?: string): unknown {
	const existing = sessionStore.getByKey(key);
	if (existing) {
		applyAccountFromSwitch(existing, entry);
		return existing;
	}

	const created: SessionMeta = { ...entry, key };
	if (projectId && !created.projectId) created.projectId = projectId;
	const createdSession = sessionStore.upsert(created);

	const inLegacy = (S.sessions as SessionMeta[]).some((s) => s.key === key);
	if (!inLegacy) {
		S.setSessions(insertSessionInOrder(S.sessions as Session[], new Session(created)));
	}
	return createdSession;
}

function applyReplyingStateFromSwitchPayload(key: string, payload: SwitchPayload): void {
	const replying = payload.replying === true;
	// Lazy-load setSessionReplying from parent to avoid circular imports
	const session = sessionStore.getByKey(key);
	if (session) session.replying.value = replying;
	const entry = (S.sessions as SessionMeta[]).find((s) => s.key === key);
	if (entry) entry._replying = replying;

	const voiceSession = sessionStore.getByKey(key);
	if (replying && payload.voicePending) {
		S.setVoicePending(true);
		if (voiceSession) voiceSession.voicePending.value = true;
	} else {
		S.setVoicePending(false);
		if (voiceSession) voiceSession.voicePending.value = false;
	}
	if (!replying && key === sessionStore.activeSessionKey.value) {
		removeThinking();
	}
	if (key === sessionStore.activeSessionKey.value) {
		setComposerStopButton(replying, key);
	}
}

function currentThinkingText(): string | null {
	return liveThinkingText() || null;
}

/** Clears the session that is active now, whichever one is when the server answers. */
export function clearActiveSession(): Promise<RpcResponse> {
	const place = commandPlace();
	return sendRpc("chat.clear", { sessionKey: place.key }).then((res) => {
		if (!res?.ok) {
			place.say("error", withReason(t("chat:session.clearFailed"), res?.error));
			return res;
		}
		// Inline markSessionLocallyCleared to avoid circular import
		void import("../sessions").then(({ markSessionLocallyCleared }) => markSessionLocallyCleared(place.key));
		clearSessionHistory(place.key);
		clearHistoryPaginationState(place.key);
		if (S.activeSessionKey === place.key) {
			S.setLastHistoryIndex(-1);
			S.setChatSeq(0);
			clearTranscript();
			S.setSessionTokens({ input: 0, output: 0 });
			S.setSessionCurrentInputTokens(0);
			S.setSessionCurrentContextTokens(0);
			updateTokenBar();
		}
		return res;
	});
}

// ── Main switch session function ────────────────────────────

export function switchSession(key: string, searchContext?: SearchContext | null, projectId?: string): void {
	const focusedAtSwitch = document.activeElement;
	sessionStore.setActive(key);
	S.setActiveSessionKey(key);
	pinSessionHistory(key);
	localStorage.setItem("antre-session", key);
	history.replaceState(null, "", sessionPath(key));
	resetSwitchViewState();
	const cachedEntry = sessionStore.getByKey(key);
	if (cachedEntry) {
		restoreSessionState(cachedEntry.toMeta(), projectId);
	}

	const switchReqId = startSwitchRequest(key);
	const switchParams: SwitchRpcParams = { key, include_history: false };
	if (projectId) switchParams.project_id = projectId;
	const cachedHistory = getSessionHistory(key);
	const hasCache = Array.isArray(cachedHistory);
	const cacheRevisionAtRequest = getHistoryRevision(key);
	const cacheComplete = hasCache && isHistoryCacheComplete(key);
	const cachedHistoryCount = cacheComplete
		? Number.isInteger(cachedEntry?.messageCount)
			? (cachedEntry?.messageCount as number)
			: cachedHistory?.length
		: null;
	startSessionRefresh(key, !hasCache);
	const runStateRevisionAtRequest = getSessionRunStateRevision(key);
	const runEndCountAtRequest = sessionRunEndCount(key);
	const clearCountAtRequest = sessionClearCount(key);
	const waitChangesAtRequest = quotaWaitChangeCount(key);
	if (hasCache) {
		renderHistory(key, cachedHistory!, searchContext || null, null, cachedHistoryCount, false);
	} else {
		showSessionLoadIndicator();
	}

	sendRpc("sessions.switch", switchParams)
		.then(async (res) => {
			if (!isLatestSwitchRequest(key, switchReqId)) return;
			let stillActive = sessionStore.activeSessionKey.value === key;
			if (!(res?.ok && res.payload)) {
				if (stillActive && !hasCache) {
					hideSessionLoadIndicator();
					chatAddMsg("error", withReason(t("chat:session.loadFailed"), res?.error));
				}
				finishSessionRefresh(key);
				if (stillActive) focusChatInputIfIdle(focusedAtSwitch);
				return;
			}

			const switchPayload = res.payload as SwitchPayload;
			const entry = switchPayload.entry || ({} as SessionMeta);
			ensureSessionInClientStore(key, entry, projectId);
			// The events of a run that goes on agree with an answer that says it runs.
			const runStateChanged = (): boolean =>
				switchPayload.replying
					? sessionRunEndCount(key) !== runEndCountAtRequest
					: getSessionRunStateRevision(key) !== runStateRevisionAtRequest;
			if (stillActive && !runStateChanged() && switchPayload.replying) {
				resumeStreamedText(switchPayload.streamText || "");
			}
			if (stillActive) sessionStore.switchAnswered.value = true;
			const pagingBefore = getHistoryPaginationState(key);
			const pagingBeforeHasMore = pagingBefore?.hasMore === true;
			const pagingBeforeCursor = Number.isInteger(pagingBefore?.nextCursor) ? pagingBefore?.nextCursor : null;
			let historyPayload: HistoryPayload = {
				historyCacheHit: switchPayload.historyCacheHit === true,
				history: Array.isArray(switchPayload.history) ? switchPayload.history : [],
				historyTruncated: switchPayload.historyTruncated === true,
				historyDroppedCount: Number(switchPayload.historyDroppedCount) || 0,
			};
			if (switchPayload.historyOmitted === true) {
				try {
					historyPayload = await fetchSessionHistoryViaHttp(key, {
						cachedMessageCount: cachedHistoryCount ?? undefined,
						limit: SESSION_HISTORY_PAGE_LIMIT,
					});
				} catch (error) {
					if (!isLatestSwitchRequest(key, switchReqId)) return;
					stillActive = sessionStore.activeSessionKey.value === key;
					if (stillActive && !hasCache) {
						hideSessionLoadIndicator();
						chatAddMsg("error", withReason(t("chat:session.historyFailed"), error));
					}
					finishSessionRefresh(key);
					if (stillActive) focusChatInputIfIdle(focusedAtSwitch);
					return;
				}
				if (!isLatestSwitchRequest(key, switchReqId)) return;
				stillActive = sessionStore.activeSessionKey.value === key;
			}
			const clearedSince = sessionClearCount(key) !== clearCountAtRequest;
			if (clearedSince) historyPayload = { history: [] };

			const cacheHit = historyPayload.historyCacheHit === true;
			const serverHistory = Array.isArray(historyPayload.history) ? historyPayload.history : [];
			let appliedServerHistory = false;
			if (!cacheHit && shouldApplyServerHistory(key, serverHistory, cacheRevisionAtRequest)) {
				replaceSessionHistory(
					key,
					clearedSince ? serverHistory : withCachedOlderHistory(serverHistory, getSessionHistory(key) || []),
				);
				appliedServerHistory = true;
			} else if (!(cacheHit || hasCache)) {
				replaceSessionHistory(key, withNewerMessages(serverHistory, getSessionHistory(key) || []));
				appliedServerHistory = true;
			}
			const resolvedHistory = getSessionHistory(key) || serverHistory;
			// The paging follows what is loaded: a cache hit or a merged page keeps
			// older pages the server's newest page does not know about.
			setHistoryPaginationState(key, pagingFromLoadedHistory(historyPayload, resolvedHistory));
			const pagingAfter = getHistoryPaginationState(key);
			const pagingAfterHasMore = pagingAfter?.hasMore === true;
			const pagingAfterCursor = Number.isInteger(pagingAfter?.nextCursor) ? pagingAfter?.nextCursor : null;
			const paginationChanged = pagingBeforeHasMore !== pagingAfterHasMore || pagingBeforeCursor !== pagingAfterCursor;
			setSessionQuestions(key, switchPayload.pendingQuestions);
			if (stillActive) {
				restoreSessionState(entry, projectId);
				const waiting = sessionStore.getByKey(key);
				if (waiting && switchPayload.quotaWait !== undefined && quotaWaitChangeCount(key) === waitChangesAtRequest) {
					waiting.quotaWait.value = switchPayload.quotaWait;
				}
				const keepsRunState = runStateChanged();
				if (!keepsRunState) {
					applyReplyingStateFromSwitchPayload(key, switchPayload);
				}
				const thinkingText = keepsRunState
					? currentThinkingText()
					: switchPayload.replying
						? switchPayload.thinkingText || null
						: null;
				const totalCountHint =
					Number.isInteger(entry.messageCount) && !clearedSince
						? entry.messageCount!
						: Number(historyPayload.totalMessages) || resolvedHistory.length;
				const shouldRerender = !hasCache || Boolean(searchContext?.query) || appliedServerHistory || paginationChanged;
				if (shouldRerender) {
					renderHistory(key, resolvedHistory, searchContext || null, thinkingText, totalCountHint, false);
				} else {
					postHistoryLoadActions(key, searchContext || null, [], thinkingText, false);
				}
				if (appliedServerHistory && historyPayload.historyTruncated === true) {
					const dropped = Number(historyPayload.historyDroppedCount) || 0;
					chatAddMsg("system", t("chat:session.truncated", { count: dropped }));
				}
				focusChatInputIfIdle(focusedAtSwitch);
			}
			finishSessionRefresh(key);
		})
		.catch(() => {
			if (!isLatestSwitchRequest(key, switchReqId)) return;
			const stillActive = sessionStore.activeSessionKey.value === key;
			if (stillActive && !hasCache) {
				hideSessionLoadIndicator();
				chatAddMsg("error", t("chat:session.loadFailed"));
			}
			finishSessionRefresh(key);
			if (stillActive) focusChatInputIfIdle(focusedAtSwitch);
		});
}
