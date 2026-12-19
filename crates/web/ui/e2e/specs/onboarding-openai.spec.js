const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { LLM_STEP_HEADING, moveToLlmStep, onboardingCard } = require("../onboarding-steps");

const OPENAI_API_KEY = process.env.ANTRE_E2E_OPENAI_API_KEY || process.env.OPENAI_API_KEY || "";

function openaiProviderRow(page) {
	return onboardingCard(page)
		.getByRole("listitem")
		.filter({ has: page.getByText("OpenAI", { exact: true }) })
		.filter({ has: page.getByText("API key", { exact: true }) })
		.first();
}

/** Whether a box scrolls its own content: these lists must grow with the page. */
function scrollsInside(locator) {
	return locator.evaluate((box) => {
		const { overflowY } = window.getComputedStyle(box);
		return (overflowY === "auto" || overflowY === "scroll") && box.scrollHeight > box.clientHeight;
	});
}

test.describe("Onboarding OpenAI provider", () => {
	test.describe.configure({ mode: "serial" });

	test.skip(!OPENAI_API_KEY, "requires OPENAI_API_KEY or ANTRE_E2E_OPENAI_API_KEY");

	test("detected OpenAI choose model opens selector without asking for API key again", async ({ page }) => {
		test.setTimeout(90_000);
		const pageErrors = watchPageErrors(page);

		await page.goto("/onboarding");
		await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toMatch(/^\/(?:onboarding|chats\/.+)$/);

		if (/^\/chats\//.test(new URL(page.url()).pathname)) {
			expect(pageErrors).toEqual([]);
			return;
		}

		await moveToLlmStep(page);
		await expect(page.getByRole("heading", { name: LLM_STEP_HEADING })).toBeVisible();
		await expect(page.getByText("Detected providers", { exact: true })).toBeVisible();

		const openaiRow = openaiProviderRow(page);

		await expect(openaiRow).toBeVisible();
		await expect(openaiRow.getByText("Configured", { exact: true })).toBeVisible();
		await expect(openaiRow.getByRole("button", { name: "Choose a model", exact: true })).toBeVisible();
		expect(await scrollsInside(page.getByRole("list", { name: "Recommended", exact: true }))).toBe(false);

		await openaiRow.getByRole("button", { name: "Choose a model", exact: true }).click();

		await expect(openaiRow.getByText("Choose your favorite models", { exact: true })).toBeVisible({ timeout: 45_000 });
		const firstModelCard = openaiRow.getByRole("checkbox").first();
		await expect(firstModelCard).toBeVisible({ timeout: 45_000 });
		// Regression guard: keep model list from becoming a nested scroll region.
		expect(
			await scrollsInside(openaiRow.getByRole("group", { name: "Choose your favorite models", exact: true })),
		).toBe(false);
		await expect(openaiRow.locator("input[type='password']")).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("continue saves selected OpenAI models during onboarding", async ({ page }) => {
		test.setTimeout(120_000);
		const pageErrors = watchPageErrors(page);

		await page.goto("/onboarding");
		await expect.poll(() => new URL(page.url()).pathname, { timeout: 15_000 }).toMatch(/^\/(?:onboarding|chats\/.+)$/);

		if (/^\/chats\//.test(new URL(page.url()).pathname)) {
			expect(pageErrors).toEqual([]);
			return;
		}

		await moveToLlmStep(page);
		await expect(page.getByRole("heading", { name: LLM_STEP_HEADING })).toBeVisible();
		await expect(page.getByText("Detected providers", { exact: true })).toBeVisible();

		const openaiRow = openaiProviderRow(page);

		await expect(openaiRow).toBeVisible();
		await openaiRow.getByRole("button", { name: "Choose a model", exact: true }).click();
		await expect(openaiRow.getByText("Choose your favorite models", { exact: true })).toBeVisible({ timeout: 45_000 });
		const firstModelCard = openaiRow.getByRole("checkbox").first();
		await expect(firstModelCard).toBeVisible({ timeout: 45_000 });
		const selectedModelId = (await firstModelCard.getAttribute("data-value")) || "";
		expect(selectedModelId).not.toBe("");

		await firstModelCard.evaluate((element) => {
			element.scrollIntoView({ block: "center", inline: "nearest" });
		});
		await firstModelCard.click();
		await expect(firstModelCard).toBeChecked();

		await page.getByRole("button", { name: "Continue", exact: true }).click();
		await expect(page.getByRole("heading", { name: LLM_STEP_HEADING })).not.toBeVisible({ timeout: 45_000 });

		await page.getByRole("button", { name: "Back", exact: true }).first().click();
		await expect(page.getByRole("heading", { name: LLM_STEP_HEADING })).toBeVisible();

		const openaiRowAfterContinue = openaiProviderRow(page);

		await expect(openaiRowAfterContinue).toBeVisible();
		await openaiRowAfterContinue.getByRole("button", { name: "Choose a model", exact: true }).click();
		const persistedCard = openaiRowAfterContinue.locator(`[role="checkbox"][data-value="${selectedModelId}"]`);
		await expect(persistedCard).toBeVisible({ timeout: 45_000 });
		await expect(persistedCard).toBeChecked();

		expect(pageErrors).toEqual([]);
	});
});
