const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

// A very long session: far more rows than the window mounts, so the thread must
// render a sliding window and keep the scroll container short enough for the
// browser to represent (Chromium clamps a scrollable element at ~33.5M px).
const TOTAL = 2000;
const EARLY_INDEX = 40;
const LATE_INDEX = 1950;
// The window mounts ~400 rows; allow slack for grouping and overscan.
const MOUNT_CEILING = 600;
// 2000 rows unwindowed would be far taller; the container must stay well under this.
const HEIGHT_CEILING = 2_000_000;

function buildHistory() {
	const msgs = [];
	for (let i = 0; i < TOTAL; i++) {
		if (i === EARLY_INDEX) msgs.push(chapterMessage("Early chapter", i));
		else if (i === LATE_INDEX) msgs.push(chapterMessage("Late chapter", i));
		else if (i % 2 === 0) msgs.push({ role: "user", content: `question ${i}`, historyIndex: i });
		else {
			const code = `\`\`\`js\n${`const v${i} = ${i};\n`.repeat(4)}\`\`\``;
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

async function routePaginatedHistory(page, history) {
	await page.route("**/api/sessions/*/history*", async (route) => {
		const url = new URL(route.request().url());
		const cursor = url.searchParams.get("cursor");
		let scoped = cursor === null ? history : history.filter((m) => m.historyIndex < Number(cursor));
		if (scoped.length > 120) scoped = scoped.slice(scoped.length - 120);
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
}

async function openOmittedSession(page) {
	await page.evaluate((total) => {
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
							entry: { key: "main", label: "main", messageCount: total },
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
	}, TOTAL);
	await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
	await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
}

function metrics(page) {
	return page.evaluate(() => {
		const box = document.getElementById("messages");
		const rows = box.querySelectorAll("[data-history-index]");
		return {
			scrollHeight: box.scrollHeight,
			mounted: rows.length,
			firstIndex: Number(rows[0]?.dataset.historyIndex ?? -1),
			lastIndex: Number(rows[rows.length - 1]?.dataset.historyIndex ?? -1),
		};
	});
}

test.describe("A very long session renders a bounded window", () => {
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

	test("the container stays short and the DOM bounded while the whole history loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await routePaginatedHistory(page, buildHistory());
		await openOmittedSession(page);

		const messages = page.locator("#messages");
		// Opens at the tail: the newest message is in view.
		await expect(messages.getByText("question 1998", { exact: true })).toBeInViewport({ timeout: 15000 });

		// Scroll to the top repeatedly, loading every older page and sliding the window.
		// Throughout, the mounted rows and the container height must stay bounded.
		let worstMounted = 0;
		for (let i = 0; i < 120; i++) {
			const m = await metrics(page);
			worstMounted = Math.max(worstMounted, m.mounted);
			expect(m.mounted, "mounted rows must stay bounded").toBeLessThan(MOUNT_CEILING);
			expect(m.scrollHeight, "container height must stay far below the browser cap").toBeLessThan(HEIGHT_CEILING);
			if (m.firstIndex <= 1) break;
			await messages.evaluate((el) => {
				el.scrollTop = 0;
			});
			await expect
				.poll(
					async () =>
						page.evaluate(
							(prev) =>
								Number(
									document.getElementById("messages").querySelector("[data-history-index]")?.dataset.historyIndex ?? -1,
								) < prev,
							m.firstIndex,
						),
					{
						timeout: 15000,
					},
				)
				.toBe(true);
		}
		const top = await metrics(page);
		expect(top.firstIndex).toBeLessThanOrEqual(1);
		// The whole 2000-message history is loaded, yet far fewer rows are mounted.
		expect(worstMounted).toBeLessThan(MOUNT_CEILING);
		expect(pageErrors).toEqual([]);
	});

	test("the table of contents jumps to a chapter deep in the unloaded history", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await routePaginatedHistory(page, buildHistory());
		await openOmittedSession(page);

		const messages = page.locator("#messages");
		await expect(messages.getByText("question 1998", { exact: true })).toBeInViewport({ timeout: 15000 });

		const toc = page.getByRole("navigation", { name: "Chapters", exact: true });
		await toc.getByRole("button", { name: "2 chapters", exact: true }).click();
		await page.getByRole("menuitem", { name: "Early chapter", exact: true }).click();

		const early = messages.getByRole("heading", { name: "Early chapter", exact: true, level: 3 });
		await expect(early).toBeVisible({ timeout: 15000 });
		await expect(early).toBeInViewport();
		// Jumping deep into the history did not mount the whole thread.
		const m = await metrics(page);
		expect(m.mounted).toBeLessThan(MOUNT_CEILING);
		expect(pageErrors).toEqual([]);
	});

	test("jumping back to the latest returns to the live tail", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await routePaginatedHistory(page, buildHistory());
		await openOmittedSession(page);

		const messages = page.locator("#messages");
		await expect(messages.getByText("question 1998", { exact: true })).toBeInViewport({ timeout: 15000 });

		// Jump to an early chapter, then back to the latest.
		const toc = page.getByRole("navigation", { name: "Chapters", exact: true });
		await toc.getByRole("button", { name: "2 chapters", exact: true }).click();
		await page.getByRole("menuitem", { name: "Early chapter", exact: true }).click();
		await expect(messages.getByRole("heading", { name: "Early chapter", exact: true, level: 3 })).toBeInViewport({
			timeout: 15000,
		});

		await page.evaluate(() => window.__antre_modules["chat-ui"].scrollChatToBottom(true));
		await expect(messages.getByText("question 1998", { exact: true })).toBeInViewport({ timeout: 15000 });
		const m = await metrics(page);
		expect(m.mounted).toBeLessThan(MOUNT_CEILING);
		expect(pageErrors).toEqual([]);
	});
});
