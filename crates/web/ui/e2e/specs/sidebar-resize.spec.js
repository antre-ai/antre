const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

function sidebarWidth(page) {
	return page.locator("#sessionsPanel").evaluate((panel) => Math.round(panel.getBoundingClientRect().width));
}

test.describe("Resizable sidebar", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await page.evaluate(() => localStorage.removeItem("antre-sidebar-width"));
		await page.reload();
		await expect(page.getByRole("separator", { name: "Resize the sidebar" })).toBeAttached();
	});

	test("arrow keys resize it and the width survives a reload", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const handle = page.getByRole("separator", { name: "Resize the sidebar" });
		await expect.poll(() => sidebarWidth(page)).toBe(264);
		await handle.focus();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		await expect.poll(() => sidebarWidth(page)).toBe(312);
		await expect(handle).toHaveAttribute("aria-valuenow", "312");

		await page.reload();
		await expect(page.getByRole("separator", { name: "Resize the sidebar" })).toBeAttached();
		await expect.poll(() => sidebarWidth(page)).toBe(312);
		expect(pageErrors).toEqual([]);
	});

	test("dragging resizes within bounds and a double-click resets it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const handle = page.getByRole("separator", { name: "Resize the sidebar" });
		const box = await handle.boundingBox();
		if (!box) throw new Error("sidebar handle has no box");
		const y = box.y + box.height / 2;
		await page.mouse.move(box.x + box.width / 2, y);
		await page.mouse.down();
		await page.mouse.move(box.x + 60, y, { steps: 4 });
		await page.mouse.up();
		await expect.poll(() => sidebarWidth(page)).toBeGreaterThan(300);

		await page.mouse.move(box.x + 60, y);
		await page.mouse.down();
		await page.mouse.move(box.x + 900, y, { steps: 4 });
		await page.mouse.up();
		await expect.poll(() => sidebarWidth(page)).toBe(480);

		await handle.dblclick();
		await expect.poll(() => sidebarWidth(page)).toBe(264);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Resizable sidebar on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test("the drawer has no resize handle", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await expect(page.getByRole("separator", { name: "Resize the sidebar" })).toBeHidden();
		expect(pageErrors).toEqual([]);
	});
});
