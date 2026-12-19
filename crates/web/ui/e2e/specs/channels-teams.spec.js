const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

async function installTeamsMock(page) {
	await page.evaluate(async () => {
		const { href } = new URL(document.querySelector('script[type="module"][src*="js/app.js"]').src);
		const state = await import(`${href.slice(0, href.indexOf("js/app.js"))}js/state.js`);
		window.__teamsAddRequest = null;
		state.setConnected(true);
		state.setWs({
			readyState: WebSocket.OPEN,
			send(raw) {
				const { id, method, params } = JSON.parse(raw);
				const resolver = state.pending[id];
				if (!resolver) return;
				if (method === "channels.add") window.__teamsAddRequest = params;
				resolver({ ok: true, payload: method === "channels.status" ? { channels: [] } : {} });
				delete state.pending[id];
			},
		});
	});
}

test.describe("Microsoft Teams channel settings", () => {
	test("the dialog generates the endpoint to paste in the bot and saves what was typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/tailscale/status", (route) =>
			route.fulfill({ json: { installed: false, tailscale_up: false, mode: "off" } }),
		);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);
		// Not among the channels offered by default.
		await page.evaluate(async () => {
			const { href } = new URL(document.querySelector('script[type="module"][src*="js/app.js"]').src);
			const gon = await import(`${href.slice(0, href.indexOf("js/app.js"))}js/gon.js`);
			gon.set("channels_offered", ["msteams"]);
		});
		await installTeamsMock(page);
		await page.getByRole("tab", { name: "Senders" }).click();
		await page.getByRole("tab", { name: "Channels" }).click();

		await page.getByRole("button", { name: "Connect Microsoft Teams", exact: true }).click();
		const modal = page.getByRole("dialog", { name: "Connect Microsoft Teams" });
		await expect(modal.getByText("Public URL required", { exact: true })).toBeVisible();

		await modal.getByRole("button", { name: "Bootstrap Teams", exact: true }).click();
		await expect(modal.getByRole("alert").filter({ hasText: "Enter the App ID" })).toBeVisible();

		await modal.locator('[data-field="accountId"]').fill("bot-1");
		await modal.locator('[data-field="credential"]').fill("client-secret");
		await modal.getByPlaceholder("https://bot.example.com").fill("https://bot.example.org");
		await modal.getByRole("button", { name: "Bootstrap Teams", exact: true }).click();
		const endpoint = modal.getByLabel("Messaging endpoint", { exact: true });
		await expect(endpoint).toHaveValue(/^https:\/\/bot\.example\.org\/.*bot-1.*secret=[0-9a-f]+/);

		// The endpoint follows the fields it is made of.
		await modal.locator('[data-field="accountId"]').fill("bot-2");
		await expect(endpoint).toHaveValue(/bot-2/);

		await modal.locator('select[data-field="dmPolicy"]').selectOption("open");
		await modal.getByRole("button", { name: "Connect Microsoft Teams", exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => window.__teamsAddRequest))
			.toMatchObject({
				account_id: "bot-2",
				config: { app_id: "bot-2", app_password: "client-secret", dm_policy: "open", mention_mode: "mention" },
			});
		await expect(modal).toBeHidden();
		expect(pageErrors).toEqual([]);
	});
});
