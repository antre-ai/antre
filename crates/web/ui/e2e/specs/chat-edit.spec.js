const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

/**
 * Answer the listed RPC methods locally and record their params in
 * `window.__rpcCalls`. A response can be an object, or an array consumed
 * one entry per call (the last entry repeats).
 */
async function mockRpcs(page, responses) {
	await page.evaluate((table) => {
		window.__rpcCalls = [];
		window.__rpcTable = table;
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (!window.__rpcOriginalSend) window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const entry = window.__rpcTable[parsed?.method];
			if (entry === undefined) return window.__rpcOriginalSend(raw);
			window.__rpcCalls.push({ method: parsed.method, params: parsed.params });
			const payload = Array.isArray(entry) ? (entry.length > 1 ? entry.shift() : entry[0]) : entry;
			const resolve = state.pending?.[parsed.id];
			if (typeof resolve === "function") {
				delete state.pending[parsed.id];
				resolve({ ok: true, payload });
			}
		};
	}, responses);
}

async function rpcCalls(page, method) {
	return page.evaluate((m) => (window.__rpcCalls || []).filter((c) => c.method === m).map((c) => c.params), method);
}

const HISTORY = [
	{ role: "user", content: "first question", historyIndex: 0, run_id: "r1" },
	{ role: "assistant", content: "first answer", historyIndex: 1, run_id: "r1", model: "m", provider: "p" },
	{ role: "user", content: "second question", historyIndex: 2, run_id: "r2" },
	{ role: "assistant", content: "second answer", historyIndex: 3, run_id: "r2", model: "m", provider: "p" },
];

const POINTS = [
	{ index: 0, text: "first question", hasAttachments: false, runIds: ["r1"] },
	{ index: 2, text: "second question", hasAttachments: false, runIds: ["r2"] },
];

function switchPayload(key, history) {
	return { entry: { key, label: key, messageCount: history.length }, history, replying: false };
}

async function loadHistory(page, history = HISTORY, key = "main") {
	await page.evaluate((k) => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.(k), key);
	await mockRpcs(page, { "sessions.switch": switchPayload(key, history) });
	await page.evaluate((k) => window.__antre_modules.sessions.switchSession(k), key);
	await expect(page.locator("#messages .msg.user")).toHaveCount(history.filter((m) => m.role === "user").length);
}

test.describe("Edit an earlier message, regenerate", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test.afterEach(async ({ page }) => {
		await page.evaluate(() => {
			const ws = window.__antre_modules?.state?.ws;
			if (ws && window.__rpcOriginalSend) ws.send = window.__rpcOriginalSend;
		});
	});

	async function openEdit(page, text) {
		const message = page.locator("#messages .msg.user").filter({ hasText: text });
		await message.hover();
		await message.getByRole("button", { name: "Edit message", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Edit message", exact: true });
		await expect(dialog).toBeVisible();
		return dialog;
	}

	test("editing goes back to before the message and puts its text in the composer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": { points: POINTS },
			"sessions.truncate": { messageCount: 2, removed: 2 },
			"sessions.switch": switchPayload("main", HISTORY.slice(0, 2)),
		});
		const dialog = await openEdit(page, "second question");
		await expect(dialog.locator(".edit-quote")).toHaveText("second question");
		await expect(dialog.getByRole("radio", { name: /^Conversation and code/ })).toBeChecked();
		await dialog.getByRole("radio", { name: /^Conversation only/ }).check();
		await dialog.getByRole("button", { name: "Edit message", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([{ key: "main", keep: 2, files: "keep" }]);
		expect(await rpcCalls(page, "checkpoints.restore")).toEqual([]);
		expect(await rpcCalls(page, "sessions.fork")).toEqual([]);
		await expect(page.locator("#chatInput")).toHaveValue("second question");
		await expect(page.locator("#chatInput")).toBeFocused();
		await expect(page.locator("#messages .msg.user")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("editing can undo the file changes of the turns it drops", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": { points: POINTS },
			"sessions.truncate": {
				messageCount: 0,
				removed: 4,
				files: { restored: 3, paths: ["/repo/a.rs"], errors: [], missingSnapshot: false },
			},
			"sessions.switch": switchPayload("main", []),
		});
		const dialog = await openEdit(page, "first question");
		await dialog.getByRole("button", { name: "Edit message", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(await rpcCalls(page, "checkpoints.restore")).toEqual([]);
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([{ key: "main", keep: 0, files: "restore" }]);
		await expect(
			page.getByText("Went back to the message and undid 3 file checkpoints", { exact: true }),
		).toBeVisible();
		await expect(page.locator("#chatInput")).toHaveValue("first question");
		expect(pageErrors).toEqual([]);
	});

	test("code only undoes the file changes and keeps the conversation", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": { points: POINTS },
			"checkpoints.restore": { restored: 2, paths: ["/repo/a.rs"], errors: [] },
		});
		const dialog = await openEdit(page, "first question");
		await dialog.getByRole("radio", { name: /^Code only/ }).check();
		await dialog.getByRole("button", { name: "Undo the file changes", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(await rpcCalls(page, "checkpoints.restore")).toEqual([{ sessionKey: "main", runIds: ["r1", "r2"] }]);
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([]);
		await expect(page.getByText("Undid 2 file checkpoints", { exact: true })).toBeVisible();
		await expect(page.locator("#messages .msg.user")).toHaveCount(2);
		await expect(page.locator("#chatInput")).toHaveValue("");
		expect(pageErrors).toEqual([]);
	});

	test("sending the edited text continues the same session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": { points: POINTS },
			"sessions.truncate": { messageCount: 2, removed: 2 },
			"sessions.switch": switchPayload("main", HISTORY.slice(0, 2)),
			"chat.send": { runId: "run-edit" },
		});
		const dialog = await openEdit(page, "second question");
		await dialog.getByRole("radio", { name: /^Conversation only/ }).check();
		await dialog.getByRole("button", { name: "Edit message", exact: true }).click();
		await expect(page.locator("#chatInput")).toHaveValue("second question");
		await page.locator("#chatInput").fill("second question, rephrased");
		await page.locator("#chatInput").press("Enter");
		await expect.poll(() => rpcCalls(page, "chat.send")).toHaveLength(1);
		const [send] = await rpcCalls(page, "chat.send");
		expect(send.text).toBe("second question, rephrased");
		expect(send._session_key).toBe("main");
		expect(await rpcCalls(page, "sessions.fork")).toEqual([]);
		await expect(page.locator("#messages .msg.user")).toHaveText(["first question", "second question, rephrased"]);
		expect(pageErrors).toEqual([]);
	});

	test("a message without later file changes offers no file undo", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": {
				points: [
					{ index: 0, text: "first question", hasAttachments: false, runIds: [] },
					{ index: 2, text: "second question", hasAttachments: true, runIds: [] },
				],
			},
		});
		const dialog = await openEdit(page, "second question");
		await expect(dialog.getByRole("radio", { name: /^Conversation only/ })).toBeChecked();
		await expect(dialog.getByRole("radio", { name: /^Conversation and code/ })).toBeDisabled();
		await expect(dialog.getByRole("radio", { name: /^Code only/ })).toBeDisabled();
		await expect(dialog.getByText("No file changes after this message", { exact: true })).toBeVisible();
		await expect(dialog.getByText("Its attachments are not put back.", { exact: true })).toBeVisible();
		await dialog.getByRole("button", { name: "Close", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the message menu has one Edit action and no separate rewind", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, { "sessions.rewind_points": { points: POINTS } });
		const message = page.locator("#messages .msg.user").filter({ hasText: "first question" });
		await message.hover();
		await expect(message.getByRole("button", { name: "Rewind", exact: true })).toHaveCount(0);
		await message.getByRole("button", { name: "More actions", exact: true }).click();
		const menu = page.getByRole("menu");
		await expect(menu.getByRole("menuitem")).toHaveText(["Copy", "Edit message", "Fork from here"]);
		await menu.getByRole("menuitem", { name: "Edit message" }).click();
		await expect(page.getByRole("dialog", { name: "Edit message", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("regenerate drops the last reply and asks again with the same message", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": { points: POINTS },
			"sessions.truncate": { messageCount: 2, removed: 2 },
			"sessions.switch": switchPayload("main", HISTORY.slice(0, 2)),
			"chat.send": { runId: "run-regen" },
		});
		const last = page.locator("#messages .msg.assistant").filter({ hasText: "second answer" });
		await last.hover();
		await last.locator('.msg-action-btn[title="Retry"]').click();
		await page.getByRole("button", { name: "Regenerate", exact: true }).click();
		await expect.poll(() => rpcCalls(page, "chat.send")).toHaveLength(1);
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([{ key: "main", keep: 2, files: "keep" }]);
		const [send] = await rpcCalls(page, "chat.send");
		expect(send.text).toBe("second question");
		await expect(page.locator("#messages .msg.user")).toHaveCount(2);
		await expect(page.locator("#messages .msg.assistant").filter({ hasText: "second answer" })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("Esc Esc picks an earlier message to edit", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, { "sessions.rewind_points": { points: POINTS } });
		// Both presses in one task: separate key presses can drift past the
		// double-press window on a loaded machine.
		await page.locator("#chatInput").evaluate((input) => {
			for (let i = 0; i < 2; i++) {
				input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			}
		});
		const picker = page.getByRole("dialog", { name: "Edit an earlier message", exact: true });
		await expect(picker).toBeVisible();
		await expect(picker.locator(".edit-turn")).toHaveCount(2);
		await expect(picker.locator(".edit-turn").first()).toContainText("second question");
		await picker.locator(".edit-turn").first().click();
		const dialog = page.getByRole("dialog", { name: "Edit message", exact: true });
		await expect(dialog.getByRole("button", { name: "Edit message", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("phone layout shows the edit action and dialog", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await loadHistory(page);
		await mockRpcs(page, { "sessions.rewind_points": { points: POINTS } });
		const dialog = await openEdit(page, "second question");
		await expect(dialog.getByRole("button", { name: "Edit message", exact: true })).toBeInViewport();
		await expect(dialog.getByRole("radio", { name: /^Code only/ })).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});
});
