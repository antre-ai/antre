const { expect, test } = require("../base-test");
const { expectNoPageHorizontalOverflow, navigateAndWait, watchPageErrors } = require("../helpers");

const METRICS = {
	categories: {
		llm: {
			completions_total: 12,
			input_tokens: 3400,
			output_tokens: 900,
			errors: 1,
			by_provider: { mock: { completions: 12, input_tokens: 3400, output_tokens: 900, errors: 1 } },
		},
		http: { total: 42 },
		tools: { total: 7, errors: 2, active: 3 },
		system: { uptime_seconds: 3 * 86_400 + 4 * 3600, connected_clients: 1, active_sessions: 2 },
	},
};

const INSIGHTS = {
	days: 30,
	completions: 12,
	input_tokens: 3400,
	output_tokens: 900,
	total_tokens: 4300,
	errors: 1,
	tool_executions: 7,
	tool_errors: 0,
	by_provider: { mock: { input_tokens: 3400, output_tokens: 900, completions: 12 } },
	data_points: 10,
	span_hours: 6,
};

function history() {
	const now = Date.now();
	const point = (minutes) => ({
		timestamp: now - minutes * 60_000,
		http_requests: 10,
		process_memory_bytes: 50_000_000,
	});
	return { points: [point(40), point(20), point(1)] };
}

async function openMonitoring(page) {
	const insightsAsked = [];
	await page.route("**/api/metrics", (route) => route.fulfill({ json: METRICS }));
	await page.route("**/api/metrics/history", (route) => route.fulfill({ json: history() }));
	await page.route("**/api/metrics/insights*", (route) => {
		insightsAsked.push(new URL(route.request().url()).searchParams.get("days"));
		return route.fulfill({ json: INSIGHTS });
	});
	await navigateAndWait(page, "/settings/monitoring");
	return insightsAsked;
}

test.describe("Monitoring tabs", () => {
	test("the overview gives the figures and the address for Prometheus", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openMonitoring(page);

		await expect(page.getByRole("region", { name: "System", exact: true })).toContainText("3d 4h");
		const usage = page.getByRole("region", { name: "LLM usage", exact: true });
		await expect(usage.getByText("1 error", { exact: true })).toBeVisible();
		await expect(page.getByRole("region", { name: "Tools & MCP", exact: true })).toContainText("2 errors");
		await expect(page.getByRole("table").getByRole("cell", { name: "mock", exact: true })).toBeVisible();
		await expect(page.getByRole("textbox", { name: /Prometheus/ })).toHaveValue(
			`${new URL(page.url()).origin}/metrics`,
		);
		expect(pageErrors).toEqual([]);
	});

	test("charts and insights have their own time range", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const insightsAsked = await openMonitoring(page);

		await page.getByRole("tab", { name: "Charts", exact: true }).click();
		const range = page.getByRole("radiogroup", { name: "Time range", exact: true });
		await expect(range.getByRole("radio", { checked: true })).toHaveText("1 hour");
		await expect(page.locator(".uplot").first()).toBeVisible();
		await range.getByText("5 min", { exact: true }).click();
		await expect(page.locator(".uplot")).toHaveCount(0);

		await page.getByRole("tab", { name: "Insights", exact: true }).click();
		await expect(page.getByText("Total tokens", { exact: true })).toBeVisible();
		await range.getByText("7 days", { exact: true }).click();
		await expect.poll(() => insightsAsked).toEqual(["30", "7"]);
		expect(pageErrors).toEqual([]);
	});

	test("the tabs and the tables fit on a phone", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await openMonitoring(page);
		for (const name of ["Overview", "Charts", "Insights"]) {
			const tab = page.getByRole("tab", { name, exact: true });
			await expect(tab).toBeInViewport({ ratio: 1 });
			await tab.click();
			await expect(page.getByRole("tabpanel", { name, exact: true })).toBeVisible();
			await expectNoPageHorizontalOverflow(page, name);
		}
	});
});
