const { expect, test } = require("../base-test");
const {
	expectPageContentMounted,
	expectRpcOk,
	navigateAndWait,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");
const { holdRpc } = require("../mock-rpc");

function palette(page) {
	return page.getByRole("dialog", { name: "Command palette", exact: true });
}

function searchField(page) {
	return palette(page).getByRole("combobox", { name: "Search…", exact: true });
}

/** The option that Enter picks: the search field keeps the focus and points at it. */
async function expectActive(page, option) {
	await expect(option).toBeVisible();
	await expect
		.poll(async () => {
			const id = await option.getAttribute("id");
			return id !== null && id === (await searchField(page).getAttribute("aria-activedescendant"));
		})
		.toBe(true);
	// The only one a screen reader calls selected: nothing is in use in a list of commands.
	await expect(option).toHaveAttribute("aria-selected", "true");
	await expect(palette(page).locator('[role="option"][aria-selected="true"]')).toHaveCount(1);
}

test.describe("Command palette", () => {
	test("opens on Ctrl+K and closes on Escape", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await expect(palette(page)).toHaveCount(0);

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();
		await expect(searchField(page)).toBeVisible();

		await page.keyboard.press("Escape");
		await expect(palette(page)).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("opens on Ctrl+K for non-Mac platforms", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("opens on header button click", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		const btn = page.locator("#commandPaletteBtn");
		await expect(btn).toBeVisible();
		await btn.click();
		await expect(palette(page)).toBeVisible();
		await expect(searchField(page)).toBeFocused();

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("in a narrow window, what is typed goes in the search field", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 720, height: 800 });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await page.keyboard.press("Control+k");
		await expect(searchField(page)).toBeFocused();
		await page.keyboard.type("agents");
		await expect(searchField(page)).toHaveValue("agents");
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/\/settings\/agents$/);
		expect(pageErrors).toEqual([]);
	});

	test.describe("on a tablet", () => {
		test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });

		test("a tap does not raise the keyboard over the list, and a key goes to the field", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			await page.locator("#commandPaletteBtn").tap();
			await expect(palette(page).getByRole("listbox")).toBeFocused();
			await page.keyboard.press("Escape");
			await expect(palette(page)).toHaveCount(0);
			await page.keyboard.press("Control+k");
			await expect(searchField(page)).toBeFocused();
			expect(pageErrors).toEqual([]);
		});
	});

	test("closes on backdrop click", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();

		await page.mouse.click(10, 10);
		await expect(palette(page)).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("toggle: second Ctrl+K closes the palette", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("shows grouped commands by default", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();

		// Should show group headers
		await expect(palette(page).getByRole("group", { name: "Navigation", exact: true })).toBeVisible();
		await expect(palette(page).getByRole("group", { name: "Settings", exact: true })).toBeVisible();
		const actions = palette(page).getByRole("group", { name: "Actions", exact: true });
		await expect(actions).toBeVisible();

		// Should show some commands
		await expect(palette(page).getByRole("option", { name: "Sessions", exact: true })).toBeVisible();
		await expect(actions.getByRole("option", { name: /^New session/ })).toBeVisible();

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("starts with the five sessions used last", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const keys = [];
		for (let index = 0; index < 6; index++) {
			const key = `session:recent-${Date.now()}-${index}`;
			keys.push(key);
			await expectRpcOk(page, "sessions.resolve", { key });
			await expectRpcOk(page, "sessions.patch", { key, label: `Recent ${index}` });
			await expect(page.locator(`#sessionList .session-item[data-session-key="${key}"]`)).toBeVisible();
		}

		await page.keyboard.press("Control+k");
		const recent = palette(page).getByRole("group", { name: "Recent sessions", exact: true }).getByRole("option");
		await expect(recent).toHaveCount(5);
		await expectActive(page, palette(page).getByRole("option").first());
		await expect(recent.first()).toContainText("Recent 5");
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(new RegExp(`/chats/${keys[5].replace(":", "/")}$`));

		for (const key of keys) await expectRpcOk(page, "sessions.delete", { key, force: true });
		expect(pageErrors).toEqual([]);
	});

	test("filters commands by typing", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();

		await searchField(page).fill("prov");

		// Should show Provider-related items
		await expect(palette(page).getByRole("option", { name: "Models and providers", exact: true })).toBeVisible();

		// Navigation items that don't match should be gone
		await expect(palette(page).getByRole("option", { name: "Cron jobs", exact: true })).toHaveCount(0);

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("keeps Ask the agent selected when pending session results arrive", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");
		await page.evaluate(() => {
			window.__paletteSessionSearchId = null;
			const originalSend = WebSocket.prototype.send;
			WebSocket.prototype.send = function (data) {
				try {
					const request = JSON.parse(data);
					if (request?.method === "sessions.search") {
						window.__paletteSessionSearchId = request.id;
						return;
					}
				} catch {
					// Pass non-JSON WebSocket traffic through unchanged.
				}
				return originalSend.call(this, data);
			};
		});

		await page.keyboard.press("Control+k");
		await searchField(page).fill("xyznonexistent");

		const askAgent = page.getByRole("option", { name: /Ask the agent/ });
		await expect(askAgent).toContainText("xyznonexistent");
		await expectActive(page, askAgent);
		await expect.poll(() => page.evaluate(() => window.__paletteSessionSearchId)).not.toBeNull();
		await page.evaluate(async () => {
			const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app module script not found");
			const appUrl = new URL(appScript.src, window.location.origin);
			const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			const state = await import(`${prefix}js/state.js`);
			const id = window.__paletteSessionSearchId;
			const resolver = state.pending?.[id];
			if (typeof resolver !== "function") throw new Error("sessions.search resolver not found");
			delete state.pending[id];
			resolver({
				ok: true,
				payload: [{ sessionKey: "main", label: "Existing session", snippet: "xyznonexistent" }],
			});
		});

		await expect(page.getByRole("option", { name: /Existing session/ })).toBeVisible();
		await expectActive(page, askAgent);
		await page.keyboard.press("Enter");

		await expect(page).toHaveURL(/\/chats\/session\/[0-9a-f-]+$/);
		await expect(page.getByText("xyznonexistent", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("asks the agent in a new session from the fallback", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.evaluate(() => {
			window.__paletteChatSendPayloads = [];
			const originalSend = WebSocket.prototype.send;
			WebSocket.prototype.send = function (data) {
				try {
					const request = JSON.parse(data);
					if (request?.method === "chat.send") {
						window.__paletteChatSendPayloads.push(request.params || {});
						return;
					}
				} catch {
					// Pass non-JSON WebSocket traffic through unchanged.
				}
				return originalSend.call(this, data);
			};
		});

		await page.keyboard.press("Control+k");
		await searchField(page).fill("Plan a weekend in Lisbon");
		await expect(page.getByRole("option", { name: /Ask the agent/ })).toBeVisible();
		await page.keyboard.press("Enter");

		await expect(page.getByText("Plan a weekend in Lisbon", { exact: true })).toBeVisible();
		await expect(page).toHaveURL(/\/chats\/session\/[0-9a-f-]+$/);
		await expect
			.poll(() =>
				page.evaluate(() => {
					const payloads = window.__paletteChatSendPayloads || [];
					return payloads[payloads.length - 1] || null;
				}),
			)
			.toMatchObject({ text: "Plan a weekend in Lisbon" });
		const payload = await page.evaluate(() => window.__paletteChatSendPayloads.at(-1));
		expect(payload._session_key).toMatch(/^session:[0-9a-f-]+$/);
		expect(pageErrors).toEqual([]);
	});

	test("keyword search finds commands", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await searchField(page).fill("docker");

		// "docker" is a keyword for Sandboxes
		await expect(palette(page).getByRole("option", { name: "Sandboxes", exact: true })).toBeVisible();

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("keyboard navigation with ArrowDown/Up and Enter", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();

		// First item should be active by default
		const firstItem = palette(page).getByRole("option").first();
		await expectActive(page, firstItem);

		// Arrow down moves to second item
		await page.keyboard.press("ArrowDown");
		const secondItem = palette(page).getByRole("option").nth(1);
		await expectActive(page, secondItem);

		// Arrow up moves back
		await page.keyboard.press("ArrowUp");
		await expectActive(page, firstItem);

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("Enter on a navigation command navigates to the page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await searchField(page).fill("Skills");

		// Wait for the filtered result to become the active command before pressing Enter.
		await expectActive(page, palette(page).getByRole("option", { name: "Skills", exact: true }));

		await page.keyboard.press("Enter");

		// Palette should close
		await expect(palette(page)).toHaveCount(0);

		// Should open the skills in the settings
		await expect(page).toHaveURL(/\/settings\/skills$/, { timeout: 10_000 });
		await expectPageContentMounted(page);

		expect(pageErrors).toEqual([]);
	});

	test("clicking a command item navigates and closes palette", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await searchField(page).fill("Logs");

		const logsItem = palette(page).getByRole("option", { name: "Logs", exact: true });
		await expect(logsItem).toBeVisible();
		await logsItem.click();

		await expect(palette(page)).toHaveCount(0);
		await expect(page).toHaveURL(/\/logs$|\/settings\/logs$/, { timeout: 10_000 });

		expect(pageErrors).toEqual([]);
	});

	test("mouse hover updates active item", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();

		const thirdItem = palette(page).getByRole("option").nth(2);
		await thirdItem.hover();
		await expectActive(page, thirdItem);

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("resets query and active index when reopened", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		// Open and type a query
		await page.keyboard.press("Control+k");
		await searchField(page).fill("test");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Escape");

		// Reopen — should be reset
		await page.keyboard.press("Control+k");
		await expect(searchField(page)).toHaveValue("");
		const firstItem = palette(page).getByRole("option").first();
		await expectActive(page, firstItem);

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("the search button shows its shortcut on hover only", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		const kbd = page.locator("#cmdPaletteKbd");
		await expect(kbd).toBeHidden();
		await expect(page.locator("#newChatKbd")).toBeHidden();
		await page.locator("#commandPaletteBtn").hover();
		await expect(kbd).toBeVisible();
		await expect(kbd).toHaveText(/^(\u2318K|Ctrl\+K)$/);

		expect(pageErrors).toEqual([]);
	});

	test("outside a Mac the shortcut is written in words of the language", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "Linux x86_64" }));
		await navigateAndWait(page, "/");

		await page.locator("#commandPaletteBtn").hover();
		await expect(page.locator("#cmdPaletteKbd")).toHaveText("Ctrl+K");
		await page.locator("#newSessionBtn").hover();
		await expect(page.locator("#newChatKbd")).toHaveText("Ctrl+Shift+O");

		expect(pageErrors).toEqual([]);
	});

	test("mobile: header kbd badge is hidden", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await navigateAndWait(page, "/");

		const kbd = page.locator("#cmdPaletteKbd");
		await expect(kbd).toBeHidden();

		expect(pageErrors).toEqual([]);
	});

	test("palette has correct ARIA roles", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/");

		await page.keyboard.press("Control+k");
		await expect(palette(page)).toBeVisible();

		await expect(palette(page)).toHaveAttribute("aria-modal", "true");
		await expect(palette(page).getByRole("listbox", { name: "Command palette", exact: true })).toBeVisible();
		await expect(palette(page).getByRole("option").first()).toBeVisible();

		await page.keyboard.press("Escape");
		expect(pageErrors).toEqual([]);
	});

	test("finds a session by its name, without its accents, and opens it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const key = `session:palette-${Date.now()}`;
		await expectRpcOk(page, "sessions.resolve", { key });
		await expectRpcOk(page, "sessions.patch", { key, label: "Réparer l’évier de la cuisine" });
		await expect(page.locator(`#sessionList .session-item[data-session-key="${key}"]`)).toBeVisible();

		await page.keyboard.press("Control+k");
		await searchField(page).fill("evier cuisine");
		const found = palette(page)
			.getByRole("group", { name: "Sessions", exact: true })
			.getByRole("option", { name: /^Réparer l’évier de la cuisine/ });
		await expectActive(page, found);
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(new RegExp(`/chats/${key.replace(":", "/")}$`));

		await expectRpcOk(page, "sessions.delete", { key, force: true });
		expect(pageErrors).toEqual([]);
	});

	test("lists every entry of the settings menu, under the same names", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const names = [];
		for (const category of await page.locator("a[data-sections]").all()) {
			const isSeveral = (await category.getAttribute("data-sections")).includes(" ");
			if (isSeveral) await category.click();
			const entries = isSeveral ? page.locator('[id^="settings-tab-"]') : category;
			names.push(...(await entries.allTextContents()).map((name) => name.trim()));
		}
		expect(names.length).toBeGreaterThan(25);

		await page.keyboard.press("Control+k");
		const settings = palette(page).getByRole("group", { name: "Settings", exact: true });
		await expect(settings.getByRole("option")).toHaveText(names);
		expect(pageErrors).toEqual([]);
	});

	test("finds a page by another word for it, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/chats/main");
		await page.keyboard.press("Control+k");
		const dialog = page.getByRole("dialog", { name: "Palette de commandes", exact: true });
		const field = dialog.getByRole("combobox");
		for (const [query, name] of [
			["thème", "Apparence"],
			["theme", "Apparence"],
			["mot de passe", "Authentification"],
		]) {
			await field.fill(query);
			await expect(dialog.getByRole("option", { name, exact: true })).toBeVisible();
		}
		expect(pageErrors).toEqual([]);
	});

	test("says that it searches the messages, then shows what it found last", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const search = await holdRpc(page, "sessions.search");
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await page.keyboard.press("Control+k");
		await searchField(page).fill("quasar");
		await expect(palette(page).getByRole("status")).toContainText("Searching the messages");
		await search.answer([{ sessionKey: "main", label: "Main", snippet: "the word quasar is here", messageIndex: 0 }]);
		const messages = palette(page).getByRole("group", { name: "In messages", exact: true });
		await expect(messages.getByRole("option")).toContainText("the word quasar is here");
		await expect(palette(page).getByRole("status")).not.toContainText("Searching the messages");
		await expect(palette(page).getByRole("option").last()).toContainText("quasar is here");
		expect(pageErrors).toEqual([]);
	});

	test("a phone shows its title and a button that closes it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await navigateAndWait(page, "/chats/main");
		await page.getByRole("button", { name: "Open sidebar" }).click();
		await page.locator("#commandPaletteBtn").click();
		await expect(palette(page)).toContainText("Command palette");
		await palette(page).getByRole("button", { name: "Close", exact: true }).click();
		await expect(palette(page)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
