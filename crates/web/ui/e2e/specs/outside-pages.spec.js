// The pages the server writes itself: they load nothing, and speak the language
// of the application when the browser has one, else the one of the request.

const { expect, test } = require("../base-test");
const { expectReadableControls, useTheme } = require("../contrast");
const { expectPageContentMounted, watchPageErrors } = require("../helpers");

const UNKNOWN_SHARE = "/share/00000000-0000-4000-8000-000000000000";

const PAGES = [
	{ path: "/definitely-not-a-route", status: 404, title: "Page not found", action: "Back to Antre", href: "/" },
	{
		path: "/setup-required",
		status: 200,
		title: "First-time setup",
		action: "Continue the setup",
		href: "/onboarding",
	},
	{ path: "/offline.html", status: 200, title: "You’re offline", action: "Try again", href: "" },
	{ path: "/auth/callback?state=x", status: 400, title: "Sign-in failed", action: "Back to Antre", href: "/" },
	{ path: UNKNOWN_SHARE, status: 404, title: "Conversation not found", action: "Open Antre", href: "/" },
];

const SCREENS = [
	{ name: "phone", width: 320, height: 568 },
	{ name: "desktop", width: 1280, height: 800 },
];

const GROUNDS = { light: "rgb(245, 247, 247)", dark: "rgb(13, 18, 20)" };

async function measure(page) {
	return page.evaluate(() => {
		const card = document.querySelector("main").getBoundingClientRect();
		const action = document.querySelector("main a").getBoundingClientRect();
		return {
			ground: getComputedStyle(document.documentElement).backgroundColor,
			left: card.left,
			right: innerWidth - card.right,
			overflow: document.documentElement.scrollWidth - innerWidth,
			actionHeight: action.height,
		};
	});
}

for (const theme of ["light", "dark"]) {
	test.describe(`Outside pages (${theme})`, () => {
		test.beforeEach(async ({ page }) => {
			await useTheme(page, theme);
		});

		for (const screen of SCREENS) {
			test(`share one look on a ${screen.name}`, async ({ page }) => {
				const pageErrors = watchPageErrors(page);
				await page.setViewportSize(screen);
				for (const { path, status, title, action, href } of PAGES) {
					const response = await page.goto(path);
					expect(response.status(), path).toBe(status);
					await expect(page).toHaveTitle(`${title} — Antre`);
					await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
					const links = page.getByRole("main").getByRole("link");
					await expect(links).toHaveCount(1);
					await expect(links).toHaveAccessibleName(action);
					await expect(links).toHaveAttribute("href", href);

					const look = await measure(page);
					expect(look.ground, `${path}: the style of the page must pass its policy`).toBe(GROUNDS[theme]);
					expect(look.left, path).toBeGreaterThanOrEqual(16);
					expect(look.right, path).toBeGreaterThanOrEqual(16);
					expect(look.overflow, path).toBe(0);
					expect(look.actionHeight, path).toBeGreaterThanOrEqual(44);
					await expectReadableControls(page, `${path} (${theme}, ${screen.name})`, "main *");
				}
				expect(pageErrors).toEqual([]);
			});
		}
	});
}

test("an unknown address leads back to the application", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await page.goto("/definitely-not-a-route");
	await page.getByRole("link", { name: "Back to Antre", exact: true }).click();
	await expect(page).toHaveURL(/\/chats\/main$/);
	await expectPageContentMounted(page);
	expect(pageErrors).toEqual([]);
});

test("the address of a page stays out of what it opens", async ({ page }) => {
	for (const { path } of PAGES) {
		const answer = await page.request.get(path, { headers: { accept: "text/html" } });
		expect(answer.headers()["referrer-policy"], path).toBe("no-referrer");
	}
	await page.goto(`${UNKNOWN_SHARE}?k=made-up-key`);
	const opened = page.waitForRequest((request) => request.isNavigationRequest());
	await page.getByRole("link", { name: "Open Antre", exact: true }).click();
	expect((await (await opened).allHeaders()).referer).toBeUndefined();
});

test("a mistyped file address shows the page, but a script gets plain text", async ({ page }) => {
	const response = await page.goto("/no-such-file.html");
	expect(response.status()).toBe(404);
	await expect(page.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();

	for (const path of ["/no-such-file.js", "/api/no-such-call", "/assets/no-such-asset.js"]) {
		const asked = await page.request.get(path, { headers: { accept: "*/*" } });
		expect(asked.status(), path).toBe(404);
		expect(await asked.text(), path).not.toContain("<html");
	}
});

test("the language picked in the application wins over the one of the browser", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
	const titles = [
		["/definitely-not-a-route", "Page introuvable"],
		["/setup-required", "Première configuration"],
		["/offline.html", "Vous êtes hors ligne"],
		["/auth/callback?error=access_denied", "Échec de la connexion"],
		[UNKNOWN_SHARE, "Conversation introuvable"],
	];
	for (const [path, title] of titles) {
		await page.goto(path);
		await expect(page.locator("html")).toHaveAttribute("lang", "fr");
		await expect(page).toHaveTitle(`${title} — Antre`);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
		await expect(page.getByRole("main").getByRole("link")).toHaveCount(1);
	}
	expect(pageErrors).toEqual([]);
});

test("the offline page follows the connection, in the language of the application", async ({ page, context }) => {
	await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
	await page.goto("/offline.html");
	await expect(page.getByRole("status")).toHaveText("");
	await context.setOffline(true);
	await expect(page.getByRole("status")).toHaveText("Toujours hors ligne.");
	const reloaded = page.waitForEvent("load");
	await context.setOffline(false);
	await reloaded;
	await expect(page.getByRole("status")).toHaveText("");

	await Promise.all([page.waitForEvent("load"), page.getByRole("link", { name: "Réessayer", exact: true }).click()]);
	await expect(page).toHaveURL(/\/offline\.html$/);
});

test("nothing the address holds is written in the page", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	const markup = encodeURIComponent('"><img src=x onerror="window.__pwned=1">');
	for (const path of [
		`/auth/callback?error=${markup}&error_description=${markup}`,
		`/auth/callback?code=${markup}&state=${markup}`,
		`/share/${markup}`,
		`/nowhere-${markup}`,
	]) {
		const response = await page.goto(path);
		expect(response.status(), path).toBeGreaterThanOrEqual(400);
		expect(await response.text(), path).not.toContain("onerror");
		expect(await page.evaluate(() => window.__pwned), path).toBeUndefined();
	}
	expect(pageErrors).toEqual([]);
});

for (const [locale, lang, title] of [
	["fr-CH", "fr", "Page introuvable"],
	["zh-CN", "zh", "找不到页面"],
	["zh-HK", "zh-TW", "找不到頁面"],
	["de-DE", "en", "Page not found"],
]) {
	test.describe(`Without scripts, in ${locale}`, () => {
		test.use({ javaScriptEnabled: false, locale, colorScheme: "dark" });

		test("the page speaks the language of the request and follows the system theme", async ({ page }) => {
			await page.goto("/definitely-not-a-route");
			await expect(page.locator("html")).toHaveAttribute("lang", lang);
			await expect(page).toHaveTitle(`${title} — Antre`);
			await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
			await expect(page.locator("html")).toHaveCSS("background-color", GROUNDS.dark);
		});
	});
}
