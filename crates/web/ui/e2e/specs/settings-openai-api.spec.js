const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

/** Status and JSON body of a /v1 call made from the page with `key`. */
function callV1(page, path, key) {
	return page.evaluate(
		async ({ path: url, key: bearer }) => {
			const response = await fetch(url, { headers: { Authorization: `Bearer ${bearer}` } });
			let body = null;
			try {
				body = await response.json();
			} catch {
				body = null;
			}
			return { status: response.status, body };
		},
		{ path, key },
	);
}

async function revokeAllKeys(page) {
	await page.evaluate(async () => {
		const response = await fetch("/api/openai-api/keys");
		const payload = await response.json();
		for (const key of payload.keys || []) {
			await fetch(`/api/openai-api/keys/${key.id}`, { method: "DELETE" });
		}
		await fetch("/api/openai-api/settings", {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ enabled: false }),
		});
	});
}

test.describe("OpenAI API settings", () => {
	test.describe.configure({ mode: "serial" });

	test.afterEach(async ({ page }) => {
		await revokeAllKeys(page);
	});

	test("section loads from the settings sidebar", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/openai-api");

		await expect(page.getByRole("heading", { name: "OpenAI-compatible API", exact: true })).toBeVisible();
		await expect(page.getByLabel("Accept the requests sent to /v1")).not.toBeChecked();
		await expect(page.getByText("No API keys yet", { exact: true })).toBeVisible();
		await expect(page.getByRole("textbox", { name: "Base URL", exact: true })).toHaveValue(/\/v1$/);
		expect(pageErrors).toEqual([]);
	});

	test("create button needs a name and a scope", async ({ page }) => {
		await navigateAndWait(page, "/settings/openai-api");
		const create = page.getByRole("button", { name: "Create the key", exact: true });

		await expect(create).toBeDisabled();
		await page.getByLabel("Name", { exact: true }).fill("Script");
		await expect(create).toBeEnabled();
		await page.getByLabel(/^Models of the providers/).uncheck();
		await expect(create).toBeDisabled();
		await page.getByLabel("All agents", { exact: true }).check();
		await expect(create).toBeEnabled();
	});

	test("a key works on /v1 once enabled and stops when revoked", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/openai-api");

		await page.getByLabel("Name", { exact: true }).fill("Cursor");
		await page.getByRole("button", { name: "Create the key", exact: true }).click();

		const newKey = page.getByTestId("openai-new-key");
		await expect(newKey).toBeVisible();
		const key = (await newKey.getByRole("group", { name: "New key", exact: true }).textContent()).trim();
		expect(key).toMatch(/^mk_/);
		await expect(page.getByRole("listitem").filter({ hasText: "Cursor" })).toBeVisible();
		await expect(page.getByRole("listitem").getByText("Models of the providers", { exact: true })).toBeVisible();

		// Off by default: the key exists but /v1 answers like an unknown route.
		expect((await callV1(page, "/v1/models", key)).status).toBe(404);

		await page.getByLabel("Accept the requests sent to /v1").check();
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(page.getByRole("button", { name: /Saved/ })).toBeVisible();

		const models = await callV1(page, "/v1/models", key);
		expect(models.status).toBe(200);
		expect(models.body.object).toBe("list");

		// Operator sessions do not open /v1: a missing key is refused.
		expect((await callV1(page, "/v1/models", "not-a-key")).status).toBe(401);

		await page.getByRole("button", { name: "Revoke", exact: true }).click();
		const question = page.getByRole("alertdialog", { name: "Revoke the API key “Cursor”?", exact: true });
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		expect((await callV1(page, "/v1/models", key)).status).toBe(200);
		await page.getByRole("button", { name: "Revoke", exact: true }).click();
		await question.getByRole("button", { name: "Revoke the key", exact: true }).click();
		await expect(page.getByText("No API keys yet", { exact: true })).toBeVisible();
		// The notice that asks to copy the key goes away with it.
		await expect(newKey).toHaveCount(0);
		expect((await callV1(page, "/v1/models", key)).status).toBe(401);
		expect(pageErrors).toEqual([]);
	});

	test("agent-only keys list the agent scope and usage", async ({ page }) => {
		await navigateAndWait(page, "/settings/openai-api");

		await page.getByLabel("Name", { exact: true }).fill("Bot");
		await page.getByLabel(/^Models of the providers/).uncheck();
		await page.getByRole("checkbox", { name: /^Agent .*agent:main/ }).check();
		await page.getByRole("button", { name: "Create the key", exact: true }).click();

		await expect(page.getByTestId("openai-new-key")).toBeVisible();
		await expect(page.getByRole("listitem").filter({ hasText: "Bot" })).toBeVisible();
		await expect(page.getByTestId("openai-key-usage")).toHaveText("In 30 days: requests 0, tokens 0, errors 0");
	});

	test("below a long list, a new key and a refused revocation are in view", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const server = {
			broken: false,
			keys: Array.from({ length: 12 }, (_, index) => ({
				id: index + 1,
				label: `Client ${index + 1}`,
				key_prefix: `mk_${index + 1}x`,
				created_at: "2026-12-01 10:00:00",
				scopes: ["models"],
				usage: [],
			})),
		};
		await page.route("**/api/openai-api/keys", (route, request) => {
			if (request.method() === "POST") return route.fulfill({ json: { id: 42, key: "mk_test_shown_once" } });
			return route.fulfill(
				server.broken
					? { status: 500, json: { error: "database is locked" } }
					: { json: { keys: server.keys, agents: [], usage_days: 30 } },
			);
		});
		await page.route("**/api/openai-api/keys/*", (route) =>
			route.fulfill({ status: 500, json: { error: "database is locked" } }),
		);
		await navigateAndWait(page, "/settings/openai-api");

		const row = page.getByRole("listitem").filter({ hasText: "Client 12" });
		await row.getByRole("button", { name: "Revoke", exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Revoke the key", exact: true }).click();
		await expect(row.getByRole("alert")).toContainText("“Client 12” could not be revoked");
		await expect(row.getByRole("alert")).toBeInViewport();

		server.broken = true;
		await page.getByLabel("Name", { exact: true }).fill("CI");
		await page.getByRole("button", { name: "Create the key", exact: true }).click();
		const shown = page.getByRole("group", { name: "New key", exact: true });
		await expect(shown).toHaveText("mk_test_shown_once");
		await expect(shown).toBeInViewport();
		// The key was created: only the list could not be read again.
		const failure = page.getByRole("alert").filter({ hasText: "Could not load the API keys" });
		server.broken = false;
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(failure).toHaveCount(0);
		await page.unrouteAll();
		expect(pageErrors).toEqual([]);
	});

	test("an invalid origin is refused on its own field", async ({ page }) => {
		await navigateAndWait(page, "/settings/openai-api");

		const origins = page.getByRole("textbox", { name: "Websites that can call Antre", exact: true });
		await origins.fill("*");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(origins).toHaveAccessibleDescription(/The character \* is not accepted\./);
		await expect(origins).toHaveAttribute("aria-invalid", "true");
	});
});
