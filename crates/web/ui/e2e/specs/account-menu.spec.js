const { expect, test } = require("../base-test");
const { expectPageContentMounted, navigateAndWait, watchPageErrors } = require("../helpers");

test.use({ serviceWorkers: "block" });

function accountButton(page) {
	return page.getByRole("button", { name: "Settings and account", exact: true });
}

/** Reports auth as enabled with a passkey, so the menu offers Log out. */
async function mockSignedIn(page) {
	await page.addInitScript(() => {
		const origFetch = window.fetch;
		window.fetch = function (...args) {
			const url = typeof args[0] === "string" ? args[0] : args[0].url;
			if (url.endsWith("/api/auth/status")) {
				return Promise.resolve(
					new Response(
						JSON.stringify({
							authenticated: true,
							setup_required: false,
							auth_disabled: false,
							localhost_only: true,
							has_password: true,
							has_passkeys: true,
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					),
				);
			}
			return origFetch.apply(this, args);
		};
	});
}

test.describe("Account menu", () => {
	test.beforeEach(async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 860 });
		await navigateAndWait(page, "/chats/main");
		await page.evaluate(() => {
			localStorage.removeItem("antre-sidebar-collapsed");
			localStorage.removeItem("antre-theme");
		});
		await page.reload();
		await expectPageContentMounted(page);
	});

	test("the sidebar bottom holds only the account row", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const footer = page.locator(".app-sidebar-footer");
		await expect(footer.getByRole("button")).toHaveCount(1);
		await expect(footer.getByRole("button", { name: "Settings and account", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("Settings opens the settings page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await accountButton(page).click();
		await page.getByRole("menu").getByRole("menuitem", { name: "Settings", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/profile$/);
		expect(pageErrors).toEqual([]);
	});

	test("each theme applies, is remembered and shows as checked", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const menu = page.getByRole("menu");
		await accountButton(page).click();
		await expect(menu.getByRole("menuitemradio", { name: "System theme", exact: true })).toHaveAttribute(
			"aria-checked",
			"true",
		);
		await page.keyboard.press("Escape");

		for (const [label, theme] of [
			["Dark theme", "dark"],
			["Light theme", "light"],
		]) {
			await accountButton(page).click();
			await menu.getByRole("menuitemradio", { name: label, exact: true }).click();
			await expect(menu).toHaveCount(0);
			await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
			await accountButton(page).click();
			await expect(menu.getByRole("menuitemradio", { name: label, exact: true })).toHaveAttribute(
				"aria-checked",
				"true",
			);
			await page.keyboard.press("Escape");
		}

		await page.reload();
		await expectPageContentMounted(page);
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

		await page.emulateMedia({ colorScheme: "dark" });
		await accountButton(page).click();
		await menu.getByRole("menuitemradio", { name: "System theme", exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		expect(await page.evaluate(() => localStorage.getItem("antre-theme"))).toBe("system");
		expect(pageErrors).toEqual([]);
	});

	test("the menu is keyboard operable", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const button = accountButton(page);
		// The chat page focuses its composer when it mounts.
		await expect(page.locator("#chatInput")).toBeFocused();
		await button.focus();
		await page.keyboard.press("Enter");
		const menu = page.getByRole("menu", { name: "Settings and account" });
		await expect(menu).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "Settings", exact: true })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);
		await expect(button).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("without auth there is no Log out", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await accountButton(page).click();
		await expect(page.getByRole("menu").getByRole("menuitem", { name: "Settings", exact: true })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Log out", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("Log out ends the login when auth is on", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockSignedIn(page);
		let loggedOut = false;
		await page.route("**/api/auth/logout", async (route) => {
			loggedOut = route.request().method() === "POST";
			await route.fulfill({ status: 200, body: "{}" });
		});
		await page.reload();
		await expectPageContentMounted(page);
		await accountButton(page).click();
		await page.getByRole("menuitem", { name: "Log out", exact: true }).click();
		await expect.poll(() => loggedOut).toBe(true);
		expect(pageErrors).toEqual([]);
	});

	test("on the collapsed rail the avatar alone opens the same menu", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.getByRole("button", { name: "Collapse sidebar" }).click();
		await expect(page.locator("body")).toHaveClass(/sidebar-collapsed/);
		const button = accountButton(page);
		await expect(button).toBeVisible();
		const [initials, name] = [button.locator("[aria-hidden='true']"), button.locator("span").last()];
		await expect(initials).toBeVisible();
		await expect(name).toHaveText(/.+/);
		await expect(name).toBeHidden();
		await expect.poll(async () => (await button.boundingBox())?.width ?? 0).toBeLessThan(56);

		await button.click();
		const menu = page.getByRole("menu");
		await expect(menu.getByRole("menuitemradio", { name: "Dark theme", exact: true })).toBeVisible();
		await menu.getByRole("menuitem", { name: "Settings", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/profile$/);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Account menu on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test("the drawer's account row opens a sheet with the theme and Settings", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await page.evaluate(() => localStorage.removeItem("antre-theme"));
		await page.getByRole("button", { name: "Open sidebar" }).click();
		await expect(page.locator("#sessionsPanel")).toHaveClass(/open/);

		await accountButton(page).click();
		const sheet = page.getByRole("menu");
		await expect(sheet.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
		await sheet.getByRole("menuitemradio", { name: "Dark theme", exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

		await accountButton(page).click();
		await sheet.getByRole("menuitem", { name: "Settings", exact: true }).click();
		await expect(page.locator("#sessionsPanel")).not.toHaveClass(/open/);
		await expect(page).toHaveURL(/\/settings\/profile$/);
		expect(pageErrors).toEqual([]);
	});
});
