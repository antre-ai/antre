const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../mock-rpc");

const QUESTION = { role: "user", content: "why is it slow?", historyIndex: 0, run_id: "r1" };

async function openChat(page, history, answers = {}) {
	const errors = watchPageErrors(page);
	const rpc = await mockRpcs(page, {
		"sessions.switch": ({ key }) => ({
			entry: { key, label: key === "main" ? "main" : "Other", messageCount: history.length },
			history: key === "main" ? history : [],
			historyOmitted: false,
			replying: false,
		}),
		...answers,
	});
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
	return { errors, rpc };
}

const attach = (page, name) =>
	page
		.getByLabel("Files to attach", { exact: true })
		.setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from("notes") });
const files = (page) => page.getByRole("list", { name: "Attached files", exact: true });

test.describe("What a chat keeps", () => {
	test("files wait in the session they were added in", async ({ page }) => {
		const { errors } = await openChat(page, []);
		const openSession = async (key) => {
			await page.evaluate((next) => window.__antre_modules.sessions.switchSession(next), key);
			await waitForChatSessionReady(page);
		};
		await attach(page, "main.txt");
		await expect(files(page)).toContainText("main.txt");
		await openSession("session:other");
		await expect(files(page)).toHaveCount(0);
		await attach(page, "other.txt");
		await expect(files(page)).toContainText("other.txt");
		await expect(files(page)).not.toContainText("main.txt");
		await openSession("main");
		await expect(files(page)).toContainText("main.txt");
		await expect(files(page)).not.toContainText("other.txt");
		expect(errors).toEqual([]);
	});

	test("/context answers at once, and the files stay for the next message", async ({ page }) => {
		const { errors, rpc } = await openChat(page, []);
		await attach(page, "notes.txt");
		const asked = rpc.count("chat.context");
		await page.locator("#chatInput").fill("/context");
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await expect.poll(() => rpc.count("chat.context")).toBeGreaterThan(asked);
		await expect(page.locator("#chatInput")).toHaveValue("");
		await expect(files(page)).toContainText("notes.txt");
		expect(rpc.count("chat.send")).toBe(0);
		expect(errors).toEqual([]);
	});

	test("the thinking time and the interruption of a reply are still there after a reload", async ({ page }) => {
		const { errors } = await openChat(page, [
			QUESTION,
			{
				role: "assistant",
				content: "Because of",
				reasoning: "Let me look at the index.",
				reasoningMs: 12_000,
				interrupted: true,
				historyIndex: 1,
				run_id: "r1",
			},
		]);
		const thread = page.locator("#messages");
		await expect(thread.getByText("Thought for 12s")).toBeVisible();
		await expect(thread.getByText("Interrupted", { exact: true })).toBeVisible();
		expect(errors).toEqual([]);
	});
});

test.describe("A reply that failed", () => {
	const fail = (rpc, error) =>
		rpc.emit("chat", { sessionKey: "main", state: "error", runId: "r1", message: error.detail, error });

	test("can be asked again from its error", async ({ page }) => {
		const { errors, rpc } = await openChat(page, [QUESTION], {
			"sessions.rewind_points": {
				points: [{ index: 0, text: QUESTION.content, hasAttachments: false, runIds: ["r1"], filesChanged: false }],
			},
			"sessions.truncate": {},
			"chat.send": { runId: "r2" },
		});
		fail(rpc, { type: "server_error", title: "The provider failed", detail: "Internal error" });
		const notice = page.getByTestId("thread-error");
		await expect(notice.getByRole("button", { name: "See the account", exact: true })).toHaveCount(0);
		await notice.getByRole("button", { name: "Retry", exact: true }).click();
		await expect.poll(() => rpc.params("chat.send").map(({ text }) => text)).toEqual([QUESTION.content]);
		await expect(notice).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("tries an account held back by its limit again, before the reset", async ({ page }) => {
		const { errors, rpc } = await openChat(page, [QUESTION], {
			"sessions.rewind_points": {
				points: [{ index: 0, text: QUESTION.content, hasAttachments: false, runIds: ["r1"], filesChanged: false }],
			},
			"sessions.truncate": {},
			"providers.accounts.clear_limits": { ok: true, account: "acc_work" },
			"chat.send": { runId: "r2" },
		});
		fail(rpc, {
			type: "quota_exhausted",
			title: "Quota used up",
			detail: 'zai-code account "Work" is limited: weekly limit',
			provider: "zai-code",
			account: { id: "acc_work", slug: "work", label: "Work" },
			resetsAt: Date.now() + 2 * 86_400_000,
		});
		await page.getByTestId("thread-error").getByRole("button", { name: "Retry", exact: true }).click();
		await expect.poll(() => rpc.params("chat.send").map(({ text }) => text)).toEqual([QUESTION.content]);
		const order = rpc.calls
			.map(({ method }) => method)
			.filter((method) => method === "providers.accounts.clear_limits" || method === "chat.send");
		expect(order).toEqual(["providers.accounts.clear_limits", "chat.send"]);
		expect(rpc.params("providers.accounts.clear_limits")).toEqual([{ provider: "zai-code", id: "acc_work" }]);
		expect(errors).toEqual([]);
	});

	test("waiting for a quota can be cut short", async ({ page }) => {
		const { errors, rpc } = await openChat(page, [QUESTION], {
			"chat.retry_quota_wait": { retrying: true },
		});
		const at = Date.now() + 3_600_000;
		rpc.emit("chat", {
			sessionKey: "main",
			state: "quota_wait",
			provider: "zai-code",
			resetsAt: at,
			nextAttemptAt: at,
			reasons: [],
		});
		const status = page.getByTestId("quota-wait-status");
		await status.getByRole("button", { name: "Try now", exact: true }).click();
		await expect.poll(() => rpc.params("chat.retry_quota_wait")).toEqual([{ sessionKey: "main" }]);
		// The server sends the run again: the wait ends with the reply it starts.
		rpc.emit("chat", { sessionKey: "main", state: "thinking", runId: "r2" });
		await expect(status).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("leads to the account when its key was refused", async ({ page }) => {
		const { errors, rpc } = await openChat(page, [QUESTION]);
		fail(rpc, { type: "auth_error", title: "Invalid key", detail: "The key was refused", provider: "openai" });
		await page.getByTestId("thread-error").getByRole("button", { name: "See the account", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/providers$/);
		expect(errors).toEqual([]);
	});
});

test.describe("Messages of the app", () => {
	test("F8 reaches the undo of the last one", async ({ page }) => {
		const { errors } = await openChat(page, []);
		await page.evaluate(() => {
			window.__undone = 0;
			const { showToast } = window.__antre_modules.ui;
			showToast("Session deleted", "info", { action: { label: "Undo", onClick: () => (window.__undone += 1) } });
		});
		const undo = page.getByTestId("toast").getByRole("button", { name: "Undo", exact: true });
		await expect(undo).toBeVisible();
		await page.locator("#chatInput").focus();
		await page.keyboard.press("F8");
		await expect(undo).toBeFocused();
		await page.keyboard.press("Enter");
		expect(await page.evaluate(() => window.__undone)).toBe(1);
		expect(errors).toEqual([]);
	});
});
