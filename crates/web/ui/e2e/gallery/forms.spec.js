// What a form needs around its fields: the focus, other texts, the outcome in sight.

const { expect, test } = require("@playwright/test");
const { openGallery, OVERLAYS, SCREENS } = require("./helpers");

const box = (locator) => locator.boundingBox();

test("a list can take any other text, and keeps the one in use in sight", async ({ page }) => {
	await openGallery(page, "fields");
	const voice = page.getByRole("combobox", { name: "Voice", exact: true });
	await expect(voice).toContainText("my-cloned-voice");
	await voice.click();
	const options = page.getByRole("listbox").getByRole("option");
	await expect(options.first()).toContainText("my-cloned-voice");
	await page.keyboard.type("nova-2");
	await expect(options).toHaveText(["Use “nova-2”"]);
	await page.keyboard.press("Enter");
	await expect(voice).toContainText("nova-2");
	await expect(voice).toBeFocused();

	await voice.click();
	await page.keyboard.type("Alloy");
	await expect(options).toHaveText(["Alloy"]);
});

test("a choice that is missing says it, and its title can stand on the line of the options", async ({ page }) => {
	await openGallery(page, "choices");
	const environment = page.getByRole("group", { name: "Environment", exact: true });
	await expect(environment).toHaveAccessibleDescription("Choose where to deploy.");
	await expect(environment).toHaveAttribute("aria-invalid", "true");
	await expect(environment.getByRole("radio", { name: "Test", exact: true })).toHaveAttribute("required");
	const scope = page.getByRole("group", { name: "Applies to", exact: true });
	const [title, option] = [scope.getByText("Applies to", { exact: true }), scope.getByText("This exact command")];
	const [first, second] = [await box(title), await box(option)];
	expect(Math.abs(first.y + first.height / 2 - second.y - second.height / 2)).toBeLessThan(3);
	expect(second.x).toBeGreaterThan(first.x + first.width);
});

for (const [name, size] of Object.entries(SCREENS)) {
	test.describe(`a docked card, ${name}`, () => {
		test.use(size);

		test("keeps its buttons in view, and never over its title", async ({ page }) => {
			await openGallery(page, "content");
			const docked = page.getByTestId("docked");
			await docked.scrollIntoViewIfNeeded();
			const frame = await box(docked);
			const inFrame = async (locator) => {
				const part = await box(locator);
				return part.y >= frame.y - 1 && part.y + part.height <= frame.y + frame.height + 1;
			};
			const allow = docked.getByRole("button", { name: "Allow once", exact: true });
			const title = docked.getByRole("heading", { name: "The agent asks to run a command" });
			for (const part of [title, allow, docked.getByRole("button", { name: "Deny", exact: true })]) {
				expect(await inFrame(part)).toBe(true);
			}
			const choice = await box(docked.getByRole("combobox", { name: "Always allow", exact: true }));
			expect(choice.y + choice.height).toBeLessThanOrEqual((await box(allow)).y);
			const head = await box(title);
			expect(head.y + head.height).toBeLessThanOrEqual(choice.y);

			await docked.evaluate((element) => element.scrollTo(0, element.scrollHeight));
			expect(await inFrame(allow)).toBe(true);
			const end = await box(docked.getByRole("group", { name: "Command", exact: true }));
			const options = await box(docked.getByRole("combobox", { name: "Always allow", exact: true }));
			expect(end.y + end.height).toBeLessThanOrEqual(options.y);
		});

		test("says in view why an answer was refused, on a line of its own", async ({ page }) => {
			await openGallery(page, "content");
			const docked = page.getByTestId("docked");
			const allow = docked.getByRole("button", { name: "Allow once", exact: true });
			await allow.click();
			const why = docked.getByRole("alert");
			await expect(why).toHaveText(/^Could not send your answer: /);
			const [frame, said, button] = [await box(docked), await box(why), await box(allow)];
			expect(said.y).toBeGreaterThanOrEqual(frame.y);
			expect(said.y + said.height).toBeLessThanOrEqual(button.y);
			expect(said.height).toBeLessThanOrEqual(72);
			expect(said.width).toBeGreaterThan(frame.width * 0.8);
		});
	});
}

test("the field of a form that opens takes the focus each time, and a ref brings back to it", async ({ page }) => {
	await openGallery(page, "fields");
	const open = page.getByRole("button", { name: "Add a note" });
	const note = page.getByRole("textbox", { name: "Note", exact: true });
	for (const _time of ["first", "second"]) {
		await open.click();
		await expect(note).toBeFocused();
		await open.click();
		await expect(note).toHaveCount(0);
	}
	await open.click();
	await open.focus();
	await page.getByRole("button", { name: "Go to the note" }).click();
	await expect(note).toBeFocused();
});

test("every field can take the focus when its form opens", async ({ page }) => {
	await openGallery(page, "fields");
	const form = page.getByRole("combobox", { name: "Form to open", exact: true });
	const kinds = (await form.locator("option").allTextContents()).filter((kind) => kind !== "none");
	expect(kinds.length).toBeGreaterThan(10);
	for (const kind of kinds) {
		await form.selectOption(kind);
		await expect(page.getByTestId("opened").locator(":focus"), kind).toHaveCount(1);
	}
});

test("an emoji that is not picked yet shows what its button opens", async ({ page }) => {
	await openGallery(page, "fields");
	const badge = page.getByRole("button", { name: /^Badge/ });
	await expect(badge.locator(".an-i").first()).toHaveClass(/an-i-smile/);
	await expect(page.getByRole("button", { name: /^Mascot/ })).toContainText("🐾");
});

for (const width of [1280, 390]) {
	test.describe(`at ${width} px`, () => {
		test.use(SCREENS[width]);

		test("the outcome of a dialog is in its foot, whatever part of the form is in sight", async ({ page }) => {
			await OVERLAYS["dialog-long"](page, "dark");
			const dialog = page.getByRole("dialog");
			const message = dialog.getByRole("alert");
			await expect(message).toBeInViewport();
			await expect(message).toContainText("The channel was not saved.");
			const [text, why, save] = [
				await box(message),
				await box(message.getByText("The token was revoked.")),
				await box(dialog.getByRole("button", { name: "Save the channel" })),
			];
			expect(why.y, "the reason is on a line of its own").toBeGreaterThan(text.y + 10);
			if (width === 390) expect(text.y + text.height).toBeLessThanOrEqual(save.y);
			else expect(text.x + text.width).toBeLessThanOrEqual(save.x);
		});

		test("the boxes of one question stay close to each other", async ({ page }) => {
			await openGallery(page, "fields");
			const boxes = page.getByTestId("boxes").locator(".an-option");
			const [first, second, third] = [await box(boxes.nth(0)), await box(boxes.nth(1)), await box(boxes.nth(2))];
			const gap = width === 390 ? 0 : 8;
			expect(second.y - (first.y + first.height)).toBeCloseTo(gap, 0);
			expect(third.y - (second.y + second.height)).toBeCloseTo(gap, 0);
			if (width === 390) expect(first.height).toBeGreaterThanOrEqual(44);
		});
	});
}

for (const [name, viewport] of [
	["held sideways", { width: 844, height: 390 }],
	["upright", { width: 390, height: 844 }],
]) {
	test(`a long refusal leaves the form in sight on a phone ${name}`, async ({ browser }) => {
		const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
		const page = await context.newPage();
		await openGallery(page, "cases");
		await page.getByRole("button", { name: "Connect Matrix", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Connect Matrix" });
		const connect = dialog.getByRole("button", { name: "Connect", exact: true });
		await connect.click();
		const message = dialog.getByRole("alert");
		await expect(message).toContainText("M_FORBIDDEN");

		const [frame, foot] = [await box(dialog), await box(connect)];
		expect(foot.y + foot.height, "the buttons are whole").toBeLessThan(frame.y + frame.height);
		const account = dialog.getByRole("textbox", { name: "Account" });
		await account.scrollIntoViewIfNeeded();
		await expect(account).toBeInViewport({ ratio: 1 });
		expect((await box(account)).y + (await box(account)).height).toBeLessThanOrEqual((await box(message)).y);

		const end = () =>
			message.evaluate((element) => {
				const range = document.createRange();
				range.selectNodeContents(element.lastElementChild);
				return [...range.getClientRects()].at(-1).bottom <= element.getBoundingClientRect().bottom + 1;
			});
		expect(await end()).toBe(false);
		await message.evaluate((element) => element.scrollTo(0, element.scrollHeight));
		expect(await end()).toBe(true);
		await context.close();
	});
}

test("a save that fails says so in its form, or in a toast once the form has left the page", async ({ page }) => {
	await openGallery(page, "actions");
	const save = page.getByRole("button", { name: "Save the memory", exact: true });
	const alert = page.getByRole("alert").filter({ hasText: "The disk is full." });
	await save.click();
	await expect(alert).toHaveText("The disk is full.");

	await save.click();
	await page.getByRole("button", { name: "Leave the form", exact: true }).click();
	await expect(save).toHaveCount(0);
	await expect(alert).toHaveText(/^Memory: not saved\. The disk is full\./);
});
