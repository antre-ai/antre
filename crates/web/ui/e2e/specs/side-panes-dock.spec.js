const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

const MOD = process.platform === "darwin" ? "Meta" : "Control";

test.describe("Side panes dock", () => {
	test.beforeEach(async ({ page }) => {
		await openChat(page);
	});

	test("opens panes from the menu, switches, reorders and closes them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(dock(page)).toHaveCount(0);

		await openPaneFromMenu(page, "Files");
		await expect(dock(page)).toBeVisible();
		await dock(page).getByRole("button", { name: "Open a pane", exact: true }).click();
		await page.getByRole("menuitemradio", { name: /^Changes/ }).click();
		const tabs = dock(page).getByRole("tab");
		await expect(tabs).toHaveText(["Files", "Changes"]);
		await expect(dock(page).getByRole("tab", { name: "Changes", exact: true })).toHaveAttribute(
			"aria-selected",
			"true",
		);

		await dock(page).getByRole("tab", { name: "Changes", exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move left", exact: true }).click();
		await expect(tabs).toHaveText(["Changes", "Files"]);

		await dock(page).getByRole("tab", { name: "Files", exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Close the others", exact: true }).click();
		await expect(tabs).toHaveText(["Files"]);

		await dock(page).getByRole("button", { name: "Close Files", exact: true }).click();
		await expect(dock(page)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("keeps each session's panes across reloads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Changes");
		await page.reload();
		await expect(dock(page).getByRole("tab", { name: "Changes", exact: true })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		const stored = await page.evaluate(() => localStorage.getItem("antre-panes:main"));
		expect(JSON.parse(stored)).toEqual({ open: ["core/pane.changes"], active: "core/pane.changes" });
		expect(pageErrors).toEqual([]);
	});

	test("Mod+Alt+digit toggles a pane and Mod+Alt+0 closes the dock", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.locator("#chatInput").click();
		await page.keyboard.press(`${MOD}+Alt+Digit3`);
		await expect(dock(page).getByRole("tab", { name: "Changes", exact: true })).toBeVisible();
		await page.keyboard.press(`${MOD}+Alt+Digit2`);
		await expect(dock(page).getByRole("tab", { name: "Files", exact: true })).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press(`${MOD}+Alt+Digit2`);
		await expect(dock(page).getByRole("tab", { name: "Files", exact: true })).toHaveCount(0);
		await page.keyboard.press(`${MOD}+Alt+Digit0`);
		await expect(dock(page)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the dock resizes with the keyboard", async ({ page }) => {
		await openPaneFromMenu(page, "Files");
		const handle = dock(page).getByRole("separator", { name: "Resize the panes", exact: true });
		const before = Number(await handle.getAttribute("aria-valuenow"));
		await handle.focus();
		await page.keyboard.press("ArrowLeft");
		await expect(handle).toHaveAttribute("aria-valuenow", String(before + 24));
	});

	test("on a phone the dock covers the screen", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 780 });
		await openPaneFromMenu(page, "Files");
		const box = await dock(page).boundingBox();
		expect(box.x).toBe(0);
		expect(Math.round(box.width)).toBe(390);
		await expect(dock(page).getByRole("separator")).toBeHidden();
	});
});
