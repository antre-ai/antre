import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	ActionGate,
	gateRefusal,
	type HostContext,
	handleViewMessage,
	MAX_LINK_LENGTH,
	MAX_MESSAGE_LENGTH,
	MAX_TOOL_ARGUMENTS_BYTES,
	parseJsonRpc,
	parseMessage,
	parseOpenLink,
	parseToolCall,
	REQUEST_REFUSED,
} from "../src/pages/chat/canvas/mcp-app-host";

const context: HostContext = { theme: "light", locale: "en", toolName: "chart", arguments: {}, result: null };

function request(method: string, params?: Record<string, unknown>) {
	const message = parseJsonRpc({ jsonrpc: "2.0", id: 7, method, params });
	assert.ok(message);
	return handleViewMessage(message, context);
}

function errorCode(action: ReturnType<typeof handleViewMessage>): number | undefined {
	if (action.kind !== "reply") return undefined;
	const error = action.message.error as { code?: number } | undefined;
	return error?.code;
}

describe("routing", () => {
	test("initialize advertises the three host actions", () => {
		const action = request("ui/initialize");
		assert.equal(action.kind, "reply");
		const result = (action.kind === "reply" ? action.message.result : null) as Record<string, unknown>;
		assert.deepEqual(Object.keys(result.hostCapabilities as object).sort(), ["message", "openLinks", "serverTools"]);
	});

	test("tools/call, ui/open-link and ui/message become user actions", () => {
		assert.deepEqual(request("tools/call", { name: "refresh", arguments: { n: 1 } }), {
			kind: "call-tool",
			id: 7,
			tool: "refresh",
			arguments: { n: 1 },
		});
		assert.deepEqual(request("ui/open-link", { url: "https://example.com/a b" }), {
			kind: "open-link",
			id: 7,
			url: "https://example.com/a%20b",
		});
		assert.deepEqual(request("ui/message", { role: "user", content: [{ type: "text", text: "hi" }] }), {
			kind: "message",
			id: 7,
			text: "hi",
		});
	});

	test("other methods are refused with method not found", () => {
		for (const method of ["ui/request-display-mode", "resources/read", "tools/list", "ui/update-model-context"]) {
			assert.equal(errorCode(request(method)), -32601, method);
		}
	});

	test("bad params are refused with invalid params", () => {
		assert.equal(errorCode(request("tools/call", {})), -32602);
		assert.equal(errorCode(request("ui/open-link", { url: "javascript:alert(1)" })), -32602);
		assert.equal(errorCode(request("ui/message", { content: [{ type: "image", data: "x" }] })), -32602);
	});

	test("notifications without an id are ignored", () => {
		const message = parseJsonRpc({ jsonrpc: "2.0", method: "tools/call", params: { name: "x" } });
		assert.ok(message);
		assert.equal(handleViewMessage(message, context).kind, "ignore");
	});
});

describe("parseToolCall", () => {
	test("accepts a name with optional arguments", () => {
		assert.deepEqual(parseToolCall({ name: "a" }), { ok: true, value: { tool: "a", arguments: {} } });
	});

	test("rejects bad names, non-object and oversized arguments", () => {
		assert.equal(parseToolCall(undefined).ok, false);
		assert.equal(parseToolCall({ name: "" }).ok, false);
		assert.equal(parseToolCall({ name: 3 }).ok, false);
		assert.equal(parseToolCall({ name: "x".repeat(257) }).ok, false);
		assert.equal(parseToolCall({ name: "a", arguments: [1] }).ok, false);
		assert.equal(parseToolCall({ name: "a", arguments: "x" }).ok, false);
		assert.equal(parseToolCall({ name: "a", arguments: { big: "x".repeat(MAX_TOOL_ARGUMENTS_BYTES) } }).ok, false);
	});
});

describe("parseOpenLink", () => {
	test("accepts http and https only", () => {
		assert.deepEqual(parseOpenLink({ url: "http://example.com" }), { ok: true, value: "http://example.com/" });
		for (const url of [
			"javascript:alert(1)",
			"data:text/html,x",
			"file:///etc/passwd",
			"mailto:a@b.c",
			"/relative",
			"https://user:pass@example.com/",
			`https://example.com/${"a".repeat(MAX_LINK_LENGTH)}`,
		]) {
			assert.equal(parseOpenLink({ url }).ok, false, url);
		}
		assert.equal(parseOpenLink({}).ok, false);
	});
});

describe("parseMessage", () => {
	test("joins text blocks and accepts a single block", () => {
		assert.deepEqual(
			parseMessage({
				role: "user",
				content: [
					{ type: "text", text: "a" },
					{ type: "text", text: "b" },
				],
			}),
			{ ok: true, value: "a\n\nb" },
		);
		assert.deepEqual(parseMessage({ content: { type: "text", text: " c " } }), { ok: true, value: "c" });
	});

	test("rejects other roles, non-text, empty and oversized messages", () => {
		assert.equal(parseMessage({ role: "assistant", content: [{ type: "text", text: "a" }] }).ok, false);
		assert.equal(parseMessage({ content: [{ type: "text", text: "  " }] }).ok, false);
		assert.equal(parseMessage({ content: [] }).ok, false);
		assert.equal(parseMessage({}).ok, false);
		assert.equal(parseMessage({ content: [{ type: "text", text: "x".repeat(MAX_MESSAGE_LENGTH + 1) }] }).ok, false);
	});
});

describe("ActionGate", () => {
	test("allows one pending request per kind", () => {
		const gate = new ActionGate(10, 1000, () => 0);
		assert.equal(gate.tryStart("open-link"), "ok");
		assert.equal(gate.tryStart("open-link"), "busy");
		assert.equal(gate.tryStart("call-tool"), "ok");
		gate.finish("open-link");
		assert.equal(gate.tryStart("open-link"), "ok");
	});

	test("rate-limits within the window and recovers after it", () => {
		let now = 0;
		const gate = new ActionGate(2, 1000, () => now);
		for (const _ of [1, 2]) {
			assert.equal(gate.tryStart("message"), "ok");
			gate.finish("message");
		}
		assert.equal(gate.tryStart("message"), "rate-limited");
		now = 1001;
		assert.equal(gate.tryStart("message"), "ok");
	});

	test("refusals are server-defined errors", () => {
		const reply = gateRefusal(3, "busy");
		assert.equal((reply.error as { code: number }).code, REQUEST_REFUSED);
		assert.equal(reply.id, 3);
	});
});
