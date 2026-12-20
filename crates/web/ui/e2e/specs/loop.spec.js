const { expect, test } = require("../base-test");
const { expectRpcOk, navigateAndWait, sendRpcFromPage, waitForWsConnected, watchPageErrors } = require("../helpers");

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
				resolve(payload?.error ? { ok: false, error: payload.error } : { ok: true, payload });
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
		await expect(banner.getByTestId("loop-next")).toHaveText(/^next run in 2m \d+s$/);

		await emitLoopUpdate(page, {
			sessionKey: "main",
			loop: sessionLoop({ intervalSecs: null, nextAt: null, iterations: 3, reason: "CI is still queued" }),
		});
		await expect(banner.getByText("at the agent's pace", { exact: true })).toBeVisible();
		await expect(banner.getByTestId("loop-next")).toHaveText("running now");
		await expect(banner.getByText("Waiting: CI is still queued", { exact: true })).toBeVisible();

		await mockRpcs(page, { "loop.stop": { stopped: true } });
		await page.locator("#chatInput").focus();
		await page.keyboard.press("Shift+Tab");
		await banner.getByRole("button", { name: "Stop the loop", exact: true }).focus();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("loop-banner")).toHaveCount(0);
		await expect(page.locator("#chatInput")).toBeFocused();
		expect(await rpcCalls(page, "loop.stop")).toEqual([{ sessionKey: "main" }]);
		expect(pageErrors).toEqual([]);
	});

	test("/loop in the composer starts a loop through the server", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await mockRpcs(page, {
			"loop.command": {
				outcome: "started",
				loop: sessionLoop({ prompt: "check the build", intervalSecs: 300, nextAt: Date.now(), iterations: 0 }),
				message: "Loop started. Looping every 5m (next run now, 0 run(s) so far): check the build",
			},
		});
		const input = page.locator("#chatInput");
		await input.fill("/loop 5m check the build");
		await input.press("Enter");
		const answer = page.getByText(/^Loop started: check the build/);
		await expect(answer).toBeVisible();
		await expect(answer).toContainText("every 5m · next run now · 0 runs");
		expect(await rpcCalls(page, "loop.command")).toEqual([{ sessionKey: "main", command: "5m check the build" }]);
		await expect(page.getByTestId("loop-banner").getByText("every 5m", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("/loop answers and refuses in French, with real plurals", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const input = page.locator("#chatInput");
		const run = async (command, response) => {
			await mockRpcs(page, { "loop.command": response });
			await input.fill(command);
			await input.press("Enter");
		};

		await run("/loop", { outcome: "none", loop: null, message: "No loop." });
		await expect(page.getByText(/^Aucune boucle\. Lancez-en une avec \/loop/)).toBeVisible();

		await run("/loop 5m vérifie le build", {
			outcome: "started",
			loop: sessionLoop({ prompt: "vérifie le build", intervalSecs: 300, nextAt: null, iterations: 1 }),
			message: "Loop started.",
		});
		const started = page.getByText(/^Boucle lancée\u00a0: vérifie le build/);
		await expect(started).toContainText(/toutes les 5\s?min · en cours · 1 exécution$/);

		await run("/loop status", {
			outcome: "shown",
			loop: sessionLoop({ prompt: "vérifie le build", intervalSecs: null, nextAt: null, iterations: 2 }),
			message: "Looping self-paced.",
		});
		const shown = page.getByText(/^Boucle\u00a0: vérifie le build/);
		await expect(shown).toContainText("au rythme de l’agent · en cours · 2 exécutions");

		await run("/loop 10s trop vite", {
			error: {
				code: "INVALID_REQUEST",
				message: "the interval must be between 1m and 1d",
				details: { reason: "interval_out_of_range", minSecs: 60, maxSecs: 86_400 },
			},
		});
		await expect(page.getByText(/^L’intervalle doit être compris entre 1\s?min et 24\s?h\.$/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
