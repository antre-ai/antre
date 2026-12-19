const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function runSlash(page, command) {
	const input = page.locator("#chatInput");
	await input.fill(command);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Enter");
}

test.describe("/model", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("/model opens the picker and resolves names on the server", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const resolved = await expectRpcOk(page, "models.resolve", { query: "no-such-model-xyz" });
		expect(resolved.payload).toEqual({ model: null, others: [] });

		await runSlash(page, "/model");
		const search = page.getByRole("combobox", { name: "Search models or coding agents…", exact: true });
		await expect(search).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(search).toHaveCount(0);

		await runSlash(page, "/model no-such-model-xyz");
		await expect(page.getByText("No model matches “no-such-model-xyz”.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
