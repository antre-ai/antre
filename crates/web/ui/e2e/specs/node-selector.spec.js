const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs } = require("../account-mocks");

async function waitForActiveChatSessionSettled(page, expectedKey = "main") {
	await expect
		.poll(
			() =>
				page.evaluate((targetKey) => {
					const store = window.__antre_stores?.sessionStore;
					if (!store) return false;
					return (
						store.activeSessionKey?.value === targetKey &&
						store.switchInProgress?.value === false &&
						(store.refreshInProgressKey?.value || "") === ""
					);
				}, expectedKey),
			{ timeout: 20_000 },
		)
		.toBe(true);
}

test.describe("Node selector", () => {
	const NODES = {
		"node.list": [
			{ nodeId: "studio", displayName: "Studio Mac", platform: "macos" },
			{ nodeId: "ssh:deploy@box", displayName: "Box", platform: "ssh" },
		],
		"nodes.set_session": { ok: true },
	};

	async function openChat(page) {
		const rpc = await mockRpcs(page, NODES, { connectAfterMs: 600 });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForActiveChatSessionSettled(page, "main");
		return rpc;
	}

	test("on a phone, the nodes are in the menu of the session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		const rpc = await openChat(page);
		await expect.poll(() => rpc.params("node.list").length).toBeGreaterThan(0);
		await expect(page.getByRole("combobox", { name: "Session node", exact: true })).toBeHidden();

		await page.getByRole("button", { name: "Session actions", exact: true }).click();
		await expect(page.getByRole("menuitemradio", { name: /^Local/ })).toHaveAttribute("aria-checked", "true");
		await page.getByRole("menuitemradio", { name: /^Studio Mac/ }).click();
		await expect.poll(() => rpc.params("nodes.set_session")).toEqual([{ session_key: "main", node_id: "studio" }]);
		expect(pageErrors).toEqual([]);
	});

	test("the chat opened by its address has one picker, for the node of the session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);

		const picker = page.getByRole("combobox", { name: "Session node", exact: true });
		await expect(picker).toBeVisible();
		await expect(page.locator("#nodeCombo")).toBeHidden();

		await picker.click();
		await expect(page.getByRole("option", { name: /^Box/ })).toContainText("OpenSSH");
		await page.getByRole("option", { name: /^Studio Mac/ }).click();
		await expect.poll(() => rpc.params("nodes.set_session")).toEqual([{ session_key: "main", node_id: "studio" }]);
		await expect(picker).toContainText("Studio Mac");
		expect(pageErrors).toEqual([]);
	});

	test("node selector is hidden when no nodes connected", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);

		const nodeCombo = page.locator("#nodeCombo");
		await expect(nodeCombo).toBeHidden();

		expect(pageErrors).toEqual([]);
	});

	test("node selector exists in chat toolbar DOM", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);

		const nodeCombo = page.locator("#nodeCombo");
		await expect(nodeCombo).toHaveCount(1);

		const nodeComboBtn = page.locator("#nodeComboBtn");
		await expect(nodeComboBtn).toHaveCount(1);

		const nodeDropdown = page.locator("#nodeDropdown");
		await expect(nodeDropdown).toHaveCount(1);
		await expect(nodeDropdown).toBeHidden();

		expect(pageErrors).toEqual([]);
	});

	test("node combo label shows Local by default", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);

		const label = page.locator("#nodeComboLabel");
		await expect(label).toHaveText("Local");

		expect(pageErrors).toEqual([]);
	});

	test("node selector renders injected ssh target distinctly", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForActiveChatSessionSettled(page, "main");

		await expect
			.poll(
				() =>
					page.evaluate(async () => {
						const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
						if (!appScript) throw new Error("app.js module not found");
						const appUrl = new URL(appScript.src, window.location.origin);
						const prefix = appUrl.href.slice(0, appUrl.href.length - "js/app.js".length);
						const [{ setAll, select }, selector, state] = await Promise.all([
							import(`${prefix}js/stores/node-store.js`),
							import(`${prefix}js/nodes-selector.js`),
							import(`${prefix}js/state.js`),
						]);

						setAll([
							{
								nodeId: "ssh:deploy@box",
								displayName: "SSH: deploy@box",
								platform: "ssh",
							},
						]);
						select("ssh:deploy@box");
						const session = window.__antre_stores?.sessionStore?.activeSession?.value;
						if (session) {
							session.node_id = "ssh:deploy@box";
							session.dataVersion.value++;
						}
						state.nodeCombo.classList.remove("hidden");
						selector.restoreNodeSelection("ssh:deploy@box");
						selector.renderNodeList();
						return state.nodeComboLabel?.textContent || "";
					}),
				{ timeout: 10_000 },
			)
			.toBe("SSH: deploy@box");

		await expect(page.locator("#nodeCombo")).toBeVisible();
		await expect(page.locator("#nodeComboLabel")).toHaveText("SSH: deploy@box");
		await page.locator("#nodeComboBtn").click();
		await expect(page.locator("#nodeDropdown")).toBeVisible();
		await expect(page.getByText("OpenSSH target", { exact: true })).toBeVisible();

		expect(pageErrors).toEqual([]);
	});
});
