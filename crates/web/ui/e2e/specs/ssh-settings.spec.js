const { test, expect } = require("@playwright/test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

test.describe("SSH settings", () => {
	test("can generate a deploy key and add a managed SSH target", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/ssh");
		await expect(page.locator('.settings-nav-item[data-section="ssh"]')).toHaveText("SSH");
		await expect(page.locator('.settings-nav-item[data-section="ssh"] .icon')).toHaveCount(0);

		const suffix = Date.now().toString().slice(-6);
		const keyName = `e2e-key-${suffix}`;
		const targetLabel = `e2e-target-${suffix}`;

		await page.getByPlaceholder("production-box").fill(keyName);
		await page.getByRole("button", { name: "Generate key", exact: true }).click();

		const keyRow = page.getByRole("listitem").filter({ hasText: keyName });
		await expect(keyRow).toBeVisible({ timeout: 15_000 });
		await expect(keyRow.getByRole("button", { name: "Copy public key", exact: true })).toBeVisible();
		const publicKey = await keyRow.getByRole("group", { name: `Public key of ${keyName}`, exact: true }).textContent();
		expect(publicKey).toContain("ssh-ed25519 ");

		// Switch to Targets tab to add a target
		await page.getByRole("tab", { name: /Targets/ }).click();
		await page.getByPlaceholder("prod-box").fill(targetLabel);
		await page.getByPlaceholder("deploy@example.com").fill("deploy@example.com");
		await page.getByLabel("Authentication", { exact: true }).selectOption("managed");
		await page.getByLabel("Host key", { exact: true }).fill(`prod.example.com ${publicKey.trim()}`);
		await page.getByLabel("Key", { exact: true }).selectOption({ label: keyName });
		await page.getByRole("button", { name: "Add target", exact: true }).click();

		const targetCard = page.getByRole("listitem").filter({ hasText: targetLabel });
		await expect(targetCard).toBeVisible({ timeout: 15_000 });
		await expect(targetCard.getByText("Managed key", { exact: true })).toBeVisible();
		await expect(targetCard.getByText("Host pinned", { exact: true })).toBeVisible();

		await targetCard.getByRole("button", { name: `Actions for ${targetLabel}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Clear pin", exact: true }).click();
		await expect(targetCard.getByText("Host not pinned", { exact: true })).toBeVisible({
			timeout: 15_000,
		});

		await targetCard.getByRole("button", { name: `Actions for ${targetLabel}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		const targetQuestion = page.getByRole("alertdialog", { name: `Delete the target “${targetLabel}”?`, exact: true });
		await targetQuestion.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(targetCard).toBeVisible();
		await targetCard.getByRole("button", { name: `Actions for ${targetLabel}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		await targetQuestion.getByRole("button", { name: "Delete the target", exact: true }).click();
		await expect(targetCard).toHaveCount(0);

		await page.getByRole("tab", { name: /Deploy keys/ }).click();
		await keyRow.getByRole("button", { name: "Delete", exact: true }).click();
		const keyQuestion = page.getByRole("alertdialog", { name: `Delete the key “${keyName}”?`, exact: true });
		await expect(keyQuestion).toContainText("cannot be recovered");
		await keyQuestion.getByRole("button", { name: "Delete the key", exact: true }).click();
		await expect(keyRow).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("a key that a target uses cannot be deleted, and says why", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let deletions = 0;
		await page.route("**/api/ssh", (route) =>
			route.fulfill({
				json: {
					keys: [
						{
							id: 7,
							name: "paris",
							fingerprint: "256 SHA256:abc",
							public_key: "ssh-ed25519 AAAA paris",
							target_count: 1,
						},
					],
					targets: [{ id: 9, label: "Paris", target: "deploy@paris.example", auth_mode: "managed", key_name: "paris" }],
				},
			}),
		);
		await page.route("**/api/ssh/keys/7", (route) => {
			deletions += 1;
			return route.fulfill({ json: { ok: true } });
		});

		await navigateAndWait(page, "/settings/ssh");
		const remove = page.getByRole("listitem").getByRole("button", { name: "Delete", exact: true });
		await expect(remove).toBeDisabled();
		await remove.focus();
		await page.keyboard.press("Enter");
		await expect(remove).toHaveAccessibleDescription("A target uses this key. Delete the target first.");
		expect(deletions).toBe(0);
		expect(pageErrors).toEqual([]);
	});

	test("a refusal and a failed test say why, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await page.route("**/api/ssh", (route) =>
			route.fulfill({
				json: { keys: [], targets: [{ id: 9, label: "Paris", target: "deploy@paris.example", auth_mode: "system" }] },
			}),
		);
		await page.route("**/api/ssh/keys/generate", (route) =>
			route.fulfill({
				status: 400,
				json: { code: "SSH_KEY_INVALID", error: "a key named paris already exists" },
			}),
		);
		await page.route("**/api/ssh/targets/9/test", (route) =>
			route.fulfill({ json: { ok: true, reachable: false, stderr: "connect: no route to host" } }),
		);

		await navigateAndWait(page, "/settings/ssh");
		await page.getByPlaceholder("production-box").fill("paris");
		await page.getByRole("button", { name: "Générer la clé", exact: true }).click();
		await expect(page.getByRole("alert")).toHaveText("a key named paris already exists");

		await page.getByRole("tab", { name: /Cibles/ }).click();
		await page.getByRole("button", { name: "Tester", exact: true }).click();
		const target = page.getByRole("listitem").filter({ hasText: "Paris" });
		await expect(target.getByText("Injoignable", { exact: true })).toBeVisible();
		await expect(target.getByText("connect: no route to host", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("what is typed in a form survives a look at the other tab", async ({ page }) => {
		await navigateAndWait(page, "/settings/ssh");
		await page.getByLabel("Private key", { exact: true }).fill("half a key");
		await page.getByRole("tab", { name: /Targets/ }).click();
		await page.getByRole("tab", { name: /Deploy keys/ }).click();
		await expect(page.getByLabel("Private key", { exact: true })).toHaveValue("half a key");
	});
});
