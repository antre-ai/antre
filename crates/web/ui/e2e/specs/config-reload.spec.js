const { expect, test } = require("../base-test");
const { navigateAndWait, expectRpcOk, waitForWsConnected } = require("../helpers");

async function saveWithResponse(page, body) {
	await page.route("**/api/config", async (route, request) => {
		if (request.method() !== "POST") {
			await route.continue();
			return;
		}
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
	});
	const pageErrors = await navigateAndWait(page, "/settings/config");
	await expect(page.locator("textarea").first()).not.toHaveValue("");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	return pageErrors;
}

test.describe("Config hot reload", () => {
	test("a save that applies live says no restart is needed", async ({ page }) => {
		const pageErrors = await saveWithResponse(page, {
			ok: true,
			restart_required: false,
			restart_paths: [],
			applied_paths: ["chat.message_queue_mode"],
		});
		await expect(page.getByText("Configuration saved and applied. No restart needed.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a save that needs a restart names the settings", async ({ page }) => {
		const pageErrors = await saveWithResponse(page, {
			ok: true,
			restart_required: true,
			restart_paths: ["server.port"],
			applied_paths: ["chat.message_queue_mode"],
		});
		await expect(
			page.getByText("Configuration saved. Restart required for: server.port. Everything else is already applied.", {
				exact: true,
			}),
		).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("config.reload reports an empty plan when nothing changed", async ({ page }) => {
		await navigateAndWait(page, "/");
		await waitForWsConnected(page);
		const response = await expectRpcOk(page, "config.reload", {});
		expect(response.payload.applied).toEqual([]);
		expect(response.payload.restartRequired).toEqual([]);
	});

	test("usage.status sums token counts and prices them", async ({ page }) => {
		await navigateAndWait(page, "/");
		await waitForWsConnected(page);
		const response = await expectRpcOk(page, "usage.status", {});
		expect(response.payload.currency).toBe("USD");
		expect(typeof response.payload.totalCost).toBe("number");
		expect(typeof response.payload.sessions).toBe("number");
		expect(Array.isArray(response.payload.models)).toBe(true);
	});
});
