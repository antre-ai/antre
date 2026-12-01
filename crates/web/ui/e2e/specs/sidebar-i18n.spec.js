const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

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
	await expect(page.locator("#sessionSearch")).toHaveAttribute("placeholder", "Filtrer les sessions…");
	await expect(page.locator("#archivedSessionsRow span")).toHaveText("Afficher les sessions archivées");
	await setLocale(page, "en");
	await expect(page.locator("#sessionSearch")).toHaveAttribute("placeholder", "Filter sessions…");
	expect(pageErrors).toEqual([]);
});
