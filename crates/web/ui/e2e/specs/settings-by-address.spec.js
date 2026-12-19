const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

// Opened by its address, a page asks for its data before the socket is open. The
// socket opens late here, so that it is always the case.
const PAGES = [
	{
		path: "/settings/logs",
		answers: {
			"logs.list": {
				entries: [{ ts: 1_800_000_000_000, level: "INFO", target: "gateway", message: "Ready to serve" }],
			},
		},
		data: (page) => page.getByText("Ready to serve", { exact: true }),
	},
	{
		path: "/settings/network-audit",
		answers: {
			"network.audit.list": {
				entries: [
					{
						timestamp: "2026-12-01T10:00:00Z",
						domain: "packages.example.test",
						port: 443,
						protocol: "http_connect",
						action: "allowed",
						bytes_sent: 10,
						bytes_received: 20,
						duration_ms: 5,
					},
				],
			},
		},
		data: (page) => page.getByText("packages.example.test:443", { exact: true }),
	},
	{
		path: "/settings/tools",
		answers: {
			"chat.context": { tools: [{ name: "weather_lookup", description: "Reads the weather" }] },
			"node.list": [],
		},
		data: (page) => page.getByText("weather_lookup", { exact: true }),
	},
	{
		path: "/settings/mcp",
		answers: { "mcp.config.get": { request_timeout_secs: 77 } },
		value: "77",
		data: (page) => page.getByRole("spinbutton", { name: "Timeout (seconds)", exact: true }),
	},
	{
		path: "/settings/skills",
		answers: {
			"skills.bundled.categories": { categories: [{ name: "research", count: 3, enabled: true }], total_skills: 3 },
		},
		data: (page) => page.getByRole("tab", { name: "Categories" }).getByText("1/1", { exact: true }),
	},
	{
		path: "/settings/hooks",
		// The page asks the socket when the request fails.
		prepare: (page) => page.route("**/api/hooks", (route) => route.abort()),
		answers: {
			"hooks.list": {
				hooks: [
					{
						name: "tidy-notes",
						enabled: true,
						eligible: true,
						source: "user",
						source_path: "/hooks/tidy-notes",
						events: ["SessionEnd"],
						priority: 0,
						timeout: 10,
						body: "",
						call_count: 0,
						failure_count: 0,
						avg_latency_ms: 0,
						missing_os: false,
						missing_bins: [],
						missing_env: [],
					},
				],
			},
		},
		data: (page) => page.getByText("tidy-notes", { exact: true }),
	},
	{
		path: "/settings/connectors",
		answers: {
			"connectors.available": { connectors: [{ kind: "caldav", displayName: "CalDAV" }] },
			"connectors.accounts.list": {
				accounts: [{ id: "calendar", kind: "caldav", name: "Team calendar", enabled: true, config: {} }],
			},
			"connectors.datasets.list": { datasets: [] },
			"connectors.channel_sources.list": { sources: [] },
		},
		data: (page) => page.getByText("Team calendar", { exact: true }),
	},
	{
		path: "/settings/nodes",
		answers: { "node.list": [{ nodeId: "node-1", displayName: "Workshop Mac", platform: "macos" }] },
		data: (page) => page.getByText("Workshop Mac", { exact: true }),
	},
	{
		path: "/settings/projects",
		answers: { "projects.list": [{ id: "atlas", label: "Atlas", directory: "/work/atlas" }] },
		data: (page) => page.getByText("/work/atlas", { exact: true }),
	},
	{
		path: "/settings/agents",
		answers: {
			"agents.list": {
				default_id: "main",
				agents: [
					{ id: "main", name: "Main" },
					{ id: "scribe", name: "Scribe" },
				],
			},
		},
		data: (page) => page.getByText("Scribe", { exact: true }),
	},
	{
		path: "/settings/crons",
		answers: {
			"cron.list": [
				{
					id: "digest",
					name: "Morning digest",
					enabled: true,
					schedule: { kind: "every", every_ms: 3_600_000 },
					payload: { kind: "agentTurn", message: "Summarize" },
					sessionTarget: "isolated",
				},
			],
		},
		data: (page) => page.getByText("Morning digest", { exact: true }),
	},
	{
		path: "/settings/profile",
		answers: { "agents.identity.get": { name: "Antre", user_name: "Ada" } },
		value: "Ada",
		data: (page) => page.getByPlaceholder("e.g. Alice"),
	},
];

test.describe("settings pages opened by their address", () => {
	for (const { path, prepare, answers, data, value } of PAGES) {
		test(`${path} shows its data`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await prepare?.(page);
			await mockRpcs(page, answers, { connectAfterMs: 600 });
			await navigateAndWait(page, path);
			await waitForWsConnected(page);
			await expect(data(page)).toBeVisible();
			if (value) await expect(data(page)).toHaveValue(value);
			expect(pageErrors).toEqual([]);
		});
	}

	test("the logs are asked once, and drawn once", async ({ page }) => {
		const { answers, data, path } = PAGES[0];
		const rpc = await mockRpcs(page, answers, { connectAfterMs: 600 });
		await navigateAndWait(page, path);
		await waitForWsConnected(page);
		await expect(data(page)).toHaveCount(1);
		expect(rpc.params("logs.list")).toHaveLength(1);
	});

	test("a call fails at once after the connection was lost", async ({ page }) => {
		await navigateAndWait(page, "/settings/profile");
		await waitForWsConnected(page);
		const answer = await page.evaluate(async () => {
			const { state, helpers } = window.__antre_modules;
			const socket = state.ws;
			state.setWs(null);
			const startedAt = performance.now();
			const response = await helpers.sendRpc("node.list", {});
			state.setWs(socket);
			return { code: response.error?.code, waitedMs: performance.now() - startedAt };
		});
		expect(answer.code).toBe("UNAVAILABLE");
		expect(answer.waitedMs).toBeLessThan(1_000);
	});
});
