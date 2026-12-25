const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

// A thread longer than what `sessions.switch` sends inline: the switch brings
// its tail, and the pages before it come over HTTP.
const TOTAL = 400;
const INLINE = 150;

/** With `padding`, each answer carries that many more characters. */
function buildHistory(padding = 0) {
	const filler = padding > 0 ? `\n\n${"lorem ipsum ".repeat(Math.ceil(padding / 12))}` : "";
	return Array.from({ length: TOTAL }, (_, index) =>
		index % 2 === 0
			? { role: "user", content: `question ${index / 2}`, historyIndex: index, created_at: 1000 + index }
			: {
					role: "assistant",
					content: `answer ${(index - 1) / 2}${filler}`,
					historyIndex: index,
					created_at: 1000 + index,
				},
	);
}

async function routeHistoryPages(page, history) {
	const seen = { older: 0 };
	await page.route("**/api/sessions/*/history*", async (route) => {
		const url = new URL(route.request().url());
		const cursor = url.searchParams.get("cursor");
		const limit = Math.min(500, Number(url.searchParams.get("limit")) || 120);
		if (cursor !== null) seen.older += 1;
		let scoped = cursor === null ? history : history.filter((m) => m.historyIndex < Number(cursor));
		if (scoped.length > limit) scoped = scoped.slice(scoped.length - limit);
		const first = scoped[0]?.historyIndex ?? 0;
		const hasMore = first > 0;
		await route.fulfill({
			contentType: "application/json",
			body: JSON.stringify({
				history: scoped,
				historyCacheHit: false,
				hasMore,
				nextCursor: hasMore ? first : null,
				totalMessages: history.length,
				chapters: [],
				historyTruncated: false,
				historyDroppedCount: 0,
			}),
		});
	});
	return seen;
}

/**
 * Answers `sessions.switch` with `window.__switchPayload`: the tail of the
 * thread inline, trimmed as the server trims it.
 */
async function answerSwitchWith(page, payload) {
	await page.evaluate((next) => {
		window.__switchPayload = next;
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (window.__rpcOriginalSend) return;
		window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const resolve = state.pending?.[parsed.id];
			const answer =
				parsed?.method === "sessions.switch"
					? window.__switchPayload
					: parsed?.method === "sessions.versions"
						? { key: "main", groups: [] }
						: null;
			if (!answer) return window.__rpcOriginalSend(raw);
			if (resolve) {
				delete state.pending[parsed.id];
				resolve({ ok: true, payload: answer });
			}
		};
	}, payload);
}

function inlineTail(history, extra = {}) {
	return {
		entry: { key: "main", label: "main", messageCount: history.length },
		history: history.slice(history.length - INLINE),
		historyTruncated: true,
		historyDroppedCount: history.length - INLINE,
		replying: false,
		...extra,
	};
}

/** Scroll to the top until the first question is in, page after page. */
async function scrollToFirstQuestion(messages) {
	await expect
		.poll(
			async () => {
				await messages.evaluate((box) => {
					box.scrollTop = 0;
					box.dispatchEvent(new Event("scroll"));
				});
				return messages.getByText("question 0", { exact: true }).count();
			},
			{ timeout: 30000, intervals: [300] },
		)
		.toBe(1);
}

async function switchToMain(page) {
	await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
}

test.describe("Scrolling back to the first message after a session switch", () => {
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
			window.__rpcOriginalSend = undefined;
		});
	});

	test("a trimmed inline history without paging fields still pages back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const history = buildHistory();
		const seen = await routeHistoryPages(page, history);
		// Older servers answer the switch without `hasMore` nor `nextCursor`.
		await answerSwitchWith(page, inlineTail(history));
		await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
		await switchToMain(page);

		const messages = page.locator("#messages");
		await expect(messages.getByText(`answer ${TOTAL / 2 - 1}`)).toBeVisible({ timeout: 15000 });
		await scrollToFirstQuestion(messages);
		expect(seen.older).toBeGreaterThan(0);
		expect(pageErrors).toEqual([]);
	});

	test("switching back keeps the pages already loaded, and the way to the first message", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const history = buildHistory();
		const seen = await routeHistoryPages(page, history);
		const tail = inlineTail(history, { hasMore: true, nextCursor: TOTAL - INLINE });
		await answerSwitchWith(page, tail);
		await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
		await switchToMain(page);

		const messages = page.locator("#messages");
		await expect(messages.getByText(`answer ${TOTAL / 2 - 1}`)).toBeVisible({ timeout: 15000 });
		await scrollToFirstQuestion(messages);

		// The same tail again, as when the user comes back to the session.
		const olderBefore = seen.older;
		await switchToMain(page);
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						window.__antre_modules["stores/session-history-cache"]
							.getSessionHistory("main")
							?.map((message) => message.historyIndex)[0],
				),
			)
			.toBe(0);
		await scrollToFirstQuestion(messages);
		expect(seen.older).toBe(olderBefore);

		// A cache hit sends no history: the cache still reaches the first message.
		await answerSwitchWith(page, { ...tail, history: [], historyCacheHit: true });
		await switchToMain(page);
		await scrollToFirstQuestion(messages);
		expect(pageErrors).toEqual([]);
	});

	test("the pages of a thread larger than the cache budget all stay reachable", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// About 6 MB: three times what the cache keeps of a session in the background.
		const history = buildHistory(30_000);
		const seen = await routeHistoryPages(page, history);
		await answerSwitchWith(
			page,
			inlineTail(history, { history: history.slice(TOTAL - 60), hasMore: true, nextCursor: TOTAL - 60 }),
		);
		await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
		await switchToMain(page);

		const messages = page.locator("#messages");
		await expect(messages.getByText(`answer ${TOTAL / 2 - 1}`)).toBeVisible({ timeout: 15000 });
		await scrollToFirstQuestion(messages);
		expect(seen.older).toBeGreaterThan(0);
		const first = await page.evaluate(
			() => window.__antre_modules["stores/session-history-cache"].getSessionHistory("main")?.[0]?.historyIndex,
		);
		expect(first).toBe(0);
		expect(pageErrors).toEqual([]);
	});

	test("a cache hit over a partial cache leaves the older pages to load", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const history = buildHistory();
		const seen = await routeHistoryPages(page, history);
		await page.evaluate(
			(tail) => window.__antre_modules["stores/session-history-cache"].replaceSessionHistory("main", tail),
			history.slice(TOTAL - INLINE),
		);
		await answerSwitchWith(page, {
			entry: { key: "main", label: "main", messageCount: TOTAL },
			history: [],
			historyCacheHit: true,
			replying: false,
		});
		await switchToMain(page);

		const messages = page.locator("#messages");
		await expect(messages.getByText(`answer ${TOTAL / 2 - 1}`)).toBeVisible({ timeout: 15000 });
		await scrollToFirstQuestion(messages);
		expect(seen.older).toBeGreaterThan(0);
		expect(pageErrors).toEqual([]);
	});
});
