const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const drawer = (page) => page.locator("#sessionsPanel");
const sectionLink = (page, name) => page.getByRole("link", { name, exact: true });

test.describe("Sessions drawer", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("takes the focus, covers the page, and gives the focus back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const menuButton = page.locator("#chatMenuBtn");
		await menuButton.click();
		await expect(drawer(page)).toHaveClass(/open/);
		await expect(page.getByRole("button", { name: "Close sidebar", exact: true })).toBeFocused();
		await expect(menuButton).toHaveAttribute("aria-expanded", "true");
		// What is under it can neither be reached with Tab nor read out.
		await expect(page.locator(".app-main")).toHaveAttribute("inert", "");

		await page.keyboard.press("Escape");
		await expect(drawer(page)).not.toHaveClass(/open/);
		await expect(menuButton).toBeFocused();
		await expect(menuButton).toHaveAttribute("aria-expanded", "false");
		await expect(page.locator(".app-main")).not.toHaveAttribute("inert", "");
		expect(pageErrors).toEqual([]);
	});

	test("the actions of a session are at the end of its row, with or without a time", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() =>
			window.__antre_stores.sessionStore.setAll([
				{ key: "main", label: "main", updatedAt: 0 },
				{ key: "session:phone-timed", label: "Timed", updatedAt: Date.now() },
			]),
		);
		await page.locator("#chatMenuBtn").tap();
		const menus = drawer(page).getByRole("button", { name: /^Actions for (main|Timed)$/ });
		await expect(menus).toHaveCount(2);
		const ends = await menus.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().right));
		expect(Math.abs(ends[0] - ends[1])).toBeLessThan(1);
		expect(pageErrors).toEqual([]);
	});

	test("gives the focus to the message box of the session that is started or chosen in it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const box = page.locator("#chatInput");
		await page.locator("#chatMenuBtn").tap();
		await page.locator("#newSessionBtn").tap();
		await expect(page).toHaveURL(/\/chats\/session\//);
		await expect(drawer(page)).not.toHaveClass(/open/);
		await expect(box).toBeFocused();

		await page.locator("#chatMenuBtn").tap();
		await expect(box).not.toBeFocused();
		await page.locator('#sessionList .session-item[data-session-key="main"] [data-label-text]').tap();
		await expect(page).toHaveURL(/\/chats\/main$/);
		await expect(box).toBeFocused();

		// From another page, which the chat replaces.
		await navigateAndWait(page, "/settings/profile");
		await page.getByRole("button", { name: "Back to the list of settings", exact: true }).tap();
		await page.getByRole("link", { name: "Back to sessions", exact: true }).tap();
		await page.locator("#chatMenuBtn").tap();
		await page.locator("#newSessionBtn").tap();
		await expect(page).toHaveURL(/\/chats\/session\//);
		await expect(box).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("leaves the page usable when the window grows while it is open", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.locator("#chatMenuBtn").click();
		await expect(page.locator(".app-main")).toHaveAttribute("inert", "");
		await page.setViewportSize({ width: 1000, height: 800 });
		await expect(page.locator(".app-main")).not.toHaveAttribute("inert", "");
		expect(pageErrors).toEqual([]);
	});

	test("the … of a row opens its menu over the drawer, which stays open", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const key = `session:phone-${Date.now()}`;
		await expectRpcOk(page, "sessions.resolve", { key });
		await page.locator("#chatMenuBtn").click();
		await page.locator(`#sessionList .session-item[data-session-key="${key}"]`).tap();
		await expect(drawer(page)).not.toHaveClass(/open/);
		await page.locator("#chatMenuBtn").click();
		const row = page.locator('#sessionList .session-item[data-session-key="main"]');
		const button = row.getByRole("button", { name: /^Actions for / });
		await button.scrollIntoViewIfNeeded();
		await expect(button).toBeInViewport();
		await expect(row.locator(".session-menu-btn")).toHaveCSS("opacity", "1");
		await button.tap();
		const menu = page.getByRole("menu");
		await expect(menu.getByRole("menuitem", { name: "Pin", exact: true })).toBeVisible();
		await menu.getByRole("button", { name: "Cancel", exact: true }).tap();
		await expect(menu).toHaveCount(0);
		await expect(drawer(page)).toHaveClass(/open/);
		await expect(page).not.toHaveURL(/\/chats\/main$/);

		await row.locator("[data-label-text]").tap();
		await expect(page).toHaveURL(/\/chats\/main$/);
		await expect(drawer(page)).not.toHaveClass(/open/);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("List of the settings", () => {
	test("takes the place of the page, and the back gesture returns to it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/memory");
		const open = page.getByRole("button", { name: "Back to Memory", exact: true });
		const heading = page.getByRole("heading", { name: "Memory", exact: true, level: 2 });
		const bar = page.locator(".settings-phone-bar");
		await expect(bar).toHaveText("Memory");
		await expect(page.locator(".app-topbar")).toBeHidden();

		await open.tap();
		await expect(sectionLink(page, "Learning")).toBeVisible();
		await expect(heading).toBeHidden();
		await expect(bar).toHaveText("Memory");
		await page.getByRole("button", { name: "Back to the list of settings", exact: true }).tap();
		await expect(sectionLink(page, "Voice and phone")).toBeAttached();
		await expect(bar).toHaveText("Settings");
		await page.goBack();
		await expect(heading).toBeVisible();
		await expect(page).toHaveURL(/\/settings\/memory$/);
		expect(pageErrors).toEqual([]);
	});

	test("a category without a page under it has its own address", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings");
		await sectionLink(page, "Access and security").tap();
		await expect(page).toHaveURL(/\/settings\/access$/);
		await expect(page.locator(".settings-phone-bar")).toHaveText("Access and security");
		await sectionLink(page, "Devices").tap();
		await expect(page).toHaveURL(/\/settings\/devices$/);
		await page.goBack();
		await expect(sectionLink(page, "Remote access")).toBeVisible();
		await page.getByRole("button", { name: "Back to the list of settings", exact: true }).tap();
		await expect(sectionLink(page, "User profile")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("is where the settings start, and leads back to the sessions", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings");
		await expect(page.getByRole("searchbox", { name: "Find a setting", exact: true })).toBeVisible();
		await expect(page).toHaveURL(/\/settings$/);
		await sectionLink(page, "User profile").tap();
		await expect(page).toHaveURL(/\/settings\/profile$/);
		await expect(page.locator(".settings-sidebar")).toHaveCount(0);
		await page.goBack();
		await expect(sectionLink(page, "User profile")).toBeVisible();
		await page.getByRole("link", { name: "Back to sessions", exact: true }).tap();
		await expect(page).toHaveURL(/\/chats\//);
		expect(pageErrors).toEqual([]);
	});

	test("keeps what was typed in the page under it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/environment");
		const open = page.getByRole("button", { name: "Back to Projects and files", exact: true });
		const name = page.getByPlaceholder("KEY_NAME");
		await name.fill("MY_TOKEN");

		await open.tap();
		await expect(name).toBeHidden();
		await sectionLink(page, "Environment variables").tap();
		await expect(name).toBeVisible();
		await expect(name).toHaveValue("MY_TOKEN");

		await open.tap();
		await page.goBack();
		await expect(name).toBeVisible();
		await expect(name).toHaveValue("MY_TOKEN");

		// Forward opens the list again, over the same page.
		await page.goForward();
		await expect(sectionLink(page, "Environment variables")).toBeVisible();
		await expect(name).toBeHidden();
		await page.goBack();
		await expect(name).toHaveValue("MY_TOKEN");
		expect(pageErrors).toEqual([]);
	});

	test("is not in the history after leaving the settings from it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await page.evaluate(() => {
			history.pushState(null, "", "/settings/logs");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await expect(page.getByRole("heading", { name: "Logs", exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Back to System", exact: true }).tap();
		await page.getByRole("button", { name: "Back to the list of settings", exact: true }).tap();
		await page.getByRole("link", { name: "Back to sessions", exact: true }).tap();
		await expect(page.locator("#chatInput")).toBeVisible();

		await page.goBack();
		await expect(page).toHaveURL(/\/settings\/logs$/);
		await expect(page.locator(".settings-sidebar")).toHaveCount(0);
		await page.goBack();
		await expect(page).toHaveURL(/\/chats\//);
		expect(pageErrors).toEqual([]);
	});

	test("shows where one is, and leaves no entry of its own in the history", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		await page.getByRole("button", { name: "Back to the list of settings", exact: true }).tap();
		await sectionLink(page, "System").tap();
		await sectionLink(page, "Logs").tap();
		await expect(page).toHaveURL(/\/settings\/logs$/);

		await page.getByRole("button", { name: "Back to System", exact: true }).tap();
		await page.getByRole("button", { name: "Back to the list of settings", exact: true }).tap();
		// Far down the list: it opens on the category of the open page.
		await expect(sectionLink(page, "System")).toBeInViewport();
		await expect(sectionLink(page, "System")).toHaveAttribute("aria-current", "page");
		await sectionLink(page, "System").tap();
		await expect(sectionLink(page, "Logs")).toHaveAttribute("aria-current", "page");
		await sectionLink(page, "Logs").tap();
		await expect(page.getByRole("heading", { name: "Logs", exact: true })).toBeVisible();

		await page.goBack();
		await expect(page).toHaveURL(/\/settings\/profile$/);
		await expect(page.locator(".settings-sidebar")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
