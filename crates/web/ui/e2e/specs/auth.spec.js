const { expect, test } = require("../base-test");
const { expectReadableControls } = require("../contrast");
const { expectPageContentMounted, watchPageErrors } = require("../helpers");

/**
 * Auth tests verify authentication behavior on the shared server.
 *
 * Since the test server runs on localhost with seeded identity (no password),
 * auth is bypassed. These tests verify that bypass behavior and the auth
 * status API. Setting a password requires a setup code printed to the
 * server's terminal, which is not capturable from Playwright — so
 * password/login flow tests are deferred to manual QA or a dedicated
 * test harness.
 */
test.describe("Authentication", () => {
	test("auth status API returns expected state on localhost", async ({ request }) => {
		const resp = await request.get("/api/auth/status");
		expect(resp.ok()).toBeTruthy();

		const data = await resp.json();
		// On localhost with no password set, auth is bypassed
		expect(data.authenticated).toBeTruthy();
		expect(data.setup_required).toBeFalsy();
	});

	test("pages load without login prompt on localhost", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/");

		// Should NOT redirect to /login since auth is bypassed on localhost.
		// Depending on identity setup state, app can land in chats or onboarding.
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/(?:chats\/.+|onboarding)$/);

		const pathname = new URL(page.url()).pathname;
		if (/^\/chats\/.+/.test(pathname)) {
			await expectPageContentMounted(page);
		} else {
			await expect(
				page.getByRole("heading", {
					name: /Protect Antre|Set up your identity/,
				}),
			).toBeVisible();
		}
		expect(pageErrors).toEqual([]);
	});

	test("API endpoints work without auth on localhost", async ({ request }) => {
		// Protected endpoints should work without auth on localhost
		const resp = await request.get("/api/bootstrap");
		expect(resp.ok()).toBeTruthy();
	});

	test("sealed vault does not hide unencrypted session list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const session = {
			key: "main",
			label: "Main chat",
			preview: "hello",
			updatedAt: Date.now(),
			messageCount: 1,
		};

		await page.addInitScript((seedSession) => {
			const origFetch = window.fetch;
			window.fetch = function (...args) {
				var url = typeof args[0] === "string" ? args[0] : args[0].url;
				if (url.endsWith("/api/auth/status")) {
					return Promise.resolve(
						new Response(
							JSON.stringify({
								authenticated: true,
								setup_required: false,
								auth_disabled: false,
								localhost_only: true,
								has_password: false,
								has_passkeys: false,
								setup_complete: false,
							}),
							{
								status: 200,
								headers: { "Content-Type": "application/json" },
							},
						),
					);
				}
				return origFetch.apply(this, args);
			};

			Object.defineProperty(window, "__ANTRE__", {
				configurable: true,
				set(value) {
					var next = value || {};
					next.vault_status = "sealed";
					next.sessions_recent = [seedSession];
					Object.defineProperty(window, "__ANTRE__", {
						value: next,
						writable: true,
						configurable: true,
					});
				},
				get() {
					return undefined;
				},
			});
		}, session);

		await page.route("**/api/bootstrap*", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					channels: null,
					models: [],
					projects: [],
					sandbox: null,
					counts: null,
				}),
			});
		});
		await page.route("**/api/sessions*", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					sessions: [session],
					hasMore: false,
					nextCursor: null,
					total: 1,
				}),
			});
		});

		await page.goto("/chats/main");
		await expectPageContentMounted(page);
		// Verify session is visible in the sidebar (not hidden by vault-sealed state).
		// Use the sidebar item selector because getByText("Main chat") also matches
		// hidden modal mounts for the session header.
		await expect(page.locator('.session-item[data-session-key="main"]')).toBeVisible();
		await expect(page.getByText("Vault is sealed", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("auth disabled banner not shown on localhost", async ({ page }) => {
		await page.goto("/");
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/(?:chats\/.+|onboarding)$/);

		const pathname = new URL(page.url()).pathname;
		if (/^\/chats\/.+/.test(pathname)) {
			await expectPageContentMounted(page);
		}

		// The auth-disabled banner should not be visible on localhost default config
		const banner = page.locator("#authDisabledBanner");
		await expect(banner).toBeHidden();
	});

	test("localhost bypass hides logout and explains sign-out behavior", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => {
			const origFetch = window.fetch;
			window.fetch = function (...args) {
				var url = typeof args[0] === "string" ? args[0] : args[0].url;
				if (url.endsWith("/api/auth/status")) {
					return Promise.resolve(
						new Response(
							JSON.stringify({
								authenticated: true,
								setup_required: false,
								auth_disabled: false,
								localhost_only: true,
								has_password: false,
								has_passkeys: false,
								setup_complete: false,
							}),
							{
								status: 200,
								headers: { "Content-Type": "application/json" },
							},
						),
					);
				}
				if (url.endsWith("/api/auth/passkeys")) {
					return Promise.resolve(
						new Response(JSON.stringify({ passkeys: [] }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}
				if (url.endsWith("/api/auth/api-keys")) {
					return Promise.resolve(
						new Response(JSON.stringify({ api_keys: [] }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}
				return origFetch.apply(this, args);
			};
		});

		// The account menu lives in the chat sidebar; Settings replaces that sidebar.
		await page.goto("/");
		await expectPageContentMounted(page);
		await page.getByRole("button", { name: "Settings and account", exact: true }).click();
		await expect(page.getByRole("menu")).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Log out", exact: true })).toHaveCount(0);
		await page.keyboard.press("Escape");

		await page.goto("/settings/security");
		await expectPageContentMounted(page);
		await expect(page.getByRole("heading", { name: "Authentication" })).toBeVisible();
		await expect(
			page.getByText("Only this machine can open Antre, and it does so without a login.", { exact: false }),
		).toBeVisible();
		await expect(page.getByText("logging out does nothing", { exact: false })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("setup page is accessible", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/setup");
		await page.waitForLoadState("networkidle");
		await expect
			.poll(() => {
				const pathname = new URL(page.url()).pathname;
				return /^\/setup$/.test(pathname) || /^\/onboarding$/.test(pathname) || /^\/chats\//.test(pathname);
			})
			.toBeTruthy();

		const pathname = new URL(page.url()).pathname;
		if (/^\/chats\//.test(pathname)) {
			await expectPageContentMounted(page);
		} else {
			await expect(
				page.getByRole("heading", {
					name: /^(Protect Antre|Set up your identity|Import from OpenClaw|Import your data|Add a model|Voice \(optional\)|Remote access|Connect a channel|Setup summary)$/,
				}),
			).toBeVisible();
		}

		expect(pageErrors).toEqual([]);
	});

	test("security settings page shows auth options", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/settings/security");
		await page.waitForLoadState("networkidle");

		const pathname = new URL(page.url()).pathname;
		if (/^\/onboarding$/.test(pathname)) {
			await expect(
				page.getByRole("heading", {
					name: /Protect Antre|Set up your identity/,
				}),
			).toBeVisible();
			expect(pageErrors).toEqual([]);
			return;
		}

		await expectPageContentMounted(page);
		await expect(page.getByRole("heading", { name: "Authentication" })).toBeVisible();
		await expect(page.getByRole("heading", { name: "Passkeys", exact: true })).toBeVisible();
		await expect(page.getByRole("heading", { name: "API keys", exact: true })).toBeVisible();
		await page.getByText("Technical details", { exact: true }).click();
		for (const token of ["api_key", "auth", "connect"]) {
			await expect(page.locator("p code").getByText(token, { exact: true })).toBeVisible();
		}
		expect(pageErrors).toEqual([]);
	});

	test("removing authentication requires confirmation and can be cancelled", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/auth/status", (route) =>
			route.fulfill({
				json: {
					authenticated: true,
					setup_required: false,
					auth_disabled: false,
					localhost_only: true,
					has_password: true,
					has_passkeys: false,
					setup_complete: true,
				},
			}),
		);
		await page.goto("/settings/security");
		await expectPageContentMounted(page);
		await expect(page.getByRole("heading", { name: "Danger zone", exact: true })).toBeVisible();
		await expect(
			page.getByText(
				"This turns authentication off. Your password, all passkeys, all API keys, all login sessions, and all SSH keys and targets are deleted. Antre is then open to anyone who can reach it over the network, with the machine that runs it.",
				{ exact: true },
			),
		).toBeVisible();
		let resets = 0;
		await page.route("**/api/auth/reset", (route) => {
			resets += 1;
			return route.fulfill({ status: 500, body: "not in this test" });
		});
		await page.getByRole("button", { name: "Delete all login methods", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Delete all login methods?", exact: true });
		await expect(question).toContainText("all SSH keys and targets are deleted");
		await expect(question).toContainText("The SSH private keys cannot be recovered.");
		await expect(question).toContainText("This cannot be undone.");
		await expect(question.getByRole("button", { name: "Delete all login methods", exact: true })).toBeVisible();
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Delete all login methods", exact: true })).toBeVisible();
		expect(resets).toBe(0);
		expect(pageErrors).toEqual([]);
	});

	test("reset-auth localhost state keeps classic security controls", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => {
			const origFetch = window.fetch;
			window.fetch = function (...args) {
				var url = typeof args[0] === "string" ? args[0] : args[0].url;
				if (url.endsWith("/api/auth/status")) {
					return Promise.resolve(
						new Response(
							JSON.stringify({
								authenticated: true,
								setup_required: false,
								auth_disabled: true,
								localhost_only: true,
								has_password: false,
								has_passkeys: false,
								setup_complete: false,
							}),
							{
								status: 200,
								headers: { "Content-Type": "application/json" },
							},
						),
					);
				}
				if (url.endsWith("/api/auth/passkeys")) {
					return Promise.resolve(
						new Response(JSON.stringify({ passkeys: [] }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}
				if (url.endsWith("/api/auth/api-keys")) {
					return Promise.resolve(
						new Response(JSON.stringify({ api_keys: [] }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}
				return origFetch.apply(this, args);
			};
		});

		await page.goto("/settings/security");
		await expectPageContentMounted(page);
		await expect(page).toHaveURL(/\/settings\/security$/);
		await expect(page.getByRole("heading", { name: "Authentication" })).toBeVisible();
		const localNote = page.getByText("Only this machine can open Antre, and it does so without a login.", {
			exact: false,
		});
		await expect(localNote).toBeVisible();
		await expect(localNote).toHaveCount(1);
		await expect(localNote).toContainText("logging out does nothing");
		await expect(page.getByRole("heading", { name: "Set a password" })).toBeVisible();
		await expect(page.getByRole("heading", { name: "Passkeys" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Set up authentication" })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("setting password after reset shows recovery key before login", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => {
			if (localStorage.getItem("__e2eCredentialSet") === null) {
				localStorage.setItem("__e2eCredentialSet", "0");
			}

			const origFetch = window.fetch;
			window.fetch = function (...args) {
				var url = typeof args[0] === "string" ? args[0] : args[0].url;
				var credentialSet = localStorage.getItem("__e2eCredentialSet") === "1";

				if (url.endsWith("/api/auth/status")) {
					var status = credentialSet
						? {
								authenticated: false,
								setup_required: false,
								auth_disabled: false,
								localhost_only: true,
								has_password: true,
								has_passkeys: false,
								setup_complete: true,
								webauthn_available: true,
								passkey_origins: ["http://localhost"],
							}
						: {
								authenticated: true,
								setup_required: false,
								auth_disabled: true,
								localhost_only: true,
								has_password: false,
								has_passkeys: false,
								setup_complete: false,
								webauthn_available: true,
								passkey_origins: ["http://localhost"],
							};
					return Promise.resolve(
						new Response(JSON.stringify(status), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}

				if (url.endsWith("/api/auth/password/change")) {
					localStorage.setItem("__e2eCredentialSet", "1");
					return Promise.resolve(
						new Response(JSON.stringify({ ok: true, recovery_key: "test-recovery-key-1234" }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}

				if (url.endsWith("/api/auth/passkeys")) {
					return Promise.resolve(
						new Response(JSON.stringify({ passkeys: [] }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}

				if (url.endsWith("/api/auth/api-keys")) {
					return Promise.resolve(
						new Response(JSON.stringify({ api_keys: [] }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}

				return origFetch.apply(this, args);
			};
		});

		await page.goto("/settings/security");
		await expectPageContentMounted(page);
		await expect(page.getByRole("heading", { name: /Authentication|Security/ })).toBeVisible();
		var passwordForm = page.locator("form").first();
		var passwordInputs = passwordForm.locator("input[type='password']");
		await passwordInputs.first().fill("testpass1234");
		await passwordInputs.nth(1).fill("testpass1234");
		await passwordForm.getByRole("button", { name: "Set the password" }).click();
		await expect(page.getByText("The vault is ready. Save this recovery key", { exact: true })).toBeVisible();
		await expect(page.getByRole("group", { name: "Recovery key", exact: true })).toContainText(
			"test-recovery-key-1234",
		);
		await expect.poll(() => new URL(page.url()).pathname).toBe("/settings/security");
		await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeVisible();
		await page.evaluate(async () => {
			const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			const appUrl = new URL(appScript.src, window.location.origin);
			const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			const i18n = await import(`${prefix}js/i18n.js`);
			await i18n.setLocale("fr");
		});
		await expect(page.getByRole("heading", { name: "Authentification", exact: true })).toBeVisible();
		await expect(
			page.getByText("Le coffre est prêt. Conservez cette clé de récupération", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByText(
				"Cette clé ne sera plus affichée. Vous en aurez besoin pour déverrouiller le coffre si vous oubliez votre mot de passe.",
				{ exact: true },
			),
		).toBeVisible();
		await expect(page.getByRole("group", { name: "Clé de récupération", exact: true })).toContainText(
			"test-recovery-key-1234",
		);
		await page.getByRole("button", { name: "Se connecter", exact: true }).click();
		await expect.poll(() => new URL(page.url()).pathname).toBe("/login");
		expect(pageErrors).toEqual([]);
	});

	test("logout button updates after runtime auth status change", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => {
			const origFetch = window.fetch;
			window.__e2eAuthStatus = { hasPasskeyCredential: false };

			window.fetch = function (...args) {
				var url = typeof args[0] === "string" ? args[0] : args[0].url;
				if (url.endsWith("/api/auth/status")) {
					return Promise.resolve(
						new Response(
							JSON.stringify({
								authenticated: true,
								setup_required: false,
								auth_disabled: false,
								localhost_only: true,
								has_password: false,
								has_passkeys: !!window.__e2eAuthStatus.hasPasskeyCredential,
							}),
							{
								status: 200,
								headers: { "Content-Type": "application/json" },
							},
						),
					);
				}
				return origFetch.apply(this, args);
			};
		});

		await page.goto("/");
		await expectPageContentMounted(page);

		const accountBtn = page.getByRole("button", { name: "Settings and account", exact: true });
		const signOut = page.getByRole("menuitem", { name: "Log out", exact: true });
		await accountBtn.click();
		await expect(signOut).toHaveCount(0);
		await page.keyboard.press("Escape");

		await page.evaluate(() => {
			window.__e2eAuthStatus.hasPasskeyCredential = true;
			window.dispatchEvent(new CustomEvent("antre:auth-status-changed"));
		});

		await accountBtn.click();
		await expect(signOut).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("settings tab title and favicon are the app's, not an agent's", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.goto("/settings/profile");
		await expect(page.locator(".settings-nav-item").first()).toBeVisible();

		const branch = await page.evaluate(() => window.__ANTRE__?.git_branch || "");
		await expect.poll(() => page.title()).toBe(branch ? `[${branch}] Antre` : "Antre");
		await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute("href", /\/icons\/icon-96\.png$/);

		expect(pageErrors).toEqual([]);
	});
});

/**
 * Login page tests. The login page is a standalone HTML page (login.html)
 * served at /login, separate from the main SPA. It fetches /api/auth/status
 * to determine which auth methods to show.
 *
 * We use addInitScript to inject fetch mocks directly into the page's JS
 * context before any module scripts run. This is more reliable than
 * page.route() for standalone pages with module scripts.
 */
test.describe("Login page", () => {
	/**
	 * Mock auth status via init script. Overrides fetch() in the page
	 * context BEFORE any module scripts run, ensuring the mock intercepts
	 * when login-app.js fetches /api/auth/status.
	 */
	function mockAuthStatus(page, overrides = {}) {
		const defaults = {
			authenticated: false,
			setup_required: false,
			auth_disabled: false,
			localhost_only: false,
			has_password: true,
			has_passkeys: false,
		};
		const status = { ...defaults, ...overrides };
		return page.addInitScript((mockStatus) => {
			const origFetch = window.fetch;
			window.fetch = function (...args) {
				var url = typeof args[0] === "string" ? args[0] : args[0].url;
				if (url.endsWith("/api/auth/status")) {
					return Promise.resolve(
						new Response(JSON.stringify(mockStatus), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}
				return origFetch.apply(this, args);
			};
		}, status);
	}

	test("login page is a standalone page without app chrome", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockAuthStatus(page);

		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("/login");
		await expect(page.getByRole("heading", { name: "Antre", exact: true })).toBeVisible();
		await expect(page.locator(".entry-card")).toHaveCSS("animation-name", "none");

		// Login page is standalone — no header or sessions panel in the DOM
		expect(await page.locator("header").count()).toBe(0);
		expect(await page.locator("#sessionsPanel").count()).toBe(0);
		// A toast is only drawn, and read out, where this region is.
		await expect(page.locator("#hostsRoot [aria-live='polite']")).toHaveCount(1);

		expect(pageErrors).toEqual([]);
	});

	test("login page renders password form", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockAuthStatus(page, { has_password: true, has_passkeys: false });

		await page.goto("/login");

		await expect(page.getByPlaceholder("Enter your password")).toBeVisible();
		await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Log in with a passkey" })).not.toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("login page is branded Antre, not after an agent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockAuthStatus(page);

		await page.goto("/login");
		await expect(page.getByRole("heading", { name: "Antre", exact: true })).toBeVisible();
		await expect(page).toHaveTitle("Antre");
		await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute("href", /\/icons\/icon-96\.png$/);

		expect(pageErrors).toEqual([]);
	});

	test("login page shows subtitle", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockAuthStatus(page);

		await page.goto("/login");
		await expect(page.getByText("Log in to continue", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("login page shows vault notice when vault is locked", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockAuthStatus(page);
		await page.addInitScript(() => {
			Object.defineProperty(window, "__ANTRE__", {
				configurable: true,
				set(value) {
					var next = value || {};
					next.vault_status = "sealed";
					Object.defineProperty(window, "__ANTRE__", {
						value: next,
						writable: true,
						configurable: true,
					});
				},
				get() {
					return undefined;
				},
			});
		});

		await page.goto("/login");
		const card = page.locator("#loginRoot");
		await expect(card.getByText("The vault is locked. Log in to unlock it.", { exact: true })).toBeVisible();

		await page.evaluate(() => localStorage.setItem("antre-locale", "fr"));
		await page.reload();
		await expect(
			card.getByText("Le coffre est verrouillé. Connectez-vous pour le déverrouiller.", { exact: true }),
		).toBeVisible();
		await expectReadableControls(page, "login with a locked vault", "#loginRoot .an-banner *");
		expect(pageErrors).toEqual([]);
	});

	test("login page shows both methods when password and passkeys are set", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockAuthStatus(page, { has_password: true, has_passkeys: true });

		await page.goto("/login");

		await expect(page.getByPlaceholder("Enter your password")).toBeVisible();
		await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Log in with a passkey" })).toBeVisible();
		await expect(page.locator("#loginRoot").getByText("or", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("login page shows only passkey when no password is set", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockAuthStatus(page, { has_password: false, has_passkeys: true });

		await page.goto("/login");

		await expect(page.getByRole("button", { name: "Log in with a passkey" })).toBeVisible();
		await expect(page.getByPlaceholder("Enter your password")).not.toBeVisible();
		await expect(page.locator("#loginRoot").getByText("or", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("login page shows error on wrong password", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		// Mock both auth status and login endpoints via init script
		await page.addInitScript(() => {
			var origFetch = window.fetch;
			window.fetch = function (...args) {
				var url = typeof args[0] === "string" ? args[0] : args[0].url;
				if (url.endsWith("/api/auth/status")) {
					return Promise.resolve(
						new Response(
							JSON.stringify({
								authenticated: false,
								setup_required: false,
								auth_disabled: false,
								localhost_only: false,
								has_password: true,
								has_passkeys: false,
							}),
							{ status: 200, headers: { "Content-Type": "application/json" } },
						),
					);
				}
				if (url.endsWith("/api/auth/login")) {
					return Promise.resolve(
						new Response(JSON.stringify({ error: "invalid password" }), {
							status: 401,
							headers: { "Content-Type": "application/json" },
						}),
					);
				}
				return origFetch.apply(this, args);
			};
		});

		await page.goto("/login");

		await page.getByPlaceholder("Enter your password").fill("wrong-password");
		await page.getByRole("button", { name: "Log in", exact: true }).click();

		const password = page.getByLabel("Password", { exact: true });
		await expect(password).toHaveAccessibleDescription("Wrong password. Try again.");
		await expect(password).toHaveAttribute("aria-invalid", "true");
		await expect(password).toBeFocused();
		await password.fill("another-password");
		await expect(page.getByText("Wrong password. Try again.", { exact: true })).toHaveCount(0);
		await expect(password).not.toHaveAttribute("aria-invalid");
		expect(pageErrors).toEqual([]);
	});

	for (const { locale, title, retry, signIn } of [
		{ locale: "en", title: "Antre does not answer", retry: "Retry", signIn: "Log in to continue" },
		{ locale: "fr", title: "Antre ne répond pas", retry: "Réessayer", signIn: "Connectez-vous pour continuer" },
	]) {
		test(`login page says that the server does not answer, and tries again (${locale})`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.addInitScript((value) => localStorage.setItem("antre-locale", value), locale);
			let answers = false;
			await page.route("**/api/auth/status", (route) =>
				answers
					? route.fulfill({ json: { authenticated: false, has_password: true, has_passkeys: false } })
					: route.fulfill({ status: 500, body: "broken" }),
			);
			await page.goto("/login");

			await expect(page.getByTestId("entry-brand").locator("svg")).toBeVisible();
			await expect(page.getByRole("alert")).toContainText(title);
			answers = true;
			await page.getByRole("button", { name: retry, exact: true }).click();
			await expect(page.getByText(signIn, { exact: true })).toBeVisible();
			await expect(page.getByRole("alert")).toHaveCount(0);
			expect(pageErrors).toEqual([]);
		});
	}

	test("login page shows retry countdown and disables submit when rate limited", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await page.addInitScript(() => {
			var origFetch = window.fetch;
			window.fetch = function (...args) {
				var url = typeof args[0] === "string" ? args[0] : args[0].url;
				if (url.endsWith("/api/auth/status")) {
					return Promise.resolve(
						new Response(
							JSON.stringify({
								authenticated: false,
								setup_required: false,
								auth_disabled: false,
								localhost_only: false,
								has_password: true,
								has_passkeys: false,
							}),
							{ status: 200, headers: { "Content-Type": "application/json" } },
						),
					);
				}
				if (url.endsWith("/api/auth/login")) {
					return Promise.resolve(
						new Response(
							JSON.stringify({
								error: "too many requests",
								retry_after_seconds: 4,
							}),
							{
								status: 429,
								headers: {
									"Content-Type": "application/json",
									"Retry-After": "4",
								},
							},
						),
					);
				}
				return origFetch.apply(this, args);
			};
		});

		await page.goto("/login");
		await page.getByPlaceholder("Enter your password").fill("wrong-password");

		const signInBtn = page.locator('button[type="submit"]');
		await signInBtn.click();

		const error = page.getByRole("alert");
		await expect(error).toContainText("Too many attempts");
		await expect(error).not.toContainText("try again in");
		// The server did not look at the password: it is not said to be wrong.
		await expect(page.getByText("Wrong password. Try again.")).toHaveCount(0);
		await expect(signInBtn).toBeDisabled();
		await expect(signInBtn).toContainText("Try again in 4s");

		await expect.poll(async () => await signInBtn.textContent()).toMatch(/Try again in [1-3]s/);

		await expect.poll(async () => await signInBtn.isDisabled(), { timeout: 6000 }).toBe(false);
		await expect(signInBtn).toContainText("Log in");

		expect(pageErrors).toEqual([]);
	});

	test("login page redirects to / when already authenticated", async ({ page }) => {
		// On the test server, /api/auth/status returns authenticated: true
		// (localhost bypass). The login page should detect this and redirect.
		const pageErrors = watchPageErrors(page);
		await page.goto("/login");
		await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/(?:chats\/.+|onboarding)$/);
		expect(pageErrors).toEqual([]);
	});

	test("auth status API provides required fields for login page", async ({ request }) => {
		const resp = await request.get("/api/auth/status");
		expect(resp.ok()).toBeTruthy();
		const data = await resp.json();
		expect(data).toHaveProperty("authenticated");
		expect(data).toHaveProperty("has_password");
		expect(data).toHaveProperty("has_passkeys");
	});
});
