// What broke once: see gallery/pages/cases.tsx.

const { expect, test } = require("@playwright/test");
const { openGallery, SCREENS, settled } = require("./helpers");

test.beforeEach(({ page }) => openGallery(page, "cases"));

test.describe("a list", () => {
	test("searched somewhere else keeps its search, picks a result and forgets the query", async ({ page }) => {
		const model = page.getByRole("combobox", { name: "Remote model" });
		const list = page.getByRole("listbox");
		const search = page.getByRole("combobox", { name: "Search" });
		await model.click();
		await expect(search).toBeFocused();
		await page.keyboard.type("model 21");
		await expect(list.getByRole("option")).toHaveText(["Model 21"]);
		await expect(search).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(model).toHaveText("Model 3");
		await model.click();
		await expect(list.getByRole("option")).toHaveCount(25);
		await expect(list.getByRole("option", { name: "Model 3", exact: true })).toHaveClass(/is-active/);
		await page.keyboard.type("model 21");
		await expect(list.getByRole("option")).toHaveText(["Model 21"]);
		await page.keyboard.press("Enter");
		await expect(page.getByText("Holds “m21”")).toBeVisible();
		await expect(model).toHaveText("Model 21");
		await model.click();
		await page.keyboard.type("nothing like it");
		await expect(page.getByText("No matches")).toBeVisible();
	});

	test("is wide enough for the text of its search", async ({ page }) => {
		await page.getByRole("combobox", { name: "Short options" }).click();
		const search = page.getByPlaceholder("Rechercher un modèle ou un agent ACP…");
		await expect(search).toBeVisible();
		const room = await search.evaluate((input) => {
			const pen = document.createElement("canvas").getContext("2d");
			pen.font = getComputedStyle(input).font;
			return input.clientWidth - pen.measureText(input.placeholder).width;
		});
		expect(room).toBeGreaterThanOrEqual(0);
	});

	test("keeps the typing after a press on an option that cannot be picked", async ({ page }) => {
		await page.getByRole("combobox", { name: "Remote model" }).click();
		// Forced: Playwright waits for a disabled option to be enabled.
		await page.getByRole("option", { name: "Model 5", exact: true }).click({ force: true });
		await page.keyboard.type("model 7");
		await expect(page.getByRole("option")).toHaveText(["Model 7"]);
	});

	test("does not close when the selected text ends outside", async ({ page }) => {
		await page.getByRole("combobox", { name: "Remote model" }).click();
		await page.keyboard.type("model");
		const box = await page.getByRole("combobox", { name: "Search" }).boundingBox();
		await page.mouse.move(box.x + 5, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + 900, box.y + box.height / 2);
		await page.mouse.up();
		await expect(page.getByRole("listbox")).toBeVisible();
	});

	test("gives the focus back when a scroll closes it", async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 400 });
		const model = page.getByRole("combobox", { name: "Remote model" });
		await model.click();
		await page.mouse.move(1200, 300);
		await page.mouse.wheel(0, 150);
		await expect(page.getByRole("listbox")).toBeHidden();
		await expect(model).toBeFocused();
	});

	test("stays open when its dialog is still rising as a scroll before the click ends", async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 400 });
		const scrolled = await page.getByRole("combobox", { name: "Remote model" }).evaluate(async (button) => {
			const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
			button.parentElement.animate({ transform: ["translateY(80px)", "none"] }, 200);
			// It stands still until its second frame.
			await nextFrame();
			await nextFrame();
			const before = window.scrollY;
			window.scrollBy(0, 40);
			button.click();
			return window.scrollY - before;
		});
		expect(scrolled).toBe(40);
		await expect(page.getByRole("listbox")).toBeVisible();
		await settled(page);
		await expect(page.getByRole("listbox")).toBeVisible();
	});

	test("shows when its owner starts it open", async ({ page }) => {
		await page.getByRole("button", { name: "Show an open list" }).click();
		await expect(page.getByRole("listbox")).toBeVisible();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await expect(page.getByRole("combobox", { name: "Effort" })).toHaveText("High");
	});

	test("stays in the window when its options arrive, on the one in use", async ({ page }) => {
		const model = page.getByRole("combobox", { name: "Late model" });
		await model.evaluate((button) => button.scrollIntoView({ block: "end" }));
		await model.click();
		await expect(page.getByText("Loading…")).toBeVisible();
		await expect(page.getByRole("option")).toHaveCount(24);
		await expect(page.getByRole("option", { name: "Model 20" })).toHaveClass(/is-active/);
		await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused();
		const box = await page.locator(".an-combo__popup").boundingBox();
		expect(box.y).toBeGreaterThanOrEqual(0);
		expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize().height);
		expect(box.height).toBeGreaterThan(200);
	});
});

test("a chip that is blocked does not open from the keyboard", async ({ page }) => {
	await openGallery(page, "fields");
	const effort = page.getByRole("combobox", { name: "Effort" });
	await effort.focus();
	await page.keyboard.press("ArrowDown");
	await expect(page.getByRole("listbox")).toHaveCount(0);
	await expect(effort).toHaveAttribute("aria-expanded", "false");
});

test("a refused name can be tried again or given up", async ({ page }) => {
	await page.getByRole("button", { name: "Rename, refused" }).click();
	const name = page.getByRole("textbox", { name: "Name", exact: true });
	await name.fill("One");
	await name.press("Enter");
	await expect(page.getByTestId("commits")).toHaveText("One");
	await name.fill("Two");
	await name.press("Enter");
	await expect(page.getByTestId("commits")).toHaveText("One Two");
	await name.press("Escape");
	await expect(name).toBeHidden();
	await expect(page.getByRole("button", { name: "Atlas" })).toBeFocused();
	await expect(page.getByTestId("commits")).toHaveText("One Two");
});

test("a question raised by a name keeps the focus", async ({ page }) => {
	await page.getByRole("button", { name: "Rename, asks" }).click();
	await page.getByRole("textbox", { name: "Name", exact: true }).fill("Taken");
	await page.keyboard.press("Enter");
	const question = page.getByRole("dialog", { name: "Replace the other one?" });
	await expect(question).toBeVisible();
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 20)));
	await expect(question.getByRole("button", { name: "Replace" })).toBeFocused();
	await expect(page.getByTestId("commits")).toHaveText("Taken");
});

test("two dialogs opened at once: the inner one is on top, and saves nothing of the outer one", async ({ page }) => {
	await page.getByRole("button", { name: "Two dialogs" }).click();
	const inner = page.getByRole("dialog", { name: "Inner" });
	await expect(inner).toHaveAccessibleDescription(/must not save/);
	const name = inner.getByRole("textbox", { name: "Inner name" });
	await name.press("Enter");
	await expect(page.getByTestId("submits")).toHaveText("0");
	for (let step = 0; step < 3; step++) {
		await page.keyboard.press("Tab");
		await expect(inner.locator(":focus")).toHaveCount(1);
	}
	await page.keyboard.press("Escape");
	await expect(inner).toBeHidden();
	const outer = page.getByRole("dialog", { name: "Outer" });
	await outer.getByRole("textbox", { name: "Outer name" }).press("Enter");
	await expect(page.getByTestId("submits")).toHaveText("1");
	await page.keyboard.press("Escape");
	await expect(outer).toBeHidden();
});

test("a slider follows the handle while its owner draws, then saves once", async ({ page }) => {
	const slider = page.getByRole("slider", { name: "Volume" });
	const box = await slider.boundingBox();
	const middle = box.y + box.height / 2;
	await page.mouse.move(box.x + box.width * 0.4, middle);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.9, middle, { steps: 5 });
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 120)));
	const dragged = Number(await slider.inputValue());
	expect(dragged).toBeGreaterThan(80);
	await expect(slider).toHaveAttribute("aria-valuetext", `${dragged} %`);
	await page.mouse.up();
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 120)));
	await expect(slider).toHaveValue(String(dragged));
});

test("a tooltip shows beside something that scrolls", async ({ page }) => {
	await page.getByRole("button", { name: "Refresh the list" }).hover();
	await expect(page.getByRole("tooltip")).toHaveText("Refresh the list");
});

test("tags come apart in a pasted text, and an empty field adds none", async ({ page }) => {
	const names = page.getByRole("textbox", { name: "Names" });
	await names.focus();
	await page.evaluate(() => document.execCommand("insertText", false, "leo,@ana, zoe"));
	await expect(page.getByRole("button", { name: /^Remove/ })).toHaveCount(2);
	await expect(names).toHaveValue("zoe");
	await names.press("Enter");
	await names.press("Tab");
	await expect(page.locator(".an-input--tags .an-chip")).toHaveText(["@leo", "@ana", "@zoe"]);
	await names.evaluate((field) => {
		const clipboardData = new DataTransfer();
		clipboardData.setData("text", "max\nida\n");
		field.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
	});
	await expect(page.locator(".an-input--tags .an-chip")).toHaveText(["@leo", "@ana", "@zoe", "@max", "@ida"]);
});

test("a letter refused by the owner goes away after a composition too", async ({ page, context }) => {
	await openGallery(page, "fields");
	const code = page.getByRole("textbox", { name: "Code" });
	await code.fill("12");
	const devtools = await context.newCDPSession(page);
	await devtools.send("Input.imeSetComposition", { text: "ab", selectionStart: 2, selectionEnd: 2 });
	await expect(code).toHaveValue("12ab");
	await devtools.send("Input.insertText", { text: "ab" });
	await expect(code).toHaveValue("12");
});

test.describe("on a phone", () => {
	test.use(SCREENS[390]);

	/** Touches the row, waits, and lets go. */
	async function press(page, holdMs) {
		await page.getByRole("button", { name: "Long press me" }).evaluate(async (row, hold) => {
			const { x, y } = row.getBoundingClientRect();
			const touch = new Touch({ identifier: 1, target: row, clientX: x + 5, clientY: y + 5 });
			const send = (type, touches) =>
				row.dispatchEvent(new TouchEvent(type, { touches, changedTouches: [touch], bubbles: true, cancelable: true }));
			send("touchstart", [touch]);
			await new Promise((resolve) => setTimeout(resolve, hold));
			send("touchend", []);
		}, holdMs);
	}

	test("a tap on a row that is drawn again opens no menu, a long press does", async ({ page }) => {
		await press(page, 100);
		await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 600)));
		await expect(page.getByRole("menu")).toHaveCount(0);
		await press(page, 600);
		await expect(page.getByRole("menu", { name: "Row" })).toBeVisible();
	});
});

test.describe("a table whose rows act", () => {
	const acts = (page) => page.getByTestId("acts");
	const state = (page) => page.getByRole("region", { name: "Agents" }).getByRole("cell", { name: "Ready" });

	test("a picker opened from a cell is not the row", async ({ page }) => {
		const role = page.getByRole("combobox", { name: "Role" });
		await role.click();
		await page.getByRole("option", { name: "Model 2", exact: true }).click();
		await expect(role).toHaveText("Model 2");
		await role.click();
		await expect(page.getByRole("listbox")).toBeVisible();
		await page.mouse.click(5, 5);
		await expect(page.getByRole("listbox")).toBeHidden();
		await expect(acts(page)).toHaveText("0");
		await state(page).click();
		await expect(acts(page)).toHaveText("1");
	});

	test("nor is a dialog, whose own rows act", async ({ page }) => {
		await page.getByRole("button", { name: "Edit Scout" }).click();
		const dialog = page.getByRole("dialog", { name: "Scout" });
		await settled(page);
		await dialog.getByText("What Scout may read.").click();
		await dialog.getByRole("cell", { name: "Read" }).click();
		await expect(page.getByTestId("inner-acts")).toHaveText("1");
		await page.mouse.click(5, 5);
		await expect(dialog).toBeHidden();
		await expect(acts(page)).toHaveText("0");
	});

	test("nor is a button whose icon goes away with the click", async ({ page }) => {
		const run = page.getByRole("button", { name: "Run Scout" });
		await run.locator(".an-i").click();
		await expect(run).toHaveAttribute("aria-busy", "true");
		await expect(acts(page)).toHaveText("0");
	});
});

test.describe("files held over a part of the page", () => {
	const cover = (page) => page.getByText("Drop the files in the folder");
	const taken = (page) => page.getByTestId("taken");

	/** A drag of the system, so with the events the browser really sends. */
	async function holdFile(page, context) {
		const devtools = await context.newCDPSession(page);
		const data = { items: [], files: [__filename], dragOperationsMask: 1 };
		let at = { x: 1, y: 1 };
		const send = (type) => devtools.send("Input.dispatchDragEvent", { type, ...at, data });
		await send("dragEnter");
		return {
			async over(target) {
				const { x, y, width, height } = await target.boundingBox();
				at = { x: x + width / 2, y: y + height / 2 };
				await send("dragOver");
			},
			drop: () => send("drop"),
		};
	}

	const beside = (page) => page.getByRole("button", { name: "Drop it beside" });

	for (const [name, moves] of [
		["and the pointer moves on the new ones", true],
		["and the pointer goes straight away", false],
	]) {
		test(`its message goes away when the rows were drawn again, ${name}`, async ({ page, context }) => {
			await beside(page).scrollIntoViewIfNeeded();
			const file = await holdFile(page, context);
			await file.over(page.getByTestId("busy-row"));
			await expect(cover(page)).toBeVisible();
			await page.getByRole("button", { name: "Draw the rows again" }).evaluate((button) => button.click());
			await expect(page.getByTestId("busy-row")).toHaveText("Row 1");
			if (moves) await file.over(page.getByTestId("busy-row"));
			await expect(cover(page)).toBeVisible();
			await file.over(beside(page));
			await expect(cover(page)).toBeHidden();
			await file.drop();
			await expect(taken(page)).toHaveText("beside");
		});
	}

	test("a zone inside takes them alone, and stays in view", async ({ page, context }) => {
		await beside(page).scrollIntoViewIfNeeded();
		const logo = page.getByRole("button", { name: "Drop a logo here" });
		const file = await holdFile(page, context);
		await file.over(page.getByTestId("busy-row"));
		await expect(cover(page)).toBeVisible();
		await file.over(logo);
		await expect(cover(page)).toBeHidden();
		await expect(logo).toHaveClass(/is-over/);
		await file.over(page.getByTestId("busy-row"));
		await expect(cover(page)).toBeVisible();
		await expect(logo).not.toHaveClass(/is-over/);
		await file.over(logo);
		await file.drop();
		await expect(taken(page)).toHaveText("logo");
		await expect(page.locator(".is-over, .an-drop-area__over")).toHaveCount(0);
	});

	test("what is behind a dialog takes none", async ({ page, context }) => {
		await page.getByRole("button", { name: "Import a backup" }).click();
		const dialog = page.getByRole("dialog", { name: "Import" });
		await settled(page);
		const file = await holdFile(page, context);
		await file.over(dialog.getByText("The folder is behind."));
		await expect(cover(page)).toBeHidden();
		await file.drop();
		const again = await holdFile(page, context);
		await again.over(dialog.getByRole("button", { name: "Drop a backup here" }));
		await again.drop();
		await expect(taken(page)).toHaveText("backup");
	});
});

test("a box that comes late, or is replaced, is measured too", async ({ page }) => {
	const answer = page.getByTestId("narrow");
	await expect(answer).toHaveText("wide");
	await page.getByRole("button", { name: "Narrow box" }).click();
	await expect(answer).toHaveText("narrow");
	await page.getByRole("button", { name: "Wide box" }).click();
	await expect(answer).toHaveText("wide");
	await page.getByRole("button", { name: "Narrow box" }).click();
	await expect(answer).toHaveText("narrow");
});

test("nothing is squashed in a full column", async ({ page }) => {
	const cut = await page
		.getByTestId("full")
		.evaluate((column) =>
			[...column.children]
				.filter((part) => part.scrollHeight > part.clientHeight + 1)
				.map((part) => `${part.className}: ${part.clientHeight} of ${part.scrollHeight} px`),
		);
	expect(cut).toEqual([]);
});

test.describe("an emoji in a dialog", () => {
	test.beforeEach(async ({ page }) => {
		await page.getByRole("button", { name: "Edit the mascot" }).click();
		await settled(page);
		await page.getByTestId("mascot").click();
		await expect(page.getByRole("dialog", { name: "Emoji" })).toBeVisible();
	});

	test("typed, then Enter, does not send the form", async ({ page }) => {
		await page.keyboard.press("Tab");
		await page.keyboard.insertText("🫎");
		await page.keyboard.press("Enter");
		await expect(page.getByRole("dialog", { name: "Emoji" })).toBeHidden();
		await expect(page.getByRole("dialog", { name: "Mascot" })).toBeVisible();
		await expect(page.getByTestId("mascot")).toBeFocused();
	});

	test("a press beside it gives the focus back to its field", async ({ page }) => {
		await page.mouse.click(5, 5);
		await expect(page.getByRole("dialog", { name: "Emoji" })).toBeHidden();
		await expect(page.getByTestId("mascot")).toBeFocused();
	});
});

for (const [name, viewport] of [
	["tablet", { width: 1024, height: 768 }],
	["phone", { width: 390, height: 844 }],
]) {
	test(`the emoji grid fits a ${name}, with room for a finger`, async ({ browser }) => {
		const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
		const page = await context.newPage();
		await openGallery(page, "fields");
		await page.getByRole("button", { name: "Emoji 🦊" }).click();
		const popup = page.getByRole("dialog", { name: "Emoji" });
		await expect(popup.getByRole("textbox", { name: "Another emoji" })).toBeInViewport({ ratio: 1 });
		const cell = await popup.getByRole("radio").first().boundingBox();
		expect(Math.round(cell.height)).toBe(44);
		expect(cell.width).toBeGreaterThan(40);
		await context.close();
	});
}

test.describe("a dialog of several steps", () => {
	test("gives the focus to the first control of each, and not to what goes back", async ({ page }) => {
		await page.getByRole("button", { name: "Add a light" }).click();
		await expect(page.getByRole("button", { name: "Home" })).toBeFocused();
		await page.keyboard.press("Enter");
		const address = page.getByRole("textbox", { name: "Address" });
		await expect(address).toBeFocused();
		await page.getByRole("button", { name: "Back", exact: true }).click();
		await expect(page.getByRole("button", { name: "Home" })).toBeFocused();
	});

	test("shows why a step was refused, however far from its button", async ({ page }) => {
		await page.getByRole("button", { name: "Add a light" }).click();
		await page.getByRole("button", { name: "Office" }).click();
		await page.getByRole("textbox", { name: "Address" }).fill("10.0.0.7");
		await page.getByText("A long explanation.").evaluate((text) => text.scrollIntoView({ block: "end" }));
		await page.getByRole("button", { name: "Look for lights" }).click();
		await expect(page.getByRole("alert").filter({ hasText: "No light answers at 10.0.0.7" })).toBeInViewport({
			ratio: 1,
		});
	});
});
