const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

// A transcript as the server sends it after a compaction: the boundary keeps
// its place between the messages it summarised and those that followed.
const HISTORY = [
	{ role: "user", content: "the first question", historyIndex: 0, seq: 1 },
	{ role: "assistant", content: "the first answer", historyIndex: 1, model: "m", provider: "p" },
	{
		role: "compaction",
		summary: "## Goal\n- Answer **both** questions",
		compacted_messages: 2,
		created_at: 1,
		historyIndex: 2,
	},
	{ role: "user", content: "the second question", historyIndex: 3, seq: 2 },
	{ role: "assistant", content: "the second answer", historyIndex: 4, model: "m", provider: "p" },
];

const LEGACY_HISTORY = [
	{ role: "compaction", summary: "an old summary", compacted_messages: 0, legacy: true, historyIndex: 0 },
	{ role: "user", content: "after the old compaction", historyIndex: 1, seq: 1 },
];

async function showHistory(page, history) {
	await page.evaluate((table) => {
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (!window.__rpcOriginalSend) window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			if (parsed?.method !== "sessions.switch") return window.__rpcOriginalSend(raw);
			const resolve = state.pending?.[parsed.id];
			if (typeof resolve === "function") {
				delete state.pending[parsed.id];
				resolve({
					ok: true,
					payload: {
						entry: { key: "main", label: "main", messageCount: table.length },
						history: table,
						replying: false,
					},
				});
			}
		};
	}, history);
	await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
	await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
}

test.describe("Compaction divider", () => {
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

	test("older messages stay visible above the divider, whose summary opens on click", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(page, HISTORY);

		const divider = page.getByTestId("compaction-divider");
		await expect(divider).toHaveCount(1);
		await expect(divider.getByText("Context compacted here", { exact: true })).toBeVisible();
		await expect(divider.getByText("2 messages summarized", { exact: true })).toBeVisible();
		await expect(divider).toHaveAttribute("data-history-index", "2");

		await expect(page.getByText("the first question", { exact: true })).toBeVisible();
		await expect(page.getByText("the first answer", { exact: true })).toBeVisible();
		await expect(page.getByText("the second question", { exact: true })).toBeVisible();
		// The summary is not a user bubble.
		await expect(page.locator("#messages .msg.user")).toHaveCount(2);

		const order = await page.evaluate(() =>
			[...document.querySelectorAll("#messages [data-history-index]")].map((node) =>
				Number(node.getAttribute("data-history-index")),
			),
		);
		expect(order.indexOf(2)).toBeGreaterThan(order.indexOf(1));
		expect(order.indexOf(2)).toBeLessThan(order.indexOf(3));

		const head = divider.getByRole("button");
		await expect(head).toHaveAttribute("aria-expanded", "false");
		await expect(divider.getByText("Answer", { exact: false })).toHaveCount(0);
		await head.click();
		await expect(head).toHaveAttribute("aria-expanded", "true");
		await expect(divider.getByTestId("compaction-summary").getByRole("strong")).toHaveText("both");
		await expect(divider.getByText(/The model continues from this summary/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a summary from an earlier version shows as a legacy divider", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(page, LEGACY_HISTORY);

		const divider = page.getByTestId("compaction-divider");
		await expect(divider).toHaveCount(1);
		await divider.getByRole("button").click();
		await expect(divider.getByText("an old summary", { exact: true })).toBeVisible();
		await expect(divider.getByText(/Compacted by an earlier version/)).toBeVisible();
		await expect(page.locator("#messages .msg.user")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("a compaction that finishes while the chat is open draws its divider", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "compact",
				phase: "done",
				mode: "deterministic",
				messageCount: 12,
				totalTokens: 132_000,
				contextWindow: 200_000,
				settingsHint: "Change it in the settings.",
				boundary: { historyIndex: 12, summary: "live summary", compactedMessages: 12 },
			},
		});

		const divider = page.getByTestId("compaction-divider");
		await expect(divider).toHaveCount(1);
		await expect(divider).toHaveAttribute("data-history-index", "12");
		await divider.getByRole("button").click();
		await expect(divider.getByText("live summary", { exact: true })).toBeVisible();

		// What the card said is in the divider, and the card is gone.
		await expect(divider.getByText("Deterministic", { exact: true })).toBeVisible();
		await expect(divider.getByText("66% of 200K", { exact: true })).toBeVisible();
		await expect(divider.getByText("Change it in the settings.", { exact: true })).toBeVisible();
		await expect(page.getByText("Conversation compacted", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
