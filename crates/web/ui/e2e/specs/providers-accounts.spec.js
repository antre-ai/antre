const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

async function mockAccountsBackend(page) {
	await page.evaluate(async () => {
		const state = await import("/assets/js/state.js");
		window.__accountCalls = [];
		let accounts = [
			{
				id: "primary",
				label: "primary",
				keyHint: "…toml",
				baseUrl: null,
				source: "config",
				limit: { reason: "quota", until: Date.now() + 900_000, resetKnown: false, message: "5-hour quota used" },
			},
			{ id: "work", label: "Work", keyHint: "…1111", baseUrl: null, source: "store", limit: null },
			{
				id: "perso",
				label: "Perso",
				keyHint: "…2222",
				baseUrl: "https://alt.example/v1",
				source: "store",
				limit: { reason: "quota", until: Date.now() + 3_600_000, message: "5-hour quota used" },
			},
		];
		state.setWs({
			readyState: WebSocket.OPEN,
			send(raw) {
				const frame = JSON.parse(raw);
				const respond = (payload) => {
					queueMicrotask(() => {
						const pending = state.pending[frame.id];
						if (!pending) return;
						pending({ ok: true, payload });
						delete state.pending[frame.id];
					});
				};
				const params = frame.params || {};
				if (frame.method.startsWith("providers.accounts.")) {
					window.__accountCalls.push({ method: frame.method, params });
				}
				switch (frame.method) {
					case "models.list_all":
					case "models.list":
						respond([{ id: "kimi-code::kimi-k3", provider: "kimi-code", displayName: "Kimi K3", supportsTools: true }]);
						return;
					case "providers.available":
						respond([
							{ name: "kimi-code", displayName: "Kimi Code", authType: "api-key", configured: true, uiOrder: 1 },
						]);
						return;
					case "providers.status":
						respond([]);
						return;
					case "providers.accounts.list":
						respond({ provider: params.provider, accounts });
						return;
					case "providers.accounts.save": {
						const account = {
							id: "team",
							label: params.label,
							keyHint: "…3333",
							baseUrl: params.baseUrl || null,
							source: "store",
							limit: null,
						};
						accounts = [...accounts, account];
						respond({ ok: true, account });
						return;
					}
					case "providers.accounts.reorder": {
						const stored = params.ids.map((id) => accounts.find((a) => a.id === id));
						accounts = [...accounts.filter((a) => a.source === "config"), ...stored];
						respond({ ok: true });
						return;
					}
					case "providers.accounts.remove":
						accounts = accounts.filter((a) => a.id !== params.id);
						respond({ ok: true });
						return;
					default:
						respond({});
				}
			},
		});
		state.default.refreshProvidersPage();
	});
}

function accountCalls(page, method) {
	return page.evaluate(
		(name) => window.__accountCalls.filter((call) => call.method === name).map((call) => call.params),
		method,
	);
}

test.describe("Provider accounts", () => {
	test("lists, adds, reorders and removes the accounts of a provider", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/providers");
		await waitForWsConnected(page);
		await mockAccountsBackend(page);

		await page.getByRole("button", { name: "Show Kimi Code models", exact: true }).click();
		const section = page.getByTestId("provider-accounts");
		await expect(section.getByText("Accounts", { exact: true })).toBeVisible();
		const rows = section.getByTestId("provider-account");
		await expect(rows).toHaveCount(3);
		await expect(rows.nth(0)).toHaveAttribute("data-account-id", "primary");
		await expect(rows.nth(0).getByText("antre.toml", { exact: true })).toBeVisible();
		await expect(rows.nth(0).getByRole("button")).toHaveCount(0);

		await expect(rows.nth(0).getByTestId("provider-account-limit")).toContainText(
			"Out of quota, reset time unknown, retried at",
		);

		const limited = rows.nth(2);
		await expect(limited).toHaveAttribute("data-limited", "true");
		await expect(limited.getByTestId("provider-account-limit")).toContainText("Out of quota until");
		await expect(page.getByRole("combobox")).toHaveCount(0);

		await page.getByRole("button", { name: "Try Perso earlier", exact: true }).click();
		await expect
			.poll(() => accountCalls(page, "providers.accounts.reorder"))
			.toEqual([{ provider: "kimi-code", ids: ["perso", "work"] }]);
		await expect(rows.nth(1)).toHaveAttribute("data-account-id", "perso");
		await expect(page.getByRole("button", { name: "Try Perso earlier", exact: true })).toBeDisabled();

		await section.getByTestId("provider-account-add").click();
		const form = section.getByTestId("provider-account-form");
		const save = form.getByRole("button", { name: "Save account", exact: true });
		await expect(save).toBeDisabled();
		await form.getByRole("textbox", { name: "Account name", exact: true }).fill("Team");
		await form.getByLabel("API key", { exact: true }).fill("sk-team-3333");
		await save.click();
		await expect
			.poll(() => accountCalls(page, "providers.accounts.save"))
			.toEqual([{ provider: "kimi-code", label: "Team", baseUrl: "", apiKey: "sk-team-3333" }]);
		await expect(rows).toHaveCount(4);
		await expect(form).toHaveCount(0);

		await page.getByRole("button", { name: "Remove Work", exact: true }).click();
		await page.getByRole("button", { name: "Confirm", exact: true }).click();
		await expect
			.poll(() => accountCalls(page, "providers.accounts.remove"))
			.toEqual([{ provider: "kimi-code", id: "work" }]);
		await expect(rows).toHaveCount(3);

		expect(pageErrors).toEqual([]);
	});

	test("renaming keeps the stored key unless a new one is typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/providers");
		await waitForWsConnected(page);
		await mockAccountsBackend(page);

		await page.getByRole("button", { name: "Show Kimi Code models", exact: true }).click();
		await page.getByRole("button", { name: "Change Work", exact: true }).click();
		const form = page.getByTestId("provider-account-form");
		const name = form.getByRole("textbox", { name: "Account name", exact: true });
		await expect(name).toHaveValue("Work");
		await name.fill("Work plan");
		await form.getByRole("button", { name: "Save account", exact: true }).click();
		await expect
			.poll(() => accountCalls(page, "providers.accounts.save"))
			.toEqual([{ provider: "kimi-code", label: "Work plan", baseUrl: "", id: "work" }]);
		expect(pageErrors).toEqual([]);
	});
});
