const { expect } = require("./base-test");

/** Opens the menu of the row called `name`, and gives it back. */
async function openRowMenu(page, name) {
	const label = `Actions for ${name}`;
	await page.getByRole("button", { name: label, exact: true }).click();
	const menu = page.getByRole("menu", { name: label, exact: true });
	await expect(menu).toBeVisible();
	return menu;
}

async function chooseRowAction(page, name, action) {
	const menu = await openRowMenu(page, name);
	await menu.getByRole("menuitem", { name: action, exact: true }).click();
}

module.exports = { chooseRowAction, openRowMenu };
