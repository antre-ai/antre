const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

function row(page, key) {
	return page.locator(`#sessionList .session-item[data-session-key="${key}"]`);
}

/**
 * Keeps the next answer of the session list. `asked` resolves once the server has answered the page,
 * and `give` hands it that answer.
 */
async function holdNextList(page, change = (body) => body) {
	let give;
	const given = new Promise((resolve) => {
		give = resolve;
	});
	let markAsked;
	const asked = new Promise((resolve) => {
		markAsked = resolve;
	});
	await page.route(
		"**/api/sessions?**",
		async (route) => {
			const response = await route.fetch();
			const body = change(await response.json());
			markAsked();
			await given;
			await route.fulfill({ response, json: body });
		},
		{ times: 1 },
	);
	return { asked, give };
}

async function refresh(page) {
	await page.evaluate(() => window.__antre_modules.sessions.fetchSessions());
}

async function add(page, key, extra = {}) {
	await page.evaluate(
		(entry) => {
			window.__antre_stores.sessionStore.upsert({ updatedAt: Date.now(), ...entry });
		},
		{ key, label: key, ...extra },
	);
}

test.describe("Session list while it is refreshed", () => {
	test.beforeEach(async ({ page }) => {
		const listed = page.waitForResponse("**/api/sessions?**");
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await listed;
		await expect(row(page, "main")).toBeVisible();
	});

	test("a late answer keeps the session added meanwhile, also when another refresh waits", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const first = await holdNextList(page);
		await refresh(page);
		await first.asked;
		await refresh(page);
		await add(page, "session:added-meanwhile");

		const second = await holdNextList(page);
		first.give();
		await second.asked;
		await expect(row(page, "session:added-meanwhile")).toBeVisible();
		const done = page.waitForResponse("**/api/sessions?**");
		second.give();
		await (await done).finished();
		// The next turn of the page has drawn the answer.
		await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
		await expect(row(page, "session:added-meanwhile")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a late answer does not bring back a session removed meanwhile", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await add(page, "session:removed-meanwhile");
		await expect(row(page, "session:removed-meanwhile")).toBeVisible();
		const late = await holdNextList(page, (body) => ({
			...body,
			sessions: [
				...body.sessions,
				{ key: "session:removed-meanwhile", label: "Removed", updatedAt: Date.now() },
				{ key: "session:from-the-answer", label: "From the answer", updatedAt: Date.now() },
			],
		}));
		await refresh(page);
		await late.asked;
		await page.evaluate(() => window.__antre_stores.sessionStore.remove("session:removed-meanwhile"));
		late.give();
		await expect(row(page, "session:from-the-answer")).toBeVisible();
		await expect(row(page, "session:removed-meanwhile")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a session that one answer leaves out comes back with the next one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const left = { key: "session:left-out", label: "Left out", updatedAt: Date.now() };
		await add(page, left.key);
		// Older than the first page when it is asked, and at its top when it is asked again.
		const first = await holdNextList(page, (body) => ({ ...body, hasMore: true, nextCursor: 1 }));
		await refresh(page);
		await first.asked;
		await refresh(page);
		const second = await holdNextList(page, (body) => ({ ...body, sessions: [left, ...body.sessions] }));
		first.give();
		await second.asked;
		await expect(row(page, left.key)).toHaveCount(0);
		second.give();
		await expect(row(page, left.key)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the open session stays listed when it is older than the first page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await add(page, "session:newest", { label: "Newest" });
		const late = await holdNextList(page, () => ({
			sessions: [{ key: "session:newest", label: "Newest of the page", updatedAt: Date.now() }],
			hasMore: true,
			nextCursor: 1,
			total: 80,
		}));
		await refresh(page);
		await late.asked;
		late.give();
		await expect(row(page, "session:newest")).toContainText("Newest of the page");
		await expect(row(page, "main")).toHaveClass(/active/);
		expect(pageErrors).toEqual([]);
	});

	test("a session that changed while the list was read is read again, once", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const picker = page.locator("#permissionModeMount").getByRole("button");
		const version = await page.evaluate(() => window.__antre_stores.sessionStore.getByKey("main").version);
		const withMain = (changes) => (body) => ({
			...body,
			sessions: body.sessions.map((session) => (session.key === "main" ? { ...session, ...changes } : session)),
		});
		const late = await holdNextList(page, withMain({ version: version + 1, permissionMode: "plan" }));
		await refresh(page);
		await late.asked;
		// What the events of the server leave out.
		await add(page, "main", { version: version + 2 });
		const again = await holdNextList(page, withMain({ version: version + 2, permissionMode: "plan" }));
		late.give();
		await again.asked;
		await expect(picker).toHaveAccessibleName("Permissions: Accept edits");
		again.give();
		await expect(picker).toHaveAccessibleName("Permissions: Plan");

		// A session made anew starts its versions over: its list is not asked for without end.
		let asked = 0;
		await page.route("**/api/sessions?**", async (route) => {
			asked += 1;
			const response = await route.fetch();
			await route.fulfill({ response, json: withMain({ version: 1 })(await response.json()) });
		});
		await refresh(page);
		await expect.poll(() => asked).toBe(2);
		await page.evaluate(() => fetch("/api/sessions?limit=1&last").then((response) => response.text()));
		expect(asked).toBe(3);
		expect(pageErrors).toEqual([]);
	});

	test("rows move without being drawn again, so the focus stays on them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await add(page, "session:steady", { updatedAt: Date.now() - 2000 });
		const steady = row(page, "session:steady");
		await steady.focus();
		const element = await steady.elementHandle();

		await add(page, "session:above");
		await expect(row(page, "session:above")).toBeVisible();
		await add(page, "session:steady", { updatedAt: Date.now() + 1000, label: "Moved up" });
		await expect(steady).toContainText("Moved up");

		expect(await element.evaluate((node) => node.isConnected)).toBe(true);
		await expect(steady).toBeFocused();
		expect(pageErrors).toEqual([]);
	});
});
