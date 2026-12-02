const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

async function mockHooksList(page, hooks) {
	await page.route("**/api/hooks", async (route) => {
		await route.fulfill({ contentType: "application/json", body: JSON.stringify({ hooks }) });
	});
}

const brokenHook = {
	name: "dcg-guard",
	description: "Guards dangerous commands",
	emoji: null,
	events: ["PreToolUse"],
	command: "./handler.sh",
	timeout: 10,
	priority: 0,
	source: "user",
	source_path: "/data/hooks/dcg-guard",
	eligible: false,
	missing_os: false,
	missing_bins: [],
	missing_env: [],
	missing_files: ["./handler.sh"],
	broken: "command './handler.sh' exited 127: handler.sh: not found",
	enabled: false,
	body: "",
	body_html: "",
	call_count: 0,
	failure_count: 0,
	avg_latency_ms: 0,
};

test.describe("Hooks page", () => {
	test("a hook whose script is missing shows as broken with the reason", async ({ page }) => {
		await mockHooksList(page, [brokenHook]);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/hooks");

		await expect(page.getByText("dcg-guard", { exact: true })).toBeVisible();
		await expect(page.getByText("Broken", { exact: true })).toBeVisible();
		await page.getByText("dcg-guard", { exact: true }).click();
		await expect(page.getByText(/Script not found: \.\/handler\.sh/)).toBeVisible();
		await expect(page.getByText(/Stopped: command '\.\/handler\.sh' exited 127/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
