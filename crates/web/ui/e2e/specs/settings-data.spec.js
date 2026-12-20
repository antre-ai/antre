const { expect, test } = require("../base-test");
const { mockRpcs } = require("../account-mocks");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");

test.describe("Settings > Imports > Antre data", () => {
	test("managed Files export is opt-in and passed to the API", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let exportUrl = "";
		await page.route("**/api/data/export?*", async (route) => {
			exportUrl = route.request().url();
			await route.fulfill({
				status: 200,
				contentType: "application/gzip",
				headers: { "content-disposition": 'attachment; filename="backup.tar.gz"' },
				body: "archive",
			});
		});
		await navigateAndWait(page, "/settings/import");

		const includeFiles = page.getByRole("checkbox", { name: "Include the files of the Files page", exact: true });
		await expect(includeFiles).not.toBeChecked();
		await includeFiles.check();
		await page.getByRole("button", { name: "Download the backup (.tar.gz)", exact: true }).click();

		await expect.poll(() => exportUrl).toContain("include_files=true");
		expect(pageErrors).toEqual([]);
	});

	test("changing conflict policy refreshes preview before apply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const previewPolicies = [];
		let appliedPolicy = "";
		await page.route("**/api/data/import/preview?*", async (route) => {
			const policy = new URL(route.request().url()).searchParams.get("conflict") || "";
			previewPolicies.push(policy);
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					manifest: {
						format_version: 1,
						antre_version: `preview-${policy}`,
						created_at: "2026-08-16T00:00:00Z",
						inventory: {
							config_files: [],
							workspace_files: [],
							has_antre_db: false,
							has_memory_db: false,
							session_files: [],
							media_files: [],
							managed_files: { files: ["report.pdf"], directories: [], total_bytes: 3 },
						},
					},
					imported: [],
					skipped: [
						{
							category: "files",
							path: "files/report.pdf",
							action: policy === "overwrite" ? "would overwrite" : "would skip (exists)",
						},
					],
					warnings: [],
				}),
			});
		});
		await page.route("**/api/data/import?*", async (route) => {
			appliedPolicy = new URL(route.request().url()).searchParams.get("conflict") || "";
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					manifest: {
						format_version: 1,
						antre_version: "applied",
						created_at: "2026-08-16T00:00:00Z",
						inventory: {
							config_files: [],
							workspace_files: [],
							has_antre_db: false,
							has_memory_db: false,
							session_files: [],
							media_files: [],
							managed_files: { files: [], directories: [], total_bytes: 0 },
						},
					},
					imported: [],
					skipped: [],
					warnings: [],
				}),
			});
		});

		await navigateAndWait(page, "/settings/import");
		await page.locator('input[type="file"][accept*=".tar.gz"]').setInputFiles({
			name: "backup.tar.gz",
			mimeType: "application/gzip",
			buffer: Buffer.from("archive"),
		});
		await expect(page.getByText("Antre preview-skip", { exact: false })).toBeVisible();
		await page.getByRole("radio", { name: "Replace it", exact: true }).check();
		await expect(page.getByText("Antre preview-overwrite", { exact: false })).toBeVisible();
		await expect(page.getByText("1 will be replaced", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Import the backup", exact: true }).click();
		const question = page.getByRole("alertdialog");
		await expect(question).toContainText("1 file");
		expect(appliedPolicy).toBe("");
		await question.getByRole("button", { name: "Replace and import", exact: true }).click();
		await expect.poll(() => appliedPolicy).toBe("overwrite");
		expect(previewPolicies).toEqual(["skip", "overwrite"]);
		expect(pageErrors).toEqual([]);
	});

	test("counts everything that an import would overwrite, and names it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const here = [
			["config", "antre.toml"],
			["workspace", "MEMORY.md"],
			["files", "files/report.pdf"],
		];
		await page.route("**/api/data/import/preview?*", (route) =>
			route.fulfill({
				json: {
					manifest: {
						format_version: 1,
						antre_version: "preview",
						created_at: "2026-08-16T00:00:00Z",
						inventory: {
							config_files: ["antre.toml"],
							workspace_files: ["MEMORY.md"],
							has_antre_db: true,
							has_memory_db: false,
							session_files: [],
							media_files: [],
							managed_files: { files: ["report.pdf"], directories: [], total_bytes: 3 },
						},
					},
					imported: [],
					skipped: [
						{ category: "database", path: "antre.db", action: "dry-run" },
						...here.map(([category, path]) => ({
							category,
							path,
							action: route.request().url().includes("overwrite") ? "would overwrite" : "would skip (exists)",
						})),
					],
					warnings: [],
				},
			}),
		);
		await navigateAndWait(page, "/settings/import");
		await page.locator('input[type="file"][accept*=".tar.gz"]').setInputFiles({
			name: "backup.tar.gz",
			mimeType: "application/gzip",
			buffer: Buffer.from("archive"),
		});
		await expect(page.getByText("3 will be skipped", { exact: true })).toBeVisible();
		await page.getByRole("radio", { name: "Replace it", exact: true }).check();
		await expect(page.getByText("3 will be replaced", { exact: true })).toBeVisible();
		await page.getByText("Already here (3)", { exact: true }).click();
		for (const [, path] of here) {
			await expect(page.getByRole("listitem").filter({ hasText: path })).toBeVisible();
		}
		await expect(page.getByRole("listitem").filter({ hasText: "antre.db" })).toHaveCount(0);

		await page.getByRole("button", { name: "Import the backup", exact: true }).click();
		await expect(page.getByRole("alertdialog")).toContainText("3 files that are already here will be replaced.");
		expect(pageErrors).toEqual([]);
	});

	test("writes what the import did in the language of the app", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await page.route("**/api/data/import/preview?*", (route) =>
			route.fulfill({
				json: {
					manifest: {
						format_version: 1,
						antre_version: "preview",
						created_at: "2026-08-16T00:00:00Z",
						inventory: {
							config_files: [],
							workspace_files: [],
							has_antre_db: false,
							has_memory_db: false,
							session_files: [],
							media_files: [],
							managed_files: { files: ["report.pdf"], directories: [], total_bytes: 3 },
						},
					},
					imported: [],
					skipped: [{ category: "files", path: "files/report.pdf", action: "would skip (exists)" }],
					warnings: [],
				},
			}),
		);
		await page.route("**/api/data/import?*", (route) =>
			route.fulfill({
				json: {
					manifest: {},
					imported: [{ category: "config", path: "antre.toml", action: "created" }],
					skipped: [{ category: "files", path: "files/report.pdf", action: "skipped (exists)" }],
					warnings: [],
				},
			}),
		);
		await navigateAndWait(page, "/settings/import");
		await page.locator('input[type="file"][accept*=".tar.gz"]').setInputFiles({
			name: "backup.tar.gz",
			mimeType: "application/gzip",
			buffer: Buffer.from("archive"),
		});
		// Nothing is lost when what is here is kept: no question.
		await page.getByRole("button", { name: "Importer la sauvegarde", exact: true }).click();
		const content = page.locator("#pageContent");
		await expect(content).toContainText("antre.toml");
		await expect(content).not.toContainText(/created|skipped/);
		expect(pageErrors).toEqual([]);
	});

	test("an import that the server refuses says why", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let refusal = { status: 413, contentType: "text/plain", body: "length limit exceeded" };
		await page.route("**/api/data/import/preview?*", (route) => route.fulfill(refusal));
		await navigateAndWait(page, "/settings/import");
		const choose = () =>
			page.locator('input[type="file"][accept*=".tar.gz"]').setInputFiles({
				name: "backup.tar.gz",
				mimeType: "application/gzip",
				buffer: Buffer.from("archive"),
			});
		const notice = page.getByRole("alert").filter({ hasText: "The preview failed" });
		await choose();
		await expect(notice).toContainText("length limit exceeded");

		refusal = { status: 400, json: { ok: false, error: "not a backup of Antre" } };
		await page.getByRole("radio", { name: "Replace it", exact: true }).check();
		await expect(notice).toContainText("not a backup of Antre");
		expect(pageErrors).toEqual([]);
	});

	test("delete all sessions keeps every channel the same, and says what could not be done", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// One rule for every channel: main, cron, and all channel sessions are kept,
		// so discord/slack/matrix are spared exactly like telegram — none is counted.
		const kept = [
			{ key: "main" },
			{ key: "cron:daily" },
			{ key: "telegram:bot:42" },
			{ key: "discord:guild:chan" },
			{ key: "slack:team:chan" },
			{ key: "matrix:acct:!room" },
			{ key: "session:bound", channelBinding: '{"channel_type":"slack"}' },
		];
		// More than a page of ordinary sessions, with keys that only look channel-like.
		const others = Array.from({ length: 49 }, (_, index) => ({ key: `session:${index}` }));
		const all = [...kept, ...others];
		let listed = { __error: "the database is locked" };
		let cleared = { __error: "the disk is full" };
		const rpc = await mockRpcs(page, { "sessions.list": () => listed, "sessions.clear_all": () => cleared });
		await navigateAndWait(page, "/settings/import");
		await waitForWsConnected(page);
		const ask = page.getByRole("button", { name: "Delete all sessions", exact: true });
		const failure = page.getByRole("alert");
		const agree = async () => {
			await ask.click();
			const question = page.getByRole("alertdialog", { name: "Delete 49 sessions?", exact: true });
			await question.getByRole("button", { name: "Delete", exact: true }).click();
		};

		await ask.click();
		await expect(failure).toHaveText("Could not delete the sessions: the database is locked");
		listed = kept;
		await ask.click();
		await expect(page.getByText("No session to delete", { exact: true })).toBeVisible();
		await expect(failure).toHaveCount(0);
		expect(rpc.params("sessions.clear_all")).toEqual([]);

		listed = all;
		await agree();
		await expect(failure).toHaveText("Could not delete the sessions: the disk is full");
		cleared = { deleted: 48 };
		await agree();
		await expect(failure).toHaveText("1 session could not be deleted: the logs say why.");
		await expect(page.getByText("48 sessions deleted", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
