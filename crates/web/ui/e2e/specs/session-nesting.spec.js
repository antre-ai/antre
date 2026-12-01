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

function paddingLeft(row) {
	return row.evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingLeft));
}

/** Keys of the rows in display order. */
function rowOrder(page) {
	return page
		.locator("#sessionList .session-item")
		.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-session-key")));
}

async function newSession(page, label) {
	const key = `session:nesting-${label}-${Date.now()}`;
	await expectRpcOk(page, "sessions.resolve", { key });
	await expectRpcOk(page, "sessions.patch", { key, label });
	return key;
}

async function fork(page, key, label) {
	const res = await sendRpcFromPage(page, "sessions.fork", { key, label });
	expect(res?.ok).toBe(true);
	return res.payload.sessionKey;
}

test.describe("Sub-sessions in the session list", () => {
	const created = [];

	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test.afterEach(async ({ page }) => {
		for (const key of created.splice(0).reverse()) {
			await sendRpcFromPage(page, "sessions.delete", { key, force: true });
		}
	});

	test("a fork opened from the menu sits indented under its parent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const parent = await newSession(page, "parent");
		created.push(parent);
		await page.evaluate((key) => window.__antre_modules.sessions.switchSession(key), parent);
		await waitForChatSessionReady(page);

		await sessionRow(page, parent).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Fork", exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value))
			.not.toBe(parent);
		const child = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
		created.push(child);

		await expect(sessionRow(page, child)).toBeVisible();
		expect(await paddingLeft(sessionRow(page, child))).toBeGreaterThan(await paddingLeft(sessionRow(page, parent)));
		const order = await rowOrder(page);
		expect(order.indexOf(child)).toBe(order.indexOf(parent) + 1);

		await page.reload();
		await waitForWsConnected(page);
		await expect(sessionRow(page, child)).toBeVisible();
		expect(await paddingLeft(sessionRow(page, child))).toBeGreaterThan(await paddingLeft(sessionRow(page, parent)));
		expect(pageErrors).toEqual([]);
	});

	test("an update without the parent keeps the sub-session nested", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const parent = await newSession(page, "kept");
		created.push(parent);
		const child = await fork(page, parent, "kept child");
		created.push(child);
		await page.evaluate((key) => window.__antre_modules.sessions.switchSession(key), child);
		await expect(sessionRow(page, child)).toBeVisible();

		await page.evaluate((key) => {
			window.__antre_stores.sessionStore.upsert({ key, label: "kept child", messageCount: 0 });
		}, child);
		expect(await paddingLeft(sessionRow(page, child))).toBeGreaterThan(await paddingLeft(sessionRow(page, parent)));
		expect(pageErrors).toEqual([]);
	});

	test("a sub-session whose parent is filtered out still shows under it, dimmed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const parent = await newSession(page, "archived");
		created.push(parent);
		const child = await fork(page, parent, "live child");
		created.push(child);
		await expectRpcOk(page, "sessions.patch", { key: parent, archived: true });
		await page.reload();
		await waitForWsConnected(page);

		const parentRow = sessionRow(page, parent);
		await expect(parentRow).toBeVisible();
		await expect(parentRow).toHaveClass(/filtered-context/);
		await expect(sessionRow(page, child)).toBeVisible();
		await expect(sessionRow(page, child)).not.toHaveClass(/filtered-context/);
		expect(await paddingLeft(sessionRow(page, child))).toBeGreaterThan(await paddingLeft(parentRow));
		const order = await rowOrder(page);
		expect(order.indexOf(child)).toBe(order.indexOf(parent) + 1);
		expect(pageErrors).toEqual([]);
	});
});
