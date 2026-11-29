const { expect, test } = require("../base-test");
const { sendRpcFromPage, watchPageErrors } = require("../helpers");
const { bindProject, dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

test.describe("Files pane", () => {
	let project = null;

	test.beforeEach(async ({ page }) => {
		await openChat(page);
	});

	test.afterEach(async () => {
		await project?.unbind();
		project = null;
	});

	test("asks for a project when the chat has none", async ({ page }) => {
		await openPaneFromMenu(page, "Files");
		await expect(dock(page).getByText("This chat has no project. Pick a project to browse its files.")).toBeVisible();
	});

	test("browses the workspace and shows a file with colors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		project = await bindProject(page, {
			"src/main.rs": 'fn main() {\n    println!("hi");\n}\n',
			"README.md": "# Panes\n",
			".git/HEAD": "ref: refs/heads/main\n",
		});
		await openPaneFromMenu(page, "Files");
		const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
		await expect(tree.getByRole("button")).toHaveText(["src", "README.md"]);
		await expect(dock(page).getByText(project.directory, { exact: true })).toBeVisible();

		await tree.getByRole("button", { name: "src", exact: true }).click();
		await expect(tree.getByRole("button", { name: "src", exact: true })).toHaveAttribute("aria-expanded", "true");
		await tree.getByRole("button", { name: "main.rs", exact: true }).click();
		const viewer = page.getByTestId("file-viewer");
		await expect(viewer).toContainText('println!("hi");');
		await expect(viewer.locator(".side-code__text span[style]").first()).toBeVisible();

		await tree.getByRole("button", { name: "README.md", exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mention in chat", exact: true }).click();
		await expect(page.locator("#chatInput")).toHaveValue("@README.md");
		await page.locator("#chatInput").fill("");
		expect(pageErrors).toEqual([]);
	});

	test("refuses paths outside the workspace", async ({ page }) => {
		project = await bindProject(page, { "a.txt": "a\n" });
		for (const path of ["../a.txt", "/etc/passwd", "src/../a.txt", ".git/HEAD/../../a.txt"]) {
			const response = await sendRpcFromPage(page, "workspace.read", { sessionKey: "main", path });
			expect(response.ok, path).toBe(false);
		}
		const listed = await sendRpcFromPage(page, "workspace.list", { sessionKey: "main", path: ".." });
		expect(listed.ok).toBe(false);
	});
});
