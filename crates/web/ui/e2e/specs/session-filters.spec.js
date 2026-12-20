const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

test.describe("Filters of the session list", () => {
	for (const width of [1280, 390]) {
		test(`the ring of the focus is whole around New group, ${width} px wide`, async ({ page }) => {
			await page.setViewportSize({ width, height: 844 });
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			if (width < 768) await page.getByRole("button", { name: "Open sidebar", exact: true }).first().click();
			const button = page.getByRole("button", { name: "New group", exact: true });
			await page.keyboard.press("Tab");
			await button.focus();
			const cut = await button.evaluate((element) => {
				const { outlineOffset, outlineStyle, outlineWidth } = getComputedStyle(element);
				const ring =
					outlineStyle === "none" ? Number.NaN : Number.parseFloat(outlineOffset) + Number.parseFloat(outlineWidth);
				const list = document.getElementById("sessionList").getBoundingClientRect();
				return list.top - (element.getBoundingClientRect().top - ring);
			});
			expect(cut).toBeLessThanOrEqual(0);
		});
	}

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
