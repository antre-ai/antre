const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected, watchPageErrors } = require("../helpers");
const { lateAnswer, mockRpcs } = require("../account-mocks");
const { chooseRowAction, openRowMenu } = require("../row-menu");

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
		await page.getByRole("checkbox", { name: "Send the result to a channel", exact: true }).check();
		await expect(page.getByText("Channel account", { exact: true })).toBeVisible();
		await expect(page.getByText("Chat ID", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("heartbeat inactive state disables run now with info notice", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/heartbeat");

		await expect(page.getByRole("button", { name: "Run now", exact: true })).toBeDisabled();
		await expect(page.getByText("The heartbeat does not run", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("create job button present", async ({ page }) => {
		await navigateAndWait(page, "/settings/crons");

		await expect(page.getByRole("button", { name: "Add a job", exact: true })).toBeVisible();
	});

	test("cron modal exposes model and execution controls", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");
		await expect(page.getByText("Model", { exact: true })).toBeVisible();
		await expect(page.getByText("Where the commands run", { exact: true })).toBeVisible();
		await expect(page.getByText("Sandbox image", { exact: true })).toBeVisible();

		await page.locator('[data-field="executionTarget"]').selectOption("host");
		await expect(page.locator('[data-field="executionTarget"]')).toHaveValue("host");
		// The host uses no image.
		await expect(page.getByText("Sandbox image", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("modal defaults are compatible: systemEvent + main", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		await expect(page.locator('[data-field="payloadKind"]')).toHaveValue("systemEvent");
		await expect(page.locator('[data-field="target"]')).toHaveValue("main");
		expect(pageErrors).toEqual([]);
	});

	test("cron modal clarifies schedule, timezone, and payload copy", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		await expect(page.locator('[data-field="schedKind"] option[value="at"]')).toHaveText("Once");
		await expect(page.locator('[data-field="schedKind"]')).toHaveValue("cron");
		await expect(page.getByText(/Leave empty to use UTC/)).toBeVisible();
		await expect(page.getByText(/Adds this message to the main session, as a system event/)).toBeVisible();
		await expect(page.locator('[data-field="message"]')).toHaveAttribute(
			"placeholder",
			"Message sent to the main session",
		);

		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");
		await expect(page.getByText(/The agent answers the prompt in a session made for the job/)).toBeVisible();
		await expect(page.locator('[data-field="message"]')).toHaveAttribute("placeholder", "Prompt sent to the agent");

		expect(pageErrors).toEqual([]);
	});

	test("auto-sync: switching payload kind updates session target", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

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

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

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

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		// Default: systemEvent — no delivery toggle
		await expect(page.getByText("Send the result to a channel", { exact: true })).not.toBeVisible();

		// Switch to agentTurn — delivery toggle should appear
		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");
		await expect(page.getByText("Send the result to a channel", { exact: true })).toBeVisible();

		// Switch back to systemEvent — delivery toggle should hide
		await page.locator('[data-field="payloadKind"]').selectOption("systemEvent");
		await expect(page.getByText("Send the result to a channel", { exact: true })).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("delivery toggle shows and hides channel fields", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add a job", exact: true }).click();
		await page.locator('[data-field="payloadKind"]').selectOption("agentTurn");

		// Channel fields not visible before checking toggle
		await expect(page.getByText("Channel account", { exact: true })).not.toBeVisible();
		await expect(page.getByText("Chat ID", { exact: true })).not.toBeVisible();

		// Check the delivery toggle
		const toggle = page.getByText("Send the result to a channel", { exact: true });
		await toggle.scrollIntoViewIfNeeded();
		await toggle.click();

		// Channel fields should appear (scroll to make visible)
		const chatIdLabel = page.getByText("Chat ID", { exact: true });
		await chatIdLabel.scrollIntoViewIfNeeded();
		await expect(page.getByText("Channel account", { exact: true })).toBeVisible();
		await expect(chatIdLabel).toBeVisible();

		// Uncheck the toggle
		await toggle.scrollIntoViewIfNeeded();
		await toggle.click();

		// Channel fields should disappear
		await expect(page.getByText("Channel account", { exact: true })).not.toBeVisible();
		await expect(page.getByText("Chat ID", { exact: true })).not.toBeVisible();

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
		await page.getByRole("button", { name: "Add a job", exact: true }).click();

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

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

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

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		// Select "Once" schedule and pick a date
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

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		// Cron is the default schedule type — enter an expression
		await page.locator('[data-field="cron"]').fill("*/5 * * * *");
		await expect(page.locator('[data-field="cron"]')).toHaveValue("*/5 * * * *");

		// Change execution target to trigger re-render
		await page.locator('[data-field="executionTarget"]').selectOption("host");

		// Expression must survive the re-render
		await expect(page.locator('[data-field="cron"]')).toHaveValue("*/5 * * * *");

		expect(pageErrors).toEqual([]);
	});

	test("an empty schedule is named on saving, and gets the focus", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		// Fill only name and message, leave cron expression empty
		await page.locator('[data-field="name"]').fill("error-test-job");
		await page.locator('[data-field="message"]').fill("test message");

		const cron = page.locator('[data-field="cron"]');
		await expect(cron).not.toHaveAttribute("aria-invalid", "true");

		await page.getByRole("button", { name: "Add the job", exact: true }).click();

		await expect(page.getByText("Enter a cron expression.", { exact: true })).toBeVisible();
		await expect(cron).toHaveAttribute("aria-invalid", "true");
		await expect(cron).toBeFocused();

		expect(pageErrors).toEqual([]);
	});

	test("an empty interval is named on saving, and gets the focus", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/crons");

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		// Select Every, fill name and message, leave interval empty
		await page.locator('[data-field="schedKind"]').selectOption("every");
		await page.locator('[data-field="name"]').fill("every-error-test");
		await page.locator('[data-field="message"]').fill("test message");

		await page.getByRole("button", { name: "Add the job", exact: true }).click();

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

		await page.getByRole("button", { name: "Add a job", exact: true }).click();

		// Fill all required fields
		await page.locator('[data-field="name"]').fill("e2e-create-every");
		await page.locator('[data-field="schedKind"]').selectOption("every");
		await page.locator('[data-field="every"]').fill("900");
		await page.locator('[data-field="message"]').fill("e2e every job body");

		// Create should succeed
		await page.getByRole("button", { name: "Add the job", exact: true }).click();

		// Modal should close
		await expect(page.locator('[data-field="name"]')).not.toBeVisible();

		const row = jobRow(page, "e2e-create-every");
		await expect(row).toBeVisible();
		await expect(row).toContainText("Every 15 min");

		// Clean up
		await chooseRowAction(page, "e2e-create-every", "Delete");
		await page
			.getByRole("alertdialog", { name: "Delete the job “e2e-create-every”?", exact: true })
			.getByRole("button", { name: "Delete the job", exact: true })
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
		await expect(row).toContainText("Sandbox (debian:12) · kimi-k3 · Sent to team-bot");
		await expect(row.getByText("Failed", { exact: true })).toBeVisible();

		await row.getByRole("switch", { name: "Digest enabled", exact: true }).click();
		await expect.poll(() => rpc.params("cron.update")).toEqual([{ id: "job-1", patch: { enabled: false } }]);
		await chooseRowAction(page, "Digest", "Run now");
		await expect.poll(() => rpc.params("cron.run")).toEqual([{ id: "job-1", force: true }]);

		await chooseRowAction(page, "Digest", "History");
		const history = page.getByRole("region", { name: "Run history: Digest", exact: true });
		await expect(history.getByRole("listitem")).toHaveCount(2);
		await expect(history.getByRole("listitem").first()).toContainText("2.5s · 1.2K tokens in · 80 tokens out");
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
			await expect(page.getByRole("combobox", { name: "Time zone", exact: true })).toHaveValue("Europe/Madrid");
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
		await page.getByRole("spinbutton", { name: "Maximum characters per reply", exact: true }).fill("120");
		await page.getByRole("checkbox", { name: "Send the result to a channel", exact: true }).check();
		const channel = page.getByRole("combobox", { name: "Channel account", exact: true });
		await channel.fill("team-bot");
		await page.getByRole("textbox", { name: "Chat ID", exact: true }).fill("42");
		await page.getByLabel("Start", { exact: true }).fill("09:30");
		await page.getByLabel("End", { exact: true }).fill("18:00");
		await page.getByRole("combobox", { name: "Time zone", exact: true }).selectOption("Asia/Tokyo");
		await page.getByRole("checkbox", { name: "Use the sandbox", exact: true }).uncheck();
		const save = page.getByRole("button", { name: "Save the settings", exact: true });
		await save.click();
		await expect.poll(() => rpc.params("heartbeat.update").length).toBe(1);
		const saved = {
			every: "2h",
			model: null,
			account: null,
			prompt: "Check the build",
			ack_max_chars: 120,
			deliver: true,
			channel: "team-bot",
			to: "42",
			active_hours: { start: "09:30", end: "18:00", timezone: "Asia/Tokyo" },
			sandbox_enabled: false,
			sandbox_image: null,
		};
		expect(rpc.params("heartbeat.update")[0]).toEqual(saved);

		await channel.fill("");
		await page.getByRole("checkbox", { name: "Send the result to a channel", exact: true }).uncheck();
		await page.getByRole("textbox", { name: "Interval", exact: true }).fill("");
		await expect(save).toBeVisible();
		await save.click();
		await expect.poll(() => rpc.params("heartbeat.update").length).toBe(2);
		const cleared = { ...saved, deliver: false, channel: null, every: "30m" };
		expect(rpc.params("heartbeat.update")[1]).toEqual(cleared);

		// The switch applies at once, and sends nothing else.
		await page.getByRole("checkbox", { name: "Send the result to a channel", exact: true }).check();
		await channel.fill("other-bot");
		await page.getByRole("switch", { name: "Enabled", exact: true }).click();
		await expect.poll(() => rpc.params("heartbeat.update").length).toBe(3);
		expect(rpc.params("heartbeat.update")[2]).toEqual({ enabled: false });
		await expect(channel).toHaveValue("other-bot");
		await expect(page.getByText(/^It is disabled\./)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the heartbeat turned off while it is saving stays off, and keeps what was saved", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const saving = lateAnswer();
		const rpc = await mockRpcs(page, {
			"heartbeat.update": ({ every }) => (every ? saving.answer : { ok: true }),
		});
		await navigateAndWait(page, "/settings/heartbeat");
		await waitForWsConnected(page);
		const interval = page.getByRole("textbox", { name: "Interval", exact: true });
		const active = page.getByRole("switch", { name: "Enabled", exact: true });
		await interval.fill("2h");
		await page.getByRole("button", { name: "Save the settings", exact: true }).click();
		await active.click();
		await expect(active).not.toBeChecked();
		saving.give({ ok: true });
		await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
		const [save, switched] = rpc.params("heartbeat.update");
		expect(save).toMatchObject({ every: "2h" });
		expect(save).not.toHaveProperty("enabled");
		expect(switched).toEqual({ enabled: false });
		await expect(active).not.toBeChecked();
		await expect(interval).toHaveValue("2h");
		expect(pageErrors).toEqual([]);
	});

	test("a heartbeat that runs says so after a change of page, and is not started twice", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const run = lateAnswer();
		const job = {
			id: "__heartbeat__",
			name: "__heartbeat__",
			system: true,
			enabled: true,
			schedule: { kind: "every", every_ms: 1_800_000 },
			payload: { kind: "agentTurn", message: "Check" },
		};
		let runs = [];
		const rpc = await mockRpcs(page, {
			"cron.list": () => [job],
			"heartbeat.status": { promptSource: "config", job },
			"heartbeat.runs": () => runs,
			"heartbeat.run": () => run.answer,
		});
		await navigateAndWait(page, "/settings/heartbeat");
		await waitForWsConnected(page);
		const running = page.getByRole("button", { name: "Running…", exact: true });
		await page.getByRole("button", { name: "Run now", exact: true }).click();
		await expect(running).toBeVisible();
		await page.locator('[data-section="webhooks"]').click();
		await expect(page.getByRole("heading", { name: "Webhooks", exact: true })).toBeVisible();
		await page.locator('[data-section="heartbeat"]').click();
		await expect(running).toBeVisible();
		await running.click({ force: true });
		expect(rpc.params("heartbeat.run")).toHaveLength(1);

		runs = [{ startedAtMs: 1_700_000_000_000, status: "ok", durationMs: 2500 }];
		run.give({ ok: true });
		await expect(page.getByRole("button", { name: "Run now", exact: true })).toBeVisible();
		await expect(page.getByRole("list", { name: "Recent runs", exact: true }).getByRole("listitem")).toHaveCount(1);

		// The clock can start it too.
		job.state = { runningAtMs: 1_700_000_100_000 };
		rpc.emit("providers.accounts.changed");
		await expect(running).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("saving a job keeps what its form does not show", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const hidden = {
			agent_id: "writer",
			timeout_secs: 120,
			active_tools: ["web_search"],
			tool_choice: { type: "auto" },
		};
		const job = {
			id: "job-1",
			name: "Digest",
			enabled: true,
			schedule: { kind: "every", every_ms: 3_600_000, anchor_ms: 1000 },
			payload: { kind: "agentTurn", message: "Sum up", ...hidden, deliver: false },
			sessionTarget: { named: "news" },
			sandbox: { enabled: false, image: "debian:12", autoPruneContainer: false },
		};
		const rpc = await mockRpcs(page, { "cron.list": [job], "cron.update": { ok: true } });
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		const form = page.getByRole("dialog", { name: "Edit the job", exact: true });
		const save = form.getByRole("button", { name: "Save the job", exact: true });
		await chooseRowAction(page, "Digest", "Edit");
		const target = form.getByRole("combobox", { name: "Session", exact: true });
		await expect(target.locator("option:checked")).toHaveText("Session “news”");
		await form.getByRole("textbox", { name: "Name", exact: true }).fill("Morning digest");
		await save.click();
		await expect(form).toHaveCount(0);
		const { id, name, ...rest } = job;
		expect(rpc.params("cron.update")).toEqual([
			{
				id,
				patch: { ...rest, name: "Morning digest", payload: { ...job.payload, accountId: null }, deleteAfterRun: false },
			},
		]);

		// Another kind and back, then another interval.
		await chooseRowAction(page, "Digest", "Edit");
		const kind = form.getByRole("combobox", { name: "What the job does", exact: true });
		await kind.selectOption("systemEvent");
		await expect(target.locator("option:checked")).toHaveText("Main session");
		await kind.selectOption("agentTurn");
		await form.getByRole("spinbutton", { name: "Interval in seconds", exact: true }).fill("7200");
		await save.click();
		await expect(form).toHaveCount(0);
		const { patch } = rpc.params("cron.update")[1];
		expect(patch.payload).toMatchObject(hidden);
		expect(patch.sessionTarget).toEqual({ named: "news" });
		expect(patch.schedule).toEqual({ kind: "every", every_ms: 7_200_000, anchor_ms: 1000 });
		expect(pageErrors).toEqual([]);
	});

	test("a job that runs cannot be started again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const run = lateAnswer();
		const job = (id, name, state) => ({
			id,
			name,
			enabled: true,
			schedule: { kind: "every", every_ms: 60000 },
			payload: { kind: "agentTurn", message: "Sum up" },
			state,
		});
		await mockRpcs(page, {
			"cron.list": [job("job-1", "Digest", {}), job("job-2", "Report", { runningAtMs: 1_700_000_000_000 })],
			"cron.run": () => run.answer,
		});
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		const runIn = (menu) => menu.getByRole("menuitem", { name: "Run now", exact: true });
		// Started by the clock.
		await expect(runIn(await openRowMenu(page, "Report"))).toBeDisabled();
		await page.keyboard.press("Escape");
		await chooseRowAction(page, "Digest", "Run now");
		await expect(jobRow(page, "Digest").getByText("Running", { exact: true })).toBeVisible();
		await expect(runIn(await openRowMenu(page, "Digest"))).toBeDisabled();
		await page.keyboard.press("Escape");
		run.give({ ok: true });
		await expect(jobRow(page, "Digest").getByText("Running", { exact: true })).toHaveCount(0);
		await expect(runIn(await openRowMenu(page, "Digest"))).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});

	test("on a phone, the history of a job opens in sight of the user", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		const names = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];
		const runs = lateAnswer();
		await mockRpcs(page, {
			"cron.list": names.map((name) => ({
				id: name,
				name,
				enabled: true,
				schedule: { kind: "every", every_ms: 60000 },
				payload: { kind: "systemEvent", text: "Hello" },
			})),
			"cron.runs": () => runs.answer,
			"cron.remove": { ok: true },
		});
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		await chooseRowAction(page, "One", "History");
		const history = page.getByRole("region", { name: "Run history: One", exact: true });
		await expect(history).toBeFocused();
		await expect(history.getByRole("heading")).toBeInViewport({ ratio: 1 });
		runs.give(
			Array.from({ length: 12 }, (_, index) => ({
				startedAtMs: 1_700_000_000_000 + index,
				status: "ok",
				durationMs: 1,
			})),
		);
		await expect(history.getByRole("listitem")).toHaveCount(12);
		// Its title goes to the top once there is something under it.
		await expect.poll(async () => (await history.boundingBox()).y).toBeLessThan(300);
		await expect(history.getByRole("heading")).toBeInViewport({ ratio: 1 });

		// The history of a deleted job goes with it.
		await chooseRowAction(page, "One", "Delete");
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete the job", exact: true }).click();
		await expect(history).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a job that cannot run as written is refused, and the field says why", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, {
			"cron.add": {
				__error:
					"invalid cron expression '61 * * * *': 0 61 * * * * *\n  ^\nMinutes must be less than 59. ('61' specified.)",
			},
		});
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		await page.getByRole("button", { name: "Add a job", exact: true }).click();
		const form = page.getByRole("dialog", { name: "Add a job", exact: true });
		const add = form.getByRole("button", { name: "Add the job", exact: true });
		await form.getByRole("textbox", { name: "Name", exact: true }).fill("Digest");
		await form.getByRole("textbox", { name: "Message", exact: true }).fill("Sum up");

		const refused = async (field, text) => {
			await add.click();
			await expect(form.getByText(text, { exact: true })).toBeVisible();
			await expect(field).toHaveAttribute("aria-invalid", "true");
			await expect(field).toBeFocused();
		};
		const type = form.getByRole("combobox", { name: "Schedule", exact: true });
		await type.selectOption("at");
		const date = form.getByLabel("Date and time", { exact: true });
		await date.fill("2020-01-01T08:00");
		await refused(date, "Choose a date and a time in the future.");
		await type.selectOption("cron");
		const cron = form.getByRole("textbox", { name: "Cron expression", exact: true });
		await cron.fill("every day");
		await refused(cron, "Enter five fields separated by spaces, or a word such as @daily.");
		await cron.fill("61 * * * *");
		const zone = form.getByRole("textbox", { name: "Time zone", exact: true });
		await zone.fill("Europe/Pariss");
		await refused(zone, "This time zone does not exist.");
		await zone.fill("Europe/Paris");
		await form.getByRole("combobox", { name: "What the job does", exact: true }).selectOption("agentTurn");
		await form.getByRole("checkbox", { name: "Send the result to a channel", exact: true }).check();
		await refused(form.locator('[data-field="channel"]'), "Choose a channel account.");
		await form.getByRole("checkbox", { name: "Send the result to a channel", exact: true }).uncheck();
		expect(rpc.params("cron.add")).toEqual([]);

		await add.click();
		await expect(form.getByRole("alert")).toHaveText(
			"Could not save the job: invalid cron expression '61 * * * *': 0 61 * * * * *: Minutes must be less than 59. ('61' specified.)",
		);
		expect(rpc.params("cron.add")).toHaveLength(1);
		expect(pageErrors).toEqual([]);
	});

	test("a job with several wrong fields names them all, and each goes once it is filled", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, {});
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		await page.getByRole("button", { name: "Add a job", exact: true }).click();
		const form = page.getByRole("dialog", { name: "Add a job", exact: true });
		await form.getByRole("combobox", { name: "Schedule", exact: true }).selectOption("cron");
		await form.getByRole("textbox", { name: "Time zone", exact: true }).fill("Europe/Pariss");
		await form.getByRole("button", { name: "Add the job", exact: true }).click();

		const name = form.getByRole("textbox", { name: "Name", exact: true });
		await expect(name).toBeFocused();
		const wrong = [
			[name, "Enter a name."],
			[form.getByRole("textbox", { name: "Cron expression", exact: true }), "Enter a cron expression."],
			[form.getByRole("textbox", { name: "Time zone", exact: true }), "This time zone does not exist."],
			[form.getByRole("textbox", { name: "Message", exact: true }), "Enter the message to send."],
		];
		for (const [field, text] of wrong) {
			await expect(field).toHaveAttribute("aria-invalid", "true");
			await expect(form.getByText(text, { exact: true })).toBeVisible();
		}
		await name.fill("Digest");
		await expect(form.getByText("Enter a name.", { exact: true })).toHaveCount(0);
		await expect(form.getByText("Enter the message to send.", { exact: true })).toBeVisible();
		expect(rpc.params("cron.add")).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("what the server refuses on a job is said, and its runs can be asked again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const job = {
			id: "job-1",
			name: "Digest",
			enabled: true,
			schedule: { kind: "every", every_ms: 60000 },
			payload: { kind: "systemEvent", text: "Hello" },
		};
		let locked = true;
		await mockRpcs(page, {
			"cron.list": () => (locked ? { __error: "database is locked" } : [job]),
			"cron.status": { __error: "database is locked" },
			"cron.update": { __error: "job is gone" },
			"cron.run": { __error: "no model" },
			"cron.runs": () => (locked ? { __error: "database is locked" } : []),
		});
		// The page comes with the state of the scheduler, unless the server could not read it.
		await page.addInitScript(() => {
			let injected;
			Object.defineProperty(window, "__ANTRE__", {
				get: () => injected,
				set: (data) => {
					injected = { ...data, cron_status: null };
				},
			});
		});
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		await expect(page.getByText("Could not load the jobs: database is locked", { exact: true })).toBeVisible();
		await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
		// Nobody knows yet whether there are jobs.
		await expect(page.getByText("No cron jobs yet", { exact: true })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Add a job", exact: true })).toHaveCount(1);
		locked = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		const row = jobRow(page, "Digest");
		await row.getByRole("switch", { name: "Digest enabled", exact: true }).click();
		await expect(page.getByText("Could not change “Digest”: job is gone", { exact: true })).toBeVisible();
		await expect(row.getByRole("switch")).toBeChecked();
		await chooseRowAction(page, "Digest", "Run now");
		await expect(page.getByText("Could not run “Digest”: no model", { exact: true })).toBeVisible();

		locked = true;
		await chooseRowAction(page, "Digest", "History");
		const history = page.getByRole("region", { name: "Run history: Digest", exact: true });
		await expect(history.getByText("Could not load the runs: database is locked", { exact: true })).toBeVisible();
		locked = false;
		await history.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(history.getByText("No runs yet", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the heartbeat refuses an interval the server cannot read, and a delivery to nobody", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, { "heartbeat.update": { __error: "disk is full" } });
		await navigateAndWait(page, "/settings/heartbeat");
		await waitForWsConnected(page);
		const save = page.getByRole("button", { name: "Save the settings", exact: true });
		const interval = page.getByRole("textbox", { name: "Interval", exact: true });
		await interval.fill("soon");
		await save.click();
		await expect(page.getByText("Enter a number and a unit, e.g. 90s, 30m or 2h.", { exact: true })).toBeVisible();
		await expect(interval).toBeFocused();
		await page.getByRole("checkbox", { name: "Send the result to a channel", exact: true }).check();
		await save.click();
		await expect(interval).toBeFocused();
		await expect(page.getByText("Choose a channel account.", { exact: true })).toBeVisible();
		await expect(page.getByText("Enter the chat ID.", { exact: true })).toBeVisible();
		await interval.fill("45m");
		await page.getByRole("combobox", { name: "Channel account", exact: true }).fill("team-bot");
		await expect(page.getByText("Choose a channel account.", { exact: true })).toHaveCount(0);
		await save.click();
		await expect(page.getByText("Enter the chat ID.", { exact: true })).toBeVisible();
		expect(rpc.params("heartbeat.update")).toEqual([]);
		await page.getByRole("textbox", { name: "Chat ID", exact: true }).fill("42");
		await save.click();
		await expect(page.getByText("Could not save the heartbeat: disk is full", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("in French, a job and its runs say what they are in words", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockRpcs(page, {
			"cron.list": [
				{
					id: "job-1",
					name: "Résumé",
					enabled: true,
					schedule: { kind: "every", every_ms: 900000 },
					payload: { kind: "agentTurn", message: "Bonjour" },
					state: { lastStatus: "skipped" },
				},
			],
			"cron.runs": [
				{ startedAtMs: 1_600_000_000_000, status: "error", durationMs: 40, error: "boom" },
				{ startedAtMs: 1_700_000_000_000, status: "ok", durationMs: 2500, inputTokens: 1200, outputTokens: 80 },
			],
		});
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		const row = page.getByRole("list", { name: "Tâches planifiées", exact: true }).getByRole("listitem");
		await expect(row.getByText("Ignorée", { exact: true })).toBeVisible();
		await expect(row.getByText("Bac à sable · Modèle par défaut", { exact: true })).toBeVisible();
		await row.getByRole("button", { name: /Résumé$/ }).click();
		await page.getByRole("menuitem", { name: "Historique", exact: true }).click();
		const runs = page.getByRole("region", { name: /^Historique des exécutions/ }).getByRole("listitem");
		// The last one first, whatever the order of the server.
		await expect(runs.first()).toContainText("Réussie");
		await expect(runs.first()).toContainText("1,2\u00a0k tokens en entrée · 80 tokens en sortie");
		await expect(runs.last()).toContainText("Échec");

		await row.getByRole("button", { name: /Résumé$/ }).click();
		await page.getByRole("menuitem", { name: "Supprimer", exact: true }).click();
		const question = page.getByRole("alertdialog", {
			name: "Supprimer la tâche «\u00a0Résumé\u00a0»\u00a0?",
			exact: true,
		});
		await expect(question).toContainText("Elle ne tournera plus, et son historique sera perdu.");
		await expect(question.getByRole("button", { name: "Supprimer la tâche", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Cron jobs in another time zone", () => {
	test.use({ timezoneId: "Europe/Paris" });

	test("a run-once job keeps its hour when it is edited", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const job = {
			id: "job-1",
			name: "Gift",
			enabled: true,
			schedule: { kind: "at", at_ms: Date.UTC(2099, 6, 14, 7, 30, 45) },
			payload: { kind: "systemEvent", text: "Hello" },
			sessionTarget: "main",
		};
		const rpc = await mockRpcs(page, { "cron.list": [job], "cron.update": { ok: true } });
		await navigateAndWait(page, "/settings/crons");
		await waitForWsConnected(page);
		const save = page.getByRole("button", { name: "Save the job", exact: true });
		const date = page.getByLabel("Date and time", { exact: true });
		await chooseRowAction(page, "Gift", "Edit");
		await expect(date).toHaveValue("2099-07-14T09:30");
		await save.click();
		await expect(save).toHaveCount(0);
		await chooseRowAction(page, "Gift", "Edit");
		await date.fill("2099-07-14T10:00");
		await save.click();
		await expect
			.poll(() => rpc.params("cron.update").map(({ patch }) => patch.schedule))
			.toEqual([job.schedule, { kind: "at", at_ms: Date.UTC(2099, 6, 14, 8, 0) }]);
		expect(pageErrors).toEqual([]);
	});
});
