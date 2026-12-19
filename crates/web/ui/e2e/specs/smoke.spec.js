const { expect, test } = require("../base-test");
const { expectPageContentMounted, watchPageErrors } = require("../helpers");

// This spec covers app layout and routing. Dedicated PWA specs exercise the
// worker without exposing headless Chromium to native installed-app badging.
test.use({ serviceWorkers: "block" });

test("app shell loads chat route instead of onboarding", async ({ page }) => {
	const pageErrors = watchPageErrors(page);

	await page.goto("/");

	await expect(page).toHaveURL(/\/chats\/main$/);
	await expectPageContentMounted(page);
	await expect(page.locator("#sessionsPanel")).toBeVisible();
	await expect(page.locator("#chatInput")).toBeVisible();
	await expect(page.locator("#statusDot")).toBeVisible();
	// statusDot should reach "connected" class; statusText is cleared to "" when connected
	await expect(page.locator("#statusDot")).toHaveClass(/connected/, { timeout: 15_000 });

	expect(pageErrors).toEqual([]);
});

test("index page exposes OG and Twitter share metadata", async ({ page }) => {
	const pageErrors = watchPageErrors(page);

	await page.goto("/");
	await expect(page).toHaveURL(/\/chats\/main$/);

	await expect.poll(() => page.locator('meta[property="og:title"]').getAttribute("content")).toContain("AI assistant");
	await expect
		.poll(() => page.locator('meta[property="og:description"]').getAttribute("content"))
		.toContain("personal AI assistant");
	await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
		"content",
		/^http:\/\/127\.0\.0\.1:\d+\/assets\/icons\/og-social\.png$/,
	);
	await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
	await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
		"content",
		/^http:\/\/127\.0\.0\.1:\d+\/assets\/icons\/og-social\.png$/,
	);

	expect(pageErrors).toEqual([]);
});

test("phone drawer drives settings and sessions", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await page.setViewportSize({ width: 390, height: 844 });

	await page.goto("/");
	await expect(page).toHaveURL(/\/chats\/main$/);
	await expectPageContentMounted(page);

	const account = page.getByRole("button", { name: "Settings and account", exact: true });
	await expect(account).toBeHidden();
	await expect(page.locator("#chatMenuBtn")).toBeVisible();
	await page.locator("#chatMenuBtn").click();
	await expect(page.locator("#sessionsPanel")).toHaveClass(/open/);
	await expect(page.locator("#sessionsOverlay")).toHaveClass(/visible/);
	// Settings sits at the bottom of the drawer, never in its top row.
	const topRow = page.locator(".app-sidebar-brand");
	await expect(topRow.getByRole("button", { name: "Close sidebar", exact: true })).toBeVisible();
	await expect(topRow.getByRole("button")).toHaveCount(1);
	await account.click();
	await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
	await expect(page.locator("#sessionsPanel")).not.toHaveClass(/open/);
	await expect(page).toHaveURL(/\/settings\/profile$/);
	await expect(page.locator(".settings-sidebar")).toHaveCount(0);
	await page.getByRole("button", { name: "Sections", exact: true }).click();
	await expect(page.locator(".settings-sidebar")).toBeVisible();
	await page.getByRole("link", { name: "Memory", exact: true }).click();
	await expect(page).toHaveURL(/\/settings\/memory$/);
	await expect(page.locator(".settings-sidebar")).toHaveCount(0);
	await expect(page.getByText("Memories in use", { exact: true })).toBeVisible();
	await expect(page.getByText("Reading of MEMORY.md", { exact: true })).toBeVisible();
	await expect(page.getByText("Where the agent writes", { exact: true })).toBeVisible();
	await expect(page.getByText("Your profile in USER.md", { exact: true })).toBeVisible();
	await expect(page.getByText("Search by meaning", { exact: true })).toBeVisible();
	await expect(page.getByText("Order of the results", { exact: true })).toBeVisible();
	await expect(page.getByText("Remember past sessions", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Sections", exact: true }).click();
	var voiceNav = page.getByRole("link", { name: "Voice", exact: true });
	await voiceNav.scrollIntoViewIfNeeded();
	await voiceNav.click();
	await expect(page).toHaveURL(/\/settings\/voice$/);
	await expect(page.locator(".settings-sidebar")).toHaveCount(0);
	await page.getByRole("button", { name: "Sections", exact: true }).click();
	var heartbeatNav = page.getByRole("link", { name: "Heartbeat", exact: true });
	await heartbeatNav.scrollIntoViewIfNeeded();
	await heartbeatNav.click();
	await expect(page).toHaveURL(/\/settings\/heartbeat$/);
	await expect(
		page.getByRole("heading", {
			name: "Heartbeat",
			exact: true,
		}),
	).toBeVisible();

	await page.goto("/chats/main");
	await expectPageContentMounted(page);
	await page.locator("#chatMenuBtn").click();
	await expect(page.locator("#sessionsPanel")).toHaveClass(/open/);
	await expect(page.locator("#sessionsOverlay")).toHaveClass(/visible/);
	await page.locator("#sidebarCloseBtn").click();
	await expect(page.locator("#sessionsPanel")).not.toHaveClass(/open/);
	await expect(page.locator("#sessionsOverlay")).not.toHaveClass(/visible/);

	expect(pageErrors).toEqual([]);
});

test("standalone mobile layout avoids double safe-area padding", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.addInitScript(() => {
		const originalMatchMedia = window.matchMedia.bind(window);
		window.matchMedia = (query) => {
			if (query === "(display-mode: standalone)") {
				return {
					matches: true,
					media: query,
					onchange: null,
					addListener() {
						return undefined;
					},
					removeListener() {
						return undefined;
					},
					addEventListener() {
						return undefined;
					},
					removeEventListener() {
						return undefined;
					},
					dispatchEvent() {
						return true;
					},
				};
			}
			return originalMatchMedia(query);
		};
		Object.defineProperty(navigator, "standalone", {
			configurable: true,
			get() {
				return true;
			},
		});
	});

	await page.goto("/");
	await expect(page).toHaveURL(/\/chats\/main$/);
	await expectPageContentMounted(page);
	await expect(page.locator("html")).toHaveClass(/pwa-standalone/);

	await page.evaluate(() => {
		document.documentElement.style.setProperty("--safe-top", "24px");
		document.documentElement.style.setProperty("--safe-bottom", "18px");
	});

	const layout = await page.evaluate(() => {
		const body = getComputedStyle(document.body);
		const header = getComputedStyle(document.querySelector("header"));
		const inputRow = getComputedStyle(document.querySelector(".chat-input-row"));
		return {
			bodyPaddingTop: parseFloat(body.paddingTop),
			headerPaddingTop: parseFloat(header.paddingTop),
			inputPaddingBottom: parseFloat(inputRow.paddingBottom),
		};
	});

	expect(layout.bodyPaddingTop).toBe(0);
	expect(layout.headerPaddingTop).toBeGreaterThan(24);
	expect(layout.inputPaddingBottom).toBeGreaterThan(18);
	expect(pageErrors).toEqual([]);
});

const routeCases = [
	{
		path: "/settings/crons",
		expectedUrl: /\/settings\/crons$/,
		heading: "Cron jobs",
	},
	{
		path: "/monitoring",
		expectedUrl: /\/settings\/monitoring$/,
		heading: "Monitoring",
	},
	{
		path: "/skills",
		expectedUrl: /\/settings\/skills$/,
		heading: "Skills",
	},
	{
		path: "/projects",
		expectedUrl: /\/settings\/projects$/,
		heading: "Projects",
	},
	{
		path: "/settings",
		expectedUrl: /\/settings\/profile$/,
		heading: "User profile",
	},
];

for (const routeCase of routeCases) {
	test(`route ${routeCase.path} renders without uncaught errors`, async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await page.goto(routeCase.path);

		await expect(page).toHaveURL(routeCase.expectedUrl);
		await expectPageContentMounted(page);
		await expect(
			page.getByRole("heading", {
				name: routeCase.heading,
				exact: true,
			}),
		).toBeVisible();

		expect(pageErrors).toEqual([]);
	});
}
