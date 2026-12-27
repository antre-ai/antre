const { expect, test } = require("../base-test");
const {
	navigateAndWait,
	rowButton,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");
const { holdRpc, lateAnswer, mockRpcs } = require("../mock-rpc");

const WHY = "the disk is full";
const REFUSED = { __error: { code: "INTERNAL", message: WHY } };

const HISTORY = [
	{ role: "user", content: "first question", historyIndex: 0, run_id: "r1" },
	{ role: "assistant", content: "first answer", historyIndex: 1, run_id: "r1", model: "m", provider: "p" },
	{ role: "user", content: "second question", historyIndex: 2, run_id: "r2" },
	{ role: "assistant", content: "second answer", historyIndex: 3, run_id: "r2", model: "m", provider: "p" },
];
const POINTS = HISTORY.filter((message) => message.role === "user").map((message) => ({
	index: message.historyIndex,
	text: message.content,
	hasAttachments: false,
	runIds: [message.run_id],
	filesChanged: false,
}));

const GOAL = {
	sessionKey: "main",
	objective: "Make the suite green",
	criteria: null,
	checkCommand: null,
	status: "active",
	maxTurns: 3,
	turnsUsed: 1,
	createdAtMs: 1_780_000_000_000,
	updatedAtMs: 1_780_000_000_000,
	lastReason: null,
};
const LOOP = {
	sessionKey: "main",
	prompt: "check the deploy",
	intervalSecs: 600,
	nextAt: null,
	iterations: 2,
	createdAt: 1_780_000_000_000,
	expiresAt: 1_990_000_000_000,
	reason: null,
};
const COMMAND = {
	id: "sh-1",
	sessionKey: "main",
	command: "cargo build",
	status: "running",
	exitCode: null,
	error: null,
	startedAt: 1_780_000_000_000,
	finishedAt: null,
	outputBytes: 0,
};
const TASK = {
	task_id: "task-1",
	session_key: "main",
	status: "running",
	task: "Summarize the logs",
	model: "mock::model",
	preset: null,
	started_at: "2026-11-29T10:00:00Z",
	finished_at: null,
	elapsed_secs: 3,
	iterations: 1,
	tool_calls_made: 0,
	error: null,
	attempts: 1,
	resumable: false,
	delivered: false,
};

/** Presses a button as the keyboard does: the focus is on it, and shows. */
async function pressByKeyboard(page, button) {
	await button.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await expect(button).toBeFocused();
	await page.keyboard.press("Enter");
}

/** A session whose saved messages are HISTORY, or none, and a server that refuses the RPCs of `refused`. */
async function openChat(page, { history = [], refused = [], answers = {} } = {}) {
	const errors = watchPageErrors(page);
	const session = { key: "main", label: "main", messageCount: history.length };
	const rpc = await mockRpcs(page, {
		"sessions.switch": { entry: session, history, historyOmitted: false, replying: false },
		"sessions.versions": { key: "main", groups: [], filesChanged: false },
		"sessions.rewind_points": { points: POINTS },
		...Object.fromEntries(refused.map((method) => [method, REFUSED])),
		...answers,
	});
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
	await expect(page.locator("#messages .msg.user")).toHaveCount(history.length / 2);
	return { errors, rpc };
}

async function send(page, text) {
	await page.locator("#chatInput").fill(text);
	await page.locator("#chatInput").press("Enter");
}

const toast = (page, text) => page.getByTestId("toast").getByText(text, { exact: true });

test.describe("What the server refuses in a session", () => {
	test("a command says what failed, then why", async ({ page }) => {
		const refused = {
			"/mode": ["modes.list", "Could not load the modes"],
			"/rollback": ["checkpoints.turns", "Could not load the checkpoints"],
			"/rollback 2": ["checkpoints.restore", "Could not restore the files"],
			"/compact": ["chat.compact", "Could not compact the conversation"],
			"/autocompact 500k": ["chat.auto_compact", "The command /autocompact failed"],
			"/context": ["chat.context", "Could not load the context"],
			"/reset": ["sessions.reset", "Could not clear the conversation"],
			"/fork": ["sessions.fork", "Could not fork the session"],
			"/fast on": ["chat.send_sync", "The command /fast failed"],
			"/goal ship it": ["goal.set", "The command /goal failed"],
			"/loop 5m look": ["loop.command", "The command /loop failed"],
			"/usage": ["usage.cost", "Could not load usage"],
		};
		const { errors } = await openChat(page, { refused: Object.values(refused).map(([method]) => method) });
		for (const [command, [, failed]] of Object.entries(refused)) {
			await send(page, command);
			await expect(page.getByText(`${failed}: ${WHY}`, { exact: true }), command).toBeVisible();
		}
		await expect(page.locator('#messages [aria-busy="true"]')).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test.describe("an answer that comes once its session is left", () => {
		const TWO_SESSIONS = {
			"sessions.switch": ({ key }) => ({
				entry: { key, label: key === "main" ? "main" : "Other", messageCount: 2 },
				history: HISTORY.slice(0, 2).map((message) => ({ ...message, content: `${message.content} of ${key}` })),
				historyOmitted: false,
				replying: false,
			}),
		};
		const leave = async (page) => {
			await page.evaluate(() => window.__antre_modules.sessions.switchSession("session:other"));
			await expect(page).toHaveURL(/\/chats\/session/);
			await expect(page.getByText("first question of session:other", { exact: true })).toBeVisible();
		};
		const back = async (page) => {
			await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
			await expect(page.getByText("first question of main", { exact: true })).toBeVisible();
		};
		const open = (page) => openChat(page, { history: HISTORY.slice(0, 2), answers: TWO_SESSIONS });

		test("does not act on the session that is open then", async ({ page }) => {
			const { errors, rpc } = await open(page);
			const done = {
				"/clear": ["chat.clear", { ok: true }, { sessionKey: "main" }],
				"/compact": ["chat.compact", { ok: true }, { sessionKey: "main", args: "" }],
				"/reset": ["sessions.reset", { ok: true }, { key: "main" }],
				"/fork": ["sessions.fork", { key: "session:copy" }, { key: "main" }],
			};
			for (const [command, [method, answer, params]] of Object.entries(done)) {
				const held = await holdRpc(page, method);
				await send(page, command);
				await expect.poll(held.count, command).toBe(1);
				expect(rpc.params(method).at(-1), command).toEqual(params);
				await leave(page);
				const switches = rpc.count("sessions.switch");
				await held.answer(answer);
				await expect(page.getByText("first question of session:other", { exact: true }), command).toBeVisible();
				expect(rpc.count("sessions.switch"), command).toBe(switches);
				await expect(page).toHaveURL(/\/chats\/session/);
				await back(page);
			}
			expect(errors).toEqual([]);
		});

		test("leaves the address of another page alone", async ({ page }) => {
			const { errors } = await open(page);
			const held = await holdRpc(page, "chat.compact");
			await send(page, "/compact");
			await expect.poll(held.count).toBe(1);
			await page.evaluate(() => {
				history.pushState(null, "", "/settings/memory");
				window.dispatchEvent(new PopStateEvent("popstate"));
			});
			await expect(page.getByRole("heading", { name: "Compaction", exact: true })).toBeVisible();
			await held.answer({ ok: true });
			await expect(page).toHaveURL(/\/settings\/memory$/);
			await expect(page.getByRole("heading", { name: "Compaction", exact: true })).toBeVisible();
			expect(errors).toEqual([]);
		});

		test("names its session when it says what failed or what was done", async ({ page }) => {
			const { errors } = await open(page);
			const refused = {
				"/clear": ["chat.clear", "Could not clear the conversation"],
				"/compact": ["chat.compact", "Could not compact the conversation"],
				"/reset": ["sessions.reset", "Could not clear the conversation"],
				"/rollback 2": ["checkpoints.restore", "Could not restore the files"],
				"/mode x": ["modes.list", "Could not load the modes"],
				"/fork": ["sessions.fork", "Could not fork the session"],
				"/fast on": ["chat.send_sync", "The command /fast failed"],
				"/goal ship it": ["goal.set", "The command /goal failed"],
				"/loop 5m look": ["loop.command", "The command /loop failed"],
				"/model opus": ["models.resolve", "Could not switch to this model"],
			};
			const notices = page.locator("#messages .msg.error, #messages .msg.system");
			for (const [command, [method, failed]] of Object.entries(refused)) {
				const held = await holdRpc(page, method);
				await send(page, command);
				await expect.poll(held.count, command).toBe(1);
				await leave(page);
				await held.answer(REFUSED);
				await expect(toast(page, `In “main”: ${failed}: ${WHY}`), command).toBeVisible();
				await expect(notices, command).toHaveCount(0);
				await back(page);
			}
			const restore = await holdRpc(page, "checkpoints.restore");
			await send(page, "/rollback 2");
			await leave(page);
			await restore.answer({ restored: 3, errors: [] });
			await expect(toast(page, "In “main”: 3 checkpoints of turn 2 restored.")).toBeVisible();
			await expect(notices).toHaveCount(0);
			expect(errors).toEqual([]);
		});

		test("does not bring back the session where a message is edited, nor touch what is typed elsewhere", async ({
			page,
		}) => {
			const { errors, rpc } = await open(page);
			const held = await holdRpc(page, "sessions.truncate");
			const input = page.locator("#chatInput");
			await page.getByRole("button", { name: "Edit the message", exact: true }).click();
			await expect.poll(held.count).toBe(1);
			await leave(page);
			await input.fill("a draft of mine");
			const switches = rpc.count("sessions.switch");
			await held.answer({ messageCount: 0, removed: 2 });
			await expect
				.poll(() => page.evaluate(() => localStorage.getItem("antre-composer-drafts")))
				.toContain("first question");
			expect(rpc.count("sessions.switch")).toBe(switches);
			await expect(input).toHaveValue("a draft of mine");
			await back(page);
			await expect(input).toHaveValue("first question");
			expect(errors).toEqual([]);
		});

		test("does not bring back the session whose version changes", async ({ page }) => {
			const { errors, rpc } = await openChat(page, {
				history: HISTORY.slice(0, 2),
				answers: {
					...TWO_SESSIONS,
					"sessions.versions": ({ key }) => ({
						key,
						groups: key === "main" ? [{ anchor: 0, positions: [1, 2], active: 2, userRankFromEnd: 0 }] : [],
						filesChanged: false,
					}),
				},
			});
			const held = await holdRpc(page, "sessions.switch_version");
			await page.getByRole("button", { name: "Previous version", exact: true }).click();
			await expect.poll(held.count).toBe(1);
			await leave(page);
			const switches = rpc.count("sessions.switch");
			await held.answer({});
			expect(rpc.count("sessions.switch")).toBe(switches);
			await expect(page).toHaveURL(/\/chats\/session/);
			expect(errors).toEqual([]);
		});

		test("is not a card in another thread", async ({ page }) => {
			const { errors } = await open(page);
			const cards = {
				"/rollback": [
					"checkpoints.turns",
					{ turns: [{ runId: "r1", createdAt: 1_780_000_000_000, paths: ["a.txt"], checkpointCount: 1 }] },
				],
				"/mode": ["modes.list", { modes: [{ id: "careful", name: "Careful", description: "", prompt: "" }] }],
				"/usage": ["usage.cost", REFUSED],
				"/context": ["chat.context", REFUSED],
			};
			const thread = page.locator("#messages");
			for (const [command, [method, answer]] of Object.entries(cards)) {
				const held = await holdRpc(page, method);
				await send(page, command);
				await expect.poll(held.count, command).toBeGreaterThan(0);
				await leave(page);
				const before = await thread.textContent();
				// The page asks for the context on its own too.
				for (let index = 0; index < held.count(); index++) await held.answer(answer, index);
				expect(await thread.textContent(), command).toBe(before);
				await back(page);
			}
			await expect(page.getByTestId("toast")).toHaveCount(0);
			expect(errors).toEqual([]);
		});
	});

	test("/insights that fails says why, and no longer says that it loads", async ({ page }) => {
		await page.route("**/api/metrics/insights**", (route) =>
			route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: WHY }) }),
		);
		const { errors } = await openChat(page);
		await send(page, "/insights 7");
		await expect(page.getByText(`Could not load the statistics: ${WHY}`, { exact: true })).toBeVisible();
		await expect(page.getByText("Loading the statistics of the last 7 days…", { exact: true })).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("a message that is refused says that it was not sent, then why", async ({ page }) => {
		const { errors } = await openChat(page, { refused: ["chat.send"] });
		await send(page, "hello");
		await expect(page.getByTestId("thread-error")).toContainText(`Could not send the message: ${WHY}`);
		expect(errors).toEqual([]);
	});

	test("a file that a proxy refuses says why in words, without the page of the proxy", async ({ page }) => {
		const { errors } = await openChat(page);
		let status = 0;
		await page.route("**/api/sessions/main/upload", (route) =>
			route.fulfill({
				status,
				contentType: "text/html",
				body: `<html>\r\n<head><title>${status} nginx</title></head>\r\n<body><hr><center>nginx</center></body>\r\n</html>\r\n`,
			}),
		);
		for (const [answer, why] of [
			[413, "What you sent is too large."],
			[502, "Antre does not answer. Check that it is running."],
			[500, "HTTP 500"],
		]) {
			status = answer;
			await page.getByLabel("Files to attach", { exact: true }).setInputFiles({
				name: "report.pdf",
				mimeType: "application/pdf",
				buffer: Buffer.from("%PDF-1.4"),
			});
			await send(page, "read this");
			await expect(page.getByText(`Could not upload the file: ${why}`, { exact: true })).toBeVisible();
			await page.getByRole("button", { name: "Remove report.pdf", exact: true }).click();
		}
		await expect(page.locator("#messages")).not.toContainText("nginx");
		expect(errors).toEqual([]);
	});

	test("a wait that cannot be stopped is said in its session, or with its name in another one", async ({ page }) => {
		const { errors, rpc } = await openChat(page, {
			answers: {
				"sessions.switch": ({ key }) => ({
					entry: { key, label: key === "main" ? "main" : "Other", messageCount: 0 },
					history: [],
					historyOmitted: false,
					replying: false,
				}),
			},
		});
		const cancel = await holdRpc(page, "chat.cancel_quota_wait");
		const at = Date.now() + 3_600_000;
		rpc.emit("chat", {
			sessionKey: "main",
			state: "quota_wait",
			provider: "kimi-code",
			resetsAt: at,
			nextAttemptAt: at,
			reasons: ["kimi-code"],
		});
		const stop = page.getByTestId("quota-wait-status").getByRole("button", { name: "Stop waiting", exact: true });
		const said = page.locator("#messages").getByText("Could not stop waiting", { exact: false });

		await pressByKeyboard(page, stop);
		await cancel.answer(REFUSED);
		await expect(said).toHaveText(`Could not stop waiting: ${WHY}`);
		await expect(stop).toBeFocused();

		await stop.click();
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("session:other"));
		await waitForChatSessionReady(page);
		await cancel.answer(REFUSED);
		await expect(toast(page, `Could not stop waiting in “main”: ${WHY}`)).toBeVisible();
		await expect(said).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("the header says where commands run, not where one asked them to run", async ({ page }) => {
		const switchAnswer = ({ key }) => ({
			entry: { key, label: key === "main" ? "main" : "Other", messageCount: 0, sandbox_enabled: false },
			history: [],
			historyOmitted: false,
			replying: false,
		});
		await page.route("**/api/sandbox/available-backends", (route) =>
			route.fulfill({ json: { backends: [{ id: "docker", label: "Docker", available: true }], default: "docker" } }),
		);
		await page.route("**/api/images/cached", (route) =>
			route.fulfill({ json: { images: [{ tag: "mine:latest", skill_name: "mine", size: "1 GB" }] } }),
		);
		const { errors, rpc } = await openChat(page, { answers: { "sessions.switch": switchAnswer } });
		const patch = await holdRpc(page, "sessions.patch");
		const chip = page.locator("#agentModeChip");
		const panel = page.getByRole("dialog", { name: "Where the agent works and when it asks", exact: true });
		const image = page.getByRole("button", { name: /^Sandbox image: / });
		const moveToSandbox = async () => {
			await chip.click();
			await panel.getByRole("radio", { name: "Sandbox", exact: true }).click();
		};
		const closePanel = async () => {
			await page.keyboard.press("Escape");
			await expect(panel).toBeHidden();
		};
		const failed = toast(page, `Could not change the sandbox of the session: ${WHY}`);

		await expect(chip).toHaveText(/^Machine · /);
		await moveToSandbox();
		await patch.answer(REFUSED);
		await expect(failed).toBeVisible();
		await closePanel();
		await expect(chip).toHaveText(/^Machine · /);
		await page.getByTestId("toast").getByRole("button", { name: "Dismiss", exact: true }).click();

		for (const name of [/^mine:latest/, /^Docker/]) {
			const before = await image.getAttribute("aria-label");
			await image.click();
			await page.getByRole("menuitemradio", { name }).click();
			await patch.answer(REFUSED);
			await expect(failed).toBeVisible();
			await expect(image).toHaveAccessibleName(before);
			await page.getByTestId("toast").getByRole("button", { name: "Dismiss", exact: true }).click();
		}

		// An answer that comes once another session is open is not about that one.
		await moveToSandbox();
		await closePanel();
		await page.evaluate(() => window.__antre_modules.sessions.switchSession("session:other"));
		await waitForChatSessionReady(page);
		await patch.answer({ sandbox_enabled: true });
		expect(rpc.params("sessions.patch").at(-1).key).toBe("main");
		await expect(chip).toHaveText(/^Machine · /);
		await moveToSandbox();
		await patch.answer({ sandbox_enabled: true });
		await closePanel();
		await expect(chip).toHaveText(/^Sandbox · /);
		expect(errors).toEqual([]);
	});

	test("the actions of a message say what failed, then why", async ({ page }) => {
		const { errors } = await openChat(page, {
			history: HISTORY,
			refused: ["sessions.fork", "sessions.truncate", "sessions.voice.generate"],
		});
		const question = page.locator("#messages .msg-user-group").filter({ hasText: "second question" });
		const reply = page.locator("#messages .msg.assistant").filter({ hasText: "second answer" });

		await question.getByRole("button", { name: "Fork from here", exact: true }).click();
		await expect(toast(page, `Could not fork the session: ${WHY}`)).toBeVisible();

		await question.getByRole("button", { name: "Edit the message", exact: true }).click();
		await expect(toast(page, `Could not go back to this message: ${WHY}`)).toBeVisible();

		await reply.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByRole("menuitem", { name: "Regenerate", exact: true }).click();
		await expect(toast(page, `Could not regenerate the reply: ${WHY}`)).toBeVisible();

		const voice = reply.getByRole("button", { name: "Read aloud", exact: true });
		await voice.click();
		await expect(toast(page, `Could not read this message aloud: ${WHY}`)).toBeVisible();
		await expect(voice).toBeEnabled();
		expect(errors).toEqual([]);
	});

	test("each message that is selected is copied under who wrote it, in the language of the page", async ({ page }) => {
		const { errors } = await openChat(page, { history: HISTORY });
		// From "question" in the first message to "second" in the last one.
		const copy = () =>
			page.evaluate(() => {
				const textOf = (words) => {
					const walker = document.createTreeWalker(document.getElementById("messages"), NodeFilter.SHOW_TEXT);
					while (walker.nextNode()) if (walker.currentNode.data.includes(words)) return walker.currentNode;
				};
				const selection = window.getSelection();
				selection.setBaseAndExtent(textOf("first question"), 6, textOf("second answer"), 6);
				const before = selection.toString();
				const clipboardData = new DataTransfer();
				const event = new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true });
				document.getElementById("messages").dispatchEvent(event);
				return { text: clipboardData.getData("text/plain"), kept: selection.toString() === before };
			});
		const copied = (user, assistant) => ({
			text: [
				`${user}\nquestion`,
				`${assistant}\nfirst answer`,
				`${user}\nsecond question`,
				`${assistant}\nsecond`,
			].join("\n\n"),
			kept: true,
		});
		expect(await copy()).toEqual(copied("You:", "Assistant:"));
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		await expect(page.getByRole("button", { name: "Nouvelle session", exact: true })).toBeVisible();
		expect(await copy()).toEqual(copied("Vous\u00a0:", "Assistant\u00a0:"));
		expect(errors).toEqual([]);
	});

	test("the earlier messages that cannot be listed say why", async ({ page }) => {
		const { errors } = await openChat(page, { history: HISTORY, refused: ["sessions.rewind_points"] });
		// Both presses in one task: the second comes in time on a loaded machine too.
		await page.locator("#chatInput").evaluate((input) => {
			for (let press = 0; press < 2; press++) {
				input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			}
		});
		await expect(toast(page, `Could not load the messages of the session: ${WHY}`)).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("the MCP tools that cannot be switched say it", async ({ page }) => {
		const { errors } = await openChat(page, { refused: ["sessions.patch"] });
		await page.getByRole("button", { name: /^Session actions/ }).click();
		await page.getByRole("menuitem", { name: "Disable MCP tools", exact: true }).click();
		await expect(toast(page, `Could not disable the MCP tools: ${WHY}`)).toBeVisible();
		expect(errors).toEqual([]);
	});

	const ANSWERS = {
		"goal.get": { goal: GOAL },
		"loop.get": { loop: LOOP },
		"shell_tasks.list": { tasks: [COMMAND] },
		"delegation.list": { tasks: [TASK] },
	};

	test("the dialog that goes back to a message stays until the server is done", async ({ page }) => {
		const { errors } = await openChat(page, {
			history: HISTORY,
			answers: { "sessions.rewind_points": { points: POINTS.map((point) => ({ ...point, filesChanged: true })) } },
		});
		const held = await holdRpc(page, "sessions.truncate");
		await page
			.locator("#messages .msg-user-group")
			.filter({ hasText: "second question" })
			.getByRole("button", { name: "Edit the message", exact: true })
			.click();
		const dialog = page.getByRole("dialog", { name: "Edit the message", exact: true });
		const confirm = dialog.getByRole("button", { name: "Edit the message", exact: true });
		const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
		await confirm.click();
		await expect(confirm).toHaveAttribute("aria-busy", "true");
		await expect(confirm).toBeFocused();
		await expect(cancel).toHaveAttribute("aria-disabled", "true");
		await cancel.click({ force: true });
		await page.keyboard.press("Escape");
		await expect(dialog.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);
		await expect(dialog).toBeVisible();
		await held.answer(REFUSED);
		await expect(dialog.getByRole("alert")).toContainText(WHY);
		await cancel.click();
		await expect(dialog).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("a button whose action is refused says why and keeps the keyboard", async ({ page }) => {
		const refused = ["goal.stop", "goal.pause", "loop.stop", "shell_tasks.stop", "delegation.cancel"];
		const { errors } = await openChat(page, { refused, answers: ANSWERS });
		const goal = page.getByTestId("goal-banner");
		const loop = page.getByTestId("loop-banner");
		await page.getByRole("button", { name: "1 background command running", exact: true }).click();
		await page.getByRole("button", { name: "1 background task running", exact: true }).click();
		const buttons = [
			[goal.getByRole("button", { name: "Pause the goal", exact: true }), "Could not update the goal"],
			[goal.getByRole("button", { name: "Stop the goal", exact: true }), "Could not update the goal"],
			[loop.getByRole("button", { name: "Stop the loop", exact: true }), "Could not stop the loop"],
			[rowButton(page.locator('[data-task-id="sh-1"]'), "Stop"), "Could not stop the command"],
			[rowButton(page.locator('[data-task-id="task-1"]'), "Stop"), "Could not stop the task"],
		];
		for (const [button, failed] of buttons) {
			await pressByKeyboard(page, button);
			await expect(toast(page, `${failed}: ${WHY}`).first()).toBeVisible();
			await expect(button).toBeEnabled();
			await expect(button).toBeFocused();
		}
		expect(errors).toEqual([]);
	});

	test("a button pressed right after a refused one keeps the keyboard for itself", async ({ page }) => {
		const { errors } = await openChat(page, { refused: ["loop.stop"], answers: ANSWERS });
		const stop = await holdRpc(page, "shell_tasks.stop");
		await page.getByRole("button", { name: "1 background command running", exact: true }).click();
		// What each button does in the next frame waits until both were pressed.
		await page.evaluate(() => {
			const waiting = [];
			window.requestAnimationFrame = (run) => waiting.push(run);
			window.__runFrames = () => {
				for (const run of waiting.splice(0)) run(performance.now());
			};
		});
		const command = rowButton(page.locator('[data-task-id="sh-1"]'), "Stop");
		await pressByKeyboard(
			page,
			page.getByTestId("loop-banner").getByRole("button", { name: "Stop the loop", exact: true }),
		);
		await expect(toast(page, `Could not stop the loop: ${WHY}`)).toBeVisible();
		await pressByKeyboard(page, command);
		await expect(command).toBeDisabled();
		await page.evaluate(() => window.__runFrames());
		await stop.answer(REFUSED);
		await expect(command).toBeEnabled();
		await page.evaluate(() => window.__runFrames());
		await expect(command).toBeFocused();
		expect(errors).toEqual([]);
	});

	test("a goal or a loop that is stopped gives the keyboard to the message box", async ({ page }) => {
		const { errors, rpc } = await openChat(page, {
			answers: { ...ANSWERS, "goal.stop": () => stopped("goal"), "loop.stop": () => stopped("loop") },
		});
		const stopped = (what) => {
			rpc.emit(`${what}.updated`, { sessionKey: "main", [what]: null });
			return { [what]: null };
		};
		for (const what of ["goal", "loop"]) {
			const banner = page.getByTestId(`${what}-banner`);
			await pressByKeyboard(page, banner.getByRole("button", { name: `Stop the ${what}`, exact: true }));
			await expect(banner).toHaveCount(0);
			await expect(page.locator("#chatInput")).toBeFocused();
		}
		expect(errors).toEqual([]);
	});

	test("a message that cannot leave the queue, or enter the reply, says why", async ({ page }) => {
		const { errors } = await openChat(page, {
			refused: ["chat.cancel_queued", "chat.steer", "chat.inject_queued"],
			answers: { "chat.send": { queued: true } },
		});
		await send(page, "wait for me");
		const row = page.locator("#queuedMessages [data-queued-seq]");
		for (const [name, failed] of [
			["Send now", "Could not give this message to the running reply"],
			["Stop and send", "Could not stop the reply to send this message"],
			["Edit", "Could not edit the queued message"],
			["Remove from the queue", "Could not remove the queued message"],
		]) {
			const button = row.getByRole("button", { name, exact: true });
			await pressByKeyboard(page, button);
			await expect(toast(page, `${failed}: ${WHY}`)).toBeVisible();
			await expect(button).toBeFocused();
		}
		await expect(row).toContainText("wait for me");
		expect(errors).toEqual([]);
	});
});

test.describe("A message whose file goes up slowly", () => {
	/** A chat whose composer has a file and a text just sent; `finish` ends the upload. */
	async function sendWithFile(page, text) {
		const chat = await openChat(page, {
			answers: {
				"chat.send": { runId: "run-slow-file" },
				"sessions.switch": ({ key }) => ({
					entry: { key, label: key === "main" ? "main" : "Other", messageCount: 0 },
					history: [],
					historyOmitted: false,
					replying: false,
				}),
			},
		});
		const upload = lateAnswer();
		const uploads = [];
		await page.route("**/api/sessions/*/upload", async (route) => {
			uploads.push(new URL(route.request().url()).pathname);
			await route.fulfill(await upload.answer);
		});
		await page.getByLabel("Files to attach", { exact: true }).setInputFiles({
			name: "notes.txt",
			mimeType: "text/plain",
			buffer: Buffer.from("notes"),
		});
		await send(page, text);
		await expect.poll(() => uploads.length).toBe(1);
		return {
			...chat,
			uploads,
			sent: () =>
				chat.rpc.params("chat.send").map((params) => [params._session_key, params.text ?? params.content[0].text]),
			finish: () => upload.give({ json: { ok: true, filename: "notes.txt", contentType: "text/plain", size: 5 } }),
			fail: () => upload.give({ status: 500, json: { ok: false, error: WHY } }),
		};
	}

	const files = (page) => page.getByRole("list", { name: "Attached files", exact: true });
	const openSession = async (page, key) => {
		await page.evaluate((next) => window.__antre_modules.sessions.switchSession(next), key);
		await waitForChatSessionReady(page);
	};

	test("leaves what is typed meanwhile in the message box", async ({ page }) => {
		const { errors, sent, finish } = await sendWithFile(page, "first");
		const input = page.locator("#chatInput");
		await input.fill("a second thought");
		finish();
		await expect.poll(sent).toEqual([["main", "first"]]);
		await expect(files(page)).toHaveCount(0);
		await expect(input).toHaveValue("a second thought");
		await input.press("Enter");
		await expect.poll(sent).toEqual([
			["main", "first"],
			["main", "a second thought"],
		]);
		await expect(input).toHaveValue("");
		expect(errors).toEqual([]);
	});

	test("makes the next message wait behind it, then both leave in order", async ({ page }) => {
		const { errors, sent, finish } = await sendWithFile(page, "first");
		await send(page, "second");
		const waiting = page.getByRole("list", { name: "Messages waiting", exact: true });
		await expect(waiting).toContainText("second");
		await expect(waiting).toContainText("Waits for the files before it");
		await expect(page.locator("#chatInput")).toHaveValue("");
		expect(sent()).toEqual([]);

		finish();
		await expect.poll(sent).toEqual([
			["main", "first"],
			["main", "second"],
		]);
		await expect(waiting).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("gives back the next message too when the file cannot go up", async ({ page }) => {
		const { errors, sent, fail } = await sendWithFile(page, "first");
		await send(page, "second");
		fail();
		await expect(page.locator("#chatInput")).toHaveValue("first\n\nsecond");
		await expect(page.getByRole("list", { name: "Messages waiting", exact: true })).toHaveCount(0);
		await expect(files(page)).toContainText("notes.txt");
		expect(sent()).toEqual([]);
		expect(errors).toEqual([]);
	});

	test("holds neither the message box nor the files of another session", async ({ page }) => {
		const { errors, sent, finish, uploads } = await sendWithFile(page, "for main");
		const input = page.locator("#chatInput");
		await openSession(page, "session:other");
		await expect(files(page)).toHaveCount(0);
		await send(page, "for the other one");
		await expect.poll(sent).toEqual([["session:other", "for the other one"]]);
		await expect(input).toHaveValue("");
		expect(uploads).toHaveLength(1);
		finish();
		await expect.poll(sent).toEqual([
			["session:other", "for the other one"],
			["main", "for main"],
		]);
		await openSession(page, "main");
		await expect(input).toHaveValue("");
		await expect(files(page)).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("says which session it did not leave, and waits there", async ({ page }) => {
		const { errors, sent, fail } = await sendWithFile(page, "for main");
		await openSession(page, "session:other");
		fail();
		await expect(toast(page, `In “main”: Could not upload the file: ${WHY}`)).toBeVisible();
		await expect(files(page)).toHaveCount(0);
		await openSession(page, "main");
		await expect(page.locator("#chatInput")).toHaveValue("for main");
		await expect(files(page)).toContainText("notes.txt");
		expect(sent()).toEqual([]);
		expect(errors).toEqual([]);
	});
});
