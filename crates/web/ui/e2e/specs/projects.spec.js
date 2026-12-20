const { expect, test } = require("../base-test");
const { navigateAndWait, rowButton, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

const ATLAS = { id: "atlas", label: "Atlas", directory: "/work/atlas", code_index_enabled: false };
const SITE = { id: "site", label: "Site", directory: "/work/site" };

test.describe("Projects page", () => {
	test("projects page loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/projects");

		await expect(page).toHaveURL(/\/settings\/projects$/);
		await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("add project input present", async ({ page }) => {
		await navigateAndWait(page, "/projects");

		await expect(page.getByText("Folder", { exact: true })).toBeVisible();
		await expect(page.getByPlaceholder("/path/to/project")).toBeVisible();
		await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();
	});

	test("auto-detect says what it found, and the page explains where it looks", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let found = [ATLAS, SITE];
		const { params } = await mockRpcs(page, { "projects.list": [], "projects.detect": () => found });
		await navigateAndWait(page, "/settings/projects");

		const detect = page.getByRole("button", { name: "Find my projects", exact: true });
		await detect.click();
		await expect(page.getByText("2 projects added", { exact: true })).toBeVisible();
		found = [];
		await detect.click();
		await expect(page.getByText("No new projects found", { exact: true })).toBeVisible();
		expect(params("projects.detect")).toEqual([{ directories: [] }, { directories: [] }]);

		await expect(page.getByText(/looks for git repositories in the usual folders/i)).toBeHidden();
		await page.getByText("How projects work", { exact: true }).click();
		await expect(page.getByText(/looks for git repositories in the usual folders/i)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("removing all projects is asked first, and offered only when there are some", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let projects = [ATLAS, SITE];
		const { params } = await mockRpcs(page, {
			"projects.list": () => projects,
			"projects.delete": ({ id }) => {
				projects = projects.filter((project) => project.id !== id);
				return {};
			},
		});
		await navigateAndWait(page, "/settings/projects");

		const more = page.getByRole("button", { name: "More actions", exact: true });
		await more.click();
		await page.getByRole("menuitem", { name: "Remove all the projects", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Remove the 2 projects from Antre?", exact: true });
		await expect(question).toContainText("Their folders and their files do not change.");
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(params("projects.delete")).toEqual([]);

		await more.click();
		await page.getByRole("menuitem", { name: "Remove all the projects", exact: true }).click();
		await question.getByRole("button", { name: "Remove all the projects", exact: true }).click();
		await expect(page.getByText("No projects yet", { exact: true })).toBeVisible();
		await expect(more).toHaveCount(0);
		expect(params("projects.delete")).toEqual([{ id: "atlas" }, { id: "site" }]);
		expect(pageErrors).toEqual([]);
	});

	test("removing one project says in French what is lost, and tells when it failed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const { params } = await mockRpcs(page, {
			"projects.list": [ATLAS],
			"projects.delete": { __error: "the database is locked" },
		});
		await navigateAndWait(page, "/settings/projects");

		const remove = page.getByRole("button", { name: "Retirer le projet Atlas", exact: true });
		await remove.click();
		const question = page.getByRole("alertdialog", {
			name: "Retirer le projet «\u00a0Atlas\u00a0»\u00a0?",
			exact: true,
		});
		await expect(question).toContainText("Le dossier et ses fichiers ne changent pas.");
		await question.getByRole("button", { name: "Annuler", exact: true }).click();
		expect(params("projects.delete")).toEqual([]);

		await remove.click();
		await question.getByRole("button", { name: "Retirer le projet", exact: true }).click();
		await expect(page.getByText(/the database is locked/)).toBeVisible();
		await expect(page.getByText("/work/atlas", { exact: true })).toBeVisible();
		expect(params("projects.delete")).toEqual([{ id: "atlas" }]);
		expect(pageErrors).toEqual([]);
	});

	test("projects accessible from settings sidebar", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/projects");

		await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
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
		const editButton = rowButton(page, "Edit the project").first();
		await expect(editButton).toBeVisible({ timeout: 5_000 });
		await editButton.click();

		// Verify the code index checkbox label is visible
		await expect(page.getByText(/index the code/i)).toBeVisible();

		// Verify the checkbox is present and checked by default
		const checkbox = page.getByRole("checkbox", { name: /index the code/i });
		await expect(checkbox).toBeChecked();

		expect(pageErrors).toEqual([]);
	});

	test("the edit form sends what was typed, and gives the focus back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { params } = await mockRpcs(page, { "projects.list": [ATLAS], "projects.upsert": {} });
		await navigateAndWait(page, "/settings/projects");

		// Named whole: the projects of the server are there until the answer above comes.
		const edit = page.getByRole("button", { name: "Edit the project Atlas", exact: true });
		await edit.press("Enter");
		await expect(edit).toHaveAttribute("aria-expanded", "true");
		// The keyboard crosses another button of the row to reach the form.
		await page.keyboard.press("Tab");
		await expect(rowButton(page, "Remove the project")).toBeFocused();
		await page.keyboard.press("Tab");
		// As in every dialog: what cancels first, the main action last.
		const row = page.getByRole("listitem").filter({ hasText: "/work/atlas" });
		await expect(row.locator("form").getByRole("button")).toHaveText(["Cancel", "Save"]);
		await page.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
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

	test("a save that fails keeps the form and what was typed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "projects.list": [ATLAS], "projects.upsert": { __error: "closed" } });
		await navigateAndWait(page, "/settings/projects");

		await page.getByRole("button", { name: "Edit the project Atlas", exact: true }).click();
		const prefix = page.getByLabel("Branch prefix", { exact: true });
		await prefix.fill("ada");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(page.getByRole("alert")).toBeVisible();
		await expect(prefix).toHaveValue("ada");
		expect(pageErrors).toEqual([]);
	});

	test("a second folder of the same name is a second project, the same folder is not", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const projects = [ATLAS];
		const { params } = await mockRpcs(page, {
			"projects.list": () => projects,
			"projects.detect": [],
			"projects.complete_path": [],
			"projects.upsert": (project) => {
				projects.push(project);
				return project;
			},
		});
		await navigateAndWait(page, "/settings/projects");

		const folder = page.getByLabel("Folder", { exact: true });
		const add = page.getByRole("button", { name: "Add", exact: true });
		await folder.fill("/elsewhere/atlas");
		await add.click();
		await expect(page.getByText("/elsewhere/atlas", { exact: true })).toBeVisible();
		expect(params("projects.upsert")).toEqual([
			expect.objectContaining({ id: "atlas-2", label: "atlas", directory: "/elsewhere/atlas" }),
		]);

		await folder.fill("/work/atlas/");
		await add.click();
		await expect(page.getByRole("alert")).toHaveText("This folder is already in the list.");
		expect(params("projects.upsert")).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("the folder field offers what the server completes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { params } = await mockRpcs(page, {
			"projects.list": [],
			"projects.complete_path": ({ partial }) => [`${partial}las`, `${partial}elier`],
		});
		await navigateAndWait(page, "/settings/projects");
		await expect(page.getByText("No projects yet", { exact: true })).toBeVisible();

		const folder = page.getByLabel("Folder", { exact: true });
		await folder.pressSequentially("/work/at");
		await expect(folder.locator("xpath=following::datalist[1]/option")).toHaveCount(2);
		await expect.poll(() => params("projects.complete_path").at(-1)).toEqual({ partial: "/work/at" });
		expect(pageErrors).toEqual([]);
	});
});
