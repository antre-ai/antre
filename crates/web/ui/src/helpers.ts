// ── Helpers ──────────────────────────────────────────────────

import { renderAudioPlayer as renderPlayer } from "./audio-player";
import { formatCompact, formatNumber } from "./format";
import * as gon from "./gon";
import { hasTranslation, t } from "./i18n";
import { type HtmlOptions, markdownHtml } from "./markdown/html";
import { parseMarkdown } from "./markdown/streaming";
import { type ReasonsKind, reasonsText } from "./pages/chat/provider-status";
import { connected } from "./signals";
import * as S from "./state";
import type { RpcResponse } from "./types";
import type { AccountRef } from "./types/account";
import type { ProviderReason } from "./types/session";

declare global {
	interface Window {
		__antreTestRpcTimeoutMs?: number;
	}
}

interface ParsedError {
	title: string;
	detail: string;
	resetsAt: number | null;
	provider?: string;
	account?: AccountRef | null;
}

interface StructuredError {
	type?: string;
	reasons?: ProviderReason[];
	title?: string;
	detail?: string;
	message?: string;
	provider?: string;
	account?: AccountRef | null;
	resetsAt?: number | null;
	title_key?: string;
	detail_key?: string;
	title_params?: Record<string, unknown>;
	detail_params?: Record<string, unknown>;
}

interface RpcErrorObj {
	code?: string;
	message?: string;
	serverMessage?: string;
}

interface LocalizedRpcError extends RpcErrorObj {
	serverMessage?: string;
}

interface ApiPayload {
	error?: string | RpcErrorObj;
	code?: string;
	message?: string;
}

interface ToolCallArgs {
	command?: string;
	node?: string;
	url?: string;
	query?: string;
	action?: string;
	[key: string]: unknown;
}

interface AgentEntry {
	id?: string;
	name?: string;
	emoji?: string;
	is_default?: boolean;
	[key: string]: unknown;
}

interface AgentsListPayload {
	default_id?: string;
	agents?: AgentEntry[];
}

interface ParsedAgentsList {
	defaultId: string;
	agents: AgentEntry[];
}

/**
 * Extract the highest version number from a model ID for sorting.
 * e.g. "gpt-5.4-mini" -> 5.4, "claude-opus-4-6-20260301" -> 20260301, "o4-mini" -> 4
 * For models with a date suffix the date itself becomes the sort key, which is
 * intentional -- newer dates rank higher.  Returns 0 when no number is found.
 */
export function modelVersionScore(id: string): number {
	const matches = (id || "").match(/\d+(?:\.\d+)?/g);
	if (!matches) return 0;
	let max = 0;
	for (const m of matches) {
		const v = Number.parseFloat(m);
		if (v > max) max = v;
	}
	return max;
}

function translatedOrFallback(
	key: string | undefined,
	opts: Record<string, unknown> | undefined,
	fallback: string,
): string {
	if (!key) return fallback;
	if (!hasTranslation(key, opts)) return fallback;
	const translated = t(key, opts);
	if (translated) return translated;
	return fallback;
}

export function nextId(): string {
	S.setReqId(S.reqId + 1);
	return `ui-${S.reqId}`;
}

export function esc(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const markdownHtmlOptions: HtmlOptions = {
	codeTools(lang) {
		const badge = lang ? `<span class="code-lang-badge">${esc(lang)}</span>` : "";
		const copyLabel = t("chat:media.copyCode");
		const copy = `<button type="button" class="code-copy-btn" aria-label="${copyLabel}" title="${copyLabel}">${t("common:actions.copy")}</button>`;
		return `<div class="code-block-tools">${badge}${copy}</div>`;
	},
};
const RPC_TIMEOUT_MS = 5_000;
/** chat.send prepares the whole turn (hooks, attachments, prompt) before it answers. */
export const CHAT_SEND_TIMEOUT_MS = 5 * 60_000;
/** `/compact` answers once the summary is written; the server gives a model 10 minutes. */
export const COMPACT_TIMEOUT_MS = 15 * 60_000;

function rpcTimeoutMs(requested?: number): number {
	if (typeof window.__antreTestRpcTimeoutMs === "number") return window.__antreTestRpcTimeoutMs;
	if (typeof requested === "number") return requested;
	// server.rpc_timeout_ms via gon; ignore a misconfigured 0/negative.
	const configured = gon.get("rpc_timeout_ms");
	return typeof configured === "number" && configured > 0 ? configured : RPC_TIMEOUT_MS;
}

/** Markdown as an escaped HTML string, for the pages that take one. The chat renders `<Markdown>`. */
export function renderMarkdown(raw: string): string {
	return markdownHtml(parseMarkdown(raw), markdownHtmlOptions);
}

export interface RpcOptions {
	/** The time the server has to answer. The wait for the connection does not count. */
	timeoutMs?: number;
	/** Waits for the connection even after it was lost: for a page that has nothing to show without the answer. */
	waitForConnection?: boolean;
}

function isSocketOpen(): boolean {
	return S.ws?.readyState === WebSocket.OPEN;
}

/** Resolves after what the page does itself on connection, such as subscribing to the events. */
function nextConnection(): Promise<void> {
	return new Promise((resolve) => {
		const stop = connected.subscribe((isConnected) => {
			// A socket that is closing still counts as connected.
			if (!(isConnected && isSocketOpen())) return;
			queueMicrotask(() => {
				stop();
				resolve();
			});
		});
	});
}

function unavailable<T>(): RpcResponse<T> {
	const message = localizedRpcErrorMessage({ code: "UNAVAILABLE", message: "WebSocket not connected" });
	return { ok: false, error: { code: "UNAVAILABLE", message } };
}

function request<T>(method: string, params: unknown, timeoutMs: number): Promise<RpcResponse<T>> {
	const socket = S.ws;
	if (!(socket && isSocketOpen())) return Promise.resolve(unavailable());
	return new Promise((resolve) => {
		const id = nextId();
		const timer = setTimeout(() => {
			if (S.pending[id]) {
				delete S.pending[id];
				const message = `${localizedRpcErrorMessage({ code: "TIMEOUT", message: "RPC request timed out" })} (${method})`;
				console.warn("RPC request timed out", { method, timeoutMs });
				resolve({ ok: false, error: { code: "TIMEOUT", message } });
			}
		}, timeoutMs);
		S.pending[id] = (res: RpcResponse) => {
			clearTimeout(timer);
			resolve(res as RpcResponse<T>);
		};
		socket.send(JSON.stringify({ type: "req", id: id, method: method, params: params }));
	});
}

/**
 * Calls the server. A page is drawn before its socket opens, so its calls wait for
 * the first connection, however long it takes: nothing asks again once it is there.
 * After a connection was lost, a call fails at once.
 */
export function sendRpc<T = unknown>(
	method: string,
	params: unknown,
	options: number | RpcOptions = {},
): Promise<RpcResponse<T>> {
	const { timeoutMs: requestedMs, waitForConnection } = typeof options === "number" ? { timeoutMs: options } : options;
	const timeoutMs = rpcTimeoutMs(requestedMs);
	const waits = waitForConnection || !S.hasConnected;
	if (isSocketOpen() || !waits) return request(method, params, timeoutMs);
	return nextConnection().then(() => request<T>(method, params, timeoutMs));
}

/** What every route that needs the vault answers while it is locked: the one refusal without a code. */
export const VAULT_SEALED = "vault is sealed";

/** The text of an error code, or "" when no locale has it: the sentence of the server is then the one to show. */
function translatedCode(code: string | null | undefined): string {
	const key = `errors:codes.${code}`;
	return code && hasTranslation(key) ? t(key) : "";
}

export function localizedRpcErrorMessage(error: RpcErrorObj | null | undefined): string {
	if (!error) return t("errors:generic.title");
	return translatedCode(error.code) || error.message || t("errors:generic.title");
}

export function localizedApiErrorMessage(payload: ApiPayload | null | undefined, fallbackMessage?: string): string {
	if (payload && typeof payload.error === "object") {
		return localizedRpcErrorMessage(payload.error);
	}
	const translated = translatedCode(payload?.error === VAULT_SEALED ? "VAULT_SEALED" : payload?.code);
	if (translated) return translated;
	if (payload && typeof payload.error === "string" && payload.error.trim()) {
		return payload.error;
	}
	if (payload && typeof payload.message === "string" && payload.message.trim()) {
		return payload.message;
	}
	return fallbackMessage || t("errors:generic.title");
}

export function localizeRpcError(error: RpcErrorObj | null | undefined): LocalizedRpcError | null | undefined {
	if (!error) return error;
	// When the server provides a specific message (not just an error code),
	// preserve it as `serverMessage` so callers like model probes can show
	// the precise backend reason instead of a generic locale string.
	const message = localizedRpcErrorMessage(error);
	if (error.message === message) return error;
	return Object.assign({}, error, { message: message, serverMessage: error.message });
}

const REASONS_KINDS: Record<string, ReasonsKind> = {
	quota_wait: "toFix",
	quota_exhausted: "others",
	providers_failed: "all",
};

export function localizeStructuredError(error: StructuredError | null | undefined): StructuredError | null | undefined {
	if (!error) return error;
	const title = translatedOrFallback(error.title_key, error.title_params, error.title || t("errors:generic.title"));
	let detail = translatedOrFallback(error.detail_key, error.detail_params, error.detail || "");
	// The server's own text, used when there is no translation, has them already.
	const kind = REASONS_KINDS[error.type || ""];
	if (kind && detail !== error.detail) detail += reasonsText(kind, error.reasons);
	if (title === error.title && detail === (error.detail || "")) return error;
	return Object.assign({}, error, { title: title, detail: detail });
}

export function formatAssistantTokenUsage(
	inputTokens: number | undefined,
	outputTokens: number | undefined,
	cacheReadTokens?: number | undefined,
): string {
	const input = Number(inputTokens || 0);
	const output = Number(outputTokens || 0);
	const cached = Number(cacheReadTokens || 0);
	let inputText = `${formatCompact(input)} in`;
	if (cached > 0) {
		inputText += ` (${formatCompact(cached)} cached)`;
	}
	return `${inputText} / ${formatCompact(output)} out`;
}

const TOKEN_SPEED_SLOW_TPS = 10;
const TOKEN_SPEED_FAST_TPS = 25;

export function tokenSpeedPerSecond(outputTokens: number | undefined, durationMs: number | undefined): number | null {
	const out = Number(outputTokens || 0);
	const ms = Number(durationMs || 0);
	if (!(out > 0 && ms > 0)) return null;
	const speed = (out * 1000) / ms;
	return Number.isFinite(speed) && speed > 0 ? speed : null;
}

export function formatTokenSpeed(outputTokens: number | undefined, durationMs: number | undefined): string | null {
	const speed = tokenSpeedPerSecond(outputTokens, durationMs);
	if (speed == null) return null;
	return `${formatNumber(speed, speed >= 100 ? 0 : speed >= 10 ? 1 : 2)} tok/s`;
}

export function tokenSpeedTone(outputTokens: number | undefined, durationMs: number | undefined): string | null {
	const speed = tokenSpeedPerSecond(outputTokens, durationMs);
	if (speed == null) return null;
	if (speed < TOKEN_SPEED_SLOW_TPS) return "slow";
	if (speed >= TOKEN_SPEED_FAST_TPS) return "fast";
	return "normal";
}

function getResetsAtMs(errObj: Record<string, unknown>): number | null {
	return (errObj.resetsAt as number | null) || (errObj.resets_at ? (errObj.resets_at as number) * 1000 : null);
}

function classifyStructuredError(errObj: Record<string, unknown>, resetsAt: number | null): ParsedError | null {
	if (!(errObj.title_key || errObj.detail_key)) return null;
	const result = localizeStructuredError({
		type: errObj.type as string | undefined,
		reasons: errObj.reasons as ProviderReason[] | undefined,
		title: (errObj.title as string) || t("errors:generic.title"),
		detail: (errObj.detail as string) || (errObj.message as string) || "",
		provider: errObj.provider as string | undefined,
		account: errObj.account as AccountRef | null | undefined,
		resetsAt: resetsAt,
		title_key: errObj.title_key as string | undefined,
		detail_key: errObj.detail_key as string | undefined,
		title_params: errObj.title_params as Record<string, unknown> | undefined,
		detail_params: errObj.detail_params as Record<string, unknown> | undefined,
	});
	if (!result) return null;
	return {
		title: result.title || t("errors:generic.title"),
		detail: result.detail || "",
		provider: result.provider,
		account: result.account,
		resetsAt: result.resetsAt ?? null,
	};
}

function classifyUsageLimitError(errObj: Record<string, unknown>, resetsAt: number | null): ParsedError | null {
	if (
		!(errObj.type === "usage_limit_reached" || (errObj.message && String(errObj.message).indexOf("usage limit") !== -1))
	) {
		return null;
	}
	return {
		title: t("errors:usageLimitReached.title"),
		detail: t("errors:usageLimitReached.detail", { planType: (errObj.plan_type as string) || "current" }),
		resetsAt: resetsAt,
	};
}

function classifyRateLimitError(errObj: Record<string, unknown>, resetsAt: number | null): ParsedError | null {
	if (
		!(errObj.type === "rate_limit_exceeded" || (errObj.message && String(errObj.message).indexOf("rate limit") !== -1))
	) {
		return null;
	}
	return {
		title: t("errors:rateLimited.title"),
		detail: (errObj.message as string) || t("errors:rateLimited.detail"),
		resetsAt: resetsAt,
	};
}

function classifyJsonErrorObj(errObj: Record<string, unknown>): ParsedError | null {
	const resetsAt = getResetsAtMs(errObj);
	return (
		classifyStructuredError(errObj, resetsAt) ||
		classifyUsageLimitError(errObj, resetsAt) ||
		classifyRateLimitError(errObj, resetsAt) ||
		(errObj.message ? { title: t("errors:generic.title"), detail: errObj.message as string, resetsAt: null } : null)
	);
}

function parseJsonError(message: string): ParsedError | null {
	const jsonMatch = message.match(/\{[\s\S]*\}$/);
	if (!jsonMatch) return null;
	try {
		const err = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
		return classifyJsonErrorObj((err.error as Record<string, unknown>) || err);
	} catch (_e) {
		/* fall through */
	}
	return null;
}

function parseHttpStatusError(message: string): ParsedError | null {
	const statusMatch = message.match(/HTTP (\d{3})/);
	const code = statusMatch ? parseInt(statusMatch[1], 10) : 0;
	if (code === 401 || code === 403)
		return {
			title: t("errors:authError.title"),
			detail: t("errors:authError.detail"),
			resetsAt: null,
		};
	if (code === 429)
		return {
			title: t("errors:rateLimited.title"),
			detail: t("errors:rateLimited.detailShort"),
			resetsAt: null,
		};
	if (code >= 500)
		return {
			title: t("errors:serverError.title"),
			detail: t("errors:serverError.detail"),
			resetsAt: null,
		};
	return null;
}

export function parseErrorMessage(message: string): ParsedError {
	return (
		parseJsonError(message) ||
		parseHttpStatusError(message) || {
			title: t("errors:generic.title"),
			detail: message,
			resetsAt: null,
		}
	);
}

function summarizeExecTool(args: ToolCallArgs): string {
	const command = args.command || "exec";
	const nodeRef = typeof args.node === "string" ? args.node.trim() : "";
	if (!nodeRef) return command;
	if (nodeRef.startsWith("ssh:target:")) {
		return `${command} [SSH target]`;
	}
	if (nodeRef.startsWith("ssh:")) {
		return `${command} [SSH: ${nodeRef.slice(4)}]`;
	}
	if (nodeRef.includes("@")) {
		return `${command} [SSH: ${nodeRef}]`;
	}
	return `${command} [node: ${nodeRef}]`;
}

function summarizeBrowserTool(args: ToolCallArgs, executionMode?: string): string {
	const action = args.action || "browser";
	const mode = executionMode ? ` (${executionMode})` : "";
	const url = args.url ? ` ${args.url}` : "";
	return `browser ${action}${mode}${url}`.trim();
}

/** Build a short summary string for a tool call card. */
export function toolCallSummary(
	name: string | undefined,
	args: ToolCallArgs | undefined,
	executionMode?: string,
): string {
	if (!args) return name || "tool";
	switch (name) {
		case "exec":
			return summarizeExecTool(args);
		case "web_fetch":
			return `web_fetch ${args.url || ""}`.trim();
		case "web_search":
			return `web_search "${args.query || ""}"`;
		case "browser":
			return summarizeBrowserTool(args, executionMode);
		default:
			return summarizeGenericTool(name || "tool", args);
	}
}

function stringArg(args: ToolCallArgs, ...keys: string[]): string {
	for (const key of keys) {
		const value = args[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return "";
}

/** Name plus the argument that identifies the call: path, pattern, task. */
function summarizeGenericTool(name: string, args: ToolCallArgs): string {
	const path = stringArg(args, "file_path", "path");
	switch (name) {
		case "Read":
		case "Write":
		case "Edit":
		case "MultiEdit":
			return path ? `${name} ${path}` : name;
		case "Glob":
		case "Grep": {
			const pattern = stringArg(args, "pattern");
			const where = path ? ` in ${path}` : "";
			return pattern ? `${name} ${pattern}${where}` : name;
		}
		case "spawn_agent": {
			const task = stringArg(args, "task", "prompt", "description");
			return task ? `spawn_agent ${task.length > 80 ? `${task.slice(0, 80)}\u2026` : task}` : name;
		}
		case "task_list":
			return [name, stringArg(args, "action"), stringArg(args, "subject")].filter(Boolean).join(" ");
		default: {
			const hint = path || stringArg(args, "url", "query", "pattern", "action", "name");
			return hint ? `${name} ${hint}` : name;
		}
	}
}

/**
 * Return an icon string for a given MIME type / filename extension.
 */
export function documentIcon(mimeType?: string, filename?: string): string {
	const ext = (filename || "").split(".").pop()?.toLowerCase() || "";
	if (mimeType === "application/pdf" || ext === "pdf") return "\uD83D\uDCC4"; // 📄
	if ((mimeType || "").startsWith("text/") || /^(txt|md|ics|json|xml|log)$/.test(ext)) return "\uD83D\uDCDD"; // 📝
	if ((mimeType || "").startsWith("image/")) return "\uD83D\uDDBC\uFE0F"; // 🖼️
	if ((mimeType || "").startsWith("audio/")) return "\uD83C\uDFB5"; // 🎵
	if ((mimeType || "").startsWith("video/")) return "\uD83C\uDFA5"; // 🎥
	if (mimeType === "application/zip" || mimeType === "application/gzip" || ext === "zip" || ext === "gz")
		return "\uD83D\uDCE6"; // 📦
	if (/spreadsheet|csv|xls/.test(mimeType || "") || /^(csv|xls|xlsx)$/.test(ext)) return "\uD83D\uDCCA"; // 📊
	if (/wordprocessing|msword|rtf/.test(mimeType || "") || /^(doc|docx|rtf)$/.test(ext)) return "\uD83D\uDCC3"; // 📃
	if (/presentation|ppt/.test(mimeType || "") || /^(ppt|pptx)$/.test(ext)) return "\uD83D\uDCCA"; // 📊
	return "\uD83D\uDCC1"; // 📁
}

export { formatAudioDuration, warmAudioPlayback } from "./audio-player";

/** The waveform player of the chat. `autoplay` starts it at once. */
export function renderAudioPlayer(container: HTMLElement, audioSrc: string, autoplay = false): void {
	renderPlayer(container, audioSrc, {
		autoplay,
		labels: { play: t("chat:media.play"), pause: t("chat:media.pause") },
	});
}

/**
 * Parse the payload from `agents.list` into `{ defaultId, agents }`.
 * Handles both array (legacy) and object shapes.
 */
export function parseAgentsListPayload(payload: AgentEntry[] | AgentsListPayload): ParsedAgentsList {
	if (Array.isArray(payload)) {
		const legacyDefault = payload.find((agent) => agent?.is_default === true && typeof agent?.id === "string")?.id;
		return { defaultId: legacyDefault || "main", agents: payload };
	}
	const agents = Array.isArray(payload?.agents) ? payload.agents : [];
	const inferredDefault = agents.find((agent) => agent?.is_default === true && typeof agent?.id === "string")?.id;
	return {
		defaultId: typeof payload?.default_id === "string" ? payload.default_id : inferredDefault || "main",
		agents: agents,
	};
}

/** An agent's display name from the page's agent list, or its id when it is not listed. */
export function agentDisplayName(id: string): string {
	const { agents } = parseAgentsListPayload(gon.get("agents") as never);
	const name = agents.find((agent) => agent?.id === id)?.name;
	if (typeof name === "string" && name) return name;
	return (id === "main" && gon.get("identity")?.name) || id;
}
