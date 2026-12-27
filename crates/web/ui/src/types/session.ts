// ── Session types ──────────────────────────────────────────────
//
// Mirrors the JSON shape produced by `build_recent_sessions_snapshot()`
// in `crates/web/src/templates.rs` and `sessions.list` in
// `crates/gateway/src/session/service.rs`.

import type { AccountRef } from "./account";
import type { ChannelBinding } from "./channel";

/**
 * Session metadata as returned by the server.
 *
 * Field casing is mixed: some fields are camelCase (from the JSON builder
 * in templates.rs) while others are snake_case (from the session metadata
 * store). Both forms are represented here to match what the JS side reads.
 */
export interface SessionMeta {
	id: number;
	key: string;
	label?: string;
	model?: string;
	provider?: string;
	/** Account of the model's provider; absent is Automatic. */
	accountId?: string | null;
	/** Name of the chosen account once it was deleted: the session runs on Automatic. */
	accountRemovedLabel?: string | null;
	createdAt?: number;
	updatedAt?: number;
	messageCount?: number;
	lastSeenMessageCount?: number;
	projectId?: string;
	sandbox_enabled?: boolean;
	sandbox_image?: string | null;
	sandbox_backend?: string | null;
	worktree_branch?: string;
	channelBinding?: ChannelBinding | null;
	activeChannel?: string;
	parentSessionKey?: string | null;
	forkPoint?: number | null;
	mcpDisabled?: boolean;
	/** Auto permission mode: a fast model reviews calls, risky ones ask. */
	autoApprove?: boolean;
	permissionMode?: PermissionMode | null;
	/** The network of the session's sandbox, `null` for the server's. */
	sandboxNetwork?: SandboxNetwork | null;
	preview?: string | null;
	archived?: boolean;
	/** Snake_case form emitted by the server. */
	agent_id?: string;
	/** CamelCase alias emitted alongside agent_id. */
	agentId?: string;
	/** Snake_case form emitted by the server. */
	mode_id?: string | null;
	/** CamelCase alias emitted alongside mode_id. */
	modeId?: string | null;
	node_id?: string | null;
	external_agent_kind?: string | null;
	externalAgentKind?: string | null;
	/** User-added ACP agent behind the generic `acp` kind. */
	externalAgentId?: string | null;
	externalSessionId?: string | null;
	/** OpenAI-compatible API key that created the session (`/v1`). */
	apiKeyId?: number | null;
	/** That key's name; null once the key is gone. */
	apiKeyName?: string | null;
	version?: number;
	/** A run parked until a provider quota resets; `null` when none. */
	quotaWait?: QuotaWaitInfo | null;
	/** Client-side flag: set transiently during setAll merges. */
	_localUnread?: boolean;
	/** Client-side flag: set transiently during setAll merges. */
	_replying?: boolean;
	/** Legacy client-side flag. */
	replying?: boolean;
}

/** A session's run parked because `provider`'s quota is used up. */
export interface QuotaWaitInfo {
	provider: string;
	account?: AccountRef | null;
	/** Epoch milliseconds of the reset; `null` when the provider did not say. */
	resetsAt: number | null;
	/** Epoch milliseconds of the next attempt; before `resetsAt` when another provider may answer sooner. */
	nextAttemptAt: number;
	/** Other providers' problems that only the user can fix. */
	reasons?: ProviderReason[];
}

/** Why a provider did not answer. */
export interface ProviderReason {
	provider: string;
	account?: AccountRef | null;
	reason: "quota_exhausted" | "rate_limited" | "billing" | "auth" | "unavailable" | "error";
}

/** Per-session permission mode; see docs/src/permission-modes.md. */
export type PermissionMode = "default" | "plan" | "auto" | "bypass";

/** `[tools.exec.sandbox] network`, or a session's own. */
export type SandboxNetwork = "blocked" | "trusted" | "bypass";
