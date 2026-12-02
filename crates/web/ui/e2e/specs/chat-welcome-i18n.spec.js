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

test("the welcome card and chat menus follow the interface language", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await setLocale(page, "fr");
	try {
		await page.reload();
		await waitForWsConnected(page);
		const card = page.locator("#welcomeCard");
		await expect(card).toBeVisible();
		await expect(card.getByRole("heading")).toContainText("Bonjour");
		await expect(card).toContainText("Comment puis-je vous aider ?");
		await expect(card.getByText("Naviguez sur le web et récupérez du contenu", { exact: true })).toBeVisible();
		await expect(card.getByRole("button", { name: /Faire éclore un nouvel agent/ })).toBeVisible();
		await expect(page.locator("#modelSearchInput")).toHaveAttribute(
			"placeholder",
			"Rechercher un modèle ou un agent ACP…",
		);
		await expect(page.locator("#debugModal .provider-item-name")).toHaveText("Contexte de débogage");
	} finally {
		await setLocale(page, "en");
	}
	expect(pageErrors).toEqual([]);
});
