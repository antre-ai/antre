const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

async function openProvidersPage(page) {
	await navigateAndWait(page, "/settings/providers");
	await expect.poll(() => new URL(page.url()).pathname).toBe("/settings/providers");
	await expect(page.locator("#providersTitle")).toBeVisible();
}

/** The page with OpenAI and one model of it, unless `answers` says otherwise. */
async function openWithOpenAi(page, answers) {
	const rpc = await mockRpcs(page, {
		"models.list_all": [{ id: "openai::gpt-a", provider: "openai", displayName: "GPT A", supportsTools: true }],
		"providers.status": [],
		"providers.available": [
			{ name: "openai", displayName: "OpenAI", authType: "api-key", configured: true, uiOrder: 1 },
		],
		...answers,
	});
	await openProvidersPage(page);
	await waitForWsConnected(page);
	await expect(page.getByTestId("provider-row")).toHaveCount(1);
	return rpc;
}

function setupDialog(page) {
	return page.getByRole("dialog", { name: "Add a provider", exact: true });
}

async function openProviderPicker(page) {
	await waitForWsConnected(page);
	await page.getByTestId("providers-add").click();
	const providers = setupDialog(page).getByTestId("provider-choice");
	await expect(providers.first()).toBeVisible();
	return providers;
}

/** The form of a provider that takes an API key. */
async function openApiKeyForm(page, name) {
	const providers = await openProviderPicker(page);
	const choice = providers.and(page.locator(`[data-value="${name}"]`));
	await expect(choice.getByText("API key", { exact: true })).toBeVisible();
	await choice.click();
	const form = page.getByTestId("provider-setup");
	await expect(form.getByRole("button", { name: "Save", exact: true })).toBeVisible();
	return form;
}

test.describe("Provider setup page", () => {
	test("provider page loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		expect(pageErrors).toEqual([]);
	});

	test("add provider button exists", async ({ page }) => {
		await openProvidersPage(page);
		await expect(page.getByTestId("providers-add")).toBeVisible();
	});

	test("refresh all models button exists", async ({ page }) => {
		await openProvidersPage(page);
		await expect(page.getByRole("button", { name: "Refresh all models", exact: true })).toBeVisible();
	});

	test("no providers shows guidance", async ({ page }) => {
		await openProvidersPage(page);

		// On a fresh server with no API keys, should show guidance or empty state
		const content = page.locator("#pageContent");
		await expect(content).not.toBeEmpty();
	});

	test("page has no JS errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		expect(pageErrors).toEqual([]);
	});

	test("provider modal honors configured provider order", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		const providers = await openProviderPicker(page);

		const names = await providers.evaluateAll((cards) => cards.map((card) => card.dataset.value));
		const preferredOrder = ["github-copilot", "anthropic", "openai", "ollama", "local-llm"];
		const expectedVisible = preferredOrder.filter((name) => names.includes(name));
		expect(expectedVisible.length).toBeGreaterThan(1);
		const actualVisible = names.filter((name) => expectedVisible.includes(name));
		expect(actualVisible).toEqual(expectedVisible);
		expect(pageErrors).toEqual([]);
	});

	test("api key forms include provider key source hints", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		const form = await openApiKeyForm(page, "openai");
		await expect(form.getByText(/Get your API key at/)).toBeVisible();
		await expect(form.getByRole("link", { name: /OpenAI Platform/ })).toHaveAttribute(
			"href",
			"https://platform.openai.com/api-keys",
		);

		await form.getByRole("button", { name: "Back", exact: true }).click();
		await setupDialog(page).getByTestId("provider-choice").and(page.locator('[data-value="ollama"]')).click();
		await expect(form.getByText(/works without an API key/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a missing key is said in its field, and nothing is sent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		const form = await openApiKeyForm(page, "openai");
		await form.getByRole("button", { name: "Save", exact: true }).click();

		const key = form.getByLabel("API key", { exact: true });
		await expect(key).toHaveAttribute("aria-invalid", "true");
		await expect(key).toHaveAccessibleDescription(/Enter an API key\./);
		await expect(key).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("custom local model download progress modal renders without JS errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		// The first requests of the page go to the real server: the socket below answers them with nothing.
		await waitForWsConnected(page);

		await page.evaluate(async () => {
			const [providers, events, state] = await Promise.all([
				import("/assets/js/providers.js"),
				import("/assets/js/events.js"),
				import("/assets/js/state.js"),
			]);

			state.setWs({
				readyState: WebSocket.OPEN,
				send(raw) {
					const frame = JSON.parse(raw);
					const respond = (payload) => {
						queueMicrotask(() => {
							const pending = state.pending[frame.id];
							if (!pending) return;
							pending(payload);
							delete state.pending[frame.id];
						});
					};

					if (frame.method === "providers.local.status") {
						respond({ ok: true, payload: { status: "ready", model_id: "custom-test" } });
						return;
					}

					if (frame.method === "models.list" || frame.method === "providers.available") {
						respond({ ok: true, payload: [] });
						return;
					}

					respond({ ok: true, payload: {} });
				},
			});

			providers.showModelDownloadProgress(
				{ id: "custom-test", displayName: "Custom.gguf" },
				{ name: "local-llm", displayName: "Local model (offline)" },
			);

			const listeners = events.eventListeners["local-llm.download"] || [];
			for (const listener of listeners.slice()) {
				listener({
					modelId: "custom-test",
					progress: 50,
					downloaded: 50 * 1024 * 1024,
					total: 100 * 1024 * 1024,
				});
			}
		});

		await expect(page.getByText("Downloading Custom.gguf…", { exact: true })).toBeVisible();
		await expect(page.getByText("50 MB / 100 MB", { exact: true })).toBeVisible();
		const dialog = page.getByRole("dialog", { name: "Local model (offline)", exact: true });
		await expect(dialog.getByText("Custom.gguf is ready", { exact: true })).toBeVisible();
		await dialog.getByRole("button", { name: "Done", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("in French, removing a provider says what is lost, and a refusal comes into view", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 700 });
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const names = ["OpenAI", "Anthropic", "Mistral", "Groq", "Venice", "Ollama", "xAI", "Cohere"];
		await mockRpcs(page, {
			"models.list_all": [],
			"providers.status": [],
			"providers.available": names.map((displayName, index) => ({
				name: displayName.toLowerCase(),
				displayName,
				authType: "api-key",
				configured: true,
				uiOrder: index,
			})),
			"providers.remove_key": { __error: "cohere is set in antre.toml" },
		});
		await navigateAndWait(page, "/settings/providers");
		const last = page.getByTestId("provider-row").last();
		await last.getByTestId("provider-remove").click();

		const question = page.getByRole("alertdialog", { name: /^Supprimer le fournisseur «\sCohere\s»\s\?$/ });
		await expect(question).toContainText("Les comptes et les connexions enregistrés dans Antre");
		await expect(question).toContainText("Cette action est irréversible");
		await expect(question).toContainText("Une clé définie dans antre.toml");
		await question.getByRole("button", { name: "Supprimer le fournisseur", exact: true }).click();

		const failure = last.getByRole("alert");
		await expect(failure).toContainText("Impossible de supprimer le fournisseur.");
		await expect(failure).toContainText("cohere is set in antre.toml");
		await expect(failure).toBeInViewport({ ratio: 1 });
		await expect(page.getByTestId("providers-action-error")).toHaveCount(0);
		await expect(page.getByTestId("provider-row")).toHaveCount(names.length);
		expect(pageErrors).toEqual([]);
	});

	test("a change of a model that is refused is explained in its row, and the page stays where it is", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);
		const models = Array.from({ length: 20 }, (_, index) => ({
			id: `openai::gpt-${index}`,
			provider: "openai",
			displayName: `GPT ${index}`,
			supportsTools: true,
			disabled: index === 19,
			createdAt: 1_700_000_000 - index,
		}));
		await openWithOpenAi(page, {
			"models.list_all": models,
			"models.disable": { __error: "antre.toml cannot be written" },
			"models.enable": { __error: "antre.toml cannot be written" },
			"providers.save_models": { __error: "the database is locked" },
		});
		await page.getByRole("button", { name: "OpenAI", exact: true }).click();
		const row = (index) =>
			page.getByTestId("provider-model").and(page.locator(`[data-model-id="openai::gpt-${index}"]`));
		const top = () => row(18).evaluate((element) => element.getBoundingClientRect().top);

		await page.getByRole("switch", { name: "Disable GPT 18", exact: true }).scrollIntoViewIfNeeded();
		const before = await top();
		await page.getByRole("switch", { name: "Disable GPT 18", exact: true }).click();
		await expect(row(18).getByRole("alert")).toHaveText("Could not update the model. antre.toml cannot be written");
		await expect(row(18).getByRole("alert")).toBeInViewport();
		expect(await top()).toBe(before);
		await expect(page.getByRole("switch", { name: "Disable GPT 18", exact: true })).toBeChecked();

		await page.getByRole("switch", { name: "Enable GPT 19", exact: true }).click();
		await expect(row(19).getByRole("alert")).toContainText("antre.toml cannot be written");
		await page.getByRole("button", { name: "Add GPT 17 to the favorites", exact: true }).click();
		await expect(row(17).getByRole("alert")).toHaveText("Could not save the favorite models. the database is locked");
		await expect(page.getByRole("alert")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("a test of a provider says how it ended, also when it is out of quota", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let answer = { __error: "HTTP 402 no credit left, request id req_9" };
		const rpc = await openWithOpenAi(page, {
			"models.test": () => answer,
			"providers.status": () => [{ provider: "openai", quotaResetsAt: Date.now() + 3_600_000 }],
		});
		const row = page.getByTestId("provider-row");
		const runTest = async () => {
			await row.getByTestId("provider-test").click();
			await page
				.getByRole("alertdialog", { name: "Test OpenAI?", exact: true })
				.getByRole("button", { name: "Test OpenAI", exact: true })
				.click();
		};
		await expect(row.getByRole("status")).toBeAttached();
		await runTest();
		const failure = row.getByRole("alert");
		await expect(failure).toHaveText("HTTP 402 no credit left, request id req_9");
		await expect(row.getByTestId("provider-status")).toHaveAttribute("data-status", "quota");

		// The button of the row covers it: the text has to stay over it to be selected and copied.
		await failure.click({ clickCount: 3 });
		expect(await page.evaluate(() => getSelection().toString().trim())).toBe(
			"HTTP 402 no credit left, request id req_9",
		);
		await expect(row.getByRole("button", { name: "OpenAI", exact: true })).toHaveAttribute("aria-expanded", "false");

		answer = { ok: true };
		await runTest();
		await expect(row.getByRole("status")).toHaveText("The test succeeded.");
		await expect(failure).toHaveCount(0);
		expect(rpc.params("models.test")).toHaveLength(2);
		expect(pageErrors).toEqual([]);
	});

	test("the end of a refresh counts one model as one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let total = 1;
		await openWithOpenAi(page, {
			"models.detect_supported": () => ({ total, checked: total, supported: total, unsupported: 0, errors: 0 }),
		});
		const refresh = page.getByRole("button", { name: "Refresh all models", exact: true });
		await refresh.click();
		await expect(page.getByText("1 of 1 model can be used, 0 cannot.", { exact: true })).toBeVisible();
		total = 3;
		await refresh.click();
		await expect(page.getByText("3 of 3 models can be used, 0 cannot.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("providers show as rows with a status, icon actions and starred models", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		await waitForWsConnected(page);
		await expect(page.getByTestId("providers-empty-state")).toBeVisible();

		await page.evaluate(async () => {
			const state = await import("/assets/js/state.js");
			window.__providerCalls = [];
			const openaiModels = ["a", "b", "c", "d", "e", "f", "g"].map((suffix, index) => ({
				id: `openai::gpt-${suffix}`,
				provider: "openai",
				displayName: `GPT ${suffix.toUpperCase()}`,
				supportsTools: true,
				createdAt: 1_700_000_000 - index,
			}));
			let starred = ["openai::gpt-b"];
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
					window.__providerCalls.push({ method: frame.method, params: frame.params });
					if (frame.method === "models.list_all" || frame.method === "models.list") {
						respond([
							...openaiModels,
							{ id: "anthropic::claude-x", provider: "anthropic", displayName: "Claude X", supportsTools: true },
						]);
						return;
					}
					if (frame.method === "providers.available") {
						respond([
							{
								name: "openai",
								displayName: "OpenAI",
								authType: "api-key",
								configured: true,
								uiOrder: 1,
								models: starred,
							},
							{ name: "anthropic", displayName: "Anthropic", authType: "api-key", configured: true, uiOrder: 2 },
						]);
						return;
					}
					if (frame.method === "providers.status") {
						respond([{ provider: "anthropic", quotaResetsAt: Date.now() + 3_600_000 }]);
						return;
					}
					if (frame.method === "providers.save_models") {
						starred = frame.params.models;
						respond({ ok: true });
						return;
					}
					respond({});
				},
			});
			state.default.refreshProvidersPage();
		});

		const openai = page.locator('[data-testid="provider-row"][data-provider="openai"]');
		const anthropic = page.locator('[data-testid="provider-row"][data-provider="anthropic"]');
		await expect(openai.getByTestId("provider-status")).toHaveAttribute("data-status", "ready");
		await expect(anthropic.getByTestId("provider-status")).toHaveAttribute("data-status", "quota");
		await expect(anthropic.getByText("Quota used up", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Delete OpenAI", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Edit the OpenAI settings", exact: true })).toBeVisible();
		await expect(page.getByRole("combobox")).toHaveCount(0);

		await page.getByRole("button", { name: "Refresh OpenAI models", exact: true }).click();
		await expect
			.poll(() =>
				page.evaluate(() => window.__providerCalls.filter((call) => call.method === "models.detect_supported")),
			)
			.toEqual([{ method: "models.detect_supported", params: { provider: "openai" } }]);

		await openai.getByRole("button", { name: "OpenAI", exact: true }).click();
		const models = openai.getByTestId("provider-model");
		await expect(models).toHaveCount(7);
		await expect(models.first()).toHaveAttribute("data-model-id", "openai::gpt-b");

		await page.getByRole("button", { name: "Add GPT A to the favorites", exact: true }).click();
		await page.getByRole("button", { name: "Remove GPT B from the favorites", exact: true }).click();
		await expect
			.poll(() =>
				page.evaluate(() =>
					window.__providerCalls
						.filter((call) => call.method === "providers.save_models")
						.map((call) => call.params.models),
				),
			)
			.toEqual([["openai::gpt-b", "openai::gpt-a"], ["openai::gpt-a"]]);
		await expect(models.first()).toHaveAttribute("data-model-id", "openai::gpt-a");

		await page.getByRole("searchbox", { name: "Search OpenAI models", exact: true }).fill("gpt-g");
		await expect(models).toHaveCount(1);
		await expect(models.first()).toHaveAttribute("data-model-id", "openai::gpt-g");

		expect(pageErrors).toEqual([]);
	});
});
