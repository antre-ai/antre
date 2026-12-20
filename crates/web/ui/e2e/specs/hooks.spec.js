const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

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

	test("the HTML in the documentation of a hook is text, and cannot cover the page", async ({ page }) => {
		const cover = '<div style="position:fixed;inset:0;z-index:9999">covered</div>';
		const hook = {
			...editableHook,
			body: `+++\nname = "session-notes"\n+++\n\n# Session notes\n\n${cover}\n`,
			body_html: `<h1>Session notes</h1>${cover}`,
		};
		await mockHooksList(page, [hook]);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/hooks");

		const row = hookRow(page, hook.name);
		const name = row.getByRole("button", { name: hook.name, exact: true });
		await name.click();
		await expect(row.getByRole("heading", { name: "Session notes", exact: true })).toBeVisible();
		await expect(row).not.toContainText("name =");
		await expect(page.locator('div[style*="fixed"]')).toHaveCount(0);
		await name.click();
		await expect(name).toHaveAttribute("aria-expanded", "false");
		expect(pageErrors).toEqual([]);
	});

	test("the source of a hook can be changed and the hook turned off", async ({ page }) => {
		await mockHooksList(page, [editableHook]);
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, { "hooks.save": {}, "hooks.disable": {} });
		await navigateAndWait(page, "/settings/hooks");

		const hook = hookRow(page, "session-notes");
		await hook.getByRole("button", { name: "session-notes", exact: true }).click();
		await expect(hook.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
		await hook.getByRole("tab", { name: "Source", exact: true }).click();
		await hook.getByRole("textbox").fill("# Other notes");
		await hook.getByRole("button", { name: "Save", exact: true }).click();
		await expect(hook.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
		await hook.getByRole("switch", { name: "session-notes", exact: true }).click();
		await expect
			.poll(() => rpc.calls.filter(({ method }) => method.startsWith("hooks.")))
			.toEqual([
				{ method: "hooks.save", params: { name: "session-notes", content: "# Other notes" } },
				{ method: "hooks.disable", params: { name: "session-notes" } },
			]);
		expect(pageErrors).toEqual([]);
	});

	test("a hook that waits for an approval says why and is approved from its row", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const held = { ...editableHook, source: "project", enabled: false, needs_approval: "new", call_count: 0 };
		await mockHooksList(page, [held]);
		const { params, emit } = await mockRpcs(page, { "hooks.enable": {} });
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/settings/hooks");

		const row = hookRow(page, "session-notes");
		await expect(row.getByText("À approuver", { exact: true })).toBeVisible();
		await expect(row).toContainText("Ce hook est nouveau. Il reste désactivé tant que vous ne l’approuvez pas");
		await expect(row.getByRole("switch")).toHaveCount(0);
		await expect(row.getByRole("button", { name: "session-notes", exact: true })).toHaveAttribute(
			"aria-expanded",
			"false",
		);
		await expect(row.getByText(held.command, { exact: true })).toBeVisible();
		await expect(row.getByText(held.source_path, { exact: true })).toBeVisible();
		await row.getByRole("button", { name: "Approuver et activer", exact: true }).click();
		await expect.poll(() => params("hooks.enable")).toEqual([{ name: "session-notes" }]);
		emit("hooks.status", { hooks: [{ ...held, enabled: true, needs_approval: undefined }] });
		await expect(row.getByRole("switch", { name: "session-notes", exact: true })).toBeChecked();
		await expect(row.getByText("À approuver", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("text being written stays there when the row of its hook is closed", async ({ page }) => {
		await mockHooksList(page, [editableHook, { ...editableHook, name: "other", command: "./other.sh" }]);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/hooks");

		const hook = hookRow(page, "session-notes");
		const name = hook.getByRole("button", { name: "session-notes", exact: true });
		await name.click();
		await hook.getByRole("tab", { name: "Source", exact: true }).click();
		await hook.getByRole("textbox", { name: "Source", exact: true }).fill("# Half a sentence");
		await expect(hook.getByText("Change not saved", { exact: true })).toHaveCount(0);

		await name.click();
		await expect(hook.getByRole("textbox")).toHaveCount(0);
		await expect(hook.getByText("Change not saved", { exact: true })).toBeVisible();
		await expect(hookRow(page, "other").getByText("Change not saved", { exact: true })).toHaveCount(0);

		await name.click();
		await expect(hook.getByRole("textbox", { name: "Source", exact: true })).toHaveValue("# Half a sentence");
		await expect(hook.getByRole("button", { name: "Save", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a hook of a plugin names its origin and has nothing to edit here", async ({ page }) => {
		const plugin = {
			...editableHook,
			name: "plugin:format#1",
			description: "From the Claude Code plugin format",
			source: "plugin",
			source_path: "/data/mods/format",
			body: "Claude Code plugin hook; matcher: `Write|Edit`.",
		};
		await mockHooksList(page, [plugin]);
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/settings/hooks");

		const row = hookRow(page, plugin.name);
		await expect(row.getByText("Vient d’un plugin", { exact: true })).toBeVisible();
		await row.getByRole("button", { name: plugin.name, exact: true }).click();
		await expect(row).toContainText(/Ce hook vient d’un plugin Claude Code\s: voir Paramètres › Mods\./);
		await expect(row.getByText("Write|Edit", { exact: true })).toBeVisible();
		await expect(row.getByRole("tab")).toHaveCount(0);
		await expect(row.getByRole("textbox")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a hook without a file of its own says where to change it, in place of an editor", async ({ page }) => {
		await mockHooksList(page, [{ ...editableHook, name: "notify", source: "config", source_path: "/data/antre.toml" }]);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/hooks");

		const row = hookRow(page, "notify");
		await expect(row.getByText("From antre.toml", { exact: true })).toBeVisible();
		await row.getByRole("button", { name: "notify", exact: true }).click();
		await expect(row).toContainText("This hook is declared in antre.toml: change it there, then reload the hooks.");
		await expect(row.getByRole("tab")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a list of hooks that cannot be read says so and is read again on request", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let answer = { __error: "the gateway is busy" };
		await page.route("**/api/hooks", (route) => route.abort());
		await mockRpcs(page, { "hooks.list": () => answer });
		await navigateAndWait(page, "/settings/hooks");

		const problem = page.locator("#pageContent").getByRole("alert");
		await expect(problem).toContainText("Could not read the list of hooks");
		await expect(page.getByText("No hooks yet", { exact: true })).toHaveCount(0);
		answer = { hooks: [editableHook] };
		await problem.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(hookRow(page, "session-notes")).toBeVisible();
		await expect(problem).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
