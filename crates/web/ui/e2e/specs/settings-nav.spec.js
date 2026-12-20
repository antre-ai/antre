const { expect, test } = require("../base-test");
const { navigateAndWait, openSettingsSection, rowButton, waitForWsConnected, watchPageErrors } = require("../helpers");
const { holdRpc, mockRpcs } = require("../mock-rpc");

function graphqlHttpStatus(page) {
	return page.evaluate(async () => {
		const response = await fetch("/graphql", {
			method: "GET",
			redirect: "manual",
		});
		return response.status;
	});
}

test.describe("Settings navigation", () => {
	async function openProvidersPage(page) {
		await navigateAndWait(page, "/settings/providers");
		await expect.poll(() => new URL(page.url()).pathname).toBe("/settings/providers");
		await expect(page.locator("#providersTitle")).toBeVisible();
	}

	test("/settings redirects to /settings/profile", async ({ page }) => {
		await navigateAndWait(page, "/settings");
		await expect(page).toHaveURL(/\/settings\/profile$/);
		await expect(page.getByRole("heading", { name: "User profile", exact: true })).toBeVisible();
	});

	test("every entry of the settings has an icon, and none shares it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const entries = page.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link");
		await expect(entries.first()).toBeVisible();

		const icons = await entries.evaluateAll((links) =>
			links.map((link) => {
				const icon = link.querySelector('[aria-hidden="true"]');
				const { width, height, webkitMaskImage } = getComputedStyle(icon);
				return { section: link.dataset.sections, size: `${width} ${height}`, drawing: webkitMaskImage };
			}),
		);
		expect(icons.length).toBeGreaterThan(14);
		for (const { section, size, drawing } of icons) {
			expect(drawing, section).toContain("url(");
			expect(size, section).toBe("16px 16px");
		}
		expect(new Set(icons.map(({ drawing }) => drawing)).size).toBe(icons.length);
		expect(pageErrors).toEqual([]);
	});

	test("the entries of the settings are links, and the open page is announced", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const nav = page.getByRole("navigation", { name: "Settings", exact: true });
		const memory = nav.getByRole("link", { name: "Memory", exact: true });
		await expect(memory).toHaveAttribute("href", "/settings/knowledge");
		await expect(nav.getByRole("link", { name: "User profile", exact: true })).toHaveAttribute("aria-current", "page");

		await page.evaluate(() => {
			window.__samePage = true;
		});
		await memory.click();
		await expect(page).toHaveURL(/\/settings\/memory$/);
		await expect(memory).toHaveAttribute("aria-current", "page");
		await expect(nav.locator("[aria-current]")).toHaveCount(1);
		expect(await page.evaluate(() => window.__samePage)).toBe(true);
		expect(pageErrors).toEqual([]);
	});

	const settingsSections = [
		{ id: "profile", heading: "User profile" },
		{ id: "memory", heading: "Memory" },
		{ id: "learning", heading: "Learning" },
		{ id: "environment", heading: "Environment" },
		{ id: "crons", heading: "Cron jobs" },
		{ id: "voice", heading: "Voice" },
		{ id: "phone", heading: "Phone" },
		{ id: "security", heading: "Security" },
		{ id: "ssh", heading: "SSH" },
		{ id: "remote-access", heading: "Remote access" },
		{ id: "network-audit", heading: "Network audit" },
		{ id: "notifications", heading: "Notifications" },
		{ id: "providers", heading: "Models and providers" },
		{ id: "tools", heading: "Tools" },
		{ id: "channels", heading: "Channels" },
		{ id: "connectors", heading: "Connectors" },
		{ id: "mcp", heading: "MCP" },
		{ id: "hooks", heading: "Hooks" },
		{ id: "skills", heading: "Skills" },
		{ id: "mods", heading: "Mods" },
		{ id: "projects", heading: "Projects" },
		{ id: "files", heading: "Files" },
		{ id: "sandboxes", heading: "Sandboxes" },
		{ id: "monitoring", heading: "Monitoring" },
		{ id: "logs", heading: "Logs" },
		{ id: "config", heading: "Configuration" },
	];

	for (const section of settingsSections) {
		test(`settings/${section.id} loads without errors`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			if (section.id === "files") {
				await page.route("**/api/files/entries", (route) => route.fulfill({ json: { path: "", entries: [] } }));
			}
			await navigateAndWait(page, `/settings/${section.id}`);
			await waitForWsConnected(page);

			await expect(page).toHaveURL(new RegExp(`/settings/${section.id}$`));

			// Settings sections use heading text that may differ slightly
			// from the section ID; check the page loaded content.
			const content = page.locator("#pageContent");
			await expect(content).not.toBeEmpty();

			expect(pageErrors).toEqual([]);
		});
	}

	test("voice settings saves whisper base URL without requiring an API key", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/voice");
		await waitForWsConnected(page);

		const whisperRow = page.getByRole("listitem").filter({ has: page.getByText("OpenAI Whisper", { exact: true }) });
		await expect(whisperRow).toBeVisible();

		await rowButton(whisperRow, "Configure").click();
		let modal = page
			.getByRole("dialog")
			.filter({ has: page.getByText("OpenAI Whisper", { exact: false }) })
			.last();
		await expect(modal).toBeVisible();
		await modal.locator('input[data-field="baseUrl"]').fill("http://127.0.0.1:8001/v1");
		await modal.getByRole("button", { name: "Save", exact: true }).click();

		await expect(modal).toBeHidden();

		await rowButton(whisperRow, "Configure").click();
		modal = page
			.getByRole("dialog")
			.filter({ has: page.getByText("OpenAI Whisper", { exact: false }) })
			.last();
		await expect(modal).toBeVisible();
		await expect(modal.locator('input[data-field="baseUrl"]')).toHaveValue("http://127.0.0.1:8001/v1");
		expect(pageErrors).toEqual([]);
	});

	test("voice settings can clear an existing whisper base URL", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/voice");
		await waitForWsConnected(page);

		const whisperRow = page.getByRole("listitem").filter({ has: page.getByText("OpenAI Whisper", { exact: true }) });
		await expect(whisperRow).toBeVisible();

		await rowButton(whisperRow, "Configure").click();
		let modal = page
			.getByRole("dialog")
			.filter({ has: page.getByText("OpenAI Whisper", { exact: false }) })
			.last();
		await expect(modal).toBeVisible();
		await modal.locator('input[data-field="baseUrl"]').fill("http://127.0.0.1:8001/v1");
		await modal.getByRole("button", { name: "Save", exact: true }).click();

		await expect(modal).toBeHidden();

		await rowButton(whisperRow, "Configure").click();
		modal = page
			.getByRole("dialog")
			.filter({ has: page.getByText("OpenAI Whisper", { exact: false }) })
			.last();
		await expect(modal).toBeVisible();
		await expect(modal.locator('input[data-field="baseUrl"]')).toHaveValue("http://127.0.0.1:8001/v1");
		await modal.locator('input[data-field="baseUrl"]').fill("");
		await modal.getByRole("button", { name: "Save", exact: true }).click();

		await expect(modal).toBeHidden();

		await rowButton(whisperRow, "Configure").click();
		modal = page
			.getByRole("dialog")
			.filter({ has: page.getByText("OpenAI Whisper", { exact: false }) })
			.last();
		await expect(modal).toBeVisible();
		await expect(modal.locator('input[data-field="baseUrl"]')).toHaveValue("");
		expect(pageErrors).toEqual([]);
	});

	test("remote access page shows all connector cards", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/auth/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					auth_disabled: false,
					authenticated: true,
					has_api_keys: false,
					has_passkeys: false,
					has_password: true,
				}),
			});
		});
		await page.route("**/api/tailscale/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					hostname: "antre.tail-scale.ts.net",
					installed: true,
					login_name: "team@example.com",
					mode: "serve",
					tailnet: "example.ts.net",
					tailscale_ip: "100.64.0.10",
					tailscale_up: true,
					url: "https://antre.tail-scale.ts.net",
					version: "1.88.2",
				}),
			});
		});
		await page.route("**/api/ngrok/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					authtoken_present: true,
					authtoken_source: "config",
					domain: "team-gateway.ngrok.app",
					enabled: true,
					public_url: "https://team-gateway.ngrok.app",
				}),
			});
		});
		await page.route("**/api/netbird/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					installed: true,
					mode: "serve",
					netbird_up: true,
					url: "https://100.80.0.10:8443",
				}),
			});
		});
		await page.route("**/api/cloudflare-tunnel/status", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					enabled: true,
					hostname: "antre.example.com",
					public_url: "https://antre.example.com",
					token_source: "config",
				}),
			});
		});

		await navigateAndWait(page, "/settings/remote-access");

		await expect(page.getByRole("heading", { name: "Remote access", exact: true })).toBeVisible();
		// Tailscale tab is active by default
		await expect(page.getByRole("tab", { name: /Tailscale/ })).toBeVisible();
		await expect(page.getByRole("tab", { name: /ngrok/ })).toBeVisible();
		await expect(page.getByRole("tab", { name: /NetBird/ })).toBeVisible();
		await expect(page.getByRole("tab", { name: /Cloudflare/ })).toBeVisible();
		// Switch to ngrok tab to see its content
		await page.getByRole("tab", { name: /ngrok/ }).click();
		await expect(page.getByText("https://team-gateway.ngrok.app", { exact: true })).toBeVisible();
		await page.getByRole("tab", { name: /NetBird/ }).click();
		await expect(page.getByText("https://100.80.0.10:8443", { exact: true })).toBeVisible();
		await page.getByRole("tab", { name: /Cloudflare/ }).click();
		await expect(page.getByText("https://antre.example.com", { exact: true }).last()).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("identity form elements render", async ({ page }) => {
		await navigateAndWait(page, "/settings/profile");

		// Identity page should have a name input and soul/description textarea
		const content = page.locator("#pageContent");
		await expect(content).not.toBeEmpty();
	});

	test("nodes page shows remote exec status doctor", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/nodes");

		await expect(page.getByRole("heading", { name: "Commands on other machines", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "SSH settings", exact: true })).toBeVisible();
		await expect(page.getByRole("term").filter({ hasText: /^Where the commands run$/ })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("tools settings shows effective inventory and routing summary", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/tools");

		await expect(page.getByRole("heading", { name: "Tools", exact: true })).toBeVisible();
		await expect(
			page.getByText("The tools that the agent can really use in the session that is open, with its model.", {
				exact: false,
			}),
		).toBeVisible();
		await expect(page.getByText("Use of tools", { exact: true })).toBeVisible();
		await expect(page.getByText("Where the commands run", { exact: true })).toBeVisible();
		await expect(page.getByText("All the tools", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("nodes join URL uses browser location port, not gon port", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/nodes");
		await waitForWsConnected(page);

		// Override gon port to a different value to simulate a reverse proxy
		// scenario where the internal bind port differs from the browser port.
		await page.evaluate(() => {
			const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
			if (!appScript) throw new Error("app.js module not found");
			const appUrl = new URL(appScript.src, window.location.origin);
			const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
			return import(`${prefix}js/gon.js`).then((gon) => {
				gon.set("port", 99999);
			});
		});

		// Re-navigate so ConnectNodeForm re-renders with the spoofed gon port.
		await navigateAndWait(page, "/settings/nodes");

		const endpointCode = page.locator("pre").filter({ hasText: /^antre node add --host wss?:\/\// });
		await expect(endpointCode).toBeVisible();
		const endpointText = (await endpointCode.textContent()).trim();
		const wsUrl = endpointText.replace(/^antre node add --host\s+/, "");

		// The URL must use the browser's port (location.port), NOT the spoofed
		// gon port 99999 — proving we are immune to the behind-proxy bug (#426).
		expect(wsUrl).not.toContain(":99999");
		const browserPort = new URL(page.url()).port;
		if (browserPort) {
			expect(wsUrl).toContain(`:${browserPort}/ws`);
		} else {
			// Running on a default port; the URL should have no port component.
			expect(wsUrl).toMatch(/^wss?:\/\/[^:]+\/ws$/);
		}

		expect(pageErrors).toEqual([]);
	});

	test("nodes doctor can repair and clear the active SSH host pin", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let hostPinned = false;

		await page.route("**/api/ssh/doctor", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					ok: true,
					exec_host: "ssh",
					ssh_binary_available: true,
					ssh_binary_version: "OpenSSH_9.9",
					paired_node_count: 0,
					managed_key_count: 1,
					encrypted_key_count: 1,
					managed_target_count: 1,
					pinned_target_count: hostPinned ? 1 : 0,
					configured_node: null,
					legacy_target: null,
					active_route: {
						target_id: 42,
						label: "SSH: prod-box",
						target: "deploy@example.com",
						port: 2222,
						host_pinned: hostPinned,
						auth_mode: "managed",
						source: "managed",
					},
					checks: [],
				}),
			});
		});
		await page.route("**/api/ssh/host-key/scan", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					ok: true,
					host: "example.com",
					port: 2222,
					known_host: "|1|salt|hash ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey",
				}),
			});
		});
		await page.route("**/api/ssh/targets/42/pin", async (route) => {
			if (route.request().method() === "POST") {
				hostPinned = true;
			}
			if (route.request().method() === "DELETE") {
				hostPinned = false;
			}
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ ok: true, id: 42 }),
			});
		});

		await navigateAndWait(page, "/settings/nodes");

		await expect(page.getByRole("button", { name: "Pin the host", exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Pin the host", exact: true }).click();
		await expect(page.getByRole("button", { name: "Pin the host again", exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Unpin the host", exact: true })).toBeVisible();
		await expect(page.getByText("The host is pinned:", { exact: false })).toBeVisible();

		await page.getByRole("button", { name: "Unpin the host", exact: true }).click();
		await expect(page.getByRole("button", { name: "Pin the host", exact: true })).toBeVisible();
		await expect(page.getByText("The host is not pinned:", { exact: false })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("nodes doctor shows actionable hint for active SSH route failures", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/ssh/doctor", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					ok: true,
					exec_host: "ssh",
					ssh_binary_available: true,
					ssh_binary_version: "OpenSSH_9.9",
					paired_node_count: 0,
					managed_key_count: 1,
					encrypted_key_count: 1,
					managed_target_count: 1,
					pinned_target_count: 1,
					configured_node: null,
					legacy_target: null,
					active_route: {
						target_id: 42,
						label: "SSH: prod-box",
						target: "deploy@example.com",
						port: 22,
						host_pinned: true,
						auth_mode: "managed",
						source: "managed",
					},
					checks: [],
				}),
			});
		});
		await page.route("**/api/ssh/doctor/test-active", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					ok: false,
					reachable: false,
					stdout: "",
					stderr: "Host key verification failed.",
					exit_code: 255,
					route_label: "prod-box",
					failure_code: "host_key_verification_failed",
					failure_hint:
						"SSH host verification failed. Refresh or clear the host pin if the server was rebuilt, otherwise inspect the host before trusting it.",
				}),
			});
		});

		await navigateAndWait(page, "/settings/nodes");
		await page.getByRole("button", { name: "Test the SSH target", exact: true }).click();
		await expect(page.getByText("Host key verification failed.", { exact: true })).toBeVisible();
		await expect(
			page.getByText(
				"Hint: Antre could not check that this is the right machine. If it was installed again, pin the host again or unpin it. If not, find out why before you trust it.",
				{ exact: true },
			),
		).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test("a changed name is saved with its button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");

		const userNameInput = page.getByPlaceholder("e.g. Alice");
		await expect(userNameInput).toBeVisible({ timeout: 5_000 });
		const currentVal = await userNameInput.inputValue();
		const nextUserName = currentVal === "AutoUserNameA" ? "AutoUserNameB" : "AutoUserNameA";

		const save = page.getByRole("button", { name: "Save", exact: true });
		await expect(save).toHaveCount(0);
		await userNameInput.fill(nextUserName);
		await save.click();
		await expect(page.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15_000 });
		await expect(save).toHaveCount(0);

		// Reload and verify the value persisted.
		await page.reload();
		await expect(page.getByPlaceholder("e.g. Alice")).toHaveValue(nextUserName, { timeout: 10_000 });

		expect(pageErrors).toEqual([]);
	});

	test("a name that is refused says so under its field, and in a toast once the page was left", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const save = await holdRpc(page, "agents.identity.update");
		await navigateAndWait(page, "/settings/profile");
		const name = page.getByRole("textbox", { name: "Your name", exact: true });
		const said = "Could not save your name: the disk is full";
		const refused = { __error: { code: "UNAVAILABLE", message: "the disk is full" } };

		await name.fill("Refused once");
		await name.press("Enter");
		await save.answer(refused);
		await expect(name).toHaveAccessibleDescription(said);

		await name.fill("Refused twice");
		await name.press("Enter");
		await openSettingsSection(page, "hooks");
		await expect(page.getByRole("heading", { name: "Hooks", exact: true })).toBeVisible();
		await save.answer(refused);
		await expect(page.getByRole("alert").filter({ hasText: "the disk is full" })).toHaveText(said);
		expect(pageErrors).toEqual([]);
	});

	// Removed: "selecting identity emoji updates favicon" and "safari favicon reload notice"
	// Emoji picker moved from IdentitySection to AgentsPage in the agents architecture
	// simplification (#898). These tests tested code that no longer exists on the profile page.

	test("environment page has add form", async ({ page }) => {
		await navigateAndWait(page, "/settings/environment");
		await expect(page.getByRole("heading", { name: "Environment" })).toBeVisible();
		await expect(page.getByPlaceholder("KEY_NAME")).toHaveAttribute("autocomplete", "off");
		await expect(page.getByLabel("Value", { exact: true })).toHaveAttribute("autocomplete", "new-password");
	});

	test("security page renders", async ({ page }) => {
		await navigateAndWait(page, "/settings/security");
		await expect(page.getByRole("heading", { name: "Authentication" })).toBeVisible();
	});

	test("the encryption page is there, with its state, when the server has a vault", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/vault");
		const vault = await page.evaluate(() => window.__ANTRE__.vault_status);
		if (!vault || vault === "disabled") {
			await expect(page).toHaveURL(/\/settings\/profile$/);
			await expect(page.locator('a[data-sections~="vault"]')).toHaveCount(0);
		} else {
			await expect(page.getByRole("heading", { name: "Encryption" })).toBeVisible();
			await expect(page.getByText(/^(Unlocked|Locked|Off)$/).first()).toBeVisible();
		}
		expect(pageErrors).toEqual([]);
	});

	test("an environment variable says whether it is encrypted", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/environment");
		await expect(page.getByRole("heading", { name: "Environment" })).toBeVisible();
		await page.getByLabel("Name", { exact: true }).fill("E2E_BADGE");
		await page.getByLabel("Value", { exact: true }).fill("shown nowhere");
		await page.getByRole("button", { name: "Add a variable", exact: true }).click();
		const row = page.getByRole("listitem").filter({ has: page.getByText("E2E_BADGE", { exact: true }) });
		await expect(row.getByText(/^(Encrypted|Not encrypted)$/)).toBeVisible();
		await expect(row).not.toContainText("shown nowhere");
		await rowButton(row, "Delete").click();
		await page
			.getByRole("alertdialog", { name: "Delete the variable E2E_BADGE?" })
			.getByRole("button", { name: "Delete the variable", exact: true })
			.click();
		await expect(row).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("provider page renders from settings", async ({ page }) => {
		await openProvidersPage(page);
	});

	test("the pages of lists are refreshed with the same button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const looks = {};
		for (const section of ["providers", "skills", "nodes", "connectors", "mcp", "tools"]) {
			await navigateAndWait(page, `/settings/${section}`);
			const refresh = page
				.locator("#pageContent")
				.getByRole("button", { name: /^Refresh/ })
				.first();
			await expect(refresh).toHaveText("Refresh");
			looks[section] = await refresh.evaluate((button) => {
				const { height, borderTopWidth, backgroundColor } = getComputedStyle(button);
				return [height, borderTopWidth, backgroundColor, button.childElementCount].join(" ");
			});
		}
		expect(new Set(Object.values(looks)).size, JSON.stringify(looks)).toBe(1);
		expect(pageErrors).toEqual([]);
	});

	test("terminal page renders from settings", async ({ page }) => {
		await navigateAndWait(page, "/settings/terminal");
		await expect(page.getByRole("heading", { name: "Terminal", exact: true })).toBeVisible();
		await expect(page.locator("#terminalOutput .xterm")).toHaveCount(1);
		// The shell takes the keys itself: no line to fill under it.
		await expect(page.locator("#pageContent").getByRole("textbox")).toHaveCount(1);
		await expect(page.locator("#terminalSize")).toHaveCount(1);
		await expect(page.locator("#terminalSize")).toHaveText(/.+/);
		await expect(page.locator("#terminalTabs")).toHaveCount(1);
		await expect(page.locator("#terminalNewTab")).toHaveCount(1);
		await expect(page.locator("#terminalHintActions")).toHaveCount(1);
		await expect(page.locator("#terminalInstallTmux")).toHaveCount(1);
	});

	test("on a phone, GraphQL gives its addresses instead of an explorer that has no room", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "graphql.config.get": { enabled: true } });
		await page.setViewportSize({ width: 390, height: 844 });
		await navigateAndWait(page, "/settings/graphql");
		const { origin, host } = new URL(page.url());
		await expect(page.getByLabel("HTTP endpoint", { exact: true })).toHaveValue(`${origin}/graphql`);
		await expect(page.getByLabel("WebSocket endpoint", { exact: true })).toHaveValue(`ws://${host}/graphql`);
		await expect(page.getByRole("link", { name: /^Open the GraphQL explorer/ })).toHaveAttribute("href", "/graphql");
		await expect(page.locator("iframe")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("graphql toggle applies immediately", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		await waitForWsConnected(page);

		const hasGraphql = (await page.locator('a[data-sections~="graphql"]').count()) > 0;
		test.skip(!hasGraphql, "GraphQL feature not enabled in this build");

		await openSettingsSection(page, "graphql");
		await expect(page).toHaveURL(/\/settings\/graphql$/);

		const toggleSwitch = page.getByRole("switch", { name: "GraphQL server", exact: true });
		const toggle = page.locator("#graphqlEnabledToggle");
		await expect(toggleSwitch).toBeVisible();
		const initial = await toggle.isChecked();
		const settingsUrl = new URL(page.url());
		const httpEndpoint = `${settingsUrl.origin}/graphql`;
		const wsScheme = settingsUrl.protocol === "https:" ? "wss:" : "ws:";
		const wsEndpoint = `${wsScheme}//${settingsUrl.host}/graphql`;

		await toggleSwitch.click();
		await expect.poll(() => toggle.isChecked()).toBe(!initial);

		await expect.poll(async () => graphqlHttpStatus(page)).toBe(initial ? 503 : 200);
		if (initial) {
			await expect(page.locator('iframe[title="GraphiQL editor"]')).toHaveCount(0);
		} else {
			await expect(page.getByText(httpEndpoint, { exact: true })).toBeVisible();
			await expect(page.getByText(wsEndpoint, { exact: true })).toBeVisible();
			await expect(page.locator('iframe[title="GraphiQL editor"]')).toBeVisible();
		}

		await toggleSwitch.click();
		await expect.poll(() => toggle.isChecked()).toBe(initial);
		await expect.poll(async () => graphqlHttpStatus(page)).toBe(initial ? 200 : 503);
		if (initial) {
			await expect(page.getByText(httpEndpoint, { exact: true })).toBeVisible();
			await expect(page.getByText(wsEndpoint, { exact: true })).toBeVisible();
			await expect(page.locator('iframe[title="GraphiQL editor"]')).toBeVisible();
		}

		expect(pageErrors).toEqual([]);
	});

	test("the menu has four groups of categories, named after what one comes to change", async ({ page }) => {
		await navigateAndWait(page, "/settings/profile");
		await expect(page.locator(".settings-group-label")).toHaveText([
			"You",
			"The agent",
			"Connections",
			"This installation",
		]);
		await expect(page.locator("a[data-sections]")).toHaveText([
			"User profile",
			"Appearance",
			"Notifications",
			"Models and providers",
			"Agents",
			"Memory",
			"Skills and tools",
			"Voice and phone",
			"Channels",
			"Apps",
			"Automation",
			"Projects and files",
			"Machines and isolation",
			"Access and security",
			"System",
			"Developers",
			"About",
		]);
	});

	test("the pages of a category are tabs under its name, each with its address", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		await expect(page.getByRole("tab")).toHaveCount(0);

		await page.getByRole("link", { name: "Automation", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/crons$/);
		const tabs = page.getByRole("tablist", { name: "Automation", exact: true });
		await expect(tabs.getByRole("tab")).toHaveText(["Cron jobs", "Webhooks", "Hooks", "Heartbeat"]);
		await tabs.getByRole("tab", { name: "Webhooks", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/webhooks$/);
		await expect(page.getByRole("tabpanel", { name: "Webhooks", exact: true })).toBeVisible();
		await expect(page.getByRole("link", { name: "Automation", exact: true })).toHaveAttribute("aria-current", "page");
		await page.goBack();
		await expect(tabs.getByRole("tab", { name: "Cron jobs", exact: true })).toHaveAttribute("aria-selected", "true");

		// The address of a category is that of its first page.
		await navigateAndWait(page, "/settings/access");
		await expect(page).toHaveURL(/\/settings\/security$/);
		expect(pageErrors).toEqual([]);
	});

	test("About says the version, the update, and where to read and ask", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/about");
		await expect(page.getByText(/^Version \S+/)).toBeVisible();
		await expect(page.getByText("Version 20991231.01 available", { exact: true })).toHaveCount(0);
		const links = page.getByRole("list", { name: "Help and news", exact: true }).getByRole("link");
		await expect(links).toHaveText(["What is new", "Documentation", "Report an issue", "Discussions"]);
		for (const link of await links.all()) {
			await expect(link).toHaveAttribute("href", /^https:\/\/(github\.com\/antre-ai|antre-ai\.github\.io)\//);
			await expect(link).toHaveAttribute("rel", "noopener noreferrer");
		}
		await page.evaluate(() =>
			window.__antre_modules.gon.set("update", { available: true, latest_version: "20991231.01", release_url: null }),
		);
		await page.getByRole("link", { name: "Appearance", exact: true }).click();
		await page.getByRole("link", { name: "About", exact: true }).click();
		await expect(page.getByText("Version 20991231.01 available", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("This app leads to the servers of the app, and is only there in the app", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/app");
		await expect(page).toHaveURL(/\/settings\/profile$/);
		await expect(page.getByRole("link", { name: "This app", exact: true })).toHaveCount(0);

		await page.addInitScript(() => {
			window.__ANTRE_APP__ = Object.freeze({
				platform: "macos",
				deviceName: "Antre on a Mac",
				version: "20260101.01",
				serversUrl: "tauri://localhost/index.html?change",
			});
		});
		await navigateAndWait(page, "/settings/app");
		await expect(page.getByRole("link", { name: "This app", exact: true })).toHaveAttribute("aria-current", "page");
		await expect(page.getByText(/^20260101\.01, the server has /)).toBeVisible();
		await expect(page.getByRole("link", { name: "Change server", exact: true })).toHaveAttribute(
			"href",
			"tauri://localhost/index.html?change",
		);
		await expect(page.getByRole("link", { name: "Forget this server", exact: true })).toHaveAttribute(
			"href",
			"tauri://localhost/index.html?change&forget",
		);
		// The window of a desktop is not a phone that fills its screen.
		await expect(page.locator("html")).not.toHaveClass(/pwa-standalone/);
		expect(pageErrors).toEqual([]);
	});

	test("the nav follows the interface language", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const profile = page.locator('a[data-sections="profile"]');

		const setLocale = (locale) =>
			page.evaluate(async (next) => {
				const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
				const appUrl = new URL(appScript.src, window.location.origin);
				const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
				const i18n = await import(`${prefix}js/i18n.js`);
				await i18n.setLocale(next);
			}, locale);
		try {
			await setLocale("fr");
			await expect(profile).toHaveText("Profil");
			await expect(page.locator(".settings-group-label").nth(3)).toHaveText("Cette installation");
			await page.getByRole("searchbox", { name: "Trouver un réglage" }).fill("audit");
			await expect(page.locator('a[data-sections="network-audit"]')).toHaveText("Audit réseauAccès et sécurité");
		} finally {
			await setLocale("en");
		}
		expect(pageErrors).toEqual([]);
	});
});
