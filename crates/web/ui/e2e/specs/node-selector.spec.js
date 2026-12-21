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

/**
 * `nodes.set_session` is mocked: the real server still lists the session without a node. Its list now says what the
 * mock answered. Gives back how many lists it answered.
 */
async function answerNodeInSessionList(page, sessionKey, nodeId) {
	let answered = 0;
	await page.route("**/api/sessions*", async (route) => {
		const response = await route.fetch();
		const payload = await response.json();
		const sessions = Array.isArray(payload) ? payload : payload.sessions || [];
		for (const session of sessions) if (session.key === sessionKey) session.node_id = nodeId;
		answered += 1;
		await route.fulfill({ response, json: payload });
	});
	return () => answered;
}

test.describe("Node selector", () => {
	const NODES = [
		{ nodeId: "studio", displayName: "Studio Mac", platform: "macos" },
		{ nodeId: "ssh:deploy@box", displayName: "Box", platform: "ssh" },
	];

	async function openChat(page, nodes = NODES) {
		const answers = { "node.list": nodes, "nodes.set_session": { ok: true } };
		const rpc = await mockRpcs(page, answers, { connectAfterMs: 600 });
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
		await expect(page.getByRole("combobox", { name: "Node of the session", exact: true })).toBeHidden();

		await page.getByRole("button", { name: /^Session actions: / }).click();
		await expect(page.getByRole("menuitemradio", { name: /^Local/ })).toHaveAttribute("aria-checked", "true");
		await page.getByRole("menuitemradio", { name: /^Studio Mac/ }).click();
		await expect.poll(() => rpc.params("nodes.set_session")).toEqual([{ session_key: "main", node_id: "studio" }]);
		expect(pageErrors).toEqual([]);
	});

	test("the chat opened by its address has one picker, for the node of the session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page);

		const picker = page.getByRole("combobox", { name: "Node of the session", exact: true });
		await expect(picker).toBeVisible();
		const lists = await answerNodeInSessionList(page, "main", "studio");

		await picker.click();
		await expect(page.getByRole("option", { name: /^Box/ })).toContainText("OpenSSH");
		await page.getByRole("option", { name: /^Studio Mac/ }).click();
		await expect.poll(() => rpc.params("nodes.set_session")).toEqual([{ session_key: "main", node_id: "studio" }]);
		// The list asked again after the choice does not undo it.
		await expect.poll(lists).toBeGreaterThan(0);
		await expect(picker).toContainText("Studio Mac");
		expect(pageErrors).toEqual([]);
	});

	test("without a node, the header has no picker", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openChat(page, []);
		await expect.poll(() => rpc.params("node.list").length).toBeGreaterThan(0);
		await expect(page.getByRole("button", { name: /^Session actions: / })).toBeVisible();
		await expect(page.getByRole("combobox", { name: "Node of the session", exact: true })).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the picker shows Local until a node is chosen", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		const picker = page.getByRole("combobox", { name: "Node of the session", exact: true });
		await expect(picker).toHaveText("Local");
		await picker.click();
		await expect(page.getByRole("option", { name: /^Local/ })).toHaveAttribute("aria-selected", "true");
		expect(pageErrors).toEqual([]);
	});

	test("a node that is gone is still named as the node of the session", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page, []);
		await page.evaluate(() => {
			const session = window.__antre_stores.sessionStore.activeSession.value;
			session.node_id = "ssh:deploy@box";
			session.dataVersion.value++;
		});
		const picker = page.getByRole("combobox", { name: "Node of the session", exact: true });
		await expect(picker).toHaveText("SSH: deploy@box");
		await picker.click();
		await expect(page.getByRole("option", { name: "Local", exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
