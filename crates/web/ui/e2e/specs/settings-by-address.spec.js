const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors, openSettingsSection } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

const PENDING_CHANGES = {
	pending: [
		{
			proposal: {
				id: "trains",
				created_at: "2026-12-01T10:00:00Z",
				origin: { kind: "review", session_key: "main" },
				target: { kind: "memory", file: "memory/trains.md" },
				change: { op: "append", text: "- Prefers the train." },
				reason: "a preference",
			},
			stale: false,
			diff: "+- Prefers the train.",
			problem: null,
		},
	],
};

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
		open: (page) => page.getByText("Advanced", { exact: true }).click(),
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
		data: (page) => page.getByRole("button", { name: "tidy-notes", exact: true }),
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
	{
		path: "/settings/learning",
		answers: { "learning.pending.list": PENDING_CHANGES },
		data: (page) => page.getByRole("list", { name: "Changes to review", exact: true }).getByText("memory/trains.md"),
	},
	{
		path: "/settings/learning/settings",
		answers: {
			"learning.config.get": {
				config: {
					enabled: true,
					write_approval: true,
					model: "mock/learner",
					review: {
						enabled: true,
						every_user_turns: 10,
						every_tool_calls: 10,
						max_changes: 3,
						skills: true,
						memory: true,
					},
					curator: {
						enabled: true,
						interval_hours: 24,
						min_idle_hours: 1,
						stale_after_days: 30,
						archive_after_days: 90,
						consolidate: true,
					},
				},
				restartRequired: false,
			},
		},
		data: (page) =>
			page.getByRole("combobox", { name: "Model", exact: true }).getByText("mock/learner", { exact: true }),
	},
];

function setRpcTimeout(page, timeoutMs) {
	return page.addInitScript((value) => {
		window.__antreTestRpcTimeoutMs = value;
	}, timeoutMs);
}

test.describe("settings pages opened by their address", () => {
	for (const { path, prepare, answers, open, data, value } of PAGES) {
		test(`${path} shows its data`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await prepare?.(page);
			await mockRpcs(page, answers, { connectAfterMs: 600 });
			await navigateAndWait(page, path);
			await waitForWsConnected(page);
			await open?.(page);
			await expect(data(page)).toBeVisible();
			if (value) await expect(data(page)).toHaveValue(value);
			expect(pageErrors).toEqual([]);
		});
	}

	// A server that restarts is away for longer than it may take to answer a call.
	for (const path of ["/settings/logs", "/settings/agents", "/settings/learning", "/settings/learning/settings"]) {
		test(`${path} shows its data however late the connection`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const { answers, data, value } = PAGES.find((other) => other.path === path);
			await setRpcTimeout(page, 800);
			await mockRpcs(page, answers, { connectAfterMs: 2_000 });
			await navigateAndWait(page, path);
			await waitForWsConnected(page);
			await expect(data(page)).toBeVisible();
			if (value) await expect(data(page)).toHaveValue(value);
			expect(pageErrors).toEqual([]);
		});
	}

	test("the chat asks for the models however late the connection", async ({ page }) => {
		await setRpcTimeout(page, 800);
		const rpc = await mockRpcs(page, {}, { connectAfterMs: 2_000 });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expect.poll(() => rpc.params("models.list").length).toBeGreaterThan(0);
	});

	test("a page opened while the connection is lost asks once, and an open one asks again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await mockRpcs(page, { "learning.pending.list": PENDING_CHANGES, "learning.status": { pending: 1 } });
		await navigateAndWait(page, "/settings/profile");
		await waitForWsConnected(page);
		await expect.poll(() => rpc.params("learning.status").length).toBe(1);
		const loseConnection = () => page.evaluate(() => window.__antre_modules.state.ws.close());
		const backOnline = async (times) => {
			await expect.poll(() => rpc.params("learning.status").length, { timeout: 15_000 }).toBe(times);
			await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
		};

		await loseConnection();
		await openSettingsSection(page, "learning");
		await backOnline(2);
		await expect(page.getByText("memory/trains.md")).toBeVisible();
		expect(rpc.params("learning.pending.list")).toHaveLength(1);

		await loseConnection();
		await backOnline(3);
		expect(rpc.params("learning.pending.list")).toHaveLength(2);
		expect(pageErrors).toEqual([]);
	});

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
