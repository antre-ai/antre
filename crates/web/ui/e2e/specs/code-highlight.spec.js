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
	test("code blocks get data-lang attribute and language badge", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/");
		await waitForWsConnected(page);

		// Inject a message with a code block into the chat via renderMarkdown
		await page.evaluate(async () => {
			var appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app module script not found");
			var appUrl = new URL(appScript.src, window.location.origin);
			var prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			var helpers = await import(`${prefix}js/helpers.js`);
			var markdown = 'Here is some code:\n```rust\nfn main() {\n    println!("hello");\n}\n```';
			var existing = document.getElementById("e2e-code-highlight-fixture");
			if (existing) existing.remove();
			var fixture = document.createElement("div");
			fixture.id = "e2e-code-highlight-fixture";
			fixture.className = "msg assistant";
			fixture.innerHTML = helpers.renderMarkdown(markdown); // eslint-disable-line no-unsanitized/property
			document.body.appendChild(fixture);
		});

		// Verify data-lang attribute is present
		var codeEl = page.locator("#e2e-code-highlight-fixture pre code[data-lang='rust']");
		await expect(codeEl).toBeVisible({ timeout: 5000 });

		// Verify language badge is displayed
		var badge = page.locator("#e2e-code-highlight-fixture .code-lang-badge");
		await expect(badge).toBeVisible();
		await expect(badge).toHaveText("rust");

		// Verify the pre has the code-block class
		var pre = page.locator("#e2e-code-highlight-fixture pre.code-block");
		await expect(pre).toBeVisible();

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
