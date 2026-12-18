// Screenshots of the whole gallery for a person to review: dark and light, at
// 1280 and 390 px. Nothing is compared: the checks are in layout.spec.js and keyboard.spec.js.

const { test } = require("@playwright/test");
const { FAMILIES, OVERLAYS, openGallery, SCREENS, THEMES } = require("./helpers");

const DIR = "gallery-shots";

for (const theme of THEMES) {
	for (const [screenName, screen] of Object.entries(SCREENS)) {
		test.describe(`${theme} ${screenName}`, () => {
			test.use(screen);

			for (const family of FAMILIES) {
				test(`${family} page`, async ({ page }) => {
					await openGallery(page, family, theme);
					await page.screenshot({ path: `${DIR}/${theme}-${screenName}-${family}.png`, fullPage: true });
				});
			}

			for (const [name, open] of Object.entries(OVERLAYS)) {
				test(`${name} open`, async ({ page }) => {
					await open(page, theme);
					await page.screenshot({ path: `${DIR}/${theme}-${screenName}-open-${name}.png` });
				});
			}
		});
	}
}
