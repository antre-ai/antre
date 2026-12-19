const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

// Inject a WebSocket stub that serves an optional Slack channel and captures
// the channels.add/channels.update payloads sent by the settings modals.
async function installSlackChannelMock(page, channel) {
	await page.evaluate(async (mockChannel) => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		if (!appScript) throw new Error("app.js script not found");
		const appUrl = new URL(appScript.src, window.location.origin).href;
		const marker = "js/app.js";
		const markerIdx = appUrl.indexOf(marker);
		if (markerIdx < 0) throw new Error("app.js marker not found in script URL");
		const prefix = appUrl.slice(0, markerIdx);
		const state = await import(`${prefix}js/state.js`);
		const channelsPage = await import(`${prefix}js/page-channels.js`);
		const wsOpen = typeof WebSocket === "undefined" ? 1 : WebSocket.OPEN;
		window.__slackUpdateRequest = null;
		window.__slackAddRequest = null;
		state.setConnected(true);
		state.setWs({
			readyState: wsOpen,
			send(raw) {
				const req = JSON.parse(raw || "{}");
				const resolver = state.pending[req.id];
				if (!resolver) return;
				if (req.method === "channels.status") {
					resolver({ ok: true, payload: { channels: mockChannel ? [mockChannel] : [] } });
				} else if (req.method === "channels.senders.list") {
					resolver({ ok: true, payload: { senders: [] } });
				} else if (req.method === "agents.list") {
					resolver({ ok: true, payload: { agents: [] } });
				} else if (req.method === "channels.update") {
					window.__slackUpdateRequest = req.params || null;
					resolver({ ok: true, payload: {} });
				} else if (req.method === "channels.add") {
					window.__slackAddRequest = req.params || null;
					resolver({ ok: true, payload: {} });
				} else {
					resolver({ ok: true, payload: {} });
				}
				delete state.pending[req.id];
			},
		});
		if (typeof state.refreshChannelsPage === "function") {
			state.refreshChannelsPage();
		} else {
			await channelsPage.prefetchChannels();
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}, channel);
}

test.describe("Slack channel settings", () => {
	test("setup guide lists required scopes, events, and Events API routes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);
		await installSlackChannelMock(page, null);

		await page.getByRole("button", { name: "Connect Slack", exact: true }).click();
		const modal = page.getByRole("dialog");
		const guide = page.getByTestId("slack-setup-guide");
		await expect(guide).toBeVisible();

		const scopes = [
			"app_mentions:read",
			"chat:write",
			"files:write",
			"im:history",
			"reactions:write",
			"reactions:read",
			"channels:history",
			"groups:history",
			"mpim:history",
			"connections:write",
		];
		for (const scope of scopes) {
			await expect(guide.getByText(scope, { exact: true })).toBeVisible();
		}

		const events = [
			"app_mention",
			"message.im",
			"reaction_added",
			"message.channels",
			"message.groups",
			"message.mpim",
		];
		for (const event of events) {
			await expect(guide.getByText(event, { exact: true })).toBeVisible();
		}

		for (const setting of ["Event Subscriptions", "Interactivity", "Slash Commands"]) {
			await expect(guide.getByText(setting, { exact: true })).toBeVisible();
		}

		await expect(guide).toContainText("mention_mode = always");
		await expect(guide).toContainText("Each scope gives access, and its event delivers the messages");
		const streaming = page.getByRole("combobox", { name: "Reply streaming", exact: true });
		await expect(streaming).toHaveValue("edit_in_place");
		await expect(streaming.locator('option[value="native"]')).toHaveText("Slack live text and tool cards");

		await modal.locator('[data-field="accountId"]').fill("test-add");
		await modal.locator('[data-field="botToken"]').fill("xoxb-test");
		await modal.locator('[data-field="appToken"]').fill("xapp-test");
		await modal.getByText("Advanced configuration (JSON)", { exact: true }).click();
		await modal
			.locator('[data-field="advancedConfigPatch"]')
			.fill('{"stream_mode":"native","thread_replies":false,"rich_blocks":true}');
		await modal.getByRole("button", { name: "Connect Slack", exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => window.__slackAddRequest))
			.toMatchObject({
				account_id: "test-add",
				config: { stream_mode: "native", thread_replies: true, rich_blocks: false },
			});
		expect(pageErrors).toEqual([]);
	});

	test("the addresses to give to Slack follow the account and the public address", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/tailscale/status", (route) =>
			route.fulfill({
				json: { installed: true, tailscale_up: true, mode: "funnel", url: "https://box.example.ts.net/" },
			}),
		);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);
		await installSlackChannelMock(page, null);

		await page.getByRole("button", { name: "Connect Slack", exact: true }).click();
		const modal = page.getByRole("dialog");
		const urls = modal.getByTestId("slack-request-urls");
		await expect(urls).toHaveCount(0);
		await modal.locator('select[data-field="connectionMode"]').selectOption("events_api");
		await expect(urls).toContainText("Enter the account ID first");
		await expect(urls.getByRole("button")).toHaveCount(0);

		await modal.locator('[data-field="accountId"]').fill("team bot");
		const routes = { "Event Subscriptions": "events", Interactivity: "interactions", "Slash Commands": "commands" };
		const address = modal.getByLabel("Public base URL", { exact: true });
		await expect(address).toHaveValue("https://box.example.ts.net");
		for (const [setting, route] of Object.entries(routes)) {
			await expect(urls.getByRole("textbox", { name: setting, exact: true })).toHaveValue(
				`https://box.example.ts.net/api/channels/slack/team%20bot/${route}`,
			);
			await expect(urls.getByRole("button", { name: `Copy ${setting}`, exact: true })).toBeVisible();
		}

		await address.fill("bot.example.org/");
		await expect(urls.getByRole("textbox", { name: "Interactivity", exact: true })).toHaveValue(
			"https://bot.example.org/api/channels/slack/team%20bot/interactions",
		);
		await address.fill("https://");
		await expect(address).toHaveAccessibleDescription(/^Enter a valid public URL/);
		await expect(urls.getByRole("button")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("ack_reactions and reaction_triggers toggles round-trip through the edit modal", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);

		await installSlackChannelMock(page, {
			type: "slack",
			account_id: "test-bot",
			name: "Test Slack",
			status: "connected",
			config: {
				api_base_url: "https://slack.com/api",
				stream_mode: "edit_in_place",
				thread_replies: false,
				ack_reactions: true,
				reaction_triggers: false,
			},
		});

		// Card renders from the mocked channels.status response.
		await expect(page.getByText("Test Slack", { exact: true })).toBeVisible({ timeout: 10_000 });

		// Open the edit modal for the mocked Slack channel.
		await page.getByRole("button", { name: "Edit test-bot", exact: true }).click();
		const modal = page.getByRole("dialog");
		await expect(modal.getByText("Acknowledge with reactions", { exact: true })).toBeVisible();

		const ackCheckbox = modal.getByRole("checkbox", { name: "Acknowledge with reactions", exact: true });
		const triggerCheckbox = modal.getByRole("checkbox", { name: "Control the bot with reactions", exact: true });
		const richBlocksCheckbox = modal.getByRole("checkbox", { name: "Formatted replies (Block Kit)", exact: true });
		const streaming = modal.getByRole("combobox", { name: "Reply streaming", exact: true });

		// Reflects current config: ack on, triggers off, rich blocks off.
		await expect(ackCheckbox).toBeChecked();
		await expect(triggerCheckbox).not.toBeChecked();
		await expect(richBlocksCheckbox).not.toBeChecked();
		await expect(streaming).toHaveValue("edit_in_place");

		// Exercise the visible native-mode exclusivity, then reproduce an advanced
		// patch introducing native mode with conflicting prerequisites.
		await ackCheckbox.uncheck();
		await triggerCheckbox.check();
		await richBlocksCheckbox.check();
		await streaming.selectOption("native");
		await streaming.selectOption("edit_in_place");
		await modal.getByText("Advanced configuration (JSON)", { exact: true }).click();
		await modal
			.locator('[data-field="advancedConfigPatch"]')
			.fill('{"stream_mode":"native","thread_replies":false,"rich_blocks":true}');

		await modal.getByRole("button", { name: "Save changes", exact: true }).click();

		await expect
			.poll(() => page.evaluate(() => window.__slackUpdateRequest))
			.toMatchObject({
				config: {
					ack_reactions: false,
					reaction_triggers: true,
					rich_blocks: false,
					stream_mode: "native",
					thread_replies: true,
				},
			});

		expect(pageErrors).toEqual([]);
	});
});
