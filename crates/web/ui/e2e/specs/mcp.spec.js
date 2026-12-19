const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors, waitForWsConnected } = require("../helpers");
const { fork } = require("node:child_process");
const path = require("node:path");

/**
 * Start the mock MCP Streamable HTTP server as a child process.
 * Returns { port, process } — caller must kill the process on teardown.
 */
function startMockMcpServer(args = []) {
	return new Promise((resolve, reject) => {
		var serverPath = path.resolve(__dirname, "../mock-mcp-server.js");
		var child = fork(serverPath, args, { silent: true });
		var output = "";
		var timeoutHandle = setTimeout(() => reject(new Error("Mock MCP server startup timeout")), 5000);

		child.stderr.on("data", (chunk) => {
			process.stderr.write(`[mock-mcp-server] ${chunk}`);
		});

		child.stdout.on("data", (chunk) => {
			output += chunk.toString();
			try {
				var parsed = JSON.parse(output.trim());
				if (parsed.port) {
					clearTimeout(timeoutHandle);
					resolve({ port: parsed.port, process: child });
				}
			} catch {
				// Not complete JSON yet, keep accumulating
			}
		});

		child.on("error", (err) => {
			clearTimeout(timeoutHandle);
			reject(err);
		});
		child.on("exit", (code) => {
			if (!output) {
				clearTimeout(timeoutHandle);
				reject(new Error(`Mock MCP server exited with code ${code}`));
			}
		});
	});
}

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

const customServer = (page) => page.getByRole("region", { name: "Add custom MCP server", exact: true });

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

		const requestTimeoutSection = page.getByRole("region", { name: "Request timeout", exact: true });
		const timeoutInput = requestTimeoutSection.getByRole("spinbutton", { name: "Timeout (seconds)", exact: true });
		await expect(requestTimeoutSection.getByRole("heading", { name: "Request timeout", exact: true })).toBeVisible();
		await expect(
			requestTimeoutSection.getByText("Controls how long Antre waits for an MCP server response", { exact: false }),
		).toBeVisible();
		await expect(timeoutInput).toBeVisible();
		expect(Number.parseInt(await timeoutInput.inputValue(), 10)).toBeGreaterThan(0);
		expect(pageErrors).toEqual([]);
	});

	test("custom form supports remote SSE URL flow with header guidance", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mcp");

		await customServer(page).getByRole("radio", { name: "SSE (remote)", exact: true }).click();
		await expect(page.getByPlaceholder("https://mcp.linear.app/mcp")).toBeVisible();
		await expect(page.getByPlaceholder("Authorization=Bearer ...")).toBeVisible();
		await expect(page.getByText("Request headers (optional, KEY=VALUE per line)", { exact: true })).toBeVisible();
		await expect(page.getByText("Stored header values stay hidden", { exact: false })).toBeVisible();
		await expect(page.getByPlaceholder("Use global default")).toBeVisible();
		await expect(page.getByText("If the server requires OAuth", { exact: false })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("custom form supports Streamable HTTP transport option", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/mcp");

		await customServer(page).getByRole("radio", { name: "Streamable HTTP", exact: true }).click();
		await expect(page.getByPlaceholder("https://mcp.linear.app/mcp")).toBeVisible();
		await expect(page.getByPlaceholder("Authorization=Bearer ...")).toBeVisible();
		await expect(page.getByText("Request headers (optional, KEY=VALUE per line)", { exact: true })).toBeVisible();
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

		await page.getByRole("button", { name: "Edit", exact: true }).click();

		await expect(page.getByText("Current URL", { exact: true })).toBeVisible();
		await expect(page.getByText("https://mcp.example.com/mcp?token=[REDACTED]", { exact: true })).toBeVisible();
		await expect(page.getByText("Authorization, X-Workspace (2 total)", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Clear stored headers", exact: true })).toBeVisible();
		await expect(page.getByText("Leave blank to preserve stored headers.", { exact: false })).toBeVisible();
		await expect(page.getByText("secret-value", { exact: false })).toHaveCount(0);
		await expect(page.getByText("team-secret", { exact: false })).toHaveCount(0);
		await expect(page.getByText("top-secret", { exact: false })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	// Issue #851: MCP OAuth re-auth button missing from UI
	// When a server has auth_state "awaiting_browser" or "failed", the UI
	// should display a "Re-auth" button so users can trigger OAuth again.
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
		await expect(page.getByRole("button", { name: "Re-auth", exact: true })).toBeVisible();
		await expect(page.getByText("OAuth required", { exact: false })).toBeVisible();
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
		await expect(page.getByRole("button", { name: "Re-auth", exact: true })).toBeVisible();
		await expect(page.getByText("Auth failed", { exact: false })).toBeVisible();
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
		await expect(page.getByRole("button", { name: "Re-auth", exact: true })).toHaveCount(0);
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
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));

		await navigateAndWait(page, "/settings/mcp");
		await waitForWsConnected(page);
		await expect(page.getByText("N’a pas démarré", { exact: true })).toHaveCount(1);
		await expect(page.getByText("Le serveur est activé mais n’a pas démarré", { exact: true })).toBeVisible();
		await expect(page.getByText(reason, { exact: true })).toBeVisible();

		const retry = page.getByRole("button", { name: "Réessayer", exact: true });
		await retry.click();
		await expect(page.getByText(/^«\u00a0notes\u00a0» n’a pas démarré$/)).toBeVisible();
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
		await navigateAndWait(page, "/settings/mcp");
		await waitForWsConnected(page);
		await expect(page.getByText("Did not start", { exact: true })).toHaveCount(1);

		let answer = "the configuration is not valid";
		let onAdd = () => undefined;
		await page.exposeFunction("answerAdd", () => {
			onAdd();
			return answer;
		});
		await page.evaluate(() => {
			const send = WebSocket.prototype.send;
			WebSocket.prototype.send = function (data) {
				const frame = typeof data === "string" ? JSON.parse(data) : {};
				if (frame.method !== "mcp.add") return send.call(this, data);
				window.answerAdd().then((message) => {
					const error = { code: "INTERNAL", message };
					const reply = JSON.stringify({ type: "res", id: frame.id, ok: false, error });
					this.dispatchEvent(new MessageEvent("message", { data: reply }));
				});
			};
		});
		const add = async () => {
			const card = popularServer(page, "filesystem");
			await card.getByRole("button", { name: "Configure", exact: true }).click();
			await card.getByRole("button", { name: "Confirm", exact: true }).click();
		};

		await add();
		await expect(page.getByText(`Failed to add "filesystem": ${answer}`, { exact: true })).toBeVisible();
		await expect(page.getByText("“filesystem” did not start", { exact: true })).toHaveCount(0);

		answer = reason;
		onAdd = () => listed.push({ ...notStarted, name: "filesystem-2", command: "notes-mcp" });
		await add();
		await expect(page.getByText("“filesystem-2” did not start", { exact: true })).toBeVisible();
		await expect(page.getByText("Did not start", { exact: true })).toHaveCount(2);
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
			var customServerSection = customServer(page);
			var expectedServerName = "127";

			// Fill out the Streamable HTTP custom server form
			await customServerSection.getByRole("radio", { name: "Streamable HTTP", exact: true }).click();
			await customServerSection.getByPlaceholder("https://mcp.linear.app/mcp").fill(`http://127.0.0.1:${mockMcp.port}`);
			await customServerSection
				.getByPlaceholder("Authorization=Bearer ...")
				.fill(`Authorization=Bearer e2e-test-token`);

			// Submit the form (press Enter or click Add)
			var addBtn = customServerSection.getByRole("button", { name: "Add", exact: true });
			await addBtn.click();

			// Wait for success toast
			await expect(page.getByText("Added MCP tool", { exact: false })).toBeVisible({ timeout: 15_000 });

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
