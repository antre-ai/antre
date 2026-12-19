// Rows of a table or a list that act, code to copy, and labels of any length.

const { expect, test } = require("@playwright/test");
const { openGallery, SCREENS } = require("./helpers");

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
});

test("a row that shows something somewhere else says whether it does", async ({ page }) => {
	await openGallery(page, "content");
	const design = page.getByRole("button", { name: "Landing page", exact: true });
	await expect(design).toHaveAttribute("aria-pressed", "true");
	await design.click();
	await expect(design).toHaveAttribute("aria-pressed", "false");
	await expect(page.getByText("Open in the pane")).toBeVisible();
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

	test("links that leave the app say so", async ({ page }) => {
		await openGallery(page, "actions");
		for (const name of ["Documentation", "console of the provider"]) {
			const link = page.getByRole("link", { name, exact: true });
			await expect(link).toHaveAccessibleDescription("Opens in a new tab");
			await expect(link).toHaveAttribute("rel", "noopener noreferrer");
			await expect(link.locator(".an-i-external")).toBeVisible();
		}
	});
});
