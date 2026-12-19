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

		await card.locator("summary").click();
		await expect(card.getByText("Run the suite", { exact: true })).toBeHidden();
		await expect(card.getByText("3/3 done", { exact: true })).toBeVisible();

		await emitPlan(page, "main", null);
		await expect(page.getByTestId("plan-card")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the card sits in the chat column and stays folded when the plan moves", async ({ page }) => {
		await page.setViewportSize({ width: 1400, height: 900 });
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitPlan(page, "main", PLAN);
		const card = page.getByTestId("plan-card");
		await expect(card).toBeVisible();

		const widths = await page.evaluate(() => {
			const plan = document.querySelector('[data-testid="plan-card"]');
			const composer = document.getElementById("chatComposer");
			if (!(plan && composer)) throw new Error("layout element missing");
			return { plan: plan.getBoundingClientRect().width, composer: composer.getBoundingClientRect().width };
		});
		expect(Math.abs(widths.plan - widths.composer)).toBeLessThanOrEqual(2);

		const lastStep = card.getByText("Run the suite", { exact: true });
		await expect(lastStep).toBeVisible();
		await card.locator("summary").click();
		await expect(lastStep).toBeHidden();

		const [first, ...others] = PLAN.steps;
		await emitPlan(page, "main", { ...PLAN, steps: [first, { ...others[0], status: "completed" }, others[1]] });
		await expect(card.getByText("2/3 done", { exact: true })).toBeVisible();
		await expect(lastStep).toBeHidden();

		await card.locator("summary").click();
		await expect(lastStep).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
