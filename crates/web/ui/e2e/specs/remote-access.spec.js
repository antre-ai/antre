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
		const modes = page.getByRole("radiogroup", { name: "Mode", exact: true });
		await expect(modes.getByRole("radio", { name: "Off", exact: true })).toBeChecked();
		await modes.getByRole("radio", { name: "Off", exact: true }).focus();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		await expect(modes.getByRole("radio", { name: "Funnel", exact: true })).toBeFocused();
		await expect(modes.getByRole("radio", { name: "Off", exact: true })).toBeChecked();
		expect(requested).toEqual([]);

		await modes.getByRole("radio", { name: "Serve", exact: true }).click();
		await expect(modes.getByRole("radio", { name: "Serve", exact: true })).toBeChecked();
		await expect(page.getByRole("tab", { name: /Tailscale/ })).toContainText("Serve");
		await expect(page.getByRole("link", { name: /antre-box/ })).toHaveAttribute(
			"href",
			"https://antre-box.example.ts.net",
		);
		expect(requested).toEqual(["serve"]);
		expect(pageErrors).toEqual([]);
	});

	for (const { tab, path, host, refusal } of [
		{ tab: /ngrok/, path: "ngrok", host: "Reserved domain", refusal: "ngrok requires an authtoken" },
		{ tab: /Cloudflare/, path: "cloudflare-tunnel", host: "Hostname", refusal: "Cloudflare Tunnel requires a token" },
	]) {
		test(`${path}: a refused change says why and keeps the form`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await mockStatuses(page);
			await page.route(`**/api/${path}/config`, (route) =>
				route.fulfill({ status: 400, json: { code: "CONFIG_INVALID", error: refusal } }),
			);

			await navigateAndWait(page, "/settings/remote-access");
			await page.getByRole("tab", { name: tab }).click();
			await page.getByLabel(host, { exact: true }).fill("antre.example.com");
			await page.getByRole("button", { name: /^Enable/ }).click();

			await expect(page.getByRole("alert")).toHaveText(refusal);
			await expect(page.getByLabel(host, { exact: true })).toHaveValue("antre.example.com");
			// The server refused: the page must not claim that the tunnel is on.
			await expect(page.getByRole("button", { name: /^Enable/ })).toBeVisible();
			expect(pageErrors).toEqual([]);
		});
	}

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
		await page.getByRole("button", { name: "Delete current token", exact: true }).click();
		const question = page.getByRole("alertdialog");
		await question.getByRole("button", { name: "Delete current token", exact: true }).click();
		await expect(
			page.getByText("The saved config token will be deleted when you save.", { exact: true }),
		).toBeVisible();
		expect(saved).toEqual([]);

		await page.getByRole("button", { name: "Save ngrok settings", exact: true }).click();
		await expect(page.getByText("ngrok settings applied.", { exact: true })).toBeVisible();
		await expect(page.getByText("No authtoken configured yet", { exact: true })).toBeVisible();
		expect(saved).toEqual([{ enabled: false, authtoken: "", clear_authtoken: true, domain: "" }]);
		expect(pageErrors).toEqual([]);
	});

	test("a missing tool offers its install page, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockStatuses(page);
		await navigateAndWait(page, "/settings/remote-access");
		await expect(page.getByRole("radio", { name: "Désactivé", exact: true })).toBeChecked();
		await page.getByRole("tab", { name: /NetBird/ }).click();
		await expect(page.getByRole("link", { name: "Installer NetBird", exact: true })).toHaveAttribute(
			"href",
			"https://docs.netbird.io/how-to/installation",
		);
		expect(pageErrors).toEqual([]);
	});
});
