// What a person notices first: controls that do not line up, oval round
// buttons, text out of the screen, controls too small for a finger.

const { expect, test } = require("@playwright/test");
const { expectReadableControls } = require("../contrast");
const { FAMILIES, OVERLAYS, openGallery, SCREENS, THEMES } = require("./helpers");

const CONTROLS =
	".an-btn:not(.an-btn--link, .an-btn--block), .an-input:not(textarea, .an-input--tags), .an-chip, .an-select, .an-segment, .an-tabs";

/** Controls of one group whose heights differ, and icon buttons that are not square. */
function misshapen(selector) {
	const found = [];
	const box = (element) => element.getBoundingClientRect();
	const about = (element) => `${element.className} "${(element.ariaLabel || element.textContent || "").slice(0, 30)}"`;
	for (const group of document.querySelectorAll("[data-same-height], .an-actions, .an-modal__foot, .an-toast")) {
		const controls = [...group.querySelectorAll(selector)].filter((element) => box(element).height > 0);
		const single = controls.filter((element) => !element.matches(".an-input .an-btn") && box(element).height <= 50);
		const heights = new Set(single.map((element) => Math.round(box(element).height)));
		if (heights.size > 1) found.push(`${[...heights].join(" and ")} px in one row: ${single.map(about).join(", ")}`);
	}
	for (const element of document.querySelectorAll(".an-btn--icon, .an-check, .an-radio, .an-avatar")) {
		const { width, height } = box(element);
		if (Math.abs(width - height) > 0.5) found.push(`not square, ${width} x ${height}: ${about(element)}`);
	}
	for (const element of document.querySelectorAll(".an-switch")) {
		const { width, height } = box(element);
		if (width !== 36 || height !== 20) found.push(`switch of ${width} x ${height}`);
	}
	return found;
}

/** Elements past the right edge, except inside something that scrolls on purpose. */
function overflowing() {
	const scrolls = (element) => {
		for (let node = element.parentElement; node; node = node.parentElement) {
			if (["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(node).overflowX)) return true;
		}
		return false;
	};
	const found = [...document.body.querySelectorAll("*")]
		.filter((element) => element.getBoundingClientRect().right > window.innerWidth + 0.5 && !scrolls(element))
		.map((element) => `${element.tagName} ${element.className}`);
	if (document.documentElement.scrollWidth > window.innerWidth) found.push("the page scrolls sideways");
	return found;
}

/** Controls that miss a finger 21 px above or below their middle. */
function tooSmall() {
	const found = [];
	const controls = document.querySelectorAll(
		"button, a.an-btn, input, select, summary, [role=combobox], [role=option]",
	);
	for (const control of controls) {
		// Links in a text take the size of their line, a small field of the browser reaches no further than its box,
		// the crosses of chips share the space between them, and a click anywhere in a box of tags reaches its field.
		const free =
			":disabled, .sr-only, .an-btn--link, .an-input--sm:not(button), .an-input--sm *, .an-chip__remove, .an-input--tags *";
		if (control.matches(free)) continue;
		control.scrollIntoView({ block: "center" });
		const { left, top, width, height } = control.getBoundingClientRect();
		if (width === 0) continue;
		const owner = control.closest("label, .an-input, .an-segment") ?? control;
		for (const shift of [-21, 21]) {
			const hit = document.elementFromPoint(left + width / 2, top + height / 2 + shift);
			if (hit && owner.contains(hit)) continue;
			found.push(
				`${control.className || control.type} "${(control.ariaLabel || control.textContent || "").slice(0, 30)}"`,
			);
			break;
		}
	}
	return found;
}

function duplicateIds() {
	const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
	return ids.filter((id, index) => ids.indexOf(id) !== index);
}

for (const [screenName, screen] of Object.entries(SCREENS)) {
	test.describe(`${screenName} px`, () => {
		test.use(screen);

		for (const family of FAMILIES) {
			test(`${family}: same heights, square buttons, nothing cut`, async ({ page }) => {
				const errors = [];
				page.on("pageerror", (error) => errors.push(error.message));
				await openGallery(page, family);
				expect(await page.evaluate(misshapen, CONTROLS)).toEqual([]);
				expect(await page.evaluate(overflowing)).toEqual([]);
				expect(await page.evaluate(duplicateIds)).toEqual([]);
				expect(errors).toEqual([]);
			});
		}
	});
}

test("short choices stay on one line on a phone", async ({ browser }) => {
	const context = await browser.newContext(SCREENS[390]);
	const page = await context.newPage();
	await openGallery(page, "choices");
	const cards = page.getByRole("radiogroup", { name: "Look" }).getByRole("radio");
	const boxes = await cards.evaluateAll((all) =>
		all.map((card) => ({ top: card.offsetTop, width: card.offsetWidth, cut: card.scrollWidth > card.clientWidth })),
	);
	expect(new Set(boxes.map((box) => box.top)).size).toBe(1);
	expect(new Set(boxes.map((box) => box.width)).size).toBe(1);
	expect(boxes.filter((box) => box.cut)).toEqual([]);
	await context.close();
});

test.describe("touch", () => {
	test.use(SCREENS[390]);

	for (const family of FAMILIES) {
		test(`${family}: a finger reaches every control, fields do not zoom`, async ({ page }) => {
			await openGallery(page, family);
			expect(await page.evaluate(tooSmall)).toEqual([]);
			const small = await page.evaluate(() =>
				[
					...document.querySelectorAll(
						"input:not([type=checkbox], [type=radio], [type=range], [type=file]), select, textarea",
					),
				]
					.filter((field) => Number.parseFloat(getComputedStyle(field).fontSize) < 16)
					.map((field) => field.id),
			);
			expect(small).toEqual([]);
		});
	}
});

for (const theme of THEMES) {
	test.describe(`${theme} theme`, () => {
		for (const family of FAMILIES) {
			test(`${family}: readable, every control has a name`, async ({ page }) => {
				await openGallery(page, family, theme);
				await expectReadableControls(page, `${family}, ${theme}`);
				for (const control of await page
					.locator("button, a[href], input:not([hidden]), select, textarea, [role=combobox]")
					.all()) {
					await expect.soft(control).toHaveAccessibleName(/\S/);
				}
			});
		}

		for (const [name, open] of Object.entries(OVERLAYS)) {
			test(`${name} open: readable`, async ({ page }) => {
				await open(page, theme);
				await expectReadableControls(page, `${name}, ${theme}`);
			});
		}
	});
}
