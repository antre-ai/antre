const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

const LOGS = [
	{ ts: 1_800_000_000_000, level: "INFO", target: "gateway", message: "Ready to serve", fields: { port: 8080 } },
	{ ts: 1_800_000_001_000, level: "WARN", target: "channels", message: "Slow answer" },
];

const AUDIT = {
	timestamp: "2026-12-01T10:00:00Z",
	domain: "packages.example.test",
	port: 443,
	protocol: "http_connect",
	bytes_sent: 10,
	bytes_received: 2048,
	duration_ms: 1500,
};

const line = (page, text) => page.locator("#logsArea > div", { hasText: text });

test.describe("Logs page", () => {
	test("lines come, stop on Pause, and go away on Clear", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { emit } = await mockRpcs(page, { "logs.list": { entries: LOGS } });
		await navigateAndWait(page, "/settings/logs");
		await expect(page.getByRole("region", { name: "Logs", exact: true })).toContainText("Ready to serve port=8080");
		await expect(line(page, "Slow answer")).toContainText("WARN");

		emit("logs.entry", { ...LOGS[0], message: "A new line" });
		await expect(line(page, "A new line")).toHaveCount(1);
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		await expect(page.getByRole("button", { name: "Resume", exact: true })).toBeVisible();

		await page.getByRole("button", { name: "Clear", exact: true }).click();
		await expect(page.locator("#logsArea > div")).toHaveCount(0);
		await expect(page.getByText("0 entries", { exact: true })).toBeVisible();

		await page.getByRole("button", { name: "Resume", exact: true }).click();
		emit("logs.entry", LOGS[1]);
		await expect(line(page, "Slow answer")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("the filters reach the server, and the level has one name for all", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { params } = await mockRpcs(page, { "logs.list": { entries: LOGS } });
		await navigateAndWait(page, "/settings/logs");
		await expect(line(page, "Ready to serve")).toBeVisible();

		await page.getByRole("searchbox", { name: "Filter target", exact: false }).fill("channels");
		await expect.poll(() => params("logs.list").at(-1)).toMatchObject({ target: "channels" });
		await page.getByRole("combobox", { name: "Level", exact: false }).click();
		await page.getByRole("option", { name: "WARN", exact: true }).click();
		await expect.poll(() => params("logs.list").at(-1)).toMatchObject({ level: "warn", target: "channels" });
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Network audit page", () => {
	test("each request says in words what became of it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const entries = ["allowed", "denied", "approved_by_user", "timeout"].map((action) => ({ ...AUDIT, action }));
		entries[1].error = "refused by the list";
		const { params } = await mockRpcs(page, { "network.audit.list": { entries } });
		await navigateAndWait(page, "/settings/network-audit");

		const lines = page.locator("#networkAuditArea > div");
		await expect(lines).toHaveCount(4);
		for (const [index, word] of ["Allowed", "Denied", "Approved", "Timeout"].entries()) {
			await expect(lines.nth(index).getByText(word, { exact: true })).toBeVisible();
		}
		await expect(lines.nth(1)).toContainText("Error: refused by the list");
		await expect(lines.first()).toContainText("1.5s");

		await page.getByRole("combobox", { name: "Action", exact: true }).click();
		await page.getByRole("option", { name: "Denied", exact: true }).click();
		await expect.poll(() => params("network.audit.list").at(-1)).toMatchObject({ action: "denied" });
		expect(pageErrors).toEqual([]);
	});
});
