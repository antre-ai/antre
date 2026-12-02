const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

async function setReplying(page, replying) {
	await page.evaluate((value) => {
		var store = window.__antre_modules["stores/session-store"].sessionStore;
		store.activeSession.value.replying.value = value;
	}, replying);
}

test.describe("Working status", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("desktop shows the run timer in the composer bar", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 1280, height: 860 });
		const composerStatus = page.locator("#composerWorkingMount .an-working");
		await expect(composerStatus).toHaveCount(0);

		await setReplying(page, true);
		await expect(composerStatus).toBeVisible();
		await expect(composerStatus).toHaveText(/^\d+s$/);
		await expect(page.locator(".session-working")).toBeHidden();

		await setReplying(page, false);
		await expect(composerStatus).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("phone shows Working and the timer under the session title", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await setReplying(page, true);

		const status = page.locator(".chat-toolbar .session-working");
		await expect(status).toBeVisible();
		await expect(status).toHaveText(/^Working · \d+s$/);
		await expect(page.locator("#composerWorkingMount .an-working")).toBeHidden();
		await expect(status).toHaveText(/^Working · [1-9]\d*s$/, { timeout: 3_000 });

		await setReplying(page, false);
		await expect(status).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
