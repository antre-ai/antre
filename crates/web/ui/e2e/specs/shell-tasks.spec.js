const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected } = require("../helpers");

function task(overrides) {
	return {
		id: "sh-e2e0001",
		sessionKey: "main",
		command: "cargo build --release",
		status: "running",
		exitCode: null,
		error: null,
		startedAt: 1_780_000_000_000,
		finishedAt: null,
		outputBytes: 0,
		...overrides,
	};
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
			const entry = window.__rpcTable[parsed?.method];
			if (entry === undefined) return window.__rpcOriginalSend(raw);
			window.__rpcCalls.push({ method: parsed.method, params: parsed.params });
			const payload = Array.isArray(entry) ? (entry.length > 1 ? entry.shift() : entry[0]) : entry;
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

test.describe("Background commands", () => {
	test.afterEach(async ({ page }) => {
		await page.evaluate(() => {
			const ws = window.__antre_modules?.state?.ws;
			if (ws && window.__rpcOriginalSend) ws.send = window.__rpcOriginalSend;
		});
	});

	test("shell task RPCs list the session's commands and reject unknown ids", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const listed = await expectRpcOk(page, "shell_tasks.list", { sessionKey: "main" });
		expect(listed.payload.tasks).toEqual([]);
		const missing = await sendRpcFromPage(page, "shell_tasks.output", { id: "sh-missing" });
		expect(missing.ok).toBe(false);
		expect(missing.error.serverMessage).toContain("no background command");
		const stop = await sendRpcFromPage(page, "shell_tasks.stop", { id: "sh-missing" });
		expect(stop.ok).toBe(false);
		await expect(page.getByTestId("shell-task-tray")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the tray follows the session's commands, shows their output and stops them", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitTaskUpdate(page, task({ sessionKey: "another-session" }));
		await expect(page.getByTestId("shell-task-tray")).toHaveCount(0);

		await emitTaskUpdate(page, task({}));
		const summary = page.getByRole("button", { name: "1 background command, 1 running", exact: true });
		await expect(summary).toBeVisible();
		await summary.click();
		const row = page.locator('[data-task-id="sh-e2e0001"]');
		await expect(row.getByText("cargo build --release", { exact: true })).toBeVisible();
		await expect(row.getByText("Running", { exact: true })).toBeVisible();

		await mockRpcs(page, {
			"shell_tasks.output": [
				{ task: task({ outputBytes: 20 }), output: "Compiling antre v0.1\n", next: 20, skipped: 0 },
				{
					task: task({ status: "exited", exitCode: 0, finishedAt: 1_780_000_060_000, outputBytes: 40 }),
					output: "Finished release\n",
					next: 40,
					skipped: 0,
				},
			],
			"shell_tasks.stop": { task: task({ status: "stopped" }) },
		});
		await row.getByRole("button", { name: "Output", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Output", exact: true });
		const output = dialog.getByTestId("shell-task-output");
		await expect(output).toContainText("Compiling antre v0.1");
		await expect(output).toContainText("Finished release");
		await expect(dialog.getByText("Exited 0", { exact: true })).toBeVisible();
		expect((await rpcCalls(page, "shell_tasks.output")).map((params) => params.since)).toEqual([0, 20]);
		await dialog.getByRole("button", { name: "Close", exact: true }).click();
		await expect(dialog).toHaveCount(0);

		await row.getByRole("button", { name: "Stop", exact: true }).click();
		expect(await rpcCalls(page, "shell_tasks.stop")).toEqual([{ id: "sh-e2e0001" }]);
		await emitTaskUpdate(page, task({ status: "stopped", finishedAt: 1_780_000_010_000 }));
		await expect(page.getByRole("button", { name: "1 background command", exact: true })).toBeVisible();
		await expect(row.getByText("Stopped", { exact: true })).toBeVisible();
		await expect(row.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a failed exit code is shown on the row", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitTaskUpdate(page, task({ id: "sh-e2e0002", status: "exited", exitCode: 101, command: "cargo test" }));
		await page.getByRole("button", { name: "1 background command", exact: true }).click();
		const row = page.locator('[data-task-id="sh-e2e0002"]');
		await expect(row.getByText("Exited 101", { exact: true })).toBeVisible();
		await expect(row.locator(".delegation-status-failed")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});
});
