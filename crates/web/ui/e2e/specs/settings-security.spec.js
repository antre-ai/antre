const { expect, test } = require("../base-test");
const { navigateAndWait, rowButton, watchPageErrors } = require("../helpers");

const STATUS = {
	authenticated: true,
	setup_required: false,
	auth_disabled: false,
	localhost_only: true,
	has_password: true,
	has_passkeys: true,
	setup_complete: true,
};

/** Enough of them to fill the window. */
const many = (count, entry) => Array.from({ length: count }, (_, index) => entry(index + 1));
const apiKey = (id) => ({ id, label: `Script ${id}`, key_prefix: `mk_${id}x`, created_at: "2026-12-01 10:00:00" });
const passkey = (id) => ({ id, name: `Key ${id}`, created_at: "2026-12-01 10:00:00" });

/**
 * A server with a password, API keys and passkeys. `refuse` answers the changes with a refusal, and
 * `broken` the reading of the lists.
 */
async function mockSecurity(page, { status = {}, keys = [], passkeys = [], refuse = null } = {}) {
	const server = { keys, passkeys, deleted: [], refuse, broken: null };
	const read = (route, json) => route.fulfill(server.broken ? { status: 500, json: server.broken } : { json });
	const remove = (route, list, id) => {
		if (server.refuse) return route.fulfill({ status: 500, json: server.refuse });
		server.deleted.push(`${list} ${id}`);
		server[list] = server[list].filter((entry) => entry.id !== id);
		return route.fulfill({ json: { ok: true } });
	};
	await page.route("**/api/auth/status", (route) => route.fulfill({ json: { ...STATUS, ...status } }));
	await page.route("**/api/auth/api-keys", (route, request) => {
		if (request.method() !== "POST") return read(route, { api_keys: server.keys });
		if (server.refuse) return route.fulfill({ status: 500, json: server.refuse });
		const { label, scopes } = request.postDataJSON();
		server.keys = [...server.keys, { id: 42, label, key_prefix: "mk_test", created_at: "2026-12-19 10:00:00", scopes }];
		return route.fulfill({ json: { id: 42, key: "mk_test_shown_once" } });
	});
	await page.route("**/api/auth/api-keys/*", (route, request) =>
		remove(route, "keys", Number(request.url().split("/").pop())),
	);
	await page.route("**/api/auth/passkeys", (route) => read(route, { passkeys: server.passkeys }));
	await page.route("**/api/auth/passkeys/*", async (route, request) => {
		const id = Number(request.url().split("/").pop());
		if (request.method() !== "PATCH") return remove(route, "passkeys", id);
		await server.holdRename;
		if (server.refuse) return route.fulfill({ status: 500, json: server.refuse });
		const { name } = request.postDataJSON();
		server.passkeys = server.passkeys.map((entry) => (entry.id === id ? { ...entry, name } : entry));
		return route.fulfill({ json: { ok: true } });
	});
	return server;
}

test.describe("Authentication settings", () => {
	test("a new API key is shown until it is revoked, and revoking asks first", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSecurity(page);
		await navigateAndWait(page, "/settings/security");

		await page.getByLabel("Name of the key", { exact: true }).fill("CI");
		await page.getByRole("button", { name: "Create the key", exact: true }).click();
		const shown = page.getByRole("group", { name: "New API key", exact: true });
		await expect(shown).toHaveText("mk_test_shown_once");
		await expect(shown).toBeInViewport();
		const row = page.getByRole("listitem").filter({ hasText: "mk_test…" });

		await rowButton(row, "Revoke").click();
		const question = page.getByRole("alertdialog", { name: "Revoke the API key “CI”?", exact: true });
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect(shown).toBeVisible();
		expect(server.deleted).toEqual([]);

		await rowButton(row, "Revoke").click();
		await question.getByRole("button", { name: "Revoke the key", exact: true }).click();
		await expect(row).toHaveCount(0);
		await expect(shown).toHaveCount(0);
		expect(server.deleted).toEqual(["keys 42"]);
		expect(pageErrors).toEqual([]);
	});

	test("each password that is wrong says so, the one the server refuses too", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockSecurity(page);
		const sent = [];
		await page.route("**/api/auth/password/change", (route) => {
			sent.push(route.request().postDataJSON());
			return route.fulfill({ status: 403, json: { error: "current password is incorrect" } });
		});
		await navigateAndWait(page, "/settings/security");
		const current = page.getByLabel("Current password", { exact: true });
		const chosen = page.getByLabel("New password", { exact: true });
		const again = page.getByLabel("Confirm the new password", { exact: true });
		const change = page.getByRole("button", { name: "Change the password", exact: true });

		await chosen.fill("short");
		await change.click();
		await expect(current).toBeFocused();
		await expect(current).toHaveAccessibleDescription("Enter the current password.");
		await expect(chosen).toHaveAccessibleDescription("The new password must have at least 12 characters.");
		await expect(again).toHaveAccessibleDescription("The two passwords are different.");
		expect(sent).toEqual([]);

		await current.fill("not the one");
		await chosen.fill("a longer password");
		await again.fill("a longer password");
		await change.click();
		await expect(current).toBeFocused();
		await expect(current).toHaveAccessibleDescription("The current password is wrong.");
		expect(sent).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("a key names its permissions, and a refused revocation says why, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockSecurity(page, {
			keys: [
				{
					id: 7,
					label: "Sauvegarde",
					key_prefix: "mk_7",
					created_at: "2026-12-01 10:00:00",
					scopes: ["operator.read"],
				},
				{ ...apiKey(8), scopes: ["operator.admin"] },
				apiKey(9),
			],
			refuse: { code: "API_KEY_REVOKE_FAILED", error: "database is locked" },
		});
		await navigateAndWait(page, "/settings/security");

		const row = page.getByRole("listitem").filter({ hasText: "Sauvegarde" });
		await expect(row.getByText("Lecture", { exact: true })).toBeVisible();
		await expect(row.getByText("operator.read", { exact: true })).toHaveCount(0);
		const named = (name) => page.getByRole("listitem").filter({ hasText: name });
		await expect(named("Script 8").getByText("Accès complet", { exact: true })).toBeVisible();
		await expect(named("Script 9").getByText("Aucun accès", { exact: true })).toBeVisible();
		await rowButton(row, "Révoquer").click();
		const question = page.getByRole("alertdialog");
		await expect(question).toHaveAccessibleName("Révoquer la clé API «\u00a0Sauvegarde\u00a0»\u00a0?");
		await question.getByRole("button", { name: "Révoquer la clé", exact: true }).click();
		await expect(row.getByRole("alert")).toContainText("Impossible de révoquer « Sauvegarde »");
		await expect(row.getByRole("alert")).toContainText("database is locked");
		await expect(row.getByRole("alert")).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});

	test("below a long list, a refused key and a new key are both in view", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSecurity(page, { keys: many(12, apiKey), refuse: { error: "database is locked" } });
		await navigateAndWait(page, "/settings/security");
		const form = page.locator("form").filter({ has: page.getByLabel("Name of the key", { exact: true }) });

		await form.getByLabel("Name of the key", { exact: true }).fill("CI");
		await form.getByRole("button", { name: "Create the key", exact: true }).click();
		await expect(form.getByRole("alert")).toContainText("database is locked");
		await expect(form.getByRole("alert")).toBeInViewport();
		await expect(form.getByLabel("Name of the key", { exact: true })).toHaveValue("CI");

		server.refuse = null;
		await form.getByRole("button", { name: "Create the key", exact: true }).click();
		const shown = page.getByRole("group", { name: "New API key", exact: true });
		await expect(shown).toHaveText("mk_test_shown_once");
		await expect(shown).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});

	test("a key that was created is not said to have failed when the list cannot be read again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSecurity(page, { keys: [apiKey(1)] });
		await navigateAndWait(page, "/settings/security");
		await expect(page.getByRole("listitem").filter({ hasText: "Script 1" })).toBeVisible();

		server.broken = { error: "database is locked" };
		await page.getByLabel("Name of the key", { exact: true }).fill("CI");
		await page.getByRole("button", { name: "Create the key", exact: true }).click();
		await expect(page.getByRole("group", { name: "New API key", exact: true })).toHaveText("mk_test_shown_once");
		const failure = page.getByRole("alert");
		await expect(failure).toContainText("Could not load the API keys");
		await expect(page.getByText("Could not create the key")).toHaveCount(0);

		server.broken = null;
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(page.getByRole("listitem").filter({ hasText: "mk_test…" })).toBeVisible();
		await expect(failure).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a change that the server never answers says that it cannot be reached", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockSecurity(page, { keys: [apiKey(1)] });
		await navigateAndWait(page, "/settings/security");
		await page.route("**/api/auth/api-keys/*", (route) => route.abort());
		await page.getByRole("button", { name: /^Revoke/ }).click();
		await page
			.getByRole("alertdialog")
			.getByRole("button", { name: /^Revoke/ })
			.click();
		await expect(page.getByRole("alert")).toContainText("Antre does not answer");
		expect(pageErrors).toEqual([]);
	});

	test("saving the name of a passkey leaves the one edited since alone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSecurity(page, { passkeys: many(2, passkey) });
		await navigateAndWait(page, "/settings/security");
		let release;
		server.holdRename = new Promise((resolve) => {
			release = resolve;
		});
		const rows = page.getByRole("listitem").filter({ has: rowButton(page, "Rename") });
		const field = page.getByRole("list", { name: "Passkeys", exact: true }).getByRole("textbox");

		await rowButton(rows.nth(0), "Rename").click();
		await field.fill("Laptop");
		await rowButton(rows.nth(1), "Rename").click();
		await field.fill("Pho");
		release();
		await expect(page.getByRole("listitem").filter({ hasText: "Laptop" })).toBeVisible();
		await expect(field).toHaveValue("Pho");
		await expect(field).toBeFocused();
		await field.press("Enter");
		await expect(page.getByRole("listitem").filter({ hasText: "Pho" })).toBeVisible();
		await expect(field).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("leaving the name of a passkey for another field keeps the user there", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockSecurity(page, { passkeys: many(1, passkey) });
		await navigateAndWait(page, "/settings/security");
		const passkeys = page.getByRole("list", { name: "Passkeys", exact: true });
		const password = page.getByLabel("Current password", { exact: true });

		await rowButton(passkeys, "Rename").click();
		await expect(passkeys.getByRole("textbox")).toBeFocused();
		await password.click();
		await expect(passkeys.getByRole("textbox")).toHaveCount(0);
		await page.keyboard.type("typed here");
		await expect(password).toHaveValue("typed here");
		await expect(password).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a refused name stays in its field, with the reason in the row", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSecurity(page, { passkeys: many(2, passkey), refuse: { error: "database is locked" } });
		await navigateAndWait(page, "/settings/security");
		const field = page.getByRole("list", { name: "Passkeys", exact: true }).getByRole("textbox");
		const row = page.getByRole("list", { name: "Passkeys", exact: true }).getByRole("listitem").first();

		await rowButton(page, "Rename").first().click();
		await field.fill("Laptop");
		await field.press("Enter");
		await expect(row.getByRole("alert")).toContainText("database is locked");
		await expect(field).toHaveValue("Laptop");

		server.refuse = null;
		await field.press("Enter");
		await expect(page.getByRole("listitem").filter({ hasText: "Laptop" })).toBeVisible();
		await expect(field).toHaveCount(0);
		await expect(page.getByRole("alert")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("removing everything names the SSH keys too, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockSecurity(page);
		await navigateAndWait(page, "/settings/security");
		await page.getByRole("button", { name: "Supprimer tous les moyens de connexion", exact: true }).click();
		const question = page.getByRole("alertdialog");
		await expect(question).toContainText("toutes les clés et cibles SSH sont supprimés");
		await expect(question).toContainText("Les clés privées SSH ne peuvent pas être récupérées.");
		await question.getByRole("button", { name: "Annuler", exact: true }).click();
		await expect(question).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("removing the only way to sign in says what it opens", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSecurity(page, {
			status: { has_password: false },
			passkeys: [{ id: 3, name: "Touch ID", created_at: "2026-12-01 10:00:00" }],
		});
		await navigateAndWait(page, "/settings/security");

		const row = page.getByRole("listitem").filter({ hasText: "Touch ID" });
		await rowButton(row, "Remove").click();
		const question = page.getByRole("alertdialog", { name: "Remove the passkey “Touch ID”?", exact: true });
		await expect(question).toContainText("It is your only way to log in.");
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(server.deleted).toEqual([]);

		await rowButton(row, "Remove").click();
		await question.getByRole("button", { name: "Remove the passkey", exact: true }).click();
		await expect(row).toHaveCount(0);
		expect(server.deleted).toEqual(["passkeys 3"]);
		await expect(page.getByRole("heading", { name: "Passkeys", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});
});
