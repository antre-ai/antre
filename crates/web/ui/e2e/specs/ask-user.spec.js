const http = require("node:http");

const { expect, test } = require("../base-test");
const {
	createSession,
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const MODEL_ID = "e2e-ask-user";

function readRequestJson(req) {
	return new Promise((resolve, reject) => {
		let raw = "";
		req.setEncoding("utf8");
		req.on("data", (chunk) => {
			raw += chunk;
		});
		req.on("end", () => {
			try {
				resolve(raw ? JSON.parse(raw) : {});
			} catch (_error) {
				reject(new Error("invalid request json"));
			}
		});
		req.on("error", reject);
	});
}

function writeSse(res, events) {
	res.writeHead(200, { "cache-control": "no-cache", connection: "keep-alive", "content-type": "text/event-stream" });
	for (const event of events) res.write(`data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`);
	res.end();
}

function textOf(message) {
	if (typeof message?.content === "string") return message.content;
	if (Array.isArray(message?.content)) return message.content.map((part) => part?.text || "").join("");
	return "";
}

/** The question the agent asks, picked from the user's message. */
function questionFor(userText) {
	if (userText.includes("free")) return { question: "What is your name?" };
	return { question: "Which branch?", options: ["main", "dev"] };
}

/**
 * An OpenAI-compatible provider whose model calls `ask_user` on a user
 * message and, once the tool result comes back, replies with it.
 */
async function startAskingProvider() {
	const toolResults = [];
	let calls = 0;
	const server = http.createServer(async (req, res) => {
		if (req.method === "GET" && req.url === "/v1/models") {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(
				JSON.stringify({ object: "list", data: [{ id: MODEL_ID, object: "model", created: 1, owned_by: "e2e" }] }),
			);
			return;
		}
		if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
			res.writeHead(404);
			res.end();
			return;
		}
		const body = await readRequestJson(req).catch(() => ({}));
		const messages = Array.isArray(body.messages) ? body.messages : [];
		const last = messages.at(-1);
		if (last?.role === "tool") {
			const result = textOf(last);
			toolResults.push(result);
			writeSse(res, [
				{ choices: [{ delta: { content: `AGENT_GOT ${result}` }, finish_reason: null }] },
				{ choices: [{ delta: {}, finish_reason: "stop" }] },
				"[DONE]",
			]);
			return;
		}
		calls += 1;
		const userText = textOf(messages.filter((m) => m.role === "user").at(-1));
		writeSse(res, [
			{
				choices: [
					{
						delta: {
							tool_calls: [
								{
									index: 0,
									id: `ask_call_${calls}`,
									function: { name: "ask_user", arguments: JSON.stringify(questionFor(userText)) },
								},
							],
						},
						finish_reason: "tool_calls",
					},
				],
			},
			"[DONE]",
		]);
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	return {
		baseUrl: `http://127.0.0.1:${port}/v1`,
		toolResults,
		close: () => new Promise((resolve) => server.close(() => resolve())),
	};
}

async function registerProvider(page, baseUrl) {
	const added = await expectRpcOk(page, "providers.add_custom", { baseUrl, apiKey: "e2e-key", model: MODEL_ID });
	const providerName = String(added.payload?.providerName || "");
	expect(providerName).toMatch(/^custom-/);
	return { providerName, modelId: `${providerName}::${MODEL_ID}` };
}

async function activeSessionKey(page) {
	return page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
}

async function ask(page, modelId, text) {
	const sessionKey = await activeSessionKey(page);
	const sent = await expectRpcOk(page, "chat.send", { sessionKey, model: modelId, text });
	expect(String(sent.payload?.runId || "")).not.toBe("");
	return sessionKey;
}

async function waitForRunEnd(page, sessionKey) {
	await expect
		.poll(() =>
			page.evaluate(
				(key) => window.__antre_stores?.sessionStore?.getByKey?.(key)?.replying?.value === true,
				sessionKey,
			),
		)
		.toBe(false);
}

function questionCard(page) {
	return page.getByRole("region", { name: "Question waiting for your answer" });
}

let provider;
let registered;

test.describe("Agent questions in the web chat", () => {
	test.beforeAll(async () => {
		provider = await startAskingProvider();
	});

	test.afterAll(async () => {
		await provider?.close();
	});

	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		registered ??= await registerProvider(page, provider.baseUrl);
		await createSession(page);
	});

	test.afterAll(async ({ browser }) => {
		if (!registered) return;
		const page = await browser.newPage();
		await navigateAndWait(page, "/chats/main");
		await sendRpcFromPage(page, "providers.remove_key", { provider: registered.providerName }).catch(() => null);
		await page.close();
	});

	test("the agent asks, the card answers, the agent receives the choice", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await ask(page, registered.modelId, "pick a branch");
		const card = questionCard(page);
		await expect(card.getByText("Which branch?", { exact: true })).toBeVisible();
		await expect(card.getByRole("textbox")).toHaveCount(0);
		await card.getByRole("button", { name: "dev", exact: true }).click();
		await expect(card).toHaveCount(0);

		await expect.poll(() => provider.toolResults.at(-1) || "").toContain('"answer":"dev"');
		const entry = page.getByTestId("question-entry").last();
		await expect(entry.getByText("Which branch?", { exact: true })).toBeVisible();
		await expect(entry.getByText("dev", { exact: true })).toBeVisible();
		await expect(page.locator(".msg.user").filter({ hasText: "dev" })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a number key picks an option and Esc cancels", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const sessionKey = await ask(page, registered.modelId, "pick a branch");
		await expect(questionCard(page)).toBeVisible();
		await page.locator("body").click({ position: { x: 1, y: 1 } });
		await page.keyboard.press("1");
		await expect(questionCard(page)).toHaveCount(0);
		await expect.poll(() => provider.toolResults.at(-1) || "").toContain('"answer":"main"');
		await waitForRunEnd(page, sessionKey);

		await ask(page, registered.modelId, "pick again");
		await expect(questionCard(page)).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(questionCard(page)).toHaveCount(0);
		await expect.poll(() => provider.toolResults.at(-1) || "").toContain('"status":"cancelled"');
		await expect(page.getByTestId("question-entry").last().getByText("Canceled", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a reload while the agent waits shows the question again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await ask(page, registered.modelId, "free answer please");
		await expect(questionCard(page).getByText("What is your name?", { exact: true })).toBeVisible();

		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		const card = questionCard(page);
		await expect(card.getByText("What is your name?", { exact: true })).toBeVisible();
		const answer = card.getByRole("textbox", { name: "Your answer" });
		await answer.fill("Ada Lovelace");
		await answer.press("Enter");
		await expect(card).toHaveCount(0);
		await expect.poll(() => provider.toolResults.at(-1) || "").toContain('"answer":"Ada Lovelace"');
		await expect(page.getByTestId("question-entry").last().getByText("Ada Lovelace", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("stopping the run closes the question", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const sessionKey = await ask(page, registered.modelId, "pick a branch");
		await expect(questionCard(page)).toBeVisible();
		await expectRpcOk(page, "chat.abort", { sessionKey });
		await expect(questionCard(page)).toHaveCount(0);
		const pending = await expectRpcOk(page, "questions.list", { sessionKey });
		expect(pending.payload.questions).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("the server refuses answers that were not offered", async ({ page }) => {
		const sessionKey = await ask(page, registered.modelId, "pick a branch");
		await expect(questionCard(page)).toBeVisible();
		const [question] = (await expectRpcOk(page, "questions.list", { sessionKey })).payload.questions;
		const refused = await sendRpcFromPage(page, "questions.answer", {
			id: question.id,
			sessionKey,
			reply: { type: "text", text: "staging" },
		});
		expect(refused.ok).toBe(false);
		await expect(questionCard(page)).toBeVisible();
		await questionCard(page).getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(questionCard(page)).toHaveCount(0);
	});
});

/** Answer `questions.answer` in the page, recording its params. */
async function recordAnswers(page) {
	await page.evaluate(() => {
		const state = window.__antre_modules.state;
		const originalSend = state.ws.send.bind(state.ws);
		window.__answers = [];
		state.ws.send = (raw) => {
			const frame = JSON.parse(raw);
			if (frame?.method !== "questions.answer") {
				originalSend(raw);
				return;
			}
			window.__answers.push(frame.params);
			const resolve = state.pending?.[frame.id];
			if (typeof resolve === "function") {
				delete state.pending[frame.id];
				resolve({ ok: true, payload: { ok: true, outcome: "answered" } });
			}
		};
	});
}

async function broadcastQuestion(page, question) {
	await expectRpcOk(page, "system-event", { event: "questions.requested", payload: question });
}

/** Presses a button as the keyboard does: the focus is on it, and shows. */
async function pressByKeyboard(page, button) {
	await button.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await expect(button).toBeFocused();
	await page.keyboard.press("Enter");
}

test.describe("A question answered by the keyboard", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await recordAnswers(page);
	});

	const askFreely = async (page, id) => {
		await broadcastQuestion(page, {
			id,
			sessionKey: "main",
			expiresAtMs: Date.now() + 60_000,
			kind: "ask",
			question: "Which branch?",
			options: ["main", "dev"],
			allowFreeText: true,
		});
		return page.locator(`[data-question-id="${id}"]`);
	};
	const answers = (page) => page.evaluate(() => window.__answers.map(({ id, reply }) => ({ id, reply })));

	test("the keyboard goes on from the message box, after a question and after a form", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const box = page.locator("#chatInput");
		const choice = await askFreely(page, "ask-choice");
		await pressByKeyboard(page, choice.getByRole("button", { name: "dev", exact: true }));
		await expect(choice).toHaveCount(0);
		await expect(box).toBeFocused();

		const free = await askFreely(page, "ask-free");
		await free.getByRole("textbox", { name: "Your answer", exact: true }).fill("a new one");
		await page.keyboard.press("Enter");
		await expect(free).toHaveCount(0);
		await expect(box).toBeFocused();

		await broadcastQuestion(page, {
			id: "form",
			sessionKey: "main",
			expiresAtMs: Date.now() + 60_000,
			kind: "elicitation",
			server: "tickets",
			message: "Details for the new ticket",
			schema: { type: "object", properties: { title: { type: "string", title: "Title" } } },
		});
		const form = page.locator('[data-question-id="form"]');
		await form.getByRole("textbox", { name: "Title" }).fill("Broken login");
		await pressByKeyboard(page, form.getByRole("button", { name: "Send", exact: true }));
		await expect(form).toHaveCount(0);
		await expect(box).toBeFocused();
		expect(await answers(page)).toEqual([
			{ id: "ask-choice", reply: { type: "choice", index: 1 } },
			{ id: "ask-free", reply: { type: "text", text: "a new one" } },
			{ id: "form", reply: { type: "form", content: { title: "Broken login" } } },
		]);
		expect(pageErrors).toEqual([]);
	});

	test("Escape keeps a free answer that has been started", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const card = await askFreely(page, "ask-started");
		const text = card.getByRole("textbox", { name: "Your answer", exact: true });
		await text.fill("a new one");
		await page.keyboard.press("Escape");
		await card.getByRole("button", { name: "dev", exact: true }).focus();
		await page.keyboard.press("Escape");
		await card.getByRole("button", { name: "dev", exact: true }).blur();
		await page.keyboard.press("Escape");
		await expect(text).toHaveValue("a new one");
		expect(await answers(page)).toEqual([]);

		await text.fill("");
		await page.keyboard.press("Escape");
		await expect(card).toHaveCount(0);
		expect(await answers(page)).toEqual([{ id: "ask-started", reply: { type: "cancel" } }]);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("MCP elicitation forms in the web chat", () => {
	test("simple fields render as a form and send typed content", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await recordAnswers(page);
		await broadcastQuestion(page, {
			id: "elicit-form",
			sessionKey: "main",
			expiresAtMs: Date.now() + 60_000,
			kind: "elicitation",
			server: "tickets",
			message: "Details for the new ticket",
			schema: {
				type: "object",
				properties: {
					title: { type: "string", title: "Title" },
					points: { type: "integer", title: "Points" },
					priority: { type: "string", title: "Priority", enum: ["low", "high"], enumNames: ["Low", "High"] },
					urgent: { type: "boolean", title: "Urgent" },
				},
				required: ["title"],
			},
		});
		const card = page.locator('[data-question-id="elicit-form"]');
		await expect(card.getByText("The MCP server tickets asks", { exact: true })).toBeVisible();
		await card.getByRole("button", { name: "Send", exact: true }).click();
		const title = card.getByRole("textbox", { name: "Title" });
		await expect(title).toHaveAccessibleDescription("Complete “Title”");
		await expect(title).toHaveAttribute("aria-invalid", "true");
		await expect(title).toBeFocused();

		await title.fill("Broken login");
		await expect(card.getByText("Complete “Title”", { exact: true })).toHaveCount(0);
		await card.getByRole("spinbutton", { name: "Points" }).fill("3");
		await card.getByRole("radio", { name: "High" }).check();
		await card.getByRole("checkbox", { name: "Urgent" }).check();
		await card.getByRole("button", { name: "Send", exact: true }).click();
		await expect(card).toHaveCount(0);
		const answers = await page.evaluate(() => window.__answers);
		expect(answers).toEqual([
			{
				id: "elicit-form",
				sessionKey: "main",
				reply: { type: "form", content: { title: "Broken login", points: 3, priority: "high", urgent: true } },
			},
		]);
		expect(pageErrors).toEqual([]);
	});

	test("Escape cancels an untouched form, and never one that has been started", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await recordAnswers(page);
		const askForm = async (id) => {
			await broadcastQuestion(page, {
				id,
				sessionKey: "main",
				expiresAtMs: Date.now() + 60_000,
				kind: "elicitation",
				server: "tickets",
				message: "Details for the new ticket",
				schema: {
					type: "object",
					properties: { title: { type: "string", title: "Title" }, urgent: { type: "boolean", title: "Urgent" } },
				},
			});
			return page.locator(`[data-question-id="${id}"]`);
		};
		const answers = () => page.evaluate(() => window.__answers.map(({ id, reply }) => ({ id, reply })));

		const started = await askForm("elicit-started");
		const title = started.getByRole("textbox", { name: "Title" });
		const urgent = started.getByRole("checkbox", { name: "Urgent" });
		await title.fill("Broken login");
		await page.keyboard.press("Escape");
		await urgent.focus();
		await page.keyboard.press("Escape");
		await urgent.blur();
		await page.keyboard.press("Escape");
		await expect(title).toHaveValue("Broken login");
		expect(await answers()).toEqual([]);
		await started.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(started).toHaveCount(0);

		const untouched = await askForm("elicit-untouched");
		await untouched.getByRole("checkbox", { name: "Urgent" }).focus();
		await page.keyboard.press("Escape");
		await expect(untouched).toHaveCount(0);
		expect(await answers()).toEqual([
			{ id: "elicit-started", reply: { type: "cancel" } },
			{ id: "elicit-untouched", reply: { type: "cancel" } },
		]);
		expect(pageErrors).toEqual([]);
	});

	test("a form taller than a phone scrolls, and the composer stays on the screen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 700 });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await recordAnswers(page);
		const names = Array.from({ length: 12 }, (_, index) => `Field ${index + 1}`);
		await broadcastQuestion(page, {
			id: "elicit-tall",
			sessionKey: "main",
			expiresAtMs: Date.now() + 90_000,
			kind: "elicitation",
			server: "tickets",
			message: "Details for the new ticket",
			schema: {
				type: "object",
				properties: Object.fromEntries(names.map((title) => [title, { type: "string", title }])),
			},
		});
		const card = page.locator('[data-question-id="elicit-tall"]');
		await expect(card.getByRole("timer")).toHaveText(/^1m \d+s left$/);
		await expect(page.locator("#sendBtn")).toBeInViewport({ ratio: 1 });
		await card.getByRole("textbox", { name: "Field 12" }).fill("last");
		await card.getByRole("button", { name: "Send", exact: true }).click();
		await expect(card).toHaveCount(0);
		expect(await page.evaluate(() => window.__answers[0].reply.content)).toEqual({ "Field 12": "last" });
		expect(pageErrors).toEqual([]);
	});

	for (const viewport of [
		{ width: 1280, height: 640 },
		{ width: 390, height: 844 },
	]) {
		test(`an approval and a question that wait together keep their buttons at ${viewport.width}px`, async ({
			page,
		}) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize(viewport);
			await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			await waitForChatSessionReady(page);
			await expectRpcOk(page, "system-event", {
				event: "exec.approval.requested",
				payload: {
					requestId: "req-together",
					command: "npm run build -- --mode production && npm run deploy --workspace apps/site",
					sessionKey: "main",
					expiresAtMs: Date.now() + 90_000,
					alwaysOptions: ["npm run build", "npm run *", "npm *"],
					reason: "the command changes files outside the project",
				},
			});
			const names = Array.from({ length: 12 }, (_, index) => `Field ${index + 1}`);
			await broadcastQuestion(page, {
				id: "elicit-together",
				sessionKey: "main",
				expiresAtMs: Date.now() + 90_000,
				kind: "elicitation",
				server: "tickets",
				message: "Details for the new ticket",
				schema: {
					type: "object",
					properties: Object.fromEntries(names.map((title) => [title, { type: "string", title }])),
				},
			});
			const approval = page.locator('[data-request-id="req-together"]');
			const question = page.locator('[data-question-id="elicit-together"]');
			const inView = (locator) => expect(locator).toBeInViewport({ ratio: 1 });
			await inView(approval.getByRole("button", { name: "Refuser", exact: true }));
			await inView(approval.getByRole("button", { name: "Autoriser une fois", exact: true }));
			await inView(approval.locator(".approval-countdown"));
			// The start of the other one says that there is more below.
			await inView(question.getByRole("heading"));

			await question.getByRole("textbox", { name: "Field 2", exact: true }).scrollIntoViewIfNeeded();
			const send = question.getByRole("button", { name: "Envoyer", exact: true });
			await inView(send);
			await inView(question.getByRole("timer"));
			for (const name of ["Field 2", "Field 6", "Field 12"]) {
				const field = question.getByRole("textbox", { name, exact: true });
				await field.focus();
				await field.press("x");
				const [fieldBox, sendBox] = await Promise.all([field.boundingBox(), send.boundingBox()]);
				expect(fieldBox.y + fieldBox.height, name).toBeLessThanOrEqual(sendBox.y);
			}
			await inView(page.locator("#sendBtn"));
			expect(pageErrors).toEqual([]);
		});
	}

	test("other schemas fall back to a JSON field, and decline is offered", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await recordAnswers(page);
		await broadcastQuestion(page, {
			id: "elicit-json",
			expiresAtMs: Date.now() + 60_000,
			kind: "elicitation",
			server: "deploy",
			message: "Which hosts?",
			schema: { type: "object", properties: { hosts: { type: "array" } } },
		});
		const card = page.locator('[data-question-id="elicit-json"]');
		const json = card.getByRole("textbox", { name: "Answer (JSON object)" });
		await json.fill("[1, 2]");
		await card.getByRole("button", { name: "Send", exact: true }).click();
		await expect(json).toHaveAccessibleDescription(/Enter a JSON object/);
		await expect(json).toBeFocused();
		await json.fill('{"hosts": ["a", "b"]}');
		await card.getByRole("button", { name: "Send", exact: true }).click();
		await expect(card).toHaveCount(0);

		await broadcastQuestion(page, {
			id: "elicit-decline",
			expiresAtMs: Date.now() + 60_000,
			kind: "elicitation",
			server: "deploy",
			message: "Proceed?",
			schema: { type: "object", properties: {} },
		});
		await page.locator('[data-question-id="elicit-decline"]').getByRole("button", { name: "Decline" }).click();
		const answers = await page.evaluate(() => window.__answers.map((answer) => answer.reply));
		expect(answers).toEqual([{ type: "form", content: { hosts: ["a", "b"] } }, { type: "decline" }]);
		expect(pageErrors).toEqual([]);
	});
});
