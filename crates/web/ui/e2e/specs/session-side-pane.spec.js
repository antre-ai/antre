const { expect, test } = require("../base-test");
const { createSession, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

test.describe("Session beside the chat", () => {
	test("a session opens embedded in the side dock and closes with its tab", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await createSession(page);
		const otherKey = await page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
		expect(otherKey).not.toBe("main");
		await page.locator('.session-item[data-session-key="main"]').click();
		await expect(page).toHaveURL(/\/chats\/main$/);

		const row = page.locator(`.session-item[data-session-key="${otherKey}"]`);
		await row.locator(".session-menu-btn").click();
		await page.getByRole("menuitem", { name: "Open beside this session", exact: true }).click();

		const dock = page.getByTestId("side-dock");
		const frame = dock.locator("iframe");
		await expect(frame).toBeVisible();
		await expect(frame).toHaveAttribute("src", `/chats/${otherKey.replace(/:/g, "/")}?embed=1`);
		const embedded = frame.contentFrame();
		await expect(embedded.locator("body")).toHaveClass(/is-embedded/);
		await expect(embedded.locator("#chatInput")).toBeVisible();
		await expect(embedded.locator("#sessionsPanel")).toBeHidden();
		await expect(embedded.locator("#sideDockMount")).toBeHidden();
		// Even where the pane is as narrow as a phone, there is no sidebar to open.
		await page.setViewportSize({ width: 1000, height: 800 });
		await expect(embedded.locator("#chatMenuBtn")).toHaveCount(1);
		await expect(embedded.locator("#chatMenuBtn")).toBeHidden();

		const dockBox = await dock.boundingBox();
		const mainBox = await page.locator("#pageContent").boundingBox();
		expect(dockBox && mainBox && dockBox.width >= mainBox.width / 2 - 2).toBe(true);

		await dock
			.getByRole("button", { name: /^Close / })
			.first()
			.click();
		await expect(frame).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the open session has no entry to open it beside itself", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await page.locator('.session-item[data-session-key="main"] .session-menu-btn').click();
		await expect(page.getByRole("menuitem", { name: "Pin", exact: true })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Open beside this session", exact: true })).toHaveCount(0);
		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});
});
