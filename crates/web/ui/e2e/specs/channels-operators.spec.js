const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { openChannels } = require("../channel-mocks");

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
	const rpc = await openChannels(page, [channel]);
	await expect(page.getByText("Test Discord", { exact: true })).toBeVisible({ timeout: 10_000 });
	await page.getByRole("button", { name: "Edit test-bot", exact: true }).click();
	const modal = page.getByRole("dialog");
	await expect(modal.getByText("Operators", { exact: true })).toBeVisible();
	return { modal, rpc };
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
		const { modal, rpc } = await openEditModal(
			page,
			discordChannel({ allowlist: ["owner-id"], operators: ["owner-id"] }),
		);

		const operators = operatorsField(modal);
		await expect(operators.getByText("owner-id")).toBeVisible();
		await expect(modal.getByTestId("operators-hint")).toContainText("Only these senders can use privileged commands");

		// Add a second operator via the tag input.
		const operatorsInput = operators.getByRole("textbox");
		await operatorsInput.fill("trusted-admin");
		await operatorsInput.press("Enter");

		await modal.getByRole("button", { name: "Save changes", exact: true }).click();

		await expect
			.poll(() => rpc.params("channels.update").at(-1))
			.toMatchObject({
				config: { operators: ["owner-id", "trusted-admin"] },
			});

		expect(pageErrors).toEqual([]);
	});

	test("what is typed after a list is left goes in the field that was chosen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { modal, rpc } = await openEditModal(page, discordChannel({ allowlist: ["owner"], operators: ["owner"] }));
		const operators = operatorsField(modal).getByRole("textbox");
		const allowlist = modal.getByRole("textbox", { name: "Allowlist for direct messages", exact: true });
		const token = modal.getByLabel("Bot token", { exact: true });

		await operators.click();
		await page.keyboard.type("bob");
		await allowlist.click();
		await page.keyboard.type("carol");
		await token.click();
		await expect(token).toBeFocused();
		await page.keyboard.type("not-a-name");
		await modal.getByRole("button", { name: "Save changes", exact: true }).click();

		await expect
			.poll(() => rpc.params("channels.update").at(-1)?.config)
			.toMatchObject({ operators: ["owner", "bob"], allowlist: ["owner", "carol"], token: "not-a-name" });
		expect(pageErrors).toEqual([]);
	});

	test("hint explains that an empty operator list fails closed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { modal } = await openEditModal(page, discordChannel({ allowlist: ["owner-id"], operators: [] }));

		await expect(modal.getByTestId("operators-hint")).toContainText(
			"no sender of this channel can use privileged commands, or access this machine in private",
		);

		expect(pageErrors).toEqual([]);
	});

	test("hint warns that shell access is off when nothing is configured", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { modal } = await openEditModal(page, discordChannel({ allowlist: [], operators: [] }));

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
		const fabien = { peer_id: "400347514466992128", sender_name: "Fabien", username: "fabien", message_count: 2 };
		const rpc = await openChannels(page, [discordChannel(config)], {
			"channels.senders.list": { senders: [{ ...fabien, allowed: false }] },
			"channels.senders.approve": {},
		});
		// The tab bar renders role="tab", and the badge puts the count in the
		// accessible name, so match on the label rather than the exact string.
		await page.getByRole("tab", { name: /Senders/ }).click();
		await page.getByRole("button", { name: "Approve", exact: true }).click();
		return { modal: page.getByRole("dialog"), rpc };
	}

	test("operator is preselected while the channel has no operators", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { modal, rpc } = await openApprovalDialog(page, { allowlist: [], operators: [] });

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
			.poll(() => rpc.params("channels.senders.approve").at(-1))
			.toMatchObject({
				identifier: "fabien",
				peer_id: "400347514466992128",
				role: "operator",
			});

		expect(pageErrors).toEqual([]);
	});

	test("guest is the default once an operator exists", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { modal, rpc } = await openApprovalDialog(page, { allowlist: [], operators: ["someone-else"] });

		await expect(modal.getByTestId("approve-role-guest")).toBeChecked();
		await expect(modal.getByTestId("approve-role-operator")).not.toBeChecked();
		await expect(modal.getByTestId("approve-first-operator-hint")).toHaveCount(0);

		await modal.getByRole("button", { name: "Approve", exact: true }).click();
		await expect.poll(() => rpc.params("channels.senders.approve").at(-1)).toMatchObject({ role: "guest" });

		expect(pageErrors).toEqual([]);
	});
});

// The policies decide who may write to the bot: a choice must survive what redraws the dialog after it.
test.describe("Policies in the edit dialog", () => {
	async function openEditDialog(page, channel) {
		const bot = { account_id: "test-bot", name: "Test bot", status: "connected", ...channel };
		const rpc = await openChannels(page, [bot]);
		await page.getByRole("button", { name: "Edit test-bot", exact: true }).click();
		return { modal: page.getByRole("dialog"), rpc };
	}

	async function savedConfig({ modal, rpc }) {
		await modal.getByRole("button", { name: "Save changes", exact: true }).click();
		await expect.poll(() => rpc.params("channels.update")).toHaveLength(1);
		return rpc.params("channels.update")[0].config;
	}

	test("the choices for a Signal channel stay while another field is edited", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const dialog = await openEditDialog(page, {
			type: "signal",
			config: { account: "+15550100", dm_policy: "allowlist", group_policy: "allowlist", mention_mode: "always" },
		});
		const { modal } = dialog;

		await modal.locator('select[data-field="dmPolicy"]').selectOption("disabled");
		await modal.locator('select[data-field="groupPolicy"]').selectOption("disabled");
		await modal.locator('select[data-field="mentionMode"]').selectOption("none");
		await modal.getByLabel("Signal account", { exact: true }).fill("+15550199");

		await expect(modal.locator('select[data-field="dmPolicy"]')).toHaveValue("disabled");
		await expect(modal.locator('select[data-field="groupPolicy"]')).toHaveValue("disabled");
		await expect(modal.locator('select[data-field="mentionMode"]')).toHaveValue("none");
		expect(await savedConfig(dialog)).toMatchObject({
			account: "+15550199",
			dm_policy: "disabled",
			group_policy: "disabled",
			mention_mode: "none",
		});
		expect(pageErrors).toEqual([]);
	});

	test("the choices for a Matrix channel stay while another field is edited", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const dialog = await openEditDialog(page, {
			type: "matrix",
			config: { homeserver: "https://matrix.example.com", access_token: "t", room_policy: "open", auto_join: "always" },
		});
		const { modal } = dialog;

		await modal.locator('select[data-field="dmPolicy"]').selectOption("open");
		await modal.locator('select[data-field="roomPolicy"]').selectOption("disabled");
		await modal.locator('select[data-field="autoJoin"]').selectOption("off");
		await modal.locator('input[type="number"]').fill("60");

		await expect(modal.locator('select[data-field="roomPolicy"]')).toHaveValue("disabled");
		expect(await savedConfig(dialog)).toMatchObject({
			dm_policy: "open",
			room_policy: "disabled",
			auto_join: "off",
			otp_cooldown_secs: 60,
		});
		expect(pageErrors).toEqual([]);
	});

	test("the server and the user of a Matrix channel are saved as typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const dialog = await openEditDialog(page, {
			type: "matrix",
			config: { homeserver: "https://old.example.com", user_id: "@old:example.com", access_token: "t" },
		});
		const { modal } = dialog;

		await modal.getByLabel("Homeserver URL", { exact: true }).fill("https://new.example.com");
		await modal.getByLabel("Matrix user ID (optional)", { exact: true }).fill("@new:example.com");

		expect(await savedConfig(dialog)).toMatchObject({
			homeserver: "https://new.example.com",
			user_id: "@new:example.com",
			access_token: "t",
		});
		expect(pageErrors).toEqual([]);
	});

	// The browser holds this sign-in: there is no password and no token that the dialog could send back.
	test("a Matrix channel signed in with OIDC stays so when it is saved", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const dialog = await openEditDialog(page, {
			type: "matrix",
			config: { homeserver: "https://matrix.example.com", auth_mode: "oidc", ownership_mode: "antre_owned" },
			extra: { matrix: { user_id: "@bot:example.com", auth_mode: "oidc" } },
		});
		const { modal } = dialog;

		await expect(modal.getByText("Logged in with OIDC", { exact: true })).toBeVisible();
		await expect(modal.getByText("@bot:example.com", { exact: true })).toBeVisible();
		await expect(
			modal.locator('[data-field="authMode"], [data-field="credential"], [data-field="userId"]'),
		).toHaveCount(0);
		await expect(
			modal.getByRole("checkbox", { name: "Let Antre manage this Matrix account", exact: true }),
		).toBeChecked();
		await modal.locator('select[data-field="roomPolicy"]').selectOption("open");

		const config = await savedConfig(dialog);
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
		const dialog = await openEditDialog(page, {
			type: "nostr",
			config: { secret_key: "k", relays: ["wss://one.example.com"], group_mention_mode: "always" },
		});
		const { modal } = dialog;

		const mentions = modal.locator('select[data-field="groupMentionMode"]');
		await expect(mentions).toHaveValue("always");
		await mentions.selectOption("none");

		expect(await savedConfig(dialog)).toMatchObject({ group_mention_mode: "none" });
		expect(pageErrors).toEqual([]);
	});

	test("a wrong advanced config opens its part and takes the cursor", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const dialog = await openEditDialog(page, { type: "discord", config: {} });
		const { modal } = dialog;
		const title = modal.getByText("Advanced configuration (JSON)", { exact: true });
		const patch = modal.locator('textarea[data-field="advancedConfigPatch"]');
		await title.click();
		await patch.fill("[1]");
		await title.click();
		await expect(patch).toBeHidden();

		await modal.getByRole("button", { name: "Save changes", exact: true }).click();
		await expect(patch).toBeFocused();
		await expect(patch).toHaveAttribute("aria-invalid", "true");
		expect(dialog.rpc.params("channels.update")).toEqual([]);
		await patch.fill('{"reply_to_message":true}');
		await expect(patch).not.toHaveAttribute("aria-invalid", "true");
		expect(await savedConfig(dialog)).toMatchObject({ reply_to_message: true });
		expect(pageErrors).toEqual([]);
	});

	test("the relays of a Nostr channel are saved as a list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const dialog = await openEditDialog(page, {
			type: "nostr",
			config: { secret_key: "k", relays: ["wss://one.example.com", "wss://two.example.com"] },
		});
		const { modal } = dialog;

		const relays = modal.locator('input[data-field="relays"]');
		await expect(relays).toHaveValue("wss://one.example.com, wss://two.example.com");
		await relays.fill("wss://one.example.com, wss://three.example.com,");

		expect(await savedConfig(dialog)).toMatchObject({
			secret_key: "k",
			relays: ["wss://one.example.com", "wss://three.example.com"],
		});
		expect(pageErrors).toEqual([]);
	});

	test("the untouched policies of a channel are saved as they were", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const dialog = await openEditDialog(page, {
			type: "signal",
			config: { account: "+15550100", dm_policy: "open", group_policy: "open", mention_mode: "always" },
		});

		expect(await savedConfig(dialog)).toMatchObject({
			dm_policy: "open",
			group_policy: "open",
			mention_mode: "always",
		});
		expect(pageErrors).toEqual([]);
	});
});
