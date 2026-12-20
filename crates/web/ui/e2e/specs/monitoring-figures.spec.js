const { expect, test } = require("../base-test");
const { expectNoPageHorizontalOverflow, navigateAndWait, watchPageErrors } = require("../helpers");

const METRICS = {
	categories: {
		llm: {
			completions_total: 12,
			input_tokens: 3400,
			output_tokens: 900,
			errors: 1,
			by_provider: { mock: { completions: 12, input_tokens: 3400, output_tokens: 900, errors: 1 } },
		},
		http: { total: 42 },
		tools: { total: 7, errors: 2, active: 3 },
		system: { uptime_seconds: 3 * 86_400 + 4 * 3600, connected_clients: 1, active_sessions: 2 },
	},
};

const INSIGHTS = {
	days: 30,
	completions: 12,
	input_tokens: 3400,
	output_tokens: 900,
	total_tokens: 4300,
	errors: 1,
	tool_executions: 7,
	tool_errors: 0,
	by_provider: { mock: { input_tokens: 3400, output_tokens: 900, completions: 12 } },
	data_points: 10,
	span_hours: 6,
};

function history() {
	const now = Date.now();
	const point = (minutes) => ({
		timestamp: now - minutes * 60_000,
		http_requests: 10,
		process_memory_bytes: 50_000_000,
	});
	return { points: [point(40), point(20), point(1)] };
}

async function openMonitoring(page) {
	const insightsAsked = [];
	await page.route("**/api/metrics", (route) => route.fulfill({ json: METRICS }));
	await page.route("**/api/metrics/history", (route) => route.fulfill({ json: history() }));
	await page.route("**/api/metrics/insights*", (route) => {
		insightsAsked.push(new URL(route.request().url()).searchParams.get("days"));
		return route.fulfill({ json: INSIGHTS });
	});
	await navigateAndWait(page, "/settings/monitoring");
	return insightsAsked;
}

test.describe("Monitoring tabs", () => {
	test("the overview gives the figures and the address for Prometheus", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openMonitoring(page);

		await expect(page.getByRole("region", { name: "System", exact: true })).toContainText("3d 4h");
		await expect(page.getByText("Live", { exact: true })).toBeVisible();
		const usage = page.getByRole("region", { name: "Models", exact: true });
		await expect(usage.getByText("1 error", { exact: true })).toBeVisible();
		await expect(page.getByRole("region", { name: "Tools and MCP", exact: true })).toContainText("2 errors");
		await expect(page.getByRole("table").getByRole("cell", { name: "mock", exact: true })).toBeVisible();
		await expect(page.getByRole("textbox", { name: /Prometheus/ })).toHaveValue(
			`${new URL(page.url()).origin}/metrics`,
		);
		expect(pageErrors).toEqual([]);
	});

	test("charts and insights have their own time range", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const insightsAsked = await openMonitoring(page);

		await page.getByRole("tab", { name: "Charts", exact: true }).click();
		const range = page.getByRole("radiogroup", { name: "Period", exact: true });
		await expect(range.getByRole("radio", { checked: true })).toHaveText("1 hour");
		await expect(page.locator(".uplot").first()).toBeVisible();
		await range.getByText("5 min", { exact: true }).click();
		await expect(page.locator(".uplot")).toHaveCount(0);

		await page.getByRole("tab", { name: "Statistics", exact: true }).click();
		await expect(page.getByText("Total tokens", { exact: true })).toBeVisible();
		await range.getByText("7 days", { exact: true }).click();
		await expect.poll(() => insightsAsked).toEqual(["30", "7"]);
		expect(pageErrors).toEqual([]);
	});

	test("the last period asked wins, even when an older answer comes after", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openMonitoring(page);
		let release = () => undefined;
		const held = new Promise((resolve) => {
			release = resolve;
		});
		await page.route("**/api/metrics/insights*", async (route) => {
			const days = new URL(route.request().url()).searchParams.get("days");
			if (days === "90") await held;
			await route.fulfill({ json: { ...INSIGHTS, completions: days === "90" ? 9000 : 700 } });
		});
		await page.getByRole("tab", { name: "Statistics", exact: true }).click();
		const range = page.getByRole("radiogroup", { name: "Period", exact: true });
		await range.getByText("90 days", { exact: true }).click();
		await range.getByText("7 days", { exact: true }).click();
		const completions = page.getByText("700", { exact: true });
		await expect(completions).toBeVisible();

		const late = page.waitForEvent("requestfinished", (request) => request.url().endsWith("days=90"));
		release();
		await late;
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		await expect(completions).toBeVisible();
		await expect(page.getByText("9K", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("figures that cannot be read say why, until they come", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = true;
		const refuse = (route) => route.fulfill({ status: 500, json: { error: "database is locked" } });
		await page.route("**/api/metrics", (route) => (locked ? refuse(route) : route.fulfill({ json: METRICS })));
		await page.route("**/api/metrics/history", (route) =>
			locked ? refuse(route) : route.fulfill({ json: { points: [] } }),
		);
		// The server sends its own figures every ten seconds.
		await page.routeWebSocket("**/ws/chat", (socket) => {
			socket.connectToServer().onMessage((message) => {
				if (!String(message).includes("metrics.update")) socket.send(message);
			});
		});
		await navigateAndWait(page, "/settings/monitoring");
		await expect(page.getByText("Could not load the metrics", { exact: true })).toBeVisible();
		await expect(page.getByText("database is locked", { exact: true })).toBeVisible();
		await expect(page.getByText("Loading the metrics…", { exact: true })).toHaveCount(0);

		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await retry.click();
		await expect(retry).toBeFocused();
		locked = false;
		await retry.click();
		await expect(page.getByRole("region", { name: "System", exact: true })).toContainText("3d 4h");
		await expect(page.getByText("Could not load the metrics", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("on a phone in English, the hours under a chart do not touch each other", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.addInitScript(() => {
			window.hours = new Map();
			const { fillText } = CanvasRenderingContext2D.prototype;
			CanvasRenderingContext2D.prototype.fillText = function (text, x, ...rest) {
				if (/\d [AP]M$/.test(text)) {
					const half = this.measureText(text).width / 2;
					const hours = window.hours.get(this.canvas) ?? new Map();
					window.hours.set(this.canvas, hours.set(text, { left: x - half, right: x + half, room: this.canvas.width }));
				}
				return fillText.call(this, text, x, ...rest);
			};
		});
		await page.routeWebSocket("**/ws/chat", (socket) => {
			socket.connectToServer().onMessage((message) => {
				if (!String(message).includes("metrics.update")) socket.send(message);
			});
		});
		await page.route("**/api/metrics", (route) => route.fulfill({ json: METRICS }));
		// Just after a start: the axis has a mark every five minutes.
		const end = Math.floor(Date.now() / 300_000) * 300_000;
		const points = Array.from({ length: 21 }, (_, index) => ({ timestamp: end - (20 - index) * 60_000, ws_active: 1 }));
		await page.route("**/api/metrics/history", (route) => route.fulfill({ json: { points } }));
		await navigateAndWait(page, "/settings/monitoring/charts");
		await expect(page.locator("canvas").first()).toBeVisible();
		const hours = await page.evaluate(() => [...window.hours.values()].map((drawn) => [...drawn.values()]));
		expect(hours.length).toBeGreaterThan(0);
		for (const drawn of hours) {
			expect(drawn.length).toBeGreaterThan(1);
			const inOrder = drawn.toSorted((one, other) => one.left - other.left);
			for (const [index, { left, right, room }] of inOrder.entries()) {
				expect(left, "space after the hour before").toBeGreaterThan(
					(inOrder[index - 1]?.right ?? Number.NEGATIVE_INFINITY) + 4,
				);
				expect(right, "inside the chart").toBeLessThanOrEqual(room);
			}
		}
		expect(pageErrors).toEqual([]);
	});

	test("the axis of a chart names each of its lines exactly", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// The charts are drawn on a canvas: what it writes is all there is to read.
		await page.addInitScript(() => {
			window.drawnTexts = new Map();
			const { fillText } = CanvasRenderingContext2D.prototype;
			CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
				const texts = window.drawnTexts.get(this.canvas) ?? new Set();
				window.drawnTexts.set(this.canvas, texts.add(text));
				return fillText.call(this, text, ...place);
			};
		});
		// The server adds a point with its own figures every ten seconds.
		await page.routeWebSocket("**/ws/chat", (socket) => {
			socket.connectToServer().onMessage((message) => {
				if (!String(message).includes("metrics.update")) socket.send(message);
			});
		});
		await page.route("**/api/metrics", (route) => route.fulfill({ json: METRICS }));
		const now = Date.now();
		const points = Array.from({ length: 50 }, (_, index) => ({
			timestamp: now - (50 - index) * 60_000,
			llm_input_tokens: 1_000_000 + index * 100,
			llm_output_tokens: 1_000_000,
			process_memory_bytes: 549_453_824 + index * 1200,
			ws_active: 1,
			active_sessions: 2,
		}));
		await page.route("**/api/metrics/history", (route) => route.fulfill({ json: { points } }));
		await navigateAndWait(page, "/settings/monitoring/charts");

		const figures = (title) =>
			page
				.getByRole("heading", { name: title, exact: true })
				.locator("xpath=following::canvas[1]")
				.evaluate((canvas) => [...(window.drawnTexts.get(canvas) ?? [])].filter((text) => /^\d[\d.]*M?$/.test(text)));
		await expect.poll(() => figures("Token usage (total)")).toEqual(["1M", "1.002M", "1.004M"]);
		await expect.poll(() => figures("Connections")).toEqual(["1", "2"]);
		const memory = await figures("Memory used (MB)");
		expect(memory.length).toBeGreaterThan(2);
		expect(memory.every((figure) => /^52\d(\.\d+)?$/.test(figure))).toBe(true);
		expect(pageErrors).toEqual([]);
	});

	test("the tabs and the tables fit on a phone", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await openMonitoring(page);
		for (const name of ["Overview", "Charts", "Statistics"]) {
			const tab = page.getByRole("tab", { name, exact: true });
			await expect(tab).toBeInViewport({ ratio: 1 });
			await tab.click();
			await expect(page.getByRole("tabpanel", { name, exact: true })).toBeVisible();
			await expectNoPageHorizontalOverflow(page, name);
		}
	});

	test("each tab has its address in the settings, the old one leads there", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/metrics/history", (route) => route.fulfill({ json: history() }));
		await navigateAndWait(page, "/monitoring/charts");
		await expect(page).toHaveURL(/\/settings\/monitoring\/charts$/);
		const charts = page.getByRole("tab", { name: "Charts", exact: true });
		await expect(charts).toHaveAttribute("aria-selected", "true");

		await page.getByRole("tab", { name: "Statistics", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/monitoring\/insights$/);
		await page.reload();
		await expect(page.getByRole("tab", { name: "Statistics", exact: true })).toHaveAttribute("aria-selected", "true");
		await page.getByRole("tab", { name: "Overview", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/monitoring$/);
		expect(pageErrors).toEqual([]);
	});

	test("metrics that are off are no error, and the page says how to turn them on", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/metrics", (route) => route.fulfill({ status: 503, json: {} }));
		await navigateAndWait(page, "/settings/monitoring");

		await expect(page.getByText("Metrics are not enabled", { exact: true })).toBeVisible();
		await expect(page.getByText("enabled = true", { exact: false })).toBeVisible();
		await expect(page.getByRole("alert")).toHaveCount(0);
		// Only those of the settings.
		await expect(page.getByRole("tablist")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("insights that cannot be loaded say so in French, and can be asked again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		let up = false;
		await page.route("**/api/metrics/insights*", (route) =>
			up ? route.fulfill({ json: INSIGHTS }) : route.fulfill({ status: 500, json: {} }),
		);
		await navigateAndWait(page, "/settings/monitoring/insights");
		const failure = page.getByRole("alert");
		await expect(failure).toBeVisible();
		up = true;
		await failure.getByRole("button", { name: "Réessayer", exact: true }).click();
		await expect(page.getByText("Total des tokens", { exact: true })).toBeVisible();
		await expect(failure).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
