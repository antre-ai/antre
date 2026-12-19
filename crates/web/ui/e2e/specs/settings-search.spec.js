const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

test.describe("Settings search", () => {
	test("filters the navigation and Enter opens the first match", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const search = page.getByRole("searchbox", { name: "Find a setting" });
		await search.fill("mem");
		const items = page.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link");
		await expect(items).toHaveCount(1);
		await expect(items).toHaveText("Memory");
		await expect(page.locator(".settings-sidebar-nav .settings-group-label")).toHaveText(["General"]);
		await search.press("Enter");
		await expect(page).toHaveURL(/\/settings\/memory$/);
		expect(pageErrors).toEqual([]);
	});

	test("says so when nothing matches, and clearing restores the list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const search = page.getByRole("searchbox", { name: "Find a setting" });
		await search.fill("zzzz");
		await expect(page.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link")).toHaveCount(0);
		await expect(page.getByText("No setting matches", { exact: true })).toBeVisible();
		await search.fill("");
		await expect(page.getByRole("link", { name: "Memory", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
