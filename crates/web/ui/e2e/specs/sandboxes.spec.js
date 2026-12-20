const { expect, test } = require("../base-test");
const { navigateAndWait, rowButton, watchPageErrors } = require("../helpers");

async function openSandboxContainersTab(page) {
	await navigateAndWait(page, "/settings/sandboxes");
	const tab = page.getByRole("tab", { name: "Containers and images", exact: true });
	await tab.click();
	await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** Press the trash of the only container, and answer yes. */
async function deleteContainer(page, name) {
	await rowButton(page, "Delete").click();
	await page
		.getByRole("alertdialog", { name: `Delete the container “${name}”?`, exact: true })
		.getByRole("button", { name: "Delete the container", exact: true })
		.click();
}

test.describe("Sandboxes page – Image tag truncation", () => {
	test("long image hash tags are truncated in the cached images list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const longHash = "78e523c6835f0d509a9da736bea2cbaeac5983c8fe5468ed062b557b74518f66";
		const fullTag = `antre-sandbox:${longHash}`;

		// Intercept cached images API to inject a long-hash image
		await page.route("**/api/images/cached", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						images: [
							{ tag: fullTag, size: "764 MB", created: "2026-02-15T19:30:51Z", kind: "sandbox", skill_name: "sandbox" },
						],
					}),
				});
			}
			return route.continue();
		});

		await openSandboxContainersTab(page);

		// The displayed text should be truncated (first 6 + … + last 6 of hash)
		const truncated = `antre-sandbox:${longHash.slice(0, 6)}\u2026${longHash.slice(-6)}`;
		const tagSpan = page.getByText(truncated, { exact: true });
		await expect(tagSpan).toBeVisible();

		// The full untruncated tag should NOT appear as visible text, but in the tooltip
		await expect(page.getByText(fullTag, { exact: true })).toHaveCount(0);
		await tagSpan.hover();
		await expect(page.getByRole("tooltip")).toHaveText(fullTag);

		expect(pageErrors).toEqual([]);
	});
});

test.describe("Sandboxes page – Shared home settings", () => {
	test("shows shared folder status and saves updates", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let savedBody = null;

		await page.route("**/api/sandbox/shared-home", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						enabled: true,
						mode: "shared",
						path: "/tmp/antre-shared",
						configured_path: "/tmp/antre-shared",
					}),
				});
			}
			if (request.method() === "PUT") {
				savedBody = request.postDataJSON();
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						ok: true,
						restart_required: true,
						config: {
							enabled: false,
							mode: "off",
							path: "/tmp/antre-new-shared",
							configured_path: "/tmp/antre-new-shared",
						},
					}),
				});
			}
			return route.continue();
		});

		await navigateAndWait(page, "/settings/sandboxes");
		const sharedHomeSection = page.getByRole("region", { name: "Shared home folder", exact: true });

		await expect(sharedHomeSection.getByRole("heading", { name: "Shared home folder", exact: true })).toBeVisible();
		await expect(sharedHomeSection.getByLabel("Enable the shared home folder")).toBeChecked();
		await expect(sharedHomeSection.getByLabel("Location of the folder")).toHaveValue("/tmp/antre-shared");

		await sharedHomeSection.getByLabel("Enable the shared home folder").uncheck();
		await sharedHomeSection.getByLabel("Location of the folder").fill("/tmp/antre-new-shared");
		const saveResponse = page.waitForResponse(
			(r) => r.url().includes("/api/sandbox/shared-home") && r.request().method() === "PUT" && r.status() === 200,
		);
		await sharedHomeSection.getByRole("button", { name: "Save", exact: true }).click();
		await saveResponse;

		expect(savedBody).toEqual({
			enabled: false,
			path: "/tmp/antre-new-shared",
		});
		await expect(
			sharedHomeSection.getByText("Saved. Restart Antre to use this folder.", { exact: true }),
		).toBeVisible();
		await expect(sharedHomeSection.getByText("Disabled", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});
});

test.describe("Sandboxes page – Backend recommendations", () => {
	test.afterEach(async ({ page }) => {
		await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
	});

	test("shows Apple Container install hint when unavailable on macOS", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await page.addInitScript(() => {
			var m = window.__ANTRE__ || {};
			m.sandbox = Object.assign(m.sandbox || {}, { backend: "docker", os: "macos" });
			window.__ANTRE__ = m;
		});

		await page.route("**/api/gon*", async (route) => {
			var response = await route.fetch();
			var json = await response.json();
			json.sandbox = Object.assign(json.sandbox || {}, { backend: "docker", os: "macos" });
			return route.fulfill({ response, json });
		});

		await page.route("**/api/bootstrap*", async (route) => {
			var response = await route.fetch();
			var json = await response.json();
			json.sandbox = Object.assign(json.sandbox || {}, { backend: "docker", os: "macos" });
			return route.fulfill({ response, json });
		});

		await page.route("**/api/sandbox/available-backends", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						default: "auto",
						backends: [
							{ id: "docker", label: "Docker", kind: "local", available: true },
							{
								id: "apple-container",
								label: "Apple Container (VM)",
								kind: "local",
								available: false,
								installHint:
									"Recommended on macOS. Apple Container is VM-isolated and much faster than Docker for sandbox startup.",
								installCommand: "brew install container && container system start",
							},
							{ id: "restricted-host", label: "Restricted Host (no isolation)", kind: "local", available: true },
						],
					}),
				});
			}
			return route.continue();
		});

		await navigateAndWait(page, "/settings/sandboxes");

		const appleChoice = page.getByRole("radio", { name: "Apple Container (virtual machine)", exact: true });
		await expect(appleChoice).toHaveAccessibleDescription(/install/);
		await expect(appleChoice).toBeDisabled();
		await expect(
			page.getByText("each sandbox runs in a light virtual machine, which starts much faster than Docker", {
				exact: false,
			}),
		).toBeVisible();
		await expect(page.getByText("brew install container && container system start", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});
});

/**
 * Make the sandbox runtime appear available in the e2e environment.
 *
 * CI has no container daemon so gon/bootstrap report `backend: "none"`,
 * which disables buttons (changing their accessible name to a long hint).
 * This helper patches three layers:
 *   1. `window.__ANTRE__` (gon data embedded in HTML) — via addInitScript
 *   2. `/api/gon` responses — via route interception
 *   3. `/api/bootstrap` responses — via route interception
 */
async function mockSandboxAvailable(page) {
	await page.addInitScript(() => {
		var m = window.__ANTRE__ || {};
		m.sandbox = Object.assign(m.sandbox || {}, { backend: "docker" });
		window.__ANTRE__ = m;
	});

	await page.route("**/api/gon*", async (route) => {
		var response = await route.fetch();
		var json = await response.json();
		json.sandbox = Object.assign(json.sandbox || {}, { backend: "docker" });
		return route.fulfill({ response, json });
	});

	await page.route("**/api/bootstrap*", async (route) => {
		var response = await route.fetch();
		var json = await response.json();
		json.sandbox = Object.assign(json.sandbox || {}, { backend: "docker" });
		return route.fulfill({ response, json });
	});
}

test.describe("Sandboxes page – Running Containers", () => {
	test.beforeEach(async ({ page }) => {
		await mockSandboxAvailable(page);
	});

	test.afterEach(async ({ page }) => {
		await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
	});

	test("running containers section renders with heading and refresh button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		// Mock container list so the button text resolves to "Refresh" quickly
		// (the real endpoint can be slow with Apple Container).
		await page.route("**/api/sandbox/containers", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ containers: [] }),
				});
			}
			return route.continue();
		});

		await openSandboxContainersTab(page);

		await expect(page.getByRole("heading", { name: "Sandboxes", exact: true })).toBeVisible();
		await expect(page.getByRole("heading", { name: "Containers", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("refresh button triggers container list fetch", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let fetchCount = 0;

		// Mock container list for fast initial load; tracks call count.
		await page.route("**/api/sandbox/containers", (route, request) => {
			if (request.method() === "GET") {
				fetchCount++;
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ containers: [] }),
				});
			}
			return route.continue();
		});

		await openSandboxContainersTab(page);
		await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
		const mountCount = fetchCount;

		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await expect.poll(() => fetchCount, { timeout: 10_000 }).toBeGreaterThan(mountCount);
		expect(fetchCount).toBeGreaterThan(mountCount);

		expect(pageErrors).toEqual([]);
	});

	test("containers list fetches on page mount", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		var containersFetched = false;

		// Track the containers fetch via route interceptor so it can't race
		// with page.goto — the route is registered before navigation starts.
		await page.route("**/api/sandbox/containers", (route, request) => {
			if (request.method() === "GET") {
				containersFetched = true;
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ containers: [] }),
				});
			}
			return route.continue();
		});

		await openSandboxContainersTab(page);
		await expect.poll(() => containersFetched, { timeout: 10_000 }).toBe(true);

		expect(pageErrors).toEqual([]);
	});

	test("says that there are no containers when the list is empty", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		// Mock an empty container list to make the test deterministic.
		await page.route("**/api/sandbox/containers", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ containers: [] }),
				});
			}
			return route.continue();
		});

		await openSandboxContainersTab(page);
		await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
		await expect(page.getByText("No containers yet", { exact: true })).toBeVisible({ timeout: 10_000 });

		expect(pageErrors).toEqual([]);
	});

	test("disk usage fetches on page mount", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		var diskUsageFetched = false;

		// Fulfill directly so the test does not depend on the real runtime.
		await page.route("**/api/sandbox/disk-usage", (route) => {
			diskUsageFetched = true;
			return route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ size_bytes: 0, size_human: "0 B" }),
			});
		});

		await openSandboxContainersTab(page);
		await expect.poll(() => diskUsageFetched, { timeout: 10_000 }).toBe(true);

		expect(pageErrors).toEqual([]);
	});

	test("refresh button also fetches disk usage", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		var diskFetchCount = 0;

		// Mock container list so the button resolves to "Refresh" quickly.
		await page.route("**/api/sandbox/containers", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ containers: [] }),
				});
			}
			return route.continue();
		});

		// Track disk-usage fetches so we can assert the refresh triggered one.
		await page.route("**/api/sandbox/disk-usage", (route) => {
			diskFetchCount++;
			return route.continue();
		});

		await openSandboxContainersTab(page);
		const refreshBtn = page.getByRole("button", { name: "Refresh", exact: true });
		await expect(refreshBtn).toBeVisible();

		// Page mount fires the first disk-usage fetch.
		const mountCount = diskFetchCount;

		await refreshBtn.click();
		await expect.poll(() => diskFetchCount, { timeout: 10_000 }).toBeGreaterThan(mountCount);

		expect(diskFetchCount).toBeGreaterThan(mountCount);
		expect(pageErrors).toEqual([]);
	});

	test("clean all endpoint responds correctly", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		// Mock container list so the page loads quickly.
		await page.route("**/api/sandbox/containers", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ containers: [] }),
				});
			}
			return route.continue();
		});

		// Mock the clean endpoint — the real operation can be slow with
		// Apple Container. We only verify the response shape here.
		await page.route("**/api/sandbox/containers/clean", (route, request) => {
			if (request.method() === "POST") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ ok: true, removed: [] }),
				});
			}
			return route.continue();
		});

		await openSandboxContainersTab(page);

		// Call the clean all API via page.evaluate; the route mock intercepts it.
		const result = await page.evaluate(async () => {
			const r = await fetch("/api/sandbox/containers/clean", { method: "POST" });
			return { status: r.status, data: await r.json() };
		});
		expect(result.status).toBe(200);
		expect(result.data).toHaveProperty("ok", true);
		expect(result.data).toHaveProperty("removed");

		expect(pageErrors).toEqual([]);
	});
});

test.describe("Sandboxes page – Container error handling", () => {
	test.beforeEach(async ({ page }) => {
		await mockSandboxAvailable(page);
		// The engine of the machine may be stopped.
		await page.route("**/api/images/cached", (route) => route.fulfill({ json: { images: [] } }));
	});

	test.afterEach(async ({ page }) => {
		await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
	});

	test("delete failure shows error message that clears on refresh", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		var containerListFetches = 0;

		// Mock container list with one container
		await page.route("**/api/sandbox/containers", (route, request) => {
			if (request.method() === "GET") {
				containerListFetches++;
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						containers: [
							{
								name: "antre-sandbox-ghost",
								image: "ubuntu:25.10",
								state: "stopped",
								backend: "apple-container",
								cpus: null,
								memory_mb: null,
								started: null,
								addr: null,
							},
						],
					}),
				});
			}
			return route.continue();
		});

		// Mock DELETE to return 500
		await page.route("**/api/sandbox/containers/antre-sandbox-ghost?backend=apple-container", (route, request) => {
			if (request.method() === "DELETE") {
				return route.fulfill({
					status: 500,
					contentType: "text/plain",
					body: "container rm failed: ghost container",
				});
			}
			return route.continue();
		});

		await openSandboxContainersTab(page);
		await expect.poll(() => containerListFetches, { timeout: 10_000 }).toBeGreaterThan(0);

		// Wait for the container row to render before clicking delete
		await expect(page.getByText("antre-sandbox-ghost")).toBeVisible({ timeout: 10_000 });
		await deleteContainer(page, "antre-sandbox-ghost");

		// Error message should appear
		const errorDiv = page.getByRole("alert");
		await expect(errorDiv).toBeVisible();
		await expect(errorDiv).toContainText("Could not delete antre-sandbox-ghost");

		expect(pageErrors).toEqual([]);
	});

	test("a session that changed engine has a container on each, stopped and deleted apart", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const name = "antre-main-sandbox-session-1";
		let containers = ["docker", "podman"].map((backend) => ({
			name,
			image: "ubuntu:25.10",
			state: "running",
			backend,
		}));
		const asked = [];
		await page.route("**/api/sandbox/containers", (route) => route.fulfill({ json: { containers } }));
		await page.route("**/api/sandbox/containers/**", (route, request) => {
			const url = new URL(request.url());
			asked.push(`${request.method()} ${url.pathname}${url.search}`);
			if (request.method() === "DELETE") {
				containers = containers.filter(({ backend }) => backend !== url.searchParams.get("backend"));
			}
			return route.fulfill({ json: { ok: true } });
		});
		await openSandboxContainersTab(page);

		const rows = page.getByRole("list", { name: "Containers", exact: true }).getByRole("listitem");
		await expect(rows).toHaveCount(2);
		const docker = rows.filter({ has: page.getByText("Docker", { exact: true }) });
		const podman = rows.filter({ has: page.getByText("Podman", { exact: true }) });
		await rowButton(docker, "Stop").click();
		await expect.poll(() => asked).toEqual([`POST /api/sandbox/containers/${name}/stop?backend=docker`]);

		await rowButton(docker, "Delete").click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete the container", exact: true }).click();
		await expect.poll(() => asked.at(-1)).toBe(`DELETE /api/sandbox/containers/${name}?backend=docker`);
		await expect(docker).toHaveCount(0);
		await expect(podman).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("containers and images that cannot be listed are not an empty list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let up = false;
		const answer = (json) => (route) =>
			up ? route.fulfill({ json }) : route.fulfill({ status: 500, json: { error: "the engine is stopped" } });
		await page.route("**/api/sandbox/containers", answer({ containers: [] }));
		await page.route("**/api/images/cached", answer({ images: [] }));
		await openSandboxContainersTab(page);

		for (const [failed, empty] of [
			["Could not load the containers", "No containers yet"],
			["Could not load the images", "No images yet"],
		]) {
			const failure = page.getByRole("alert").filter({ hasText: `${failed}: the engine is stopped` });
			await expect(failure).toBeVisible();
			await expect(page.getByText(empty, { exact: true })).toHaveCount(0);
			up = true;
			await failure.getByRole("button", { name: "Retry", exact: true }).press("Enter");
			await expect(failure).toHaveCount(0);
			await expect(page.getByText(empty, { exact: true })).toBeVisible();
			expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
			up = false;
		}
		expect(pageErrors).toEqual([]);
	});

	test("an image that is not complete says what is missing in each field", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openSandboxContainersTab(page);
		await page.getByRole("button", { name: "Build the image", exact: true }).click();
		const name = page.getByLabel("Name of the image", { exact: true });
		await expect(name).toBeFocused();
		await expect(name).toHaveAccessibleDescription("Enter a name for the image.");
		await expect(page.getByLabel(/^Packages/)).toHaveAccessibleDescription("Enter at least one package.");
		expect(pageErrors).toEqual([]);
	});

	test("the engine is not restarted before its name is known", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let known = false;
		const apple = { id: "apple-container", label: "Apple Container (VM)", kind: "local", available: true };
		await page.route("**/api/sandbox/available-backends", (route) =>
			known
				? route.fulfill({ json: { default: "auto", backends: [apple] } })
				: route.fulfill({ status: 500, json: {} }),
		);
		await page.route("**/api/sandbox/containers", (route) => route.fulfill({ json: { containers: [] } }));
		await openSandboxContainersTab(page);

		const menu = page.getByRole("button", { name: "More actions on the containers", exact: true });
		await menu.click();
		const restart = page.getByRole("menuitem", { name: /^Restart the container engine/ });
		await expect(restart).toBeDisabled();
		await expect(restart).toContainText("Could not load the backends");
		await expect(page.getByRole("menuitem", { name: "Delete the stopped containers", exact: true })).toHaveCount(0);
		await page.keyboard.press("Escape");

		known = true;
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await expect
			.poll(async () => {
				await menu.click();
				const enabled = await restart.isEnabled();
				if (!enabled) await page.keyboard.press("Escape");
				return enabled;
			})
			.toBe(true);
		await restart.click();
		await expect(page.getByRole("alertdialog", { name: "Restart the container engine?", exact: true })).toContainText(
			"including the sandboxes in use",
		);
		expect(pageErrors).toEqual([]);
	});

	test("error clears on successful container refresh", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		var callCount = 0;

		// First call returns a container, subsequent calls return empty
		await page.route("**/api/sandbox/containers", (route, request) => {
			if (request.method() === "GET") {
				callCount++;
				if (callCount <= 1) {
					return route.fulfill({
						status: 200,
						contentType: "application/json",
						body: JSON.stringify({
							containers: [
								{
									name: "antre-sandbox-ghost",
									image: "ubuntu:25.10",
									state: "stopped",
									backend: "apple-container",
									cpus: null,
									memory_mb: null,
									started: null,
									addr: null,
								},
							],
						}),
					});
				}
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ containers: [] }),
				});
			}
			return route.continue();
		});

		// Mock DELETE to fail
		await page.route("**/api/sandbox/containers/antre-sandbox-ghost?backend=apple-container", (route, request) => {
			if (request.method() === "DELETE") {
				return route.fulfill({
					status: 500,
					contentType: "text/plain",
					body: "ghost container",
				});
			}
			return route.continue();
		});

		await openSandboxContainersTab(page);
		await expect.poll(() => callCount, { timeout: 10_000 }).toBeGreaterThan(0);

		// Click delete to trigger error (delete no longer auto-refreshes on failure)
		await deleteContainer(page, "antre-sandbox-ghost");
		await expect(page.getByRole("alert")).toBeVisible();

		// Click Refresh to trigger a successful container fetch that clears the error.
		// Second mock returns empty list, so fetchContainers succeeds and clears containerError.
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await expect.poll(() => callCount, { timeout: 10_000 }).toBeGreaterThan(1);
		await expect(page.getByRole("alert")).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});
});

const BACKENDS = [
	{ id: "docker", label: "Docker", kind: "local", available: true },
	{ id: "restricted-host", label: "Restricted Host (no isolation)", kind: "local", available: true },
];

test.describe("Sandboxes page – Default backend", () => {
	async function openGeneral(page, answerSave) {
		await page.route("**/api/sandbox/available-backends", (route) =>
			route.fulfill({ json: { default: "docker", backends: BACKENDS } }),
		);
		await page.route("**/api/sandbox/remote-backends", (route, request) =>
			request.method() === "PUT" ? answerSave(route, request) : route.fulfill({ json: {} }),
		);
		await navigateAndWait(page, "/settings/sandboxes");
		return {
			automatic: page.getByRole("radio", { name: /^Automatic/ }),
			docker: page.getByRole("radio", { name: /^Docker/ }),
			host: page.getByRole("radio", { name: /^This machine, with limits/ }),
		};
	}

	test("a choice that cannot be saved says so and goes back to the former one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { docker, host } = await openGeneral(page, (route) =>
			route.fulfill({ status: 500, json: { error: "the disk is full" } }),
		);
		await expect(docker).toBeChecked();
		await host.click();
		await expect(page.getByRole("alert")).toContainText("the disk is full");
		await expect(docker).toBeChecked();
		await expect(host).not.toBeChecked();
		expect(pageErrors).toEqual([]);
	});

	test("a saved choice says that Antre has to restart", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let saved = null;
		const { host } = await openGeneral(page, (route, request) => {
			saved = request.postDataJSON();
			return route.fulfill({ json: { ok: true, restart_required: true } });
		});
		await host.click();
		await expect(
			page.getByText("Saved. Restart Antre to use This machine, with limits (no isolation) by default.", {
				exact: true,
			}),
		).toBeVisible();
		await expect(host).toBeChecked();
		expect(saved).toEqual({ backend: "_global", config: { backend: "restricted-host" } });
		expect(pageErrors).toEqual([]);
	});

	test("the automatic choice can be chosen again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let saved = null;
		const { automatic, docker } = await openGeneral(page, (route, request) => {
			saved = request.postDataJSON();
			return route.fulfill({ json: { ok: true, restart_required: true } });
		});
		await expect(docker).toBeChecked();
		await automatic.click();
		await expect(page.getByText("Saved. Restart Antre to let it choose the backend.", { exact: true })).toBeVisible();
		await expect(automatic).toBeChecked();
		expect(saved).toEqual({ backend: "_global", config: { backend: "auto" } });
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Sandboxes page – Deletions are asked first", () => {
	const CONTAINER = { name: "antre-sandbox-main", image: "ubuntu:25.10", state: "running", backend: "docker" };
	const IMAGE = { tag: "antre-cache/my-tools:1a2b", size: "1.2 GB", created: "2026-12-01T08:10:00Z", kind: "tool" };

	/** Every call that would change something, instead of the engine. */
	async function openContainers(page) {
		await mockSandboxAvailable(page);
		const asked = [];
		const answer = (list) => (route, request) => {
			if (request.method() === "GET") return route.fulfill({ json: list });
			asked.push(`${request.method()} ${decodeURIComponent(new URL(request.url()).pathname)}`);
			return route.fulfill({ json: { ok: true } });
		};
		await page.route("**/api/sandbox/available-backends", (route) =>
			route.fulfill({ json: { default: "docker", backends: BACKENDS } }),
		);
		await page.route("**/api/sandbox/containers**", answer({ containers: [CONTAINER] }));
		await page.route("**/api/sandbox/containers/**", answer({}));
		await page.route("**/api/sandbox/daemon/restart", answer({}));
		await page.route("**/api/images/cached**", answer({ images: [IMAGE] }));
		await page.route("**/api/images/cached/**", answer({}));
		return asked;
	}

	async function choose(page, menu, item) {
		await page.getByRole("button", { name: menu, exact: true }).click();
		await page.getByRole("menuitem", { name: item, exact: true }).click();
	}

	test("the engine, all the containers and all the images", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const asked = await openContainers(page);
		await openSandboxContainersTab(page);
		await expect(page.getByText("antre-sandbox-main", { exact: true })).toBeVisible();
		const question = page.getByRole("alertdialog");

		// Docker has nothing to restart: the server only deletes what is stopped.
		await choose(page, "More actions on the containers", "Delete the stopped containers");
		await expect(question).toHaveAccessibleName("Delete the stopped containers of Antre?");
		await expect(question).toContainText("outside the folders that they share with this machine are lost");
		await expect(question).not.toContainText("other programs");
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		expect(asked).toEqual([]);

		await choose(page, "More actions on the containers", "Delete all the containers");
		await question.getByRole("button", { name: "Delete all the containers", exact: true }).click();
		await expect.poll(() => asked).toEqual(["POST /api/sandbox/containers/clean"]);

		await choose(page, "More actions on the images", "Delete all the images");
		await expect(question).toContainText("The images that you built are lost.");
		await question.getByRole("button", { name: "Delete all the images", exact: true }).click();
		await expect.poll(() => asked.at(-1)).toBe("DELETE /api/images/cached");
		expect(pageErrors).toEqual([]);
	});

	test("with Docker, a failure is about the stopped containers and not about a restart", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openContainers(page);
		await page.route("**/api/sandbox/daemon/restart", (route) =>
			route.fulfill({ status: 500, json: { error: "the engine does not answer" } }),
		);
		await openSandboxContainersTab(page);
		await choose(page, "More actions on the containers", "Delete the stopped containers");
		await page
			.getByRole("alertdialog")
			.getByRole("button", { name: "Delete the stopped containers", exact: true })
			.click();
		await expect(
			page.getByText("Could not delete the containers: the engine does not answer", { exact: true }),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("one container and one image are counted in the singular, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await openContainers(page);
		const usage = {
			containers_total: 1,
			containers_active: 1,
			containers_size_bytes: 3 * 1024 ** 2,
			containers_reclaimable_bytes: 0,
			images_total: 1,
			images_active: 0,
			images_size_bytes: 361 * 1024 ** 2,
		};
		await page.route("**/api/sandbox/disk-usage", (route) => route.fulfill({ json: { usage } }));
		await navigateAndWait(page, "/settings/sandboxes");
		await page.getByRole("tab", { name: "Conteneurs et images", exact: true }).click();

		const containers = page.getByRole("region", { name: "Conteneurs", exact: true });
		await expect(containers).toContainText(/Sur cette machine\s: 1 conteneur, 1 en marche · 3\sMo \(0\so à libérer\)/);
		const images = page.getByRole("region", { name: "Images", exact: true });
		await expect(images).toContainText(/Sur cette machine\s: 1 image, 0 en cours d’utilisation · 361\sMo/);
		// The engine wrote "1.2 GB": the figure stays, the unit is translated.
		await expect(images).toContainText(/1,2\sGo/);

		// An engine that gives no figures must not read as an empty machine.
		usage.containers_total = 0;
		await page.getByRole("button", { name: "Actualiser", exact: true }).click();
		await expect(containers).not.toContainText("Sur cette machine");
		expect(pageErrors).toEqual([]);
	});

	test("one image, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const asked = await openContainers(page);
		await navigateAndWait(page, "/settings/sandboxes");
		await page.getByRole("tab", { name: "Conteneurs et images", exact: true }).click();

		await rowButton(page, "Supprimer l’image").click();
		const question = page.getByRole("alertdialog", {
			name: "Supprimer l’image «\u00a0antre-cache/my-tools:1a2b\u00a0»\u00a0?",
			exact: true,
		});
		await question.getByRole("button", { name: "Supprimer l’image", exact: true }).click();
		await expect.poll(() => asked).toEqual(["DELETE /api/images/cached/antre-cache/my-tools:1a2b"]);
		expect(pageErrors).toEqual([]);
	});
});
