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
		await expect(page.getByLabel("Serve the /v1 endpoints")).not.toBeChecked();
		await expect(page.getByText("No OpenAI API key yet.", { exact: true })).toBeVisible();
		await expect(page.getByRole("textbox", { name: "Base URL", exact: true })).toHaveValue(/\/v1$/);
		expect(pageErrors).toEqual([]);
	});

	test("create button needs a name and a scope", async ({ page }) => {
		await navigateAndWait(page, "/settings/openai-api");
		const create = page.getByRole("button", { name: "Create key", exact: true });

		await expect(create).toBeDisabled();
		await page.getByLabel("Name", { exact: true }).fill("Script");
		await expect(create).toBeEnabled();
		await page.getByLabel(/^Provider models/).uncheck();
		await expect(create).toBeDisabled();
		await page.getByLabel("All agents", { exact: true }).check();
		await expect(create).toBeEnabled();
	});

	test("a key works on /v1 once enabled and stops when revoked", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/openai-api");

		await page.getByLabel("Name", { exact: true }).fill("Cursor");
		await page.getByRole("button", { name: "Create key", exact: true }).click();

		const newKey = page.getByTestId("openai-new-key");
		await expect(newKey).toBeVisible();
		const key = (await newKey.getByRole("group", { name: "New key", exact: true }).textContent()).trim();
		expect(key).toMatch(/^mk_/);
		await expect(page.getByRole("listitem").filter({ hasText: "Cursor" })).toBeVisible();
		await expect(page.getByRole("listitem").getByText("Provider models", { exact: true })).toBeVisible();

		// Off by default: the key exists but /v1 answers like an unknown route.
		expect((await callV1(page, "/v1/models", key)).status).toBe(404);

		await page.getByLabel("Serve the /v1 endpoints").check();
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
		await expect(page.getByText("No OpenAI API key yet.", { exact: true })).toBeVisible();
		// The notice that asks to copy the key goes away with it.
		await expect(newKey).toHaveCount(0);
		expect((await callV1(page, "/v1/models", key)).status).toBe(401);
		expect(pageErrors).toEqual([]);
	});

	test("agent-only keys list the agent scope and usage", async ({ page }) => {
		await navigateAndWait(page, "/settings/openai-api");

		await page.getByLabel("Name", { exact: true }).fill("Bot");
		await page.getByLabel(/^Provider models/).uncheck();
		await page.getByRole("checkbox", { name: /^Agent .*agent:main/ }).check();
		await page.getByRole("button", { name: "Create key", exact: true }).click();

		await expect(page.getByTestId("openai-new-key")).toBeVisible();
		await expect(page.getByRole("listitem").filter({ hasText: "Bot" })).toBeVisible();
		await expect(page.getByTestId("openai-key-usage")).toHaveText("30 days: 0 requests, 0 tokens, 0 errors");
	});

	test("an invalid origin is refused on its own field", async ({ page }) => {
		await navigateAndWait(page, "/settings/openai-api");

		const origins = page.getByRole("textbox", { name: "Allowed browser origins", exact: true });
		await origins.fill("*");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(origins).toHaveAccessibleDescription(/A wildcard \(\*\) is not accepted\./);
		await expect(origins).toHaveAttribute("aria-invalid", "true");
	});
});
