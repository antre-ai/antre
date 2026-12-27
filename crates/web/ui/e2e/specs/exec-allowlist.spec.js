const { expect, test } = require("../base-test");
const { mockRpcs: mockSocketRpcs } = require("../account-mocks");
const {
	expectRpcOk,
	navigateAndWait,
	offerMockModels,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
	openSettingsSection,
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

const RESOLVE_STUB = 'return method === "exec.approval.resolve" ? { ok: true } : undefined;';

async function openChat(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
	await mockRpcs(page, RESOLVE_STUB);
}

/** Show an approval that Enter, A and Escape can all answer, and return its card. */
async function requestApproval(page, requestId) {
	await broadcast(page, "exec.approval.requested", {
		requestId,
		command: "make deploy",
		sessionKey: "main",
		expiresAtMs: Date.now() + 60_000,
		alwaysOptions: ["make deploy"],
	});
	const card = page.locator(`.approval-dock [data-request-id="${requestId}"]`);
	await expect(card).toBeVisible();
	return card;
}

async function decisions(page) {
	const calls = await rpcCalls(page, "exec.approval.resolve");
	return calls.map((call) => call.params);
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
		const scope = card.getByRole("combobox", { name: "“Always allow” applies to", exact: true });
		await expect(scope).toHaveText("this exact command");
		await scope.click();
		await page.getByRole("option", { name: "npm *", exact: true }).click();
		await expect(scope).toHaveText("npm *");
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
		await expect(card.getByRole("group", { name: "“Always allow” applies to" })).toHaveCount(0);

		await page.locator("#chatInput").blur();
		await page.keyboard.press("a");
		await expect(card).toBeVisible();
		await broadcast(page, "exec.approval.resolved", { requestId: "req-danger" });
		await expect(card).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("Enter on Deny denies the command", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		const card = await requestApproval(page, "req-enter-deny");

		await card.getByRole("button", { name: "Deny", exact: true }).focus();
		await page.keyboard.press("Enter");
		await expect(card).toHaveCount(0);
		expect(await decisions(page)).toEqual([{ requestId: "req-enter-deny", decision: "denied" }]);
		expect(pageErrors).toEqual([]);
	});

	test("Enter on another button of the page runs that button and leaves the command waiting", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		const card = await requestApproval(page, "req-enter-button");

		await page.getByTestId("chat-width-toggle").focus();
		await page.keyboard.press("Enter");
		await expect(page.locator("html")).toHaveAttribute("data-chat-width", "full");
		await expect(card).toBeVisible();
		expect(await decisions(page)).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("Enter allows once from the page itself", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		const card = await requestApproval(page, "req-enter-page");

		await page.locator("#chatInput").blur();
		await page.locator("#messages").click({ position: { x: 5, y: 5 } });
		await page.keyboard.press("Enter");
		await expect(card).toHaveCount(0);
		expect(await decisions(page)).toEqual([{ requestId: "req-enter-page", decision: "approved" }]);
		expect(pageErrors).toEqual([]);
	});

	test("writing the next message never allows the command, and Escape still denies it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		const card = await requestApproval(page, "req-composer");

		const composer = page.locator("#chatInput");
		await composer.focus();
		await page.keyboard.press("Enter");
		await composer.pressSequentially("also show me the diff");
		await expect(composer).toHaveValue("also show me the diff");
		await expect(card).toBeVisible();
		expect(await decisions(page)).toEqual([]);

		await composer.fill("");
		await page.keyboard.press("Escape");
		await expect(card).toHaveCount(0);
		expect(await decisions(page)).toEqual([{ requestId: "req-composer", decision: "denied" }]);
		expect(pageErrors).toEqual([]);
	});

	test("a held Enter on Deny leaves the next command waiting and the message unsent", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		const composer = page.locator("#chatInput");
		await composer.fill("not finished");
		const first = await requestApproval(page, "req-held-first");
		const second = await requestApproval(page, "req-held-second");

		await first.getByRole("button", { name: "Deny", exact: true }).focus();
		await page.keyboard.down("Enter");
		await expect(first).toHaveCount(0);
		await expect(composer).toBeFocused();
		await page.keyboard.down("Enter");
		await page.keyboard.up("Enter");
		await expect(composer).toHaveValue("not finished");
		await expect(second.getByRole("button", { name: "Allow once", exact: true })).toBeEnabled();
		expect(await decisions(page)).toEqual([{ requestId: "req-held-first", decision: "denied" }]);
		expect(pageErrors).toEqual([]);
	});

	test("the region that announces a request is in the page before it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		// An element handle, not a locator: it must be the same box that receives the request.
		const region = await page.waitForSelector('.chat-requests[aria-live="polite"]', { state: "attached" });
		expect(await region.evaluate((element) => [element.childElementCount, element.offsetHeight])).toEqual([0, 0]);
		expect(await region.evaluate((element) => getComputedStyle(element).display)).not.toBe("none");
		await requestApproval(page, "req-live");
		expect(await region.evaluate((element) => element.isConnected && element.textContent)).toContain("make deploy");
		await broadcast(page, "exec.approval.resolved", { requestId: "req-live" });
		await broadcast(page, "questions.requested", {
			id: "q-live",
			sessionKey: "main",
			kind: "ask",
			question: "Which target?",
			options: [],
			allowFreeText: true,
			expiresAtMs: Date.now() + 60_000,
		});
		await expect(page.getByText("Which target?", { exact: true })).toBeVisible();
		expect(await region.evaluate((element) => element.isConnected && element.textContent)).toContain("Which target?");
		expect(pageErrors).toEqual([]);
	});

	test("Escape on a scope denies the command and does not stop the reply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		await mockRpcs(page, 'return method === "chat.abort" ? {} : undefined;');
		await broadcast(page, "chat", { sessionKey: "main", state: "thinking", runId: "run-scope-escape" });
		await expect(page.locator("#sendBtn")).toHaveAttribute("data-mode", "stop");
		await broadcast(page, "exec.approval.requested", {
			requestId: "req-scope-escape",
			command: "npm run build",
			sessionKey: "main",
			expiresAtMs: Date.now() + 60_000,
			alwaysOptions: ["npm run build", "npm run *"],
		});
		const card = page.locator('.approval-dock [data-request-id="req-scope-escape"]');
		const scope = card.getByRole("combobox", { name: "“Always allow” applies to", exact: true });
		await scope.press("Enter");
		await expect(page.getByRole("listbox")).toBeFocused();
		// The keys of the list are not answers: A would always allow, Escape only closes it.
		await page.keyboard.press("a");
		await page.keyboard.press("Escape");
		await expect(page.getByRole("listbox")).toHaveCount(0);
		await expect(scope).toBeFocused();
		expect(await decisions(page)).toEqual([]);
		await page.keyboard.press("Escape");
		await expect(card).toHaveCount(0);
		expect(await decisions(page)).toEqual([{ requestId: "req-scope-escape", decision: "denied" }]);
		expect(await rpcCalls(page, "chat.abort")).toEqual([]);
		await broadcast(page, "chat", { sessionKey: "main", state: "aborted", runId: "run-scope-escape" });
		expect(pageErrors).toEqual([]);
	});

	test("the keyboard goes on from the message box once a request is answered", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		const composer = page.locator("#chatInput");
		for (const [name, key] of [
			["Deny", "Enter"],
			["Allow once", "Enter"],
			["Always allow", "Escape"],
		]) {
			const card = await requestApproval(page, `req-focus-${name}`);
			// Reached with Tab, as with a keyboard: the last button of the card comes before the message box.
			await composer.focus();
			const button = card.getByRole("button", { name, exact: true });
			await expect(async () => {
				await page.keyboard.press("Shift+Tab");
				await expect(button).toBeFocused({ timeout: 100 });
			}).toPass({ timeout: 5000 });
			await page.keyboard.press(key);
			await expect(card).toHaveCount(0);
			await expect(composer).toBeFocused();
		}
		expect(pageErrors).toEqual([]);
	});

	test("A and Escape still answer from a button", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);

		const toggle = page.getByTestId("chat-width-toggle");

		const denied = await requestApproval(page, "req-key-escape");
		await toggle.focus();
		await page.keyboard.press("Escape");
		await expect(denied).toHaveCount(0);

		const always = await requestApproval(page, "req-key-a");
		await toggle.focus();
		await page.keyboard.press("a");
		await expect(always).toHaveCount(0);

		expect(await decisions(page)).toEqual([
			{ requestId: "req-key-escape", decision: "denied" },
			{ requestId: "req-key-a", decision: "approved", command: "make deploy" },
		]);
		expect(pageErrors).toEqual([]);
	});

	test("typing in another empty text field never answers the command", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		const card = await requestApproval(page, "req-other-field");
		await broadcast(page, "questions.requested", {
			id: "q-other-field",
			sessionKey: "main",
			kind: "ask",
			question: "Which target?",
			options: [],
			allowFreeText: true,
			expiresAtMs: Date.now() + 60_000,
		});

		const answer = page.getByRole("textbox", { name: "Your answer", exact: true });
		await answer.focus();
		await page.keyboard.press("Enter");
		await page.keyboard.press("a");
		await expect(answer).toHaveValue("a");
		await expect(card).toBeVisible();
		expect(await decisions(page)).toEqual([]);
		await broadcast(page, "questions.resolved", { id: "q-other-field" });
		expect(pageErrors).toEqual([]);
	});

	test("an open menu or picker keeps its keys", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		await broadcast(page, "chat", { sessionKey: "main", state: "thinking", runId: "run-menu-keys" });
		const sendBtn = page.locator("#sendBtn");
		await expect(sendBtn).toHaveAttribute("data-mode", "stop");
		const card = await requestApproval(page, "req-menu-keys");

		await page.locator("#agentModeChip").click();
		const panel = page.getByRole("dialog", { name: "Where the agent works and when it asks", exact: true });
		await expect(panel).toBeVisible();
		await panel.getByRole("radio", { name: "Ask", exact: true }).focus();
		await page.keyboard.press("a");
		await page.keyboard.press("Escape");
		await expect(panel).toHaveCount(0);

		await offerMockModels(page);
		await page.locator("#modelComboBtn").click();
		const search = page.getByRole("combobox", { name: "Search models or coding agents…", exact: true });
		await expect(search).toBeFocused();
		await page.keyboard.press("a");
		await expect(search).toHaveValue("a");
		await page.keyboard.press("Enter");
		await expect(search).toHaveCount(0);
		await page.locator("#modelComboBtn").click();
		await expect(search).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(search).toHaveCount(0);

		await expect(card).toBeVisible();
		await expect(sendBtn).not.toHaveAttribute("aria-busy");
		expect(await decisions(page)).toEqual([]);
		await broadcast(page, "chat", { sessionKey: "main", state: "aborted", runId: "run-menu-keys" });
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
		await openSettingsSection(page, "security");

		const list = page.getByRole("list", { name: "Always-allowed commands" });
		await expect(list.getByText("git *", { exact: true })).toBeVisible();
		await expect(list.getByText("cargo build", { exact: true })).toBeVisible();
		await expect(list.getByText("Pattern: covers every command starting with this text")).toHaveCount(1);

		const question = page.getByRole("alertdialog");
		await page.getByRole("button", { name: "Revoke git *" }).click();
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		expect(await rpcCalls(page, "exec.allowlist.remove")).toEqual([]);
		await page.getByRole("button", { name: "Revoke git *" }).click();
		await question.getByRole("button", { name: "Revoke", exact: true }).click();
		await expect(list.getByText("git *", { exact: true })).toHaveCount(0);
		await expect(list.getByText("cargo build", { exact: true })).toBeVisible();
		expect(await rpcCalls(page, "exec.allowlist.remove")).toEqual([
			{ method: "exec.allowlist.remove", params: { entry: "git *" } },
		]);

		await page.getByRole("button", { name: "Revoke cargo build" }).click();
		await question.getByRole("button", { name: "Revoke", exact: true }).click();
		await expect(page.getByText("No command is always allowed yet", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("Security says why commands cannot be read or revoked, where they are", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const commands = Array.from({ length: 12 }, (_, index) => `make step-${index + 1}`);
		const list = { __error: "the configuration is locked" };
		const answers = {
			"exec.allowlist.list": () => list,
			"exec.allowlist.remove": { __error: "the file is read only" },
		};
		await mockSocketRpcs(page, answers);
		await navigateAndWait(page, "/settings/security");
		const failure = page.getByRole("alert");
		await expect(failure).toContainText("the configuration is locked");
		await expect(page.getByText("No command is always allowed yet", { exact: true })).toHaveCount(0);

		delete list.__error;
		list.entries = commands;
		await failure.getByRole("button", { name: "Retry", exact: true }).click();
		const row = page.getByRole("listitem").filter({ hasText: "make step-12" });
		await row.getByRole("button", { name: "Revoke make step-12", exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Revoke", exact: true }).click();
		await expect(row.getByRole("alert")).toContainText("the file is read only");
		await expect(row.getByRole("alert")).toBeInViewport();
		await expect(page.getByRole("alert")).toHaveCount(1);
		expect(pageErrors).toEqual([]);
	});
});
