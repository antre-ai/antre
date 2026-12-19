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

/** Keeps the requests of one RPC method waiting until the test answers them, oldest first. */
async function holdRpc(page, method) {
	await page.addInitScript((wanted) => {
		window.__waiting ??= {};
		window.__waiting[wanted] = [];
		const originalSend = WebSocket.prototype.send;
		WebSocket.prototype.send = function (payload) {
			const frame = typeof payload === "string" && payload.startsWith("{") ? JSON.parse(payload) : null;
			if (frame?.method !== wanted) return originalSend.call(this, payload);
			window.__waiting[wanted].push((answer) => {
				const data = JSON.stringify({ type: "res", id: frame.id, ...answer });
				this.onmessage?.(new MessageEvent("message", { data }));
			});
		};
	}, method);
	return {
		count: () => page.evaluate((wanted) => window.__waiting[wanted].length, method),
		answer: async (answer) => {
			await page.waitForFunction((wanted) => window.__waiting[wanted].length > 0, method);
			await page.evaluate(([wanted, sent]) => window.__waiting[wanted].shift()(sent), [method, answer]);
		},
	};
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

		const section = page.getByRole("region", { name: "Could not load 1 skill", exact: true });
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

	test("ClawHub search reports RPC errors in the page and console, and can be tried again", async ({ page }) => {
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

		const failure = page.getByRole("alert").filter({ hasText: "The search on ClawHub failed" });
		await expect(failure.getByText("The request took too long. Try again.", { exact: true })).toBeVisible();
		await expect(page.getByTestId("toast")).toHaveCount(0);
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expect.poll(() => page.evaluate(() => window.__clawHubSearchRequests)).toEqual(["csv", "csv"]);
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

	test("skill browse list shows View and Enable buttons for unenabled skills", async ({ page }) => {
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
		await expect(page.getByText("1 of 2 enabled", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "test-org/skills", exact: true }).click();

		// Unenabled skill should have View + Enable buttons
		const docRow = skillRow(page, "Doc Converter");
		await expect(docRow.getByRole("button", { name: "View", exact: true })).toBeVisible();
		await expect(docRow.getByRole("button", { name: "Enable", exact: true })).toBeVisible();

		// Enabled skill should show "Enabled" label, not Enable button
		const pdfRow = skillRow(page, "PDF Reader");
		await expect(pdfRow.getByRole("button", { name: "View", exact: true })).toBeVisible();
		await expect(pdfRow.getByText("Enabled", { exact: true })).toBeVisible();
		await expect(pdfRow.getByRole("button", { name: "Enable", exact: true })).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("the detail of a skill of a repository enables it, and says it in the list too", async ({ page }) => {
		const asked = [];
		await page.route("**/api/skills/search?*", (route) =>
			route.fulfill({ json: { skills: [{ name: "xlsx", display_name: "XLSX", enabled: asked.length > 0 }] } }),
		);
		await page.route("**/api/skills", (route) =>
			route.fulfill({
				json: { skills: [], repos: [{ source: "document-skills/repo", skill_count: 1, enabled_count: 0 }] },
			}),
		);
		await mockRpc(page, "skills.skill.detail", {
			ok: true,
			payload: { name: "xlsx", source: "document-skills/repo", enabled: false, body: "Reads spreadsheets." },
		});
		await mockRpc(page, "skills.skill.enable", { ok: true, payload: {} });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");

		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "document-skills/repo", exact: true }).click();
		const row = skillRow(page, "XLSX");
		// The skill is already on this machine: there is nothing to install.
		await expect(row.getByRole("button", { name: "Install", exact: true })).toHaveCount(0);
		await row.getByRole("button", { name: "View", exact: true }).click();

		const detail = page.getByRole("region", { name: "xlsx", exact: true });
		await detail.getByRole("button", { name: "Enable", exact: true }).click();
		await expect(detail.getByRole("button", { name: "Disable", exact: true })).toBeVisible();
		await detail.getByRole("button", { name: "Close", exact: true }).click();
		await expect(row.getByText("Enabled", { exact: true })).toBeVisible();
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
			error: { code: "INTERNAL", message: "skill 'xlsx' is not trusted" },
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "test-org/skills", exact: true }).click();
		const row = skillRow(page, "XLSX");
		await row.getByRole("button", { name: "Enable", exact: true }).click();

		await expect(row.getByRole("alert")).toHaveText("Could not enable xlsx: skill 'xlsx' is not trusted");
		await expect(page.getByTestId("toast")).toHaveCount(0);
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
		await expect(row.getByText("Protected", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Actions for tmux", exact: true })).toHaveCount(0);
		await page.getByRole("button", { name: "Actions for notes", exact: true }).click();
		await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");

		const name = row.getByRole("button", { name: "tmux", exact: true });
		await name.click();
		await expect(name).toHaveAttribute("aria-expanded", "true");
		await expect(row.getByText("Ada", { exact: true })).toBeVisible();
		await expect(row.getByText("tmux is protected and cannot be deleted here.", { exact: true })).toBeVisible();
		const source = row.getByRole("region", { name: "SKILL.md source", exact: true });
		await expect(source.getByRole("heading", { name: "Use tmux", exact: true })).toBeVisible();
		await expect(source.getByRole("link", { name: "the manual" })).toHaveAttribute("target", "_blank");
		await name.click();
		await expect(source).toBeHidden();

		await page.getByRole("combobox", { name: "Category", exact: true }).selectOption({ label: "Note taking (1)" });
		await expect(page.getByText("Daily notes", { exact: true })).toBeVisible();
		await expect(name).toBeHidden();
		await page.getByRole("searchbox", { name: "Search skills…" }).fill("zzz");
		await expect(page.getByText("No skills match", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Show all skills", exact: true }).click();
		await expect(name).toBeVisible();
		await expect(page.getByText("Daily notes", { exact: true })).toBeVisible();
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
		await expect(page.getByText("1 of 2 enabled", { exact: true })).toBeVisible();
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
		await expect(row.getByText("Security scan: Suspicious (has warnings)", { exact: true })).toBeVisible();
		await expect(row.getByText("Faster parser", { exact: true })).toBeVisible();
		await expect(row.getByRole("link", { name: "View on ClawHub", exact: true })).toHaveAttribute(
			"href",
			"https://clawhub.ai/ivan/csv",
		);
		await row.getByRole("button", { name: "Install", exact: true }).click();
		await expect(row.getByText("Installed", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("Enable all button shown when repo has unenabled skills", async ({ page }) => {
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
		// The button is in the head of the repository (2 unenabled out of 3)
		await expect(page.getByRole("button", { name: "Enable all", exact: true })).toBeVisible();

		// Expand to verify skill list loaded
		await page.getByRole("button", { name: "test-org/multi", exact: true }).click();
		await expect(skillRow(page, "Skill A")).toBeVisible();
		await expect(skillRow(page, "Skill C")).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("Enable all button hidden when all skills are enabled", async ({ page }) => {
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
		// All skills are enabled, so there is nothing left to enable
		await expect(page.getByRole("button", { name: "Enable all", exact: true })).not.toBeVisible();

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
		await expect(page.getByRole("button", { name: "Clear the quarantine", exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Actions for portable/bundle", exact: true }).click();
		await expect(page.getByRole("menuitem", { name: "Export", exact: true })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Remove", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByText("Imported bundle awaiting review", { exact: true })).toBeVisible();
		await expect(page.getByText("source/repo", { exact: true })).toBeVisible();
		await expect(page.getByText("/tmp/demo-skill-bundle.tar.gz", { exact: true })).toBeVisible();
		const enable = skillRow(page, "Bundle Skill").getByRole("button", { name: "Enable", exact: true });
		await expect(enable).toHaveAccessibleDescription("Clear the quarantine first.");
		expect(pageErrors).toEqual([]);
	});

	test("removing a repository asks first, with its name and what is lost", async ({ page }) => {
		let repos = [{ source: "test-org/skills", skill_count: 3, enabled_count: 1 }];
		await page.route("**/api/skills", (route) => route.fulfill({ json: { skills: [], repos } }));
		await mockRpc(page, "skills.repos.remove", { ok: true, payload: {} });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();

		const row = page.getByRole("listitem").filter({ hasText: "1 of 3 enabled" });
		const remove = async () => {
			await row.getByRole("button", { name: "Actions for test-org/skills", exact: true }).click();
			await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
		};
		const dialog = page.getByRole("alertdialog", { name: "Remove test-org/skills?", exact: true });
		await remove();
		await expect(dialog).toContainText("Its 3 skills are deleted and agents can no longer use them.");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(row).toBeVisible();

		await remove();
		repos = [];
		await dialog.getByRole("button", { name: "Remove the repository", exact: true }).click();
		await expect(page.getByText("No repositories yet", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a repository that cannot be installed keeps what was typed and says why", async ({ page }) => {
		await mockRpc(page, "skills.install", {
			ok: false,
			error: { code: "INTERNAL", message: "repository 'nobody/nothing' was not found" },
		});
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();

		const field = page.getByRole("textbox", { name: "Install from a repository", exact: true });
		await field.fill("nobody/nothing");
		await field.press("Enter");
		await expect(field).toHaveAccessibleDescription(/repository 'nobody\/nothing' was not found/);
		await expect(field).toHaveValue("nobody/nothing");
		expect(pageErrors).toEqual([]);
	});

	test("skills that could not be read are asked for again", async ({ page }) => {
		let works = false;
		await page.route("**/api/skills", (route) =>
			works
				? route.fulfill({ json: { skills: [{ name: "notes", source: "personal", enabled: true }], repos: [] } })
				: route.fulfill({ status: 500, json: { error: "disk" } }),
		);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		const failure = page.getByRole("alert").filter({ hasText: "Could not load the skills" });
		await expect(failure).toBeVisible();
		await expect(page.getByText("No skills yet", { exact: true })).toHaveCount(0);

		works = true;
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(page.getByRole("button", { name: "notes", exact: true })).toBeVisible();
		await expect(failure).toHaveCount(0);
		// The button is gone: the keyboard goes on from the list, not from the top of the page.
		await expect(page.getByRole("tabpanel")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a skill that is off is enabled from its row", async ({ page }) => {
		let enabled = false;
		await page.route("**/api/skills", (route) =>
			route.fulfill({ json: { skills: [{ name: "csv", source: "ivan/csv", enabled }], repos: [] } }),
		);
		await mockRpc(page, "skills.skill.enable", { ok: true, payload: {} });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "csv", exact: true }) });
		await expect(row.getByText("Disabled", { exact: true })).toBeVisible();
		enabled = true;
		await row.getByRole("button", { name: "Enable", exact: true }).click();
		await expect(row.getByText("Disabled", { exact: true })).toHaveCount(0);
		await expect(row.getByRole("button", { name: "Actions for csv", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("exporting a repository shows where its bundle is", async ({ page }) => {
		await page.route("**/api/skills", (route) =>
			route.fulfill({
				json: { skills: [], repos: [{ source: "test-org/skills", skill_count: 1, enabled_count: 1 }] },
			}),
		);
		await mockRpc(page, "skills.repos.export", { ok: true, payload: { path: "/data/exports/skills.tar.gz" } });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "Actions for test-org/skills", exact: true }).click();
		await page.getByRole("menuitem", { name: "Export", exact: true }).click();
		await expect(page.getByText("test-org/skills exported", { exact: true })).toBeVisible();
		await expect(page.getByRole("textbox", { name: "Path of the archive", exact: true })).toHaveValue(
			"/data/exports/skills.tar.gz",
		);
		expect(pageErrors).toEqual([]);
	});

	test("an installation that fails after its tab is left says so, and is found again there", async ({ page }) => {
		const install = await holdRpc(page, "skills.install");
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();
		const field = page.getByRole("textbox", { name: "Install from a repository", exact: true });
		await field.fill("big/repo");
		await field.press("Enter");
		await page.getByRole("tab", { name: "Categories", exact: true }).click();
		await expect(field).toHaveCount(0);

		const reason = "Could not install big/repo: no space left";
		await install.answer({ ok: false, error: { code: "INTERNAL", message: "no space left" } });
		await expect(page.getByTestId("toast")).toContainText(reason);
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await expect(field).toHaveValue("big/repo");
		await expect(field).toHaveAccessibleDescription(new RegExp(reason));
		expect(pageErrors).toEqual([]);
	});

	test("an address typed during an installation stays", async ({ page }) => {
		const install = await holdRpc(page, "skills.install");
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();
		const field = page.getByRole("textbox", { name: "Install from a repository", exact: true });
		await field.fill("first/repo");
		await field.press("Enter");
		await field.fill("second/repo");
		await install.answer({ ok: true, payload: { installed: [{ name: "one" }] } });
		await expect(page.getByTestId("toast")).toContainText("first/repo");
		await expect(field).toHaveValue("second/repo");
		expect(pageErrors).toEqual([]);
	});

	test("the row of a skill keeps the focus after its action", async ({ page }) => {
		let enabled = true;
		await page.route("**/api/skills", (route) =>
			route.fulfill({
				json: {
					skills: [{ name: "csv", source: "ivan/csv", enabled }],
					repos: [{ source: "test-org/skills", skill_count: 1, enabled_count: 0 }],
				},
			}),
		);
		await page.route("**/api/skills/search?*", (route) =>
			route.fulfill({ json: { skills: [{ name: "xlsx", display_name: "XLSX", enabled: false }] } }),
		);
		await mockRpc(page, "skills.skill.enable", { ok: true, payload: {} });
		await mockRpc(page, "skills.skill.disable", { ok: true, payload: {} });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "csv", exact: true }) });
		const actions = row.getByRole("button", { name: "Actions for csv", exact: true });
		await actions.click();
		enabled = false;
		await page.getByRole("menuitem", { name: "Disable", exact: true }).click();
		const enable = row.getByRole("button", { name: "Enable", exact: true });
		await expect(enable).toBeFocused();
		enabled = true;
		await enable.press("Enter");
		await expect(actions).toBeFocused();

		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "test-org/skills", exact: true }).click();
		const inRepo = skillRow(page, "XLSX");
		await inRepo.getByRole("button", { name: "Enable", exact: true }).press("Enter");
		await expect(inRepo.getByText("Enabled", { exact: true })).toBeVisible();
		await expect(inRepo.getByRole("button", { name: "View", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a detail that arrives during a search does not hide what it finds", async ({ page }) => {
		await page.route("**/api/skills/search?*", (route) =>
			route.fulfill({ json: { skills: [{ name: "xlsx", display_name: "XLSX", enabled: false }] } }),
		);
		await page.route("**/api/skills", (route) =>
			route.fulfill({
				json: { skills: [], repos: [{ source: "test-org/skills", skill_count: 1, enabled_count: 0 }] },
			}),
		);
		const detail = await holdRpc(page, "skills.skill.detail");
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: /Repositories/ }).click();
		await page.getByRole("button", { name: "test-org/skills", exact: true }).click();
		await skillRow(page, "XLSX").getByRole("button", { name: "View", exact: true }).click();
		const search = page.getByRole("searchbox", { name: "Search skills in test-org/skills…", exact: true });
		await search.fill("xl");
		await detail.answer({
			ok: true,
			payload: { name: "xlsx", source: "test-org/skills", body: "Reads spreadsheets." },
		});
		await expect(skillRow(page, "XLSX")).toBeVisible();
		await expect(page.getByRole("region", { name: "xlsx", exact: true })).toHaveCount(0);
		await expect(search).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("categories turned off one after the other all change", async ({ page }) => {
		await mockRpc(page, "skills.bundled.categories", {
			ok: true,
			payload: {
				categories: [
					{ name: "audio", count: 4, enabled: true },
					{ name: "devops", count: 2, enabled: true },
					{ name: "note-taking", count: 1, enabled: true },
				],
			},
		});
		const toggle = await holdRpc(page, "skills.bundled.toggle_category");
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "Categories", exact: true }).click();
		const audio = page.getByRole("checkbox", { name: /^Audio \(4\)/ });
		const notes = page.getByRole("checkbox", { name: /^Note taking \(1\)/ });
		await audio.click();
		await notes.click();
		await expect.poll(toggle.count).toBe(2);
		await toggle.answer({ ok: false, error: { code: "INTERNAL", message: "the disk is full" } });
		await toggle.answer({ ok: true, payload: {} });
		await expect(notes).not.toBeChecked();
		await expect(audio).toBeChecked();
		await expect(page.getByRole("alert")).toContainText("the disk is full");
		await expect(page.getByText("2 of 3 enabled", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a ClawHub installation is followed after its row is closed", async ({ page }) => {
		const result = { slug: "csv", installRef: "@ivan/csv", displayName: "CSV", ownerHandle: "ivan" };
		let installed = [];
		await page.route("**/api/skills", (route) => route.fulfill({ json: { skills: installed, repos: [] } }));
		await mockClawHubSearch(page, { ok: true, payload: { results: [{ score: 1, ...result }] } });
		await mockRpc(page, "skills.clawhub.info", { ok: true, payload: { skill: { slug: "csv" } } });
		await mockRpc(page, "skills.clawhub.scan", { ok: true, payload: {} });
		const install = await holdRpc(page, "skills.clawhub.install");
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "ClawHub", exact: true }).click();
		await page.getByPlaceholder("Search ClawHub skills (e.g. csv, weather, github)…").fill("csv");
		const row = page.getByRole("list", { name: "ClawHub", exact: true }).getByRole("listitem");
		const name = row.getByRole("button", { name: "@ivan / CSV", exact: true });
		const button = row.getByRole("button", { name: "Install", exact: true });
		const toast = page.getByTestId("toast");

		await name.click();
		await button.click();
		await name.click();
		await install.answer({ ok: false, error: { code: "INTERNAL", message: "download refused" } });
		await expect(toast).toContainText("Could not install CSV: download refused");

		await name.click();
		await button.click();
		await name.click();
		installed = [{ name: "csv", source: "clawhub:@ivan/csv", enabled: false }];
		await install.answer({ ok: true, payload: {} });
		await expect(toast.filter({ hasText: "CSV is installed. It stays disabled until you enable it." })).toBeVisible();
		await expect(row.getByText("Installed", { exact: true })).toBeVisible();
		await name.click();
		await expect(row.getByRole("link", { name: "View on ClawHub", exact: true })).toBeVisible();
		await expect(button).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the emergency disable says how many skills it turned off", async ({ page }) => {
		await mockRpc(page, "skills.emergency_disable", { ok: true, payload: { disabled: 3 } });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("button", { name: "Disable third-party skills", exact: true }).click();
		const dialog = page.getByRole("alertdialog", { name: "Disable all third-party skills?", exact: true });
		await dialog.getByRole("button", { name: "Disable all", exact: true }).click();
		await expect(page.getByText("3 skills disabled", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Skills page in French", () => {
	test.use({ locale: "fr-FR" });

	test("sources, categories, counts and questions are in French", async ({ page }) => {
		await page.route("**/api/skills", (route) =>
			route.fulfill({
				json: {
					skills: [
						{ name: "notes", source: "personal", category: "note-taking", description: "Daily notes", enabled: true },
						{ name: "tmux", source: "bundled", category: "devops", description: "Terminals", enabled: false },
					],
					repos: [{ source: "test-org/skills", skill_count: 2, enabled_count: 0, trusted_count: 1 }],
				},
			}),
		);
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await expect(page.getByText("Personnelle · Prise de notes", { exact: true })).toBeVisible();
		await expect(page.getByText(/^Intégrée · /)).toBeVisible();

		await page.getByRole("button", { name: "Actions pour notes", exact: true }).click();
		await page.getByRole("menuitem", { name: "Supprimer", exact: true }).click();
		const dialog = page.getByRole("alertdialog", {
			name: "Supprimer la compétence «\u00a0notes\u00a0»\u00a0?",
			exact: true,
		});
		await dialog.getByRole("button", { name: "Annuler", exact: true }).click();

		await page.getByRole("tab", { name: /^Dépôts/ }).click();
		await expect(page.getByText("0 activée sur 2", { exact: true })).toBeVisible();
		await expect(page.getByText("1 de confiance sur 2", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the security scan of a ClawHub skill says what it found in French", async ({ page }) => {
		const result = { slug: "csv", installRef: "@ivan/csv", displayName: "CSV", ownerHandle: "ivan" };
		await mockClawHubSearch(page, { ok: true, payload: { results: [{ score: 1, ...result }] } });
		await mockRpc(page, "skills.clawhub.info", { ok: true, payload: { skill: { slug: "csv" } } });
		const scanners = { vt: { verdict: "benign" }, llm: { verdict: "suspicious" } };
		await mockRpc(page, "skills.clawhub.scan", { ok: true, payload: { security: { status: "suspicious", scanners } } });
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/skills");
		await page.getByRole("tab", { name: "ClawHub", exact: true }).click();
		await page.getByRole("searchbox", { name: "Rechercher des compétences" }).fill("csv");
		const row = page.getByRole("list", { name: "ClawHub", exact: true }).getByRole("listitem");
		await row.getByRole("button", { name: "@ivan / CSV", exact: true }).click();
		await expect(row.getByText("Analyse de sécurité\u00a0: Compétence suspecte", { exact: true })).toBeVisible();
		await expect(row.getByText("Aucune menace trouvée", { exact: true })).toBeVisible();
		await expect(row.getByText("Compétence suspecte", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
