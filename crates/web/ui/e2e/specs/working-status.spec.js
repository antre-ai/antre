const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function setReplying(page, replying) {
	await page.evaluate((value) => {
		// Through the same door as the server's events, so that a session list asked for before does not undo it.
		window.__antre_modules.sessions.setSessionReplying("main", value);
	}, replying);
}

test.describe("Working status", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	for (const viewport of [
		{ name: "desktop", width: 1280, height: 860 },
		{ name: "phone", width: 390, height: 844 },
	]) {
		test(`${viewport.name} shows Working and the timer under the last message, on the left`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize({ width: viewport.width, height: viewport.height });
			const status = page.locator("#messages .thread-working");
			await expect(status).toHaveCount(0);

			await setReplying(page, true);
			await expect(status).toBeVisible();
			await expect(status).toHaveText(/^Working · \d+s$/);
			await expect(status).toHaveText(/^Working · [1-9]\d*s$/, { timeout: 3_000 });
			await expect(page.locator("#chatComposer [data-testid='working-status']")).toHaveCount(0);
			await expect(page.locator(".chat-toolbar [data-testid='working-status']")).toHaveCount(0);

			const placement = await page.evaluate(() => {
				const box = document.getElementById("messages");
				const timer = box?.querySelector(".thread-working");
				const items = [...(box?.querySelectorAll(".msg") ?? [])];
				const last = items[items.length - 1];
				if (!(box && timer)) throw new Error("timer missing");
				const timerRect = timer.getBoundingClientRect();
				const lastRect = last ? last.getBoundingClientRect() : null;
				const style = getComputedStyle(box);
				return {
					left: timerRect.left - box.getBoundingClientRect().left - Number.parseFloat(style.paddingLeft),
					belowLast: lastRect ? timerRect.top >= lastRect.bottom - 1 : true,
				};
			});
			expect(placement.left).toBeLessThanOrEqual(8);
			expect(placement.belowLast).toBe(true);

			await setReplying(page, false);
			await expect(status).toHaveCount(0);
			expect(pageErrors).toEqual([]);
		});
	}

	test("the line says what the agent does, and stands alone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const chat = (payload) =>
			expectRpcOk(page, "system-event", {
				event: "chat",
				payload: { sessionKey: "main", runId: "run-step", ...payload },
			});
		const status = page.getByTestId("working-status");
		await chat({ state: "thinking" });
		await expect(status).toHaveText(/^Thinking · \d+s$/);
		await expect(status).toHaveCount(1);
		await chat({ state: "retrying", error: { type: "rate_limit_exceeded" }, retryAfterMs: 4000 });
		await expect(status).toContainText("4");
		await expect(status).toHaveCount(1);
		await chat({ state: "delta", text: "Here it is" });
		await expect(status).toHaveText(/^Working · \d+s$/);
		await chat({ state: "aborted" });
		await expect(status).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the line and the session list say that the agent waits for an answer", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await setReplying(page, true);
		const status = page.getByTestId("working-status");
		await expect(status).toHaveText(/^Working/);
		const id = "q-working-status";
		await expectRpcOk(page, "system-event", {
			event: "questions.requested",
			payload: {
				id,
				sessionKey: "main",
				kind: "ask",
				expiresAtMs: Date.now() + 60_000,
				question: "Which one?",
				options: ["This", "That"],
				allowFreeText: false,
			},
		});
		await expect(status).toHaveText("Waiting for your answer");
		await expect(status.getByRole("timer")).toHaveCount(0);
		const row = page.locator('#sessionList .session-item[data-session-key="main"]');
		await expect(row).toHaveAttribute("data-row-slot", "approval");
		await expect(row.getByText("Waiting for your answer", { exact: true })).toBeVisible();

		await expectRpcOk(page, "system-event", { event: "questions.resolved", payload: { id, sessionKey: "main" } });
		await expect(status).toHaveText(/^Working/);
		await setReplying(page, false);
		expect(pageErrors).toEqual([]);
	});
});
