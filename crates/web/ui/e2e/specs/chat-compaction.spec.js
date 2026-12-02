const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

async function runSlash(page, command) {
	const input = page.locator("#chatInput");
	await input.fill(command);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Enter");
}

test.describe("Auto-compaction", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("/context shows when the session compacts", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const live = await expectRpcOk(page, "chat.context", {});
		expect(live.payload.tokenUsage.compactThreshold).toBeGreaterThan(0);
		expect(live.payload.tokenUsage.compactCeiling).toBe(400_000);

		await runSlash(page, "/context");
		const row = page.locator(".ctx-row", { hasText: "Auto-compact at" });
		await expect(row).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the chat says it is compacting and reports failures", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "auto_compact", phase: "start", compactThreshold: 400_000 });
		const notice = page.getByText("Compacting conversation (context limit reached)…", { exact: true });
		await expect(notice).toBeVisible();

		await chatEvent(page, { state: "auto_compact", phase: "error", error: { message: "provider down" } });
		await expect(notice).toBeHidden();
		await expect(page.getByText("Auto-compact failed: provider down", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
