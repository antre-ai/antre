import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";

interface SentRequest {
	id: string;
	method: string;
}

// What `helpers.ts` and `state.ts` touch when they load.
Object.assign(globalThis, {
	window: globalThis,
	document: { addEventListener() {} },
	localStorage: { getItem: () => null, setItem() {} },
});

// A page has only one first connection, so these tests run in order on one page.
describe("sendRpc", () => {
	let sendRpc: typeof import("../src/helpers").sendRpc;
	let state: typeof import("../src/state");
	let sent: SentRequest[] = [];

	before(async () => {
		({ sendRpc } = await import("../src/helpers"));
		state = await import("../src/state");
	});
	beforeEach(() => {
		sent = [];
	});

	function connect(): void {
		const send = (text: string) => sent.push(JSON.parse(text) as SentRequest);
		state.setWs({ readyState: WebSocket.OPEN, send } as unknown as WebSocket);
		state.setConnected(true);
	}
	function loseConnection(): void {
		state.setWs({ readyState: WebSocket.CLOSED } as WebSocket);
		state.setConnected(false);
	}
	function answer(method: string, payload: unknown): void {
		const request = sent.find((other) => other.method === method);
		assert.ok(request, `${method} was not sent`);
		state.pending[request.id]({ ok: true, payload });
		delete state.pending[request.id];
	}
	const nextTask = () => new Promise((resolve) => setTimeout(resolve));

	test("gives up at its own timeout when the page has no connection", async () => {
		const startedAt = performance.now();
		const response = await sendRpc("logs.list", {}, 30);
		assert.equal(response.error?.code, "UNAVAILABLE");
		assert.ok(performance.now() - startedAt >= 25);
	});

	test("waits while the first connection is being made", async () => {
		state.setWs({ readyState: WebSocket.CONNECTING } as WebSocket);
		const logs = sendRpc("logs.list", {});
		const tools = sendRpc("tools.list", {}, { timeoutMs: 60 });
		await nextTask();
		connect();
		assert.deepEqual(sent, [], "what the page does on connection, such as subscribing, goes first");
		await nextTask();
		assert.deepEqual(
			sent.map((request) => request.method),
			["logs.list", "tools.list"],
		);
		answer("logs.list", { entries: [] });
		assert.deepEqual(await logs, { ok: true, payload: { entries: [] } });
		assert.equal((await tools).error?.code, "TIMEOUT");
	});

	test("goes out at once when the socket is open", () => {
		void sendRpc("tools.list", {}, 10);
		assert.equal(sent.length, 1);
	});

	test("fails at once after the connection was lost", async () => {
		loseConnection();
		let failed = "";
		void sendRpc("chat.send", {}).then((response) => {
			failed = response.error?.code ?? "";
		});
		await Promise.resolve();
		await Promise.resolve();
		assert.equal(failed, "UNAVAILABLE");
	});

	test("waits for the next connection when asked to", async () => {
		assert.equal((await sendRpc("agents.list", {}, { timeoutMs: 20, waitForConnection: true })).error?.code, "UNAVAILABLE");
		const agents = sendRpc("agents.list", {}, { waitForConnection: true });
		await nextTask();
		connect();
		await nextTask();
		answer("agents.list", { agents: [] });
		assert.equal((await agents).ok, true);
	});
});
