const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const AGENT_ID = "e2e-brand";
const AGENT_NAME = "Brand Agent";
const SESSION_TITLE = "Header brand";

async function broadcast(page, event, payload) {
	await expectRpcOk(page, "system-event", { event, payload });
}

/** The tab title for `rest`, behind the branch the gateway runs on if any. */
async function expectTitle(page, rest, count = "") {
	const branch = await page.evaluate(() => window.__ANTRE__?.git_branch || "");
	await expect(page).toHaveTitle(`${count}${branch ? `[${branch}] ` : ""}${rest}`);
}

async function setTabHidden(page, hidden) {
	await page.evaluate((value) => {
		Object.defineProperty(document, "hidden", { configurable: true, get: () => value });
		document.dispatchEvent(new Event("visibilitychange"));
	}, hidden);
}

/** Which status colour the favicon's dot has: "--lake", "--lantern" or null for the plain icon. */
function faviconDot(page) {
	return page.evaluate(async () => {
		const links = [...document.querySelectorAll('link[rel="icon"]')];
		if (links.every((link) => link.href.includes("/icons/icon"))) return null;
		const image = new Image();
		image.src = links[0].href;
		await image.decode();
		const canvas = document.createElement("canvas");
		canvas.width = image.width;
		canvas.height = image.height;
		const ctx = canvas.getContext("2d");
		ctx.drawImage(image, 0, 0);
		const [r, g, b] = ctx.getImageData(49, 15, 1, 1).data;
		const hex = `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
		const root = getComputedStyle(document.documentElement);
		return ["--lake", "--lantern"].find((name) => root.getPropertyValue(name).trim() === hex) || hex;
	});
}

test.describe("Header brand, session agent and tab title", () => {
	let key;

	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await sendRpcFromPage(page, "agents.delete", { id: AGENT_ID });
		await expectRpcOk(page, "agents.create", { id: AGENT_ID, name: AGENT_NAME });
		key = `session:brand-${Date.now()}`;
		await expectRpcOk(page, "sessions.resolve", { key });
		await expectRpcOk(page, "sessions.patch", { key, label: SESSION_TITLE });
		await navigateAndWait(page, `/chats/${key.replace(/:/g, "/")}`);
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test.afterEach(async ({ page }) => {
		await sendRpcFromPage(page, "sessions.delete", { key, force: true });
		await sendRpcFromPage(page, "agents.delete", { id: AGENT_ID });
	});

	test("the header shows Antre and the host, the breadcrumb shows and switches the agent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const defaultAgent = await page.evaluate(() => window.__ANTRE__.identity.name);
		const brand = page.locator("#titleLink");
		await expect(brand.getByText("Antre", { exact: true })).toBeVisible();
		await expect(brand.locator(".app-brand-instance")).not.toBeEmpty();
		await expect(brand).not.toContainText(defaultAgent);

		const toolbar = page.locator(".chat-toolbar");
		const agent = toolbar.getByRole("button", { name: /Change the agent$/ });
		await expect(agent).toHaveCount(1);
		await expect(agent).toContainText(defaultAgent);
		await expectTitle(page, `${SESSION_TITLE} · ${defaultAgent} — Antre`);
		const agentBox = await agent.boundingBox();
		const titleBox = await toolbar.getByRole("button", { name: /^Session actions: / }).boundingBox();
		expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(titleBox.x);

		await agent.click();
		await expect(page.getByRole("menuitemradio", { name: new RegExp(defaultAgent) })).toHaveAttribute(
			"aria-checked",
			"true",
		);
		await page.getByRole("menuitemradio", { name: AGENT_NAME, exact: true }).click();

		await expect(
			toolbar.getByRole("button", { name: `Agent: ${AGENT_NAME}. Change the agent`, exact: true }),
		).toBeVisible();
		await expectTitle(page, `${SESSION_TITLE} · ${AGENT_NAME} — Antre`);
		await expect(brand.getByText("Antre", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a machine name that does not fit is in a tooltip, and so is the name of a collapsed sidebar", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);
		const brand = page.locator("#titleLink");
		const tooltip = page.getByRole("tooltip");
		const callMachine = (name) =>
			brand.evaluate((link, text) => {
				link.querySelector(".app-brand-instance").textContent = text;
				link.dataset.tip = `Antre ${text}`;
			}, name);

		await callMachine("mac");
		await brand.hover();
		await expect(brand).toHaveJSProperty("title", "");
		await expect(tooltip).toHaveCount(0);

		await page.mouse.move(700, 400);
		await callMachine("workshop-mac-of-the-second-floor.local");
		await brand.hover();
		await expect(tooltip).toHaveText("Antre workshop-mac-of-the-second-floor.local");

		await callMachine("mac");
		await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
		await brand.hover();
		await expect(tooltip).toHaveText("Antre mac");
		expect(pageErrors).toEqual([]);
	});

	test("the title follows a rename and is Antre alone in settings", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const defaultAgent = await page.evaluate(() => window.__ANTRE__.identity.name);
		await expectRpcOk(page, "sessions.patch", { key, label: "Renamed brand" });
		await expectTitle(page, `Renamed brand · ${defaultAgent} — Antre`);

		await navigateAndWait(page, "/settings/profile");
		await expectTitle(page, "Antre");
		await waitForWsConnected(page);
		expect(pageErrors).toEqual([]);
	});

	test("the favicon dot says replying, then awaiting approval", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect.poll(() => faviconDot(page)).toBe(null);

		await broadcast(page, "chat", { sessionKey: key, state: "thinking", runId: "run-brand" });
		await expect.poll(() => faviconDot(page)).toBe("--lake");

		const requestId = `brand-${Date.now()}`;
		await broadcast(page, "exec.approval.requested", { requestId, sessionKey: key, command: "ls" });
		await expect.poll(() => faviconDot(page)).toBe("--lantern");
		await broadcast(page, "exec.approval.resolved", { requestId });
		await expect.poll(() => faviconDot(page)).toBe("--lake");

		await broadcast(page, "chat", { sessionKey: key, state: "final", runId: "run-brand", text: "Done." });
		await expect.poll(() => faviconDot(page)).toBe(null);
		expect(pageErrors).toEqual([]);
	});

	test("replies that arrive while the tab is hidden count in the title until it is shown", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const defaultAgent = await page.evaluate(() => window.__ANTRE__.identity.name);
		const title = `${SESSION_TITLE} · ${defaultAgent} — Antre`;
		await broadcast(page, "chat", { sessionKey: "main", state: "final", text: "Seen" });
		await expectTitle(page, title);

		await setTabHidden(page, true);
		await broadcast(page, "chat", { sessionKey: key, state: "final", text: "One" });
		await expectTitle(page, title, "(1) ");
		await broadcast(page, "chat", { sessionKey: "main", state: "final", text: "Two" });
		await expectTitle(page, title, "(2) ");

		await setTabHidden(page, false);
		await expectTitle(page, title);
		expect(pageErrors).toEqual([]);
	});

	test("on a phone the agent is under the title, and is changed in the menu of the session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		const toolbar = page.locator(".chat-toolbar");
		await expect(toolbar.getByRole("button", { name: /Change the agent$/ })).toHaveCount(0);
		const title = toolbar.getByText(SESSION_TITLE, { exact: true });
		await expect(title).toBeVisible();
		await title.click();
		await page.getByRole("menuitemradio", { name: AGENT_NAME, exact: true }).click();
		const agent = toolbar.getByRole("button", { name: /^Session actions: / }).getByText(AGENT_NAME, { exact: true });
		await expect(agent).toBeVisible();
		expect((await agent.boundingBox()).y).toBeGreaterThan((await title.boundingBox()).y);
		await title.click();
		await expect(page.getByRole("menuitemradio", { name: AGENT_NAME, exact: true })).toBeChecked();
		expect(pageErrors).toEqual([]);
	});
});
