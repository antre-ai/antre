const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

const entries = (page) => page.locator("a[data-sections]");

test.describe("Search of the settings", () => {
	test("Enter opens the entry that has the words in its name", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const field = page.getByRole("searchbox", { name: "Find a setting", exact: true });
		// Authentication is above it in the settings, and has the word "login".
		await field.fill("log");
		await expect(entries(page).first()).toHaveText(/^Logs/);
		await expect(entries(page).filter({ hasText: "Authentication" })).toBeVisible();
		await field.press("Enter");
		await expect(page).toHaveURL(/\/settings\/logs$/);
		expect(pageErrors).toEqual([]);
	});

	test("lists the pages with where they are, says so when there is none, and comes back when cleared", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const menu = page.getByRole("navigation", { name: "Settings", exact: true });
		const field = page.getByRole("searchbox", { name: "Find a setting", exact: true });
		await expect(menu.getByText("The agent", { exact: true })).toBeVisible();
		const all = await entries(page).count();

		await field.fill("tmux");
		await expect(menu.getByText("No setting matches", { exact: true })).toBeVisible();
		await expect(entries(page)).toHaveCount(0);
		await expect(menu.getByText("The agent", { exact: true })).toHaveCount(0);

		await field.fill("stats");
		await expect(entries(page)).toHaveText(["MonitoringSystem"]);
		await expect(menu.getByText("The agent", { exact: true })).toHaveCount(0);
		await expect(menu.getByText("No setting matches", { exact: true })).toHaveCount(0);

		await field.fill("");
		await expect(entries(page)).toHaveCount(all);
		await expect(menu.getByText("The agent", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("an entry is found by another word for it, with or without accents, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/settings/profile");
		const field = page.getByRole("searchbox", { name: "Trouver un réglage", exact: true });
		for (const [query, name] of [
			["thème", "Apparence"],
			["theme", "Apparence"],
			["mot de passe", "Authentification"],
			["cle api", "Modèles et fournisseurs"],
			["dark", "Apparence"],
			// The category of several pages, and the former name of one.
			["accès et sécurité", "Appareils"],
			["canaux", "Messageries"],
		]) {
			await field.fill(query);
			await expect(entries(page).filter({ hasText: name })).toBeVisible();
		}
		await field.fill("zzzz");
		await expect(entries(page)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the menu is as wide as the list of sessions, and its way back is a link", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		const width = (await page.locator("#sessionsPanel").boundingBox()).width;
		await navigateAndWait(page, "/settings/profile");
		expect((await page.locator(".settings-sidebar").boundingBox()).width).toBe(width);
		const back = page.getByRole("link", { name: "Back to sessions", exact: true });
		await expect(back).toHaveAttribute("href", "/chats");
		await back.click();
		await expect(page).toHaveURL(/\/chats\//);
		expect(pageErrors).toEqual([]);
	});
});
