const { expect, test } = require("../base-test");
const { expectNoPageHorizontalOverflow, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { account, limit, mockRpcs, MODELS } = require("../account-mocks");

const IN_USE = {
	label: "Main",
	origin: "config",
	keyHint: "toml",
	login: null,
	status: "limited",
	protection: null,
};

function startAccounts() {
	return [
		account("main", "Main", {
			origin: "config",
			reference: "providers.kimi-code.api_key",
			keyHint: "toml",
			readOnly: true,
			protection: null,
			status: "limited",
			limits: [
				limit("quota_weekly", 48, { message: "This plan has no request left" }),
				limit("rate_limit", 1, { resetKnown: false }),
			],
		}),
		account("work", "Work", { protection: "plain" }),
		account("home", "Home", { keyHint: "2222", endpoint: "https://alt.example/v1" }),
		account("KIMI_API_KEY", "KIMI_API_KEY", {
			origin: "env",
			reference: "KIMI_API_KEY",
			keyHint: "9999",
			readOnly: true,
			protection: null,
			standby: true,
		}),
	];
}

/** A provider with accounts of every origin, changed by the calls like the server does. */
async function openAccounts(page, options = {}) {
	let accounts = options.accounts ?? startAccounts();
	let automatic = options.automatic ?? "rotate";
	let backups = options.backups ?? [];
	let pendingImport = options.pendingImport ?? null;
	const ok = { ok: true };
	const rpc = await mockRpcs(page, {
		"models.list_all": MODELS.slice(0, 1),
		"providers.available": () => [
			{
				name: "kimi-code",
				displayName: "Kimi Code",
				authType: "api-key",
				configured: true,
				uiOrder: 1,
				account: options.inUse === undefined ? IN_USE : options.inUse,
			},
		],
		"providers.status": [],
		"providers.accounts.list": ({ provider }) =>
			options.listError?.() ?? {
				provider,
				automatic,
				automaticReadOnly: options.automaticReadOnly ?? false,
				apiKeys: true,
				logins: false,
				accounts,
			},
		"providers.accounts.save": ({ id, label, baseUrl, enabled }) => {
			if (options.saveError) return { __error: options.saveError };
			if (!id) {
				accounts = [...accounts, account("team", label, { keyHint: "3333", endpoint: baseUrl || null })];
				return ok;
			}
			accounts = accounts.map((entry) =>
				entry.id === id
					? {
							...entry,
							label: label ?? entry.label,
							enabled: enabled ?? entry.enabled,
							status: enabled === false ? "disabled" : "ready",
						}
					: entry,
			);
			return ok;
		},
		"providers.accounts.reorder": ({ ids }) => {
			const own = ids.map((id) => accounts.find((entry) => entry.id === id));
			accounts = [
				...accounts.filter((entry) => entry.origin === "config"),
				...own,
				...accounts.filter((entry) => entry.origin === "env"),
			];
			return ok;
		},
		"providers.accounts.clear_limits": ({ id }) => {
			if (options.clearError) return { __error: options.clearError };
			accounts = accounts.map((entry) => (entry.id === id ? { ...entry, status: "ready", limits: [] } : entry));
			return { ok: true, account: id };
		},
		"providers.accounts.remove": ({ id }) => {
			accounts = accounts.filter((entry) => entry.id !== id);
			return ok;
		},
		"providers.accounts.automatic": (params) => {
			automatic = params.automatic;
			return ok;
		},
		"providers.accounts.backups": () => ({ paths: backups, pendingImport }),
		"providers.accounts.delete_backups": () => {
			const deleted = backups.length;
			backups = [];
			return { ok: true, deleted };
		},
	});
	await navigateAndWait(page, "/settings/providers");
	await waitForWsConnected(page);
	await expect(page.getByTestId("provider-row")).toHaveCount(1);
	const finishImport = () => {
		pendingImport = null;
		accounts = [...accounts, account("imported", "Imported")];
		rpc.emit("providers.accounts.changed");
	};
	return { ...rpc, finishImport };
}

async function expand(page) {
	await page.getByRole("button", { name: "Kimi Code", exact: true }).click();
	const section = page.getByTestId("provider-accounts");
	await expect(section.getByText("Accounts", { exact: true })).toBeVisible();
	return section;
}

test.describe("Provider accounts", () => {
	test("the collapsed row names the account in use, where it is set and its status", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page);
		await expect(page.getByTestId("provider-account-in-use")).toHaveText("Main · antre.toml · ends in toml · Limited");
		expect(pageErrors).toEqual([]);
	});

	test("the collapsed row says why the account in use cannot answer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const words = "You have reached your weekly usage limit for this plan.";
		const used = { ...IN_USE, reason: words };
		const options = { inUse: used };
		const rpc = await openAccounts(page, options);
		const reason = page.getByTestId("provider-account-reason");
		await expect(reason).toHaveText(words);
		const states = [
			[{ origin: "ui", status: "missing", reason: "log in again" }, "Log in again to use it."],
			[{ origin: "env", status: "missing", reason: "KIMI_API_KEY has no value" }, "This variable is not set."],
			[{ status: "locked", reason: "the vault is locked" }, "Its key is in the locked vault."],
		];
		for (const [change, text] of states) {
			options.inUse = { ...IN_USE, ...change };
			rpc.emit("providers.accounts.changed");
			await expect(reason).toHaveText(text);
		}
		options.inUse = { ...IN_USE, origin: "ui", login: "ada@example.com", status: "missing", reason: "log in again" };
		rpc.emit("providers.accounts.changed");
		await expect(page.getByTestId("provider-account-in-use")).toHaveText(
			"Main · Added here · ada@example.com · Not logged in",
		);
		options.inUse = { ...IN_USE, status: "ready", reason: null };
		rpc.emit("providers.accounts.changed");
		await expect(reason).toHaveCount(0);

		options.inUse = used;
		rpc.emit("providers.accounts.changed");
		await expect(reason).toHaveText(words);
		// The row of the account now says it.
		await expand(page);
		await expect(reason).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("an ignored Claude token is shown on the collapsed row too", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page, { inUse: { ...IN_USE, label: "Claude", origin: "env", status: "ignored" } });
		await expect(page.getByTestId("provider-account-in-use")).toHaveText(
			"Claude · Environment variable · ends in toml · Ignored",
		);
		expect(pageErrors).toEqual([]);
	});

	test("a login named after its account is written once on the collapsed row", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const login = "ada@example.com";
		await openAccounts(page, {
			inUse: { label: login, login, origin: "ui", keyHint: null, status: "ready", protection: null },
		});
		await expect(page.getByTestId("provider-account-in-use")).toHaveText("ada@example.com · Added here · Ready");
		expect(pageErrors).toEqual([]);
	});

	test("every account says where it is set, how its key ends and its limits", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page);
		const rows = (await expand(page)).getByTestId("provider-account");
		await expect(rows).toHaveCount(4);

		const file = rows.nth(0);
		await expect(file.getByTestId("provider-account-detail")).toHaveText(
			"antre.toml: providers.kimi-code.api_key · ends in toml",
		);
		await expect(file.getByTestId("provider-account-limit")).toHaveCount(2);
		await expect(file.getByTestId("provider-account-limit").nth(0)).toContainText("Weekly quota used up until");
		await expect(file.getByTestId("provider-account-limit").nth(1)).toContainText("Too many requests, next try at");
		await expect(file.getByText("This plan has no request left", { exact: true })).toBeVisible();
		// Set in the file, so not editable here; its limit can still be tried again.
		await expect(file.getByRole("button")).toHaveCount(1);
		await expect(file.getByRole("button", { name: "Try Main again now", exact: true })).toBeVisible();

		await expect(rows.nth(1).getByText("Stored without encryption.", { exact: true })).toBeVisible();
		await expect(rows.nth(2).getByTestId("provider-account-detail")).toHaveText(
			"ends in 2222 · https://alt.example/v1",
		);

		const variable = rows.nth(3);
		await expect(variable.getByTestId("provider-account-detail")).toHaveText(
			"Environment variable: KIMI_API_KEY · ends in 9999",
		);
		await expect(variable.getByText("Standby", { exact: true })).toBeVisible();
		await expect(
			variable.getByText("Used automatically only when no other account can be.", { exact: true }),
		).toBeVisible();
		await expect(variable.getByRole("button")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a limited account can be tried again before its reset", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const options = { clearError: { code: "INTERNAL", message: "the database is busy" } };
		const rpc = await openAccounts(page, options);
		const row = (await expand(page)).getByTestId("provider-account").nth(0);
		const retry = row.getByRole("button", { name: "Try Main again now", exact: true });

		await retry.click();
		await expect(row.getByText("the database is busy", { exact: false })).toBeVisible();
		await expect(row.getByTestId("provider-account-limit")).toHaveCount(2);

		options.clearError = undefined;
		await retry.click();
		await expect(row).toHaveAttribute("data-status", "ready");
		await expect(row.getByTestId("provider-account-limit")).toHaveCount(0);
		await expect(row.getByRole("button")).toHaveCount(0);
		const asked = { provider: "kimi-code", id: "acc_main" };
		expect(rpc.params("providers.accounts.clear_limits")).toEqual([asked, asked]);
		expect(pageErrors).toEqual([]);
	});

	test("ignored, locked and missing accounts say why and what to do", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page, {
			accounts: [
				account("claude", "Claude", { credential: "setup_token", status: "ignored" }),
				account("vaulted", "Vaulted", { status: "locked" }),
				account("codex", "Codex", { credential: "oauth", keyHint: null, login: "ada@example.com", status: "missing" }),
			],
		});
		const rows = (await expand(page)).getByTestId("provider-account");
		await expect(rows.nth(0).getByText("Ignored", { exact: true })).toBeVisible();
		await expect(rows.nth(0).getByTestId("provider-account-note")).toContainText("allow_claude_subscription_tokens");
		await expect(rows.nth(2).getByText("Not logged in", { exact: true })).toBeVisible();
		await expect(rows.nth(2).getByRole("button", { name: "Log in to Codex again", exact: true })).toBeVisible();
		await expect(rows.nth(1).getByText("Vault locked", { exact: true })).toBeVisible();
		await rows.nth(1).getByRole("button", { name: "Unlock the vault", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/vault$/);
		expect(pageErrors).toEqual([]);
	});

	test("accounts added here can be added, moved, disabled and deleted", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openAccounts(page);
		const section = await expand(page);
		const rows = section.getByTestId("provider-account");

		await page.getByRole("button", { name: "Try Home earlier", exact: true }).click();
		await expect
			.poll(() => rpc.params("providers.accounts.reorder"))
			.toEqual([{ provider: "kimi-code", ids: ["acc_home", "acc_work"] }]);
		await expect(rows.nth(1)).toHaveAttribute("data-account-id", "acc_home");
		await expect(page.getByRole("button", { name: "Try Home earlier", exact: true })).toBeDisabled();

		await section.getByTestId("provider-account-add").click();
		const form = section.getByTestId("provider-account-form");
		const save = form.getByRole("button", { name: "Save the account", exact: true });
		await save.click();
		const key = form.getByLabel("API key", { exact: true });
		await expect(key).toBeFocused();
		await expect(key).toHaveAccessibleDescription("Enter the API key.");
		expect(rpc.params("providers.accounts.save")).toEqual([]);
		await form.getByRole("textbox", { name: "Account name", exact: true }).fill("Team");
		await key.fill("sk-team-3333");
		await save.click();
		await expect
			.poll(() => rpc.params("providers.accounts.save"))
			.toEqual([{ provider: "kimi-code", label: "Team", standby: false, baseUrl: "", apiKey: "sk-team-3333" }]);
		await expect(rows).toHaveCount(5);
		await expect(form).toHaveCount(0);

		const toggle = page.getByRole("switch", { name: "Disable Work", exact: true });
		await toggle.click();
		await expect(page.getByRole("switch", { name: "Enable Work", exact: true })).not.toBeChecked();
		expect(rpc.params("providers.accounts.save").at(-1)).toEqual({
			provider: "kimi-code",
			id: "acc_work",
			enabled: false,
		});

		await page.getByRole("button", { name: "Delete Work", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Delete the account “Work”?", exact: true });
		await expect(question).toContainText("What used this account goes back to “Automatic”.");
		await question.getByRole("button", { name: "Delete the account", exact: true }).click();
		await expect
			.poll(() => rpc.params("providers.accounts.remove"))
			.toEqual([{ provider: "kimi-code", id: "acc_work" }]);
		await expect(rows).toHaveCount(4);
		expect(pageErrors).toEqual([]);
	});

	test("renaming keeps the stored key unless a new one is typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openAccounts(page);
		await expand(page);
		await page.getByRole("button", { name: "Edit Work", exact: true }).click();
		const form = page.getByTestId("provider-account-form");
		const name = form.getByRole("textbox", { name: "Account name", exact: true });
		await expect(name).toHaveValue("Work");
		await expect(name).toBeFocused();
		await name.fill("Work plan");
		await form.getByRole("button", { name: "Save the account", exact: true }).click();
		await expect
			.poll(() => rpc.params("providers.accounts.save"))
			.toEqual([{ provider: "kimi-code", label: "Work plan", standby: false, baseUrl: "", id: "acc_work" }]);
		await expect(form).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Edit Work plan", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a name that another account has is said, and can be kept", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openAccounts(page);
		await expand(page);
		await page.getByRole("button", { name: "Edit Work", exact: true }).click();
		const form = page.getByTestId("provider-account-form");
		const name = form.getByRole("textbox", { name: "Account name", exact: true });
		const warning = form.getByText(/^Another account of this provider is already called/);
		await expect(warning).toHaveCount(0);
		await name.fill("home");
		await expect(warning).toContainText("“home”");
		await form.getByRole("button", { name: "Save the account", exact: true }).click();
		await expect.poll(() => rpc.params("providers.accounts.save")).toHaveLength(1);
		await expect(form).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the window opened by the pencil is cancelled, with no list to go back to", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page);
		await page.getByTestId("provider-edit").click();
		const dialog = page.getByTestId("provider-setup");
		await expect(dialog.getByLabel("API key", { exact: true })).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a refused change keeps the form open and shows the reason", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page, { saveError: "this name is taken" });
		await expand(page);
		await page.getByRole("button", { name: "Edit Work", exact: true }).click();
		const form = page.getByTestId("provider-account-form");
		await form.getByRole("button", { name: "Save the account", exact: true }).click();
		await expect(page.getByTestId("provider-accounts").getByRole("alert")).toHaveText("this name is taken");
		await expect(form.getByRole("alert")).toBeInViewport();
		await expect(form).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a new account refused after Enter in a field shows the reason, however long the list is", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 1280, height: 560 });
		await openAccounts(page, { saveError: "this name is taken" });
		const section = await expand(page);
		await section.getByTestId("provider-account-add").click();
		const form = section.getByTestId("provider-account-form");
		await form.getByRole("textbox", { name: "Account name", exact: true }).fill("Work");
		const key = form.getByLabel("API key", { exact: true });
		await key.fill("sk-team-3333");
		// Where the person typed it: the button is then under the window.
		await key.evaluate((field) => field.scrollIntoView({ block: "end" }));
		await key.press("Enter");
		await expect(form.getByRole("alert")).toHaveText("this name is taken");
		await expect(form.getByRole("alert")).toBeInViewport({ ratio: 1 });
		await expect(key).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	for (const finger of [true, false]) {
		test.describe(finger ? "on a phone" : "in a narrow window", () => {
			test.use({ viewport: { width: 390, height: 844 }, hasTouch: finger, isMobile: finger });

			test("in French, the form of a new account comes into view and takes the focus", async ({ page }) => {
				const pageErrors = watchPageErrors(page);
				await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
				await openAccounts(page);
				await page.getByRole("button", { name: "Kimi Code", exact: true }).click();
				const section = page.getByTestId("provider-accounts");
				const add = section.getByRole("button", { name: "Ajouter un compte", exact: true });
				await (finger ? add.tap() : add.click());
				const form = section.getByRole("form", { name: "Ajouter un compte", exact: true });
				// A field would raise the keyboard of the phone over the form.
				await expect(finger ? form : form.getByRole("textbox").first()).toBeFocused();
				await expect(form).toBeInViewport({ ratio: 1 });
				await form.getByRole("button", { name: "Annuler", exact: true }).click();
				await expect(form).toHaveCount(0);
				await expect(page.locator("body")).not.toBeFocused();
				expect(pageErrors).toEqual([]);
			});
		});
	}

	test("a change refused in a row is explained in this row", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page, { saveError: "antre.toml cannot be written" });
		const section = await expand(page);
		await page.getByRole("switch", { name: "Disable Home", exact: true }).click();
		const home = section.getByTestId("provider-account").nth(2);
		await expect(home.getByRole("alert")).toHaveText("antre.toml cannot be written");
		await expect(section.getByRole("alert")).toHaveCount(1);
		await expect(page.getByRole("switch", { name: "Disable Home", exact: true })).toBeChecked();
		expect(pageErrors).toEqual([]);
	});

	test("accounts that could not be read are not said to be missing, and can be asked for again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = true;
		await openAccounts(page, { listError: () => (locked ? { __error: "the vault is locked" } : null) });
		const section = await expand(page);
		await expect(section.getByRole("alert")).toContainText("the vault is locked");
		await expect(section.getByText("No account yet.", { exact: true })).toHaveCount(0);
		locked = false;
		await section.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(section.getByTestId("provider-account")).toHaveCount(4);
		await expect(section.getByRole("alert")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("Automatic is rotate or always the first, read-only when set in the file", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openAccounts(page);
		await expand(page);
		const first = page.getByRole("radio", { name: "Always the first", exact: true });
		await expect(page.getByRole("radio", { name: "Rotate", exact: true })).toBeChecked();
		await first.click();
		await expect(first).toBeChecked();
		expect(rpc.params("providers.accounts.automatic")).toEqual([{ provider: "kimi-code", automatic: "first" }]);
		expect(pageErrors).toEqual([]);
	});

	test("a file setting for Automatic cannot be changed here", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page, { automatic: "first", automaticReadOnly: true });
		await expand(page);
		await expect(page.getByRole("radio", { name: "Rotate", exact: true })).toBeDisabled();
		await expect(page.getByTestId("provider-automatic")).toContainText("Set in antre.toml.");
		expect(pageErrors).toEqual([]);
	});

	test("plain-text backups are listed and deleted after a confirmation", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openAccounts(page, { backups: ["/home/ada/.antre/provider_keys.json.pre-accounts.bak"] });
		const row = page.getByTestId("key-backups");
		await expect(row.getByText("/home/ada/.antre/provider_keys.json.pre-accounts.bak", { exact: true })).toBeVisible();
		await row.getByRole("button", { name: "Delete the backup files", exact: true }).click();
		expect(rpc.params("providers.accounts.delete_backups")).toEqual([]);
		await page
			.getByRole("alertdialog", { name: "Delete the backup files?", exact: true })
			.getByRole("button", { name: "Delete the backup files", exact: true })
			.click();
		await expect(row).toHaveCount(0);
		expect(rpc.params("providers.accounts.delete_backups")).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("keys waiting for the vault are announced until it is unlocked", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openAccounts(page, { pendingImport: { reason: "vault_locked" } });
		const section = await expand(page);
		await expect(section.getByTestId("provider-account")).toHaveCount(4);
		const row = page.getByTestId("pending-key-import");
		await expect(row).toContainText(
			"The keys saved by the earlier version will be available once the vault is unlocked.",
		);
		await expect(page.getByTestId("key-backups")).toHaveCount(0);

		rpc.finishImport();
		await expect(row).toHaveCount(0);
		await expect(section.getByTestId("provider-account")).toHaveCount(5);
		expect(pageErrors).toEqual([]);
	});

	test("the row of keys waiting for the vault leads to it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openAccounts(page, { pendingImport: { reason: "vault_locked" } });
		const row = page.getByTestId("pending-key-import");
		await row.getByRole("button", { name: "Unlock the vault", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/vault$/);
		expect(pageErrors).toEqual([]);
	});

	test("a failed import says why, and that the files are kept", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const detail = "a credential file is not readable (line 3, column 7)";
		await page.setViewportSize({ width: 375, height: 812 });
		await openAccounts(page, { pendingImport: { reason: "failed", detail } });
		const row = page.getByTestId("pending-key-import");
		await expect(row.getByText(detail, { exact: true })).toBeVisible();
		await expect(row).toContainText("The files are kept, and Antre tries again at the next start.");
		await expect(row.getByRole("button")).toHaveCount(0);
		await expectNoPageHorizontalOverflow(page, "failed key import");
		expect(pageErrors).toEqual([]);
	});

	test("the list fits a phone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 375, height: 812 });
		await openAccounts(page, { backups: ["/home/ada/.antre/provider_keys.json.pre-accounts.bak"] });
		await expand(page);
		await expect(page.getByTestId("provider-account")).toHaveCount(4);
		await expectNoPageHorizontalOverflow(page, "provider accounts");
		expect(pageErrors).toEqual([]);
	});
});
