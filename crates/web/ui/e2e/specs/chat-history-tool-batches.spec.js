const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

// Turns of one question, a batch of finished calls and a reply. Pages of 120
// messages then start and end in the middle of a batch. Some calls could not
// run, as when a hook blocks a command.
const TURNS = 10;
const BATCH = 40;
const PER_TURN = BATCH + 2;
const FIRST_PAGE_START = TURNS * PER_TURN - 120;
const CUT_TURN = Math.floor(FIRST_PAGE_START / PER_TURN);
const CUT_TURN_LAST_CALL = CUT_TURN * PER_TURN + BATCH;

function buildHistory() {
	const msgs = [];
	let index = 0;
	for (let turn = 0; turn < TURNS; turn++) {
		msgs.push({ role: "user", content: `question ${turn}`, historyIndex: index++ });
		for (let call = 0; call < BATCH; call++) {
			const blocked = call % 7 === 3;
			msgs.push({
				role: "tool_result",
				tool_call_id: `call-${turn}-${call}`,
				run_id: `run-${turn}`,
				tool_name: "exec",
				arguments: { command: `echo ${turn}-${call}` },
				success: !blocked,
				result: blocked ? undefined : { stdout: `${turn}-${call}\n`, stderr: "", exit_code: 0 },
				error: blocked ? "exec blocked by hook" : undefined,
				historyIndex: index++,
			});
		}
		msgs.push({
			role: "assistant",
			content: `Reply ${turn}`,
			model: "m",
			provider: "p",
			run_id: `run-${turn}`,
			historyIndex: index++,
		});
	}
	return msgs;
}

/** With `holdOlder`, the older pages wait for `seen.release()`. */
async function routePaginatedHistory(page, history, { holdOlder = false } = {}) {
	let release = null;
	const released = holdOlder ? new Promise((resolve) => (release = resolve)) : Promise.resolve();
	const seen = { older: 0, release: () => release?.() };
	await page.route("**/api/sessions/*/history*", async (route) => {
		const url = new URL(route.request().url());
		const cursor = url.searchParams.get("cursor");
		const limit = Math.min(500, Number(url.searchParams.get("limit")) || 120);
		if (cursor !== null) {
			seen.older += 1;
			await released;
		}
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

/** Switch into the session with history omitted, so the client loads it over HTTP. */
async function openOmittedSession(page, total) {
	await page.evaluate((count) => {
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
							entry: { key: "main", label: "main", messageCount: count },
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

test.describe("Finished calls loaded with older messages", () => {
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

	test("stay folded in whole batches when a page starts in the middle of one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const history = buildHistory();
		const seen = await routePaginatedHistory(page, history);
		await openOmittedSession(page, history.length);

		const messages = page.locator("#messages");
		await expect(messages.getByText(`Reply ${TURNS - 1}`, { exact: true })).toBeVisible({ timeout: 15000 });

		await scrollToFirstQuestion(messages);
		expect(seen.older).toBeGreaterThan(0);

		const groups = messages.getByTestId("tool-group");
		await expect(groups.first()).toBeVisible();
		const counts = await groups.evaluateAll((nodes) => nodes.map((node) => node.dataset.toolCount));
		// The pages are stitched back into whole batches. Only the rendered
		// window, which mounts part of a long thread, may cut its last one.
		expect(counts.length).toBeGreaterThan(1);
		expect(new Set(counts.slice(0, -1))).toEqual(new Set([String(BATCH)]));
		for (const toggle of await messages.getByTestId("tool-group-toggle").all()) {
			await expect(toggle).toHaveAttribute("aria-expanded", "false");
		}
		await expect(messages.locator(".tool-group-body:not([hidden])")).toHaveCount(0);
		await expect(messages.getByTestId("tool-running")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("keep the reader's choice when older calls join the group", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const history = buildHistory();
		// The folded first page may not fill the thread, and the older one would then come before the group is opened.
		const seen = await routePaginatedHistory(page, history, { holdOlder: true });
		await openOmittedSession(page, history.length);

		const messages = page.locator("#messages");
		await expect(messages.getByText(`Reply ${TURNS - 1}`, { exact: true })).toBeVisible({ timeout: 15000 });

		// The first page starts inside this group: open it, then load what came before.
		const cutGroup = messages
			.getByTestId("tool-group")
			.filter({ has: page.locator(`[data-history-index="${CUT_TURN_LAST_CALL}"]`) });
		await expect(cutGroup).toHaveAttribute("data-tool-count", String(CUT_TURN_LAST_CALL - FIRST_PAGE_START + 1));
		await expect(cutGroup.getByTestId("tool-group-toggle")).toHaveAttribute("aria-expanded", "false");
		await cutGroup.getByTestId("tool-group-toggle").click();
		await expect(cutGroup.getByTestId("tool-group-toggle")).toHaveAttribute("aria-expanded", "true");

		seen.release();
		await scrollToFirstQuestion(messages);
		await expect(cutGroup).toHaveAttribute("data-tool-count", String(BATCH));
		await expect(cutGroup.getByTestId("tool-group-toggle")).toHaveAttribute("aria-expanded", "true");
		expect(pageErrors).toEqual([]);
	});
});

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
