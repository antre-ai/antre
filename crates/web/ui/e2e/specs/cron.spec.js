const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");
const { chooseRowAction } = require("../row-menu");

function jobRow(page, name) {
	return page.getByRole("list", { name: "Cron jobs", exact: true }).getByRole("listitem").filter({ hasText: name });
}

test.describe("Cron jobs page", () => {
	test("cron page loads with heading", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await expect(page.getByRole("heading", { name: "Cron jobs", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("heartbeat tab loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/heartbeat");

		await expect(page.getByRole("heading", { name: /heartbeat/i })).toBeVisible();
		await expect(page.getByText("Deliver to channel", { exact: true })).toBeVisible();
		await expect(page.getByText("Channel account", { exact: true })).toBeVisible();
		await expect(page.getByText("Chat ID", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("heartbeat inactive state disables run now with info notice", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/heartbeat");

		await expect(page.getByRole("button", { name: "Run now", exact: true })).toBeDisabled();
		await expect(page.getByText("Heartbeat inactive", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("create job button present", async ({ page }) => {
		await navigateAndWait(page, "/settings/crons");

		await expect(page.getByRole("button", { name: "Add job", exact: true })).toBeVisible();
	});

	test("cron modal exposes model and execution controls", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		await expect(page.getByText("Model (agent turn)", { exact: true })).toBeVisible();
		await expect(page.getByText("Execution target", { exact: true })).toBeVisible();
		await expect(page.getByText("Sandbox image", { exact: true })).toBeVisible();

		await page.locator('[data-field="executionTarget"]').selectOption("host");
		await expect(page.locator('[data-field="executionTarget"]')).toHaveValue("host");
		expect(pageErrors).toEqual([]);
	});

	test("modal defaults are compatible: systemEvent + main", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		await expect(page.locator('[data-field="payloadKind"]')).toHaveValue("systemEvent");
		await expect(page.locator('[data-field="target"]')).toHaveValue("main");
		expect(pageErrors).toEqual([]);
	});

	test("cron modal clarifies schedule, timezone, and payload copy", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		await expect(page.locator('[data-field="schedKind"] option[value="at"]')).toHaveText("Run once");
		await expect(page.locator('[data-field="schedKind"]')).toHaveValue("cron");
		await expect(page.getByText(/Leave blank to use UTC/)).toBeVisible();
		await expect(page.getByText(/Adds this text to the main session as a system event/)).toBeVisible();
		await expect(page.locator('[data-field="message"]')).toHaveAttribute(
			"placeholder",
			"Message sent to the main session",
		);

		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");
		await expect(page.getByText(/Starts an isolated agent turn with this prompt/)).toBeVisible();
		await expect(page.locator('[data-field="message"]')).toHaveAttribute("placeholder", "Prompt sent to the agent");

		expect(pageErrors).toEqual([]);
	});

	test("auto-sync: switching payload kind updates session target", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Default state
		await expect(page.locator('[data-field="payloadKind"]')).toHaveValue("systemEvent");
		await expect(page.locator('[data-field="target"]')).toHaveValue("main");

		// Switch to agentTurn => target should become isolated
		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");
		await expect(page.locator('[data-field="target"]')).toHaveValue("isolated");

		// Switch back to systemEvent => target should become main
		await page.locator('[data-field="payloadKind"]').selectOption("systemEvent");
		await expect(page.locator('[data-field="target"]')).toHaveValue("main");

		// Switch target to isolated => payload should become agentTurn
		await page.locator('[data-field="target"]').selectOption("isolated");
		await expect(page.locator('[data-field="payloadKind"]')).toHaveValue("agentTurn");

		// Switch target to main => payload should become systemEvent
		await page.locator('[data-field="target"]').selectOption("main");
		await expect(page.locator('[data-field="payloadKind"]')).toHaveValue("systemEvent");

		expect(pageErrors).toEqual([]);
	});

	test("form fields survive schedule type change", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Fill in the name field
		await page.locator('[data-field="name"]').fill("test-job-persist");
		await expect(page.locator('[data-field="name"]')).toHaveValue("test-job-persist");

		// Change schedule type from cron to every
		await page.locator('[data-field="schedKind"]').selectOption("every");

		// Name should still be there
		await expect(page.locator('[data-field="name"]')).toHaveValue("test-job-persist");

		// Change schedule type again to at
		await page.locator('[data-field="schedKind"]').selectOption("at");
		await expect(page.locator('[data-field="name"]')).toHaveValue("test-job-persist");

		expect(pageErrors).toEqual([]);
	});

	test("delivery toggle visible only for agentTurn", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Default: systemEvent — no delivery toggle
		await expect(page.getByText("Deliver output to channel")).not.toBeVisible();

		// Switch to agentTurn — delivery toggle should appear
		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");
		await expect(page.getByText("Deliver output to channel")).toBeVisible();

		// Switch back to systemEvent — delivery toggle should hide
		await page.locator('[data-field="payloadKind"]').selectOption("systemEvent");
		await expect(page.getByText("Deliver output to channel")).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("delivery toggle shows and hides channel fields", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();
		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");

		// Channel fields not visible before checking toggle
		await expect(page.getByText("Channel account", { exact: true })).not.toBeVisible();
		await expect(page.getByText("Chat ID (recipient)", { exact: true })).not.toBeVisible();

		// Check the delivery toggle
		const toggle = page.getByText("Deliver output to channel");
		await toggle.scrollIntoViewIfNeeded();
		await toggle.click();

		// Channel fields should appear (scroll to make visible)
		const chatIdLabel = page.getByText("Chat ID (recipient)", { exact: true });
		await chatIdLabel.scrollIntoViewIfNeeded();
		await expect(page.getByText("Channel account", { exact: true })).toBeVisible();
		await expect(chatIdLabel).toBeVisible();

		// Uncheck the toggle
		await toggle.scrollIntoViewIfNeeded();
		await toggle.click();

		// Channel fields should disappear
		await expect(page.getByText("Channel account", { exact: true })).not.toBeVisible();
		await expect(page.getByText("Chat ID (recipient)", { exact: true })).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("edit modal populates fields from existing systemEvent job", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);

		// Create a systemEvent job via RPC
		const addRes = await expectRpcOk(page, "cron.add", {
			name: "e2e-edit-sys",
			schedule: { kind: "every", every_ms: 60000 },
			payload: { kind: "systemEvent", text: "hello from e2e" },
			sessionTarget: "main",
			enabled: false,
			sandbox: { enabled: true },
		});
		const jobId = addRes.payload?.id;

		// Reload the page so the new job appears in the list
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);

		// Click Edit on the created job row
		await expect(jobRow(page, "e2e-edit-sys")).toBeVisible();
		await chooseRowAction(page, "e2e-edit-sys", "Edit");

		// Assert modal fields match the job values
		await expect(page.locator('[data-field="name"]')).toHaveValue("e2e-edit-sys");
		await expect(page.locator('[data-field="schedKind"]')).toHaveValue("every");
		await expect(page.locator('[data-field="payloadKind"]')).toHaveValue("systemEvent");
		await expect(page.locator('[data-field="target"]')).toHaveValue("main");
		await expect(page.locator('[data-field="message"]')).toHaveValue("hello from e2e");

		// Clean up
		if (jobId) await sendRpcFromPage(page, "cron.remove", { id: jobId });
		expect(pageErrors).toEqual([]);
	});

	test("edit modal populates fields from existing agentTurn job", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);

		// Create an agentTurn job via RPC
		const addRes = await expectRpcOk(page, "cron.add", {
			name: "e2e-edit-agent",
			schedule: { kind: "cron", expr: "0 * * * *" },
			payload: { kind: "agentTurn", message: "agent prompt text" },
			sessionTarget: "isolated",
			enabled: true,
			sandbox: { enabled: false },
		});
		const jobId = addRes.payload?.id;

		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);

		await expect(jobRow(page, "e2e-edit-agent")).toBeVisible();
		await chooseRowAction(page, "e2e-edit-agent", "Edit");

		await expect(page.locator('[data-field="name"]')).toHaveValue("e2e-edit-agent");
		await expect(page.locator('[data-field="schedKind"]')).toHaveValue("cron");
		await expect(page.locator('[data-field="payloadKind"]')).toHaveValue("agentTurn");
		await expect(page.locator('[data-field="target"]')).toHaveValue("isolated");
		await expect(page.locator('[data-field="message"]')).toHaveValue("agent prompt text");
		await expect(page.locator('[data-field="executionTarget"]')).toHaveValue("host");

		// Clean up
		if (jobId) await sendRpcFromPage(page, "cron.remove", { id: jobId });
		expect(pageErrors).toEqual([]);
	});

	test("edit then add resets modal to defaults", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);

		// Create a job to edit
		const addRes = await expectRpcOk(page, "cron.add", {
			name: "e2e-reset-check",
			schedule: { kind: "every", every_ms: 30000 },
			payload: { kind: "agentTurn", message: "custom prompt" },
			sessionTarget: "isolated",
			enabled: false,
			sandbox: { enabled: false },
		});
		const jobId = addRes.payload?.id;

		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);

		// Open Edit modal
		await expect(jobRow(page, "e2e-reset-check")).toBeVisible();
		await chooseRowAction(page, "e2e-reset-check", "Edit");

		// Verify it's populated
		await expect(page.locator('[data-field="name"]')).toHaveValue("e2e-reset-check");

		// Close modal
		await page.keyboard.press("Escape");

		// Open Add modal
		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Fields should be reset to defaults
		await expect(page.locator('[data-field="name"]')).toHaveValue("");
		await expect(page.locator('[data-field="schedKind"]')).toHaveValue("cron");
		await expect(page.locator('[data-field="payloadKind"]')).toHaveValue("systemEvent");
		await expect(page.locator('[data-field="target"]')).toHaveValue("main");
		await expect(page.locator('[data-field="message"]')).toHaveValue("");

		// Clean up
		if (jobId) await sendRpcFromPage(page, "cron.remove", { id: jobId });
		expect(pageErrors).toEqual([]);
	});

	test("page has no JS errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");
		expect(pageErrors).toEqual([]);
	});

	// ── Schedule field persistence tests (fix: signals instead of uncontrolled inputs) ──

	test("every interval persists when payload type changes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Select "Every" schedule and enter a value
		await page.locator('[data-field="schedKind"]').selectOption("every");
		await page.locator('[data-field="every"]').fill("900");
		await expect(page.locator('[data-field="every"]')).toHaveValue("900");

		// Change another field — payload type
		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");

		// Interval must survive the re-render
		await expect(page.locator('[data-field="every"]')).toHaveValue("900");

		expect(pageErrors).toEqual([]);
	});

	test("run-once date persists when session target changes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Select "Run once" schedule and pick a date
		await page.locator('[data-field="schedKind"]').selectOption("at");
		await page.locator('[data-field="at"]').fill("2026-12-25T12:00");
		await expect(page.locator('[data-field="at"]')).toHaveValue("2026-12-25T12:00");

		// Change another field — session target
		await page.locator('[data-field="target"]').selectOption("isolated");

		// Date must survive the re-render
		await expect(page.locator('[data-field="at"]')).toHaveValue("2026-12-25T12:00");

		expect(pageErrors).toEqual([]);
	});

	test("cron expression persists when model changes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Cron is the default schedule type — enter an expression
		await page.locator('[data-field="cron"]').fill("*/5 * * * *");
		await expect(page.locator('[data-field="cron"]')).toHaveValue("*/5 * * * *");

		// Change execution target to trigger re-render
		await page.locator('[data-field="executionTarget"]').selectOption("host");

		// Expression must survive the re-render
		await expect(page.locator('[data-field="cron"]')).toHaveValue("*/5 * * * *");

		expect(pageErrors).toEqual([]);
	});

	test("an empty schedule is named on Create, and gets the focus", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Fill only name and message, leave cron expression empty
		await page.locator('[data-field="name"]').fill("error-test-job");
		await page.locator('[data-field="message"]').fill("test message");

		const cron = page.locator('[data-field="cron"]');
		await expect(cron).not.toHaveAttribute("aria-invalid", "true");

		// Click Create
		await page.getByRole("button", { name: "Create", exact: true }).click();

		await expect(page.getByText("Enter a cron expression.", { exact: true })).toBeVisible();
		await expect(cron).toHaveAttribute("aria-invalid", "true");
		await expect(cron).toBeFocused();

		expect(pageErrors).toEqual([]);
	});

	test("an empty interval is named on Create, and gets the focus", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Select Every, fill name and message, leave interval empty
		await page.locator('[data-field="schedKind"]').selectOption("every");
		await page.locator('[data-field="name"]').fill("every-error-test");
		await page.locator('[data-field="message"]').fill("test message");

		// Click Create
		await page.getByRole("button", { name: "Create", exact: true }).click();

		const every = page.locator('[data-field="every"]');
		await expect(page.getByText("Enter a number of seconds, 1 or more.", { exact: true })).toBeVisible();
		await expect(every).toHaveAttribute("aria-invalid", "true");
		await expect(every).toBeFocused();

		expect(pageErrors).toEqual([]);
	});

	test("full form creates an every-interval job successfully", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);

		await page.getByRole("button", { name: "Add job", exact: true }).click();

		// Fill all required fields
		await page.locator('[data-field="name"]').fill("e2e-create-every");
		await page.locator('[data-field="schedKind"]').selectOption("every");
		await page.locator('[data-field="every"]').fill("900");
		await page.locator('[data-field="message"]').fill("e2e every job body");

		// Create should succeed
		await page.getByRole("button", { name: "Create", exact: true }).click();

		// Modal should close
		await expect(page.locator('[data-field="name"]')).not.toBeVisible();

		const row = jobRow(page, "e2e-create-every");
		await expect(row).toBeVisible();
		await expect(row).toContainText("Every 15m");

		// Clean up
		await chooseRowAction(page, "e2e-create-every", "Delete");
		await page
			.getByRole("alertdialog", { name: "Delete job 'e2e-create-every'?", exact: true })
			.getByRole("button", { name: "Delete", exact: true })
			.click();
		await expect(row).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("a job is switched off, run, and shows what it has done", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const job = {
			id: "job-1",
			name: "Digest",
			enabled: true,
			schedule: { kind: "cron", expr: "0 9 * * *", tz: "Europe/Paris" },
			payload: { kind: "agentTurn", message: "Sum up", model: "kimi-k3", deliver: true, channel: "team-bot" },
			sandbox: { enabled: true, image: "debian:12" },
			state: { lastStatus: "error" },
		};
		const runs = [
			{ startedAtMs: 1_700_000_000_000, status: "ok", durationMs: 2500, inputTokens: 1200, outputTokens: 80 },
			{ startedAtMs: 1_600_000_000_000, status: "error", durationMs: 40, error: "No model answered." },
		];
		const rpc = await mockRpcs(page, {
			"cron.list": [job],
			"cron.update": { ok: true },
			"cron.run": { ok: true },
			"cron.runs": runs,
		});
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		const row = jobRow(page, "Digest");
		await expect(row).toContainText("0 9 * * * (Europe/Paris)");
		await expect(row).toContainText("Sandbox (debian:12) · kimi-k3 · → team-bot");
		await expect(row.getByText("error", { exact: true })).toBeVisible();

		await row.getByRole("switch", { name: "Enabled", exact: true }).click();
		await expect.poll(() => rpc.params("cron.update")).toEqual([{ id: "job-1", patch: { enabled: false } }]);
		await chooseRowAction(page, "Digest", "Run");
		await expect.poll(() => rpc.params("cron.run")).toEqual([{ id: "job-1", force: true }]);

		await chooseRowAction(page, "Digest", "History");
		const history = page.getByRole("region", { name: "Run history: Digest", exact: true });
		await expect(history.getByRole("listitem")).toHaveCount(2);
		await expect(history.getByRole("listitem").first()).toContainText("2.5s · 1.2K in / 80 out");
		await expect(history.getByRole("listitem").last()).toContainText("No model answered.");
		await history.getByRole("button", { name: "Close", exact: true }).click();
		await expect(history).toHaveCount(0);
		await expect(row.getByRole("button", { name: "Actions for Digest", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("the heartbeat keeps a timezone of the configuration file that is not in its list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/heartbeat");
		await waitForWsConnected(page);
		const hours = { start: "08:00", end: "23:59" };
		await expectRpcOk(page, "heartbeat.update", { active_hours: { ...hours, timezone: "Europe/Madrid" } });
		try {
			await navigateAndWait(page, "/settings/heartbeat");
			await expect(page.getByRole("combobox", { name: "Timezone", exact: true })).toHaveValue("Europe/Madrid");
		} finally {
			await waitForWsConnected(page);
			await expectRpcOk(page, "heartbeat.update", { active_hours: { ...hours, timezone: "local" } });
		}
		expect(pageErrors).toEqual([]);
	});

	test("what is typed while the heartbeat is saving stays", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, { "heartbeat.update": { ok: true } });
		await navigateAndWait(page, "/settings/heartbeat");
		await waitForWsConnected(page);
		const interval = page.getByRole("textbox", { name: "Interval", exact: true });
		await interval.fill("2h");
		// In one go, so that the answer cannot come before the typing.
		await interval.evaluate((input) => {
			input.form.requestSubmit();
			input.value = "3h";
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
		expect(rpc.params("heartbeat.update")).toEqual([expect.objectContaining({ every: "2h" })]);
		await expect(interval).toHaveValue("3h");
		expect(pageErrors).toEqual([]);
	});

	test("the heartbeat saves every field, and an emptied one is cleared", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, { "heartbeat.update": { ok: true } });
		await navigateAndWait(page, "/settings/heartbeat");
		await waitForWsConnected(page);
		await page.getByRole("textbox", { name: "Interval", exact: true }).fill("2h");
		await page.getByRole("textbox", { name: /^Custom prompt/ }).fill("Check the build");
		await page.getByRole("spinbutton", { name: "Max response characters", exact: true }).fill("120");
		await page.getByRole("checkbox", { name: "Deliver to channel", exact: true }).check();
		await page.getByRole("textbox", { name: "Channel account", exact: true }).fill("team-bot");
		await page.getByLabel("Start", { exact: true }).fill("09:30");
		await page.getByLabel("End", { exact: true }).fill("18:00");
		await page.getByRole("combobox", { name: "Timezone", exact: true }).selectOption("Asia/Tokyo");
		await page.getByRole("checkbox", { name: "Enable sandbox", exact: true }).uncheck();
		const save = page.getByRole("button", { name: "Save", exact: true });
		await save.click();
		await expect.poll(() => rpc.params("heartbeat.update").length).toBe(1);
		const saved = {
			enabled: true,
			every: "2h",
			model: null,
			account: null,
			prompt: "Check the build",
			ack_max_chars: 120,
			deliver: true,
			channel: "team-bot",
			to: null,
			active_hours: { start: "09:30", end: "18:00", timezone: "Asia/Tokyo" },
			sandbox_enabled: false,
			sandbox_image: null,
		};
		expect(rpc.params("heartbeat.update")[0]).toEqual(saved);

		await page.getByRole("textbox", { name: "Channel account", exact: true }).fill("");
		await page.getByRole("textbox", { name: "Interval", exact: true }).fill("");
		await expect(save).toBeVisible();
		await save.click();
		await expect.poll(() => rpc.params("heartbeat.update").length).toBe(2);
		expect(rpc.params("heartbeat.update")[1]).toEqual({ ...saved, channel: null, every: "30m" });

		// The switch applies at once, without what is typed and not saved.
		await page.getByRole("textbox", { name: "Channel account", exact: true }).fill("other-bot");
		await page.getByRole("switch", { name: "Enable", exact: true }).click();
		await expect.poll(() => rpc.params("heartbeat.update").length).toBe(3);
		expect(rpc.params("heartbeat.update")[2]).toEqual({ ...saved, channel: null, every: "30m", enabled: false });
		await expect(page.getByRole("textbox", { name: "Channel account", exact: true })).toHaveValue("other-bot");
		await expect(page.getByText("Heartbeat is disabled. Enable it to allow manual runs.")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
