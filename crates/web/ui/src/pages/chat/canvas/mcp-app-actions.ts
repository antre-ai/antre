// ── MCP App requests that act for the user ──────────────────
//
// Runs the guarded actions `handleViewMessage` returns and builds the reply
// for the view. Every outcome is reported to the server log.

import { sendRpc } from "../../../helpers";
import { insertIntoComposer } from "../panes/composer";
import {
	type ActionGate,
	errorReply,
	gateRefusal,
	type HostAction,
	type HostContext,
	handleViewMessage,
	METHOD_NOT_FOUND,
	parseJsonRpc,
	REQUEST_REFUSED,
	resultReply,
	type UserActionKind,
} from "./mcp-app-host";

/** Long enough for the user to answer the approval card, then the tool to run. */
const TOOL_CALL_TIMEOUT_MS = 10 * 60_000;

export interface AppViewSource {
	/** The server that served the view: the only one its calls may reach. */
	server: string;
	sessionKey: string | null;
	/** Show the full URL and ask the user; resolves true to open it. */
	confirmLink: (url: string) => Promise<boolean>;
}

type Outcome = "done" | "cancelled" | "invalid" | "busy" | "rate-limited" | "unsupported";
type LoggedAction = UserActionKind | "other";

export function reportViewEvent(server: string, action: LoggedAction, outcome: Outcome, detail?: string): void {
	void sendRpc("mcp.apps.event", { server, action, outcome, detail });
}

export type UserAction = Extract<HostAction, { kind: UserActionKind }>;

async function callTool(
	action: Extract<UserAction, { kind: "call-tool" }>,
	source: AppViewSource,
): Promise<Record<string, unknown>> {
	const res = await sendRpc<Record<string, unknown>>(
		"mcp.apps.call",
		{ server: source.server, tool: action.tool, arguments: action.arguments, sessionKey: source.sessionKey },
		TOOL_CALL_TIMEOUT_MS,
	);
	if (res.ok && res.payload) return resultReply(action.id, res.payload);
	// The server's own message, not the user-facing translation of its code.
	const message = res.error?.serverMessage || res.error?.message || "the tool call failed";
	return errorReply(action.id, REQUEST_REFUSED, message);
}

async function openLink(
	action: Extract<UserAction, { kind: "open-link" }>,
	source: AppViewSource,
): Promise<{ reply: Record<string, unknown>; outcome: Outcome }> {
	if (!(await source.confirmLink(action.url))) {
		return { reply: errorReply(action.id, REQUEST_REFUSED, "the user cancelled"), outcome: "cancelled" };
	}
	window.open(action.url, "_blank", "noopener,noreferrer");
	return { reply: resultReply(action.id, {}), outcome: "done" };
}

function linkHost(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return "";
	}
}

/**
 * Run one guarded request and return the reply for the view. The gate keeps
 * one pending request of each kind and a rate limit per view.
 */
export async function runUserAction(
	action: UserAction,
	source: AppViewSource,
	gate: ActionGate,
): Promise<Record<string, unknown>> {
	const verdict = gate.tryStart(action.kind);
	if (verdict !== "ok") {
		reportViewEvent(source.server, action.kind, verdict);
		return gateRefusal(action.id, verdict);
	}
	try {
		if (action.kind === "call-tool") {
			// The server logs the approval and the call itself.
			return await callTool(action, source);
		}
		if (action.kind === "open-link") {
			const { reply, outcome } = await openLink(action, source);
			reportViewEvent(source.server, "open-link", outcome, linkHost(action.url));
			return reply;
		}
		insertIntoComposer(action.text);
		reportViewEvent(source.server, "message", "done");
		return resultReply(action.id, {});
	} finally {
		gate.finish(action.kind);
	}
}

/** Log a reply the host sent without asking the user (bad params, unknown method). */
export function reportRefusal(server: string, method: string, reply: Record<string, unknown>): void {
	const error = reply.error;
	if (typeof error !== "object" || error === null) return;
	const code = (error as { code?: unknown }).code;
	const kind: LoggedAction =
		method === "tools/call"
			? "call-tool"
			: method === "ui/open-link"
				? "open-link"
				: method === "ui/message"
					? "message"
					: "other";
	reportViewEvent(server, kind, code === METHOD_NOT_FOUND ? "unsupported" : "invalid", method);
}

export interface ViewChannel {
	context: HostContext;
	source: AppViewSource;
	gate: ActionGate;
	/** Send to the view's frame. */
	post: (message: Record<string, unknown>) => void;
	resize: (height: number) => void;
}

/** Handle one message from a view whose frame identity was already checked. */
export function routeViewMessage(data: unknown, channel: ViewChannel): void {
	const message = parseJsonRpc(data);
	if (!message) return;
	const action = handleViewMessage(message, channel.context);
	switch (action.kind) {
		case "reply":
			if (message.method && "error" in action.message) {
				reportRefusal(channel.source.server, message.method, action.message);
			}
			channel.post(action.message);
			return;
		case "send-tool-data":
			for (const out of action.messages) channel.post(out);
			return;
		case "resize":
			channel.resize(action.height);
			return;
		case "call-tool":
		case "open-link":
		case "message":
			void runUserAction(action, channel.source, channel.gate).then(channel.post);
			return;
		case "ignore":
			return;
	}
}
