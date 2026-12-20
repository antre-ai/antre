const { expect, test } = require("../base-test");
const {
	createSession,
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

function activeSessionKey(page) {
	return page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
}

function sessionRow(page, key) {
	return page.locator(`#sessionList .session-item[data-session-key="${key}"]`);
}

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

test.describe("Context menus", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("right-clicking a session row opens its menu; pin moves it first", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createSession(page);
		const key = await activeSessionKey(page);
		const row = sessionRow(page, key);
		await expect(row).toBeVisible();
		await row.click({ button: "right" });
		const menu = page.getByRole("menu");
		await expect(menu).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "Rename", exact: true })).toBeEnabled();
		await expect(menu.getByRole("menuitem", { name: "Delete", exact: true })).toBeVisible();
		await menu.getByRole("menuitem", { name: "Pin", exact: true }).click();
		await expect(menu).toHaveCount(0);
		await expect(page.locator("#sessionList .session-item").first()).toHaveAttribute("data-session-key", key);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Unpin", exact: true }).click();
		expect(pageErrors).toEqual([]);
	});

	test("a row shows its … button only on hover, in place of the time", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const row = sessionRow(page, "main");
		const button = row.getByRole("button", { name: /^Actions for / });
		const time = row.locator(".session-time");
		const style = (locator, property) =>
			locator.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
		const opacity = (locator) =>
			locator.evaluate((el) => {
				let seen = 1;
				for (let node = el; node; node = node.parentElement) seen *= Number(getComputedStyle(node).opacity);
				return seen;
			});

		await page.mouse.move(0, 0);
		await expect.poll(() => opacity(button)).toBe(0);
		await expect.poll(() => style(time, "visibility")).toBe("visible");

		await row.hover();
		await expect.poll(() => opacity(button)).toBe(1);
		await expect.poll(() => style(time, "visibility")).toBe("hidden");
		const rowBox = await row.boundingBox();
		const buttonBox = await button.boundingBox();
		expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
		expect(pageErrors).toEqual([]);
	});

	test("the row's … button works from the keyboard", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const button = sessionRow(page, "main").getByRole("button", { name: /^Actions for / });
		await button.focus();
		await page.keyboard.press("Enter");
		const menu = page.getByRole("menu");
		await expect(menu).toBeVisible();
		// "Rename" is disabled for the main session, so focus starts on "Pin".
		await expect(menu.getByRole("menuitem", { name: "Pin", exact: true })).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await expect(menu.getByRole("menuitem", { name: "Move to a project\u2026", exact: true })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);
		await expect(button).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("rename from the menu edits the name in place", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createSession(page);
		const key = await activeSessionKey(page);
		const row = sessionRow(page, key);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
		const input = row.getByRole("textbox", { name: "Session name" });
		await expect(input).toBeFocused();
		await input.fill("Renamed from menu");
		await input.press("Enter");
		await expect(row.locator("[data-label-text]")).toHaveText("Renamed from menu");
		expect(pageErrors).toEqual([]);
	});

	test("delete hides the session at once and Undo brings it back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createSession(page);
		const key = await activeSessionKey(page);
		const row = sessionRow(page, key);
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		await expect(row).toHaveCount(0);
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		await expect(row).toBeVisible();
		const listed = await page.evaluate(async (k) => {
			const res = await window.__antre_modules.helpers.sendRpc("sessions.list", {});
			return JSON.stringify(res?.payload || "").includes(k);
		}, key);
		expect(listed).toBe(true);
		expect(pageErrors).toEqual([]);
	});

	test("a session is deleted when its toast leaves, so Undo works as long as it shows", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await createSession(page);
		const key = await activeSessionKey(page);
		const row = sessionRow(page, key);
		const deleteFromMenu = async () => {
			await row.click({ button: "right" });
			await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
			await expect(row).toHaveCount(0);
		};
		await page.evaluate(() => {
			const socket = window.__antre_modules.state.ws;
			const send = socket.send.bind(socket);
			window.__deletedSessions = [];
			socket.send = (text) => {
				const { method, params } = JSON.parse(text);
				if (method === "sessions.delete") window.__deletedSessions.push(params.key);
				send(text);
			};
		});
		const deleted = () => page.evaluate(() => window.__deletedSessions);
		await page.clock.install();

		await deleteFromMenu();
		await page.getByTestId("toast").hover();
		await page.clock.runFor(20_000);
		expect(await deleted()).toEqual([]);
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		await expect(row).toBeVisible();
		expect(await activeSessionKey(page)).toBe(key);

		await deleteFromMenu();
		await page.mouse.move(5, 5);
		await page.clock.runFor(11_000);
		await expect(page.getByTestId("toast")).toHaveCount(0);
		expect(await deleted()).toEqual([key]);
		await expect(row).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("replies and tool cards have their own menus", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await chatEvent(page, {
			state: "tool_call_start",
			runId: "run-menus",
			toolCallId: "m1",
			toolName: "exec",
			arguments: { command: "ls -la" },
		});
		await chatEvent(page, {
			state: "tool_call_end",
			runId: "run-menus",
			toolCallId: "m1",
			toolName: "exec",
			success: true,
			result: { stdout: "total 0", stderr: "", exit_code: 0 },
		});
		await chatEvent(page, { state: "final", runId: "run-menus", text: "Listed.", messageIndex: 993001 });

		await page.locator("#messages .msg.assistant").filter({ hasText: "Listed." }).click({ button: "right" });
		const menu = page.getByRole("menu", { name: "Reply" });
		await expect(menu.getByRole("menuitem", { name: "Copy as Markdown", exact: true })).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "Regenerate", exact: true })).toBeEnabled();
		await page.keyboard.press("Escape");

		// Tool rows have no menu button; the menu opens on right-click and long-press.
		await page.locator("#tool-run-menus-m1").click({ button: "right" });
		await expect(page.getByRole("menuitem", { name: "Copy command", exact: true })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Copy output", exact: true })).toBeEnabled();
		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("the chat title menu holds the session and page actions", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.getByRole("button", { name: /^Session actions: / }).click();
		const menu = page.getByRole("menu");
		await expect(menu.getByRole("menuitem", { name: "Save as Markdown", exact: true })).toBeVisible();
		await menu.getByRole("menuitem", { name: "Context details", exact: true }).click();
		const debug = page.locator("#debugModal");
		await expect(debug).toBeVisible();
		await debug.getByRole("button", { name: "Close", exact: true }).click();
		await expect(debug).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the account row opens one menu with settings, the theme and links", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(page.locator(".app-sidebar-footer").getByRole("button")).toHaveCount(1);
		await page.getByRole("button", { name: "Settings and account", exact: true }).click();
		const menu = page.getByRole("menu");
		await expect(menu.getByRole("menuitem", { name: "Settings", exact: true })).toBeVisible();
		await expect(menu.getByRole("menuitemradio", { name: "Dark theme", exact: true })).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "Command palette", exact: true })).toHaveCount(0);
		// The three themes are all that its page holds.
		await expect(menu.getByRole("menuitem", { name: "Appearance", exact: true })).toHaveCount(0);
		await menu.getByRole("menuitem", { name: "Settings", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/profile$/);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Context menus on touch", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test("a long-press on a message opens a bottom sheet", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
		await chatEvent(page, { state: "final", runId: "run-touch", text: "Hold me.", messageIndex: 993101 });
		const reply = page.locator("#messages .msg.assistant").filter({ hasText: "Hold me." });
		await expect(reply).toBeVisible();
		await reply.evaluate((el) => {
			const rect = el.getBoundingClientRect();
			const touch = new Touch({
				identifier: 1,
				target: el,
				clientX: rect.left + 10,
				clientY: rect.top + 10,
			});
			el.dispatchEvent(new TouchEvent("touchstart", { touches: [touch], changedTouches: [touch], bubbles: true }));
		});
		const sheet = page.getByRole("menu");
		await expect(sheet.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
		await reply.evaluate((el) => {
			el.dispatchEvent(
				new TouchEvent("touchend", { touches: [], changedTouches: [], bubbles: true, cancelable: true }),
			);
		});
		await expect(sheet.getByRole("menuitem", { name: "Copy as Markdown", exact: true })).toBeVisible();
		await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(sheet).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
