const { expect, test } = require("../base-test");
const { createSession, expectRpcOk, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

async function openFreshChatSession(page) {
	await navigateAndWait(page, "/");
	await waitForWsConnected(page);
	await createSession(page);
	return page.evaluate(() => window.__antre_stores?.sessionStore?.activeSessionKey?.value || "");
}

async function startDocumentToolCall(page, sessionKey, toolCallId, filename) {
	await expect
		.poll(
			async () => {
				await expectRpcOk(page, "system-event", {
					event: "chat",
					payload: {
						sessionKey,
						state: "tool_call_start",
						toolCallId,
						toolName: "send_document",
						arguments: JSON.stringify({ path: `/tmp/${filename}` }),
					},
				});
				return page.locator(`#tool-${toolCallId}`).getByTestId("tool-running").count();
			},
			{ timeout: 10_000 },
		)
		.toBe(1);
}

test.describe("send_document rendering", () => {
	test("renders document card with filename and download link for document_ref", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const sessionKey = await openFreshChatSession(page);

		await startDocumentToolCall(page, sessionKey, "test-doc-call", "report.pdf");

		// Simulate tool_call_end with document_ref result
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey,
				state: "tool_call_end",
				toolCallId: "test-doc-call",
				toolName: "send_document",
				success: true,
				result: {
					document_ref: "media/main/abc123_report.pdf",
					mime_type: "application/pdf",
					filename: "report.pdf",
					size_bytes: 12345,
				},
			},
		});

		// Verify the document card renders
		const docContainer = page.locator(".document-container").filter({ hasText: "report.pdf" });
		await expect(docContainer).toBeVisible({ timeout: 10_000 });
		await expect(docContainer.locator(".document-icon")).toHaveAttribute("data-icon", "file");

		// Verify filename is displayed
		const filenameEl = docContainer.locator(".document-filename");
		await expect(filenameEl).toHaveText("report.pdf");

		// Verify file size is displayed
		const sizeEl = docContainer.locator(".document-size");
		await expect(sizeEl).toHaveText("12.1 kB");

		const downloadLink = docContainer.getByRole("link", { name: "Download", exact: true });
		await expect(downloadLink).toHaveAttribute(
			"href",
			new RegExp(`/api/sessions/${encodeURIComponent(sessionKey)}/media/abc123_report\\.pdf$`),
		);
		await expect(downloadLink).toHaveAttribute("download", "report.pdf");
		await expect(downloadLink).not.toHaveAttribute("target", /.*/);
		await expect(docContainer.getByRole("button", { name: "Open", exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("opens a sent document in the Files pane instead of a new tab", async ({ page, context }) => {
		const pageErrors = watchPageErrors(page);
		const sessionKey = await openFreshChatSession(page);
		await page.route("**/media/md001_notes.md", (route) =>
			route.fulfill({ contentType: "text/markdown", body: "# Sent notes\n\nBody text.\n" }),
		);

		await startDocumentToolCall(page, sessionKey, "test-md-call", "notes.md");
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey,
				state: "tool_call_end",
				toolCallId: "test-md-call",
				toolName: "send_document",
				success: true,
				result: {
					document_ref: "media/main/md001_notes.md",
					mime_type: "text/markdown",
					filename: "notes.md",
					size_bytes: 30,
				},
			},
		});

		const card = page.locator(".document-container").filter({ hasText: "notes.md" });
		const pagesBefore = context.pages().length;
		await card.getByRole("button", { name: "Open", exact: true }).click();
		const viewer = page.getByTestId("file-viewer");
		await expect(viewer.getByRole("heading", { name: "Sent notes", exact: true })).toBeVisible();
		await expect(viewer.getByRole("link", { name: "Download the file", exact: true })).toHaveAttribute(
			"download",
			"notes.md",
		);
		expect(context.pages()).toHaveLength(pagesBefore);

		await viewer.getByRole("button", { name: "Close the file", exact: true }).click();
		await expect(viewer).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("renders document card for zip file with download attribute", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const sessionKey = await openFreshChatSession(page);

		await startDocumentToolCall(page, sessionKey, "test-zip-call", "archive.zip");

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey,
				state: "tool_call_end",
				toolCallId: "test-zip-call",
				toolName: "send_document",
				success: true,
				result: {
					document_ref: "media/main/def456_archive.zip",
					mime_type: "application/zip",
					filename: "archive.zip",
					size_bytes: 5242880,
				},
			},
		});

		const docContainer = page.locator(".document-container").filter({ hasText: "archive.zip" });
		await expect(docContainer).toBeVisible({ timeout: 5_000 });

		const filenameEl = docContainer.locator(".document-filename");
		await expect(filenameEl).toHaveText("archive.zip");
		await expect(docContainer.locator(".document-icon")).toHaveAttribute("data-icon", "archive");

		await expect(docContainer.getByRole("link", { name: "Download", exact: true })).toHaveAttribute(
			"download",
			"archive.zip",
		);
		// Nothing to preview in an archive: the pane says so and offers the download.
		await docContainer.getByRole("button", { name: "Open", exact: true }).click();
		const viewer = page.getByTestId("file-viewer");
		await expect(viewer.getByText("This file cannot be previewed.", { exact: true })).toBeVisible();
		await expect(viewer.getByRole("link", { name: "Download the file", exact: true })).toHaveAttribute(
			"download",
			"archive.zip",
		);

		expect(pageErrors).toEqual([]);
	});

	test("renders document icon appropriate to file type", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const sessionKey = await openFreshChatSession(page);

		await startDocumentToolCall(page, sessionKey, "test-csv-call", "data.csv");

		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey,
				state: "tool_call_end",
				toolCallId: "test-csv-call",
				toolName: "send_document",
				success: true,
				result: {
					document_ref: "media/main/ghi789_data.csv",
					mime_type: "text/csv",
					filename: "data.csv",
					size_bytes: 256,
				},
			},
		});

		const csvDoc = page.locator(".document-container").filter({ hasText: "data.csv" });
		await expect(csvDoc).toBeVisible({ timeout: 10_000 });

		// Document icon should be present
		const iconEl = csvDoc.locator(".document-icon");
		await expect(iconEl).toBeVisible();
		await expect(iconEl).toHaveAttribute("data-icon", "file");

		expect(pageErrors).toEqual([]);
	});
});
