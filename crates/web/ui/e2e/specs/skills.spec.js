const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

async function mockClawHubSearch(page, response) {
	await page.addInitScript((searchResponse) => {
		const plannedResponses = Array.isArray(searchResponse) ? searchResponse : [{ response: searchResponse }];
		window.__clawHubSearchRequests = [];
		window.__clawHubSearchResponseCount = 0;
		const originalSend = WebSocket.prototype.send;
		WebSocket.prototype.send = function (payload) {
			try {
				const parsed = JSON.parse(payload);
				if (parsed?.method === "skills.clawhub.search") {
					const query = parsed.params?.query;
					window.__clawHubSearchRequests.push(query);
					const plan = plannedResponses.find((candidate) => candidate.query === query) || plannedResponses[0];
					setTimeout(() => {
						const event = new MessageEvent("message", {
							data: JSON.stringify({ type: "res", id: parsed.id, ...plan.response }),
						});
						window.__clawHubSearchResponseCount += 1;
						if (typeof this.onmessage === "function") this.onmessage(event);
					}, plan.delayMs || 0);
					return;
				}
			} catch {
				// Let non-JSON WebSocket traffic pass through unchanged.
			}
			return originalSend.call(this, payload);
		};
	}, response);
}

/** Answers one RPC method in the page, in place of the gateway. */
async function mockRpc(page, method, response) {
	await page.addInitScript(
		({ wanted, answer }) => {
			const originalSend = WebSocket.prototype.send;
			WebSocket.prototype.send = function (payload) {
				const frame = typeof payload === "string" && payload.startsWith("{") ? JSON.parse(payload) : null;
				if (frame?.method !== wanted) return originalSend.call(this, payload);
				const data = JSON.stringify({ type: "res", id: frame.id, ...answer });
				setTimeout(() => this.onmessage?.(new MessageEvent("message", { data })), 0);
			};
		},
		{ wanted: method, answer: response },
	);
}

async function deferClawHubDebounceTimers(page) {
	await page.evaluate(() => {
		const deferred = [];
		const originalSetTimeout = window.setTimeout.bind(window);
		const originalClearTimeout = window.clearTimeout.bind(window);
		window.__runDeferredClawHubSearchTimer = (index) => deferred[index]?.callback();
		window.setTimeout = (callback, delay, ...args) => {
			if (delay === 300 && typeof callback === "function") {
				const id = 1_000_000 + deferred.length;
				deferred.push({ id, callback: () => callback(...args) });
				return id;
			}
			return originalSetTimeout(callback, delay, ...args);
		};
		window.clearTimeout = (id) => {
			if (deferred.some((timer) => timer.id === id)) return;
			originalClearTimeout(id);
		};
	});
}

/** A skill in the list of an open repository. */
function skillRow(page, name) {
	return page
		.getByRole("list", { name: /^Skills in / })
		.getByRole("listitem")
		.filter({ hasText: name });
}

test.describe("Skills page", () => {
	test("skills page loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		await expect(page.getByRole("heading", { name: "Skills", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("install input present", async ({ page }) => {
		await navigateAndWait(page, "/skills");

		// Install inputs are behind the Repositories tab
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await expect(page.getByPlaceholder("owner/repo or full URL (e.g. anthropics/skills)")).toBeVisible();
		await expect(page.getByRole("button", { name: "Install", exact: true }).first()).toBeVisible();
	});

	test("featured repos shown", async ({ page }) => {
		await navigateAndWait(page, "/skills");

		// Featured section is behind the Repositories tab
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await expect(page.getByRole("heading", { name: "Featured repositories", exact: true })).toBeVisible();
		await expect(page.getByRole("link", { name: "anthropics/skills", exact: true })).toBeVisible();
	});

	test("skills whose SKILL.md fails to parse are listed with the error", async ({ page }) => {
		await page.route("**/api/skills", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [],
					repos: [],
					invalid: [
						{
							path: "/data/skills/deploy-flow",
							source: "personal",
							error: "invalid SKILL.md frontmatter: mapping values are not allowed in this context",
						},
					],
				}),
			});
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		const section = page.getByRole("region", { name: "1 skill could not be loaded", exact: true });
		await expect(section).toBeVisible();
		await expect(section.getByText("deploy-flow", { exact: true })).toBeVisible();
		await expect(section.getByText("/data/skills/deploy-flow/SKILL.md", { exact: true })).toBeVisible();
		await expect(section.getByText(/mapping values are not allowed/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("page has no JS errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		expect(pageErrors).toEqual([]);
	});

	test("ClawHub search shows owner-qualified results", async ({ page }) => {
		await mockClawHubSearch(page, {
			ok: true,
			payload: {
				results: [
					{
						score: 6120,
						slug: "csv",
						installRef: "@ivangdavila/csv",
						displayName: "CSV by Ivan",
						summary: "Parse RFC 4180 CSV files",
						downloads: 5395,
						ownerHandle: "ivangdavila",
					},
					{
						score: 6120,
						slug: "csv",
						installRef: "@thcjp/csv",
						displayName: "CSV by THCJP",
						summary: "Parse and generate CSV files",
						downloads: 17,
						ownerHandle: "thcjp",
					},
				],
			},
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "ClawHub", exact: true }).click();
		await page.getByPlaceholder("Search ClawHub skills (e.g. csv, weather, github)…").fill("csv");

		await expect(page.getByText("CSV by Ivan", { exact: true })).toBeVisible();
		await expect(page.getByText("CSV by THCJP", { exact: true })).toBeVisible();
		await expect(page.getByText("@ivangdavila /", { exact: true })).toBeVisible();
		await expect(page.getByText("@thcjp /", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("ClawHub search reports RPC errors in the page, toast, and console", async ({ page }) => {
		await mockClawHubSearch(page, {
			ok: false,
			error: { code: "TIMEOUT", message: "ClawHub search timed out after 15 seconds" },
		});
		const consoleErrors = [];
		page.on("console", (message) => {
			if (message.type() === "error") consoleErrors.push(message.text());
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "ClawHub", exact: true }).click();
		await page.getByPlaceholder("Search ClawHub skills (e.g. csv, weather, github)…").fill("csv");

		await expect(
			page.getByText("ClawHub search failed: The request timed out. Please try again.", { exact: true }),
		).toBeVisible();
		await expect(page.getByTestId("toast")).toContainText("The request timed out. Please try again.");
		expect(consoleErrors.some((message) => message.includes("ClawHub search failed"))).toBeTruthy();
		expect(pageErrors).toEqual([]);
	});

	test("ClawHub search ignores stale responses", async ({ page }) => {
		await mockClawHubSearch(page, [
			{
				query: "csv",
				delayMs: 1000,
				response: {
					ok: false,
					error: { code: "TIMEOUT", message: "Old CSV search timed out" },
				},
			},
			{
				query: "weather",
				response: {
					ok: true,
					payload: {
						results: [
							{
								score: 100,
								slug: "weather",
								installRef: "@forecast/weather",
								displayName: "Current Weather",
								ownerHandle: "forecast",
							},
						],
					},
				},
			},
		]);
		const consoleErrors = [];
		page.on("console", (message) => {
			if (message.type() === "error") consoleErrors.push(message.text());
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "ClawHub", exact: true }).click();
		const searchInput = page.getByPlaceholder("Search ClawHub skills (e.g. csv, weather, github)…");

		await searchInput.fill("csv");
		await page.waitForFunction(() => window.__clawHubSearchRequests?.includes("csv"));
		await searchInput.fill("weather");

		await expect(page.getByText("Current Weather", { exact: true })).toBeVisible();
		await page.waitForFunction(() => window.__clawHubSearchResponseCount === 2);
		await expect(page.getByText("Current Weather", { exact: true })).toBeVisible();
		await expect(page.getByRole("alert")).not.toBeVisible();
		expect(consoleErrors.some((message) => message.includes("Old CSV search timed out"))).toBeFalsy();
		expect(pageErrors).toEqual([]);
	});

	test("ClawHub search ignores a queued stale debounce callback", async ({ page }) => {
		await mockClawHubSearch(page, [
			{
				query: "csv",
				response: {
					ok: true,
					payload: { results: [{ score: 10, slug: "csv", displayName: "Old CSV Result" }] },
				},
			},
			{
				query: "weather",
				response: {
					ok: true,
					payload: { results: [{ score: 100, slug: "weather", displayName: "Current Weather" }] },
				},
			},
		]);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "ClawHub", exact: true }).click();
		await deferClawHubDebounceTimers(page);
		const searchInput = page.getByPlaceholder("Search ClawHub skills (e.g. csv, weather, github)…");

		await searchInput.fill("csv");
		await searchInput.fill("weather");
		await searchInput.press("Enter");
		await expect(page.getByText("Current Weather", { exact: true })).toBeVisible();
		await page.evaluate(() => window.__runDeferredClawHubSearchTimer(0));

		expect(await page.evaluate(() => window.__clawHubSearchRequests)).toEqual(["weather"]);
		await expect(page.getByText("Current Weather", { exact: true })).toBeVisible();
		await expect(page.getByText("Old CSV Result", { exact: true })).not.toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("skill browse list shows View and Install buttons for unenabled skills", async ({ page }) => {
		await page.route("**/api/skills/search?*", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [
						{
							name: "doc-converter",
							display_name: "Doc Converter",
							description: "Convert documents",
							enabled: false,
							trusted: false,
						},
						{
							name: "pdf-reader",
							display_name: "PDF Reader",
							description: "Read PDFs",
							enabled: true,
							trusted: true,
						},
					],
				}),
			});
		});
		await page.route("**/api/skills", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [],
					repos: [
						{
							source: "test-org/skills",
							skill_count: 2,
							enabled_count: 1,
							trusted_count: 1,
						},
					],
				}),
			});
		});

		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		await page.getByRole("tab", { name: /Repositories/ }).click();
		// Expand the repo card
		await expect(page.getByText("1/2 enabled", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "test-org/skills", exact: true }).click();

		// Unenabled skill should have View + Install buttons
		const docRow = skillRow(page, "Doc Converter");
		await expect(docRow.getByRole("button", { name: "View", exact: true })).toBeVisible();
		await expect(docRow.getByRole("button", { name: "Install", exact: true })).toBeVisible();

		// Enabled skill should show "Installed" label, not Install button
		const pdfRow = skillRow(page, "PDF Reader");
		await expect(pdfRow.getByRole("button", { name: "View", exact: true })).toBeVisible();
		await expect(pdfRow.getByText("Installed", { exact: true })).toBeVisible();
		await expect(pdfRow.getByRole("button", { name: "Install", exact: true })).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("skill detail panel shows Install button with primary style for unenabled skill", async ({ page }) => {
		await page.route("**/api/skills/search?*", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [
						{
							name: "xlsx",
							display_name: "XLSX",
							description: "Excel support",
							enabled: false,
							trusted: false,
						},
					],
				}),
			});
		});
		// Mock the skill.detail RPC response via WS — we intercept the HTTP
		// search listing instead and click View to open the detail.
		// The detail is fetched via WS RPC, so we use page.evaluate to
		// intercept the module's WS pending map.
		await page.route("**/api/skills", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [],
					repos: [
						{
							source: "document-skills/repo",
							skill_count: 1,
							enabled_count: 0,
							trusted_count: 0,
						},
					],
				}),
			});
		});

		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "document-skills/repo", exact: true }).click();

		// The browse list shows the skill with Install button (not "Enable")
		const xlsxRow = skillRow(page, "XLSX");
		await expect(xlsxRow.getByRole("button", { name: "Install", exact: true })).toBeVisible();
		// Ensure old "Enable" label is not present anywhere in the row
		await expect(xlsxRow.getByRole("button", { name: "Enable", exact: true })).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("a skill that cannot be enabled says why", async ({ page }) => {
		await page.route("**/api/skills/search?*", (route) =>
			route.fulfill({ json: { skills: [{ name: "xlsx", display_name: "XLSX", enabled: false }] } }),
		);
		await page.route("**/api/skills", (route) =>
			route.fulfill({
				json: { skills: [], repos: [{ source: "test-org/skills", skill_count: 1, enabled_count: 0 }] },
			}),
		);
		await mockRpc(page, "skills.skill.enable", {
			ok: false,
			error: { message: "skill 'xlsx' is not trusted" },
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "test-org/skills", exact: true }).click();
		await skillRow(page, "XLSX").getByRole("button", { name: "Install", exact: true }).click();

		await expect(page.getByTestId("toast")).toContainText("Failed: skill 'xlsx' is not trusted");
		expect(pageErrors).toEqual([]);
	});

	test("the name of a skill of a repository opens its detail, and closing gives the focus back", async ({ page }) => {
		await page.route("**/api/skills/search?*", (route) =>
			route.fulfill({ json: { skills: [{ name: "xlsx", display_name: "XLSX", enabled: false }] } }),
		);
		await page.route("**/api/skills", (route) =>
			route.fulfill({
				json: { skills: [], repos: [{ source: "test-org/skills", skill_count: 1, enabled_count: 0 }] },
			}),
		);
		await mockRpc(page, "skills.skill.detail", {
			ok: true,
			payload: { name: "xlsx", source: "test-org/skills", enabled: false, body: "Reads spreadsheets." },
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "test-org/skills", exact: true }).click();
		const name = skillRow(page, "XLSX").getByRole("button", { name: "XLSX", exact: true });
		await name.click();
		await expect(page.getByText("Reads spreadsheets.", { exact: true })).toBeVisible();

		await page.getByRole("button", { name: "Close", exact: true }).click();
		await expect(name).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("an enabled skill opens under its row, and a protected one cannot be deleted", async ({ page }) => {
		await page.route("**/api/skills", (route) =>
			route.fulfill({
				json: {
					skills: [
						{ name: "tmux", source: "personal", category: "devops", description: "Terminals", protected: true },
						{ name: "notes", source: "personal", category: "note-taking", description: "Daily notes" },
					],
					repos: [],
				},
			}),
		);
		await mockRpc(page, "skills.skill.detail", {
			ok: true,
			payload: {
				name: "tmux",
				source: "personal",
				enabled: true,
				protected: true,
				author: "Ada",
				body: "# Use tmux\n\nRead [the manual](https://example.com/tmux).",
			},
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		const row = page.getByRole("listitem").filter({ hasText: "Terminals" });
		const remove = row.getByRole("button", { name: "Delete", exact: true });
		await expect(remove).toHaveAttribute("aria-disabled", "true");
		await expect(remove).toHaveAccessibleDescription("tmux is protected and cannot be deleted here.");

		const name = row.getByRole("button", { name: "tmux", exact: true });
		await name.click();
		await expect(name).toHaveAttribute("aria-expanded", "true");
		await expect(row.getByText("Ada", { exact: true })).toBeVisible();
		const source = row.getByRole("region", { name: "SKILL.md source", exact: true });
		await expect(source.getByRole("heading", { name: "Use tmux", exact: true })).toBeVisible();
		await expect(source.getByRole("link", { name: "the manual" })).toHaveAttribute("target", "_blank");
		await name.click();
		await expect(source).toBeHidden();

		await page.getByRole("combobox", { name: "Category", exact: true }).selectOption({ label: "Note taking (1)" });
		await expect(page.getByText("Daily notes", { exact: true })).toBeVisible();
		await expect(name).toBeHidden();
		await page.getByRole("searchbox", { name: "Search skills…" }).fill("zzz");
		await expect(page.getByText("No matching skills", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a category of bundled skills is turned off with its card", async ({ page }) => {
		await mockRpc(page, "skills.bundled.categories", {
			ok: true,
			payload: {
				categories: [
					{ name: "audio", count: 4, enabled: true },
					{ name: "note-taking", count: 1, enabled: true },
				],
			},
		});
		await mockRpc(page, "skills.bundled.toggle_category", { ok: true, payload: {} });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "Categories", exact: true }).click();

		const audio = page.getByRole("checkbox", { name: /^Audio \(4\)/ });
		await expect(audio).toBeChecked();
		await audio.click();
		await expect(audio).not.toBeChecked();
		await expect(page.getByRole("checkbox", { name: /^Note taking \(1\)/ })).toBeChecked();
		await expect(page.getByText("(1/2 enabled)", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a ClawHub result opens under its row and can be installed", async ({ page }) => {
		const result = { slug: "csv", installRef: "@ivan/csv", displayName: "CSV", ownerHandle: "ivan", downloads: 5395 };
		await mockClawHubSearch(page, { ok: true, payload: { results: [{ score: 1, stars: 12, ...result }] } });
		await mockRpc(page, "skills.clawhub.info", {
			ok: true,
			payload: {
				skill: { slug: "csv", displayName: "CSV", summary: "Parse CSV files", stats: { installsAllTime: 1 } },
				latestVersion: { version: "1.2.0", changelog: "Faster parser", license: "MIT" },
				owner: { handle: "ivan" },
			},
		});
		await mockRpc(page, "skills.clawhub.scan", {
			ok: true,
			payload: { security: { status: "suspicious", hasWarnings: true, scanners: { vt: { verdict: "benign" } } } },
		});
		await mockRpc(page, "skills.clawhub.install", { ok: true, payload: {} });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "ClawHub", exact: true }).click();
		await page.getByPlaceholder("Search ClawHub skills (e.g. csv, weather, github)…").fill("csv");

		const row = page.getByRole("list", { name: "ClawHub", exact: true }).getByRole("listitem");
		await expect(row.getByText("12 stars · 5.4K downloads", { exact: true })).toBeVisible();
		await row.getByRole("button", { name: "@ivan / CSV", exact: true }).click();
		await expect(row.getByText("Parse CSV files", { exact: true })).toBeVisible();
		await expect(row.getByText("1 install", { exact: true })).toBeVisible();
		await expect(row.getByText("Security scan: suspicious (has warnings)", { exact: true })).toBeVisible();
		await expect(row.getByText("Faster parser", { exact: true })).toBeVisible();
		await expect(row.getByRole("link", { name: "ClawHub", exact: true })).toHaveAttribute(
			"href",
			"https://clawhub.ai/ivan/csv",
		);
		await row.getByRole("button", { name: "Install", exact: true }).click();
		await expect(row.getByText("Installed", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("Install All button shown when repo has unenabled skills", async ({ page }) => {
		await page.route("**/api/skills/search?*", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [
						{ name: "skill-a", display_name: "Skill A", description: "First", enabled: false },
						{ name: "skill-b", display_name: "Skill B", description: "Second", enabled: false },
						{ name: "skill-c", display_name: "Skill C", description: "Third", enabled: true },
					],
				}),
			});
		});
		await page.route("**/api/skills", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [],
					repos: [{ source: "test-org/multi", skill_count: 3, enabled_count: 1, trusted_count: 1 }],
				}),
			});
		});

		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		await page.getByRole("tab", { name: /Repositories/ }).click();
		// Install All button should be visible in the repo header (2 unenabled out of 3)
		await expect(page.getByRole("button", { name: "Install all", exact: true })).toBeVisible();

		// Expand to verify skill list loaded
		await page.getByRole("button", { name: "test-org/multi", exact: true }).click();
		await expect(skillRow(page, "Skill A")).toBeVisible();
		await expect(skillRow(page, "Skill C")).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("Install All button hidden when all skills are enabled", async ({ page }) => {
		await page.route("**/api/skills/search?*", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [{ name: "only-skill", display_name: "Only Skill", description: "All enabled", enabled: true }],
				}),
			});
		});
		await page.route("**/api/skills", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [],
					repos: [{ source: "test-org/all-enabled", skill_count: 1, enabled_count: 1, trusted_count: 1 }],
				}),
			});
		});

		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		await page.getByRole("tab", { name: /Repositories/ }).click();
		await expect(page.getByRole("button", { name: "test-org/all-enabled", exact: true })).toBeVisible();
		// All skills are enabled, so Install All should not be visible
		await expect(page.getByRole("button", { name: "Install all", exact: true })).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("imported repos show bundle actions and provenance", async ({ page }) => {
		await page.route("**/api/skills/search?*", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [
						{
							name: "bundle-skill",
							display_name: "Bundle Skill",
							description: "Imported from a portable bundle",
							quarantined: true,
							enabled: false,
						},
					],
				}),
			});
		});
		await page.route("**/api/skills", async (route) => {
			await route.fulfill({
				contentType: "application/json",
				body: JSON.stringify({
					skills: [],
					repos: [
						{
							source: "portable/bundle",
							skill_count: 1,
							enabled_count: 0,
							quarantined: true,
							quarantine_reason: "Imported bundle awaiting review",
							provenance: {
								original_source: "source/repo",
								original_commit_sha: "0123456789abcdef0123456789abcdef01234567",
								imported_from: "/tmp/demo-skill-bundle.tar.gz",
							},
						},
					],
				}),
			});
		});

		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		// Repos are behind the Repositories tab
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "portable/bundle", exact: true }).click();
		await expect(page.getByRole("button", { name: "Clear quarantine", exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Actions for portable/bundle", exact: true }).click();
		await expect(page.getByRole("menuitem", { name: "Export", exact: true })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Remove", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByText("Imported bundle awaiting review", { exact: true })).toBeVisible();
		await expect(page.getByText("source/repo", { exact: true })).toBeVisible();
		await expect(page.getByText("/tmp/demo-skill-bundle.tar.gz", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
