const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

// Several OAuth logins of one provider, with the gateway RPCs answered in the
// page: the full login against a mock OAuth server is in oauth.spec.js.
async function mockLoginsBackend(page) {
	await page.evaluate(async () => {
		const state = await import("/assets/js/state.js");
		window.__calls = [];
		window.__opened = [];
		window.open = (url) => {
			window.__opened.push(url);
			return null;
		};
		const login = {
			credential: "oauth",
			origin: "ui",
			reference: null,
			keyHint: null,
			endpoint: null,
			standby: false,
			enabled: true,
			readOnly: false,
			protection: "vault",
			status: "ready",
			limits: [],
		};
		let accounts = [
			{
				...login,
				id: "default",
				slug: "default",
				label: "default",
				login: "ada@example.com",
			},
		];
		const outcomes = { "state-work": [{ done: false }, { done: true, authenticated: true, account: "work" }] };
		const startLogin = (params) =>
			params.newAccount
				? { authUrl: "https://auth.example.test/authorize?state=state-work", account: null, flow: "state-work" }
				: {
						deviceFlow: true,
						userCode: "ABCD-1234",
						verificationUri: "https://auth.example.test/device",
						account: params.account,
						flow: "device:ABCD-1234",
					};
		const loginStatus = (params) => {
			if (params.flow === "device:ABCD-1234") {
				return { done: true, authenticated: false, error: "access_denied" };
			}
			const next = outcomes[params.flow]?.shift() || { done: false };
			if (next.authenticated) {
				accounts = [
					...accounts,
					{
						...login,
						id: "work",
						slug: "work",
						label: "Work",
						login: "bob@example.com",
						status: "limited",
						limits: [{ kind: "rate_limit", until: Date.now() + 60_000, resetKnown: true, message: "429" }],
					},
				];
			}
			return next;
		};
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
				if (frame.method.startsWith("providers.accounts.") || frame.method.startsWith("providers.oauth.")) {
					window.__calls.push({ method: frame.method, params });
				}
				switch (frame.method) {
					case "models.list_all":
					case "models.list":
						respond([{ id: "openai-codex::gpt-5.5", provider: "openai-codex", displayName: "GPT-5.5" }]);
						return;
					case "providers.available":
						respond([
							{ name: "openai-codex", displayName: "OpenAI Codex", authType: "oauth", configured: true, uiOrder: 1 },
						]);
						return;
					case "providers.status":
						respond([]);
						return;
					case "providers.accounts.list":
						respond({
							provider: params.provider,
							automatic: "rotate",
							automaticReadOnly: false,
							accounts,
							apiKeys: false,
							logins: true,
						});
						return;
					case "providers.oauth.start":
						respond(startLogin(params));
						return;
					case "providers.oauth.status":
						respond(loginStatus(params));
						return;
					case "providers.oauth.complete":
						loginStatus({ flow: "state-work" });
						respond({ ok: true, account: loginStatus({ flow: "state-work" }).account });
						return;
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

function calls(page, method) {
	return page.evaluate(
		(name) => window.__calls.filter((call) => call.method === name).map((call) => call.params),
		method,
	);
}

test.describe("Provider OAuth accounts", () => {
	test("logs in a second account, shows who it is, and removes it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/providers");
		await waitForWsConnected(page);
		await mockLoginsBackend(page);

		await page.getByRole("button", { name: "OpenAI Codex", exact: true }).click();
		const section = page.getByTestId("provider-accounts");
		const rows = section.getByTestId("provider-account");
		await expect(rows).toHaveCount(1);
		await expect(rows.nth(0).getByTestId("provider-account-detail")).toHaveText("ada@example.com");
		await expect(section.getByTestId("provider-account-add")).toHaveCount(0);

		await section.getByRole("button", { name: "Log in to another account", exact: true }).click();
		const form = section.getByTestId("provider-login-form");
		await form.getByRole("textbox", { name: "Account name", exact: true }).fill("Work");
		await form.getByRole("button", { name: "Log in", exact: true }).click();

		await expect
			.poll(() => calls(page, "providers.oauth.start"))
			.toEqual([
				{
					provider: "openai-codex",
					redirectUri: `${new URL(page.url()).origin}/auth/callback`,
					newAccount: true,
					label: "Work",
				},
			]);
		await expect
			.poll(() => page.evaluate(() => window.__opened))
			.toEqual(["https://auth.example.test/authorize?state=state-work"]);
		const progress = section.getByTestId("provider-login-progress");
		await expect(progress.getByText("Waiting for the end of the login…", { exact: true })).toBeVisible();
		await expect(progress.getByRole("textbox", { name: "URL to paste", exact: true })).toBeVisible();

		await expect(rows).toHaveCount(2, { timeout: 10_000 });
		await expect(progress).toHaveCount(0);
		const work = rows.nth(1);
		await expect(work).toHaveAttribute("data-account-id", "work");
		await expect(work.getByTestId("provider-account-detail")).toHaveText("bob@example.com");
		await expect(work.getByTestId("provider-account-limit")).toContainText("Too many requests until");
		const flows = await calls(page, "providers.oauth.status");
		expect(flows).toEqual(flows.map(() => ({ provider: "openai-codex", flow: "state-work" })));

		await page.getByRole("button", { name: "Log in to Work again", exact: true }).click();
		await expect
			.poll(() => calls(page, "providers.oauth.start"))
			.toContainEqual(expect.objectContaining({ provider: "openai-codex", account: "work" }));
		await expect(section.getByTestId("provider-login-code")).toHaveText("ABCD-1234");
		await expect(section.getByText("Could not log in: access_denied", { exact: true })).toBeVisible({
			timeout: 10_000,
		});
		await section.getByRole("button", { name: "Close", exact: true }).click();
		await expect(section.getByTestId("provider-login-progress")).toHaveCount(0);

		await page.getByRole("button", { name: "Delete Work", exact: true }).click();
		await page
			.getByRole("alertdialog", { name: "Delete the account “Work”?", exact: true })
			.getByRole("button", { name: "Delete the account", exact: true })
			.click();
		await expect
			.poll(() => calls(page, "providers.accounts.remove"))
			.toEqual([{ provider: "openai-codex", id: "work" }]);
		await expect(rows).toHaveCount(1);

		expect(pageErrors).toEqual([]);
	});

	test("a pasted callback finishes a new login the server had not named", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/providers");
		await waitForWsConnected(page);
		await mockLoginsBackend(page);
		await page.getByRole("button", { name: "OpenAI Codex", exact: true }).click();
		const section = page.getByTestId("provider-accounts");
		await section.getByRole("button", { name: "Log in to another account", exact: true }).click();
		await section.getByTestId("provider-login-form").getByRole("button", { name: "Log in", exact: true }).click();

		const callback = "http://localhost:1455/auth/callback?code=test&state=state-work";
		const progress = section.getByTestId("provider-login-progress");
		await progress.getByRole("textbox", { name: "URL to paste", exact: true }).fill(callback);
		await progress.getByRole("button", { name: "Send the URL", exact: true }).click();
		await expect.poll(() => calls(page, "providers.oauth.complete")).toEqual([{ provider: "openai-codex", callback }]);
		await expect(progress).toHaveCount(0);
		await expect(section.locator('[data-account-id="work"]')).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("in French, a refused callback is explained in its field while the login is still awaited", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => {
			localStorage.setItem("antre-locale", "fr");
			window.open = () => null;
		});
		await mockRpcs(page, {
			"models.list_all": [],
			"providers.status": [],
			"providers.available": [
				{ name: "openai-codex", displayName: "OpenAI Codex", authType: "oauth", configured: true, uiOrder: 1 },
			],
			"providers.accounts.list": ({ provider }) => ({
				provider,
				automatic: "rotate",
				automaticReadOnly: false,
				accounts: [],
				apiKeys: false,
				logins: true,
			}),
			"providers.oauth.start": { authUrl: "https://auth.example.test/authorize?state=new", account: null, flow: "new" },
			"providers.oauth.status": { done: false },
			"providers.oauth.complete": { __error: "unknown or expired OAuth state" },
		});
		await navigateAndWait(page, "/settings/providers");
		await page.getByRole("button", { name: "OpenAI Codex", exact: true }).click();
		const section = page.getByTestId("provider-accounts");
		await section.getByTestId("provider-account-login").click();
		await section.getByTestId("provider-login-form").getByRole("button", { name: "Se connecter", exact: true }).click();

		const progress = section.getByTestId("provider-login-progress");
		const callback = progress.getByRole("textbox", { name: "URL à coller", exact: true });
		await expect(callback).toHaveAccessibleDescription(/Si la page de connexion se termine par une erreur/);
		await callback.fill("code#state");
		await progress.getByRole("button", { name: "Envoyer l’URL", exact: true }).click();
		await expect(callback).toHaveAccessibleDescription(/unknown or expired OAuth state/);
		await expect(callback).toHaveValue("code#state");
		await expect(progress.getByText("En attente de la fin de la connexion…", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
