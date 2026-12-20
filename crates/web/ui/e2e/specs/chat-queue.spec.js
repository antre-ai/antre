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

async function queueMessages(page, texts) {
	for (const text of texts) {
		await page.locator("#chatInput").fill(text);
		await page.locator("#chatInput").press("Enter");
		await expect(queuedItem(page, text)).toHaveCount(1);
	}
}

async function seqOf(page, text) {
	return Number(await queuedItem(page, text).getAttribute("data-queued-seq"));
}

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

test.describe("Queued messages", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
		await mockRpcs(page, {
			"chat.send": { queued: true },
			"chat.cancel_queued": { cleared: 1 },
			"chat.steer": { steered: true },
			"chat.inject_queued": { injected: true },
		});
	});

	test.afterEach(async ({ page }) => {
		await page.evaluate(() => {
			const ws = window.__antre_modules?.state?.ws;
			if (ws && window.__rpcOriginalSend) ws.send = window.__rpcOriginalSend;
		});
	});

	test("by default a message waits in the tray until the reply ends", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["first queued", "second queued"]);
		const tray = page.getByRole("list", { name: "Messages waiting", exact: true });
		await expect(tray).toBeVisible();
		await expect(tray.getByRole("listitem")).toHaveCount(2);
		// The buttons have the same names in each row: the row says which message they are for.
		const named = tray.getByRole("group", { name: "second queued", exact: true });
		await expect(named.getByRole("button", { name: "Stop and send", exact: true })).toBeVisible();
		await expect(tray.locator(".queued-label")).toHaveText(["Next", "Queued"]);
		await expect(page.locator("#messages .msg.user")).toHaveCount(0);
		// The mockup's an-queue: a dashed frame in the composer's column, one row per message.
		const layout = await page.evaluate(() => {
			const trayEl = document.getElementById("queuedMessages");
			const composerEl = document.getElementById("chatComposer");
			const trayBox = trayEl.getBoundingClientRect();
			const composerBox = composerEl.getBoundingClientRect();
			return {
				border: getComputedStyle(trayEl).borderTopStyle,
				leftGap: Math.abs(trayBox.left - composerBox.left),
				rightGap: Math.abs(trayBox.right - composerBox.right),
			};
		});
		expect(layout.border).toBe("dashed");
		expect(layout.leftGap).toBeLessThanOrEqual(2);
		expect(layout.rightGap).toBeLessThanOrEqual(2);
		const first = queuedItem(page, "first queued");
		await expect(first.getByRole("button", { name: "Remove from the queue" })).toBeVisible();
		await expect(first.locator(".an-i-clock")).toBeVisible();
		expect(await rpcCalls(page, "chat.inject_queued")).toEqual([]);
		expect(await rpcCalls(page, "chat.steer")).toEqual([]);
		// The run ends and the server replays the oldest message.
		await chatEvent(page, { state: "aborted", runId: "run-wait" });
		await expect(page.locator("#messages .msg.user")).toHaveText(["first queued"]);
		await expect(tray.locator("[data-queued-seq]")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("drop and edit act on one queued message and keep the draft", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["drop me", "fix me", "keep me"]);
		const dropSeq = await seqOf(page, "drop me");
		await queuedItem(page, "drop me").getByRole("button", { name: "Remove from the queue", exact: true }).click();
		await expect(page.locator("#queuedMessages").getByText("drop me", { exact: true })).toHaveCount(0);
		const fixSeq = await seqOf(page, "fix me");
		await page.locator("#chatInput").fill("draft in progress");
		await queuedItem(page, "fix me").getByRole("button", { name: "Edit", exact: true }).click();
		await expect(page.locator("#chatInput")).toHaveValue("fix me\n\ndraft in progress");
		await expect(page.locator("#queuedMessages [data-queued-seq]")).toHaveCount(1);
		expect(await rpcCalls(page, "chat.cancel_queued")).toEqual([
			{ sessionKey: "main", seq: dropSeq },
			{ sessionKey: "main", seq: fixSeq },
		]);
		expect(pageErrors).toEqual([]);
	});

	test("the keyboard goes on from the next message once one is removed, then from the message box", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["first", "second", "third"]);
		const remove = (text) => queuedItem(page, text).getByRole("button", { name: "Remove from the queue", exact: true });

		await remove("third").focus();
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Tab");
		await page.keyboard.down("Enter");
		await expect(queuedItem(page, "third")).toHaveCount(0);
		await expect(remove("second")).toBeFocused();
		await page.keyboard.down("Enter");
		await page.keyboard.up("Enter");
		expect(await rpcCalls(page, "chat.cancel_queued")).toHaveLength(1);
		await remove("first").focus();
		await page.keyboard.press("Enter");
		await expect(queuedItem(page, "first")).toHaveCount(0);
		await expect(remove("second")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.locator("#queuedMessages")).toHaveCount(0);
		await expect(page.locator("#chatInput")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("stop and send moves the message first and shows it when replayed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["later", "urgent"]);
		const urgentSeq = await seqOf(page, "urgent");
		await queuedItem(page, "urgent").getByRole("button", { name: "Stop and send", exact: true }).click();
		expect(await rpcCalls(page, "chat.steer")).toEqual([{ sessionKey: "main", seq: urgentSeq }]);
		await expect(page.locator("#queuedMessages [data-queued-seq]").first()).toContainText("urgent");
		// The server aborts the running reply, then replays "urgent".
		await chatEvent(page, { state: "aborted", runId: "run-steer" });
		await expect(page.locator("#messages .msg.user")).toHaveText(["urgent"]);
		await expect(page.locator("#queuedMessages [data-queued-seq]")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("stop and send leaves no copy when the message goes out before the answer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["later", "urgent"]);
		const seq = await seqOf(page, "urgent");
		// As the server does: the events first, then the answer to the call.
		await page.evaluate(() => {
			const { state } = window.__antre_modules;
			const answerNow = state.ws.send;
			state.ws.send = (raw) => {
				if (JSON.parse(raw).method !== "chat.steer") return answerNow(raw);
				window.__answerSteer = () => answerNow(raw);
			};
		});
		await queuedItem(page, "urgent").getByRole("button", { name: "Stop and send", exact: true }).click();
		await chatEvent(page, { state: "aborted", runId: "run-steer" });
		await chatEvent(page, { state: "user_message", text: "urgent", seq });
		const sent = page.locator("#messages .msg.user");
		await expect(sent).toHaveText(["urgent"]);
		await page.evaluate(() => window.__answerSteer());
		await expect(queuedItem(page, "later").getByRole("button", { name: "Stop and send", exact: true })).toBeEnabled();
		await expect(page.locator("#queuedMessages [data-queued-seq]")).toHaveCount(1);
		await expect(queuedItem(page, "urgent")).toHaveCount(0);
		await expect(sent).toHaveText(["urgent"]);
		expect(pageErrors).toEqual([]);
	});

	test("a message behind a quota wait stays out of the conversation until it is sent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const sent = page.locator("#messages .msg.user");
		await queueMessages(page, ["after the quota"]);
		const seq = await seqOf(page, "after the quota");
		const label = queuedItem(page, "after the quota").locator(".queued-label");
		const inTheCache = () =>
			page.evaluate(async () => {
				const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
				const prefix = appScript.src.slice(0, appScript.src.indexOf("js/app.js"));
				const cache = await import(`${prefix}js/stores/session-history-cache.js`);
				return (cache.getSessionHistory("main") || []).filter((msg) => msg.role === "user").map((msg) => msg.content);
			});
		expect(await inTheCache()).toEqual([]);

		// The running reply hits the quota: it is parked, and still goes first.
		await chatEvent(page, { state: "error", runId: "run-parked", error: { type: "quota_wait", title: "Waiting" } });
		const nextAttemptAt = Date.now() + 60 * 60 * 1000;
		await chatEvent(page, { state: "quota_wait", provider: "kimi-code", resetsAt: nextAttemptAt, nextAttemptAt });
		await expect(label).toHaveText("Waits for the provider quota");
		await expect(sent).toHaveCount(0);

		await chatEvent(page, { state: "thinking", runId: "run-resumed" });
		await expect(label).toHaveText("Next");
		await chatEvent(page, { state: "aborted", runId: "run-resumed" });
		await chatEvent(page, { state: "user_message", text: "after the quota", seq });
		await expect(sent).toHaveText(["after the quota"]);
		await expect(queuedItem(page, "after the quota")).toHaveCount(0);
		expect(await inTheCache()).toEqual(["after the quota"]);
		expect(pageErrors).toEqual([]);
	});

	test("steer hands the message to the running reply and shows it once read", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["use tabs, not spaces"]);
		const seq = await seqOf(page, "use tabs, not spaces");
		const item = queuedItem(page, "use tabs, not spaces");
		await item.getByRole("button", { name: "Send now", exact: true }).click();
		expect(await rpcCalls(page, "chat.inject_queued")).toEqual([{ sessionKey: "main", seq }]);
		await expect(item.locator(".queued-label")).toHaveText("The agent will read it at its next step…");
		await expect(item.getByRole("button", { name: "Send now", exact: true })).toBeDisabled();
		await expect(item.getByRole("button", { name: "Edit", exact: true })).toBeEnabled();
		await expect(item.getByRole("button", { name: "Remove from the queue", exact: true })).toBeEnabled();
		await chatEvent(page, {
			state: "steer_applied",
			runId: "run-steer",
			messages: [{ seq, text: "use tabs, not spaces" }],
		});
		await expect(page.locator("#queuedMessages")).toHaveCount(0);
		const shown = page.locator("#messages .msg.user");
		await expect(shown).toHaveCount(1);
		await expect(shown).toContainText("use tabs, not spaces");
		await expect(shown).toContainText("Sent during the reply");
		expect(pageErrors).toEqual([]);
	});

	test("a steered message can be taken back until the agent reads it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["actually, never mind", "too late"]);
		const seq = await seqOf(page, "actually, never mind");
		await queuedItem(page, "actually, never mind").getByRole("button", { name: "Send now", exact: true }).click();
		await queuedItem(page, "actually, never mind")
			.getByRole("button", { name: "Remove from the queue", exact: true })
			.click();
		await expect(queuedItem(page, "actually, never mind")).toHaveCount(0);
		expect(await rpcCalls(page, "chat.cancel_queued")).toEqual([{ sessionKey: "main", seq }]);

		await queuedItem(page, "too late").getByRole("button", { name: "Send now", exact: true }).click();
		// The agent picked it up meanwhile: the server no longer has it.
		await page.evaluate(() => {
			const state = window.__antre_modules.state;
			const send = state.ws.send;
			state.ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method !== "chat.cancel_queued") return send(raw);
				const resolve = state.pending?.[parsed.id];
				delete state.pending[parsed.id];
				resolve({ ok: false, error: { message: "no queued message" } });
			};
		});
		await queuedItem(page, "too late").getByRole("button", { name: "Remove from the queue", exact: true }).click();
		await expect(page.getByText("The agent already read it", { exact: true })).toBeVisible();
		await expect(queuedItem(page, "too late")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("a steered message the reply never read goes back to the front of the queue", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["queued first", "steer me"]);
		const seq = await seqOf(page, "steer me");
		await queuedItem(page, "steer me").getByRole("button", { name: "Send now", exact: true }).click();
		await expect(queuedItem(page, "steer me").locator(".queued-label")).toHaveText(
			"The agent will read it at its next step…",
		);
		await chatEvent(page, { state: "steer_returned", seqs: [seq] });
		const items = page.locator("#queuedMessages [data-queued-seq]");
		await expect(items.first()).toContainText("steer me");
		await expect(items.first().locator(".queued-label")).toHaveText("Next");
		await expect(items.first().getByRole("button", { name: "Edit", exact: true })).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});

	test("keyboard: Alt+Enter steers and Mod+Enter stops and sends", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["running turn starter"]);
		const input = page.locator("#chatInput");
		await input.fill("steer with keys");
		await input.press("Alt+Enter");
		await expect(queuedItem(page, "steer with keys").locator(".queued-label")).toHaveText(
			"The agent will read it at its next step…",
		);
		const steerSeq = await seqOf(page, "steer with keys");
		expect(await rpcCalls(page, "chat.inject_queued")).toEqual([{ sessionKey: "main", seq: steerSeq }]);

		await input.fill("stop with keys");
		await input.press("ControlOrMeta+Enter");
		await expect.poll(() => rpcCalls(page, "chat.steer")).toHaveLength(1);
		const nowSeq = await seqOf(page, "stop with keys");
		expect(await rpcCalls(page, "chat.steer")).toEqual([{ sessionKey: "main", seq: nowSeq }]);

		// An empty message box applies the key to the next queued message.
		await expect(input).toHaveValue("");
		await input.press("Alt+Enter");
		await expect.poll(() => rpcCalls(page, "chat.inject_queued")).toHaveLength(2);
		expect((await rpcCalls(page, "chat.inject_queued"))[1]).toEqual({ sessionKey: "main", seq: nowSeq });
		expect(pageErrors).toEqual([]);
	});

	test("typing while a reply runs shows no mode bar above the composer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["first"]);
		await page.locator("#chatInput").fill("typed during the reply");
		await expect(page.locator("#chatComposer").getByRole("button", { name: "Send now", exact: true })).toHaveCount(0);
		await expect(page.locator("#chatComposer").getByRole("button", { name: "Stop and send", exact: true })).toHaveCount(
			0,
		);
		await page.locator("#chatInput").press("Enter");
		await expect(queuedItem(page, "typed during the reply").locator(".queued-label")).toHaveText("Queued");
		expect(pageErrors).toEqual([]);
	});

	test("a message with attachments cannot steer and stays queued", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, {
			"chat.send": { queued: true },
			"chat.inject_queued": { injected: false, reason: "attachments" },
		});
		await queueMessages(page, ["with a picture"]);
		await queuedItem(page, "with a picture").getByRole("button", { name: "Send now", exact: true }).click();
		await expect(
			page.getByText("Messages with attachments wait for the end of the reply", { exact: true }),
		).toBeVisible();
		await expect(queuedItem(page, "with a picture").locator(".queued-label")).toHaveText("Next");
		expect(pageErrors).toEqual([]);
	});

	test("another tab's steer and removal update the tray", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await queueMessages(page, ["from another tab", "removed elsewhere"]);
		const steerSeq = await seqOf(page, "from another tab");
		const removedSeq = await seqOf(page, "removed elsewhere");
		await chatEvent(page, { state: "steer_pending", seq: steerSeq });
		await expect(queuedItem(page, "from another tab").locator(".queued-label")).toHaveText(
			"The agent will read it at its next step…",
		);
		await chatEvent(page, { state: "queue_item_removed", seq: removedSeq });
		await expect(page.locator("#queuedMessages [data-queued-seq]")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("a steered message keeps its mark after a reload of the history", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const history = [
			{ role: "user", content: "write the parser", historyIndex: 0, run_id: "r1" },
			{ role: "user", content: "handle comments too", historyIndex: 1, run_id: "r1", steered: true },
			{ role: "assistant", content: "done", historyIndex: 2, run_id: "r1", model: "m", provider: "p" },
		];
		await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
		await mockRpcs(page, {
			"sessions.switch": { entry: { key: "main", label: "main", messageCount: 3 }, history, replying: false },
		});
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
		const users = page.locator("#messages .msg.user");
		await expect(users).toHaveCount(2);
		await expect(users.nth(1)).toContainText("Sent during the reply");
		await expect(users.nth(0)).not.toContainText("Sent during the reply");
		expect(pageErrors).toEqual([]);
	});

	test("phone layout keeps every queue action reachable", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await queueMessages(page, ["on a phone"]);
		const item = queuedItem(page, "on a phone");
		for (const name of ["Send now", "Stop and send", "Edit", "Remove from the queue"]) {
			await expect(item.getByRole("button", { name, exact: true })).toBeInViewport();
		}
		// Two lines: the message with its pencil and its cross, then its state with the two other actions.
		const middle = async (locator) => {
			const { y, height } = await locator.boundingBox();
			return y + height / 2;
		};
		const button = (name) => item.getByRole("button", { name, exact: true });
		const [text, edit, remove, state, steer, send] = await Promise.all(
			[
				item.getByText("on a phone", { exact: true }),
				button("Edit"),
				button("Remove from the queue"),
				item.getByText("Next", { exact: true }),
				button("Send now"),
				button("Stop and send"),
			].map(middle),
		);
		for (const other of [edit, remove]) expect(Math.abs(other - text)).toBeLessThan(4);
		for (const other of [steer, send]) expect(Math.abs(other - state)).toBeLessThan(4);
		expect(state).toBeGreaterThan(text + 20);
		expect(pageErrors).toEqual([]);
	});
});
