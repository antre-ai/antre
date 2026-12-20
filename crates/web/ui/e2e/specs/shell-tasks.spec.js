const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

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
		const summary = page.getByRole("button", { name: "1 background command running", exact: true });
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
		const dialog = page.getByRole("dialog", { name: "Background command", exact: true });
		await expect(dialog.getByRole("group", { name: "Command", exact: true })).toHaveText("cargo build --release");
		const output = dialog.getByTestId("shell-task-output");
		await expect(output).toContainText("Compiling antre v0.1");
		await expect(output).toContainText("Finished release");
		await expect(dialog.getByText("Done", { exact: true })).toBeVisible();
		expect((await rpcCalls(page, "shell_tasks.output")).map((params) => params.since)).toEqual([0, 20]);
		await dialog.getByRole("button", { name: "Close", exact: true }).click();
		await expect(dialog).toHaveCount(0);

		await row.getByRole("button", { name: "Stop", exact: true }).click();
		expect(await rpcCalls(page, "shell_tasks.stop")).toEqual([{ id: "sh-e2e0001" }]);
		await emitTaskUpdate(page, task({ status: "stopped", finishedAt: 1_780_000_010_000 }));
		await expect(page.getByRole("button", { name: "1 background command done", exact: true })).toBeVisible();
		await expect(row.getByText("Stopped", { exact: true })).toBeVisible();
		await expect(row.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the count shows running commands and finished ones fold away", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitTaskUpdate(page, task({}));
		await emitTaskUpdate(
			page,
			task({ id: "sh-e2e0002", command: "npm test", status: "exited", exitCode: 0, finishedAt: 1_780_000_020_000 }),
		);
		await page.getByRole("button", { name: "1 background command running", exact: true }).click();
		await expect(page.locator('[data-task-id="sh-e2e0001"]')).toBeVisible();
		const finishedRow = page.locator('[data-task-id="sh-e2e0002"]');
		await expect(finishedRow).toHaveCount(0);

		const fold = page.getByRole("button", { name: "Done (1)", exact: true });
		await expect(fold).toHaveAttribute("aria-expanded", "false");
		await fold.click();
		await expect(finishedRow.getByText("npm test", { exact: true })).toBeVisible();

		await emitTaskUpdate(page, task({ status: "exited", exitCode: 0, finishedAt: 1_780_000_030_000 }));
		await expect(page.getByRole("button", { name: "2 background commands done", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Done (2)", exact: true })).toHaveCount(0);
		await expect(page.locator('[data-task-id="sh-e2e0001"]')).toBeVisible();
		await expect(finishedRow).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a failed exit code is shown on the row", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitTaskUpdate(page, task({ id: "sh-e2e0002", status: "exited", exitCode: 101, command: "cargo test" }));
		await page.getByRole("button", { name: "1 background command failed", exact: true }).click();
		const row = page.locator('[data-task-id="sh-e2e0002"]');
		const state = row.getByText("Failed (code 101)", { exact: true });
		await expect(state).toBeVisible();
		const colors = await state.evaluate((label) => {
			const probe = document.createElement("span");
			probe.style.color = "var(--state-error)";
			label.append(probe);
			const found = { label: getComputedStyle(label).color, error: getComputedStyle(probe).color };
			probe.remove();
			return found;
		});
		expect(colors.label).toBe(colors.error);

		await emitTaskUpdate(page, task({ id: "sh-e2e0004", status: "exited", exitCode: 0, command: "npm test" }));
		await expect(
			page.getByRole("button", { name: "2 background commands done · 1 failed", exact: true }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a command that ended without a word says so, and a long one leaves room for its output", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const command = `python3 run.py ${"--include src/generated/module ".repeat(60)}`.trim();
		const ended = task({ status: "exited", exitCode: 0, finishedAt: 1_780_000_060_000, command });
		await mockRpcs(page, { "shell_tasks.output": { task: ended, output: "", next: 0, skipped: 0 } });
		await emitTaskUpdate(page, ended);
		await page.getByRole("button", { name: "1 background command done", exact: true }).click();
		await page.getByRole("button", { name: "Output", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Background command", exact: true });
		await expect(dialog.getByTestId("shell-task-output").getByText("No output.", { exact: true })).toBeVisible();
		const [commandBox, outputBox] = await Promise.all([
			dialog.getByRole("group", { name: "Command", exact: true }).boundingBox(),
			dialog.getByTestId("shell-task-output").boundingBox(),
		]);
		expect(commandBox.height).toBeLessThan(130);
		expect(outputBox.y).toBeGreaterThanOrEqual(commandBox.y + commandBox.height);
		expect(pageErrors).toEqual([]);
	});

	test("the output is not said to be empty before the server has answered", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const ended = task({ status: "exited", exitCode: 0, finishedAt: 1_780_000_060_000 });
		await page.evaluate(() => {
			const { state } = window.__antre_modules;
			const send = state.ws.send.bind(state.ws);
			window.__answerOutput = null;
			state.ws.send = (raw) => {
				const { id, method } = JSON.parse(raw);
				if (method !== "shell_tasks.output") return send(raw);
				window.__answerOutput = (response) => {
					const resolve = state.pending[id];
					delete state.pending[id];
					window.__answerOutput = null;
					resolve(response);
				};
			};
		});
		const answer = async (response) => {
			await page.waitForFunction(() => window.__answerOutput);
			await page.evaluate((value) => window.__answerOutput(value), response);
		};
		await emitTaskUpdate(page, ended);
		await page.getByRole("button", { name: "1 background command done", exact: true }).click();
		await page.getByRole("button", { name: "Output", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Background command", exact: true });
		const output = dialog.getByTestId("shell-task-output");
		await expect(dialog.getByText("Loading the output…", { exact: true })).toBeVisible();
		await expect(output).toHaveCount(0);

		await answer({ ok: false, error: { code: "INTERNAL", message: "down" } });
		await expect(dialog.getByRole("alert")).toContainText("Could not read the output. Trying again…");
		await expect(dialog.getByRole("alert").getByText("down", { exact: true })).toBeVisible();
		await expect(output).toHaveCount(0);

		await answer({ ok: true, payload: { task: ended, output: "Finished release\n", next: 17, skipped: 0 } });
		await expect(output).toContainText("Finished release");
		await expect(dialog.getByRole("alert")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a long command does not make the thread scroll sideways", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const messages = page.locator("#messages");
		const widthBefore = (await messages.boundingBox()).width;
		const command = `ANTRE_DUMP_DECODER_LL=${"out/decompiled/retdec/_intermediates/".repeat(20)} python3 run.py`;
		await emitTaskUpdate(page, task({ id: "sh-e2e0003", status: "exited", exitCode: 0, command }));
		await page.getByRole("button", { name: "1 background command done", exact: true }).click();
		await expect(page.locator('[data-task-id="sh-e2e0003"]')).toBeVisible();

		expect((await messages.boundingBox()).width).toBe(widthBefore);
		expect(await messages.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		const list = await page.getByTestId("shell-task-list").boundingBox();
		expect(list.x + list.width).toBeLessThanOrEqual((await messages.boundingBox()).x + widthBefore);

		// The whole command is in the tooltip of the row, or one click away, in the output dialog.
		const row = page.locator('[data-task-id="sh-e2e0003"]').getByRole("button", { name: command, exact: true });
		await row.hover();
		await expect(page.getByRole("tooltip")).toHaveText(command);
		await row.click();
		const dialog = page.getByRole("dialog", { name: "Background command", exact: true });
		const shown = dialog.getByRole("group", { name: "Command", exact: true });
		await expect(shown).toHaveText(command);
		expect(await shown.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		expect(pageErrors).toEqual([]);
	});

	test("the commands sit next to the run status at the end of the thread", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		// The answer that opens the session says whether a run is under way.
		await waitForChatSessionReady(page);
		await emitTaskUpdate(page, task({}));
		const tray = page.getByTestId("shell-task-tray");
		await expect(tray).toBeVisible();
		await expect(page.locator("#sessionWorkMount").getByTestId("shell-task-tray")).toHaveCount(0);
		await page.evaluate(() => {
			window.__antre_modules["stores/session-store"].sessionStore.activeSession.value.replying.value = true;
		});
		const status = page.locator("#messages .thread-status");
		await expect(status.locator(".thread-working")).toBeVisible();
		await expect(status.getByTestId("shell-task-tray")).toBeVisible();
		const [timer, chip] = await Promise.all([
			status.locator(".thread-working").boundingBox(),
			status.getByRole("button", { name: "1 background command running", exact: true }).boundingBox(),
		]);
		expect(Math.abs(timer.y + timer.height / 2 - (chip.y + chip.height / 2))).toBeLessThan(6);
		expect(chip.x).toBeGreaterThan(timer.x + timer.width);
		await page.evaluate(() => {
			window.__antre_modules["stores/session-store"].sessionStore.activeSession.value.replying.value = false;
		});
		expect(pageErrors).toEqual([]);
	});

	test("a reload mid-run brings back the command the run waits on", async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
		const pageErrors = watchPageErrors(page);
		const switched = await expectRpcOk(page, "sessions.switch", { key: "main" });
		await mockRpcs(page, {
			"sessions.switch": { ...switched.payload, replying: true },
			"chat.peek": {
				active: true,
				sessionKey: "main",
				toolCalls: [
					{ id: "call-e2e-run", name: "exec", arguments: { command: "sleep 600" }, startedAt: Date.now() - 4_000 },
				],
			},
		});
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
		const card = page.locator("[data-tool-state]").filter({ hasText: "sleep 600" });
		await expect(card).toBeVisible();
		await expect(page.locator("#thinkingIndicator")).toHaveCount(0);
		expect((await rpcCalls(page, "chat.peek")).length).toBeGreaterThan(0);
		await page.evaluate(() => {
			window.__antre_modules["stores/session-store"].sessionStore.activeSession.value.replying.value = false;
		});
		expect(pageErrors).toEqual([]);
	});
});
