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

test("the header toggle widens the column to the whole chat area and is remembered", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
	await expectRpcOk(page, "chat.clear", {});
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { sessionKey: "main", state: "final", runId: "run-full", text: "B".repeat(900), messageIndex: 991002 },
	});
	const reply = page.locator(".msg.assistant").filter({ hasText: "BBBB" });
	await expect(reply).toBeVisible();

	const widen = page.getByRole("button", { name: "Use the full width", exact: true });
	await expect(widen).toHaveAttribute("aria-pressed", "false");
	await widen.click();
	const narrow = page.getByRole("button", { name: "Back to the reading width", exact: true });
	await expect(narrow).toHaveAttribute("aria-pressed", "true");

	const fullWidths = async () => {
		const threadBox = await page.locator("#messages").boundingBox();
		const composerBox = await page.locator("#chatComposer").boundingBox();
		const replyBox = await reply.boundingBox();
		if (!(threadBox && composerBox && replyBox)) throw new Error("missing layout boxes");
		return { thread: threadBox.width, composer: composerBox.width, reply: replyBox.width };
	};
	const wide = await fullWidths();
	expect(wide.reply).toBeGreaterThan(1000);
	expect(wide.thread - wide.reply).toBeLessThanOrEqual(40);
	expect(wide.composer).toBeGreaterThan(1000);

	await page.reload();
	await waitForWsConnected(page);
	await expect(page.getByRole("button", { name: "Back to the reading width", exact: true })).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-chat-width", "full");

	await page.getByRole("button", { name: "Back to the reading width", exact: true }).click();
	await expect(page.locator("html")).not.toHaveAttribute("data-chat-width", "full");
	const composerBox = await page.locator("#chatComposer").boundingBox();
	expect(Math.round(composerBox?.width ?? 0)).toBe(760);
	expect(pageErrors).toEqual([]);
});

test("the width toggle is hidden on phones", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await expect(page.getByTestId("chat-width-toggle")).toBeHidden();
});
