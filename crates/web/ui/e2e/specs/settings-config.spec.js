const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

const FILE = 'editor = "the saved file"\n';

/** The file as the server has it: saving writes it. Nothing reaches the configuration of the test server. */
async function mockConfig(page, answer = {}) {
	const server = { toml: FILE, saved: [], restarts: 0 };
	await page.route("**/api/config", (route, request) => {
		if (request.method() !== "POST") {
			return route.fulfill({ json: { toml: server.toml, valid: true, path: "/home/user/.antre/antre.toml" } });
		}
		server.toml = request.postDataJSON().toml;
		server.saved.push(server.toml);
		return route.fulfill({ json: { ok: true, restart_required: false, restart_paths: [], ...answer } });
	});
	await page.route("**/api/config/template", (route) => route.fulfill({ json: { toml: "# every option\n" } }));
	await page.route("**/api/restart", (route) => {
		server.restarts += 1;
		return route.fulfill({ status: 500, json: { error: "supervisor refused" } });
	});
	return server;
}

async function openMenuItem(page, name) {
	await page.getByRole("button", { name: "More actions", exact: true }).click();
	await page.getByRole("menuitem", { name }).click();
}

/** The entries of the settings menu are buttons or links, depending on the menu. */
async function openSection(page, name) {
	const entry = page.getByRole("button", { name, exact: true });
	await entry.or(page.getByRole("link", { name, exact: true })).click();
}

test.describe("Configuration editor", () => {
	test("reloading the file asks before it drops what is typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockConfig(page);
		await navigateAndWait(page, "/settings/config");
		const editor = page.getByRole("textbox", { name: "Configuration file", exact: true });
		await expect(editor).toHaveValue(FILE);

		await editor.fill("typed = true");
		await expect(page.getByText("Not saved", { exact: true })).toBeVisible();
		await openMenuItem(page, "Reload the file");
		const question = page.getByRole("alertdialog", { name: "Reload the file?", exact: true });
		await expect(question).toContainText("Your unsaved changes will be lost.");
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(editor).toHaveValue("typed = true");

		await openMenuItem(page, "Reload the file");
		await question.getByRole("button", { name: "Reload the file", exact: true }).click();
		await expect(editor).toHaveValue(FILE);
		await expect(page.getByText("Not saved", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("what is typed survives a look at another section, and a file changed meanwhile is announced", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockConfig(page);
		await navigateAndWait(page, "/settings/config");
		const editor = page.getByRole("textbox", { name: "Configuration file", exact: true });
		await expect(editor).toHaveValue(FILE);
		await editor.fill("typed = true");

		await openSection(page, "SSH");
		await expect(page.getByRole("heading", { name: "SSH", exact: true })).toBeVisible();
		server.toml = "changed = elsewhere";
		await openSection(page, "Configuration");
		await expect(editor).toHaveValue("typed = true");
		await expect(page.getByText("The file changed while you were editing", { exact: true })).toBeVisible();

		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(page.getByText("The file changed while you were editing", { exact: true })).toHaveCount(0);
		await expect(page.getByText("Not saved", { exact: true })).toHaveCount(0);
		expect(server.saved).toEqual(["typed = true"]);
		expect(pageErrors).toEqual([]);
	});

	test("the template only fills the editor, and says so in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const server = await mockConfig(page);
		await navigateAndWait(page, "/settings/config");
		const editor = page.getByRole("textbox", { name: "Fichier de configuration", exact: true });
		await expect(editor).toHaveValue(FILE);

		await page.getByRole("button", { name: "Autres actions", exact: true }).click();
		await page.getByRole("menuitem", { name: /^Charger le modèle documenté/ }).click();
		const question = page.getByRole("alertdialog", { name: "Charger le modèle documenté\u00a0?", exact: true });
		await expect(question).toContainText("enregistrer le modèle efface vos propres valeurs");
		await question.getByRole("button", { name: "Charger le modèle", exact: true }).click();
		await expect(editor).toHaveValue("# every option\n");
		await expect(page.getByText("Non enregistré", { exact: true })).toBeVisible();
		expect(server.saved).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("restarting asks first, also from a save that needs it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockConfig(page, { restart_required: true, restart_paths: ["server.port"] });
		await navigateAndWait(page, "/settings/config");
		await expect(page.getByRole("textbox", { name: "Configuration file", exact: true })).toHaveValue(FILE);

		await openMenuItem(page, "Restart Antre");
		const question = page.getByRole("alertdialog", { name: "Restart Antre?", exact: true });
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		expect(server.restarts).toBe(0);

		await page.getByRole("button", { name: "Save", exact: true }).click();
		await page.getByRole("button", { name: "Restart Antre", exact: true }).click();
		await question.getByRole("button", { name: "Restart Antre", exact: true }).click();
		await expect(page.getByText("supervisor refused", { exact: true })).toBeVisible();
		expect(server.restarts).toBe(1);
		expect(pageErrors).toEqual([]);
	});
});
