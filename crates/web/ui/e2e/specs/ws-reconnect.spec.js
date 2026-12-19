// A dropped WebSocket (a reverse proxy's idle timeout, a laptop waking up)
// reconnects in place: no page reload and no chat page remount, so the
// composer keeps what the user was typing.

const { expect, test } = require("../base-test");
const { navigateAndWait, waitForChatSessionReady, waitForWsConnected, watchPageErrors } = require("../helpers");

async function dropSocket(page, { offline = false } = {}) {
	await page.evaluate(async () => {
		const appScript = document.querySelector('script[type="module"][src*="js/app.js"]');
		const prefix = new URL(appScript.src, location.origin).href.replace(/js\/app\.js$/, "");
		window.__antreState = (await import(`${prefix}js/state.js`)).default;
	});
	await page.evaluate(
		() =>
			new Promise((resolve) => {
				window.__antreState.ws.addEventListener("close", resolve);
				window.__antreState.ws.close(4000, "test drop");
			}),
	);
	// Once closed: without a network the closing handshake may never end.
	if (offline) await page.context().setOffline(true);
}

/**
 * Close the page's socket the way a proxy would, then wait for the client to
 * finish its reconnect handler: `sessions.switch` is the last RPC it sends on a
 * chat page, whether it resumes the page in place or remounts it.
 */
async function dropAndReconnect(page) {
	const nextSocket = page.waitForEvent("websocket", (candidate) => candidate.url().endsWith("/ws/chat"));
	await dropSocket(page);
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

	for (const [locale, text] of [
		["en", "Connection lost, reconnecting…"],
		["fr", "Connexion perdue, reconnexion…"],
	]) {
		test(`a lost connection is said beside the name of the app, not over it (${locale})`, async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.addInitScript((language) => localStorage.setItem("antre-locale", language), locale);
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			const sessions = page.locator("#newSessionBtn");
			const before = await sessions.boundingBox();

			await dropSocket(page, { offline: true });
			const status = page.locator("#statusText");
			await expect(status).toHaveText(text);
			const boxes = await Promise.all(
				["#statusText", "#titleLink", "#statusDot", "#newSessionBtn"].map((id) => page.locator(id).boundingBox()),
			);
			const [said, ...others] = boxes;
			// Letters do not fill the height of their line: the lines may touch, the words may not.
			const overlaps = others.map(
				(other) =>
					Math.min(said.x + said.width, other.x + other.width) > Math.max(said.x, other.x) &&
					Math.min(said.y + said.height, other.y + other.height) - Math.max(said.y, other.y) > 7,
			);
			expect(overlaps).toEqual([false, false, false]);
			expect(await status.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
			expect(await sessions.boundingBox()).toEqual(before);
			await page.context().setOffline(false);
			expect(pageErrors).toEqual([]);
		});
	}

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
