// ── Transcript message model ────────────────────────────────
//
// The chat transcript is a list of typed items rendered by Preact
// components. Live WebSocket events and history loading both produce these
// items, so a message looks the same whether it streamed in or was reloaded.

import type { ChannelFooterInfo, DocumentAttachment } from "../../../chat-ui";
import type { AccountRef } from "../../../types/account";
import type { CompactPayload } from "../../../types/ws-events";
import type { MessageOrigin } from "../shell-tasks";

export type ToolStatus = "running" | "ok" | "error" | "retry" | "cancelled";

export interface ImageRef {
	dataUrl: string;
	name: string;
}

export interface UserItem {
	kind: "user";
	id: string;
	text: string;
	/** Number given by the client that sent it. */
	seq?: number;
	images: ImageRef[];
	documents: DocumentAttachment[];
	audioSrc?: string;
	channel?: ChannelFooterInfo;
	/** Small print under the message (e.g. which speech-to-text provider). */
	footnote?: string;
	historyIndex?: number;
	createdAt?: number;
	/** Set when the server sent this message in the user's place. */
	origin?: MessageOrigin;
}

export interface AssistantUsage {
	model: string;
	provider: string;
	/** The provider account that answered, by the name it had then. */
	accountId?: string;
	accountLabel?: string;
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	durationMs: number;
}

export interface AssistantItem {
	kind: "assistant";
	id: string;
	text: string;
	reasoning: string;
	/** How long the model reasoned before this reply, when seen live. */
	reasoningMs?: number;
	/** True while deltas are still arriving. */
	streaming: boolean;
	/** Set once the turn ended: shows the footer and the action bar. */
	final: boolean;
	/** The user stopped the reply before its end. */
	interrupted?: boolean;
	usage?: AssistantUsage;
	audioSrc?: string;
	audioAutoplay?: boolean;
	audioWarning?: string;
	ttsProvider?: string;
	replyMedium?: string;
	runId?: string;
	historyIndex?: number;
	createdAt?: number;
}

export interface ToolItem {
	kind: "tool";
	id: string;
	toolCallId: string;
	runId?: string;
	name: string;
	args: Record<string, unknown>;
	status: ToolStatus;
	/** Tool output as the server sent it; renderers narrow it per tool. */
	result?: unknown;
	error?: string;
	reasoning?: string;
	reasoningMs?: number;
	executionMode?: string;
	startedAt?: number;
	endedAt?: number;
	historyIndex?: number;
	/** Usage of a turn that ended on this call without any reply text. */
	turnFooter?: TurnFooter;
}

export interface TurnFooter {
	usage?: AssistantUsage;
	replyMedium?: string;
	createdAt?: number;
}

/** The one thing to do about an error. */
export interface ErrorAction {
	label: string;
	run: () => void;
}

export interface NoticeItem {
	kind: "notice";
	id: string;
	level: "system" | "error";
	text: string;
	/** What it names is still under way. */
	busy?: boolean;
	/** Of an error: the text of the server or of the program, folded. */
	details?: string;
	action?: ErrorAction;
	/** `text` is markdown. */
	markdown?: boolean;
	/** A dot before the text: what it names is now on or off. */
	tone?: "ok" | "warn";
	testId?: string;
	/** Marks the notices that a later event takes back. */
	className?: string;
	historyIndex?: number;
}

/** What a failed run says: one line that stays in the thread. */
export interface ThreadErrorFields {
	title: string;
	detail?: string;
	provider?: string;
	account?: AccountRef | null;
	/** When the limit that stopped the run is lifted. */
	resetsAt?: number | null;
	/** The agent can go on from where it stopped. */
	canContinue?: boolean;
	/** `auth_error` when the provider refused the key or the login. */
	type?: string;
	/** A run failed: the last message can be sent again. */
	canRetry?: boolean;
}

export interface ErrorItem extends ThreadErrorFields {
	kind: "error";
	id: string;
}

/** Where the model's context was compacted; everything above stays visible. */
export interface CompactionItem {
	kind: "compaction";
	id: string;
	summary: string;
	/** Transcript entries the summary stands in for; 0 when unknown. */
	compactedMessages: number;
	/** Compacted before boundaries existed: the summary is still in the context. */
	legacy: boolean;
	historyIndex?: number;
	createdAt?: number;
	/** How it went, known by a page that was open at the time. */
	report?: CompactPayload;
}

export interface ThinkingItem {
	kind: "thinking";
	id: string;
	text: string;
	/** "retry" shows a provider retry notice instead of reasoning. */
	tone?: "reasoning" | "retry" | "loading";
	/** Of a "retry": when the next try starts. */
	retryAt?: number;
	startedAt?: number;
}

/**
 * A node built imperatively by code not yet ported to components (context
 * card, sandbox progress). The component only mounts it.
 */
export interface DomItem {
	kind: "dom";
	id: string;
	node: HTMLElement;
}

export type TranscriptItem =
	| UserItem
	| AssistantItem
	| ToolItem
	| NoticeItem
	| ErrorItem
	| CompactionItem
	| ThinkingItem
	| DomItem;

export const THINKING_ITEM_ID = "thinkingIndicator";

/** Starts the id of every item made from the saved history. */
export const HISTORY_ID_PREFIX = "h-";

let nextLocalId = 0;

/** A process-unique id for items that have no server identity. */
export function localItemId(prefix: string): string {
	nextLocalId += 1;
	return `${prefix}-${nextLocalId}`;
}

/** Stable id for a tool card; matches the legacy `tool-<run>-<call>` DOM ids. */
export function toolItemId(toolCallId: string, runId?: string): string {
	return runId ? `tool-${runId}-${toolCallId}` : `tool-${toolCallId}`;
}
