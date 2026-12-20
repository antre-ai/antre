const { expect, test } = require("../base-test");
const { expectPageContentMounted, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

test.use({ serviceWorkers: "block" });

test.describe("App shell", () => {
	test("desktop has no top bar and the sidebar collapses to a rail that persists", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 1280, height: 860 });
		await navigateAndWait(page, "/");
		await page.evaluate(() => localStorage.removeItem("antre-sidebar-collapsed"));
		await page.reload();
		await expectPageContentMounted(page);

		await expect(page.locator(".app-topbar")).toBeHidden();
		await expect(page.locator("#chatMenuBtn")).toBeHidden();
		await expect(page.locator(".app-sidebar-brand #titleLink")).toBeVisible();
		await expect(page.locator("#statusDot")).toBeVisible();
		await expect(page.locator("#newSessionBtn .app-new-chat-kbd")).toHaveText(/O$/);

		const collapse = page.getByRole("button", { name: "Collapse sidebar" });
		await collapse.click();
		await expect(page.locator("body")).toHaveClass(/sidebar-collapsed/);
		await expect.poll(async () => (await page.locator("#sessionsPanel").boundingBox())?.width ?? 0).toBeLessThan(80);
		await expect(page.locator("#sessionList")).toBeHidden();
		await expect(page.locator("#newSessionBtn")).toBeVisible();

		await page.reload();
		await expectPageContentMounted(page);
		await expect(page.locator("body")).toHaveClass(/sidebar-collapsed/);

		await page.getByRole("button", { name: "Expand sidebar" }).click();
		await expect(page.locator("body")).not.toHaveClass(/sidebar-collapsed/);
		await expect(page.locator("#sessionList")).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("the sidebar draws its tips, and names its buttons once their labels are hidden", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const tip = page.getByRole("tooltip");
		await page.locator("#statusDot").hover();
		await expect(tip).toHaveText("Connected");
		await page.locator("#memoryInfo").hover();
		await expect(tip).toHaveText("Memory used by Antre · Free memory of this machine");
		// Nothing to add to a label that can be read.
		const search = page.getByRole("button", { name: "Search", exact: true });
		await search.focus();
		await page.keyboard.press("Shift+Tab");
		await expect(page.getByRole("button", { name: "New session", exact: true })).toBeFocused();
		await expect(tip).toHaveCount(0);

		await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
		await page.getByRole("button", { name: "New session", exact: true }).hover();
		await expect(tip).toHaveText("New session");
		await expect(page.locator("#newChatKbd")).toBeHidden();
		await search.hover();
		await expect(tip).toHaveText("Search");
		await page.locator("#titleLink").hover();
		await expect(tip).toHaveText(/^Antre/);
		const account = page.getByRole("button", { name: "Settings and account", exact: true });
		await account.hover();
		await expect(tip).toHaveText("Settings and account");
		await expect(account.locator(".an-i")).toBeHidden();
		await expect(page.locator("#sessionsPanel [title]")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("phone chat has one bar whose menu button opens the drawer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await navigateAndWait(page, "/");

		await expect(page.locator(".app-topbar")).toBeHidden();
		await expect(page.locator(".chat-toolbar #chatMenuBtn")).toBeVisible();
		await expect(page.getByRole("button", { name: "Open sidebar" })).toHaveCount(1);
		await expect(page.locator("#chatInput")).toHaveAttribute("placeholder", "Message, / commands, @ files");
		await expect(page.locator("#sessionsPanel")).not.toHaveClass(/open/);

		await page.getByRole("button", { name: "Open sidebar" }).click();
		await expect(page.locator("#sessionsPanel")).toHaveClass(/open/);
		await expect(page.locator("#newSessionBtn")).toBeVisible();
		await expect(page.getByRole("button", { name: "Settings and account", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Close sidebar" })).toBeVisible();

		await page.locator("#sessionsOverlay").click({ position: { x: 370, y: 400 } });
		await expect(page.locator("#sessionsPanel")).not.toHaveClass(/open/);

		await page.getByRole("button", { name: "Open sidebar" }).click();
		await page.getByRole("button", { name: "Close sidebar" }).click();
		await expect(page.locator("#sessionsPanel")).not.toHaveClass(/open/);

		expect(pageErrors).toEqual([]);
	});

	test("an empty chat starts at its title on a screen too short for the card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 400 });
		await navigateAndWait(page, "/chats/main");

		const card = page.locator("#welcomeCard, #noProvidersCard");
		await expect(card).toBeVisible();
		const thread = page.locator(".chat-messages-empty");
		await expect.poll(() => thread.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true);
		await expect(card.getByRole("heading")).toBeInViewport({ ratio: 1 });

		expect(pageErrors).toEqual([]);
	});

	test("phone settings opens on a full-width section list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await navigateAndWait(page, "/settings/profile");

		await page.getByRole("button", { name: "Back to the list of settings", exact: true }).click();
		const memory = page.getByRole("link", { name: "Memory", exact: true });
		await expect(memory).toBeVisible();
		const box = await memory.boundingBox();
		expect(box?.width ?? 0).toBeGreaterThan(300);
		expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
		await expect(page.locator(".settings-group-label").first()).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("mods settings shows the install form and the registry", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mods");

		await expect(page.getByRole("heading", { name: "Mods", exact: true })).toBeVisible();
		await expect(page.getByLabel("Install from a folder", { exact: true })).toBeVisible();
		await expect(page.getByRole("region", { name: "Registry" })).toBeVisible();
		await expect(page.getByRole("link", { name: "Skills and tools", exact: true })).toHaveAttribute(
			"aria-current",
			"page",
		);
		await expect(page.getByRole("tab", { name: "Mods", exact: true })).toHaveAttribute("aria-selected", "true");

		expect(pageErrors).toEqual([]);
	});

	test("logs and network audit pages have a title", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/logs");
		await expect(page.getByRole("heading", { name: "Logs", exact: true })).toBeVisible();
		await navigateAndWait(page, "/settings/network-audit");
		await expect(page.getByRole("heading", { name: "Network audit", exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("phone command palette opens as a bottom sheet", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await navigateAndWait(page, "/");

		await page.getByRole("button", { name: "Open sidebar" }).click();
		await page.locator("#commandPaletteBtn").click();
		const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
		await expect(palette).toBeVisible();
		await expect(page.locator("#sessionsPanel")).not.toHaveClass(/open/);
		const box = await palette.boundingBox();
		expect(box?.width ?? 0).toBeGreaterThanOrEqual(388);
		expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBeGreaterThanOrEqual(843);
		// The page behind it closes it too.
		await page.mouse.click(195, 120);
		await expect(palette).toBeHidden();

		expect(pageErrors).toEqual([]);
	});
});
