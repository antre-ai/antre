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

	test("the card sits in the chat column and widens only on demand", async ({ page }) => {
		await page.setViewportSize({ width: 1400, height: 900 });
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitPlan(page, "main", PLAN);
		const card = page.getByTestId("plan-card");
		await expect(card).toBeVisible();

		const sizes = async () =>
			page.evaluate(() => {
				const plan = document.querySelector('[data-testid="plan-card"]');
				const composer = document.getElementById("chatComposer");
				const area = document.getElementById("sessionWorkMount");
				if (!(plan && composer && area)) throw new Error("layout element missing");
				return {
					plan: plan.getBoundingClientRect().width,
					composer: composer.getBoundingClientRect().width,
					area: area.getBoundingClientRect().width,
				};
			});
		const narrow = await sizes();
		expect(Math.abs(narrow.plan - narrow.composer)).toBeLessThanOrEqual(2);

		const widen = card.getByRole("button", { name: "Widen the plan", exact: true });
		await widen.click();
		await expect(card.getByRole("button", { name: "Back to the chat column", exact: true })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await expect
			.poll(async () => {
				const wide = await sizes();
				return wide.area - wide.plan;
			})
			.toBeLessThanOrEqual(40);
		expect((await sizes()).plan).toBeGreaterThan(narrow.composer + 100);

		await card.getByRole("button", { name: "Back to the chat column", exact: true }).click();
		await expect.poll(async () => Math.abs((await sizes()).plan - narrow.composer)).toBeLessThanOrEqual(2);
		expect(pageErrors).toEqual([]);
	});
});
