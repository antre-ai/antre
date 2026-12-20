const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

/**
 * Answer the listed RPC methods locally and record their params in
 * `window.__rpcCalls`.
 */
async function mockRpcs(page, responses) {
	await page.evaluate((table) => {
		window.__rpcCalls = [];
		window.__rpcTable = table;
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (!window.__rpcOriginalSend) window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const payload = window.__rpcTable[parsed?.method];
			if (payload === undefined) return window.__rpcOriginalSend(raw);
			window.__rpcCalls.push({ method: parsed.method, params: parsed.params });
			const resolve = state.pending?.[parsed.id];
			if (typeof resolve === "function") {
				delete state.pending[parsed.id];
				resolve({ ok: true, payload });
			}
		};
	}, responses);
}

function rpcCalls(page, method) {
	return page.evaluate((m) => (window.__rpcCalls || []).filter((c) => c.method === m).map((c) => c.params), method);
}

function toolResult(id, name, args, result) {
	return { role: "tool_result", tool_call_id: id, tool_name: name, arguments: args, success: true, result };
}

function chapter(id, title) {
	return toolResult(id, "mark_chapter", { title }, { title, summary: null });
}

function wrapUp(id, recap, ask, actions) {
	return toolResult(id, "wrap_up", { recap, ask, actions }, { recap, ask: ask ?? null, actions: actions ?? [] });
}

function reply(content) {
	return { role: "assistant", content, model: "m", provider: "p" };
}

async function showHistory(page, history, extra = {}) {
	await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
	await mockRpcs(page, {
		"sessions.switch": {
			entry: { key: "main", label: "main", messageCount: history.length },
			history,
			replying: false,
		},
		"sessions.versions": { key: "main", groups: [] },
		...extra,
	});
	await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
	await expect(page.locator("#messages .msg.user")).toHaveCount(history.filter((m) => m.role === "user").length);
}

test.describe("Chapters, next step and session proposals", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test.afterEach(async ({ page }) => {
		await page.evaluate(() => {
			const ws = window.__antre_modules?.state?.ws;
			if (ws && window.__rpcOriginalSend) ws.send = window.__rpcOriginalSend;
		});
	});

	test("chapters divide the conversation and the table of contents jumps to them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const filler = Array.from({ length: 12 }, (_, index) => reply(`step ${index}\n\n${"long text. ".repeat(40)}`));
		await showHistory(page, [
			{ role: "user", content: "fix the login bug" },
			chapter("c1", "Exploration"),
			...filler,
			chapter("c2", "Implementation"),
			reply("the fix"),
		]);

		const messages = page.locator("#messages");
		await expect(messages.getByRole("heading", { name: "Exploration", exact: true, level: 3 })).toBeVisible();
		const implementation = messages.getByRole("heading", { name: "Implementation", exact: true, level: 3 });
		await expect(implementation).toHaveCount(1);
		await expect(messages.getByText("mark_chapter")).toHaveCount(0);

		// A session opens at its end, one frame after it is drawn: before that, it would leave the top again.
		await expect(messages.getByText("the fix", { exact: true })).toBeInViewport();
		await messages.evaluate((el) => {
			el.scrollTop = 0;
		});
		const toc = page.getByRole("navigation", { name: "Chapters", exact: true });
		const tocButton = toc.getByRole("button", { name: "2 chapters", exact: true });
		const buttonBox = await tocButton.boundingBox();
		const firstMessage = await messages.locator(".msg.user").first().boundingBox();
		expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(firstMessage.y);
		await tocButton.click();
		await page.getByRole("menuitem", { name: "Implementation", exact: true }).click();
		await expect(implementation).toBeInViewport();
		// The row of the button covers the whole width of the messages, and not the heading.
		const row = await toc.boundingBox();
		const heading = await implementation.boundingBox();
		expect(heading.y).toBeGreaterThanOrEqual(row.y + row.height);
		const replies = await messages.locator(".msg.assistant").first().boundingBox();
		expect(row.x).toBeLessThanOrEqual(replies.x);
		const thread = await messages.boundingBox();
		expect(Math.round(row.y)).toBe(Math.round(thread.y));
		// Only the thread scrolls: the header and the composer keep their place.
		const moved = await messages.evaluate((el) => {
			const tops = [];
			for (let box = el.parentElement; box; box = box.parentElement) tops.push(box.scrollTop);
			return tops.filter(Boolean);
		});
		expect(moved).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("the next step box sits under the last message and its buttons answer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(
			page,
			[
				{ role: "user", content: "first task" },
				wrapUp("w1", "First task done.", null, []),
				reply("done with the first"),
				{ role: "user", content: "second task" },
				wrapUp("w2", "Tests pass. Nothing committed.", "Commit now?", [
					{ label: "Commit", action: "commit" },
					{ label: "Not yet" },
				]),
				reply("All set."),
			],
			{ "chat.send": { runId: "run-1" } },
		);

		const box = page.getByRole("region", { name: "Next step", exact: true });
		await expect(box).toHaveCount(1);
		await expect(box.getByText("Tests pass. Nothing committed.", { exact: true })).toBeVisible();
		await expect(box.getByText("Commit now?", { exact: true })).toBeVisible();
		const order = await page.evaluate(() => {
			const nodes = [...document.querySelectorAll("#messages .msg.assistant, #messages [data-testid=next-step]")];
			return nodes.map((node) => (node.dataset.testid === "next-step" ? "box" : node.textContent?.trim()));
		});
		expect(order.at(-1)).toBe("box");
		await expect(page.getByTestId("past-recap")).toContainText("First task done.");

		await box.getByRole("button", { name: "Not yet", exact: true }).press("Enter");
		await expect(box).toHaveCount(0);
		await expect(page.locator("#chatInput")).toBeFocused();
		await expect.poll(() => rpcCalls(page, "chat.send")).toEqual([expect.objectContaining({ text: "Not yet" })]);
		expect(pageErrors).toEqual([]);
	});

	test("an app action button opens the session's changes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(page, [
			{ role: "user", content: "task" },
			wrapUp("w1", "Done.", "Commit now?", [{ label: "Commit", action: "commit" }]),
			reply("Done."),
		]);
		await page
			.getByRole("region", { name: "Next step", exact: true })
			.getByRole("button", { name: "Commit", exact: true })
			.click();
		const dock = page.getByRole("complementary", { name: "Panes beside the session", exact: true });
		await expect(dock.getByRole("tab", { name: "Changes", exact: true })).toBeVisible();
		await dock.getByRole("button", { name: "Hide the panes", exact: true }).click();
		await expect(dock).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a proposed session starts with one click and can then be opened", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(
			page,
			[
				{ role: "user", content: "refactor auth" },
				toolResult(
					"call-p",
					"propose_session",
					{ title: "Update the auth docs", brief: "Document the new login flow in docs/src/auth.md." },
					{ title: "Update the auth docs", brief: "Document the new login flow in docs/src/auth.md." },
				),
				reply("Refactor done."),
			],
			{
				"sessions.proposals": { key: "main", started: {} },
				"sessions.start_proposal": { sessionKey: "session:child", brief: "b", created: true },
			},
		);

		const card = page.getByRole("region", { name: "Proposed session: Update the auth docs", exact: true });
		await card.getByText("Instructions", { exact: true }).click();
		await expect(card.getByText("Document the new login flow in docs/src/auth.md.", { exact: true })).toBeVisible();
		await card.getByRole("button", { name: "Start the session", exact: true }).click();
		expect(await rpcCalls(page, "sessions.start_proposal")).toEqual([{ key: "main", toolCallId: "call-p" }]);
		await expect(card.getByRole("button", { name: "Open the session", exact: true })).toBeVisible();
		await expect(card.getByRole("button", { name: "Start the session", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a proposal started earlier shows its session's status", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => {
			window.__antre_modules["stores/session-store"].sessionStore.upsert({
				key: "session:started-child",
				label: "Update the auth docs",
				messageCount: 2,
				updatedAt: Date.now(),
			});
			window.__antre_modules["stores/session-store"].sessionStore.getByKey("session:started-child").replying.value =
				true;
		});
		await showHistory(
			page,
			[
				{ role: "user", content: "refactor auth" },
				toolResult("call-q", "propose_session", { title: "Docs", brief: "b" }, { title: "Docs", brief: "b" }),
				reply("ok"),
			],
			{ "sessions.proposals": { key: "main", started: { "call-q": "session:started-child" } } },
		);
		const card = page.getByRole("region", { name: "Proposed session: Docs", exact: true });
		await expect(card.getByText("Running", { exact: true })).toBeVisible();
		await expect(card.getByRole("button", { name: "Open the session", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
