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
		await expect(row).toContainText("Generic · Agent: main · 2 deliveries");
		await expect(row.getByRole("textbox", { name: "Webhook address", exact: true })).toHaveValue(
			/\/api\/webhooks\/ingest\/wh_7$/,
		);
		await expectNoPageHorizontalOverflow(page, "webhooks");
		await row.getByRole("switch", { name: "Enable webhook", exact: true }).click();
		await expect.poll(() => rpc.params("webhooks.update")).toEqual([{ id: 7, patch: { enabled: false } }]);

		await row.getByRole("button", { name: "Deliveries", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Deploys — deliveries", exact: true })).toBeVisible();
		const deliveries = page.getByRole("list", { name: "Deploys — deliveries", exact: true }).getByRole("listitem");
		await expect(deliveries).toHaveCount(2);
		await expect(deliveries.first()).toContainText("push");
		await expect(deliveries.first()).toContainText("completed");
		await expect(deliveries.first()).toContainText("1.5s");
		await expect(deliveries.last()).toContainText("webhook:7:2");
		await page.getByRole("button", { name: "Back", exact: true }).click();
		await expect(row).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a webhook needs a name; its secret goes out as its auth mode reads it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await open(page, { "webhooks.list": [], "webhooks.create": { ok: true } });
		await page.getByRole("button", { name: "Create webhook", exact: true }).click();
		const form = page.getByRole("dialog", { name: "Create webhook", exact: true });
		await form.getByLabel("Secret or token", { exact: true }).fill("e2e-secret");
		await form.getByRole("button", { name: "Create", exact: true }).click();
		const name = form.getByRole("textbox", { name: "Name", exact: true });
		await expect(name).toHaveAttribute("aria-invalid", "true");
		await expect(name).toBeFocused();
		await expect(form.getByText("Name is required", { exact: true })).toBeVisible();
		expect(rpc.params("webhooks.create")).toEqual([]);

		await name.fill("Deploys");
		await form.getByRole("button", { name: "Create", exact: true }).click();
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
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
		await expect(page.getByRole("listitem").filter({ hasText: "Deploys" })).toHaveCount(0);
		expect(rpc.params("webhooks.delete")).toEqual([{ id: 7 }]);
		const alerts = page.getByRole("listitem").filter({ hasText: "Alerts" });
		await expect(alerts.getByRole("switch")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});
});
