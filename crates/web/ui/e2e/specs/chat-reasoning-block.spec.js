const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

/** Kind of each reasoning block, reply and tool card, in transcript order. */
function transcriptOrder(page) {
	return page
		.locator("#transcriptRoot > :is([data-testid=reasoning], .msg.assistant, [data-tool-state])")
		.evaluateAll((elements) =>
			elements.map((element) => {
				if (element.dataset.testid === "reasoning") return "reasoning";
				return element.dataset.toolState ? "tool" : "reply";
			}),
		);
}

test.describe("Reasoning block", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("streams live, then collapses above the reply once the answer starts", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "thinking", runId: "run-live" });
		await chatEvent(page, { state: "thinking_text", runId: "run-live", text: "Weighing the options" });
		await expect(page.locator("#thinkingIndicator .thinking-text")).toHaveText("Weighing the options");
		await expect(page.getByTestId("reasoning")).toHaveCount(0);

		await chatEvent(page, { state: "delta", runId: "run-live", text: "Option B is safer." });
		await expect(page.locator("#thinkingIndicator")).toHaveCount(0);
		const block = page.getByTestId("reasoning");
		await expect(block).toHaveCount(1);
		await expect(block).not.toHaveAttribute("open");
		await expect(block.locator("summary")).toHaveText(/Thought for \d+s/);

		await chatEvent(page, {
			state: "final",
			runId: "run-live",
			text: "Option B is safer.",
			reasoning: "Weighing the options",
			messageIndex: 990001,
			model: "test-model",
			provider: "test-provider",
		});
		await expect(page.locator(".msg.assistant").getByTestId("reasoning")).toHaveCount(0);
		await expect(page.getByTestId("reasoning")).toHaveCount(1);
		expect(await transcriptOrder(page)).toEqual(["reasoning", "reply"]);

		await expect(block.getByText("Weighing the options", { exact: true })).toBeHidden();
		await block.locator("summary").click();
		await expect(block.getByText("Weighing the options", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("reasoning sent only with the final reply still shows above it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "final",
			runId: "run-final-only",
			text: "Done.",
			reasoning: "Checked the inputs first",
			messageIndex: 990002,
		});
		await expect(page.locator(".msg.assistant").filter({ hasText: "Done." })).toBeVisible();
		expect(await transcriptOrder(page)).toEqual(["reasoning", "reply"]);
		await expect(page.getByTestId("reasoning").locator("summary")).toHaveText("Thoughts");
		expect(pageErrors).toEqual([]);
	});

	test("reasoning interleaved with tool calls stays before each step", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "thinking", runId: "run-mixed" });
		await chatEvent(page, { state: "thinking_text", runId: "run-mixed", text: "Read the file first" });
		await chatEvent(page, {
			state: "tool_call_start",
			runId: "run-mixed",
			toolCallId: "tc-read",
			toolName: "exec",
			arguments: { command: "cat Cargo.toml" },
		});
		await chatEvent(page, {
			state: "tool_call_end",
			runId: "run-mixed",
			toolCallId: "tc-read",
			toolName: "exec",
			success: true,
			result: { stdout: "[package]", exit_code: 0 },
		});
		await chatEvent(page, { state: "thinking", runId: "run-mixed" });
		await chatEvent(page, { state: "thinking_text", runId: "run-mixed", text: "Now answer" });
		await chatEvent(page, { state: "delta", runId: "run-mixed", text: "It is a package." });
		await chatEvent(page, {
			state: "final",
			runId: "run-mixed",
			text: "It is a package.",
			reasoning: "Now answer",
			messageIndex: 990003,
		});
		await expect(page.locator(".msg.assistant").filter({ hasText: "It is a package." })).toBeVisible();
		expect(await transcriptOrder(page)).toEqual(["reasoning", "tool", "reasoning", "reply"]);
		await expect(page.locator("[data-tool-state]").getByTestId("reasoning")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("reloaded history shows reasoning before its tool call and its reply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => {
			const cache = window.__antre_modules?.["stores/session-history-cache"];
			const sessions = window.__antre_modules?.sessions;
			if (!(cache?.replaceSessionHistory && sessions?.switchSession)) {
				throw new Error("session history E2E modules unavailable");
			}
			cache.replaceSessionHistory("main", [
				{ role: "user", content: "What is in Cargo.toml?", historyIndex: 0, created_at: Date.now() },
				{
					role: "tool_result",
					tool_call_id: "tc-hist",
					tool_name: "exec",
					arguments: { command: "cat Cargo.toml" },
					success: true,
					result: { stdout: "[package]", exit_code: 0 },
					reasoning: "Read the file first",
					historyIndex: 1,
				},
				{
					role: "assistant",
					content: "It is a package.",
					reasoning: "Now answer",
					model: "test-model",
					provider: "test-provider",
					historyIndex: 2,
					created_at: Date.now(),
				},
			]);
			sessions.switchSession("main");
		});
		await expect(page.locator(".msg.assistant").filter({ hasText: "It is a package." })).toBeVisible();
		expect(await transcriptOrder(page)).toEqual(["reasoning", "tool", "reasoning", "reply"]);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Assistant message footer", () => {
	test("a reply has one footer: actions, then model and tokens", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
		await chatEvent(page, {
			state: "final",
			runId: "run-footer",
			text: "All set.",
			messageIndex: 990004,
			model: "test-model",
			provider: "test-provider",
			inputTokens: 120,
			outputTokens: 30,
		});
		const reply = page.locator(".msg.assistant").filter({ hasText: "All set." });
		await expect(reply.locator(".msg-footer")).toHaveCount(1);
		const footer = reply.locator(".msg-footer");
		await expect(footer.getByRole("button", { name: "Copy as Markdown", exact: true })).toBeVisible();
		await expect(footer.getByRole("button", { name: "More actions", exact: true })).toHaveCount(0);
		await expect(footer.locator(".msg-model-footer")).toContainText("test-model");
		await expect(footer.locator(".msg-model-footer")).toContainText("test-provider");
		await expect(reply.locator(".msg-model-footer")).toHaveCount(1);
		const actions = reply.getByTestId("reply-actions");
		await expect(actions).toHaveCount(1);
		const modelFollowsActions = await actions.evaluate((bar) => bar.nextElementSibling?.className ?? "");
		expect(modelFollowsActions).toBe("msg-model-footer");
		expect(pageErrors).toEqual([]);
	});
});
