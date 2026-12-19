const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

/** Answer the listed RPCs locally and record their params in `window.__rpcCalls`. */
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

async function rpcCalls(page, method) {
	return page.evaluate((m) => (window.__rpcCalls || []).filter((c) => c.method === m).map((c) => c.params), method);
}

function queuedItem(page, text) {
	return page.locator("#queuedMessages [data-queued-seq]").filter({ hasText: text });
}

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

test.describe("Stuck session", () => {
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

	test("the server lists an idle session's queue as empty", async ({ page }) => {
		const res = await expectRpcOk(page, "chat.queued", { sessionKey: "main" });
		expect(res.payload.messages).toEqual([]);
	});

	test("a message held by a stuck session says so, and Stop and send frees it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, {
			"chat.send": { queued: true, reason: "recovering" },
			"chat.steer": { steered: true },
		});
		await page.locator("#chatInput").fill("still waiting");
		await page.locator("#chatInput").press("Enter");
		const item = queuedItem(page, "still waiting");
		await expect(item).toHaveCount(1);
		await expect(item).toHaveAttribute("data-wait-reason", "recovering");
		await expect(item.locator(".queued-label")).toHaveText("Stuck, retrying");

		const seq = Number(await item.getAttribute("data-queued-seq"));
		await item.getByRole("button", { name: "Stop and send", exact: true }).click();
		expect(await rpcCalls(page, "chat.steer")).toEqual([{ sessionKey: "main", seq }]);

		// No reply was running: the server frees the session and replays the
		// message without an `aborted` or `final` first.
		await chatEvent(page, { state: "lane_recovered", queued: 1 });
		await expect(page.getByTestId("lane-recovered")).toContainText("This session was stuck");
		await chatEvent(page, { state: "user_message", text: "still waiting", seq, runId: "run-replayed" });
		await expect(page.locator("#messages .msg.user")).toHaveText(["still waiting"]);
		await expect(page.locator("#queuedMessages [data-queued-seq]")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the wait reason follows the server's queued events", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "chat.send": { queued: true, reason: "active_run" } });
		await page.locator("#chatInput").fill("behind the reply");
		await page.locator("#chatInput").press("Enter");
		const item = queuedItem(page, "behind the reply");
		await expect(item.locator(".queued-label")).toHaveText("Next");
		await chatEvent(page, { state: "queued", reason: "quota_wait", position: 1 });
		await expect(item.locator(".queued-label")).toHaveText("Waits for the provider quota");
		expect(pageErrors).toEqual([]);
	});

	test("after a reload the server's queue is shown again and new messages number past it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, {
			"chat.queued": {
				messages: [{ seq: 41, text: "queued before the reload", steering: false, queuedAtMs: 0 }],
				reason: "recovering",
			},
		});
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
		const item = queuedItem(page, "queued before the reload");
		await expect(item).toHaveCount(1);
		await expect(item).toHaveAttribute("data-queued-seq", "41");
		await expect(item.locator(".queued-label")).toHaveText("Stuck, retrying");
		await expect.poll(() => page.evaluate(() => window.__antre_modules.state.chatSeq)).toBeGreaterThanOrEqual(41);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Provider refusals", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("each refusal says why and which provider is tried next", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "provider_failover",
			runId: "run-failover",
			provider: "zai-code",
			model: "zai-code::glm-5.3",
			reason: "billing",
			next: { provider: "kimi-code", model: "kimi-code::kimi-k3" },
			attempt: 1,
			total: 3,
		});
		const notices = page.getByTestId("provider-failover");
		await expect(notices).toHaveCount(1);
		await expect(notices.first()).toContainText("zai-code refused the request: out of credit.");
		await expect(notices.first()).toContainText("Trying kimi-code (1 of 3 providers refused).");

		const resetsAt = Date.now() + 2 * 60 * 60 * 1000;
		await chatEvent(page, {
			state: "provider_failover",
			runId: "run-failover",
			provider: "kimi-code",
			model: "kimi-code::kimi-k3",
			reason: "quota_exhausted",
			resetsAt,
			next: { provider: "custom-supernova", model: "custom-supernova::glm-5.3-fast" },
			attempt: 2,
			total: 3,
		});
		await expect(notices).toHaveCount(2);
		const expectedTime = await page.evaluate(
			(ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
			resetsAt,
		);
		await expect(notices.nth(1)).toContainText("kimi-code refused the request: quota used up");
		await expect(notices.nth(1)).toContainText(expectedTime);
		await expect(notices.nth(1)).toContainText("Trying custom-supernova (2 of 3 providers refused).");
		expect(pageErrors).toEqual([]);
	});

	test("the last refusal says no provider is left", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "provider_failover",
			runId: "run-failover",
			provider: "custom-supernova",
			model: "custom-supernova::glm-5.3-fast",
			reason: "rate_limited",
			retryAfterMs: 30000,
			next: null,
			attempt: 3,
			total: 3,
		});
		const notice = page.getByTestId("provider-failover");
		await expect(notice).toContainText(
			"custom-supernova refused the request: too many requests, next attempt in 30 s.",
		);
		await expect(notice).toContainText("No other provider to try.");
		expect(pageErrors).toEqual([]);
	});
});
