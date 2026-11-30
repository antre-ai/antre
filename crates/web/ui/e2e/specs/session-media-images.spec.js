// Images too large to inline are kept as session media files and referenced
// by `media_image` blocks: the chat shows them and the Markdown export inlines them.

const { expect, test } = require("../base-test");
const { navigateAndWait, sessionMenuItem, waitForWsConnected } = require("../helpers");

/** Upload a small PNG to the session's media folder and return its base64. */
async function uploadSessionImage(page, sessionKey, filename) {
	return page.evaluate(
		async ({ key, name }) => {
			const canvas = new OffscreenCanvas(64, 48);
			const context = canvas.getContext("2d");
			context.fillStyle = "#2a7";
			context.fillRect(0, 0, 64, 48);
			const blob = await canvas.convertToBlob({ type: "image/png" });
			const response = await fetch(`/api/sessions/${encodeURIComponent(key)}/upload`, {
				method: "POST",
				headers: { "Content-Type": "image/png", "X-Filename": name },
				body: blob,
			});
			if (!response.ok) throw new Error(`upload failed: ${response.status}`);
			const bytes = new Uint8Array(await blob.arrayBuffer());
			let binary = "";
			for (const byte of bytes) binary += String.fromCharCode(byte);
			return btoa(binary);
		},
		{ key: sessionKey, name: filename },
	);
}

function mediaImageMessage(filename) {
	return {
		role: "user",
		content: [
			{ type: "text", text: "Here is the full photo" },
			{ type: "media_image", filename, media_type: "image/png", size_bytes: 12_000_000 },
		],
		historyIndex: 0,
		created_at: Date.now(),
	};
}

test.describe("Session media images", () => {
	test("a media_image block shows the original from session media", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const filename = `image-e2e-${Date.now()}.png`;
		await uploadSessionImage(page, "main", filename);

		await page.evaluate(
			({ message }) => {
				const cache = window.__antre_modules?.["stores/session-history-cache"];
				const sessions = window.__antre_modules?.sessions;
				if (!(cache?.replaceSessionHistory && sessions?.switchSession)) {
					throw new Error("session history E2E modules unavailable");
				}
				cache.replaceSessionHistory("main", [message]);
				sessions.switchSession("main");
			},
			{ message: mediaImageMessage(filename) },
		);

		const image = page.locator("#messages .msg.user").getByRole("img", { name: filename, exact: true });
		await expect(image).toHaveAttribute("src", `/api/sessions/main/media/${filename}`);
		await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(64);
		expect(pageErrors).toEqual([]);
	});

	test("the Markdown export inlines the original of a media_image block, or names a missing one", async ({ page }) => {
		const pageErrors = await navigateAndWait(page, "/");
		await waitForWsConnected(page);
		const filename = `image-e2e-${Date.now()}.png`;
		const base64 = await uploadSessionImage(page, "main", filename);
		const message = mediaImageMessage(filename);
		message.content.push({ type: "media_image", filename: "image-gone.png", media_type: "image/png" });
		await page.route("**/api/sessions/main/history**", (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					history: [message],
					hasMore: false,
					nextCursor: null,
					totalMessages: 1,
				}),
			}),
		);

		const downloadPromise = page.waitForEvent("download");
		await (await sessionMenuItem(page, "Save as Markdown")).click();
		const download = await downloadPromise;

		const content = await (await download.createReadStream()).toArray();
		const text = Buffer.concat(content).toString("utf-8");
		expect(text).toContain("## User\n\nHere is the full photo");
		expect(text).toContain(`![Image](data:image/png;base64,${base64})`);
		expect(text).toContain("![Image](image-gone.png)");
		expect(pageErrors).toEqual([]);
	});
});
