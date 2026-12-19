const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { mockRpcs, MODELS } = require("../account-mocks");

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
		const trash = page.getByRole("button", { name: "Delete", exact: true });
		await trash.click();

		const question = page.getByRole("alertdialog", { name: 'Delete webhook "Deploys"?', exact: true });
		await expect(question.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
		await expect(question).toContainText("This removes all delivery records.");

		await page.keyboard.press("Escape");
		await expect(question).toHaveCount(0);
		await expect(trash).toBeFocused();
		expect(rpc.params("webhooks.delete")).toEqual([]);

		await trash.click();
		await question.getByRole("button", { name: "Delete", exact: true }).click();
		await expect(question).toHaveCount(0);
		await expect.poll(() => rpc.params("webhooks.delete")).toEqual([{ id: 7 }]);
		expect(pageErrors).toEqual([]);
	});

	test("going back to another page answers no", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		const rpc = await openWebhooks(page);
		await page
			.getByRole("link", { name: "Crons", exact: true })
			.or(page.getByRole("button", { name: "Crons", exact: true }))
			.click();
		await expect(page).toHaveURL(/\/settings\/crons$/);
		await page.goBack();
		await page.getByRole("button", { name: "Delete", exact: true }).click();
		await expect(page.getByRole("alertdialog")).toBeVisible();
		await page.goForward();
		await expect(page).toHaveURL(/\/settings\/crons$/);
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		expect(rpc.params("webhooks.delete")).toEqual([]);
		expect(pageErrors).toEqual([]);
	});

	test("Escape in the model list of a form closes the list, then the form", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await openWebhooks(page);
		await page.evaluate((models) => window.__antre_stores.modelStore.setAll(models), MODELS);
		await page.getByRole("button", { name: "+ Create webhook", exact: true }).click();

		const form = page.getByRole("dialog", { name: "Create webhook", exact: true });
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
		await page.getByRole("button", { name: "+ Create webhook", exact: true }).click();
		const form = page.getByRole("dialog", { name: "Create webhook", exact: true });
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
});
