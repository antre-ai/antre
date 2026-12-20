const fs = require("node:fs");
const path = require("node:path");
const { mockRpcs } = require("../account-mocks");
const { expect, test } = require("../base-test");
const { expectRpcOk, sendRpcFromPage, watchPageErrors } = require("../helpers");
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

	for (const { screen, width } of [
		{ screen: "a desktop", width: 1280 },
		{ screen: "a phone", width: 390 },
	]) {
		test(`leads to the projects when the session has none, on ${screen}`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			project = await bindProject(page, { "README.md": "# Panes\n" });
			await expectRpcOk(page, "sessions.patch", { key: "main", projectId: "" });
			await page.reload();
			await openChat(page);
			await page.setViewportSize({ width, height: 800 });
			await openPaneFromMenu(page, "Files");
			await expect(dock(page).getByText("This session has no project", { exact: true })).toBeVisible();
			await dock(page).getByRole("button", { name: "Choose a project", exact: true }).click();

			// The list of the toolbar; on a phone the dock leaves it the screen, and comes back after the choice.
			await page.getByText("E2E panes", { exact: true }).click();
			const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
			await expect(tree.getByRole("button", { name: "README.md", exact: true })).toBeVisible();
			expect(pageErrors).toEqual([]);
		});
	}

	test("names the session in French when it has no project", async ({ page }) => {
		await openPaneFromMenu(page, "Files");
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		const panes = page.getByRole("complementary", { name: "Volets à côté de la session", exact: true });
		await expect(panes.getByText("Cette session n’a pas de projet", { exact: true })).toBeVisible();
	});

	test("shows the actions of a file behind a button, and gives the phone its message back", async ({ page }) => {
		project = await bindProject(page, { "README.md": "# Panes\n" });
		await page.setViewportSize({ width: 390, height: 800 });
		await openPaneFromMenu(page, "Files");
		await dock(page).getByRole("button", { name: "Actions for README.md", exact: true }).click();
		await expect(page.getByRole("menuitem")).toHaveText(["Mention in the message", "Copy the path"]);
		await page.getByRole("menuitem", { name: "Mention in the message", exact: true }).click();
		await expect(dock(page)).toHaveCount(0);
		await expect(page.locator("#chatInput")).toHaveValue("@README.md");
		await page.locator("#chatInput").fill("");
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
		await expect(tree.getByRole("button", { name: /^(?!Actions for)/ })).toHaveText(["src", "README.md"]);
		await expect(dock(page).getByText(project.directory, { exact: true })).toBeVisible();

		await tree.getByRole("button", { name: "src", exact: true }).click();
		await expect(tree.getByRole("button", { name: "src", exact: true })).toHaveAttribute("aria-expanded", "true");
		await tree.getByRole("button", { name: "main.rs", exact: true }).click();
		const viewer = page.getByTestId("file-viewer");
		await expect(viewer).toContainText('println!("hi");');
		// Without the colours of the page, a line says which one is shown.
		await page.emulateMedia({ forcedColors: "active" });
		await expect(tree.getByRole("listitem").filter({ hasText: "main.rs" }).last().locator(".side-row")).toHaveCSS(
			"outline-style",
			"solid",
		);
		await page.emulateMedia({ forcedColors: null });
		await expect(viewer.getByTestId("file-source").locator("span[style]").first()).toBeVisible();

		await tree.getByRole("button", { name: "README.md", exact: true }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Mention in the message", exact: true }).click();
		await expect(page.locator("#chatInput")).toHaveValue("@README.md");
		await page.locator("#chatInput").fill("");
		expect(pageErrors).toEqual([]);
	});

	test("reads the open folders again on Refresh and at the end of a turn", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		project = await bindProject(page, { "src/main.rs": "fn main() {}\n", "README.md": "# Panes\n" });
		await openPaneFromMenu(page, "Files");
		const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
		const file = (name) => tree.getByRole("button", { name, exact: true });
		await file("src").click();
		await expect(file("main.rs")).toBeVisible();

		fs.writeFileSync(path.join(project.directory, "src/lib.rs"), "");
		await dock(page).getByRole("button", { name: "Refresh", exact: true }).click();
		await expect(file("lib.rs")).toBeVisible();
		await expect(file("src")).toHaveAttribute("aria-expanded", "true");

		fs.rmSync(path.join(project.directory, "src"), { recursive: true });
		fs.writeFileSync(path.join(project.directory, "NOTES.md"), "");
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { sessionKey: "main", state: "final", text: "Done.", messageIndex: 999_990 },
		});
		await expect(file("NOTES.md")).toBeVisible();
		await expect(file("src")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("gives the focus back to the tree when a file closes", async ({ page }) => {
		project = await bindProject(page, { "src/main.rs": "fn main() {}\n", "README.md": "# Panes\n" });
		await openPaneFromMenu(page, "Files");
		const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
		const folder = tree.getByRole("button", { name: "src", exact: true });
		const file = tree.getByRole("button", { name: "main.rs", exact: true });
		const close = page.getByTestId("file-viewer").getByRole("button", { name: "Close the file", exact: true });
		await folder.click();
		await file.click();
		await close.press("Enter");
		await expect(file).toBeFocused();

		// A folded folder no longer shows the row of the file.
		await file.click();
		await folder.click();
		await expect(file).toHaveCount(0);
		await close.press("Enter");
		await expect(folder).toBeFocused();
	});

	test("shows the files once the project can be read again", async ({ page }) => {
		let readable = false;
		const entries = [{ name: "README.md", kind: "file", path: "README.md", sizeBytes: 1 }];
		const rpc = await mockRpcs(page, {
			"workspace.list": () => (readable ? { root: "/work/app", entries } : { __error: "The folder cannot be read." }),
		});
		await page.reload();
		await openChat(page);
		await openPaneFromMenu(page, "Files");
		await expect(dock(page).getByRole("alert")).toBeVisible();

		readable = true;
		rpc.emit("session", { kind: "patched", sessionKey: "main", version: 9 });
		const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
		await expect(tree.getByRole("button", { name: "README.md", exact: true })).toBeVisible();
		await expect(dock(page).getByRole("alert")).toHaveCount(0);
	});

	test("shows each file the way its type reads best", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const png = Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
			"base64",
		);
		project = await bindProject(page, {
			"notes.md": "# Release notes\n\n- first item\n",
			"page.html": "<h1>Static page</h1><script>window.parent.document.title = 'pwned'</script>",
			"pixel.png": png,
			"report.pdf": "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
		});
		await openPaneFromMenu(page, "Files");
		const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
		const viewer = page.getByTestId("file-viewer");

		await tree.getByRole("button", { name: "notes.md", exact: true }).click();
		await expect(viewer.getByRole("heading", { name: "Release notes", exact: true })).toBeVisible();
		await viewer.getByRole("radio", { name: "Source", exact: true }).click();
		await expect(viewer.getByTestId("file-source")).toContainText("# Release notes");
		await viewer.getByRole("radio", { name: "Preview", exact: true }).click();
		await expect(viewer.getByRole("heading", { name: "Release notes", exact: true })).toBeVisible();

		await tree.getByRole("button", { name: "page.html", exact: true }).click();
		const frame = viewer.locator("iframe");
		await expect(frame).toHaveAttribute("sandbox", "");
		await expect(page.frameLocator('[data-testid="file-viewer"] iframe').getByText("Static page")).toBeVisible();
		expect(await page.title()).not.toBe("pwned");

		await tree.getByRole("button", { name: "pixel.png", exact: true }).click();
		const image = viewer.getByRole("img", { name: "pixel.png", exact: true });
		await expect(image).toHaveAttribute("src", /^blob:/);
		await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(1);

		await tree.getByRole("button", { name: "report.pdf", exact: true }).click();
		await expect(viewer.locator("iframe")).toHaveAttribute("src", /^blob:/);
		await expect(viewer.getByTestId("file-source")).toHaveCount(0);

		// Any file downloads, a page included, as opaque bytes.
		await tree.getByRole("button", { name: "page.html", exact: true }).click();
		const download = viewer.getByRole("link", { name: "Download the file", exact: true });
		await expect(download).toHaveAttribute("download", "page.html");
		const href = await download.getAttribute("href");
		const served = await page.evaluate(async (url) => {
			const response = await fetch(url);
			return {
				status: response.status,
				type: response.headers.get("content-type"),
				disposition: response.headers.get("content-disposition"),
			};
		}, href);
		expect(served).toEqual({ status: 200, type: "application/octet-stream", disposition: "attachment" });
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
