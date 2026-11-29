const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

test.describe("Browser pane", () => {
	test.beforeEach(async ({ page }) => {
		await openChat(page);
	});

	test("waits for the agent's browser without offering control", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Browser");
		await expect(
			dock(page).getByText(
				/The agent has no browser open in this chat yet\.|Browser support is turned off on this server\./,
			),
		).toBeVisible();
		await expect(dock(page).getByRole("button", { name: "Back", exact: true })).toBeDisabled();
		await expect(dock(page).getByRole("button", { name: "Reload", exact: true })).toBeDisabled();
		await expect(dock(page).getByRole("textbox", { name: "Address", exact: true })).toHaveAttribute("readonly", "");
		await expect(dock(page).getByRole("button", { name: "Take control", exact: true })).toHaveCount(0);
		await expect(page.getByTestId("browser-frame")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("live views and session terminals refuse cross-origin sockets", async ({ page }) => {
		const origin = new URL(page.url()).origin;
		const headers = {
			Origin: "https://evil.example",
			Connection: "Upgrade",
			Upgrade: "websocket",
			"Sec-WebSocket-Version": "13",
			"Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
		};
		for (const path of ["/api/browser/view/ws?session=main", "/api/terminal/session/ws?session=main&tab=x"]) {
			const response = await page.request.get(`${origin}${path}`, { headers });
			expect(response.status(), path).toBe(403);
		}
	});
});
