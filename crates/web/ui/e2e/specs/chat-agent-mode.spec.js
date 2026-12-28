const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function openChat(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
}

async function setLocale(page, lng) {
	await page.evaluate(async (locale) => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		const appUrl = new URL(appScript.src, window.location.origin);
		const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
		const i18n = await import(`${prefix}js/i18n.js`);
		await i18n.setLocale(locale);
	}, lng);
	await expect(page.locator("html")).toHaveAttribute("lang", lng);
}

const PANEL = "Where the agent works and when it asks";

function chip(page) {
	return page.locator("#agentModeChip");
}

async function openPanel(page) {
	await chip(page).click();
	const panel = page.getByRole("dialog", { name: PANEL, exact: true });
	await expect(panel).toBeVisible();
	return panel;
}

async function reload(page) {
	await page.reload();
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
}

async function mainEntry(page) {
	const listed = await expectRpcOk(page, "sessions.list", {});
	const sessions = Array.isArray(listed.payload) ? listed.payload : listed.payload?.sessions || [];
	return sessions.find((entry) => entry.key === "main");
}

const RESET = { key: "main", autoApprove: null, permissionMode: null, sandboxNetwork: null, sandboxEnabled: false };

test.describe("Agent mode", () => {
	test.beforeEach(async ({ page }) => {
		await openChat(page);
		await expectRpcOk(page, "sessions.patch", RESET);
		await page.evaluate(() => localStorage.removeItem("antre-sandbox-level:main"));
		await reload(page);
	});

	test.afterEach(async ({ page }) => {
		await expectRpcOk(page, "sessions.patch", RESET);
	});

	test("a session on the machine starts at Ask and the panel offers four levels", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(chip(page)).toHaveText("Machine · Ask");
		await expect(chip(page)).toHaveClass(/an-chip--caution/);
		const panel = await openPanel(page);
		await expect(panel.getByRole("radio", { name: "On the machine", exact: true })).toBeChecked();
		const levels = panel.getByRole("group", { name: "When to ask", exact: true }).getByRole("radio");
		await expect(levels).toHaveCount(4);
		await expect(panel.getByRole("radio", { name: "Ask", exact: true })).toBeChecked();
		await expect(panel.getByText("Runs everything without asking, except dangerous commands.")).toBeVisible();
		await expect(panel.getByText("Moving to the machine sets “Ask” again.", { exact: false })).toBeVisible();
		// The network belongs to the sandbox.
		await expect(panel.getByRole("radiogroup", { name: "Network", exact: true })).toHaveCount(0);
		await expect(page.getByText("Accept edits")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(panel).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the chosen level is saved on the session and survives a reload", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		for (const [name, stored] of [
			["Plan first", "plan"],
			["Auto", "auto"],
			["Ask", "default"],
		]) {
			const panel = await openPanel(page);
			await panel.getByRole("radio", { name, exact: true }).click();
			await expect(chip(page)).toHaveText(`Machine · ${name}`);
			await page.keyboard.press("Escape");
			await reload(page);
			await expect(chip(page)).toHaveText(`Machine · ${name}`);
			expect((await mainEntry(page)).permissionMode).toBe(stored);
		}
		expect(pageErrors).toEqual([]);
	});

	test("no confirmation on the machine fills the chip in orange", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const panel = await openPanel(page);
		await panel.getByRole("radio", { name: "No confirmation", exact: true }).click();
		await expect(chip(page)).toHaveText("Machine · No confirmation");
		await expect(chip(page)).toHaveClass(/an-chip--mode/);
		expect(pageErrors).toEqual([]);
	});

	test("the sandbox has its own levels and network, and the machine starts again at Ask", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// Commands never run here: the place only needs a runtime to be offered.
		await page.route("**/api/sandbox/available-backends", (route) =>
			route.fulfill({
				json: { default: "docker", backends: [{ id: "docker", kind: "local", available: true }] },
			}),
		);
		await reload(page);
		let panel = await openPanel(page);
		await panel.getByRole("radio", { name: "Sandbox", exact: true }).click();
		await expect(chip(page)).toHaveText(/^Sandbox · /);
		await expect(chip(page)).not.toHaveClass(/an-chip--caution|an-chip--mode/);
		await expect(panel.getByText("Asks before changing the folder of the session.")).toBeVisible();

		const network = panel.getByRole("radiogroup", { name: "Network", exact: true });
		await expect(network.getByRole("radio")).toHaveCount(3);
		await network.getByRole("radio", { name: "Off", exact: true }).click();
		await expect(panel.getByText("No access to the Internet.")).toBeVisible();
		await expect.poll(async () => (await mainEntry(page)).sandboxNetwork).toBe("blocked");

		await panel.getByRole("radio", { name: "No confirmation", exact: true }).click();
		await expect(chip(page)).toHaveText("Sandbox · No confirmation");
		// Never asking inside the sandbox is not the orange state.
		await expect(chip(page)).not.toHaveClass(/an-chip--mode/);

		await panel.getByRole("radio", { name: "On the machine", exact: true }).click();
		await expect(chip(page)).toHaveText("Machine · Ask");
		expect((await mainEntry(page)).permissionMode).toBe("default");

		await panel.getByRole("radio", { name: "Sandbox", exact: true }).click();
		await expect(chip(page)).toHaveText("Sandbox · No confirmation");
		await page.keyboard.press("Escape");

		await reload(page);
		panel = await openPanel(page);
		await expect(
			panel.getByRole("radiogroup", { name: "Network", exact: true }).getByRole("radio", { name: "Off" }),
		).toBeChecked();
		expect(pageErrors).toEqual([]);
	});

	test("with a list of trusted sites, the sandbox levels say who decides the other sites", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/sandbox/available-backends", (route) =>
			route.fulfill({
				json: { default: "docker", backends: [{ id: "docker", kind: "local", available: true }] },
			}),
		);
		await reload(page);
		await page.evaluate(() => {
			const gon = window.__antre_modules.gon;
			gon.set("sandbox", { ...gon.get("sandbox"), network_proxy: true, trusted_list: true });
		});
		const panel = await openPanel(page);
		await panel.getByRole("radio", { name: "Sandbox", exact: true }).click();
		const network = panel.getByRole("radiogroup", { name: "Network", exact: true });
		await network.getByRole("radio", { name: "Your list", exact: true }).click();
		await expect(
			panel.getByText("The sites of your list get through. The others follow the level below."),
		).toBeVisible();
		await expect(
			panel.getByText("Asks before changing the folder of the session and before opening a site outside your list."),
		).toBeVisible();
		await expect(panel.getByText("Never asks. Sites outside your list stay blocked.")).toBeVisible();

		await network.getByRole("radio", { name: "Open", exact: true }).click();
		await expect(panel.getByText("Asks before changing the folder of the session.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the panel says the level of the session before the list is read", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "sessions.patch", { key: "main", permissionMode: "plan" });
		let give;
		const given = new Promise((resolve) => {
			give = resolve;
		});
		await page.route("**/api/sessions?**", async (route) => {
			await given;
			await route.continue();
		});
		await page.reload();
		await expect(chip(page)).toHaveText(/· Plan first$/);
		give();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expect(chip(page)).toHaveText(/· Plan first$/);
		expect(pageErrors).toEqual([]);
	});

	test("sessions that only turned auto on still show Auto", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "sessions.patch", { key: "main", autoApprove: true });
		await reload(page);
		await expect(chip(page)).toHaveText(/· Auto$/);
		expect(pageErrors).toEqual([]);
	});

	test("a session stored in the former accept edits mode reads as Ask", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "sessions.patch", { key: "main", permissionMode: "accept_edits" });
		expect((await mainEntry(page)).permissionMode).toBe("default");
		await reload(page);
		await expect(chip(page)).toHaveText(/· Ask$/);
		expect(pageErrors).toEqual([]);
	});

	test("a call the auto mode flags shows its reason on the approval card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "system-event", {
			event: "exec.approval.requested",
			payload: {
				requestId: "req-auto",
				command: "git push --force origin main",
				reason: "rewrites the shared main branch",
				sessionKey: "main",
				expiresAtMs: Date.now() + 30_000,
			},
		});
		const card = page.locator('.approval-dock [data-request-id="req-auto"]');
		await expect(card.locator(".approval-cmd")).toHaveText("git push --force origin main");
		await expect(card.locator(".approval-reason")).toHaveText("Auto mode flagged: rewrites the shared main branch");
		await expectRpcOk(page, "system-event", {
			event: "exec.approval.resolved",
			payload: { requestId: "req-auto", decision: "denied", sessionKey: "main" },
		});
		await expect(card).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the chip sits under the message box with its full label", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(page.locator("#chatComposer #agentModeMount")).toHaveCount(1);
		await expect(page.locator(".chat-toolbar #agentModeChip")).toHaveCount(0);
		await expect(chip(page)).toHaveText("Machine · Ask");
		const clipped = await chip(page).evaluate((button) => button.scrollWidth > button.clientWidth + 1);
		expect(clipped).toBe(false);
		expect(pageErrors).toEqual([]);
	});

	test("the chip is reachable on a phone and translated", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(chip(page)).toBeInViewport();
		await setLocale(page, "fr");
		await expect(chip(page)).toHaveAccessibleName("Où travaille l’agent et quand il demande\u00a0: Machine · Demander");
		await setLocale(page, "en");
		expect(pageErrors).toEqual([]);
	});
});
