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
		await expect(row.getByText(`@${AGENT_NAME}`, { exact: true })).toHaveCount(0);
		await expect(page.locator("#sessionList").getByRole("region", { name: AGENT_ID, exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
