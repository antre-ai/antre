const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

function parkMain(page, resetsAt, nextAttemptAt = resetsAt, reasons = []) {
	return expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { sessionKey: "main", state: "quota_wait", provider: "kimi-code", resetsAt, nextAttemptAt, reasons },
	});
}

/** The error event of a run parked with no known reset, as the server sends it. */
function refuseMain(page, time) {
	return expectRpcOk(page, "system-event", {
		event: "chat",
		payload: {
			sessionKey: "main",
			state: "error",
			runId: `run-refused-${time}`,
			error: {
				type: "quota_wait",
				title: "Waiting for quota",
				title_key: "errors:chat.quotaWait.title",
				detail: "fallback",
				detail_key: "errors:chat.quotaWait.detailUnknown",
				detail_params: { window: "5h", provider: "kimi-code", time },
				provider: "kimi-code",
				resetsAt: null,
				canCancel: true,
			},
		},
	});
}

/** A run's error event, as the server sends it. */
function failMain(page, error) {
	return expectRpcOk(page, "system-event", {
		event: "chat",
		payload: {
			sessionKey: "main",
			state: "error",
			runId: `run-${error.type}`,
			error: { detail: "fallback", ...error },
		},
	});
}

test.describe("quota wait card", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("shows the reset countdown and cancels the parked run", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(() => {
			var ui = window.__antre_modules["chat-ui"];
			ui.chatAddErrorCard({
				icon: "⏳",
				title: "Waiting for quota",
				detail: "The 5-hour zai-code quota is used up. Resuming automatically at 18:30 CET.",
				provider: "zai-code",
				resetsAt: Date.now() + 2 * 60 * 60 * 1000,
			});
			ui.addQuotaWaitCancelButton("main");
		});

		const card = page.locator(".error-card").last();
		await expect(card).toContainText("Waiting for quota");
		await expect(card).toContainText("Resuming automatically at 18:30 CET.");
		await expect(card.locator(".error-countdown")).not.toBeEmpty();
		await expect(card).toHaveAttribute("data-quota-wait-session", "main");

		const cancel = card.getByRole("button", { name: "Cancel", exact: true });
		await expect(cancel).toBeVisible();
		await cancel.click();
		await expect(cancel).toBeDisabled();

		expect(pageErrors).toEqual([]);
	});

	test("a parked run shows its own state in the thread and the sidebar until it resumes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await parkMain(page, Date.now() + 42 * 60 * 1000);

		const status = page.getByTestId("quota-wait-status");
		await expect(status).toBeVisible();
		await expect(status).toContainText("kimi-code quota used up — resuming automatically at");
		await expect(status).toContainText(/\(in 4[1-3] min\)/);
		await expect(page.getByTestId("working-status")).toHaveCount(0);

		const row = page.locator('.session-item[data-session-key="main"]');
		await expect(row).toHaveAttribute("data-row-slot", "quotaWait");
		await expect(row).not.toHaveClass(/replying/);
		const clock = row.locator(".session-slot--quotaWait");
		await expect(clock).toBeVisible();
		await expect(clock).toHaveAttribute("title", /^kimi-code quota used up — resumes at /);
		await expect(row.locator(".session-line2")).toContainText("kimi-code quota used up — resumes at");

		// The quota resets and the run comes back: the normal running state takes over.
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { sessionKey: "main", state: "thinking", runId: "run-quota-resumed" },
		});
		await expect(status).toHaveCount(0);
		await expect(row).toHaveClass(/replying/);
		await expect(row).toHaveAttribute("data-row-slot", "running");
		await expect(page.getByTestId("working-status")).toBeVisible();
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { sessionKey: "main", state: "aborted", runId: "run-quota-resumed" },
		});

		expect(pageErrors).toEqual([]);
	});

	test("cancelling the wait clears the state", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await parkMain(page, Date.now() + 2 * 60 * 60 * 1000);
		const status = page.getByTestId("quota-wait-status");
		await expect(status).toContainText("(in 2 h 00)");

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { sessionKey: "main", state: "quota_wait_cancelled" },
		});
		await expect(status).toHaveCount(0);
		await expect(page.locator('.session-item[data-session-key="main"]')).not.toHaveAttribute(
			"data-row-slot",
			"quotaWait",
		);

		// "Stop waiting" with nothing parked on the server drops the stale state.
		await parkMain(page, Date.now() + 10 * 60 * 1000);
		await status.getByRole("button", { name: "Stop waiting", exact: true }).click();
		await expect(status).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("an unknown reset shows the next attempt and never a reset", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await refuseMain(page, "12:15 CET");
		await parkMain(page, null, Date.now() + 15 * 60 * 1000);

		const status = page.getByTestId("quota-wait-status");
		await expect(status).toContainText("kimi-code quota used up, reset time unknown — next attempt at");
		await expect(status).toContainText(/\(in 1[4-6] min\)/);
		const row = page.locator('.session-item[data-session-key="main"]');
		await expect(row).toHaveAttribute("data-row-slot", "quotaWait");
		await expect(row.locator(".session-line2")).toContainText("reset time unknown — next attempt at");

		const cards = page.locator(".error-card[data-quota-wait-session]");
		await expect(cards).toHaveCount(1);
		await expect(cards).toContainText(
			"The 5-hour quota of kimi-code is used up. The reset time is unknown. Next attempt at 12:15 CET.",
		);
		await expect(cards.locator(".error-countdown")).toHaveCount(0);

		// Refused again: the card is replaced, not repeated.
		await refuseMain(page, "12:30 CET");
		await expect(cards).toHaveCount(1);
		await expect(cards).toContainText("Next attempt at 12:30 CET.");

		expect(pageErrors).toEqual([]);
	});

	test("a try before the reset names the key to fix", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		const reset = Date.now() + 3 * 60 * 60 * 1000;
		const reasons = [{ provider: "openai", reason: "auth" }];
		await failMain(page, {
			type: "quota_wait",
			title: "Waiting for quota",
			title_key: "errors:chat.quotaWait.title",
			detail_key: "errors:chat.quotaWait.detailSooner",
			detail_params: { window: "5h", provider: "kimi-code", time: "12:01 CET", reset: "2026-11-27 15:00 CET" },
			provider: "kimi-code",
			reasons,
			resetsAt: reset,
			canCancel: true,
		});
		await parkMain(page, reset, Date.now() + 4 * 60 * 1000, reasons);

		await expect(page.locator(".error-card[data-quota-wait-session]")).toContainText(
			"The 5-hour quota of kimi-code is used up until 2026-11-27 15:00 CET, but another provider may answer sooner. " +
				"Next attempt at 12:01 CET. To fix: openai: key refused.",
		);
		const status = page.getByTestId("quota-wait-status");
		await expect(status).toContainText("another provider may answer sooner — next attempt at");
		await expect(status).toContainText(/\(in [3-5] min\)/);
		await expect(page.locator('.session-item[data-session-key="main"] .session-line2')).toContainText(
			"kimi-code quota used up — next attempt at",
		);
		expect(pageErrors).toEqual([]);
	});

	test("a failed chain lists one short reason per provider", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await failMain(page, {
			type: "providers_failed",
			title: "No provider could answer",
			title_key: "errors:chat.providersFailed.title",
			detail_key: "errors:chat.providersFailed.detail",
			reasons: [
				{ provider: "openai", reason: "auth" },
				{ provider: "zai-code", reason: "unavailable" },
			],
		});
		const card = page.locator(".error-card").last();
		await expect(card).toContainText("No provider could answer");
		await expect(card).toContainText("Every provider failed. openai: key refused; zai-code: unavailable.");
		await expect(card.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a reset already passed reads as resuming", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await parkMain(page, Date.now() - 1000);
		await expect(page.getByTestId("quota-wait-status")).toContainText("kimi-code quota reset — resuming…");
		expect(pageErrors).toEqual([]);
	});
});
