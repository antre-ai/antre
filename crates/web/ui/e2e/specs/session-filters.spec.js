const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

test.describe("Filters of the session list", () => {
	test("a filter that leaves nothing says so, and one button shows every session again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const list = page.locator("#sessionList");
		await expect(list.locator(".session-item").first()).toBeVisible();

		await page.getByRole("radio", { name: "Running", exact: true }).click();
		await expect(list.getByText("No session is running", { exact: true })).toBeVisible();
		// Headings of sections with nothing in them would only be noise.
		await expect(list.locator(".session-section-header")).toHaveCount(0);

		await list.getByRole("button", { name: "Show all sessions", exact: true }).press("Enter");
		await expect(page.getByRole("radio", { name: "All", exact: true })).toBeChecked();
		await expect(page.getByRole("radio", { name: "All", exact: true })).toBeFocused();
		await expect(list.locator(".session-item").first()).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
