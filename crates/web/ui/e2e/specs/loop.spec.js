const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected } = require("../helpers");

function sessionLoop(overrides) {
	const now = Date.now();
	return {
		sessionKey: "main",
		prompt: "check the deploy",
		intervalSecs: 600,
		nextAt: now + 125_000,
		iterations: 2,
		createdAt: now - 1_200_000,
		expiresAt: now + 7 * 86_400_000,
		reason: null,
		...overrides,
	};
}

async function emitLoopUpdate(page, payload) {
	await page.evaluate(async (update) => {
		const events = await import("/assets/js/events.js");
		for (const handler of events.eventListeners["loop.updated"] || []) handler(update);
	}, payload);
}

/** Answer the listed RPC methods locally and record their params. */
async function mockRpcs(page, responses) {
	await page.evaluate((table) => {
		window.__rpcCalls = [];
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (!window.__rpcOriginalSend) window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			const payload = table[parsed?.method];
			if (payload === undefined) return window.__rpcOriginalSend(raw);
			window.__rpcCalls.push({ method: parsed.method, params: parsed.params });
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

test.describe("Session loops", () => {
	test.afterEach(async ({ page }) => {
		await page.evaluate(() => {
			const ws = window.__antre_modules?.state?.ws;
			if (ws && window.__rpcOriginalSend) ws.send = window.__rpcOriginalSend;
		});
	});

	test("loop RPCs report no loop and refuse bad intervals", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const empty = await expectRpcOk(page, "loop.get", { sessionKey: "main" });
		expect(empty.payload.loop).toBeNull();
		const shown = await expectRpcOk(page, "loop.command", { sessionKey: "main", command: "" });
		expect(shown.payload.message).toContain("No loop.");
		const tooFast = await sendRpcFromPage(page, "loop.command", { sessionKey: "main", command: "10s ping" });
		expect(tooFast.ok).toBe(false);
		expect(tooFast.error.serverMessage).toContain("interval must be between");
		const stopped = await expectRpcOk(page, "loop.stop", { sessionKey: "main" });
		expect(stopped.payload.stopped).toBe(false);
		await expect(page.getByTestId("loop-banner")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("the banner shows the loop, counts down and stops it", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await emitLoopUpdate(page, { sessionKey: "another-session", loop: sessionLoop({}) });
		await expect(page.getByTestId("loop-banner")).toHaveCount(0);

		await emitLoopUpdate(page, { sessionKey: "main", loop: sessionLoop({}) });
		const banner = page.getByTestId("loop-banner");
		await expect(banner).toBeVisible();
		await expect(banner.getByText("every 10m", { exact: true })).toBeVisible();
		await expect(banner.getByText("check the deploy", { exact: true })).toBeVisible();
		await expect(banner.getByText("2 runs", { exact: true })).toBeVisible();
		await expect(banner.getByTestId("loop-next")).toHaveText(/^next in 2m \d+s$/);

		await emitLoopUpdate(page, {
			sessionKey: "main",
			loop: sessionLoop({ intervalSecs: null, nextAt: null, iterations: 3, reason: "CI is still queued" }),
		});
		await expect(banner.getByText("self-paced", { exact: true })).toBeVisible();
		await expect(banner.getByTestId("loop-next")).toHaveText("running now");
		await expect(banner.getByText("Waiting: CI is still queued", { exact: true })).toBeVisible();

		await mockRpcs(page, { "loop.stop": { stopped: true } });
		await banner.getByRole("button", { name: "Stop", exact: true }).click();
		await expect(page.getByTestId("loop-banner")).toHaveCount(0);
		expect(await rpcCalls(page, "loop.stop")).toEqual([{ sessionKey: "main" }]);
		expect(pageErrors).toEqual([]);
	});

	test("/loop in the composer starts a loop through the server", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await mockRpcs(page, {
			"loop.command": {
				loop: sessionLoop({ prompt: "check the build", intervalSecs: 300 }),
				message: "Loop started. Looping every 5m (next run now, 0 run(s) so far): check the build",
			},
		});
		const input = page.locator("#chatInput");
		await input.fill("/loop 5m check the build");
		await input.press("Enter");
		await expect(page.getByText(/^Loop started\. Looping every 5m/)).toBeVisible();
		expect(await rpcCalls(page, "loop.command")).toEqual([{ sessionKey: "main", command: "5m check the build" }]);
		await expect(page.getByTestId("loop-banner").getByText("every 5m", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
