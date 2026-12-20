const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs, MODELS } = require("../account-mocks");
const { chooseRowAction } = require("../row-menu");

const WEBHOOK = {
	id: 7,
	name: "Deploys",
	publicId: "wh_7",
	enabled: true,
	authMode: "none",
	sessionMode: "per_delivery",
	sourceProfile: "generic",
	deliveryCount: 0,
};

async function openWebhooks(page) {
	const rpc = await mockRpcs(page, { "webhooks.list": [WEBHOOK], "webhooks.delete": { ok: true } });
	await navigateAndWait(page, "/settings/webhooks");
	await waitForWsConnected(page);
	return rpc;
}

function showToast(page, message, type, options = {}) {
	return page.evaluate(
		([text, kind, opts]) => window.__antre_modules.ui.showToast(text, kind, opts),
		[message, type, options],
	);
}

function toast(page, message) {
	return page.getByTestId("toast").filter({ hasText: message });
}

test.describe("questions", () => {
	test("a question starts on Cancel, and Escape answers no and gives the focus back", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openWebhooks(page);
		await chooseRowAction(page, "Deploys", "Delete");

		const question = page.getByRole("alertdialog", { name: "Delete the webhook “Deploys”?", exact: true });
		await expect(question.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
		await expect(question).toContainText("The sessions that it started are kept.");

		await page.keyboard.press("Escape");
		await expect(question).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Actions for Deploys", exact: true })).toBeFocused();
		expect(rpc.params("webhooks.delete")).toEqual([]);

		await chooseRowAction(page, "Deploys", "Delete");
		await question.getByRole("button", { name: "Delete the webhook", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect.poll(() => rpc.params("webhooks.delete")).toEqual([{ id: 7 }]);
		expect(pageErrors).toEqual([]);
	});

	test("a form asks before it closes with unsaved changes, and only then", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openWebhooks(page);
		const form = page.getByRole("dialog", { name: "Edit the webhook", exact: true });
		const question = page.getByRole("alertdialog", { name: "Close without saving?", exact: true });
		const name = form.getByRole("textbox", { name: "Name", exact: true });

		await chooseRowAction(page, "Deploys", "Edit");
		await name.click();
		await page.keyboard.press("Escape");
		await expect(form).toHaveCount(0);

		await chooseRowAction(page, "Deploys", "Edit");
		await name.fill("");
		await name.pressSequentially("Releases");
		await page.keyboard.press("Escape");
		await question.getByRole("button", { name: "Keep editing", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect(name).toHaveValue("Releases");

		await form.getByRole("button", { name: "Close", exact: true }).click();
		await question.getByRole("button", { name: "Close without saving", exact: true }).click();
		await expect(form).toHaveCount(0);

		await chooseRowAction(page, "Deploys", "Edit");
		await expect(name).toHaveValue("Deploys");
		await name.pressSequentially("2");
		await form.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(form).toHaveCount(0);
		await expect(question).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("going back to another page answers no", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openWebhooks(page);
		await page.getByRole("link", { name: "Cron jobs", exact: true }).click();
		await expect(page).toHaveURL(/\/settings\/crons$/);
		await page.goBack();
		await chooseRowAction(page, "Deploys", "Delete");
		await expect(page.getByRole("alertdialog")).toBeVisible();
		await page.goForward();
		await expect(page).toHaveURL(/\/settings\/crons$/);
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		expect(rpc.params("webhooks.delete")).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("opening another page with the command palette answers no", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openWebhooks(page);
		await chooseRowAction(page, "Deploys", "Delete");
		await expect(page.getByRole("alertdialog")).toBeVisible();
		await page.keyboard.press("Control+k");
		await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("crons");
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/\/settings\/crons$/);
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		expect(rpc.params("webhooks.delete")).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("Escape in the model list of a form closes the list, then the form", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openWebhooks(page);
		await page.evaluate((models) => window.__antre_stores.modelStore.setAll(models), MODELS);
		await page.getByRole("button", { name: "Create a webhook", exact: true }).click();

		const form = page.getByRole("dialog", { name: "New webhook", exact: true });
		const model = form.getByRole("combobox", { name: "Model", exact: true });
		await expect(model).toContainText("Default: Kimi K3");
		await model.click();
		const list = page.getByRole("listbox");
		await expect(list.getByRole("option", { name: /^GLM 5\.3/ })).toContainText("zai-code");

		await page.keyboard.press("Escape");
		await expect(list).toHaveCount(0);
		await expect(form).toBeVisible();
		await expect(model).toBeFocused();

		await page.keyboard.press("Escape");
		await expect(form).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("Enter in a text field of a form that has no default button does nothing", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openWebhooks(page);
		await page.getByRole("button", { name: "Create a webhook", exact: true }).click();
		const form = page.getByRole("dialog", { name: "New webhook", exact: true });
		await form.getByRole("textbox").first().press("Enter");
		await expect(form).toBeVisible();
		expect(rpc.params("webhooks.create")).toEqual([]);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("toasts", () => {
	test("a toast leaves by itself, but waits while it is pointed at or focused", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		await page.clock.install();

		await showToast(page, "Saved", "success");
		await expect(toast(page, "Saved")).toBeVisible();
		await toast(page, "Saved").hover();
		await page.clock.runFor(20_000);
		await expect(toast(page, "Saved")).toBeVisible();
		await page.mouse.move(5, 5);
		await page.clock.runFor(4_000);
		await expect(toast(page, "Saved")).toHaveCount(0);

		await showToast(page, "Sent", "info");
		await toast(page, "Sent").getByRole("button", { name: "Dismiss", exact: true }).focus();
		await page.clock.runFor(20_000);
		await expect(toast(page, "Sent")).toBeVisible();
		await page.keyboard.press("Enter");
		await expect(toast(page, "Sent")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	test("an error interrupts a screen reader, the rest waits its turn", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		const region = page.locator("#hostsRoot [aria-live='polite']");
		await expect(region).toHaveCount(1);

		await showToast(page, "Key copied", "success");
		await showToast(page, "Could not save", "error");
		await expect(region.getByRole("alert")).toHaveText("Could not save");
		await expect(toast(page, "Key copied")).not.toHaveAttribute("role", /./);

		await showToast(page, "Could not save", "error");
		await expect(page.getByTestId("toast")).toHaveCount(2);
		expect(pageErrors).toEqual([]);
	});

	test("the button of a toast acts once and closes it", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		await page.evaluate(() => {
			window.__undone = 0;
			const action = { label: "Undo", onClick: () => (window.__undone += 1) };
			window.__antre_modules.ui.showToast("Chat archived", "info", { action });
		});
		await toast(page, "Chat archived").getByRole("button", { name: "Undo", exact: true }).click();
		await expect(toast(page, "Chat archived")).toHaveCount(0);
		expect(await page.evaluate(() => window.__undone)).toBe(1);
		expect(pageErrors).toEqual([]);
	});

	test("what waits for an undo is done once its toast is gone", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		await page.clock.install();
		const events = () => page.evaluate(() => window.__events.splice(0));
		const show = (message) =>
			page.evaluate((text) => {
				window.__events ||= [];
				const action = {
					label: "Undo",
					onClick: () => window.__events.push(`undo ${text}`),
					onUnused: () => window.__events.push(`done ${text}`),
				};
				window.__antre_modules.ui.showToast(text, "info", { action });
			}, message);

		await show("first");
		await toast(page, "first").hover();
		await page.clock.runFor(20_000);
		expect(await events()).toEqual([]);
		await page.mouse.move(5, 5);
		await page.clock.runFor(4_000);
		await expect(toast(page, "first")).toHaveCount(0);
		expect(await events()).toEqual(["done first"]);

		await show("second");
		await toast(page, "second").getByRole("button", { name: "Dismiss", exact: true }).click();
		expect(await events()).toEqual(["done second"]);

		await show("third");
		await toast(page, "third").getByRole("button", { name: "Undo", exact: true }).click();
		await page.mouse.move(5, 5);
		await page.clock.runFor(20_000);
		expect(await events()).toEqual(["undo third"]);
		expect(pageErrors).toEqual([]);
	});

	test("an undo is not lost to the next toasts", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/settings/profile");
		await page.evaluate(() => {
			window.__undone = [];
			for (const [index, name] of ["Draft", "Draft", "One", "Two", "Three"].entries()) {
				const action = { label: "Undo", onClick: () => window.__undone.push(index), onUnused: () => undefined };
				window.__antre_modules.ui.showToast(`${name} deleted`, "info", { action, durationMs: 60_000 });
			}
		});
		await expect(toast(page, "Draft deleted")).toHaveCount(2);
		for (const message of ["Saved", "Copied"]) await showToast(page, message, "success");
		await expect(toast(page, "Copied")).toBeVisible();
		await expect(toast(page, "Saved")).toHaveCount(0);

		const undo = page.getByRole("button", { name: "Undo", exact: true });
		await expect(undo).toHaveCount(5);
		for (let left = 5; left > 0; left--) {
			await undo.first().click();
			await expect(undo).toHaveCount(left - 1);
		}
		expect(await page.evaluate(() => window.__undone)).toEqual([0, 1, 2, 3, 4]);
		expect(pageErrors).toEqual([]);
	});
});

test.describe("toasts on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test("several toasts stay above the composer, whatever its height", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, "/chats/main");
		await waitForWsConnected(page);
		for (const message of ["First", "Second", "Third"]) await showToast(page, message, "info", { durationMs: 60_000 });
		await expect(page.getByTestId("toast")).toHaveCount(3);

		const gap = async () => {
			const composer = await page.locator(".chat-input-row").boundingBox();
			const lowest = await toast(page, "Third").boundingBox();
			return composer.y - (lowest.y + lowest.height);
		};
		await expect.poll(gap).toBeGreaterThanOrEqual(0);
		await page.locator("#chatInput").fill("one\ntwo\nthree\nfour\nfive\nsix");
		await expect.poll(gap).toBeGreaterThanOrEqual(0);
		expect(pageErrors).toEqual([]);
	});

	test("a toast stays clear of a question and of a menu, which come from the bottom", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openWebhooks(page);
		await showToast(page, "Change applied", "success", { durationMs: 60_000 });
		const shown = toast(page, "Change applied");
		const below = async () => (await shown.boundingBox()).y;
		await expect.poll(below).toBeGreaterThan(600);
		const isClearOf = async (sheet) => {
			await expect(sheet).toBeVisible();
			const [top, message] = [await sheet.boundingBox(), await shown.boundingBox()];
			expect(message.y).toBeGreaterThan(0);
			expect(message.y + message.height).toBeLessThanOrEqual(top.y);
		};

		await page.getByRole("button", { name: "Actions for Deploys", exact: true }).click();
		await isClearOf(page.getByRole("menu"));
		await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		const question = page.getByRole("alertdialog");
		await isClearOf(question);
		await question.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect.poll(below).toBeGreaterThan(600);
		expect(pageErrors).toEqual([]);
	});
});
