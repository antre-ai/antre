// ── Transcript actions ──────────────────────────────────────
//
// The verbs WebSocket handlers, history loading and slash commands use to
// change the transcript. They hide how items are stored and keep the
// streaming bookkeeping (which assistant item is growing) in one place.

import type { ChannelFooterInfo, DocumentAttachment } from "../../../chat-ui";
import { t } from "../../../i18n";
import type { SendError } from "../../../stores/session-store";
import type { ChatPayload, ToolResult } from "../../../types/ws-events";
import type { MessageOrigin } from "../shell-tasks";
import {
	type AssistantItem,
	type AssistantUsage,
	HISTORY_ID_PREFIX,
	type ImageRef,
	localItemId,
	type NoticeItem,
	THINKING_ITEM_ID,
	type ThinkingItem,
	type ThreadErrorFields,
	type ToolItem,
	type ToolStatus,
	type TurnFooter,
	toolItemId,
	type UserItem,
} from "./model";
import {
	appendItem,
	assistantTextWithPending,
	flushPendingDeltas,
	getItem,
	insertItem,
	queueAssistantDelta,
	removeItem,
	transcriptItems,
	updateItem,
} from "./store";
import { textBefore } from "./streamed-text";

// ── Thinking indicator ──────────────────────────────────────

export function showThinking(text = "", tone: ThinkingItem["tone"] = "reasoning", retryAt?: number): void {
	const existing = getItem(THINKING_ITEM_ID, "thinking");
	if (existing) {
		updateItem(THINKING_ITEM_ID, "thinking", () => ({ text, tone, retryAt }));
		return;
	}
	appendItem({ kind: "thinking", id: THINKING_ITEM_ID, text, tone, retryAt, startedAt: Date.now() });
}

export function hideThinking(): void {
	removeItem(THINKING_ITEM_ID);
}

/** The reasoning text shown live, if any. */
export function currentThinkingText(): string {
	const item = getItem(THINKING_ITEM_ID, "thinking");
	return item?.tone === "reasoning" ? item.text.trim() : "";
}

/** Say that the run thinks, unless its thread shows something newer than `text`. */
export function resumeThinking(text: string): void {
	const shown = getItem(THINKING_ITEM_ID, "thinking");
	const busy = transcriptItems.value.some((item) => item.kind === "tool" && item.status === "running");
	if (shown ? shown.text : streamingAssistantId() || busy) return;
	showThinking(text);
}

export interface LiveReasoning {
	text: string;
	ms?: number;
}

/** Ends the live reasoning so the next step can keep it; hides the indicator. */
export function takeThinking(): LiveReasoning {
	const item = getItem(THINKING_ITEM_ID, "thinking");
	// The history of the thread is still on its way.
	if (item?.tone === "loading") return { text: "" };
	const text = currentThinkingText();
	hideThinking();
	if (!(text && item?.startedAt)) return { text };
	return { text, ms: Date.now() - item.startedAt };
}

// ── Streaming assistant text ────────────────────────────────

let streamingId: string | null = null;

export function streamingAssistantId(): string | null {
	return streamingId && getItem(streamingId, "assistant") ? streamingId : null;
}

/** Append a delta to the growing reply, creating it on the first delta. */
export function appendAssistantDelta(delta: string, runId?: string): void {
	let id = streamingAssistantId();
	if (!id) {
		const thought = takeThinking();
		id = localItemId("assistant");
		streamingId = id;
		appendItem({
			kind: "assistant",
			id,
			text: "",
			reasoning: thought.text,
			reasoningMs: thought.ms,
			streaming: true,
			final: false,
			runId,
		});
	}
	queueAssistantDelta(id, delta);
}

/**
 * Show the text an active run streamed before this page followed it. Later
 * deltas continue the same bubble. The rows that came live since the session was
 * opened stay: the text goes above them, without what they already show.
 */
export function resumeStreamedText(text: string): void {
	if (!text.trim()) return;
	flushPendingDeltas();
	const live = transcriptItems.value.filter(
		(item) =>
			!item.id.startsWith(HISTORY_ID_PREFIX) &&
			(item.kind === "tool" ||
				(item.kind === "assistant" && !item.final) ||
				(item.kind === "thinking" && item.tone !== "loading")),
	);
	if (live.length === 0) {
		appendAssistantDelta(text);
		flushPendingDeltas();
		return;
	}
	const seen = live.map((item) => (item.kind === "assistant" ? item.text : "")).join("");
	const before = textBefore(text, seen);
	if (!before.trim()) return;
	const first = live[0];
	if (first.kind === "assistant") {
		updateItem(first.id, "assistant", (item) => ({ text: before + item.text }));
		return;
	}
	insertItem(
		{ kind: "assistant", id: localItemId("assistant"), text: before, reasoning: "", streaming: false, final: false },
		"before",
		first.id,
	);
}

/** Text streamed so far for the current reply. */
export function streamedText(): string {
	const id = streamingAssistantId();
	return id ? assistantTextWithPending(id) : "";
}

/**
 * Stop growing the current reply (a tool call started). An empty reply is
 * dropped; otherwise it stays as a settled, non-final message.
 */
export function closeStream(): void {
	flushPendingDeltas();
	const id = streamingAssistantId();
	streamingId = null;
	if (!id) return;
	const item = getItem(id, "assistant");
	if (!item?.text.trim()) {
		removeItem(id);
		return;
	}
	updateItem(id, "assistant", () => ({ streaming: false }));
}

export interface FinalAssistantFields {
	text: string;
	reasoning?: string;
	reasoningMs?: number;
	usage?: AssistantUsage;
	audioSrc?: string;
	audioAutoplay?: boolean;
	audioWarning?: string;
	replyMedium?: string;
	runId?: string;
	historyIndex?: number;
	createdAt?: number;
	interrupted?: boolean;
}

/**
 * Settle the reply of a finished turn. Reuses the streamed item when there
 * is one so the text does not jump; returns the item id.
 */
export function finalizeAssistant(fields: FinalAssistantFields): string {
	flushPendingDeltas();
	const id = streamingAssistantId();
	streamingId = null;
	const streamed = id ? getItem(id, "assistant") : undefined;
	const patch: Partial<AssistantItem> = {
		text: fields.text,
		// Reasoning seen live stays on the reply; the final payload repeats it.
		reasoning: fields.reasoning || streamed?.reasoning || "",
		reasoningMs: fields.reasoningMs ?? streamed?.reasoningMs,
		streaming: false,
		final: true,
		usage: fields.usage,
		audioSrc: fields.audioSrc,
		audioAutoplay: fields.audioAutoplay,
		audioWarning: fields.audioWarning,
		replyMedium: fields.replyMedium,
		runId: fields.runId,
		historyIndex: fields.historyIndex,
		createdAt: fields.createdAt,
		interrupted: fields.interrupted,
	};
	if (id) {
		updateItem(id, "assistant", () => patch);
		return id;
	}
	const newId = localItemId("assistant");
	appendItem({ kind: "assistant", id: newId, ...(patch as Omit<AssistantItem, "kind" | "id">) });
	return newId;
}

/** Show a silent turn's usage on its last tool card, if it ended on one. */
export function attachTurnFooterToLastTool(footer: TurnFooter): void {
	const items = transcriptItems.value;
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (item.kind === "user") return;
		if (item.kind === "tool") {
			updateItem(item.id, "tool", () => ({ turnFooter: footer }));
			return;
		}
	}
}

/** Drop the streamed reply (silent reply, or text that only echoed a tool). */
export function discardStream(): void {
	flushPendingDeltas();
	const id = streamingAssistantId();
	streamingId = null;
	if (id) removeItem(id);
}

export function usageFromPayload(p: {
	model?: string;
	provider?: string;
	accountId?: string;
	accountLabel?: string;
	inputTokens?: number;
	outputTokens?: number;
	cacheReadTokens?: number;
	durationMs?: number;
}): AssistantUsage | undefined {
	if (!p.model) return undefined;
	return {
		model: p.model,
		provider: p.provider || "",
		accountId: p.accountId,
		accountLabel: p.accountLabel,
		inputTokens: p.inputTokens || 0,
		outputTokens: p.outputTokens || 0,
		cacheReadTokens: p.cacheReadTokens || 0,
		durationMs: p.durationMs || 0,
	};
}

// ── Tool calls ──────────────────────────────────────────────

export function startTool(p: ChatPayload, reasoning?: LiveReasoning): string {
	const id = toolItemId(p.toolCallId || "", p.runId);
	if (getItem(id, "tool")) return id;
	appendItem({
		kind: "tool",
		id,
		toolCallId: p.toolCallId || "",
		runId: p.runId,
		name: p.toolName || "tool",
		args: p.arguments || {},
		status: "running",
		reasoning: reasoning?.text || undefined,
		reasoningMs: reasoning?.ms,
		executionMode: p.executionMode,
		startedAt: Date.now(),
	});
	return id;
}

function toolErrorText(p: ChatPayload): string | undefined {
	if (p.success) return undefined;
	const err = p.error;
	if (!err) return undefined;
	if (typeof err === "string") return err;
	return err.detail || err.message || undefined;
}

/** A call the run is waiting on, as `chat.peek` reports it. */
export interface ActiveToolCall {
	id: string;
	name: string;
	arguments?: Record<string, unknown>;
	startedAt?: number;
}

/**
 * Bring back the calls a run is waiting on after a reload or a session
 * switch: history only holds finished calls, so without this the thread
 * shows bare thinking dots with no idea of what is running.
 */
export function restoreRunningTools(calls: ActiveToolCall[]): void {
	const known = new Set(transcriptItems.value.flatMap((item) => (item.kind === "tool" ? [item.toolCallId] : [])));
	const fresh = calls.filter((call) => call.id && !known.has(call.id));
	// What was written before the call is over: the next words come after it.
	if (fresh.length > 0) closeStream();
	for (const call of fresh) {
		appendItem({
			kind: "tool",
			id: toolItemId(call.id),
			toolCallId: call.id,
			name: call.name || "tool",
			args: call.arguments ?? {},
			status: "running",
			startedAt: call.startedAt ?? Date.now(),
		});
	}
	if (fresh.length > 0 && !currentThinkingText()) hideThinking();
}

/** The card of a call, even one restored without its run id. */
function toolCardId(p: ChatPayload): string {
	const id = toolItemId(p.toolCallId || "", p.runId);
	if (getItem(id, "tool") || !p.toolCallId) return id;
	const restored = toolItemId(p.toolCallId);
	return getItem(restored, "tool") ? restored : id;
}

/** Record a tool result. An end that beats its start creates the card. */
export function endTool(p: ChatPayload): string {
	const id = toolCardId(p);
	const status: ToolStatus = p.success ? "ok" : "error";
	const fields: Partial<ToolItem> = {
		status,
		result: p.result as ToolResult | undefined,
		error: toolErrorText(p),
		endedAt: Date.now(),
	};
	if (p.messageIndex !== undefined && p.messageIndex !== null) fields.historyIndex = p.messageIndex;
	// External agents reveal some arguments (an edit's diff) only when the call ends.
	if (p.arguments && typeof p.arguments === "object") fields.args = p.arguments as ToolItem["args"];
	if (p.toolName) fields.name = p.toolName;
	if (!updateItem(id, "tool", () => fields)) {
		appendItem({
			kind: "tool",
			id,
			toolCallId: p.toolCallId || "",
			runId: p.runId,
			name: p.toolName || "tool",
			args: p.arguments || {},
			status,
			...fields,
		} as ToolItem);
	}
	return id;
}

/**
 * Settle tool cards still running when the run ends. After an abort or an
 * error their tool never reported back, so they are cancelled, not ok.
 */
export function settleRunningTools(outcome: "finished" | "cancelled"): void {
	const status: ToolStatus = outcome === "cancelled" ? "cancelled" : "ok";
	const now = Date.now();
	transcriptItems.value = transcriptItems.value.map((item) =>
		item.kind === "tool" && item.status === "running" ? { ...item, status, endedAt: now } : item,
	);
}

// ── Users, notices, foreign nodes ───────────────────────────

export interface UserMessageFields {
	text: string;
	seq?: number;
	images?: ImageRef[];
	documents?: DocumentAttachment[];
	audioSrc?: string;
	channel?: ChannelFooterInfo;
	footnote?: string;
	historyIndex?: number;
	createdAt?: number;
	origin?: MessageOrigin;
}

export function userRow(fields: UserMessageFields): UserItem {
	return {
		kind: "user",
		id: localItemId("user"),
		text: fields.text,
		seq: fields.seq,
		images: fields.images || [],
		documents: fields.documents || [],
		audioSrc: fields.audioSrc,
		channel: fields.channel,
		footnote: fields.footnote,
		historyIndex: fields.historyIndex,
		createdAt: fields.createdAt,
		origin: fields.origin,
	};
}

export function addUserMessage(fields: UserMessageFields): string {
	return appendItem(userRow(fields));
}

/** What the server said of a message it refused, with the button that sends it again. */
export function sendErrorNotice({ id, message, sendAgain }: SendError): NoticeItem {
	const action = { label: t("common:actions.retry"), run: sendAgain };
	return { kind: "notice", id, level: "error", text: message, className: "chat-send-error", action };
}

export function addNotice(level: NoticeItem["level"], text: string, options: Partial<NoticeItem> = {}): string {
	const id = options.id || localItemId("notice");
	appendItem({ kind: "notice", id, level, text, ...options });
	return id;
}

export function addError(fields: ThreadErrorFields): string {
	const id = localItemId("error");
	appendItem({ ...fields, kind: "error", id });
	return id;
}

/** Mount an imperatively built element in the transcript; returns its item id. */
export function appendNode(node: HTMLElement): string {
	const id = node.id ? `dom-${node.id}` : localItemId("dom");
	appendItem({ kind: "dom", id, node });
	return id;
}

/** Remove the item holding `node`, if any. */
export function removeNode(node: HTMLElement | null | undefined): void {
	if (!node) return;
	const item = transcriptItems.value.find((entry) => entry.kind === "dom" && entry.node === node);
	if (item) removeItem(item.id);
	else node.remove();
}
