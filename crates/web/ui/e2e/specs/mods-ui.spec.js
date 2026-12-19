const path = require("node:path");
const { mockRpcs } = require("../account-mocks");
const { expect, test } = require("../base-test");
const { navigateAndWait, sendRpcFromPage, waitForWsConnected, watchPageErrors } = require("../helpers");
const { openChat, openPaneFromMenu } = require("../side-panes-helpers");

const DEMO_DIR = path.resolve(__dirname, "../fixtures/mods/ui-demo");
const ADDON_DIR = path.resolve(__dirname, "../fixtures/mods/ui-addon");
const DEMO = "acme.ui-demo";
const ADDON = "acme.ui-addon";

async function rpcPayload(page, method, params) {
	const res = await sendRpcFromPage(page, method, params);
	expect(res?.ok, `${method}: ${JSON.stringify(res?.error)}`).toBe(true);
	return res.payload;
}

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
		await expect(demo.getByRole("button", { name: "Permissions", exact: true })).toBeFocused();

		await demo.getByRole("button", { name: "Settings", exact: true }).click();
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
		await rpcPayload(page, "mods.revoke", { id: DEMO });
		await expect(strip.locator(".mod-status-item")).toHaveCount(0);
		await expect(page.locator('.mod-surface[data-surface="panel.main"]')).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("dependencies and refusal reasons are shown on the card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const addon = await rpcPayload(page, "mods.install", { path: ADDON_DIR });
		await rpcPayload(page, "mods.grant", { id: ADDON, consentHash: addon.consent.consent_hash });
		const refused = await sendRpcFromPage(page, "mods.enable", { id: ADDON });
		expect(refused.ok).toBe(false);
		expect(refused.error.serverMessage || refused.error.message).toContain("needs acme.ui-demo ^0.2");

		await page.reload();
		await expect(card(page, ADDON).getByText("Needs acme.ui-demo ^0.2, not installed", { exact: true })).toBeVisible();

		const demo = await rpcPayload(page, "mods.install", { path: DEMO_DIR });
		await rpcPayload(page, "mods.grant", { id: DEMO, consentHash: demo.consent.consent_hash, enable: true });
		await rpcPayload(page, "mods.enable", { id: ADDON });
		await expect(card(page, ADDON).getByText("Uses acme.ui-demo ^0.2", { exact: true })).toBeVisible();

		await rpcPayload(page, "mods.disable", { id: DEMO });
		await expect(card(page, ADDON).getByText("Disabled", { exact: true })).toBeVisible();
		await expect(
			card(page, ADDON).getByText("Disabled because acme.ui-demo was disabled", { exact: true }),
		).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("revoking and uninstalling ask first and say what is lost", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const installed = await rpcPayload(page, "mods.install", { path: DEMO_DIR });
		await rpcPayload(page, "mods.grant", { id: DEMO, consentHash: installed.consent.consent_hash, enable: true });
		const demo = card(page, DEMO);
		await expect(demo.getByText("Enabled", { exact: true })).toBeVisible();
		const choose = async (name) => {
			await demo.getByRole("button", { name: "Actions for UI demo", exact: true }).click();
			await page.getByRole("menuitem", { name, exact: true }).click();
		};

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

		const addon = await rpcPayload(page, "mods.install", { path: ADDON_DIR });
		await rpcPayload(page, "mods.grant", { id: ADDON, consentHash: addon.consent.consent_hash });
		const row = card(page, ADDON);
		await row.getByRole("switch", { name: "Enable UI demo add-on" }).click();
		await expect(row.getByRole("alert")).toContainText("needs acme.ui-demo ^0.2");
		expect(pageErrors).toEqual([]);
	});

	test("installing a mod moves the focus to the review of its permissions", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.getByLabel("Install from a folder", { exact: true }).fill(DEMO_DIR);
		await page.getByRole("button", { name: "Install", exact: true }).press("Enter");
		const review = card(page, DEMO).getByRole("button", { name: "Review permissions", exact: true });
		await expect(review).toBeFocused();
		await expect(review).toHaveAttribute("aria-expanded", "true");
		expect(pageErrors).toEqual([]);
	});

	test("an installation that fails after the page is left says so", async ({ page }) => {
		await page.addInitScript(() => {
			const originalSend = WebSocket.prototype.send;
			WebSocket.prototype.send = function (payload) {
				const frame = typeof payload === "string" && payload.startsWith("{") ? JSON.parse(payload) : null;
				if (frame?.method !== "mods.install") return originalSend.call(this, payload);
				window.__refuseInstall = () => {
					const error = { code: "INTERNAL", message: "the disk is full" };
					const data = JSON.stringify({ type: "res", id: frame.id, ok: false, error });
					this.onmessage?.(new MessageEvent("message", { data }));
				};
			};
		});
		const pageErrors = await navigateAndWait(page, "/settings/mods");
		await waitForWsConnected(page);
		const field = page.getByLabel("Install from a folder", { exact: true });
		await field.fill("/mods/clock");
		await field.press("Enter");
		const skills = { name: "Skills", exact: true };
		await page.getByRole("button", skills).or(page.getByRole("link", skills)).click();
		await expect(field).toHaveCount(0);
		await page.evaluate(() => window.__refuseInstall());
		await expect(page.getByTestId("toast")).toContainText("Could not install /mods/clock: the disk is full");
		expect(pageErrors).toEqual([]);
	});

	test("a registry that cannot be read says so, keeps the raw text aside and can be tried again", async ({ page }) => {
		await page.addInitScript(() => {
			const originalSend = WebSocket.prototype.send;
			WebSocket.prototype.send = function (payload) {
				const frame = typeof payload === "string" && payload.startsWith("{") ? JSON.parse(payload) : null;
				if (frame?.method !== "mods.registry.list") return originalSend.call(this, payload);
				window.__registryReads = (window.__registryReads ?? 0) + 1;
				const clock = {
					id: "acme.clock",
					name: "Clock",
					tier: "registry",
					latest: { version: "1.0.0", sdk: "0.2" },
					signer: { minisign: true },
				};
				const answer =
					window.__registryReads === 1
						? { ok: false, error: { code: "INTERNAL", message: "dns error: failed to lookup address" } }
						: {
								ok: true,
								payload: { index: { url: "", serial: 1, expires: "2026-01-01T00:00:00Z", stale: true }, mods: [clock] },
							};
				setTimeout(() => {
					const data = JSON.stringify({ type: "res", id: frame.id, ...answer });
					this.onmessage?.(new MessageEvent("message", { data }));
				}, 0);
			};
		});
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
		const install = clock.getByRole("button", { name: "Install", exact: true });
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

	test("events and renders for undeclared surfaces are refused", async ({ page }) => {
		const demo = await rpcPayload(page, "mods.install", { path: DEMO_DIR });
		await rpcPayload(page, "mods.grant", { id: DEMO, consentHash: demo.consent.consent_hash, enable: true });
		const ui = await rpcPayload(page, "mods.ui", {});
		expect(ui.mods.map((entry) => entry.id)).toContain(DEMO);

		const view = await rpcPayload(page, "mods.render", { id: DEMO, surface: "panel.main" });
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
		const installed = await rpcPayload(page, "mods.install", { path: DEMO_DIR });
		const demo = card(page, DEMO);
		await expect(demo.getByText(/\d+ volets? · /)).toBeVisible();
		await expect(demo.getByText(/\((s|x)\)/)).toHaveCount(0);

		const addon = await rpcPayload(page, "mods.install", { path: ADDON_DIR });
		await rpcPayload(page, "mods.grant", { id: ADDON, consentHash: addon.consent.consent_hash });
		await rpcPayload(page, "mods.grant", { id: DEMO, consentHash: installed.consent.consent_hash, enable: true });
		await rpcPayload(page, "mods.enable", { id: ADDON });
		await rpcPayload(page, "mods.disable", { id: DEMO });
		await expect(
			card(page, ADDON).getByText("Désactivé parce que acme.ui-demo a été désactivé", { exact: true }),
		).toBeVisible();
		await rpcPayload(page, "mods.uninstall", { id: ADDON });

		await demo.getByRole("button", { name: "Actions pour UI demo", exact: true }).click();
		await page.getByRole("menuitem", { name: "Désinstaller", exact: true }).click();
		const dialog = page.getByRole("alertdialog", { name: "Désinstaller UI demo\u00a0?", exact: true });
		await dialog.getByRole("button", { name: "Désinstaller", exact: true }).click();
		await expect(demo).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
