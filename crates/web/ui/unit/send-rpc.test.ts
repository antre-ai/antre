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

	test("waits for the first connection, longer than the server has to answer", async () => {
		state.setWs({ readyState: WebSocket.CONNECTING } as WebSocket);
		const logs = sendRpc("logs.list", {});
		const tools = sendRpc("tools.list", {}, { timeoutMs: 30 });
		const inTime = sendRpc("node.list", {}, { timeoutMs: 30 });
		await new Promise((resolve) => setTimeout(resolve, 60));
		connect();
		assert.deepEqual(sent, [], "what the page does on connection, such as subscribing, goes first");
		await nextTask();
		assert.deepEqual(
			sent.map((request) => request.method),
			["logs.list", "tools.list", "node.list"],
		);
		answer("node.list", []);
		assert.equal((await inTime).ok, true);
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
		const agents = sendRpc("agents.list", {}, { timeoutMs: 20, waitForConnection: true });
		await new Promise((resolve) => setTimeout(resolve, 40));
		connect();
		await nextTask();
		answer("agents.list", { agents: [] });
		assert.equal((await agents).ok, true);
	});

	test("does not take a socket that is closing for a connection", async () => {
		state.setWs({ readyState: WebSocket.CLOSING } as WebSocket);
		const agents = sendRpc("agents.list", {}, { waitForConnection: true });
		await nextTask();
		loseConnection();
		connect();
		await nextTask();
		answer("agents.list", { agents: [] });
		assert.equal((await agents).ok, true);
	});
});
