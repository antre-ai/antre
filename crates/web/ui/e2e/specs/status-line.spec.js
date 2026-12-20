const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

/** Answer `status_line.render` locally and count the calls. */
async function mockStatusLine(page, payload) {
	await page.evaluate((response) => {
		window.__statusLineCalls = 0;
		const state = window.__antre_modules.state;
		const ws = state.ws;
		if (!window.__rpcOriginalSend) window.__rpcOriginalSend = ws.send.bind(ws);
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			if (parsed?.method !== "status_line.render") return window.__rpcOriginalSend(raw);
			window.__statusLineCalls++;
			const resolve = state.pending?.[parsed.id];
			if (typeof resolve === "function") {
				delete state.pending[parsed.id];
				resolve({ ok: true, payload: response });
			}
		};
	}, payload);
}

async function finishReply(page) {
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { sessionKey: "main", state: "final", runId: "run-status-line", text: "done" },
	});
}

test.describe("Status line", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test.afterEach(async ({ page }) => {
		await page.evaluate(() => {
			const ws = window.__antre_modules?.state?.ws;
			if (ws && window.__rpcOriginalSend) ws.send = window.__rpcOriginalSend;
		});
	});

	test("stays hidden when no command is configured", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const res = await sendRpcFromPage(page, "status_line.render", { sessionKey: "main" });
		expect(res?.ok).toBe(true);
		expect(res.payload.enabled).toBe(false);
		await expect(page.getByTestId("status-line")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("shows the command's rows with colours and links after a reply", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockStatusLine(page, {
			enabled: true,
			sessionKey: "main",
			rows: [
				"\u001b[1;32mopus\u001b[0m in repo",
				"\u001b]8;;https://example.com/pr/1\u0007PR #1\u001b]8;;\u0007 · $0.25",
			],
			padding: 2,
		});
		await finishReply(page);

		const line = page.getByTestId("status-line");
		await expect(line).toBeVisible();
		await expect(line).toContainText("opus in repo");
		const colored = line.getByText("opus", { exact: true });
		await expect(colored).toHaveClass(/font-semibold/);
		// The green of a terminal is the green of the theme.
		const green = await page.evaluate(() => {
			const probe = document.createElement("span");
			probe.style.color = "var(--state-ok)";
			document.body.append(probe);
			const { color } = getComputedStyle(probe);
			probe.remove();
			return color;
		});
		await expect(colored).toHaveCSS("color", green);
		const link = line.getByRole("link", { name: "PR #1" });
		await expect(link).toHaveAttribute("href", "https://example.com/pr/1");
		await expect(line).not.toContainText("\u001b");
		await expect(line).toHaveAttribute("aria-live", "polite");
		// The line stands under the composer, not at the edge of the page.
		const [lineBox, composerBox] = await Promise.all([line.boundingBox(), page.locator("#chatComposer").boundingBox()]);
		expect(lineBox.x).toBeCloseTo(composerBox.x, 0);
		expect(lineBox.width).toBeCloseTo(composerBox.width, 0);
		expect(await page.evaluate(() => window.__statusLineCalls)).toBeGreaterThan(0);
		expect(pageErrors).toEqual([]);
	});

	test("a line that the clock draws again is not read each time", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await mockStatusLine(page, { enabled: true, sessionKey: "main", rows: ["10:42:07"], refreshIntervalSecs: 60 });
		await finishReply(page);
		await expect(page.getByTestId("status-line")).toHaveText("10:42:07");
		await expect(page.getByTestId("status-line")).toHaveAttribute("aria-live", "off");
		expect(pageErrors).toEqual([]);
	});
});
