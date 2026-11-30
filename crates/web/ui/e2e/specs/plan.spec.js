const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, waitForWsConnected } = require("../helpers");

async function emitPlan(page, sessionKey, plan) {
	await page.evaluate(
		async ({ key, value }) => {
			const events = await import("/assets/js/events.js");
			for (const handler of events.eventListeners["plan.updated"] || []) handler({ sessionKey: key, plan: value });
		},
		{ key: sessionKey, value: plan },
	);
}

const PLAN = {
	steps: [
		{ content: "Read the failing test", status: "completed" },
		{ content: "Fix the parser", status: "in_progress" },
		{ content: "Run the suite", status: "pending" },
	],
	explanation: "Found the cause in the tokenizer",
	updatedAtMs: 1,
};

test.describe("Plan card", () => {
	test("plan.get answers for a session without a plan", async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const response = await expectRpcOk(page, "plan.get", { sessionKey: "main" });
		expect(response.payload.plan).toBeNull();
		await expect(page.getByTestId("plan-card")).toHaveCount(0);
	});

	test("the card shows live progress and collapses", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitPlan(page, "another-session", PLAN);
		await expect(page.getByTestId("plan-card")).toHaveCount(0);

		await emitPlan(page, "main", PLAN);
		const card = page.getByTestId("plan-card");
		await expect(card.getByText("1/3 done", { exact: true })).toBeVisible();
		await expect(card.getByText("Found the cause in the tokenizer", { exact: true })).toBeVisible();
		await expect(card.locator('[data-status="in_progress"]')).toHaveText(/Fix the parser/);

		await emitPlan(page, "main", {
			...PLAN,
			steps: PLAN.steps.map((step) => ({ ...step, status: "completed" })),
		});
		await expect(card.getByText("3/3 done", { exact: true })).toBeVisible();

		const header = card.getByRole("button", { name: /Plan/ });
		await header.click();
		await expect(header).toHaveAttribute("aria-expanded", "false");
		await expect(card.getByText("Run the suite", { exact: true })).toHaveCount(0);

		await emitPlan(page, "main", null);
		await expect(page.getByTestId("plan-card")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
