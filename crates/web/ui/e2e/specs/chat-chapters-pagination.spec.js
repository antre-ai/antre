const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

// A long session: a chapter near the start (unloaded at first) and one near the
// end (in the first, tail page). Replies carry a code block so their height
// settles after the first paint, the shape that used to break scroll restore.
const TOTAL = 200;
const EARLY_INDEX = 4;
const LATE_INDEX = 150;

function buildHistory(total = TOTAL) {
	const msgs = [];
	for (let i = 0; i < total; i++) {
		if (i === EARLY_INDEX) {
			msgs.push(chapterMessage("Early chapter", i));
		} else if (i === LATE_INDEX) {
			msgs.push(chapterMessage("Late chapter", i));
		} else if (i % 2 === 0) {
			msgs.push({ role: "user", content: `question ${i}`, historyIndex: i });
		} else {
			const code = `\`\`\`js\n${`const value${i} = ${i};\n`.repeat(6)}\`\`\``;
			msgs.push({ role: "assistant", content: `Reply ${i}\n\n${code}`, model: "m", provider: "p", historyIndex: i });
		}
	}
	return msgs;
}

function chapterMessage(title, index) {
	return {
		role: "tool_result",
		tool_call_id: `chapter-${index}`,
		tool_name: "mark_chapter",
		arguments: { title },
		success: true,
		result: { title, summary: null },
		historyIndex: index,
	};
}

/**
 * The server endpoint that pages history, and sends the whole chapter list with
 * every page. Returns what the client asked: each request's limit, and the most
 * older-page requests that were in flight at once.
 */
async function routePaginatedHistory(page, history, delayOlderMs = 0) {
	const seen = { olderLimits: [], inFlight: 0, maxInFlight: 0 };
	await page.route("**/api/sessions/*/history*", async (route) => {
		const url = new URL(route.request().url());
		const cursor = url.searchParams.get("cursor");
		const limit = Math.min(500, Number(url.searchParams.get("limit")) || 120);
		if (cursor !== null) {
			seen.olderLimits.push(limit);
			seen.inFlight += 1;
			seen.maxInFlight = Math.max(seen.maxInFlight, seen.inFlight);
		}
		if (cursor !== null && delayOlderMs) await new Promise((r) => setTimeout(r, delayOlderMs));
		if (cursor !== null) seen.inFlight -= 1;
		let scoped = cursor === null ? history : history.filter((m) => m.historyIndex < Number(cursor));
		if (scoped.length > limit) scoped = scoped.slice(scoped.length - limit);
		const first = scoped[0]?.historyIndex ?? 0;
		const hasMore = first > 0;
		const chapters = history
			.filter((m) => m.tool_name === "mark_chapter")
			.map((m) => ({ index: m.historyIndex, title: m.result.title, summary: m.result.summary }));
		await route.fulfill({
			contentType: "application/json",
			body: JSON.stringify({
				history: scoped,
				historyCacheHit: false,
				hasMore,
				nextCursor: hasMore ? first : null,
				totalMessages: history.length,
				chapters,
				historyTruncated: false,
				historyDroppedCount: 0,
			}),
		});
	});
	return seen;
}

/** Switch into the session with history omitted, so the client loads it over HTTP. */
async function openOmittedSession(page, total = TOTAL) {
	await page.evaluate((count) => {
		window.__historyTotal = count;
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (!window.__rpcOriginalSend) window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const resolve = state.pending?.[parsed.id];
			if (parsed?.method === "sessions.switch") {
				if (resolve) {
					delete state.pending[parsed.id];
					resolve({
						ok: true,
						payload: {
							entry: { key: "main", label: "main", messageCount: window.__historyTotal || 200 },
							historyOmitted: true,
							replying: false,
						},
					});
				}
				return;
			}
			if (parsed?.method === "sessions.versions") {
				if (resolve) {
					delete state.pending[parsed.id];
					resolve({ ok: true, payload: { key: "main", groups: [] } });
				}
				return;
			}
			return window.__rpcOriginalSend(raw);
		};
	}, total);
	await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
	await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
}

test.describe("Chapters in a paginated session", () => {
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

	test("the table of contents lists chapters from the whole session, not only the loaded page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await routePaginatedHistory(page, buildHistory());
		await openOmittedSession(page);

		// Only the tail is loaded: the late chapter's divider is drawn, the early one is not.
		const messages = page.locator("#messages");
		await expect(messages.getByRole("heading", { name: "Late chapter", exact: true, level: 3 })).toBeVisible({
			timeout: 15000,
		});
		await expect(messages.getByRole("heading", { name: "Early chapter", exact: true, level: 3 })).toHaveCount(0);

		// The table of contents still lists both chapters.
		const toc = page.getByRole("navigation", { name: "Chapters", exact: true });
		const tocButton = toc.getByRole("button", { name: "2 chapters", exact: true });
		await expect(tocButton).toBeVisible();
		await tocButton.click();
		await expect(page.getByRole("menuitem", { name: "Early chapter", exact: true })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Late chapter", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("picking a chapter from an unloaded part loads it and scrolls to it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await routePaginatedHistory(page, buildHistory());
		await openOmittedSession(page);

		const messages = page.locator("#messages");
		await expect(messages.getByRole("heading", { name: "Late chapter", exact: true, level: 3 })).toBeVisible({
			timeout: 15000,
		});

		const toc = page.getByRole("navigation", { name: "Chapters", exact: true });
		await toc.getByRole("button", { name: "2 chapters", exact: true }).click();
		await page.getByRole("menuitem", { name: "Early chapter", exact: true }).click();

		// The earlier page loads and the reader is taken to the early chapter.
		const early = messages.getByRole("heading", { name: "Early chapter", exact: true, level: 3 });
		await expect(early).toBeVisible({ timeout: 15000 });
		await expect(early).toBeInViewport();
		expect(pageErrors).toEqual([]);
	});

	test("a chapter far back is reached in a few large pages, one request at a time", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const total = 1200;
		const seen = await routePaginatedHistory(page, buildHistory(total), 100);
		await openOmittedSession(page, total);

		const messages = page.locator("#messages");
		const toc = page.getByRole("navigation", { name: "Chapters", exact: true });
		await expect(toc.getByRole("button", { name: "2 chapters", exact: true })).toBeVisible({ timeout: 15000 });
		await toc.getByRole("button", { name: "2 chapters", exact: true }).click();
		await page.getByRole("menuitem", { name: "Early chapter", exact: true }).click();

		const early = messages.getByRole("heading", { name: "Early chapter", exact: true, level: 3 });
		await expect(early).toBeVisible({ timeout: 15000 });
		// 1080 older messages: three pages of up to 500, not nine of 120.
		const jumpPages = seen.olderLimits.filter((limit) => limit > 120);
		expect(jumpPages.length).toBeGreaterThan(0);
		expect(jumpPages.length).toBeLessThanOrEqual(3);
		expect(seen.maxInFlight).toBe(1);
		expect(pageErrors).toEqual([]);
	});

	test("loading older messages keeps the reader in place", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await routePaginatedHistory(page, buildHistory(), 400);
		await openOmittedSession(page);

		const messages = page.locator("#messages");
		const topRow = messages.locator("[data-history-index]").first();
		await expect(topRow).toBeVisible({ timeout: 15000 });
		// The tail page holds indices 80..199; wait until its top row has settled.
		await expect.poll(async () => Number(await topRow.getAttribute("data-history-index"))).toBe(80);

		// Scroll to the top of the loaded page to trigger the older-page load. The
		// 400ms route delay keeps that page from arriving before we read the
		// reference row below, so no fixed wait is needed to separate the phases.
		await messages.evaluate((el) => {
			el.scrollTop = 20;
		});
		const before = await page.evaluate(() => {
			const box = document.getElementById("messages");
			const row = box.querySelector("[data-history-index]");
			return { idx: row?.dataset.historyIndex, top: Math.round(row.getBoundingClientRect().top) };
		});

		// The older page arrives (indices 0..79). The reader must not be thrown
		// away: the reference row stays at the same place in the viewport.
		await expect(messages.locator('[data-history-index="79"]')).toHaveCount(1, { timeout: 15000 });
		const afterTop = await page.evaluate((idx) => {
			const box = document.getElementById("messages");
			const row = box.querySelector(`[data-history-index="${idx}"]`);
			return row ? Math.round(row.getBoundingClientRect().top) : null;
		}, before.idx);
		expect(afterTop).not.toBeNull();
		expect(Math.abs(afterTop - before.top)).toBeLessThan(8);
		expect(pageErrors).toEqual([]);
	});
});
