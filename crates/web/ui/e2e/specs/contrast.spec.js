const { expect, test } = require("../base-test");
const { expectReadableControls, useTheme } = require("../contrast");
const { createSession, expectRpcOk, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

const SETTINGS = [
	"profile",
	"appearance",
	"agents",
	"nodes",
	"projects",
	"files",
	"environment",
	"memory",
	"learning",
	"notifications",
	"crons",
	"webhooks",
	"heartbeat",
	"security",
	"devices",
	"vault",
	"ssh",
	"remote-access",
	"network-audit",
	"sandboxes",
	"providers",
	"channels",
	"connectors",
	"mcp",
	"skills",
	"hooks",
	"tools",
	"mods",
	"import",
	"voice",
	"phone",
	"terminal",
	"monitoring",
	"logs",
	"instrumentation",
	"graphql",
	"openai-api",
	"config",
];

const PAGES = ["/projects", "/skills", "/monitoring"];

async function showDocumentCard(page) {
	await navigateAndWait(page, "/");
	await waitForWsConnected(page);
	await createSession(page);
	const sessionKey = await page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
	const event = (payload) =>
		expectRpcOk(page, "system-event", {
			event: "chat",
			payload: { sessionKey, toolCallId: "contrast-doc", toolName: "send_document", ...payload },
		});
	await expect
		.poll(
			async () => {
				await event({ state: "tool_call_start", arguments: JSON.stringify({ path: "/tmp/data.zip" }) });
				return page.locator("#tool-contrast-doc").count();
			},
			{ timeout: 10_000 },
		)
		.toBe(1);
	await event({
		state: "tool_call_end",
		success: true,
		result: {
			document_ref: "media/main/abc_data.zip",
			mime_type: "application/zip",
			filename: "data.zip",
			size_bytes: 2048,
		},
	});
	await expect(page.getByRole("link", { name: "Download" })).toBeVisible({ timeout: 10_000 });
}

for (const theme of ["light", "dark"]) {
	test.describe(`Readable controls (${theme})`, () => {
		test.beforeEach(async ({ page }) => {
			await useTheme(page, theme);
		});

		test("chat with a document card", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await showDocumentCard(page);
			await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
			await expectReadableControls(page, `chat (${theme})`);
			expect(pageErrors).toEqual([]);
		});

		test("notifications", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await navigateAndWait(page, "/chats/main");
			await page.evaluate(() => {
				const { showToast } = window.__antre_modules.ui;
				const action = { label: "Undo", onClick: () => undefined };
				for (const type of ["info", "success", "warning", "error"]) {
					showToast(`A ${type} notification`, type, { action, durationMs: 60_000 });
				}
			});
			await expect(page.getByRole("alert").filter({ hasText: "A error notification" })).toBeVisible();
			await expectReadableControls(page, `notifications (${theme})`);
			expect(pageErrors).toEqual([]);
		});

		test("chat session menu", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			await page.getByRole("button", { name: "Session actions", exact: true }).click();
			await expect(page.getByRole("menu")).toBeVisible();
			await expectReadableControls(page, `session menu (${theme})`);
			expect(pageErrors).toEqual([]);
		});

		test("dialogs", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await navigateAndWait(page, "/settings/files");
			await page.getByRole("button", { name: "New folder", exact: true }).click();
			await expect(page.getByRole("dialog", { name: "New folder" })).toBeVisible();
			await expectReadableControls(page, `new folder dialog (${theme})`);

			await navigateAndWait(page, "/settings/agents");
			await waitForWsConnected(page);
			await page.getByRole("tab", { name: "Coding agents", exact: true }).click();
			await page
				.getByRole("region", { name: "Coding agents", exact: true })
				.getByRole("button", { name: "Add ACP agent", exact: true })
				.click();
			await expect(page.getByRole("dialog", { name: "Add an ACP agent" })).toBeVisible();
			await expectReadableControls(page, `ACP agent dialog (${theme})`);
			expect(pageErrors).toEqual([]);
		});

		test("top-level pages", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			for (const path of PAGES) {
				await navigateAndWait(page, path);
				await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
				await expectReadableControls(page, `${path} (${theme})`);
			}
			expect(pageErrors).toEqual([]);
		});

		test("settings sections", async ({ page }) => {
			test.setTimeout(180_000);
			const pageErrors = watchPageErrors(page);
			for (const section of SETTINGS) {
				await navigateAndWait(page, `/settings/${section}`);
				await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
				await expectReadableControls(page, `settings/${section} (${theme})`);
			}
			expect(pageErrors).toEqual([]);
		});
	});
}
