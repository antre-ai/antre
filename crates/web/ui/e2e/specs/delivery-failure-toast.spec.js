const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

function deliveryEvent(state, error) {
	return {
		id: 7,
		sessionKey: "telegram:bot:42",
		runId: "run-1",
		kind: "reply",
		state: state,
		attempts: 8,
		error: error,
		channelType: "telegram",
		preview: "the answer",
		redelivered: false,
	};
}

test.describe("channel delivery failures", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("a reply lost for good shows an error toast", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const shown = await page.evaluate(
			(event) => {
				return window.__antre_modules["delivery-events"].handleDeliveryEvent(event);
			},
			deliveryEvent("failed", "telegram 502"),
		);
		expect(shown).toBe(true);

		await expect(
			page.getByText(
				"Could not send a reply to Telegram: telegram 502. It will be sent again with the next message from there.",
				{
					exact: true,
				},
			),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("names the service as it calls itself, even when the server gives no reason", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(
			(event) => {
				window.__antre_modules["delivery-events"].handleDeliveryEvent(event);
			},
			{ ...deliveryEvent("failed", null), channelType: "msteams" },
		);
		await expect(page.getByTestId("toast")).toContainText("Could not send a reply to Microsoft Teams: unknown error.");
		expect(pageErrors).toEqual([]);
	});

	test("a phone call has no service of its own to name", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.evaluate(
			(event) => {
				window.__antre_modules["delivery-events"].handleDeliveryEvent(event);
			},
			{ ...deliveryEvent("failed", "the line was busy"), channelType: "telephony" },
		);
		await expect(page.getByTestId("toast")).toContainText("Could not send a reply to Phone: the line was busy.");
		expect(pageErrors).toEqual([]);
	});

	test("retries and deliveries stay quiet", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const shown = await page.evaluate(
			(events) => {
				var handler = window.__antre_modules["delivery-events"].handleDeliveryEvent;
				return events.map((event) => handler(event));
			},
			[deliveryEvent("queued", "telegram 502"), deliveryEvent("delivered", null)],
		);
		expect(shown).toEqual([false, false]);
		await expect(page.getByText(/Could not send a reply/)).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
