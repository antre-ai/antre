const { expect, test } = require("../base-test");
const {
	createSession,
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

function activeSessionKey(page) {
	return page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
}

function sessionRow(page, key) {
	return page.locator(`#sessionList .session-item[data-session-key="${key}"]`);
}

function rowIn(container, key) {
	return container.locator(`.session-item[data-session-key="${key}"]`);
}

function section(page, name) {
	return page.locator("#sessionList").getByRole("region", { name, exact: true });
}

async function createGroup(page, name) {
	await page.getByRole("button", { name: "New group", exact: true }).click();
	const input = page.getByRole("textbox", { name: "Group name", exact: true });
	await input.fill(name);
	await input.press("Enter");
	await expect(section(page, name)).toBeVisible();
}

/** Groups and pins are server state shared by every test: start from none. */
async function resetOrganization(page) {
	const res = await sendRpcFromPage(page, "sessions.organization", {});
	const organization = res?.payload || { groups: [], placements: {} };
	for (const group of organization.groups) {
		await expectRpcOk(page, "sessions.groups.delete", { id: group.id });
	}
	for (const [key, placement] of Object.entries(organization.placements)) {
		if (placement.pinned) await expectRpcOk(page, "sessions.pin", { key, pinned: false });
	}
	await page.evaluate(() => localStorage.removeItem("antre-collapsed-session-groups"));
}

test.describe("Session list groups, pins and filters", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await resetOrganization(page);
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test.afterEach(async ({ page }) => {
		await resetOrganization(page);
	});

	test("a session moved to a group stays there after a reload, until the group is deleted", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createSession(page);
		const key = await activeSessionKey(page);
		await createGroup(page, "Work");

		await sessionRow(page, key).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to group…", exact: true }).click();
		await page.getByRole("menuitem", { name: "Work", exact: true }).click();
		await expect(rowIn(section(page, "Work"), key)).toBeVisible();

		await page.reload();
		await waitForWsConnected(page);
		await expect(rowIn(section(page, "Work"), key)).toBeVisible();

		await section(page, "Work").getByRole("button", { name: "Actions for Work", exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete group", exact: true }).click();
		await expect(section(page, "Work")).toHaveCount(0);
		await expect(sessionRow(page, key)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a group can be created from a session's menu with the session in it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createSession(page);
		const key = await activeSessionKey(page);
		await sessionRow(page, key).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to group…", exact: true }).click();
		await page.getByRole("menuitem", { name: "New group", exact: true }).click();
		const input = page.getByRole("textbox", { name: "Group name", exact: true });
		await input.fill("Later");
		await input.press("Enter");
		await expect(rowIn(section(page, "Later"), key)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("dragging a row onto a section moves or pins it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createSession(page);
		const key = await activeSessionKey(page);
		await createGroup(page, "Review");

		await sessionRow(page, key).dragTo(section(page, "Review"));
		await expect(rowIn(section(page, "Review"), key)).toBeVisible();

		await sessionRow(page, "main").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
		await expect(rowIn(section(page, "Pinned"), "main")).toBeVisible();
		await sessionRow(page, key).dragTo(section(page, "Pinned"));
		await expect(rowIn(section(page, "Pinned"), key)).toBeVisible();

		await sessionRow(page, key).dragTo(section(page, "Sessions"));
		await expect(rowIn(section(page, "Sessions"), key)).toBeVisible();
		await expect(rowIn(section(page, "Pinned"), key)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a section collapses and remembers it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createGroup(page, "Old");
		await expectRpcOk(page, "sessions.move", {
			key: "main",
			groupId: (await sendRpcFromPage(page, "sessions.organization", {})).payload.groups[0].id,
		});
		const toggle = section(page, "Old").getByRole("button", { name: /^Old/ });
		await expect(rowIn(section(page, "Old"), "main")).toBeVisible();
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "false");
		await expect(sessionRow(page, "main")).toHaveCount(0);
		await page.reload();
		await waitForWsConnected(page);
		await expect(section(page, "Old").getByRole("button", { name: /^Old/ })).toHaveAttribute("aria-expanded", "false");
		expect(pageErrors).toEqual([]);
	});

	test("the status filter shows running sessions only", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createSession(page);
		const key = await activeSessionKey(page);
		const filters = page.getByRole("group", { name: "Filter by status", exact: true });
		await page.evaluate((k) => {
			window.__antre_stores.sessionStore.getByKey(k).replying.value = true;
		}, key);

		await filters.getByRole("button", { name: "Running", exact: true }).click();
		await expect(sessionRow(page, key)).toBeVisible();
		await expect(sessionRow(page, "main")).toHaveCount(0);

		await filters.getByRole("button", { name: "All", exact: true }).click();
		await expect(sessionRow(page, "main")).toBeVisible();
		await page.evaluate((k) => {
			window.__antre_stores.sessionStore.getByKey(k).replying.value = false;
		}, key);
		expect(pageErrors).toEqual([]);
	});
});
