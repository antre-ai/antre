const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");
const { mockRpcs } = require("../mock-rpc");

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

async function openChat(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
}

async function runSlash(page, command) {
	const input = page.locator("#chatInput");
	await input.fill(command);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Enter");
}

test.describe("Auto-compaction", () => {
	test.beforeEach(({ page }) => openChat(page));

	test("/context tells the model's window from the auto-compaction window", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const live = await expectRpcOk(page, "chat.context", {});
		expect(live.payload.tokenUsage.compactThreshold).toBeGreaterThan(0);
		expect(live.payload.tokenUsage.compactCeiling).toBe(400_000);

		const { contextWindow: _window, ...usage } = live.payload.tokenUsage;
		await mockRpcs(page, {
			"chat.context": {
				...live.payload,
				tokenUsage: {
					...usage,
					contextWindow: 1_000_000,
					contextWindowKnown: true,
					compactThreshold: 300_000,
					autoCompactWindow: { model: "glm-5.1", tokens: 300_000, source: "model" },
				},
			},
		});
		await openChat(page);
		await runSlash(page, "/context");
		const card = page.getByTestId("context-card");
		const row = (label, value) =>
			expect(card.getByText(label, { exact: true }).locator("xpath=following-sibling::*[1]")).toHaveText(value);
		await row("Model window", "1M");
		await row("Auto-compaction window", "300K (set for this model)");
		await row("Automatic compaction at", "300K");
		expect(pageErrors).toEqual([]);
	});

	test("/autocompact says what it saved, or why it did not", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const answer = {
			outcome: "set",
			model: "glm-5.1",
			requested: 300_000,
			window: 300_000,
			source: "model",
			contextWindow: 1_000_000,
			contextWindowKnown: true,
			threshold: 300_000,
			message: "from the server",
		};
		const rpc = await mockRpcs(page, {
			"chat.auto_compact": ({ command }) =>
				command === "auto"
					? { ...answer, outcome: "reset", requested: null, window: 400_000, source: "general", threshold: 400_000 }
					: { ...answer, requested: command === "2m" ? 2_000_000 : 300_000 },
		});
		await openChat(page);
		await runSlash(page, "/autocompact 300k");
		await expect(page.getByText("Saved for glm-5.1.", { exact: false })).toBeVisible();
		await expect(page.getByText("Auto-compaction window: 300K (set for this model)", { exact: false })).toBeVisible();
		expect(rpc.params("chat.auto_compact")).toEqual([{ sessionKey: "main", command: "300k" }]);

		await runSlash(page, "/autocompact 2m");
		await expect(page.getByText("2M is more than this model can read", { exact: false })).toBeVisible();
		await runSlash(page, "/autocompact auto");
		await expect(page.getByText("glm-5.1 follows the general setting again.", { exact: false })).toBeVisible();
		await expect(page.getByText("400K (general setting)", { exact: false })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("/autocompact refuses what is not a size", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await runSlash(page, "/autocompact 5k");
		await expect(
			page.getByText("The size must be between 20,000 and 10,000,000 tokens.", { exact: true }),
		).toBeVisible();
		await runSlash(page, "/autocompact off");
		await expect(
			page.getByText("Use /autocompact auto, or a size such as /autocompact 500k.", { exact: true }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the chat says it is compacting and reports failures", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "auto_compact", phase: "start", compactThreshold: 400_000 });
		const notice = page.getByText("Compacting the conversation: the context window is full…", { exact: true });
		await expect(notice).toBeVisible();

		await chatEvent(page, { state: "auto_compact", phase: "error", error: { message: "provider down" } });
		await expect(notice).toBeHidden();
		const failure = page.getByTestId("thread-error");
		await expect(failure).toContainText("Could not compact the conversation automatically.");
		await expect(failure.getByText("provider down", { exact: true })).toBeHidden();
		await failure.getByText("Details", { exact: true }).click();
		await expect(failure.getByText("provider down", { exact: true })).toBeVisible();
		await expect(failure.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a paused compaction says why", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "auto_compact", phase: "start" });
		const busy = page.getByText("Compacting the conversation: the context window is full…", { exact: true });
		await expect(busy).toBeVisible();
		await chatEvent(page, { state: "auto_compact", phase: "paused", pause: "no_room", message: "from the server" });
		await expect(busy).toBeHidden();
		await expect(page.getByText("it could not free enough room", { exact: false })).toBeVisible();
		await expect(page.getByText("from the server", { exact: true })).toHaveCount(0);

		// A reason this page does not know keeps the words of the server.
		await chatEvent(page, { state: "auto_compact", phase: "paused", pause: "new", message: "from the server" });
		await expect(page.getByText("from the server", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a compaction a hook refused is told once", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const busy = page.getByText("Compacting the conversation: the context window is full…", { exact: true });
		const refusal = page.getByText("A hook refused to compact the conversation. It goes on as it is.", { exact: true });
		for (const repeated of [false, true]) {
			await chatEvent(page, { state: "auto_compact", phase: "start" });
			await expect(busy).toBeVisible();
			await chatEvent(page, { state: "auto_compact", phase: "refused", message: "a release is running", repeated });
			await expect(busy).toBeHidden();
			await expect(refusal).toHaveCount(1);
		}
		await page.getByText("Details", { exact: true }).click();
		await expect(page.getByText("a release is running", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("what a hook adds after a compaction is not shown as a user message", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await chatEvent(page, {
			state: "compact",
			phase: "done",
			mode: "structured",
			boundary: { historyIndex: 500, summary: "notes", compactedMessages: 500 },
			hookContext: {
				historyIndex: 501,
				content: "[A SessionStart hook]\n\nbranch: main",
				origin: { kind: "hook", event: "SessionStart", output: "branch: main" },
			},
		});
		const added = page.getByTestId("hook-output");
		await expect(added).toHaveCount(1);
		const output = added.getByText("branch: main", { exact: true });
		await expect(output).toBeHidden();
		await added.getByText("Added by a SessionStart hook", { exact: true }).click();
		await expect(output).toBeVisible();
		await expect(page.locator("#messages .msg.user")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("an automatic compaction shows one divider, however late its own end arrives", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await chatEvent(page, { state: "auto_compact", phase: "start" });
		await chatEvent(page, {
			state: "compact",
			phase: "done",
			mode: "structured",
			boundary: { historyIndex: 40, summary: "notes", compactedMessages: 40 },
		});
		await expect(page.getByTestId("compaction-divider")).toHaveCount(1);
		// What a slow hook or memory flush delays past the card's debounce.
		await chatEvent(page, { state: "auto_compact", phase: "done", compactBroadcastPath: "inner" });
		await chatEvent(page, { state: "auto_compact", phase: "error", error: { message: "provider down" } });
		await expect(page.getByTestId("thread-error")).toBeVisible();
		await expect(page.getByTestId("compaction-divider")).toHaveCount(1);
		await expect(page.getByTestId("compact-card")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the end of an automatic compaction draws nothing when the compaction drew itself", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await chatEvent(page, { state: "auto_compact", phase: "done", compactBroadcastPath: "inner" });
		// Events arrive in order: once this one shows, the first was handled.
		await chatEvent(page, { state: "auto_compact", phase: "error", error: { message: "provider down" } });
		await expect(page.getByTestId("thread-error")).toBeVisible();
		await expect(page.getByTestId("compact-card")).toHaveCount(0);
		await expect(page.getByTestId("compaction-divider")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("an automatic compaction alone still ends with a card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await chatEvent(page, { state: "auto_compact", phase: "done", mode: "structured", messageCount: 12 });
		await expect(page.getByTestId("compact-card")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("/context says when automatic compaction is paused", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => {
			const ws = window.__antre_modules.state.ws;
			const originalSend = ws.send.bind(ws);
			ws.send = (raw) => {
				const request = JSON.parse(raw);
				if (request?.method === "chat.context")
					window.__contextRequests = [...(window.__contextRequests || []), request.id];
				originalSend(raw);
			};
			const receive = ws.onmessage;
			ws.onmessage = (event) => {
				const frame = JSON.parse(event.data);
				if (!window.__contextRequests?.includes(frame.id)) return receive.call(ws, event);
				frame.payload.tokenUsage.autoCompactionPaused = "refilling";
				return receive.call(ws, new MessageEvent("message", { data: JSON.stringify(frame) }));
			};
		});
		await runSlash(page, "/context");
		await expect(
			page.getByTestId("context-card").getByText("Paused: use /compact or /clear", { exact: true }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the compact card names the model that wrote the summary", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "compact",
			phase: "done",
			mode: "structured",
			summaryModel: "anthropic::claude-haiku-5-5",
			compactionTotalTokens: 0,
			messageCount: 12,
		});
		const card = page.getByTestId("compact-card");
		await expect(card.getByText("Summary written by", { exact: true })).toBeVisible();
		await expect(card.getByText("anthropic::claude-haiku-5-5", { exact: true })).toBeVisible();
		await expect(page.getByText("0 (no model call)", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("stopping a turn while it compacts removes the notice", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "auto_compact", phase: "start", runId: "run-compacting" });
		const notice = page.getByText("Compacting the conversation: the context window is full…", { exact: true });
		await expect(notice).toBeVisible();

		await chatEvent(page, { state: "aborted", runId: "run-compacting" });
		await expect(notice).toBeHidden();
		expect(pageErrors).toEqual([]);
	});

	test("/compact waits for a summary that takes longer than an ordinary request", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// Ordinary requests give up after 5 seconds; this one is never answered.
		await page.clock.install();
		await page.evaluate(() => {
			const ws = window.__antre_modules.state.ws;
			const originalSend = ws.send.bind(ws);
			window.__compactSent = false;
			ws.send = (raw) => {
				if (JSON.parse(raw)?.method === "chat.compact") window.__compactSent = true;
				else originalSend(raw);
			};
		});
		await runSlash(page, "/compact");
		await expect.poll(() => page.evaluate(() => window.__compactSent)).toBe(true);
		await page.clock.runFor(60_000);
		await expect(page.getByText("The request took too long. Try again.")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("/compact sends its model and instructions to the server", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => {
			const ws = window.__antre_modules.state.ws;
			const originalSend = ws.send.bind(ws);
			window.__compactRequests = [];
			ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method === "chat.compact") window.__compactRequests.push(parsed.params);
				originalSend(raw);
			};
		});
		await runSlash(page, "/compact keep the failing test names");
		await expect
			.poll(() => page.evaluate(() => window.__compactRequests))
			.toEqual([{ sessionKey: "main", args: "keep the failing test names" }]);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Settings > Memory > Compaction", () => {
	test("saves the compaction model, instructions, ceiling and idle delay", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/memory");
		const card = page.getByTestId("compaction-settings");
		await expect(card.getByRole("heading", { name: "Compaction", exact: true })).toBeVisible();
		const instructions = card.getByLabel("Default instructions");
		await expect(instructions).toBeEnabled();

		await instructions.fill("Keep decisions and file paths");
		await card.getByLabel("Compact from (tokens)").fill("300000");
		const idle = card.getByLabel("Compact an unused conversation after (minutes)");
		await expect(idle).toHaveValue("0");
		await idle.fill("-1");
		await card.getByRole("button", { name: "Save the compaction settings" }).click();
		await expect(card.getByText("Enter a whole number of minutes, 0 or more.", { exact: true })).toBeVisible();
		await idle.fill("60");
		await card.getByRole("button", { name: "Save the compaction settings" }).click();
		await expect(card.getByRole("button", { name: "Saved", exact: true })).toBeVisible();

		const saved = await expectRpcOk(page, "memory.compaction.get", {});
		expect(saved.payload.instructions).toBe("Keep decisions and file paths");
		expect(saved.payload.maxContextTokens).toBe(300_000);
		expect(saved.payload.idleMinutes).toBe(60);

		await expectRpcOk(page, "memory.compaction.update", {
			instructions: "",
			maxContextTokens: 400_000,
			idleMinutes: 0,
		});
		expect(pageErrors).toEqual([]);
	});
});
