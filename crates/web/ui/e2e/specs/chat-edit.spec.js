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
 * `window.__rpcCalls`. A response can be an object, `{ __error }` for a
 * refusal, `{ __release: true }` to hold the answer, or an array consumed one
 * entry per call (the last entry repeats).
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
			if (typeof resolve !== "function") return;
			delete state.pending[parsed.id];
			const error = payload?.__error;
			const answer = () => resolve({ ok: !error, payload, error });
			// `__release`: the answer waits until the test sets window.__rpcRelease[method].
			if (!payload?.__release) return answer();
			const wait = setInterval(() => {
				if (!window.__rpcRelease?.[parsed.method]) return;
				clearInterval(wait);
				answer();
			}, 20);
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
	{
		index: 0,
		text: "first question",
		hasAttachments: false,
		runIds: ["r1"],
		filesChanged: true,
		createdAt: 100,
		usersAfter: 1,
	},
	{
		index: 2,
		text: "second question",
		hasAttachments: false,
		runIds: ["r2"],
		filesChanged: true,
		createdAt: 300,
		usersAfter: 0,
	},
];

const POINTS_WITHOUT_FILES = [
	{ index: 0, text: "first question", hasAttachments: false, runIds: ["r1"], filesChanged: false, usersAfter: 1 },
	{ index: 2, text: "second question", hasAttachments: true, runIds: ["r2"], filesChanged: false, usersAfter: 0 },
];

/** What `sessions.truncate` is asked to check at the message it cuts before. */
const EXPECT_SECOND = { role: "user", createdAt: 300 };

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

	function messageGroup(page, text) {
		return page.locator("#messages .msg-user-group").filter({ hasText: text });
	}

	function editButton(page, text) {
		return messageGroup(page, text).getByRole("button", { name: "Edit the message", exact: true });
	}

	async function openEdit(page, text) {
		await editButton(page, text).click();
		const dialog = page.getByRole("dialog", { name: "Edit the message", exact: true });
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
		await expect(dialog.locator(".rewind-quote")).toHaveText("“second question”");
		await expect(dialog.getByRole("radio", { name: /^Conversation and files/ })).toBeChecked();
		await dialog.getByRole("radio", { name: /^Conversation only/ }).check();
		await dialog.getByRole("button", { name: "Edit the message", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([
			{ key: "main", keep: 2, files: "keep", expect: EXPECT_SECOND },
		]);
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
		await dialog.getByRole("button", { name: "Edit the message", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(await rpcCalls(page, "checkpoints.restore")).toEqual([]);
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([
			{ key: "main", keep: 0, files: "restore", expect: { role: "user", createdAt: 100 } },
		]);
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
		await dialog.getByRole("radio", { name: /^Files only/ }).check();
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
		await dialog.getByRole("button", { name: "Edit the message", exact: true }).click();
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

	test("without file changes since, editing goes straight to the composer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": { points: POINTS_WITHOUT_FILES },
			"sessions.truncate": { messageCount: 2, removed: 2 },
			"sessions.switch": switchPayload("main", HISTORY.slice(0, 2)),
		});
		await editButton(page, "second question").click();
		await expect(page.locator("#chatInput")).toHaveValue("second question");
		await expect(page.getByRole("dialog")).toHaveCount(0);
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([
			{ key: "main", keep: 2, files: "keep", expect: { role: "user" } },
		]);
		await expect(page.getByText("The attachments of the message were not put back", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the picker offers no file undo for a turn without file changes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, { "sessions.rewind_points": { points: POINTS_WITHOUT_FILES } });
		await page.locator("#chatInput").evaluate((input) => {
			for (let i = 0; i < 2; i++) {
				input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			}
		});
		const picker = page.getByRole("dialog", { name: "Edit an earlier message", exact: true });
		await expect(picker.getByText("No file changed since", { exact: true })).toHaveCount(2);
		await picker.locator(".rewind-turn").first().click();
		const dialog = page.getByRole("dialog", { name: "Edit the message", exact: true });
		await expect(dialog.getByRole("radio", { name: /^Conversation only/ })).toBeChecked();
		await expect(dialog.getByRole("radio", { name: /^Conversation and files/ })).toBeDisabled();
		await expect(dialog.getByRole("radio", { name: /^Files only/ })).toBeDisabled();
		await expect(dialog.getByText("No file changes after this message", { exact: true })).toBeVisible();
		await expect(
			dialog.getByText("Its attachments are not put back in the message box.", { exact: true }),
		).toBeVisible();
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("message actions are icon buttons under the bubble, always visible, with no menu", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, { "sessions.rewind_points": { points: POINTS } });
		await page.mouse.move(0, 0);
		const group = messageGroup(page, "first question");
		const actions = group.getByTestId("message-actions").getByRole("button");
		await expect(actions).toHaveCount(3);
		for (const [index, name] of ["Copy", "Edit the message", "Fork from here"].entries()) {
			await expect(actions.nth(index)).toHaveAttribute("aria-label", name);
			await expect(actions.nth(index)).toBeVisible();
			// Before the mouse comes: it must not be what shows them.
			expect(await actions.nth(index).evaluate((el) => getComputedStyle(el.parentElement).opacity)).toBe("1");
		}
		await actions.first().hover();
		await expect(page.getByRole("tooltip")).toHaveText("Copy");
		const bubble = await group.locator(".msg.user").boundingBox();
		const bar = await group.getByTestId("message-actions").boundingBox();
		expect(bar.y).toBeGreaterThanOrEqual(bubble.y + bubble.height - 1);
		await expect(group.getByRole("button", { name: "More actions", exact: true })).toHaveCount(0);
		const reply = page.locator("#messages .msg.assistant").filter({ hasText: "second answer" });
		await expect(reply.getByRole("button", { name: "Copy as Markdown", exact: true })).toBeVisible();
		await expect(reply.getByRole("button", { name: "More actions", exact: true })).toHaveCount(0);
		await actions.nth(1).click();
		await expect(page.getByRole("dialog", { name: "Edit the message", exact: true })).toBeVisible();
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
		await last.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByRole("menuitem", { name: "Regenerate", exact: true }).click();
		await expect.poll(() => rpcCalls(page, "chat.send")).toHaveLength(1);
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([
			{ key: "main", keep: 2, files: "keep", expect: { ...EXPECT_SECOND, usersAfter: 0 } },
		]);
		const [send] = await rpcCalls(page, "chat.send");
		expect(send.text).toBe("second question");
		await expect(page.locator("#messages .msg.user")).toHaveCount(2);
		await expect(page.locator("#messages .msg.assistant").filter({ hasText: "second answer" })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a second regenerate while the first one runs cuts nothing more", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": { points: POINTS },
			"sessions.truncate": { messageCount: 2, removed: 2, __release: true },
			"sessions.switch": switchPayload("main", HISTORY.slice(0, 2)),
			"chat.send": { runId: "run-regen" },
		});
		const last = page.locator("#messages .msg.assistant").filter({ hasText: "second answer" });
		const regenerate = async () => {
			await last.hover();
			await last.getByRole("button", { name: "Retry", exact: true }).click();
			await page.getByRole("menuitem", { name: "Regenerate", exact: true }).click();
		};
		await regenerate();
		await expect.poll(() => rpcCalls(page, "sessions.truncate")).toHaveLength(1);
		await regenerate();
		await expect(page.getByText("The conversation is still being rewound", { exact: false })).toBeVisible();
		await page.evaluate(() => {
			window.__rpcRelease = { "sessions.truncate": true };
		});
		await expect.poll(() => rpcCalls(page, "chat.send")).toHaveLength(1);
		expect(await rpcCalls(page, "sessions.truncate")).toHaveLength(1);
		expect(await rpcCalls(page, "sessions.rewind_points")).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("a message whose saved place is unknown is not edited from a guess", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await loadHistory(page);
		// The server's user messages sit elsewhere than the page's history
		// indexes say: matching by rank would cut at "much later question".
		await mockRpcs(page, {
			"sessions.rewind_points": {
				points: [
					{ index: 0, text: "first question", hasAttachments: false, runIds: ["r1"], usersAfter: 1 },
					{ index: 9, text: "much later question", hasAttachments: false, runIds: ["r9"], usersAfter: 0 },
				],
			},
			"sessions.truncate": { messageCount: 9, removed: 1 },
		});
		await editButton(page, "second question").click();
		await expect(page.getByText("This message is not in the saved history yet", { exact: false })).toBeVisible();
		expect(await rpcCalls(page, "sessions.truncate")).toEqual([]);
		await expect(page.locator("#messages .msg.user")).toHaveCount(2);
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
		await expect(picker.locator(".rewind-turn")).toHaveCount(2);
		await expect(picker.locator(".rewind-turn").first()).toContainText("second question");
		await picker.locator(".rewind-turn").first().click();
		const dialog = page.getByRole("dialog", { name: "Edit the message", exact: true });
		await expect(dialog.getByRole("button", { name: "Edit the message", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a refusal is said beside the buttons, in view on a short screen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 500 });
		await loadHistory(page);
		await mockRpcs(page, {
			"sessions.rewind_points": { points: POINTS },
			"sessions.truncate": { __error: { code: "INTERNAL", message: "the disk is full" } },
		});
		const dialog = await openEdit(page, "second question");
		await dialog.getByRole("button", { name: "Edit the message", exact: true }).click();
		const refusal = dialog.getByRole("alert").filter({ hasText: "Could not go back to this message" });
		await expect(refusal).toContainText("the disk is full");
		await expect(refusal).toBeInViewport({ ratio: 1 });
		await expect(dialog.getByRole("button", { name: "Edit the message", exact: true })).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});

	test("phone layout shows the edit action and dialog", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await loadHistory(page);
		await mockRpcs(page, { "sessions.rewind_points": { points: POINTS } });
		const dialog = await openEdit(page, "second question");
		await expect(dialog.getByRole("button", { name: "Edit the message", exact: true })).toBeInViewport();
		await expect(dialog.getByRole("radio", { name: /^Files only/ })).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});
});
