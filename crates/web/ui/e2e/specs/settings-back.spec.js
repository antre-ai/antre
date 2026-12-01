const { expect, test } = require("../base-test");
const { navigateAndWait, watchPageErrors } = require("../helpers");

test("Settings leads back to the sessions with a translated label", async ({ page }) => {
	const pageErrors = watchPageErrors(page);
	await navigateAndWait(page, "/settings/profile");
	const back = page.getByRole("button", { name: "Back to sessions", exact: true });
	await expect(back).toBeVisible();
	await back.click();
	await expect(page).toHaveURL(/\/chats\//);
	expect(pageErrors).toEqual([]);
});
