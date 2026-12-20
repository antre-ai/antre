const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

async function openSandboxTab(page, tabName) {
	await navigateAndWait(page, "/settings/sandboxes");
	const tab = page.getByRole("tab", { name: tabName, exact: true });
	await tab.click();
	await expect(tab).toHaveAttribute("aria-selected", "true");
}

function backendSection(page, heading) {
	return page.getByRole("region", { name: heading, exact: true });
}

test.describe("Remote sandbox backend configuration", () => {
	test.beforeEach(async ({ page }) => {
		// Mock the GET endpoint to simulate no backends configured initially.
		await page.route("**/api/sandbox/remote-backends", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						vercel: { configured: false, runtime: "node24", timeout_ms: 300000, vcpus: 2 },
						daytona: { configured: false, api_url: "https://app.daytona.io/api" },
					}),
				});
			}
			return route.continue();
		});
	});

	test.afterEach(async ({ page }) => {
		await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
	});

	test("remote backends section is visible on sandbox settings page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/sandboxes");

		await expect(page.getByRole("tab", { name: "Vercel", exact: true })).toBeVisible();
		await expect(page.getByRole("tab", { name: "Daytona", exact: true })).toBeVisible();
		await page.getByRole("tab", { name: "Vercel", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Vercel Sandbox", exact: true })).toBeVisible();
		await page.getByRole("tab", { name: "Daytona", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Daytona", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("shows not-configured badges when no credentials are set", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openSandboxTab(page, "Vercel");

		await expect(backendSection(page, "Vercel Sandbox").getByText("Not configured")).toBeVisible();
		await page.getByRole("tab", { name: "Daytona", exact: true }).click();
		await expect(backendSection(page, "Daytona").getByText("Not configured")).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("saving Vercel token shows success message and configured badge", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let savedBody = null;

		await page.route("**/api/sandbox/remote-backends", (route, request) => {
			if (request.method() === "PUT") {
				savedBody = request.postDataJSON();
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						ok: true,
						restart_required: true,
						config_path: "/test/antre.toml",
						config: {
							vercel: { configured: true, runtime: "node24", timeout_ms: 300000, vcpus: 2 },
							daytona: { configured: false, api_url: "https://app.daytona.io/api" },
						},
					}),
				});
			}
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						vercel: { configured: false, runtime: "node24", timeout_ms: 300000, vcpus: 2 },
						daytona: { configured: false, api_url: "https://app.daytona.io/api" },
					}),
				});
			}
			return route.continue();
		});

		await openSandboxTab(page, "Vercel");
		const section = backendSection(page, "Vercel Sandbox");

		// Fill Vercel token
		const tokenInput = section.getByLabel("Vercel token", { exact: true });
		await tokenInput.fill("ver_test_token_12345");
		await section.getByLabel("Project ID", { exact: true }).fill("prj_test_12345");

		// Click save
		const saveBtn = section.getByRole("button", { name: "Save", exact: true });
		await expect(saveBtn).toBeEnabled();
		await saveBtn.click();

		// Verify success message
		await expect(page.getByText("Vercel: settings saved")).toBeVisible({ timeout: 5000 });

		// Verify configured badge appears
		await expect(page.getByText("configured").first()).toBeVisible();

		// Verify the request was sent correctly
		expect(savedBody).not.toBeNull();
		expect(savedBody.backend).toBe("vercel");
		expect(savedBody.config.token).toBe("ver_test_token_12345");
		expect(savedBody.config.project_id).toBe("prj_test_12345");

		expect(pageErrors).toEqual([]);
	});

	test("saving Daytona API key shows success message", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let savedBody = null;

		await page.route("**/api/sandbox/remote-backends", (route, request) => {
			if (request.method() === "PUT") {
				savedBody = request.postDataJSON();
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						ok: true,
						restart_required: true,
						config_path: "/test/antre.toml",
						config: {
							vercel: { configured: false, runtime: "node24", timeout_ms: 300000, vcpus: 2 },
							daytona: { configured: true, api_url: "https://app.daytona.io/api" },
						},
					}),
				});
			}
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						vercel: { configured: false, runtime: "node24", timeout_ms: 300000, vcpus: 2 },
						daytona: { configured: false, api_url: "https://app.daytona.io/api" },
					}),
				});
			}
			return route.continue();
		});

		await openSandboxTab(page, "Daytona");
		const section = backendSection(page, "Daytona");

		// Fill Daytona API key
		const keyInput = section.getByLabel("Daytona API key", { exact: true });
		await keyInput.fill("dyt_test_key_67890");

		// Click save
		const saveBtn = section.getByRole("button", { name: "Save", exact: true });
		await expect(saveBtn).toBeEnabled();
		await saveBtn.click();

		// Verify success message
		await expect(page.getByText("Daytona: settings saved")).toBeVisible({ timeout: 5000 });

		// Verify request
		expect(savedBody).not.toBeNull();
		expect(savedBody.backend).toBe("daytona");
		expect(savedBody.config.api_key).toBe("dyt_test_key_67890");

		expect(pageErrors).toEqual([]);
	});

	test("what is missing is said under its field, and nothing is sent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const sent = [];
		page.on("request", (request) => {
			if (request.method() === "PUT") sent.push(request.url());
		});
		await openSandboxTab(page, "Daytona");
		const daytona = backendSection(page, "Daytona");
		await daytona.getByRole("button", { name: "Save", exact: true }).click();
		const key = daytona.getByLabel("Daytona API key", { exact: true });
		await expect(key).toBeFocused();
		await expect(key).toHaveAccessibleDescription("Enter the Daytona API key.");

		await page.getByRole("tab", { name: "Vercel", exact: true }).click();
		const vercel = backendSection(page, "Vercel Sandbox");
		await vercel.getByRole("button", { name: "Save", exact: true }).click();
		const project = vercel.getByLabel("Project ID", { exact: true });
		await expect(vercel.getByText("Enter the Vercel token.", { exact: true })).toBeVisible();
		await expect(project).toHaveAttribute("required", "");
		await expect(project).toHaveAccessibleDescription(/Enter the ID of the project\.$/);
		expect(sent).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("API error displays error message", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await page.route("**/api/sandbox/remote-backends", (route, request) => {
			if (request.method() === "PUT") {
				return route.fulfill({
					status: 500,
					contentType: "application/json",
					body: JSON.stringify({ code: "save_failed", error: "Permission denied" }),
				});
			}
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						vercel: { configured: false, runtime: "node24", timeout_ms: 300000, vcpus: 2 },
						daytona: { configured: false, api_url: "https://app.daytona.io/api" },
					}),
				});
			}
			return route.continue();
		});

		await openSandboxTab(page, "Vercel");
		const section = backendSection(page, "Vercel Sandbox");

		const tokenInput = section.getByLabel("Vercel token", { exact: true });
		await tokenInput.fill("ver_will_fail");
		await section.getByLabel("Project ID", { exact: true }).fill("prj_will_fail");

		const saveBtn = section.getByRole("button", { name: "Save", exact: true });
		await saveBtn.click();

		// The code has no text of its own: the sentence of the server shows, not the name of a key.
		await expect(section.getByRole("alert")).toContainText("Permission denied");

		expect(pageErrors).toEqual([]);
	});

	test("Vercel project ID and team ID are sent with save", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let savedBody = null;

		await page.route("**/api/sandbox/remote-backends", (route, request) => {
			if (request.method() === "PUT") {
				savedBody = request.postDataJSON();
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						ok: true,
						restart_required: true,
						config_path: "/test/antre.toml",
						config: {
							vercel: {
								configured: true,
								project_id: "prj_123",
								team_id: "team_456",
								runtime: "node24",
								timeout_ms: 300000,
								vcpus: 2,
							},
							daytona: { configured: false, api_url: "https://app.daytona.io/api" },
						},
					}),
				});
			}
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						vercel: { configured: false, runtime: "node24", timeout_ms: 300000, vcpus: 2 },
						daytona: { configured: false, api_url: "https://app.daytona.io/api" },
					}),
				});
			}
			return route.continue();
		});

		await openSandboxTab(page, "Vercel");
		const section = backendSection(page, "Vercel Sandbox");

		// Fill all Vercel fields
		await section.getByLabel("Vercel token", { exact: true }).fill("ver_abc");
		await section.getByLabel("Project ID", { exact: true }).fill("prj_123");
		await section.getByLabel("Team ID (optional)", { exact: true }).fill("team_456");

		await section.getByRole("button", { name: "Save", exact: true }).click();
		await expect(page.getByText("Vercel: settings saved")).toBeVisible({ timeout: 5000 });

		expect(savedBody.config.token).toBe("ver_abc");
		expect(savedBody.config.project_id).toBe("prj_123");
		expect(savedBody.config.team_id).toBe("team_456");

		expect(pageErrors).toEqual([]);
	});
});
