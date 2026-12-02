const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

test.describe("context meter with an unknown window", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("context ring fills to the share used, and shows ? for a guessed window", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const read = (windowKnown) =>
			page.evaluate((isKnown) => {
				var S = window.__antre_modules.state;
				var ui = window.__antre_modules["chat-ui"];
				S.setSessionCurrentContextTokens(64000);
				S.setSessionContextWindow(128000);
				S.setSessionContextWindowKnown(isKnown);
				ui.updateTokenBar();
				var bar = document.getElementById("tokenBar");
				var ring = bar.querySelector(".an-meter__ring");
				return { text: bar.textContent, title: bar.title, fill: ring?.style.getPropertyValue("--p") ?? null };
			}, windowKnown);

		const known = await read(true);
		expect(known.text).toBe("64.0K");
		expect(known.fill).toBe("50");
		expect(known.title).toContain("64.0K of 128.0K");

		const unknown = await read(false);
		expect(unknown.text).toContain("(?)");
		expect(unknown.fill).toBe("0");
		expect(unknown.title).toContain("context window unknown");

		expect(pageErrors).toEqual([]);
	});
});
