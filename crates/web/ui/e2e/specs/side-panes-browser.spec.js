const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

/** A 1×1 GIF, enough for the frame to render. */
const PIXEL = "R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";

test.describe("Browser pane", () => {
	test.beforeEach(async ({ page }) => {
		await openChat(page);
	});

	test("waits for the agent's browser without offering control", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Browser");
		await expect(
			dock(page).getByText(
				/The agent has no browser open in this session yet\.|The agent's browser is turned off in Antre\./,
			),
		).toBeVisible();
		await expect(dock(page).getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
		await expect(dock(page).getByRole("button", { name: "Reload", exact: true })).toHaveCount(0);
		await expect(dock(page).getByRole("textbox", { name: "Address", exact: true })).toHaveCount(0);
		await expect(dock(page).getByRole("button", { name: "Take control", exact: true })).toHaveCount(0);
		await expect(page.getByTestId("browser-frame")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("taking control pauses the agent until it is handed back or the pane closes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const received = [];
		let closed = false;
		// No Chrome runs in E2E: stand in for the live view's server.
		await page.routeWebSocket(/\/api\/browser\/view\/ws/, (socket) => {
			socket.onMessage((raw) => {
				const message = JSON.parse(String(raw));
				received.push(message.type);
				if (message.type === "take_control") socket.send(JSON.stringify({ type: "control", held: true }));
				if (message.type === "release_control") socket.send(JSON.stringify({ type: "control", held: false }));
			});
			socket.onClose(() => {
				closed = true;
			});
			socket.send(JSON.stringify({ type: "ready", canControl: true }));
			socket.send(
				JSON.stringify({
					type: "location",
					url: "https://example.com/",
					title: "Example",
					canGoBack: false,
					canGoForward: false,
				}),
			);
			socket.send(JSON.stringify({ type: "frame", data: PIXEL, deviceWidth: 800, deviceHeight: 600 }));
		});
		await openPaneFromMenu(page, "Browser");
		await expect(page.getByTestId("browser-frame")).toBeVisible();
		// Watching shows where the agent is; the field and its buttons come with the control.
		const address = dock(page).getByRole("textbox", { name: "Address", exact: true });
		const shown = dock(page).getByText("https://example.com/", { exact: true });
		await expect(shown).toBeVisible();
		await expect(address).toHaveCount(0);
		await expect(dock(page).getByRole("button", { name: "Reload", exact: true })).toHaveCount(0);

		await dock(page).getByRole("button", { name: "Take control", exact: true }).click();
		const handBack = dock(page).getByRole("button", { name: "Hand back", exact: true });
		await expect(handBack).toBeFocused();
		await expect(handBack).toHaveAttribute("aria-pressed", "true");
		await expect(dock(page).getByRole("status")).toContainText("wait until you hand it back");
		await expect(address).toHaveValue("https://example.com/");
		await expect(address).toBeEditable();
		await expect(dock(page).getByRole("button", { name: "Back", exact: true })).toBeDisabled();
		await expect(dock(page).getByRole("button", { name: "Reload", exact: true })).toBeEnabled();
		await page.getByTestId("browser-frame").click();
		await expect.poll(() => received).toContain("input");

		await handBack.click();
		await expect(dock(page).getByRole("button", { name: "Take control", exact: true })).toBeVisible();
		await expect(address).toHaveCount(0);
		await expect(shown).toBeVisible();
		expect(received.filter((type) => type.endsWith("_control"))).toEqual(["take_control", "release_control"]);

		await dock(page).getByRole("button", { name: "Take control", exact: true }).click();
		await expect(handBack).toBeVisible();
		await dock(page).getByRole("button", { name: "Close Browser", exact: true }).click();
		await expect.poll(() => closed).toBe(true);
		expect(pageErrors).toEqual([]);
	});

	test("reconnects a view whose connection was lost", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let connections = 0;
		await page.routeWebSocket(/\/api\/browser\/view\/ws/, (socket) => {
			connections += 1;
			if (connections === 1) {
				socket.close();
				return;
			}
			socket.send(JSON.stringify({ type: "ready", canControl: false }));
			socket.send(JSON.stringify({ type: "frame", data: PIXEL, deviceWidth: 800, deviceHeight: 600 }));
		});
		await openPaneFromMenu(page, "Browser");
		await expect(dock(page).getByText("The live view is disconnected", { exact: true })).toBeVisible();
		await dock(page).getByRole("button", { name: "Reconnect", exact: true }).click();
		await expect(page.getByTestId("browser-frame")).toBeVisible();
		await expect(dock(page).getByRole("button", { name: "Reconnect", exact: true })).toHaveCount(0);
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
