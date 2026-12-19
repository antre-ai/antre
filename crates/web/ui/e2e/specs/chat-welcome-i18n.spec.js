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

const WELCOME_MODEL = { id: "e2e/welcome", displayName: "E2E Welcome", provider: "e2e" };

/**
 * The welcome card shows only once a model is available, and the E2E gateway
 * has no provider: add one to the bootstrap and to `models.list` replies.
 */
async function provideModel(page) {
	await page.route("**/api/bootstrap?**", async (route) => {
		const response = await route.fetch();
		const json = await response.json();
		json.models = [WELCOME_MODEL];
		await route.fulfill({ response, json });
	});
	await page.routeWebSocket("**/ws/chat", (ws) => {
		const server = ws.connectToServer();
		const modelRequests = new Set();
		ws.onMessage((message) => {
			if (typeof message === "string") {
				const frame = JSON.parse(message);
				if (frame.method === "models.list") modelRequests.add(frame.id);
			}
			server.send(message);
		});
		server.onMessage((message) => {
			if (typeof message !== "string") {
				ws.send(message);
				return;
			}
			const frame = JSON.parse(message);
			if (!modelRequests.delete(frame.id)) {
				ws.send(message);
				return;
			}
			ws.send(JSON.stringify({ ...frame, ok: true, payload: [WELCOME_MODEL] }));
		});
	});
}

test("the welcome card and chat menus follow the interface language", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await provideModel(page);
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
		await expect(card.getByRole("button", { name: "Créer un agent", exact: true })).toBeVisible();
		await page.getByRole("combobox", { name: "Sélectionner un modèle ou un agent ACP", exact: true }).click();
		const search = page.getByPlaceholder("Rechercher un modèle ou un agent ACP…", { exact: true });
		await expect(search).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(search).toHaveCount(0);

		await page.getByRole("button", { name: /^Actions de la session : / }).click();
		await page.getByRole("menuitem", { name: "Contexte de débogage", exact: true }).click();
		await expect(page.getByRole("dialog", { name: "Contexte de débogage", exact: true })).toBeVisible();
	} finally {
		await setLocale(page, "en");
	}
	expect(pageErrors).toEqual([]);
});
