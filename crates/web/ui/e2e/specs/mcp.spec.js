const { expect, test } = require("../base-test");
const { navigateAndWait, rowButton, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");
const { startMockMcpServer } = require("../start-mcp-server");

const popularServer = (page, name) =>
	page
		.getByRole("list", { name: "Popular MCP servers", exact: true })
		.getByRole("listitem")
		.filter({ has: page.getByText(name, { exact: true }) });

const configuredServer = (page, name) =>
	page
		.getByRole("list", { name: "Configured MCP servers", exact: true })
		.getByRole("listitem")
		.filter({ has: page.getByRole("button", { name, exact: true }) });

/** The form of any server, in its dialog. */
async function openCustomServer(page) {
	await page.getByRole("button", { name: "Add a server", exact: true }).click();
	return page.getByRole("dialog", { name: "Add a custom MCP server", exact: true });
}

test.describe("MCP page", () => {
	test("MCP page loads", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mcp");

		await expect(page.getByRole("heading", { name: "MCP", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("featured servers shown", async ({ page }) => {
		await navigateAndWait(page, "/settings/mcp");

		for (const name of ["filesystem", "memory", "github", "linear"]) {
			await expect(popularServer(page, name)).toBeVisible();
		}
	});

	test("linear remote server is available in featured list", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mcp");

		await expect(page.getByRole("heading", { name: "Popular MCP servers", exact: true })).toBeVisible();
		await expect(popularServer(page, "linear").getByText("SSE (remote)", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("request timeout setting is shown", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mcp");

		await page.getByText("Advanced", { exact: true }).click();
		const requestTimeoutSection = page.getByRole("region", { name: "Request timeout", exact: true });
		const timeoutInput = requestTimeoutSection.getByRole("spinbutton", { name: "Timeout (seconds)", exact: true });
		await expect(requestTimeoutSection.getByRole("heading", { name: "Request timeout", exact: true })).toBeVisible();
		await expect(
			requestTimeoutSection.getByText("How long Antre waits for the answer of an MCP server.", { exact: false }),
		).toBeVisible();
		await expect(timeoutInput).toBeVisible();
		// Empty until the server has told its value.
		await expect(timeoutInput).toHaveValue(/^[1-9]\d*$/);
		expect(pageErrors).toEqual([]);
	});

	test("custom form supports remote SSE URL flow with header guidance", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mcp");

		await (await openCustomServer(page)).getByRole("radio", { name: "SSE (remote)", exact: true }).click();
		await expect(page.getByPlaceholder("https://mcp.linear.app/mcp")).toBeVisible();
		await expect(page.getByPlaceholder("Authorization=Bearer …")).toBeVisible();
		await expect(page.getByText("Request headers (optional, one KEY=VALUE per line)", { exact: true })).toBeVisible();
		await expect(page.getByText("Once saved, the values stay hidden.", { exact: false })).toBeVisible();
		await expect(page.getByPlaceholder("Same as the other servers")).toBeVisible();
		await expect(page.getByText("If the server asks you to log in", { exact: false })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("custom form supports Streamable HTTP transport option", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mcp");

		await (await openCustomServer(page)).getByRole("radio", { name: "Streamable HTTP", exact: true }).click();
		await expect(page.getByPlaceholder("https://mcp.linear.app/mcp")).toBeVisible();
		await expect(page.getByPlaceholder("Authorization=Bearer …")).toBeVisible();
		await expect(page.getByText("Request headers (optional, one KEY=VALUE per line)", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the popular servers and the transports are named in the language of the page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/mcp", (route) =>
			route.fulfill({
				json: [
					{ name: "agenda", state: "running", enabled: true, tool_count: 2, transport: "sse", url: "https://a.test" },
				],
			}),
		);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/settings/mcp");

		const popular = page.getByRole("list", { name: "Serveurs MCP populaires", exact: true });
		await expect(popular.getByText("SSE (distant)", { exact: true })).toBeVisible();
		await expect(popular.getByText("Stdio (local)", { exact: true })).toHaveCount(3);
		const server = page.getByRole("list", { name: "Serveurs MCP configurés", exact: true }).getByRole("listitem");
		await expect(server.getByTestId("mcp-server-state")).toHaveText("En marche");
		await expect(server).toContainText("SSE (distant) · 2 outils");
		expect(pageErrors).toEqual([]);
	});

	test("configured remote server edit form shows sanitized metadata only", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/mcp", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify([
					{
						name: "demo-remote",
						state: "stopped",
						enabled: true,
						tool_count: 0,
						transport: "sse",
						url: "https://mcp.example.com/mcp?token=[REDACTED]",
						header_names: ["Authorization", "X-Workspace"],
					},
				]),
			});
		});

		await navigateAndWait(page, "/settings/mcp");
		await expect(page.getByText("demo-remote", { exact: true })).toBeVisible();

		await rowButton(page, "Edit").click();

		await expect(page.getByText("Current URL", { exact: true })).toBeVisible();
		await expect(page.getByText("https://mcp.example.com/mcp?token=[REDACTED]", { exact: true })).toBeVisible();
		await expect(page.getByText("Authorization, X-Workspace (2 total)", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Clear the saved headers", exact: true })).toBeVisible();
		await expect(page.getByText("Leave empty to keep the saved headers", { exact: false })).toBeVisible();
		await expect(page.getByText("secret-value", { exact: false })).toHaveCount(0);
		await expect(page.getByText("team-secret", { exact: false })).toHaveCount(0);
		await expect(page.getByText("top-secret", { exact: false })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	// Issue #851: MCP OAuth re-auth button missing from UI
	// When a server has auth_state "awaiting_browser" or "failed", the UI
	// should display a "Log in" button so users can trigger OAuth again.
	test("re-auth button shown when server auth_state is awaiting_browser", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/mcp", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify([
					{
						name: "hubspot",
						state: "stopped",
						enabled: true,
						tool_count: 0,
						transport: "sse",
						url: "https://mcp.hubspot.com",
						auth_state: "awaiting_browser",
					},
				]),
			});
		});

		await navigateAndWait(page, "/settings/mcp");
		await expect(page.getByText("hubspot", { exact: true })).toBeVisible();
		await expect(
			configuredServer(page, "hubspot").getByText("Log in to this server so that agents can use its tools.", {
				exact: true,
			}),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeVisible();
		await expect(page.getByText("Login needed", { exact: false })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("re-auth button shown when server auth_state is failed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/mcp", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify([
					{
						name: "hubspot-fail",
						state: "dead",
						enabled: true,
						tool_count: 0,
						transport: "sse",
						url: "https://mcp.hubspot.com",
						auth_state: "failed",
					},
				]),
			});
		});

		await navigateAndWait(page, "/settings/mcp");
		await expect(page.getByText("hubspot-fail", { exact: true })).toBeVisible();
		await expect(
			configuredServer(page, "hubspot-fail").getByText(/^The last login did not go through\./),
		).toBeVisible();
		await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeVisible();
		await expect(page.getByText("Login failed", { exact: false })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("no re-auth button when server auth_state is authenticated", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/mcp", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify([
					{
						name: "hubspot-ok",
						state: "running",
						enabled: true,
						tool_count: 3,
						transport: "sse",
						url: "https://mcp.hubspot.com",
						auth_state: "authenticated",
					},
				]),
			});
		});

		await navigateAndWait(page, "/settings/mcp");
		await expect(page.getByText("hubspot-ok", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: /^Log in/ })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a server that is on but did not start says why and can be started again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const reason = "failed to spawn MCP server: notes-mcp: No such file or directory";
		let failed = true;
		await page.route("**/api/mcp", (route) =>
			route.fulfill({
				json: [
					{
						name: "notes",
						state: failed ? "stopped" : "running",
						enabled: true,
						tool_count: 0,
						transport: "stdio",
						command: "notes-mcp",
						...(failed ? { last_error: reason } : {}),
					},
					{ name: "quiet", state: "stopped", enabled: false, tool_count: 0, transport: "stdio", command: "quiet-mcp" },
				],
			}),
		);
		await mockRpcs(page, { "mcp.restart": () => (failed ? { __error: "failed to spawn MCP server: notes-mcp" } : {}) });
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));

		await navigateAndWait(page, "/settings/mcp");
		await waitForWsConnected(page);
		await expect(page.getByText("N’a pas démarré", { exact: true })).toHaveCount(1);
		await expect(page.getByText("Le serveur est activé, mais n’a pas démarré", { exact: true })).toBeVisible();
		await expect(page.getByText(reason, { exact: true })).toBeVisible();

		const retry = page.getByRole("button", { name: "Réessayer notes", exact: true });
		await retry.click();
		// The notice of the row is there already: the failure is read aloud, and not shown a second time.
		await expect(page.locator("[aria-live]").getByText(/^«\u00a0notes\u00a0» n’a pas démarré/)).toHaveCount(1);
		// Now, not later: a toast goes away by itself.
		expect(await page.getByTestId("toast").count()).toBe(0);
		await expect(page.getByText(reason, { exact: true })).toBeVisible();

		failed = false;
		await retry.click();
		await expect(page.getByText(reason, { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a failed add names the server that was added, or says why nothing was", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const reason = "failed to spawn MCP server: notes-mcp: No such file or directory";
		const notStarted = { state: "stopped", enabled: true, tool_count: 0, transport: "stdio", last_error: reason };
		const listed = [{ ...notStarted, name: "filesystem", command: "notes-mcp" }];
		await page.route("**/api/mcp", (route) => route.fulfill({ json: listed }));
		let answer = "the configuration is not valid";
		let onAdd = () => undefined;
		await mockRpcs(page, {
			"mcp.add": () => {
				onAdd();
				return { __error: { code: "INTERNAL", message: answer } };
			},
		});
		await navigateAndWait(page, "/settings/mcp");
		await waitForWsConnected(page);
		await expect(page.getByText("Did not start", { exact: true })).toHaveCount(1);

		const add = async () => {
			if (!(await folder.isVisible())) await rowButton(card, "Configure").click();
			await folder.fill("-y @modelcontextprotocol/server-filesystem /notes");
			await card.getByRole("button", { name: "Add the server", exact: true }).click();
		};
		const card = popularServer(page, "filesystem");
		const folder = card.getByLabel("Arguments", { exact: true });

		await add();
		await expect(card.getByRole("alert")).toContainText(`Could not add “filesystem”${answer}`);
		await expect(folder).toHaveValue("-y @modelcontextprotocol/server-filesystem /notes");
		await expect(configuredServer(page, "filesystem")).toHaveCount(1);

		answer = reason;
		onAdd = () => listed.push({ ...notStarted, name: "filesystem-2", command: "notes-mcp" });
		await add();
		await expect(card.getByRole("alert")).toContainText(`“filesystem-2” was added but did not start${reason}`);
		await expect(folder).toHaveCount(0);
		await expect(page.getByText("Did not start", { exact: true })).toHaveCount(2);
		await card.getByRole("button", { name: "Edit the server", exact: true }).click();
		const saved = configuredServer(page, "filesystem-2");
		await expect(saved.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
		await expect(saved.getByLabel("Command", { exact: true })).toHaveValue("notes-mcp");

		// The row of the server says what comes next: the notice of the add would contradict it.
		listed[1] = { ...listed[1], command: "other-mcp", last_error: "failed to spawn MCP server: other-mcp" };
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await expect(saved).toContainText("failed to spawn MCP server: other-mcp");
		await expect(card.getByRole("alert")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the form of a custom server names what was sent, and waits for something to name", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/mcp", (route) => route.fulfill({ json: [] }));
		await mockRpcs(page, { "mcp.add": { __error: "the registry is locked" } });
		await navigateAndWait(page, "/settings/mcp");

		const form = await openCustomServer(page);
		await expect(form.getByText("Only add servers you trust", { exact: true })).toBeVisible();
		const url = form.getByRole("textbox", { name: "Server URL", exact: true });
		await form.getByRole("radio", { name: "Streamable HTTP", exact: true }).click();
		await expect(url).toHaveValue("");
		await expect(form.getByText(/^Technical name:/)).toHaveCount(0);
		await url.fill("https://mcp.linear.app/mcp");
		await expect(form.getByText("Technical name: linear", { exact: true })).toBeVisible();

		await form.getByRole("button", { name: "Add the server", exact: true }).click();
		const refusal = form.getByRole("alert");
		await expect(refusal).toContainText("Could not add “linear”the registry is locked");
		await form.getByRole("textbox", { name: "Name (optional)", exact: true }).fill("Something else");
		await expect(form.getByText("Technical name: something-else", { exact: true })).toBeVisible();
		await expect(refusal).toContainText("Could not add “linear”");
		await refusal.getByRole("button", { name: "Dismiss", exact: true }).click();
		await expect(refusal).toHaveCount(0);
		await expect(url).toHaveValue("https://mcp.linear.app/mcp");
		expect(pageErrors).toEqual([]);
	});

	test("a change that is saved is not called refused when the server then does not start", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const reason = "failed to spawn MCP server: no-such-program";
		const notes = {
			name: "notes",
			state: "running",
			enabled: true,
			tool_count: 2,
			transport: "stdio",
			command: "notes",
		};
		let server = { ...notes };
		let after = server;
		let answer = { __error: "the registry is locked" };
		await page.route("**/api/mcp", (route) => route.fulfill({ json: [server] }));
		const { params } = await mockRpcs(page, {
			"mcp.update": () => {
				server = after;
				return answer;
			},
		});
		await navigateAndWait(page, "/settings/mcp");

		const row = configuredServer(page, "notes");
		const edit = rowButton(row, "Edit");
		const save = row.getByRole("button", { name: "Save", exact: true });
		const command = row.getByRole("textbox", { name: "Command", exact: true });
		await edit.click();
		await command.fill("no-such-program");
		await save.click();
		await expect(row.getByRole("alert")).toContainText("Could not save the serverthe registry is locked");
		await expect(command).toHaveValue("no-such-program");

		answer = { ok: true, saved: true, oauthPending: false, startError: reason };
		after = { ...notes, state: "stopped", command: "no-such-program", last_error: `${reason}: not found` };
		await save.click();
		await expect(page.getByTestId("toast")).toContainText("“notes” was saved but did not start");
		await expect(command).toHaveCount(0);
		await expect(edit).toBeFocused();
		await expect(row).toContainText(`The server is enabled but did not start${reason}: not found`);

		// The new address is saved too when its server only waits for a sign-in.
		await page.evaluate(() => {
			window.open = (url) => {
				window.__opened = url;
				return null;
			};
		});
		const authUrl = "https://auth.example.com/authorize";
		answer = { ok: true, saved: true, oauthPending: true, authUrl };
		after = { ...notes, state: "stopped", transport: "sse", url: "https://mcp.example.com/mcp", auth_state: "failed" };
		await edit.click();
		await row.getByRole("radio", { name: "SSE (remote)", exact: true }).click();
		await save.click();
		const address = row.getByRole("textbox", { name: "Server URL", exact: true });
		await expect(address).toBeFocused();
		await expect(address).toHaveAccessibleDescription("Enter the URL of the server.");
		await expect(row.getByText("Current URL", { exact: true })).toHaveCount(0);
		expect(params("mcp.update")).toHaveLength(2);
		await address.fill("https://mcp.example.com/mcp");
		await save.click();
		await expect(row.getByRole("button", { name: "Log in", exact: true })).toBeVisible();
		await expect(address).toHaveCount(0);
		expect(await page.evaluate(() => window.__opened)).toBe(authUrl);
		expect(params("mcp.update").at(-1).redirectUri).toContain("/auth/callback");
		await expect(row.getByText("Could not save the server", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("approval policy shows the server tier and its always-allowed tools", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.route("**/api/mcp", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify([
					{
						name: "notes",
						state: "stopped",
						enabled: true,
						tool_count: 2,
						transport: "stdio",
						command: "npx",
						trust: "remember",
						always_allow: ["search"],
					},
					{
						name: "files",
						state: "stopped",
						enabled: true,
						tool_count: 0,
						transport: "stdio",
						command: "npx",
					},
				]),
			});
		});

		await navigateAndWait(page, "/settings/mcp");
		const notes = configuredServer(page, "notes");
		await expect(notes).toContainText("Ask, then remember");
		await notes.getByRole("button", { name: "notes", exact: true }).click();

		const policy = notes.getByRole("group", { name: "Tool approval" });
		await expect(policy.getByRole("radio", { name: "Ask, then remember" })).toBeChecked();
		await expect(policy.getByRole("radio", { name: "Allow everything" })).not.toBeChecked();
		await expect(notes.getByRole("list", { name: "Always allowed tools" }).getByText("search")).toBeVisible();
		await expect(notes.getByRole("button", { name: "Forget search", exact: true })).toBeVisible();

		const files = configuredServer(page, "files");
		await expect(files).toContainText("Allow read-only tools");
		await files.getByRole("button", { name: "files", exact: true }).click();
		await expect(
			files.getByRole("group", { name: "Tool approval" }).getByRole("radio", { name: "Allow read-only tools" }),
		).toBeChecked();
		await expect(files.getByText("None yet.", { exact: false })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a server can be given a name of its own when it is added", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const { params } = await mockRpcs(page, { "mcp.add": (server) => ({ name: server.name }) });
		await page.route("**/api/mcp", (route) => route.fulfill({ json: [] }));
		await navigateAndWait(page, "/settings/mcp");
		await expect(page.getByText("No MCP servers yet", { exact: true })).toBeVisible();

		const form = await openCustomServer(page);
		await expect(form.getByText("Only add servers you trust", { exact: true })).toBeVisible();
		const add = form.getByRole("button", { name: "Add the server", exact: true });
		await expect(add).toBeDisabled();
		await expect(add).toHaveAccessibleDescription("Enter the command that starts the server.");
		await form.getByRole("textbox", { name: "Command", exact: true }).fill("npx -y mcp-server-notes");
		const name = form.getByRole("textbox", { name: "Name (optional)", exact: true });
		await expect(name).toHaveAttribute("placeholder", "notes");
		await name.fill("Mes notes d’équipe");
		await expect(form.getByText("Technical name: mes-notes-d-equipe", { exact: true })).toBeVisible();
		await add.click();
		await expect(page.getByText("Server “Mes notes d’équipe” added", { exact: true })).toBeVisible();
		await expect(form).toBeHidden();
		expect(params("mcp.add")).toEqual([
			expect.objectContaining({
				name: "mes-notes-d-equipe",
				display_name: "Mes notes d’équipe",
				command: "npx",
				args: ["-y", "mcp-server-notes"],
			}),
		]);
		expect(pageErrors).toEqual([]);
	});

	test("a list of servers that cannot be read says so and is read again on request", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let answer = { __error: "the registry is locked" };
		await page.route("**/api/mcp", (route) => route.abort());
		await mockRpcs(page, { "mcp.list": () => answer });
		await navigateAndWait(page, "/settings/mcp");

		const section = page.getByRole("region", { name: "Configured MCP servers", exact: true });
		await expect(section.getByRole("alert")).toContainText("Could not read the list of serversthe registry is locked");
		await expect(section.getByText("No MCP servers yet", { exact: true })).toHaveCount(0);
		answer = [{ name: "notes", state: "running", enabled: true, tool_count: 1, transport: "stdio", command: "notes" }];
		await section.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(configuredServer(page, "notes")).toBeVisible();
		await expect(section.getByRole("alert")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a refused action stays on the row, and a server of a mod is changed in the mod", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const stdio = { enabled: true, transport: "stdio", command: "notes-mcp" };
		await page.route("**/api/mcp", (route) =>
			route.fulfill({
				json: [
					{
						...stdio,
						name: "notes",
						display_name: "Team notes",
						state: "stopped",
						tool_count: 0,
						last_error: "failed to spawn MCP server: notes-mcp",
					},
					{ ...stdio, name: "sketch", state: "running", tool_count: 2, managed: true },
					{
						name: "hubspot",
						enabled: true,
						state: "stopped",
						tool_count: 0,
						transport: "sse",
						url: "https://mcp.hubspot.com",
						auth_state: "failed",
						last_error: "connection refused",
					},
				],
			}),
		);
		const { params } = await mockRpcs(page, {
			"mcp.remove": { __error: "the registry is locked" },
			"mcp.reauth": { __error: "OAuth discovery failed" },
			"mcp.tools": [],
		});
		await navigateAndWait(page, "/settings/mcp");

		const notes = configuredServer(page, "Team notes");
		await notes.getByRole("button", { name: "Team notes", exact: true }).click();
		await expect(notes.getByText("Its tools show here once the server runs", { exact: true })).toBeVisible();
		expect(params("mcp.tools")).toEqual([]);
		await rowButton(notes, "Delete the server").click();
		const question = page.getByRole("alertdialog", { name: "Delete the server “Team notes”?", exact: true });
		await expect(question).toContainText("agents lose its tools, and its settings and secrets are deleted");
		await question.getByRole("button", { name: "Delete the server", exact: true }).click();
		await expect(notes.getByRole("alert")).toContainText("Could not delete the serverthe registry is locked");
		await expect(notes).toContainText("failed to spawn MCP server: notes-mcp");

		const hubspot = configuredServer(page, "hubspot");
		await hubspot.getByText("Details", { exact: true }).click();
		await expect(hubspot.getByText("connection refused", { exact: true })).toBeVisible();
		await hubspot.getByRole("button", { name: "Log in", exact: true }).click();
		await expect(hubspot.getByRole("alert")).toContainText("Could not start the loginOAuth discovery failed");
		await rowButton(hubspot, "Delete the server").click();
		await expect(page.getByRole("alertdialog")).toContainText(
			"its settings, headers and saved login are deleted. This cannot be undone. If you logged in to it, remove Antre’s access in that service too.",
		);
		await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();

		const sketch = configuredServer(page, "sketch");
		await expect(sketch.getByText("From a mod", { exact: true })).toBeVisible();
		for (const action of ["Edit", "Delete the server"]) {
			const button = rowButton(sketch, action);
			await expect(button).toBeDisabled();
			await expect(button).toHaveAccessibleDescription("A mod brings this server: change it on the Mods page");
		}
		expect(pageErrors).toEqual([]);
	});

	test("a server whose login could not be deleted says so once it is gone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const hubspot = { name: "hubspot", enabled: true, state: "running", tool_count: 1, transport: "sse" };
		let servers = [{ ...hubspot, url: "https://mcp.hubspot.com" }];
		await page.route("**/api/mcp", (route) => route.fulfill({ json: servers }));
		await mockRpcs(page, {
			"mcp.remove": () => {
				servers = [];
				const message = "the saved login of MCP server 'hubspot' was not deleted: permission denied";
				return { removed: true, warnings: [{ code: "sign_in_kept", message }] };
			},
		});
		await navigateAndWait(page, "/settings/mcp");
		await rowButton(configuredServer(page, "hubspot"), "Delete the server").click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete the server", exact: true }).click();

		const notice = page.locator(".an-banner").filter({ hasText: "“hubspot” is deleted, but it left something behind" });
		await expect(notice).toContainText("A new server with the same name could be logged in with it.");
		await notice.getByText("Details", { exact: true }).click();
		await expect(notice.getByText(/permission denied/)).toBeVisible();
		await expect(page.getByText("“hubspot” deleted", { exact: true })).toHaveCount(0);

		const comeBackWith = async (list) => {
			servers = list;
			await page.locator('[data-section="notifications"]').click();
			await expect(page).toHaveURL(/\/settings\/notifications$/);
			await page.locator('[data-section="mcp"]').click();
		};
		await comeBackWith([{ ...hubspot, url: "https://mcp.hubspot.com" }]);
		await expect(configuredServer(page, "hubspot")).toBeVisible();
		await expect(notice).toHaveCount(0);
		await comeBackWith([]);
		await notice.getByRole("button", { name: "Dismiss", exact: true }).click();
		await expect(notice).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("page has no JS errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mcp");
		expect(pageErrors).toEqual([]);
	});

	// Issue #732: MCP status shows "dead" for working Streamable HTTP servers
	// with Bearer token auth because is_alive() health check sends GET and
	// only accepts 2xx/401 as alive. Many real servers return 405 for GET.
	//
	// This test adds a real mock MCP server via the UI form, then verifies
	// the status indicator. The mock returns 405 for GET (reproducing #732).
	test.describe("Streamable HTTP status (#732)", () => {
		var mockMcp;

		test.beforeAll(async () => {
			mockMcp = await startMockMcpServer(["--bearer-token", "e2e-test-token"]);
		});

		test.afterAll(() => {
			if (mockMcp?.process) mockMcp.process.kill();
		});

		test("server added via Streamable HTTP with Bearer token shows running status", async ({ page }) => {
			var pageErrors = watchPageErrors(page);
			await navigateAndWait(page, "/settings/mcp");
			await waitForWsConnected(page);
			var customServerSection = await openCustomServer(page);
			var expectedServerName = "127";

			// Fill out the Streamable HTTP custom server form
			await customServerSection.getByRole("radio", { name: "Streamable HTTP", exact: true }).click();
			await customServerSection.getByPlaceholder("https://mcp.linear.app/mcp").fill(`http://127.0.0.1:${mockMcp.port}`);
			await customServerSection.getByPlaceholder("Authorization=Bearer …").fill(`Authorization=Bearer e2e-test-token`);

			// Submit the form (press Enter or click Add)
			var addBtn = customServerSection.getByRole("button", { name: "Add the server", exact: true });
			await addBtn.click();

			// Wait for success toast
			await expect(page.getByText("Server “127” added", { exact: true })).toBeVisible({ timeout: 15_000 });

			// The server should now appear in the list. Wait for it.
			// The name is derived from the URL hostname via deriveSseName().
			// For raw IPv4 hosts we currently use the first hostname segment.
			// Navigate to refresh the MCP list (status_all is called on page load).
			await navigateAndWait(page, "/settings/mcp");

			// Find the server entry and check its status badge.
			// The mock server responds to POST (tools work) but returns 405 for GET.
			// After the fix for #732, is_alive() treats any HTTP response as alive.
			var serverEntry = configuredServer(page, expectedServerName);
			await expect(serverEntry).toBeVisible({ timeout: 10_000 });

			// "Running" now that #732 is fixed; the state may still change when the page opens.
			await expect(serverEntry.getByTestId("mcp-server-state")).toHaveText("Running", { timeout: 15_000 });

			// Verify the server has 1 tool (mock_echo) — proves POST connection worked
			await expect(serverEntry.getByText("1 tool", { exact: false })).toBeVisible();

			expect(pageErrors).toEqual([]);
		});
	});
});
