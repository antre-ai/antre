const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

test.describe("Theme", () => {
	test("pages carry no separate theme toggle (it lives in Settings › Appearance)", async ({ page }) => {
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

	test("without its colours, the page still says where one is", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.emulateMedia({ forcedColors: "active" });
		const line = (element) => {
			const { outlineStyle, outlineWidth } = getComputedStyle(element);
			return outlineStyle === "none" ? "none" : outlineWidth;
		};
		await navigateAndWait(page, "/chats/main");
		const row = page.locator('#sessionList .session-item[data-session-key="main"]');
		await expect(row).toHaveAttribute("aria-current", "page");
		expect(await row.evaluate(line)).toBe("2px");
		await page.keyboard.press("Tab");
		await row.focus();
		expect(await row.evaluate(line)).toBe("5px");

		await navigateAndWait(page, "/settings/appearance");
		const menu = page.getByRole("navigation", { name: "Settings", exact: true });
		const section = menu.getByRole("link", { name: "Appearance", exact: true });
		await expect(section).toHaveAttribute("aria-current", "page");
		expect(await section.evaluate(line)).toBe("2px");
		expect(pageErrors).toEqual([]);
	});
});
