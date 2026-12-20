const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected } = require("../helpers");

function task(overrides) {
	return {
		task_id: "e2e-task-1",
		session_key: "main",
		status: "running",
		task: "Summarize the build logs",
		model: "mock::model",
		preset: null,
		started_at: "2026-11-29T10:00:00Z",
		finished_at: null,
		elapsed_secs: 3,
		iterations: 1,
		tool_calls_made: 0,
		error: null,
		attempts: 2,
		resumable: true,
		delivered: false,
		...overrides,
	};
}

async function emitTaskUpdate(page, payload) {
	await page.evaluate(async (taskPayload) => {
		const events = await import("/assets/js/events.js");
		for (const handler of events.eventListeners["delegation.updated"] || []) handler({ task: taskPayload });
	}, payload);
}

test.describe("Background tasks", () => {
	test("delegation RPCs list persisted tasks and reject unknown ids", async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const listed = await expectRpcOk(page, "delegation.list", { sessionKey: "main" });
		expect(listed.payload.persistent).toBe(true);
		expect(Array.isArray(listed.payload.tasks)).toBe(true);
		const missing = await sendRpcFromPage(page, "delegation.get", { id: "no-such-task" });
		expect(missing.ok).toBe(false);
		expect(missing.error.serverMessage).toContain("task not found");
		await expect(page.getByTestId("delegation-tray")).toHaveCount(0);
	});

	test("the tray follows task updates for the open session", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitTaskUpdate(page, task({ session_key: "another-session" }));
		await expect(page.getByTestId("delegation-tray")).toHaveCount(0);

		await emitTaskUpdate(page, task({}));
		const summary = page.getByRole("button", { name: "1 background task running", exact: true });
		await expect(summary).toBeVisible();
		await summary.click();
		const row = page.locator('[data-task-id="e2e-task-1"]');
		await expect(row.getByText("Summarize the build logs", { exact: true })).toBeVisible();
		await expect(row.getByText("attempt 2", { exact: true })).toBeVisible();
		await expect(row.getByRole("button", { name: "Stop", exact: true })).toBeVisible();

		await emitTaskUpdate(page, task({ status: "failed", error: "interrupted by a restart" }));
		await expect(page.getByRole("button", { name: "1 background task failed", exact: true })).toBeVisible();
		await expect(row.getByText("Failed", { exact: true })).toBeVisible();
		await expect(row.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
		await expect(row.getByRole("button", { name: "Run again", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the tray sits beside the run status, not above the composer", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitTaskUpdate(page, task({}));
		await expect(page.locator("#messages .thread-status").getByTestId("delegation-tray")).toHaveCount(1);
		await expect(page.locator("#sessionWorkMount").getByTestId("delegation-tray")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the transcript of a long task is read without its description in the way", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await page.evaluate(() => window.__antre_modules.i18n.setLocale("fr"));
		const description = `Read every change.\n\n${Array.from({ length: 40 }, (_, index) => `${index + 1}. Check it.`).join("\n")}`;
		const failed = task({ status: "failed", task: description, error: "The quota is reached." });
		await page.evaluate(
			(detail) => {
				const { state } = window.__antre_modules;
				const send = state.ws.send.bind(state.ws);
				window.__isDown = true;
				window.__transcriptQuestions = 0;
				state.ws.send = (raw) => {
					const { id, method } = JSON.parse(raw);
					if (method !== "delegation.get") return send(raw);
					const resolve = state.pending[id];
					delete state.pending[id];
					window.__transcriptQuestions += 1;
					resolve(
						window.__isDown
							? { ok: false, error: { code: "INTERNAL", message: "down" } }
							: { ok: true, payload: detail },
					);
				};
			},
			{ task: failed, transcript: [{ kind: "text", text: "Two changes so far.", seq: 1, atMs: 1 }] },
		);
		await emitTaskUpdate(page, failed);
		await page.getByTestId("delegation-tray").getByRole("button").first().click();
		await page.locator('[data-task-id="e2e-task-1"]').getByRole("button", { name: "Étapes", exact: true }).click();

		const dialog = page.getByRole("dialog", { name: "Étapes", exact: true });
		await expect(dialog.getByRole("alert")).toContainText("Impossible de charger les étapes. Nouvel essai en cours…");
		await expect(dialog.getByRole("alert").getByText("down", { exact: true })).toBeVisible();
		// A server in trouble is asked again after a pause.
		expect(await page.evaluate(() => window.__transcriptQuestions)).toBe(1);
		await page.evaluate(() => {
			window.__isDown = false;
		});
		await expect(dialog.getByText("Two changes so far.", { exact: true })).toBeInViewport({ ratio: 1 });
		await expect(dialog.getByText("Impossible de charger", { exact: false })).toHaveCount(0);
		await expect(dialog.getByText("Échec", { exact: true })).toBeVisible();
		const described = dialog.getByRole("group", { name: "Tâche", exact: true });
		expect(await described.textContent()).toContain("Read every change.\n\n1. Check it.\n2. Check it.");
		expect((await described.boundingBox()).height).toBeLessThan(130);
		expect(pageErrors).toEqual([]);
	});

	test("a long task description does not push the chat off screen", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const messages = page.locator("#messages");
		const widthBefore = (await messages.boundingBox()).width;

		const long = "Prove the next link of the chain. ".repeat(200);
		await emitTaskUpdate(page, task({ task: long }));
		await page.getByRole("button", { name: "1 background task running", exact: true }).click();
		await page.locator('[data-task-id="e2e-task-1"]').getByText(long.trim(), { exact: true }).hover();
		await expect(page.getByRole("tooltip")).toHaveText(long.trim());

		expect((await messages.boundingBox()).width).toBe(widthBefore);
		const tray = await page.getByTestId("delegation-list").boundingBox();
		expect(tray.x + tray.width).toBeLessThanOrEqual(page.viewportSize().width);
		expect(pageErrors).toEqual([]);
	});
});
