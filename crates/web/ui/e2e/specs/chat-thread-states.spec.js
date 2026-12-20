const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

/** Answer every `method` RPC in the page: `answers` in turn, then the last of them. */
async function answerRpc(page, method, answers) {
	await page.evaluate(
		({ targetMethod, results }) => {
			const { state } = window.__antre_modules;
			const send = state.ws.send.bind(state.ws);
			const left = [...results];
			window.__sent = [];
			state.ws.send = (raw) => {
				const message = JSON.parse(raw);
				if (message.method !== targetMethod) return send(raw);
				window.__sent.push(message.params);
				const resolve = state.pending[message.id];
				delete state.pending[message.id];
				resolve(left.length > 1 ? left.shift() : left[0]);
			};
		},
		{ targetMethod: method, results: answers },
	);
}

const refused = (message) => ({ ok: false, error: { message } });

async function sendMessage(page, text) {
	const input = page.getByRole("textbox", { name: "Message box" });
	await input.fill(text);
	await input.press("Enter");
}

async function switchTo(page, key, search) {
	await page.evaluate(
		([sessionKey, context]) => window.__antre_modules.sessions.switchSession(sessionKey, context),
		[key, search],
	);
	await waitForChatSessionReady(page);
}

test.describe("States of the thread", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
		await expect(page.locator("#messages .msg")).toHaveCount(0);
	});

	test("a reset that is refused says why, and nothing turns any more", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await answerRpc(page, "sessions.reset", [refused("the session is in use")]);
		await sendMessage(page, "/reset");
		const messages = page.locator("#messages");
		await expect(
			messages.getByText("Could not clear the conversation: the session is in use", { exact: true }),
		).toBeVisible();
		await expect(messages.getByText("Clearing the conversation", { exact: false })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("sending a refused message again leaves the error of the other one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await answerRpc(page, "chat.send", [
			refused("no credit"),
			refused("too long"),
			{ ok: true, payload: { runId: "run-again" } },
		]);
		const errors = page.locator("#messages").getByTestId("thread-error");
		await sendMessage(page, "first message");
		await expect(errors.filter({ hasText: "no credit" })).toHaveCount(1);
		await sendMessage(page, "second message");
		await expect(errors).toHaveCount(2);

		await errors.filter({ hasText: "no credit" }).getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await expect(errors).toHaveCount(1);
		await expect(page.locator("#chatInput")).toBeFocused();
		await expect(errors).toContainText("too long");
		// The server adds the message at the end, and so does the thread.
		await expect(page.locator("#messages .msg.user")).toHaveCount(2);
		await expect(page.locator("#messages .msg.user").last()).toContainText("first message");
		expect((await page.evaluate(() => window.__sent)).map((params) => params.text)).toEqual([
			"first message",
			"second message",
			"first message",
		]);
		expect(pageErrors).toEqual([]);
	});

	test("a message comes in without moving for who asked the system for less motion", async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await chatEvent(page, { state: "final", runId: "run-still", text: "Here it is." });
		const message = page.locator("#messages .msg.assistant");
		await expect(message).toContainText("Here it is.");
		await expect(message).toHaveCSS("animation-name", "none");
	});

	test("Continue under an error leaves the keyboard in the message box", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await answerRpc(page, "chat.send", [{ ok: true, payload: { runId: "run-on" } }]);
		await chatEvent(page, {
			state: "error",
			runId: "run-cut",
			error: { type: "stream_interrupted", title: "Cut", detail: "The answer stopped.", canContinue: true },
		});
		await page.locator("#messages").getByRole("button", { name: "Continue", exact: true }).press("Enter");
		await expect(page.locator("#chatInput")).toBeFocused();
		expect(await page.evaluate(() => window.__sent.length)).toBe(1);
		expect(pageErrors).toEqual([]);
	});

	test("a refused message can still be sent again after a visit to another session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await answerRpc(page, "chat.send", [refused("no credit"), { ok: true, payload: { runId: "run-later" } }]);
		await sendMessage(page, "a message to keep");
		const errors = page.locator("#messages").getByTestId("thread-error");
		await expect(errors).toHaveCount(1);
		await switchTo(page, "session:elsewhere");
		await expect(errors).toHaveCount(0);
		await switchTo(page, "main");
		await expect(page.locator("#messages .msg.user")).toHaveCount(1);
		await expect(errors).toContainText("no credit");
		await errors.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(errors).toHaveCount(0);
		expect((await page.evaluate(() => window.__sent)).map((params) => params.text)).toEqual([
			"a message to keep",
			"a message to keep",
		]);
		expect(pageErrors).toEqual([]);
	});

	test("the wait before the next try counts down, then the agent thinks again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const status = page.getByTestId("working-status");
		await chatEvent(page, {
			state: "retrying",
			runId: "run-retry",
			error: { type: "rate_limit_exceeded" },
			retryAfterMs: 3000,
		});
		await expect(status).toHaveText(/^Too many requests for the provider · retrying in [23]s$/);
		await expect(status).toHaveText(/ · retrying in 1s$/);
		await expect(status).toHaveText(/^Thinking · \d+s$/);
		await chatEvent(page, { state: "aborted", runId: "run-retry" });
		await expect(status).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a countdown is not read again each time it changes, its end is", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		/** What says whether a change of this text is announced: the nearest live region around it. */
		const region = (text) =>
			text.evaluate((element) => {
				const around = element.closest("[aria-live], [role=alert], [role=status]");
				return around?.getAttribute("aria-live") ?? around?.getAttribute("role") ?? null;
			});
		const soon = Date.now() + 2500;
		await chatEvent(page, {
			state: "error",
			runId: "run-limit",
			error: { type: "usage_limit_reached", title: "Usage limit reached", detail: "Later.", resetsAt: soon },
		});
		await chatEvent(page, { state: "quota_wait", provider: "kimi-code", resetsAt: soon, nextAttemptAt: soon });
		const error = page.locator("#messages").getByTestId("thread-error");
		const wait = page.getByTestId("quota-wait-status");
		await expect(error).toHaveRole("alert");
		expect(await region(error.getByText("Resets in 1m", { exact: true }))).toBe("off");
		expect(await region(wait.getByText(/^kimi-code quota used up — resuming automatically at /))).toBe("off");

		expect(await region(error.getByText("The limit should be reset by now. Try again.", { exact: true }))).toBe(
			"alert",
		);
		await expect(wait).toBeVisible();
		await chatEvent(page, { state: "quota_wait_cancelled" });
		expect(pageErrors).toEqual([]);
	});

	test("a local model that fails to load stops saying that it loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "system-event", {
			event: "local-llm.lifecycle",
			payload: { modelId: "tiny-model", state: "loading", reason: "manual" },
		});
		const loading = page.locator("#messages").getByText(/tiny-model/);
		await expect(loading).toBeVisible();
		await chatEvent(page, { state: "error", runId: "run-load", message: "failed to load model: out of memory" });
		await expect(page.locator("#messages").getByText(/out of memory/)).toBeVisible();
		await expect(loading).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("each screenshot is saved under a name of its own", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const run = { runId: "run-shot", toolCallId: "shot-1", toolName: "browser", arguments: { action: "screenshot" } };
		await chatEvent(page, { state: "tool_call_start", ...run });
		await chatEvent(page, { state: "tool_call_end", ...run, success: true, result: { screenshot: PNG } });
		const link = page.locator("#messages").getByRole("link", { name: "Download the screenshot", exact: true });
		if (!(await link.isVisible())) await page.locator("#messages [data-tool-state] button").first().click();
		const saved = [];
		for (let round = 0; round < 2; round++) {
			const download = page.waitForEvent("download");
			await link.click();
			saved.push((await download).suggestedFilename());
		}
		expect(saved[0]).toMatch(/^screenshot-\d+\.png$/);
		expect(saved[1]).not.toBe(saved[0]);
		expect(pageErrors).toEqual([]);
	});

	test.describe("a long history", () => {
		const PAGE = 30;
		const message = (index) => ({
			role: index % 2 ? "assistant" : "user",
			content: `Paragraph ${index}: ${"a line of text that takes some room in the thread. ".repeat(8)}`,
			historyIndex: index,
			...(index % 2 ? { run_id: `run-${index}`, model: "m", provider: "p" } : { seq: index + 1 }),
		});

		test.beforeEach(async ({ page }) => {
			await page.route("**/api/sessions/main/history**", async (route) => {
				const isLast = !new URL(route.request().url()).searchParams.has("cursor");
				const first = isLast ? PAGE : 0;
				await route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						history: Array.from({ length: PAGE }, (_, place) => message(first + place)),
						hasMore: isLast,
						nextCursor: isLast ? PAGE : null,
						totalMessages: 2 * PAGE,
					}),
				});
			});
		});

		const distanceToEnd = (page) =>
			page.locator("#messages").evaluate((box) => Math.round(box.scrollHeight - box.scrollTop - box.clientHeight));

		const twoFrames = (page) =>
			page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

		for (const seenBefore of [false, true]) {
			test(`a search result stays in view, ${seenBefore ? "in a session seen before" : "at the first visit"}`, async ({
				page,
			}) => {
				const pageErrors = watchPageErrors(page);
				if (seenBefore) await switchTo(page, "main");
				await switchTo(page, "session:elsewhere");
				await switchTo(page, "main", { query: "paragraph 40", messageIndex: 40 });
				const result = page.locator('#messages [data-history-index="40"]');
				await expect(result).toHaveClass(/search-highlight-msg/);
				await expect(result).toBeInViewport();
				await expect.poll(() => distanceToEnd(page)).toBeGreaterThan(1000);
				// What comes next does not take the reader away either.
				await chatEvent(page, { state: "delta", runId: "run-next", text: "A new reply" });
				await expect(page.getByTestId("new-messages")).toBeVisible();
				await expect(result).toBeInViewport();
				await chatEvent(page, { state: "aborted", runId: "run-next" });
				expect(pageErrors).toEqual([]);
			});
		}

		test("older messages that do not come are asked for again only by the reader", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			let asked = 0;
			let isDown = true;
			await page.route(/\/api\/sessions\/main\/history.*[?&]cursor=/, async (route) => {
				asked += 1;
				if (isDown) await route.fulfill({ status: 503, json: { error: "restarting" } });
				else await route.fallback();
			});
			await switchTo(page, "session:elsewhere");
			await switchTo(page, "main");
			const thread = page.locator("#messages");
			const goToTop = () =>
				thread.evaluate((box) => {
					box.scrollTop = 0;
				});
			await expect(thread.locator(".msg")).toHaveCount(PAGE);
			await expect.poll(() => distanceToEnd(page)).toBeLessThan(2);
			// The thread goes to its end once more in the frame that follows the load.
			await twoFrames(page);
			await goToTop();
			const failure = thread.getByRole("alert");
			await expect(failure).toContainText("Could not load the older messages: restarting");
			await expect(failure).toBeInViewport();
			// Scrolling again asks for nothing, and what is there stays.
			await thread.evaluate((box) => {
				box.scrollTop = 400;
			});
			await goToTop();
			await twoFrames(page);
			expect(asked).toBe(1);
			await expect(thread.locator(".msg")).toHaveCount(PAGE);

			const retry = failure.getByRole("button", { name: "Retry", exact: true });
			await retry.press("Enter");
			await expect.poll(() => asked).toBe(2);
			await expect(retry).toBeEnabled();
			await expect(retry).toBeFocused();
			isDown = false;
			await retry.press("Enter");
			await expect(thread.locator(".msg")).toHaveCount(2 * PAGE);
			await expect(failure).toHaveCount(0);
			await expect(page.locator("#chatInput")).toBeFocused();
			expect(asked).toBe(3);
			// The reader stays at the message that was on screen.
			await expect(thread.locator('[data-history-index="30"]')).toBeInViewport();
			expect(pageErrors).toEqual([]);
		});

		test("loading older messages does not say that there are new ones", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await switchTo(page, "session:elsewhere");
			await switchTo(page, "main");
			const rows = page.locator("#messages .msg");
			await expect(rows).toHaveCount(PAGE);
			await expect.poll(() => distanceToEnd(page)).toBeLessThan(2);
			// The thread goes to its end once more in the frame that follows the load.
			await twoFrames(page);
			await page.evaluate(() => {
				window.__newMessagesSeen = 0;
				new MutationObserver(() => {
					if (document.querySelector("[data-testid=new-messages]")) window.__newMessagesSeen += 1;
				}).observe(document.getElementById("messages"), { childList: true, subtree: true });
			});
			await page.locator("#messages").evaluate((box) => {
				box.scrollTop = 0;
			});
			await expect(rows).toHaveCount(2 * PAGE);
			// The reader keeps the message that was on screen.
			await expect(page.locator(`#messages [data-history-index="${PAGE}"]`)).toBeInViewport();
			expect(await page.evaluate(() => window.__newMessagesSeen)).toBe(0);
			expect(pageErrors).toEqual([]);
		});
	});
});
