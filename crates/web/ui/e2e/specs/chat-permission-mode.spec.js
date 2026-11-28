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
		await expectRpcOk(page, "sessions.patch", { key: "main", autoApprove: null });
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test.afterEach(async ({ page }) => {
		await expectRpcOk(page, "sessions.patch", { key: "main", autoApprove: null });
	});

	test("a session starts in Ask mode and the menu offers both modes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(picker(page)).toHaveAccessibleName("Permissions: Ask");
		await picker(page).click();
		const menu = page.getByRole("menu", { name: "Permissions", exact: true });
		const items = menu.getByRole("menuitemradio");
		await expect(items).toHaveCount(2);
		await expect(items.first()).toHaveAttribute("aria-checked", "true");
		await expect(items.last()).toHaveAttribute("aria-checked", "false");
		await expect(items.last()).toContainText("asks you only for risky ones");
		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("Auto is saved on the session and survives a reload", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chooseMode(page, "Auto");
		await expect(picker(page)).toHaveAccessibleName("Permissions: Auto");
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expect(picker(page)).toHaveAccessibleName("Permissions: Auto");
		await chooseMode(page, "Ask");
		await expect(picker(page)).toHaveAccessibleName("Permissions: Ask");
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expect(picker(page)).toHaveAccessibleName("Permissions: Ask");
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

	test("the picker is reachable on a phone and translated", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(picker(page)).toBeInViewport();
		await setLocale(page, "fr");
		await expect(picker(page)).toHaveAccessibleName("Permissions: Demander");
		await setLocale(page, "en");
		expect(pageErrors).toEqual([]);
	});
});
