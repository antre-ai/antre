const { expect, test } = require("../base-test");
const {
	createSession,
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const AGENT_ID = "e2e-badge";
const AGENT_NAME = "Badge Agent";

test.describe("Session list agent sections", () => {
	test.afterEach(async ({ page }) => {
		await sendRpcFromPage(page, "agents.delete", { id: AGENT_ID });
	});

	test("titles a section with the agent's name and drops the redundant badge", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await sendRpcFromPage(page, "agents.delete", { id: AGENT_ID });
		await expectRpcOk(page, "agents.create", { id: AGENT_ID, name: AGENT_NAME });
		await createSession(page);
		const key = await page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
		await expectRpcOk(page, "agents.set_session", { session_key: key, agent_id: AGENT_ID });

		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		const section = page.locator("#sessionList").getByRole("region", { name: AGENT_NAME, exact: true });
		await expect(section).toBeVisible();
		const row = section.locator(`.session-item[data-session-key="${key}"]`);
		await expect(row).toBeVisible();
		await expect(row.getByRole("img", { name: new RegExp(AGENT_NAME) })).toHaveCount(0);
		await expect(page.locator("#sessionList").getByRole("region", { name: AGENT_ID, exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a pinned session shows the avatar of its agent, named for a screen reader", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const agent = "Technology and legal watch for the whole company";
		const title = "Quarterly audit of the dependencies";
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await sendRpcFromPage(page, "agents.delete", { id: AGENT_ID });
		await expectRpcOk(page, "agents.create", { id: AGENT_ID, name: agent });
		await createSession(page);
		const key = await page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
		await expectRpcOk(page, "agents.set_session", { session_key: key, agent_id: AGENT_ID });
		await expectRpcOk(page, "sessions.patch", { key, label: title });

		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		const rows = page.locator("#sessionList").locator(`.session-item[data-session-key="${key}"]`);
		await rows.first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
		const row = page.locator("#sessionList").getByRole("region", { name: "Pinned", exact: true }).getByRole("link");
		const avatar = row.getByRole("img", { name: new RegExp(agent) });
		await expect(avatar).toHaveText("T");
		await expect(row.getByText(`@${agent}`, { exact: true })).toHaveCount(0);

		const widths = await row.evaluate((element) => {
			const { left, right } = element.getBoundingClientRect();
			const name = element.querySelector("[data-label-text]").getBoundingClientRect();
			const time = element.querySelector(".session-time").getBoundingClientRect();
			return { name: name.width / (right - left), timeEnds: right - time.right };
		});
		expect(widths.name).toBeGreaterThan(0.25);
		expect(widths.timeEnds).toBeGreaterThanOrEqual(0);

		await rows.first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Unpin", exact: true }).click();
		await expect(page.locator("#sessionList").getByRole("region", { name: "Pinned", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
