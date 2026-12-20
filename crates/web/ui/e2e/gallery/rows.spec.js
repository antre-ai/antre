// Rows of a table or a list that act, code to copy, and labels of any length.

const { expect, test } = require("@playwright/test");
const { FAMILIES, openGallery, SCREENS } = require("./helpers");

test.describe("a table whose rows open", () => {
	const row = (page, host) => page.getByTestId("calls").getByRole("row").filter({ hasText: host });

	test.beforeEach(({ page }) => openGallery(page, "content"));

	test("a click anywhere opens the row, a control of the row acts alone", async ({ page }) => {
		const first = row(page, "service-1.example.com").first();
		await first.getByRole("cell", { name: "200" }).click();
		await expect(page.getByText("POST /v1/messages, 41 ms, call 0.")).toBeVisible();
		await expect(first.getByRole("button", { name: "service-1.example.com", exact: true })).toHaveAttribute(
			"aria-expanded",
			"true",
		);
		await first.getByRole("button", { name: "Copy service-1.example.com" }).click();
		await expect(page.getByTestId("copied")).toHaveText("1");
		await expect(page.getByText("POST /v1/messages, 41 ms, call 0.")).toBeVisible();
	});

	test("its first cell is the button of the keyboard; a row without an action has none", async ({ page }) => {
		const open = page.getByRole("button", { name: "service-1.example.com", exact: true });
		await open.focus();
		await page.keyboard.press("Enter");
		await expect(open).toHaveAttribute("aria-expanded", "true");
		await page.keyboard.press("Enter");
		await expect(open).toHaveAttribute("aria-expanded", "false");
		await expect(page.getByRole("button", { name: "service-3.example.com", exact: true })).toHaveCount(0);
		await row(page, "service-3.example.com").getByRole("cell", { name: "200" }).click();
		await expect(page.getByText("POST /v1/messages, 41 ms, call 2.")).toHaveCount(0);
	});

	test("selecting the text of a row does not open it", async ({ page }) => {
		const cell = row(page, "service-5.example.com").getByRole("cell", { name: "200" });
		await cell.scrollIntoViewIfNeeded();
		await cell.evaluate((element) => window.getSelection().selectAllChildren(element));
		await cell.dispatchEvent("click");
		await expect(page.getByText("POST /v1/messages, 41 ms, call 4.")).toHaveCount(0);
	});

	test("the headers stay while the rows scroll", async ({ page }) => {
		const table = page.getByTestId("calls");
		const top = (await table.boundingBox()).y;
		await table.evaluate((box) => {
			box.scrollTop = 600;
		});
		const header = await page.getByTestId("calls").getByRole("columnheader", { name: "Host" }).boundingBox();
		expect(Math.abs(header.y - top)).toBeLessThanOrEqual(1);
	});
});

test("the messages of a row wait in it without taking room, and are read when they come", async ({ page }) => {
	await openGallery(page, "cases");
	const rows = page.getByRole("list", { name: "Microphones" }).getByRole("listitem");
	const height = (index) => rows.nth(index).evaluate((row) => row.clientHeight);
	expect(await height(1)).toBe(await height(0));
	const waiting = await rows.nth(1).getByRole("status").first().elementHandle();
	await rows.nth(1).getByRole("button", { name: "Test" }).click();
	await expect(rows.nth(1).getByText("Speak now, then click Stop.")).toBeVisible();
	expect(await waiting.evaluate((region) => region.isConnected && region.textContent)).toBe(
		"Speak now, then click Stop.",
	);
	expect(await height(1)).toBeGreaterThan((await height(0)) + 15);
});

test.describe("a table in cards, on a phone", () => {
	test.use(SCREENS[390]);

	test("a name takes the lines it needs, and nothing is drawn over it", async ({ page }) => {
		await openGallery(page, "content");
		const rows = page.getByTestId("long-names").locator("tr.is-acting");
		await expect(rows).toHaveCount(3);
		for (const row of await rows.all()) {
			const name = await row.locator("td").first().boundingBox();
			const button = await row.getByRole("button").boundingBox();
			const next = await row.locator("td").nth(1).boundingBox();
			expect(name.height).toBeGreaterThanOrEqual(44);
			expect(button.y).toBeGreaterThanOrEqual(name.y);
			expect(button.y + button.height).toBeLessThanOrEqual(name.y + name.height);
			expect(next.y).toBeGreaterThanOrEqual(name.y + name.height - 0.5);
		}
	});

	test("the title and the actions share the first line, without a label", async ({ page }) => {
		await openGallery(page, "content");
		const card = page.getByTestId("stacked").getByRole("row").filter({ hasText: "Dependency check" });
		const label = (cell) => cell.evaluate((element) => getComputedStyle(element, "::before").content);
		const [title, state, tokens, note, actions] = await card.locator("td").all();
		expect(await label(title)).toBe("none");
		expect(await label(actions)).toBe("none");
		expect(await label(state)).toBe('"State"');
		const line = await title.boundingBox();
		const buttons = await actions.boundingBox();
		expect(Math.abs(line.y - buttons.y)).toBeLessThanOrEqual(1);
		expect(buttons.x).toBeGreaterThanOrEqual(line.x + line.width - 1);
		for (const cell of [state, tokens, note]) {
			const box = await cell.boundingBox();
			expect(box.y).toBeGreaterThanOrEqual(line.y + line.height - 1);
			expect(box.width).toBeGreaterThan(line.width);
		}
	});
});

test("columns that ask for little room share it, and cut no word", async ({ page }) => {
	await openGallery(page, "content");
	const engines = page.getByTestId("engines");
	await engines.scrollIntoViewIfNeeded();
	const { scrolls, heights } = await engines.evaluate((box) => {
		const cell = [...box.querySelectorAll("td")].find((each) => each.textContent === "Nothing");
		const word = document.createRange();
		word.selectNodeContents(cell);
		return { scrolls: box.scrollWidth - box.clientWidth, heights: word.getClientRects().length };
	});
	expect(scrolls).toBe(0);
	expect(heights).toBe(1);
});

test.describe("facts, on a phone", () => {
	test.use(SCREENS[390]);

	test("a short value ends the line of its label, a long one goes under it with its copy button", async ({ page }) => {
		await openGallery(page, "content");
		const facts = page.getByTestId("facts");
		const boxes = async (label) => {
			const name = facts.locator("dt").filter({ hasText: label });
			const value = name.locator("xpath=following-sibling::dd");
			const copy = value.getByRole("button");
			return {
				name: await name.boundingBox(),
				value: await value.boundingBox(),
				text: await value
					.locator(".an-facts__value")
					.first()
					.boundingBox()
					.catch(() => null),
				copy: (await copy.count()) ? await copy.boundingBox() : null,
			};
		};
		const version = await boxes("Version");
		expect(version.value.x).toBeGreaterThan(version.name.x + version.name.width);
		expect(version.value.y).toBeLessThan(version.name.y + version.name.height);
		for (const label of ["Address", "File"]) {
			const { name, value, text, copy } = await boxes(label);
			expect(value.y, label).toBeGreaterThanOrEqual(name.y + name.height - 1);
			expect(copy.x, label).toBeGreaterThanOrEqual(text.x + text.width);
			expect(copy.y, label).toBeLessThan(text.y + text.height);
		}
	});
});

test("a state in words is one part, with its dot on its first line", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 800 });
	await openGallery(page, "content");
	const tunnel = page.getByTestId("status").getByRole("status");
	await expect(tunnel).toHaveText("The tunnel is closed.");
	await page.getByRole("button", { name: "Change the tunnel" }).click();
	await expect(tunnel).toHaveText("The tunnel is open, and this address reaches your computer.");
	const { height, dot } = await tunnel.evaluate((box) => {
		const top = box.getBoundingClientRect().top;
		const mark = box.firstElementChild.getBoundingClientRect();
		return { height: box.offsetHeight, dot: mark.top + mark.height / 2 - top };
	});
	expect(height).toBeGreaterThan(30);
	expect(dot).toBeGreaterThan(6);
	expect(dot).toBeLessThan(14);
});

test("the ring of the keyboard is around the whole row that a button opens", async ({ page }) => {
	await openGallery(page, "content");
	const button = page.getByRole("button", { name: "Opens, and says what failed" });
	await button.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await expect(button).toBeFocused();
	const ring = await button.evaluate((element) => {
		const { outlineStyle, width, height } = getComputedStyle(element, "::after");
		const row = element.closest(".an-item");
		const same = (drawn, size) => Math.abs(Number.parseFloat(drawn) - size) <= 1;
		return {
			title: getComputedStyle(element).outlineStyle,
			row: outlineStyle,
			whole: same(width, row.clientWidth) && same(height, row.clientHeight),
		};
	});
	expect(ring).toEqual({ title: "none", row: "solid", whole: true });
});

test("the error of a row that opens can be selected", async ({ page }) => {
	await openGallery(page, "content");
	await page.getByText("HTTP 402, request req_9", { exact: true }).click({ clickCount: 3 });
	expect(await page.evaluate(() => getSelection().toString().trim())).toBe("HTTP 402, request req_9");
});

test.describe("the end of a row", () => {
	for (const width of [320, 360, 390, 430, 600]) {
		test(`the arrow follows what is before it, at ${width} px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 800 });
			await openGallery(page, "content");
			for (const [title, before] of [
				["Long actions wrap, and the arrow stays with them", ".an-item__actions"],
				["Opens under itself", ".an-item__trailing"],
			]) {
				const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: title }) });
				const arrow = await row.locator(".an-item__chevron").boundingBox();
				const end = await row.locator(before).boundingBox();
				expect(arrow.x, title).toBeGreaterThanOrEqual(end.x + end.width);
				expect(arrow.y, title).toBeGreaterThanOrEqual(end.y - 1);
				expect(arrow.y + arrow.height, title).toBeLessThanOrEqual(end.y + end.height + 1);
			}
		});
	}

	test("a title is found alone, and a link can save its file", async ({ page }) => {
		await openGallery(page, "content");
		await expect(page.getByText("Anthropic", { exact: true })).toBeVisible();
		const file = page.getByRole("link", { name: "report.pdf", exact: true });
		await expect(file).toHaveAttribute("download", "report.pdf");
	});
});

test("the buttons of a row are named after it, unless their own name says it", async ({ page }) => {
	await openGallery(page, "content");
	const row = page.getByRole("listitem").filter({ has: page.getByText("2 accounts, 14 models", { exact: true }) });
	const names = ["Edit Anthropic", "Refresh the models Anthropic", "Delete Anthropic"];
	for (const name of names) await expect(row.getByRole("button", { name, exact: true })).toHaveCount(1);
	await row.getByRole("button", { name: names[1], exact: true }).hover();
	await expect(page.getByRole("tooltip")).toHaveText("Refresh the models");
	await expect(page.getByRole("button", { name: "Modifier", exact: true })).toHaveCount(1);
});

test("a row that shows something somewhere else says whether it does", async ({ page }) => {
	await openGallery(page, "content");
	const design = page.getByRole("button", { name: "Landing page", exact: true });
	await expect(design).toHaveAttribute("aria-pressed", "true");
	await design.click();
	await expect(design).toHaveAttribute("aria-pressed", "false");
	const colour = (text) => page.getByText(text, { exact: true }).evaluate((element) => getComputedStyle(element).color);
	expect(await colour("Open in the pane")).not.toBe(await colour("14:02"));
});

test("code is copied whole, and the keyboard stops only on what scrolls", async ({ page, context }) => {
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await openGallery(page, "content");
	await page.getByRole("button", { name: "Copy pairing command" }).click();
	const copied = await page.evaluate(() => navigator.clipboard.readText());
	expect(copied.split("\n")).toHaveLength(2);
	await expect(page.getByRole("group", { name: "Configuration of the client" })).toHaveAttribute("tabindex", "0");
	await expect(page.getByRole("group", { name: "install command" })).not.toHaveAttribute("tabindex");
});

test("a text that is cut is whole in its tooltip, and only then", async ({ page }) => {
	await openGallery(page, "overlays");
	const texts = page.getByTestId("cut-texts");
	const tip = page.getByRole("tooltip");
	await texts.getByText(/^Read every change/).hover();
	await expect(tip).toHaveText(/ what it does$/);
	await texts.getByText("Short enough", { exact: true }).hover();
	await expect(tip).toBeHidden();
	// Cut after its second line.
	await texts
		.getByText(/^docker run/)
		.first()
		.hover();
	await expect(tip).toHaveText(/ --network none$/);
	// A whole prompt does not cover the page.
	await texts.getByText(/^Prove the next link/).hover();
	await expect(tip).toHaveText(/^Prove the next link/);
	expect((await tip.boundingBox()).height).toBeLessThan(220);
	const voice = texts.getByRole("combobox", { name: "Voice", exact: true });
	await voice.hover();
	await expect(tip).toHaveText("A warm and slow voice for long stories in the evening");
	await voice.click();
	await page
		.getByRole("listbox")
		.getByText("ElevenLabs multilingual v3, from your own recordings", { exact: true })
		.hover();
	await expect(tip).toHaveText("ElevenLabs multilingual v3, from your own recordings");
});

test("a label that is whole does not repeat itself in a tooltip", async ({ page }) => {
	for (const family of FAMILIES) {
		await openGallery(page, family);
		// A line too low for its letters counts as cut, though nothing is hidden.
		const tight = await page.evaluate(() =>
			[...document.querySelectorAll("[data-tip-cut]")]
				.map((owner) => owner.querySelector(".an-btn__label, .an-chip__label, .an-tab__label") ?? owner)
				.filter(({ scrollHeight, clientHeight }) => scrollHeight > clientHeight && scrollHeight < clientHeight + 10)
				.map(({ textContent, parentElement }) => `${parentElement.className}: ${textContent}`),
		);
		expect(tight, family).toEqual([]);
	}
	await openGallery(page, "actions");
	await page.locator(".an-btn--lg:not(.an-btn--icon)").first().hover();
	await page.waitForFunction((from) => performance.now() - from > 700, await page.evaluate(() => performance.now()));
	await expect(page.getByRole("tooltip")).toBeHidden();
});

test("the keyboard shows the whole row that it is on", async ({ page }) => {
	await openGallery(page, "content");
	const rows = page.locator(".an-item").filter({ has: page.locator(".an-item__hit") });
	await rows.first().getByRole("button").first().focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	const ring = await page.evaluate(() => {
		const { outlineStyle, width, height } = getComputedStyle(document.activeElement, "::after");
		return { outlineStyle, width: Number.parseFloat(width), height: Number.parseFloat(height) };
	});
	const row = await rows.first().boundingBox();
	expect(ring.outlineStyle).toBe("solid");
	expect(ring.width).toBeGreaterThan(row.width - 4);
	expect(ring.height).toBeGreaterThan(row.height - 4);
});

test("the title of a row that acts, when it is cut, is whole in the tooltip of the row", async ({ page }) => {
	await openGallery(page, "overlays");
	const tip = page.getByRole("tooltip");
	const row = page.getByRole("list", { name: "Commands", exact: true }).getByRole("listitem");
	// Away from the title: the whole row is its button.
	const { width, height } = await row.boundingBox();
	await row.hover({ position: { x: width - 6, y: height - 6 } });
	await expect(tip).toHaveText(/^docker run .* --network none$/);
	await page.mouse.move(0, 0);
	await expect(tip).toBeHidden();
	await row.getByRole("button").focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await expect(row.getByRole("button")).toBeFocused();
	await expect(tip).toHaveText(/^docker run .* --network none$/);
});

test("a badge and a link say more in their tooltip", async ({ page }) => {
	await openGallery(page, "overlays");
	const badge = page.getByText("Deprecated", { exact: true }).locator("..");
	await expect(badge).toHaveAccessibleDescription("Retires on Dec 11, 2026");
	await badge.hover();
	await expect(page.getByRole("tooltip")).toHaveText("Retires on Dec 11, 2026");
	await page.getByRole("link", { name: "Tartine Bakery", exact: true }).hover();
	await expect(page.getByRole("tooltip")).toHaveText("Open “Tartine Bakery” in maps");
});

test.describe("a label longer than its button", () => {
	test("is whole in the tooltip, and only then", async ({ page }) => {
		await openGallery(page, "actions");
		const labels = page.getByTestId("long-labels");
		const cut = labels.getByRole("button", { name: /^Open the pull request/ }).first();
		expect((await cut.boundingBox()).height).toBeLessThan(35);
		await cut.hover();
		await expect(page.getByRole("tooltip")).toHaveText(/^Open the pull request .* main branch$/);
		await labels.getByRole("button", { name: "Stop here" }).hover();
		await expect(page.getByRole("tooltip")).toBeHidden();
		const wrapped = labels.getByRole("button", { name: /^Open the pull request/ }).last();
		expect((await wrapped.boundingBox()).height).toBeGreaterThan(35);
	});

	test("is cut before its marks, which are always whole", async ({ page }) => {
		await openGallery(page, "content");
		const place = page.getByTestId("marks");
		const chip = place.getByRole("button", { name: /a-branch-with-marks/ });
		const [box, room] = [await chip.boundingBox(), await place.boundingBox()];
		expect(box.x + box.width).toBeLessThanOrEqual(room.x + room.width + 1);
		const badge = await chip.getByText("#128").evaluate((element) => element.scrollWidth - element.clientWidth);
		expect(badge).toBeLessThanOrEqual(0);
		const last = await chip.locator(".an-i").last().boundingBox();
		expect(last.x + last.width).toBeLessThanOrEqual(box.x + box.width);
		await chip.getByText("claude/a-branch-with-marks", { exact: true }).hover();
		await expect(page.getByRole("tooltip")).toHaveText("claude/a-branch-with-marks");
	});

	test("links that leave the app say so", async ({ page }) => {
		await openGallery(page, "actions");
		for (const name of ["Documentation", "console of the provider"]) {
			const link = page.getByRole("link", { name, exact: true });
			await expect(link).toHaveAccessibleDescription("Opens in a new tab");
			await expect(link).toHaveAttribute("rel", "noopener noreferrer");
			await expect(link.locator(".an-i-external")).toBeVisible();
		}
	});

	test("their arrow never starts a line, nor leaves its place", async ({ page }) => {
		await openGallery(page, "actions");
		const links = page.getByTestId("links");
		const misplaced = await links.evaluate((box) => {
			const found = [];
			for (let width = 90; width <= 280; width += 3) {
				box.style.width = `${width}px`;
				for (const link of box.querySelectorAll("a")) {
					const arrow = link.querySelector(".an-i").getBoundingClientRect();
					const text = document.createRange();
					text.setStart(link, 0);
					text.setEndBefore(link.querySelector(".an-i"));
					const last = [...text.getClientRects()].at(-1);
					if (arrow.top > last.bottom || arrow.left < last.right - 1) found.push(`${width}px: ${link.textContent}`);
					if (arrow.right > box.getBoundingClientRect().right + 1) found.push(`${width}px, out: ${link.textContent}`);
				}
			}
			return found;
		});
		expect(misplaced).toEqual([]);
	});
});
