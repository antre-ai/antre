const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const PROMPT_TEXT =
	"[Background task finished]\n\n**Background task finished:** audit the parser\n\nThis comes from a background task you started earlier, not from the user.";

function notice(overrides) {
	return {
		kind: "sub_agent",
		taskId: "t-e2e-sub",
		task: "audit the parser",
		outcome: "completed",
		model: "kimi::k3.1-pro",
		durationMs: 95_000,
		toolCallsMade: 3,
		result: "## Findings\n\n- the **lexer** drops tabs",
		...overrides,
	};
}

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

test.describe("Sub-agent result cards", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("a finished sub-agent shows as a card with its result, not as a user message", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "user_message", text: PROMPT_TEXT, origin: notice({}) });

		const card = page.getByTestId("sub-agent-card");
		await expect(card).toBeVisible();
		await expect(card).toHaveClass(/bg-task-completed/);
		await expect(card.getByText("Sub-agent finished", { exact: true })).toBeVisible();
		await expect(card.getByText("audit the parser", { exact: true })).toBeVisible();
		await expect(card.getByText("kimi::k3.1-pro", { exact: true })).toBeVisible();
		await expect(card.getByText("3 tool calls", { exact: true })).toBeVisible();
		await expect(card.getByText("1m 35s", { exact: true })).toBeVisible();
		await expect(card.getByRole("heading", { name: "Findings" })).toBeVisible();
		await expect(card.locator("strong", { hasText: "lexer" })).toBeVisible();
		await expect(page.locator("#messages .msg.user")).toHaveCount(0);

		const sent = card.getByText("This comes from a background task you started earlier", { exact: false });
		await expect(sent).toHaveCount(0);
		await card.getByRole("button", { name: "Message sent to the agent" }).click();
		await expect(sent).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a failed sub-agent shows its error", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "user_message",
			text: PROMPT_TEXT,
			origin: notice({ outcome: "failed", result: "", toolCallsMade: 0, error: "HTTP 429 Too Many Requests" }),
		});

		const card = page.getByTestId("sub-agent-card");
		await expect(card).toHaveClass(/bg-task-failed/);
		await expect(card.getByText("Sub-agent failed", { exact: true })).toBeVisible();
		await expect(card.getByText("HTTP 429 Too Many Requests", { exact: true })).toBeVisible();
		await expect(card.getByText("Result", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
