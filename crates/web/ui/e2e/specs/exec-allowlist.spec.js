const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

async function broadcast(page, event, payload) {
	await expectRpcOk(page, "system-event", { event, payload });
}

/** Answer `methods` in the page instead of the server, recording their params. */
async function mockRpcs(page, handlers) {
	await page.evaluate((source) => {
		const respond = new Function("method", "params", "store", source);
		const state = window.__antre_modules.state;
		const ws = state.ws;
		const originalSend = ws.send.bind(ws);
		window.__rpcStore = window.__rpcStore || { calls: [] };
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const payload = respond(parsed?.method, parsed?.params, window.__rpcStore);
			if (payload === undefined) {
				originalSend(raw);
				return;
			}
			window.__rpcStore.calls.push({ method: parsed.method, params: parsed.params });
			const resolve = state.pending?.[parsed.id];
			if (typeof resolve === "function") {
				delete state.pending[parsed.id];
				resolve({ ok: true, payload });
			}
		};
	}, handlers);
}

function rpcCalls(page, method) {
	return page.evaluate((name) => (window.__rpcStore?.calls || []).filter((c) => c.method === name), method);
}

test.describe("Exec allowlist", () => {
	test("always allow stores the scope picked on the approval card", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await mockRpcs(page, 'return method === "exec.approval.resolve" ? { ok: true, remembered: true } : undefined;');

		await broadcast(page, "exec.approval.requested", {
			requestId: "req-scope",
			command: "npm run build",
			sessionKey: "main",
			expiresAtMs: Date.now() + 60_000,
			alwaysOptions: ["npm run build", "npm run *", "npm *"],
		});
		const card = page.locator('.approval-dock [data-request-id="req-scope"]');
		const scope = card.getByRole("group", { name: "Always allow covers" });
		await expect(scope.getByRole("radio", { name: "this exact command" })).toBeChecked();
		await scope.getByRole("radio", { name: "npm *" }).check();
		await card.getByRole("button", { name: "Always allow", exact: true }).click();
		await expect(card).toHaveCount(0);

		const calls = await rpcCalls(page, "exec.approval.resolve");
		expect(calls).toEqual([
			{ method: "exec.approval.resolve", params: { requestId: "req-scope", decision: "approved", command: "npm *" } },
		]);
		expect(pageErrors).toEqual([]);
	});

	test("a command that cannot be always-allowed offers allow once and deny only", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);

		await broadcast(page, "exec.approval.requested", {
			requestId: "req-danger",
			command: "rm -rf /",
			sessionKey: "main",
			expiresAtMs: Date.now() + 60_000,
		});
		const card = page.locator('.approval-dock [data-request-id="req-danger"]');
		await expect(card.getByRole("button", { name: "Allow once", exact: true })).toBeVisible();
		await expect(card.getByRole("button", { name: "Always allow", exact: true })).toHaveCount(0);
		await expect(card.getByRole("group", { name: "Always allow covers" })).toHaveCount(0);

		await page.locator("#chatInput").blur();
		await page.keyboard.press("a");
		await expect(card).toBeVisible();
		await broadcast(page, "exec.approval.resolved", { requestId: "req-danger" });
		await expect(card).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("security settings list always-allowed commands and revoke them", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/notifications");
		await waitForWsConnected(page);

		const live = await expectRpcOk(page, "exec.allowlist.list", {});
		expect(Array.isArray(live.payload?.entries)).toBe(true);

		await mockRpcs(
			page,
			`store.entries = store.entries || ["git *", "cargo build"];
			if (method === "exec.allowlist.list") return { entries: store.entries.slice() };
			if (method === "exec.allowlist.remove") {
				store.entries = store.entries.filter((entry) => entry !== params.entry);
				return { removed: true };
			}
			return undefined;`,
		);
		await page.locator('.settings-nav-item[data-section="security"]').click();

		const list = page.getByRole("list", { name: "Always-allowed commands" });
		await expect(list.getByText("git *", { exact: true })).toBeVisible();
		await expect(list.getByText("cargo build", { exact: true })).toBeVisible();
		await expect(list.getByText("Pattern: covers every command starting with this text")).toHaveCount(1);

		await page.getByRole("button", { name: "Revoke git *" }).click();
		await expect(list.getByText("git *", { exact: true })).toHaveCount(0);
		await expect(list.getByText("cargo build", { exact: true })).toBeVisible();
		expect(await rpcCalls(page, "exec.allowlist.remove")).toEqual([
			{ method: "exec.allowlist.remove", params: { entry: "git *" } },
		]);

		await page.getByRole("button", { name: "Revoke cargo build" }).click();
		await expect(page.getByText("No always-allowed commands.", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
