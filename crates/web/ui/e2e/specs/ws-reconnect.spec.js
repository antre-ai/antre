// A dropped WebSocket (a reverse proxy's idle timeout, a laptop waking up)
// reconnects in place: no page reload and no chat page remount, so the
// composer keeps what the user was typing.

const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

/**
 * Close the page's socket the way a proxy would, then wait for the client to
 * finish its reconnect handler: `sessions.switch` is the last RPC it sends on a
 * chat page, whether it resumes the page in place or remounts it.
 */
async function dropAndReconnect(page) {
	const nextSocket = page.waitForEvent("websocket", (candidate) => candidate.url().endsWith("/ws/chat"));
	await page.evaluate(async () => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		const prefix = new URL(appScript.src, location.origin).href.replace(/js\/app\.js$/, "");
		const state = (await import(`${prefix}js/state.js`)).default;
		state.ws.close(4000, "test drop");
	});
	const socket = await nextSocket;
	await socket.waitForEvent("framesent", {
		predicate: (frame) => String(frame.payload).includes('"method":"sessions.switch"'),
		timeout: 15_000,
	});
	// One more round trip so the rest of that handler's task has run.
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

test.describe("WebSocket reconnect", () => {
	test("a dropped socket reconnects without reloading or remounting the chat", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);

		const composer = page.locator("#chatInput");
		await composer.fill("draft that must survive");
		await page.evaluate(() => {
			window.__sameDocument = true;
			window.__composerElement = document.getElementById("chatInput");
		});

		await dropAndReconnect(page);
		await waitForChatSessionReady(page);

		expect(await page.evaluate(() => window.__sameDocument === true)).toBe(true);
		expect(await page.evaluate(() => document.getElementById("chatInput") === window.__composerElement)).toBe(true);
		await expect(composer).toHaveValue("draft that must survive");
		await expect(page).toHaveURL(/\/chats\/main$/);
		expect(pageErrors).toEqual([]);
	});

	test("a socket dropped twice keeps reconnecting in place", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await page.evaluate(() => {
			window.__sameDocument = true;
		});

		for (let drop = 0; drop < 2; drop++) {
			await dropAndReconnect(page);
		}

		expect(await page.evaluate(() => window.__sameDocument === true)).toBe(true);
		await expect(page.locator("#sendBtn")).toBeEnabled();
		expect(pageErrors).toEqual([]);
	});
});
