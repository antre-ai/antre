const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const ENDING_TEXT = "[Background command sh-e2ecard ended]\n\n`cargo test` exited with code 101 after 12s.";

function notice(overrides) {
	return {
		kind: "background_task",
		taskId: "sh-e2ecard",
		command: "cargo test",
		status: "exited",
		exitCode: 101,
		durationMs: 12_000,
		tail: "test result: FAILED. 3 passed; 1 failed",
		...overrides,
	};
}

function task(overrides) {
	return {
		id: "sh-e2ecard",
		sessionKey: "main",
		command: "cargo test",
		status: "running",
		exitCode: null,
		error: null,
		startedAt: 1_780_000_000_000,
		finishedAt: null,
		outputBytes: 0,
		...overrides,
	};
}

async function chatEvent(page, payload) {
	await expectRpcOk(page, "system-event", { event: "chat", payload: { sessionKey: "main", ...payload } });
}

async function emitTaskUpdate(page, payload) {
	await page.evaluate(async (taskPayload) => {
		const events = await import("/assets/js/events.js");
		for (const handler of events.eventListeners["shell_tasks.updated"] || []) handler({ task: taskPayload });
	}, payload);
}

/** Answer the listed RPC methods locally and record their params. */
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

test.describe("Background command cards", () => {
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

	test("an ending shows as a card, not as the agent's text", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, { state: "user_message", text: ENDING_TEXT, origin: notice({}) });

		const card = page.getByTestId("bg-task-card");
		await expect(card).toBeVisible();
		await expect(card.getByText("Background command", { exact: true })).toBeVisible();
		await expect(card.getByText("cargo test", { exact: true })).toBeVisible();
		await expect(card.getByText("Failed (code 101)", { exact: true })).toBeVisible();
		await expect(card.getByText("12s", { exact: true })).toBeVisible();
		await expect(card).toHaveAttribute("data-outcome", "failed");
		await expect(page.locator("#messages .msg.user")).toHaveCount(0);
		await expect(page.getByText("[Background command sh-e2ecard ended]")).toHaveCount(0);

		const tail = card.getByText("test result: FAILED. 3 passed; 1 failed", { exact: true });
		await expect(tail).toBeHidden();
		await card.getByText("Last output", { exact: true }).click();
		await expect(tail).toBeVisible();
		// The task is not known to this page, so there is nothing to open or stop.
		await expect(card.getByRole("button")).toHaveCount(1);
		await expect(card.getByRole("button", { name: /^Copy/ })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a successful ending without output says so", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "user_message",
			text: ENDING_TEXT,
			origin: notice({ exitCode: 0, tail: "", durationMs: 65_000 }),
		});
		const card = page.getByTestId("bg-task-card");
		await expect(card).toHaveAttribute("data-outcome", "completed");
		await expect(card.getByText("Finished", { exact: true })).toBeVisible();
		await expect(card.getByText("1m 5s", { exact: true })).toBeVisible();
		await expect(card.getByText("It printed nothing.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a known task opens in the tasks tray from its card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await emitTaskUpdate(page, task({ status: "exited", exitCode: 101, finishedAt: 1_780_000_012_000 }));
		await chatEvent(page, { state: "user_message", text: ENDING_TEXT, origin: notice({}) });
		await mockRpcs(page, {
			"shell_tasks.output": {
				task: task({ status: "exited", exitCode: 101, finishedAt: 1_780_000_012_000, outputBytes: 40 }),
				output: "running 4 tests\n",
				next: 40,
				skipped: 0,
			},
		});
		const card = page.getByTestId("bg-task-card");
		await card.getByRole("button", { name: "Show in tasks", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Background command", exact: true });
		await expect(dialog.getByTestId("shell-task-output")).toContainText("running 4 tests");
		expect(await rpcCalls(page, "shell_tasks.output")).toEqual([{ id: "sh-e2ecard", since: 0 }]);
		expect(pageErrors).toEqual([]);
	});

	test("the exec call that started a command follows it and can stop it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await emitTaskUpdate(page, task({}));
		await chatEvent(page, {
			state: "tool_call_start",
			runId: "run-bg",
			toolCallId: "bg1",
			toolName: "exec",
			arguments: { command: "cargo test", background: true },
		});
		await chatEvent(page, {
			state: "tool_call_end",
			runId: "run-bg",
			toolCallId: "bg1",
			toolName: "exec",
			success: true,
			result: { task_id: "sh-e2ecard", status: "running", message: "Started in the background as sh-e2ecard." },
		});

		const live = page.locator("#tool-run-bg-bg1").getByTestId("bg-task-live");
		await expect(live).toBeVisible();
		await expect(live.getByText("Running", { exact: true })).toBeVisible();
		await mockRpcs(page, { "shell_tasks.stop": { task: task({ status: "stopped" }) } });
		await live.getByRole("button", { name: "Stop", exact: true }).click();
		expect(await rpcCalls(page, "shell_tasks.stop")).toEqual([{ id: "sh-e2ecard" }]);

		await emitTaskUpdate(page, task({ status: "stopped", finishedAt: 1_780_000_005_000 }));
		await expect(live.getByText("Stopped", { exact: true })).toBeVisible();
		await expect(live.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a running exec call can be sent to the background", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "tool_call_start",
			runId: "run-fg",
			toolCallId: "fg1",
			toolName: "exec",
			arguments: { command: "cargo build" },
		});
		const card = page.locator("#tool-run-fg-fg1");
		const send = card.getByRole("button", { name: "Send to background", exact: true });
		await expect(send).toBeVisible();
		await mockRpcs(page, { "shell_tasks.background": { ok: true } });
		await send.click();
		expect(await rpcCalls(page, "shell_tasks.background")).toEqual([{ sessionKey: "main", toolCallId: "fg1" }]);

		await emitTaskUpdate(page, task({ command: "cargo build" }));
		await chatEvent(page, {
			state: "tool_call_end",
			runId: "run-fg",
			toolCallId: "fg1",
			toolName: "exec",
			success: true,
			result: { task_id: "sh-e2ecard", status: "running", message: "The user moved it to the background." },
		});
		await expect(card.getByTestId("bg-task-live")).toBeVisible();
		await expect(send).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
