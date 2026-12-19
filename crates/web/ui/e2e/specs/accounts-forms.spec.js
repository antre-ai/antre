const { expect, test } = require("../base-test");
const { expectNoPageHorizontalOverflow, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs, MODELS } = require("../account-mocks");
const { chooseRowAction } = require("../row-menu");

const KIMI = "kimi-code::kimi-k3";
const OK = { ok: true };

async function open(page, path, handlers) {
	const rpc = await mockRpcs(page, handlers);
	await navigateAndWait(page, path);
	await waitForWsConnected(page);
	return rpc;
}

/** Forms read the shared model list, filled from the bootstrap request. */
async function offerModels(page) {
	await page.evaluate((models) => window.__antre_stores.modelStore.setAll(models), MODELS);
}

async function pickModel(scope, name) {
	await scope.getByRole("combobox", { name: /model/i }).click();
	await scope
		.page()
		.getByRole("option", { name: new RegExp(`^${name}`) })
		.click();
}

function accountField(scope) {
	return scope.getByLabel("Account", { exact: true });
}

test.describe("the account next to a model in forms", () => {
	test("a scheduled job saves the account id, and another provider resets it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await open(page, "/settings/crons", { "cron.add": OK });
		await offerModels(page);
		await page.getByRole("button", { name: "Add a job", exact: true }).click();
		const modal = page.getByRole("dialog");
		await modal.locator('[data-field="name"]').fill("Digest");
		await modal.locator('[data-field="payloadKind"]').selectOption("agentTurn");
		await modal.locator('[data-field="message"]').fill("Summarize");
		await modal.locator('[data-field="cron"]').fill("0 9 * * *");
		await expect(accountField(modal)).toHaveCount(0);

		await pickModel(modal, "Kimi K3");
		await expect(accountField(modal)).toHaveValue("");
		await expect(accountField(modal).locator("option")).toHaveCount(3);
		await expect(accountField(modal).locator("option").nth(2)).toContainText("Home — Weekly quota used up until");
		await accountField(modal).selectOption({ label: "Work" });
		await pickModel(modal, "GLM 5.3");
		await expect(accountField(modal)).toHaveCount(0);
		await pickModel(modal, "Kimi K3");
		await expect(accountField(modal)).toHaveValue("");
		await accountField(modal).selectOption({ label: "Work" });
		await modal.getByRole("button", { name: "Add the job", exact: true }).click();
		await expect.poll(() => rpc.params("cron.add").length).toBe(1);
		expect(rpc.params("cron.add")[0].payload).toMatchObject({ model: KIMI, accountId: "acc_work" });
		expect(pageErrors).toEqual([]);
	});

	test("the heartbeat saves the account's name, not its id", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await open(page, "/settings/heartbeat", { "heartbeat.update": OK });
		await offerModels(page);
		const form = page.locator("form");
		await pickModel(form, "Kimi K3");
		await accountField(form).selectOption({ label: "Work" });
		await form.getByRole("button", { name: "Save the settings", exact: true }).click();
		await expect.poll(() => rpc.params("heartbeat.update").length).toBe(1);
		expect(rpc.params("heartbeat.update")[0]).toMatchObject({ model: KIMI, account: "work" });
		expect(pageErrors).toEqual([]);
	});

	test("a webhook saves the account and shows a deleted one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const webhook = {
			id: 7,
			name: "Deploys",
			publicId: "wh_7",
			enabled: true,
			model: KIMI,
			accountId: "acc_gone",
			authMode: "none",
			sessionMode: "per_delivery",
			sourceProfile: "generic",
			deliveryCount: 0,
		};
		const rpc = await open(page, "/settings/webhooks", {
			"webhooks.list": [webhook],
			"webhooks.create": OK,
			"webhooks.update": OK,
		});
		await offerModels(page);
		await page.getByRole("button", { name: "Create a webhook", exact: true }).click();
		const modal = page.getByRole("dialog");
		await pickModel(modal, "Kimi K3");
		await accountField(modal).selectOption({ label: "Work" });
		await modal.getByRole("textbox").first().fill("Deploys");
		await modal.getByLabel("Secret or token", { exact: true }).fill("e2e-secret");
		await modal.getByRole("button", { name: "Create the webhook", exact: true }).click();
		await expect.poll(() => rpc.params("webhooks.create").length).toBe(1);
		expect(rpc.params("webhooks.create")[0]).toMatchObject({ model: KIMI, accountId: "acc_work" });

		await chooseRowAction(page, "Deploys", "Edit");
		await expect(accountField(modal).locator("option:checked")).toHaveText("Deleted account");
		await expect(
			modal.getByText("This account no longer exists. Antre chooses one automatically.", { exact: true }),
		).toBeVisible();
		await accountField(modal).selectOption("");
		await modal.getByRole("button", { name: "Save the webhook", exact: true }).click();
		await expect.poll(() => rpc.params("webhooks.update").length).toBe(1);
		expect(rpc.params("webhooks.update")[0].patch).toMatchObject({ model: KIMI, accountId: null });
		expect(pageErrors).toEqual([]);
	});

	test("a channel saves the account of its model", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await open(page, "/settings/channels", { "channels.add": OK });
		await offerModels(page);
		await page.getByRole("button", { name: "Connect Telegram", exact: true }).click();
		const modal = page.getByRole("dialog");
		await modal.locator('[data-field="accountId"]').fill("my_bot");
		await modal.locator('[data-field="credential"]').fill("123:test");
		await pickModel(modal, "Kimi K3");
		await accountField(modal).selectOption({ label: "Work" });
		await modal.getByRole("button", { name: "Connect Telegram", exact: true }).click();
		await expect.poll(() => rpc.params("channels.add").length).toBe(1);
		expect(rpc.params("channels.add")[0].config).toMatchObject({
			model: KIMI,
			model_provider: "kimi-code",
			account_id: "acc_work",
		});
		expect(pageErrors).toEqual([]);
	});

	test("the compaction settings save the account's name", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await open(page, "/settings/memory", {
			"memory.compaction.get": { model: KIMI, account: "work", instructions: null, maxContextTokens: 0 },
			"memory.compaction.update": OK,
		});
		await offerModels(page);
		const form = page.getByTestId("compaction-settings");
		await expect(accountField(form)).toHaveValue("work");
		await accountField(form).selectOption("home");
		await form.getByRole("button", { name: "Save the compaction settings", exact: true }).click();
		await expect.poll(() => rpc.params("memory.compaction.update").length).toBe(1);
		expect(rpc.params("memory.compaction.update")[0]).toMatchObject({ model: KIMI, account: "home" });
		expect(pageErrors).toEqual([]);
	});

	test("a sub-agent names an account for its model and for its compaction", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await open(page, "/settings/agents", { "agents.preset.create": OK });
		await page.getByRole("tab", { name: /Sub-agents/ }).click();
		await page.getByRole("button", { name: "New sub-agent", exact: true }).click();
		await offerModels(page);
		await page.getByPlaceholder("e.g. researcher, reviewer, qa-helper").fill("reader");
		await page.getByPlaceholder("Research specialist").fill("Reader");
		await page.getByRole("textbox", { name: "Model (optional)", exact: true }).fill(KIMI);
		await page.getByLabel("Account for this model", { exact: true }).selectOption("work");
		await page.getByLabel("Compaction model", { exact: true }).selectOption(KIMI);
		await page.getByLabel("Account for compaction", { exact: true }).selectOption("home");
		await page.getByRole("button", { name: "Create the sub-agent", exact: true }).click();
		await expect.poll(() => rpc.params("agents.preset.create").length).toBe(1);
		expect(rpc.params("agents.preset.create")[0]).toMatchObject({
			model: KIMI,
			account: "work",
			compaction_model: KIMI,
			compaction_account: "home",
		});
		expect(pageErrors).toEqual([]);
	});

	test("an agent whose file names a model can name its account", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await open(page, "/settings/agents", {
			"agents.list": {
				default_id: "main",
				agents: [
					{ id: "main", name: "Main", is_default: true },
					{ id: "writer", name: "Writer" },
				],
			},
			"agents.preset.get": { toml: `model = "${KIMI}"\n`, fields: { model: KIMI, account: null } },
			"agents.preset.save": OK,
			"agents.update": OK,
		});
		await page.locator('[data-agent-id="writer"]').getByRole("button", { name: "Edit", exact: true }).click();
		const field = page.getByLabel("Account for this model", { exact: true });
		await field.selectOption("work");
		await page.getByRole("button", { name: "Save the agent", exact: true }).click();
		await expect.poll(() => rpc.params("agents.preset.save").length).toBe(1);
		expect(rpc.params("agents.preset.save")[0]).toMatchObject({ id: "writer", account: "work" });
		expect(pageErrors).toEqual([]);
	});

	// One account left: the provider is not in the choices, so no account field.
	const ONE_LEFT = { "providers.accounts.choices": { providers: {} } };
	const DELETED = "The account “Old” was deleted. Antre chooses one automatically.";

	function deletedNotice(scope) {
		return scope.getByTestId("deleted-account");
	}

	test("a job whose account was deleted says so until it is saved", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 375, height: 812 });
		let job = {
			id: "job-1",
			name: "Digest",
			enabled: true,
			schedule: { kind: "every", every_ms: 3_600_000 },
			payload: { kind: "agentTurn", message: "Summarize", model: KIMI, accountId: "acc_old" },
			accountRemovedLabel: "Old",
			sessionTarget: "isolated",
			sandbox: { enabled: true },
		};
		const rpc = await open(page, "/settings/crons", {
			...ONE_LEFT,
			"cron.list": () => [job],
			"cron.update": ({ patch }) => {
				job = { ...job, ...patch, accountRemovedLabel: undefined };
				return job;
			},
		});
		await offerModels(page);
		await expect(deletedNotice(page)).toHaveText(DELETED);
		await expect(deletedNotice(page)).toBeInViewport({ ratio: 1 });
		await expectNoPageHorizontalOverflow(page, "deleted account of a job");

		await chooseRowAction(page, "Digest", "Edit");
		const modal = page.getByRole("dialog");
		await expect(accountField(modal)).toHaveCount(0);
		await expect(deletedNotice(modal)).toHaveText(DELETED);
		await modal.getByRole("button", { name: "Save the job", exact: true }).click();
		await expect.poll(() => rpc.params("cron.update").length).toBe(1);
		expect(rpc.params("cron.update")[0].patch.payload).toMatchObject({ model: KIMI, accountId: null });
		await expect(deletedNotice(page)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a webhook whose account was deleted says so until it is saved", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 375, height: 812 });
		let webhook = {
			id: 7,
			name: "Deploys",
			publicId: "wh_7",
			enabled: true,
			model: KIMI,
			accountId: "acc_old",
			authMode: "none",
			sessionMode: "per_delivery",
			sourceProfile: "generic",
			deliveryCount: 0,
		};
		const rpc = await open(page, "/settings/webhooks", {
			...ONE_LEFT,
			"webhooks.list": () => [webhook],
			"webhooks.update": ({ patch }) => {
				webhook = { ...webhook, ...patch, accountRemovedLabel: undefined };
				return webhook;
			},
		});
		await offerModels(page);
		await expect(page.getByRole("listitem").filter({ hasText: "Deploys" })).toBeVisible();
		await expect(deletedNotice(page)).toHaveCount(0);
		webhook = { ...webhook, accountRemovedLabel: "Old" };
		rpc.emit("providers.accounts.changed");
		await expect(deletedNotice(page)).toHaveText(DELETED);
		await expect(deletedNotice(page)).toBeInViewport({ ratio: 1 });

		await chooseRowAction(page, "Deploys", "Edit");
		const modal = page.getByRole("dialog");
		await expect(accountField(modal)).toHaveCount(0);
		await expect(deletedNotice(modal)).toHaveText(DELETED);
		await modal.getByRole("button", { name: "Save the webhook", exact: true }).click();
		await expect.poll(() => rpc.params("webhooks.update").length).toBe(1);
		expect(rpc.params("webhooks.update")[0].patch).toMatchObject({ model: KIMI, accountId: null });
		await expect(deletedNotice(page)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the heartbeat says its account was deleted until it is saved", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let removed = "Old";
		const rpc = await open(page, "/settings/heartbeat", {
			...ONE_LEFT,
			"cron.list": () => [
				{
					id: "__heartbeat__",
					name: "__heartbeat__",
					system: true,
					enabled: true,
					schedule: { kind: "every", every_ms: 1_800_000 },
					payload: { kind: "agentTurn", message: "Check", model: KIMI },
					accountRemovedLabel: removed,
				},
			],
			"heartbeat.update": () => {
				removed = undefined;
				return OK;
			},
		});
		const form = page.locator("form");
		await expect(deletedNotice(form)).toHaveText(DELETED);
		await form.getByRole("button", { name: "Save the settings", exact: true }).click();
		await expect.poll(() => rpc.params("heartbeat.update").length).toBe(1);
		expect(rpc.params("heartbeat.update")[0].account).toBeNull();
		await expect(deletedNotice(form)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
