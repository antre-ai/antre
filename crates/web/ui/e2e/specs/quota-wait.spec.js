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
				title: "Waiting for the quota",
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

test.describe("quota wait", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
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

		// One slim row as wide as the conversation.
		const [card, thread] = await Promise.all([status.boundingBox(), page.locator(".thread-status").boundingBox()]);
		expect(thread.width - card.width).toBeLessThan(4);
		expect(card.height).toBeLessThan(48);

		const row = page.locator('.session-item[data-session-key="main"]');
		await expect(row).toHaveAttribute("data-row-slot", "quotaWait");
		await expect(row).not.toHaveClass(/replying/);
		const clock = row.locator(".session-slot--quotaWait");
		await expect(clock).toBeVisible();
		await expect(clock).toHaveAccessibleName(/^kimi-code quota used up — resumes at /);
		// A reset after midnight also names its day: "Quota · Dec 28 12:03 AM".
		await expect(row.locator(".session-line2")).toHaveText(/^Quota · ([A-Z][a-z]{2} \d{1,2} )?\d/);
		// The whole label fits: the time is what matters.
		const chip = row.locator(".session-chip .an-badge");
		await expect(chip).toHaveAccessibleDescription(/^kimi-code quota used up — resumes at /);
		const [chipBox, rowBox] = await Promise.all([chip.boundingBox(), row.boundingBox()]);
		expect(chipBox.x + chipBox.width).toBeLessThan(rowBox.x + rowBox.width);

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
		await expect(page.getByText("Canceled: the reply will not resume.", { exact: true })).toBeVisible();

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
		await expect(row.locator(".session-chip .an-badge")).toHaveAccessibleDescription(
			/reset time unknown — next attempt at/,
		);

		// One notice and one pair of buttons, also when the run is refused again.
		await refuseMain(page, "12:30 CET");
		await expect(status).toBeVisible();
		await expect(page.getByTestId("thread-error")).toHaveCount(0);
		await expect(status.getByRole("button")).toHaveText(["Try now", "Stop waiting"]);

		expect(pageErrors).toEqual([]);
	});

	test("a try before the reset names the key to fix", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		const reset = Date.now() + 3 * 60 * 60 * 1000;
		const reasons = [{ provider: "openai", reason: "auth" }];
		await failMain(page, {
			type: "quota_wait",
			title: "Waiting for the quota",
			title_key: "errors:chat.quotaWait.title",
			detail_key: "errors:chat.quotaWait.detailSooner",
			detail_params: { window: "5h", provider: "kimi-code", time: "12:01 CET", reset: "2026-11-27 15:00 CET" },
			provider: "kimi-code",
			reasons,
			resetsAt: reset,
			canCancel: true,
		});
		await parkMain(page, reset, Date.now() + 4 * 60 * 1000, reasons);

		const status = page.getByTestId("quota-wait-status");
		await expect(status).toContainText("another provider may answer sooner — next attempt at");
		await expect(status).toContainText(/\(in [3-5] min\)\. To fix: openai: key refused\./);
		await expect(page.getByTestId("thread-error")).toHaveCount(0);
		await expect(
			page.locator('.session-item[data-session-key="main"] .session-chip .an-badge'),
		).toHaveAccessibleDescription(/^kimi-code quota used up — next attempt at /);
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
		const card = page.getByTestId("thread-error").last();
		await expect(card).toContainText("No provider could answer");
		await expect(card).toContainText("Every provider failed. openai: key refused; zai-code: unavailable.");
		await expect(card.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("Continue sends the message that asks the agent to go on", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await failMain(page, { type: "max_iterations_reached", title: "Limit reached", canContinue: true });
		await page.getByTestId("thread-error").getByRole("button", { name: "Continue", exact: true }).click();
		await expect(page.locator("#messages")).toContainText("Please continue where you left off.");
		await expect(page.locator("#chatInput")).toHaveValue("");
		expect(pageErrors).toEqual([]);
	});

	test("the buttons of the chat's notices look the same", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "chat.clear", {});
		await failMain(page, { type: "max_iterations_reached", title: "Limit reached", canContinue: true });
		await parkMain(page, Date.now() + 55 * 60 * 1000);

		const resume = page.getByTestId("thread-error").getByRole("button", { name: "Continue", exact: true });
		const stop = page.getByTestId("quota-wait-status").getByRole("button", { name: "Stop waiting", exact: true });
		await expect(stop).toBeVisible();
		const look = (button) =>
			button.evaluate((el) => {
				const { height, fontSize, fontFamily, padding, borderRadius, backgroundColor } = getComputedStyle(el);
				return { height, fontSize, fontFamily, padding, borderRadius, backgroundColor };
			});
		expect(await look(resume)).toEqual(await look(stop));

		// On a phone the button stays beside the text, inside the card.
		await page.setViewportSize({ width: 390, height: 800 });
		const card = page.getByTestId("thread-error");
		const [cardBox, textBox, buttonBox] = await Promise.all([
			card.boundingBox(),
			card.getByText("Limit reached", { exact: true }).boundingBox(),
			resume.boundingBox(),
		]);
		expect(buttonBox.x).toBeGreaterThanOrEqual(textBox.x + textBox.width);
		expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
		const middle = (box) => box.y + box.height / 2;
		expect(Math.abs(middle(buttonBox) - middle(cardBox))).toBeLessThan(2);
		expect(await look(resume)).toEqual(await look(stop));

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
