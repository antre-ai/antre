const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

/** Answer `method` in the page with `payload` instead of asking the server. */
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

async function runSlash(page, command) {
	const input = page.locator("#chatInput");
	await input.fill(command);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Enter");
}

test.describe("Context, usage, effort and fast mode", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("/context draws the window as a grid with a legend", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const live = await expectRpcOk(page, "chat.context", {});
		expect(live.payload).toHaveProperty("breakdown");

		await mockRpc(page, "chat.context", {
			session: { key: "main", messageCount: 4 },
			supportsTools: true,
			breakdown: {
				systemPrompt: 20_000,
				tools: 10_000,
				mcpTools: 6_000,
				memoryFiles: 4_000,
				messages: 40_000,
				free: 120_000,
				used: 80_000,
				contextWindow: 200_000,
				contextWindowKnown: true,
				estimated: false,
			},
		});
		await runSlash(page, "/context");

		const grid = page.locator('[data-testid="context-grid"]');
		await expect(grid.getByRole("img", { name: "80.0K of 200.0K tokens used (40%)" })).toBeVisible();
		await expect(grid.locator('[data-category="systemPrompt"]')).toHaveCount(10);
		await expect(grid.locator('[data-category="messages"]')).toHaveCount(20);
		await expect(grid.locator('[data-category="free"]')).toHaveCount(60);
		const legend = grid.getByRole("list", { name: "Context window usage by category" });
		await expect(legend.getByText("MCP tools", { exact: true })).toBeVisible();
		await expect(legend.getByText("6.0K (3.0%)", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("/cost shows session cost by model and /usage the plan limits", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const live = await expectRpcOk(page, "usage.cost", { sessionKey: "main" });
		expect(Array.isArray(live.payload?.limits)).toBe(true);

		await mockRpc(page, "usage.cost", {
			currency: "USD",
			totalCost: 0.4321,
			cost: 0.4321,
			tokens: { input: 12_000, output: 3_000, cacheRead: 0, cacheWrite: 0 },
			turns: 3,
			unpricedTurns: 1,
			models: [
				{
					provider: "anthropic",
					model: "claude-sonnet",
					turns: 2,
					tokens: { input: 12_000, output: 3_000, cacheRead: 0, cacheWrite: 0 },
					cost: 0.4321,
				},
			],
			limits: [
				{
					provider: "anthropic",
					kind: "quota",
					window: "5h",
					resetsAtMs: Date.now() + 2 * 3_600_000 + 5 * 60_000,
					reportedAtMs: Date.now(),
					message: "5-hour limit reached",
				},
			],
		});
		await runSlash(page, "/usage");

		const card = page.locator('[data-testid="usage-card"]');
		await expect(card.getByText("$0.43", { exact: true })).toBeVisible();
		await expect(card.locator('[data-testid="usage-model"]')).toContainText("anthropic::claude-sonnet");
		await expect(card.getByText("1 reply has no catalog price and is not counted.")).toBeVisible();
		await expect(card.locator('[data-testid="usage-limit"]')).toContainText(
			/5-hour quota used up — resets in 2h [45]m/,
		);
		expect(pageErrors).toEqual([]);
	});

	test("fast mode follows the session and stays hidden without a priority tier", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const on = await expectRpcOk(page, "chat.fast_mode", { sessionKey: "main", enabled: true });
		expect(on.payload).toEqual({ sessionKey: "main", fastMode: true });
		const read = await expectRpcOk(page, "chat.fast_mode", { sessionKey: "main" });
		expect(read.payload.fastMode).toBe(true);
		await expectRpcOk(page, "chat.fast_mode", { sessionKey: "main", enabled: false });

		// The E2E gateway has no model with a priority tier.
		await expect(page.locator("#fastModeBtn")).toBeHidden();
		expect(pageErrors).toEqual([]);
	});
});
