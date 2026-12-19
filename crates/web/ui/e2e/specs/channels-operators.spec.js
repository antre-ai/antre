const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

// Inject a WebSocket stub serving a single configured channel and capturing
// the channels.update payload the edit modal sends on save.
async function installChannelMock(page, channel) {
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
		window.__channelUpdateRequest = null;
		state.setConnected(true);
		const handlers = {
			"channels.status": () => ({ channels: [mockChannel] }),
			"channels.senders.list": () => ({ senders: mockChannel.__senders || [] }),
			"agents.list": () => ({ agents: [] }),
			"channels.senders.approve": (params) => {
				window.__senderApproveRequest = params || null;
				return {};
			},
			"channels.update": (params) => {
				window.__channelUpdateRequest = params || null;
				return {};
			},
		};
		state.setWs({
			readyState: wsOpen,
			send(raw) {
				const req = JSON.parse(raw || "{}");
				const resolver = state.pending[req.id];
				if (!resolver) return;
				const handler = handlers[req.method];
				resolver({ ok: true, payload: handler ? handler(req.params) : {} });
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

function discordChannel(config) {
	return {
		type: "discord",
		account_id: "test-bot",
		name: "Test Discord",
		status: "connected",
		config,
	};
}

async function openEditModal(page, channel) {
	await installChannelMock(page, channel);
	await expect(page.getByText("Test Discord", { exact: true })).toBeVisible({ timeout: 10_000 });
	await page.getByRole("button", { name: "Edit test-bot", exact: true }).click();
	const modal = page.getByRole("dialog");
	await expect(modal.getByText("Operators", { exact: true })).toBeVisible();
	return modal;
}

// The tags of the Operators field. Scoping to it keeps assertions off the
// Allowlist field above, which holds the same IDs.
function operatorsField(modal) {
	return modal.getByTestId("operators-field");
}

// The Operators list decides who may use /sh and host-reaching tools, so the
// edit modal must load it, save it, and state which rule is currently in force.
test.describe("Channel operators", () => {
	test("operators round-trip through the edit modal", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);

		const modal = await openEditModal(page, discordChannel({ allowlist: ["owner-id"], operators: ["owner-id"] }));

		const operators = operatorsField(modal);
		await expect(operators.getByText("owner-id")).toBeVisible();
		await expect(modal.getByTestId("operators-hint")).toContainText("Only these senders can use privileged commands");

		// Add a second operator via the tag input.
		const operatorsInput = operators.getByRole("textbox");
		await operatorsInput.fill("trusted-admin");
		await operatorsInput.press("Enter");

		await modal.getByRole("button", { name: "Save changes", exact: true }).click();

		await expect
			.poll(() => page.evaluate(() => window.__channelUpdateRequest))
			.toMatchObject({
				config: { operators: ["owner-id", "trusted-admin"] },
			});

		expect(pageErrors).toEqual([]);
	});

	test("hint explains that an empty operator list fails closed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);

		const modal = await openEditModal(page, discordChannel({ allowlist: ["owner-id"], operators: [] }));

		await expect(modal.getByTestId("operators-hint")).toContainText(
			"no sender of this channel can use privileged commands, or access this machine in private",
		);

		expect(pageErrors).toEqual([]);
	});

	test("hint warns that shell access is off when nothing is configured", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);

		const modal = await openEditModal(page, discordChannel({ allowlist: [], operators: [] }));

		await expect(modal.getByTestId("operators-hint")).toContainText(
			"no sender of this channel can use privileged commands",
		);

		expect(pageErrors).toEqual([]);
	});
});

// Approving a sender for access and granting them the host are separate
// decisions, so "Approve" must always ask which one is meant.
test.describe("Sender approval role", () => {
	async function openApprovalDialog(page, config) {
		const channel = discordChannel(config);
		channel.__senders = [
			{ peer_id: "400347514466992128", sender_name: "Fabien", username: "fabien", message_count: 2, allowed: false },
		];
		await installChannelMock(page, channel);
		// The tab bar renders role="tab", and the badge puts the count in the
		// accessible name, so match on the label rather than the exact string.
		await page.getByRole("tab", { name: /Senders/ }).click();
		await page.getByRole("button", { name: "Approve", exact: true }).click();
		return page.getByRole("dialog");
	}

	test("operator is preselected while the channel has no operators", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);

		const modal = await openApprovalDialog(page, { allowlist: [], operators: [] });

		await expect(modal.getByTestId("approve-role-operator")).toBeChecked();
		await expect(modal.getByTestId("approve-role-guest")).not.toBeChecked();
		await expect(modal.getByTestId("approve-first-operator-hint")).toBeVisible();

		// From the keyboard: the focus starts on the role that is chosen, and Enter does not change it.
		await expect(modal.getByTestId("approve-role-operator")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(modal.getByTestId("approve-role-operator")).toBeChecked();

		// The operator grant must carry peer_id: operators match exact platform
		// IDs, so approving on the username alone would never take effect.
		await modal.getByRole("button", { name: "Approve as operator", exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => window.__senderApproveRequest))
			.toMatchObject({
				identifier: "fabien",
				peer_id: "400347514466992128",
				role: "operator",
			});

		expect(pageErrors).toEqual([]);
	});

	test("guest is the default once an operator exists", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);

		const modal = await openApprovalDialog(page, { allowlist: [], operators: ["someone-else"] });

		await expect(modal.getByTestId("approve-role-guest")).toBeChecked();
		await expect(modal.getByTestId("approve-role-operator")).not.toBeChecked();
		await expect(modal.getByTestId("approve-first-operator-hint")).toHaveCount(0);

		await modal.getByRole("button", { name: "Approve", exact: true }).click();
		await expect.poll(() => page.evaluate(() => window.__senderApproveRequest)).toMatchObject({ role: "guest" });

		expect(pageErrors).toEqual([]);
	});
});

// The policies decide who may write to the bot: a choice must survive what redraws the dialog after it.
test.describe("Policies in the edit dialog", () => {
	async function openEditDialog(page, channel) {
		await navigateAndWait(page, "/settings/channels");
		await waitForWsConnected(page);
		await installChannelMock(page, { account_id: "test-bot", name: "Test bot", status: "connected", ...channel });
		await page.getByRole("button", { name: "Edit test-bot", exact: true }).click();
		return page.getByRole("dialog");
	}

	async function savedConfig(page, modal) {
		await modal.getByRole("button", { name: "Save changes", exact: true }).click();
		await expect.poll(() => page.evaluate(() => window.__channelUpdateRequest)).not.toBeNull();
		return page.evaluate(() => window.__channelUpdateRequest.config);
	}

	test("the choices for a Signal channel stay while another field is edited", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const modal = await openEditDialog(page, {
			type: "signal",
			config: { account: "+15550100", dm_policy: "allowlist", group_policy: "allowlist", mention_mode: "always" },
		});

		await modal.locator('select[data-field="dmPolicy"]').selectOption("disabled");
		await modal.locator('select[data-field="groupPolicy"]').selectOption("disabled");
		await modal.locator('select[data-field="mentionMode"]').selectOption("none");
		await modal.getByLabel("Signal account", { exact: true }).fill("+15550199");

		await expect(modal.locator('select[data-field="dmPolicy"]')).toHaveValue("disabled");
		await expect(modal.locator('select[data-field="groupPolicy"]')).toHaveValue("disabled");
		await expect(modal.locator('select[data-field="mentionMode"]')).toHaveValue("none");
		expect(await savedConfig(page, modal)).toMatchObject({
			account: "+15550199",
			dm_policy: "disabled",
			group_policy: "disabled",
			mention_mode: "none",
		});
		expect(pageErrors).toEqual([]);
	});

	test("the choices for a Matrix channel stay while another field is edited", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const modal = await openEditDialog(page, {
			type: "matrix",
			config: { homeserver: "https://matrix.example.com", access_token: "t", room_policy: "open", auto_join: "always" },
		});

		await modal.locator('select[data-field="dmPolicy"]').selectOption("open");
		await modal.locator('select[data-field="roomPolicy"]').selectOption("disabled");
		await modal.locator('select[data-field="autoJoin"]').selectOption("off");
		await modal.locator('input[type="number"]').fill("60");

		await expect(modal.locator('select[data-field="roomPolicy"]')).toHaveValue("disabled");
		expect(await savedConfig(page, modal)).toMatchObject({
			dm_policy: "open",
			room_policy: "disabled",
			auto_join: "off",
			otp_cooldown_secs: 60,
		});
		expect(pageErrors).toEqual([]);
	});

	test("the server and the user of a Matrix channel are saved as typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const modal = await openEditDialog(page, {
			type: "matrix",
			config: { homeserver: "https://old.example.com", user_id: "@old:example.com", access_token: "t" },
		});

		await modal.getByLabel("Homeserver URL", { exact: true }).fill("https://new.example.com");
		await modal.getByLabel("Matrix user ID (optional)", { exact: true }).fill("@new:example.com");

		expect(await savedConfig(page, modal)).toMatchObject({
			homeserver: "https://new.example.com",
			user_id: "@new:example.com",
			access_token: "t",
		});
		expect(pageErrors).toEqual([]);
	});

	// The browser holds this sign-in: there is no password and no token that the dialog could send back.
	test("a Matrix channel signed in with OIDC stays so when it is saved", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const modal = await openEditDialog(page, {
			type: "matrix",
			config: { homeserver: "https://matrix.example.com", auth_mode: "oidc", ownership_mode: "antre_owned" },
			extra: { matrix: { user_id: "@bot:example.com", auth_mode: "oidc" } },
		});

		await expect(modal.getByText("Logged in with OIDC", { exact: true })).toBeVisible();
		await expect(modal.getByText("@bot:example.com", { exact: true })).toBeVisible();
		await expect(
			modal.locator('[data-field="authMode"], [data-field="credential"], [data-field="userId"]'),
		).toHaveCount(0);
		await expect(
			modal.getByRole("checkbox", { name: "Let Antre manage this Matrix account", exact: true }),
		).toBeChecked();
		await modal.locator('select[data-field="roomPolicy"]').selectOption("open");

		const config = await savedConfig(page, modal);
		expect(config).toMatchObject({
			homeserver: "https://matrix.example.com",
			ownership_mode: "antre_owned",
			room_policy: "open",
		});
		expect(config).not.toHaveProperty("password");
		expect(config).not.toHaveProperty("access_token");
		expect(pageErrors).toEqual([]);
	});

	test("the mention mode of a Nostr channel is the one of its groups", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const modal = await openEditDialog(page, {
			type: "nostr",
			config: { secret_key: "k", relays: ["wss://one.example.com"], group_mention_mode: "always" },
		});

		const mentions = modal.locator('select[data-field="groupMentionMode"]');
		await expect(mentions).toHaveValue("always");
		await mentions.selectOption("none");

		expect(await savedConfig(page, modal)).toMatchObject({ group_mention_mode: "none" });
		expect(pageErrors).toEqual([]);
	});

	test("a wrong advanced config opens its part and takes the cursor", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const modal = await openEditDialog(page, { type: "discord", config: {} });
		const title = modal.getByText("Advanced configuration (JSON)", { exact: true });
		const patch = modal.locator('textarea[data-field="advancedConfigPatch"]');
		await title.click();
		await patch.fill("[1]");
		await title.click();
		await expect(patch).toBeHidden();

		await modal.getByRole("button", { name: "Save changes", exact: true }).click();
		await expect(patch).toBeFocused();
		await expect(patch).toHaveAttribute("aria-invalid", "true");
		expect(await page.evaluate(() => window.__channelUpdateRequest)).toBeNull();
		await patch.fill('{"reply_to_message":true}');
		await expect(patch).not.toHaveAttribute("aria-invalid", "true");
		expect(await savedConfig(page, modal)).toMatchObject({ reply_to_message: true });
		expect(pageErrors).toEqual([]);
	});

	test("the relays of a Nostr channel are saved as a list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const modal = await openEditDialog(page, {
			type: "nostr",
			config: { secret_key: "k", relays: ["wss://one.example.com", "wss://two.example.com"] },
		});

		const relays = modal.locator('input[data-field="relays"]');
		await expect(relays).toHaveValue("wss://one.example.com, wss://two.example.com");
		await relays.fill("wss://one.example.com, wss://three.example.com,");

		expect(await savedConfig(page, modal)).toMatchObject({
			secret_key: "k",
			relays: ["wss://one.example.com", "wss://three.example.com"],
		});
		expect(pageErrors).toEqual([]);
	});

	test("the untouched policies of a channel are saved as they were", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const modal = await openEditDialog(page, {
			type: "signal",
			config: { account: "+15550100", dm_policy: "open", group_policy: "open", mention_mode: "always" },
		});

		expect(await savedConfig(page, modal)).toMatchObject({
			dm_policy: "open",
			group_policy: "open",
			mention_mode: "always",
		});
		expect(pageErrors).toEqual([]);
	});
});
