const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../mock-rpc");

test.describe("Settings > Phone", () => {
	const providers = [
		{
			id: "twilio",
			name: "Twilio",
			type: "telephony",
			category: "Cloud",
			description: "Make and receive phone calls via the Twilio API.",
			available: false,
			enabled: false,
			keyPlaceholder: "AC...",
			keyUrl: "https://www.twilio.com/console",
			keyUrlLabel: "Twilio Console",
			hint: "Requires Account SID, Auth Token, and a phone number",
			settings: { from_number: "", webhook_url: "" },
		},
		{
			id: "telnyx",
			name: "Telnyx",
			type: "telephony",
			category: "Cloud",
			description: "Developer-friendly telephony.",
			available: false,
			enabled: false,
			keyPlaceholder: "KEY_...",
			keyUrl: "https://portal.telnyx.com",
			keyUrlLabel: "Telnyx Portal",
			hint: "Requires API Key, Connection ID, and a phone number",
			settings: { from_number: "", webhook_url: "", connection_id: "" },
		},
	];

	test("phone providers live under the separate Phone settings page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "phone.providers.all": { providers } });
		await navigateAndWait(page, "/settings/phone");

		await expect(page.getByText("Twilio", { exact: true })).toBeVisible();
		await expect(page.getByText("Telnyx", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: /^Connect .*phone/i })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("channels page does not expose phone account setup", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);

		await expect(page.getByRole("heading", { name: "Channels", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: /phone/i })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("telnyx setup uses API Key and Connection ID labels", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, { "phone.providers.all": { providers }, "phone.config.save_key": { ok: true } });
		await navigateAndWait(page, "/settings/phone");

		const telnyxRow = page.getByRole("listitem").filter({ has: page.getByText("Telnyx", { exact: true }) });
		await telnyxRow.getByRole("button", { name: "Add the credentials", exact: true }).click();
		const modal = page.getByRole("dialog").filter({ has: page.getByText("Configure Telnyx", { exact: true }) });
		await expect(modal).toBeVisible();
		await expect(modal.getByText("API key", { exact: true })).toBeVisible();
		await expect(modal.getByText("Connection ID", { exact: true })).toBeVisible();
		await expect(modal.locator('input[placeholder="KEY_..."]')).toHaveAttribute("type", "password");
		await expect(modal.locator('input[placeholder="ID of the Call Control connection"]')).toHaveAttribute(
			"type",
			"text",
		);

		await modal.locator('input[placeholder="KEY_..."]').fill("KEY_test");
		await modal.locator('input[placeholder="ID of the Call Control connection"]').fill("conn_test");
		await modal.locator('input[placeholder="+15551234567"]').fill("+15551234567");
		await modal.locator('input[placeholder="https://your-domain.com"]').fill("https://phone.example.com");
		await modal.getByRole("button", { name: "Save", exact: true }).click();

		await expect.poll(() => rpc.count("phone.config.save_key")).toBe(1);
		expect(rpc.params("phone.config.save_key")[0]).toMatchObject({
			provider: "telnyx",
			account_sid: "KEY_test",
			auth_token: "conn_test",
			from_number: "+15551234567",
			webhook_url: "https://phone.example.com",
		});
		expect(pageErrors).toEqual([]);
	});

	test("says a refusal beside the buttons, in view on a short screen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 664 });
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockRpcs(page, {
			"phone.providers.all": { providers: [providers[0]] },
			"phone.config.save_key": { __error: { code: "INTERNAL", message: "the disk is full" } },
		});
		await navigateAndWait(page, "/settings/phone");
		await page.getByRole("button", { name: "Ajouter les identifiants", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Configurer Twilio" });
		await dialog.getByLabel("Account SID", { exact: true }).fill("AC123");
		await dialog.getByLabel("Jeton d’authentification", { exact: true }).fill("secret");
		await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();

		const said = dialog.getByRole("alert");
		await expect(said).toHaveText("Impossible d’enregistrer : the disk is full");
		await expect(said).toBeInViewport({ ratio: 1 });
		expect(pageErrors).toEqual([]);
	});

	test("asks for both credentials, and for a yes before it removes them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let available = true;
		const rpc = await mockRpcs(page, {
			"phone.providers.all": () => ({ providers: [{ ...providers[0], available }, providers[1]] }),
			"phone.config.remove_key": () => {
				available = false;
				return { ok: true };
			},
		});
		await navigateAndWait(page, "/settings/phone");

		const telnyxRow = page.getByRole("listitem").filter({ has: page.getByText("Telnyx", { exact: true }) });
		await telnyxRow.getByRole("button", { name: "Add the credentials", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Configure Telnyx" });
		await dialog.getByLabel("API key", { exact: true }).fill("KEY_test");
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect(dialog.getByLabel("Connection ID", { exact: true })).toHaveAttribute("aria-invalid", "true");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

		const twilioRow = page.getByRole("listitem").filter({ has: page.getByText("Twilio", { exact: true }) });
		const remove = twilioRow.getByRole("button", { name: "Delete", exact: true });
		const question = page.getByRole("alertdialog");
		await remove.click();
		await expect(question).toContainText("Twilio");
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(rpc.params("phone.config.remove_key")).toEqual([]);
		await remove.click();
		await question.getByRole("button", { name: "Delete the credentials", exact: true }).click();
		await expect.poll(() => rpc.params("phone.config.remove_key")).toEqual([{ provider: "twilio" }]);
		// The button that was pressed is gone: the keyboard goes on from the same row.
		await expect(remove).toHaveCount(0);
		await expect(twilioRow.getByRole("button", { name: "Add the credentials", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});
});
