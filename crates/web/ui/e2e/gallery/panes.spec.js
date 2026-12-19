// What a side pane and its header need: tabs that close and move, an edge to
// drag, controls that give up their text.

const { expect, test } = require("@playwright/test");
const { openGallery, SCREENS } = require("./helpers");

test.describe("tabs that close and move", () => {
	const bar = (page) => page.getByRole("tablist", { name: "Panes" });
	const tab = (page, name) => bar(page).getByRole("tab", { name, exact: true });
	const order = (page) =>
		bar(page)
			.getByRole("tab")
			.evaluateAll((tabs) => tabs.map((each) => each.dataset.value));

	test.beforeEach(({ page }) => openGallery(page, "choices"));

	test("a dot is part of the name, a count is not", async ({ page }) => {
		await expect(tab(page, "Terminal running")).toBeVisible();
		await expect(tab(page, "Changes")).toBeVisible();
	});

	test("Delete closes the tab and leaves the focus on the one shown instead", async ({ page }) => {
		await tab(page, "Files").click();
		await page.keyboard.press("Delete");
		expect(await order(page)).toEqual(["terminal", "changes", "preview"]);
		await expect(tab(page, "Changes")).toBeFocused();
		await expect(tab(page, "Changes")).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press("Delete");
		await page.keyboard.press("Delete");
		await page.keyboard.press("Delete");
		await expect(bar(page).getByRole("tab")).toHaveCount(0);
	});

	test("the cross and the middle button close a tab that is not shown", async ({ page }) => {
		await bar(page).getByRole("button", { name: "Close Files" }).click();
		expect(await order(page)).toEqual(["terminal", "changes", "preview"]);
		await expect(tab(page, "Terminal running")).toHaveAttribute("aria-selected", "true");
		await tab(page, "Changes").click({ button: "middle" });
		expect(await order(page)).toEqual(["terminal", "preview"]);
	});

	test("the crosses are not stops of the keyboard: the bar is one", async ({ page }) => {
		await tab(page, "Terminal running").focus();
		await page.keyboard.press("Tab");
		await expect(page.getByRole("button", { name: "Open a pane" })).toBeFocused();
	});

	test("Alt+Shift+Arrow moves the tab, which keeps the focus and stays shown", async ({ page }) => {
		await tab(page, "Files").click();
		await page.keyboard.press("Alt+Shift+ArrowRight");
		expect(await order(page)).toEqual(["terminal", "changes", "files", "preview"]);
		await expect(tab(page, "Files")).toBeFocused();
		await page.keyboard.press("Alt+Shift+ArrowLeft");
		await page.keyboard.press("Alt+Shift+ArrowLeft");
		await page.keyboard.press("Alt+Shift+ArrowLeft");
		expect(await order(page)).toEqual(["files", "terminal", "changes", "preview"]);
		await expect(tab(page, "Files")).toBeFocused();
		await expect(tab(page, "Files")).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press("ArrowRight");
		await expect(tab(page, "Terminal running")).toBeFocused();
	});

	test("a tab can be dragged before and after another", async ({ page }) => {
		const box = (name) => page.getByTestId(`pane-${name}`);
		await box("changes").dragTo(box("terminal"), { targetPosition: { x: 4, y: 8 } });
		expect(await order(page)).toEqual(["changes", "terminal", "files", "preview"]);
		const files = await box("files").boundingBox();
		await box("changes").dragTo(box("files"), { targetPosition: { x: files.width - 4, y: 8 } });
		expect(await order(page)).toEqual(["terminal", "files", "changes", "preview"]);
		await expect(page.locator(".is-dragged, .is-drop, .is-drop-after")).toHaveCount(0);
	});

	test("the menu of a tab opens from its attributes, and a long name is cut with a tip", async ({ page }) => {
		await tab(page, "Files").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Close the tab" }).click();
		expect(await order(page)).toEqual(["terminal", "changes", "preview"]);
		const preview = tab(page, "http://127.0.0.1:5173/settings/appearance");
		await preview.scrollIntoViewIfNeeded();
		await preview.hover();
		await expect(page.getByRole("tooltip")).toHaveText("http://127.0.0.1:5173/settings/appearance");
		await tab(page, "Changes").hover();
		await expect(page.getByRole("tooltip")).toBeHidden();
	});
});

test.describe("tabs under a finger", () => {
	test.use(SCREENS[390]);

	test("a tap on the name shows the tab up to its last letter, the cross has its own place", async ({ page }) => {
		await openGallery(page, "choices");
		const bar = page.getByRole("tablist", { name: "Panes" });
		const files = bar.getByRole("tab", { name: "Files", exact: true });
		// A cross beside each name would leave no room for the names.
		await expect(bar.locator(".an-tab__close:visible")).toHaveCount(1);
		const widths = await bar.locator(".an-tab-box").evaluateAll((boxes) =>
			boxes.map((box) => {
				box.scrollIntoView({ block: "center", inline: "center" });
				const { left, width, top, height } = box.getBoundingClientRect();
				const active = box.querySelector('[aria-selected="true"]') !== null;
				const nameEnd = box.querySelector(".an-tab__label").getBoundingClientRect().right;
				const points = Array.from({ length: Math.floor(width) + 4 }, (_, step) => left + step);
				const reaching = (selector) =>
					points.filter((x) => document.elementFromPoint(x, top + height / 2)?.closest(selector));
				const close = reaching(".an-tab__close");
				const lost = close.filter((x) => x < nameEnd).length;
				return { active, tab: reaching(".an-tab").length, close: close.length, lost };
			}),
		);
		expect(widths).toHaveLength(4);
		for (const { active, tab, close, lost } of widths) {
			expect(lost).toBe(0);
			expect(tab).toBeGreaterThanOrEqual(44);
			if (active) expect(close).toBeGreaterThanOrEqual(43);
			else expect(close).toBe(0);
		}
		await files.scrollIntoViewIfNeeded();
		const label = await files.locator(".an-tab__label").boundingBox();
		await page.touchscreen.tap(label.x + label.width - 2, label.y + label.height / 2);
		await expect(files).toHaveAttribute("aria-selected", "true");
		await expect(bar.getByRole("tab")).toHaveCount(4);
		await bar.getByRole("button", { name: "Close Files" }).tap();
		await expect(bar.getByRole("tab")).toHaveCount(3);
	});
});

test.describe("a bar without room for its tabs", () => {
	test.beforeEach(({ page }) => openGallery(page, "choices"));

	test("fades where tabs are out of sight, and keeps the one shown clear of it", async ({ page }) => {
		const bar = page.getByRole("tablist", { name: "Voice" });
		const fades = () => bar.evaluate((row) => [...row.classList].filter((name) => name.startsWith("is-cut")));
		await bar.scrollIntoViewIfNeeded();
		await expect.poll(fades).toEqual(["is-cut-end"]);
		await bar.getByRole("tab", { name: "Input" }).click();
		await expect.poll(fades).toEqual(["is-cut-start", "is-cut-end"]);
		const row = await bar.boundingBox();
		const shown = await bar.getByRole("tab", { name: "Input" }).boundingBox();
		expect(shown.x).toBeGreaterThanOrEqual(row.x + 23);
		expect(shown.x + shown.width).toBeLessThanOrEqual(row.x + row.width - 23);
		await bar.getByRole("tab", { name: "Input" }).press("End");
		await expect(bar.getByRole("tab", { name: "Phone" })).toBeFocused();
		await expect.poll(fades).toEqual(["is-cut-start"]);
		await bar.evaluate((row) => {
			row.parentElement.style.width = "900px";
		});
		await expect.poll(fades).toEqual([]);

		// The room after the last name may be cut: no letter is out of sight.
		const missing = (width) =>
			bar.evaluate((row, less) => {
				const end = row.lastElementChild.getBoundingClientRect().right - row.getBoundingClientRect().left;
				row.parentElement.style.width = `${row.parentElement.offsetWidth - row.clientWidth + end - less}px`;
				row.scrollLeft = 0;
			}, width);
		await missing(24);
		await expect.poll(fades).toEqual(["is-cut-end"]);
		await missing(8);
		await expect.poll(fades).toEqual([]);
	});

	test("a title that shrinks leaves the other tabs in sight", async ({ page }) => {
		const bar = page.getByRole("tablist", { name: "Canvas" });
		const title = bar.getByRole("tab", { name: "A landing page for the shop of the museum" });
		expect(await bar.evaluate((row) => row.scrollWidth - row.clientWidth)).toBe(0);
		await title.hover();
		await expect(page.getByRole("tooltip")).toHaveText("A landing page for the shop of the museum");
	});
});

test("small controls keep their height beside each other, and under a finger", async ({ page }) => {
	await openGallery(page, "choices");
	const diff = page.getByRole("radiogroup", { name: "Diff" });
	expect((await diff.boundingBox()).height).toBe(28);
	await page.setViewportSize({ width: 390, height: 800 });
	expect((await diff.boundingBox()).height).toBe(36);
});

test.describe("the edge of a panel", () => {
	const handle = (page) => page.getByRole("separator", { name: "Resize the panel" });
	const width = (page) => page.getByTestId("panel").evaluate((panel) => panel.offsetWidth);

	test.beforeEach(({ page }) => openGallery(page, "content"));

	test("moves with the arrows, between its limits", async ({ page }) => {
		await handle(page).focus();
		await page.keyboard.press("ArrowRight");
		expect(await width(page)).toBe(244);
		await expect(handle(page)).toHaveAttribute("aria-valuenow", "244");
		await expect(page.getByText("Saved at 244 px")).toBeVisible();
		for (let step = 0; step < 4; step++) await page.keyboard.press("ArrowLeft");
		expect(await width(page)).toBe(180);
	});

	test("follows the mouse, saves once let go, and goes back on a double click", async ({ page }) => {
		await handle(page).scrollIntoViewIfNeeded();
		const box = await handle(page).boundingBox();
		const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		await page.mouse.move(middle.x, middle.y);
		await page.mouse.down();
		await page.mouse.move(middle.x + 60, middle.y, { steps: 4 });
		expect(await width(page)).toBe(280);
		await expect(page.getByText("Saved at 220 px")).toBeVisible();
		await page.mouse.move(middle.x + 600, middle.y, { steps: 4 });
		expect(await width(page)).toBe(320);
		await page.mouse.up();
		await expect(page.getByText("Saved at 320 px")).toBeVisible();
		await handle(page).dblclick();
		await expect(page.getByText("Saved at 220 px")).toBeVisible();
		expect(await width(page)).toBe(220);
	});
});

test.describe("a header without room", () => {
	test("shows icons, whose names and tips say the rest", async ({ page }) => {
		await openGallery(page, "content");
		const narrow = page.getByTestId("Narrow header");
		const wide = page.getByTestId("Wide header");
		await expect(wide.getByRole("button", { name: "Branch: main" })).toHaveText("main");
		expect((await wide.getByRole("button", { name: "Branch: main" }).boundingBox()).width).toBeGreaterThan(50);
		await expect(wide.getByRole("button", { name: "Agent: Atlas" })).toHaveText("AAtlas");
		await expect(narrow.getByRole("button", { name: "Agent: Atlas" }).getByText("A", { exact: true })).toBeVisible();
		for (const name of ["Project: atlas", "Branch: main", "Agent: Atlas", "Notify me", "Permissions: no approval"]) {
			const box = await narrow.getByRole("button", { name, exact: true }).boundingBox();
			expect([box.width, box.height]).toEqual([26, 26]);
		}
		await narrow.getByRole("button", { name: "Notify me" }).hover();
		await expect(page.getByRole("tooltip")).toHaveText("Notify me");
		await expect(narrow.getByRole("button", { name: "Notify me" })).toHaveAttribute("aria-pressed", "true");
		await narrow.getByRole("button", { name: "Branch: main" }).click();
		await expect(page.getByRole("menuitemradio", { name: "main" })).toBeFocused();
	});

	for (const [locale, tip] of [
		["en", "Node: local"],
		["fr", "Node\u00a0: local"],
		["zh", "Node：local"],
	]) {
		test(`joins the name and the text of an icon as ${locale} does`, async ({ page }) => {
			await page.addInitScript((tag) => localStorage.setItem("antre-locale", tag), locale);
			await openGallery(page, "content");
			await page.getByTestId("Narrow header").getByRole("button", { name: "Node", exact: true }).hover();
			const shown = page.getByRole("tooltip");
			await expect(shown).toBeVisible();
			expect(await shown.textContent()).toBe(tip);
		});
	}

	test("follows the width of its box", async ({ page }) => {
		await openGallery(page, "content");
		const project = page.getByTestId("Wide header").getByRole("button", { name: "Project: atlas" });
		await expect(project).not.toHaveClass(/an-chip--icon/);
		await page.setViewportSize({ width: 420, height: 800 });
		await expect(project).toHaveClass(/an-chip--icon/);
	});

	test.describe("on a phone", () => {
		test.use(SCREENS[390]);

		test("the edge of a panel is not there", async ({ page }) => {
			await openGallery(page, "content");
			await expect(page.locator(".an-resize")).toBeHidden();
		});
	});
});
