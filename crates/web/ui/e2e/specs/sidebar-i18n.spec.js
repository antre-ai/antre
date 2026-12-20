const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

async function setLocale(page, lng) {
	await page.evaluate(async (locale) => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		const appUrl = new URL(appScript.src, window.location.origin);
		const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
		const i18n = await import(`${prefix}js/i18n.js`);
		await i18n.setLocale(locale);
	}, lng);
	await expect(page.locator("html")).toHaveAttribute("lang", lng);
}

test("the sidebar's static labels follow the interface language", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await navigateAndWait(page, "/chats/main");
	await setLocale(page, "fr");
	await expect(page.locator("#commandPaletteBtn .app-sidebar-label")).toHaveText("Rechercher");
	await setLocale(page, "en");
	await expect(page.locator("#commandPaletteBtn .app-sidebar-label")).toHaveText("Search");
	expect(pageErrors).toEqual([]);
});

test("the connection dot names its state, in the language of the interface", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	const dot = page.locator("#statusDot");
	await expect(dot.getByRole("img", { name: "Connected", exact: true })).toBeVisible();
	await dot.hover();
	await expect(page.getByRole("tooltip")).toHaveText("Connected");
	for (const [language, state, sidebar, collapse] of [
		["fr", "Connecté", "Sessions", "Replier la barre latérale"],
		["zh", "已连接", "会话", "收起侧边栏"],
	]) {
		await setLocale(page, language);
		await expect(dot.getByRole("img", { name: state, exact: true })).toBeVisible();
		await expect(page.locator("#statusText")).toHaveText("");
		await expect(page.getByRole("complementary", { name: sidebar, exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: collapse, exact: true })).toBeVisible();
	}
	expect(pageErrors).toEqual([]);
});

test.describe("on a phone", () => {
	test.use({
		userAgent:
			"Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
	});

	test("the install banner speaks the stored language", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/chats/main");
		const banner = page.locator("#installBanner");
		await expect(banner).toBeVisible();
		await banner.getByRole("button", { name: "Plus tard", exact: true }).click();
		await expect(banner).toBeHidden();
		expect(pageErrors).toEqual([]);
	});
});
