const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { bindProject, dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

async function closeTerminals(page) {
	await page.evaluate(async () => {
		const response = await fetch("/api/terminal/session/tabs?session=main");
		const body = await response.json();
		for (const tab of body.tabs ?? []) {
			await fetch(`/api/terminal/session/tabs?session=main&tab=${tab.id}`, { method: "DELETE" });
		}
	});
}

test.describe("Terminal pane", () => {
	let project = null;

	test.beforeEach(async ({ page }) => {
		await openChat(page);
		await closeTerminals(page);
		project = await bindProject(page, { "marker.txt": "terminal-pane\n" });
	});

	test.afterEach(async ({ page }) => {
		await closeTerminals(page);
		await project?.unbind();
		project = null;
	});

	test("opens a shell in the session's project and keeps it across reopen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Terminal");
		const terminal = page.getByTestId("session-terminal");
		await expect(terminal.locator(".xterm-rows")).toBeVisible();
		await expect(dock(page).getByText(project.directory, { exact: true })).toBeVisible();

		await terminal.click();
		await page.keyboard.type("cat marker.txt; echo done-$((6*7))\n");
		await expect(terminal.locator(".xterm-rows")).toContainText("terminal-pane");
		await expect(terminal.locator(".xterm-rows")).toContainText("done-42");

		await dock(page).getByRole("button", { name: "Close Terminal", exact: true }).click();
		await openPaneFromMenu(page, "Terminal");
		await expect(page.getByTestId("session-terminal").locator(".xterm-rows")).toContainText("done-42");
		expect(pageErrors).toEqual([]);
	});

	test("sends recent output to the composer", async ({ page }) => {
		await openPaneFromMenu(page, "Terminal");
		const terminal = page.getByTestId("session-terminal");
		await expect(terminal.locator(".xterm-rows")).toBeVisible();
		await terminal.click();
		await page.keyboard.type("echo for-the-agent\n");
		await expect(terminal.locator(".xterm-rows")).toContainText("for-the-agent", { useInnerText: true });
		await terminal.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Send output to chat", exact: true }).click();
		await expect(page.locator("#chatInput")).toHaveValue(/Output from my terminal[\s\S]*for-the-agent/);
		await page.locator("#chatInput").fill("");
	});

	test("opens and closes extra terminals", async ({ page }) => {
		await openPaneFromMenu(page, "Terminal");
		const tabs = dock(page).getByRole("tablist", { name: "Terminals", exact: true }).getByRole("tab");
		await expect(tabs).toHaveCount(1);
		await dock(page).getByRole("button", { name: "New terminal", exact: true }).click();
		await expect(tabs).toHaveCount(2);
		await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
		const second = await tabs.nth(1).textContent();
		await dock(page)
			.getByRole("button", { name: `Close terminal ${second}`, exact: true })
			.click();
		await expect(tabs).toHaveCount(1);
		const listed = await page.evaluate(() =>
			fetch("/api/terminal/session/tabs?session=main").then((response) => response.json()),
		);
		expect(listed.tabs).toHaveLength(1);
	});
});
