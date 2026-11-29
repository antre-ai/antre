const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected } = require("../helpers");

test.describe("Session goals", () => {
	test.afterEach(async ({ page }) => {
		await sendRpcFromPage(page, "goal.set", { sessionKey: "main", command: "clear" });
	});

	test("the banner shows the goal and follows pause and stop", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const set = await expectRpcOk(page, "goal.set", {
			sessionKey: "main",
			objective: "Make the e2e suite green",
			criteria: "every spec passes",
			maxTurns: 3,
			start: false,
		});
		expect(set.payload.goal.status).toBe("active");
		expect(set.payload.goal.maxTurns).toBe(3);

		const banner = page.getByTestId("goal-banner");
		await expect(banner.getByText("Make the e2e suite green", { exact: true })).toBeVisible();
		await expect(banner.getByText("Working", { exact: true })).toBeVisible();
		await expect(banner.getByText("Turn 0 of 3", { exact: true })).toBeVisible();
		await expect(banner.getByText("Done when: every spec passes", { exact: true })).toBeVisible();

		await banner.getByRole("button", { name: "Pause", exact: true }).click();
		await expect(banner.getByText("Paused", { exact: true })).toBeVisible();
		await expect(banner.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
		const stored = await expectRpcOk(page, "goal.get", { sessionKey: "main" });
		expect(stored.payload.goal.status).toBe("paused");

		await banner.getByRole("button", { name: "Stop", exact: true }).click();
		await expect(page.getByTestId("goal-banner")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("/goal in the composer reports the session's goal", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "goal.set", { sessionKey: "main", command: "clear" });
		const input = page.locator("#chatInput");
		await input.fill("/goal status");
		await input.press("Enter");
		await expect(page.getByText(/^No goal\. Set one with \/goal/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("goal RPCs explain bad requests", async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const noSession = await sendRpcFromPage(page, "goal.get", {});
		expect(noSession.ok).toBe(false);
		const badTurns = await sendRpcFromPage(page, "goal.set", { sessionKey: "main", command: "fix it --turns many" });
		expect(badTurns.ok).toBe(false);
		expect(badTurns.error.serverMessage).toContain("invalid number of turns");
		const nothingToPause = await sendRpcFromPage(page, "goal.pause", { sessionKey: "main" });
		expect(nothingToPause.ok).toBe(false);
		expect(nothingToPause.error.serverMessage).toContain("no goal");
	});
});
