const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function broadcast(page, event, payload) {
	await expectRpcOk(page, "system-event", { event, payload });
}

/** Answer `exec.approval.resolve` in the page, recording its params. */
async function stubResolve(page) {
	await page.evaluate(() => {
		const state = window.__antre_modules.state;
		const ws = state.ws;
		const originalSend = ws.send.bind(ws);
		window.__resolveCalls = [];
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			if (parsed?.method !== "exec.approval.resolve") {
				originalSend(raw);
				return;
			}
			window.__resolveCalls.push(parsed.params);
			const resolve = state.pending?.[parsed.id];
			if (typeof resolve === "function") {
				delete state.pending[parsed.id];
				resolve({ ok: true, payload: { ok: true, remembered: true } });
			}
		};
	});
}

async function requestSite(page, requestId) {
	await broadcast(page, "exec.approval.requested", {
		requestId,
		command: "open example.com:443 from the sandbox",
		sessionKey: "main",
		expiresAtMs: Date.now() + 60_000,
		alwaysOptions: ["open example.com:443 from the sandbox"],
		site: "example.com:443",
	});
	return page.locator(`.approval-dock [data-request-id="${requestId}"]`);
}

test.describe("Sandbox site approval", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await stubResolve(page);
	});

	test("names the site and allows it for the session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const card = await requestSite(page, "req-site-always");
		await expect(card.getByText("The sandbox wants to open a site outside your list", { exact: true })).toBeVisible();
		await expect(card.getByRole("group", { name: "Site", exact: true })).toHaveText("example.com:443");
		const always = card.getByRole("button", { name: "Always allow", exact: true });
		await expect(always).toHaveAttribute("data-tip", "Always allow example.com:443 in this session (A)");
		await always.click();
		await expect(card).toHaveCount(0);
		expect(await page.evaluate(() => window.__resolveCalls)).toEqual([
			{
				requestId: "req-site-always",
				decision: "approved",
				command: "open example.com:443 from the sandbox",
			},
		]);
		expect(pageErrors).toEqual([]);
	});

	test("deny refuses the site", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const card = await requestSite(page, "req-site-deny");
		await card.getByRole("button", { name: "Deny", exact: true }).click();
		await expect(card).toHaveCount(0);
		expect(await page.evaluate(() => window.__resolveCalls)).toEqual([
			{ requestId: "req-site-deny", decision: "denied" },
		]);
		expect(pageErrors).toEqual([]);
	});

	test("the card goes away when the server times the request out", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const card = await requestSite(page, "req-site-timeout");
		await expect(card).toBeVisible();
		await broadcast(page, "exec.approval.resolved", { requestId: "req-site-timeout", decision: "timeout" });
		await expect(card).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
