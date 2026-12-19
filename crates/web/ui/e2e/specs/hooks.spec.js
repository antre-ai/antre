const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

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

const editableHook = {
	...brokenHook,
	name: "session-notes",
	description: "Saves the conversation history to the notes of the day, then empties the session",
	events: ["BeforeCompaction", "SessionEnd"],
	source_path: "/data/hooks/session-notes",
	eligible: true,
	missing_files: [],
	broken: null,
	enabled: true,
	body: "# Session notes",
	body_html: "<h1>Session notes</h1>",
	call_count: 3,
	avg_latency_ms: 120,
};

const hookRow = (page, name) =>
	page.getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });

test.describe("Hooks page", () => {
	test("a hook whose script is missing shows as broken with the reason", async ({ page }) => {
		await mockHooksList(page, [brokenHook]);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/hooks");

		await expect(page.getByText("dcg-guard", { exact: true })).toBeVisible();
		await expect(page.getByText("Broken", { exact: true })).toBeVisible();
		await expect(page.getByText(/Script not found: \.\/handler\.sh/)).toBeVisible();
		await expect(page.getByText(/Stopped: command '\.\/handler\.sh' exited 127/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a hook opens from the keyboard and shows what it does and where it is", async ({ page }) => {
		await mockHooksList(page, [editableHook]);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/hooks");

		const hook = hookRow(page, "session-notes");
		const name = hook.getByRole("button", { name: "session-notes", exact: true });
		await expect(hook).toContainText(editableHook.description);
		await expect(name).toHaveAttribute("aria-expanded", "false");
		await name.press("Enter");
		await expect(name).toHaveAttribute("aria-expanded", "true");
		await expect(hook.getByText("BeforeCompaction", { exact: true })).toBeVisible();
		await expect(hook).toContainText("/data/hooks/session-notes");
		await expect(hook.getByRole("heading", { name: "Session notes", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the source of a hook can be changed and the hook turned off", async ({ page }) => {
		await mockHooksList(page, [editableHook]);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/hooks");
		await waitForWsConnected(page);
		await page.evaluate(() => {
			window.hookRequests = [];
			const send = WebSocket.prototype.send;
			WebSocket.prototype.send = function (data) {
				const { id, method, params } = typeof data === "string" ? JSON.parse(data) : {};
				if (!method?.startsWith("hooks.")) return send.call(this, data);
				window.hookRequests.push({ method, params });
				const reply = JSON.stringify({ type: "res", id, ok: true, payload: {} });
				queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: reply })));
			};
		});

		const hook = hookRow(page, "session-notes");
		await hook.getByRole("button", { name: "session-notes", exact: true }).click();
		await expect(hook.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
		await hook.getByRole("tab", { name: "Source", exact: true }).click();
		await hook.getByRole("textbox").fill("# Other notes");
		await hook.getByRole("button", { name: "Save", exact: true }).click();
		await expect(hook.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
		await hook.getByRole("button", { name: "Disable", exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => window.hookRequests))
			.toEqual([
				{ method: "hooks.save", params: { name: "session-notes", content: "# Other notes" } },
				{ method: "hooks.disable", params: { name: "session-notes" } },
			]);
		expect(pageErrors).toEqual([]);
	});
});
