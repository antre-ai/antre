const { expect, test } = require("../base-test");
const {
	navigateAndWait,
	offerMockModels,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function openChat(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
}

test.describe("Composer settings on phones", () => {
	test("keeps send on the bar's single line and moves model settings to a sheet", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await openChat(page);

		const chip = page.locator("#chatComposer").getByRole("button", { description: "Message settings", exact: true });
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

	test("a long model name is cut before the effort", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await openChat(page);
		await waitForChatSessionReady(page);
		await offerMockModels(page);
		await page.evaluate(() => {
			const { modelStore } = window.__antre_stores;
			const [first, ...others] = modelStore.models.value;
			modelStore.setAll([{ ...first, displayName: "A model whose name is far too long for a phone" }, ...others]);
			modelStore.setReasoningEffort("high");
		});
		const chip = page.locator("#chatComposer").getByRole("button", { description: "Message settings", exact: true });
		const effort = chip.getByText("· High", { exact: true });
		await expect(effort).toBeVisible();
		const modelName = chip.getByText("A model whose name is far too long for a phone", { exact: true });
		// The bar first gives up the text of the permissions.
		await expect.poll(async () => (await modelName.boundingBox()).width).toBeGreaterThan(60);
		const [name, effortBox, chipBox] = await Promise.all([modelName, effort, chip].map((part) => part.boundingBox()));
		expect(effortBox.x).toBeGreaterThanOrEqual(name.x + name.width - 1);
		expect(effortBox.x + effortBox.width).toBeLessThanOrEqual(chipBox.x + chipBox.width);
		expect(pageErrors).toEqual([]);
	});

	test("keeps the separate controls and a round send button on wide screens", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 1280, height: 800 });
		await openChat(page);

		await expect(
			page.locator("#chatComposer").getByRole("button", { description: "Message settings", exact: true }),
		).toBeHidden();
		await expect(page.locator("#modelComboBtn")).toBeVisible();
		const radius = await page.locator("#sendBtn").evaluate((element) => getComputedStyle(element).borderTopLeftRadius);
		expect(Number.parseFloat(radius)).toBeGreaterThanOrEqual(17);
		expect(pageErrors).toEqual([]);
	});
});
