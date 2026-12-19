const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

/** Answers the listed RPCs here with the given payloads. */
async function mockRpcs(page, table) {
	await page.evaluate((responses) => {
		const state = window.__antre_modules.state;
		const ws = state.ws;
		const send = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const payload = responses[parsed?.method];
			const resolve = state.pending?.[parsed.id];
			if (payload === undefined || typeof resolve !== "function") return send(raw);
			delete state.pending[parsed.id];
			resolve({ ok: true, payload });
		};
	}, table);
}

async function setLocale(page, language) {
	await page.evaluate((locale) => window.__antre_modules.i18n.setLocale(locale), language);
	await expect(page.locator("html")).toHaveAttribute("lang", language);
}

async function typeCommand(page, text) {
	await page.locator("#chatInput").fill(text);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Enter");
}

/** A card of several lines reads from top to bottom, at the width of the thread. */
async function expectStacked(rows) {
	const boxes = await rows.evaluateAll((elements) =>
		elements.map((element) => {
			const { top, bottom, left } = element.getBoundingClientRect();
			return { top, bottom, left };
		}),
	);
	for (const [index, box] of boxes.entries()) {
		if (index === 0) continue;
		expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1].bottom - 1);
		expect(box.left).toBe(boxes[0].left);
	}
}

test.describe("Cards that answer a command", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("/mode lists the modes, and a click on one sets it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		try {
			await typeCommand(page, "/mode");
			const modes = page.locator("#messages").getByRole("list", { name: "Modes", exact: true });
			const concise = modes.getByRole("button", { name: /^\d+\. Concise$/ });
			await expect(concise).toBeVisible();
			await expectStacked(modes.getByRole("listitem"));

			await concise.click();
			await expect(page.locator("#messages .msg.system").last()).toContainText("Concise");
			await expect
				.poll(() => page.evaluate(() => window.__antre_stores.sessionStore.getByKey("main")?.mode_id))
				.toBe("concise");
		} finally {
			await expectRpcOk(page, "sessions.patch", { key: "main", modeId: "" });
		}
		expect(pageErrors).toEqual([]);
	});

	test("/rollback lists the turns with their files, in French too", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setLocale(page, "fr");
		await mockRpcs(page, {
			"checkpoints.turns": {
				turns: [
					{ runId: "one", createdAt: Date.now() / 1000 - 130, paths: ["/srv/app/src/main.rs"], checkpointCount: 1 },
					{
						runId: "two",
						createdAt: Date.now() / 1000 - 7300,
						paths: ["/srv/app/README.md", "/srv/app/src/a.rs", "/srv/app/src/b.rs", "/srv/app/src/c.rs"],
						checkpointCount: 4,
					},
				],
			},
		});
		await typeCommand(page, "/rollback");
		const turns = page
			.locator("#messages")
			.getByRole("list", { name: "Derniers tours qui ont modifié des fichiers", exact: true });
		await expect(turns.getByRole("listitem")).toHaveCount(2);
		await expect(turns.getByRole("listitem").first()).toContainText("Tour 1 · il y a 2 minutes");
		await expect(turns.getByRole("listitem").first()).toContainText("main.rs");
		await expect(turns.getByRole("listitem").nth(1)).toContainText("4 fichiers");
		await expectStacked(turns.getByRole("listitem"));
		await expect(
			page.getByText("Tapez /rollback N pour restaurer les fichiers du tour N.", { exact: true }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("/insights puts each figure beside its name", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/metrics/insights?*", (route) =>
			route.fulfill({
				json: {
					days: 30,
					completions: 1250,
					total_tokens: 2_400_000,
					input_tokens: 2_000_000,
					output_tokens: 400_000,
					errors: 3,
					tool_executions: 480,
					tool_errors: 2,
					by_provider: {
						anthropic: { input_tokens: 1_500_000, output_tokens: 300_000, completions: 900 },
						openai: { input_tokens: 500_000, output_tokens: 100_000, completions: 350 },
					},
					data_points: 720,
					span_hours: 720,
				},
			}),
		);
		await typeCommand(page, "/insights");
		const card = page
			.locator("#messages section")
			.filter({ has: page.getByRole("heading", { name: "Statistics — last 30 days", exact: true }) });
		await expect(card.getByRole("term").filter({ hasText: "Total tokens" })).toBeVisible();
		await expectStacked(card.getByRole("term"));
		const row = card.getByRole("row").filter({ hasText: "anthropic" });
		await expect(row.getByRole("cell").last()).toHaveText("1.8M");
		expect(pageErrors).toEqual([]);
	});
});
