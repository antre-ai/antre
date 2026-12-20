const { expect, test } = require("../base-test");
const { navigateAndWait, rowButton, watchPageErrors } = require("../helpers");

function refusal(code, error) {
	return { status: 500, contentType: "application/json", body: JSON.stringify({ code, error }) };
}

/** Variables kept by the page; `answers` refuses what it names. */
async function mockEnv(page, names, answers = {}) {
	const variables = names.map((key, index) => ({
		id: `env-${index}`,
		key,
		encrypted: true,
		updated_at: "2026-08-16T00:00:00Z",
	}));
	const requests = [];
	await page.route("**/api/env", async (route) => {
		const method = route.request().method();
		if (answers[method]) return route.fulfill(answers[method]);
		if (method === "POST") requests.push(route.request().postDataJSON());
		return route.fulfill({ json: method === "GET" ? { env_vars: variables } : { ok: true } });
	});
	await page.route("**/api/env/*", async (route) => {
		if (answers.DELETE) return route.fulfill(answers.DELETE);
		const id = new URL(route.request().url()).pathname.split("/").at(-1);
		variables.splice(
			variables.findIndex((variable) => variable.id === id),
			1,
		);
		return route.fulfill({ json: { ok: true } });
	});
	return requests;
}

function variableRow(page, name) {
	return page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
}

test.describe("Settings > Environment", () => {
	test("keeps what is typed when a variable is refused", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const answers = { POST: refusal("ENV_SET_FAILED", "disk full") };
		const requests = await mockEnv(page, [], answers);
		await navigateAndWait(page, "/settings/environment");
		await page.getByLabel("Name", { exact: true }).fill("REGION");
		await page.getByLabel("Value", { exact: true }).fill("north");
		const add = page.getByRole("button", { name: "Add a variable", exact: true });
		await add.click();
		await expect(page.getByRole("alert")).toBeVisible();
		await expect(page.getByLabel("Name", { exact: true })).toHaveValue("REGION");

		delete answers.POST;
		await add.click();
		await expect(page.getByRole("alert")).toHaveCount(0);
		await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
		expect(requests).toEqual([{ key: "REGION", value: "north" }]);
		expect(pageErrors).toEqual([]);
	});

	test("a variable without a name asks for it, and its button stays under the fields", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const requests = await mockEnv(page, []);
		await page.setViewportSize({ width: 768, height: 900 });
		await navigateAndWait(page, "/settings/environment");
		const name = page.getByLabel("Name", { exact: true });
		const value = page.getByLabel("Value", { exact: true });
		const add = page.getByRole("button", { name: "Add a variable", exact: true });

		const [field, button] = [await value.boundingBox(), await add.boundingBox()];
		expect(button.y - (field.y + field.height)).toBeGreaterThanOrEqual(8);
		expect(button.y - (field.y + field.height)).toBeLessThanOrEqual(20);
		await value.fill("north");
		await add.click();
		await expect(name).toBeFocused();
		await expect(name).toHaveAccessibleDescription("Enter a name.");
		expect(requests).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("says once, in French, that a variable was refused after the page was left", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await mockEnv(page, []);
		let refuse;
		const left = new Promise((resolve) => {
			refuse = resolve;
		});
		await page.route("**/api/env", async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			await left;
			return route.fulfill(refusal("ENV_SET_FAILED", "disk full"));
		});
		await navigateAndWait(page, "/settings/environment");
		await page.getByLabel("Nom", { exact: true }).fill("REGION");
		const asked = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/env"));
		await page.getByRole("button", { name: "Ajouter une variable", exact: true }).click();
		await asked;
		await page.locator('.settings-nav-item[data-section="hooks"]').click();
		await expect(page.getByRole("heading", { name: "Hooks", exact: true })).toBeVisible();
		refuse();
		await expect(page.getByRole("alert").filter({ hasText: "disk full" })).toHaveText(
			"Impossible d’enregistrer la variable d’environnement : disk full",
		);
		expect(pageErrors).toEqual([]);
	});

	test("asks before it deletes a variable, and says when it could not", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const answers = { DELETE: refusal("ENV_DELETE_FAILED", "disk full") };
		await mockEnv(page, ["FIRST", "SECOND"], answers);
		await navigateAndWait(page, "/settings/environment");
		const row = variableRow(page, "FIRST");
		const remove = rowButton(row, "Delete");
		const question = page.getByRole("alertdialog", { name: "Delete the variable FIRST?" });

		await remove.click();
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect(remove).toBeFocused();

		await remove.click();
		await question.getByRole("button", { name: "Delete the variable", exact: true }).click();
		await expect(row).toContainText("Could not delete the environment variable: disk full");

		// The refusal is not about the value that is typed next.
		await rowButton(row, "Update").click();
		const value = row.getByLabel("New value", { exact: true });
		await expect(value).toBeVisible();
		await expect(value).not.toHaveAttribute("aria-invalid", "true");
		await expect(row).not.toContainText("Could not delete the environment variable");
		await row.getByRole("button", { name: "Cancel", exact: true }).click();

		delete answers.DELETE;
		await remove.click();
		await question.getByRole("button", { name: "Delete the variable", exact: true }).click();
		await expect(row).toHaveCount(0);
		await expect(variableRow(page, "SECOND").getByRole("button").first()).toBeFocused();

		// The last one takes the list with it.
		await rowButton(variableRow(page, "SECOND"), "Delete").click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete the variable", exact: true }).click();
		await expect(variableRow(page, "SECOND")).toHaveCount(0);
		await expect(page.locator("#pageContent").getByRole("heading").and(page.locator(":focus"))).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});

	test("updates a value in its row and gives the focus back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const requests = await mockEnv(page, ["FIRST"]);
		await navigateAndWait(page, "/settings/environment");
		const row = variableRow(page, "FIRST");
		const update = rowButton(row, "Update");
		await update.click();
		const value = row.getByLabel("New value", { exact: true });
		await expect(value).toBeFocused();
		await value.fill("changed");
		await page.keyboard.press("Enter");
		await expect(update).toBeFocused();
		expect(requests).toEqual([{ key: "FIRST", value: "changed" }]);
		expect(pageErrors).toEqual([]);
	});

	test("says in French that the variables could not be loaded, and tries again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const answers = { GET: refusal("ENV_LIST_FAILED", "disk full") };
		await mockEnv(page, ["FIRST"], answers);
		await navigateAndWait(page, "/settings/environment");
		const alert = page.getByRole("alert");
		await expect(alert).toContainText("Impossible de charger les variables d’environnement");
		await expect(page.getByText("Aucune variable", { exact: false })).toHaveCount(0);

		delete answers.GET;
		await alert.getByRole("button", { name: "Réessayer", exact: true }).click();
		await expect(variableRow(page, "FIRST")).toBeVisible();
		await expect(alert).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});
});
