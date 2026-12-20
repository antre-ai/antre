// Composer: custom slash commands, @ file and folder mentions, pasted and
// dropped attachments, prompt history (↑ and Ctrl+R).

const { expect, test } = require("../base-test");
const { watchPageErrors } = require("../helpers");
const { bindProject, openChat } = require("../side-panes-helpers");

/** Record outgoing `chat.send` params and answer them locally. */
async function captureChatSends(page) {
	await page.evaluate(() => {
		const state = window.__antre_modules.state;
		const ws = state.ws;
		const originalSend = ws.send.bind(ws);
		window.__composerSent = [];
		ws.send = (raw) => {
			const parsed = JSON.parse(raw);
			if (parsed?.method === "chat.send") {
				window.__composerSent.push(parsed.params);
				const resolve = state.pending?.[parsed.id];
				if (typeof resolve === "function") {
					delete state.pending[parsed.id];
					resolve({ ok: true, payload: { runId: `composer-run-${window.__composerSent.length}` } });
				}
				return;
			}
			originalSend(raw);
		};
	});
}

function composer(page) {
	return page.getByRole("textbox", { name: "Message box" });
}

test.describe("Chat composer", () => {
	let project = null;

	test.afterEach(async () => {
		await project?.unbind();
		project = null;
	});

	test("a session that finishes loading leaves the focus where the user moved it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let release;
		const released = new Promise((resolve) => {
			release = resolve;
		});
		await page.route("**/api/sessions/*/history*", async (route) => {
			await released;
			await route.continue();
		});
		await page.goto("/chats/main");
		await expect(composer(page)).toBeFocused();
		const account = page.getByRole("button", { name: "Settings and account", exact: true });
		const loading = page.getByText("Loading the session…");
		await expect(loading).toBeVisible();
		await account.focus();

		const loaded = page.waitForResponse((response) => /\/api\/sessions\/[^/]+\/history/.test(response.url()));
		release();
		await (await loaded).finished();
		await expect(loading).toHaveCount(0);
		await expect(account).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("a project command file is listed and sends its expanded prompt", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		project = await bindProject(page, {
			".claude/commands/e2e-greet.md":
				"---\ndescription: Greet someone\nargument-hint: <name> [mood]\nmodel: e2e-model\nallowed-tools: Read, WebFetch\n---\nSay hello to $1, sounding $2. Full: $ARGUMENTS",
			"src/main.rs": "fn main() {}",
		});
		await captureChatSends(page);

		await composer(page).fill("/");
		await composer(page).press("End");
		await composer(page).pressSequentially("e2e");
		const option = page
			.getByRole("listbox", { name: "Commands", exact: true })
			.getByRole("option")
			.filter({ hasText: "/e2e-greet" });
		await expect(option).toContainText("Greet someone (project)");
		await expect(option).toContainText("<name> [mood]");

		await composer(page).fill('/e2e-greet Alice "very happy"');
		await composer(page).press("Enter");

		await expect.poll(() => page.evaluate(() => window.__composerSent.length)).toBe(1);
		const [params] = await page.evaluate(() => window.__composerSent);
		expect(params.text).toBe('Say hello to Alice, sounding very happy. Full: Alice "very happy"');
		expect(params.model).toBe("e2e-model");
		expect(params._tool_policy).toEqual({ allow: ["Read", "web_fetch"] });
		await expect(page.locator("#messages .msg.user").last()).toContainText('/e2e-greet Alice "very happy"');
		await expect(composer(page)).toHaveValue("");
		expect(pageErrors).toEqual([]);
	});

	test("an unknown command is sent as a plain message", async ({ page }) => {
		await openChat(page);
		await captureChatSends(page);
		await composer(page).fill("/not-a-command hi");
		await composer(page).press("Enter");
		await expect.poll(() => page.evaluate(() => window.__composerSent.length)).toBe(1);
		const [params] = await page.evaluate(() => window.__composerSent);
		expect(params.text).toBe("/not-a-command hi");
	});

	test("@ lists folders as well as files", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		project = await bindProject(page, { "src/chat/handler.rs": "x", "README.md": "hi" });

		await composer(page).fill("Look at @src/ch");
		const menu = page.getByRole("listbox", { name: "Files", exact: true });
		const folder = menu.getByRole("option").filter({ hasText: "chat/" });
		await expect(folder).toBeVisible();
		await folder.click();
		await expect(composer(page)).toHaveValue("Look at @src/chat/ ");
		expect(pageErrors).toEqual([]);
	});

	test("pasted and dropped files show in the composer and can be removed", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openChat(page);

		await page.evaluate(async () => {
			const canvas = new OffscreenCanvas(8, 8);
			canvas.getContext("2d").fillRect(0, 0, 8, 8);
			const blob = await canvas.convertToBlob({ type: "image/png" });
			const pasted = new DataTransfer();
			pasted.items.add(new File([blob], "pasted.png", { type: "image/png" }));
			const input = document.getElementById("chatInput");
			input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: pasted, bubbles: true, cancelable: true }));

			const dropped = new DataTransfer();
			dropped.items.add(new File(["notes"], "notes.txt", { type: "text/plain" }));
			const row = input.closest(".chat-input-row");
			for (const type of ["dragenter", "dragover", "drop"]) {
				row.dispatchEvent(new DragEvent(type, { dataTransfer: dropped, bubbles: true, cancelable: true }));
			}
		});

		const strip = page.locator("#chatComposer").getByRole("list", { name: "Attached files", exact: true });
		await expect(strip.getByRole("img", { name: "pasted.png", exact: true })).toBeVisible();
		await expect(strip.getByRole("listitem").filter({ hasText: "notes.txt" })).toBeVisible();

		await strip.getByRole("button", { name: "Remove pasted.png", exact: true }).click();
		await expect(strip.getByRole("img", { name: "pasted.png", exact: true })).toHaveCount(0);
		// The keyboard goes on from the message, not from the top of the page.
		await composer(page).focus();
		await page.keyboard.press("Shift+Tab");
		await expect(strip.getByRole("button", { name: "Remove notes.txt", exact: true })).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(strip).toBeHidden();
		await expect(composer(page)).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	test("↑ recalls sent messages and Ctrl+R searches them", async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem(
				"antre-chat-history",
				JSON.stringify(["deploy the staging server", "write the release notes", "check the build logs"]),
			);
		});
		const pageErrors = watchPageErrors(page);
		await openChat(page);

		await composer(page).focus();
		await composer(page).press("ArrowUp");
		await expect(composer(page)).toHaveValue("check the build logs");
		await composer(page).press("Home");
		await composer(page).press("ArrowUp");
		await expect(composer(page)).toHaveValue("write the release notes");

		await composer(page).fill("");
		await composer(page).press("Control+r");
		const search = page.getByRole("combobox", { name: "Search the messages you sent", exact: true });
		await expect(search).toBeFocused();
		await search.fill("the s");
		const results = page.getByRole("listbox", { name: "Messages that match", exact: true });
		await expect(results.getByRole("option")).toHaveText(["deploy the staging server"]);
		await search.fill("the");
		await expect(results.getByRole("option")).toHaveCount(3);
		await search.press("Control+r");
		await search.press("Enter");
		await expect(composer(page)).toHaveValue("write the release notes");
		await expect(composer(page)).toBeFocused();
		await expect(search).toHaveCount(0);

		await composer(page).press("Control+r");
		await page.getByRole("combobox", { name: "Search the messages you sent", exact: true }).press("Escape");
		await expect(composer(page)).toBeFocused();
		await expect(composer(page)).toHaveValue("write the release notes");
		expect(pageErrors).toEqual([]);
	});

	test("prompts that start alike show what was searched in them", async ({ page }) => {
		const start = "Read the whole repository first, then look at the files of the web interface and tell me about";
		await page.addInitScript(
			(prompts) => localStorage.setItem("antre-chat-history", JSON.stringify(prompts)),
			[`${start} the colours of the sidebar`, `${start} the deployment script`, `${start} the Sidebar and its width`],
		);
		const pageErrors = watchPageErrors(page);
		await openChat(page);
		await composer(page).focus();
		await composer(page).press("Control+r");
		const options = page.getByRole("listbox", { name: "Messages that match", exact: true }).getByRole("option");
		await expect(options.first()).toHaveText(`${start} the Sidebar and its width`);
		await page.getByRole("combobox", { name: "Search the messages you sent", exact: true }).fill("sidebar");
		await expect(options).toHaveText(["…tell me about the Sidebar and its width", "…the colours of the sidebar"]);
		await options.last().click();
		await expect(composer(page)).toHaveValue(`${start} the colours of the sidebar`);
		await expect(composer(page)).toBeFocused();
		expect(pageErrors).toEqual([]);
	});

	for (const viewport of [
		{ width: 1280, height: 800 },
		{ width: 390, height: 844 },
	]) {
		test(`Ctrl+R opens above the composer at ${viewport.width}px without / used first`, async ({ page }) => {
			await page.setViewportSize(viewport);
			const history = Array.from({ length: 24 }, (_, index) => `short message ${index}`);
			history.splice(
				10,
				0,
				`a very long prompt ${"that keeps going ".repeat(30)}`,
				"first line\nsecond line\n\nlast line",
			);
			await page.addInitScript((prompts) => {
				localStorage.setItem("antre-chat-history", JSON.stringify(prompts));
			}, history);
			const pageErrors = watchPageErrors(page);
			await openChat(page);
			await composer(page).focus();
			const before = await composer(page).boundingBox();

			await composer(page).press("Control+r");
			const search = page.getByRole("combobox", { name: "Search the messages you sent", exact: true });
			await expect(search).toBeFocused();
			await expect.poll(() => composer(page).boundingBox()).toEqual(before);
			const list = page.getByRole("listbox", { name: "Messages that match", exact: true });
			const menu = page.locator(".an-menu, .an-sheet").filter({ has: list });
			const row = await page.locator("#chatComposer").boundingBox();
			// A phone shows it as a sheet, as it does any list to pick from: at the bottom and as wide as the window.
			const isSheet = viewport.width < 768;
			const limits = isSheet ? { width: viewport.width, bottom: viewport.height } : { width: row.width, bottom: row.y };
			await expect(async () => {
				const box = await menu.boundingBox();
				expect(box.y).toBeGreaterThanOrEqual(0);
				expect(box.x).toBeGreaterThanOrEqual(0);
				expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
				expect(box.y + box.height).toBeLessThanOrEqual(limits.bottom);
				expect(box.width).toBeGreaterThanOrEqual(limits.width);
			}).toPass({ timeout: 5000 });

			const options = list.getByRole("option");
			const heights = await options.evaluateAll((items) => items.map((item) => item.clientHeight));
			// However long or broken into lines a prompt is, its row is one line.
			expect(new Set(heights).size).toBe(1);
			for (let step = 0; step < 15; step += 1) await search.press("Control+r");
			await expect(search).toHaveAttribute("aria-activedescendant", await options.nth(15).getAttribute("id"));
			await expect(options.nth(15)).toBeInViewport({ ratio: 1 });
			expect(pageErrors).toEqual([]);
		});
	}
});
