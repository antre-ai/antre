const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected, watchPageErrors } = require("../helpers");

const AGENT = "e2e-compaction-agent";
const PRESET = "e2e-compaction-preset";
const MODEL = { id: "e2e::haiku", displayName: "E2E Haiku", provider: "e2e" };
const GLOBAL_MODEL = { id: "e2e::flash", displayName: "E2E Flash", provider: "e2e" };

async function openAgents(page) {
	await navigateAndWait(page, "/settings/agents");
	await waitForWsConnected(page);
}

async function offerModels(page) {
	await page.evaluate((models) => window.__antre_stores.modelStore.setAll(models), [MODEL, GLOBAL_MODEL]);
}

function picker(page) {
	return page.getByLabel("Compaction model", { exact: true });
}

async function editAgent(page) {
	const card = page.locator(`[data-agent-id="${AGENT}"]`);
	await card.getByRole("button", { name: "Edit", exact: true }).click();
	await expect(picker(page)).toBeEnabled();
	await offerModels(page);
}

async function save(page) {
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(picker(page)).toHaveCount(0);
}

test.describe("Compaction model of an agent", () => {
	test.beforeEach(async ({ page }) => {
		await openAgents(page);
		await sendRpcFromPage(page, "agents.delete", { id: AGENT });
		await sendRpcFromPage(page, "agents.preset.delete", { id: PRESET });
	});

	test.afterEach(async ({ page }) => {
		await sendRpcFromPage(page, "memory.compaction.update", { model: "" });
		await sendRpcFromPage(page, "agents.preset.save", { id: AGENT, toml: "" });
		await sendRpcFromPage(page, "agents.delete", { id: AGENT });
		await sendRpcFromPage(page, "agents.preset.delete", { id: PRESET });
	});

	test("is picked, saved next to the agent's other settings, and cleared", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "agents.create", { id: AGENT, name: "E2E Compaction Agent" });
		await expectRpcOk(page, "agents.preset.save", { id: AGENT, toml: "timeout_secs = 45" });
		await openAgents(page);

		await editAgent(page);
		await expect(picker(page)).toHaveValue("");
		await picker(page).selectOption(MODEL.id);
		await page.getByLabel("Compaction instructions", { exact: true }).fill("Keep the file paths");
		await save(page);

		const saved = await expectRpcOk(page, "agents.preset.get", { id: AGENT });
		expect(saved.payload.fields.compaction_model).toBe(MODEL.id);
		expect(saved.payload.fields.compaction_instructions).toBe("Keep the file paths");
		expect(saved.payload.toml).toContain("timeout_secs = 45");

		await openAgents(page);
		await editAgent(page);
		await expect(picker(page)).toHaveValue(MODEL.id);
		await expect(page.getByLabel("Compaction instructions", { exact: true })).toHaveValue("Keep the file paths");
		await picker(page).selectOption("");
		await save(page);

		const cleared = await expectRpcOk(page, "agents.preset.get", { id: AGENT });
		expect(cleared.payload.fields.compaction_model).toBeNull();
		expect(cleared.payload.toml).toContain("timeout_secs = 45");
		expect(pageErrors).toEqual([]);
	});

	test("says what it inherits when left empty", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.getByRole("button", { name: "New agent", exact: true }).click();
		await expect(picker(page).locator("option:checked")).toHaveText("Inherited: Session model");

		await expectRpcOk(page, "memory.compaction.update", { model: GLOBAL_MODEL.id });
		await openAgents(page);
		await page.getByRole("button", { name: "New agent", exact: true }).click();
		await offerModels(page);
		await expect(picker(page).locator("option:checked")).toHaveText("Inherited: E2E Flash (e2e)");
		expect(pageErrors).toEqual([]);
	});

	test("is saved for a sub-agent preset", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.getByRole("tab", { name: /Sub-agents/ }).click();
		await page.getByRole("button", { name: "New sub-agent", exact: true }).click();
		await offerModels(page);
		await page.getByPlaceholder("e.g. researcher, reviewer, qa-helper").fill(PRESET);
		await page.getByPlaceholder("Research specialist").fill("E2E Compaction Preset");
		await picker(page).selectOption(MODEL.id);
		await page.getByRole("button", { name: "Create", exact: true }).click();

		const card = page.locator(".backend-card").filter({ hasText: "E2E Compaction Preset" });
		await card.getByRole("button", { name: "Edit", exact: true }).click();
		await expect(picker(page)).toHaveValue(MODEL.id);
		expect(pageErrors).toEqual([]);
	});
});
