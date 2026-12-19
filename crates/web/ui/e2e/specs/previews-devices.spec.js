// Runs in the `previews` project: its gateway has emulators enabled with a
// scripted adb (e2e/fixtures/fake-adb.sh) and the desktop preview enabled
// with no allowed app.

const fs = require("node:fs");
const path = require("node:path");
const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

const ADB_LOG = path.resolve(__dirname, "../../../../../target/e2e-runtime-previews-adb.log");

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
