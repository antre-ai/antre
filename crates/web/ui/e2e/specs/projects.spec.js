const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

test.describe("Projects page", () => {
	test("projects page loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/projects");

		await expect(page.getByRole("heading", { name: "Repositories", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("add project input present", async ({ page }) => {
		await navigateAndWait(page, "/projects");

		await expect(page.getByText("Directory", { exact: true })).toBeVisible();
		await expect(page.getByPlaceholder("/path/to/project")).toBeVisible();
		await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();
	});

	test("auto-detect button present", async ({ page }) => {
		await navigateAndWait(page, "/projects");

		await expect(page.getByRole("button", { name: "Auto-detect", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Clear all", exact: true })).toBeVisible();
		await expect(page.getByText(/does not delete anything from disk/i)).toBeVisible();
		await expect(page.getByText(/scans common directories/i)).toBeVisible();
	});

	test("projects accessible from settings sidebar", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/projects");

		await expect(page.getByRole("heading", { name: "Repositories", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("page has no JS errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/projects");
		expect(pageErrors).toEqual([]);
	});

	test("edit form includes code index checkbox", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/projects");
		await waitForWsConnected(page);

		// Add a project so we have something to edit
		await page.getByPlaceholder("/path/to/project").fill("/tmp/test-project");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await expect(page.getByText("/tmp/test-project")).toBeVisible({ timeout: 10_000 });

		// Open the edit form for the first project card
		const editButton = page.getByRole("button", { name: "Edit project", exact: true }).first();
		await expect(editButton).toBeVisible({ timeout: 5_000 });
		await editButton.click();

		// Verify the code index checkbox label is visible
		await expect(page.getByText(/enable code indexing/i)).toBeVisible();

		// Verify the checkbox is present and checked by default
		const checkbox = page.getByRole("checkbox", { name: /enable code indexing/i });
		await expect(checkbox).toBeChecked();

		expect(pageErrors).toEqual([]);
	});

	test("the edit form sends what was typed, and gives the focus back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const atlas = { id: "atlas", label: "Atlas", directory: "/work/atlas", code_index_enabled: false };
		const { params } = await mockRpcs(page, { "projects.list": [atlas], "projects.upsert": {} });
		await navigateAndWait(page, "/settings/projects");

		const edit = page.getByRole("button", { name: "Edit project", exact: true });
		await edit.click();
		await expect(edit).toHaveAttribute("aria-expanded", "true");
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(edit).toBeFocused();
		await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);

		await edit.click();
		await page.getByLabel("Branch prefix", { exact: true }).fill("ada");
		await page.getByRole("checkbox", { name: /worktree/i }).check();
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(edit).toBeFocused();
		expect(params("projects.upsert")).toEqual([
			expect.objectContaining({ id: "atlas", label: "Atlas", branch_prefix: "ada", auto_worktree: true }),
		]);
		expect(pageErrors).toEqual([]);
	});

	test("the folder field offers what the server completes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { params } = await mockRpcs(page, {
			"projects.list": [],
			"projects.complete_path": ({ partial }) => [`${partial}las`, `${partial}elier`],
		});
		await navigateAndWait(page, "/settings/projects");
		await expect(page.getByText("No projects configured", { exact: false })).toBeVisible();

		const folder = page.getByLabel("Directory", { exact: true });
		await folder.pressSequentially("/work/at");
		await expect(folder.locator("xpath=following::datalist[1]/option")).toHaveCount(2);
		await expect.poll(() => params("projects.complete_path").at(-1)).toEqual({ partial: "/work/at" });
		expect(pageErrors).toEqual([]);
	});
});
