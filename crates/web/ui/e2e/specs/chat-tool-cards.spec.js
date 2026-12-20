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

async function toolCall(page, { runId, id, name, args, result, success = true, error }) {
	await chatEvent(page, { state: "tool_call_start", runId, toolCallId: id, toolName: name, arguments: args });
	if (result === undefined && error === undefined) return;
	await chatEvent(page, {
		state: "tool_call_end",
		runId,
		toolCallId: id,
		toolName: name,
		arguments: args,
		success,
		result,
		error: error ? { detail: error } : undefined,
	});
}

/** The row of a call: what it did, and the button that opens its body. */
const toggle = (card) => card.getByTestId("tool-toggle");

test.describe("Tool call cards", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test("a command card names its action the same way while running and once done", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const args = { command: "npx playwright test chat-abort" };
		await toolCall(page, { runId: "run-verb", id: "exec-1", name: "exec", args });
		const card = page.locator("#tool-run-verb-exec-1");
		await expect(card).toHaveAttribute("data-tool-state", "running");
		await expect(toggle(card)).toHaveText(/^Run ?npx playwright test chat-abort/);
		await chatEvent(page, {
			state: "tool_call_end",
			runId: "run-verb",
			toolCallId: "exec-1",
			toolName: "exec",
			arguments: args,
			success: true,
			result: { exit_code: 0, stdout: "ok" },
		});
		await expect(card).toHaveAttribute("data-tool-state", "ok");
		await expect(toggle(card)).toHaveText(/^Run ?npx playwright test chat-abort$/);
		expect(pageErrors).toEqual([]);
	});

	test("an edit card shows the file, a +/- badge and an inline diff when expanded", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await toolCall(page, {
			runId: "run-edit",
			id: "edit-1",
			name: "Edit",
			args: {
				file_path: "/repo/src/lib.rs",
				old_string: "fn a() {}\nfn b() {}\n",
				new_string: "fn a() {}\nfn c() {}\nfn d() {}\n",
			},
			result: { file_path: "/repo/src/lib.rs", replacements: 1 },
		});
		const card = page.locator("#tool-run-edit-edit-1");
		await expect(toggle(card)).toHaveText(/^Edit.*src\/lib\.rs$/);
		await expect(card.locator(".tool-diff-badge")).toHaveText("+2 −1");
		const body = card.getByTestId("tool-body");
		await expect(body).toBeHidden();
		await toggle(card).click();
		await expect(body).toBeVisible();
		await expect(body.locator(".tool-diff-del")).toHaveText("- fn b() {}");
		await expect(body.locator(".tool-diff-add")).toHaveCount(2);
		expect(pageErrors).toEqual([]);
	});

	test("consecutive calls fold into a group that collapses when done", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-group";
		await toolCall(page, {
			runId,
			id: "r1",
			name: "Read",
			args: { file_path: "/repo/a.rs" },
			result: { content: "1→a", total_lines: 1, start_line: 1 },
		});
		await toolCall(page, { runId, id: "g1", name: "Grep", args: { pattern: "TODO", path: "/repo" } });
		const group = page.getByTestId("tool-group");
		await expect(group).toHaveAttribute("data-tool-count", "2");
		await expect(group.getByTestId("tool-group-toggle")).toHaveText(/^Read 1 file, ran 1 search ?running/);
		// Still running: the group stays open.
		await expect(page.locator("#tool-run-group-g1")).toBeVisible();
		await chatEvent(page, {
			state: "tool_call_end",
			runId,
			toolCallId: "g1",
			toolName: "Grep",
			success: true,
			result: { mode: "files_with_matches", files: ["/repo/a.rs", "/repo/b.rs"], truncated: false },
		});
		await chatEvent(page, {
			state: "final",
			runId,
			text: "Two files have TODOs.",
			messageIndex: 991101,
			model: "test-model",
			provider: "test-provider",
		});
		await expect(page.locator("#tool-run-group-g1")).toBeHidden();
		await group.getByTestId("tool-group-toggle").click();
		await expect(page.locator("#tool-run-group-g1").getByTestId("tool-badge")).toHaveText("2 files");
		expect(pageErrors).toEqual([]);
	});

	test("what a row cuts is whole in a tooltip of the app, never in the box of the browser", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const tip = page.getByRole("tooltip");
		const long = `npx playwright test ${"chat-abort chat-edit ".repeat(12)}--workers 1`;
		await toolCall(page, {
			runId: "run-tip",
			id: "long",
			name: "exec",
			args: { command: long },
			result: { exit_code: 0 },
		});
		await chatEvent(page, { state: "user_message", text: "next" });
		const described = { command: "ls -la", description: "List the files" };
		await toolCall(page, { runId: "run-tip", id: "said", name: "exec", args: described, result: { exit_code: 0 } });
		const origin = {
			kind: "background_task",
			taskId: "sh-1",
			command: long,
			status: "exited",
			exitCode: 0,
			durationMs: 3000,
			tail: "",
		};
		await chatEvent(page, { state: "user_message", text: "done", origin });

		await page
			.locator("#tool-run-tip-long")
			.getByText(/^npx playwright/)
			.first()
			.hover();
		await expect(tip).toHaveText(/--workers 1$/);
		await page.locator("#tool-run-tip-said").getByText("List the files", { exact: true }).hover();
		await expect(tip).toHaveText("ls -la");
		await page
			.getByTestId("bg-task-card")
			.getByText(/^npx playwright/)
			.hover();
		await expect(tip).toHaveText(/--workers 1$/);
		await expect(page.locator("#messages, #chatComposer").locator("[title]:not(iframe)")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a running card shows elapsed time and a failed card shows its error on expand", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await toolCall(page, { runId: "run-time", id: "x1", name: "exec", args: { command: "sleep 2" } });
		const card = page.locator("#tool-run-time-x1");
		await expect(card.getByTestId("tool-running")).toBeVisible();
		await expect(card.getByTestId("tool-elapsed")).toHaveText(/\d/);
		await chatEvent(page, {
			state: "tool_call_end",
			runId: "run-time",
			toolCallId: "x1",
			toolName: "exec",
			success: false,
			error: { detail: "permission denied" },
		});
		await expect(card).toHaveAttribute("data-tool-state", "error");
		await expect(card.getByTestId("tool-running")).toHaveCount(0);
		const title = toggle(card).getByText("sleep 2", { exact: true });
		const errorColor = await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue("--state-error").trim(),
		);
		expect(errorColor).not.toBe("");
		const titleColor = await title.evaluate((el) => getComputedStyle(el).color);
		const expected = await page.evaluate((value) => {
			const probe = document.createElement("span");
			probe.style.color = value;
			document.body.append(probe);
			const color = getComputedStyle(probe).color;
			probe.remove();
			return color;
		}, errorColor);
		expect(titleColor).toBe(expected);
		await expect(card.getByTestId("tool-error")).toBeHidden();
		await toggle(card).click();
		await expect(card.getByTestId("tool-error")).toBeVisible();
		await expect(card.getByTestId("tool-error")).toHaveText("permission denied");
		expect(pageErrors).toEqual([]);
	});

	test("the summary of a group is never cut on a phone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 360, height: 780 });
		const runId = "run-phone";
		const result = { ok: true };
		await toolCall(page, { runId, id: "p1", name: "sessions_send", args: { key: "agent:helper" }, result });
		await toolCall(page, { runId, id: "p2", name: "exec", args: { command: "ls" }, result });
		await toolCall(page, { runId, id: "p3", name: "Read", args: { file_path: "/a.ts" }, result });
		await toolCall(page, { runId, id: "p4", name: "web_fetch", args: { url: "https://example.com" }, result });
		const summary = page
			.getByTestId("tool-group-toggle")
			.getByText("Sent 1 message to an agent, ran 1 command, read 1 file, read 1 web page", { exact: true });
		await expect(summary).toBeVisible();
		expect(await summary.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		const lines = await summary.evaluate((el) => {
			const range = document.createRange();
			range.selectNodeContents(el);
			return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
		});
		expect(lines).toBeGreaterThan(1);
		expect(pageErrors).toEqual([]);
	});

	test("a group of calls reads as one summary line over plain rows", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-light";
		for (const id of ["c1", "c2"]) {
			await toolCall(page, {
				runId,
				id,
				name: "exec",
				args: { command: `echo ${id}` },
				result: { stdout: id, stderr: "", exit_code: 0 },
			});
		}
		await toolCall(page, {
			runId,
			id: "m1",
			name: "sessions_send",
			args: { key: "agent:helper", message: "hello" },
			result: { ok: true },
		});
		await chatEvent(page, {
			state: "final",
			runId,
			text: "Done.",
			messageIndex: 991102,
			model: "test-model",
			provider: "test-provider",
		});
		const group = page.getByTestId("tool-group");
		const header = group.getByTestId("tool-group-toggle");
		await expect(header).toHaveAttribute("aria-expanded", "false");
		await expect(group.getByTestId("tool-group-toggle")).toHaveText("Ran 2 commands, sent 1 message to an agent");
		await header.click();
		await expect(header).toHaveAttribute("aria-expanded", "true");

		const look = await group.evaluate((el) => {
			const body = el.querySelector(".tool-group-body");
			const rows = [...el.querySelectorAll(".tool-group-body > .tool-card")];
			if (!body) throw new Error("group body missing");
			const bodyStyle = getComputedStyle(body);
			return {
				bodyBorder: bodyStyle.borderTopWidth,
				bodyRadius: Number.parseFloat(bodyStyle.borderTopLeftRadius),
				rowCount: rows.length,
				rowSideBorders: rows.map((row) => getComputedStyle(row).borderLeftWidth),
				dividers: rows.slice(1).map((row) => getComputedStyle(row).borderTopWidth),
				// The chevron is the only icon of a row: no status mark, no tool mark.
				icons: rows.map((row) => row.querySelectorAll("[data-testid=tool-toggle] [aria-hidden=true]").length),
			};
		});
		expect(look.bodyBorder).toBe("1px");
		expect(look.bodyRadius).toBeGreaterThan(0);
		expect(look.rowCount).toBe(3);
		expect(look.rowSideBorders).toEqual(["0px", "0px", "0px"]);
		expect(look.dividers).toEqual(["1px", "1px"]);
		expect(look.icons).toEqual([1, 1, 1]);

		const row = page.locator("#tool-run-light-c1");
		await expect(row.getByTestId("tool-body")).toBeHidden();
		await toggle(row).click();
		await expect(row.getByTestId("tool-body")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("task_list calls render as a live checklist pinned under the transcript", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const runId = "run-tasks";
		await toolCall(page, {
			runId,
			id: "t1",
			name: "task_list",
			args: { action: "create", subject: "Write tests" },
			result: { ok: true, task: { id: "1", subject: "Write tests", status: "pending", updated_at: 1 } },
		});
		await toolCall(page, {
			runId,
			id: "t2",
			name: "task_list",
			args: { action: "create", subject: "Ship it" },
			result: { ok: true, task: { id: "2", subject: "Ship it", status: "pending", updated_at: 2 } },
		});
		await toolCall(page, {
			runId,
			id: "t3",
			name: "task_list",
			args: { action: "update", id: "1", status: "completed" },
			result: { ok: true, task: { id: "1", subject: "Write tests", status: "completed", updated_at: 3 } },
		});
		const pinned = page.getByRole("region", { name: "Task progress", exact: true });
		await expect(pinned).toBeVisible();
		await expect(pinned.getByText("Tasks · 1/2 done", { exact: true })).toBeVisible();
		await expect(pinned.locator('[data-status="completed"]')).toHaveText(/Write tests/);
		await expect(pinned.locator('[data-status="pending"]')).toHaveText(/Ship it/);
		await toolCall(page, {
			runId,
			id: "t4",
			name: "task_list",
			args: { action: "update", id: "2", status: "completed" },
			result: { ok: true, task: { id: "2", subject: "Ship it", status: "completed", updated_at: 4 } },
		});
		await expect(pinned).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("MCP and unknown tools show their arguments", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await toolCall(page, {
			runId: "run-mcp",
			id: "m1",
			name: "mcp__github__create_issue",
			args: { title: "Bug" },
			result: { number: 7 },
		});
		const card = page.locator("#tool-run-mcp-m1");
		await expect(toggle(card)).toHaveText(/^create_issue ?via github$/);
		await toggle(card).click();
		await expect(card.getByTestId("tool-body")).toContainText('"title": "Bug"');
		expect(pageErrors).toEqual([]);
	});

	test("a model-run web search shows the answer and its sources", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await toolCall(page, {
			runId: "run-search",
			id: "s1",
			name: "web_search",
			args: { query: "euro 2024 winner" },
			result: {
				provider: "gemini",
				model: "gemini-test",
				query: "euro 2024 winner",
				answer: "**Spain** won Euro 2024.",
				results: [
					{ title: "UEFA", url: "https://uefa.example/final", description: "Spain beat England", cited: true },
					{ title: "Found only", url: "https://other.example", cited: false },
				],
			},
		});
		const card = page.locator("#tool-run-search-s1");
		await expect(toggle(card)).toContainText("Search the web");
		await expect(card.getByTestId("tool-badge")).toHaveText("2 sources");
		await toggle(card).click();
		const body = card.getByTestId("tool-body");
		await expect(body.getByText("Answer · gemini-test", { exact: true })).toBeVisible();
		await expect(body.getByRole("strong").filter({ hasText: "Spain" })).toBeVisible();
		await expect(body.getByText("Sources", { exact: true })).toBeVisible();
		const cited = body.getByRole("link", { name: "UEFA", exact: true });
		await expect(cited).toHaveAttribute("href", "https://uefa.example/final");
		await expect(cited).toHaveAttribute("rel", "noopener noreferrer");
		await expect(body.getByRole("link", { name: "Found only", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("Perplexity citations are listed as sources", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await toolCall(page, {
			runId: "run-pplx",
			id: "p1",
			name: "web_search",
			args: { query: "rust release" },
			result: { provider: "perplexity", answer: "Rust 1.99 is out.", citations: ["https://blog.example/rust"] },
		});
		const card = page.locator("#tool-run-pplx-p1");
		await expect(card.getByTestId("tool-badge")).toHaveText("1 source");
		await toggle(card).click();
		await expect(
			card.getByTestId("tool-body").getByRole("link", { name: "https://blog.example/rust", exact: true }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("plain search results keep the result list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await toolCall(page, {
			runId: "run-brave",
			id: "b1",
			name: "web_search",
			args: { query: "preact signals" },
			result: { provider: "brave", results: [{ title: "Signals", url: "https://preactjs.example/signals" }] },
		});
		const card = page.locator("#tool-run-brave-b1");
		await expect(card.getByTestId("tool-badge")).toHaveText("1 result");
		await toggle(card).click();
		const body = card.getByTestId("tool-body");
		await expect(body.getByRole("link", { name: "Signals", exact: true })).toBeVisible();
		await expect(body.getByText("Sources", { exact: true })).toHaveCount(0);
		await expect(body.getByText(/^Answer/)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("reloaded history renders tool calls with the same renderers", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
		await mockNextRpc(page, "sessions.switch", {
			entry: { key: "main", label: "Main", messageCount: 3 },
			history: [
				{ role: "user", content: "rename b to c", historyIndex: 0 },
				{
					role: "tool_result",
					tool_call_id: "hist-edit",
					tool_name: "Edit",
					arguments: { file_path: "/repo/src/lib.rs", old_string: "fn b() {}\n", new_string: "fn c() {}\n" },
					success: true,
					result: { file_path: "/repo/src/lib.rs", replacements: 1 },
					run_id: "run-hist",
					historyIndex: 1,
				},
				{ role: "assistant", content: "Renamed.", run_id: "run-hist", historyIndex: 2 },
			],
			replying: false,
		});
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
		const card = page.locator('#messages .tool-card[data-tool-name="Edit"]');
		await expect(toggle(card)).toContainText("Edit");
		await expect(card.locator(".tool-diff-badge")).toHaveText("+1 \u22121");
		await expect(page.locator("#messages .msg.assistant").filter({ hasText: "Renamed." })).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});
});
