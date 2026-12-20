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
		await requests.first().getByRole("button", { name: "Deny", exact: true }).click();
		await expect(requests).toHaveCount(1);
		await expect(requests.getByRole("button", { name: "Deny", exact: true })).toBeFocused();
		await requests.getByRole("button", { name: "Approve", exact: true }).click();
		await expect(page.getByText("No requests to approve", { exact: true })).toBeVisible();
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

		await page.getByRole("button", { name: "Pin the host again", exact: true }).click();
		await expect(page.getByRole("button", { name: "Reading the host key…", exact: true })).toBeFocused();
		await expect(page.getByRole("button", { name: "Unpin the host", exact: true })).toBeDisabled();
		answerScan();
		await expect(page.getByRole("button", { name: "Pin the host again", exact: true })).toBeFocused();
		await expect(page.getByRole("button", { name: "Unpin the host", exact: true })).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});

	test("a stored SSH target has the name the user gave it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockRpcs(page, { "node.list": [{ nodeId: "ssh:target:42", displayName: "SSH: workshop", platform: "ssh" }] });
		await navigateAndWait(page, "/settings/nodes");
		await expect(page.getByRole("region", { name: "SSH targets", exact: true })).toContainText("workshop");
		await expect(page.getByText("target:42", { exact: false })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a list or a status that cannot be loaded does not look empty", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let up = false;
		await mockRpcs(page, {
			"node.list": () => (up ? [{ nodeId: "node-1", displayName: "Workshop Mac" }] : { __error: "closed" }),
		});
		await page.route("**/api/ssh/doctor", (route) =>
			up
				? route.fulfill({ json: { exec_host: "local", managed_key_count: 2, encrypted_key_count: 1, checks: [] } })
				: route.fulfill({ status: 500, json: {} }),
		);
		await navigateAndWait(page, "/settings/nodes");
		await expect(page.getByText("Could not load this list", { exact: true })).toBeVisible();
		await expect(page.getByText("No nodes connected", { exact: true })).toHaveCount(0);
		await expect(
			page.getByRole("alert").filter({ hasText: "Could not find out where the commands run" }),
		).toContainText("HTTP 500");
		await expect(page.getByText("SSH keys", { exact: true })).toHaveCount(0);

		// One button asks for everything again.
		up = true;
		await page.getByRole("button", { name: "Refresh", exact: true }).click();
		await expect(page.getByText("Workshop Mac", { exact: true })).toBeVisible();
		await expect(page.getByText("2 · 1 encrypted", { exact: true })).toBeVisible();
		await expect(page.getByRole("alert")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("revoking a device asks for it by its name, in French", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		const { params } = await mockRpcs(page, {
			"device.pair.list": [{ deviceId: "device-a", displayName: "Tablette", platform: "android" }],
			"device.token.revoke": {},
		});
		await navigateAndWait(page, "/settings/nodes");
		await page.getByRole("tab", { name: /^Appareils appairés/ }).click();
		await page.getByRole("button", { name: "Dissocier", exact: true }).click();
		const question = page.getByRole("alertdialog", {
			name: "Dissocier l’appareil «\u00a0Tablette\u00a0»\u00a0?",
			exact: true,
		});
		await question.getByRole("button", { name: "Dissocier l’appareil", exact: true }).click();
		await expect.poll(() => params("device.token.revoke")).toEqual([{ deviceId: "device-a" }]);
		expect(pageErrors).toEqual([]);
	});
});
