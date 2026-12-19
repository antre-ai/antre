const { expect, test } = require("../base-test");
const { expectNoPageHorizontalOverflow, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

const SECRET = "sk-test-do-not-show";

const PROVIDERS = [
	{ name: "openai", displayName: "OpenAI", authType: "api-key", configured: false, uiOrder: 2 },
	{ name: "openai-codex", displayName: "OpenAI Codex", authType: "oauth", configured: true, uiOrder: 1 },
	{ name: "venice", displayName: "Venice", authType: "api-key", configured: false, uiOrder: 3 },
	{ name: "local-llm", displayName: "Local model (offline)", authType: "local", configured: false, uiOrder: 4 },
];

const FOUND = ["a", "b", "c", "d", "e", "f"].map((suffix) => ({
	id: `openai::gpt-${suffix}`,
	displayName: `GPT ${suffix.toUpperCase()}`,
	provider: "openai",
	supportsTools: suffix !== "f",
}));

const APPLE_SILICON = {
	totalRamGb: 16,
	memoryTier: "medium (16GB)",
	hasGpu: true,
	hasMetal: true,
	isAppleSilicon: true,
	recommendedBackend: "GGUF",
	availableBackends: [
		{ id: "GGUF", name: "llama.cpp", description: "Cross-platform, Metal GPU acceleration", available: true },
		{
			id: "MLX",
			name: "MLX",
			description: "Requires: pip install mlx-lm",
			available: false,
			installCommands: ["pip install mlx-lm", "brew install mlx-lm"],
		},
	],
};

const LOCAL_MODELS = [
	{ id: "small", displayName: "Small", backend: "GGUF", minRamGb: 8, contextWindow: 32_768, suggested: true },
	{ id: "large", displayName: "Large", backend: "GGUF", minRamGb: 64, contextWindow: 131_072 },
];

async function openPicker(page, answers = {}) {
	const rpc = await mockRpcs(page, {
		"models.list_all": [],
		"models.list": [],
		"providers.status": [],
		"providers.available": PROVIDERS,
		"providers.save_key": { ok: true },
		"providers.save_models": { ok: true },
		"models.test": { ok: true },
		...answers,
	});
	await navigateAndWait(page, "/settings/providers");
	await waitForWsConnected(page);
	await page.getByTestId("providers-add").click();
	const dialog = page.getByTestId("provider-setup");
	await expect(dialog.getByTestId("provider-choice")).toHaveCount(PROVIDERS.length);
	const choose = (name) => dialog.locator(`[data-value="${name}"]`).click();
	return { ...rpc, dialog, choose };
}

/** A key may only be in the field it was typed in. */
async function expectSecretHidden(page) {
	const places = await page.evaluate((secret) => {
		const attributes = [...document.querySelectorAll("*")].flatMap((element) =>
			[...element.attributes].filter(({ value }) => value.includes(secret)).map(({ name }) => name),
		);
		return { attributes, inText: document.body.textContent.includes(secret) };
	}, SECRET);
	expect(places).toEqual({ attributes: [], inText: false });
}

/** From the list of providers to the last step, which tests the first model that was chosen. */
async function saveOpenAi({ dialog, choose }, words = { key: "API key", save: "Save", next: "Continue" }) {
	await choose("openai");
	await dialog.getByLabel(words.key, { exact: true }).fill(SECRET);
	await dialog.getByRole("button", { name: words.save, exact: true }).click();
	await dialog.locator('[data-value="openai::gpt-a"]').click();
	await dialog.getByRole("button", { name: words.next, exact: true }).click();
}

test.describe("Provider setup window", () => {
	test("an empty page has one button to add a provider, which makes room for the list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let saved = false;
		const rpc = await openPicker(page, {
			"providers.available": () => PROVIDERS.map((info) => ({ ...info, configured: saved && info.name === "openai" })),
			"providers.validate_key": { valid: true, models: FOUND },
			"providers.save_key": () => {
				saved = true;
				return { ok: true };
			},
		});
		const empty = page.getByTestId("providers-empty-state");
		await expect(empty).toContainText("Antre needs at least one to answer");
		await expect(empty.getByTestId("providers-add")).toHaveText("Add a provider");
		await expect(page.getByTestId("providers-add")).toHaveCount(1);

		await saveOpenAi(rpc);
		await expect(rpc.dialog.getByText("OpenAI is ready, with 1 model", { exact: true })).toBeVisible();
		await expect(page.getByTestId("provider-row")).toHaveCount(1);
		await rpc.dialog.getByRole("button", { name: "Done", exact: true }).click();
		await expect(rpc.dialog).toHaveCount(0);
		await expect(empty).toHaveCount(0);
		await expect(page.getByTestId("providers-add")).toHaveCount(1);
		await expect(page.getByTestId("provider-row").getByRole("button", { name: "OpenAI", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("providers that could not be read are not said to be missing, and can be asked for again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = true;
		await mockRpcs(page, {
			"models.list_all": [],
			"providers.status": [],
			"providers.available": () => (locked ? { __error: "the database is locked" } : PROVIDERS),
		});
		await navigateAndWait(page, "/settings/providers");
		const failure = page.getByTestId("providers-load-error");
		await expect(failure).toContainText("the database is locked");
		await expect(page.getByTestId("providers-empty-state")).toHaveCount(0);

		await page.getByTestId("providers-add").click();
		const dialog = page.getByTestId("provider-setup");
		await expect(dialog.getByRole("alert")).toContainText("the database is locked");
		locked = false;
		await dialog.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(dialog.getByTestId("provider-choice")).toHaveCount(PROVIDERS.length);
		await page.keyboard.press("Escape");

		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(page.getByTestId("provider-row")).toHaveCount(1);
		await expect(failure).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a model that fails its test says why, in the words of the provider", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openPicker(page, {
			"providers.validate_key": { valid: true, models: FOUND },
			"models.test": { __error: "Insufficient credit on this account" },
		});
		await saveOpenAi(rpc);
		await expect(rpc.dialog.getByRole("alert")).toHaveText("Insufficient credit on this account");
		expect(rpc.params("providers.save_models")).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("in French, a slow model is saved with a word about it, and the machine is described", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const rpc = await openPicker(page, {
			"providers.validate_key": { valid: true, models: FOUND },
			"models.test": { __error: "request timed out" },
			"providers.local.system_info": APPLE_SILICON,
			"providers.local.models": { recommended: LOCAL_MODELS },
		});
		const { dialog } = rpc;
		await expect(page.getByRole("dialog", { name: "Ajouter un fournisseur", exact: true })).toBeVisible();
		await rpc.choose("local-llm");
		await expect(
			dialog.getByText("Mémoire vive : 16 Go · Adapté aux modèles moyens · Carte graphique disponible"),
		).toBeVisible();
		await expect(dialog.locator('[data-value="GGUF"]')).toContainText(
			"Fonctionne sur tous les systèmes, accéléré par la carte graphique (Metal)",
		);
		await dialog.getByRole("button", { name: "Retour", exact: true }).click();

		await saveOpenAi(rpc, { key: "Clé API", save: "Enregistrer", next: "Continuer" });
		await expect(dialog.getByRole("alert")).toContainText("OpenAI est prêt, avec 1 modèle");
		await expect(dialog.getByRole("alert")).toContainText("Le modèle a mis du temps à répondre.");
		expect(rpc.params("providers.save_models")).toHaveLength(1);
		await dialog.getByRole("button", { name: "Terminé", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a key is checked, then saved with the models that were chosen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openPicker(page, { "providers.validate_key": { valid: true, models: FOUND } });
		const { dialog } = rpc;
		await expect(dialog.locator('[data-value="openai-codex"]')).toContainText("Configured");

		await rpc.choose("openai");
		await expect(page.getByRole("dialog", { name: "OpenAI", exact: true })).toBeVisible();
		const key = dialog.getByLabel("API key", { exact: true });
		await expect(key).toBeFocused();
		await expect(key).toHaveAttribute("type", "password");
		await key.fill(SECRET);
		await expectSecretHidden(page);
		await key.press("Enter");

		await expect(page.getByRole("dialog", { name: "Models of OpenAI", exact: true })).toBeVisible();
		const save = dialog.getByRole("button", { name: "Continue", exact: true });
		await save.click();
		await expect(dialog.getByRole("alert")).toHaveText("Choose at least one model.");

		await dialog.getByRole("searchbox", { name: "Search OpenAI models", exact: true }).fill("gpt-b");
		await dialog.getByRole("button", { name: "Select all", exact: true }).click();
		await expect(dialog.getByText("1 model selected", { exact: true })).toBeVisible();
		await expect(dialog.getByRole("alert")).toHaveCount(0);
		await dialog.getByRole("searchbox", { name: "Search OpenAI models", exact: true }).fill("");
		await dialog.locator('[data-value="openai::gpt-a"]').click();
		await expect(dialog.getByText("2 models selected", { exact: true })).toBeVisible();
		await expectSecretHidden(page);
		await save.click();

		await expect(page.getByRole("dialog", { name: "OpenAI", exact: true })).toBeVisible();
		await expect(dialog.getByText("OpenAI is ready, with 2 models", { exact: true })).toBeVisible();
		await dialog.getByRole("button", { name: "Done", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(rpc.params("providers.save_key")).toEqual([expect.objectContaining({ provider: "openai", apiKey: SECRET })]);
		expect(rpc.params("providers.save_models")).toEqual([
			{ provider: "openai", models: ["openai::gpt-b", "openai::gpt-a"] },
		]);
		await expect(page.getByTestId("providers-add")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a refused key keeps the form and says why, and the step before is one click away", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openPicker(page, { "providers.validate_key": { valid: false, error: "401 Unauthorized" } });
		const { dialog } = rpc;
		await rpc.choose("openai");
		await dialog.getByLabel("API key", { exact: true }).fill(SECRET);
		await dialog.getByRole("textbox", { name: "Endpoint (optional)", exact: true }).fill("api.example.com");
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		const endpoint = dialog.getByRole("textbox", { name: "Endpoint (optional)", exact: true });
		await expect(endpoint).toHaveAttribute("aria-invalid", "true");
		await expect(endpoint).toBeFocused();
		expect(rpc.params("providers.validate_key")).toEqual([]);

		await endpoint.fill("");
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect(dialog.getByRole("alert")).toContainText("Invalid API key");
		await expectSecretHidden(page);
		await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
		expect(rpc.params("providers.save_key")).toEqual([]);

		await dialog.getByRole("button", { name: "Back", exact: true }).click();
		await expect(dialog.getByTestId("provider-choice")).toHaveCount(PROVIDERS.length);
		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a provider that lists no models is saved with the one that was typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openPicker(page, { "providers.validate_key": { valid: true, models: [] } });
		const { dialog } = rpc;
		await rpc.choose("venice");
		await dialog.getByLabel("API key", { exact: true }).fill(SECRET);
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		const model = dialog.getByRole("textbox", { name: "Model ID", exact: true });
		await expect(model).toHaveAccessibleDescription("Enter a model ID.");
		await model.fill("llama-4");
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect(dialog.getByText("Venice is ready", { exact: true })).toBeVisible();
		expect(rpc.params("providers.save_key")).toEqual([
			expect.objectContaining({ provider: "venice", model: "llama-4" }),
		]);
		expect(pageErrors).toEqual([]);
	});

	test("any OpenAI-compatible endpoint can be added, with a model typed by hand", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openPicker(page, {
			"providers.add_custom": { providerName: "custom-example", displayName: "Example" },
			"providers.validate_key": { valid: false, error: "no models" },
			"providers.save_model": { ok: true },
		});
		const { dialog } = rpc;
		await dialog.getByTestId("provider-choice-custom").click();
		await dialog.getByRole("button", { name: "Add a provider", exact: true }).click();
		const endpoint = dialog.getByRole("textbox", { name: "Endpoint URL", exact: true });
		await expect(endpoint).toBeFocused();
		await expect(endpoint).toHaveAccessibleDescription("Enter the endpoint URL.");
		await endpoint.fill("https://api.example.com/v1");
		await dialog.getByLabel("API key", { exact: true }).fill(SECRET);
		await dialog.getByRole("textbox", { name: "Model ID (optional)", exact: true }).fill("my-model");
		await dialog.getByRole("button", { name: "Add a provider", exact: true }).click();
		await expect(dialog.getByText("Example is ready, with 1 model", { exact: true })).toBeVisible();
		expect(rpc.params("providers.add_custom")).toEqual([
			{ baseUrl: "https://api.example.com/v1", apiKey: SECRET, model: "my-model" },
		]);
		expect(rpc.params("providers.save_model")).toEqual([{ provider: "custom-example", model: "my-model" }]);
		expect(pageErrors).toEqual([]);
	});

	test("a sign-in with a code shows the page and the code until it ends", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let authenticated = false;
		const rpc = await openPicker(page, {
			"providers.oauth.start": {
				deviceFlow: true,
				userCode: "ABCD-1234",
				verificationUri: "https://auth.example.test/device",
			},
			"providers.oauth.status": () => ({ authenticated }),
		});
		const { dialog } = rpc;
		await rpc.choose("openai-codex");
		await dialog.getByRole("button", { name: "Log in", exact: true }).click();
		await expect(dialog.getByText("ABCD-1234", { exact: true })).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Copy the code", exact: true })).toBeVisible();
		await expect(dialog.getByRole("link", { name: /auth\.example\.test/ })).toHaveAttribute(
			"href",
			"https://auth.example.test/device",
		);
		authenticated = true;
		await expect(dialog.getByText("OpenAI Codex is ready", { exact: true })).toBeVisible();
		await page.keyboard.press("Enter");
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a local model is chosen by what this machine can run, or by its file on Hugging Face", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openPicker(page, {
			"providers.local.system_info": APPLE_SILICON,
			"providers.local.models": { recommended: LOCAL_MODELS },
			"providers.local.search_hf": ({ query }) =>
				query === "qwen"
					? {
							results: [
								{ id: "bart/Qwen-GGUF", displayName: "Qwen-GGUF", downloads: 12_400, likes: 31, backend: "GGUF" },
							],
						}
					: { __error: "huggingface.co did not answer" },
			"providers.local.configure_custom": { modelId: "bart/Qwen-GGUF" },
			"providers.local.status": { status: "loading" },
		});
		const { dialog } = rpc;
		await rpc.choose("local-llm");
		await expect(dialog.locator('[data-value="MLX"]')).toBeDisabled();
		await expect(dialog.getByText("pip install mlx-lm", { exact: true })).toBeVisible();
		await expect(dialog.locator('[data-value="large"]')).toBeDisabled();
		await expect(dialog.locator('[data-value="large"]')).toContainText(
			"This machine has 16 GB of RAM, this model needs 64 GB.",
		);

		const search = dialog.getByRole("searchbox", { name: "Search Hugging Face", exact: true });
		await search.fill("llama");
		await expect(dialog.getByRole("alert")).toContainText("huggingface.co did not answer");
		await expect(dialog.getByText("No model matches this search.", { exact: true })).toHaveCount(0);
		const file = dialog.getByRole("textbox", { name: "GGUF file name", exact: true });
		const repository = dialog.getByRole("textbox", { name: "Or enter a Hugging Face repository", exact: true });
		const use = dialog.getByRole("button", { name: "Use this model", exact: true });
		await use.click();
		await expect(repository).toBeFocused();
		await expect(repository).toHaveAccessibleDescription(/Enter a Hugging Face repository, such as/);

		await search.fill("qwen");
		await dialog.locator('[data-value="bart/Qwen-GGUF"]').click();
		await expect(repository).toHaveValue("bart/Qwen-GGUF");
		await expect(repository).not.toHaveAttribute("aria-invalid", "true");
		await expect(file).toBeFocused();
		await expect(file).toHaveAccessibleDescription(/Enter the name of the GGUF file/);
		await expect(file).not.toHaveAttribute("aria-invalid", "true");
		await expect(use).toBeInViewport({ ratio: 1 });
		await use.click();
		await expect(file).toBeFocused();
		await expect(file).toHaveAttribute("aria-invalid", "true");
		await file.fill("qwen-q4.gguf");
		await use.click();
		expect(rpc.params("providers.local.configure_custom")).toEqual([
			{ hfRepo: "bart/Qwen-GGUF", backend: "GGUF", hfFilename: "qwen-q4.gguf" },
		]);
		await expect(dialog.getByRole("progressbar")).toBeVisible();

		rpc.emit("local-llm.download", { modelId: "bart/Qwen-GGUF", error: "disk full" });
		await expect(dialog.getByRole("alert")).toHaveText("disk full");
		await dialog.getByRole("button", { name: "Back", exact: true }).click();
		await expect(dialog.locator('[data-value="small"]')).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});

	for (const { name, width, height } of [
		{ name: "a desktop", width: 1280, height: 900 },
		{ name: "a phone", width: 390, height: 844 },
	]) {
		test(`a model of Hugging Face that is refused says why beside the results, on ${name}`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize({ width, height });
			const rpc = await openPicker(page, {
				"providers.local.system_info": {
					...APPLE_SILICON,
					recommendedBackend: "MLX",
					availableBackends: APPLE_SILICON.availableBackends.map((backend) => ({ ...backend, available: true })),
				},
				"providers.local.models": { recommended: LOCAL_MODELS },
				"providers.local.search_hf": {
					results: Array.from({ length: 15 }, (_, index) => ({
						id: `mlx-community/Qwen-${index}`,
						displayName: `Qwen ${index}`,
						backend: "MLX",
					})),
				},
				"providers.local.configure_custom": { __error: "no space left on device" },
			});
			const { dialog } = rpc;
			await rpc.choose("local-llm");
			await dialog.getByRole("searchbox", { name: "Search Hugging Face", exact: true }).fill("qwen");
			for (const index of [0, 14]) {
				await dialog.locator(`[data-value="mlx-community/Qwen-${index}"]`).click();
				const alert = dialog.getByRole("alert");
				await expect(alert).toContainText(`Qwen ${index}`);
				await expect(alert).toContainText("no space left on device");
				await expect(alert).toBeInViewport({ ratio: 1 });
				await expect(dialog.locator(`[data-value="mlx-community/Qwen-${index}"]`)).toBeInViewport();
			}
			await dialog
				.getByRole("textbox", { name: "Or enter a Hugging Face repository", exact: true })
				.fill("mlx-community/Other");
			await page.keyboard.press("Enter");
			await expect(dialog.getByRole("alert")).toHaveText("no space left on device");
			await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
			expect(rpc.params("providers.local.configure_custom").map(({ hfRepo }) => hfRepo)).toEqual([
				"mlx-community/Qwen-0",
				"mlx-community/Qwen-14",
				"mlx-community/Other",
			]);
			expect(pageErrors).toEqual([]);
		});
	}

	test("Escape clears a search before it closes the window", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openPicker(page, {
			"providers.validate_key": { valid: true, models: FOUND },
			"providers.local.system_info": APPLE_SILICON,
			"providers.local.models": { recommended: LOCAL_MODELS },
			"providers.local.search_hf": { results: [] },
		});
		const { dialog } = rpc;
		await rpc.choose("local-llm");
		const local = dialog.getByRole("searchbox", { name: "Search Hugging Face", exact: true });
		await local.fill("q");
		await local.press("Escape");
		await expect(local).toHaveValue("");
		await dialog.getByRole("button", { name: "Back", exact: true }).click();

		await rpc.choose("openai");
		await dialog.getByLabel("API key", { exact: true }).fill(SECRET);
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await dialog.locator('[data-value="openai::gpt-a"]').click();
		const search = dialog.getByRole("searchbox", { name: "Search OpenAI models", exact: true });
		await search.fill("zzz");
		await expect(dialog.getByText("No model matches this search.", { exact: true })).toBeVisible();
		await search.press("Escape");
		await expect(search).toHaveValue("");
		await expect(search).toBeFocused();
		await expect(dialog.locator('[data-value="openai::gpt-a"]')).toBeChecked();
		await search.press("Escape");
		await expect(dialog).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a key that gives no model keeps its form, which says so", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openPicker(page, { "providers.validate_key": { valid: true, models: [] } });
		const { dialog } = rpc;
		await rpc.choose("openai");
		await dialog.getByLabel("API key", { exact: true }).fill(SECRET);
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect(dialog.getByRole("alert")).toContainText("No model is available from this provider.");
		await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
		expect(rpc.params("providers.save_key")).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("the window fits a phone at every step", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 375, height: 812 });
		const rpc = await openPicker(page, {
			"providers.validate_key": { valid: true, models: FOUND },
			"providers.local.system_info": APPLE_SILICON,
			"providers.local.models": { recommended: LOCAL_MODELS },
		});
		const { dialog } = rpc;
		await expectNoPageHorizontalOverflow(page, "provider choice");
		await rpc.choose("local-llm");
		await expect(dialog.locator('[data-value="small"]')).toBeVisible();
		await expectNoPageHorizontalOverflow(page, "local models");
		await dialog.getByRole("button", { name: "Back", exact: true }).click();
		await rpc.choose("openai");
		await dialog.getByLabel("API key", { exact: true }).fill(SECRET);
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await expect(dialog.locator('[data-value="openai::gpt-a"]')).toBeVisible();
		await expectNoPageHorizontalOverflow(page, "model choice");
		expect(pageErrors).toEqual([]);
	});
});
