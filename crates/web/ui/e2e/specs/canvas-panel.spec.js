const fs = require("node:fs");
const path = require("node:path");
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
	'<body><h1 data-mid="hero">Hello canvas</h1><p data-mid="lede">Welcome to the preview</p></body></html>';

async function createDesign(page, title) {
	const response = await expectRpcOk(page, "canvas.create", { title, sessionKey: "main", html: DESIGN_HTML });
	return response.payload.design;
}

const TAILWIND_HTML =
	'<!doctype html><html><head><meta charset="utf-8"><script src="/_vendor/tailwind.js"></script></head>' +
	'<body><h1 data-mid="hero" class="text-[rgb(200,30,40)] font-bold">Tailwind heading</h1></body></html>';

function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The `frame-ancestors` directive a render page is served with. */
async function frameAncestors(page, url) {
	const response = await page.request.get(url);
	expect(response.ok()).toBe(true);
	return response
		.headers()
		["content-security-policy"].split(";")
		.map((directive) => directive.trim())
		.find((directive) => directive.startsWith("frame-ancestors"));
}

function pane(page) {
	return page.getByRole("complementary", { name: "Design preview", exact: true });
}

function designFrame(page) {
	return page.frameLocator('[data-testid="canvas-frame"]');
}

/** Capture outgoing `chat.send` texts and answer them locally. */
async function captureChatSends(page) {
	await page.evaluate(() => {
		const state = window.__antre_modules.state;
		const ws = state.ws;
		const originalSend = ws.send.bind(ws);
		window.__canvasSent = [];
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			if (parsed?.method === "chat.send") {
				window.__canvasSent.push(parsed.params.text);
				const resolve = state.pending?.[parsed.id];
				if (typeof resolve === "function") {
					delete state.pending[parsed.id];
					resolve({ ok: true, payload: { runId: `canvas-${window.__canvasSent.length}` } });
				}
				return;
			}
			originalSend(raw);
		};
	});
}

async function sentTexts(page) {
	return page.evaluate(() => window.__canvasSent || []);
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

test.describe("Design canvas pane", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("opens when a design is created and renders it on the sandboxed render origin", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "E2E landing");

		await expect(pane(page)).toBeVisible();
		await expect(page.getByTestId("canvas-title")).toHaveText("E2E landing");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();

		const frame = page.getByTestId("canvas-frame");
		await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
		const src = await frame.getAttribute("src");
		const pageOrigin = new URL(page.url()).origin;
		expect(new URL(src).origin).not.toBe(pageOrigin);
		expect(src).toContain(`#host=${encodeURIComponent(pageOrigin)}`);

		await page.getByRole("button", { name: "Close preview", exact: true }).click();
		await expect(pane(page)).toBeHidden();
		await page.getByTestId("canvas-toggle").click();
		await expect(pane(page)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("reloads on new versions, shows past versions and reverts", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const design = await createDesign(page, "Versions");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();

		const details = await expectRpcOk(page, "canvas.get", { designId: design.id });
		fs.writeFileSync(path.join(details.payload.dir, "index.html"), DESIGN_HTML.replace("Hello canvas", "Version two"));
		// Publishing records the live files as a new version first.
		await page.getByRole("button", { name: "Publish", exact: true }).click();
		await page.getByRole("menuitem", { name: "Private link (with access key)", exact: true }).click();
		await expect(page.getByTestId("canvas-published")).toContainText("Version 2 published as a private link");
		await expect(page.getByRole("textbox", { name: "Published link", exact: true })).toHaveValue(/\/p\/[^/]+\?k=/);

		await expect(designFrame(page).getByText("Version two", { exact: true })).toBeVisible();
		const picker = page.getByRole("combobox", { name: "Version", exact: true });
		await expect(picker.locator("option:checked")).toHaveText("Latest (v2)");

		await picker.selectOption("1");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Revert to v1", exact: true }).click();
		await expect(picker.locator("option:checked")).toHaveText("Latest (v3)");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the designs of the chat are one menu away", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "First design");
		await createDesign(page, "Second design");
		const title = page.getByTestId("canvas-title");
		await expect(title).toHaveText("Second design");
		await pane(page).getByRole("button", { name: "Switch design", exact: true }).click();
		await page.getByRole("menuitem", { name: "First design", exact: true }).click();
		await expect(title).toHaveText("First design");
		expect(pageErrors).toEqual([]);
	});

	test("on a phone the pane fills the screen and its tabs stay in reach", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await createDesign(page, "A design with quite a long title to cut");
		await expect.poll(async () => (await pane(page).boundingBox())?.width).toBe(390);
		await expect(page.getByRole("button", { name: "Full screen", exact: true })).toBeHidden();
		const tab = page.getByRole("tab", { name: "Artifacts", exact: true });
		const close = page.getByRole("button", { name: "Close preview", exact: true });
		const tabBox = await tab.boundingBox();
		const closeBox = await close.boundingBox();
		expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(closeBox.x);
		expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(390);
		await tab.click();
		await expect(page.getByTestId("canvas-artifacts")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("picking an element attaches it to the next message", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Pick");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await captureChatSends(page);

		await page.getByRole("button", { name: "Select", exact: true }).click();
		await designFrame(page).getByText("Hello canvas", { exact: true }).click();
		const chips = page.getByRole("list", { name: "Elements attached to your message", exact: true });
		await expect(chips.getByText("hero", { exact: true })).toBeVisible();

		await page.locator("#chatInput").fill("Make this bigger");
		await page.locator("#chatInput").press("Enter");
		await expect.poll(() => sentTexts(page)).toHaveLength(1);
		const [text] = await sentTexts(page);
		expect(text).toContain("Make this bigger");
		expect(text).toContain('`[data-mid="hero"]` <h1> "Hello canvas"');
		expect(text).toContain('design "Pick"');
		await expect(chips).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("comment pins are stored per version and sent to the agent together", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Comments");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await captureChatSends(page);

		await page.getByRole("button", { name: "Comment", exact: true }).click();
		await designFrame(page).getByText("Welcome to the preview", { exact: true }).click();
		const body = page.getByRole("textbox", { name: 'Comment on [data-mid="lede"]', exact: true });
		await expect(body).toBeFocused();
		await body.fill("Warmer tone here");
		await page.getByRole("button", { name: "Add comment", exact: true }).click();

		const comments = page.getByTestId("canvas-comments");
		await expect(comments.getByText("Warmer tone here", { exact: true })).toBeVisible();
		await expect(comments.getByText("1 open comment", { exact: true })).toBeVisible();
		await expect(designFrame(page).getByRole("button", { name: "Comment 1", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Comment", exact: true })).toBeFocused();

		await comments.getByRole("button", { name: "Send to agent", exact: true }).click();
		await expect.poll(() => sentTexts(page)).toHaveLength(1);
		const [text] = await sentTexts(page);
		expect(text).toContain("Please address these comments");
		expect(text).toContain('1. On `[data-mid="lede"]` ("Welcome to the preview"): Warmer tone here');
		await expect(comments.getByText("Warmer tone here", { exact: true })).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("the pane is resized from the keyboard and keeps its width", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Width");
		const handle = pane(page).getByRole("separator", { name: "Resize the design preview", exact: true });
		const before = Number(await handle.getAttribute("aria-valuenow"));
		await handle.press("ArrowLeft");
		await expect(handle).toHaveAttribute("aria-valuenow", String(before + 24));
		await page.reload();
		await waitForWsConnected(page);
		await createDesign(page, "Width again");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await expect(handle).toHaveAttribute("aria-valuenow", String(before + 24));
		await handle.dblclick();
		await expect(handle).toHaveAttribute("aria-valuenow", "560");
		expect(pageErrors).toEqual([]);
	});

	test("deleting a comment keeps the keyboard in the list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const design = await createDesign(page, "Cleanup");
		for (const body of ["First remark", "Second remark"]) {
			await expectRpcOk(page, "canvas.comments.add", { designId: design.id, mid: "hero", body });
		}
		const comments = page.getByRole("list", { name: "2 open comments", exact: true });
		await expect(comments.getByRole("listitem")).toHaveCount(2);
		await comments.getByRole("button", { name: "Delete comment 1", exact: true }).click();
		await expect(page.getByText("First remark", { exact: true })).toBeHidden();
		await expect(page.getByRole("button", { name: "Delete comment 1", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a late answer does not bring back an older list of comments", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const design = await createDesign(page, "Late answer");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		// Keeps the first list that is asked for from now on, to give it after the next one.
		await page.evaluate(() => {
			const state = window.__antre_modules.state;
			const ws = state.ws;
			const originalSend = ws.send.bind(ws);
			ws.send = (raw) => {
				const { id, method } = JSON.parse(raw);
				if (method === "canvas.comments.list" && !window.__heldId) {
					window.__heldId = id;
					const resolve = state.pending[id];
					state.pending[id] = (response) => {
						window.__giveLateList = () => resolve(response);
					};
				}
				originalSend(raw);
			};
		});
		const add = (body) => expectRpcOk(page, "canvas.comments.add", { designId: design.id, mid: "hero", body });
		await add("First remark");
		await expect.poll(() => page.evaluate(() => typeof window.__giveLateList)).toBe("function");
		await add("Second remark");
		const comments = page.getByTestId("canvas-comments");
		await expect(comments.getByText("Second remark", { exact: true })).toBeVisible();
		await page.evaluate(async () => {
			window.__giveLateList();
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		});
		await expect(comments.getByRole("listitem")).toHaveCount(2);
		expect(pageErrors).toEqual([]);
	});

	test("viewport toggle, fullscreen and exports", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const design = await createDesign(page, "Layout");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();

		await page
			.getByRole("radiogroup", { name: "Viewport", exact: true })
			.getByRole("radio", { name: "Phone (390 px)", exact: true })
			.click();
		await expect
			.poll(async () => Math.round((await page.getByTestId("canvas-frame").boundingBox())?.width ?? 0))
			.toBe(390);

		await page.getByRole("button", { name: "Full screen", exact: true }).click();
		const viewportSize = page.viewportSize();
		await expect.poll(async () => Math.round((await pane(page).boundingBox())?.width ?? 0)).toBe(viewportSize.width);
		await page.keyboard.press("Escape");
		await expect(page.getByRole("button", { name: "Full screen", exact: true })).toBeVisible();

		const exportBox = await page.getByRole("button", { name: "Export", exact: true }).boundingBox();
		const publishBox = await page.getByRole("button", { name: "Publish", exact: true }).boundingBox();
		const overlaps =
			exportBox.x < publishBox.x + publishBox.width &&
			publishBox.x < exportBox.x + exportBox.width &&
			exportBox.y < publishBox.y + publishBox.height &&
			publishBox.y < exportBox.y + exportBox.height;
		expect(overlaps).toBe(false);

		await page.getByRole("button", { name: "Export", exact: true }).click();
		const downloadPromise = page.waitForEvent("download");
		await page.getByRole("menuitem", { name: "HTML (single file)", exact: true }).click();
		const download = await downloadPromise;
		expect(download.suggestedFilename()).toMatch(/\.html$/);
		expect(download.url()).toContain(`/api/canvas/designs/${design.id}/export/html`);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Design canvas render origin", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("designs can use the vendored Tailwind build under the design CSP", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "canvas.create", { title: "Tailwind", sessionKey: "main", html: TAILWIND_HTML });
		const heading = designFrame(page).getByText("Tailwind heading", { exact: true });
		await expect(heading).toBeVisible();
		await expect(heading).toHaveCSS("color", "rgb(200, 30, 40)");
		await expect(heading).toHaveCSS("font-weight", "700");
		expect(pageErrors).toEqual([]);
	});

	test("in the desktop shell, loopback preview links use the shell scheme", async ({ page }) => {
		await page.addInitScript(() => {
			window.__ANTRE_SHELL__ = Object.freeze({ renderScheme: "antre-render" });
		});
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "canvas.create", { title: "Shell", sessionKey: "main", html: DESIGN_HTML });
		const frame = page.getByTestId("canvas-frame");
		await expect(frame).toHaveAttribute("src", /^antre-render:\/\/\d+\/d\/[^/]+\/#host=/);
		await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
	});

	test("private previews may only be framed by the app", async ({ page }) => {
		await expectRpcOk(page, "canvas.create", { title: "Framing", sessionKey: "main", html: DESIGN_HTML });
		const frame = page.getByTestId("canvas-frame");
		await expect(frame).toHaveAttribute("src", /\/d\//);
		const src = (await frame.getAttribute("src")).split("#")[0];
		expect(new URL(src).port).not.toBe(new URL(page.url()).port);
		const ancestors = await frameAncestors(page, src);
		expect(ancestors).toContain(`${new URL(page.url()).hostname}:${new URL(page.url()).port}`);
		expect(ancestors).not.toContain("*");
	});

	test("without a reachable render port, previews fall back to the app port", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/healthz", (route) => route.abort());
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "canvas.create", { title: "Same port", sessionKey: "main", html: TAILWIND_HTML });
		const frame = page.getByTestId("canvas-frame");
		const appOrigin = new URL(page.url()).origin;
		await expect(frame).toHaveAttribute("src", new RegExp(`^${escapeRegExp(appOrigin)}/_render/d/[^/]+/#host=`));
		await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
		const heading = designFrame(page).getByText("Tailwind heading", { exact: true });
		await expect(heading).toBeVisible();
		await expect(heading).toHaveCSS("color", "rgb(200, 30, 40)");
		const src = (await frame.getAttribute("src")).split("#")[0];
		expect(await frameAncestors(page, src)).toMatch(/^frame-ancestors 'self'/);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Inline sandboxed frames", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("HTML code blocks in replies preview in a sandboxed frame", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				runId: "run-artifact",
				text: "Here it is:\n\n```html\n<p>Snippet from the agent</p>\n```",
				messageIndex: 993001,
				replyMedium: "text",
			},
		});
		const preview = page.getByRole("button", { name: "Preview", exact: true });
		await preview.click();
		const frame = page.getByTestId("artifact-frame");
		await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
		await expect(
			page.frameLocator('[data-testid="artifact-frame"]').getByText("Snippet from the agent", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Hide preview", exact: true }).click();
		await expect(frame).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("MCP App views render inline in their tool card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const appHtml = `<!doctype html><html><body><div id="out">waiting</div><script>
			const send = (message) => window.parent.postMessage(message, "*");
			window.addEventListener("message", (event) => {
				const data = event.data;
				if (data && data.id === 1 && data.result) send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
				if (data && data.method === "ui/notifications/tool-result") {
					document.getElementById("out").textContent = "Result: " + data.params.structuredContent.total;
					send({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 120 } });
				}
			});
			send({ jsonrpc: "2.0", id: 1, method: "ui/initialize", params: { protocolVersion: "2026-01-26" } });
		</script></body></html>`;
		await mockRpc(page, "mcp.tools", [
			{ name: "chart", inputSchema: {}, _meta: { ui: { resourceUri: "ui://demo/chart" } } },
		]);
		await mockRpc(page, "mcp.apps.resource", {
			server: "demo",
			uri: "ui://demo/chart",
			mimeType: "text/html;profile=mcp-app",
			html: appHtml,
		});
		const base = { sessionKey: "main", runId: "run-app", toolCallId: "app-1", toolName: "mcp__demo__chart" };
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { ...base, state: "tool_call_start", arguments: { query: "sales" } },
		});
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { ...base, state: "tool_call_end", arguments: { query: "sales" }, success: true, result: { total: 42 } },
		});
		const app = page.frameLocator('[data-testid="mcp-app-frame"]');
		await expect(app.getByText("Result: 42", { exact: true })).toBeVisible();
		await expect(page.getByTestId("mcp-app-frame")).toHaveAttribute("sandbox", "allow-scripts");
		await expect.poll(async () => (await page.getByTestId("mcp-app-frame").boundingBox())?.height ?? 0).toBe(120);
		expect(pageErrors).toEqual([]);
	});
});
