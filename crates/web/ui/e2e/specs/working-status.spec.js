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

	for (const viewport of [
		{ name: "desktop", width: 1280, height: 860 },
		{ name: "phone", width: 390, height: 844 },
	]) {
		test(`${viewport.name} shows Working and the timer under the last message, on the left`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize({ width: viewport.width, height: viewport.height });
			const status = page.locator("#messages .thread-working");
			await expect(status).toHaveCount(0);

			await setReplying(page, true);
			await expect(status).toBeVisible();
			await expect(status).toHaveText(/^Working · \d+s$/);
			await expect(status).toHaveText(/^Working · [1-9]\d*s$/, { timeout: 3_000 });
			await expect(page.locator("#chatComposer [data-testid='working-status']")).toHaveCount(0);
			await expect(page.locator(".chat-toolbar [data-testid='working-status']")).toHaveCount(0);

			const placement = await page.evaluate(() => {
				const box = document.getElementById("messages");
				const timer = box?.querySelector(".thread-working");
				const items = [...(box?.querySelectorAll(".msg") ?? [])];
				const last = items[items.length - 1];
				if (!(box && timer)) throw new Error("timer missing");
				const timerRect = timer.getBoundingClientRect();
				const lastRect = last ? last.getBoundingClientRect() : null;
				const style = getComputedStyle(box);
				return {
					left: timerRect.left - box.getBoundingClientRect().left - Number.parseFloat(style.paddingLeft),
					belowLast: lastRect ? timerRect.top >= lastRect.bottom - 1 : true,
				};
			});
			expect(placement.left).toBeLessThanOrEqual(8);
			expect(placement.belowLast).toBe(true);

			await setReplying(page, false);
			await expect(status).toHaveCount(0);
			expect(pageErrors).toEqual([]);
		});
	}
});
