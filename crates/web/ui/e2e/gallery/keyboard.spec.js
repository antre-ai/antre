// Every component works without a mouse, and the focus is never lost.

const { expect, test } = require("@playwright/test");
const { openGallery, SCREENS, settled } = require("./helpers");

test.describe("dialogs", () => {
	test.beforeEach(({ page }) => openGallery(page, "overlays"));

	test("the focus goes in, stays in, and comes back", async ({ page }) => {
		const opener = page.getByRole("button", { name: "Short form" });
		await opener.focus();
		await page.keyboard.press("Enter");
		const dialog = page.getByRole("dialog", { name: "Add a channel" });
		await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
		for (let step = 0; step < 7; step++) {
			await page.keyboard.press("Tab");
			await expect(dialog.locator(":focus")).toHaveCount(1);
		}
		await page.keyboard.press("Shift+Tab");
		await expect(dialog.locator(":focus")).toHaveCount(1);
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(opener).toBeFocused();
	});

	test("a group at the end does not let the focus out, and comes after the way back", async ({ page }) => {
		await page.getByRole("button", { name: "No footer" }).click();
		const dialog = page.getByRole("dialog", { name: "Project access" });
		const chosen = dialog.getByRole("radio", { name: "The team" });
		await chosen.focus();
		await page.keyboard.press("Tab");
		await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
		await page.keyboard.press("Shift+Tab");
		await expect(chosen).toBeFocused();
	});

	test("Tab stays in from something that is not a stop", async ({ page }) => {
		await page.getByRole("button", { name: "Command palette" }).click();
		const dialog = page.getByRole("dialog", { name: "Find a model" });
		await dialog.getByRole("listbox").focus();
		await page.keyboard.press("Tab");
		await expect(dialog.getByRole("combobox")).toBeFocused();
	});

	test("Escape leaves a name edited inside, then a question on top, then the dialog", async ({ page }) => {
		await page.getByRole("button", { name: "No footer" }).click();
		const dialog = page.getByRole("dialog", { name: "Project access" });
		await dialog.getByRole("button", { name: "Atlas" }).click();
		await expect(dialog.getByRole("textbox", { name: "Project name" })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(dialog.getByRole("button", { name: "Atlas" })).toBeFocused();
		const leave = dialog.getByRole("button", { name: "Leave" });
		await leave.click();
		await expect(page.getByRole("alertdialog")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("alertdialog")).toBeHidden();
		await expect(leave).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
	});

	test("a dialog that finds things starts in its search and closes on a pick", async ({ page }) => {
		const opener = page.getByRole("button", { name: "Command palette" });
		await opener.click();
		const dialog = page.getByRole("dialog", { name: "Find a model" });
		const search = dialog.getByRole("combobox", { name: "Search models" });
		await expect(search).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(dialog.locator(":focus")).toHaveCount(1);
		await search.fill("model 24");
		await expect(dialog.getByRole("option")).toHaveCount(1);
		await search.press("Enter");
		await expect(dialog).toBeHidden();
		await expect(opener).toBeFocused();
	});

	test("Enter in a field submits, a click beside closes", async ({ page }) => {
		const dialog = page.getByRole("dialog");
		await page.getByRole("button", { name: "Short form" }).click();
		await dialog.getByRole("textbox", { name: "Name" }).press("Enter");
		await expect(dialog).toBeHidden();
		await page.getByRole("button", { name: "Short form" }).click();
		await expect(dialog).toBeVisible();
		await page.mouse.click(20, 400);
		await expect(dialog).toBeHidden();
	});

	test("a confirmation starts on the way out, and cannot close while it runs", async ({ page }) => {
		await page.getByRole("button", { name: "Cannot be undone" }).click();
		const dialog = page.getByRole("alertdialog", { name: /Delete the API key/ });
		await expect(dialog).toHaveAccessibleDescription(/cannot be undone/);
		await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await page.getByRole("button", { name: "Running" }).click();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeVisible();
	});

	test("Escape closes the list of a dialog, then the dialog", async ({ page }) => {
		await page.getByRole("button", { name: "Short form" }).click();
		const model = page.getByRole("combobox", { name: "Model" });
		await model.click();
		await expect(page.getByRole("listbox")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("listbox")).toBeHidden();
		await expect(page.getByRole("dialog")).toBeVisible();
		await expect(model).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toBeHidden();
	});
});

test.describe("menu", () => {
	test.beforeEach(({ page }) => openGallery(page, "overlays"));

	test("opens on its first entry, moves, finds by letter, gives the focus back", async ({ page }) => {
		const button = page.getByRole("button", { name: "Actions for Release notes" });
		await expect(button).toHaveAttribute("aria-haspopup", "menu");
		await button.focus();
		await page.keyboard.press("Enter");
		const menu = page.getByRole("menu", { name: "Release notes" });
		await expect(menu.getByRole("menuitem", { name: /Rename/ })).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await expect(menu.getByRole("menuitem", { name: "Pin" })).toBeFocused();
		await page.keyboard.press("End");
		await expect(menu.getByRole("menuitem", { name: "Delete" })).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await expect(menu.getByRole("menuitem", { name: /Rename/ })).toBeFocused();
		await page.keyboard.press("d");
		await expect(menu.getByRole("menuitem", { name: "Documentation" })).toBeFocused();
		const effort = menu.getByRole("group", { name: "Effort", exact: true });
		await expect(effort.getByRole("menuitemradio")).toHaveCount(2);
		await expect(effort.getByRole("menuitemradio", { name: /High/ })).toBeChecked();
		// A divider ends the group.
		await expect(effort.getByRole("menuitem")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(menu).toBeHidden();
		await expect(button).toBeFocused();
	});

	test("one highlighted row at a time; Tab closes and goes back", async ({ page }) => {
		const button = page.getByRole("button", { name: "Permissions: accept edits" });
		await expect(button).toHaveAttribute("aria-haspopup", "menu");
		await button.focus();
		await page.keyboard.press("Enter");
		const menu = page.getByRole("menu");
		await menu.getByRole("menuitem", { name: "Pin" }).hover();
		await expect(menu.getByRole("menuitem", { name: "Pin" })).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(menu).toBeHidden();
		await expect(button).toBeFocused();
	});

	test("the menu of a row gives the focus back to what had it in the row", async ({ page }) => {
		const title = page.getByRole("button", { name: "Weekly report" });
		await title.click({ button: "right" });
		await expect(page.getByRole("menu")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(title).toBeFocused();
	});

	test("lines up with its button: its start under a text, its end under a …", async ({ page }) => {
		const chip = page.getByRole("button", { name: "Permissions: accept edits" });
		const menu = page.getByRole("menu");
		await chip.click();
		expect(Math.abs((await menu.boundingBox()).x - (await chip.boundingBox()).x)).toBeLessThan(1);
		const labels = await menu
			.locator(".an-menu__text")
			.evaluateAll((texts) => texts.map((text) => Math.round(text.getBoundingClientRect().left)));
		expect(new Set(labels).size).toBe(1);
		await page.keyboard.press("Escape");
		// Away from the edge of the window, where the menu would be pushed back in.
		await page.evaluate(() => {
			document.querySelector('[aria-label="Actions for Release notes"]').style.marginLeft = "400px";
		});
		const dots = page.getByRole("button", { name: "Actions for Release notes" });
		await dots.click();
		const [menuBox, dotsBox] = [await menu.boundingBox(), await dots.boundingBox()];
		expect(Math.abs(menuBox.x + menuBox.width - dotsBox.x - dotsBox.width)).toBeLessThan(1);
	});

	test("an entry that cannot be used says why; the arrows stop on it and Enter does nothing", async ({ page }) => {
		await page.getByRole("button", { name: "Actions for Release notes" }).click();
		const menu = page.getByRole("menu", { name: "Release notes" });
		const copy = menu.getByRole("menuitem", { name: "Copy the link The chat is not shared." });
		await expect(copy).toHaveAttribute("aria-disabled", "true");
		await menu.getByRole("menuitem", { name: "Pin" }).focus();
		await page.keyboard.press("ArrowDown");
		await expect(copy).toBeFocused();
		await page.keyboard.press("Enter");
		await copy.click({ force: true });
		await expect(menu).toBeVisible();
		// What is disabled without a reason is not a stop.
		await page.keyboard.press("ArrowDown");
		await expect(menu.getByRole("menuitemradio", { name: /Low/ })).toBeFocused();
	});

	test("opens with a right click", async ({ page }) => {
		const row = page.getByRole("button", { name: "Right click here" });
		await row.click({ button: "right" });
		await expect(page.getByRole("menu")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(row).toBeFocused();
	});
});

test.describe("menu on a phone", () => {
	test.use(SCREENS[390]);

	test("is a sheet that a tap outside or Cancel closes", async ({ page }) => {
		await openGallery(page, "overlays");
		const button = page.getByRole("button", { name: "Actions for Release notes" });
		await button.tap();
		await settled(page);
		const sheet = page.locator(".an-sheet");
		const bounds = await sheet.boundingBox();
		expect(bounds.x).toBe(0);
		expect(Math.round(bounds.y + bounds.height)).toBe(844);
		await page.getByRole("button", { name: "Cancel" }).tap();
		await expect(sheet).toBeHidden();
		await button.tap();
		await expect(sheet).toBeVisible();
		await page.touchscreen.tap(195, 40);
		await expect(sheet).toBeHidden();
	});
});

test.describe("fields", () => {
	test.beforeEach(({ page }) => openGallery(page, "fields"));

	test("a label, a hint and an error belong to their field", async ({ page }) => {
		const address = page.getByRole("textbox", { name: "Server address" });
		await expect(address).toHaveAttribute("aria-invalid", "true");
		await expect(address).toHaveAccessibleDescription(/Not a full address/);
		await expect(page.getByRole("textbox", { name: "Folder" })).toHaveAccessibleDescription("Where the agent works.");
		await expect(page.getByRole("textbox", { name: "Bot token" })).toHaveAttribute("required", "");
	});

	test("a controlled field shows what its owner keeps", async ({ page }) => {
		const code = page.getByRole("textbox", { name: "Code" });
		await code.fill("12ab34");
		await expect(code).toHaveValue("1234");
	});

	test("a blocked list says why after its hint, and does not open", async ({ page }) => {
		const model = page.getByRole("combobox", { name: "Model for images", exact: true });
		await expect(model).toHaveAccessibleDescription(
			"Used for what an agent draws. Connect a provider that draws first.",
		);
		await expect(model).toHaveAttribute("aria-disabled", "true");
		await expect(model).toHaveCSS("opacity", "0.45");
		await model.focus();
		for (const key of ["Enter", "ArrowDown"]) await page.keyboard.press(key);
		await model.click({ force: true });
		await expect(page.getByRole("tooltip")).toHaveText("Connect a provider that draws first.");
		await expect(page.getByRole("listbox")).toHaveCount(0);
		await expect(model).toHaveAttribute("aria-expanded", "false");
	});

	test("the password shows and hides", async ({ page }) => {
		const key = page.getByLabel("API key", { exact: true });
		await expect(key).toHaveAttribute("type", "password");
		await page.getByRole("button", { name: "Show" }).click();
		await expect(key).toHaveAttribute("type", "text");
		await page.getByRole("button", { name: "Hide" }).click();
		await expect(key).toHaveAttribute("type", "password");
	});

	test("the search empties with Escape, then with its button", async ({ page }) => {
		const search = page.getByRole("searchbox", { name: /Filter/ });
		// The name edited on this page closes first, then the Escape is for the search.
		await search.click();
		await expect(page.getByRole("textbox", { name: "Chat name" })).toBeHidden();
		await search.press("Escape");
		await expect(search).toHaveValue("");
		await search.fill("open");
		await page.getByRole("button", { name: "Clear the search" }).click();
		await expect(search).toHaveValue("");
		await expect(search).toBeFocused();
	});

	test("a combobox filters, skips what is disabled, and picks with Enter", async ({ page }) => {
		const model = page.getByRole("combobox", { name: "Model", exact: true });
		await model.focus();
		await page.keyboard.press("ArrowDown");
		const list = page.getByRole("listbox");
		await expect(list.getByRole("option", { name: /Opus/ })).toHaveAttribute("aria-selected", "true");
		await page.keyboard.type("anthropic");
		await expect(list.getByRole("option")).toHaveCount(4);
		for (let step = 0; step < 3; step++) await page.keyboard.press("ArrowDown");
		await expect(list.locator(".is-active")).toContainText("Haiku");
		await page.keyboard.press("Enter");
		await expect(list).toBeHidden();
		await expect(model).toContainText("Claude Haiku 5.5");
		await expect(model).toBeFocused();
	});

	test("typing reaches the first option that can be picked; Tab closes", async ({ page }) => {
		const model = page.getByRole("combobox", { name: "Model", exact: true });
		await model.focus();
		await page.keyboard.press("ArrowDown");
		const list = page.getByRole("listbox");
		await page.keyboard.type("retired");
		await expect(list.getByRole("option")).toHaveCount(1);
		await page.keyboard.press("Enter");
		await expect(list).toBeVisible();
		await page.keyboard.press("Tab");
		await expect(list).toBeHidden();
		await expect(model).toBeFocused();
		await expect(model).toContainText("Claude Opus 5.5");
	});

	test("an emoji: says which, moves in the grid, picks, takes any other", async ({ page }) => {
		const emoji = page.getByRole("button", { name: "Emoji 🦊" });
		await emoji.focus();
		await page.keyboard.press("Enter");
		const grid = page.getByRole("radiogroup", { name: "Emoji" });
		await expect(grid.getByRole("radio", { name: "🦊" })).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowRight");
		await expect(grid.getByRole("radio", { name: "🦜" })).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(grid).toBeHidden();
		const picked = page.getByRole("button", { name: "Emoji 🦜" });
		await expect(picked).toBeFocused();
		await picked.press("Enter");
		const other = page.getByRole("textbox", { name: "Another emoji" });
		await page.keyboard.press("Tab");
		await expect(other).toBeFocused();
		await page.keyboard.press("Shift+Tab");
		await expect(grid.getByRole("radio", { name: "🦜" })).toBeFocused();
		await page.keyboard.press("Tab");
		await page.keyboard.insertText("🫎");
		await page.keyboard.press("Enter");
		const typed = page.getByRole("button", { name: "Emoji 🫎" });
		await expect(typed).toBeFocused();
		await typed.press("Enter");
		await page.keyboard.press("Tab");
		await page.keyboard.insertText("🦌");
		await page.keyboard.press("Tab");
		await expect(page.getByRole("button", { name: "Emoji 🦌" })).toBeFocused();
		await expect(grid).toBeHidden();
	});

	test("an emoji that is not picked yet is not read as one", async ({ page }) => {
		await expect(page.getByRole("button", { name: "Mascot None", exact: true })).toBeVisible();
	});

	test("a slider says its value in words", async ({ page }) => {
		const slider = page.getByRole("slider", { name: "Sensitivity" });
		await expect(slider).toHaveAccessibleDescription("Higher hears a quiet voice.");
		await slider.press("ArrowRight");
		await expect(slider).toHaveAttribute("aria-valuetext", "45 %");
	});

	test("a group inside a field takes its label and its hint", async ({ page }) => {
		const transport = page.getByRole("radiogroup", { name: "Transport" });
		await expect(transport).toHaveAccessibleDescription("How Antre talks to the server.");
	});

	test("tags: Enter and a comma add, Backspace takes the last away", async ({ page }) => {
		const senders = page.getByRole("textbox", { name: "Allowed senders" }).first();
		await senders.fill("@ana");
		await senders.press("Enter");
		await expect(page.getByRole("button", { name: /@ana/ })).toBeVisible();
		await senders.pressSequentially("@leo,");
		await expect(page.getByRole("button", { name: /@leo/ })).toBeVisible();
		await senders.press("Backspace");
		await expect(page.getByRole("button", { name: /@leo/ })).toHaveCount(0);
	});

	test("a name edited in place: Escape keeps the old one, Enter the new one", async ({ page }) => {
		const name = page.getByRole("textbox", { name: "Chat name" });
		await name.fill("Draft");
		await name.press("Escape");
		const shown = page.getByRole("button", { name: "Release notes" });
		await expect(shown).toBeFocused();
		await shown.press("Enter");
		await name.fill("Draft");
		await name.press("Enter");
		await expect(page.getByRole("button", { name: "Draft" })).toBeFocused();
	});
});

test.describe("choices", () => {
	test.beforeEach(({ page }) => openGallery(page, "choices"));

	test("a switch and a box answer to Space", async ({ page }) => {
		const web = page.getByRole("switch", { name: "Web search" });
		await expect(web).toBeChecked();
		await web.press("Space");
		await expect(web).not.toBeChecked();
		const keep = page.getByRole("checkbox", { name: "Keep the chat" });
		await keep.press("Space");
		await expect(keep).toBeChecked();
		await expect(keep).toHaveAccessibleDescription("It stays in the archive.");
	});

	test("a blocked switch says why, in words too when a finger taps its label", async ({ page }) => {
		const blocked = page.getByRole("switch", { name: "Notify this device" });
		await expect(blocked).toHaveAccessibleDescription("Notifications are blocked in the browser");
		await blocked.press("Space");
		await expect(blocked).not.toBeChecked();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("tooltip")).toBeHidden();
		await page.getByText("Notify this device", { exact: true }).click({ force: true });
		await expect(page.getByRole("tooltip")).toHaveText("Notifications are blocked in the browser");
		await expect(blocked).not.toBeChecked();
	});

	test("a hint does not hide the reason of a blocked box", async ({ page }) => {
		const share = page.getByRole("checkbox", { name: "Share the chat", exact: true });
		await expect(share).toHaveAccessibleDescription("Anyone with the link can read it. Unlock the vault first.");
		await share.focus();
		await expect(page.getByRole("tooltip")).toHaveText("Unlock the vault first.");
	});

	test("a choice that cannot be picked says why: the arrows stop on it and leave the choice as it is", async ({
		page,
	}) => {
		const sandbox = page.getByRole("radiogroup", { name: "Sandbox" });
		const podman = sandbox.getByRole("radio", { name: "Podman", exact: true });
		await expect(podman).toHaveAccessibleDescription("Runs without a service. Podman is not installed.");
		await sandbox.getByRole("radio", { name: "None", exact: true }).click();
		await page.keyboard.press("ArrowRight");
		await expect(podman).toBeFocused();
		await page.keyboard.press("Enter");
		await podman.click({ force: true });
		await expect(sandbox.getByRole("radio", { name: "None", exact: true })).toBeChecked();

		const phone = page.getByRole("button", { name: "Phone", exact: true });
		await expect(phone).toHaveAccessibleDescription("Calls and answers. Add a SIP account first.");
		await phone.click({ force: true });
		await expect(page.getByTestId("added")).toBeEmpty();

		const split = page.getByRole("radiogroup", { name: "Diff" }).getByRole("radio", { name: "Split" });
		await split.click({ force: true });
		await expect(page.getByRole("tooltip")).toHaveText("The pane is too narrow");
		await expect(split).not.toBeChecked();
	});

	test("a card is named by its title, the rest describes it", async ({ page }) => {
		const docker = page.getByRole("radio", { name: "Docker", exact: true });
		await expect(docker).toHaveAccessibleDescription(/Recommended$/);
	});

	test("a switch whose owner refuses goes back, a busy one ignores clicks", async ({ page }) => {
		const refused = page.getByRole("switch", { name: "Refused by its owner" });
		await refused.click();
		await expect(refused).not.toBeChecked();
		const busy = page.getByRole("switch", { name: "Being applied" });
		await expect(busy).toHaveAttribute("aria-busy", "true");
		await busy.press("Space");
		await expect(busy).toBeChecked();
	});

	test("while a choice is applied the others wait", async ({ page }) => {
		const trust = page.getByRole("radiogroup", { name: "Trust" });
		const ask = trust.getByRole("radio", { name: "Ask each time", exact: true });
		await expect(ask).toHaveAttribute("aria-disabled", "true");
		await ask.focus();
		await page.keyboard.press("ArrowRight");
		await expect(ask).toBeChecked();
	});

	test("one Tab stop per group, the arrows move and choose", async ({ page }) => {
		const theme = page.getByRole("radiogroup", { name: "Theme" }).last();
		await theme.getByRole("radio", { name: "System" }).focus();
		await page.keyboard.press("ArrowRight");
		await expect(theme.getByRole("radio", { name: "Light" })).toBeChecked();
		await expect(theme.getByRole("radio", { name: "Light" })).toBeFocused();
		const docker = page.getByRole("radio", { name: "Docker", exact: true });
		await docker.focus();
		await page.keyboard.press("ArrowLeft");
		// The last one cannot be picked: the arrow stops there, the next one picks.
		await page.keyboard.press("ArrowLeft");
		await expect(page.getByRole("radio", { name: "None", exact: true })).toBeChecked();
		const accounts = page.getByRole("tab", { name: /Accounts/ });
		await accounts.focus();
		await page.keyboard.press("End");
		await expect(page.getByRole("tab", { name: "Limits" })).toBeFocused();
		await expect(page.getByRole("tab", { name: "Limits" })).toHaveAttribute("aria-selected", "true");
	});
});

test.describe("buttons", () => {
	test("a blocked button keeps the focus, says why, and does nothing", async ({ page }) => {
		await openGallery(page, "actions");
		const start = page.getByRole("button", { name: "Start" });
		await expect(start).toHaveAttribute("aria-disabled", "true");
		await start.focus();
		await expect(page.getByRole("tooltip")).toHaveText("Connect a provider first");
		await expect(start).toHaveAccessibleDescription("Connect a provider first");
		await page.keyboard.press("Escape");
		await expect(page.getByRole("tooltip")).toBeHidden();
		await expect(page.getByRole("button", { name: "Connecting…" })).toHaveAttribute("aria-busy", "true");
	});

	test("a menu button at work keeps the focus and opens nothing", async ({ page }) => {
		await openGallery(page, "actions");
		const publish = page.getByRole("button", { name: /^Publish/ });
		await publish.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Only for me" }).press("Enter");
		await expect(publish).toHaveAccessibleName("Publishing…");
		await expect(publish).toHaveAttribute("aria-busy", "true");
		await expect(publish).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("menu")).toBeHidden();

		const exportAll = page.getByRole("button", { name: "Export all" });
		await exportAll.click({ force: true });
		await expect(page.getByRole("menu")).toBeHidden();
		await expect(page.getByRole("tooltip")).toHaveText("Nothing to export yet");
	});

	test("the reason stays on screen when the focus scrolls to its control", async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 320 });
		await openGallery(page, "actions");
		const start = page.getByRole("button", { name: "Start" });
		await expect(start).not.toBeInViewport();
		await start.focus();
		await expect(start).toBeInViewport();
		// The browser tells about the scroll at its next frame.
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		await expect(page.getByRole("tooltip")).toHaveText("Connect a provider first");
		const [tip, control] = await Promise.all([page.getByRole("tooltip").boundingBox(), start.boundingBox()]);
		expect(Math.abs(tip.y - control.y)).toBeLessThan(60);
		await page.evaluate(() => window.scrollTo(0, 0));
		await expect(page.getByRole("tooltip")).toBeHidden();
	});

	test("copying says so", async ({ page, context }) => {
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await openGallery(page, "actions");
		const copy = page.getByRole("button", { name: "Copy", exact: true }).first();
		await copy.click();
		await expect(page.getByRole("button", { name: "Copied" }).first()).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("antre");
	});

	test("the keyboard shows where it is", async ({ page }) => {
		await openGallery(page, "actions");
		await page.keyboard.press("Tab");
		const ring = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
		expect(ring).toBe("solid");
	});
});

test("what opens under a row can be used", async ({ page }) => {
	await openGallery(page, "content");
	await expect(page.getByRole("button", { name: "Opens under itself" })).toHaveAttribute("aria-expanded", "true");
	const note = page.getByRole("textbox", { name: "Note" });
	await note.click();
	await expect(note).toBeFocused();
	await expect(note).toBeVisible();
});

test("a table sorts from its header and says in which order", async ({ page }) => {
	await openGallery(page, "content");
	const table = page.getByRole("region", { name: "Runs", exact: true });
	const tokens = table.getByRole("columnheader", { name: "Tokens" });
	await tokens.getByRole("button").press("Enter");
	await expect(tokens).toHaveAttribute("aria-sort", "ascending");
	await expect(table.getByRole("row").nth(1)).toContainText("Backup");
	await tokens.getByRole("button").press("Enter");
	await expect(tokens).toHaveAttribute("aria-sort", "descending");
	await expect(table.getByRole("row").nth(1)).toContainText("Morning brief");
});

test("a wizard says which step is the current one", async ({ page }) => {
	await openGallery(page, "content");
	const steps = page.getByRole("list", { name: "Setup, step 3" });
	await expect(steps.getByRole("listitem")).toHaveCount(9);
	await expect(steps.locator('[aria-current="step"]')).toHaveText(/Add models/);
	await expect(page.getByText("Step 3 of 9")).toBeVisible();
});

test("a path keeps its end in view", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await openGallery(page, "content");
	const path = page.getByTestId("path").locator(".an-path");
	const seen = await path.evaluate((box) => {
		const range = document.createRange();
		const place = (index) => {
			range.setStart(box.firstChild, index);
			range.setEnd(box.firstChild, index + 1);
			return range.getBoundingClientRect();
		};
		const { left, right } = box.getBoundingClientRect();
		return [place(0).left < left, place(box.textContent.length - 1).right <= right + 1];
	});
	expect(seen).toEqual([true, true]);
	// Copied in one piece, without the marks that hold its direction.
	await path.click({ clickCount: 3 });
	const copied = await page.evaluate(() => getSelection().toString().trim());
	expect(copied).toBe(await path.textContent());
	// Nor do the marks get into the name of the control that shows a path.
	await expect(page.getByRole("button", { name: /^src\/settings\.tsx$/ })).toBeVisible();
});

test("the blocks of a text keep their distance", async ({ page }) => {
	await openGallery(page, "content");
	const gaps = await page.getByTestId("prose").evaluate((prose) =>
		[...prose.children].slice(1).map((block) => {
			const before = block.previousElementSibling;
			const gap = block.getBoundingClientRect().top - before.getBoundingClientRect().bottom;
			return `${before.localName} ${block.localName} ${Math.round(gap)}`;
		}),
	);
	expect(gaps.filter((gap) => !/ (8|12|20)$/.test(gap))).toEqual([]);
	const code = page.getByTestId("prose").locator("> pre code");
	expect(await code.evaluate((element) => [element.offsetLeft, getComputedStyle(element).padding])).toEqual([
		await code.evaluate((element) => element.parentElement.offsetLeft + 13),
		"0px",
	]);
});

for (const [platform, locale, shortcuts] of [
	["MacIntel", "fr", ["⌘⇧O", "⇧esc", "⌥↩"]],
	["Linux x86_64", "en", ["Ctrl+Shift+O", "Shift+Esc", "Alt+Enter"]],
	["Linux x86_64", "fr", ["Ctrl+Maj+O", "Maj+Échap", "Alt+Entrée"]],
]) {
	test(`shortcuts are written as on the keyboard: ${platform}, ${locale}`, async ({ page }) => {
		await page.addInitScript(
			([name, language]) => {
				Object.defineProperty(navigator, "platform", { get: () => name });
				localStorage.setItem("antre-locale", language);
			},
			[platform, locale],
		);
		await openGallery(page, "actions");
		for (const shortcut of shortcuts) {
			await expect(page.locator("kbd").getByText(shortcut, { exact: true })).toBeVisible();
		}
	});
}
