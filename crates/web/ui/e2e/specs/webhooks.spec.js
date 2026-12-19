const { expect, test } = require("../base-test");
const { expectNoPageHorizontalOverflow, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");
const { chooseRowAction } = require("../row-menu");

function webhook(id, name, more = {}) {
	return {
		id,
		name,
		publicId: `wh_${id}`,
		enabled: true,
		authMode: "static_header",
		sessionMode: "per_delivery",
		sourceProfile: "generic",
		deliveryCount: 0,
		...more,
	};
}

async function open(page, handlers) {
	const rpc = await mockRpcs(page, handlers);
	await navigateAndWait(page, "/settings/webhooks");
	await waitForWsConnected(page);
	return rpc;
}

test.describe("Webhooks page", () => {
	test("a webhook shows its address, is paused, and lists what it received", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		const rpc = await open(page, {
			"webhooks.list": [webhook(7, "Deploys", { agentId: "main", deliveryCount: 2 })],
			"webhooks.update": { ok: true },
			"webhooks.deliveries": [
				{ id: 1, status: "completed", eventType: "push", receivedAt: "2026-01-05T10:00:00Z", durationMs: 1500 },
				{ id: 2, status: "rejected", receivedAt: "2026-01-04T10:00:00Z", sessionKey: "webhook:7:2" },
			],
		});
		const row = page.getByRole("listitem").filter({ hasText: "Deploys" });
		// The name of the agent, not its id.
		const name = await page.evaluate(() => window.__antre_modules.helpers.agentDisplayName("main"));
		expect(name).not.toBe("main");
		await expect(row).toContainText(`Generic · Agent: ${name} · 2 deliveries`);
		await expect(row).toContainText(/\/api\/webhooks\/ingest\/wh_7/);
		await expectNoPageHorizontalOverflow(page, "webhooks");
		await row.getByRole("switch", { name: "Deploys enabled", exact: true }).click();
		await expect.poll(() => rpc.params("webhooks.update")).toEqual([{ id: 7, patch: { enabled: false } }]);

		await row.getByRole("button", { name: "Deliveries", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Deploys — deliveries", exact: true })).toBeVisible();
		const deliveries = page.getByRole("list", { name: "Deploys — deliveries", exact: true }).getByRole("listitem");
		await expect(deliveries).toHaveCount(2);
		await expect(deliveries.first()).toContainText("push");
		await expect(deliveries.first()).toContainText("Completed");
		await expect(deliveries.first()).toContainText("1.5s");
		await expect(deliveries.last()).toContainText("webhook:7:2");
		await expect(deliveries.last()).toContainText("Unnamed event");
		await page.getByRole("button", { name: "Back", exact: true }).click();
		await expect(row.getByRole("button", { name: "Deliveries", exact: true })).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a webhook needs a name; its secret goes out as its auth mode reads it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await open(page, { "webhooks.list": [], "webhooks.create": { ok: true } });
		await page.getByRole("button", { name: "Create webhook", exact: true }).click();
		const form = page.getByRole("dialog", { name: "Create webhook", exact: true });
		await form.getByRole("button", { name: "Create the webhook", exact: true }).click();
		const name = form.getByRole("textbox", { name: "Name", exact: true });
		await expect(name).toHaveAttribute("aria-invalid", "true");
		await expect(name).toBeFocused();
		await expect(form.getByText("Give the webhook a name.", { exact: true })).toBeVisible();
		expect(rpc.params("webhooks.create")).toEqual([]);

		await name.fill("Deploys");
		await form.getByRole("button", { name: "Create the webhook", exact: true }).click();
		const secret = form.getByLabel("Secret or token", { exact: true });
		await expect(secret).toBeFocused();
		await expect(form.getByText("Enter the secret: without it, the webhook refuses every call.")).toBeVisible();
		expect(rpc.params("webhooks.create")).toEqual([]);

		await secret.fill("e2e-secret");
		await form.getByRole("button", { name: "Create the webhook", exact: true }).click();
		await expect(form).toHaveCount(0);
		expect(rpc.params("webhooks.create")).toEqual([
			expect.objectContaining({
				name: "Deploys",
				description: null,
				sourceProfile: "generic",
				authMode: "static_header",
				authConfig: { header: "X-Webhook-Secret", value: "e2e-secret" },
			}),
		]);
		expect(pageErrors).toEqual([]);
	});

	test("after a deletion, the focus goes to the next webhook", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let webhooks = [webhook(7, "Deploys"), webhook(8, "Alerts")];
		const rpc = await open(page, {
			"webhooks.list": () => webhooks,
			"webhooks.delete": ({ id }) => {
				webhooks = webhooks.filter((other) => other.id !== id);
				return { ok: true };
			},
		});
		await chooseRowAction(page, "Deploys", "Delete");
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete the webhook", exact: true }).click();
		await expect(page.getByRole("listitem").filter({ hasText: "Deploys" })).toHaveCount(0);
		expect(rpc.params("webhooks.delete")).toEqual([{ id: 7 }]);
		const alerts = page.getByRole("listitem").filter({ hasText: "Alerts" });
		await expect(alerts.getByRole("switch")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("what the server refuses is said, and can be asked again", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let locked = true;
		await open(page, {
			"webhooks.list": () => (locked ? { __error: "database is locked" } : [webhook(7, "Deploys")]),
			"webhooks.update": { __error: "webhook is gone" },
			"webhooks.deliveries": () => (locked ? { __error: "database is locked" } : []),
		});
		await expect(page.getByText("Could not load the webhooks: database is locked", { exact: true })).toBeVisible();
		// Nobody knows yet whether there are webhooks.
		await expect(page.getByText("No webhooks configured.", { exact: true })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Create webhook", exact: true })).toHaveCount(1);
		locked = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await page.getByRole("switch", { name: "Deploys enabled", exact: true }).click();
		await expect(page.getByText("Could not change “Deploys”: webhook is gone", { exact: true })).toBeVisible();
		await expect(page.getByRole("switch", { name: "Deploys enabled", exact: true })).toBeChecked();

		locked = true;
		await page.getByRole("button", { name: "Deliveries", exact: true }).click();
		await expect(page.getByText("Could not load the deliveries: database is locked", { exact: true })).toBeVisible();
		await expect(page.getByText("No deliveries yet.", { exact: true })).toHaveCount(0);
		locked = false;
		await page.getByRole("button", { name: "Retry", exact: true }).click();
		await expect(page.getByText("No deliveries yet.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("in French, the form keeps what is typed when the source changes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await open(page, {
			"webhooks.list": [webhook(7, "Alertes", { sourceProfile: "pagerduty", description: "Astreinte de nuit" })],
		});
		const row = page.getByRole("listitem").filter({ hasText: "Alertes" });
		await expect(row.getByText("PagerDuty", { exact: true })).toBeVisible();
		await expect(row.getByText("Astreinte de nuit", { exact: true })).toBeVisible();

		await page.getByRole("button", { name: "Créer un webhook", exact: true }).click();
		const form = page.getByRole("dialog", { name: "Créer un webhook", exact: true });
		await form.getByRole("textbox", { name: "Nom", exact: true }).fill("Revue");
		await form.getByLabel("Secret ou jeton", { exact: true }).fill("e2e-secret");
		await form.getByRole("combobox", { name: "Profil source", exact: true }).selectOption("github");
		await expect(form.getByRole("textbox", { name: "Nom", exact: true })).toHaveValue("Revue");
		await expect(form.getByLabel("Secret ou jeton", { exact: true })).toHaveValue("e2e-secret");
		await expect(form.getByRole("combobox", { name: "Mode d’authentification", exact: true })).toHaveValue(
			"github_hmac_sha256",
		);
		await expect(form.getByRole("button", { name: "Créer le webhook", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("the test command carries the header of the secret", async ({ page, context }) => {
		const pageErrors = watchPageErrors(page);
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await open(page, { "webhooks.list": [webhook(7, "Deploys"), webhook(8, "Open", { authMode: "none" })] });
		await chooseRowAction(page, "Deploys", "Copy the test command");
		await expect(page.getByText("Test command copied", { exact: true })).toBeVisible();
		const copied = () => page.evaluate(() => navigator.clipboard.readText());
		expect(await copied()).toMatch(/ingest\/wh_7 \\\n {2}-H 'X-Webhook-Secret: YOUR_SECRET' \\\n/);
		await chooseRowAction(page, "Open", "Copy the test command");
		await expect.poll(copied).toContain("wh_8");
		expect(await copied()).not.toContain("YOUR_SECRET");
		expect(pageErrors).toEqual([]);
	});
});
