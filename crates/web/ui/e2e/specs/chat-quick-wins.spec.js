const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	offerMockModels,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function broadcast(page, event, payload) {
	await expectRpcOk(page, "system-event", { event, payload });
}

async function chatEvent(page, payload) {
	await broadcast(page, "chat", { sessionKey: "main", ...payload });
}

test.describe("Chat quick wins", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("approval dock counts down from the server expiry and Enter allows once", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await broadcast(page, "exec.approval.requested", {
			requestId: "req-enter",
			command: "rm -rf build",
			sessionKey: "main",
			expiresAtMs: Date.now() + 45_000,
			alwaysOptions: ["rm -rf build"],
		});

		const card = page.locator('.approval-dock [data-request-id="req-enter"]');
		await expect(card).toBeVisible();
		await expect(card.locator(".approval-cmd")).toHaveText("rm -rf build");
		await expect(card.getByRole("button", { name: "Always allow", exact: true })).toBeVisible();
		await expect(card.locator(".approval-countdown")).toHaveText(/^(4[0-5])s left$/);

		await page.locator("#chatInput").blur();
		await page.keyboard.press("Enter");
		await expect(card).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("resolved event removes the card and other sessions show a badge", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await broadcast(page, "exec.approval.requested", {
			requestId: "req-resolved",
			command: "make deploy",
			sessionKey: "main",
		});
		const card = page.locator('[data-request-id="req-resolved"]');
		await expect(card).toBeVisible();
		await broadcast(page, "exec.approval.resolved", {
			requestId: "req-resolved",
			decision: "timeout",
			sessionKey: "main",
		});
		await expect(card).toHaveCount(0);

		await broadcast(page, "exec.approval.requested", {
			requestId: "req-other",
			command: "ls",
			sessionKey: "session:elsewhere",
		});
		await expect(page.getByTestId("approvals-badge")).toBeVisible();
		await expect(page.getByTestId("approvals-badge")).toHaveText("1");
		await expect(page.locator('[data-request-id="req-other"]')).toHaveCount(0);
		await broadcast(page, "exec.approval.resolved", { requestId: "req-other" });
		await expect(page.getByTestId("approvals-badge")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("Escape denies a pending approval before stopping the run", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "thinking", runId: "run-esc-approval" });
		await broadcast(page, "exec.approval.requested", {
			requestId: "req-esc",
			command: "curl example.com",
			sessionKey: "main",
		});
		await expect(page.locator('[data-request-id="req-esc"]')).toBeVisible();
		await page.locator("#chatInput").focus();
		await page.keyboard.press("Escape");
		await expect(page.locator('[data-request-id="req-esc"]')).toHaveCount(0);
		await expect(page.locator("#sendBtn")).toHaveAttribute("data-mode", "stop");
		await expect(page.locator("#sendBtn")).not.toHaveAttribute("aria-busy");
		await chatEvent(page, { state: "aborted", runId: "run-esc-approval" });
		expect(pageErrors).toEqual([]);
	});

	test("Escape stops a running generation", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "thinking", runId: "run-esc-stop" });
		const sendBtn = page.locator("#sendBtn");
		await expect(sendBtn).toHaveAttribute("data-mode", "stop");
		await page.locator("#chatInput").focus();
		await page.keyboard.press("Escape");
		await expect(sendBtn).toHaveAttribute("aria-busy", "true");
		await chatEvent(page, { state: "aborted", runId: "run-esc-stop" });
		await expect(sendBtn).toHaveAttribute("data-mode", "send");
		expect(pageErrors).toEqual([]);
	});

	test("Escape closes the model picker without stopping the reply or the question", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await offerMockModels(page);
		await chatEvent(page, { state: "thinking", runId: "run-esc-picker" });
		const sendBtn = page.locator("#sendBtn");
		await expect(sendBtn).toHaveAttribute("data-mode", "stop");
		const closeWithEscape = async () => {
			await page.locator("#modelComboBtn").click();
			const search = page.getByRole("combobox", { name: "Search models or coding agents…", exact: true });
			await expect(search).toBeFocused();
			await page.keyboard.press("Escape");
			await expect(search).toHaveCount(0);
		};

		await closeWithEscape();
		await expect(sendBtn).not.toHaveAttribute("aria-busy");

		await broadcast(page, "questions.requested", {
			id: "q-esc-picker",
			sessionKey: "main",
			kind: "ask",
			question: "Which target?",
			options: ["staging"],
			allowFreeText: false,
			expiresAtMs: Date.now() + 60_000,
		});
		const question = page.locator('[data-question-id="q-esc-picker"]');
		await expect(question).toBeVisible();
		await closeWithEscape();
		await expect(question.getByRole("button", { name: "staging", exact: true })).toBeEnabled();
		await expect(question.getByRole("alert")).toHaveCount(0);

		await broadcast(page, "questions.resolved", { id: "q-esc-picker" });
		await page.keyboard.press("Escape");
		await expect(sendBtn).toHaveAttribute("aria-busy", "true");
		await chatEvent(page, { state: "aborted", runId: "run-esc-picker" });
		expect(pageErrors).toEqual([]);
	});

	test("Escape closes the other chat menus without stopping the reply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/sandbox/available-backends", (route) =>
			route.fulfill({ json: { backends: [{ id: "docker", label: "Docker", available: true }], default: "docker" } }),
		);
		await page.route("**/api/images/cached", (route) => route.fulfill({ json: { images: [] } }));
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await offerMockModels(page);
		await chatEvent(page, {
			state: "final",
			runId: "run-esc-menus-reply",
			text: "Done.",
			messageIndex: 0,
			replyMedium: "text",
		});
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await expect(retry).toHaveCount(1);
		await chatEvent(page, { state: "thinking", runId: "run-esc-menus" });
		const sendBtn = page.locator("#sendBtn");
		await expect(sendBtn).toHaveAttribute("data-mode", "stop");
		// The picker stays away until the server has a project.
		await page.evaluate(() => {
			window.__antre_stores.projectStore.setAll([{ id: "esc-menus", label: "Esc menus", directory: "/tmp/esc-menus" }]);
		});

		for (const [button, popup] of [
			["#projectComboBtn", page.getByRole("listbox")],
			["#reasoningComboBtn", page.getByRole("listbox", { name: "Reasoning effort", exact: true })],
			["#sandboxImageBtn", page.getByRole("menu")],
		]) {
			await page.locator(button).click();
			await expect(popup).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(popup).toHaveCount(0);
			await expect(page.locator(button)).toBeFocused();
		}

		await retry.click();
		const item = page.getByRole("menuitem", { name: "Regenerate", exact: true });
		await item.focus();
		await page.keyboard.press("Escape");
		await expect(item).toHaveCount(0);
		await expect(retry).toBeFocused();

		await expect(sendBtn).not.toHaveAttribute("aria-busy");
		await chatEvent(page, { state: "aborted", runId: "run-esc-menus" });
		expect(pageErrors).toEqual([]);
	});

	test("Escape goes to the sidebar, then to the command mode, then to the reply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		const input = page.locator("#chatInput");
		await input.fill("/sh");
		await input.press("Enter");
		await expect(input).toHaveAttribute("placeholder", "Run a shell command…");
		await chatEvent(page, { state: "thinking", runId: "run-esc-order" });
		const sendBtn = page.locator("#sendBtn");
		await expect(sendBtn).toHaveAttribute("data-mode", "stop");

		await page.getByRole("button", { name: "Open sidebar", exact: true }).click();
		const sidebar = page.locator("#sessionsPanel");
		await expect(sidebar).toHaveClass(/open/);
		await page.keyboard.press("Escape");
		await expect(sidebar).not.toHaveClass(/open/);
		await expect(sendBtn).not.toHaveAttribute("aria-busy");

		await input.focus();
		await page.keyboard.press("Escape");
		await expect(input).not.toHaveAttribute("placeholder", "Run a shell command…");
		await expect(sendBtn).not.toHaveAttribute("aria-busy");

		await page.keyboard.press("Escape");
		await expect(sendBtn).toHaveAttribute("aria-busy", "true");
		await chatEvent(page, { state: "aborted", runId: "run-esc-order" });
		await expect(sendBtn).toHaveAttribute("data-mode", "send");

		// With nothing left to close, twice goes back to a message.
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("tools still running when the run is aborted are shown as cancelled", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "tool_call_start",
			runId: "run-cancel",
			toolCallId: "tc-1",
			toolName: "Read",
			arguments: { file_path: "/repo/src/main.rs" },
		});
		const card = page.locator("#tool-run-cancel-tc-1");
		await expect(card).toBeVisible();
		await expect(card.getByTestId("tool-toggle")).toContainText("/repo/src/main.rs");
		await chatEvent(page, { state: "aborted", runId: "run-cancel" });
		await expect(card).toHaveAttribute("data-tool-state", "cancelled");
		await expect(card).toContainText("Canceled");
		expect(pageErrors).toEqual([]);
	});

	test("slash menu inserts commands that take arguments instead of sending them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const input = page.locator("#chatInput");
		await input.fill("");
		await input.pressSequentially("/mo");
		const commands = page.getByRole("listbox", { name: "Commands", exact: true });
		const highlighted = await input.getAttribute("aria-activedescendant");
		expect(highlighted).toBeTruthy();
		await expect(commands.locator(`#${highlighted}`)).toContainText("/mode");
		await page.keyboard.press("Enter");
		await expect(input).toHaveValue("/mode ");
		await expect(commands).toHaveCount(0);
		await expect(page.locator("#messages .msg.user")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("/rollback lists checkpoints in the web UI", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const input = page.locator("#chatInput");
		await input.fill("/rollback");
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await expect(page.getByText("No file checkpoints yet", { exact: false })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("/output-style lists the built-in styles with the modes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const input = page.locator("#chatInput");
		await input.fill("/output-style");
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		const modes = page.locator("#messages").getByRole("list", { name: "Modes", exact: true });
		await expect(modes.getByRole("button", { name: /^\d+\. Explanatory$/ })).toBeVisible();
		await expect(modes.getByText("explanatory", { exact: true })).toBeVisible();
		await expect(modes.getByRole("button", { name: /^\d+\. Learning$/ })).toBeVisible();
		await expect(modes.getByText("learning", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("code blocks get a copy button", async ({ page, context }) => {
		const pageErrors = watchPageErrors(page);
		await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
		await chatEvent(page, {
			state: "final",
			runId: "run-code-copy",
			text: "Here:\n\n```sh\necho copied\n```",
			messageIndex: 9001,
		});
		const button = page
			.locator("#messages pre.code-block")
			.last()
			.getByRole("button", { name: "Copy the code", exact: true });
		await expect(button).toHaveCount(1);
		await button.click();
		await expect(button).toHaveText("Copied");
		expect(pageErrors).toEqual([]);
	});

	test("live reasoning shows its tail", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "thinking", runId: "run-tail" });
		const lines = Array.from({ length: 12 }, (_, i) => `step ${i + 1}`).join("\n");
		await chatEvent(page, { state: "thinking_text", runId: "run-tail", text: lines });
		const text = page.locator("#thinkingIndicator .thinking-text");
		await expect(text).toHaveClass(/is-overflowing/);
		const atBottom = await text.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1);
		expect(atBottom).toBe(true);
		await chatEvent(page, { state: "aborted", runId: "run-tail" });
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Chat quick wins on mobile", () => {
	test.use({ viewport: { width: 375, height: 812 } });

	test("send button stays visible on phones", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expect(page.locator("#sendBtn")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
