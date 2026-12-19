// MCP App views asking the host to act: tool calls through the approval
// card, links behind a confirmation, messages left unsent in the composer.
const { fork } = require("node:child_process");
const path = require("node:path");
const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

function startMockMcpServer() {
	return new Promise((resolve, reject) => {
		const child = fork(path.resolve(__dirname, "../mock-mcp-server.js"), [], { silent: true });
		let output = "";
		const timer = setTimeout(() => reject(new Error("Mock MCP server startup timeout")), 5000);
		child.stdout.on("data", (chunk) => {
			output += chunk.toString();
			try {
				const parsed = JSON.parse(output.trim());
				clearTimeout(timer);
				resolve({ port: parsed.port, process: child });
			} catch {
				// Incomplete line.
			}
		});
		child.on("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
	});
}

// The view logs every reply it gets, one line each.
const VIEW_HTML = `<!doctype html><html><body>
<button id="call">Call tool</button>
<button id="link">Open link</button>
<button id="bad-link">Open bad link</button>
<button id="message">Post message</button>
<button id="other">Other request</button>
<pre id="out"></pre>
<script>
	let next = 10;
	const pending = {};
	const send = (message) => window.parent.postMessage(message, "*");
	const log = (line) => { document.getElementById("out").textContent += line + "\\n"; };
	const request = (method, params) => {
		const id = next++;
		pending[id] = method;
		send({ jsonrpc: "2.0", id, method, params });
	};
	window.addEventListener("message", (event) => {
		const data = event.data;
		if (!data || data.id === undefined) return;
		if (data.id === 1) {
			send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
			send({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 400 } });
			log("ready");
			return;
		}
		const method = pending[data.id];
		if (!method) return;
		log(data.error ? method + " error " + data.error.code + " " + data.error.message : method + " ok " + JSON.stringify(data.result));
	});
	document.getElementById("call").onclick = () => request("tools/call", { name: "mock_echo", arguments: { message: "from view" } });
	document.getElementById("link").onclick = () => request("ui/open-link", { url: "https://example.com/docs?q=1" });
	document.getElementById("bad-link").onclick = () => request("ui/open-link", { url: "javascript:alert(1)" });
	document.getElementById("message").onclick = () => request("ui/message", { role: "user", content: [{ type: "text", text: "Summarize the chart" }] });
	document.getElementById("other").onclick = () => request("ui/request-display-mode", { mode: "fullscreen" });
	send({ jsonrpc: "2.0", id: 1, method: "ui/initialize", params: { protocolVersion: "2026-01-26" } });
</script></body></html>`;

/** Answer `method` RPCs locally with `payload`; other calls reach the server. */
async function mockRpc(page, method, payload) {
	await page.evaluate(
		({ targetMethod, responsePayload }) => {
			const state = window.__antre_modules.state;
			const ws = state.ws;
			const originalSend = ws.send.bind(ws);
			ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method === targetMethod) {
					const resolve = state.pending?.[parsed.id];
					if (typeof resolve === "function") {
						delete state.pending[parsed.id];
						resolve({ ok: true, payload: responsePayload });
					}
					return;
				}
				if (parsed?.method === "chat.send") window.__chatSends = (window.__chatSends || 0) + 1;
				originalSend(raw);
			};
		},
		{ targetMethod: method, responsePayload: payload },
	);
}

async function showView(page, server) {
	await mockRpc(page, "mcp.tools", [
		{ name: "mock_echo", inputSchema: { type: "object" }, _meta: { ui: { resourceUri: "ui://mock/view" } } },
	]);
	await mockRpc(page, "mcp.apps.resource", {
		server,
		uri: "ui://mock/view",
		mimeType: "text/html;profile=mcp-app",
		html: VIEW_HTML,
	});
	await page.evaluate(() => {
		window.__opened = [];
		window.open = (url, target, features) => {
			window.__opened.push({ url, target, features });
			return null;
		};
	});
	const base = { sessionKey: "main", runId: "run-view", toolCallId: "view-1", toolName: `mcp__${server}__mock_echo` };
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { ...base, state: "tool_call_start", arguments: { message: "hi" } },
	});
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { ...base, state: "tool_call_end", arguments: { message: "hi" }, success: true, result: "echo: hi" },
	});
	const view = page.frameLocator('[data-testid="mcp-app-frame"]');
	await expect(view.getByText("ready")).toBeVisible();
	return view;
}

test.describe("MCP App view actions", () => {
	let mockMcp;
	let server;

	test.beforeAll(async () => {
		mockMcp = await startMockMcpServer();
	});

	test.afterAll(() => {
		if (mockMcp?.process) mockMcp.process.kill();
	});

	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
		if (!server) {
			const added = await expectRpcOk(page, "mcp.add", {
				name: "viewdemo",
				transport: "streamable-http",
				url: `http://127.0.0.1:${mockMcp.port}`,
			});
			server = added.payload.name;
		}
	});

	test.afterAll(async ({ browser }) => {
		if (!server) return;
		const page = await browser.newPage();
		await navigateAndWait(page, "/settings/mcp");
		await waitForWsConnected(page);
		await sendRpcFromPage(page, "mcp.remove", { name: server });
		await page.close();
	});

	test("tool calls go through the approval card, approved or denied", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const view = await showView(page, server);
		const out = view.locator("#out");
		const cards = page.getByRole("region", { name: "Command to approve", exact: true });

		await view.getByRole("button", { name: "Call tool" }).click();
		const card = cards.first();
		await expect(card).toContainText(`MCP tool ${server}/mock_echo requested by its app view`);
		await expect(card.getByRole("button", { name: "Always allow" })).toHaveCount(0);

		// A second call while the first waits is refused, not stacked.
		await view.getByRole("button", { name: "Call tool" }).click();
		await expect(out).toContainText("tools/call error -32000 a request of this kind is already waiting");
		await expect(cards).toHaveCount(1);

		await card.getByRole("button", { name: "Allow once", exact: true }).click();
		await expect(out).toContainText('tools/call ok {"content":[{"type":"text","text":"echo: from view"}]');

		await view.getByRole("button", { name: "Call tool" }).click();
		await cards.first().getByRole("button", { name: "Deny", exact: true }).click();
		await expect(out).toContainText("tools/call error -32000");
		await expect(out).toContainText("did not approve");
		await expect(cards).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("links open only after the user confirms the full URL", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const view = await showView(page, server);
		const out = view.locator("#out");

		await view.getByRole("button", { name: "Open link", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Open the link?" });
		await expect(dialog.getByTestId("app-link-url")).toHaveText("https://example.com/docs?q=1");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(out).toContainText("ui/open-link error -32000 the user cancelled");
		expect(await page.evaluate(() => window.__opened)).toEqual([]);

		await view.getByRole("button", { name: "Open link", exact: true }).click();
		await page.getByRole("dialog", { name: "Open the link?" }).getByRole("button", { name: "Open the link" }).click();
		await expect(out).toContainText("ui/open-link ok {}");
		expect(await page.evaluate(() => window.__opened)).toEqual([
			{ url: "https://example.com/docs?q=1", target: "_blank", features: "noopener,noreferrer" },
		]);

		await view.getByRole("button", { name: "Open bad link" }).click();
		await expect(out).toContainText("ui/open-link error -32602");
		await expect(page.getByRole("dialog", { name: "Open the link?" })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("messages fill the composer without sending, other requests are refused", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const view = await showView(page, server);
		const out = view.locator("#out");
		const composer = page.locator("#chatInput");

		await view.getByRole("button", { name: "Post message" }).click();
		await expect(out).toContainText("ui/message ok {}");
		await expect(composer).toHaveValue("Summarize the chart");
		await expect(composer).toBeFocused();
		expect(await page.evaluate(() => window.__chatSends || 0)).toBe(0);

		await view.getByRole("button", { name: "Other request" }).click();
		await expect(out).toContainText("ui/request-display-mode error -32601");
		expect(pageErrors).toEqual([]);
	});
});
