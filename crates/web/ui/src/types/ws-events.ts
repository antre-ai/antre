// ── WebSocket event types (discriminated union) ──────────────

import type { SessionGoal } from "../pages/chat/goal";
import type { AccountRef } from "./account";
import type { QuestionResolvedPayload, WebQuestion } from "./questions";
import type { ProviderReason } from "./session";

/** All WebSocket event names emitted by the antre gateway. */
export enum WsEventName {
	Chat = "chat",
	Error = "error",
	AuthCredentialsChanged = "auth.credentials_changed",
	ExecApprovalRequested = "exec.approval.requested",
	LogsEntry = "logs.entry",
	SandboxPrepare = "sandbox.prepare",
	SandboxImageBuild = "sandbox.image.build",
	SandboxImageProvision = "sandbox.image.provision",
	SandboxHostProvision = "sandbox.host.provision",
	BrowserImagePull = "browser.image.pull",
	LocalLlmDownload = "local-llm.download",
	LocalLlmLifecycle = "local-llm.lifecycle",
	ModelsUpdated = "models.updated",
	LocationRequest = "location.request",
	NetworkAuditEntry = "network.audit.entry",
	// Additional onEvent() events
	Tick = "tick",
	Session = "session",
	Channel = "channel",
	Presence = "presence",
	UpdateAvailable = "update.available",
	McpStatus = "mcp.status",
	HooksStatus = "hooks.status",
	MetricsUpdate = "metrics.update",
	SkillsInstallProgress = "skills.install.progress",
	PushSubscriptions = "push.subscriptions",
	NodePairRequested = "node.pair.requested",
	NodePairResolved = "node.pair.resolved",
	DevicePairResolved = "device.pair.resolved",
	NodeTelemetry = "node.telemetry",
	Delivery = "delivery",
	Git = "git",
	ProviderAccountsChanged = "providers.accounts.changed",
	QuestionsRequested = "questions.requested",
	QuestionsResolved = "questions.resolved",
}

// ── Payload interfaces ───────────────────────────────────────

/** A session's repository changed (index, commit, push, rebase, …). */
export interface GitEventPayload {
	sessionKey: string;
	kind: string;
}

export interface ToolResult {
	stdout?: string;
	stderr?: string;
	exit_code?: number;
	screenshot?: string;
	screenshot_scale?: number;
	document_ref?: string;
	filename?: string;
	mime_type?: string;
	size_bytes?: number;
	points?: MapPoint[];
	label?: string;
	map_links?: MapLinks;
}

export interface MapLinks {
	url?: string;
	google_maps?: string;
	apple_maps?: string;
	openstreetmap?: string;
	[key: string]: unknown;
}

export interface MapPoint {
	label?: string;
	latitude?: number;
	longitude?: number;
	map_links?: MapLinks;
}

export interface ChatError {
	title?: string;
	detail?: string;
	message?: string;
	type?: string;
	retryAfterMs?: number;
	canContinue?: boolean;
	/** Epoch milliseconds of the quota reset. */
	resetsAt?: number | null;
	provider?: string;
	account?: AccountRef | null;
}

export interface ChannelInfo {
	audio_filename?: string;
	[key: string]: unknown;
}

export interface PartialMessage {
	content?: string;
	reasoning?: string;
	model?: string;
	provider?: string;
	accountId?: string;
	accountLabel?: string;
	inputTokens?: number;
	outputTokens?: number;
	durationMs?: number;
	requestInputTokens?: number;
	requestOutputTokens?: number;
	requestCacheReadTokens?: number;
	requestCacheWriteTokens?: number;
	audio?: string;
	run_id?: string;
	created_at?: number;
}

export interface ChatPayload {
	state?: string;
	sessionKey?: string;
	runId?: string;
	text?: string;
	model?: string;
	provider?: string;
	/** The account that answered. */
	accountId?: string;
	accountLabel?: string;
	/** `notice`: the chosen account, deleted since. */
	accountRemovedLabel?: string;
	/** `notice`: the sandbox of the session was switched on or off. */
	sandboxEnabled?: boolean;
	/** `notice`: a tool whose calls keep failing, and how far Antre went to get the agent out of it, 1 or 2. */
	stuckTool?: string;
	loopInterventionStage?: number;
	/** `notice`: the model stopped before the end and was asked to go on. */
	autoContinue?: { iteration: number; maxIterations: number | null };
	/** `notice`: the progress of the goal is unknown; `reason` says why. */
	goalCheckFailed?: boolean;
	/** `auto_compact`, phase `paused`: why compaction stopped. */
	pause?: string;
	/** `auto_compact`, phase `refused`: the hook had refused the one before too. */
	repeated?: boolean;
	/** `notice`: the goal that stopped, as it stands. */
	goalEnded?: SessionGoal;
	/** `quota_wait`, `provider_failover`: the account that refused. */
	account?: AccountRef | null;
	inputTokens?: number;
	outputTokens?: number;
	cacheReadTokens?: number;
	cacheWriteTokens?: number;
	durationMs?: number;
	requestInputTokens?: number;
	requestOutputTokens?: number;
	requestCacheReadTokens?: number;
	requestCacheWriteTokens?: number;
	reasoning?: string;
	audio?: string;
	audioWarning?: string | null;
	replyMedium?: string;
	messageIndex?: number;
	toolCallId?: string;
	toolName?: string;
	arguments?: Record<string, unknown>;
	executionMode?: string;
	success?: boolean;
	result?: ToolResult;
	error?: ChatError;
	message?: string;
	channel?: ChannelInfo;
	title?: string;
	phase?: string;
	mode?: string;
	seq?: number;
	/** `user_message`: set when the server sent it in the user's place. */
	origin?: unknown;
	/** `steer_returned`: queued messages handed back to the queue. */
	seqs?: number[];
	/** `steer_applied`: queued messages the running reply read. */
	messages?: { seq: number; text: string }[];
	retryAfterMs?: number;
	/** `queued`: why the message waits; `provider_failover`: why the provider refused; a `notice`: why it failed. */
	reason?: string;
	partialMessage?: PartialMessage;
	canContinue?: boolean;
	/** `quota_wait`, `provider_failover`: epoch milliseconds of the quota reset. */
	resetsAt?: number | null;
	/** `quota_wait`: epoch milliseconds of the next attempt. */
	nextAttemptAt?: number;
	/** `quota_wait`: other providers' problems to fix. */
	reasons?: ProviderReason[];
}

/** The boundary a compaction appended to the transcript. */
export interface CompactionBoundaryPayload {
	historyIndex: number;
	summary: string;
	compactedMessages: number;
}

export interface CompactPayload {
	sessionKey?: string;
	phase?: string;
	error?: string;
	mode?: string;
	boundary?: CompactionBoundaryPayload;
	/** What a `SessionStart` hook told the agent after the boundary. */
	hookContext?: { historyIndex: number; content: string; origin: unknown };
	messageCount?: number;
	totalTokens?: number;
	contextWindow?: number;
	contextWindowKnown?: boolean;
	compactionTotalTokens?: number;
	compactionInputTokens?: number;
	compactionOutputTokens?: number;
	summaryModel?: string;
	fallbackReason?: string;
	settingsHint?: string;
	/** On `auto_compact done`: `inner` when the compaction sent its own `compact done`. */
	compactBroadcastPath?: string;
	[key: string]: unknown;
}

export interface ApprovalPayload {
	requestId: string;
	command: string;
	sessionKey?: string | null;
	expiresAtMs?: number | null;
}

export interface LogEntryPayload {
	level?: string;
	[key: string]: unknown;
}

export interface SandboxPhasePayload {
	phase?: string;
	error?: string;
	tag?: string;
	built?: boolean;
	count?: number;
	installed?: number;
	skipped?: number;
	image?: string;
	package_count?: number;
}

export interface LocalLlmDownloadPayload {
	displayName?: string;
	modelId?: string;
	error?: string;
	complete?: boolean;
	progress?: number;
	downloaded?: number;
	total?: number;
}

export interface LocalLlmLifecyclePayload {
	modelId: string;
	state: "loading" | "loaded" | "unloading" | "unloaded";
	modelSizeBytes?: number;
	totalLoadedBytes?: number;
	reason?: "idle" | "manual";
}

export interface ModelsUpdatedPayload {
	phase?: string;
	[key: string]: unknown;
}

export interface WsErrorPayload {
	message?: string;
}

export interface LocationRequestPayload {
	requestId?: string;
	precision?: string;
}

export interface AuthCredentialsPayload {
	reason?: string;
}

export interface WsFrame {
	type: string;
	event?: string;
	payload?: Record<string, unknown>;
	stream?: unknown;
	done?: unknown;
	channel?: unknown;
}

export interface StreamMeta {
	stream: unknown;
	done: unknown;
	channel: unknown;
}

export interface AbortedPartialState {
	partial: PartialMessage | null;
	partialText: string;
	partialReasoning: string;
	hasVisiblePartial: boolean;
}

/** Maps event names to their payload types. */
export interface WsEventPayloadMap {
	[WsEventName.Chat]: ChatPayload;
	[WsEventName.Error]: WsErrorPayload;
	[WsEventName.AuthCredentialsChanged]: AuthCredentialsPayload;
	[WsEventName.ExecApprovalRequested]: ApprovalPayload;
	[WsEventName.QuestionsRequested]: WebQuestion;
	[WsEventName.QuestionsResolved]: QuestionResolvedPayload;
	[WsEventName.LogsEntry]: LogEntryPayload;
	[WsEventName.SandboxPrepare]: SandboxPhasePayload;
	[WsEventName.SandboxImageBuild]: SandboxPhasePayload;
	[WsEventName.SandboxImageProvision]: SandboxPhasePayload;
	[WsEventName.SandboxHostProvision]: SandboxPhasePayload;
	[WsEventName.BrowserImagePull]: SandboxPhasePayload;
	[WsEventName.LocalLlmDownload]: LocalLlmDownloadPayload;
	[WsEventName.LocalLlmLifecycle]: LocalLlmLifecyclePayload;
	[WsEventName.ModelsUpdated]: ModelsUpdatedPayload;
	[WsEventName.LocationRequest]: LocationRequestPayload;
	[WsEventName.NetworkAuditEntry]: Record<string, unknown>;
	[WsEventName.Tick]: Record<string, unknown>;
	[WsEventName.Session]: Record<string, unknown>;
	[WsEventName.Channel]: Record<string, unknown>;
	[WsEventName.Presence]: Record<string, unknown>;
	[WsEventName.UpdateAvailable]: Record<string, unknown>;
	[WsEventName.McpStatus]: Record<string, unknown>;
	[WsEventName.HooksStatus]: Record<string, unknown>;
	[WsEventName.MetricsUpdate]: Record<string, unknown>;
	[WsEventName.SkillsInstallProgress]: Record<string, unknown>;
	[WsEventName.PushSubscriptions]: Record<string, unknown>;
	[WsEventName.NodePairRequested]: Record<string, unknown>;
	[WsEventName.NodePairResolved]: Record<string, unknown>;
	[WsEventName.DevicePairResolved]: Record<string, unknown>;
	[WsEventName.NodeTelemetry]: Record<string, unknown>;
	[WsEventName.Delivery]: DeliveryPayload;
	[WsEventName.Git]: GitEventPayload;
	[WsEventName.ProviderAccountsChanged]: Record<string, unknown>;
}

/** Outcome of one channel delivery attempt (mirrors `delivery_event` in antre-chat). */
export interface DeliveryPayload {
	id: number;
	sessionKey: string;
	runId?: string | null;
	kind: "reply" | "error" | "logbook" | "notice";
	state: "queued" | "sending" | "delivered" | "failed";
	attempts: number;
	error?: string | null;
	channelType: string;
	preview: string;
	redelivered: boolean;
}
