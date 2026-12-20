const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

const FAMILIES = ["Geologica", "Atkinson Hyperlegible Next", "Atkinson Hyperlegible Mono"];

/** It has titles, text and code, so it uses the three. */
const PAGE = "/settings/identity";

/** The family of each `@font-face` of the page with its state, sorted. */
function fontStates(page) {
	return page.evaluate(() =>
		[...document.fonts].map((face) => `${face.family.replaceAll('"', "")}: ${face.status}`).sort(),
	);
}

const inState = (status) => FAMILIES.map((family) => `${family}: ${status}`).sort();

test.describe("Fonts of the interface", () => {
	test("come from Antre, and nothing is asked to another server", async ({ page, baseURL }) => {
		const pageErrors = watchPageErrors(page);
		const origins = new Set();
		const fonts = [];
		page.on("request", (request) => {
			if (/^https?:/.test(request.url())) origins.add(new URL(request.url()).origin);
		});
		page.on("response", (response) => {
			if (response.request().resourceType() === "font") fonts.push(response);
		});
		await navigateAndWait(page, PAGE);
		await expect.poll(() => fontStates(page)).toEqual(inState("loaded"));

		expect([...origins]).toEqual([new URL(baseURL).origin]);
		// Once each: a preload whose address or mode differs from the stylesheet would load the file twice.
		expect(fonts.map((response) => new URL(response.url()).pathname.split("/").pop()).sort()).toEqual([
			"atkinson-hyperlegible-mono-latin.woff2",
			"atkinson-hyperlegible-next-latin.woff2",
			"geologica-latin.woff2",
		]);
		for (const response of fonts) {
			expect(response.status()).toBe(200);
			expect(response.headers()["content-type"]).toBe("font/woff2");
		}
		expect(pageErrors).toEqual([]);
	});

	test("draw every French letter themselves", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		await navigateAndWait(page, PAGE);
		await expect.poll(() => fontStates(page)).toEqual(inState("loaded"));

		// A letter the font lacks takes the width of the fallback, so two fallbacks give two widths.
		const missing = await page.evaluate((families) => {
			const context = document.createElement("canvas").getContext("2d");
			const widthOf = (letter, family, fallback) => {
				context.font = `600 200px "${family}", ${fallback}`;
				return context.measureText(letter).width;
			};
			const letters = [..."àâæçéèêëîïôœùûüÿÀÂÆÇÉÈÊËÎÏÔŒÙÛÜ«»’…–—€"];
			const lacks = (letter, family) =>
				widthOf(letter, family, "monospace") !== widthOf(letter, family, "serif") ||
				widthOf(letter, family, "monospace") !== widthOf(letter, family, "sans-serif");
			const control = lacks("漢", families[0]) || lacks("Ж", families[0]);
			return {
				control,
				letters: families.flatMap((family) =>
					letters.filter((letter) => lacks(letter, family)).map((letter) => `${family} ${letter}`),
				),
			};
		}, FAMILIES);
		expect(missing).toEqual({ control: true, letters: [] });
		expect(pageErrors).toEqual([]);
	});

	test("do not move the text when they arrive late", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		let release;
		const held = new Promise((resolve) => {
			release = resolve;
		});
		await page.route("**/*.woff2", async (route) => {
			await held;
			await route.continue();
		});
		await navigateAndWait(page, PAGE);
		await expect(page.getByRole("heading").first()).toBeVisible();
		const boxes = () =>
			page.evaluate(() =>
				[...document.querySelectorAll("h1, h2, h3, label, button, p")].map((element) => {
					const { x, y, width, height } = element.getBoundingClientRect();
					return [x, y, width, height];
				}),
			);
		await expect.poll(() => fontStates(page)).toEqual(inState("loading"));
		const before = await boxes();

		release();
		await expect.poll(() => fontStates(page)).toEqual(inState("loaded"));
		expect(await boxes()).toEqual(before);
		expect(pageErrors).toEqual([]);
	});
});
