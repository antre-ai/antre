const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

test.describe("context meter with an unknown window", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("the ring fills to the share used, and its name says when the window is unknown", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const show = (windowKnown) =>
			page.evaluate((isKnown) => {
				const S = window.__antre_modules.state;
				S.setSessionCurrentContextTokens(64000);
				S.setSessionContextWindow(128000);
				S.setSessionContextWindowKnown(isKnown);
				window.__antre_modules["chat-ui"].updateTokenBar();
			}, windowKnown);
		const meter = page.locator("#tokenBar");
		const fill = () => meter.locator(".an-meter__ring").evaluate((ring) => ring.style.getPropertyValue("--p"));

		await show(true);
		await expect(meter).toHaveAccessibleName(/64K of 128K/);
		await expect(meter).toHaveText("64K");
		expect(await fill()).toBe("50");

		await show(false);
		await expect(meter).toHaveAccessibleName(/context window unknown/);
		await expect(meter).toHaveText("64K");
		expect(await fill()).toBe("0");

		await meter.click();
		await expect(page.locator("#messages").getByText("Context", { exact: true }).first()).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});
