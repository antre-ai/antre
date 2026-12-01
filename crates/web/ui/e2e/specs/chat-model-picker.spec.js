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
		const list = page.locator("#modelDropdownList");
		const headers = list.locator(".model-dropdown-group");
		const items = list.locator(".model-dropdown-item[data-model-id]");

		await expect(headers.first()).toHaveText("Starred");
		const openai = headers.filter({ hasText: /openai/i });
		const anthropic = headers.filter({ hasText: /anthropic/i });
		await expect(openai).toContainText("10 models");
		await expect(anthropic).toContainText("2 models · 1 unavailable");
		// Starred models appear once, at the top; the 10-model section starts collapsed.
		await expect(openai).toHaveAttribute("aria-expanded", "false");
		await expect(items).toHaveCount(4);
		await expect(items.nth(0)).toHaveAttribute("data-model-id", "anthropic::claude-star");
		await expect(items.nth(1)).toHaveAttribute("data-model-id", "openai::gpt-star");

		await openai.click();
		await expect(page.locator("#modelDropdown")).toBeVisible();
		await expect(openai).toHaveAttribute("aria-expanded", "true");
		await expect(items).toHaveCount(14);

		await page.locator("#modelSearchInput").fill("test 3");
		await expect(items).toHaveCount(1);
		await expect(items.first()).toHaveAttribute("data-model-id", "openai::gpt-test-3");
		await expect(headers).toHaveCount(1);

		await page.locator("#modelSearchInput").press("Enter");
		await expect(page.locator("#modelDropdown")).toBeHidden();
		await expect(page.locator("#modelComboLabel")).toContainText("gpt-test-3");
		expect(pageErrors).toEqual([]);
	});
});
