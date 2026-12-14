// ── Host side of MCP Apps (`ui://` views) ───────────────────
//
// The view talks JSON-RPC 2.0 over postMessage. This host answers
// `ui/initialize`, then sends the tool input and result once the view says
// it is initialized, and follows its size changes. Three requests act for
// the user, each behind a guard (see docs/src/canvas.md): `tools/call` (same
// server only, approval card), `ui/open-link` (http(s), confirmation) and
// `ui/message` (fills the composer, never sends). Anything else is refused.

export const MCP_APPS_PROTOCOL_VERSION = "2026-01-26";
export const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
/** Server-defined JSON-RPC errors: refused by the user or by a limit. */
export const REQUEST_REFUSED = -32000;
const MIN_HEIGHT = 60;
const MAX_HEIGHT = 2000;
const MAX_TOOL_NAME = 256;
export const MAX_TOOL_ARGUMENTS_BYTES = 64 * 1024;
export const MAX_LINK_LENGTH = 2048;
export const MAX_MESSAGE_LENGTH = 16 * 1024;

export interface JsonRpcMessage {
	jsonrpc: "2.0";
	id?: string | number;
	method?: string;
	params?: Record<string, unknown>;
}

export interface HostContext {
	theme: "light" | "dark";
	locale: string;
	toolName: string;
	arguments: Record<string, unknown>;
	result: unknown;
}

export type RequestId = string | number;

/** Requests that act for the user; each goes through its own guard. */
export type UserActionKind = "call-tool" | "open-link" | "message";

export type HostAction =
	| { kind: "reply"; message: Record<string, unknown> }
	| { kind: "send-tool-data"; messages: Record<string, unknown>[] }
	| { kind: "resize"; height: number }
	| { kind: "call-tool"; id: RequestId; tool: string; arguments: Record<string, unknown> }
	| { kind: "open-link"; id: RequestId; url: string }
	| { kind: "message"; id: RequestId; text: string }
	| { kind: "ignore" };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseJsonRpc(data: unknown): JsonRpcMessage | null {
	if (!isRecord(data) || data.jsonrpc !== "2.0") return null;
	const id = typeof data.id === "string" || typeof data.id === "number" ? data.id : undefined;
	const method = typeof data.method === "string" ? data.method.slice(0, 200) : undefined;
	const params = isRecord(data.params) ? data.params : undefined;
	return { jsonrpc: "2.0", id, method, params };
}

/** The result as the server returned it, without the untrusted-server wrapper. */
export function unwrapToolResult(result: unknown): unknown {
	if (isRecord(result) && typeof result.source === "string" && "result" in result && "note" in result) {
		return result.result;
	}
	return result;
}

/** A `CallToolResult` rebuilt from the flattened result the gateway keeps. */
export function callToolResult(result: unknown): Record<string, unknown> {
	const value = unwrapToolResult(result);
	const text = typeof value === "string" ? value : JSON.stringify(value ?? null);
	return {
		content: [{ type: "text", text }],
		...(isRecord(value) ? { structuredContent: value } : {}),
	};
}

function toolDataMessages(context: HostContext): Record<string, unknown>[] {
	return [
		{ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: context.arguments } },
		{ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: callToolResult(context.result) },
	];
}

export function errorReply(id: RequestId, code: number, message: string): Record<string, unknown> {
	return { jsonrpc: "2.0", id, error: { code, message } };
}

export function resultReply(id: RequestId, result: Record<string, unknown>): Record<string, unknown> {
	return { jsonrpc: "2.0", id, result };
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** `tools/call` params: a tool name and an optional argument object. */
export function parseToolCall(params: Record<string, unknown> | undefined): Parsed<{
	tool: string;
	arguments: Record<string, unknown>;
}> {
	const name = params?.name;
	if (typeof name !== "string" || name.length === 0 || name.length > MAX_TOOL_NAME) {
		return { ok: false, error: "'name' must be a tool name" };
	}
	const args = params?.arguments ?? {};
	if (!isRecord(args)) return { ok: false, error: "'arguments' must be an object" };
	if (JSON.stringify(args).length > MAX_TOOL_ARGUMENTS_BYTES) {
		return { ok: false, error: "'arguments' is too large" };
	}
	return { ok: true, value: { tool: name, arguments: args } };
}

/** `ui/open-link` params: an absolute http(s) URL, returned normalized. */
export function parseOpenLink(params: Record<string, unknown> | undefined): Parsed<string> {
	const raw = params?.url;
	if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_LINK_LENGTH) {
		return { ok: false, error: "'url' must be a URL" };
	}
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return { ok: false, error: "'url' must be an absolute URL" };
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		return { ok: false, error: "only http and https links can be opened" };
	}
	if (url.username || url.password) return { ok: false, error: "links with credentials are refused" };
	return { ok: true, value: url.href };
}

/** `ui/message` params: a user message made of text blocks. */
export function parseMessage(params: Record<string, unknown> | undefined): Parsed<string> {
	if (params?.role !== undefined && params.role !== "user") {
		return { ok: false, error: "'role' must be user" };
	}
	const content = params?.content;
	const blocks = Array.isArray(content) ? content : [content];
	const texts: string[] = [];
	for (const block of blocks) {
		if (!(isRecord(block) && block.type === "text" && typeof block.text === "string")) {
			return { ok: false, error: "only text content is supported" };
		}
		texts.push(block.text);
	}
	const text = texts.join("\n\n").trim();
	if (!text) return { ok: false, error: "the message is empty" };
	if (text.length > MAX_MESSAGE_LENGTH) return { ok: false, error: "the message is too long" };
	return { ok: true, value: text };
}

function initializeResult(context: HostContext): Record<string, unknown> {
	return {
		protocolVersion: MCP_APPS_PROTOCOL_VERSION,
		hostInfo: { name: "antre", version: "1" },
		hostCapabilities: { openLinks: {}, serverTools: {}, message: { text: {} } },
		hostContext: {
			theme: context.theme,
			locale: context.locale,
			displayMode: "inline",
			availableDisplayModes: ["inline"],
			toolInfo: { tool: { name: context.toolName } },
		},
	};
}

function userAction(id: RequestId, method: string, params: Record<string, unknown> | undefined): HostAction | null {
	if (method === "tools/call") {
		const parsed = parseToolCall(params);
		if (!parsed.ok) return { kind: "reply", message: errorReply(id, INVALID_PARAMS, parsed.error) };
		return { kind: "call-tool", id, tool: parsed.value.tool, arguments: parsed.value.arguments };
	}
	if (method === "ui/open-link") {
		const parsed = parseOpenLink(params);
		if (!parsed.ok) return { kind: "reply", message: errorReply(id, INVALID_PARAMS, parsed.error) };
		return { kind: "open-link", id, url: parsed.value };
	}
	if (method === "ui/message") {
		const parsed = parseMessage(params);
		if (!parsed.ok) return { kind: "reply", message: errorReply(id, INVALID_PARAMS, parsed.error) };
		return { kind: "message", id, text: parsed.value };
	}
	return null;
}

/** What to do with one message from the view. */
export function handleViewMessage(message: JsonRpcMessage, context: HostContext): HostAction {
	const { id, method, params } = message;
	if (method === "ui/initialize" && id !== undefined) {
		return { kind: "reply", message: resultReply(id, initializeResult(context)) };
	}
	if (method === "ui/notifications/initialized") {
		return { kind: "send-tool-data", messages: toolDataMessages(context) };
	}
	if (method === "ui/notifications/size-changed") {
		const height = typeof params?.height === "number" && Number.isFinite(params.height) ? params.height : null;
		if (height === null) return { kind: "ignore" };
		return { kind: "resize", height: Math.round(Math.min(Math.max(height, MIN_HEIGHT), MAX_HEIGHT)) };
	}
	if (id !== undefined && method) {
		return (
			userAction(id, method, params) ?? {
				kind: "reply",
				message: errorReply(id, METHOD_NOT_FOUND, `${method} is not supported by this host`),
			}
		);
	}
	return { kind: "ignore" };
}

// ── Per-view flood guard ────────────────────────────────────

export type GateVerdict = "ok" | "busy" | "rate-limited";

/**
 * Limits what one view can ask of the user: one pending request of each
 * kind (a second approval card or dialog is refused while the first is
 * open), and at most `limit` requests in any `windowMs`.
 */
export class ActionGate {
	private readonly stamps: number[] = [];
	private readonly pending = new Set<UserActionKind>();

	constructor(
		private readonly limit = 5,
		private readonly windowMs = 60_000,
		private readonly now: () => number = Date.now,
	) {}

	tryStart(kind: UserActionKind): GateVerdict {
		if (this.pending.has(kind)) return "busy";
		const since = this.now() - this.windowMs;
		while (this.stamps.length > 0 && (this.stamps[0] ?? 0) <= since) this.stamps.shift();
		if (this.stamps.length >= this.limit) return "rate-limited";
		this.stamps.push(this.now());
		this.pending.add(kind);
		return "ok";
	}

	finish(kind: UserActionKind): void {
		this.pending.delete(kind);
	}
}

export function gateRefusal(id: RequestId, verdict: Exclude<GateVerdict, "ok">): Record<string, unknown> {
	const message =
		verdict === "busy"
			? "a request of this kind is already waiting for the user"
			: "too many requests from this view; try again later";
	return errorReply(id, REQUEST_REFUSED, message);
}
