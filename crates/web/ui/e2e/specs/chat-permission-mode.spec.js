const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function openChat(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
}

async function setLocale(page, lng) {
	await page.evaluate(async (locale) => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		const appUrl = new URL(appScript.src, window.location.origin);
		const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
		const i18n = await import(`${prefix}js/i18n.js`);
		await i18n.setLocale(locale);
	}, lng);
	await expect(page.locator("html")).toHaveAttribute("lang", lng);
}

function picker(page) {
	return page.locator("#permissionModeMount").getByRole("button");
}

async function chooseMode(page, name) {
	await picker(page).click();
	const menu = page.getByRole("menu", { name: "Permissions", exact: true });
	await menu.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }).click();
	await expect(menu).toHaveCount(0);
}

test.describe("Permission mode", () => {
	test.beforeEach(async ({ page }) => {
		await openChat(page);
		await expectRpcOk(page, "sessions.patch", { key: "main", autoApprove: null, permissionMode: null });
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test.afterEach(async ({ page }) => {
		await expectRpcOk(page, "sessions.patch", { key: "main", autoApprove: null, permissionMode: null });
	});

	test("a session starts in the configured mode and the menu offers all five", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(picker(page)).toHaveAccessibleName("Permissions: Accept edits");
		await picker(page).click();
		const menu = page.getByRole("menu", { name: "Permissions", exact: true });
		const items = menu.getByRole("menuitemradio");
		await expect(items).toHaveCount(5);
		await expect(items.nth(1)).toHaveAttribute("aria-checked", "true");
		await expect(items.nth(2)).toContainText("Read-only until you approve");
		await expect(items.nth(4)).toContainText("except dangerous commands");
		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("the chosen mode is saved on the session and survives a reload", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		for (const [name, stored] of [
			["Plan", "plan"],
			["Auto", "auto"],
			["Ask", "default"],
		]) {
			await chooseMode(page, name);
			await expect(picker(page)).toHaveAccessibleName(`Permissions: ${name}`);
			await page.reload();
			await waitForWsConnected(page);
			await waitForChatSessionReady(page);
			await expect(picker(page)).toHaveAccessibleName(`Permissions: ${name}`);
			const listed = await expectRpcOk(page, "sessions.list", {});
			const sessions = Array.isArray(listed.payload) ? listed.payload : listed.payload?.sessions || [];
			const main = sessions.find((entry) => entry.key === "main");
			expect(main.permissionMode).toBe(stored);
		}
		expect(pageErrors).toEqual([]);
	});

	test("the header says the mode of the session before the list is read", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "sessions.patch", { key: "main", permissionMode: "plan" });
		let give;
		const given = new Promise((resolve) => {
			give = resolve;
		});
		await page.route("**/api/sessions?**", async (route) => {
			await given;
			await route.continue();
		});
		await page.reload();
		await expect(picker(page)).toHaveAccessibleName("Permissions: Plan");
		give();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expect(picker(page)).toHaveAccessibleName("Permissions: Plan");
		expect(pageErrors).toEqual([]);
	});

	test("sessions that only turned auto on still show Auto", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "sessions.patch", { key: "main", autoApprove: true });
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expect(picker(page)).toHaveAccessibleName("Permissions: Auto");
		expect(pageErrors).toEqual([]);
	});

	test("a call the auto mode flags shows its reason on the approval card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "system-event", {
			event: "exec.approval.requested",
			payload: {
				requestId: "req-auto",
				command: "git push --force origin main",
				reason: "rewrites the shared main branch",
				sessionKey: "main",
				expiresAtMs: Date.now() + 30_000,
			},
		});
		const card = page.locator('.approval-dock [data-request-id="req-auto"]');
		await expect(card.locator(".approval-cmd")).toHaveText("git push --force origin main");
		await expect(card.locator(".approval-reason")).toHaveText("Auto mode flagged: rewrites the shared main branch");
		await expectRpcOk(page, "system-event", {
			event: "exec.approval.resolved",
			payload: { requestId: "req-auto", decision: "denied", sessionKey: "main" },
		});
		await expect(card).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the picker sits under the message box with its full label", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(page.locator("#chatComposer #permissionModeMount")).toHaveCount(1);
		await expect(page.locator(".chat-toolbar #permissionModeMount")).toHaveCount(0);
		await expect(picker(page)).toContainText("Accept edits");
		const clipped = await picker(page).evaluate((button) => button.scrollWidth > button.clientWidth + 1);
		expect(clipped).toBe(false);
		expect(pageErrors).toEqual([]);
	});

	test("the picker is reachable on a phone and translated", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(picker(page)).toBeInViewport();
		await setLocale(page, "fr");
		await expect(picker(page)).toHaveAccessibleName("Permissions\u00a0: Accepter les modifications");
		await setLocale(page, "en");
		expect(pageErrors).toEqual([]);
	});
});
