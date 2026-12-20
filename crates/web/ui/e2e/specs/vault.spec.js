const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

/** The page reads the state of the vault from the data of its HTML, then from /api/gon. */
async function mockVaultStatus(page, state) {
	const password = state.hasPassword ? { auth_has_password: true } : {};
	await page.addInitScript(
		(mocked) => {
			let data;
			Object.defineProperty(window, "__ANTRE__", {
				configurable: true,
				set(value) {
					data = { ...value, ...mocked };
				},
				get() {
					return data;
				},
			});
		},
		{ ...password, vault_status: state.vault },
	);
	await page.route("**/api/gon*", async (route) => {
		const response = await route.fetch();
		const json = await response.json();
		await route.fulfill({ response, json: { ...json, ...password, vault_status: state.vault } });
	});
}

test.describe("Encryption page", () => {
	test("after the vault is disabled, the page asks for a restart, and the banner does on the others", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);
		const state = { vault: "unsealed" };
		await mockVaultStatus(page, state);
		let requests = 0;
		await page.route("**/api/auth/vault/disable", (route) => {
			requests += 1;
			state.vault = "disabled_until_restart";
			return route.fulfill({ json: { ok: true, report: {} } });
		});

		await navigateAndWait(page, "/settings/vault");
		await waitForWsConnected(page);
		const banner = page.locator("#vaultBanner");
		const notice = page
			.locator("#pageContent")
			.getByText("The vault is off. Restart Antre to finish.", { exact: true });
		await expect(banner).toBeHidden();
		const disable = page.getByRole("button", { name: "Decrypt the secrets and disable the vault", exact: true });
		const question = page.getByRole("alertdialog", {
			name: "Decrypt your secrets and disable the vault?",
			exact: true,
		});
		await disable.click();
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect(disable).toBeVisible();
		expect(requests).toBe(0);

		await disable.click();
		await question.getByRole("button", { name: "Decrypt the secrets and disable the vault", exact: true }).click();

		await expect(notice).toBeVisible();
		await expect(page.getByRole("heading", { name: "Encryption", exact: true })).toBeFocused();
		await expect(
			page.getByRole("button", { name: "Decrypt the secrets and disable the vault", exact: true }),
		).toHaveCount(0);
		// The page says it: the banner over it would only repeat it.
		await expect(banner).toBeHidden();
		await page.getByRole("link", { name: "Memory", exact: true }).click();
		await expect(banner).toBeVisible();
		await expect(banner).toContainText("The vault is off. Restart Antre to finish.");
		await expect(banner).not.toContainText("locked");
		await page.getByRole("link", { name: "Encryption", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/vault$/);
		await expect(notice).toBeVisible();
		await expect(banner).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("the state stays after a reload, in French, until the restart", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockVaultStatus(page, { vault: "disabled_until_restart" });
		let restarts = 0;
		await page.route("**/api/restart", (route) => {
			restarts += 1;
			return route.fulfill({ status: 500, json: { error: "supervisor refused" } });
		});

		await navigateAndWait(page, "/settings/vault");
		await waitForWsConnected(page);
		await expect(
			page
				.locator("#pageContent")
				.getByText("Le coffre est désactivé. Redémarrez Antre pour terminer.", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Redémarrer Antre", exact: true }).click();
		await expect(page.getByText("supervisor refused", { exact: true })).toBeVisible();
		expect(restarts).toBe(1);

		const banner = page.locator("#vaultBanner");
		await expect(banner).toBeHidden();
		await page.getByRole("link", { name: "Mémoire", exact: true }).click();
		await expect(banner).toBeVisible();
		await expect(banner).toContainText("Le coffre est désactivé. Redémarrez Antre pour terminer.");
		expect(pageErrors).toEqual([]);
	});

	test("a locked vault says so once on the page that unlocks it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockVaultStatus(page, { vault: "sealed" });
		await navigateAndWait(page, "/settings/vault");
		await waitForWsConnected(page);
		await expect(page.locator(".settings-content-wrap").getByText("Locked", { exact: true })).toBeVisible();
		await expect(page.locator("#vaultBanner")).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("a refused unlock says so on its own form, and the recovery key still works", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const state = { vault: "sealed" };
		await mockVaultStatus(page, state);
		let refuse;
		const refused = new Promise((resolve) => {
			refuse = resolve;
		});
		await page.route("**/api/auth/vault/unlock", async (route) => {
			await refused;
			await route.fulfill({ status: 423, body: "wrong password" });
		});
		const recoveries = [];
		await page.route("**/api/auth/vault/recovery", (route) => {
			recoveries.push(route.request().postDataJSON());
			state.vault = "unsealed";
			return route.fulfill({ json: { ok: true } });
		});

		await navigateAndWait(page, "/settings/vault");
		await waitForWsConnected(page);
		const byPassword = page.locator("form").filter({ has: page.getByLabel("Your password", { exact: true }) });
		const byKey = page.locator("form").filter({ has: page.getByLabel("Recovery key", { exact: true }) });
		await page.getByText("Unlock with the recovery key", { exact: true }).click();

		await expect(byPassword.getByRole("button", { name: "Unlock", exact: true })).toBeDisabled();
		await byPassword.getByLabel("Your password", { exact: true }).fill("not-the-password");
		await byPassword.getByRole("button", { name: "Unlock", exact: true }).click();
		await expect(byPassword.getByRole("button", { name: "Unlocking…", exact: true })).toBeVisible();
		await expect(byKey.getByRole("button", { name: "Unlock", exact: true })).toBeVisible();
		refuse();
		await expect(byPassword.getByRole("alert")).toHaveText("This password is not right.");
		await expect(byKey.getByRole("alert")).toHaveCount(0);

		await byKey.getByLabel("Recovery key", { exact: true }).fill("ABCD-EFGH");
		await byKey.getByRole("button", { name: "Unlock", exact: true }).click();
		await expect(page.getByText("Unlocked", { exact: true })).toBeVisible();
		await expect(byPassword).toHaveCount(0);
		expect(recoveries).toEqual([{ recovery_key: "ABCD-EFGH" }]);
		expect(pageErrors).toEqual([]);
	});

	test("a new vault shows its recovery key once, with a copy button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const state = { vault: "uninitialized", hasPassword: true };
		await mockVaultStatus(page, state);
		await page.route("**/api/auth/vault/initialize", (route) => {
			state.vault = "unsealed";
			return route.fulfill({ json: { recovery_key: "test-recovery-key-5678", status: "unsealed" } });
		});

		await navigateAndWait(page, "/settings/vault");
		await waitForWsConnected(page);
		await page.getByLabel("Current password", { exact: true }).fill("testpass1234");
		await page.getByRole("button", { name: "Create the vault", exact: true }).click();

		await expect(page.getByRole("group", { name: "Recovery key", exact: true })).toHaveText("test-recovery-key-5678");
		await expect(page.getByRole("button", { name: "Copy Recovery key", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Create the vault", exact: true })).toHaveCount(0);

		// The HTML of the next load says it too.
		await mockVaultStatus(page, state);
		await page.reload();
		await expect(page.getByText("Unlocked", { exact: true })).toBeVisible();
		await expect(page.getByRole("group", { name: "Recovery key", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a locked vault still has its own banner", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockVaultStatus(page, { vault: "sealed" });
		await navigateAndWait(page, "/settings/profile");
		await waitForWsConnected(page);
		await expect(page.locator("#vaultBanner")).toContainText("The vault is locked");
		await expect(page.locator("#vaultBanner").getByRole("link")).toHaveText("Unlock the vault");
		expect(pageErrors).toEqual([]);
	});
});
