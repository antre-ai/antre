const { expect, test } = require("../base-test");
const { createSession, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

test("a session without a title reads New session, not its key", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await createSession(page);
	const key = await page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
	expect(key).toMatch(/^session:/);
	const row = page.locator(`.session-item[data-session-key="${key}"]`);
	await expect(row.locator("[data-label-text]")).toHaveText("New session");
	await expect(row.getByRole("button", { name: "Actions for New session", exact: true })).toBeAttached();
	await expect(page.getByRole("button", { name: "Session actions: New session", exact: true })).toBeVisible();
	await expect(page.locator("#sessionsPanel")).not.toContainText(key);
	expect(pageErrors).toEqual([]);
});
