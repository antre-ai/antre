// What a settings page draws when the server refuses to say how things are set.

const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");
const { FROM_SERVER, mockRpcs } = require("../mock-rpc");

const REASON = "the disk is full";

const TAILSCALE = { installed: true, tailscale_up: true, mode: "off", hostname: "antre-box.example.ts.net" };

/**
 * `http` or `rpc` is what is refused, and `shown` finds what must not be drawn until the server answers: without its
 * values a form shows defaults as if they were the settings.
 */
const PAGES = [
	{
		path: "openai-api",
		http: "**/api/openai-api/settings",
		title: "Could not load the settings of this API",
		shown: (page) => page.getByLabel("Accept the requests sent to /v1", { exact: true }),
	},
	{
		path: "devices",
		http: "**/api/auth/devices",
		answer: { devices: [] },
		title: "Could not load your devices",
		shown: (page) => page.getByText("No device is logged in", { exact: true }),
	},
	{
		path: "remote-access",
		http: "**/api/tailscale/status",
		answer: TAILSCALE,
		title: "Could not read the state of Tailscale",
		shown: (page) => page.getByRole("radio", { name: /^Serve/ }),
	},
	{
		path: "sandboxes",
		http: "**/api/sandbox/shared-home",
		title: "Could not load the shared folder settings",
		shown: (page) => page.getByLabel("Enable the shared home folder", { exact: true }),
	},
	{
		path: "sandboxes",
		tab: "Vercel",
		http: "**/api/sandbox/remote-backends",
		title: "Could not load the remote backend settings",
		shown: (page) => page.getByLabel("Vercel token", { exact: true }),
	},
	{
		path: "graphql",
		rpc: "graphql.config.get",
		title: "Could not load the GraphQL settings",
		shown: (page) => page.locator("#pageContent").getByRole("switch"),
	},
	{
		path: "instrumentation",
		rpc: "instrumentation.status",
		title: "Could not load the state of the instrumentation",
		shown: (page) => page.getByRole("heading", { name: "Langfuse", exact: true }),
	},
	{
		path: "nodes",
		http: "**/api/ssh/doctor",
		title: "Could not find out where the commands run",
		shown: (page) => page.getByText("SSH keys", { exact: true }),
	},
	{
		path: "skills",
		http: "**/api/skills",
		answer: { skills: [], repos: [] },
		title: "Could not load the skills",
		shown: (page) => page.getByText("No skills yet", { exact: true }),
	},
	{
		path: "voice",
		rpc: "voice.providers.all",
		title: "Could not load the voice providers",
		shown: (page) => page.getByRole("list", { name: "Speech to text", exact: true }),
	},
	{
		path: "memory",
		rpc: "memory.config.get",
		title: "Could not load the memory settings",
		shown: (page) => page.getByRole("button", { name: "Save the memory settings", exact: true }),
	},
	{
		path: "projects",
		rpc: "projects.list",
		answer: [],
		title: "Could not load the projects",
		shown: (page) => page.getByText("No projects yet", { exact: true }),
	},
	{
		path: "notifications",
		http: "**/api/push/status",
		answer: { enabled: true, subscription_count: 0, subscriptions: [] },
		title: "Could not load the state of the notifications",
		shown: (page) => page.getByRole("switch", { name: "Push notifications", exact: true }),
	},
	{
		path: "logs",
		rpc: "logs.list",
		answer: { entries: [] },
		title: "Could not load the entries",
		shown: (page) => page.getByText("No entries to show", { exact: true }),
	},
	{
		path: "monitoring/insights",
		http: "**/api/metrics/insights*",
		answer: { data_points: 0 },
		title: "Could not load the statistics",
		shown: (page) => page.getByText("No usage yet", { exact: true }),
	},
];

/** Refuses until `allow` is called; `asked` counts the calls. */
async function refuse(page, { http, rpc, answer }) {
	const server = { up: false, asked: 0 };
	if (rpc) {
		await mockRpcs(page, {
			[rpc]: () => {
				server.asked++;
				return server.up ? (answer ?? FROM_SERVER) : { __error: REASON };
			},
		});
		return server;
	}
	await page.route(http, (route) => {
		server.asked++;
		if (!server.up) return route.fulfill({ status: 500, json: { error: REASON } });
		return answer ? route.fulfill({ json: answer }) : route.continue();
	});
	return server;
}

test.describe("Settings that cannot be read", () => {
	for (const wanted of PAGES) {
		const { path, tab, title, shown } = wanted;
		test(`${path}${tab ? `, ${tab}` : ""}: says what and why, and asks again from the keyboard`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			const server = await refuse(page, wanted);
			await navigateAndWait(page, `/settings/${path}`);
			if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();

			const failure = page.getByRole("alert").filter({ hasText: title });
			await expect(failure).toContainText(REASON);
			await expect(page.getByText(REASON)).toHaveCount(1);
			await expect(shown(page)).toHaveCount(0);

			// The button keeps the focus through a second refusal.
			const retry = failure.getByRole("button", { name: "Retry", exact: true });
			const { asked } = server;
			await retry.focus();
			await page.keyboard.press("Enter");
			await expect.poll(() => server.asked).toBeGreaterThan(asked);
			await expect(retry).not.toHaveAttribute("aria-busy", "true");
			await expect(retry).toBeFocused();

			server.up = true;
			await page.keyboard.press("Enter");
			await expect(shown(page)).toBeVisible();
			await expect(failure).toHaveCount(0);
			expect(pageErrors).toEqual([]);
		});
	}

	test("the sandboxes page opens at its top when the end of it cannot be read", async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 620 });
		await refuse(page, { http: "**/api/sandbox/shared-home" });
		await navigateAndWait(page, "/settings/sandboxes");
		const failure = page.getByRole("alert").filter({ hasText: "Could not load the shared folder settings" });
		await expect(failure).toContainText(REASON);
		await expect(failure).not.toBeInViewport();
		await expect(page.getByRole("heading", { name: "Sandboxes", exact: true })).toBeInViewport({ ratio: 1 });
	});

	test("a version without a tool says so, and does not offer to ask again", async ({ page }) => {
		await page.route("**/api/tailscale/status", (route) => route.fulfill({ status: 404, body: "" }));
		await navigateAndWait(page, "/settings/remote-access");
		await expect(page.getByText(/^This version of Antre was built without Tailscale/)).toBeVisible();
		await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
	});
});
