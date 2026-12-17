const { expect, test } = require("../base-test");
const { expectReadableControls, useTheme } = require("../contrast");
const { createSession, expectRpcOk, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

const SETTINGS = [
	"profile",
	"appearance",
	"agents",
	"projects",
	"files",
	"environment",
	"memory",
	"notifications",
	"crons",
	"webhooks",
	"security",
	"vault",
	"ssh",
	"sandboxes",
	"providers",
	"channels",
	"connectors",
	"mcp",
	"skills",
	"hooks",
	"tools",
	"import",
	"voice",
	"logs",
	"config",
];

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
	await expect(page.locator(".document-download-btn")).toBeVisible({ timeout: 10_000 });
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

		test("settings sections", async ({ page }) => {
			test.setTimeout(120_000);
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
