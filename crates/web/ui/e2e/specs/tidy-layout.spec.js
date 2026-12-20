const { expect, test } = require("../base-test");
const { navigateAndWait, waitForWsConnected, watchPageErrors } = require("../helpers");
const { expectTidyLayout } = require("../layout");
const { SETTINGS_SECTIONS } = require("../settings-sections");

const DEVICES = {
	phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
	desktop: { viewport: { width: 1280, height: 800 } },
};

test("every section of the settings is checked", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await navigateAndWait(page, "/settings/profile");
	const links = page.locator("a[data-sections]");
	await expect(links.first()).toBeVisible();
	const sections = await links.evaluateAll((items) => items.flatMap((item) => item.dataset.sections.split(" ")));
	expect([...new Set(sections)].sort()).toEqual([...SETTINGS_SECTIONS].sort());
	expect(pageErrors).toEqual([]);
});

for (const [device, options] of Object.entries(DEVICES)) {
	test.describe(`Tidy layout (${device})`, () => {
		test.use(options);
		const touch = device === "phone";

		test("the chat, its composer and its menus", async ({ page }) => {
			const pageErrors = watchPageErrors(page);
			await navigateAndWait(page, "/chats/main");
			await waitForWsConnected(page);
			await expectTidyLayout(page, "chat", { touch });
			await page.getByRole("button", { name: /^Session actions: / }).click();
			await expect(page.getByRole("menu")).toBeVisible();
			await expectTidyLayout(page, "session menu", { touch });
			expect(pageErrors).toEqual([]);
		});

		test("settings in French, where the words are longer", async ({ page }) => {
			test.setTimeout(180_000);
			const pageErrors = watchPageErrors(page);
			await page.addInitScript(() => localStorage.setItem("antre-locale", "fr"));
			for (const section of SETTINGS_SECTIONS) {
				await navigateAndWait(page, `/settings/${section}`);
				await expectTidyLayout(page, `settings/${section}`, { touch });
			}
			expect(pageErrors).toEqual([]);
		});
	});
}
