// ── Session rendering: history messages, welcome card, session list ──

import { type ComponentChild, h, render } from "preact";
import {
	type DocumentAttachment,
	highlightSearch,
	scrollChatToBottom,
	stripChannelPrefix,
	updateCommandInputUI,
	updateTokenBar,
} from "../chat-ui";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { restoreQueuedFromServer } from "../pages/chat/queue";
import { isMessageOrigin } from "../pages/chat/shell-tasks";
import {
	type ActiveToolCall,
	appendNode,
	hideThinking,
	restoreRunningTools,
	resumeThinking,
	sendErrorNotice,
	showThinking,
	usageFromPayload,
} from "../pages/chat/transcript/actions";
import { compactionPauseText } from "../pages/chat/transcript/compaction-pause";
import { compactionReport } from "../pages/chat/transcript/compaction-reports";
import { withLiveRows } from "../pages/chat/transcript/live-rows";
import {
	type AssistantItem,
	type CompactionItem,
	HISTORY_ID_PREFIX,
	type ImageRef,
	THINKING_ITEM_ID,
	type ToolItem,
	type TranscriptItem,
	type UserItem,
} from "../pages/chat/transcript/model";
import { getItem, hasItem, removeItem, replaceItems, transcriptItems } from "../pages/chat/transcript/store";
import { showInThread } from "../pages/chat/transcript/thread-scroll";
import { windowAroundHistoryIndex, windowFollowTail } from "../pages/chat/transcript/transcript-window";
import * as S from "../state";
import { modelStore } from "../stores/model-store";
import { sessionStore } from "../stores/session-store";
import type { HistoryMessage } from "../types";
import { historyIndexFromMessage } from "./history-pages";
import { computeHistoryTailIndex, ensureHistoryScrollBinding, syncHistoryState } from "./session-history";
import { NoProvidersCard, WelcomeCard } from "./welcome-card";

// ── Types ────────────────────────────────────────────────────

export interface SearchContext {
	query: string;
	messageIndex: number;
}

interface ToolResultMsg extends HistoryMessage {
	tool_name?: string;
	arguments?: unknown;
	success?: boolean;
	result?: {
		stdout?: string;
		stderr?: string;
		exit_code?: number;
		screenshot?: string;
		document_ref?: string;
		filename?: string;
		mime_type?: string;
		size_bytes?: number;
	};
	error?: string;
	reasoning?: string;
	reasoningMs?: number;
}

interface AssistantMsg extends HistoryMessage {
	content?: string;
	model?: string;
	provider?: string;
	inputTokens?: number;
	outputTokens?: number;
	cacheReadTokens?: number;
	cacheWriteTokens?: number;
	durationMs?: number;
	reasoning?: string;
	reasoningMs?: number;
	interrupted?: boolean;
	audio?: string;
	tts_provider?: string;
	run_id?: string;
	historyIndex?: number;
	requestInputTokens?: number;
	requestOutputTokens?: number;
	requestCacheReadTokens?: number;
	requestCacheWriteTokens?: number;
}

interface UserMsg extends Omit<HistoryMessage, "content"> {
	content?: string | unknown[];
	/** Sent while a reply ran and injected into it. */
	steered?: boolean;
	documents?: Array<{
		display_name?: string;
		stored_filename?: string;
		mime_type?: string;
		size_bytes?: number;
		media_ref?: string;
	}>;
	channel?: {
		channel_type?: string;
		username?: string;
		sender_name?: string;
		message_kind?: string;
	};
	audio?: string;
	origin?: unknown;
}

interface ExternalAgentInfo {
	installed?: boolean;
	isAcp?: boolean;
}

const installedExternalAgents = new Set<string>();
let externalAgentsLoaded = false;
let externalAgentsLoadingPromise: Promise<void> | null = null;

/** History message with an optional seq field, used for resuming chat sequence counters. */
interface SeqHistoryMessage extends HistoryMessage {
	seq?: number;
	created_at?: number;
}

/** Token usage counters returned by chat.context RPC. */
interface TokenUsage {
	contextWindow?: number;
	/** False when the window is a default rather than the model's real size. */
	contextWindowKnown?: boolean;
	inputTokens?: number;
	outputTokens?: number;
	estimatedNextInputTokens?: number;
	currentInputTokens?: number;
	currentTotal?: number;
}

/** Execution environment info returned by chat.context RPC. */
interface ExecutionInfo {
	mode?: string;
	isRoot?: boolean;
	hostIsRoot?: boolean;
}

/** Payload returned by the chat.context RPC. */
interface ChatContextPayload {
	tokenUsage?: TokenUsage;
	supportsTools?: boolean;
	execution?: ExecutionInfo;
}

// ── History → transcript items ───────────────────────────────

interface HistoryContentBlock {
	type?: string;
	text?: string;
	image_url?: { url?: string };
	filename?: string;
}

/** Extract text and images from a multimodal content array. */
function parseMultimodalContent(blocks: unknown[], sessionKey: string): { text: string; images: ImageRef[] } {
	let text = "";
	const images: ImageRef[] = [];
	for (const block of blocks as HistoryContentBlock[]) {
		if (block.type === "text") {
			text = block.text || "";
		} else if (block.type === "image_url" && block.image_url?.url) {
			images.push({ dataUrl: block.image_url.url, name: "image" });
		} else if (block.type === "media_image" && block.filename) {
			// Originals too large to inline live in the session's media folder.
			images.push({ dataUrl: historyMediaSrc(sessionKey, block.filename), name: block.filename });
		}
	}
	return { text, images };
}

function historyMediaSrc(sessionKey: string, path: string): string {
	const filename = path.split("/").pop() || "";
	return `/api/sessions/${encodeURIComponent(sessionKey)}/media/${encodeURIComponent(filename)}`;
}

/** Item ids derived from the history index stay stable across re-renders. */
function historyItemId(kind: string, msg: HistoryMessage, position: number): string {
	const idx = historyIndexFromMessage(msg);
	return `${HISTORY_ID_PREFIX}${kind}-${idx === null ? `p${position}` : idx}`;
}

function userItemFromHistory(msg: UserMsg, sessionKey: string, position: number): UserItem {
	let text = "";
	let images: ImageRef[] = [];
	if (Array.isArray(msg.content)) {
		const parsed = parseMultimodalContent(msg.content, sessionKey);
		text = parsed.text;
		images = parsed.images;
	} else {
		text = (msg.content as string) || "";
	}
	if (msg.channel) text = stripChannelPrefix(text);
	const documents: DocumentAttachment[] = (msg.documents || [])
		.map((doc) => {
			const storedName = doc.stored_filename || doc.media_ref?.split("/").pop() || "";
			return {
				display_name: doc.display_name || storedName,
				stored_filename: storedName,
				mime_type: doc.mime_type || "",
				size_bytes: doc.size_bytes,
			};
		})
		.filter((doc) => doc.stored_filename);
	return {
		kind: "user",
		id: historyItemId("user", msg, position),
		text,
		images,
		documents,
		audioSrc: msg.audio ? historyMediaSrc(sessionKey, msg.audio) : undefined,
		channel: msg.channel,
		historyIndex: historyIndexFromMessage(msg) ?? undefined,
		seq: (msg as SeqHistoryMessage).seq,
		createdAt: (msg as SeqHistoryMessage).created_at,
		footnote: msg.steered ? t("chat:queue.steeredNote") : undefined,
		origin: isMessageOrigin(msg.origin) ? msg.origin : undefined,
	};
}

function assistantItemFromHistory(msg: AssistantMsg, sessionKey: string, position: number): AssistantItem {
	return {
		kind: "assistant",
		id: historyItemId("assistant", msg, position),
		text: msg.content || "",
		reasoning: msg.reasoning || "",
		reasoningMs: msg.reasoningMs,
		interrupted: msg.interrupted,
		streaming: false,
		final: true,
		usage: usageFromPayload(msg),
		audioSrc: msg.audio ? historyMediaSrc(sessionKey, msg.audio) : undefined,
		ttsProvider: msg.tts_provider,
		runId: msg.run_id || undefined,
		historyIndex: historyIndexFromMessage(msg) ?? undefined,
		createdAt: (msg as SeqHistoryMessage).created_at,
	};
}

function toolItemFromHistory(msg: ToolResultMsg, position: number): ToolItem {
	const toolCallId = msg.tool_call_id || `p${position}`;
	return {
		kind: "tool",
		id: historyItemId("tool", msg, position),
		toolCallId,
		runId: msg.run_id,
		name: msg.tool_name || "tool",
		args: (msg.arguments && typeof msg.arguments === "object" ? msg.arguments : {}) as Record<string, unknown>,
		status: msg.success ? "ok" : "error",
		result: msg.result,
		error: msg.success ? undefined : msg.error,
		reasoning: msg.reasoning,
		reasoningMs: msg.reasoningMs,
		historyIndex: historyIndexFromMessage(msg) ?? undefined,
	};
}

function compactionItemFromHistory(msg: HistoryMessage, sessionKey: string, position: number): CompactionItem {
	const historyIndex = historyIndexFromMessage(msg) ?? undefined;
	return {
		kind: "compaction",
		id: historyItemId("compaction", msg, position),
		summary: typeof msg.summary === "string" ? msg.summary : "",
		compactedMessages: typeof msg.compacted_messages === "number" ? msg.compacted_messages : 0,
		legacy: msg.legacy === true,
		historyIndex,
		report: historyIndex === undefined ? undefined : compactionReport(sessionKey, historyIndex),
		createdAt: typeof msg.created_at === "number" ? msg.created_at : undefined,
	};
}

function historyToItems(history: HistoryMessage[], sessionKey: string): TranscriptItem[] {
	const items: TranscriptItem[] = [];
	history.forEach((msg, position) => {
		if (msg.role === "user") items.push(userItemFromHistory(msg as UserMsg, sessionKey, position));
		else if (msg.role === "assistant") items.push(assistantItemFromHistory(msg as AssistantMsg, sessionKey, position));
		else if (msg.role === "tool_result") items.push(toolItemFromHistory(msg as ToolResultMsg, position));
		else if (msg.role === "compaction") items.push(compactionItemFromHistory(msg, sessionKey, position));
		else if (msg.role === "notice") {
			items.push({
				kind: "notice",
				id: historyItemId("notice", msg, position),
				level: "system",
				text: compactionPauseText(msg.compaction_pause, msg.content),
				markdown: true,
				historyIndex: historyIndexFromMessage(msg) ?? undefined,
			});
		}
	});
	return items;
}

function applyHistoryTokenUsage(history: HistoryMessage[]): void {
	S.setSessionTokens({ input: 0, output: 0 });
	S.setSessionCurrentInputTokens(0);
	S.setSessionCurrentContextTokens(0);
	for (const raw of history) {
		if (raw.role !== "assistant") continue;
		const msg = raw as AssistantMsg;
		if (msg.inputTokens || msg.outputTokens) {
			S.sessionTokens.input += msg.inputTokens || 0;
			S.sessionTokens.output += msg.outputTokens || 0;
		}
		if (msg.requestInputTokens !== undefined && msg.requestInputTokens !== null) {
			S.setSessionCurrentInputTokens(msg.requestInputTokens || 0);
		} else if (msg.inputTokens || msg.outputTokens) {
			S.setSessionCurrentInputTokens(msg.inputTokens || 0);
		}
		S.setSessionCurrentContextTokens(
			(msg.requestInputTokens ?? msg.inputTokens ?? 0) +
				(msg.requestOutputTokens ?? msg.outputTokens ?? 0) +
				(msg.requestCacheReadTokens ?? msg.cacheReadTokens ?? 0) +
				(msg.requestCacheWriteTokens ?? msg.cacheWriteTokens ?? 0),
		);
	}
}

/** Rendered elements of the given history entries, in order (null when not rendered). */
function historyElements(history: HistoryMessage[]): (HTMLElement | null)[] {
	return history.map((msg) => {
		const idx = historyIndexFromMessage(msg);
		if (idx === null || !S.chatMsgBox) return null;
		return S.chatMsgBox.querySelector<HTMLElement>(`[data-history-index="${idx}"]`);
	});
}

function applyContextUsage(usage: TokenUsage): void {
	S.setSessionContextWindow(usage.contextWindow || 0);
	S.setSessionContextWindowKnown(usage.contextWindowKnown !== false);
	S.setSessionTokens({
		input: usage.inputTokens || 0,
		output: usage.outputTokens || 0,
	});
	S.setSessionCurrentInputTokens(usage.estimatedNextInputTokens || usage.currentInputTokens || usage.inputTokens || 0);
	S.setSessionCurrentContextTokens(
		usage.currentTotal || usage.estimatedNextInputTokens || usage.currentInputTokens || 0,
	);
}

function applyExecution(execution: ExecutionInfo): void {
	const mode = execution.mode === "sandbox" ? "sandbox" : "host";
	const hostIsRoot = execution.hostIsRoot === true;
	const isRoot = typeof execution.isRoot === "boolean" ? execution.isRoot : mode === "sandbox" || hostIsRoot;
	S.setHostExecIsRoot(hostIsRoot);
	S.setSessionExecMode(mode);
	S.setSessionExecPromptSymbol(isRoot ? "#" : "$");
}

let contextRequests = 0;

/** Ask the server what fills the context. Its answer may come after a reply that says more, or for a session left since. */
function refreshContext(key: string): void {
	contextRequests += 1;
	const request = contextRequests;
	const writes = S.contextTokensWrites;
	sendRpc<ChatContextPayload>("chat.context", {}).then((res) => {
		if (request !== contextRequests || key !== sessionStore.activeSessionKey.value) return;
		const context = res?.ok ? res.payload : undefined;
		if (context) {
			const usage = context.tokenUsage;
			if (usage && writes === S.contextTokensWrites) {
				applyContextUsage(usage);
			} else if (usage && !(S.sessionContextWindowKnown && S.sessionContextWindow > 0)) {
				S.setSessionContextWindow(usage.contextWindow || 0);
				S.setSessionContextWindowKnown(usage.contextWindowKnown !== false);
			}
			S.setSessionToolsEnabled(context.supportsTools !== false);
			applyExecution(context.execution || {});
		}
		updateCommandInputUI();
		updateTokenBar();
	});
}

export function postHistoryLoadActions(
	key: string,
	searchContext: SearchContext | null,
	msgEls: (HTMLElement | null)[],
	thinkingText: string | null,
	skipAutoScroll: boolean,
): void {
	if (key !== sessionStore.activeSessionKey.value) return;
	refreshContext(key);
	updateTokenBar();

	const found =
		!skipAutoScroll && searchContext?.query
			? highlightSearch(msgEls, searchContext.messageIndex, searchContext.query)
			: null;
	// A long thread renders only a window: if the search hit is outside it, mount
	// the window around the hit and highlight it once the next frame has drawn it.
	const windowedSearchMiss =
		!(found || skipAutoScroll) && !!searchContext?.query && windowAroundHistoryIndex(searchContext.messageIndex);
	if (windowedSearchMiss && searchContext) {
		const { messageIndex, query } = searchContext;
		requestAnimationFrame(() => {
			if (key !== sessionStore.activeSessionKey.value || !S.chatMsgBox) return;
			const els = [...S.chatMsgBox.querySelectorAll<HTMLElement>("[data-history-index]")];
			const hit = highlightSearch(els, messageIndex, query);
			if (hit) showInThread(hit, "center");
		});
	}
	const followsEnd = !(skipAutoScroll || found || windowedSearchMiss);
	if (found) showInThread(found, "center");
	else if (followsEnd) scrollChatToBottom(true);

	const session = sessionStore.getByKey(key);
	if (session?.replying.value && S.chatMsgBox) {
		resumeThinking(thinkingText || "");
		if (followsEnd) scrollChatToBottom(true);
		void sendRpc<{ toolCalls?: ActiveToolCall[] }>("chat.peek", { sessionKey: key }).then((res) => {
			const calls = res?.ok ? res.payload?.toolCalls : undefined;
			if (!(calls?.length && key === sessionStore.activeSessionKey.value && session.replying.value)) return;
			restoreRunningTools(calls);
		});
	}
}

function hasInstalledExternalAgent(): boolean {
	if (externalAgentsLoaded) return installedExternalAgents.size > 0;
	if (!externalAgentsLoadingPromise) {
		externalAgentsLoadingPromise = refreshExternalAgentAvailability().finally(() => {
			externalAgentsLoadingPromise = null;
		});
	}
	return false;
}

function refreshExternalAgentAvailability(): Promise<void> {
	return sendRpc("external_agents.list", {})
		.then((res) => {
			if (!res?.ok) return;
			installedExternalAgents.clear();
			const agents = Array.isArray(res.payload) ? (res.payload as ExternalAgentInfo[]) : [];
			for (const agent of agents) {
				if (agent?.installed) installedExternalAgents.add(String(agent.isAcp ? "acp" : "external"));
			}
			externalAgentsLoaded = true;
			refreshWelcomeCardIfNeeded();
		})
		.catch(() => {});
}

function hasChatBackend(): boolean {
	return modelStore.models.value.length > 0 || hasInstalledExternalAgent();
}

let emptyCard: HTMLElement | null = null;

/** What an empty session shows: the welcome card, or how to connect a first model. */
function showEmptyCard(id: "welcomeCard" | "noProvidersCard", card: ComponentChild): void {
	if (emptyCard) render(null, emptyCard);
	emptyCard = document.createElement("div");
	emptyCard.id = id;
	render(card, emptyCard);
	appendNode(emptyCard);
}

function showWelcomeCard(): void {
	if (!S.chatMsgBox) return;
	S.chatMsgBox.classList.add("chat-messages-empty");
	if (!hasChatBackend()) {
		showEmptyCard("noProvidersCard", h(NoProvidersCard, {}));
		return;
	}
	const key = sessionStore.activeSessionKey.value || S.activeSessionKey || "main";
	showEmptyCard("welcomeCard", h(WelcomeCard, { sessionKey: key }));
}

export function refreshWelcomeCardIfNeeded(): void {
	if (!S.chatMsgBox) return;
	const chatBackendAvailable = hasChatBackend();
	if (chatBackendAvailable && hasItem("dom-noProvidersCard")) {
		removeItem("dom-noProvidersCard");
		showWelcomeCard();
	} else if (!chatBackendAvailable && hasItem("dom-welcomeCard")) {
		removeItem("dom-welcomeCard");
		showWelcomeCard();
	}
}

export function showSessionLoadIndicator(): void {
	if (!S.chatMsgBox) return;
	showThinking(t("chat:session.loading"), "loading");
}

export function hideSessionLoadIndicator(): void {
	const item = getItem(THINKING_ITEM_ID, "thinking");
	if (item?.tone === "loading") hideThinking();
}

/** Adds the messages the server refused, each with its error: no history holds them for long. */
function withSendErrors(items: TranscriptItem[], key: string): TranscriptItem[] {
	const drawn = [...items];
	for (const error of sessionStore.getByKey(key)?.sendErrors.value || []) {
		// Rows on screen keep their place, see `withLiveRows`.
		if (hasItem(error.id)) continue;
		const { user } = error;
		const cached = user?.seq === undefined ? -1 : drawn.findIndex((row) => row.kind === "user" && row.seq === user.seq);
		const rows = [...(user ? [user] : []), sendErrorNotice(error)];
		if (cached < 0) drawn.push(...rows);
		else drawn.splice(cached, 1, ...rows);
	}
	return drawn;
}

/** Draw the history of the session on screen, with the live rows it does not hold yet. */
export function renderHistory(
	key: string,
	history: HistoryMessage[],
	searchContext: SearchContext | null,
	thinkingText: string | null,
	totalCountHint: number | null,
	skipAutoScroll: boolean,
): void {
	ensureHistoryScrollBinding();
	// A fresh load starts at the newest rows; an older-page load keeps the window where it is.
	if (!skipAutoScroll) windowFollowTail();
	S.chatMsgBox?.classList.remove("chat-messages-empty");
	applyHistoryTokenUsage(history);
	S.setChatBatchLoading(true);
	const items = withSendErrors(historyToItems(history, key), key);
	replaceItems(withLiveRows(items, transcriptItems.value));
	S.setChatBatchLoading(false);
	const historyTailIndex = computeHistoryTailIndex(history);
	syncHistoryState(key, history, historyTailIndex, totalCountHint);

	let maxSeq = 0;
	for (const hm of history) {
		if (hm.role === "user" && ((hm as SeqHistoryMessage).seq as number) > maxSeq) {
			maxSeq = (hm as SeqHistoryMessage).seq as number;
		}
	}
	for (const item of transcriptItems.value) {
		if (item.kind === "user") maxSeq = Math.max(maxSeq, item.seq ?? 0);
	}
	S.setChatSeq(maxSeq);
	void restoreQueuedFromServer(key).then((queuedMax) => {
		if (key === sessionStore.activeSessionKey.value && queuedMax > S.chatSeq) S.setChatSeq(queuedMax);
	});
	// Not the length of the history: a change of sandbox leaves entries that are not drawn.
	if (items.length === 0) showWelcomeCard();
	// Elements exist once Preact has rendered the new items.
	requestAnimationFrame(() => {
		postHistoryLoadActions(key, searchContext, historyElements(history), thinkingText, skipAutoScroll === true);
	});
}
