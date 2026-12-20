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

async function stream(page, runId, parts) {
	for (const text of parts) await chatEvent(page, { state: "delta", runId, text });
}

async function finish(page, runId, text, messageIndex) {
	await chatEvent(page, { state: "final", runId, text, messageIndex, replyMedium: "text" });
}

test.describe("Streaming markdown", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("finished blocks keep their DOM nodes while the reply streams", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-md-stable";
		await stream(page, runId, ["## Steps\n\n- one\n- two\n\nThen a para"]);
		const reply = page.locator("#messages .msg.assistant");
		await expect(reply.locator("h2")).toHaveText("Steps");
		await reply.locator("h2").evaluate((el) => {
			el.dataset.e2eMarker = "kept";
		});
		await reply.locator("ul").evaluate((el) => {
			el.dataset.e2eMarker = "kept";
		});
		await stream(page, runId, ["graph that grows.", "\n\n> quoted", " text"]);
		await expect(reply.locator("blockquote")).toHaveText("quoted text");
		await expect(reply.locator("h2")).toHaveAttribute("data-e2e-marker", "kept");
		await expect(reply.locator("ul")).toHaveAttribute("data-e2e-marker", "kept");
		await finish(page, runId, "## Steps\n\n- one\n- two\n\nThen a paragraph that grows.\n\n> quoted text", 994001);
		await expect(reply.locator("h2")).toHaveAttribute("data-e2e-marker", "kept");
		await expect(reply.locator("p").first()).toHaveText("Then a paragraph that grows.");
		expect(pageErrors).toEqual([]);
	});

	test("the last block shows unfinished formatting as it will look", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-md-partial";
		await stream(page, runId, ["Use **bold te"]);
		const reply = page.locator("#messages .msg.assistant");
		await expect(reply.locator("strong")).toHaveText("bold te");
		await expect(reply).not.toContainText("**");
		await stream(page, runId, ["xt** and see [the docs](https://exa"]);
		await expect(reply.locator("strong")).toHaveText("bold text");
		await expect(reply).toContainText("and see the docs");
		await expect(reply.locator("a")).toHaveCount(0);
		await stream(page, runId, ["mple.com) now."]);
		await expect(reply.getByRole("link", { name: "the docs" })).toHaveAttribute("href", "https://example.com");
		expect(pageErrors).toEqual([]);
	});

	test("an open code fence streams as plain code and is highlighted once closed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-md-code";
		await stream(page, runId, ["Code:\n\n```js\nconst a = 1;\n"]);
		const code = page.locator("#messages .msg.assistant pre.code-block code");
		await expect(code).toHaveText("const a = 1;\n");
		await expect(code).not.toHaveClass(/shiki/);
		await stream(page, runId, ["const b = 2;\n```\n\nDone."]);
		await finish(page, runId, "Code:\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\nDone.", 994002);
		await expect(code).toHaveClass(/shiki/, { timeout: 15_000 });
		await expect(code.locator("span[style]").first()).toBeVisible();
		await expect(code).toHaveText("const a = 1;\nconst b = 2;");
		await expect(page.locator("#messages .msg.assistant .code-lang-badge")).toHaveText("js");
		expect(pageErrors).toEqual([]);
	});

	test("a table streams in without its delimiter row flashing as text", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-md-table";
		await stream(page, runId, ["Scores:\n\n| Name | Score |\n|--"]);
		const reply = page.locator("#messages .msg.assistant");
		await expect(reply).toContainText("| Name | Score |");
		await expect(reply).not.toContainText("|--");
		await stream(page, runId, ["---|------:|\n| Ada | **9"]);
		const table = reply.locator("table.msg-table");
		await expect(table.locator("th")).toHaveText(["Name", "Score"]);
		await expect(table.locator("td strong")).toHaveText("9");
		await expect(reply).not.toContainText("**");
		await stream(page, runId, ["** |\n\nAbout ~5 min to ~10 min."]);
		await expect(reply.locator("del")).toHaveCount(0);
		await finish(
			page,
			runId,
			"Scores:\n\n| Name | Score |\n|------|------:|\n| Ada | **9** |\n\nAbout ~5 min to ~10 min.",
			994005,
		);
		await expect(table.locator("td").nth(1)).toHaveClass(/text-right/);
		await expect(reply.locator("p").last()).toHaveText("About ~5 min to ~10 min.");
		expect(pageErrors).toEqual([]);
	});

	test("raw HTML shows as text and unsafe links are not clickable", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => {
			window.__e2eInjected = false;
		});
		await finish(
			page,
			"run-md-html",
			'<img src=x onerror="window.__e2eInjected=true">\n\nA [bad](javascript:window.__e2eInjected=true) link, an ![pixel](data:image/png;base64,AA) and **&lt;b&gt;** text.',
			994003,
		);
		const reply = page.locator("#messages .msg.assistant");
		await expect(reply).toContainText('<img src=x onerror="window.__e2eInjected=true">');
		await expect(reply.locator("img")).toHaveCount(0);
		await expect(reply.locator("a")).toHaveCount(0);
		await expect(reply.locator("strong")).toHaveText("<b>");
		expect(await page.evaluate(() => window.__e2eInjected)).toBe(false);
		expect(pageErrors).toEqual([]);
	});

	test("tables, task lists and ASCII tables render as elements", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await finish(
			page,
			"run-md-tables",
			"| Name | Score |\n|:-----|------:|\n| Ada | **9** |\n\n- [x] shipped\n- [ ] tested\n\n+-----+-----+\n| key | val |\n+-----+-----+\n| a   | 1   |\n+-----+-----+",
			994004,
		);
		const reply = page.locator("#messages .msg.assistant");
		const tables = reply.locator("table.msg-table");
		await expect(tables).toHaveCount(2);
		await expect(tables.first().locator("th")).toHaveText(["Name", "Score"]);
		await expect(tables.first().locator("td").nth(1)).toHaveClass(/text-right/);
		await expect(tables.first().locator("td strong")).toHaveText("9");
		await expect(reply.locator('input[type="checkbox"]')).toHaveCount(2);
		const done = reply.getByRole("checkbox").first();
		await expect(done).toBeChecked();
		// It says what was done: not a control that is blocked.
		await expect(done).toHaveCSS("opacity", "1");
		await expect(done).toHaveCSS("appearance", "none");
		await expect(tables.nth(1).locator("td")).toHaveText(["a", "1"]);
		expect(pageErrors).toEqual([]);
	});

	test("titled notices render their markdown", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "notice", title: "Sandbox", message: "now *enabled*" });
		const notice = page.locator("#messages .msg.system-notice").last();
		await expect(notice).toHaveText("Sandbox: now enabled");
		await expect(notice.locator("strong")).toHaveText("Sandbox");
		await expect(notice.locator("em")).toHaveText("enabled");
		expect(pageErrors).toEqual([]);
	});
});
