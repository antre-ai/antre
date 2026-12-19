const path = require("node:path");
const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

// The e2e folder itself is the project: its files are known and stable.
const PROJECT_DIR = path.resolve(__dirname, "..");
const PROJECT_ID = "e2e-file-mentions";

test.describe("@file mentions", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		const now = Date.now();
		await expectRpcOk(page, "projects.upsert", {
			id: PROJECT_ID,
			label: "E2E mentions",
			directory: PROJECT_DIR,
			created_at: now,
			updated_at: now,
		});
		await expectRpcOk(page, "sessions.patch", { key: "main", projectId: PROJECT_ID });
		await page.evaluate((id) => {
			const session = window.__antre_stores.sessionStore.getByKey("main");
			if (session) session.projectId = id;
		}, PROJECT_ID);
	});

	test.afterEach(async ({ page }) => {
		await expectRpcOk(page, "sessions.patch", { key: "main", projectId: "" });
		await expectRpcOk(page, "projects.delete", { id: PROJECT_ID });
	});

	test("typing @ lists project files and Enter inserts the path", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const input = page.locator("#chatInput");
		await input.fill("");
		await input.pressSequentially("look at @helpe");
		const menu = page.getByRole("listbox", { name: "Files" });
		await expect(menu).toBeVisible();
		await expect(menu.getByRole("option").first()).toContainText("helpers.js");
		await page.keyboard.press("Enter");
		await expect(input).toHaveValue("look at @helpers.js ");
		await expect(menu).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a mention that matches nothing says so, and Enter still sends", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const input = page.locator("#chatInput");
		await input.fill("");
		await input.pressSequentially("@no-such-file");
		const menu = page.getByTestId("file-mentions");
		await expect(menu.getByText("No file matches", { exact: true })).toBeVisible();
		await page.keyboard.press("Enter");
		await expect(input).toHaveValue("");
		await expect(menu).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("without a project, @ offers to choose one and then lists its files", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "sessions.patch", { key: "main", projectId: "" });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expect(page.locator("#projectComboBtn")).toContainText("No project");
		const input = page.locator("#chatInput");
		await input.pressSequentially("look at @");
		const projects = page.getByRole("listbox", { name: "Choose a project to mention its files", exact: true });
		await expect(projects).toBeVisible();
		// Nothing is highlighted: Enter would send the text.
		await expect(input).not.toHaveAttribute("aria-activedescendant", /./);

		await input.pressSequentially("bob");
		await expect(projects).toHaveCount(0);
		for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
		await projects.getByRole("option", { name: "E2E mentions", exact: true }).click();
		await expect(page.locator("#projectComboBtn")).toContainText("E2E mentions");
		await input.pressSequentially("helpe");
		const files = page.getByRole("listbox", { name: "Files", exact: true });
		await expect(files.getByRole("option").first()).toContainText("helpers.js");
		await page.keyboard.press("Enter");
		await expect(input).toHaveValue("look at @helpers.js ");
		expect(pageErrors).toEqual([]);
	});

	test("Escape closes the menu without changing the text", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const input = page.locator("#chatInput");
		await input.fill("");
		await input.pressSequentially("@base-te");
		const menu = page.getByRole("listbox", { name: "Files" });
		await expect(menu).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);
		await expect(input).toHaveValue("@base-te");
		expect(pageErrors).toEqual([]);
	});
});
