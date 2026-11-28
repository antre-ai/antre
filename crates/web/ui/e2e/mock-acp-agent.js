#!/usr/bin/env node
// Mock ACP (Agent Client Protocol) agent for E2E tests: newline-delimited
// JSON-RPC 2.0 over stdin/stdout, like real ACP agents.
//
// Every prompt shows a plan, an edit tool call and a reply. A prompt that
// mentions "permission" asks the client before editing and reports the
// answer. One earlier session ("mock-past-1") can be listed and loaded.

const readline = require("node:readline");

const PAST_SESSION = {
	sessionId: "mock-past-1",
	title: "Fix the login bug",
	cwd: process.cwd(),
	updatedAt: "2026-11-20T10:00:00Z",
};
const PAST_TURNS = [
	["user_message_chunk", "Why does the login fail?"],
	["agent_message_chunk", "The session cookie expired too early."],
];

let nextRequestId = 1;
let sessionCounter = 0;
const pendingRequests = new Map();

function send(message) {
	process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

function notify(sessionId, update) {
	send({ method: "session/update", params: { sessionId, update } });
}

function request(method, params) {
	const id = nextRequestId++;
	send({ id, method, params });
	return new Promise((resolve) => pendingRequests.set(id, resolve));
}

function text(content) {
	return { type: "text", text: content };
}

async function runPrompt(sessionId, prompt) {
	const promptText = (prompt || []).map((block) => block.text || "").join(" ");
	const path = `${process.cwd()}/notes.md`;
	notify(sessionId, {
		sessionUpdate: "plan",
		entries: [
			{ content: "Read the notes", priority: "medium", status: "completed" },
			{ content: "Update the notes", priority: "medium", status: "in_progress" },
		],
	});
	notify(sessionId, {
		sessionUpdate: "tool_call",
		toolCallId: "call-1",
		title: "Edit notes.md",
		kind: "edit",
		status: "pending",
		locations: [{ path }],
	});
	let approved = true;
	if (promptText.includes("permission")) {
		const response = await request("session/request_permission", {
			sessionId,
			toolCall: { toolCallId: "call-1", title: "Edit notes.md" },
			options: [
				{ optionId: "allow", name: "Allow once", kind: "allow_once" },
				{ optionId: "reject", name: "Reject", kind: "reject_once" },
			],
		});
		const outcome = response?.result?.outcome;
		approved = outcome?.outcome === "selected" && outcome.optionId === "allow";
	}
	notify(sessionId, {
		sessionUpdate: "tool_call_update",
		toolCallId: "call-1",
		status: approved ? "completed" : "failed",
		content: approved
			? [{ type: "diff", path, oldText: "old line\n", newText: "new line\n" }]
			: [{ type: "content", content: text("The user rejected the edit.") }],
	});
	notify(sessionId, {
		sessionUpdate: "agent_message_chunk",
		content: text(approved ? "Mock agent updated the notes." : "Mock agent left the notes alone."),
	});
	return { stopReason: "end_turn" };
}

async function handle(message) {
	if (message.id !== undefined && !message.method) {
		const resolve = pendingRequests.get(message.id);
		pendingRequests.delete(message.id);
		if (resolve) resolve(message);
		return;
	}
	const { id, method, params } = message;
	switch (method) {
		case "initialize":
			return send({
				id,
				result: {
					protocolVersion: 1,
					agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } },
					authMethods: [],
					agentInfo: { name: "mock-acp-agent", version: "1.0.0" },
				},
			});
		case "session/new":
			sessionCounter += 1;
			return send({ id, result: { sessionId: `mock-session-${sessionCounter}` } });
		case "session/list":
			return send({ id, result: { sessions: [PAST_SESSION] } });
		case "session/load":
			if (params.sessionId !== PAST_SESSION.sessionId) {
				return send({ id, error: { code: -32602, message: "unknown session" } });
			}
			for (const [kind, content] of PAST_TURNS) {
				notify(params.sessionId, { sessionUpdate: kind, content: text(content) });
			}
			return send({ id, result: {} });
		case "session/prompt":
			return send({ id, result: await runPrompt(params.sessionId, params.prompt) });
		case "session/cancel":
			return;
		default:
			if (id !== undefined) send({ id, error: { code: -32601, message: `unknown method ${method}` } });
	}
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
	if (!line.trim()) return;
	let message;
	try {
		message = JSON.parse(line);
	} catch {
		return;
	}
	handle(message).catch((error) => process.stderr.write(`${error}\n`));
});
