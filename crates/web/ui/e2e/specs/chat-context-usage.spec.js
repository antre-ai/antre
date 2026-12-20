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

/** Keep the questions about the context unanswered, for `answerContext` to answer them in any order. */
async function holdContext(page) {
	await page.evaluate(() => {
		const state = window.__antre_modules.state;
		const originalSend = state.ws.send.bind(state.ws);
		window.__contextQuestions = [];
		state.ws.send = (raw) => {
			const { method, id } = JSON.parse(raw);
			if (method === "chat.context") window.__contextQuestions.push(id);
			else originalSend(raw);
		};
	});
}

/** Opens a session and gives the questions it asked: one for the history at hand, one for the server's. */
async function openAndAsk(page, sessionKey) {
	await page.evaluate((key) => window.__antre_modules.sessions.switchSession(key), sessionKey);
	// A session drawn from the cache is ready before the server's history is in.
	await page.waitForFunction(
		() => window.__contextQuestions.length > 0 && !window.__antre_stores.sessionStore.refreshInProgressKey.value,
	);
	await waitForChatSessionReady(page);
	// The drawing of the cached history asks in the next frame, which may be after the server's.
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	return page.evaluate(() => window.__contextQuestions.splice(0));
}

async function answerContext(page, questions, tokenUsage) {
	await page.evaluate(
		({ ids, usage }) => {
			const { pending } = window.__antre_modules.state;
			for (const id of ids) {
				const resolve = pending[id];
				delete pending[id];
				resolve({ ok: true, payload: { supportsTools: true, tokenUsage: usage } });
			}
		},
		{ ids: questions, usage: tokenUsage },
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

	test("a late answer about the context keeps what a reply counted meanwhile", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const meter = page.locator("#tokenBar");
		await holdContext(page);
		const questions = await openAndAsk(page, "main");
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "final",
				runId: "run-late-context",
				text: "Done.",
				inputTokens: 110_000,
				outputTokens: 0,
				requestInputTokens: 110_000,
				requestOutputTokens: 0,
			},
		});
		await expect(meter).toHaveText(/^110K/);

		await answerContext(page, questions, { contextWindow: 128_000, contextWindowKnown: true, currentTotal: 2000 });
		await expect(meter).toHaveAccessibleDescription("Context used by the latest turn: 110K of 128K");
		await expect(meter).toHaveText("110K");
		await expect(meter).toHaveClass(/an-meter--warn/);
		expect(pageErrors).toEqual([]);
	});

	test("the context of a session left meanwhile does not show in the next one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const meter = page.locator("#tokenBar");
		await holdContext(page);
		const before = await openAndAsk(page, "main");
		const asked = await openAndAsk(page, `session:e2e-context-${Date.now()}`);
		await answerContext(page, asked, { contextWindow: 128_000, contextWindowKnown: true, currentTotal: 30_000 });
		await expect(meter).toHaveText("30K");

		await answerContext(page, before, { contextWindow: 64_000, contextWindowKnown: true, currentTotal: 60_000 });
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
		await expect(meter).toHaveText("30K");
		await expect(meter).toHaveAccessibleDescription("Context used by the latest turn: 30K of 128K");
		expect(pageErrors).toEqual([]);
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
		await expect(grid.getByRole("img", { name: "80K of 200K tokens used (40%)" })).toBeVisible();
		await expect(grid.locator('[data-category="systemPrompt"]')).toHaveCount(10);
		await expect(grid.locator('[data-category="messages"]')).toHaveCount(20);
		await expect(grid.locator('[data-category="free"]')).toHaveCount(60);
		const legend = grid.getByRole("list", { name: "Context window usage by category" });
		await expect(legend.getByText("MCP tools", { exact: true })).toBeVisible();
		await expect(legend.getByText("6K (3%)", { exact: true })).toBeVisible();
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
		// The words of the provider, always in English, say nothing more: they stay in the tooltip.
		await expect(card).not.toContainText("5-hour limit reached");
		await card.getByTestId("usage-limit").hover();
		await expect(page.getByRole("tooltip")).toHaveText("5-hour limit reached");
		expect(pageErrors).toEqual([]);
	});

	test("a limit reset days away is told in days", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		await mockRpc(page, "usage.cost", {
			currency: "USD",
			totalCost: 0,
			tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			turns: 0,
			unpricedTurns: 0,
			models: [],
			limits: [
				{
					provider: "anthropic",
					kind: "quota",
					window: "weekly",
					resetsAtMs: Date.now() + (5 * 24 + 3) * 3_600_000 + 60_000,
					reportedAtMs: Date.now(),
					message: "Weekly limit reached",
				},
			],
		});
		await runSlash(page, "/usage");
		await expect(page.getByTestId("usage-limit")).toContainText("réinitialisé dans 5 j 3 h");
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
