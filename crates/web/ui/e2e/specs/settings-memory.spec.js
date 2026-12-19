const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");
const { mockRpc, paramsOf } = require("../mock-rpc");

test.describe("Settings > Memory page", () => {
	test("memory settings page loads without errors", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByRole("heading", { name: "Memory", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("agent self-improvement section is visible", async ({ page }) => {
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByText("What the agent learns by itself")).toBeVisible();
	});

	test("skill self-improvement toggle is present and checked by default", async ({ page }) => {
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByRole("checkbox", { name: "Create skills from experience", exact: true })).toBeChecked();
	});

	test("memory recall toggle is present", async ({ page }) => {
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByText("Recall useful memories")).toBeVisible();
	});

	test("periodic extraction toggle is present", async ({ page }) => {
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByText("Save what matters along the way")).toBeVisible();
	});

	test("session-end summary toggle is present", async ({ page }) => {
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByText("Summary at the end of a session")).toBeVisible();
	});

	test("save button is visible", async ({ page }) => {
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByRole("button", { name: "Save the memory settings", exact: true })).toBeVisible();
	});

	test("unchanged built-in backend can be saved", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/memory");

		await page.getByRole("button", { name: "Save the memory settings", exact: true }).click();

		await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a save that fails after the page was left says so in a toast", async ({ page }) => {
		let refuse;
		await page.routeWebSocket("**/ws/chat", (ws) => {
			const server = ws.connectToServer();
			ws.onMessage((message) => {
				const request = JSON.parse(message);
				if (request.method !== "memory.config.update") return server.send(message);
				const error = { code: "UNAVAILABLE", message: "the disk is full" };
				refuse = () => ws.send(JSON.stringify({ type: "res", id: request.id, ok: false, error }));
			});
		});
		await navigateAndWait(page, "/settings/memory");
		await page.getByRole("button", { name: "Save memory settings", exact: true }).click();
		await expect.poll(() => typeof refuse).toBe("function");
		await page.locator('.settings-nav-item[data-section="hooks"]').click();
		await expect(page.getByRole("heading", { name: "Hooks", exact: true })).toBeVisible();
		refuse();
		await expect(page.getByRole("alert").filter({ hasText: "the disk is full" })).toHaveText(/^Memory: not saved\./);
	});

	test("shows no form to save over settings it could not read, and tries again", async ({ page }) => {
		let refused = true;
		const calls = await mockRpc(page, {
			"memory.config.get": () =>
				refused
					? { ok: false, error: { code: "INTERNAL", message: "config is locked" } }
					: { ok: true, payload: { style: "search-only", backend: "builtin" } },
		});
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByText("Could not load the memory settings.", { exact: true })).toBeVisible();
		await expect(page.getByRole("button", { name: "Save the memory settings", exact: true })).toHaveCount(0);

		refused = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();

		await expect(page.getByRole("combobox", { name: "Memories in use", exact: true })).toHaveValue("search-only");
		await expect(page.getByRole("button", { name: "Save the memory settings", exact: true })).toBeVisible();
		expect(paramsOf(calls, "memory.config.get").length).toBeGreaterThan(1);
	});

	test("says in French that the compaction settings could not be read, and tries again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		let refused = true;
		await mockRpc(page, {
			"memory.compaction.get": () =>
				refused
					? { ok: false, error: { code: "INTERNAL", message: "config is locked" } }
					: { ok: true, payload: { model: "", account: "", instructions: "Garde les dates", maxContextTokens: 1000 } },
		});
		await navigateAndWait(page, "/settings/memory");

		const section = page.getByTestId("compaction-settings");
		const alert = section.getByRole("alert");
		await expect(alert).toContainText("Impossible de charger les réglages de compactage");
		await expect(alert).toContainText("config is locked");
		await expect(section.getByRole("textbox")).toHaveCount(0);

		refused = false;
		await alert.getByRole("button", { name: "Réessayer", exact: true }).click();
		await expect(alert).toHaveCount(0);
		await expect(section.getByRole("textbox", { name: "Instructions par défaut", exact: true })).toHaveValue(
			"Garde les dates",
		);
		expect(pageErrors).toEqual([]);
	});

	test("names the engine in use as its choice does, and says when search is by keywords only", async ({ page }) => {
		await mockRpc(page, {
			"memory.status": () => ({
				ok: true,
				payload: {
					available: true,
					backend_type: "sqlite",
					has_embeddings: false,
					embedding_model: "none (keyword search only)",
					total_files: 3,
					total_chunks: 12,
					db_size: 4096,
				},
			}),
		});
		await navigateAndWait(page, "/settings/memory");

		const status = page.getByRole("definition");
		await expect(status.filter({ hasText: "Built-in (SQLite)" })).toBeVisible();
		await expect(status.filter({ hasText: "None (search by words only)" })).toBeVisible();
		await expect(page.getByRole("radio", { name: /^Built-in/ })).toBeChecked();
	});

	test("says in French that the memory is not running, with the reason of the server", async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockRpc(page, {
			"memory.status": () => ({ ok: true, payload: { available: false, error: "database is locked" } }),
		});
		await navigateAndWait(page, "/settings/memory");

		await expect(page.getByText("La mémoire ne fonctionne pas", { exact: true })).toBeVisible();
		await expect(page.getByText("database is locked", { exact: true })).toBeAttached();
	});
});
