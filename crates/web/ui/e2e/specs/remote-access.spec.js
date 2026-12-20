const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

const TAILSCALE = {
	installed: true,
	version: "1.80.2-abc",
	tailnet: "example.ts.net",
	tailscale_up: true,
	mode: "off",
	hostname: "antre-box.example.ts.net",
	url: "https://antre-box.example.ts.net",
};

/** Answers the status of the four ways in; `overrides` replaces some of them. */
async function mockStatuses(page, overrides = {}) {
	const statuses = {
		tailscale: TAILSCALE,
		netbird: { installed: false },
		ngrok: { enabled: false, authtoken_source: "config", domain: "" },
		"cloudflare-tunnel": { enabled: false, token_source: null, hostname: "" },
		...overrides,
	};
	for (const [name, json] of Object.entries(statuses)) {
		await page.route(`**/api/${name}/status`, (route) => route.fulfill({ json: statuses[name] ?? json }));
	}
	return statuses;
}

test.describe("Remote access", () => {
	test("the arrows move among the Tailscale modes without applying one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const statuses = await mockStatuses(page);
		const requested = [];
		await page.route("**/api/tailscale/configure", (route) => {
			const { mode } = route.request().postDataJSON();
			requested.push(mode);
			statuses.tailscale = { ...TAILSCALE, mode };
			return route.fulfill({ json: { ok: true } });
		});

		await navigateAndWait(page, "/settings/remote-access");
		const modes = page.getByRole("radiogroup", { name: "Who can open Antre", exact: true });
		await expect(modes.getByRole("radio", { name: /^Off/ })).toBeChecked();
		await modes.getByRole("radio", { name: /^Off/ }).focus();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		await expect(modes.getByRole("radio", { name: /^Funnel/ })).toBeFocused();
		await expect(modes.getByRole("radio", { name: /^Off/ })).toBeChecked();
		expect(requested).toEqual([]);

		await modes.getByRole("radio", { name: /^Serve/ }).click();
		await expect(modes.getByRole("radio", { name: /^Serve/ })).toBeChecked();
		await expect(page.getByRole("tab", { name: /Tailscale/ })).toContainText("Serve");
		await expect(page.getByRole("link", { name: /antre-box/ })).toHaveAttribute(
			"href",
			"https://antre-box.example.ts.net",
		);
		expect(requested).toEqual(["serve"]);
		expect(pageErrors).toEqual([]);
	});

	test("Funnel says what it opens, and asks before it opens it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const statuses = await mockStatuses(page);
		const requested = [];
		await page.route("**/api/tailscale/configure", (route) => {
			const { mode } = route.request().postDataJSON();
			requested.push(mode);
			statuses.tailscale = { ...TAILSCALE, mode };
			return route.fulfill({ json: { ok: true } });
		});

		await navigateAndWait(page, "/settings/remote-access");
		const funnel = page.getByRole("radio", { name: /^Funnel/ });
		await expect(funnel).toContainText("Anyone on the internet, over HTTPS.");
		await funnel.click();
		const question = page.getByRole("alertdialog", {
			name: "Enable Funnel and open Antre to the internet?",
			exact: true,
		});
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect(page.getByRole("radio", { name: /^Off/ })).toBeChecked();
		expect(requested).toEqual([]);

		await funnel.click();
		await question.getByRole("button", { name: "Enable Funnel", exact: true }).click();
		await expect(funnel).toBeChecked();
		await expect(page.getByRole("tab", { name: /Tailscale/ })).toContainText("Funnel");
		expect(requested).toEqual(["funnel"]);
		expect(pageErrors).toEqual([]);
	});

	test("one notice, above the tabs, when nobody can sign in", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const statuses = await mockStatuses(page);
		await page.route("**/api/auth/status", async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), ...statuses.auth } });
		});
		statuses.auth = { auth_disabled: false, setup_complete: false, has_password: false };

		await navigateAndWait(page, "/settings/remote-access");
		const notice = page.getByText("Nobody can log in from outside yet", { exact: true });
		await expect(notice).toHaveCount(1);
		await page.getByRole("tab", { name: /ngrok/ }).click();
		await expect(notice).toHaveCount(1);
		await page.getByRole("button", { name: "Set up authentication", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/security$/);

		// A passkey alone is enough to sign in.
		statuses.auth = { auth_disabled: false, setup_complete: true, has_password: false };
		await navigateAndWait(page, "/settings/remote-access");
		await expect(page.getByRole("radio", { name: /^Off/ })).toBeChecked();
		await expect(notice).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	for (const { tab, path, host, code, refusal, shown } of [
		{
			tab: /ngrok/,
			path: "ngrok",
			host: "Reserved domain",
			code: "NGROK_CONFIG_INVALID",
			refusal: "ngrok requires an authtoken in config",
			shown: "Paste your ngrok token first.",
		},
		{
			tab: /Cloudflare/,
			path: "cloudflare-tunnel",
			host: "Host name",
			code: "CLOUDFLARE_TUNNEL_APPLY_FAILED",
			refusal: "cloudflared exited early",
			shown: "cloudflared exited early",
		},
	]) {
		test(`${path}: a refused change says why and keeps the form`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await mockStatuses(page, { "cloudflare-tunnel": { enabled: false, token_source: "config", hostname: "" } });
			await page.route(`**/api/${path}/config`, (route) =>
				route.fulfill({ status: 400, json: { code, error: refusal } }),
			);

			await navigateAndWait(page, "/settings/remote-access");
			await page.getByRole("tab", { name: tab }).click();
			await page.getByLabel(host, { exact: true }).fill("antre.example.com");
			await page.getByRole("button", { name: /^Enable/ }).click();

			await expect(page.getByRole("alert")).toHaveText(shown);
			await expect(page.getByLabel(host, { exact: true })).toHaveValue("antre.example.com");
			// The server refused: the page must not claim that the tunnel is on.
			await expect(page.getByRole("button", { name: /^Enable/ })).toBeVisible();
			expect(pageErrors).toEqual([]);
		});
	}

	test("a tunnel without its token asks for it in the field, and is not turned on", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockStatuses(page, { ngrok: { enabled: false, authtoken_source: null, domain: "" } });
		const sent = [];
		await page.route("**/api/ngrok/config", (route) => {
			sent.push(route.request().postDataJSON());
			return route.fulfill({ json: { ok: true } });
		});
		await navigateAndWait(page, "/settings/remote-access");
		await page.getByRole("tab", { name: /ngrok/ }).click();
		await page.getByRole("button", { name: /^Enable/ }).click();
		const token = page.getByLabel("Authentication token", { exact: true });
		await expect(token).toBeFocused();
		await expect(token).toHaveAccessibleDescription(/^Paste the authentication token first\./);
		expect(sent).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("what the tool answers is shown whole, with the page that allows it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockStatuses(page);
		const fix = "https://login.tailscale.com/f/serve?node=e2e";
		const error = `Serve is not enabled on your tailnet.\nTo enable, visit:\n\n  ${fix}\n\ntailscale exited with code 1`;
		await page.route("**/api/tailscale/configure", (route) =>
			route.fulfill({ status: 500, json: { code: "TAILSCALE_CONFIGURE_FAILED", error } }),
		);
		await navigateAndWait(page, "/settings/remote-access");
		await page.getByRole("radio", { name: /^Serve/ }).click();
		const alert = page.getByRole("alert");
		await expect(alert).toContainText("To enable, visit:");
		await expect(alert.getByRole("link", { name: fix })).toHaveAttribute("href", fix);
		expect(pageErrors).toEqual([]);
	});

	test("deleting the stored ngrok token asks first, and waits for Save", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockStatuses(page);
		const saved = [];
		await page.route("**/api/ngrok/config", (route) => {
			saved.push(route.request().postDataJSON());
			return route.fulfill({
				json: { ok: true, status: { enabled: false, authtoken_source: null, domain: "" } },
			});
		});

		await navigateAndWait(page, "/settings/remote-access");
		await page.getByRole("tab", { name: /ngrok/ }).click();
		await page.getByRole("button", { name: "Delete the current token", exact: true }).click();
		const question = page.getByRole("alertdialog");
		await question.getByRole("button", { name: "Delete the current token", exact: true }).click();
		await expect(page.getByText("The token will be deleted when you save.", { exact: true })).toBeVisible();
		expect(saved).toEqual([]);

		await page.getByRole("button", { name: "Save the ngrok settings", exact: true }).click();
		await expect(page.getByText("ngrok settings saved and applied", { exact: true })).toBeVisible();
		await expect(page.getByText("No token yet", { exact: true })).toBeVisible();
		expect(saved).toEqual([{ enabled: false, authtoken: "", clear_authtoken: true, domain: "" }]);
		expect(pageErrors).toEqual([]);
	});

	test("a missing tool offers its install page, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockStatuses(page);
		await navigateAndWait(page, "/settings/remote-access");
		await expect(page.getByRole("radio", { name: /^Désactivé/ })).toBeChecked();
		await page.getByRole("tab", { name: /NetBird/ }).click();
		await expect(page.getByRole("link", { name: "Installer NetBird", exact: true })).toHaveAttribute(
			"href",
			"https://docs.netbird.io/how-to/installation",
		);
		await page.getByRole("tab", { name: /Tailscale/ }).click();
		await page.getByRole("radio", { name: /^Funnel/ }).click();
		await expect(page.getByRole("alertdialog")).toHaveAccessibleName(
			"Activer Funnel et ouvrir Antre à Internet\u00a0?",
		);
		expect(pageErrors).toEqual([]);
	});
});
