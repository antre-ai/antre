const { expect, test } = require("../base-test");
const { mockRpcs } = require("../account-mocks");
const { navigateAndWait, watchPageErrors } = require("../helpers");

const CLAUDE = { detected: true, has_mcp_servers: true, has_desktop_config: false, skills_count: 2, has_memory: false };

/** The tabs come from what the server found at startup, sent with the HTML and by /api/gon. */
async function mockDetected(page, flags) {
	await page.addInitScript((mocked) => {
		let data;
		Object.defineProperty(window, "__ANTRE__", {
			configurable: true,
			set(value) {
				data = { ...value, ...mocked };
			},
			get() {
				return data;
			},
		});
	}, flags);
	await page.route("**/api/gon*", async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), ...flags } });
	});
}

test.describe("Import from another tool", () => {
	test("takes only what is ticked, and says what was imported", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockDetected(page, { claude_detected: true });
		const rpc = await mockRpcs(page, {
			"claude.detect": CLAUDE,
			"claude.import": {
				total_imported: 2,
				categories: [{ category: "mcp_servers", status: "partial", items_imported: 2, items_skipped: 1 }],
			},
		});

		await navigateAndWait(page, "/settings/import");
		const tab = page.getByRole("tab", { name: /Claude Code/ });
		// One group of MCP servers and two skills.
		await expect(tab).toContainText("3");
		await tab.click();
		await expect(page.getByRole("checkbox", { name: /^MCP servers/ })).toBeChecked();
		await expect(page.getByRole("checkbox", { name: /^Memory/ })).toBeDisabled();
		await expect(page.getByRole("checkbox", { name: /^Memory/ })).not.toBeChecked();

		await page.getByRole("checkbox", { name: /^Skills/ }).click();
		await page.getByRole("button", { name: "Import the selection", exact: true }).click();
		await expect(page.getByText("2 items imported", { exact: true })).toBeVisible();
		const row = page.getByRole("listitem").filter({ hasText: "MCP servers" });
		await expect(row.getByText("Partly imported", { exact: true })).toBeVisible();
		await expect(row).toContainText("Imported: 2, skipped: 1");
		expect(rpc.params("claude.import")).toEqual([{ mcp_servers: true, skills: false, memory: true }]);
		expect(pageErrors).toEqual([]);
	});

	test("a refused import says why and keeps the choice", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockDetected(page, { claude_detected: true });
		await mockRpcs(page, {
			"claude.detect": CLAUDE,
			"claude.import": { __error: "could not read the settings of Claude Code" },
		});

		await navigateAndWait(page, "/settings/import");
		await page.getByRole("tab", { name: /Claude Code/ }).click();
		await page.getByRole("checkbox", { name: /^Skills/ }).click();
		await page.getByRole("button", { name: "Import the selection", exact: true }).click();
		await expect(page.getByRole("alert")).toHaveText("Could not import: could not read the settings of Claude Code");
		await expect(page.getByRole("alert")).toBeInViewport();
		await expect(page.getByRole("checkbox", { name: /^Skills/ })).not.toBeChecked();
		await expect(page.getByRole("checkbox", { name: /^MCP servers/ })).toBeChecked();
		expect(pageErrors).toEqual([]);
	});
});
