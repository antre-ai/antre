const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

const IPHONE_UA =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

// What the mobile app's initialization script sets before the page runs
// (apps/tauri/src/mobile/push.rs, `init_script`).
async function actAsNativeApp(page) {
	await page.addInitScript(() => {
		window.__ANTRE_APP__ = Object.freeze({ platform: "ios", deviceName: "Antre on iPhone", startPresence() {} });
		addEventListener("DOMContentLoaded", () => document.documentElement.classList.add("antre-app"));
	});
}

test.describe("mobile app", () => {
	test.use({ userAgent: IPHONE_UA, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test("iPhone browser still gets the install banner", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats");

		const banner = page.locator("#installBanner");
		await expect(banner).toBeVisible();
		// A session that opens puts the focus in the message box on its own.
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await banner.getByRole("button", { name: "Not now", exact: true }).press("Enter");
		await expect(banner).toBeHidden();
		await expect(page.locator("#chatInput")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("the native app counts as installed and gets no install banner", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await actAsNativeApp(page);
		await navigateAndWait(page, "/chats");

		await expect(page.locator("html")).toHaveClass(/pwa-standalone/);
		await expect(page.locator("#installBanner")).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("notifications settings point to the app instead of web push", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await actAsNativeApp(page);
		await navigateAndWait(page, "/settings/notifications");

		await expect(
			page.getByText("This device gets its notifications from the Antre app", { exact: true }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
