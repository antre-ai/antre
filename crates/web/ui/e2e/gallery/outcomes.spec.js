// What comes after an action or a read: see gallery/pages/outcomes.tsx.

const { expect, test } = require("@playwright/test");
const { openGallery } = require("./helpers");

const button = (scope, name) => scope.getByRole("button", { name, exact: true });

test.describe("what failed", () => {
	test("a read is asked for again from its notice, which keeps the focus until it succeeds", async ({ page }) => {
		await openGallery(page, "outcomes");
		const notice = page.getByRole("alert").filter({ hasText: "Could not load the keys" });
		await expect(notice).toContainText("The database is locked.");
		const retry = button(notice, "Retry");
		await retry.focus();
		await page.keyboard.press("Enter");
		await expect(retry).toHaveAttribute("aria-busy", "true");
		await expect(retry).toBeFocused();
		await expect(retry).not.toHaveAttribute("aria-busy", "true");
		await expect(retry).toBeFocused();

		await page.keyboard.press("Enter");
		await expect(notice).toHaveCount(0);
		await expect(page.getByRole("heading", { name: "Keys", exact: true })).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(button(page, "Edit ci-runner")).toBeFocused();
	});

	test("a refused action is said in its row, on the screen, and the row keeps the focus", async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 320 });
		await openGallery(page, "outcomes");
		const remove = button(page, "Remove Build server");
		await remove.evaluate((element) => element.scrollIntoView({ block: "end" }));
		await remove.press("Enter");
		const row = page.getByTestId("devices").getByRole("listitem").filter({ hasText: "Build server" });
		await expect(row.getByRole("alert")).toHaveText("Could not remove Build server: a run uses it");
		await expect(row.getByRole("alert")).toBeInViewport({ ratio: 1 });
		await expect(remove).toBeFocused();
	});
});

test.describe("where the keyboard goes on from", () => {
	test("from a row that goes away, to the next one, else to the one before, else to the title", async ({ page }) => {
		await openGallery(page, "outcomes");
		await button(page, "Remove Laptop").press("Enter");
		await expect(button(page, "Remove Phone")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(button(page, "Remove Build server")).toBeFocused();
		await page.keyboard.press("Enter");
		await page.keyboard.press("Enter");
		await expect(page.getByText("No device is left.", { exact: true })).toBeVisible();
		await expect(page.getByRole("heading", { name: "Devices", exact: true })).toBeFocused();
	});

	test("from a form that closes, to the button that opened it", async ({ page }) => {
		await openGallery(page, "outcomes");
		const add = button(page, "Add a host");
		await add.press("Enter");
		await button(page, "Cancel").press("Enter");
		await expect(add).toBeFocused();
	});

	test("from a panel that closes, to the button that it names, whatever was crossed to reach it", async ({ page }) => {
		await openGallery(page, "outcomes");
		const review = button(page, "Review Board");
		await review.press("Enter");
		await page.keyboard.press("Tab");
		await expect(button(page, "Settings of Board")).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(button(page, "Approve Board")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(button(page, "Approve Board")).toHaveCount(0);
		await expect(review).toBeFocused();
	});

	/** The fields of a list that adds what was typed when it is left: in the page, or in a dialog of that page. */
	async function openSenders(page, place) {
		await openGallery(page, "outcomes");
		if (place === "dialog") await button(page, "Edit the senders").click();
		const inPage = place === "page";
		const fields = inPage ? page.getByTestId("senders") : page.getByRole("dialog", { name: "Senders" });
		const field = (name) => fields.getByRole("textbox", { name, exact: true });
		return {
			name: (text) => fields.getByText(text, { exact: true }),
			operators: field("Operators"),
			token: field("Bot token"),
			title: page.getByRole("heading", { name: inPage ? /^keepFocus and a field/ : "Senders" }),
		};
	}

	for (const place of ["page", "dialog"]) {
		test(`not from the field that the user goes to, when the one that is left draws the ${place}`, async ({ page }) => {
			const { name, operators, token, title } = await openSenders(page, place);
			await operators.click();
			await page.keyboard.type("bob");
			await token.click();
			await page.keyboard.type("secret");
			await expect(token).toHaveValue("secret");
			await expect(name("bob")).toBeVisible();

			await page.keyboard.press("Shift+Tab");
			await expect(operators).toBeFocused();
			await page.keyboard.type("carol");
			await page.keyboard.press("Tab");
			await expect(token).toBeFocused();
			await expect(name("carol")).toBeVisible();

			// A press beside the fields leaves them too: on a phone, the keyboard must not come back.
			await operators.click();
			await page.keyboard.type("dan");
			await title.click();
			await expect(name("dan")).toBeVisible();
			await expect(operators).not.toBeFocused();
		});
	}

	test("from a field that goes away while the user goes to it, back to the one that was left", async ({ page }) => {
		const { operators, token } = await openSenders(page, "dialog");
		await operators.focus();
		await token.evaluate((field) => {
			document.activeElement.addEventListener("blur", () => field.remove(), { once: true });
		});
		await token.click();
		await expect(token).toHaveCount(0);
		await expect(operators).toBeFocused();
	});

	test("nowhere, when the user has already put it elsewhere", async ({ page }) => {
		await openGallery(page, "outcomes");
		const elsewhere = button(page, "Turn all off");
		const remove = button(page, "Remove Laptop");
		await remove.focus();
		await remove.evaluate((element) => {
			element.click();
			[...document.querySelectorAll("button")].find((other) => other.textContent === "Turn all off").focus();
		});
		await expect(remove).toHaveCount(0);
		await expect(elsewhere).toBeFocused();
	});
});

test("a form says each thing that is wrong, and goes to the first, in a part that was closed too", async ({ page }) => {
	await openGallery(page, "outcomes");
	await button(page, "Add a host").press("Enter");
	const form = page.getByRole("form", { name: "Host", exact: true });
	const name = form.getByRole("textbox", { name: "Host name", exact: true });
	const port = form.getByRole("textbox", { name: "Port", exact: true });
	const save = button(form, "Save the host");
	await expect(port).toBeHidden();

	await save.click();
	await expect(name).toBeFocused();
	await expect(name).toHaveAccessibleDescription("Enter a name.");
	await name.fill("taken");
	await expect(name).not.toHaveAttribute("aria-invalid", "true");

	await save.click();
	await expect(port).toBeFocused();
	await expect(port).toHaveAccessibleDescription("Enter a port between 1 and 65535.");
	// The refused value is selected, as with the Tab key.
	await page.keyboard.type("22");
	await expect(port).toHaveValue("22");

	await save.click();
	await expect(form.getByRole("alert")).toHaveText("A host has this name already.");
	await name.fill("box-8");
	await save.click();
	await expect(form).toHaveCount(0);
	await expect(button(page, "Add a host")).toBeFocused();
});
