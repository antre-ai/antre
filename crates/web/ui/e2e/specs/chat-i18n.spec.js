const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function setLocale(page, lng) {
	await page.evaluate(async (locale) => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		const appUrl = new URL(appScript.src, window.location.origin);
		const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
		const i18n = await import(`${prefix}js/i18n.js`);
		await i18n.setLocale(locale);
	}, lng);
	await expect(page.locator("html")).toHaveAttribute("lang", lng);
}

async function broadcast(page, event, payload) {
	await expectRpcOk(page, "system-event", { event, payload });
}

async function chatEvent(page, payload) {
	await broadcast(page, "chat", { sessionKey: "main", ...payload });
}

/** Answer the listed RPCs locally with the given payloads. */
async function mockRpcs(page, table) {
	await page.evaluate((responses) => {
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (!window.__rpcOriginalSend) window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const payload = responses[parsed?.method];
			if (payload === undefined) return window.__rpcOriginalSend(raw);
			const resolve = state.pending?.[parsed.id];
			if (typeof resolve === "function") {
				delete state.pending[parsed.id];
				resolve({ ok: true, payload });
			}
		};
	}, table);
}

test.describe("Chat strings follow the locale", () => {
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

	test("approvals, tool cards and accessibility labels in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setLocale(page, "fr");

		await broadcast(page, "exec.approval.requested", {
			requestId: "req-fr",
			command: "ls",
			sessionKey: "main",
			expiresAtMs: Date.now() + 30_000,
			alwaysOptions: ["ls"],
		});
		const card = page.locator('.approval-dock [data-request-id="req-fr"]');
		await expect(card.getByRole("button", { name: "Autoriser une fois", exact: true })).toBeVisible();
		await expect(card.getByRole("button", { name: "Toujours autoriser", exact: true })).toBeVisible();
		await expect(card.locator(".approval-countdown")).toHaveText(/^encore \d+\s?s$/);
		await broadcast(page, "exec.approval.resolved", { requestId: "req-fr" });
		await expect(card).toHaveCount(0);

		for (const id of ["fr1", "fr2"]) {
			await chatEvent(page, {
				state: "tool_call_start",
				runId: "run-fr",
				toolCallId: id,
				toolName: "exec",
				arguments: { command: `echo ${id}` },
			});
			await chatEvent(page, {
				state: "tool_call_end",
				runId: "run-fr",
				toolCallId: id,
				toolName: "exec",
				success: true,
				result: { stdout: id, stderr: "", exit_code: 0 },
			});
		}
		await expect(page.getByTestId("tool-group-toggle")).toHaveText("2 commandes exécutées");
		await page.getByTestId("tool-group-toggle").click();
		const frenchCall = page.locator("#tool-run-fr-fr1").getByTestId("tool-toggle");
		await expect(frenchCall).toHaveText(/^Exécuter/);
		await frenchCall.click();
		await expect(
			page.locator("#tool-run-fr-fr1").getByRole("button", { name: "Copier la commande", exact: true }),
		).toBeVisible();

		await chatEvent(page, {
			state: "tool_call_start",
			runId: "run-fr-send",
			toolCallId: "s1",
			toolName: "sessions_send",
			arguments: { key: "agent:helper", message: "bonjour" },
		});
		await expect(page.locator("#tool-run-fr-send-s1").getByTestId("tool-toggle")).toContainText("Écrire à un agent");

		await expect(page.getByRole("button", { name: /^Actions de la session/ })).toBeVisible();
		await expect(
			page
				.locator('#sessionList .session-item[data-session-key="main"]')
				.getByRole("button", { name: /^Actions pour / }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a tool of the app says what it does, not only what it works with", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = { name: "github" };
		const unlock = { operation: "call_service", service_domain: "lock", service: "unlock", entity_id: "lock.door" };
		const add = { action: "add", job: { name: "backup" } };
		const calls = [
			["en", "mcp_remove", server, "Delete an MCP server", "github"],
			["en", "home_assistant", unlock, "Call a Home Assistant service", "lock.unlock lock.door"],
			["en", "session_state", { operation: "delete", key: "draft" }, "Delete a note of the session", "draft"],
			["en", "cron", add, "Create a cron job", "backup"],
			// An action without words shows the name of the tool, and the action.
			["en", "cron", { action: "pause", id: "j1" }, "cron", "pause"],
			["fr", "mcp_remove", server, "Supprimer un serveur MCP", "github"],
			["fr", "home_assistant", unlock, "Appeler un service Home Assistant", "lock.unlock lock.door"],
			["fr", "cron", add, "Créer une tâche planifiée", "backup"],
			["fr", "voice_call", { action: "end_call" }, "Raccrocher"],
			["en", "browser", { action: "back" }, "Go back one page"],
			[
				"fr",
				"browser",
				{ action: "navigate", url: "https://example.com" },
				"Ouvrir une page web",
				"https://example.com",
			],
			["fr", "web_search", { query: "météo" }, "Rechercher sur le web", "météo"],
		];
		for (const [index, [locale, toolName, args, verb, target]] of calls.entries()) {
			await setLocale(page, locale);
			// A message before each: calls that follow each other become one group.
			await chatEvent(page, { state: "user_message", text: `call ${index}` });
			const runId = `run-words-${index}`;
			await chatEvent(page, { state: "tool_call_start", runId, toolCallId: "w", toolName, arguments: args });
			const row = page.locator(`#tool-${runId}-w`).getByTestId("tool-toggle");
			await expect(row.getByText(verb, { exact: true })).toBeVisible();
			if (target) await expect(row.getByText(target, { exact: true })).toBeVisible();
			await chatEvent(page, { state: "aborted", runId });
		}
		expect(pageErrors).toEqual([]);
	});

	test("the state of a sub-agent and the wait before a new try in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setLocale(page, "fr");
		const origin = {
			kind: "sub_agent",
			taskId: "t-fr",
			task: "relire le module",
			outcome: "completed",
			model: "m",
			durationMs: 3000,
			toolCallsMade: 1,
			result: "Rien à dire.",
		};
		await chatEvent(page, { state: "user_message", text: "fini", origin });
		await expect(page.getByTestId("sub-agent-card").getByText("Terminé", { exact: true })).toBeVisible();

		await chatEvent(page, {
			state: "retrying",
			runId: "run-fr-retry",
			error: { type: "rate_limit_exceeded" },
			retryAfterMs: 30_000,
		});
		await expect(page.getByTestId("working-status")).toHaveText(
			/^Trop de requêtes pour le fournisseur · nouvel essai dans \d+\s?s$/,
		);
		await chatEvent(page, { state: "aborted", runId: "run-fr-retry" });
		expect(pageErrors).toEqual([]);
	});

	test("what Antre says of the work of the agent is in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setLocale(page, "fr");
		const notices = [
			[
				{ title: "Loop detected", message: "Tool `exec` failed.", stuckTool: "exec", loopInterventionStage: 1 },
				"Boucle détectée\u00a0: «\u00a0Exécuter\u00a0» échoue à chaque fois. Antre dit à l’agent d’essayer autre chose.",
			],
			[
				{ title: "Loop detected", message: "Tool `exec` failed.", stuckTool: "exec", loopInterventionStage: 2 },
				"Boucle détectée\u00a0: «\u00a0Exécuter\u00a0» échoue toujours. Antre fait répondre l’agent sans ses outils.",
			],
			[
				{
					title: "Auto-continue",
					message: "Model paused at iteration 3/25.",
					autoContinue: { iteration: 3, maxIterations: 25 },
				},
				"Reprise automatique\u00a0: le modèle s’est arrêté à l’étape 3 sur 25. Antre lui demande de continuer.",
			],
			[
				{
					title: "Auto-continue",
					message: "Model paused at iteration 4.",
					autoContinue: { iteration: 4, maxIterations: null },
				},
				"Reprise automatique\u00a0: le modèle s’est arrêté à l’étape 4. Antre lui demande de continuer.",
			],
			[
				{
					title: "Goal check unavailable",
					message: "The goal check failed: no model.",
					goalCheckFailed: true,
					reason: "no model",
				},
				"Objectif non vérifié\u00a0: Antre n’a pas pu vérifier où il en est (no model). L’agent continue, dans la limite de ses tours.",
			],
		];
		for (const [payload, said] of notices) {
			await chatEvent(page, { state: "notice", ...payload });
			await expect(page.locator("#messages .msg.system").last()).toHaveText(said);
		}

		const crash = { type: "run_crashed", title: "Reply failed", detail: "The reply stopped on an internal error." };
		const keys = { title_key: "errors:chat.runCrashed.title", detail_key: "errors:chat.runCrashed.detail" };
		await chatEvent(page, { state: "error", runId: "run-crash", error: { ...crash, ...keys } });
		await expect(page.getByTestId("thread-error").last()).toContainText("La réponse s’est arrêtée");
		await expect(page.getByTestId("thread-error").last()).toContainText("Renvoyez le message.");
		const late = { type: "timeout", title: "Timed out", detail: "agent run timed out after 600s" };
		const lateKeys = { title_key: "errors:chat.timeout.title", detail_key: "errors:chat.timeout.detail" };
		await chatEvent(page, {
			state: "error",
			runId: "run-late",
			error: { ...late, ...lateKeys, detail_params: { count: 600 } },
		});
		await expect(page.getByTestId("thread-error").last()).toContainText("La réponse a pris trop de temps");
		await expect(page.getByTestId("thread-error").last()).toContainText("au bout de 600 secondes.");
		expect(pageErrors).toEqual([]);
	});

	test("why a goal stopped is said in the language of the page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const goal = {
			sessionKey: "main",
			objective: "ship the release",
			criteria: null,
			checkCommand: null,
			status: "blocked",
			maxTurns: 10,
			turnsUsed: 5,
			createdAtMs: 1_780_000_000_000,
			updatedAtMs: 1_780_000_000_000,
			lastReason: "Stopped making progress: the last 5 turns ended with no action and nearly the same message.",
			lastReasonCode: { code: "no_progress", turns: 5 },
		};
		const paused = {
			...goal,
			status: "paused",
			updatedAtMs: 1_780_000_001_000,
			lastReason: "Paused after 11 failed turns in a row: HTTP 429. Send `/goal resume` to try again.",
			lastReasonCode: { code: "turns_failed", failures: 11, error: "HTTP 429" },
		};
		const texts = {
			en: [
				"Goal blocked: ship the release",
				"The agent is not making progress. Its last 5 turns ended with no action and nearly the same message.",
				"Paused after 11 failed turns in a row: HTTP 429",
			],
			fr: [
				"Objectif bloqué\u00a0: ship the release",
				"L’agent n’avance plus. Ses 5 derniers tours se sont terminés sans aucune action et avec presque le même message.",
				"En pause après 11 tours en échec d’affilée\u00a0: HTTP 429",
			],
			zh: [
				"目标受阻：ship the release",
				"智能体没有进展。最近 5 轮都没有任何操作，消息也几乎相同。",
				"连续 11 轮失败后已暂停：HTTP 429",
			],
			"zh-TW": [
				"目標受阻：ship the release",
				"代理沒有進展。最近 5 輪都沒有任何動作，訊息也幾乎相同。",
				"連續 11 輪失敗後已暫停：HTTP 429",
			],
		};
		const banner = page.getByTestId("goal-banner");
		const notice = page.locator("#messages .msg.system").last();
		for (const [locale, [title, noProgress, failedTurns]] of Object.entries(texts)) {
			await setLocale(page, locale);
			await broadcast(page, "goal.updated", { sessionKey: "main", goal });
			await chatEvent(page, {
				state: "notice",
				title: "Goal blocked",
				message: `**Goal blocked:** ship the release\n\n${goal.lastReason}`,
				goalEnded: goal,
			});
			await expect(banner).toContainText(noProgress);
			await expect(notice).toContainText(title);
			await expect(notice).toContainText(noProgress);
			await expect(notice).toContainText("/goal resume");
			await broadcast(page, "goal.updated", { sessionKey: "main", goal: paused });
			await expect(banner).toContainText(failedTurns);
		}

		// What the progress check wrote, and a code of a newer server, keep the sentence of the server.
		for (const lastReasonCode of [null, { code: "later" }]) {
			const written = { ...goal, lastReason: `two tests left ${lastReasonCode?.code}`, lastReasonCode };
			await broadcast(page, "goal.updated", { sessionKey: "main", goal: written });
			await expect(banner).toContainText(written.lastReason);
		}

		const origin = {
			kind: "goal",
			phase: "continue",
			objective: "ship the release",
			turn: 6,
			reason: "check failed: no model",
			reasonCode: { code: "check_failed", error: "no model" },
		};
		await setLocale(page, "fr");
		await chatEvent(page, { state: "user_message", text: "[Goal, turn 6] Keep working", origin });
		const marker = page.getByTestId("goal-turn").last();
		await marker.getByRole("button").first().click();
		await expect(marker).toContainText("Antre n’a pas pu vérifier où en est l’objectif\u00a0: no model");
		expect(pageErrors).toEqual([]);
	});

	test("a notice with its title in its text says it once", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await chatEvent(page, {
			state: "notice",
			title: "Goal reached",
			message: "**Goal reached:** the suite is green.",
		});
		await expect(page.locator("#messages .msg.system").last()).toHaveText("Goal reached: the suite is green.");
		expect(pageErrors).toEqual([]);
	});

	test("queue tray and edit dialog in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setLocale(page, "fr");
		const points = [
			{ index: 0, text: "première question", hasAttachments: false, runIds: ["r1"], filesChanged: false },
		];
		await mockRpcs(page, { "sessions.rewind_points": { points }, "chat.send": { queued: true } });
		// Both presses in one task so they stay inside the double-press window.
		await page.locator("#chatInput").evaluate((input) => {
			for (let i = 0; i < 2; i++) {
				input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			}
		});
		const dialog = page.getByRole("dialog", { name: "Modifier un message précédent", exact: true });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("button", { name: "«\u00a0première question\u00a0»", exact: true })).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Annuler", exact: true })).toBeVisible();
		await dialog.getByRole("button", { name: "Annuler", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await page.locator("#chatInput").fill("en attente");
		await page.locator("#chatInput").press("Enter");
		const queued = page.locator("#queuedMessages [data-queued-seq]");
		await expect(queued.locator(".queued-label")).toHaveText("Suivant");
		await expect(queued.getByRole("button", { name: "Envoyer maintenant", exact: true })).toBeVisible();
		await expect(queued.getByRole("button", { name: "Arrêter et envoyer", exact: true })).toBeVisible();
		await expect(queued.getByRole("button", { name: "Retirer de la file d’attente", exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("the full context names who speaks in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setLocale(page, "fr");
		await mockRpcs(page, {
			"chat.full_context": {
				messages: [
					{ role: "system", content: "Réponds en une phrase." },
					{ role: "user", content: "Bonjour" },
					{ role: "assistant", content: "Bonjour !" },
				],
				messageCount: 3,
				totalChars: 38,
			},
		});
		await page.getByRole("button", { name: /^Actions de la session\s: / }).click();
		await page.getByRole("menuitem", { name: "Contexte complet", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Contexte complet", exact: true });
		for (const role of ["Système", "Utilisateur", "Assistant"]) {
			await expect(dialog.getByText(role, { exact: true }).first()).toBeVisible();
		}
		await expect(dialog.getByText("System", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("plural tool counts in Traditional Chinese", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setLocale(page, "zh-TW");
		await chatEvent(page, {
			state: "tool_call_start",
			runId: "run-tw",
			toolCallId: "tw1",
			toolName: "Read",
			arguments: { file_path: "/tmp/a.txt" },
		});
		await chatEvent(page, {
			state: "tool_call_end",
			runId: "run-tw",
			toolCallId: "tw1",
			toolName: "Read",
			success: true,
			result: { content: "a\nb", total_lines: 2 },
		});
		const card = page.locator("#tool-run-tw-tw1");
		await expect(card.getByTestId("tool-toggle")).toContainText("讀取");
		await expect(card.getByTestId("tool-badge")).toHaveText("2 行");
		expect(pageErrors).toEqual([]);
	});
});
