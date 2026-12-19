const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

/** The page reads the state of the vault from the data of its HTML, then from /api/gon. */
async function mockVaultStatus(page, state) {
	await page.addInitScript((status) => {
		let data;
		Object.defineProperty(window, "__ANTRE__", {
			configurable: true,
			set(value) {
				data = { ...value, vault_status: status };
			},
			get() {
				return data;
			},
		});
	}, state.vault);
	await page.route("**/api/gon*", async (route) => {
		const response = await route.fetch();
		const json = await response.json();
		await route.fulfill({ response, json: { ...json, vault_status: state.vault } });
	});
}

test.describe("Encryption page", () => {
	test("after the vault is disabled, the page and the banner ask for a restart", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const state = { vault: "unsealed" };
		await mockVaultStatus(page, state);
		await page.route("**/api/auth/vault/disable", (route) => {
			state.vault = "disabled_until_restart";
			return route.fulfill({ json: { ok: true, report: {} } });
		});

		await navigateAndWait(page, "/settings/vault");
		await waitForWsConnected(page);
		const banner = page.locator("#vaultBanner");
		await expect(banner).toBeHidden();
		await page.getByRole("button", { name: "Decrypt secrets and disable vault", exact: true }).click();

		await expect(page.getByText("The vault is off. Restart Antre to finish.", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Decrypt secrets and disable vault", exact: true })).toHaveCount(0);
		await expect(banner).toContainText("The encryption vault is off. Restart Antre to finish.");
		await expect(banner).not.toContainText("locked");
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
			page.getByText("Le coffre est désactivé. Redémarrez Antre pour terminer.", { exact: true }),
		).toBeVisible();
		await expect(page.locator("#vaultBanner")).toContainText(
			"Le coffre chiffré est désactivé. Redémarrez Antre pour terminer.",
		);

		await page.getByRole("button", { name: "Redémarrer Antre", exact: true }).click();
		await expect(page.getByText("supervisor refused", { exact: true })).toBeVisible();
		expect(restarts).toBe(1);
		expect(pageErrors).toEqual([]);
	});

	test("a locked vault still has its own banner", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockVaultStatus(page, { vault: "sealed" });
		await navigateAndWait(page, "/settings/profile");
		await waitForWsConnected(page);
		await expect(page.locator("#vaultBanner")).toContainText("Your encryption vault is locked");
		await expect(page.locator("#vaultBanner").getByRole("link")).toHaveText("Unlock vault");
		expect(pageErrors).toEqual([]);
	});
});
