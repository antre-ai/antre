// ── Shared type definitions for the antre web UI ────────────

export type { ChannelBinding } from "./channel";
// ChannelType is both a type and a runtime const object, so use plain re-export.
export { ChannelType } from "./channel";
export type { ExternalAgentInfo, ExternalSessionSummary } from "./external-agent";
export type { ModelInfo, ReasoningSuffix } from "./model";
export type { RpcError, RpcResponse } from "./rpc";
export type { SessionMeta } from "./session";

// ── Additional UI types not backed by a specific Rust struct ──

/** Session token usage counters. */
export interface SessionTokens {
	input: number;
	output: number;
}

/** Project as returned by the projects.list RPC. */
export interface ProjectInfo {
	id: string;
	name?: string;
	description?: string;
	[key: string]: unknown;
}

/** Remote node info as returned by node.list RPC. */
export interface NodeInfo {
	nodeId: string;
	displayName?: string;
	platform?: string;
	[key: string]: unknown;
}

/** A history message stored in the session history cache. */
export interface HistoryMessage {
	role?: string;
	content?: string | unknown[];
	historyIndex?: number;
	messageIndex?: number;
	tool_call_id?: string;
	run_id?: string;
	[key: string]: unknown;
}
