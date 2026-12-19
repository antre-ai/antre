const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

async function mockPush(page, { permission = "default", devices = [], test: testAnswer } = {}) {
	await page.addInitScript((value) => {
		Object.defineProperty(Notification, "permission", { configurable: true, get: () => value });
	}, permission);
	const subscriptions = devices.map((device) => ({
		endpoint: `https://push.example.com/${device}`,
		device,
		ip: "192.0.2.1",
		created_at: "2026-08-16T00:00:00Z",
	}));
	const removed = [];
	await page.route("**/api/push/status", (route) =>
		route.fulfill({ json: { enabled: true, subscription_count: subscriptions.length, subscriptions } }),
	);
	await page.route("**/api/push/presence", (route) => route.fulfill({ status: 200, body: "" }));
	await page.route("**/api/push/unsubscribe", (route) => {
		const { endpoint } = route.request().postDataJSON();
		removed.push(endpoint);
		subscriptions.splice(
			subscriptions.findIndex((subscription) => subscription.endpoint === endpoint),
			1,
		);
		return route.fulfill({ status: 200, body: "" });
	});
	await page.route("**/api/push/test", (route) => route.fulfill({ json: testAnswer }));
	return removed;
}

test.describe("Settings > Notifications", () => {
	test("says once that notifications are blocked, and how to allow them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockPush(page, { permission: "denied" });
		await navigateAndWait(page, "/settings/notifications");
		const content = page.locator("#pageContent");
		await expect(content.getByText(/blocked/i)).toHaveCount(2);
		await expect(content.getByText("Notifications are blocked", { exact: true })).toHaveCount(1);
		await expect(content).toContainText("allow them in your browser’s settings for this site");
		await expect(page.getByRole("switch", { name: "Push notifications", exact: true })).toBeDisabled();
		expect(pageErrors).toEqual([]);
	});

	test("asks before it removes a device, by its name", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const removed = await mockPush(page, { devices: ["Firefox on Linux", "Safari on iPhone"] });
		await navigateAndWait(page, "/settings/notifications");
		const row = page.getByRole("listitem").filter({ hasText: "Firefox on Linux" });
		const remove = row.getByRole("button", { name: "Retirer", exact: true });
		const question = page.getByRole("alertdialog", { name: /^Retirer Firefox on Linux/ });

		await remove.click();
		await question.getByRole("button", { name: "Annuler", exact: true }).click();
		await expect(row).toBeVisible();
		expect(removed).toEqual([]);

		await remove.click();
		await question.getByRole("button", { name: "Retirer l’appareil", exact: true }).click();
		await expect(row).toHaveCount(0);
		expect(removed).toEqual(["https://push.example.com/Firefox on Linux"]);
		expect(pageErrors).toEqual([]);
	});

	test("shows a test that reached no device as a failure", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockPush(page, {
			devices: ["Firefox on Linux"],
			test: { sent: 0, targeted: 0, failed: 0, timed_out: 0, expired: 0 },
		});
		await navigateAndWait(page, "/settings/notifications");
		await page.getByRole("button", { name: "Send test notification", exact: true }).click();
		await expect(page.getByRole("alert")).toContainText("No device accepted the notification.");
		expect(pageErrors).toEqual([]);
	});
});
