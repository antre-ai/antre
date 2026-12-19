// The blocks of a page keep their text and their buttons on the same lines, on a phone too.

const { expect, test } = require("@playwright/test");
const { openGallery, SCREENS } = require("./helpers");

const box = (locator) => locator.boundingBox();

/** The box of the letters themselves, without the room around them. */
const textBox = (locator) =>
	locator.evaluate((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		const { x, y, width, height } = range.getBoundingClientRect();
		return { x, y, width, height };
	});

test("a page that scrolls keeps its place, a short one fills it", async ({ page }) => {
	await openGallery(page, "content");
	const sizes = (name) =>
		page.getByTestId(name).evaluate((element) => ({
			place: element.parentElement.clientHeight,
			own: element.clientHeight,
			content: element.scrollHeight,
			page: element.firstElementChild.getBoundingClientRect().height,
		}));
	const [long, short] = [await sizes("long-page"), await sizes("short-page")];
	expect(long.own).toBe(long.place);
	expect(long.content).toBeGreaterThan(long.own);
	expect(short.content).toBe(short.own);
	expect(short.page).toBeCloseTo(short.own, 0);
});
