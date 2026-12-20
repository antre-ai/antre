const path = require("node:path");
const { mockRpcs } = require("../account-mocks");
const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	rowButton,
	sendRpcFromPage,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");
const { openChat, openPaneFromMenu } = require("../side-panes-helpers");
const { holdRpc } = require("../mock-rpc");
const { chooseRowAction } = require("../row-menu");

const DEMO_DIR = path.resolve(__dirname, "../fixtures/mods/ui-demo");
const ADDON_DIR = path.resolve(__dirname, "../fixtures/mods/ui-addon");
const DEMO = "acme.ui-demo";
const ADDON = "acme.ui-addon";

async function cleanUp(page) {
	await sendRpcFromPage(page, "mods.uninstall", { id: ADDON });
	await sendRpcFromPage(page, "mods.uninstall", { id: DEMO });
}

function card(page, id) {
	return page.getByTestId("mod").and(page.locator(`[data-mod-id="${id}"]`));
}

/** Opens the pane of a mod whose view is `node`. */
async function openMockedPanel(page, node) {
	const panels = [{ id: "main", title: "Rows", icon: "list" }];
	await mockRpcs(page, {
		"mods.ui": { mods: [{ id: DEMO, name: "Kit", panels, status: [], commands: [], hasSettings: false }] },
		"mods.render": { view: { type: "stack", children: [node] } },
	});
	await openChat(page);
	await openPaneFromMenu(page, "Rows · Kit");
	return page.locator('.mod-surface[data-surface="panel.main"]');
}

test.describe("App-drawn mod UI", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/settings/mods");
		await waitForWsConnected(page);
		await cleanUp(page);
	});

	test.afterEach(async ({ page }) => {
		await cleanUp(page);
	});

	test("install, review, partial grant, settings, panel, status and palette", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await page.getByLabel("Install from a folder", { exact: true }).fill(DEMO_DIR);
		await page.getByRole("button", { name: "Install", exact: true }).click();

		const demo = card(page, DEMO);
		await expect(demo.getByText("Needs approval", { exact: true })).toBeVisible();
		const review = demo.getByRole("group", { name: "Permissions for UI demo" });
		await expect(review).toBeVisible();
		for (const capability of ["ui:pane", "ui:status", "ui:palette", "ui:settings", "ui:notify"]) {
			await expect(review.locator(`[data-capability="${capability}"]`)).toHaveAttribute("data-risk", "low");
		}
		await expect(review.getByText("Show items in the status strip", { exact: true })).toBeVisible();

		await review.getByRole("checkbox", { name: "Allow ui:notify" }).uncheck();
		await review.getByRole("button", { name: "Approve the ticked ones and enable", exact: true }).click();
		await expect(demo.getByText("Enabled", { exact: true })).toBeVisible();
		await expect(
			demo.getByText("Not loaded: notifications. The permission “ui:notify” was refused.", { exact: true }),
		).toBeVisible();
		await expect(demo.getByRole("switch", { name: "Enable UI demo" })).toBeChecked();
		// The review does not open again once it is answered, and the keyboard goes on from its button.
		await expect(review).toHaveCount(0);
		await expect(rowButton(demo, "Permissions")).toBeFocused();

		await rowButton(demo, "Settings").click();
		const settings = demo.getByRole("form", { name: "UI demo settings" });
		const greeting = settings.getByLabel("Greeting", { exact: true });
		await expect(greeting).toHaveValue("world");
		await greeting.fill("Ada");
		await settings.getByRole("button", { name: "Save", exact: true }).click();
		await expect(settings.getByRole("button", { name: "Saved", exact: true })).toBeVisible();

		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const strip = page.locator("#modStatusMount");
		await expect(strip.locator(".mod-status-item", { hasText: "Board" })).toBeVisible();
		await expect(strip.getByText("live", { exact: true })).toBeVisible();

		// The static item runs `refresh`, whose openPanel effect opens the mod's pane.
		await strip.getByRole("button", { name: "Board" }).click();
		const panel = page.locator('.mod-surface[data-surface="panel.main"]');
		await expect(panel.getByText("Board panel", { exact: true })).toBeVisible();
		await expect(panel.getByText("<b>literal</b>", { exact: true })).toBeVisible();
		await expect(panel.locator("b")).toHaveCount(0);

		const hello = panel.getByRole("button", { name: "Say hello", exact: true });
		// A view longer than the dock scrolls inside it.
		await page.setViewportSize({ width: 1280, height: 120 });
		await expect.poll(() => panel.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true);
		await hello.scrollIntoViewIfNeeded();
		await expect(hello).toBeInViewport({ ratio: 1 });
		await page.setViewportSize({ width: 1280, height: 800 });

		await hello.click();
		await expect(panel.getByText("Hello, Ada", { exact: true })).toBeVisible();

		await page.keyboard.press("Control+k");
		await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("Refresh the board");
		await expect(page.getByRole("option", { name: /Refresh the board \(UI demo\)/ })).toBeVisible();
		await page.keyboard.press("Escape");

		// Revoking takes everything away at once.
		await expectRpcOk(page, "mods.revoke", { id: DEMO });
		await expect(strip.locator(".mod-status-item")).toHaveCount(0);
		await expect(page.locator('.mod-surface[data-surface="panel.main"]')).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("dependencies and refusal reasons are shown on the card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { payload: addon } = await expectRpcOk(page, "mods.install", { path: ADDON_DIR });
		await expectRpcOk(page, "mods.grant", { id: ADDON, consentHash: addon.consent.consent_hash });
		const refused = await sendRpcFromPage(page, "mods.enable", { id: ADDON });
		expect(refused.ok).toBe(false);
		expect(refused.error.serverMessage || refused.error.message).toContain("needs acme.ui-demo ^0.2");

		await page.reload();
		await expect(card(page, ADDON).getByText("Needs acme.ui-demo ^0.2, not installed", { exact: true })).toBeVisible();

		const { payload: demo } = await expectRpcOk(page, "mods.install", { path: DEMO_DIR });
		await expectRpcOk(page, "mods.grant", { id: DEMO, consentHash: demo.consent.consent_hash, enable: true });
		await expectRpcOk(page, "mods.enable", { id: ADDON });
		await expect(card(page, ADDON).getByText("Uses acme.ui-demo ^0.2", { exact: true })).toBeVisible();

		await expectRpcOk(page, "mods.disable", { id: DEMO });
		await expect(card(page, ADDON).getByText("Disabled", { exact: true })).toBeVisible();
		await expect(
			card(page, ADDON).getByText("Disabled because acme.ui-demo was disabled", { exact: true }),
		).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("installed mods come before the registry", async ({ page }) => {
		await expectRpcOk(page, "mods.install", { path: DEMO_DIR });
		await page.reload();
		await waitForWsConnected(page);
		const installed = page.getByRole("heading", { name: "Installed mods", exact: true });
		const registry = page.getByRole("heading", { name: "Registry", exact: true });
		await expect(installed).toBeVisible();
		await expect(registry).toBeVisible();
		await expect(card(page, DEMO)).toBeVisible();
		const installedY = (await installed.boundingBox()).y;
		const registryY = (await registry.boundingBox()).y;
		expect(installedY).toBeLessThan(registryY);
	});

	test("revoking and uninstalling ask first and say what is lost", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { payload: installed } = await expectRpcOk(page, "mods.install", { path: DEMO_DIR });
		await expectRpcOk(page, "mods.grant", { id: DEMO, consentHash: installed.consent.consent_hash, enable: true });
		const demo = card(page, DEMO);
		await expect(demo.getByText("Enabled", { exact: true })).toBeVisible();
		const choose = (action) => chooseRowAction(page, "UI demo", action);

		await choose("Revoke the permissions");
		const revoke = page.getByRole("alertdialog", { name: "Revoke the permissions of UI demo?", exact: true });
		await expect(revoke).toContainText("only this mod is enabled again");
		await expect(revoke).toContainText("Its settings and data are kept.");
		await revoke.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(demo.getByText("Enabled", { exact: true })).toBeVisible();
		await choose("Revoke the permissions");
		await revoke.getByRole("button", { name: "Revoke the permissions", exact: true }).click();
		await expect(demo.getByText("Needs approval", { exact: true })).toBeVisible();
		await expect(demo.getByRole("button", { name: "Actions for UI demo", exact: true })).toBeFocused();

		await choose("Uninstall");
		const uninstall = page.getByRole("alertdialog", { name: "Uninstall UI demo?", exact: true });
		await expect(uninstall).toContainText("Its files, its settings and the data it stored are deleted.");
		await uninstall.getByRole("button", { name: "Uninstall", exact: true }).click();
		await expect(page.getByText("No mods yet", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("what could not be done says why where it was asked", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const field = page.getByLabel("Install from a folder", { exact: true });
		await field.fill("/no/such/mod");
		await field.press("Enter");
		await expect(field).toHaveAttribute("aria-invalid", "true");
		await expect(field).toHaveValue("/no/such/mod");

		const { payload: addon } = await expectRpcOk(page, "mods.install", { path: ADDON_DIR });
		await expectRpcOk(page, "mods.grant", { id: ADDON, consentHash: addon.consent.consent_hash });
		const row = card(page, ADDON);
		await row.getByRole("switch", { name: "Enable UI demo add-on" }).click();
		await expect(row.getByRole("alert")).toContainText("needs acme.ui-demo ^0.2");
		expect(pageErrors).toEqual([]);
	});

	test("installing a mod moves the focus to the review of its permissions", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const folder = page.getByLabel("Install from a folder", { exact: true });
		const install = page.getByRole("button", { name: "Install", exact: true });
		await install.press("Enter");
		await expect(folder).toBeFocused();
		await expect(folder).toHaveAccessibleDescription("Enter the path of the folder.");
		await folder.fill(DEMO_DIR);
		await install.press("Enter");
		const review = rowButton(card(page, DEMO), "Review permissions");
		await expect(review).toBeFocused();
		await expect(review).toHaveAttribute("aria-expanded", "true");
		expect(pageErrors).toEqual([]);
	});

	test("a review left without an answer gives the keyboard back to its button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "mods.install", { path: DEMO_DIR });
		const demo = card(page, DEMO);
		const open = rowButton(demo, "Review permissions");
		await open.press("Enter");
		const cancel = demo.getByRole("button", { name: "Cancel", exact: true });
		await expect(cancel).toBeVisible();
		// The menu of the row stands between the button and the review.
		await page.keyboard.press("Tab");
		await expect(demo.getByRole("button", { name: "Actions for UI demo", exact: true })).toBeFocused();
		await page.keyboard.press("Tab");
		await cancel.press("Enter");
		await expect(cancel).toHaveCount(0);
		await expect(open).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("an installation that fails after the page is left says so", async ({ page }) => {
		const install = await holdRpc(page, "mods.install");
		const pageErrors = await navigateAndWait(page, "/settings/mods");
		await waitForWsConnected(page);
		const field = page.getByLabel("Install from a folder", { exact: true });
		await field.fill("/mods/clock");
		await field.press("Enter");
		const skills = { name: "Skills", exact: true };
		await page.getByRole("button", skills).or(page.getByRole("link", skills)).click();
		await expect(field).toHaveCount(0);
		await install.answer({ __error: { code: "INTERNAL", message: "the disk is full" } });
		await expect(page.getByTestId("toast")).toContainText("Could not install /mods/clock: the disk is full");
		expect(pageErrors).toEqual([]);
	});

	test("a registry that cannot be read says so, keeps the raw text aside and can be tried again", async ({ page }) => {
		const index = { url: "", serial: 1, expires: "2026-01-01T00:00:00Z", stale: true };
		const latest = { version: "1.0.0", sdk: "0.2" };
		const listed = { id: "acme.clock", name: "Clock", tier: "registry", latest, signer: { minisign: true } };
		const answers = [{ __error: { code: "INTERNAL", message: "dns error: failed to lookup address" } }];
		await mockRpcs(page, { "mods.registry.list": () => answers.pop() ?? { index, mods: [listed] } });
		const pageErrors = await navigateAndWait(page, "/settings/mods");
		await waitForWsConnected(page);
		await page.getByRole("button", { name: "Browse the registry", exact: true }).click();
		const failure = page.getByRole("alert").filter({ hasText: "Could not read the registry" });
		await expect(failure).toBeVisible();
		const raw = failure.getByText("dns error: failed to lookup address", { exact: true });
		await expect(raw).toBeHidden();
		await failure.getByText("Details", { exact: true }).click();
		await expect(raw).toBeVisible();
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		const clock = page.getByRole("list", { name: "Registry", exact: true }).getByRole("listitem");
		await expect(clock).toContainText("Clock");
		await expect(failure).toHaveCount(0);
		// The gateway refuses to install from an expired index.
		const install = rowButton(clock, "Install");
		await expect(install).toHaveAccessibleDescription("The list of the registry has expired");
		expect(pageErrors).toEqual([]);
	});

	for (const { screen, width } of [
		{ screen: "a desktop", width: 1280 },
		{ screen: "a phone", width: 390 },
	]) {
		test(`lines the rest of a row up with the box of a field, on ${screen}`, async ({ page }) => {
			await page.setViewportSize({ width, height: 800 });
			const options = [{ value: "a", label: "Open" }];
			const panel = await openMockedPanel(page, {
				type: "row",
				children: [
					{ type: "select", name: "state", label: "State", options, value: "a", action: "pick" },
					{ type: "toggle", name: "mine", label: "Only mine", value: true, action: "mine" },
					{ type: "button", label: "Go", action: "go" },
				],
			});
			const middle = async (control) => {
				const box = await control.boundingBox();
				return box.y + box.height / 2;
			};
			const field = await middle(panel.getByRole("combobox", { name: "State", exact: true }));
			for (const control of [
				panel.getByRole("button", { name: "Go", exact: true }),
				panel.getByText("Only mine", { exact: true }),
			]) {
				expect(Math.abs((await middle(control)) - field)).toBeLessThanOrEqual(1);
			}
		});
	}

	test("the Markdown of a mod loads no image and runs no code", async ({ page, context }) => {
		const pageErrors = watchPageErrors(page);
		await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
		const asked = [];
		page.on("request", (request) => asked.push(request.url()));
		const text = "A ![chart](https://example.com/chart.png) and <b>tags</b>\n\n```html\n<h1>![x](y)</h1>\n```";
		const panel = await openMockedPanel(page, { type: "markdown", text });

		await expect(panel.getByRole("link", { name: "chart", exact: true })).toHaveAttribute(
			"href",
			"https://example.com/chart.png",
		);
		await expect(panel.getByText("<b>tags</b>")).toBeVisible();
		await expect(panel.locator("pre code")).toHaveText("<h1>![x](y)</h1>");
		await panel.getByRole("button", { name: "Copy the code", exact: true }).click();
		await expect(panel.getByRole("button", { name: "Copy the code", exact: true })).toHaveText("Copied");
		await expect(panel.getByRole("button")).toHaveCount(1);
		await expect(panel.locator("img, iframe, b")).toHaveCount(0);
		expect(asked.filter((url) => url.includes("example.com"))).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("status items stay on one line, and scroll where the header has no room for them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const item = (id, text, priority) => ({
			id,
			text,
			tooltip: null,
			command: text ? "go" : null,
			dynamic: !text,
			priority,
		});
		const status = [item("reviews", "Reviews", 3), item("live", "", 2), item("deploys", "Deploys", 1)];
		const commands = [{ id: "go", title: "Go", keywords: [] }];
		const badge = { type: "badge", text: "3", tone: "danger" };
		await mockRpcs(page, {
			"mods.ui": { mods: [{ id: DEMO, name: "Kit", panels: [], status, commands, hasSettings: false }] },
			"mods.render": { view: { type: "stack", children: [{ type: "text", text: "live" }, badge] } },
		});
		await openChat(page);
		const strip = page.locator("#modStatusMount");
		const heightOf = async (name) => (await strip.locator(".mod-status-item", { hasText: name }).boundingBox()).height;
		for (const width of [1280, 390]) {
			await page.setViewportSize({ width, height: 844 });
			await expect(strip.getByText("live", { exact: true })).toBeAttached();
			expect(await heightOf("live")).toBe(await heightOf("Reviews"));
		}
		const last = strip.getByRole("button", { name: "Deploys", exact: true });
		await expect(last).not.toBeInViewport({ ratio: 1 });
		await strip.hover();
		await page.mouse.wheel(400, 0);
		await expect(last).toBeInViewport({ ratio: 1 });
		expect(pageErrors).toEqual([]);
	});

	test("events and renders for undeclared surfaces are refused", async ({ page }) => {
		const { payload: demo } = await expectRpcOk(page, "mods.install", { path: DEMO_DIR });
		await expectRpcOk(page, "mods.grant", { id: DEMO, consentHash: demo.consent.consent_hash, enable: true });
		const { payload: ui } = await expectRpcOk(page, "mods.ui", {});
		expect(ui.mods.map((entry) => entry.id)).toContain(DEMO);

		const { payload: view } = await expectRpcOk(page, "mods.render", { id: DEMO, surface: "panel.main" });
		expect(view.view.type).toBe("stack");
		for (const surface of ["panel.other", "status.count", "../x"]) {
			const res = await sendRpcFromPage(page, "mods.render", { id: DEMO, surface });
			expect(res.ok, surface).toBe(false);
		}
		const bad = await sendRpcFromPage(page, "mods.uiEvent", {
			id: DEMO,
			surface: "panel.main",
			event: { action: "hello", html: "<script>" },
		});
		expect(bad.ok).toBe(false);
	});
});

test.describe("App-drawn mod UI in French", () => {
	test.use({ locale: "fr-FR" });

	test("a mod counts what it adds and asks before it goes", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/settings/mods");
		await waitForWsConnected(page);
		await cleanUp(page);
		const { payload: installed } = await expectRpcOk(page, "mods.install", { path: DEMO_DIR });
		const demo = card(page, DEMO);
		await expect(demo.getByText(/\d+ volets? · /)).toBeVisible();
		await expect(demo.getByText(/\((s|x)\)/)).toHaveCount(0);

		const { payload: addon } = await expectRpcOk(page, "mods.install", { path: ADDON_DIR });
		await expectRpcOk(page, "mods.grant", { id: ADDON, consentHash: addon.consent.consent_hash });
		await expectRpcOk(page, "mods.grant", { id: DEMO, consentHash: installed.consent.consent_hash, enable: true });
		await expectRpcOk(page, "mods.enable", { id: ADDON });
		await expectRpcOk(page, "mods.disable", { id: DEMO });
		await expect(
			card(page, ADDON).getByText("Désactivé parce que acme.ui-demo a été désactivé", { exact: true }),
		).toBeVisible();
		await expectRpcOk(page, "mods.uninstall", { id: ADDON });

		await demo.getByRole("button", { name: "Actions pour UI demo", exact: true }).click();
		await page.getByRole("menuitem", { name: "Désinstaller", exact: true }).click();
		const dialog = page.getByRole("alertdialog", { name: "Désinstaller UI demo\u00a0?", exact: true });
		await dialog.getByRole("button", { name: "Désinstaller", exact: true }).click();
		await expect(demo).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
