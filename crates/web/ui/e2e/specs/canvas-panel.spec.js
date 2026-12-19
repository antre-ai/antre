const fs = require("node:fs");
const path = require("node:path");
const { expect, test } = require("../base-test");
const {
	createSession,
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

/** Counts the requests that stop the agent. */
async function countAborts(page) {
	await page.evaluate(() => {
		const { ws } = window.__antre_modules.state;
		const originalSend = ws.send.bind(ws);
		window.__aborts = 0;
		ws.send = (raw) => {
			if (JSON.parse(raw).method === "chat.abort") window.__aborts += 1;
			originalSend(raw);
		};
	});
	return () => page.evaluate(() => window.__aborts);
}

/** Answer `method` RPCs with an error until the returned function is called. */
async function failRpc(page, method, message) {
	await page.evaluate(
		({ failing, reason }) => {
			const { state } = window.__antre_modules;
			const originalSend = state.ws.send.bind(state.ws);
			window.__failing = failing;
			state.ws.send = (raw) => {
				const { id, method: asked } = JSON.parse(raw);
				if (asked !== window.__failing) return originalSend(raw);
				const resolve = state.pending[id];
				delete state.pending[id];
				resolve({ ok: false, error: { code: "INTERNAL", message: reason } });
			};
		},
		{ failing: method, reason: message },
	);
	return () => page.evaluate(() => (window.__failing = null));
}

/** The agent starts to work in the chat on screen. */
async function startAgent(page, runId) {
	const sessionKey = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { sessionKey, state: "thinking", runId },
	});
	await expect(page.getByRole("button", { name: "Stop the reply", exact: true })).toBeVisible();
}

/** Tells the page that the agent has recorded another version of `design`. */
async function newVersion(page, design, version) {
	await expectRpcOk(page, "system-event", {
		event: "canvas.version.created",
		payload: {
			designId: design.id,
			version: {
				designId: design.id,
				version,
				reason: "agent turn",
				reasonCode: "agentTurn",
				createdAt: 1_797_600_000,
			},
		},
	});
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

		await page.getByRole("button", { name: "Close the preview", exact: true }).click();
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
		await page.getByRole("menuitem", { name: "Private link (with a key)", exact: true }).click();
		await expect(page.getByTestId("canvas-published")).toContainText("Version 2 published as a private link");
		await expect(page.getByRole("textbox", { name: "Published link", exact: true })).toHaveValue(/\/p\/[^/]+\?k=/);

		await expect(designFrame(page).getByText("Version two", { exact: true })).toBeVisible();
		const picker = page.getByRole("combobox", { name: "Version", exact: true });
		await expect(picker.locator("option:checked")).toHaveText("Latest (v2)");

		await picker.selectOption("1");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		const notice = page.getByText("You are looking at v1. The latest is v2.", { exact: true });
		await expect(notice).toBeVisible();
		await page.getByRole("button", { name: "Revert to v1", exact: true }).click();
		await expect(picker.locator("option:checked")).toHaveText("Latest (v3)");
		await expect(notice).toBeHidden();
		await expect(picker).toBeFocused();
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the designs of the chat are one menu away", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// The designs of the other tests stay in the menu.
		const first = `First design ${Date.now()}`;
		await createDesign(page, first);
		await createDesign(page, "Second design");
		const title = page.getByTestId("canvas-title");
		await expect(title).toHaveText("Second design");
		const menu = pane(page).getByRole("button", { name: "Designs of this session", exact: true });
		await menu.click();
		await expect(page.getByRole("menuitemradio", { name: "Second design", exact: true }).first()).toBeChecked();
		await page.getByRole("menuitemradio", { name: first, exact: true }).click();
		await expect(title).toHaveText(first);
		expect(pageErrors).toEqual([]);
	});

	test("on a phone the pane fills the screen and its tabs stay in reach", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await createDesign(page, "A design with quite a long title to cut");
		await expect.poll(async () => (await pane(page).boundingBox())?.width).toBe(390);
		await expect(page.getByRole("button", { name: "Full screen", exact: true })).toBeHidden();
		const tab = page.getByRole("tab", { name: "Artifacts", exact: true });
		const close = page.getByRole("button", { name: "Close the preview", exact: true });
		const tabBox = await tab.boundingBox();
		const closeBox = await close.boundingBox();
		expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(closeBox.x);
		expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(390);
		await expect(page.getByRole("tab", { name: "A design with quite a long title to cut" })).toBeVisible();
		await page.setViewportSize({ width: 320, height: 700 });
		await expect
			.poll(async () => {
				const [shownTab, shownClose] = [await tab.boundingBox(), await close.boundingBox()];
				return shownTab.x + shownTab.width - shownClose.x;
			})
			.toBeLessThanOrEqual(0);
		await page.setViewportSize({ width: 390, height: 844 });

		// Two lines of tools at most, the main action last.
		const middles = [];
		for (const tool of [
			pane(page).getByRole("combobox", { name: "Version", exact: true }),
			pane(page).getByRole("radiogroup", { name: "Screen size", exact: true }),
			...["Select", "Comment", "Export", "Publish"].map((name) =>
				pane(page).getByRole("button", { name, exact: true }),
			),
		]) {
			const box = await tool.boundingBox();
			expect(box.x + box.width).toBeLessThanOrEqual(390);
			middles.push(Math.round(box.y + box.height / 2));
		}
		expect(new Set(middles).size).toBeLessThanOrEqual(2);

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
		await expect(chips.getByText("Hello canvas", { exact: true })).toBeVisible();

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
		const body = page.getByRole("textbox", {
			name: "Comment on the paragraph “Welcome to the preview”",
			exact: true,
		});
		await expect(body).toBeFocused();
		await body.fill("Warmer tone here");
		await page.getByRole("button", { name: "Add the comment", exact: true }).click();

		const comments = page.getByTestId("canvas-comments");
		await expect(comments.getByText("Warmer tone here", { exact: true })).toBeVisible();
		await expect(comments.getByText("“Welcome to the preview”", { exact: true })).toBeVisible();
		await expect(page.getByText("1 comment not sent", { exact: true })).toBeVisible();
		await expect(designFrame(page).getByRole("button", { name: "Comment 1", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Comment", exact: true })).toBeFocused();

		await page.getByRole("button", { name: "Send to the agent", exact: true }).click();
		await expect.poll(() => sentTexts(page)).toHaveLength(1);
		const [text] = await sentTexts(page);
		expect(text).toContain("Please address these comments");
		expect(text).toContain('1. On `[data-mid="lede"]` ("Welcome to the preview"): Warmer tone here');
		await expect(comments.getByText("Warmer tone here", { exact: true })).toBeHidden();
		await expect(page.getByRole("button", { name: "Comment", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("several comments are discarded together, after a question", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const design = await createDesign(page, "Discard");
		for (const body of ["First remark", "Second remark"]) {
			await expectRpcOk(page, "canvas.comments.add", { designId: design.id, mid: "hero", body });
		}
		const footer = page.getByTestId("canvas-comments-footer");
		await expect(footer).toContainText("2 comments not sent");
		await footer.getByRole("button", { name: "Discard", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Discard the 2 comments?", exact: true });
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(page.getByText("First remark", { exact: true })).toBeVisible();
		await footer.getByRole("button", { name: "Discard", exact: true }).click();
		await question.getByRole("button", { name: "Discard the comments", exact: true }).click();
		await expect(footer).toBeHidden();
		await expect(page.getByRole("button", { name: "Comment", exact: true })).toBeFocused();
		const left = await expectRpcOk(page, "canvas.comments.list", { designId: design.id });
		expect(left.payload.comments).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("comments that could not be sent stay, and a phone says why", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const design = await createDesign(page, "Not sent");
		await expectRpcOk(page, "canvas.comments.add", { designId: design.id, mid: "hero", body: "Keep this" });
		const send = page.getByRole("button", { name: "Send to the agent", exact: true });
		await expect(send).toBeVisible();
		const stopFailing = await failRpc(page, "chat.send", "no model is configured");
		await send.click();
		await expect(page.getByTestId("toast")).toContainText("no model is configured");
		await expect(pane(page).getByText("Keep this", { exact: true })).toBeVisible();

		await stopFailing();
		await captureChatSends(page);
		await send.click();
		await expect(page.getByTestId("toast").filter({ hasText: "Comment sent to the agent" })).toBeVisible();
		await expect(pane(page).getByText("Keep this", { exact: true })).toBeHidden();
	});

	test("a design that cannot be opened says so and can be asked again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const stopFailing = await failRpc(page, "canvas.get", "the design could not be read");
		await createDesign(page, "Unreadable");
		const alert = pane(page).getByRole("alert");
		await expect(alert).toContainText("Could not open this design");
		await expect(alert).toContainText("the design could not be read");
		await expect(pane(page).getByText("Loading…", { exact: true })).toBeHidden();
		const retry = alert.getByRole("button", { name: "Retry", exact: true });
		await retry.press("Enter");
		await expect(retry).toBeFocused();
		await stopFailing();
		await retry.press("Enter");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await expect(alert).toBeHidden();
		await expect(pane(page).getByRole("combobox", { name: "Version", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a design that could not be opened stays in its chat", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Shown first");
		await expect(page.getByTestId("canvas-title")).toHaveText("Shown first");
		await failRpc(page, "canvas.get", "the design could not be read");
		await createDesign(page, "Unreadable elsewhere");
		await expect(pane(page).getByRole("alert")).toContainText("Could not open this design");
		await createSession(page);
		await expect(pane(page)).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("Escape leaves the picking mode without stopping the agent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Cancel");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await startAgent(page, "run-canvas-pick");
		const aborts = await countAborts(page);
		const select = page.getByRole("button", { name: "Select", exact: true });
		await select.click();
		await expect(select).toHaveAttribute("aria-pressed", "true");
		await page.keyboard.press("Escape");
		await expect(select).toHaveAttribute("aria-pressed", "false");
		expect(await aborts()).toBe(0);

		await select.click();
		await pane(page).getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(select).toHaveAttribute("aria-pressed", "false");
		await expect(select).toBeFocused();

		// Where nothing says that an element is being picked, the key is for the chat.
		await select.click();
		await page.getByRole("tab", { name: /Artifacts/ }).click();
		await page.keyboard.press("Escape");
		await expect.poll(aborts).toBe(1);
		await page.getByRole("tab", { name: "Cancel", exact: true }).click();
		await expect(select).toHaveAttribute("aria-pressed", "true");
		expect(pageErrors).toEqual([]);
	});

	test("after a change of chat, Escape is for the new one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Left behind");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Select", exact: true }).click();
		await createSession(page);
		await expect(pane(page)).toBeHidden();
		await startAgent(page, "run-canvas-other-chat");
		const aborts = await countAborts(page);
		await page.keyboard.press("Escape");
		await expect.poll(aborts).toBe(1);
		expect(pageErrors).toEqual([]);
	});

	test("Escape closes the menu of the message before it stops picking", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Menu first");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		const select = page.getByRole("button", { name: "Select", exact: true });
		await select.click();
		const message = page.locator("#chatInput");
		await message.fill("/");
		const command = page.getByRole("option", { name: /^\/mode / });
		await expect(command).toBeVisible();
		await message.press("Escape");
		await expect(command).toBeHidden();
		await expect(select).toHaveAttribute("aria-pressed", "true");
		await message.press("Escape");
		await expect(select).toHaveAttribute("aria-pressed", "false");
		expect(pageErrors).toEqual([]);
	});

	test("on a phone, a picked element leads back to the message it goes with", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await createDesign(page, "Pick on a phone");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Select", exact: true }).click();
		await expect(pane(page).getByText("Tap an element in the preview to attach it to your message.")).toBeVisible();
		await designFrame(page).getByText("Hello canvas", { exact: true }).click();
		await expect(pane(page)).toBeHidden();
		const chips = page.getByRole("list", { name: "Elements attached to your message", exact: true });
		await expect(chips.getByText("Hello canvas", { exact: true })).toBeVisible();
		await page.getByTestId("canvas-toggle").click();
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("on a phone, a new version does not cover the message being written", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		const design = await createDesign(page, "Written over");
		await page.getByRole("button", { name: "Select", exact: true }).click();
		await designFrame(page).getByText("Hello canvas", { exact: true }).click();
		const message = page.locator("#chatInput");
		await expect(message).toBeFocused();
		await message.pressSequentially("Make this ");
		await newVersion(page, design, 2);
		await createDesign(page, "Another one");
		await expect(page.getByTestId("canvas-toggle")).toBeVisible();
		await expect(pane(page)).toBeHidden();
		await message.pressSequentially("bigger");
		await expect(message).toHaveValue("Make this bigger");

		// Once it is sent, the pane follows the agent again.
		await captureChatSends(page);
		await message.press("Enter");
		await expect.poll(() => sentTexts(page)).toHaveLength(1);
		await newVersion(page, design, 3);
		await expect(pane(page)).toBeVisible();
		await expect(message).not.toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a comment being written survives another tab and another design", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Half written");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Comment", exact: true }).click();
		await designFrame(page).getByText("Welcome to the preview", { exact: true }).click();
		const body = page.getByRole("textbox", { name: /^Comment on the paragraph/ });
		await expect(body).toBeFocused();
		await body.pressSequentially("half a comment");
		await page.getByRole("tab", { name: /Artifacts/ }).click();
		await expect(body).toBeHidden();
		const preview = page.getByRole("tab", { name: "Half written", exact: true });
		await preview.click();
		await expect(body).toHaveValue("half a comment");
		await expect(preview).toBeFocused();

		const other = `Made meanwhile ${Date.now()}`;
		await createDesign(page, other);
		await pane(page).getByRole("button", { name: "Designs of this session", exact: true }).click();
		await expect(page.getByRole("menuitemradio", { name: other, exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(body).toHaveValue("half a comment");
		expect(pageErrors).toEqual([]);
	});

	test("a comment can be copied, and its place shown in the preview", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const design = await createDesign(page, "To copy");
		await expectRpcOk(page, "canvas.comments.add", {
			designId: design.id,
			mid: "lede",
			elementText: "Welcome to the preview",
			body: "Warmer please",
		});
		await page.getByTestId("canvas-comments").getByText("Warmer please", { exact: true }).click({ clickCount: 3 });
		expect((await page.evaluate(() => getSelection().toString())).trim()).toBe("Warmer please");
		const frame = designFrame(page).locator("body");
		await expect(frame.getByRole("button", { name: "Comment 1", exact: true })).toBeVisible();
		const dashed = () =>
			frame.evaluate((body) =>
				[...body.querySelectorAll("[data-antre-bridge]")]
					.filter((box) => box.style.borderStyle === "dashed" && box.style.display === "block")
					.map((box) => Math.round(box.getBoundingClientRect().top)),
			);
		expect(await dashed()).toEqual([]);
		await page.getByRole("button", { name: "“Welcome to the preview” · Show comment 1 in the preview" }).click();
		await expect.poll(dashed).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("the comments speak French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => localStorage.setItem("antre-locale", "fr"));
		await page.reload();
		await waitForWsConnected(page);
		const design = await createDesign(page, "Page d’accueil");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Commenter", exact: true }).click();
		await designFrame(page).getByText("Hello canvas", { exact: true }).click();
		await expect(
			page.getByRole("textbox", { name: "Commentaire sur le titre «\u00a0Hello canvas\u00a0»", exact: true }),
		).toBeFocused();
		await page.keyboard.press("Escape");
		await expectRpcOk(page, "canvas.comments.add", { designId: design.id, mid: "hero", body: "Plus court" });
		await expect(page.getByTestId("canvas-comments-footer")).toContainText("1 commentaire non envoyé");
		expect(pageErrors).toEqual([]);
	});

	test("Escape drops a comment without stopping the agent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createDesign(page, "Escape");
		await expect(designFrame(page).getByText("Hello canvas", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Comment", exact: true }).click();
		await designFrame(page).getByText("Welcome to the preview", { exact: true }).click();
		const body = page.getByRole("textbox", { name: /^Comment on the paragraph/ });
		await expect(body).toBeFocused();
		await startAgent(page, "run-canvas-escape");
		const aborts = await countAborts(page);

		await body.press("Escape");
		await expect(body).toBeHidden();
		await expect(page.getByRole("button", { name: "Comment", exact: true })).toBeFocused();
		expect(await aborts()).toBe(0);

		// The next one is for the chat again.
		await page.keyboard.press("Escape");
		await expect.poll(aborts).toBe(1);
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
		const comments = page.getByRole("list", { name: "2 comments not sent", exact: true });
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
			.getByRole("radiogroup", { name: "Screen size", exact: true })
			.getByRole("radio", { name: "Phone (390 px)", exact: true })
			.click();
		await expect
			.poll(async () => Math.round((await page.getByTestId("canvas-frame").boundingBox())?.width ?? 0))
			.toBe(390);

		// Wider than the pane: the page has its width, and is drawn smaller.
		await page.getByRole("radio", { name: "Tablet (768 px)", exact: true }).click();
		const inner = () =>
			designFrame(page)
				.locator("html")
				.evaluate(() => window.innerWidth);
		await expect.poll(inner).toBe(768);
		const shown = (await page.getByTestId("canvas-frame").boundingBox()).width;
		expect(shown).toBeLessThan((await pane(page).boundingBox()).width);
		await expect(page.getByTestId("canvas-scale")).toContainText(`${Math.round((shown / 768) * 100)}%`);
		await page.getByRole("radio", { name: "Full width", exact: true }).click();
		await expect(page.getByTestId("canvas-scale")).toBeHidden();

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
		const preview = page.getByRole("button", { name: "Show here", exact: true });
		await preview.click();
		const frame = page.getByTestId("artifact-frame");
		await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
		await expect(
			page.frameLocator('[data-testid="artifact-frame"]').getByText("Snippet from the agent", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Hide", exact: true }).click();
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
