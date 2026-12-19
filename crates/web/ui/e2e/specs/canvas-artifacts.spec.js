const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const DESIGN_HTML =
	'<!doctype html><html><head><meta charset="utf-8"><title>Landing</title></head>' +
	'<body><h1 data-mid="hero">Hello canvas</h1></body></html>';

const SNIPPET_REPLY = "Here it is:\n\n```html\n<title>Pricing card</title>\n<p>Snippet from the agent</p>\n```";

function pane(page) {
	return page.getByRole("complementary", { name: "Design preview", exact: true });
}

async function createDesign(page, title) {
	const response = await expectRpcOk(page, "canvas.create", { title, sessionKey: "main", html: DESIGN_HTML });
	return response.payload;
}

/** Answer `method` RPCs locally with `payload` for the rest of the test. */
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
				originalSend(raw);
			};
		},
		{ targetMethod: method, responsePayload: payload },
	);
}

async function agentReply(page, runId, text, messageIndex) {
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { sessionKey: "main", state: "final", runId, text, messageIndex, replyMedium: "text" },
	});
}

async function toolCall(page, runId, toolCallId, toolName, args, result) {
	const base = { sessionKey: "main", runId, toolCallId, toolName };
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { ...base, state: "tool_call_start", arguments: args },
	});
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { ...base, state: "tool_call_end", arguments: args, success: true, result },
	});
}

const APP_HTML = `<!doctype html><html><body><div id="out">waiting</div><script>
	const send = (message) => window.parent.postMessage(message, "*");
	window.addEventListener("message", (event) => {
		const data = event.data;
		if (data && data.id === 1 && data.result) send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
		if (data && data.method === "ui/notifications/tool-result") {
			document.getElementById("out").textContent = "Result: " + data.params.structuredContent.total;
		}
	});
	send({ jsonrpc: "2.0", id: 1, method: "ui/initialize", params: { protocolVersion: "2026-01-26" } });
</script></body></html>`;

async function mockApp(page) {
	await mockRpc(page, "mcp.tools", [
		{ name: "chart", inputSchema: {}, _meta: { ui: { resourceUri: "ui://demo/chart" } } },
	]);
	await mockRpc(page, "mcp.apps.resource", {
		server: "demo",
		uri: "ui://demo/chart",
		mimeType: "text/html;profile=mcp-app",
		html: APP_HTML,
	});
}

test.describe("Artifacts in the chat", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("a design tool call leaves a card that opens the design in the pane", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { design } = await createDesign(page, "Card landing");
		await expect(pane(page)).toBeVisible();
		await page.getByRole("button", { name: "Close the preview", exact: true }).click();
		await expect(pane(page)).toBeHidden();

		await toolCall(
			page,
			"run-design",
			"design-1",
			"design_create",
			{ title: "Card landing" },
			{
				design_id: design.id,
				title: "Card landing",
				version: 1,
			},
		);
		const card = page.getByTestId("artifact-card");
		await expect(card).toContainText("Card landing");
		await expect(card).toContainText("Design · v1 (latest)");

		await expect(card.getByText("Open", { exact: true })).toBeVisible();
		await card.click();
		await expect(pane(page)).toBeVisible();
		await expect(page.getByTestId("canvas-title")).toHaveText("Card landing");
		await expect(
			page.frameLocator('[data-testid="canvas-frame"]').getByText("Hello canvas", { exact: true }),
		).toBeVisible();
		await expect(card.getByRole("button")).toHaveAttribute("aria-pressed", "true");
		await expect(card).toContainText("Shown");
		expect(pageErrors).toEqual([]);
	});

	test("a version recorded by a turn shows a card after that turn's reply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const created = await createDesign(page, "Turn design");
		const { design } = created;
		await page.getByRole("button", { name: "Close the preview", exact: true }).click();
		const version = {
			...created.version,
			version: 2,
			reason: "agent turn",
			reasonCode: "agentTurn",
			runId: "run-turn",
			sessionKey: "main",
		};
		await mockRpc(page, "canvas.artifacts", {
			entries: [{ design: { ...design, currentVersion: 2 }, versions: [version, created.version], exports: [] }],
		});
		// Any canvas event reloads the list, now answered by the mock.
		await createDesign(page, "Trigger reload");
		await page.getByRole("button", { name: "Close the preview", exact: true }).click();

		await agentReply(page, "run-turn", "I tightened the hero.", 994001);
		await expect(page.getByText("I tightened the hero.", { exact: true })).toBeVisible();
		const card = page.getByTestId("artifact-card");
		await expect(card).toHaveCount(1);
		await expect(card).toContainText("Turn design");
		await expect(card).toContainText("v2 (latest) · agent turn");
		await card.getByRole("button", { name: "Turn design", exact: true }).click();
		await expect(page.getByTestId("canvas-title")).toHaveText("Turn design");
		expect(pageErrors).toEqual([]);
	});

	test("HTML snippets get a card that opens them in the pane or inline", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await agentReply(page, "run-snippet", SNIPPET_REPLY, 994101);
		const card = page.getByTestId("snippet-card");
		await expect(card).toContainText("Pricing card");
		await expect(card).toContainText("HTML preview");

		await card.getByRole("button", { name: /^Pricing card/ }).click();
		await expect(pane(page)).toBeVisible();
		await expect(page.getByTestId("canvas-title")).toHaveText("Pricing card");
		const paneFrame = page.getByTestId("canvas-snippet-frame");
		await expect(paneFrame).toHaveAttribute("sandbox", "allow-scripts");
		await expect(
			page.frameLocator('[data-testid="canvas-snippet-frame"]').getByText("Snippet from the agent", { exact: true }),
		).toBeVisible();

		await card.getByRole("button", { name: "Show here", exact: true }).click();
		await expect(
			page.frameLocator('[data-testid="artifact-frame"]').getByText("Snippet from the agent", { exact: true }),
		).toBeVisible();
		await card.getByRole("button", { name: "Hide", exact: true }).click();
		await expect(page.getByTestId("artifact-frame")).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("MCP App views open in the pane from their tool card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockApp(page);
		await toolCall(page, "run-app", "app-1", "mcp__demo__chart", { query: "sales" }, { total: 42 });
		await expect(
			page.frameLocator('[data-testid="mcp-app-frame"]').getByText("Result: 42", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Open in the preview", exact: true }).click();
		await expect(pane(page)).toBeVisible();
		await expect(page.getByTestId("canvas-title")).toHaveText("chart");
		await expect(
			page.frameLocator('[data-testid="canvas-app-frame"]').getByText("Result: 42", { exact: true }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Artifact list", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("lists designs, snippets and app views of the chat and reopens them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const title = `Listed design ${Date.now()}`;
		const { design } = await createDesign(page, title);
		await expect(pane(page)).toBeVisible();
		await mockApp(page);
		await agentReply(page, "run-list", SNIPPET_REPLY, 994201);
		await toolCall(page, "run-list-app", "app-2", "mcp__demo__chart", { query: "q3" }, { total: 7 });
		await expect(page.getByTestId("mcp-app-frame")).toBeVisible();

		await page.getByRole("button", { name: "Export", exact: true }).click();
		const downloadPromise = page.waitForEvent("download");
		await page.getByRole("menuitem", { name: "HTML (single file)", exact: true }).click();
		await downloadPromise;

		await page.getByRole("tab", { name: /Artifacts/ }).click();
		const list = page.getByTestId("canvas-artifacts");
		const designs = list.getByRole("list", { name: "Designs", exact: true });
		const snippets = list.getByRole("list", { name: "HTML previews", exact: true });
		const apps = list.getByRole("list", { name: "App views", exact: true });
		await expect(designs.getByText(title, { exact: true })).toBeVisible();
		await expect(snippets.getByText("Pricing card", { exact: true })).toBeVisible();
		await expect(apps.getByText("chart", { exact: true })).toBeVisible();

		const entry = designs.getByTestId("artifact-design").filter({ hasText: title });
		await entry.getByText("1 version · 1 export", { exact: true }).click();
		const exportsList = entry.getByRole("list", { name: `Exports of ${title}`, exact: true });
		const exportBox = await exportsList.getByRole("listitem").boundingBox();
		const againPromise = page.waitForEvent("download");
		// On its date: the whole row acts.
		await page.mouse.click(exportBox.x + exportBox.width - 30, exportBox.y + exportBox.height / 2);
		const again = await againPromise;
		expect(again.url()).toContain(`/api/canvas/designs/${design.id}/export/html?version=1`);

		await snippets.getByRole("button", { name: /^Pricing card/ }).click();
		await expect(page.getByRole("tab", { name: "Pricing card" })).toHaveAttribute("aria-selected", "true");
		await expect(
			page.frameLocator('[data-testid="canvas-snippet-frame"]').getByText("Snippet from the agent", { exact: true }),
		).toBeVisible();

		await page.getByRole("tab", { name: /Artifacts/ }).click();
		await apps.getByRole("button", { name: /^chart/ }).click();
		await expect(
			page.frameLocator('[data-testid="canvas-app-frame"]').getByText("Result: 7", { exact: true }),
		).toBeVisible();

		await page.getByRole("tab", { name: /Artifacts/ }).click();
		await designs.getByRole("button", { name: new RegExp(`^${title}`) }).click();
		await expect(page.getByTestId("canvas-title")).toHaveText(title);
		await expect(
			page.frameLocator('[data-testid="canvas-frame"]').getByText("Hello canvas", { exact: true }),
		).toBeVisible();

		await page.getByRole("tab", { name: /Artifacts/ }).click();
		await expect(list.getByRole("radio", { name: "This project", exact: true })).toBeDisabled();
		expect(pageErrors).toEqual([]);
	});

	test("the history of a design shows all its versions on demand", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { design, version } = await createDesign(page, "Long history");
		const versions = Array.from({ length: 8 }, (_, index) => ({ ...version, version: 8 - index }));
		await mockRpc(page, "canvas.artifacts", {
			entries: [{ design: { ...design, currentVersion: 8 }, versions, exports: [] }],
		});
		await page.getByRole("tab", { name: /Artifacts/ }).click();
		// Any canvas event reloads the list, now answered by the mock.
		await createDesign(page, "Trigger reload");
		await page.getByRole("tab", { name: /Artifacts/ }).click();
		await page.getByTestId("canvas-artifacts").getByText("8 versions", { exact: true }).click();
		const list = page.getByRole("list", { name: "Versions of Long history", exact: true });
		await expect(list.getByRole("listitem")).toHaveCount(5);
		await page.getByRole("button", { name: "Show all 8 versions", exact: true }).click();
		await expect(list.getByRole("listitem")).toHaveCount(8);
		await page.getByRole("button", { name: "Show fewer versions", exact: true }).click();
		await expect(list.getByRole("listitem")).toHaveCount(5);
		expect(pageErrors).toEqual([]);
	});

	test("a snippet without a title has one name, in the chat and in the list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await agentReply(page, "run-unnamed", "```html\n<p>No title</p>\n```", 994401);
		const card = page.getByTestId("snippet-card");
		await expect(card.getByRole("button", { name: "HTML #1", exact: true })).toBeVisible();
		await expect(card.getByText("HTML preview", { exact: true })).toHaveCount(1);
		await page.getByTestId("canvas-toggle").click();
		await expect(page.getByTestId("artifact-snippet").getByText("HTML #1", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("on a phone, 'Show in the chat' leaves the pane and frames what the agent made", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await mockApp(page);
		await agentReply(page, "run-show", `${"A long reply.\n\n".repeat(60)}${SNIPPET_REPLY}`, 994501);
		await toolCall(page, "run-show-app", "app-3", "mcp__demo__chart", { query: "q4" }, { total: 9 });
		await expect(page.getByTestId("mcp-app-frame")).toBeVisible();
		const list = page.getByTestId("canvas-artifacts");
		for (const [name, target] of [
			["Pricing card", page.getByTestId("snippet-card")],
			["chart", page.locator('[data-tool-name="mcp__demo__chart"]')],
		]) {
			await page.getByTestId("canvas-toggle").click();
			await list.getByRole("button", { name: `Show ${name} in the conversation`, exact: true }).click();
			await expect(pane(page)).toBeHidden();
			await expect(target).toBeInViewport();
			await expect(target).toBeFocused();
			await expect(target).toHaveCSS("outline-style", "solid");
			await expect(target).toHaveCSS("outline-style", "none");
		}
		expect(pageErrors).toEqual([]);
	});

	test("'Show in the chat' stays on what it shows while a reply is written", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const write = (text) =>
			expectRpcOk(page, "system-event", {
				event: "chat",
				payload: { sessionKey: "main", state: "delta", runId: "run-growing", text },
			});
		await agentReply(page, "run-snippet", SNIPPET_REPLY, 994601);
		await agentReply(page, "run-long", "A long reply.\n\n".repeat(60), 994602);
		await write("A reply that grows.\n\n");
		const card = page.getByTestId("snippet-card");
		await expect(card).not.toBeInViewport();
		await page.getByTestId("canvas-toggle").click();
		await page.getByRole("button", { name: "Show Pricing card in the conversation", exact: true }).click();
		for (let line = 0; line < 5; line++) await write("One more line.\n\n");
		await expect(page.locator("#messages .msg.assistant.streaming")).toContainText("One more line.");
		await expect(card).toBeInViewport();
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		await expect(card).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});

	test("'Show in the chat' unfolds the calls that hide an app view", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockApp(page);
		await toolCall(page, "run-folded", "app-4", "mcp__demo__chart", { query: "q1" }, { total: 3 });
		await toolCall(page, "run-folded", "read-4", "Read", { file_path: "notes.txt" }, { content: "notes" });
		const card = page.locator('[data-tool-name="mcp__demo__chart"]');
		await expect(card).toBeHidden();
		const show = page.getByRole("button", { name: "Show chart in the conversation", exact: true });
		await page.getByTestId("canvas-toggle").click();
		await show.click();
		await expect(card).toBeInViewport();
		await expect(card).toHaveCSS("outline-style", "solid");
		// Inside, or the box of the group cuts it.
		await expect(card).toHaveCSS("outline-offset", "-2px");

		await page.getByRole("button", { name: "Close the preview", exact: true }).click();
		await page.setViewportSize({ width: 390, height: 844 });
		await page.locator("[data-tool-count='2']").getByRole("button").first().click();
		await expect(card).toBeHidden();
		await page.getByTestId("canvas-toggle").click();
		await show.click();
		await expect(pane(page)).toBeHidden();
		await expect(card).toBeInViewport();
		await expect(card).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a list that could not be loaded can be asked again from the keyboard", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await agentReply(page, "run-list-error", SNIPPET_REPLY, 994601);
		await page.getByTestId("canvas-toggle").click();
		const list = page.getByTestId("canvas-artifacts");
		await page.evaluate(() => {
			const { state } = window.__antre_modules;
			const originalSend = state.ws.send.bind(state.ws);
			state.ws.send = (raw) => {
				const { id, method } = JSON.parse(raw);
				if (method !== "canvas.artifacts") return originalSend(raw);
				state.ws.send = originalSend;
				const resolve = state.pending[id];
				delete state.pending[id];
				resolve({ ok: false, error: { code: "INTERNAL", message: "the list could not be read" } });
			};
		});
		// Any canvas event reloads the list.
		await createDesign(page, "After an error");
		await page.getByRole("tab", { name: /Artifacts/ }).click();
		await expect(list.getByRole("alert")).toContainText("the list could not be read");
		await list.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await expect(list.getByRole("alert")).toBeHidden();
		await expect(list.getByRole("radio", { name: "This session", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("the header toggle opens the list when nothing is previewed yet", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await agentReply(page, "run-toggle", SNIPPET_REPLY, 994301);
		await expect(page.getByTestId("snippet-card")).toBeVisible();
		await page.getByTestId("canvas-toggle").click();
		await expect(pane(page)).toBeVisible();
		await expect(page.getByRole("tab", { name: /Artifacts/ })).toHaveAttribute("aria-selected", "true");
		await expect(page.getByTestId("canvas-artifacts").getByText("Pricing card", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
