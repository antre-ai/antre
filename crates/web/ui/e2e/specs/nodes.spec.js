const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

const pair = (id, displayName) => ({ id, deviceId: `device-${id}`, displayName, platform: "macos" });

test.describe("Nodes page", () => {
	test("the three lists are tabs, and the sentence about pairing leads to the third", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, {
			"node.list": [{ nodeId: "node-1", displayName: "Workshop Mac", platform: "macos" }],
			"node.pair.list": [pair("a", "Kitchen tablet")],
		});
		await navigateAndWait(page, "/settings/nodes");

		const tabs = page.getByRole("tablist", { name: "Nodes", exact: true });
		await expect(tabs.getByRole("tab", { name: "Connected", exact: true })).toHaveAttribute("aria-selected", "true");
		await expect(page.getByText("Workshop Mac", { exact: true })).toBeVisible();

		await page.getByRole("button", { name: "Pending", exact: true }).click();
		await expect(tabs.getByRole("tab", { name: "Pending", exact: true })).toHaveAttribute("aria-selected", "true");
		await expect(page.getByText("Kitchen tablet", { exact: true })).toBeVisible();
		await expect(page.getByText("Workshop Mac", { exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("after an answer to a request, the keyboard is on the next one", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let waiting = [pair("a", "Kitchen tablet"), pair("b", "Garage server")];
		const answer = ({ id }) => {
			waiting = waiting.filter((request) => request.id !== id);
			return {};
		};
		const { params } = await mockRpcs(page, {
			"node.pair.list": () => waiting,
			"node.pair.reject": answer,
			"node.pair.approve": answer,
		});
		await navigateAndWait(page, "/settings/nodes");
		await page.getByRole("tab", { name: "Pending", exact: true }).click();

		const requests = page.getByRole("list", { name: "Pending", exact: true }).getByRole("listitem");
		await requests.first().getByRole("button", { name: "Reject", exact: true }).click();
		await expect(requests).toHaveCount(1);
		await expect(requests.getByRole("button", { name: "Reject", exact: true })).toBeFocused();
		await requests.getByRole("button", { name: "Approve", exact: true }).click();
		await expect(page.getByText("No pending pairing requests.", { exact: true })).toBeVisible();
		expect(params("node.pair.reject")).toEqual([{ id: "a" }]);
		expect(params("node.pair.approve")).toEqual([{ id: "b" }]);
		expect(pageErrors).toEqual([]);
	});

	test("while a host pin is refreshed, its button says so and the other one waits", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const route = { target_id: 42, label: "workshop", target: "ada@workshop.test", port: 22, host_pinned: true };
		await page.route("**/api/ssh/doctor", (request) =>
			request.fulfill({ json: { exec_host: "ssh", active_route: route, checks: [] } }),
		);
		let answerScan;
		const scanned = new Promise((resolve) => {
			answerScan = resolve;
		});
		await page.route("**/api/ssh/host-key/scan", async (request) => {
			await scanned;
			await request.fulfill({ json: { known_host: "workshop.test ssh-ed25519 AAAA" } });
		});
		await page.route("**/api/ssh/targets/42/pin", (request) => request.fulfill({ json: { ok: true } }));
		await navigateAndWait(page, "/settings/nodes");

		await page.getByRole("button", { name: "Refresh active pin", exact: true }).click();
		await expect(page.getByRole("button", { name: "Scanning…", exact: true })).toBeFocused();
		await expect(page.getByRole("button", { name: "Clear active pin", exact: true })).toBeDisabled();
		answerScan();
		await expect(page.getByRole("button", { name: "Refresh active pin", exact: true })).toBeFocused();
		await expect(page.getByRole("button", { name: "Clear active pin", exact: true })).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});
});
