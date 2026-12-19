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

/** A parent's sub-sessions start folded unless one of them is open. */
async function expandChildren(page, parentKey) {
	const toggle = sessionRow(page, parentKey).getByRole("button", { name: "1 sub-session", exact: true });
	await expect(toggle).toBeVisible();
	if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
	await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

function parentOf(page, key) {
	return page.evaluate((k) => window.__antre_stores.sessionStore.getByKey(k)?.parentSessionKey || "", key);
}

test.describe("Nesting sessions from the session menu", () => {
	const created = [];

	async function newSession(page, name) {
		const label = `${name} ${Date.now()}`;
		const key = `session:reparent-${name}-${Date.now()}`;
		await expectRpcOk(page, "sessions.resolve", { key });
		await expectRpcOk(page, "sessions.patch", { key, label });
		created.push(key);
		await expect(sessionRow(page, key)).toBeVisible();
		return { key, label };
	}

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

	test("a session nested from the menu moves under its parent, then back to the top level", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const parent = await newSession(page, "parent");
		const child = await newSession(page, "child");

		await sessionRow(page, child.key).click({ button: "right" });
		await expect(page.getByRole("menuitem", { name: "Nest under…", exact: true })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Move to top level", exact: true })).toHaveCount(0);
		await page.getByRole("menuitem", { name: "Nest under…", exact: true }).click();
		await page.getByRole("dialog").getByRole("combobox", { name: "Search for a session" }).fill(parent.label);
		await page.getByRole("option", { name: parent.label }).click();
		await expect(page.getByRole("dialog")).toHaveCount(0);

		await expect.poll(() => parentOf(page, child.key)).toBe(parent.key);
		await expandChildren(page, parent.key);
		await expect
			.poll(
				async () =>
					(await paddingLeft(sessionRow(page, child.key))) > (await paddingLeft(sessionRow(page, parent.key))),
			)
			.toBe(true);

		await page.reload();
		await waitForWsConnected(page);
		await expect(sessionRow(page, parent.key)).toBeVisible();
		await expandChildren(page, parent.key);
		await expect(sessionRow(page, child.key)).toBeVisible();
		expect(await paddingLeft(sessionRow(page, child.key))).toBeGreaterThan(
			await paddingLeft(sessionRow(page, parent.key)),
		);

		await sessionRow(page, child.key).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to top level", exact: true }).click();
		await expect.poll(() => parentOf(page, child.key)).toBe("");
		await expect
			.poll(
				async () =>
					(await paddingLeft(sessionRow(page, child.key))) === (await paddingLeft(sessionRow(page, parent.key))),
			)
			.toBe(true);
		expect(pageErrors).toEqual([]);
	});

	test("a session's own descendants are not offered as its parent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const parent = await newSession(page, "root");
		const child = await newSession(page, "leaf");
		const other = await newSession(page, "other");
		await expectRpcOk(page, "sessions.patch", { key: child.key, parentSessionKey: parent.key });
		await expect.poll(() => parentOf(page, child.key)).toBe(parent.key);

		await sessionRow(page, parent.key).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Nest under…", exact: true }).click();
		await expect(page.getByRole("option", { name: other.label })).toBeVisible();
		await expect(page.getByRole("option", { name: child.label })).toHaveCount(0);
		await expect(page.getByRole("option", { name: parent.label })).toHaveCount(0);
		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("the server refuses a cycle and an unknown parent", async ({ page }) => {
		const parent = await newSession(page, "top");
		const child = await newSession(page, "below");
		await expectRpcOk(page, "sessions.patch", { key: child.key, parentSessionKey: parent.key });

		const cycle = await sendRpcFromPage(page, "sessions.patch", { key: parent.key, parentSessionKey: child.key });
		expect(cycle?.ok).toBe(false);
		const unknown = await sendRpcFromPage(page, "sessions.patch", {
			key: child.key,
			parentSessionKey: "session:does-not-exist",
		});
		expect(unknown?.ok).toBe(false);
		expect(await parentOf(page, child.key)).toBe(parent.key);
	});
});
