// Groups that fold, and a list driven by the field of another component.

const { expect, test } = require("@playwright/test");
const { openGallery, SCREENS } = require("./helpers");

/** Not those of the native lists of the page. */
const options = (page, name) => page.getByRole("listbox").getByRole("option", name);

test.beforeEach(({ page }) => openGallery(page, "fields"));

test.describe("groups", () => {
	test("fold and unfold from the keyboard and by a click, and stay as they were left", async ({ page }) => {
		const picker = page.getByRole("combobox", { name: "Provider model" });
		const option = (name) => options(page, { name, exact: true });
		await picker.click();
		await expect(page.getByRole("group", { name: "OpenAI, 1 limit reached" })).toBeVisible();
		await expect(option("Qwen 3 Coder")).toHaveCount(0);

		await page.keyboard.press("PageDown");
		const local = option("On this computer 4 models folded");
		await expect(local).toHaveClass(/is-key/);
		await page.keyboard.press("Enter");
		await expect(option("Qwen 3 Coder")).toBeVisible();
		await expect(option("On this computer 4 models unfolded")).toHaveClass(/is-active/);
		await page.keyboard.press("ArrowDown");
		await expect(option("Qwen 3 Coder")).toHaveClass(/is-active/);

		await option("Anthropic unfolded").click();
		await expect(option("Claude Haiku 5.5")).toHaveCount(0);
		await expect(page.getByRole("combobox", { name: "Search models" })).toBeFocused();
		await page.keyboard.press("Escape");
		await picker.click();
		await expect(option("Claude Haiku 5.5")).toHaveCount(0);
		await expect(option("Qwen 3 Coder")).toBeVisible();
	});

	test("the group of the option in use stays folded too, and the highlight waits on its title", async ({ page }) => {
		const picker = page.getByRole("combobox", { name: "Provider model" });
		const option = (name) => options(page, { name, exact: true });
		await picker.click();
		await option("Claude Haiku 5.5").click();
		await picker.click();
		await expect(option("Claude Haiku 5.5")).toHaveClass(/is-active/);
		await option("Anthropic unfolded").click();
		await page.keyboard.press("Escape");
		await picker.click();
		await expect(option("Claude Haiku 5.5")).toHaveCount(0);
		// Enter must not pick another model in its place.
		await expect(option("Anthropic folded")).toHaveClass(/is-active/);
		await page.keyboard.press("Enter");
		await expect(option("Claude Haiku 5.5")).toBeVisible();
		await expect(picker).toHaveText("Claude Haiku 5.5");
	});

	test("a search looks in the folded ones", async ({ page }) => {
		await page.getByRole("combobox", { name: "Provider model" }).click();
		await page.keyboard.type("llama");
		await expect(options(page)).toHaveText(["Llama 4 Maverick"]);
		await page.keyboard.press("Enter");
		const picker = page.getByRole("combobox", { name: "Provider model" });
		await expect(picker).toHaveText("Llama 4 Maverick");
		// The group of the option in use opens with the list.
		await picker.click();
		await expect(options(page, { name: "Llama 4 Maverick" })).toHaveClass(/is-active/);
	});

	test("an option that cannot be picked says why", async ({ page }) => {
		await page.getByRole("combobox", { name: "Provider model" }).click();
		const codex = options(page, { name: "GPT-5.5 Codex high Limit reached until 14:00" });
		await expect(codex).toHaveAttribute("aria-disabled", "true");
		await codex.click({ force: true });
		await expect(page.getByRole("listbox")).toBeVisible();
	});

	test("the arrows stop on it, so that a screen reader says why; Enter does not pick it", async ({ page }) => {
		const picker = page.getByRole("combobox", { name: "Provider model" });
		await picker.click();
		const search = page.getByRole("combobox", { name: "Search models" });
		const codex = options(page, { name: "GPT-5.5 Codex high Limit reached until 14:00" });
		await expect(search).toBeFocused();
		for (let step = 0; step < 5; step++) await page.keyboard.press("ArrowDown");
		await expect(codex).toHaveClass(/is-key/);
		await expect(search).toHaveAttribute("aria-activedescendant", await codex.getAttribute("id"));
		await page.keyboard.press("Enter");
		await expect(codex).toBeVisible();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await expect(picker).toHaveText("GPT-5.5 mini");
	});

	test("the picker that shows its icon alone is named, and says what it holds", async ({ page }) => {
		const picker = page.getByRole("combobox", { name: "Model of the chat" });
		await picker.hover();
		await expect(page.getByRole("tooltip")).toHaveText("Model of the chat: Claude Opus 5.5");
		await picker.click();
		await options(page, { name: "GPT-5.5 mini" }).click();
		await page.mouse.move(0, 0);
		await picker.hover();
		await expect(page.getByRole("tooltip")).toHaveText("Model of the chat: GPT-5.5 mini");
	});
});

test.describe("options of a field", () => {
	const message = (page) => page.getByRole("textbox", { name: "Message" });
	const sent = (page) => page.getByTestId("sent");

	test("leave the focus in the field, and tell which one is highlighted", async ({ page }) => {
		await message(page).pressSequentially("/");
		await expect(options(page)).toHaveCount(4);
		await expect(message(page)).toBeFocused();
		const highlighted = () =>
			message(page).evaluate((field) => {
				const id = field.getAttribute("aria-activedescendant");
				return document.getElementById(id)?.dataset.value;
			});
		expect(await highlighted()).toBe("/model");
		await page.keyboard.press("ArrowUp");
		expect(await highlighted()).toBe("/review");
		await page.keyboard.press("ArrowDown");
		expect(await highlighted()).toBe("/model");
		await page.keyboard.press("ArrowDown");
		expect(await highlighted()).toBe("/compact");
		// What is typed next starts again from the first one.
		await page.keyboard.type("c");
		await expect(options(page)).toHaveCount(2);
		expect(await highlighted()).toBe("/compact");
		await page.keyboard.type("x");
		await expect(page.getByRole("listbox")).toHaveCount(0);
		await expect(message(page)).not.toHaveAttribute("aria-activedescendant");
		await expect(message(page)).not.toHaveAttribute("aria-controls");
	});

	test("Tab completes, Enter runs, and neither sends the text", async ({ page }) => {
		await message(page).pressSequentially("/co");
		await page.keyboard.press("Tab");
		await expect(message(page)).toHaveValue("/compact ");
		await expect(message(page)).toBeFocused();
		await expect(sent(page)).toHaveText("");
		await message(page).fill("");
		await message(page).pressSequentially("/cl");
		await page.keyboard.press("Enter");
		await expect(sent(page)).toHaveText("/clear");
		await expect(message(page)).toHaveValue("");
	});

	test("a click completes and keeps the focus in the field", async ({ page }) => {
		await message(page).pressSequentially("/");
		await options(page, { name: /^\/review/ }).click();
		await expect(message(page)).toHaveValue("/review ");
		await expect(message(page)).toBeFocused();
	});

	test("without preselect, Enter sends what was typed until an arrow picks", async ({ page }) => {
		await message(page).pressSequentially("/model ");
		await expect(options(page)).toHaveCount(3);
		await expect(page.locator("[role=option].is-active")).toHaveCount(0);
		await page.keyboard.press("Enter");
		await expect(sent(page)).toHaveText("/model");
		await message(page).pressSequentially("/model ");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await expect(message(page)).toHaveValue("/model opus");
	});

	test("without preselect, Tab completes with the first one", async ({ page }) => {
		await message(page).pressSequentially("/model so");
		await expect(options(page)).toHaveText(["/model sonnet"]);
		await page.keyboard.press("Tab");
		await expect(message(page)).toHaveValue("/model sonnet");
		await expect(message(page)).toBeFocused();
		// The list is closed: Tab leaves the field again.
		await page.keyboard.press("Tab");
		await expect(message(page)).not.toBeFocused();
	});

	test("the mouse does not choose what Enter does", async ({ page }) => {
		const pass = async (name) => {
			const { x, y, width, height } = await options(page, { name }).boundingBox();
			await page.mouse.move(x + width / 2, y + height / 2);
			await page.mouse.move(x + width / 2 + 1, y + height / 2);
		};
		await message(page).pressSequentially("/model ");
		await pass(/sonnet/);
		await page.keyboard.press("Enter");
		await expect(sent(page)).toHaveText("/model");
		await expect(message(page)).toHaveValue("");
		await message(page).pressSequentially("/c");
		await pass(/^\/clear/);
		await expect(options(page, { name: /^\/compact/ })).toHaveClass(/is-active/);
		await page.keyboard.press("Enter");
		await expect(sent(page)).toHaveText("/compact");
	});

	test("Escape closes them and nothing else; Shift+Enter is for the text", async ({ page }) => {
		await message(page).pressSequentially("/");
		await page.keyboard.press("Shift+Enter");
		await expect(message(page)).toHaveValue("/\n");
		await message(page).fill("/");
		await expect(page.getByRole("listbox")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("listbox")).toHaveCount(0);
		await expect(message(page)).toBeFocused();
		await expect(message(page)).toHaveValue("/");
	});

	test("close when the field loses the focus", async ({ page }) => {
		await message(page).pressSequentially("/");
		await expect(page.getByRole("listbox")).toBeVisible();
		await page.mouse.click(5, 5);
		await expect(page.getByRole("listbox")).toHaveCount(0);
	});

	test("open above a field at the bottom of the window, as wide as it", async ({ page }) => {
		await message(page).evaluate((field) => field.scrollIntoView({ block: "end" }));
		await message(page).pressSequentially("/");
		const field = await message(page).boundingBox();
		const list = await page.locator(".an-field-options").boundingBox();
		expect(list.y + list.height).toBeLessThanOrEqual(field.y);
		expect(Math.round(list.width)).toBe(Math.round(field.width));
	});

	test("follow the field when something comes above it", async ({ page }) => {
		await message(page).pressSequentially("/");
		const gap = async () => {
			const field = await message(page).boundingBox();
			const list = await page.locator(".an-field-options").boundingBox();
			return list.y > field.y ? list.y - field.y - field.height : field.y - list.y - list.height;
		};
		const before = await message(page).boundingBox();
		expect(Math.round(await gap())).toBe(4);
		await message(page).evaluate((field) => {
			const banner = document.createElement("div");
			banner.style.height = "60px";
			field.closest(".g-show").before(banner);
		});
		expect((await message(page).boundingBox()).y).toBeGreaterThan(before.y + 50);
		await expect.poll(async () => Math.round(await gap())).toBe(4);
	});
});

test("a native list with nothing to pick shows its placeholder", async ({ page }) => {
	const device = page.getByRole("combobox", { name: "Device" });
	await expect(device.locator("option:checked")).toHaveText("No running device");
});

test("suggestions come with any other text", async ({ page }) => {
	const language = page.getByRole("combobox", { name: "Language" });
	await language.fill("pt-BR");
	await expect(language).toHaveValue("pt-BR");
	const values = await language.evaluate((input) => [...input.list.options].map((option) => option.value));
	expect(values).toEqual(["en", "fr", "zh"]);
});

test.describe("on a phone", () => {
	test.use(SCREENS[390]);

	test("the options of a field stay beside it, with room for a finger", async ({ page }) => {
		const message = page.getByRole("textbox", { name: "Message" });
		await message.tap();
		await message.pressSequentially("/");
		const row = await options(page).first().boundingBox();
		expect(row.height).toBeGreaterThanOrEqual(44);
		await options(page, { name: /^\/model/ }).tap();
		await expect(message).toHaveValue("/model ");
		await expect(message).toBeFocused();
	});
});
