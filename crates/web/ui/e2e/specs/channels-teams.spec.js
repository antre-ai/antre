const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { openChannels } = require("../channel-mocks");

test.describe("Microsoft Teams channel settings", () => {
	test("the dialog generates the endpoint to paste in the bot and saves what was typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/tailscale/status", (route) =>
			route.fulfill({ json: { installed: false, tailscale_up: false, mode: "off" } }),
		);
		const rpc = await openChannels(page);
		// Not among the channels offered by default.
		await page.evaluate(async () => {
			const { href } = new URL(document.querySelector('script[type="module"][src*="js/app.js"]').src);
			const gon = await import(`${href.slice(0, href.indexOf("js/app.js"))}js/gon.js`);
			gon.set("channels_offered", ["msteams"]);
		});
		await page.getByRole("tab", { name: "Senders" }).click();
		await page.getByRole("tab", { name: "Channels" }).click();

		await page.getByRole("button", { name: "Connect Microsoft Teams", exact: true }).click();
		const modal = page.getByRole("dialog", { name: "Connect Microsoft Teams" });
		await expect(modal.getByText("Teams needs a public URL", { exact: true })).toBeVisible();

		await modal.getByRole("button", { name: "Generate the endpoint", exact: true }).click();
		const appId = modal.locator('[data-field="accountId"]');
		await expect(appId).toBeFocused();
		await expect(appId).toHaveAccessibleDescription(/Enter the App ID/);

		await modal.locator('[data-field="accountId"]').fill("bot-1");
		await modal.locator('[data-field="credential"]').fill("client-secret");
		await modal.getByPlaceholder("https://bot.example.com").fill("https://bot.example.org");
		await modal.getByRole("button", { name: "Generate the endpoint", exact: true }).click();
		const endpoint = modal.getByLabel("Messaging endpoint", { exact: true });
		await expect(endpoint).toHaveValue(/^https:\/\/bot\.example\.org\/.*bot-1.*secret=[0-9a-f]+/);
		// The address is right under its button: a message over the page would only hide the buttons of a phone.
		expect(await page.getByTestId("toast").count()).toBe(0);

		// The endpoint follows the fields it is made of.
		await modal.locator('[data-field="accountId"]').fill("bot-2");
		await expect(endpoint).toHaveValue(/bot-2/);

		await modal.locator('select[data-field="dmPolicy"]').selectOption("open");
		await modal.getByRole("button", { name: "Connect Microsoft Teams", exact: true }).click();
		await expect
			.poll(() => rpc.params("channels.add").at(-1))
			.toMatchObject({
				account_id: "bot-2",
				config: { app_id: "bot-2", app_password: "client-secret", dm_policy: "open", mention_mode: "mention" },
			});
		await expect(modal).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("the webhook secret is never shown, and stays when it is not typed again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// The server sends this word in place of a secret, and leaves the secret alone when it comes back.
		const config = { app_id: "bot-1", app_password: "[REDACTED]", webhook_secret: "[REDACTED]" };
		const team = { type: "msteams", account_id: "bot-1", name: "Team", status: "connected", config };
		const rpc = await openChannels(page, [team]);
		const edit = page.getByRole("button", { name: "Edit bot-1", exact: true });
		const modal = page.getByRole("dialog", { name: "Edit Team" });
		const secret = modal.getByLabel("Webhook secret", { exact: true });
		const save = modal.getByRole("button", { name: "Save changes", exact: true });
		const savedSecret = () => rpc.params("channels.update").at(-1)?.config.webhook_secret;

		await edit.click();
		await expect(secret).toHaveValue("");
		await expect(secret).toHaveAttribute("type", "password");
		await expect(secret).toHaveAccessibleDescription("Leave empty to keep the current value.");
		await save.click();
		await expect.poll(savedSecret).toBe("[REDACTED]");

		await edit.click();
		await secret.fill("new-secret");
		await save.click();
		await expect.poll(savedSecret).toBe("new-secret");
		expect(pageErrors).toEqual([]);
	});
});
