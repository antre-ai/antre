const path = require("node:path");
const { expect, test } = require("../base-test");
const {
	expectNoPageHorizontalOverflow,
	expectRpcOk,
	navigateAndWait,
	waitForChatSessionReady,
	waitForWsConnected,
	watchPageErrors,
} = require("../helpers");
const { mockRpcs } = require("../account-mocks");

/**
 * Inject messages with long text content to stress the layout.
 */
async function injectLongMessages(page, count) {
	await page.evaluate((msgCount) => {
		var box = document.getElementById("messages");
		if (!box) throw new Error("#messages element not found");
		var longText =
			"This is a fairly long message that contains enough text to potentially cause horizontal overflow " +
			"if the container does not properly constrain its width. It includes some inline code like " +
			"`const result = await fetch('/api/endpoint')` and continues with more text to fill the line. " +
			"The layout must wrap this text rather than extending the container beyond the viewport. " +
			"very-long-unbroken-message-segment".repeat(16);
		for (var i = 0; i < msgCount; i++) {
			var el = document.createElement("div");
			el.className = i % 2 === 0 ? "msg assistant" : "msg user";
			el.textContent = `[${i + 1}] ${longText}`;
			box.appendChild(el);
		}
	}, count);
}

async function getHorizontalOverflow(page) {
	return await page.evaluate(() => {
		var messages = document.getElementById("messages");
		var composer = document.getElementById("chatComposer");
		var input = document.getElementById("chatInput");
		if (!messages) throw new Error("#messages element not found");
		if (!composer) throw new Error("#chatComposer element not found");
		if (!input) throw new Error("#chatInput element not found");

		var doc = document.documentElement;
		return {
			documentScrollWidth: doc.scrollWidth,
			documentClientWidth: doc.clientWidth,
			messagesScrollWidth: messages.scrollWidth,
			messagesClientWidth: messages.clientWidth,
			composerRight: composer.getBoundingClientRect().right,
			inputScrollWidth: input.scrollWidth,
			inputClientWidth: input.clientWidth,
			viewportWidth: window.innerWidth,
		};
	});
}

/** The parts of the chat header follow each other inside it, and the name of the session can be read. */
async function expectHeaderInOrder(page) {
	await expect(async () => {
		const { bar, parts, name } = await page.evaluate(() => {
			const toolbar = document.querySelector(".chat-toolbar");
			const edges = (element) => {
				const { left, right, width } = element.getBoundingClientRect();
				return { id: element.id || element.className, left, right, width };
			};
			const controls = [...toolbar.querySelectorAll("button")].filter((button) => button.checkVisibility());
			return {
				bar: edges(toolbar),
				parts: controls.map(edges).filter((part) => part.width > 0),
				name: edges([...document.querySelectorAll("#sessionNameMount button")].at(-1)),
			};
		});
		for (const [index, part] of parts.entries()) {
			const before = parts[index - 1]?.right ?? bar.left;
			expect(part.left, `${part.id} at ${bar.width}px`).toBeGreaterThanOrEqual(before - 0.5);
		}
		expect(parts.at(-1).right).toBeLessThanOrEqual(bar.right + 0.5);
		expect(name.width).toBeGreaterThan(40);
	}).toPass({ timeout: 5000 });
}

/** Where a text of the header gives way depends on the fonts of the system: narrow on until it does, short of a phone. */
async function narrowUntilGivenUp(page, part) {
	const givenUp = async () => ((await page.locator(".chat-toolbar").getAttribute("data-without")) || "").split(" ");
	for (const width of [800, 768]) {
		if ((await givenUp()).includes(part)) break;
		await page.setViewportSize({ width, height: 800 });
		await expectHeaderInOrder(page);
	}
	await expect.poll(givenUp).toContain(part);
}

async function getChatPaneBounds(page) {
	return await page.evaluate(() => {
		var pageContent = document.getElementById("pageContent");
		if (!pageContent) throw new Error("#pageContent element not found");
		var pageRect = pageContent.getBoundingClientRect();
		return [".chat-toolbar", "#messages", ".chat-input-row", "#chatComposer"].map((selector) => {
			var el = document.querySelector(selector);
			if (!el) throw new Error(`${selector} element not found`);
			var rect = el.getBoundingClientRect();
			return {
				selector,
				left: rect.left,
				right: rect.right,
				pageLeft: pageRect.left,
				pageRight: pageRect.right,
			};
		});
	});
}

test.describe("Chat layout — sandbox availability", () => {
	test.afterEach(async ({ page }) => {
		await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
	});

	test("shows direct mode and disables sandbox controls when no real sandbox backend is available", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);

		await page.addInitScript(() => {
			var m = window.__ANTRE__ || {};
			m.sandbox = Object.assign(m.sandbox || {}, { backend: "restricted-host" });
			window.__ANTRE__ = m;
		});

		await page.route("**/api/gon*", async (route) => {
			var response = await route.fetch();
			var json = await response.json();
			json.sandbox = Object.assign(json.sandbox || {}, { backend: "restricted-host" });
			return route.fulfill({ response, json });
		});

		await page.route("**/api/bootstrap*", async (route) => {
			var response = await route.fetch();
			var json = await response.json();
			json.sandbox = Object.assign(json.sandbox || {}, { backend: "restricted-host" });
			return route.fulfill({ response, json });
		});

		await page.route("**/api/sandbox/available-backends", (route, request) => {
			if (request.method() === "GET") {
				return route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						default: "auto",
						backends: [
							{ id: "restricted-host", label: "Restricted Host (no isolation)", kind: "local", available: true },
						],
					}),
				});
			}
			return route.continue();
		});

		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);

		await expect(page.locator("#agentModeChip")).toHaveText(/^Machine · /);
		await expect(page.locator("#sandboxImageBtn")).toHaveText("Unavailable");
		await expect(page.locator("#sandboxImageBtn")).toBeDisabled();
		await page.locator("#agentModeChip").click();
		const panel = page.getByRole("dialog", { name: "Where the agent works and when it asks", exact: true });
		await expect(panel.getByRole("radio", { name: "Sandbox", exact: true })).toHaveAttribute("aria-disabled", "true");
		await expect(panel.getByRole("radio", { name: "On the machine", exact: true })).toBeChecked();
		await page.keyboard.press("Escape");
		await expect(panel).toHaveCount(0);

		expect(pageErrors).toEqual([]);
	});

	test("the menu of the image waits for its list, then does not change while it is open", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let images = [{ tag: "ubuntu:24.04", kind: "tool" }];
		let release;
		let answered = Promise.resolve();
		const hold = () => {
			answered = new Promise((resolve) => {
				release = resolve;
			});
		};
		await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
		await page.route("**/api/sandbox/available-backends", (route) =>
			route.fulfill({ json: { default: "docker", backends: [{ id: "docker", label: "Docker", available: true }] } }),
		);
		await page.route("**/api/images/cached", async (route) => {
			const now = { images };
			await answered;
			await route.fulfill({ json: now });
		});
		hold();
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		const button = page.locator("#sandboxImageBtn");
		await expect(button).toHaveAccessibleName(/^Image du bac à sable\u00a0: \S/);
		const menu = page.getByRole("menu");
		await button.click();
		await expect(menu).toHaveText("Chargement…");
		release();
		await expect(menu.getByRole("menuitemradio", { name: /^ubuntu:24\.04/ })).toBeVisible();

		await page.keyboard.press("End");
		const last = menu.getByRole("menuitemradio").last();
		await expect(last).toBeFocused();
		await page.keyboard.press("Escape");
		images = [...images, { tag: "debian:13", kind: "tool" }];
		hold();
		await button.press("Enter");
		await page.keyboard.press("End");
		await expect(last).toBeFocused();
		const before = await menu.textContent();
		const arrived = page.waitForResponse("**/api/images/cached");
		release();
		await (await arrived).finished();
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await menu.textContent()).toBe(before);
		await expect(last).toBeFocused();
		await page.keyboard.press("Escape");
		await button.click();
		await expect(menu.getByRole("menuitemradio", { name: /^debian:13/ })).toBeVisible();
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Chat layout — no horizontal overflow (#945)", () => {
	test.beforeEach(async ({ page }) => {
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
	});

	test("the image sits in the session header, where the agent works under the message box", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await expect(page.locator("#chatComposer #agentModeChip")).toBeVisible();
		await expect(page.locator(".chat-toolbar #agentModeChip")).toHaveCount(0);
		await expect(page.locator(".chat-toolbar #sandboxImageBtn")).toBeAttached();
		await expect(page.locator("#chatComposer #sandboxImageBtn")).toHaveCount(0);
		// The image follows the branch chip mount, not the composer tools.
		const order = await page.evaluate(() => {
			const ids = [...document.querySelectorAll(".chat-toolbar [id]")].map((el) => el.id);
			return { git: ids.indexOf("gitStatusMount"), sandbox: ids.indexOf("sandboxImageBtn") };
		});
		expect(order.sandbox).toBeGreaterThan(order.git);
		expect(pageErrors).toEqual([]);
	});

	test("a narrow chat column cuts the chips of the header to their icons instead of overlapping them", async ({
		page,
	}) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 900, height: 700 });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await page.getByRole("button", { name: "Panes", exact: true }).click();
		const image = page.locator("#sandboxImageBtn");
		await expect.poll(async () => (await image.boundingBox()).width).toBe(28);
		await expectHeaderInOrder(page);
		expect(pageErrors).toEqual([]);
	});

	test.describe("in a project", () => {
		const PROJECT_ID = "e2e-chat-header";

		test.beforeEach(async ({ page }) => {
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			const now = Date.now();
			await expectRpcOk(page, "projects.upsert", {
				id: PROJECT_ID,
				label: "Header of the conversations",
				directory: path.resolve(__dirname, "../../../../.."),
				created_at: now,
				updated_at: now,
			});
			await expectRpcOk(page, "sessions.patch", { key: "main", projectId: PROJECT_ID });
		});

		test.afterEach(async ({ page }) => {
			await expectRpcOk(page, "sessions.patch", { key: "main", projectId: "" });
			await expectRpcOk(page, "projects.delete", { id: PROJECT_ID });
		});

		test("the header keeps the name of the session and never overlaps its chips", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			const project = page.locator("#projectComboBtn");
			await expect(project).toContainText("Header of the conversations");
			await expect(page.locator("#gitStatusMount button")).toBeVisible();
			for (const width of [1440, 1280, 1100, 1000, 900, 800]) {
				await page.setViewportSize({ width, height: 800 });
				await expectHeaderInOrder(page);
				await expect(project).toBeVisible();
			}
			await page.getByRole("button", { name: "Panes", exact: true }).click();
			for (const width of [1440, 1280, 1000]) {
				await page.setViewportSize({ width, height: 800 });
				await expectHeaderInOrder(page);
			}
			expect(pageErrors).toEqual([]);
		});

		test("the header gives up a text only when it has no room for it", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
			await page.setViewportSize({ width: 1800, height: 800 });
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			const project = page.locator("#projectComboBtn");
			await expect(project).toContainText("Header of the conversations");
			await expect(page.locator("#gitStatusMount button")).toBeVisible();
			/** The chips without their text, the parts cut short, and the room left between the two sides. */
			const header = () =>
				page.evaluate(() => {
					const bar = document.querySelector(".chat-toolbar");
					const labels = [...bar.querySelectorAll(".an-chip__label")];
					return {
						icons: bar.querySelectorAll(".an-chip--icon").length,
						cut: labels.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent),
						room: bar.querySelector(".chat-toolbar__space").getBoundingClientRect().width,
					};
				});
			await expect.poll(header).toMatchObject({ icons: 0, cut: [] });

			let icons = 0;
			for (const width of [1500, 1300, 1150, 1000, 850, 800, 768]) {
				await page.setViewportSize({ width, height: 800 });
				await expectHeaderInOrder(page);
				const now = await header();
				expect(now.icons, `at ${width}px`).toBeGreaterThanOrEqual(icons);
				// A text is cut only once there is no room left, and given up only when it would not fit in the room left.
				if (now.cut.length > 0) expect(now.room, `at ${width}px`).toBeLessThan(20);
				if (now.icons > 0) expect(now.room, `at ${width}px`).toBeLessThan(260);
				icons = now.icons;
			}
			expect(icons).toBeGreaterThan(0);
			await narrowUntilGivenUp(page, "project");
			const tip = await project.evaluate((chip) => chip.dataset.tip || chip.title);
			expect(tip).toBe("Projet\u00a0: Header of the conversations");
			// What it gave up comes back with the room.
			await page.setViewportSize({ width: 1800, height: 800 });
			await expect.poll(header).toMatchObject({ icons: 0, cut: [] });
			expect(pageErrors).toEqual([]);
		});

		test("on a phone the project and the image are in the menu of the session", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize({ width: 390, height: 844 });
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			await expect(page.locator("#projectComboBtn")).toBeHidden();
			await expectHeaderInOrder(page);
			await page.locator("#sessionNameMount").getByRole("button").first().click();
			await page.getByRole("menuitem", { name: /^Project/ }).click();
			const projects = page.getByRole("menu", { name: "Project", exact: true });
			await expect(projects.getByRole("menuitemradio", { name: "Header of the conversations" })).toBeChecked();
			await projects.getByRole("menuitemradio", { name: "No project", exact: true }).click();
			await expect
				.poll(() => page.evaluate(() => window.__antre_stores.sessionStore.getByKey("main")?.projectId || ""))
				.toBe("");
			expect(pageErrors).toEqual([]);
		});
	});

	test.describe("with long names, changes and a pull request", () => {
		const KEY = "session:e2e-header-room";
		const NAME = "Préparer la réunion du comité de pilotage de janvier";
		const PROJECT_ID = "e2e-header-room";
		const REPO = {
			root: "/repo",
			worktree: true,
			base: "main",
			shared: false,
			hasOrigin: true,
			remote: { host: "github.com", owner: "acme", repo: "shop", https: true },
			branch: "feat/pagination-of-the-invoices",
			head: "abc",
			upstream: "origin/feat/pagination-of-the-invoices",
			ahead: 1,
			behind: 0,
			files: [{ path: "src/list.ts", staged: "modified", unstaged: null }],
		};
		const PULL = {
			pr: {
				number: 1482,
				url: "https://example.invalid/1482",
				title: "Pages of invoices",
				state: "open",
				base: "main",
				headSha: "abc",
				conflicted: false,
			},
			checks: { state: "failure", items: [{ name: "ci / test", state: "failure", url: null }] },
			comments: [],
			unavailable: null,
		};

		test.beforeEach(async ({ page }) => {
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			const now = Date.now();
			await expectRpcOk(page, "projects.upsert", {
				id: PROJECT_ID,
				label: "Shop of the museum and its catalogue",
				directory: path.resolve(__dirname, "../../../../.."),
				created_at: now,
				updated_at: now,
			});
			await expectRpcOk(page, "sessions.resolve", { key: KEY });
			await expectRpcOk(page, "sessions.patch", { key: KEY, label: NAME, projectId: PROJECT_ID });
		});

		test.afterEach(async ({ page }) => {
			await expectRpcOk(page, "sessions.delete", { key: KEY, force: true });
			await expectRpcOk(page, "projects.delete", { id: PROJECT_ID });
		});

		async function openSession(page, width) {
			const rpc = await mockRpcs(page, {
				"git.status": { repo: REPO },
				"git.pr": PULL,
				"node.list": [{ nodeId: "studio", displayName: "Studio", platform: "macos" }],
			});
			await page.setViewportSize({ width, height: 844 });
			await navigateAndWait(page, `/chats/${KEY.replaceAll(":", "/")}`);
			await waitForWsConnected(page);
			await waitForChatSessionReady(page);
			await expect(page.locator("#gitStatusMount button")).toHaveAccessibleName(/#1482/);
			return rpc;
		}

		const title = (page) => page.getByRole("button", { name: /^(Session actions|Actions de la session)/ });

		/** A design to show, a mode that warns and a request in another session: the header can take no more. */
		async function fillHeader(page, rpc) {
			await page.evaluate(() => {
				const session = window.__antre_stores.sessionStore.activeSession.value;
				session.permissionMode = "bypass";
				session.dataVersion.value += 1;
			});
			rpc.emit("chat", {
				sessionKey: KEY,
				state: "final",
				runId: "run-design",
				text: "Here\n\n```html\n<!doctype html><title>Pricing</title><body><h1>Hi</h1><p>One</p><p>Two</p></body>\n```\n",
				messageIndex: 9999,
			});
			await expect(page.getByTestId("snippet-card")).toBeAttached();
			rpc.emit("exec.approval.requested", {
				requestId: "req-elsewhere",
				command: "ls",
				sessionKey: "main",
				expiresAtMs: Date.now() + 60_000,
			});
			await expect(page.getByTestId("approvals-badge")).toBeVisible();
		}

		test("the name of the session can be read on every screen", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await openSession(page, 1440);
			await expect(title(page)).toContainText(NAME);
			for (const width of [1440, 1280, 1100, 900, 390, 360]) {
				await page.setViewportSize({ width, height: 844 });
				await expectHeaderInOrder(page);
				await expect
					.poll(async () => (await title(page).boundingBox()).width, { message: `at ${width}px` })
					.toBeGreaterThan(width < 768 ? 90 : 140);
			}
			expect(pageErrors).toEqual([]);
		});

		test("a request waiting elsewhere, a design and a warning leave the name of the session in the header", async ({
			page,
		}) => {
			const pageErrors = watchPageErrors(page);
			const rpc = await openSession(page, 1100);
			await fillHeader(page, rpc);
			const widthOfTitle = async () => (await title(page).boundingBox()).width;
			for (const width of [412, 390, 375, 360]) {
				await page.setViewportSize({ width, height: 844 });
				await expectHeaderInOrder(page);
				await expect.poll(widthOfTitle, { message: `at ${width}px` }).toBeGreaterThan(100);
				await expect(page.getByTestId("approvals-badge")).toBeVisible();
				await expect(page.locator("#agentModeChip")).toBeVisible();
			}
			await title(page).click();
			await expect(page.getByRole("menuitem", { name: /^Changes.*#1482/ })).toBeVisible();
			await expect(page.getByRole("menuitem", { name: /^Sandbox image/ })).toBeVisible();
			await page.keyboard.press("Escape");

			await page.setViewportSize({ width: 1100, height: 844 });
			await page.getByRole("button", { name: "Panes", exact: true }).click();
			for (const width of [1100, 1000, 900, 768]) {
				await page.setViewportSize({ width, height: 844 });
				await expectHeaderInOrder(page);
				await expect.poll(widthOfTitle, { message: `beside a pane, at ${width}px` }).toBeGreaterThan(100);
			}
			expect(pageErrors).toEqual([]);
		});

		test("a name that is written has the room of the header", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await openSession(page, 1440);
			await expect.poll(async () => (await title(page).boundingBox()).width).toBeGreaterThan(200);
			for (const [width, least] of [
				[1440, 220],
				[1100, 200],
				[390, 200],
			]) {
				await page.setViewportSize({ width, height: 844 });
				await title(page).click();
				await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
				const field = page.getByRole("textbox", { name: "Session name" });
				await expect
					.poll(async () => (await field.boundingBox()).width, { message: `at ${width}px` })
					.toBeGreaterThan(least);
				await page.keyboard.press("Escape");
				await expect(title(page)).toBeFocused();
			}
			expect(pageErrors).toEqual([]);
		});

		test("what a phone has no room for is in the menu of the session", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
			await openSession(page, 360);
			const permissions = page.locator("#agentModeChip");
			await expect(permissions).toBeVisible();
			await title(page).click();
			await expect(page.getByRole("menuitem", { name: /^Projet/ })).toBeVisible();
			await expect(page.getByRole("menuitemradio", { name: /^Studio/ })).toBeVisible();
			await page.keyboard.press("Escape");

			// The mode is under the message box on every screen.
			await permissions.click();
			const modes = page.getByRole("dialog", { name: "Où travaille l’agent et quand il demande", exact: true });
			await expect(modes.getByRole("radio", { name: "Demander", exact: true })).toBeChecked();
			await page.keyboard.press("Escape");
			await expectHeaderInOrder(page);

			await page.getByRole("button", { name: "Nouvelle session", exact: true }).click();
			await expect(page).not.toHaveURL(new RegExp(`${KEY.split(":")[1]}$`));
			expect(pageErrors).toEqual([]);
		});
	});

	test("header, thread and composer use the design system sizes", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await page.setViewportSize({ width: 1280, height: 800 });
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		const sizes = await page.evaluate(() => {
			const css = (selector) => {
				const el = document.querySelector(selector);
				if (!el) throw new Error(`${selector} missing`);
				return { style: getComputedStyle(el), rect: el.getBoundingClientRect() };
			};
			const toolbar = css(".chat-toolbar");
			const composer = css("#chatComposer");
			const send = css("#sendBtn");
			const attach = css("#attachBtn");
			const model = css("#modelComboBtn");
			const input = css("#chatInput");
			return {
				toolbarHeight: toolbar.rect.height,
				composerRadius: composer.style.borderTopLeftRadius,
				composerPadding: composer.style.paddingTop,
				sendSize: [send.rect.width, send.rect.height],
				sendRadius: send.style.borderTopLeftRadius,
				attachSize: [attach.rect.width, attach.rect.height],
				modelHeight: model.rect.height,
				inputFont: [input.style.fontSize, input.style.lineHeight],
			};
		});
		expect(sizes.toolbarHeight).toBeGreaterThanOrEqual(52);
		expect(sizes.composerRadius).toBe("12px");
		expect(sizes.composerPadding).toBe("12px");
		expect(sizes.sendSize).toEqual([34, 34]);
		expect(sizes.sendRadius).toBe("999px");
		expect(sizes.attachSize).toEqual([28, 28]);
		expect(sizes.modelHeight).toBe(28);
		expect(sizes.inputFont).toEqual(["15px", "23px"]);
		expect(pageErrors).toEqual([]);
	});

	test("messages container does not scroll horizontally with long content", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await injectLongMessages(page, 10);

		// The messages container must not have horizontal overflow
		const overflow = await page.evaluate(() => {
			var box = document.getElementById("messages");
			if (!box) throw new Error("#messages element not found");
			return { scrollWidth: box.scrollWidth, clientWidth: box.clientWidth };
		});
		expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

		expect(pageErrors).toEqual([]);
	});

	test("chat layout fits viewport at various widths", async ({ page }) => {
		const pageErrors = watchPageErrors(page);

		await injectLongMessages(page, 6);

		for (const width of [1280, 900, 600]) {
			await page.setViewportSize({ width, height: 800 });
			// Allow layout to settle after resize
			await page.waitForFunction((w) => window.innerWidth === w, width, { timeout: 5_000 });

			const overflow = await page.evaluate(() => {
				var box = document.getElementById("messages");
				if (!box) throw new Error("#messages element not found");
				return { scrollWidth: box.scrollWidth, clientWidth: box.clientWidth };
			});

			// No horizontal scrollbar: content fits within the visible area
			expect(overflow.scrollWidth, `scrollWidth <= clientWidth at ${width}px`).toBeLessThanOrEqual(
				overflow.clientWidth,
			);
		}

		expect(pageErrors).toEqual([]);
	});

	test("long prompt text does not widen the composer or page", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const longPrompt = `Please inspect this path ${"very-long-unbroken-prompt-segment".repeat(24)} and explain it.`;
		await injectLongMessages(page, 4);

		for (const width of [1119, 600]) {
			await page.setViewportSize({ width, height: 800 });
			await page.waitForFunction((w) => window.innerWidth === w, width, { timeout: 5_000 });

			const chatInput = page.locator("#chatInput");
			await expect(chatInput).toBeVisible({ timeout: 10_000 });
			await chatInput.fill(longPrompt);

			const overflow = await getHorizontalOverflow(page);
			expect(overflow.documentScrollWidth, `document scrollWidth at ${width}px`).toBeLessThanOrEqual(
				overflow.documentClientWidth,
			);
			expect(overflow.messagesScrollWidth, `messages scrollWidth at ${width}px`).toBeLessThanOrEqual(
				overflow.messagesClientWidth,
			);
			expect(overflow.composerRight, `composer right edge at ${width}px`).toBeLessThanOrEqual(overflow.viewportWidth);
			expect(overflow.inputScrollWidth, `input scrollWidth at ${width}px`).toBeLessThanOrEqual(
				overflow.inputClientWidth,
			);
		}

		expect(pageErrors).toEqual([]);
	});

	test("toolbar does not widen chat pane with desktop session sidebar visible (#1055)", async ({ page }, testInfo) => {
		const pageErrors = watchPageErrors(page);

		await page.evaluate(() => {
			const write = (id, text) => {
				document.getElementById(id).querySelector("span:not([aria-hidden])").textContent = text;
			};
			write("modelComboBtn", "anthropic/claude-sonnet-with-a-very-long-display-name");
			write("sandboxImageBtn", "ubuntu:25.10-with-extra-packages");
		});

		for (const width of [1055, 1000, 900, 800]) {
			await page.setViewportSize({ width, height: 880 });
			await page.waitForFunction((w) => window.innerWidth === w, width, { timeout: 5_000 });
			await expect
				.poll(
					() =>
						page.evaluate(() => {
							var panel = document.getElementById("sessionsPanel");
							if (!panel) return false;
							var rect = panel.getBoundingClientRect();
							return rect.width > 200 && getComputedStyle(panel).display !== "none";
						}),
					{ timeout: 5_000 },
				)
				.toBe(true);

			await expectNoPageHorizontalOverflow(page, `chat-sidebar-${width}`, testInfo);

			const bounds = await getChatPaneBounds(page);
			for (const box of bounds) {
				expect(box.left, `${box.selector} left edge at ${width}px`).toBeGreaterThanOrEqual(box.pageLeft - 1);
				expect(box.right, `${box.selector} right edge at ${width}px`).toBeLessThanOrEqual(box.pageRight + 1);
			}
		}

		expect(pageErrors).toEqual([]);
	});
});

test.describe("Chat layout — between the thread and the composer", () => {
	const HOUR = 3_600_000;

	const REQUEST = {
		requestId: "req-shelf",
		command: "npm run build",
		sessionKey: "main",
		expiresAtMs: Date.now() + HOUR,
		alwaysOptions: ["npm run build", "npm run *"],
	};

	/** A session with a goal, a plan, a loop and two messages in the queue, while a reply runs. */
	async function openBusySession(page) {
		const now = Date.now();
		const rpc = await mockRpcs(page, {
			"sessions.switch": { entry: { key: "main", label: "main", messageCount: 0 }, history: [], replying: true },
			"goal.get": {
				goal: {
					sessionKey: "main",
					objective: "Make every spec green",
					criteria: "each passes three times",
					checkCommand: null,
					status: "active",
					maxTurns: 20,
					turnsUsed: 4,
					createdAtMs: now,
					updatedAtMs: now,
					lastReason: null,
				},
			},
			"plan.get": {
				plan: {
					steps: [
						{ content: "Read the failing test", status: "completed" },
						{ content: "Fix the parser", status: "in_progress" },
						{ content: "Run the suite", status: "pending" },
					],
					explanation: null,
					updatedAtMs: 1,
				},
			},
			"loop.get": {
				loop: {
					sessionKey: "main",
					prompt: "check the deploy",
					intervalSecs: 600,
					nextAt: now + HOUR,
					iterations: 2,
					createdAt: now,
					expiresAt: now + 24 * HOUR,
					reason: null,
				},
			},
			"chat.queued": {
				messages: ["Then update the changelog", "Push when everything is green"].map((text, index) => ({
					seq: 900 + index,
					text,
					steering: false,
				})),
			},
		});
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		await waitForChatSessionReady(page);
		await expect(page.getByText("Push when everything is green", { exact: true })).toBeVisible();
		return rpc;
	}

	const box = (locator) =>
		locator.evaluate((element) => {
			const { left, right, top, bottom } = element.getBoundingClientRect();
			return { left: Math.round(left), right: Math.round(right), top: Math.round(top), bottom: Math.round(bottom) };
		});

	for (const [screen, size] of [
		["a desktop", { width: 1280, height: 900 }],
		["a phone", { width: 390, height: 844 }],
	]) {
		test(`on ${screen} the plan, the loop and the queue have the width of the composer, one step apart`, async ({
			page,
		}) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize(size);
			await openBusySession(page);
			const boxes = [];
			for (const part of [
				page.getByTestId("plan-card"),
				page.getByTestId("loop-banner"),
				page.locator("#queuedMessages"),
				page.locator("#chatComposer"),
			]) {
				boxes.push(await box(part));
			}
			const composer = boxes.at(-1);
			for (const [index, part] of boxes.entries()) {
				expect([part.left, part.right]).toEqual([composer.left, composer.right]);
				if (index > 0) expect(part.top - boxes[index - 1].bottom).toBe(8);
			}
			expect(composer.bottom).toBeLessThanOrEqual(size.height);
			expect(pageErrors).toEqual([]);
		});

		test(`on ${screen} a request keeps its buttons and the composer on the screen above all the rest`, async ({
			page,
		}) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize({ ...size, height: 720 });
			const rpc = await openBusySession(page);
			rpc.emit("exec.approval.requested", REQUEST);
			const card = page.locator('[data-request-id="req-shelf"]');
			for (const part of [
				card.getByText("npm run build", { exact: true }).first(),
				card.getByRole("button", { name: "Deny", exact: true }),
				card.getByRole("button", { name: "Allow once", exact: true }),
				page.locator("#chatInput"),
				page.locator("#sendBtn"),
			]) {
				await expect(part).toBeInViewport({ ratio: 1 });
			}
			const [request, composer] = [await box(card), await box(page.locator("#chatComposer"))];
			expect([request.left, request.right]).toEqual([composer.left, composer.right]);
			const thread = await box(page.locator("#messages"));
			expect(thread.bottom - thread.top).toBeGreaterThanOrEqual(80);
			await card.getByRole("button", { name: "Deny", exact: true }).click({ trial: true });
			expect(pageErrors).toEqual([]);
		});
	}

	// Phones held sideways, upright with their keyboard or in a browser with two bars, and a low window.
	for (const [width, height] of [
		[844, 390],
		[667, 320],
		[390, 440],
		[390, 664],
		[1280, 480],
	]) {
		test(`at ${width}x${height} a request keeps all its controls on the screen, and the composer stays there`, async ({
			page,
		}) => {
			const pageErrors = watchPageErrors(page);
			await page.setViewportSize({ width, height });
			const rpc = await openBusySession(page);
			const composer = [page.locator("#chatInput"), page.locator("#sendBtn"), page.locator("#attachBtn")];
			for (const control of composer) await expect(control).toBeInViewport({ ratio: 1 });
			await page.locator("#sendBtn").click({ trial: true });
			await expect(page.getByTestId("goal-banner")).toBeInViewport();

			rpc.emit("exec.approval.requested", REQUEST);
			const card = page.locator('[data-request-id="req-shelf"]');
			const answers = ["Deny", "Always allow", "Allow once"].map((name) =>
				card.getByRole("button", { name, exact: true }),
			);
			const scope = card.getByRole("combobox", { name: "“Always allow” applies to", exact: true });
			const command = card.getByText("npm run build", { exact: true }).first();
			for (const control of [command, scope, ...answers, ...composer]) {
				await expect(control).toBeInViewport({ ratio: 1 });
			}
			for (const control of [scope, ...answers]) await control.click({ trial: true });

			// What it took the place of comes back.
			rpc.emit("exec.approval.resolved", { requestId: REQUEST.requestId });
			await expect(page.getByTestId("plan-card")).toBeVisible();
			await expect(page.getByTestId("goal-banner")).toBeVisible();
			expect(pageErrors).toEqual([]);
		});
	}

	// The server offers one entry for each word of the command, and French titles take two lines on a phone.
	const COMMANDS = {
		"five words": "cargo build --release --features full",
		"fourteen words": "docker run --rm -v /srv/site:/app -w /app node:22 npm run build -- --mode production",
	};
	const entriesOf = (command) => {
		const words = command.split(" ");
		return [command, ...words.slice(1).map((_, index) => `${words.slice(0, -1 - index).join(" ")} *`)];
	};
	for (const [width, height] of [
		[320, 568],
		[360, 640],
		[390, 844],
		[1280, 720],
	]) {
		for (const [length, command] of Object.entries(COMMANDS)) {
			test(`at ${width}x${height}, in French, a command of ${length} is read before its buttons`, async ({ page }) => {
				const pageErrors = watchPageErrors(page);
				await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
				await page.setViewportSize({ width, height });
				const rpc = await openBusySession(page);
				rpc.emit("exec.approval.requested", { ...REQUEST, command, alwaysOptions: entriesOf(command) });
				const card = page.locator('[data-request-id="req-shelf"]');
				for (const name of ["Refuser", "Toujours autoriser", "Autoriser une fois"]) {
					await expect(card.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
				}
				const scope = card.getByRole("combobox");
				await expect(scope).toHaveText("cette commande exacte");
				const [shown, choice] = [await box(card.getByRole("group", { name: "Commande" })), await box(scope)];
				const label = await box(card.getByText("« Toujours autoriser » s’applique à", { exact: true }));
				// Its first line, whatever its length.
				expect(Math.min(shown.bottom, label.top, choice.top) - shown.top).toBeGreaterThanOrEqual(28);
				expect(pageErrors).toEqual([]);
			});
		}
	}
});
