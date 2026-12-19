const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

const STATUS = {
	authenticated: true,
	setup_required: false,
	auth_disabled: false,
	localhost_only: true,
	has_password: true,
	has_passkeys: true,
	setup_complete: true,
};

/** A server with a password, API keys and passkeys. `refuse` answers the deletions with a refusal. */
async function mockSecurity(page, { status = {}, keys = [], passkeys = [], refuse = null } = {}) {
	const server = { keys, passkeys, deleted: [] };
	const remove = (route, list, id) => {
		if (refuse) return route.fulfill({ status: 500, json: refuse });
		server.deleted.push(`${list} ${id}`);
		server[list] = server[list].filter((entry) => entry.id !== id);
		return route.fulfill({ json: { ok: true } });
	};
	await page.route("**/api/auth/status", (route) => route.fulfill({ json: { ...STATUS, ...status } }));
	await page.route("**/api/auth/api-keys", (route, request) => {
		if (request.method() !== "POST") return route.fulfill({ json: { api_keys: server.keys } });
		const { label, scopes } = request.postDataJSON();
		server.keys = [...server.keys, { id: 42, label, key_prefix: "mk_test", created_at: "2026-12-19 10:00:00", scopes }];
		return route.fulfill({ json: { id: 42, key: "mk_test_shown_once" } });
	});
	await page.route("**/api/auth/api-keys/*", (route, request) =>
		remove(route, "keys", Number(request.url().split("/").pop())),
	);
	await page.route("**/api/auth/passkeys", (route) => route.fulfill({ json: { passkeys: server.passkeys } }));
	await page.route("**/api/auth/passkeys/*", (route, request) =>
		remove(route, "passkeys", Number(request.url().split("/").pop())),
	);
	return server;
}

test.describe("Authentication settings", () => {
	test("a new API key is shown until it is revoked, and revoking asks first", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = await mockSecurity(page);
		await navigateAndWait(page, "/settings/security");

		await page.getByLabel("Key label", { exact: true }).fill("CI");
		await page.getByRole("button", { name: "Generate key", exact: true }).click();
		const shown = page.getByRole("group", { name: "New API key", exact: true });
		await expect(shown).toHaveText("mk_test_shown_once");
		const row = page.getByRole("listitem").filter({ hasText: "mk_test…" });

		await row.getByRole("button", { name: "Revoke", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Revoke the API key “CI”?", exact: true });
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect(shown).toBeVisible();
		expect(server.deleted).toEqual([]);

		await row.getByRole("button", { name: "Revoke", exact: true }).click();
		await question.getByRole("button", { name: "Revoke the key", exact: true }).click();
		await expect(row).toHaveCount(0);
		await expect(shown).toHaveCount(0);
		expect(server.deleted).toEqual(["keys 42"]);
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
			],
			refuse: { code: "API_KEY_REVOKE_FAILED", error: "database is locked" },
		});
		await navigateAndWait(page, "/settings/security");

		const row = page.getByRole("listitem").filter({ hasText: "Sauvegarde" });
		await expect(row.getByText("Lecture", { exact: true })).toBeVisible();
		await expect(row.getByText("operator.read", { exact: true })).toHaveCount(0);
		await row.getByRole("button", { name: "Révoquer", exact: true }).click();
		const question = page.getByRole("alertdialog");
		await expect(question).toHaveAccessibleName("Révoquer la clé API «\u00a0Sauvegarde\u00a0»\u00a0?");
		await question.getByRole("button", { name: "Révoquer la clé", exact: true }).click();
		await expect(page.getByRole("alert")).toContainText("database is locked");
		await expect(row).toBeVisible();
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
		await row.getByRole("button", { name: "Remove", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Remove the passkey “Touch ID”?", exact: true });
		await expect(question).toContainText("It is your only way to sign in.");
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(server.deleted).toEqual([]);

		await row.getByRole("button", { name: "Remove", exact: true }).click();
		await question.getByRole("button", { name: "Remove the passkey", exact: true }).click();
		await expect(row).toHaveCount(0);
		expect(server.deleted).toEqual(["passkeys 3"]);
		expect(pageErrors).toEqual([]);
	});
});
