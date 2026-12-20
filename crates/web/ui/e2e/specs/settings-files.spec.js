const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors, openSettingsSection } = require("../helpers");
const { chooseRowAction } = require("../row-menu");

function entry(name, kind, options = {}) {
	return {
		name,
		path: options.path || name,
		kind,
		sizeBytes: options.sizeBytes ?? (kind === "file" ? 1 : null),
		modifiedAt: options.modifiedAt || null,
	};
}

function filePathHeader(request) {
	const value = request.headers()["x-antre-file-path"] || "base64url:";
	if (!value.startsWith("base64url:")) throw new Error(`Unexpected Files path header: ${value}`);
	return Buffer.from(value.slice("base64url:".length), "base64url").toString("utf8");
}

async function mockFileRoutes(page, handler) {
	await page.route("**/api/files/**", async (route) => {
		const handled = await handler(route, route.request());
		if (!handled) {
			await route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({ error: "Unexpected files API request" }),
			});
		}
	});
}

async function fulfillEntries(route, path, entries) {
	await route.fulfill({ contentType: "application/json", body: JSON.stringify({ path, entries }) });
}

async function openFiles(page) {
	await navigateAndWait(page, "/settings/files");
	await expect(page.getByRole("heading", { name: "Files", exact: true })).toBeVisible();
}

function refusal(status, code, error) {
	return { status, contentType: "application/json", body: JSON.stringify({ code, error }) };
}

async function firstCellNames(page) {
	return page.getByRole("region", { name: "Files", exact: true }).locator("tbody tr td:first-child").allTextContents();
}

test.describe("Settings > Files", () => {
	test("sorts folders first and navigates with breadcrumbs", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rootEntries = [
			entry("zeta-folder", "directory", { modifiedAt: "2025-02-01T10:00:00Z" }),
			entry("alpha-folder", "directory", { modifiedAt: "2022-02-01T10:00:00Z" }),
			entry("zeta.txt", "file", { sizeBytes: 100, modifiedAt: "2024-02-01T10:00:00Z" }),
			entry("alpha.txt", "file", { sizeBytes: 10, modifiedAt: "2021-02-01T10:00:00Z" }),
			entry("beta.txt", "file", { sizeBytes: 1000, modifiedAt: "2023-02-01T10:00:00Z" }),
		];
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() !== "GET" || new URL(request.url()).pathname !== "/api/files/entries") return false;
			const path = filePathHeader(request);
			if (path === "alpha-folder") {
				await fulfillEntries(route, path, [entry("inside.txt", "file", { path: "alpha-folder/inside.txt" })]);
			} else {
				await fulfillEntries(route, "", rootEntries);
			}
			return true;
		});

		await openFiles(page);
		await expect
			.poll(() => firstCellNames(page))
			.toEqual(["alpha-folder", "zeta-folder", "alpha.txt", "beta.txt", "zeta.txt"]);
		await expect(page.getByRole("columnheader", { name: /^Name/ })).toHaveAttribute("aria-sort", "ascending");

		await page.getByRole("button", { name: /Changed on/ }).click();
		await expect(page.getByRole("columnheader", { name: /Changed on/ })).toHaveAttribute("aria-sort", "descending");
		await expect
			.poll(() => firstCellNames(page))
			.toEqual(["zeta-folder", "alpha-folder", "zeta.txt", "beta.txt", "alpha.txt"]);

		await page.getByRole("button", { name: /Size/ }).click();
		await expect(page.getByRole("columnheader", { name: /Size/ })).toHaveAttribute("aria-sort", "descending");
		await expect
			.poll(() => firstCellNames(page))
			.toEqual(["alpha-folder", "zeta-folder", "beta.txt", "zeta.txt", "alpha.txt"]);

		await page.getByRole("button", { name: "alpha-folder", exact: true }).click();
		await expect(
			page.getByRole("navigation", { name: "Path of the folder" }).getByText("alpha-folder", { exact: true }),
		).toBeVisible();
		await expect(page.getByText("inside.txt", { exact: true })).toBeVisible();
		await page
			.getByRole("navigation", { name: "Path of the folder" })
			.getByRole("button", { name: "Files", exact: true })
			.click();
		await expect(page.getByText("beta.txt", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("uploads files, folder selections, and dropped directory trees with relative paths", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const uploadedPaths = [];
		const createdPaths = [];
		await mockFileRoutes(page, async (route, request) => {
			const pathname = new URL(request.url()).pathname;
			if (request.method() === "GET" && pathname === "/api/files/entries") {
				await fulfillEntries(route, "", []);
				return true;
			}
			if (request.method() === "PUT" && pathname === "/api/files/content") {
				uploadedPaths.push(filePathHeader(request));
				await route.fulfill({ status: 204, body: "" });
				return true;
			}
			if (request.method() === "POST" && pathname === "/api/files/directories") {
				createdPaths.push(request.postDataJSON().path);
				await route.fulfill({ status: 204, body: "" });
				return true;
			}
			return false;
		});

		await openFiles(page);
		await page.getByLabel("Choose the files to upload").setInputFiles({
			name: "plain.txt",
			mimeType: "text/plain",
			buffer: Buffer.from("plain"),
		});
		await expect.poll(() => uploadedPaths).toContain("plain.txt");
		await page.getByLabel("Choose the files to upload").setInputFiles({
			name: "健康-résumé.pdf",
			mimeType: "application/pdf",
			buffer: Buffer.from("pdf"),
		});
		await expect.poll(() => uploadedPaths).toContain("健康-résumé.pdf");

		await page.evaluate(() => {
			const input = document.querySelector('input[aria-label="Choose the folder to upload"]');
			if (!(input instanceof HTMLInputElement)) throw new Error("Folder input not found");
			const file = new File(["nested"], "nested.txt", { type: "text/plain" });
			Object.defineProperty(file, "webkitRelativePath", { value: "selected/deep/nested.txt" });
			const transfer = new DataTransfer();
			transfer.items.add(file);
			Object.defineProperty(input, "files", { configurable: true, value: transfer.files });
			input.dispatchEvent(new Event("change", { bubbles: true }));
		});
		await expect.poll(() => uploadedPaths).toContain("selected/deep/nested.txt");
		await expect.poll(() => createdPaths).toEqual(expect.arrayContaining(["selected", "selected/deep"]));

		await page.getByText("This folder is empty", { exact: true }).evaluate((element) => {
			function fileEntry(name, body) {
				return { isFile: true, isDirectory: false, name, file: (done) => done(new File([body], name)) };
			}
			function directoryEntry(name, batches) {
				return {
					isFile: false,
					isDirectory: true,
					name,
					createReader() {
						let index = 0;
						return { readEntries: (done) => done(batches[index++] || []) };
					},
				};
			}
			const empty = directoryEntry("empty", [[]]);
			const nested = directoryEntry("nested", [[fileEntry("deep.txt", "deep"), empty], []]);
			const root = directoryEntry("dropped", [[fileEntry("root.txt", "root")], [nested], []]);
			const event = new Event("drop", { bubbles: true, cancelable: true });
			Object.defineProperty(event, "dataTransfer", {
				value: { types: ["Files"], items: [{ webkitGetAsEntry: () => root }], files: [] },
			});
			element.dispatchEvent(event);
		});
		await expect
			.poll(() => uploadedPaths)
			.toEqual(expect.arrayContaining(["dropped/root.txt", "dropped/nested/deep.txt"]));
		await expect
			.poll(() => createdPaths)
			.toEqual(expect.arrayContaining(["dropped", "dropped/nested", "dropped/nested/empty"]));
		expect(pageErrors).toEqual([]);
	});

	test("requires explicit confirmation before retrying an upload conflict", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const uploadHeaders = [];
		await mockFileRoutes(page, async (route, request) => {
			const pathname = new URL(request.url()).pathname;
			if (request.method() === "GET" && pathname === "/api/files/entries") {
				await fulfillEntries(route, "", []);
				return true;
			}
			if (request.method() === "PUT" && pathname === "/api/files/content") {
				uploadHeaders.push(request.headers());
				if (uploadHeaders.length === 1) {
					await route.fulfill({
						status: 409,
						contentType: "application/json",
						body: JSON.stringify({ error: "File exists" }),
					});
				} else {
					await route.fulfill({ status: 204, body: "" });
				}
				return true;
			}
			return false;
		});

		await openFiles(page);
		await page.getByLabel("Choose the files to upload").setInputFiles({
			name: "conflict.txt",
			mimeType: "text/plain",
			buffer: Buffer.from("new"),
		});
		const dialog = page.getByRole("alertdialog", { name: "Replace conflict.txt?" });
		await expect(dialog).toBeVisible();
		expect(uploadHeaders).toHaveLength(1);
		await dialog.getByRole("button", { name: "Replace", exact: true }).click();
		await expect.poll(() => uploadHeaders.length).toBe(2);
		expect(uploadHeaders[1]["x-antre-overwrite"]).toBe("true");
		await expect(page.getByTestId("toast").filter({ hasText: "1 file uploaded" })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("asks once about all the files an upload would replace", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const replaced = [];
		await mockFileRoutes(page, async (route, request) => {
			const pathname = new URL(request.url()).pathname;
			if (request.method() === "GET" && pathname === "/api/files/entries") {
				await fulfillEntries(route, "", [entry("a.txt", "file"), entry("b.txt", "file")]);
				return true;
			}
			if (request.method() === "PUT" && pathname === "/api/files/content") {
				const name = filePathHeader(request);
				const isForced = request.headers()["x-antre-overwrite"] === "true";
				if (isForced) replaced.push(name);
				const isTaken = name !== "new.txt" && !isForced;
				await route.fulfill(
					isTaken
						? { status: 409, contentType: "application/json", body: JSON.stringify({ error: "File exists" }) }
						: { status: 204, body: "" },
				);
				return true;
			}
			return false;
		});
		const upload = () =>
			page
				.getByLabel("Choose the files to upload")
				.setInputFiles(
					["a.txt", "b.txt", "new.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("new") })),
				);

		await openFiles(page);
		await upload();
		const question = page.getByRole("alertdialog", { name: "Replace 2 files?", exact: true });
		await expect(question.getByRole("listitem")).toHaveText(["a.txt", "b.txt"]);
		await question.getByRole("button", { name: "Keep the existing files", exact: true }).click();
		await expect(page.getByTestId("toast").filter({ hasText: "1 file uploaded" })).toBeVisible();
		expect(replaced).toEqual([]);

		await upload();
		await question.getByRole("button", { name: "Replace all", exact: true }).click();
		await expect(page.getByTestId("toast").filter({ hasText: "3 files uploaded" })).toBeVisible();
		expect(replaced.sort()).toEqual(["a.txt", "b.txt"]);
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("leaving the page answers no to its questions", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const uploads = [];
		const deletions = [];
		let refuseRename = null;
		const conflict = { status: 409, contentType: "application/json", body: JSON.stringify({ error: "Conflict" }) };
		await mockFileRoutes(page, async (route, request) => {
			const pathname = new URL(request.url()).pathname;
			if (request.method() === "GET" && pathname === "/api/files/entries") {
				await fulfillEntries(route, "", [entry("docs", "directory"), entry("a.txt", "file")]);
				return true;
			}
			if (request.method() === "PUT" && pathname === "/api/files/content") {
				uploads.push(filePathHeader(request));
				await route.fulfill(conflict);
				return true;
			}
			if (request.method() === "POST" && pathname === "/api/files/move") {
				await new Promise((resolve) => {
					refuseRename = resolve;
				});
				await route.fulfill(conflict);
				return true;
			}
			if (request.method() === "DELETE" && pathname === "/api/files/entries") {
				deletions.push(request.postDataJSON());
				await route.fulfill({ status: 204, body: "" });
				return true;
			}
			return false;
		});
		const question = page.getByRole("alertdialog");
		const openFilesFromMenu = async () => {
			await openSettingsSection(page, "files");
			await expect(page.getByRole("heading", { name: "Files", exact: true })).toBeVisible();
		};
		await navigateAndWait(page, "/settings/profile");

		await openFilesFromMenu();
		await chooseRowAction(page, "a.txt", "Delete");
		await expect(question).toBeVisible();
		await page.keyboard.press("Control+k");
		await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("crons");
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/\/settings\/crons$/);
		await expect(question).toHaveCount(0);
		expect(deletions).toEqual([]);

		await openFilesFromMenu();
		await page
			.getByLabel("Choose the files to upload")
			.setInputFiles(
				["a.txt", "b.txt", "c.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("new") })),
			);
		await expect(question).toContainText("already there");
		await page.goBack();
		// The first tab of its category, which the menu opened before it.
		await expect(page).toHaveURL(/\/settings\/projects$/);
		await expect(question).toHaveCount(0);
		expect(uploads.sort()).toEqual(["a.txt", "b.txt", "c.txt"]);

		// The new name turns out to be taken once the page is gone.
		await openFilesFromMenu();
		await chooseRowAction(page, "a.txt", "Rename");
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("textbox").fill("b.txt");
		await dialog.getByRole("button", { name: "Rename", exact: true }).click();
		await expect.poll(() => refuseRename).not.toBeNull();
		await page.goBack();
		await expect(page).toHaveURL(/\/settings\/projects$/);
		const refused = page.waitForResponse("**/api/files/move");
		refuseRename();
		await (await refused).finished();
		await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
		await expect(question).toHaveCount(0);
		expect(deletions).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("creates, renames, moves, recursively deletes, and displays download errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const directoryRequests = [];
		const moveRequests = [];
		const deleteRequests = [];
		await mockFileRoutes(page, async (route, request) => {
			const pathname = new URL(request.url()).pathname;
			if (request.method() === "GET" && pathname === "/api/files/entries") {
				const kept = deleteRequests.some(({ path }) => path === "docs") ? [] : [entry("docs", "directory")];
				await fulfillEntries(route, "", [...kept, entry("report.txt", "file", { sizeBytes: 25 })]);
				return true;
			}
			if (request.method() === "GET" && pathname === "/api/files/content") {
				await route.fulfill({
					status: 500,
					contentType: "application/json",
					body: JSON.stringify({ error: "Download unavailable" }),
				});
				return true;
			}
			if (request.method() === "POST" && pathname === "/api/files/directories") {
				directoryRequests.push(request.postDataJSON());
				await route.fulfill({ status: 204, body: "" });
				return true;
			}
			if (request.method() === "POST" && pathname === "/api/files/move") {
				const body = request.postDataJSON();
				moveRequests.push(body);
				if (body.destination === "archive/report.txt" && !body.overwrite) {
					await route.fulfill({
						status: 409,
						contentType: "application/json",
						body: JSON.stringify({ error: "Destination exists" }),
					});
				} else {
					await route.fulfill({ status: 204, body: "" });
				}
				return true;
			}
			if (request.method() === "DELETE" && pathname === "/api/files/entries") {
				const body = request.postDataJSON();
				deleteRequests.push(body);
				await route.fulfill({ status: 204, body: "" });
				return true;
			}
			return false;
		});

		await openFiles(page);
		await page.getByRole("button", { name: "New folder", exact: true }).click();
		let dialog = page.getByRole("dialog", { name: "New folder" });
		await dialog.getByLabel("Name of the folder").fill("archive");
		await dialog.getByRole("button", { name: "Create", exact: true }).click();
		await expect.poll(() => directoryRequests).toContainEqual({ path: "archive" });

		await chooseRowAction(page, "report.txt", "Rename");
		dialog = page.getByRole("dialog", { name: "Rename report.txt" });
		await dialog.getByLabel("New name").fill("summary.txt");
		await dialog.getByRole("button", { name: "Rename", exact: true }).click();
		await expect
			.poll(() => moveRequests)
			.toContainEqual({ source: "report.txt", destination: "summary.txt", overwrite: false });

		await chooseRowAction(page, "report.txt", "Move");
		dialog = page.getByRole("dialog", { name: "Move report.txt" });
		await dialog.getByLabel("Destination folder", { exact: true }).fill("archive");
		await dialog.getByRole("button", { name: "Move", exact: true }).click();
		const replaceDialog = page.getByRole("alertdialog", { name: "Replace archive/report.txt?" });
		await expect(replaceDialog).toBeVisible();
		await replaceDialog.getByRole("button", { name: "Replace", exact: true }).click();
		await expect
			.poll(() => moveRequests)
			.toContainEqual({
				source: "report.txt",
				destination: "archive/report.txt",
				overwrite: true,
			});

		await chooseRowAction(page, "docs", "Delete");
		const deleteFolder = page.getByRole("alertdialog", { name: "Delete docs?" });
		await expect(deleteFolder).toContainText("The folder and everything in it will be deleted.");
		const confirmFolder = deleteFolder.getByRole("button", { name: "Delete the folder", exact: true });
		await confirmFolder.focus();
		await page.keyboard.press("Enter");
		await expect.poll(() => deleteRequests).toEqual([{ path: "docs", recursive: true }]);
		// The keyboard goes on from the row that took the place of the folder.
		await expect(page.getByRole("row", { name: /report\.txt/ }).locator(":focus")).toHaveCount(1);

		await chooseRowAction(page, "report.txt", "Delete");
		await page
			.getByRole("alertdialog", { name: "Delete report.txt?" })
			.getByRole("button", { name: "Delete the file", exact: true })
			.click();
		await expect.poll(() => deleteRequests).toContainEqual({ path: "report.txt", recursive: false });

		await page.evaluate(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
		await page.getByRole("button", { name: "Download report.txt", exact: true }).click();
		await expect(page.getByRole("alert")).toContainText("Download unavailable");
		expect(pageErrors).toEqual([]);
	});

	test("refuses an oversized buffered download when streaming is unavailable", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockFileRoutes(page, async (route, request) => {
			const pathname = new URL(request.url()).pathname;
			if (request.method() === "GET" && pathname === "/api/files/entries") {
				await fulfillEntries(route, "", [entry("growing.bin", "file", { sizeBytes: 1 })]);
				return true;
			}
			return false;
		});

		await openFiles(page);
		await page.evaluate(() => {
			Object.defineProperty(window, "showSaveFilePicker", { value: undefined });
			const originalFetch = window.fetch.bind(window);
			window.fetch = (input, init) => {
				if (String(input).includes("/api/files/content")) {
					return Promise.resolve(
						new Response("", { status: 200, headers: { "Content-Length": String(65 * 1024 * 1024) } }),
					);
				}
				return originalFetch(input, init);
			};
		});
		const row = page.getByRole("row").filter({ has: page.getByText("growing.bin", { exact: true }) });
		await row.getByRole("button", { name: "Download growing.bin", exact: true }).click();
		await expect(page.getByRole("alert")).toContainText("too big for this browser");
		expect(pageErrors).toEqual([]);
	});

	test("shows the empty state and local path semantics", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() !== "GET") return false;
			await fulfillEntries(route, "", []);
			return true;
		});
		await openFiles(page);
		await expect(page.getByText("This folder is empty", { exact: true })).toBeVisible();
		await expect(page.getByText("Upload files or drop them here.", { exact: true })).toBeVisible();
		await page.getByText("Where are these files?", { exact: true }).click();
		await expect(page.getByText("ANTRE_FILES_DIR", { exact: true })).toBeVisible();
		await expect(page.getByText("/home/sandbox/files", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("shows each file as a card that fits a phone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 800 });
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() !== "GET") return false;
			await fulfillEntries(route, "", [
				entry("a-very-long-filename-for-mobile-layout.txt", "file", { sizeBytes: 9000 }),
				entry("notes.txt", "file", { sizeBytes: 12_000 }),
			]);
			return true;
		});
		await openFiles(page);
		const region = page.getByRole("region", { name: "Files", exact: true });
		await expect(region).toBeVisible();
		const row = region.getByRole("row").filter({ hasText: "a-very-long-filename-for-mobile-layout.txt" });
		await expect(row).toContainText("8.8 kB");
		for (const action of ["Download", "Actions for"]) {
			await expect(row.getByRole("button", { name: new RegExp(`^${action} `) })).toBeInViewport({ ratio: 1 });
		}
		await row.getByRole("button", { name: /^Actions for / }).click();
		for (const action of ["Rename", "Move", "Delete"]) {
			await expect(page.getByRole("menuitem", { name: action, exact: true })).toBeInViewport({ ratio: 1 });
		}
		await page.keyboard.press("Escape");
		expect(await region.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

		const firstNames = () =>
			region
				.getByRole("row")
				.getByText(/\.txt$/)
				.allTextContents();
		await expect.poll(firstNames).toEqual(["a-very-long-filename-for-mobile-layout.txt", "notes.txt"]);
		await page.getByLabel("Sort by", { exact: true }).selectOption({ label: "Largest first" });
		await expect.poll(firstNames).toEqual(["notes.txt", "a-very-long-filename-for-mobile-layout.txt"]);
		expect(pageErrors).toEqual([]);
	});

	test("says that the files could not be loaded, and tries again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let broken = true;
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() !== "GET") return false;
			if (broken) await route.fulfill(refusal(500, "FILES_STORAGE_FAILED", "file storage failed"));
			else await fulfillEntries(route, "", [entry("notes.txt", "file")]);
			return true;
		});
		await openFiles(page);
		const alert = page.getByRole("alert").filter({ hasText: "Could not load the files" });
		await expect(alert).toBeVisible();
		await expect(page.getByText("This folder is empty", { exact: true })).toHaveCount(0);

		broken = false;
		await alert.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(page.getByText("notes.txt", { exact: true })).toBeVisible();
		await expect(alert).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("says in French where to look when the server cannot read the folder", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() !== "GET") return false;
			await route.fulfill(refusal(500, "FILES_STORAGE_FAILED", "file storage failed"));
			return true;
		});
		await navigateAndWait(page, "/settings/files");
		const alert = page.getByRole("alert").filter({ hasText: "journaux" });
		await expect(alert).toBeVisible();
		await expect(alert).not.toContainText("file storage failed");
		expect(pageErrors).toEqual([]);
	});

	test("keeps the dialog open with the reason in French when a folder exists already", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const created = [];
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() === "GET") {
				await fulfillEntries(route, "", [entry("docs", "directory")]);
				return true;
			}
			const { path } = request.postDataJSON();
			created.push(path);
			if (path === "docs") await route.fulfill(refusal(409, "FILES_CONFLICT", "destination already exists: docs"));
			else await route.fulfill({ status: 204, body: "" });
			return true;
		});
		await navigateAndWait(page, "/settings/files");
		await page.getByRole("button", { name: "Nouveau dossier", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Nouveau dossier" });
		const name = dialog.getByLabel("Nom du dossier", { exact: true });
		await name.fill("docs");
		await dialog.getByRole("button", { name: "Créer", exact: true }).click();
		await expect(dialog.getByText("Un élément porte déjà ce nom à cet endroit.", { exact: true })).toBeVisible();
		await expect(name).toHaveValue("docs");

		await name.fill("archives");
		await dialog.getByRole("button", { name: "Créer", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(created).toEqual(["docs", "archives"]);
		expect(pageErrors).toEqual([]);
	});

	test("moves a file to the folder that is opened in the dialog", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const moves = [];
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() === "GET") {
				const path = filePathHeader(request);
				await fulfillEntries(
					route,
					path,
					path ? [] : [entry("archive", "directory"), entry("docs", "directory"), entry("notes.txt", "file")],
				);
				return true;
			}
			moves.push(request.postDataJSON());
			await route.fulfill({ status: 204, body: "" });
			return true;
		});
		await openFiles(page);
		await chooseRowAction(page, "notes.txt", "Move");
		const dialog = page.getByRole("dialog", { name: "Move notes.txt" });
		const submit = dialog.getByRole("button", { name: "Move", exact: true });
		await expect(submit).toBeDisabled();

		await dialog.getByRole("button", { name: "archive", exact: true }).click();
		await expect(dialog.getByLabel("Destination folder", { exact: true })).toHaveValue("archive");
		await submit.click();
		await expect(dialog).toHaveCount(0);
		expect(moves).toEqual([{ source: "notes.txt", destination: "archive/notes.txt", overwrite: false }]);

		await chooseRowAction(page, "docs", "Move");
		await expect(page.getByRole("dialog", { name: "Move docs" }).getByRole("listitem")).toHaveText(["archive"]);
		expect(pageErrors).toEqual([]);
	});

	test("names each file that could not be uploaded, with the reason", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() === "GET") {
				await fulfillEntries(route, "", []);
				return true;
			}
			if (filePathHeader(request) === "big.bin") {
				await route.fulfill(refusal(413, "FILES_TOO_LARGE", "upload exceeds the 1 GiB limit"));
			} else {
				await route.fulfill({ status: 204, body: "" });
			}
			return true;
		});
		await openFiles(page);
		await page
			.getByLabel("Choose the files to upload")
			.setInputFiles(
				["small.txt", "big.bin"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("x") })),
			);
		const alert = page.getByRole("alert").filter({ hasText: "1 item could not be uploaded" });
		await expect(alert).toContainText("big.bin");
		await expect(page.getByTestId("toast").filter({ hasText: "1 file uploaded" })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("says in French that a folder has the name, when only a file could be replaced", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const overwrites = [];
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() === "GET") {
				await fulfillEntries(route, "", [entry("Docs", "directory"), entry("a.txt", "file"), entry("b.txt", "file")]);
				return true;
			}
			const { overwrite } = request.postDataJSON();
			overwrites.push(overwrite);
			if (overwrite) await route.fulfill({ status: 204, body: "" });
			else await route.fulfill(refusal(409, "FILES_CONFLICT", "destination already exists"));
			return true;
		});
		await navigateAndWait(page, "/settings/files");
		await page.getByRole("button", { name: "Actions sur a.txt", exact: true }).click();
		await page.getByRole("menuitem", { name: "Renommer", exact: true }).click();
		const dialog = page.getByRole("dialog");
		const name = dialog.getByRole("textbox");
		const rename = dialog.getByRole("button", { name: "Renommer", exact: true });
		// The disk of a Mac takes "docs" and "Docs" for the same name.
		await name.fill("docs");
		await rename.click();
		await expect(dialog.getByText("Un élément porte déjà ce nom à cet endroit.", { exact: true })).toBeVisible();
		await expect(page.getByRole("alertdialog")).toHaveCount(0);

		await name.fill("b.txt");
		await rename.click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Remplacer", exact: true }).click();
		await expect(dialog).toHaveCount(0);
		expect(overwrites).toEqual([false, false, true]);
		expect(pageErrors).toEqual([]);
	});

	test("says that leaving the page stopped the upload", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const uploads = [];
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() === "GET") {
				await fulfillEntries(route, "", []);
				return true;
			}
			const path = filePathHeader(request);
			uploads.push(path);
			// The others are still on their way when the page is left.
			if (path === "a.txt") await route.fulfill({ status: 204, body: "" });
			return true;
		});
		await openFiles(page);
		const names = ["a.txt", "b.txt", "c.txt", "d.txt"];
		const uploaded = page.waitForResponse((response) => response.request().method() === "PUT");
		await page
			.getByLabel("Choose the files to upload")
			.setInputFiles(names.map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("new") })));
		await uploaded;
		await expect.poll(() => uploads.length).toBeGreaterThan(1);
		await openSettingsSection(page, "profile");
		await expect(page).toHaveURL(/\/settings\/profile$/);

		const toasts = page.getByTestId("toast");
		await expect(toasts.filter({ hasText: "Files uploaded: 1 of 4." })).toBeVisible();
		await expect(toasts.filter({ hasText: /\d files? uploaded/ })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("keeps the actions of a file on one line while the table is narrow", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockFileRoutes(page, async (route, request) => {
			if (request.method() !== "GET") return false;
			await fulfillEntries(route, "", [
				entry("pictures", "directory", { modifiedAt: "2025-02-01T10:00:00Z" }),
				entry("notes.txt", "file", { sizeBytes: 12_000, modifiedAt: "2025-02-01T10:00:00Z" }),
			]);
			return true;
		});
		await openFiles(page);
		const heights = () =>
			page
				.getByRole("region", { name: "Files", exact: true })
				.locator("tbody tr")
				.evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().height)));
		for (const width of [820, 1024, 1100, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			await expect
				.poll(async () => {
					const [folder, file] = await heights();
					return file - folder;
				})
				.toBe(0);
		}
		expect(pageErrors).toEqual([]);
	});
});
