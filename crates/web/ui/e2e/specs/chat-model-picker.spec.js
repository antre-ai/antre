const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

/** Set mock models in the browser and freeze the store so bootstrap/WS cannot overwrite. */
async function setMockModels(page, mockModels, mockSelectedId) {
	await page.evaluate(
		async ([models, selectedId]) => {
			var appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			var appUrl = new URL(appScript.src, window.location.origin);
			var prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			var store = await import(`${prefix}js/stores/model-store.js`);
			for (var i = 0; i < 100 && store.models.value.length === 0; i++) {
				await new Promise((r) => setTimeout(r, 50));
			}
			store.modelStore.fetch = () => Promise.resolve();
			store.modelStore.setAll = () => undefined;
			store.select(selectedId);
			store.setAll(models);
		},
		[mockModels, mockSelectedId],
	);
}

function model(id, provider, extra) {
	return {
		id,
		provider,
		displayName: id.split("::")[1],
		supportsTools: true,
		supportsVision: false,
		supportsReasoning: false,
		preferred: false,
		recommended: false,
		unsupported: false,
		...extra,
	};
}

const openaiModels = Array.from({ length: 10 }, (_, i) => model(`openai::gpt-test-${i}`, "openai"));

test.describe("model picker sections", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("groups models by provider, pins starred ones and searches across sections", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setMockModels(
			page,
			[
				model("anthropic::claude-star", "anthropic", { preferred: true }),
				...openaiModels,
				model("openai::gpt-star", "openai", { preferred: true }),
				model("anthropic::claude-haiku", "anthropic"),
				model("anthropic::claude-old", "anthropic", { unsupported: true }),
			],
			"anthropic::claude-haiku",
		);

		await page.locator("#modelComboBtn").click();
		const list = page.getByRole("listbox", { name: "Choose a model or a coding agent", exact: true });
		const headers = list.getByRole("group");
		const items = list.locator("[data-value]");

		await expect(headers.first()).toHaveAccessibleName(/^Favorites/);
		await expect(list.getByRole("group", { name: "anthropic, 2 models · 1 unavailable" })).toBeVisible();
		// Starred models appear once, at the top; the 10-model section starts collapsed.
		const openai = list.getByRole("group", { name: "openai, 10 models" }).getByRole("option").first();
		await expect(openai).toHaveText(/10 modelsfolded$/);
		await expect(items).toHaveCount(4);
		await expect(items.nth(0)).toHaveAttribute("data-value", "anthropic::claude-star");
		await expect(items.nth(1)).toHaveAttribute("data-value", "openai::gpt-star");

		await openai.click();
		await expect(openai).toHaveText(/10 modelsunfolded$/);
		await expect(items).toHaveCount(14);

		const search = page.getByRole("combobox", { name: "Search models or coding agents…", exact: true });
		await search.fill("test 3");
		await expect(items).toHaveCount(1);
		await expect(items.first()).toHaveAttribute("data-value", "openai::gpt-test-3");
		await expect(headers).toHaveCount(1);

		await search.press("Enter");
		await expect(list).toHaveCount(0);
		await expect(page.locator("#modelComboBtn")).toContainText("gpt-test-3");
		expect(pageErrors).toEqual([]);
	});

	for (const { place, width, opener } of [
		{ place: "the list of the composer", width: 1280, opener: "#modelComboBtn" },
		{ place: "the sheet of a phone", width: 390, opener: ".composer-settings-chip" },
	]) {
		test(`without any model ${place} leads to the providers`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize({ width, height: 844 });
			await setMockModels(page, [], "");
			await page.locator(opener).press("Enter");
			await expect(page.getByText("No matches", { exact: true })).toHaveCount(0);
			// With the keyboard: the list must not take the Enter of a button that it holds.
			await page.getByRole("button", { name: "Add a provider", exact: true }).press("Enter");
			await expect(page).toHaveURL(/\/settings\/providers$/);
			expect(pageErrors).toEqual([]);
		});
	}
});
