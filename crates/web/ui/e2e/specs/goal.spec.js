const { expect, test } = require("../base-test");
const {
	expectRpcOk,
	navigateAndWait,
	sendRpcFromPage,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");

const TURN_TEXT =
	"[Goal, turn 4859] Keep working toward the goal: Run the game on the VM\nIf you cannot go further without me, say what you need and stop.";

test.describe("Session goals", () => {
	test.afterEach(async ({ page }) => {
		await sendRpcFromPage(page, "goal.set", { sessionKey: "main", command: "clear" });
	});

	test("the banner shows the goal and follows pause and stop", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const set = await expectRpcOk(page, "goal.set", {
			sessionKey: "main",
			objective: "Make the e2e suite green",
			criteria: "every spec passes",
			maxTurns: 3,
			start: false,
		});
		expect(set.payload.goal.status).toBe("active");
		expect(set.payload.goal.maxTurns).toBe(3);

		// The goal heads the composer, not a strip of its own above it.
		const banner = page.locator("#chatComposer").getByTestId("goal-banner");
		await expect(banner).toHaveAttribute("aria-label", "Goal");
		await expect(banner.getByText("Make the e2e suite green", { exact: true })).toBeVisible();
		await expect(banner.getByText("Working", { exact: true })).toBeVisible();
		await expect(banner.getByText("Turn 0 of 3", { exact: true })).toBeVisible();
		await expect(banner.getByText("Done when: every spec passes", { exact: true })).toBeVisible();

		const pause = banner.getByRole("button", { name: "Pause the goal", exact: true });
		await expect(pause).toHaveText("");
		await pause.hover();
		await expect(page.getByRole("tooltip")).toHaveText("Pause the goal");
		await expect(banner.getByRole("button", { name: "Stop the goal", exact: true })).toHaveText("");
		await pause.click();
		await expect(banner.getByText("Paused", { exact: true })).toBeVisible();
		await expect(banner.getByRole("button", { name: "Resume the goal", exact: true })).toBeVisible();
		const stored = await expectRpcOk(page, "goal.get", { sessionKey: "main" });
		expect(stored.payload.goal.status).toBe("paused");

		await banner.getByRole("button", { name: "Resume the goal", exact: true }).focus();
		await page.keyboard.press("Tab");
		await expect(banner.getByRole("button", { name: "Stop the goal", exact: true })).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("goal-banner")).toHaveCount(0);
		await expect(page.locator("#chatInput")).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("Edit puts the goal's /goal command in the composer", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "goal.set", {
			sessionKey: "main",
			objective: "Make the e2e suite green",
			criteria: "every spec passes",
			check: 'grep -q "ok" out.txt',
			maxTurns: 3,
			start: false,
		});
		const banner = page.locator("#chatComposer").getByTestId("goal-banner");
		const input = page.locator("#chatInput");
		await input.fill("draft that goes away");
		await banner.getByRole("button", { name: "Edit the goal", exact: true }).click();
		await expect(input).toHaveValue(
			"/goal --check 'grep -q \"ok\" out.txt' Make the e2e suite green done when: every spec passes --turns 3",
		);
		await expect(input).toBeFocused();

		// A paused goal can be edited too.
		await banner.getByRole("button", { name: "Pause the goal", exact: true }).click();
		await expect(banner.getByText("Paused", { exact: true })).toBeVisible();
		await expect(banner.getByRole("button", { name: "Edit the goal", exact: true })).toBeVisible();
		await expectRpcOk(page, "goal.set", { sessionKey: "main", objective: "Plain goal", start: false });
		await expect(banner.getByText("Plain goal", { exact: true })).toBeVisible();
		await input.fill("");
		await banner.getByRole("button", { name: "Edit the goal", exact: true }).click();
		await expect(input).toHaveValue(/^\/goal Plain goal( --turns \d+)?$/);
		expect(pageErrors).toEqual([]);
	});

	test("the banner shows the goal when the page opens on the session", async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "goal.set", {
			sessionKey: "main",
			objective: "Keep the goal after a reload",
			start: false,
		});

		// The banner mounts before the socket is up and must fetch once it is.
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const banner = page.locator("#chatComposer").getByTestId("goal-banner");
		await expect(banner.getByText("Keep the goal after a reload", { exact: true })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("a goal's validation command is saved and shown", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const set = await expectRpcOk(page, "goal.set", {
			sessionKey: "main",
			objective: "Fix the parser",
			check: "cargo test -p antre-sessions",
			start: false,
		});
		expect(set.payload.goal.checkCommand).toBe("cargo test -p antre-sessions");
		expect(set.payload.goal.maxTurns).toBeNull();

		const banner = page.getByTestId("goal-banner");
		await expect(banner.getByText("Turn 0", { exact: true })).toBeVisible();
		await expect(banner.getByText("cargo test -p antre-sessions", { exact: true })).toBeVisible();
		await expect(banner.getByText("Checked with:")).toBeVisible();

		const viaCommand = await expectRpcOk(page, "goal.set", {
			sessionKey: "main",
			command: "pause",
		});
		expect(viaCommand.payload.goal.checkCommand).toBe("cargo test -p antre-sessions");
		const stored = await expectRpcOk(page, "goal.get", { sessionKey: "main" });
		expect(stored.payload.goal.checkCommand).toBe("cargo test -p antre-sessions");
		expect(pageErrors).toEqual([]);
	});

	test("a malformed --check is explained", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const unclosed = await sendRpcFromPage(page, "goal.set", {
			sessionKey: "main",
			command: '--check "cargo test fix it',
		});
		expect(unclosed.ok).toBe(false);
		expect(unclosed.error.serverMessage).toContain("unclosed");
		expect(pageErrors).toEqual([]);
	});

	test("/goal in the composer reports the session's goal", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "goal.set", { sessionKey: "main", command: "clear" });
		const input = page.locator("#chatInput");
		await input.fill("/goal status");
		await input.press("Enter");
		await expect(page.getByText(/^No goal\. Set one with \/goal/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("/goal answers and refuses in the language of the page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expectRpcOk(page, "goal.set", {
			sessionKey: "main",
			objective: "Livrer la version",
			criteria: "le tag est publié",
			maxTurns: 3,
			start: false,
		});
		const input = page.locator("#chatInput");
		const run = async (command) => {
			await input.fill(command);
			await input.press("Enter");
		};

		await run("/goal");
		const shown = page.getByText(/^Objectif\u00a0: Livrer la version/);
		await expect(shown).toContainText("En cours · Tour 0 sur 3");
		await expect(shown).toContainText("Terminé quand\u00a0: le tag est publié");

		await run("/goal pause");
		await expect(page.getByText(/^Objectif mis en pause\u00a0: Livrer la version/)).toBeVisible();
		await run("/goal pause");
		await expect(page.getByText(/^Impossible tant que l’objectif est marqué «\u00a0En pause\u00a0»\.$/)).toBeVisible();

		await run("/goal clear");
		await expect(page.getByText("Objectif effacé.", { exact: true })).toBeVisible();
		await run("/goal stop");
		await expect(page.getByText("Cette session n’a pas d’objectif.", { exact: true })).toBeVisible();
		await run("/goal --turns beaucoup avancer");
		await expect(page.getByText(/^«\u00a0beaucoup\u00a0» n’est pas un nombre de tours\.$/)).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("goal turns show as a thin marker that opens on the message", async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expectRpcOk(page, "chat.clear", {});
		const pageErrors = watchPageErrors(page);
		await expectRpcOk(page, "system-event", {
			event: "chat",
			payload: {
				sessionKey: "main",
				state: "user_message",
				text: TURN_TEXT,
				origin: {
					kind: "goal",
					phase: "continue",
					objective: "Run the game on the VM",
					turn: 4859,
					reason: "the anti-cheat still refuses the VM",
					nextStep: "trace the driver load",
				},
			},
		});

		const marker = page.getByTestId("goal-turn");
		await expect(marker).toBeVisible();
		await expect(marker.getByText("Goal continues", { exact: true })).toBeVisible();
		await expect(marker.getByText("Turn 4859", { exact: true })).toBeVisible();
		await expect(marker.getByText("Next: trace the driver load", { exact: true })).toBeVisible();
		await expect(page.locator(".msg.user")).toHaveCount(0);
		await expect(marker.getByText(/Keep working toward the goal/)).toHaveCount(0);

		const head = marker.getByRole("button", { name: /^Goal continues/ });
		await expect(head).toHaveAttribute("aria-expanded", "false");
		await head.click();
		await expect(head).toHaveAttribute("aria-expanded", "true");
		await expect(marker.getByText("Last check: the anti-cheat still refuses the VM", { exact: true })).toBeVisible();
		await expect(marker.getByTestId("goal-turn-sent")).toContainText(TURN_TEXT);
		const height = await head.evaluate((el) => el.getBoundingClientRect().height);
		expect(height).toBeLessThan(36);
		expect(pageErrors).toEqual([]);
	});

	test("goal RPCs explain bad requests", async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const noSession = await sendRpcFromPage(page, "goal.get", {});
		expect(noSession.ok).toBe(false);
		const badTurns = await sendRpcFromPage(page, "goal.set", { sessionKey: "main", command: "fix it --turns many" });
		expect(badTurns.ok).toBe(false);
		expect(badTurns.error.serverMessage).toContain("invalid number of turns");
		const nothingToPause = await sendRpcFromPage(page, "goal.pause", { sessionKey: "main" });
		expect(nothingToPause.ok).toBe(false);
		expect(nothingToPause.error.serverMessage).toContain("no goal");
	});
});
