const { expect, test } = require("../base-test");
const { expectNoPageHorizontalOverflow, navigateAndWait, watchPageErrors } = require("../helpers");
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

/** Whether something in the page has the keyboard, so that Tab goes on from there. */
const hasFocus = (page) => page.evaluate(() => document.activeElement !== document.body);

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

	test("what comes during a pause is kept, and shown on Resume", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { emit } = await mockRpcs(page, { "logs.list": { entries: LOGS } });
		await navigateAndWait(page, "/settings/logs");
		await expect(line(page, "Ready to serve")).toBeVisible();

		await page.getByRole("button", { name: "Pause", exact: true }).click();
		emit("logs.entry", { ...LOGS[0], message: "A kept line" });
		await expect(page.getByText(/^Paused, \d+ new entr(y|ies) waiting$/)).toBeVisible();
		await expect(line(page, "A kept line")).toHaveCount(0);
		await page.getByRole("button", { name: "Resume", exact: true }).click();
		await expect(line(page, "A kept line")).toHaveCount(1);
		await expect(page.getByText("Paused", { exact: false })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	for (const [device, width] of [
		["a phone", 390],
		["a tablet beside the menu", 820],
	]) {
		test(`on ${device}, the message has the width of the lines`, async ({ page }) => {
			await page.setViewportSize({ width, height: 844 });
			await mockRpcs(page, { "logs.list": { entries: LOGS } });
			await navigateAndWait(page, "/settings/logs");
			const message = page.getByText("Ready to serve port=8080", { exact: true });
			await expect(message).toBeVisible();
			const room = await page.locator("#logsArea").evaluate((area) => area.clientWidth);
			expect((await message.boundingBox()).width).toBeGreaterThan(room - 30);
			await expectNoPageHorizontalOverflow(page);
		});
	}

	test("the filters reach the server, and the level has one name for all", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { params } = await mockRpcs(page, { "logs.list": { entries: LOGS } });
		await navigateAndWait(page, "/settings/logs");
		await expect(line(page, "Ready to serve")).toBeVisible();

		await page.getByRole("searchbox", { name: "Filter by source", exact: false }).fill("channels");
		await expect.poll(() => params("logs.list").at(-1)).toMatchObject({ target: "channels" });
		await page.getByRole("combobox", { name: "Level", exact: false }).click();
		await page.getByRole("option", { name: "WARN", exact: true }).click();
		await expect.poll(() => params("logs.list").at(-1)).toMatchObject({ level: "warn", target: "channels" });
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Filters of the logs", () => {
	test("a letter typed as the search starts is not lost", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.clock.install();
		const { params } = await mockRpcs(page, { "logs.list": { entries: LOGS } });
		await navigateAndWait(page, "/settings/logs");
		const search = page.getByRole("searchbox", { name: "Search…", exact: true });
		await expect(line(page, "Ready to serve")).toBeVisible();

		await page.clock.pauseAt(new Date(Date.now() + 60_000));
		await search.press("a");
		// The next letter comes right after the timer that starts the search.
		await search.evaluate((input) => {
			setTimeout(() => {
				input.value = "ab";
				input.dispatchEvent(new InputEvent("input", { bubbles: true }));
			}, 300);
		});
		await page.clock.runFor(400);
		await expect(search).toHaveValue("ab");
		await page.clock.runFor(400);
		await expect.poll(() => params("logs.list").at(-1)).toMatchObject({ search: "ab" });
		expect(pageErrors).toEqual([]);
	});

	test("a button that goes when it is pressed leaves the keyboard in the lines", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let answer = { entries: [] };
		await mockRpcs(page, { "logs.list": () => answer });
		await navigateAndWait(page, "/settings/logs");
		const search = page.getByRole("searchbox", { name: "Search…", exact: true });
		await search.fill("nowhere");
		const clear = page.getByRole("button", { name: "Clear the filters", exact: true });
		await clear.press("Enter");
		await expect(clear).toHaveCount(0);
		await expect(search).toHaveValue("");
		expect(await hasFocus(page)).toBe(true);

		answer = { __error: "closed" };
		await search.fill("a");
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await retry.press("Enter");
		await expect(retry).toBeVisible();
		expect(await hasFocus(page)).toBe(true);
		answer = { entries: LOGS };
		await retry.press("Enter");
		await expect(line(page, "Ready to serve")).toBeVisible();
		await expect(retry).toHaveCount(0);
		expect(await hasFocus(page)).toBe(true);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Network audit page", () => {
	test("on a phone in French, the lists show the whole of what is picked", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockRpcs(page, { "network.audit.list": { entries: [] } });
		await navigateAndWait(page, "/settings/network-audit");
		for (const text of ["Tous les protocoles", "Toutes les actions"]) {
			const cut = await page
				.getByRole("combobox")
				.getByText(text, { exact: true })
				.evaluate((value) => value.scrollWidth - value.clientWidth);
			expect(cut, text).toBe(0);
		}
		await expectNoPageHorizontalOverflow(page, "network audit");
	});

	test("each request says in words what became of it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const entries = ["allowed", "denied", "approved_by_user", "timeout"].map((action) => ({ ...AUDIT, action }));
		entries[1].error = "refused by the list";
		const { params } = await mockRpcs(page, { "network.audit.list": { entries } });
		await navigateAndWait(page, "/settings/network-audit");

		const lines = page.locator("#networkAuditArea > div");
		await expect(lines).toHaveCount(4);
		for (const [index, word] of ["Allowed", "Denied", "Approved", "Timed out"].entries()) {
			await expect(lines.nth(index).getByText(word, { exact: true })).toBeVisible();
		}
		await expect(lines.nth(1)).toContainText("Error: refused by the list");
		await expect(lines.first()).toContainText("1.5s");

		await page.getByRole("combobox", { name: "Action", exact: true }).click();
		await page.getByRole("option", { name: "Denied", exact: true }).click();
		await expect.poll(() => params("network.audit.list").at(-1)).toMatchObject({ action: "denied" });
		expect(pageErrors).toEqual([]);
	});

	test("no lines, no match and a failure are three different things", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let answer = { entries: [] };
		await mockRpcs(page, { "network.audit.list": () => answer });
		await navigateAndWait(page, "/settings/network-audit");
		await expect(page.getByText("No entries to show", { exact: true })).toBeVisible();

		await page.getByRole("searchbox", { name: /domain/i }).fill("nowhere");
		const clear = page.getByRole("button", { name: "Clear the filters", exact: true });
		await expect(page.getByText("No entries match these filters", { exact: true })).toBeVisible();
		answer = { __error: "closed" };
		await clear.click();
		const failure = page.getByRole("alert").filter({ hasText: "Could not load the entries" });
		await expect(failure).toBeVisible();
		await expect(clear).toHaveCount(0);
		answer = { entries: [{ ...AUDIT, action: "allowed" }] };
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(page.locator("#networkAuditArea > div")).toHaveCount(1);
		await expect(failure).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a pause counts in French what it keeps", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const { emit } = await mockRpcs(page, { "network.audit.list": { entries: [] } });
		await navigateAndWait(page, "/settings/network-audit");
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		emit("network.audit.entry", { ...AUDIT, action: "denied" });
		await expect(page.getByText("En pause, 1 nouvelle entrée en attente", { exact: true })).toBeVisible();
		emit("network.audit.entry", { ...AUDIT, action: "allowed" });
		await expect(page.getByText("En pause, 2 nouvelles entrées en attente", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Reprendre", exact: true }).click();
		await expect(page.getByText("2 entrées", { exact: true })).toBeVisible();
		await expect(page.locator("#networkAuditArea > div")).toHaveCount(2);
		expect(pageErrors).toEqual([]);
	});
});
