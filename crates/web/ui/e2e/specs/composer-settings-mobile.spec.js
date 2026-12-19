const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

async function openChat(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
}

test.describe("Composer settings on phones", () => {
	test("keeps send on the bar's single line and moves model settings to a sheet", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await openChat(page);

		const chip = page.locator("#chatComposer").getByTitle("Message settings", { exact: true });
		await expect(chip).toBeVisible();
		await expect(page.locator("#modelComboBtn")).toBeHidden();

		const attach = await page.locator("#attachBtn").boundingBox();
		const send = await page.locator("#sendBtn").boundingBox();
		expect(Math.abs(attach.y + attach.height / 2 - (send.y + send.height / 2))).toBeLessThan(2);

		expect(send.width).toBe(send.height);

		await chip.click();
		const sheet = page.getByRole("dialog", { name: "Message settings", exact: true });
		await expect(sheet).toBeVisible();
		await expect(sheet.getByRole("group", { name: "Model", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(sheet).toHaveCount(0);

		await chip.click();
		await expect(sheet).toBeVisible();
		await page.mouse.click(10, 10);
		await expect(sheet).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("keeps the separate controls and a round send button on wide screens", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 1280, height: 800 });
		await openChat(page);

		await expect(page.locator("#chatComposer").getByTitle("Message settings", { exact: true })).toBeHidden();
		await expect(page.locator("#modelComboBtn")).toBeVisible();
		const radius = await page.locator("#sendBtn").evaluate((element) => getComputedStyle(element).borderTopLeftRadius);
		expect(Number.parseFloat(radius)).toBeGreaterThanOrEqual(17);
		expect(pageErrors).toEqual([]);
	});
});
