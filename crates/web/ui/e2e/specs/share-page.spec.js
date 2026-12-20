// The page of a shared conversation: Markdown as in the chat, in front of
// readers who may not know Antre, with content that must be taken as hostile.

const fs = require("node:fs");
const { dirname, join, resolve } = require("node:path");
const { expect, test } = require("../base-test");
const { expectReadableControls, useTheme } = require("../contrast");
const { createSession, expectRpcOk, navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { DATA_DIR } = require("../side-panes-helpers");

const PICTURE = resolve(__dirname, "../../../src/assets/icons/icon-512.png");

const PLAN = `## The plan

Some **bold**, some \`code\` and a [link](https://example.com).

| Step | State |
|------|-------|
| Build | done |

- [x] first
- [ ] second

\`\`\`js
const answer = 42;
\`\`\`

$E = mc^2$`;

const ATTACK = `<script>window.__pwned = "script"</script>
<img src=x onerror="window.__pwned='image'">
<iframe srcdoc="<script>parent.__pwned='frame'</script>"></iframe>

[js](javascript:window.__pwned='link') [data](data:text/html,<script>window.__pwned='data'</script>) [fine](https://example.com)

![js](javascript:window.__pwned='picture') ![remote](https://tracker.example/pixel.png)

<a href="javascript:window.__pwned='raw'" onclick="window.__pwned='click'">raw link</a>

\`\`\`html
<script>window.__pwned = "fence"</script>
\`\`\`

\`\`\`mermaid
graph TD; A["<img src=x onerror=window.__pwned='diagram'>"] --> B
click A href "javascript:window.__pwned='diagram-link'"
\`\`\`

$\\href{javascript:window.__pwned='math'}{x}$

</div></article></main><script>window.__pwned = "closed"</script>`;

/** Shares a new conversation, which `fill` gets the key of, and gives its address. */
async function shareFilled(page, fill) {
	const pageErrors = await navigateAndWait(page, "/chats/main");
	await waitForWsConnected(page);
	await createSession(page);
	const key = await page.evaluate(() => window.__antre_stores.sessionStore.activeSessionKey.value);
	await fill(key);
	const created = await expectRpcOk(page, "sessions.share.create", { key, visibility: "public" });
	expect(pageErrors).toEqual([]);
	return created.payload.path;
}

/** Shares a new conversation made of these answers. */
function share(page, messages) {
	return shareFilled(page, async (key) => {
		for (const text of messages) await expectRpcOk(page, "chat.inject", { sessionKey: key, text });
	});
}

/** Shares messages that only tools and voices write, with the files they name. */
function shareStored(page, messages, files) {
	return shareFilled(page, (key) => {
		const folder = `v1/k${Buffer.from(key).toString("hex")}`;
		const history = join(DATA_DIR, "sessions", folder, "history.jsonl");
		const media = join(DATA_DIR, "sessions/media", folder, "files");
		fs.mkdirSync(dirname(history), { recursive: true });
		fs.mkdirSync(media, { recursive: true });
		for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(join(media, name), bytes);
		fs.writeFileSync(history, messages.map((message) => `${JSON.stringify(message)}\n`).join(""));
	});
}

/** A quiet sound, as a WAV file. */
function sound(seconds) {
	const rate = 8000;
	const samples = Buffer.alloc(seconds * rate);
	for (let index = 0; index < samples.length; index++) samples[index] = 128 + Math.round(4 * Math.sin(index / 3));
	const header = Buffer.alloc(44);
	header.write("RIFF", 0);
	header.writeUInt32LE(36 + samples.length, 4);
	header.write("WAVEfmt ", 8);
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(1, 22);
	header.writeUInt32LE(rate, 24);
	header.writeUInt32LE(rate, 28);
	header.writeUInt16LE(1, 32);
	header.writeUInt16LE(8, 34);
	header.write("data", 36);
	header.writeUInt32LE(samples.length, 40);
	return Buffer.concat([header, samples]);
}

async function setLanguage(page, language) {
	await page.evaluate((tag) => localStorage.setItem("antre-locale", tag), language);
}

test.describe("Shared conversation", () => {
	test("draws Markdown as the chat does", async ({ page }) => {
		const path = await share(page, [PLAN]);
		const pageErrors = watchPageErrors(page);
		await page.goto(path);

		const message = page.getByRole("article");
		await expect(message).toHaveCount(1);
		await expect(message.getByRole("heading", { name: "The plan", exact: true })).toBeVisible();
		await expect(message.locator("strong")).toHaveText("bold");
		await expect(message.getByRole("cell", { name: "Build", exact: true })).toBeVisible();
		await expect(message.getByRole("checkbox")).toHaveCount(2);
		const link = message.getByRole("link", { name: "link", exact: true });
		await expect(link).toHaveAttribute("href", "https://example.com");
		await expect(link).toHaveAttribute("rel", /noopener/);
		await expect(message).not.toContainText("**bold**");
		// Colors come late: the highlighter and the typesetter are loaded on demand.
		await expect(message.locator("pre span[style]").first()).toBeVisible();
		await expect(message.locator(".katex").first()).toBeVisible();
		expect(pageErrors).toEqual([]);
	});

	test("copies a code block", async ({ page, context }) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await page.goto(await share(page, [PLAN]));
		const copy = page.getByRole("button", { name: "Copy the code", exact: true });
		await copy.click();
		await expect(copy).toHaveText("Copied");
		expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("const answer = 42;");
	});

	test("content of a conversation cannot run anything", async ({ page }) => {
		const path = await share(page, [ATTACK]);
		const asked = [];
		page.on("request", (request) => asked.push(request));
		const response = await page.goto(path);
		const policy = response.headers()["content-security-policy"];
		expect(policy).toContain("default-src 'none'");
		expect(policy).toContain("script-src 'self';");
		expect(response.headers()["referrer-policy"]).toBe("no-referrer");

		const message = page.getByRole("article");
		await expect(message.getByRole("link", { name: "fine", exact: true })).toBeVisible();
		await expect(message).toContainText("raw link");
		// The diagram is either drawn or refused; both come after its script.
		await expect(message.locator("svg, pre").last()).toBeVisible();
		await page.waitForLoadState("networkidle");

		const left = await page.evaluate(() => {
			const thread = document.querySelector(".share-thread");
			const elements = [...thread.querySelectorAll("*")];
			return {
				scripts: thread.querySelectorAll("script, iframe, object, embed, form").length,
				handlers: elements.filter((element) => [...element.attributes].some(({ name }) => name.startsWith("on")))
					.length,
				addresses: [...thread.querySelectorAll("a")]
					.map((link) => link.getAttribute("href") ?? link.getAttribute("xlink:href"))
					.filter((address) => address !== null),
				remotePictures: thread.querySelectorAll('img[src*="//"]').length,
				pictures: [...thread.querySelectorAll("img")].filter((image) => image.naturalWidth > 0).length,
			};
		});
		expect(left.scripts).toBe(0);
		expect(left.handlers).toBe(0);
		for (const address of left.addresses) expect(address).toMatch(/^https:\/\//);
		expect(left.remotePictures).toBe(0);
		expect(left.pictures).toBe(0);

		for (const link of await message.getByText(/^(js|data|raw link)$/).all()) await link.click();
		expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
		expect(page.url()).toContain(path);
		// Nor can it make the browser of a reader load anything, from here or elsewhere.
		const { origin } = new URL(page.url());
		const foreign = asked
			.map((request) => ({ url: request.url(), error: request.failure()?.errorText }))
			// The picture of the diagram: the policy stops it before it leaves the browser.
			.filter(({ error }) => error !== "csp")
			.map(({ url }) => url)
			.filter((url) => !(url.startsWith("data:") || url.startsWith(`${origin}/assets/`)));
		expect(foreign).toEqual([`${origin}${path}`]);
	});

	test("an image of another site is a link, unless it is already in one", async ({ page, context }) => {
		const path = await share(page, [
			"![Remote picture](https://pictures.example/remote.png)\n\n" +
				"[![Build status](https://pictures.example/badge.svg)](https://builds.example/run) " +
				"[![](https://pictures.example/unnamed.svg)](https://builds.example/other)",
		]);
		const pageErrors = watchPageErrors(page);
		await page.goto(path);
		const message = page.getByRole("article");
		for (const [name, address] of [
			["Remote picture", "https://pictures.example/remote.png"],
			["Build status", "https://builds.example/run"],
			["https://pictures.example/unnamed.svg", "https://builds.example/other"],
		]) {
			await expect(message.getByRole("link", { name, exact: true })).toHaveAttribute("href", address);
		}
		await expect(message.getByRole("link")).toHaveCount(3);
		await expect(message.locator("img")).toHaveCount(0);

		await context.route("https://builds.example/**", (route) => route.fulfill({ body: "the build" }));
		const [opened] = await Promise.all([
			page.waitForEvent("popup"),
			message.getByRole("link", { name: "Build status", exact: true }).click(),
		]);
		await expect(opened).toHaveURL("https://builds.example/run");
		expect(pageErrors).toEqual([]);
	});

	test("shows maps, pictures and voices on a phone", async ({ page }) => {
		const path = await shareStored(
			page,
			[
				{ role: "user", content: "Where is the bakery?" },
				{
					role: "tool_result",
					tool_call_id: "map",
					tool_name: "show_map",
					success: true,
					result: {
						label: "Tartine Bakery",
						screenshot: "media/map.png",
						map_links: {
							google_maps: "https://www.google.com/maps/search/?api=1&query=Tartine",
							apple_maps: "https://maps.apple.com/?q=Tartine",
							openstreetmap: "https://www.openstreetmap.org/search?query=Tartine",
						},
					},
				},
				{ role: "assistant", content: "First voice.", audio: "media/first.wav" },
				{ role: "assistant", content: "Second voice.", audio: "media/second.wav" },
			],
			{ "map.png": fs.readFileSync(PICTURE), "first.wav": sound(1), "second.wav": sound(30) },
		);
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(path);

		for (const name of ["Google Maps", "Apple Maps", "OpenStreetMap"]) {
			const link = page.getByRole("link", { name, exact: true });
			await expect(link).toBeVisible();
			const look = await link.evaluate((element) => {
				const icon = element.querySelector(".share-map__icon");
				const label = document.createRange();
				label.selectNodeContents(element.lastChild);
				const box = element.getBoundingClientRect();
				const drawn = icon.getBoundingClientRect();
				return {
					image: getComputedStyle(icon).backgroundImage.slice(0, 9),
					size: [drawn.width, drawn.height],
					before: drawn.left - box.left,
					gap: label.getBoundingClientRect().left - drawn.right,
					offCenter: Math.abs((drawn.top + drawn.bottom - box.top - box.bottom) / 2),
					touch: Number.parseFloat(getComputedStyle(element, "::before").height),
				};
			});
			expect(look.image, name).toBe('url("data');
			expect(look.size, name).toEqual([16, 16]);
			expect(look.before, name).toBeGreaterThan(4);
			expect(look.gap, name).toBeGreaterThan(2);
			expect(look.offCenter, name).toBeLessThanOrEqual(1);
			expect(look.touch, name).toBeGreaterThanOrEqual(44);
		}

		const open = page.getByRole("button", { name: "Open the image", exact: true });
		const viewer = page.getByRole("dialog", { name: "Shared image", exact: true });
		await open.click();
		await expect(viewer).toBeVisible();
		await expect.poll(() => viewer.locator("img").evaluate((image) => image.naturalWidth)).toBe(512);
		await page.keyboard.press("Escape");
		await expect(viewer).toBeHidden();
		await open.click();
		await viewer.getByRole("button", { name: "Close the image", exact: true }).click();
		await expect(viewer).toBeHidden();

		const voices = page.locator(".waveform-player").getByRole("button");
		await expect(voices).toHaveCount(2);
		await expect(voices.first()).toHaveAccessibleName("Play");
		await voices.first().click();
		// The second message follows the end of the first one, which is too short to be seen playing.
		await expect(voices.last()).toHaveAccessibleName("Pause");
		await expect(voices.first()).toHaveAccessibleName("Play");
		await voices.last().click();
		await expect(voices.last()).toHaveAccessibleName("Play");
		expect(pageErrors).toEqual([]);
	});

	test("works in a browser that stores nothing", async ({ page }) => {
		const path = await share(page, [PLAN]);
		const pageErrors = watchPageErrors(page);
		await page.emulateMedia({ colorScheme: "light" });
		await page.addInitScript(() => {
			Object.defineProperty(window, "localStorage", {
				get() {
					throw new DOMException("The operation is insecure.", "SecurityError");
				},
			});
		});
		await page.goto(path);
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await expect(page.getByRole("heading", { name: "The plan", exact: true })).toBeVisible();

		const themes = page.getByRole("radiogroup", { name: "Theme", exact: true });
		await themes.getByRole("radio", { name: "Dark theme", exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(themes.getByRole("radio", { name: "Dark theme", exact: true })).toBeChecked();
		expect(pageErrors).toEqual([]);
	});

	test("shows the whole text to readers without scripts", async ({ page, browser }) => {
		const path = await share(page, [PLAN, ATTACK]);
		const context = await browser.newContext({ javaScriptEnabled: false, locale: "fr-FR" });
		const reader = await context.newPage();
		await reader.goto(new URL(path, page.url()).href);
		await expect(reader.locator("html")).toHaveAttribute("lang", "fr");
		await expect(reader.getByRole("article").first()).toContainText("Some **bold**");
		await expect(reader.getByRole("article").last()).toContainText('<script>window.__pwned = "script"</script>');
		await expect(reader.getByText("1 vue", { exact: true })).toBeVisible();
		await context.close();
	});

	test("speaks the language of the application, with a real plural", async ({ page }) => {
		const path = await share(page, [PLAN]);
		await page.goto(path);
		await expect(page.getByText("1 view", { exact: true })).toBeVisible();
		await expect(page.getByText("Public link", { exact: true })).toBeVisible();
		for (const [language, views, theme, copy] of [
			["fr", "2 vues", "Thème", "Copier le code"],
			["zh", "3 次查看", "主题", "复制代码"],
			["zh-TW", "4 次瀏覽", "主題", "複製程式碼"],
			["en", "5 views", "Theme", "Copy the code"],
		]) {
			await setLanguage(page, language);
			await page.goto(path);
			await expect(page.locator("html")).toHaveAttribute("lang", language);
			await expect(page.getByText(views, { exact: true })).toBeVisible();
			await expect(page.getByRole("radiogroup", { name: theme, exact: true })).toBeVisible();
			await expect(page.getByRole("button", { name: copy, exact: true })).toBeVisible();
		}
	});

	test("a message says when it was sent, with the whole date and its time zone under the pointer", async ({
		browser,
		page,
	}) => {
		const path = await share(page, ["Sent"]);
		const address = new URL(path, page.url()).href;
		const reader = await browser.newContext({ timezoneId: "Asia/Tokyo", locale: "en-US" });
		const shared = await reader.newPage();
		await shared.goto(address);
		const time = shared.locator("time[data-epoch-ms]").first();
		await expect(time).toHaveText(/^\w{3} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M$/);
		await expect(time).toHaveAttribute("title", /^\w+ \d{1,2}, \d{4} at \d{1,2}:\d{2} [AP]M GMT\+9$/);
		await reader.close();
	});

	test("the theme switch is kept, and shared with the application", async ({ page }) => {
		await page.emulateMedia({ colorScheme: "light" });
		const path = await share(page, [PLAN]);
		await page.goto(path);
		const themes = page.getByRole("radiogroup", { name: "Theme", exact: true });
		await expect(themes.getByRole("radio")).toHaveCount(3);
		await themes.getByRole("radio", { name: "Dark theme", exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await page.reload();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(themes.getByRole("radio", { name: "Dark theme", exact: true })).toBeChecked();
		expect(await page.evaluate(() => localStorage.getItem("antre-theme"))).toBe("dark");
	});
});

for (const theme of ["light", "dark"]) {
	test(`Shared conversation is readable on phones and computers (${theme})`, async ({ page }) => {
		const path = await share(page, [PLAN, "A long line without any space: ".concat("x".repeat(400))]);
		await useTheme(page, theme);
		for (const size of [
			{ width: 320, height: 568 },
			{ width: 1280, height: 800 },
		]) {
			await page.setViewportSize(size);
			await page.goto(path);
			await expect(page.getByRole("heading", { name: "The plan", exact: true })).toBeVisible();
			await expect(page.locator(".katex").first()).toBeVisible();
			const look = await page.evaluate(() => {
				const text = document.querySelector(".share-message .an-prose");
				const box = text.getBoundingClientRect();
				return {
					overflow: document.documentElement.scrollWidth - innerWidth,
					scrolls: document.documentElement.scrollHeight > innerHeight,
					left: box.left,
					right: innerWidth - box.right,
					size: getComputedStyle(text).fontSize,
				};
			});
			expect(look.overflow).toBe(0);
			expect(look.left).toBeGreaterThanOrEqual(16);
			expect(look.right).toBeGreaterThanOrEqual(16);
			expect(look.size).toBe("15px");
			if (size.width === 320) expect(look.scrolls).toBe(true);
			await expectReadableControls(page, `share ${size.width} (${theme})`);
			await expectReadableControls(
				page,
				`texts of the share ${size.width} (${theme})`,
				".share-header *, .share-message__head *, .share-message__foot, .share-footer *, .share-message .an-prose p",
			);
		}
	});
}
