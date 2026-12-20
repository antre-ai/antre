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

/** Answer the next `method` RPC locally with `payload` (the server is not called). */
async function mockNextRpc(page, method, payload) {
	await page.evaluate(
		({ targetMethod, responsePayload }) => {
			const state = window.__antre_modules.state;
			const ws = state.ws;
			const originalSend = ws.send.bind(ws);
			ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method === targetMethod) {
					ws.send = originalSend;
					const resolve = state.pending?.[parsed.id];
					if (typeof resolve === "function") {
						delete state.pending[parsed.id];
						resolve({ ok: true, payload: responsePayload });
					}
					return;
				}
				originalSend(raw);
			};
		},
		{ targetMethod: method, responsePayload: payload },
	);
}

test.describe("Chat transcript components", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
		await expect(page.locator("#messages .msg.assistant")).toHaveCount(0);
	});

	test("streaming keeps earlier markdown blocks in place and settles into one reply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-stream-blocks";
		await chatEvent(page, { state: "delta", runId, text: "# Plan\n\nFirst paragraph." });
		const reply = page.locator("#messages .msg.assistant");
		await expect(reply).toHaveCount(1);
		await expect(reply.locator("h1")).toHaveText("Plan");
		// Tag the heading's DOM node: a full re-render would replace it.
		await reply.locator("h1").evaluate((el) => {
			el.dataset.e2eMarker = "kept";
		});
		await chatEvent(page, { state: "delta", runId, text: "\n\nSecond paragraph" });
		await chatEvent(page, { state: "delta", runId, text: " grows." });
		await expect(reply).toContainText("Second paragraph grows.");
		await expect(reply.locator("h1")).toHaveAttribute("data-e2e-marker", "kept");

		await chatEvent(page, {
			state: "final",
			runId,
			text: "# Plan\n\nFirst paragraph.\n\nSecond paragraph grows.",
			messageIndex: 990001,
			model: "test-model",
			provider: "test-provider",
			replyMedium: "text",
		});
		await expect(reply).toHaveCount(1);
		await expect(reply).not.toHaveClass(/streaming/);
		await expect(reply.locator(".msg-model-footer").getByText("test-model", { exact: true })).toBeVisible();
		await expect(reply.locator(".msg-model-footer").getByText("test-provider", { exact: true })).toBeVisible();
		await expect(reply.getByTestId("reply-actions")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("a tool call between deltas splits the reply around its card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-split";
		await chatEvent(page, { state: "delta", runId, text: "Let me look." });
		await chatEvent(page, {
			state: "tool_call_start",
			runId,
			toolCallId: "split-1",
			toolName: "exec",
			arguments: { command: "ls" },
		});
		await chatEvent(page, {
			state: "tool_call_end",
			runId,
			toolCallId: "split-1",
			toolName: "exec",
			success: true,
			result: { stdout: "a.txt", stderr: "", exit_code: 0 },
		});
		await chatEvent(page, { state: "delta", runId, text: "Found a.txt." });
		await chatEvent(page, {
			state: "final",
			runId,
			text: "Found a.txt.",
			messageIndex: 990002,
			model: "test-model",
			provider: "test-provider",
		});
		const order = await page
			.locator("#messages :is(.msg, [data-tool-state])")
			.evaluateAll((els) => els.map((el) => (el.dataset.toolState ? "tool" : el.textContent.trim().slice(0, 12))));
		expect(order).toEqual(["Let me look.", "tool", "Found a.txt."]);
		expect(pageErrors).toEqual([]);
	});

	test("switching back to a running session resumes its streamed text", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockNextRpc(page, "sessions.switch", {
			entry: { key: "main", label: "Main", messageCount: 0 },
			history: [],
			replying: true,
			streamText: "Partial answer so far",
		});
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
		const reply = page.locator("#messages .msg.assistant.streaming");
		await expect(reply).toContainText("Partial answer so far");
		await chatEvent(page, { state: "delta", runId: "run-resume", text: " and more." });
		await expect(reply).toContainText("Partial answer so far and more.");
		await expect(page.locator("#messages .msg.assistant")).toHaveCount(1);
		await chatEvent(page, { state: "aborted", runId: "run-resume" });
		expect(pageErrors).toEqual([]);
	});

	test("the session header is mounted once", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expect(page.getByRole("button", { name: /^Session actions: / })).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("status notices are removed by id, not by position", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "system-event", { event: "sandbox.image.provision", payload: { phase: "start" } });
		await expect(page.getByText("Installing the packages of the sandbox…", { exact: true })).toBeVisible();
		// Something else lands after the status notice before its phase ends.
		await chatEvent(page, {
			state: "final",
			runId: "run-notice",
			text: "unrelated reply",
			messageIndex: 990003,
			model: "test-model",
			provider: "test-provider",
		});
		await expectRpcOk(page, "system-event", { event: "sandbox.image.provision", payload: { phase: "done" } });
		await expect(page.getByText("Installing the packages of the sandbox…", { exact: true })).toHaveCount(0);
		await expect(page.getByText("Packages of the sandbox installed", { exact: true })).toBeVisible();
		await expect(page.locator("#messages .msg.assistant").filter({ hasText: "unrelated reply" })).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("the welcome leaves with the first message, and a refused message can be sent again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		const welcome = page.locator("#welcomeCard, #noProvidersCard");
		await expect(welcome).toBeVisible();
		await page.evaluate(() => {
			const { state } = window.__antre_modules;
			const originalSend = state.ws.send.bind(state.ws);
			window.__sends = [];
			state.ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method !== "chat.send") return originalSend(raw);
				window.__sends.push(parsed.params.text);
				const resolve = state.pending[parsed.id];
				delete state.pending[parsed.id];
				const refused = window.__sends.length === 1;
				resolve(refused ? { ok: false, error: { message: "the server said no" } } : { ok: true, payload: {} });
			};
		});
		await page.locator("#chatInput").fill("hello there");
		await page.locator("#chatInput").press("Enter");

		const error = page.getByTestId("thread-error");
		await expect(error).toContainText("the server said no");
		await expect(welcome).toHaveCount(0);
		await error.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(error).toHaveCount(0);
		await expect(page.locator("#messages .msg.user")).toHaveCount(1);
		expect(await page.evaluate(() => window.__sends)).toEqual(["hello there", "hello there"]);
		expect(pageErrors).toEqual([]);
	});

	test.describe("history that answers late", () => {
		const SAVED = [
			{ role: "user", content: "an old question", historyIndex: 0, seq: 1 },
			{ role: "assistant", content: "an old answer", historyIndex: 1, run_id: "run-old" },
		];

		/** Hold the history of the main session until `answer(history)`. */
		async function holdHistory(page) {
			let release;
			let asked;
			const released = new Promise((resolve) => {
				release = resolve;
			});
			const wasAsked = new Promise((resolve) => {
				asked = resolve;
			});
			await page.route("**/api/sessions/main/history**", async (route) => {
				asked();
				const history = await released;
				await route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ history, hasMore: false, nextCursor: null, totalMessages: history.length }),
				});
			});
			return { wasAsked, answer: (history) => release(history) };
		}

		const rows = (page) =>
			page
				.locator("#messages :is(.msg.user, .msg.assistant, [data-testid='thread-notice'], [data-tool-state])")
				.evaluateAll((els) =>
					els.map((el) =>
						el.dataset.toolState ? "tool" : el.querySelector("p, .msg-text, span")?.textContent || el.textContent,
					),
				);

		const refreshed = (page) =>
			expect.poll(() => page.evaluate(() => window.__antre_stores.sessionStore.refreshInProgressKey.value)).toBe("");

		test("keeps the live rows, each in its place and once", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const held = await holdHistory(page);
			// A session seen before is drawn from the cache, then refreshed.
			await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
			await held.wasAsked;
			const runId = "run-live";
			await chatEvent(page, { state: "user_message", text: "a new question", seq: 900, messageIndex: 2 });
			await chatEvent(page, { state: "tool_call_start", runId, toolCallId: "t1", toolName: "exec", arguments: {} });
			await chatEvent(page, {
				state: "tool_call_end",
				runId,
				toolCallId: "t1",
				toolName: "exec",
				success: true,
				messageIndex: 3,
				result: { stdout: "ok", stderr: "", exit_code: 0 },
			});
			await expectRpcOk(page, "system-event", { event: "sandbox.image.provision", payload: { phase: "start" } });
			await chatEvent(page, { state: "thinking", runId });
			await chatEvent(page, { state: "thinking_text", runId, text: "Nearly there" });

			// The answer was read after the question was saved, before the call was.
			held.answer([...SAVED, { role: "user", content: "a new question", historyIndex: 2, seq: 900 }]);
			await refreshed(page);
			const order = await rows(page);
			expect(order.map((row) => row.trim())).toEqual([
				expect.stringContaining("an old question"),
				expect.stringContaining("an old answer"),
				expect.stringContaining("a new question"),
				"tool",
				expect.stringContaining("Installing the packages of the sandbox"),
			]);
			await expect(page.locator("#thinkingIndicator")).toContainText("Nearly there");
			await chatEvent(page, { state: "aborted", runId });
			expect(pageErrors).toEqual([]);
		});

		const refusal = {
			state: "provider_failover",
			runId: "run-refused",
			provider: "kimi-code",
			model: "kimi-code::kimi-k3",
			reason: "rate_limited",
			attempt: 1,
			total: 2,
			next: { provider: "zai-code", model: "zai-code::glm-5.3" },
		};
		const waitUntil = (minutes) => {
			const at = Date.now() + minutes * 60_000;
			return { state: "quota_wait", provider: "kimi-code", resetsAt: at, nextAttemptAt: at, reasons: [] };
		};

		test("keeps what the server told meanwhile of a run", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const held = await holdHistory(page);
			await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
			await held.wasAsked;
			await chatEvent(page, refusal);
			await chatEvent(page, { state: "error", runId: "run-refused", error: { type: "auth", title: "Key refused" } });
			await chatEvent(page, waitUntil(40));
			await expect(page.getByTestId("quota-wait-status")).toBeVisible();
			held.answer(SAVED);
			await refreshed(page);
			await expect(page.locator("#messages").getByText("an old answer", { exact: true })).toBeVisible();
			await expect(page.getByTestId("provider-failover")).toBeVisible();
			await expect(page.getByTestId("thread-error")).toContainText("Key refused");
			await expect(page.getByTestId("quota-wait-status")).toContainText("kimi-code quota used up");
			await chatEvent(page, { state: "quota_wait_cancelled" });
			expect(pageErrors).toEqual([]);
		});

		test("keeps the reply that grows meanwhile, without a hole", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const held = await holdHistory(page);
			await page.addInitScript(() => {
				// The server says that a reply is being written.
				const send = WebSocket.prototype.send;
				WebSocket.prototype.send = function (raw) {
					const message = JSON.parse(raw);
					if (message.method !== "sessions.switch") return send.call(this, raw);
					const payload = {
						entry: { key: "main", label: "Main", messageCount: 2 },
						historyOmitted: true,
						replying: true,
						streamText: "The first half",
					};
					const frame = JSON.stringify({ type: "res", id: message.id, ok: true, payload });
					setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: frame })), 0);
				};
			});
			await page.reload();
			await held.wasAsked;
			const reply = page.locator("#messages .msg.assistant.streaming");
			await expect(reply).toContainText("The first half");
			await chatEvent(page, { state: "delta", runId: "run-grows", text: " and the second." });
			held.answer(SAVED);
			await refreshed(page);
			await expect(reply).toContainText("The first half and the second.");
			await expect(page.locator("#messages .msg.assistant")).toHaveCount(2);
			await expect(page.locator("#messages .msg.assistant").first()).toContainText("an old answer");
			await chatEvent(page, { state: "delta", runId: "run-grows", text: " The end." });
			await expect(reply).toContainText("and the second. The end.");
			await chatEvent(page, { state: "aborted", runId: "run-grows" });
			expect(pageErrors).toEqual([]);
		});

		/** Hold the answer to the next `sessions.switch` until `answerSwitch` gives it. */
		async function holdSwitch(page) {
			await page.evaluate(() => {
				const { state } = window.__antre_modules;
				const send = state.ws.send.bind(state.ws);
				state.ws.send = (raw) => {
					const message = JSON.parse(raw);
					if (message.method !== "sessions.switch") return send(raw);
					state.ws.send = send;
					window.__answerSwitch = (payload) => {
						const resolve = state.pending[message.id];
						delete state.pending[message.id];
						resolve({ ok: true, payload });
					};
				};
			});
		}

		/** Come back to the main session, seen before: it is drawn from the cache, and its answer is held. */
		async function returnToMain(page) {
			for (const key of ["main", "session:elsewhere"]) {
				await page.evaluate((next) => window.__antre_modules.sessions.switchSession(next), key);
				await waitForChatSessionReady(page);
			}
			await holdSwitch(page);
			await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
		}

		const answerSwitch = (page, fields) =>
			page.evaluate((payload) => window.__answerSwitch(payload), {
				entry: { key: "main", label: "Main", messageCount: 2 },
				history: [],
				historyCacheHit: true,
				replying: true,
				...fields,
			});

		/** The texts and the tool calls of the thread, in order. */
		const thread = (page) =>
			page
				.locator("#messages :is(.msg.assistant, [data-tool-state])")
				.evaluateAll((els) => els.map((el) => (el.dataset.toolState ? "tool" : el.querySelector("p")?.textContent)));

		test("a reply that goes on before the session answers shows its beginning", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await returnToMain(page);
			const runId = "run-return";
			await chatEvent(page, { state: "delta", runId, text: " there was a keeper" });
			await answerSwitch(page, { streamText: "Once upon a time there was a keeper" });
			await refreshed(page);
			await chatEvent(page, { state: "delta", runId, text: " of a lighthouse." });
			await expect.poll(() => thread(page)).toEqual(["Once upon a time there was a keeper of a lighthouse."]);
			await expect(page.getByRole("button", { name: "Stop the reply", exact: true })).toBeVisible();
			await chatEvent(page, { state: "aborted", runId });
			await expect(page.getByTestId("working-status")).toHaveCount(0);
			expect(pageErrors).toEqual([]);
		});

		test("a call that starts before the session answers stays under what was said before it", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await returnToMain(page);
			const runId = "run-return-tool";
			await chatEvent(page, { state: "tool_call_start", runId, toolCallId: "r1", toolName: "exec", arguments: {} });
			await answerSwitch(page, { streamText: "Let me look." });
			await refreshed(page);
			await chatEvent(page, { state: "delta", runId, text: "Found it." });
			await expect.poll(() => thread(page)).toEqual(["Let me look.", "tool", "Found it."]);
			await chatEvent(page, { state: "aborted", runId });
			expect(pageErrors).toEqual([]);
		});

		test("a run that ends before the session answers stays ended", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await returnToMain(page);
			const runId = "run-ended";
			await chatEvent(page, { state: "final", runId, text: "All done.", messageIndex: 2, model: "m", provider: "p" });
			await answerSwitch(page, { streamText: "All" });
			await refreshed(page);
			await expect.poll(() => thread(page)).toEqual(["All done."]);
			await expect(page.getByTestId("working-status")).toHaveCount(0);
			expect(pageErrors).toEqual([]);
		});

		test("a wait that starts or ends before the session answers is what the page shows", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const status = page.getByTestId("quota-wait-status");
			await returnToMain(page);
			await chatEvent(page, waitUntil(40));
			await answerSwitch(page, { replying: false, quotaWait: null });
			await refreshed(page);
			await expect(status).toContainText("kimi-code quota used up");

			await chatEvent(page, { state: "quota_wait_cancelled" });
			await returnToMain(page);
			await chatEvent(page, { state: "quota_wait_cancelled" });
			await answerSwitch(page, { replying: false, quotaWait: waitUntil(40) });
			await refreshed(page);
			await expect(status).toHaveCount(0);
			expect(pageErrors).toEqual([]);
		});

		test("a session that opens for the first time keeps what the server tells meanwhile", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.evaluate(() => window.__antre_modules.sessions.clearSessionHistoryCache("main"));
			await holdSwitch(page);
			await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
			await chatEvent(page, refusal);
			await chatEvent(page, waitUntil(40));
			await answerSwitch(page, { replying: false, historyCacheHit: false, quotaWait: null });
			await refreshed(page);
			await expect(page.getByTestId("provider-failover")).toBeVisible();
			await chatEvent(page, { state: "aborted", runId: "run-refused" });
			await expect(page.getByTestId("quota-wait-status")).toContainText("kimi-code quota used up");
			await chatEvent(page, { state: "quota_wait_cancelled" });
			expect(pageErrors).toEqual([]);
		});

		test("does not bring back a thread that was cleared", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const held = await holdHistory(page);
			await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
			await held.wasAsked;
			await expectRpcOk(page, "chat.clear", {});
			await chatEvent(page, { state: "user_message", text: "a fresh start", seq: 901, messageIndex: 0 });
			held.answer(SAVED);
			await refreshed(page);
			await expect(page.locator("#messages .msg.user")).toHaveCount(1);
			await expect(page.locator("#messages .msg.user")).toContainText("a fresh start");
			await expect(page.getByText("an old answer", { exact: true })).toHaveCount(0);
			expect(pageErrors).toEqual([]);
		});
	});
});
