// Runs in the `previews` project: its gateway has emulators enabled with a
// scripted adb (e2e/fixtures/fake-adb.sh) and the desktop preview enabled
// with no allowed app.

const fs = require("node:fs");
const path = require("node:path");
const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

const ADB_LOG = path.resolve(__dirname, "../../../../../target/e2e-runtime-previews-adb.log");

/** A 1×1 GIF, enough for the frame to render. */
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");

function adbLog() {
	return fs.existsSync(ADB_LOG) ? fs.readFileSync(ADB_LOG, "utf8").trim().split("\n").filter(Boolean) : [];
}

test.describe("Emulators pane", () => {
	test.beforeEach(async ({ page }) => {
		fs.rmSync(ADB_LOG, { force: true });
		await openChat(page);
	});

	test("lists the running emulator and the stopped AVDs", async ({ page }) => {
		const response = await page.request.get("/api/emulators/devices");
		const list = await response.json();
		expect(list.enabled).toBe(true);
		expect(list.available).toEqual({ android: true, ios: false, iosInput: false });
		expect(list.devices.map((device) => device.id)).toEqual(["android:emulator-5554", "avd:Small_E2E"]);

		await openPaneFromMenu(page, "Emulators");
		const select = dock(page).getByRole("combobox", { name: "Device", exact: true });
		await expect(select).toHaveValue("android:emulator-5554");
		await expect(select.getByRole("option", { name: "Pixel E2E", exact: true })).toBeEnabled();
		await expect(select.getByRole("option", { name: "Small E2E · stopped", exact: true })).toBeDisabled();
	});

	test("streams the screen and forwards taps, keys and text once in control", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openPaneFromMenu(page, "Emulators");
		const frame = dock(page).getByTestId("device-frame");
		await expect(frame).toBeVisible();
		await expect.poll(() => frame.evaluate((image) => image.naturalWidth)).toBe(90);

		await frame.click();
		expect(adbLog()).toEqual([]);

		await dock(page).getByRole("button", { name: "Take control", exact: true }).click();
		await expect(dock(page).getByRole("status")).toContainText("You are controlling this screen");
		await frame.click();
		await expect.poll(adbLog).toContainEqual(expect.stringMatching(/^input tap (4[0-9]) (7[0-9]|8[0-9])$/));

		await dock(page).getByRole("button", { name: "Back", exact: true }).click();
		await expect.poll(adbLog).toContain("input keyevent 4");

		await frame.press("a");
		await expect.poll(adbLog).toContain("input text 'a'");

		await dock(page).getByRole("button", { name: "Hand back", exact: true }).click();
		const before = adbLog();
		await frame.click();
		// Take control again and send a key: once it is logged, any input the
		// watcher's click had sent would be logged before it.
		await dock(page).getByRole("button", { name: "Take control", exact: true }).click();
		await dock(page).getByRole("button", { name: "Home", exact: true }).click();
		await expect.poll(adbLog).toEqual([...before, "input keyevent 3"]);
		expect(pageErrors).toEqual([]);
	});

	test("shows the next device after a change, not the closed stream of the last one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const device = (id, name) => ({ id, name, platform: "android", state: "booted", canInput: true });
		await page.route("**/api/emulators/devices", (route) =>
			route.fulfill({ json: { enabled: true, devices: [device("a", "Pixel One"), device("b", "Pixel Two")] } }),
		);
		const streams = [];
		await page.routeWebSocket(/\/api\/emulators\/ws/, (socket) => {
			const stream = { socket, closed: false };
			streams.push(stream);
			socket.onClose(() => {
				stream.closed = true;
			});
			socket.send(JSON.stringify({ type: "ready", canControl: true }));
		});
		await openPaneFromMenu(page, "Emulators");
		const frame = dock(page).getByTestId("device-frame");
		await expect.poll(() => streams.length).toBe(1);
		streams[0].socket.send(PIXEL);
		await expect(frame).toBeVisible();

		await dock(page).getByRole("combobox", { name: "Device", exact: true }).selectOption("b");
		await expect.poll(() => streams[0].closed && streams.length).toBe(2);
		await expect(frame).toHaveCount(0);
		await expect(dock(page).getByText("Loading…", { exact: true })).toBeVisible();
		await expect(dock(page).getByRole("button", { name: "Reconnect", exact: true })).toHaveCount(0);
		streams[1].socket.send(PIXEL);
		await expect(frame).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("says in French what each device that cannot be shown waits for", async ({ page }) => {
		const device = (id, name, state) => ({ id, name, platform: "android", state, canInput: true });
		await page.route("**/api/emulators/devices", (route) =>
			route.fulfill({
				json: {
					enabled: true,
					devices: [device("a", "Galaxy S24", "unauthorized"), device("b", "Pixel_9", "booting")],
				},
			}),
		);
		await openPaneFromMenu(page, "Emulators");
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		const rows = page
			.getByTestId("side-dock")
			.getByRole("list", { name: "Appareils", exact: true })
			.getByRole("listitem");
		await expect(rows).toHaveCount(2);
		await expect(rows.first()).toContainText("Galaxy S24");
		await expect(rows.first()).toContainText("Autorisez cet ordinateur sur l’écran de l’appareil.");
		await expect(rows.last()).toContainText("démarrage");
	});

	test("the stream refuses unknown input and odd device ids", async ({ page }) => {
		const replies = await page.evaluate(async () => {
			const open = (device) =>
				new Promise((resolve) => {
					const socket = new WebSocket(`ws://${location.host}/api/emulators/ws?device=${encodeURIComponent(device)}`);
					const messages = [];
					socket.onmessage = (event) => {
						if (typeof event.data !== "string") return;
						const message = JSON.parse(event.data);
						if (message.type === "size") return;
						messages.push(message.type);
						if (message.type === "ready") {
							socket.send(JSON.stringify({ type: "shell", command: "reboot" }));
						}
						if (message.type === "error" || message.type === "unavailable") {
							socket.close();
							resolve(messages);
						}
					};
				});
			return { odd: await open("android:$(reboot)"), shell: await open("android:emulator-5554") };
		});
		expect(replies.odd).toEqual(["unavailable"]);
		expect(replies.shell).toEqual(["ready", "error"]);
		expect(adbLog().some((line) => line.includes("reboot"))).toBe(false);
	});
});

test.describe("Desktop pane", () => {
	test("offers the pane only where supported and lists no window without allowed apps", async ({ page }) => {
		await openChat(page);
		const supported = await page.evaluate(() => Boolean(window.__ANTRE__?.previews?.desktop));
		const response = await page.request.get("/api/desktop/windows");
		if (!supported) {
			if (response.ok()) expect((await response.json()).enabled).toBe(false);
			return;
		}
		expect(await response.json()).toMatchObject({ enabled: true, input: false, windows: [] });
		await openPaneFromMenu(page, "Desktop");
		await expect(dock(page).getByText("No window of an allowed app is open", { exact: true })).toBeVisible();
		const setup = dock(page).getByText("tools.desktop.apps", { exact: true });
		await expect(setup).toBeHidden();
		await dock(page).getByText("Allowed apps and permissions", { exact: true }).click();
		await expect(setup).toBeVisible();
	});
});
