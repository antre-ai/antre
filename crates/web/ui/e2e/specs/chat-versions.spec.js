const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

/**
 * Answer the listed RPC methods locally and record their params in
 * `window.__rpcCalls`. A response can be an object, or an array consumed
 * one entry per call (the last entry repeats).
 */
async function mockRpcs(page, responses) {
	await page.evaluate((table) => {
		window.__rpcCalls = [];
		window.__rpcTable = table;
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (!window.__rpcOriginalSend) window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const entry = window.__rpcTable[parsed?.method];
			if (entry === undefined) return window.__rpcOriginalSend(raw);
			window.__rpcCalls.push({ method: parsed.method, params: parsed.params });
			const payload = Array.isArray(entry) ? (entry.length > 1 ? entry.shift() : entry[0]) : entry;
			const resolve = state.pending?.[parsed.id];
			if (typeof resolve === "function") {
				delete state.pending[parsed.id];
				resolve({ ok: true, payload });
			}
		};
	}, responses);
}

function rpcCalls(page, method) {
	return page.evaluate((m) => (window.__rpcCalls || []).filter((c) => c.method === m).map((c) => c.params), method);
}

const PREFIX = [
	{ role: "user", content: "first question", historyIndex: 0 },
	{ role: "assistant", content: "first answer", historyIndex: 1, model: "m", provider: "p" },
];
const EDITED = [
	...PREFIX,
	{ role: "user", content: "second question, edited", historyIndex: 2 },
	{ role: "assistant", content: "answer to the edit", historyIndex: 3, model: "m", provider: "p" },
];
const ORIGINAL = [
	...PREFIX,
	{ role: "user", content: "second question", historyIndex: 2 },
	{ role: "assistant", content: "original answer", historyIndex: 3, model: "m", provider: "p" },
	{ role: "user", content: "follow-up", historyIndex: 4 },
	{ role: "assistant", content: "follow-up answer", historyIndex: 5, model: "m", provider: "p" },
];

function switchPayload(history) {
	return { entry: { key: "main", label: "main", messageCount: history.length }, history, replying: false };
}

function versions(active, filesChanged = true) {
	return { key: "main", groups: [{ anchor: 2, positions: [1, 2], active, userRankFromEnd: 0 }], filesChanged };
}

async function showHistory(page, history, versionPayloads) {
	await page.evaluate(() => window.__antre_modules["stores/session-history-cache"]?.clearSessionHistory?.("main"));
	await mockRpcs(page, { "sessions.switch": switchPayload(history), "sessions.versions": versionPayloads });
	await page.evaluate(() => window.__antre_modules.sessions.switchSession("main"));
	await expect(page.locator("#messages .msg.user")).toHaveCount(history.filter((m) => m.role === "user").length);
}

function switcherOf(page, text) {
	return page
		.locator("#messages .msg-user-group")
		.filter({ has: page.locator(".msg.user", { hasText: text }) })
		.getByRole("group", { name: "Versions of this message", exact: true });
}

test.describe("Versions of an edited message", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
	});

	test.afterEach(async ({ page }) => {
		await page.evaluate(() => {
			const ws = window.__antre_modules?.state?.ws;
			if (ws && window.__rpcOriginalSend) ws.send = window.__rpcOriginalSend;
		});
	});

	test("the edited message shows n/m and switching swaps everything after it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(page, EDITED, versions(2));

		const switcher = switcherOf(page, "second question, edited");
		await expect(switcher.getByText("2/2", { exact: true })).toBeVisible();
		await expect(switcher.getByRole("button", { name: "Next version", exact: true })).toBeDisabled();
		await expect(switcherOf(page, "first question")).toHaveCount(0);

		await mockRpcs(page, {
			"sessions.switch_version": {
				key: "main",
				messageCount: ORIGINAL.length,
				files: { restored: 2, paths: ["/repo/a.rs"], errors: [], missingSnapshot: false },
			},
			"sessions.switch": switchPayload(ORIGINAL),
			"sessions.versions": versions(1),
		});
		await switcher.getByRole("button", { name: "Previous version", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Change version", exact: true });
		await expect(dialog.getByRole("radio", { name: /^Put the files back/ })).toBeChecked();
		await dialog.getByRole("button", { name: "Change version", exact: true }).click();

		await expect
			.poll(() => rpcCalls(page, "sessions.switch_version"))
			.toEqual([{ key: "main", anchor: 2, position: 1, files: "restore" }]);
		await expect(page.getByText("Version changed, 2 files put back", { exact: true })).toBeVisible();
		await expect(page.getByText("original answer", { exact: true })).toBeVisible();
		await expect(page.getByText("follow-up answer", { exact: true })).toBeVisible();
		await expect(page.getByText("answer to the edit", { exact: true })).toHaveCount(0);
		const original = switcherOf(page, "second question");
		await expect(original.getByText("1/2", { exact: true })).toBeVisible();
		await expect(original.getByRole("button", { name: "Previous version", exact: true })).toBeDisabled();
		await expect(original.getByRole("button", { name: "Next version", exact: true })).toBeEnabled();
		await expect(switcherOf(page, "follow-up")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("switching asks first, and can keep the files or be cancelled", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(page, EDITED, versions(2));
		const previous = switcherOf(page, "second question, edited").getByRole("button", {
			name: "Previous version",
			exact: true,
		});

		await mockRpcs(page, {
			"sessions.switch_version": { key: "main", messageCount: ORIGINAL.length, files: null },
			"sessions.switch": switchPayload(ORIGINAL),
			"sessions.versions": versions(1),
		});
		await previous.click();
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		expect(await rpcCalls(page, "sessions.switch_version")).toEqual([]);
		await expect(page.getByText("answer to the edit", { exact: true })).toBeVisible();

		await previous.click();
		const dialog = page.getByRole("dialog", { name: "Change version", exact: true });
		await dialog.getByRole("radio", { name: /^Keep the files as they are/ }).click();
		await dialog.getByRole("button", { name: "Change version", exact: true }).click();
		await expect
			.poll(() => rpcCalls(page, "sessions.switch_version"))
			.toEqual([{ key: "main", anchor: 2, position: 1, files: "keep" }]);
		await expect(page.getByText("original answer", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("switching does not ask when the agent changed no file", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(page, EDITED, versions(2, false));
		await mockRpcs(page, {
			"sessions.switch_version": { key: "main", messageCount: ORIGINAL.length, files: null },
			"sessions.switch": switchPayload(ORIGINAL),
			"sessions.versions": versions(1, false),
		});
		await switcherOf(page, "second question, edited")
			.getByRole("button", { name: "Previous version", exact: true })
			.click();
		await expect
			.poll(() => rpcCalls(page, "sessions.switch_version"))
			.toEqual([{ key: "main", anchor: 2, position: 1, files: "keep" }]);
		await expect(page.getByText("original answer", { exact: true })).toBeVisible();
		await expect(page.getByRole("dialog")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("a message sent in this page view is matched to its versions", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const live = EDITED.map(({ historyIndex: _index, ...message }) => message);
		await showHistory(page, live, versions(2));
		await expect(switcherOf(page, "second question, edited").getByText("2/2", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("switching is disabled while a reply runs", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await showHistory(page, EDITED, versions(2));
		const previous = switcherOf(page, "second question, edited").getByRole("button", {
			name: "Previous version",
			exact: true,
		});
		await expect(previous).toBeEnabled();
		await page.evaluate(() => {
			window.__antre_modules["stores/session-store"].sessionStore.getByKey("main").replying.value = true;
		});
		await expect(previous).toBeDisabled();
		await page.evaluate(() => {
			window.__antre_modules["stores/session-store"].sessionStore.getByKey("main").replying.value = false;
		});
		await expect(previous).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});
});
