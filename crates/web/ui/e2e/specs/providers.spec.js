const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

async function openProvidersPage(page) {
	await navigateAndWait(page, "/settings/providers");
	await expect.poll(() => new URL(page.url()).pathname).toBe("/settings/providers");
	await expect(page.locator("#providersTitle")).toBeVisible();
}

async function openProviderPicker(page) {
	await waitForWsConnected(page);
	await page.locator("#providersAddLlmBtn").click();
	await expect(page.locator("#providerModal")).toBeVisible();
	const providerItems = page.locator("#providerModalBody .provider-item");
	await expect(providerItems.first()).toBeVisible();
	return providerItems;
}

function apiKeyProviderItems(page) {
	return page.locator("#providerModalBody .provider-item").filter({
		has: page.locator("#providerModalBody .provider-item-badge", { hasText: /^API Key$/ }),
	});
}

async function openApiKeyProviderForm(page) {
	const items = apiKeyProviderItems(page);
	if ((await items.count()) === 0) return false;
	await items.first().click();
	await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
	return true;
}

async function openRequiredApiKeyProviderForm(page) {
	const items = apiKeyProviderItems(page);
	const count = await items.count();
	for (let index = 0; index < count; index++) {
		await items.nth(index).click();
		const saveButton = page.getByRole("button", { name: "Save", exact: true });
		if (!(await saveButton.isVisible().catch(() => false))) {
			await page.getByRole("button", { name: "Back", exact: true }).click();
			continue;
		}
		const optionalHint = page.getByText(/API key is optional/i);
		if (await optionalHint.isVisible().catch(() => false)) {
			await page.getByRole("button", { name: "Back", exact: true }).click();
			continue;
		}
		return true;
	}
	return false;
}

test.describe("Provider setup page", () => {
	test("provider page loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		expect(pageErrors).toEqual([]);
	});

	test("add provider button exists", async ({ page }) => {
		await openProvidersPage(page);
		await expect(page.locator("#providersAddLlmBtn")).toBeVisible();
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
		await openProviderPicker(page);

		const providerNames = page.locator("#providerModalBody .provider-item .provider-item-name");
		await expect(providerNames.first()).toBeVisible();
		const names = await providerNames.allTextContents();
		const preferredOrder = ["GitHub Copilot", "Anthropic", "OpenAI", "Ollama", "Local LLM (Offline)"];
		const expectedVisible = preferredOrder.filter((name) => names.includes(name));
		const actualVisible = names.filter((name) => expectedVisible.includes(name));
		expect(actualVisible).toEqual(expectedVisible);
		expect(pageErrors).toEqual([]);
	});

	test("api key forms include provider key source hints", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		await openProviderPicker(page);

		if (await openApiKeyProviderForm(page)) {
			const sourceHint = page.locator("#providerModalBody a, #providerModalBody div").filter({
				hasText: /Get your key at|Get your API key from|API key is optional/i,
			});
			await expect(sourceHint.first()).toBeVisible();
		}

		expect(pageErrors).toEqual([]);
	});

	test("provider validation errors render in danger panel", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);
		await openProviderPicker(page);

		if (await openRequiredApiKeyProviderForm(page)) {
			await page.getByRole("button", { name: "Save", exact: true }).click();

			const errorPanel = page.locator("#providerModal .alert-error-text");
			await expect(errorPanel).toBeVisible();
			await expect(errorPanel).toContainText("Error:");
			await expect(errorPanel).toContainText("API key is required");
		}

		expect(pageErrors).toEqual([]);
	});

	test("custom local model download progress modal renders without JS errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openProvidersPage(page);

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

			providers.showModelDownloadProgress({ id: "custom-test", displayName: "Custom.gguf" }, { name: "local-llm" });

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

		await expect(page.getByText("Downloading Custom.gguf...", { exact: true })).toBeVisible();
		await expect(page.getByText("50.0 MB / 100.0 MB", { exact: true })).toBeVisible();
		await expect
			.poll(async () => page.locator("#providerModalBody").textContent())
			.toContain("Custom.gguf configured successfully!");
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
		await expect(anthropic.getByText("Out of quota", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Remove OpenAI", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Change OpenAI settings", exact: true })).toBeVisible();
		await expect(page.getByRole("combobox")).toHaveCount(0);

		await page.getByRole("button", { name: "Refresh OpenAI models", exact: true }).click();
		await expect
			.poll(() =>
				page.evaluate(() => window.__providerCalls.filter((call) => call.method === "models.detect_supported")),
			)
			.toEqual([{ method: "models.detect_supported", params: { provider: "openai" } }]);

		await page.getByRole("button", { name: "Show OpenAI models", exact: true }).click();
		const models = openai.getByTestId("provider-model");
		await expect(models).toHaveCount(7);
		await expect(models.first()).toHaveAttribute("data-model-id", "openai::gpt-b");

		await page.getByRole("button", { name: "Mark GPT A as preferred", exact: true }).click();
		await page.getByRole("button", { name: "Remove GPT B from preferred", exact: true }).click();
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
