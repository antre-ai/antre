const { expect, test } = require("../base-test");
const { mockRpcs } = require("../account-mocks");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

const FILE = 'editor = "the saved file"\n';

/** The file as the server has it: saving writes it. Nothing reaches the configuration of the test server. */
async function mockConfig(page, answer = {}) {
	const server = { toml: FILE, version: "v-file", saved: [], restarts: 0, broken: null, conflict: false };
	await page.route("**/api/config", (route, request) => {
		if (request.method() !== "POST") {
			if (server.broken) return server.broken(route);
			return route.fulfill({
				json: { toml: server.toml, valid: true, path: "/home/user/.antre/antre.toml", version: server.version },
			});
		}
		// Optimistic concurrency: refuse without writing when the stored version moved on.
		if (server.conflict) {
			return route.fulfill({
				status: 409,
				json: {
					code: "CONFIG_VERSION_CONFLICT",
					error: "config changed since it was loaded",
					conflict: true,
					current_version: server.version,
				},
			});
		}
		server.toml = request.postDataJSON().toml;
		server.version = `v-${server.saved.length + 1}`;
		server.saved.push(server.toml);
		return route.fulfill({
			json: { ok: true, version: server.version, restart_required: false, restart_paths: [], ...answer },
		});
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
		await openMenuItem(page, "Reload antre.toml");
		const question = page.getByRole("alertdialog", { name: "Reload antre.toml?", exact: true });
		await expect(question).toContainText("Your unsaved changes will be lost.");
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(editor).toHaveValue("typed = true");

		await openMenuItem(page, "Reload antre.toml");
		await question.getByRole("button", { name: "Reload antre.toml", exact: true }).click();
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

	for (const [how, broken] of [
		["cannot be read", (route) => route.fulfill({ status: 500, json: { error: "permission denied" } })],
		["does not come", (route) => route.abort()],
	]) {
		test(`what is typed is kept when the file ${how}`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const server = await mockConfig(page);
			await navigateAndWait(page, "/settings/config");
			const editor = page.getByRole("textbox", { name: "Configuration file", exact: true });
			await expect(editor).toHaveValue(FILE);
			await editor.fill("typed = true");

			await openSection(page, "SSH");
			await expect(page.getByRole("heading", { name: "SSH", exact: true })).toBeVisible();
			server.broken = broken;
			await openSection(page, "Configuration");
			const failure = page.getByRole("alert");
			await expect(failure).toContainText("Could not read the file");
			await expect(editor).toHaveValue("typed = true");
			await expect(page.getByText("Not saved", { exact: true })).toBeVisible();

			await editor.press("End");
			await editor.pressSequentially("!");
			await openSection(page, "SSH");
			await openSection(page, "Configuration");
			await expect(editor).toHaveValue("typed = true!");

			server.broken = null;
			await failure.getByRole("button", { name: "Retry", exact: true }).click();
			await expect(failure).toHaveCount(0);
			await expect(editor).toHaveValue("typed = true!");
			await expect(page.getByText("Not saved", { exact: true })).toBeVisible();
			expect(server.saved).toEqual([]);
			expect(pageErrors).toEqual([]);
		});
	}

	test("a file that was not read cannot be replaced by an empty one, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const server = await mockConfig(page);
		server.broken = (route) => route.fulfill({ status: 500, json: { error: "permission denied" } });
		await navigateAndWait(page, "/settings/config");
		const failure = page.getByRole("alert");
		await expect(failure).toContainText("Impossible de lire le fichier");
		await expect(page.getByRole("textbox", { name: "Fichier de configuration", exact: true })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toHaveCount(0);

		server.broken = null;
		await failure.getByRole("button", { name: "Réessayer", exact: true }).click();
		await expect(page.getByRole("textbox", { name: "Fichier de configuration", exact: true })).toHaveValue(FILE);
		await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeVisible();
		expect(server.saved).toEqual([]);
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
		await page.getByRole("menuitem", { name: /^Charger l’exemple documenté/ }).click();
		const question = page.getByRole("alertdialog", { name: "Charger l’exemple documenté\u00a0?", exact: true });
		await expect(question).toContainText("enregistrer l’exemple efface vos propres valeurs");
		await question.getByRole("button", { name: "Charger l’exemple", exact: true }).click();
		await expect(editor).toHaveValue("# every option\n");
		await expect(page.getByText("Non enregistré", { exact: true })).toBeVisible();
		expect(server.saved).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("deleting the sessions counts them all, and says what could not be done", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockConfig(page);
		const kept = [
			{ key: "main" },
			{ key: "cron:daily" },
			{ key: "telegram:42" },
			{ key: "session:bound", channelBinding: '{"channel_type":"slack"}' },
		];
		// More than a page of the list, and a key that looks like the one of a channel.
		const others = Array.from({ length: 49 }, (_, index) => ({ key: `session:${index}` }));
		const all = [...kept, { key: "discord:old" }, ...others];
		let listed = { __error: "the database is locked" };
		let cleared = { __error: "the disk is full" };
		const rpc = await mockRpcs(page, { "sessions.list": () => listed, "sessions.clear_all": () => cleared });
		await navigateAndWait(page, "/settings/config");
		await waitForWsConnected(page);
		const ask = page.getByRole("button", { name: "Delete all sessions", exact: true });
		const failure = page.getByRole("alert");
		const agree = async () => {
			await ask.click();
			const question = page.getByRole("alertdialog", { name: "Delete 50 sessions?", exact: true });
			await question.getByRole("button", { name: "Delete", exact: true }).click();
		};

		await ask.click();
		await expect(failure).toHaveText("Could not delete the sessions: the database is locked");
		listed = kept;
		await ask.click();
		await expect(page.getByText("No session to delete", { exact: true })).toBeVisible();
		await expect(failure).toHaveCount(0);
		expect(rpc.params("sessions.clear_all")).toEqual([]);

		listed = all;
		await agree();
		await expect(failure).toHaveText("Could not delete the sessions: the disk is full");
		cleared = { deleted: 48 };
		await agree();
		await expect(failure).toHaveText("2 sessions could not be deleted: the logs say why.");
		await expect(page.getByText("48 sessions deleted", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a save refused for a version conflict keeps the text, then reloading recovers", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockConfig(page);
		await navigateAndWait(page, "/settings/config");
		const editor = page.getByRole("textbox", { name: "Configuration file", exact: true });
		await expect(editor).toHaveValue(FILE);
		await editor.fill("mine = true");

		// Something else saved a new version between the load and this save.
		server.conflict = true;
		server.toml = "theirs = true";
		server.version = "v-theirs";
		await page.getByRole("button", { name: "Save", exact: true }).click();

		const conflict = page.getByText("The config changed since you loaded it", { exact: true });
		await expect(conflict).toBeVisible();
		await expect(editor).toHaveValue("mine = true");
		expect(server.saved).toEqual([]);

		// Reload the current version (dropping the unsaved edit), which clears the conflict.
		server.conflict = false;
		await page.getByRole("button", { name: "Reload antre.toml", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Reload antre.toml?", exact: true });
		await question.getByRole("button", { name: "Reload antre.toml", exact: true }).click();
		await expect(editor).toHaveValue("theirs = true");
		await expect(conflict).toHaveCount(0);

		// Saving again, now from the fresh version, is accepted.
		await editor.fill("merged = true");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(page.getByText("Saved. Nothing changed.", { exact: true })).toBeVisible();
		expect(server.saved).toEqual(["merged = true"]);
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
