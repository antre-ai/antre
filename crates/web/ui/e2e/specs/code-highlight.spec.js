const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, waitForChatSessionReady, waitForWsConnected } = require("../helpers");

async function openChatWithCode(page, messageIndex) {
	const pageErrors = await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
	await expectRpcOk(page, "chat.clear", {});
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: {
			sessionKey: "main",
			state: "final",
			runId: `run-code-${messageIndex}`,
			text: "```javascript\nconst x = 42;\n```",
			messageIndex,
			replyMedium: "text",
		},
	});
	return pageErrors;
}

test.describe("Code block syntax highlighting", () => {
	test("a code block names its language", async ({ page }) => {
		const pageErrors = await openChatWithCode(page, 993000);

		const block = page.locator("#messages .msg.assistant pre.code-block");
		await expect(block.locator("code")).toHaveAttribute("data-lang", "javascript");
		await expect(block.getByText("javascript", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("a code block of a reply is highlighted once the reply is done", async ({ page }) => {
		const pageErrors = await openChatWithCode(page, 993001);

		const code = page.locator("#messages .msg.assistant pre.code-block code.shiki[data-lang='javascript']");
		await expect(code).toHaveText("const x = 42;", { timeout: 15_000 });
		await expect(code.locator("span[style]").first()).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("light theme keeps computed syntax colors", async ({ page }) => {
		const pageErrors = await openChatWithCode(page, 993002);
		await page.evaluate(() => {
			document.documentElement.setAttribute("data-theme", "light");
			document.documentElement.style.colorScheme = "light";
		});

		const code = page.locator("#messages .msg.assistant code.shiki");
		await expect(code).toBeVisible({ timeout: 15_000 });
		const tokenColors = await code.evaluate((codeEl) => {
			const codeColor = getComputedStyle(codeEl).color;
			return Array.from(codeEl.querySelectorAll("span"))
				.map((span) => getComputedStyle(span).color)
				.filter((color) => color !== codeColor && color !== "rgb(0, 0, 0)");
		});
		expect(new Set(tokenColors).size).toBeGreaterThanOrEqual(1);

		expect(pageErrors).toEqual([]);
	});
});
