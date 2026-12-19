const path = require("node:path");
const { expect, test } = require("../base-test");
const {
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const PLUGIN_DIR = path.resolve(__dirname, "../fixtures/claude-plugin");
const MOD_ID = "claude-plugin.e2e-plugin";

async function rpcPayload(page, method, params) {
	const res = await sendRpcFromPage(page, method, params);
	expect(res?.ok, `${method}: ${JSON.stringify(res?.error)}`).toBe(true);
	return res.payload;
}

async function modeIds(page) {
	const payload = await rpcPayload(page, "modes.list", {});
	return payload.modes.map((mode) => mode.id);
}

async function pluginServer(page) {
	const payload = await rpcPayload(page, "mcp.list", {});
	const servers = Array.isArray(payload) ? payload : payload.servers || [];
	return servers.find((server) => server.name === "plugin_e2e-plugin_echo");
}

async function skillNames(page) {
	const payload = await rpcPayload(page, "skills.list", {});
	return payload.map((skill) => skill.name);
}

test.describe("Claude Code plugin mods", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await sendRpcFromPage(page, "mods.uninstall", { id: MOD_ID });
	});

	test.afterEach(async ({ page }) => {
		await sendRpcFromPage(page, "mods.uninstall", { id: MOD_ID });
	});

	test("MCP servers, skills and output styles follow install, grant and uninstall", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		const installed = await rpcPayload(page, "mods.install", { path: PLUGIN_DIR });
		expect(installed.status).toBe("installed");
		expect(installed.consent.state).toBe("pending");
		expect(installed.consent.missing).toEqual(["exec", "instructions"]);
		expect(await modeIds(page)).not.toContain("e2e-plugin:e2e-terse");
		expect(await skillNames(page)).not.toContain("e2e-release");
		expect(await pluginServer(page)).toBeUndefined();

		await rpcPayload(page, "mods.grant", {
			id: MOD_ID,
			consentHash: installed.consent.consent_hash,
			enable: true,
		});
		expect(await modeIds(page)).toContain("e2e-plugin:e2e-terse");
		expect(await skillNames(page)).toContain("e2e-release");
		await expect
			.poll(async () => {
				const server = await pluginServer(page);
				return server && { state: server.state, managed: server.managed, tools: server.tool_count };
			})
			.toEqual({ state: "running", managed: true, tools: 1 });

		const input = page.locator("#chatInput");
		await input.fill("/output-style");
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		const modes = page.locator("#messages").getByRole("list", { name: "Modes", exact: true });
		await expect(modes.getByRole("button", { name: /^\d+\. e2e-plugin:E2E Terse$/ })).toBeVisible();
		await expect(modes.getByText("e2e-plugin:e2e-terse", { exact: true })).toBeVisible();

		await rpcPayload(page, "mods.uninstall", { id: MOD_ID });
		expect(await modeIds(page)).not.toContain("e2e-plugin:e2e-terse");
		expect(await skillNames(page)).not.toContain("e2e-release");
		expect(await pluginServer(page)).toBeUndefined();
		expect(pageErrors).toEqual([]);
	});
});
