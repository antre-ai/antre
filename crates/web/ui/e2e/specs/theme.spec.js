const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

test.describe("Theme", () => {
	test("pages carry no separate theme toggle (it lives in the account menu)", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await expect(page.getByRole("button", { name: "Settings and account", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: /theme/i })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("Settings › Appearance switches the theme and remembers it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/appearance");
		await expect(page.getByRole("heading", { name: "Appearance", exact: true })).toBeVisible();
		const themes = page.getByRole("radiogroup", { name: "Theme" });
		await expect(themes.getByRole("radio", { name: "System", exact: true })).toBeChecked();

		await themes.getByText("Dark", { exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(themes.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();

		await page.reload();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(themes.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();

		await themes.getByText("Light", { exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		expect(pageErrors).toEqual([]);
	});
});
