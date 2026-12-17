const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

const OTHER = "e2e-drafts-other";

async function openMain(page) {
	await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await waitForChatSessionReady(page);
}

async function switchTo(page, key) {
	await page.evaluate((k) => window.__antre_modules.sessions.switchSession(k), key);
	await expect.poll(() => page.evaluate(() => window.__antre_modules.state.activeSessionKey)).toBe(key);
}

async function storedDrafts(page) {
	return page.evaluate(() => JSON.parse(localStorage.getItem("antre-composer-drafts") || "{}"));
}

test.describe("Composer drafts", () => {
	test.afterEach(async ({ page }) => {
		await page.evaluate(() => localStorage.removeItem("antre-composer-drafts"));
	});

	test("a draft survives closing the page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openMain(page);
		const input = page.locator("#chatInput");
		await input.fill("half-written thought\nsecond line");
		await expect.poll(async () => (await storedDrafts(page)).main?.text).toBe("half-written thought\nsecond line");

		await page.reload();
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expect(page.locator("#chatInput")).toHaveValue("half-written thought\nsecond line");
		expect(pageErrors).toEqual([]);
	});

	test("each session keeps its own draft", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openMain(page);
		const input = page.locator("#chatInput");
		await input.fill("draft for main");

		await switchTo(page, OTHER);
		await expect(input).toHaveValue("");
		await input.fill("draft for the other session");

		await switchTo(page, "main");
		await expect(input).toHaveValue("draft for main");
		await switchTo(page, OTHER);
		await expect(input).toHaveValue("draft for the other session");

		const drafts = await storedDrafts(page);
		expect(drafts.main.text).toBe("draft for main");
		expect(drafts[OTHER].text).toBe("draft for the other session");
		await switchTo(page, "main");
		expect(pageErrors).toEqual([]);
	});

	test("sending or emptying the composer forgets the draft", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openMain(page);
		await page.evaluate(() => {
			const state = window.__antre_modules.state;
			const original = state.ws.send.bind(state.ws);
			state.ws.send = (raw) => {
				const parsed = JSON.parse(raw);
				if (parsed?.method !== "chat.send") return original(raw);
				const resolve = state.pending?.[parsed.id];
				delete state.pending[parsed.id];
				resolve?.({ ok: true, payload: { queued: true } });
			};
		});
		const input = page.locator("#chatInput");
		await input.fill("send me");
		await expect.poll(async () => (await storedDrafts(page)).main?.text).toBe("send me");
		await input.press("Enter");
		await expect(input).toHaveValue("");
		expect((await storedDrafts(page)).main).toBeUndefined();

		await input.fill("typed then erased");
		await expect.poll(async () => (await storedDrafts(page)).main?.text).toBe("typed then erased");
		await input.fill("");
		await expect.poll(async () => (await storedDrafts(page)).main).toBeUndefined();
		expect(pageErrors).toEqual([]);
	});
});
