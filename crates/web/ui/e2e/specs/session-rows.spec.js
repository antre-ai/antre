const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

function sessionRow(page, key) {
	return page.locator(`#sessionList .session-item[data-session-key="${key}"]`);
}

/** Goes through the gateway's broadcast, so the server-side row tracking sees it too. */
async function chatEvent(page, sessionKey, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey, ...payload } });
}

async function serverRow(page, key) {
	const res = await sendRpcFromPage(page, "sessions.rows", {});
	return res?.payload?.rows?.[key] || null;
}

test.describe("Sidebar session rows", () => {
	const created = [];

	async function newSession(page, name) {
		const key = `session:rows-${name}-${Date.now()}`;
		await expectRpcOk(page, "sessions.resolve", { key });
		await expectRpcOk(page, "sessions.patch", { key, label: `Rows ${name}` });
		created.push(key);
		await expect(sessionRow(page, key)).toBeVisible();
		return key;
	}

	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test.afterEach(async ({ page }) => {
		for (const key of created.splice(0)) {
			await sendRpcFromPage(page, "sessions.delete", { key, force: true });
		}
	});

	test("a session of a channel says which service it comes from, whatever the service", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		for (const [type, name] of [
			["telegram", "Telegram"],
			["whatsapp", "WhatsApp"],
			["telephony", "Phone"],
		]) {
			const key = `${type}:rows-bot:${Date.now()}`;
			created.push(key);
			await expectRpcOk(page, "sessions.resolve", { key });
			const origin = sessionRow(page, key).getByRole("img", { name: new RegExp(`\\b${name} session\\b`) });
			await expect(origin).toBeVisible();
		}
		expect(pageErrors).toEqual([]);
	});

	test("replies nobody watched count as unread until the session is opened", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const key = await newSession(page, "unread");
		const row = sessionRow(page, key);

		await chatEvent(page, key, { state: "final", text: "First answer" });
		await chatEvent(page, key, { state: "final", text: "Second answer" });
		// A turn that ends with nothing to read is not a reply to catch up on.
		await chatEvent(page, key, { state: "final", text: "" });

		await expect(row.getByText("2 unread replies", { exact: true })).toBeAttached();
		await expect(row.locator(".session-unread-count")).toContainText("2");
		await expect(row.getByRole("img", { name: "Unread", exact: true })).toBeVisible();
		await expect(row.locator(".session-time")).toHaveCount(0);
		await expect.poll(async () => (await serverRow(page, key))?.unreadReplies ?? 0).toBe(2);

		await row.click();
		await expect(page).toHaveURL(new RegExp(`/chats/${key.replace(/:/g, "/")}$`));
		await expect(row.locator(".session-unread-count")).toHaveCount(0);
		await expect(row.getByRole("img", { name: "Unread", exact: true })).toHaveCount(0);
		await expect.poll(async () => (await serverRow(page, key))?.unreadReplies ?? 0).toBe(0);

		// A reply to the session being looked at is read as it arrives.
		await chatEvent(page, key, { state: "final", text: "Read live" });
		await expect.poll(async () => (await serverRow(page, key))?.unreadReplies ?? 0).toBe(0);

		await page.reload();
		await waitForWsConnected(page);
		await expect(sessionRow(page, key).locator(".session-unread-count")).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("a failed turn shows its reason until a later turn succeeds", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const key = await newSession(page, "error");
		const row = sessionRow(page, key);

		await chatEvent(page, key, {
			state: "error",
			error: { title: "Rate limited by provider", detail: "Retry after 30 seconds\nmore detail" },
		});
		await expect(row.getByRole("img", { name: "Failed", exact: true })).toBeVisible();
		await expect(row.getByText("Failed: Rate limited by provider", { exact: true })).toBeVisible();
		await expect.poll(async () => (await serverRow(page, key))?.activity?.error).toBe("Rate limited by provider");

		// A failure without a reason says no more than that.
		await chatEvent(page, key, { state: "error" });
		await expect(row.getByText("Failed", { exact: true })).toBeVisible();

		// The next turn runs a tool: the spinner and the tool replace the error.
		await chatEvent(page, key, { state: "thinking" });
		await chatEvent(page, key, {
			state: "tool_call_start",
			toolName: "exec",
			arguments: { command: "cargo test -p antre-sessions" },
		});
		await expect(row.getByRole("img", { name: "Replying", exact: true })).toBeVisible();
		await expect(row.getByText("Failed: Rate limited by provider", { exact: true })).toHaveCount(0);
		await expect(row.getByText("Run cargo test -p antre-sessions", { exact: true })).toBeVisible();

		// The row names what the card of the call names: the server, not the program that starts it.
		await chatEvent(page, key, {
			state: "tool_call_start",
			toolName: "mcp_add",
			arguments: { name: "github", command: "npx", env: { TOKEN: "secret" } },
		});
		await expect(row.getByText("Add an MCP server github", { exact: true })).toBeVisible();
		await chatEvent(page, key, {
			state: "tool_call_start",
			toolName: "home_assistant",
			arguments: { operation: "turn_on", entity_id: "light.desk" },
		});
		await expect(row.getByText("Turn on light.desk", { exact: true })).toBeVisible();

		await chatEvent(page, key, { state: "tool_call_end", toolName: "exec" });
		await chatEvent(page, key, { state: "final", text: "All green" });
		await expect(row.getByRole("img", { name: "Replying", exact: true })).toHaveCount(0);
		await expect(row.getByRole("img", { name: "Failed", exact: true })).toHaveCount(0);
		await expect(row.locator(".session-line2")).toHaveCount(0);
		await expect
			.poll(async () => {
				const activity = (await serverRow(page, key))?.activity;
				return { running: activity?.running ?? false, error: activity?.error ?? null };
			})
			.toEqual({ running: false, error: null });

		await page.reload();
		await waitForWsConnected(page);
		await expect(sessionRow(page, key).getByRole("img", { name: "Failed", exact: true })).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("an aborted turn after a failure leaves no error behind", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const key = await newSession(page, "abort");
		const row = sessionRow(page, key);

		await chatEvent(page, key, { state: "error", error: "Context window exceeded" });
		await expect(row.getByText("Failed: Context window exceeded", { exact: true })).toBeVisible();
		await chatEvent(page, key, { state: "thinking" });
		await chatEvent(page, key, { state: "aborted" });
		await expect(row.getByRole("img", { name: "Failed", exact: true })).toHaveCount(0);
		await expect(row.getByRole("img", { name: "Replying", exact: true })).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("a command awaiting approval shows on the row until it is answered", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const key = await newSession(page, "approval");
		const row = sessionRow(page, key);
		const requestId = `rows-approval-${Date.now()}`;

		await expectRpcOk(page, "system-event", {
			event: "exec.approval.requested",
			payload: { requestId, command: "rm -rf build", sessionKey: key },
		});
		await expect(row.getByRole("img", { name: "Waiting for your approval", exact: true })).toBeVisible();
		await expect(row.getByText("Needs approval", { exact: true })).toBeVisible();
		await expect(row.getByText("rm -rf build", { exact: true })).toBeVisible();

		await expectRpcOk(page, "system-event", {
			event: "exec.approval.resolved",
			payload: { requestId, sessionKey: key },
		});
		await expect(row.getByRole("img", { name: "Waiting for your approval", exact: true })).toHaveCount(0);
		await expect(row.getByText("rm -rf build", { exact: true })).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("the second line follows the pull request and the branch", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const key = await newSession(page, "git");
		const row = sessionRow(page, key);
		const sendRow = (git) =>
			expectRpcOk(page, "system-event", {
				event: "sessions.row",
				payload: { sessionKey: key, activity: null, unreadReplies: 0, git },
			});
		const prChip = (tone) => row.locator(`[data-tone="${tone}"]`, { hasText: "PR #42" });
		const pr = { number: 42, url: "https://example.invalid/pull/42", state: "open", comments: 0 };

		await sendRow({
			branch: { name: "feat/rows", added: 120, removed: 8, files: 4, commits: 3, unpushed: 2, pushed: true },
			pr: null,
		});
		await expect(row.getByText("feat/rows · +120 −8 · 2 unpushed commits", { exact: true })).toBeVisible();

		await sendRow({ branch: null, pr: { ...pr, ci: "pending" } });
		await expect(prChip("running")).toBeVisible();
		await expect(row.getByText("CI running", { exact: true })).toBeVisible();
		await expect(row.getByText(/feat\/rows/)).toHaveCount(0);

		await sendRow({ branch: null, pr: { ...pr, ci: "failure", review: "changesRequested", comments: 3 } });
		await expect(prChip("blocked")).toBeVisible();
		await expect(row.getByText("Changes requested", { exact: true })).toBeVisible();
		await expect(row.getByText("3 comments", { exact: true })).toBeVisible();

		await sendRow({ branch: null, pr: { ...pr, ci: "success", review: "approved" } });
		await expect(prChip("ready")).toBeVisible();
		await expect(row.getByText("Approved", { exact: true })).toBeVisible();
		await expect(row.getByText("3 comments", { exact: true })).toHaveCount(0);

		await sendRow({ branch: null, pr: { ...pr, state: "merged", ci: "success" } });
		await expect(row.getByText("Merged #42", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});
});
