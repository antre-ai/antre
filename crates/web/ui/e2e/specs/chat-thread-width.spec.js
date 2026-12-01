const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

test.use({ viewport: { width: 1600, height: 900 } });

test("the thread and the composer share one centred 760px column", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
	await expectRpcOk(page, "chat.clear", {});
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { sessionKey: "main", state: "final", runId: "run-width", text: "A".repeat(600), messageIndex: 991001 },
	});
	const reply = page.locator(".msg.assistant").filter({ hasText: "AAAA" });
	await expect(reply).toBeVisible();
	const replyBox = await reply.boundingBox();
	const composerBox = await page.locator("#chatComposer").boundingBox();
	const threadBox = await page.locator("#messages").boundingBox();
	if (!(replyBox && composerBox && threadBox)) throw new Error("missing layout boxes");
	expect(Math.round(replyBox.width)).toBe(760);
	expect(Math.round(composerBox.width)).toBe(760);
	expect(Math.abs(replyBox.x - composerBox.x)).toBeLessThan(2);
	const leftGap = replyBox.x - threadBox.x;
	const rightGap = threadBox.x + threadBox.width - (replyBox.x + replyBox.width);
	expect(Math.abs(leftGap - rightGap)).toBeLessThan(20);
	expect(pageErrors).toEqual([]);
});
