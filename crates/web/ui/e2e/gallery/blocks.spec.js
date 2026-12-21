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

test("a quiet empty state is as large as the text and starts on its line", async ({ page }) => {
	await openGallery(page, "feedback");
	const section = page.getByTestId("empty-section");
	const empty = section.getByText("No device yet.");
	const [title, hint] = [await textBox(empty), await textBox(section.locator(".an-hint"))];
	expect(title.x).toBeCloseTo(hint.x, 0);
	await expect(empty).toHaveCSS("font-size", "14px");
	expect((await box(section.getByRole("button", { name: "Pair a device" }))).x).toBeCloseTo(hint.x, 0);
});

test("a quiet empty state starts on the line of the title of its page", async ({ page }) => {
	await openGallery(page, "feedback");
	const inPage = page.getByTestId("empty-page");
	const [empty, title] = [inPage.getByText("No voice yet."), inPage.getByRole("heading", { name: "Voice" })];
	expect((await textBox(empty)).x).toBeCloseTo((await textBox(title)).x, 0);
});

test("a dot that goes on keeps the colour of its tone", async ({ page }) => {
	await openGallery(page, "content");
	const colour = (name) =>
		page.getByRole("img", { name, exact: true }).evaluate((dot) => getComputedStyle(dot).backgroundColor);
	for (const tone of ["neutral", "ok", "warn", "error", "info", "accent", "agent"]) {
		expect(await colour(`${tone}, live`), tone).toBe(await colour(tone));
	}
	expect(await colour("working")).toBe(await colour("agent"));
});

test("the action of an empty state has the same space, a button or cards", async ({ page }) => {
	await openGallery(page, "feedback");
	const cards = page.getByTestId("empty-cards");
	const cardGap =
		(await box(cards.getByRole("button", { name: "Email" }))).y -
		(await cards.getByText("No connection yet").evaluate((element) => element.getBoundingClientRect().bottom));
	const text = page.getByText("Connect Telegram, Matrix or your email");
	const buttonGap =
		(await box(page.getByRole("button", { name: "Add a channel" }))).y -
		(await text.evaluate((element) => element.getBoundingClientRect().bottom));
	expect(cardGap).toBeCloseTo(buttonGap, 0);
});

test("a flush card draws no second border around a list in a wrapper", async ({ page }) => {
	await openGallery(page, "content");
	await expect(page.getByTestId("flush-wrapped").getByRole("list")).toHaveCSS("border-top-width", "0px");
});

test("a pressed icon button has a ground, as a pressed button", async ({ page }) => {
	await openGallery(page, "actions");
	const ground = (locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);
	const icon = await ground(page.getByRole("button", { name: "Favourite", pressed: true }).first());
	expect(icon).toBe(await ground(page.getByRole("button", { name: "Watching", exact: true })));
	expect(icon).not.toBe("rgba(0, 0, 0, 0)");
});

test("a secret shown once is whole, named, and goes once it was kept", async ({ page }) => {
	await openGallery(page, "feedback");
	const notice = page.getByTestId("secret");
	const code = notice.getByText(/^ak-test/);
	await expect(code).toHaveText(/(0000-?){8}$/);
	expect(await code.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
	await expect(notice.getByRole("button", { name: /^Copy/ })).toBeVisible();
	await notice.getByRole("button", { name: "I have saved the key", exact: true }).click();
	await expect(notice).toHaveCount(0);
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

test("the services have their logos, another one the icon of a chat", async ({ page }) => {
	await openGallery(page, "tokens");
	const logos = page.getByTestId("brand");
	await expect(logos).toHaveCount(9);
	const masks = await logos.locator(".an-i").evaluateAll((icons) =>
		Promise.all(
			icons.map(async (icon) => {
				const url = getComputedStyle(icon).maskImage.slice(5, -2);
				if (url.startsWith("data:")) return "icon";
				return (await fetch(url)).ok ? "logo" : `missing ${url}`;
			}),
		),
	);
	expect(masks).toEqual([...Array(8).fill("logo"), "icon"]);
});

test.describe("on a phone", () => {
	test.use(SCREENS[390]);

	test("the text under a title with a badge takes the whole width of the card", async ({ page }) => {
		await openGallery(page, "content");
		const card = page.getByTestId("card-badge");
		const [title, badge, meta] = [
			await box(card.getByRole("heading")),
			await box(card.locator(".an-badge")),
			await box(card.locator(".an-hint")),
		];
		expect(Math.abs(title.y + title.height / 2 - (badge.y + badge.height / 2))).toBeLessThanOrEqual(2);
		expect(meta.y).toBeGreaterThanOrEqual(title.y + title.height);
		expect(meta.x + meta.width).toBeCloseTo(badge.x + badge.width, 0);
	});

	test("a quiet notice keeps its icon on the first line and its button under its text", async ({ page }) => {
		await openGallery(page, "feedback");
		const notice = page.getByTestId("compact-title");
		const [icon, title, text, button] = [
			await box(notice.locator(".an-i").first()),
			await textBox(notice.getByText("Voice is off")),
			await textBox(notice.getByText("The answer was read by nobody")),
			await box(notice.getByRole("button", { name: "Turn the voice on" })),
		];
		expect(Math.abs(icon.y + icon.height / 2 - (title.y + title.height / 2))).toBeLessThanOrEqual(2);
		expect(button.y).toBeGreaterThanOrEqual(text.y + text.height);
		expect(button.x).toBeCloseTo(text.x, 0);
		// Measured against a notice without a cross: the room above a line of text depends on the fonts of the system.
		const plain = page.getByTestId("compact-plain");
		const plainText = await textBox(plain.getByText("Quota reached. Goes on at 14:00."));
		expect(title.y - (await box(notice)).y, "the cross adds no room above the text").toBeLessThanOrEqual(
			plainText.y - (await box(plain)).y + 1,
		);
	});

	test("the main button stays on the line of a title that leaves it room", async ({ page }) => {
		await openGallery(page, "content");
		const head = (name) =>
			page.locator(".an-page-head").filter({ has: page.getByRole("heading", { name, exact: true }) });
		const lines = async (name, button) => {
			const title = await box(head(name).getByRole("heading"));
			const action = await box(head(name).getByRole("button", { name: button, exact: true }));
			return { title, action };
		};
		const short = await lines("Short", "Add");
		expect(short.action.y).toBeLessThan(short.title.y + short.title.height);
		const long = await lines("A title that takes the line of a phone", "Add one");
		expect(long.action.y).toBeGreaterThanOrEqual(long.title.y + long.title.height);
		const back = await box(head("A title that takes the line of a phone").getByRole("button").first());
		expect(long.title.y, "the title stays beside the way back").toBeLessThan(back.y + back.height);
	});
});
