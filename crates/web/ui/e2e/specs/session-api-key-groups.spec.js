const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

/** Sessions the OpenAI-compatible API made, as the server lists them. */
const API_SESSIONS = [
	{ key: "openai:7:aaa", label: "Nightly report", apiKeyId: 7, apiKeyName: "CI bot" },
	{ key: "openai:7:bbb", label: "Release notes", apiKeyId: 7, apiKeyName: "CI bot" },
	{ key: "openai:9:ccc", label: "Old script", apiKeyId: 9, apiKeyName: null },
].map((session, index) => ({
	id: `api-${index}`,
	createdAt: 1_700_000_000_000 + index,
	updatedAt: 1_700_000_000_000 + index,
	messageCount: 2,
	lastSeenMessageCount: 2,
	agent_id: "main",
	archived: false,
	version: 1,
	...session,
}));

/** Add the API sessions to the real list, in either of its shapes. */
async function mockSessionList(page) {
	await page.route(/\/api\/sessions(\?|$)/, async (route) => {
		const response = await route.fetch();
		const json = await response.json();
		const keys = new Set(API_SESSIONS.map((s) => s.key));
		const merge = (sessions) => [...sessions.filter((s) => !keys.has(s.key)), ...API_SESSIONS];
		const body = Array.isArray(json)
			? merge(json)
			: { ...json, sessions: merge(json.sessions || []), total: (json.total || 0) + API_SESSIONS.length };
		await route.fulfill({ response, json: body });
	});
}

function section(page, name) {
	return page.locator("#sessionList").getByRole("region", { name, exact: true });
}

function row(container, key) {
	return container.locator(`.session-item[data-session-key="${key}"]`);
}

test.describe("Sessions created through the OpenAI-compatible API", () => {
	test.beforeEach(async ({ page }) => {
		// Once per test, not on each reload: a reload must keep what was opened.
		await page.addInitScript(() => {
			if (sessionStorage.getItem("api-key-groups-reset")) return;
			sessionStorage.setItem("api-key-groups-reset", "1");
			localStorage.removeItem("antre-expanded-session-groups");
		});
		await mockSessionList(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
	});

	test("are grouped per key, collapsed, apart from the user's own sessions", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const ciBot = section(page, "API key: CI bot");
		const unnamed = section(page, "API key #9");
		await expect(ciBot).toBeVisible();
		await expect(unnamed).toBeVisible();
		await expect(ciBot.locator(".session-section-count")).toHaveText("2");
		await expect(unnamed.locator(".session-section-count")).toHaveText("1");

		const toggle = ciBot.getByRole("button", { name: /API key: CI bot/ });
		await expect(toggle).toHaveAttribute("aria-expanded", "false");
		await expect(row(ciBot, "openai:7:aaa")).toHaveCount(0);

		const own = section(page, "Sessions");
		await expect(row(own, "main")).toBeVisible();
		await expect(own.locator('.session-item[data-session-key^="openai:"]')).toHaveCount(0);

		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await expect(row(ciBot, "openai:7:aaa")).toBeVisible();
		await expect(row(ciBot, "openai:7:bbb")).toBeVisible();
		await expect(row(ciBot, "openai:9:ccc")).toHaveCount(0);

		await page.reload();
		await waitForWsConnected(page);
		await expect(row(section(page, "API key: CI bot"), "openai:7:aaa")).toBeVisible();
		await expect(row(section(page, "API key #9"), "openai:9:ccc")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("an archived API session leaves its group for the archived view", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(section(page, "API key #9")).toBeVisible();
		await page.evaluate(() => {
			const store = window.__antre_stores.sessionStore;
			const session = store.getByKey("openai:9:ccc").toMeta();
			// Newer than a list asked for before, as the server makes it.
			store.upsert({ ...session, archived: true, version: session.version + 1 });
			store.notify();
		});
		await expect(section(page, "API key #9")).toHaveCount(0);
		await expect(section(page, "API key: CI bot")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
